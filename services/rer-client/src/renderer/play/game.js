// Play mode: connects to a game server (or the builder's local test server), runs the local character with the
// shared engine physics, draws everyone, and shows chat, the player list, health and messages.
import * as THREE from 'three';
import { createWorld, makeRenderer, fitToCanvas } from '../common/world.js';
import { pictureLoader, accessoryLoader } from '../common/pictures.js';
import { Character } from '../common/character.js';
import { el } from '../ui.js';
import placeLib from 'rer-engine/src/place.js';
import physics from 'rer-engine/src/physics.js';
import protocol from 'rer-engine/src/protocol.js';

const { S, C, PROTOCOL_VERSION } = protocol;
const STEP = 1 / 60;
const INTERP_DELAY = 0.12; // seconds behind the newest snapshot for other players

export class GameView {
	/**
	 * @param {HTMLElement} container
	 * @param {{ address, ticket, title, site?: string, onExit(reason), local: boolean }} opts  site: the website
	 *   the game came from (for face and clothing pictures)
	 */
	constructor(container, opts) {
		this.opts = opts;
		this.container = container;
		this.keys = new Set();
		this.remotes = new Map(); // id -> { character, samples: [], info }
		this.players = new Map(); // id -> public info (name, stats, health)
		this.me = null;
		this.accum = 0;
		this.camYaw = 0;
		this.camPitch = 0.35;
		this.camDist = 16;
		this.lastSend = 0;
		this.seq = 0;
		this.disposed = false;
		this.ping = 0;
		this.loadPicture = pictureLoader(opts.site);
		this.loadAccessory = accessoryLoader(opts.site);
		try {
			this.buildDom();
		} catch (e) {
			if (this.root) this.root.remove();
			throw e;
		}
		this.connect();
	}

	// ------------------------------------------------------------------ DOM

