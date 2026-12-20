'use strict';
// Messages between the client app and a game instance. Every WebSocket frame is one JSON object with a `t`
// (type) field. Keep this file the single source of truth for both sides.

const PROTOCOL_VERSION = 1;

/** Client -> server */
const C = Object.freeze({
	HELLO: 'hello', // { ticket, version }
	INPUT: 'input', // { p: [x,y,z] feet, r: yaw radians, s: animation state, seq }
	CHAT: 'chat', // { text }
	PING: 'ping', // { n }
	RESPAWN: 'respawn', // {} (asks to reset the character)
});

/** Server -> client */
const S = Object.freeze({
	WELCOME: 'welcome', // { you, place, players, stats, tickRate, serverTime }
	JOINED: 'joined', // { player }
	LEFT: 'left', // { id }
	SNAPSHOT: 'snap', // { players: [[id, x, y, z, yaw, state, health]] }
	PARTS: 'parts', // { changed: [part fields + id], added: [part], removed: [id] }
	CHAT: 'chat', // { from, name, text } or { system: true, text }
	STATS: 'stats', // { id, stats: { name: value } }
	TELEPORT: 'tp', // { p: [x,y,z] } server moves your character (respawn, script, correction)
	HEALTH: 'hp', // { id, health, maxHealth }
	MESSAGE: 'msg', // { text, seconds } banner text shown to the player
	SETTINGS: 'settings', // { settings } (a script changed walk speed etc.)
	PLAYER_SETTINGS: 'pset', // { walkSpeed, jumpPower } for your own character
	LOG: 'log', // { level, source, text } script output, only sent to the place's creator
	PONG: 'pong', // { n }
	KICK: 'kick', // { reason }
	ERROR: 'error', // { reason }
});

/** Animation states the client may report. "+tool" means the player holds their gear out (right arm raised). */
const BASE_STATES = ['idle', 'walk', 'jump', 'fall', 'dead'];
const STATES = Object.freeze([...BASE_STATES, ...BASE_STATES.filter((s) => s !== 'dead').map((s) => s + '+tool')]);

const LIMITS = Object.freeze({
	maxFrameBytes: 4096, // client frames; the place itself only travels server -> client
	maxChatLength: 200,
	chatPerTenSeconds: 6,
	inputsPerSecond: 40,
});

/** Parse and sanity-check a frame from a client. Returns the message or null. */
function parseClientMessage(raw) {
	if (typeof raw !== 'string') raw = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
	if (raw.length > LIMITS.maxFrameBytes) return null;
	let m;
	try {
		m = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof m !== 'object' || m === null || Array.isArray(m) || typeof m.t !== 'string') return null;
	const num = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;
	switch (m.t) {
		case C.HELLO:
			return typeof m.ticket === 'string' && m.ticket.length < 2048 ? { t: m.t, ticket: m.ticket, version: m.version | 0 } : null;
		case C.INPUT:
			if (!Array.isArray(m.p) || m.p.length !== 3 || !m.p.every(num) || !num(m.r)) return null;
			return { t: m.t, p: m.p, r: m.r, s: STATES.includes(m.s) ? m.s : 'idle', seq: m.seq | 0 };
		case C.CHAT:
			return typeof m.text === 'string' ? { t: m.t, text: m.text.slice(0, LIMITS.maxChatLength) } : null;
		case C.PING:
			return { t: m.t, n: num(m.n) ? m.n : 0 };
		case C.RESPAWN:
			return { t: m.t };
		default:
			return null;
	}
}

/** Round a number for the wire (snapshots are sent 20 times a second, so keep them short). */
const r2 = (n) => Math.round(n * 100) / 100;

module.exports = { PROTOCOL_VERSION, C, S, STATES, LIMITS, parseClientMessage, r2 };
