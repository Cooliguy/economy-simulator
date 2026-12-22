// The browser game player: /rer-play/play.html?placeId=123 on the website. Gets a join ticket from the website (the
// player's own sign-in cookie), waits for a game server, then runs the RE:R app's play mode in the page. Phones and
// tablets get touch controls; computers use the keyboard and mouse like in the app.
import { GameView } from '../../rer-client/src/renderer/play/game.js';
import { isTouchDevice } from '../../rer-client/src/renderer/play/touch.js';
import { unlockAudio } from '../../rer-client/src/renderer/common/sounds.js';
import { el } from '../../rer-client/src/renderer/ui.js';

const app = document.getElementById('app');
const origin = location.origin;
const placeId = Number(new URLSearchParams(location.search).get('placeId')) || 0;
const touch = isTouchDevice();

// ------------------------------------------------------------------ talking to the website

class SiteError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

async function readJson(res) {
	const text = await res.text();
	try {
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

const errorMessage = (data, status) =>
	(data && data.errors && data.errors[0] && data.errors[0].message) || (data && data.message) || `The website answered ${status}. Try again in a minute.`;

/** A join ticket for this place, made for the signed-in player. */
async function launch() {
	let res;
	try {
		res = await fetch(`/rer/v1/launch?placeId=${encodeURIComponent(placeId)}`, { credentials: 'same-origin', headers: { accept: 'application/json' }, redirect: 'manual' });
	} catch {
		throw new SiteError('Could not reach the website. Check your internet, then try again.', 0);
	}
	const data = await readJson(res);
	if (res.status === 401 || res.type === 'opaqueredirect') throw new SiteError('Please sign in first.', 401);
	if (!res.ok || !data || !data.url) throw new SiteError(errorMessage(data, res.status), res.status);
	// the ticket rides in the app's join link: rer-player://join/?placeId=..&ticket=..&site=..
	const query = String(data.url).split('?')[1] || '';
	const ticket = new URLSearchParams(query).get('ticket');
	if (!ticket) throw new SiteError('The website did not send a join ticket.', 500);
	return ticket;
}

/** Trade the ticket for a game server address, waiting while one starts. No cookies needed (or sent). */
async function join(ticket, onWaiting) {
	const deadline = Date.now() + 90000;
	for (;;) {
		let res;
		try {
			res = await fetch('/rer/v1/join', {
				method: 'POST',
				credentials: 'omit',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ ticket }),
			});
		} catch {
			throw new SiteError('Could not reach the website. Check your internet, then try again.', 0);
		}
		const data = await readJson(res);
		if (!res.ok || !data) throw new SiteError(errorMessage(data, res.status), res.status);
		if (data.status === 'joining') return data;
		if (data.status === 'error') throw new SiteError(data.message || 'Could not join.', 400);
		if (Date.now() > deadline) throw new SiteError('No server became free. Try again later.', 503);
		onWaiting(data.message || 'Waiting for a server...');
		await new Promise((r) => setTimeout(r, 2000));
	}
}

