'use strict';
// Talking to an RE:R website. Each site gets its own cookie jar (Electron session partition), so signing in to
// one site never leaks to another. Only /rer/v1/ API paths can be called from the renderer.
const crypto = require('crypto');
const { BrowserWindow, session } = require('electron');

const SESSION_COOKIE = '.ROBLOSECURITY';

function partitionFor(origin) {
	return 'persist:site-' + crypto.createHash('sha256').update(origin).digest('hex').slice(0, 16);
}

function siteSession(origin) {
	return session.fromPartition(partitionFor(origin));
}

class ApiError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

const csrfTokens = new Map(); // origin -> token

/** Call a /rer/v1/ endpoint with the site's cookies. Handles the website's CSRF token dance. */
async function api(origin, method, apiPath, body) {
	if (typeof apiPath !== 'string' || !/^\/rer\/v1\/[A-Za-z0-9/_.?=&%-]*$/.test(apiPath)) throw new ApiError('bad path', 400);
	if (!['GET', 'POST'].includes(method)) throw new ApiError('bad method', 400);
	const ses = siteSession(origin);
	for (let attempt = 0; attempt < 2; attempt++) {
		const headers = { accept: 'application/json' };
		if (body !== undefined) headers['content-type'] = 'application/json';
		if (csrfTokens.has(origin)) headers['x-csrf-token'] = csrfTokens.get(origin);
		const res = await ses.fetch(origin + apiPath, {
			method,
			headers,
			body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
			redirect: 'manual',
		});
		if (res.status === 403 && res.headers.get('x-csrf-token') && attempt === 0) {
			csrfTokens.set(origin, res.headers.get('x-csrf-token'));
			continue;
		}
		const text = await res.text();
		let data = null;
		try {
			data = text ? JSON.parse(text) : null;
		} catch {
			data = text;
		}
		if (res.status === 401 || (res.status >= 300 && res.status < 400)) throw new ApiError('Please sign in again.', 401);
		if (!res.ok) {
			const msg = (data && data.errors && data.errors[0] && data.errors[0].message) || (data && data.message) || `The website answered ${res.status}`;
			throw new ApiError(msg, res.status);
		}
		return data;
	}
	throw new ApiError('The website refused the request.', 403);
}

/** Trade a join ticket for a game server address. No cookies needed. */
async function join(origin, ticket, onWaiting) {
	const deadline = Date.now() + 90000;
	for (;;) {
		let res;
		try {
			res = await fetch(origin + '/rer/v1/join', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ticket }),
				redirect: 'manual',
				signal: AbortSignal.timeout(30000),
			});
		} catch (e) {
			const why = (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || 'no answer';
			throw new ApiError(`Could not reach ${origin} (${why}). Check your internet, then press Play again.`, 0);
		}
		const data = await res.json().catch(() => null);
		if (!res.ok || !data) {
			throw new ApiError(res.status >= 300 && res.status < 400
				? `${origin} sent the app to another page (${res.status}) instead of a game. Ask the site owner to check the website.`
				: `${origin} answered ${res.status} instead of a game. Try again in a minute.`, res.status);
		}
		if (data.status === 'joining') return data;
		if (data.status === 'error') throw new ApiError(data.message || 'Could not join.', 400);
		if (Date.now() > deadline) throw new ApiError('No server became free. Try again later.', 503);
		if (onWaiting) onWaiting(data.message || 'Waiting for a server...');
		await new Promise((r) => setTimeout(r, 2000));
	}
}

/** Show the website's login page; resolves with the signed-in user, or null if the window was closed. */
function signIn(origin, parent) {
	const ses = siteSession(origin);
	return new Promise((resolve) => {
		const win = new BrowserWindow({
			width: 980,
			height: 760,
			parent,
			modal: !!parent,
			title: 'Sign in',
			autoHideMenuBar: true,
			webPreferences: { partition: partitionFor(origin), contextIsolation: true, nodeIntegration: false, sandbox: true },
		});
		let done = false;
		const finish = async (signedIn) => {
			if (done) return;
			done = true;
			ses.cookies.removeListener('changed', onCookie);
			let me = null;
			if (signedIn) me = await api(origin, 'GET', '/rer/v1/me').catch(() => null);
			if (!win.isDestroyed()) win.close();
			resolve(me);
		};
		const onCookie = (_e, cookie, _cause, removed) => {
			if (!removed && cookie.name === SESSION_COOKIE && cookie.value) setTimeout(() => finish(true), 300);
		};
		ses.cookies.on('changed', onCookie);
		// keep the login window on the website: links elsewhere open nothing
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		win.webContents.on('will-navigate', (e, url) => {
			if (new URL(url).origin !== origin) e.preventDefault();
		});
		win.on('closed', () => finish(false));
		win.loadURL(origin + '/login');
	});
}

