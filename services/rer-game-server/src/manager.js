'use strict';
// The game server manager. The website calls POST /api/public-method/ with header roblox-server-authorization
// and a JSON body { method, arguments }:
//   getStatus  []                              -> { data: [{ id, placeId, playerCount, port, isFull }] }
//   startGame  [placeId, serverId, port]       -> {}   (resolves once the game is ready for players)
//   shutdown   [serverId]                      -> {}
// Each game runs in its own child process (src/instance.js), so a broken script can only take down its own game.

const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { fork } = require('child_process');
const config = require('./config');

const games = new Map(); // serverId -> { id, placeId, port, child, playerCount, maxPlayers, lastBeat, ready }

function safeEquals(a, b) {
	const ha = crypto.createHash('sha256').update(String(a)).digest();
	const hb = crypto.createHash('sha256').update(String(b)).digest();
	return crypto.timingSafeEqual(ha, hb) && String(a) === String(b);
}

function startGame(cfg, placeId, serverId, port) {
	placeId = Number(placeId);
	port = Number(port);
	if (!Number.isInteger(placeId) || placeId <= 0) throw new Error('bad placeId');
	if (typeof serverId !== 'string' || !/^[0-9a-f-]{36}$/i.test(serverId)) throw new Error('bad serverId');
	if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('bad port');
	if (games.has(serverId)) throw new Error('server already running');
	if ([...games.values()].some((g) => g.port === port)) throw new Error(`port ${port} is in use`);
	if (games.size >= cfg.maxGames) throw new Error('too many games running');

	const child = fork(path.join(__dirname, 'instance.js'), [], {
		execArgv: [`--max-old-space-size=${cfg.instanceMemoryMB}`],
		env: {
			...process.env,
			RER_INSTANCE: JSON.stringify({
				serverId,
				placeId,
				port,
				gameListen: cfg.gameListen,
				website: cfg.website,
				authorization: cfg.authorization,
				maxPlayers: cfg.maxPlayers,
				idleShutdownSeconds: cfg.idleShutdownSeconds,
				scriptMemoryMB: cfg.scriptMemoryMB,
			}),
		},
		stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
	});
	const game = { id: serverId, placeId, port, child, playerCount: 0, maxPlayers: cfg.maxPlayers, lastBeat: Date.now(), ready: false };
	games.set(serverId, game);
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(new Error('game took too long to start'));
			child.kill('SIGKILL');
		}, 60000);
		child.on('message', (m) => {
			if (!m || typeof m !== 'object') return;
			if (m.type === 'ready') {
				game.ready = true;
				game.maxPlayers = m.maxPlayers;
				game.lastBeat = Date.now();
				clearTimeout(timer);
				resolve();
			} else if (m.type === 'failed') {
				clearTimeout(timer);
				reject(new Error(m.error || 'game failed to start'));
			} else if (m.type === 'heartbeat') {
				game.playerCount = m.players;
				game.maxPlayers = m.maxPlayers;
				game.lastBeat = Date.now();
			}
		});
		child.on('exit', (code, signal) => {
			clearTimeout(timer);
			games.delete(serverId);
			console.log(`[manager] game ${serverId} (place ${placeId}) ended (${signal || 'code ' + code})`);
			reject(new Error('game exited during start'));
		});
	});
}

function shutdownGame(serverId) {
	const game = games.get(serverId);
	if (!game) return;
	try {
		game.child.send({ type: 'shutdown' });
	} catch {
		/* already gone */
	}
	setTimeout(() => {
		if (games.get(serverId) === game) game.child.kill('SIGKILL');
	}, 10000).unref();
}

function status() {
	return {
		data: [...games.values()].map((g) => ({ id: g.id, placeId: g.placeId, playerCount: g.playerCount, port: g.port, isFull: g.playerCount >= g.maxPlayers })),
	};
}

function createServer(cfg) {
	return http.createServer((req, res) => {
		const reply = (code, obj) => {
			res.writeHead(code, { 'content-type': 'application/json' });
			res.end(JSON.stringify(obj));
		};
		if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true, games: games.size });
		if (req.method !== 'POST' || !/^\/api\/public-method\/?$/.test(req.url)) return reply(404, { error: 'not found' });
		if (!safeEquals(req.headers['roblox-server-authorization'] || '', cfg.authorization)) return reply(401, { error: 'unauthorized' });
		let body = '';
		req.on('data', (c) => {
			body += c;
			if (body.length > 64 * 1024) req.destroy();
		});
		req.on('end', async () => {
			let msg;
			try {
				msg = JSON.parse(body);
			} catch {
				return reply(400, { error: 'bad json' });
			}
			const args = Array.isArray(msg.arguments) ? msg.arguments : [];
			try {
				switch (msg.method) {
					case 'getStatus':
						return reply(200, status());
					case 'startGame':
						console.log(`[manager] starting place ${args[0]} as ${args[1]} on port ${args[2]}`);
						await startGame(cfg, args[0], args[1], args[2]);
						return reply(200, {});
					case 'shutdown':
						shutdownGame(String(args[0]));
						return reply(200, {});
					default:
						return reply(400, { error: 'unknown method' });
				}
			} catch (e) {
				console.error(`[manager] ${msg.method} failed: ${e.message}`);
				return reply(500, { error: e.message });
			}
		});
	});
}

function main() {
	const cfg = config.load();
	// a game that stops sending heartbeats (e.g. stuck in a script) is killed
	setInterval(() => {
		for (const g of games.values()) {
			if (g.ready && Date.now() - g.lastBeat > 20000) {
				console.error(`[manager] game ${g.id} stopped responding: killing it`);
				g.child.kill('SIGKILL');
			}
		}
	}, 5000).unref();
	const server = createServer(cfg);
	server.listen(cfg.port, cfg.listen, () => console.log(`[manager] RE:R game server listening on ${cfg.listen}:${cfg.port}; website ${cfg.website}`));
	const stopAll = () => {
		for (const id of games.keys()) shutdownGame(id);
		setTimeout(() => process.exit(0), games.size ? 1500 : 0);
	};
	process.on('SIGINT', stopAll);
	process.on('SIGTERM', stopAll);
}

if (require.main === module) main();

module.exports = { createServer, games };
