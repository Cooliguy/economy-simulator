'use strict';
// Connects a Game to players over any message transport (a WebSocket on the game server, or the same in the
// client's offline play-test). It owns the tick loop, batching of part changes, snapshots and rate limits.
//
//   const session = new Session(game, { filterChat, onSuspicious, onLog });
//   session.start();
//   const handle = session.join(conn, { id, name, appearance, isCreator });   // conn: { send(obj), close() }
//   session.receive(handle, msg);   // msg from protocol.parseClientMessage
//   session.leave(handle);

const { S, C, LIMITS } = require('./protocol');

const TICK_RATE = 20;

const r2 = (n) => Math.round(n * 100) / 100;

class Bucket {
	constructor(perSecond, burst) {
		this.rate = perSecond;
		this.burst = burst;
		this.tokens = burst;
		this.at = Date.now();
	}
	take() {
		const now = Date.now();
		this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
		this.at = now;
		if (this.tokens < 1) return false;
		this.tokens -= 1;
		return true;
	}
}

class Session {
	/**
	 * @param {import('./game').Game} game
	 * @param {object} [opts]
	 * @param {(userId, text) => Promise<string>} [opts.filterChat] returns the text to show (filtered)
	 * @param {(text) => Promise<string>} [opts.filterSystem] filter for text that scripts show to players
 * @param {(userId, reason) => void} [opts.onSuspicious]
	 * @param {(level, source, text) => void} [opts.onLog]
	 */
	constructor(game, opts = {}) {
		this.game = game;
		this.opts = opts;
		this.clients = new Map(); // userId -> handle
		this.changed = new Map();
		this.added = new Map();
		this.removed = new Set();
		this.timer = null;
		this._wire();
	}

	_wire() {
		const g = this.game;
		g.on('partAdded', (p) => {
			this.removed.delete(p.id);
			this.added.set(p.id, p);
		});
		g.on('partChanged', (p) => {
			if (this.added.has(p.id)) this.added.set(p.id, p);
			else this.changed.set(p.id, p);
		});
		g.on('partRemoved', (id) => {
			this.added.delete(id);
			this.changed.delete(id);
			this.removed.add(id);
		});
		g.on('teleport', (id, p) => this.sendTo(id, { t: S.TELEPORT, p }));
		g.on('health', (id, health, maxHealth) => this.broadcast({ t: S.HEALTH, id, health, maxHealth }));
		g.on('playerSettings', (id, s) => this.sendTo(id, { t: S.PLAYER_SETTINGS, ...s }));
		g.on('settings', (settings) => this.broadcast({ t: S.SETTINGS, settings }));
		g.on('stats', (id, stats) => this.broadcast({ t: S.STATS, id, stats }));
		// text written by a place's scripts goes through the same filter as player chat
		const systemText = (text, then) => {
			const f = this.opts.filterSystem ? this.opts.filterSystem(text) : text;
			Promise.resolve(f).then((shown) => typeof shown === 'string' && shown && then(shown), () => {});
		};
		g.on('chat', (m) => systemText(m.text, (text) => this.broadcast({ t: S.CHAT, system: true, text })));
		g.on('message', (id, text, seconds) =>
			systemText(text, (shown) => {
				const msg = { t: S.MESSAGE, text: shown, seconds };
				if (id === null || id === undefined) this.broadcast(msg);
				else this.sendTo(id, msg);
			}),
		);
		g.on('kick', (id, reason) => {
			const h = this.clients.get(id);
			if (h) this.kick(h, reason);
		});
		g.on('suspicious', (id, reason) => this.opts.onSuspicious && this.opts.onSuspicious(id, reason));
		g.on('log', (level, source, text) => {
			if (this.opts.onLog) this.opts.onLog(level, source, text);
			for (const h of this.clients.values()) if (h.isCreator) this._send(h, { t: S.LOG, level, source, text: String(text).slice(0, 2000) });
		});
	}

	start() {
		const n = this.game.start();
		this.timer = setInterval(() => this.tick(), 1000 / TICK_RATE);
		return n;
	}

	stop(reason = 'The server is shutting down.') {
		clearInterval(this.timer);
		this.timer = null;
		for (const h of [...this.clients.values()]) this.kick(h, reason);
		this.game.stop();
	}

	get playerCount() {
		return this.clients.size;
	}

