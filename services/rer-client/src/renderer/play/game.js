// Play mode: connects to a game server (or the builder's local test server), runs the local character with the
// shared engine physics, draws everyone, and shows chat, the player list, health and messages.
import * as THREE from 'three';
import { createWorld, makeRenderer, fitToCanvas, studsEnabled, setStudsEnabled } from '../common/world.js';
import { sounds, soundEnabled, setSoundEnabled } from '../common/sounds.js';
import { pictureLoader, accessoryLoader } from '../common/pictures.js';
import { Character } from '../common/character.js';
import { AutoQuality } from './quality.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { el } from '../ui.js';
import placeLib from 'rer-engine/src/place.js';
import physics from 'rer-engine/src/physics.js';
import protocol from 'rer-engine/src/protocol.js';

const { S, C, PROTOCOL_VERSION } = protocol;
const STEP = 1 / 60;
const INTERP_DELAY = 0.1; // seconds behind the newest snapshot for other players, plus how uneven they arrive
const MAX_INTERP_DELAY = 0.4;

export class GameView {
	/**
	 * @param {HTMLElement} container
	 * @param {{ address, ticket, title, site?: string, onExit(reason), local: boolean }} opts  site: the website
	 *   the game came from (for face and clothing pictures); touch: show touch controls (default: on phones and tablets);
	 *   browser: running in a web browser rather than the app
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
		this.touch = opts.touch ?? isTouchDevice();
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
		const root = (this.root = el('div', { class: 'game classic' + (this.touch ? ' touch' : '') }));
		this.canvas = el('canvas', { class: 'game-canvas', tabindex: '0' });
		this.loading = el('div', { class: 'overlay classic-loading' },
			el('div', { class: 'classic-loading-box' },
				el('div', { class: 'classic-loading-title' }, this.opts.title || 'RE:R'),
				el('div', { class: 'classic-spinner' }),
				(this.loadingText = el('p', {}, 'Connecting...'))));
		// the classic bar in the top left: Menu, Help, Fullscreen
		const barButton = (label, onclick) => el('button', { class: 'classic-bar-btn', onclick: () => { sounds.click(); onclick(); } }, label);
		this.topLeft = el('div', { class: 'hud hud-top-left classic-bar' },
			barButton('Menu', () => this.toggleMenu()),
			barButton('Help', () => this.showPanel('help')),
			...(document.fullscreenEnabled || document.webkitFullscreenEnabled ? [barButton('Fullscreen', () => this.toggleFullscreen())] : []),
			(this.titleEl = el('span', { class: 'hud-title' }, this.opts.title || '')),
			(this.pingEl = el('span', { class: 'hud-ping' }, '')),
		);
		this.board = el('div', { class: 'hud hud-board classic-board' });
		this.chatLog = el('div', { class: 'chat-log' });
		this.chatInput = el('input', {
			class: 'chat-input',
			maxlength: '200',
			enterkeyhint: 'send',
			placeholder: this.touch ? 'Tap here to chat' : 'Click here or press "/" to chat',
		});
		this.chat = el('div', { class: 'hud hud-chat classic-chat' }, this.chatLog, this.chatInput);
		this.banner = el('div', { class: 'hud hud-banner classic-banner hidden' });
		this.healthFill = el('div', { class: 'health-fill' });
		this.health = el('div', { class: 'hud hud-health classic-health' },
			el('span', { class: 'classic-health-label' }, 'Health'),
			el('div', { class: 'classic-health-bar' }, this.healthFill));
		this.consoleEl = el('div', { class: 'hud hud-console hidden' }, el('div', { class: 'console-head' }, 'Script output (F9)'), (this.consoleLog = el('div', { class: 'console-log' })));
		// the Game Menu and its pages
		const menuButton = (label, onclick, cls = '') => el('button', { class: 'classic-menu-btn ' + cls, onclick: () => { sounds.click(); onclick(); } }, label);
		this.panels = {
			main: el('div', { class: 'classic-panel' },
				el('h2', {}, 'Game Menu'),
				menuButton('Reset Character', () => this.showPanel('reset')),
				menuButton('Settings', () => this.showPanel('settings')),
				menuButton('Help', () => this.showPanel('help')),
				menuButton('Leave Game', () => this.showPanel('leave')),
				menuButton('Resume Game', () => this.toggleMenu(), 'primary'),
			),
			reset: el('div', { class: 'classic-panel' },
				el('h2', {}, 'Reset Character?'),
				el('p', {}, 'Are you sure you want to reset your character?'),
				el('div', { class: 'classic-row' },
					menuButton('Yes', () => { this.send({ t: C.RESPAWN }); this.toggleMenu(); }, 'primary'),
					menuButton('No', () => this.showPanel('main'))),
			),
			leave: el('div', { class: 'classic-panel' },
				el('h2', {}, 'Leave Game?'),
				el('p', {}, 'Are you sure you want to leave this game?'),
				el('div', { class: 'classic-row' },
					menuButton('Leave', () => this.exit(null), 'danger'),
					menuButton('Stay', () => this.showPanel('main'))),
			),
			settings: el('div', { class: 'classic-panel' },
				el('h2', {}, 'Settings'),
				(this.soundButton = menuButton('', () => { setSoundEnabled(!soundEnabled()); this.renderSettings(); })),
				(this.studsButton = menuButton('', () => {
					setStudsEnabled(!studsEnabled());
					if (this.partsById) this.world.setParts([...this.partsById.values()]);
					this.renderSettings();
				})),
				(this.shadowButton = menuButton('', () => { this.shadows = !this.shadows; this.shadowsChosen = true; this.applyShadows(); this.renderSettings(); })),
				menuButton('Back', () => this.showPanel('main'), 'primary'),
			),
			help: el('div', { class: 'classic-panel wide' },
				el('h2', {}, 'Controls'),
				el('table', { class: 'classic-keys' },
					...(this.touch ? [
						['Left thumb', 'Walk (the stick appears where you touch)'],
						['Jump button', 'Jump'],
						['Drag with one finger', 'Turn the camera'],
						['Pinch with two fingers', 'Zoom (all the way in: first person)'],
						['Chat box', 'Chat'],
						['Menu', 'Game Menu'],
					] : [
						['W A S D / arrows', 'Walk'],
						['Space', 'Jump'],
						['Right mouse + drag', 'Turn the camera'],
						[', and .', 'Turn the camera 45 degrees'],
						['Mouse wheel / I and O', 'Zoom (all the way in: first person)'],
						['/', 'Chat'],
						['Esc', 'Game Menu'],
						['F9', 'Script output'],
					]).map(([k, v]) => el('tr', {}, el('td', { class: 'key' }, k), el('td', {}, v)))),
				menuButton('Back', () => (this.menuOpenedForHelp ? this.toggleMenu() : this.showPanel('main')), 'primary'),
			),
		};
		this.menu = el('div', { class: 'overlay classic-menu hidden' }, ...Object.values(this.panels));
		root.append(this.canvas);
		if (this.touch) {
			this.touchControls = new TouchControls(root, {
				enabled: () => this.menu.classList.contains('hidden'),
				onTurn: (dx, dy) => {
					this.camYaw -= dx * 0.008;
					this.camYawTarget = undefined;
					this.camPitch = Math.max(-1.3, Math.min(1.45, this.camPitch + dy * 0.006));
				},
				onZoom: (factor) => {
					this.camDist = Math.max(0.5, Math.min(80, this.camDist * factor));
				},
			});
			// tapping the game (not the chat box) puts the phone keyboard away
			this.touchControls.layer.addEventListener('pointerdown', () => {
				if (document.activeElement === this.chatInput) this.chatInput.blur();
			});
		}
		root.append(this.topLeft, this.board, this.chat, this.banner, this.health, this.consoleEl, this.menu, this.loading);
		this.container.append(root);
		// phones and tablets: shadows off at first (they cost a lot there); Settings can turn them on
		this.shadows = !this.touch;
		this.renderSettings();

		this.renderer = makeRenderer(this.canvas);
		this.world = createWorld(this.renderer, { batched: true, simple: this.touch });
		this.applyShadows();
		// slow device: fewer pixels, then no shadows (unless the player picked them)
		this.quality = new AutoQuality(this.renderer, {
			touch: this.touch,
			shadows: () => this.shadows && !this.shadowsChosen,
			setShadows: (on) => { this.shadows = on; this.applyShadows(); this.renderSettings(); },
		});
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
			if (!this.menu.classList.contains('hidden')) return;
			// classic camera keys
			if (e.code === 'KeyI') this.camDist = Math.max(0.5, this.camDist * 0.8);
			if (e.code === 'KeyO') this.camDist = Math.min(80, this.camDist * 1.25);
			if (e.code === 'Comma') this.camYawTarget = (this.camYawTarget ?? this.camYaw) + Math.PI / 4;
			if (e.code === 'Period') this.camYawTarget = (this.camYawTarget ?? this.camYaw) - Math.PI / 4;
			this.keys.add(e.code);
			if (e.code === 'Space') e.preventDefault();
		};
		this.onKeyUp = (e) => this.keys.delete(e.code);
		this.onBlur = () => {
			this.keys.clear();
			if (this.touchControls) this.touchControls.release();
		};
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
			this.camYawTarget = undefined;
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
		const open = this.menu.classList.toggle('hidden') === false;
		this.menuOpenedForHelp = false;
		if (open) this.showPanel('main');
		this.keys.clear();
		if (this.touchControls) this.touchControls.release();
	}

	/** Open the menu on one of its pages (main, reset, leave, settings, help). */
	showPanel(name) {
		if (this.menu.classList.contains('hidden')) {
			this.menu.classList.remove('hidden');
			this.menuOpenedForHelp = name === 'help';
			this.keys.clear();
		}
		for (const [k, panel] of Object.entries(this.panels)) panel.classList.toggle('hidden', k !== name);
	}

