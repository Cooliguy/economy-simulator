'use strict';
// The game simulation for one running place: parts, players, scripts, touches, deaths and respawns.
// It has no networking: the game server instance and the client's offline play-test both wrap it and turn its
// events into messages. Everything that changes is reported through events:
//
//   'partAdded' (part)          'partChanged' (part)         'partRemoved' (id)
//   'teleport' (playerId, pos)  'health' (playerId, health, maxHealth)
//   'playerSettings' (playerId, { walkSpeed, jumpPower })     'settings' (settings)
//   'stats' (playerId, stats)   'chat' ({ system, text } )    'message' (playerId|null, text, seconds)
//   'kick' (playerId, reason)   'suspicious' (playerId, reason)   'log' (level, source, text)

const { EventEmitter } = require('events');
const placeLib = require('./place');
const { CollisionWorld, CHARACTER, checkMove } = require('./physics');
const { ScriptHost } = require('./scripting');

const RESPAWN_SECONDS = 4;
const TELEPORT_GRACE_MS = 1500;

class MemoryStore {
	constructor() {
		this.data = new Map();
	}
	async get(key) {
		return this.data.has(key) ? JSON.parse(this.data.get(key)) : null;
	}
	async set(key, value) {
		this.data.set(key, JSON.stringify(value));
		return value;
	}
	async increment(key, by) {
		const cur = this.data.has(key) ? JSON.parse(this.data.get(key)) : 0;
		const next = (typeof cur === 'number' ? cur : 0) + by;
		this.data.set(key, JSON.stringify(next));
		return next;
	}
}

class Game extends EventEmitter {
	/**
	 * @param {object} place  normalized place
	 * @param {object} [opts]
	 * @param {number|string} [opts.placeId]
	 * @param {object} [opts.store]   { get, set, increment } returning promises (saved data)
	 * @param {function} [opts.clock] ms clock
	 * @param {boolean} [opts.checkMovement] run the anti-cheat movement checks (server only)
	 * @param {number} [opts.sliceMs] script time slice
	 */
	constructor(place, opts = {}) {
		super();
		this.place = JSON.parse(JSON.stringify(place));
		this.placeId = opts.placeId ?? 0;
		this.clock = opts.clock || (() => Date.now());
		this.checkMovement = opts.checkMovement !== false;
		this.parts = new Map(this.place.parts.map((p) => [p.id, p]));
		this.solid = new CollisionWorld(this.place.parts);
		this.touchWorld = new CollisionWorld(this.place.parts.map((p) => ({ ...p, canCollide: true })));
		this.playersById = new Map();
		this.nextPartNumber = 1;
		this.store = opts.store || new MemoryStore();
		const game = this;
		this.scripts = new ScriptHost({
			place: this.place,
			sliceMs: opts.sliceMs,
			clock: this.clock,
			maxHeapMB: opts.maxHeapMB,
			log: (level, source, text) => this.emit('log', level, source, text),
			world: {
				placeId: this.placeId,
				store: this.store,
				newPartId: () => game._newPartId(),
				getPart: (id) => game.parts.get(id),
				allParts: () => [...game.parts.values()],
				createPart: (part) => game.addPart(part),
				updatePart: (id, part) => game.updatePart(id, part),
				destroyPart: (id) => game.removePart(id),
				players: () => [...game.playersById.values()],
				getPlayer: (id) => game.playersById.get(id),
				setPlayer: (id, changes) => game.setPlayer(id, changes),
				respawnPlayer: (id) => game.respawn(id),
				kickPlayer: (id, reason) => game.emit('kick', id, reason),
				messagePlayer: (id, text, seconds) => game.emit('message', id, text, seconds),
				systemChat: (text) => game.emit('chat', { system: true, text }),
				setStat: (id, name, value) => game.setStat(id, name, value),
				setSettings: (changes) => game.setSettings(changes),
			},
		});
	}

	start() {
		return this.scripts.start();
	}

	stop() {
		this.scripts.stop();
	}

	/** Call every server frame (about 20-30 times a second). */
	tick() {
		const now = this.clock();
		for (const p of this.playersById.values()) {
			if (p.health <= 0 && p.respawnAt && now >= p.respawnAt) this.respawn(p.id);
		}
		this.scripts.tick();
	}

	// ------------------------------------------------------------ parts

	_newPartId() {
		let id;
		do id = `n${this.nextPartNumber++}`;
		while (this.parts.has(id));
		return id;
	}

	addPart(part) {
		if (this.parts.size >= placeLib.LIMITS.maxParts) throw new Error(`too many parts (limit ${placeLib.LIMITS.maxParts})`);
		if (this.parts.has(part.id)) part = { ...part, id: this._newPartId() };
		this.parts.set(part.id, part);
		this.solid.update(part);
		this.touchWorld.update({ ...part, canCollide: true });
		this.emit('partAdded', part);
		return part;
	}