	buildDom() {
		const root = (this.root = el('div', { class: 'game' }));
		this.canvas = el('canvas', { class: 'game-canvas', tabindex: '0' });
		this.loading = el('div', { class: 'overlay' }, el('div', { class: 'overlay-box' }, el('div', { class: 'spinner' }), (this.loadingText = el('p', {}, 'Connecting...'))));
		this.topLeft = el('div', { class: 'hud hud-top-left' },
			el('button', { class: 'btn small', onclick: () => this.toggleMenu() }, 'Menu'),
			(this.titleEl = el('span', { class: 'hud-title' }, this.opts.title || '')),
			(this.pingEl = el('span', { class: 'hud-ping' }, '')),
		);
		this.board = el('div', { class: 'hud hud-board' });
		this.chatLog = el('div', { class: 'chat-log' });
		this.chatInput = el('input', { class: 'chat-input', maxlength: '200', placeholder: 'Press / to chat' });
		this.chat = el('div', { class: 'hud hud-chat' }, this.chatLog, this.chatInput);
		this.banner = el('div', { class: 'hud hud-banner hidden' });
		this.healthFill = el('div', { class: 'health-fill' });
		this.health = el('div', { class: 'hud hud-health' }, this.healthFill);
		this.consoleEl = el('div', { class: 'hud hud-console hidden' }, el('div', { class: 'console-head' }, 'Script output (F9)'), (this.consoleLog = el('div', { class: 'console-log' })));
		this.menu = el('div', { class: 'overlay hidden' },
			el('div', { class: 'overlay-box menu' },
				el('h2', {}, 'Menu'),
				el('button', { class: 'btn', onclick: () => this.toggleMenu() }, 'Resume'),
				el('button', { class: 'btn', onclick: () => { this.send({ t: C.RESPAWN }); this.toggleMenu(); } }, 'Reset character'),
				el('button', { class: 'btn danger', onclick: () => this.exit(null) }, 'Leave game'),
				el('p', { class: 'muted' }, 'Move: WASD or arrows. Jump: Space. Camera: hold right mouse and drag, wheel to zoom. Chat: /'),
			),
		);
		root.append(this.canvas, this.topLeft, this.board, this.chat, this.banner, this.health, this.consoleEl, this.menu, this.loading);
		this.container.append(root);

		this.renderer = makeRenderer(this.canvas);
		this.world = createWorld(this.renderer);
		this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
		this.raycaster = new THREE.Raycaster();

		// input
		this.onKeyDown = (e) => {
			if (document.activeElement === this.chatInput) {
				if (e.key === 'Enter') {
					const text = this.chatInput.value.trim();
					if (text) this.send({ t: C.CHAT, text });
					this.chatInput.value = '';
					this.chatInput.blur();
					this.canvas.focus();
				} else if (e.key === 'Escape') {
					this.chatInput.blur();
					this.canvas.focus();
				}
				return;
			}
			if (e.key === '/' || e.key === 'Enter') {
				e.preventDefault();
				this.chatInput.focus();
				return;
			}
			if (e.key === 'Escape') return this.toggleMenu();
			if (e.key === 'F9' || e.key === '`') return this.consoleEl.classList.toggle('hidden');
			this.keys.add(e.code);
			if (e.code === 'Space') e.preventDefault();
		};
		this.onKeyUp = (e) => this.keys.delete(e.code);
		this.onBlur = () => this.keys.clear();
		window.addEventListener('keydown', this.onKeyDown);
		window.addEventListener('keyup', this.onKeyUp);
		window.addEventListener('blur', this.onBlur);
		let dragging = false;
		let lastX = 0;
		let lastY = 0;
		this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
		this.canvas.addEventListener('mousedown', (e) => {
			this.canvas.focus();
			if (e.button === 2) {
				dragging = true;
				lastX = e.clientX;
				lastY = e.clientY;
			}
		});
		this.onMouseUp = (e) => {
			if (e.button === 2) dragging = false;
		};
		this.onMouseMove = (e) => {
			if (!dragging) return;
			this.camYaw -= (e.clientX - lastX) * 0.006;
			this.camPitch = Math.max(-1.3, Math.min(1.45, this.camPitch + (e.clientY - lastY) * 0.005));
			lastX = e.clientX;
			lastY = e.clientY;
		};
		window.addEventListener('mouseup', this.onMouseUp);
		window.addEventListener('mousemove', this.onMouseMove);
		this.canvas.addEventListener('wheel', (e) => {
			this.camDist = Math.max(0.5, Math.min(80, this.camDist * (e.deltaY > 0 ? 1.12 : 0.89)));
		}, { passive: true });
	}

	toggleMenu() {
		this.menu.classList.toggle('hidden');
		this.keys.clear();
	}

	addChat(name, text, cls = '') {
		const line = el('div', { class: 'chat-line ' + cls });
		if (name) line.append(el('b', {}, name + ': '));
		line.append(document.createTextNode(text));
		this.chatLog.append(line);
		while (this.chatLog.childNodes.length > 80) this.chatLog.firstChild.remove();
		this.chatLog.scrollTop = this.chatLog.scrollHeight;
	}

	showBanner(text, seconds) {
		this.banner.textContent = text;
		this.banner.classList.remove('hidden');
		clearTimeout(this.bannerTimer);
		this.bannerTimer = setTimeout(() => this.banner.classList.add('hidden'), seconds * 1000);
	}

	renderBoard() {
		const statNames = [];
		for (const p of this.players.values()) for (const k of Object.keys(p.stats || {})) if (!statNames.includes(k)) statNames.push(k);
		const head = el('tr', {}, el('th', {}, `Players (${this.players.size})`), ...statNames.map((s) => el('th', {}, s)));
		const rows = [...this.players.values()]
			.sort((a, b) => (statNames[0] ? (Number(b.stats[statNames[0]]) || 0) - (Number(a.stats[statNames[0]]) || 0) : a.name.localeCompare(b.name)))
			.map((p) => el('tr', { class: this.me && p.id === this.me.id ? 'me' : '' }, el('td', {}, p.name), ...statNames.map((s) => el('td', {}, p.stats[s] === undefined ? '' : String(p.stats[s])))));
		this.board.replaceChildren(el('table', {}, head, ...rows));
	}