	renderSettings() {
		this.soundButton.textContent = 'Sound: ' + (soundEnabled() ? 'On' : 'Off');
		this.studsButton.textContent = 'Studs: ' + (studsEnabled() ? 'On' : 'Off');
		this.shadowButton.textContent = 'Shadows: ' + (this.shadows ? 'On' : 'Off');
	}

	applyShadows() {
		if (this.world) this.world.sun.castShadow = this.shadows;
	}

	toggleFullscreen() {
		// Safari on iPads only has the webkit names
		const d = document;
		const root = d.documentElement;
		const call = (fn, target) => {
			try {
				const p = fn && fn.call(target);
				if (p && p.catch) p.catch(() => {});
			} catch {
				// not allowed here
			}
		};
		if (d.fullscreenElement || d.webkitFullscreenElement) call(d.exitFullscreen || d.webkitExitFullscreen, d);
		else call(root.requestFullscreen || root.webkitRequestFullscreen, root);
	}

	addChat(name, text, cls = '') {
		const line = el('div', { class: 'chat-line ' + cls });
		if (name) line.append(el('b', { style: `color: ${nameColor(name)}` }, name + ': '));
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
		const head = el('tr', {}, el('th', {}, 'Player List'), ...statNames.map((s) => el('th', {}, s)));
		const rows = [...this.players.values()]
			.sort((a, b) => (statNames[0] ? (Number(b.stats[statNames[0]]) || 0) - (Number(a.stats[statNames[0]]) || 0) : a.name.localeCompare(b.name)))
			.map((p) => el('tr', { class: this.me && p.id === this.me.id ? 'me' : '' }, el('td', {}, p.name), ...statNames.map((s) => el('td', {}, p.stats[s] === undefined ? '' : String(p.stats[s])))));
		this.board.replaceChildren(el('table', {}, head, ...rows));
		// the health bar sits right under the player list
		this.root.style.setProperty('--board-h', this.board.offsetHeight + 6 + 'px');
	}

