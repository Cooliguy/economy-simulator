'use strict';
// Offline play-test for the builder: runs the place (scripts included) on this computer with the same engine the
// game servers use, on a random local port. Only this machine can connect.
const http = require('http');
const { WebSocketServer } = require('ws');
const { Game, Session, place: placeLib, protocol } = require('rer-engine');

class LocalServer {
	constructor({ onLog } = {}) {
		this.onLog = onLog;
		this.session = null;
		this.wss = null;
		this.http = null;
	}

	/** Start a test game for the given place. Returns { address, ticket }. */
	async start(placeDoc, playerName = 'Player') {
		await this.stop();
		const place = placeLib.parsePlace(placeDoc);
		const game = new Game(place, { placeId: 0, checkMovement: false });
		this.session = new Session(game, { onLog: (level, source, text) => this.onLog && this.onLog(level, source, text) });
		this.session.start();
		this.http = http.createServer((_req, res) => res.writeHead(426).end());
		this.wss = new WebSocketServer({ server: this.http, maxPayload: protocol.LIMITS.maxFrameBytes });
		const ticket = 'local-' + Math.random().toString(36).slice(2);
		let nextId = 1;
		this.wss.on('connection', (ws) => {
			let handle = null;
			ws.on('message', (raw) => {
				const msg = protocol.parseClientMessage(raw);
				if (!msg) return;
				if (handle) return this.session.receive(handle, msg);
				if (msg.t !== protocol.C.HELLO || msg.ticket !== ticket) return ws.close();
				const id = nextId++;
				handle = this.session.join({ send: (o) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(o)), close: () => ws.close() }, {
					id,
					name: id === 1 ? playerName : `${playerName}${id}`,
					appearance: null,
					isCreator: true,
				});
			});
			ws.on('close', () => handle && this.session && this.session.leave(handle));
			ws.on('error', () => {});
		});
		await new Promise((resolve, reject) => {
			this.http.once('error', reject);
			this.http.listen(0, '127.0.0.1', resolve);
		});
		return { address: `ws://127.0.0.1:${this.http.address().port}`, ticket };
	}

	async stop() {
		if (this.session) this.session.stop('The test has ended.');
		this.session = null;
		if (this.wss) this.wss.close();
		this.wss = null;
		if (this.http) await new Promise((r) => this.http.close(() => r()));
		this.http = null;
	}
}

module.exports = { LocalServer };

// Run as an Electron utility process: messages { type: 'start', place, name } / { type: 'stop' }.
if (process.parentPort) {
	const server = new LocalServer({ onLog: (level, source, text) => process.parentPort.postMessage({ type: 'log', level, source, text }) });
	process.parentPort.on('message', async (e) => {
		const m = e.data;
		try {
			if (m.type === 'start') process.parentPort.postMessage({ type: 'started', ...(await server.start(m.place, m.name)) });
			else if (m.type === 'stop') {
				await server.stop();
				process.parentPort.postMessage({ type: 'stopped' });
			}
		} catch (err) {
			process.parentPort.postMessage({ type: 'error', message: err.errors ? err.errors.slice(0, 5).join('\n') : err.message });
		}
	});
}