	updatePart(id, part) {
		if (!this.parts.has(id)) return;
		part = { ...part, id };
		this.parts.set(id, part);
		this.solid.update(part);
		this.touchWorld.update({ ...part, canCollide: true });
		this.emit('partChanged', part);
	}

	removePart(id) {
		if (!this.parts.delete(id)) return;
		this.solid.remove(id);
		this.touchWorld.remove(id);
		for (const p of this.playersById.values()) p.touching.delete(id);
		this.scripts.partRemoved(id);
		this.emit('partRemoved', id);
	}

	/** The current world as a place document (what a new player downloads). */
	snapshotPlace() {
		return { ...this.place, parts: [...this.parts.values()] };
	}

	// ------------------------------------------------------------ players

	addPlayer({ id, name, appearance }) {
		appearance = cleanAppearance(appearance);
		const s = this.place.settings;
		const position = placeLib.pickSpawn(this.snapshotPlace());
		const p = {
			id,
			name,
			appearance,
			position,
			yaw: 0,
			state: 'idle',
			health: s.maxHealth,
			maxHealth: s.maxHealth,
			walkSpeed: s.walkSpeed,
			jumpPower: s.jumpPower,
			stats: {},
			touching: new Set(),
			lastMoveAt: this.clock(),
			groundY: position[1],
			graceUntil: this.clock() + TELEPORT_GRACE_MS,
			respawnAt: 0,
			strikes: 0,
		};
		this.playersById.set(id, p);
		this.scripts.playerJoined(id);
		return p;
	}

	removePlayer(id) {
		if (!this.playersById.has(id)) return;
		this.scripts.playerLeft(id);
		this.playersById.delete(id);
	}

	/** Public view of a player for the network. */
	publicPlayer(p) {
		return { id: p.id, name: p.name, appearance: p.appearance, position: p.position, yaw: p.yaw, state: p.state, health: p.health, maxHealth: p.maxHealth, stats: p.stats };
	}

	/**
	 * A client reported where its character is. Returns true if accepted. When the move is not believable the
	 * player is put back where they were and a 'suspicious' event is emitted.
	 */
	move(id, position, yaw, state) {
		const p = this.playersById.get(id);
		if (!p) return false;
		const now = this.clock();
		if (p.health <= 0) {
			p.state = 'dead';
			return false;
		}
		const dt = (now - p.lastMoveAt) / 1000;
		const settings = { ...this.place.settings, walkSpeed: p.walkSpeed, jumpPower: p.jumpPower };
		if (this.checkMovement && now > p.graceUntil) {
			let verdict = checkMove(p.position, position, dt, settings);
			if (verdict.ok) {
				const supported = this._supported(position);
				if (supported) p.groundY = position[1];
				else {
					const jumpHeight = settings.gravity > 0 ? (settings.jumpPower * settings.jumpPower) / (2 * settings.gravity) : Infinity;
					if (position[1] - p.groundY > jumpHeight * 1.35 + CHARACTER.maxStepUp + 1.5) {
						verdict = { ok: false, reason: `airborne ${(position[1] - p.groundY).toFixed(1)} studs above the last ground (jump height ${jumpHeight.toFixed(1)})` };
					}
				}
			}
			if (!verdict.ok) {
				p.strikes++;
				this.emit('suspicious', id, verdict.reason);
				this.teleport(id, p.position);
				return false;
			}
		}
		p.position = [position[0], position[1], position[2]];
		p.yaw = yaw;
		p.state = state;
		p.lastMoveAt = now;
		if (position[1] < this.place.settings.fallHeight) {
			this.setPlayer(id, { health: 0 });
			return true;
		}
		this._updateTouches(p);
		return true;
	}

	_supported(feet) {
		const half = CHARACTER.halfExtents;
		const center = [feet[0], feet[1] + half[1] - 0.25, feet[2]];
		return this.solid.touching(center, half, 0.05).length > 0;
	}

	_updateTouches(p) {
		const half = CHARACTER.halfExtents;
		const center = [p.position[0], p.position[1] + half[1], p.position[2]];
		const now = new Set(this.touchWorld.touching(center, half, 0.15));
		for (const id of now) if (!p.touching.has(id)) this.scripts.touched(id, p.id);
		p.touching = now;
	}

	teleport(id, position) {
		const p = this.playersById.get(id);
		if (!p) return;
		p.position = position.slice();
		p.groundY = position[1];
		p.graceUntil = this.clock() + TELEPORT_GRACE_MS;
		p.lastMoveAt = this.clock();
		this.emit('teleport', id, p.position);
	}