// Face and clothing pictures and accessory models, the same ones the app gets (the play mode asks window.rer).
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
window.rer = {
	async texture(site, id) {
		try {
			if (site !== origin || !/^[1-9][0-9]{0,17}$/.test(String(id))) return { ok: false, message: 'bad picture' };
			const res = await fetch(`/rer/v1/textures/${id}`, { credentials: 'same-origin', headers: { accept: 'image/png, image/jpeg' } });
			const type = (res.headers.get('content-type') || '').split(';')[0].trim();
			if (!res.ok || (type !== 'image/png' && type !== 'image/jpeg')) return { ok: false, message: 'no picture' };
			const bytes = new Uint8Array(await res.arrayBuffer());
			if (bytes.length > MAX_PICTURE_BYTES) return { ok: false, message: 'picture too large' };
			return { ok: true, type, bytes };
		} catch (e) {
			return { ok: false, message: String((e && e.message) || e) };
		}
	},
	async accessory(site, id) {
		try {
			if (site !== origin || !/^[1-9][0-9]{0,17}$/.test(String(id))) return { ok: false, message: 'bad accessory' };
			const res = await fetch(`/rer/v1/accessories/${id}`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
			const model = res.ok ? await readJson(res) : null;
			if (!model || model.format !== 'rer-accessory-1' || !Array.isArray(model.parts)) return { ok: false, message: 'no accessory' };
			return { ok: true, model };
		} catch (e) {
			return { ok: false, message: String((e && e.message) || e) };
		}
	},
	log(text) {
		console.warn('[RE:R]', text);
	},
};

// ------------------------------------------------------------------ the page

/** Where "Back" goes: the game's page on the website. */
function gamePage() {
	try {
		const ref = new URL(document.referrer);
		if (ref.origin === origin && ref.pathname.startsWith('/games/')) return ref.pathname + ref.search;
	} catch {
		// no referrer
	}
	return placeId ? `/games/${placeId}/Game` : '/games';
}

const backButton = () => el('a', { href: gamePage() }, 'Back');

function backdrop(...children) {
	app.replaceChildren(el('div', { class: 'web-backdrop' }, el('img', { src: 'logo.png', alt: 'RE:R' }), ...children));
}

let statusText = null;
function showStatus(text) {
	if (!statusText) {
		statusText = el('div', { class: 'web-status' });
		backdrop(el('div', { class: 'classic-spinner' }), statusText, el('div', { class: 'web-buttons' }, backButton()));
	}
	statusText.textContent = text;
}

function showProblem(title, message, { signIn = false } = {}) {
	statusText = null;
	const buttons = [];
	if (signIn) buttons.push(el('a', { href: '/auth/login' }, 'Sign in'));
	else buttons.push(el('button', { class: 'link', onclick: () => start() }, 'Try again'));
	buttons.push(backButton());
	backdrop(el('div', { class: 'web-status' }, el('b', {}, title), el('br'), message), el('div', { class: 'web-buttons' }, ...buttons));
}

let playing = false;
async function start() {
	if (playing) return;
	document.title = 'RE:R';
	if (!placeId) return showProblem('No game', 'This link does not say which game to play.');
	if (!window.WebSocket || !window.WebGLRenderingContext) {
		return showProblem('This browser cannot play', 'RE:R needs a browser with 3D graphics (WebGL). Update your browser, or try another one.');
	}
	showStatus('Getting a ticket...');
	let ticket;
	let server;
	try {
		ticket = await launch();
		showStatus('Finding a server...');
		server = await join(ticket, showStatus);
	} catch (e) {
		if (e.status === 401) return showProblem('Sign in to play', 'You need to be signed in to play games.', { signIn: true });
		return showProblem('Could not join', e.message);
	}
	statusText = null;
	app.replaceChildren();
	const layer = el('div');
	app.append(layer);
	if (touch) app.append(el('div', { class: 'web-turn-hint' }, 'Turn your phone sideways for more room'));
	playing = true;
	try {
		new GameView(layer, {
			address: server.address,
			ticket,
			title: '',
			site: origin,
			local: false,
			touch,
			browser: true,
			onExit: (reason) => {
				playing = false;
				if (!reason) {
					location.href = gamePage(); // left from the Game Menu
					return;
				}
				showProblem('Disconnected', reason);
			},
		});
	} catch (e) {
		playing = false;
		showProblem('Cannot start the game', String((e && e.message) || e));
	}
}

// Sound may only start after the player touches or presses something. On phones the first touch also goes full
// screen where the browser allows it (Android; not iPhones).
let firstTouch = true;
function onGesture(e) {
	unlockAudio();
	if (firstTouch && touch && playing && e.type === 'pointerdown') {
		firstTouch = false;
		const root = document.documentElement;
		const full = root.requestFullscreen || root.webkitRequestFullscreen;
		if (full && !(document.fullscreenElement || document.webkitFullscreenElement)) {
			try {
				const p = full.call(root);
				if (p && p.catch) p.catch(() => {});
			} catch {
				// not allowed here
			}
		}
	}
}
window.addEventListener('pointerdown', onGesture, true);
window.addEventListener('keydown', onGesture, true);
// no pinch-zooming or double-tap zooming the page itself (Safari ignores user-scalable=no)
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

start();