	renderHealth() {
		if (!this.me) return;
		const p = this.players.get(this.me.id);
		const frac = p ? Math.max(0, p.health / p.maxHealth) : 1;
		this.healthFill.style.width = frac * 100 + '%';
		this.healthFill.style.background = frac > 0.5 ? '#3ccf6a' : frac > 0.2 ? '#f0b429' : '#e5484d';
	}

	// ------------------------------------------------------------------ network

	connect() {
		let ws;
		try {
			ws = this.ws = new WebSocket(this.opts.address);
		} catch (e) {
			return this.exit('Could not connect to the game server.');
		}
		ws.onopen = () => {
			this.loadingText.textContent = 'Joining...';
			this.send({ t: C.HELLO, ticket: this.opts.ticket, version: PROTOCOL_VERSION });
		};
		ws.onmessage = (e) => {
			let m;
			try {
				m = JSON.parse(e.data);
			} catch {
				return;
			}
			this.handle(m);
		};
		ws.onclose = () => {
			if (!this.disposed) this.exit(this.kickReason || (this.me ? 'You were disconnected from the game.' : 'Could not connect to the game server.'));
		};
		this.pingTimer = setInterval(() => this.send({ t: C.PING, n: performance.now() }), 2000);
	}

	send(m) {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
	}

	handle(m) {
		switch (m.t) {
			case S.WELCOME:
				return this.onWelcome(m);
			case S.JOINED:
				this.addPlayer(m.player);
				this.addChat(null, `${m.player.name} joined.`, 'system');
				return this.renderBoard();
			case S.LEFT: {
				const r = this.remotes.get(m.id);
				if (r) {
					this.world.scene.remove(r.character.root);
					r.character.dispose();
					this.remotes.delete(m.id);
				}
				const p = this.players.get(m.id);
				if (p) this.addChat(null, `${p.name} left.`, 'system');
				this.players.delete(m.id);
				return this.renderBoard();
			}
			case S.SNAPSHOT:
				return this.onSnapshot(m);
			case S.PARTS:
				for (const p of m.added || []) this.upsertPart(p);
				for (const p of m.changed || []) this.upsertPart(p);
				for (const id of m.removed || []) {
					this.world.removePart(id);
					this.collision.remove(id);
					this.partsById.delete(id);
				}
				return;
			case S.CHAT:
				return m.system ? this.addChat(null, m.text, 'system') : this.addChat(m.name, m.text);
			case S.STATS: {
				const p = this.players.get(m.id);
				if (p) p.stats = m.stats;
				return this.renderBoard();
			}
			case S.TELEPORT:
				if (this.local) {
					this.local.position = m.p.slice();
					this.local.velocity = [0, 0, 0];
					this.local.grounded = false;
				}
				return;
			case S.HEALTH: {
				const p = this.players.get(m.id);
				if (p) {
					p.health = m.health;
					p.maxHealth = m.maxHealth;
				}
				if (this.me && m.id === this.me.id) this.renderHealth();
				return;
			}
			case S.MESSAGE:
				return this.showBanner(m.text, m.seconds || 4);
			case S.SETTINGS:
				this.settings = { ...this.settings, ...m.settings };
				return this.world.applySettings(this.settings);
			case S.PLAYER_SETTINGS:
				this.walkSpeed = m.walkSpeed;
				this.jumpPower = m.jumpPower;
				return;
			case S.LOG: {
				const line = el('div', { class: 'console-line ' + m.level }, `[${m.source}] ${m.text}`);
				this.consoleLog.append(line);
				while (this.consoleLog.childNodes.length > 300) this.consoleLog.firstChild.remove();
				this.consoleLog.scrollTop = this.consoleLog.scrollHeight;
				if (m.level === 'error') this.consoleEl.classList.remove('hidden');
				return;
			}
			case S.PONG:
				this.ping = Math.round(performance.now() - m.n);
				this.pingEl.textContent = `${this.ping} ms`;
				return;
			case S.KICK:
				this.kickReason = m.reason;
				return;
			default:
		}
	}