	setPlayer(id, changes) {
		const p = this.playersById.get(id);
		if (!p) return;
		if (changes.position) this.teleport(id, changes.position);
		if (changes.maxHealth !== undefined) {
			p.maxHealth = changes.maxHealth;
			if (p.health > p.maxHealth) p.health = p.maxHealth;
			this.emit('health', id, p.health, p.maxHealth);
		}
		if (changes.health !== undefined && p.health > 0) {
			p.health = Math.min(changes.health, p.maxHealth);
			this.emit('health', id, p.health, p.maxHealth);
			if (p.health <= 0) {
				p.health = 0;
				p.state = 'dead';
				p.respawnAt = this.clock() + RESPAWN_SECONDS * 1000;
				this.scripts.playerDied(id);
			}
		}
		if (changes.walkSpeed !== undefined || changes.jumpPower !== undefined) {
			if (changes.walkSpeed !== undefined) p.walkSpeed = changes.walkSpeed;
			if (changes.jumpPower !== undefined) p.jumpPower = changes.jumpPower;
			p.graceUntil = this.clock() + TELEPORT_GRACE_MS;
			this.emit('playerSettings', id, { walkSpeed: p.walkSpeed, jumpPower: p.jumpPower });
		}
	}

	respawn(id) {
		const p = this.playersById.get(id);
		if (!p) return;
		p.health = p.maxHealth;
		p.state = 'idle';
		p.respawnAt = 0;
		p.touching = new Set();
		this.teleport(id, placeLib.pickSpawn(this.snapshotPlace()));
		this.emit('health', id, p.health, p.maxHealth);
		this.scripts.playerRespawned(id);
	}

	setStat(id, name, value) {
		const p = this.playersById.get(id);
		if (!p) return;
		if (value === null) delete p.stats[name];
		else p.stats[name] = value;
		this.emit('stats', id, { ...p.stats });
	}

	setSettings(changes) {
		const before = { ...this.place.settings };
		Object.assign(this.place.settings, changes);
		// players still on the old defaults follow the new ones
		for (const p of this.playersById.values()) {
			const c = {};
			if ('walkSpeed' in changes && p.walkSpeed === before.walkSpeed) c.walkSpeed = changes.walkSpeed;
			if ('jumpPower' in changes && p.jumpPower === before.jumpPower) c.jumpPower = changes.jumpPower;
			if (Object.keys(c).length) this.setPlayer(p.id, c);
		}
		this.emit('settings', { ...this.place.settings });
	}

	/** A player's chat line, already filtered. */
	chat(id, text) {
		this.scripts.playerChatted(id, text);
	}
}

/**
 * What a player looks like, as sent to every other player: body colours (#rrggbb) and the picture ids of the
 * face, shirt, pants and t-shirt they wear. Anything else is dropped, so a bad value never reaches other players.
 */
const COLOR_KEYS = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
const PICTURE_KEYS = ['face', 'shirt', 'pants', 'tshirt'];
const MAX_ACCESSORIES = 10;
const BODY_SLOTS = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

function cleanAppearance(a) {
	if (!a || typeof a !== 'object') return null;
	const out = {};
	for (const k of COLOR_KEYS) if (typeof a[k] === 'string' && /^#[0-9a-fA-F]{6}$/.test(a[k])) out[k] = a[k].toLowerCase();
	for (const k of PICTURE_KEYS) {
		const v = typeof a[k] === 'number' ? String(a[k]) : a[k];
		if (typeof v === 'string' && /^[1-9][0-9]{0,17}$/.test(v)) out[k] = v;
	}
	// worn accessories (hats and the like): item ids, comma-separated
	if (typeof a.accessories === 'string' && a.accessories.length <= 300) {
		const ids = [...new Set(a.accessories.split(',').filter((id) => /^[1-9][0-9]{0,17}$/.test(id)))].slice(0, MAX_ACCESSORIES);
		if (ids.length) out.accessories = ids.join(',');
	}
	// body parts that replace the plain ones: "slot:id" pairs, one per slot
	if (typeof a.bodyParts === 'string' && a.bodyParts.length <= 200) {
		const parts = {};
		for (const pair of a.bodyParts.split(',')) {
			const [slot, id] = pair.split(':');
			if (BODY_SLOTS.includes(slot) && /^[1-9][0-9]{0,17}$/.test(id || '')) parts[slot] = id;
		}
		const list = Object.entries(parts).map(([slot, id]) => slot + ':' + id);
		if (list.length) out.bodyParts = list.join(',');
	}
	// gear held in the hand, and its name for the backpack slot
	if (typeof a.gear === 'string' && /^[1-9][0-9]{0,17}$/.test(a.gear)) {
		out.gear = a.gear;
		if (typeof a.gearName === 'string') out.gearName = a.gearName.replace(/[\u0000-\u001f]/g, '').slice(0, 40);
	}
	return Object.keys(out).length ? out : null;
}

module.exports = { Game, MemoryStore, RESPAWN_SECONDS, cleanAppearance };