	renderHealth() {
		if (!this.me) return;
		const p = this.players.get(this.me.id);
		const frac = p ? Math.max(0, p.health / p.maxHealth) : 1;
		this.healthFill.style.width = frac * 100 + '%';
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
				if (m.system) return this.addChat(null, m.text, 'system');
				this.addChat(m.name, m.text);
				// and a speech bubble over the speaker
				if (this.me && m.from === this.me.id) {
					if (this.character) this.character.say(m.text);
				} else if (this.remotes.has(m.from)) this.remotes.get(m.from).character.say(m.text);
				return;
			case S.STATS: {
				const p = this.players.get(m.id);
				if (p) p.stats = m.stats;
				return this.renderBoard();
			}
			case S.TELEPORT:
				if (this.local) {
					this.local.position = m.p.slice();
					this.drawFrom = null; // jump there, don't glide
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
				this.pingEl.textContent = `${this.ping} ms, ${this.quality.fps || '-'} fps`;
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
		this.remotes.set(p.id, { id: p.id, character, samples: [] });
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
		if (m.you.isCreator) {
			this.addChat(null, this.touch ? 'You made this place: script errors will show up on screen.' : 'You made this place: press F9 to see script output.', 'system');
		}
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
		const arrived = performance.now() / 1000;
		// Place each snapshot by the server's clock, so other players move evenly even when the internet delivers
		// snapshots in bursts. The offset follows the fastest deliveries (and slowly the clocks' drift).
		let now = arrived;
		if (typeof m.at === 'number') {
			const offset = arrived - m.at / 1000;
			if (this.clockOffset === undefined || offset < this.clockOffset || offset > this.clockOffset + 2) this.clockOffset = offset;
			else this.clockOffset += 0.0005;
			now = m.at / 1000 + this.clockOffset;
			const late = arrived - now;
			this.jitter = Math.max(late, (this.jitter || 0) * 0.99);
		}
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
		this.quality.frame(now - this.last);
		const dt = Math.min(0.1, (now - this.last) / 1000);
		this.last = now;
		fitToCanvas(this.renderer, this.camera);

		const meInfo = this.players.get(this.me.id);
		const dead = meInfo && meInfo.health <= 0;
		if (dead && !this.wasDead) sounds.die();
		this.wasDead = dead;
		if (this.camYawTarget !== undefined) {
			const d = this.camYawTarget - this.camYaw;
			this.camYaw += d * Math.min(1, dt * 12);
			if (Math.abs(d) < 0.001) {
				this.camYaw = this.camYawTarget;
				this.camYawTarget = undefined;
			}
		}

		// input -> wanted direction relative to the camera
		const typing = document.activeElement === this.chatInput || !this.menu.classList.contains('hidden');
		let fwd = 0;
		let right = 0;
		if (!typing && !dead) {
			if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
			if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
			if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
			if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;
			if (this.touchControls) {
				fwd -= this.touchControls.move[1];
				right += this.touchControls.move[0];
			}
		}
		const sy = Math.sin(this.camYaw);
		const cy = Math.cos(this.camYaw);
		const move = [-sy * fwd + cy * right, -cy * fwd - sy * right];
		const jump = !typing && !dead && (this.keys.has('Space') || (this.touchControls && this.touchControls.jump));

		// fixed-step physics
		if (!dead) this.speed = this.local.velocity.slice(); // what the body parts fly off with
		const settings = { ...this.settings, walkSpeed: this.walkSpeed, jumpPower: this.jumpPower };
		this.accum += dt;
		while (this.accum >= STEP) {
			const wasGrounded = this.local.grounded;
			this.drawFrom = this.local.position.slice();
			physics.stepCharacter(this.collision, this.local, { move, jump }, settings, STEP);
			if (wasGrounded && jump && !this.local.grounded && this.local.velocity[1] > 0) sounds.jump();
			this.accum -= STEP;
		}
		const moving = Math.hypot(move[0], move[1]) > 0.05;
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

		// draw me: between the last two physics steps, so movement is smooth at any screen speed
		const p = this.local.position.map((v, k) => (this.drawFrom ? this.drawFrom[k] + (v - this.drawFrom[k]) * (this.accum / STEP) : v));
		this.character.root.position.set(p[0], p[1], p[2]);
		this.character.root.rotation.y = lerpAngle(this.character.root.rotation.y, this.yaw, Math.min(1, dt * 15));
		if (!this.character.onStep) this.character.onStep = () => sounds.step(1);
		this.character.animate(state, dt, { collision: this.collision, gravity: this.settings.gravity, velocity: this.speed });

		// draw others, a little in the past so movement is smooth
		const wantedDelay = Math.min(MAX_INTERP_DELAY, INTERP_DELAY + (this.jitter || 0));
		this.interpDelay = this.interpDelay === undefined ? wantedDelay : this.interpDelay + (wantedDelay - this.interpDelay) * Math.min(1, dt);
		const renderT = now / 1000 - this.interpDelay;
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
			// other players' sounds: quieter the further away they are, silent past 60 studs
			const near = () => Math.max(0, 1 - r.character.root.position.distanceTo(this.character.root.position) / 60);
			if (!r.character.onStep) r.character.onStep = () => sounds.step(near() * 0.7);
			if (b.state === 'jump' && r.character.state !== 'jump' && r.character.state !== 'fall') sounds.jump(near() * 0.8);
			if (b.state === 'dead' && r.character.state !== 'dead') sounds.die();
			if (b.state !== 'dead' && b.t > a.t) r.speed = [(b.x - a.x) / (b.t - a.t), (b.y - a.y) / (b.t - a.t), (b.z - a.z) / (b.t - a.t)];
			r.character.animate(b.state, dt, { collision: this.collision, gravity: this.settings.gravity, velocity: r.speed });
			const info = this.players.get(r.id);
			if (info && info.maxHealth) r.character.setHealth(info.health / info.maxHealth);
		}

		// camera: orbit behind the head, pulled in when a wall is in the way
		const focus = new THREE.Vector3(p[0], p[1] + 4.3, p[2]);
		const dir = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
		let dist = this.camDist;
		if (dist > 1) {
			this.raycaster.set(focus, dir);
			this.raycaster.far = dist;
			const wall = this.world.castRay(this.raycaster);
			if (wall !== null) dist = Math.max(0.5, wall - 0.4);
		}
		this.camera.position.copy(focus).addScaledVector(dir, dist);
		this.camera.lookAt(focus);
		this.character.setVisible(this.camDist > 1.5 || dead);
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

// classic chat: each player's name gets one of a few bright colours, picked from the name
const NAME_COLORS = ['#fd2943', '#01a2ff', '#02b857', '#a75eb8', '#f58225', '#f5cd30', '#e8b8c8', '#d7c59a'];
function nameColor(name) {
	let h = 0;
	for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
	return NAME_COLORS[h % NAME_COLORS.length];
}

function lerpAngle(a, b, t) {
	let d = b - a;
	while (d > Math.PI) d -= Math.PI * 2;
	while (d < -Math.PI) d += Math.PI * 2;
	return a + d * t;
}