async function signedInUser(origin) {
	const cookies = await siteSession(origin).cookies.get({ url: origin, name: SESSION_COOKIE });
	if (!cookies.length) return null;
	return api(origin, 'GET', '/rer/v1/me').catch(() => null);
}

async function signOut(origin) {
	const ses = siteSession(origin);
	await ses.clearStorageData({ storages: ['cookies', 'localstorage'] });
	csrfTokens.delete(origin);
}

// Pictures for faces and clothing (approved by the website's staff). Kept in memory while the app runs.
const MAX_TEXTURE_BYTES = 4 * 1024 * 1024;
const textureCache = new Map(); // origin + id -> Promise<{ type, bytes }>
async function fetchTexture(origin, id) {
	const res = await siteSession(origin).fetch(`${origin}/rer/v1/textures/${id}`, { redirect: 'manual', headers: { accept: 'image/png, image/jpeg' } });
	if (!res.ok) throw new ApiError(`The website answered ${res.status}`, res.status);
	const type = (res.headers.get('content-type') || '').split(';')[0].trim();
	if (type !== 'image/png' && type !== 'image/jpeg') throw new ApiError('not a picture', 415);
	const length = Number(res.headers.get('content-length') || 0);
	if (length > MAX_TEXTURE_BYTES) throw new ApiError('picture too large', 413);
	const bytes = new Uint8Array(await res.arrayBuffer());
	if (bytes.length > MAX_TEXTURE_BYTES) throw new ApiError('picture too large', 413);
	return { type, bytes };
}
function texture(origin, id) {
	if (typeof id !== 'string' || !/^[1-9][0-9]{0,17}$/.test(id)) return Promise.reject(new ApiError('bad picture id', 400));
	const key = origin + ' ' + id;
	if (!textureCache.has(key)) {
		if (textureCache.size >= 300) textureCache.delete(textureCache.keys().next().value);
		const p = fetchTexture(origin, id);
		p.catch(() => textureCache.delete(key)); // try again next time
		textureCache.set(key, p);
	}
	return textureCache.get(key);
}

// Accessory models (hats and the like; staff-approved, see RerAccessory on the website): plain JSON lists with
// their pictures inside. Kept in memory while the app runs.
const MAX_ACCESSORY_BYTES = 8 * 1024 * 1024;
const accessoryCache = new Map(); // origin + id -> Promise<object>
async function fetchAccessory(origin, id) {
	const res = await siteSession(origin).fetch(`${origin}/rer/v1/accessories/${id}`, { redirect: 'manual', headers: { accept: 'application/json' } });
	if (!res.ok) throw new ApiError(`The website answered ${res.status}`, res.status);
	const type = (res.headers.get('content-type') || '').split(';')[0].trim();
	if (type !== 'application/json') throw new ApiError('not an accessory', 415);
	if (Number(res.headers.get('content-length') || 0) > MAX_ACCESSORY_BYTES) throw new ApiError('accessory too large', 413);
	const text = await res.text();
	if (text.length > MAX_ACCESSORY_BYTES) throw new ApiError('accessory too large', 413);
	const model = JSON.parse(text);
	if (!model || model.format !== 'rer-accessory-1' || !Array.isArray(model.parts)) throw new ApiError('not an accessory', 415);
	return model;
}
function accessory(origin, id) {
	if (typeof id !== 'string' || !/^[1-9][0-9]{0,17}$/.test(id)) return Promise.reject(new ApiError('bad accessory id', 400));
	const key = origin + ' ' + id;
	if (!accessoryCache.has(key)) {
		if (accessoryCache.size >= 100) accessoryCache.delete(accessoryCache.keys().next().value);
		const p = fetchAccessory(origin, id);
		p.catch(() => accessoryCache.delete(key));
		accessoryCache.set(key, p);
	}
	return accessoryCache.get(key);
}

module.exports = { api, join, signIn, signOut, signedInUser, texture, accessory, ApiError };
