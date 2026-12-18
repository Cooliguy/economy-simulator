'use strict';
// One running game. Started by the manager with fork(); talks to the manager over IPC and to players over a
// WebSocket on its own port.
//
// argv/env: RER_INSTANCE = JSON { serverId, placeId, port, gameListen, website, authorization, maxPlayers,
//                                   idleShutdownSeconds, scriptMemoryMB }

const { WebSocketServer } = require('ws');
const { Game, Session, place: placeLib, protocol } = require('rer-engine');
const { Website } = require('./website');

const opts = JSON.parse(process.env.RER_INSTANCE || '{}');
const tag = `[game ${opts.placeId}/${String(opts.serverId).slice(0, 8)}]`;
const log = (...a) => console.log(tag, ...a);
const website = new Website(opts.website, opts.authorization, opts.serverId);
const send = (msg) => process.send && process.send(msg);

let session = null;
let wss = null;
let shuttingDown = false;
let lastActive = Date.now();
const flagged = new Map(); // userId -> last flag time

async function main() {
	const info = await website.getPlace();
	const checked = placeLib.validatePlace(info.place);
	if (!checked.ok) throw new Error('place file is invalid: ' + checked.errors.slice(0, 3).join('; '));
	const maxPlayers = Math.max(1, Math.min(Number(info.maxPlayers) || opts.maxPlayers, opts.maxPlayers));
	const creatorId = Number(info.creatorId) || 0;

	const store = {
		get: async (key) => (await website.store('get', key)).value ?? null,
		set: async (key, value) => (await website.store('set', key, { value: JSON.stringify(value) }), value),
		increment: async (key, by) => (await website.store('increment', key, { by })).value,
	};
	const game = new Game(checked.place, { placeId: opts.placeId, store, maxHeapMB: opts.scriptMemoryMB, checkMovement: true });
	session = new Session(game, {
		filterChat: async (userId, text) => (await website.filter(userId, text)).text,
		onLog: (level, source, text) => log(`script ${level} ${source}: ${text}`),
		onSuspicious: (userId, reason) => {
			log(`movement check failed for user ${userId}: ${reason}`);
			const last = flagged.get(userId) || 0;
			if (Date.now() - last < 5 * 60 * 1000) return; // one report per player per 5 minutes
			flagged.set(userId, Date.now());
			website.flag(userId, `In-game movement check: ${reason} (place ${opts.placeId})`).catch((e) => log('could not report flag:', e.message));
		},
	});
	const started = session.start();
	log(`loaded "${checked.place.name}": ${checked.place.parts.length} parts, ${started} scripts`);

	wss = new WebSocketServer({ host: opts.gameListen, port: opts.port, maxPayload: protocol.LIMITS.maxFrameBytes, perMessageDeflate: false });
	await new Promise((resolve, reject) => {
		wss.once('listening', resolve);
		wss.once('error', reject);
	});
	wss.on('connection', (ws, req) => onConnection(ws, req, { maxPlayers, creatorId }));
	log(`listening on ${opts.gameListen}:${opts.port}`);

	setInterval(() => website.ping().catch((e) => log('ping failed:', e.message)), 30000).unref();
	website.ping().catch(() => {});
	setInterval(() => {
		const players = session.playerCount;
		if (players > 0) lastActive = Date.now();
		send({ type: 'heartbeat', players, maxPlayers });
		if (!shuttingDown && players === 0 && Date.now() - lastActive > opts.idleShutdownSeconds * 1000) {
			log('nobody has played for a while: closing');
			shutdown(true);
		}
	}, 1000);
	send({ type: 'ready', maxPlayers });
}

function onConnection(ws, req, { maxPlayers, creatorId }) {
	const sendJson = (obj) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(obj));
	let handle = null;
	let pending = false;
	const helloTimer = setTimeout(() => ws.close(4000, 'no hello'), 10000);
	ws.on('message', async (raw) => {
		const msg = protocol.parseClientMessage(raw);
		if (!msg) return;
		if (handle) return session.receive(handle, msg);
		if (msg.t !== protocol.C.HELLO || pending) return;
		pending = true;
		clearTimeout(helloTimer);
		if (shuttingDown) return refuse('The server is shutting down.');
		if (msg.version !== protocol.PROTOCOL_VERSION) return refuse('Your game app is out of date. Please update it.');
		let user;
		try {
			user = await website.validateJoin(msg.ticket);
		} catch (e) {
			log('join refused:', e.message);
			return refuse(e.status === 403 || e.status === 400 ? 'Could not verify your join ticket. Try again from the website.' : 'The website could not be reached. Try again soon.');
		}
		if (ws.readyState !== ws.OPEN) return;
		if (session.playerCount >= maxPlayers && !session.clients.has(user.userId)) return refuse('This server is full.');
		handle = session.join({ send: sendJson, close: () => ws.close(1000) }, {
			id: user.userId,
			name: user.username,
			appearance: user.appearance || null,
			isCreator: user.userId === creatorId,
		});
		lastActive = Date.now();
		log(`${user.username} (${user.userId}) joined; ${session.playerCount} playing`);
		website.reportPlayer('Join', user.userId, opts.placeId).catch((e) => log('join report failed:', e.message));
	});
	ws.on('close', () => {
		clearTimeout(helloTimer);
		if (!handle) return;
		const wasCurrent = session.clients.get(handle.id) === handle;
		session.leave(handle);
		log(`${handle.name} left; ${session.playerCount} playing`);
		// a player who reconnected elsewhere is still in the game: only report real leaves
		if (wasCurrent && !session.clients.has(handle.id)) website.reportPlayer('Leave', handle.id, opts.placeId).catch((e) => log('leave report failed:', e.message));
	});
	ws.on('error', () => {});
	function refuse(reason) {
		sendJson({ t: protocol.S.KICK, reason });
		ws.close(4001, 'refused');
	}
}

/** fromIdle: we decided to close (tell the website). Otherwise the website asked us to (it already cleaned up). */
async function shutdown(fromIdle) {
	if (shuttingDown) return;
	shuttingDown = true;
	const players = session ? [...session.clients.keys()] : [];
	if (session) session.stop();
	if (wss) wss.close();
	if (fromIdle) {
		for (const id of players) await website.reportPlayer('Leave', id, opts.placeId).catch(() => {});
		await website.deleteServer().catch((e) => log('could not remove server from the website:', e.message));
	}
	send({ type: 'exiting' });
	setTimeout(() => process.exit(0), 200);
}

process.on('message', (m) => {
	if (m && m.type === 'shutdown') shutdown(false);
});
process.on('disconnect', () => shutdown(true));
process.on('SIGTERM', () => shutdown(false));

main().catch((e) => {
	log('could not start:', e.message);
	send({ type: 'failed', error: e.message });
	setTimeout(() => process.exit(1), 100);
});