	upsertPart(p) {
		this.partsById.set(p.id, p);
		this.world.upsertPart(p);
		this.collision.update(p);
	}

	addPlayer(p) {
		this.players.set(p.id, { id: p.id, name: p.name, stats: p.stats || {}, health: p.health, maxHealth: p.maxHealth });
		if (this.me && p.id === this.me.id) return;
		if (this.remotes.has(p.id)) return;
		const character = new Character({ name: p.name, appearance: p.appearance, loadPicture: this.loadPicture, loadAccessory: this.loadAccessory });
		character.root.position.set(p.position[0], p.position[1], p.position[2]);
		this.world.scene.add(character.root);
		this.remotes.set(p.id, { character, samples: [] });
	}

	onWelcome(m) {
		const checked = placeLib.validatePlace(m.place);
		if (!checked.ok) return this.exit('This game could not be loaded: ' + checked.errors[0]);
		const place = checked.place;
		this.settings = place.settings;
		this.world.applySettings(place.settings);
		this.partsById = new Map(place.parts.map((p) => [p.id, p]));
		this.world.setParts(place.parts);
		this.collision = new physics.CollisionWorld(place.parts);
		this.me = m.you;
		this.walkSpeed = m.walkSpeed;
		this.jumpPower = m.jumpPower;
		if (place.name && !this.opts.title) this.titleEl.textContent = place.name;
		for (const p of m.players) this.addPlayer(p);
		const mine = m.players.find((p) => p.id === m.you.id);
		this.local = { position: mine.position.slice(), velocity: [0, 0, 0], grounded: false };
		const meInfo = mine;
		this.character = new Character({ name: meInfo.name, appearance: meInfo.appearance, showName: false, loadPicture: this.loadPicture, loadAccessory: this.loadAccessory });
		this.world.scene.add(this.character.root);
		this.loading.classList.add('hidden');
		if (m.you.isCreator) this.addChat(null, 'You made this place: press F9 to see script output.', 'system');
		this.renderBoard();
		this.renderHealth();
		this.canvas.focus();
		this.last = performance.now();
		const loop = () => {
			if (this.disposed) return;
			this.frame();
			this.raf = requestAnimationFrame(loop);
		};
		this.raf = requestAnimationFrame(loop);
	}

	onSnapshot(m) {
		const now = performance.now() / 1000;
		for (const [id, x, y, z, yaw, state, health] of m.players) {
			const p = this.players.get(id);
			if (p) p.health = health;
			const r = this.remotes.get(id);
			if (!r) continue;
			r.samples.push({ t: now, x, y, z, yaw, state });
			if (r.samples.length > 30) r.samples.shift();
		}
	}

	// ------------------------------------------------------------------ frame