	tick() {
		this.game.tick();
		if (this.added.size || this.changed.size || this.removed.size) {
			this.broadcast({ t: S.PARTS, added: [...this.added.values()], changed: [...this.changed.values()], removed: [...this.removed] });
			this.added.clear();
			this.changed.clear();
			this.removed.clear();
		}
		if (this.clients.size) {
			const players = [];
			for (const p of this.game.playersById.values()) {
				players.push([p.id, r2(p.position[0]), r2(p.position[1]), r2(p.position[2]), r2(p.yaw), p.health > 0 ? p.state : 'dead', p.health]);
			}
			// at: the server's clock in ms, so players can tell even ticks from uneven internet
			this.broadcast({ t: S.SNAPSHOT, at: Math.round(performance.now()), players });
		}
	}

	_send(h, msg) {
		if (h.closed) return;
		try {
			h.conn.send(msg);
		} catch {
			/* the transport reports the close separately */
		}
	}

	sendTo(id, msg) {
		const h = this.clients.get(id);
		if (h) this._send(h, msg);
	}

	broadcast(msg, except) {
		for (const h of this.clients.values()) if (h !== except) this._send(h, msg);
	}

	/** Add an authenticated player. If the same account is already in this game, the old connection is dropped. */
	join(conn, { id, name, appearance, isCreator = false }) {
		const old = this.clients.get(id);
		if (old) this.kick(old, 'You joined this game from somewhere else.');
		const h = { conn, id, name, isCreator, closed: false, inputs: new Bucket(LIMITS.inputsPerSecond, LIMITS.inputsPerSecond), chats: new Bucket(LIMITS.chatPerTenSeconds / 10, LIMITS.chatPerTenSeconds) };
		this.clients.set(id, h);
		const player = this.game.addPlayer({ id, name, appearance });
		const place = this.game.snapshotPlace();
		this._send(h, {
			t: S.WELCOME,
			you: { id, name, isCreator },
			// scripts run on the server only: never send their source to players
			place: { ...place, scripts: [] },
			players: [...this.game.playersById.values()].map((p) => this.game.publicPlayer(p)),
			walkSpeed: player.walkSpeed,
			jumpPower: player.jumpPower,
			tickRate: TICK_RATE,
		});
		this.broadcast({ t: S.JOINED, player: this.game.publicPlayer(player) }, h);
		return h;
	}

	leave(h) {
		if (h.closed) return;
		h.closed = true;
		if (this.clients.get(h.id) === h) {
			this.clients.delete(h.id);
			this.game.removePlayer(h.id);
			this.broadcast({ t: S.LEFT, id: h.id });
		}
	}

	kick(h, reason) {
		this._send(h, { t: S.KICK, reason });
		this.leave(h);
		try {
			h.conn.close();
		} catch {
			/* already closed */
		}
	}

	receive(h, msg) {
		if (h.closed || !msg) return;
		switch (msg.t) {
			case C.INPUT:
				if (!h.inputs.take()) return;
				this.game.move(h.id, msg.p, msg.r, msg.s);
				break;
			case C.CHAT: {
				const text = msg.text.replace(/[\u0000-\u001f\u007f]/g, '').trim();
				if (!text) return;
				if (!h.chats.take()) {
					this._send(h, { t: S.CHAT, system: true, text: 'You are sending messages too fast.' });
					return;
				}
				const filter = this.opts.filterChat ? this.opts.filterChat(h.id, text) : Promise.resolve(text);
				Promise.resolve(filter).then(
					(shown) => {
						if (h.closed) return;
						if (typeof shown !== 'string' || !shown) {
							this._send(h, { t: S.CHAT, system: true, text: 'Your message was not sent because it breaks the rules.' });
							return;
						}
						this.broadcast({ t: S.CHAT, from: h.id, name: h.name, text: shown });
						this.game.chat(h.id, shown);
					},
					() => this._send(h, { t: S.CHAT, system: true, text: 'Your message could not be sent.' }),
				);
				break;
			}
			case C.PING:
				this._send(h, { t: S.PONG, n: msg.n });
				break;
			case C.RESPAWN: {
				const p = this.game.playersById.get(h.id);
				if (p && p.health > 0) this.game.setPlayer(h.id, { health: 0 });
				break;
			}
			default:
				break;
		}
	}
}

module.exports = { Session, TICK_RATE };