	frame() {
		const now = performance.now();
		const dt = Math.min(0.1, (now - this.last) / 1000);
		this.last = now;
		fitToCanvas(this.renderer, this.camera);

		const meInfo = this.players.get(this.me.id);
		const dead = meInfo && meInfo.health <= 0;

		// input -> wanted direction relative to the camera
		const typing = document.activeElement === this.chatInput || !this.menu.classList.contains('hidden');
		let fwd = 0;
		let right = 0;
		if (!typing && !dead) {
			if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
			if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
			if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
			if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;
		}
		const sy = Math.sin(this.camYaw);
		const cy = Math.cos(this.camYaw);
		const move = [-sy * fwd + cy * right, -cy * fwd - sy * right];
		const jump = !typing && !dead && this.keys.has('Space');

		// fixed-step physics
		const settings = { ...this.settings, walkSpeed: this.walkSpeed, jumpPower: this.jumpPower };
		this.accum += dt;
		while (this.accum >= STEP) {
			physics.stepCharacter(this.collision, this.local, { move, jump }, settings, STEP);
			this.accum -= STEP;
		}
		const moving = Math.hypot(move[0], move[1]) > 0.01;
		if (moving) this.yaw = Math.atan2(-move[0], -move[1]);
		this.yaw = this.yaw || 0;
		let state = 'idle';
		if (dead) state = 'dead';
		else if (!this.local.grounded) state = this.local.velocity[1] > 0 ? 'jump' : 'fall';
		else if (moving) state = 'walk';

		// tell the server where we are, 20 times a second
		if (now - this.lastSend > 50 && !dead) {
			this.lastSend = now;
			const p = this.local.position;
			this.send({ t: C.INPUT, p: [round(p[0]), round(p[1]), round(p[2])], r: round(this.yaw), s: state, seq: ++this.seq });
		}

		// draw me
		const p = this.local.position;
		this.character.root.position.set(p[0], p[1], p[2]);
		this.character.root.rotation.y = lerpAngle(this.character.root.rotation.y, this.yaw, Math.min(1, dt * 15));
		this.character.animate(state, dt);

		// draw others, a little in the past so movement is smooth
		const renderT = now / 1000 - INTERP_DELAY;
		for (const r of this.remotes.values()) {
			const s = r.samples;
			if (!s.length) continue;
			let a = s[0];
			let b = s[s.length - 1];
			for (let i = 0; i < s.length - 1; i++) {
				if (s[i].t <= renderT && s[i + 1].t >= renderT) {
					a = s[i];
					b = s[i + 1];
					break;
				}
			}
			const k = b.t > a.t ? Math.max(0, Math.min(1, (renderT - a.t) / (b.t - a.t))) : 1;
			r.character.root.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
			r.character.root.rotation.y = lerpAngle(a.yaw, b.yaw, k);
			r.character.animate(b.state, dt);
		}

		// camera: orbit behind the head, pulled in when a wall is in the way
		const focus = new THREE.Vector3(p[0], p[1] + 4.3, p[2]);
		const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
		let dist = this.camDist;
		if (dist > 1) {
			this.raycaster.set(focus, dir);
			this.raycaster.far = dist;
			const hits = this.raycaster.intersectObjects(this.world.group.children, false).filter((h) => h.object.material.opacity > 0.5);
			if (hits.length) dist = Math.max(0.5, hits[0].distance - 0.4);
		}
		this.camera.position.copy(focus).addScaledVector(dir, dist);
		this.camera.lookAt(focus);
		this.character.setVisible(this.camDist > 1.5);
		if (this.camDist <= 1.5 && moving) this.yaw = this.camYaw;
		this.world.followSun(focus);
		this.renderer.render(this.world.scene, this.camera);
	}

	exit(reason) {
		if (this.disposed) return;
		this.disposed = true;
		cancelAnimationFrame(this.raf);
		clearInterval(this.pingTimer);
		clearTimeout(this.bannerTimer);
		window.removeEventListener('keydown', this.onKeyDown);
		window.removeEventListener('keyup', this.onKeyUp);
		window.removeEventListener('blur', this.onBlur);
		window.removeEventListener('mouseup', this.onMouseUp);
		window.removeEventListener('mousemove', this.onMouseMove);
		if (this.ws) {
			this.ws.onclose = null;
			this.ws.close();
		}
		this.world.setParts([]);
		this.renderer.dispose();
		this.root.remove();
		this.opts.onExit(reason);
	}
}

const round = (n) => Math.round(n * 100) / 100;

function lerpAngle(a, b, t) {
	let d = b - a;
	while (d > Math.PI) d -= Math.PI * 2;
	while (d < -Math.PI) d += Math.PI * 2;
	return a + d * t;
}

