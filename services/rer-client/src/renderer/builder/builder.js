// The builder: make and edit places. Parts, scripts and world settings; move/rotate/scale tools; undo; play-test on
// this computer; save to a file or publish to the website.
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createWorld, makeRenderer, fitToCanvas } from '../common/world.js';
import { el, modal, toast } from '../ui.js';
import { createScriptEditor } from './editor.js';
import { showHelp } from './help.js';
import { TOOLBOX, PALETTE } from './toolbox.js';
import { GameView } from '../play/game.js';
import placeLib from 'rer-engine/src/place.js';

const { LIMITS, MATERIALS, SHAPES, KINDS, DEFAULT_SETTINGS } = placeLib;
const DEG = Math.PI / 180;
const UNDO_LIMIT = 60;
const EXPLORER_LIMIT = 400;
const PANELS_KEY = 'rer.studio.panels';

// what Copy put aside; shared by every place opened in this window, so parts can move between places
let studioClipboard = null;
const readPanels = () => {
	try {
		return JSON.parse(localStorage.getItem(PANELS_KEY)) || {};
	} catch {
		return {};
	}
};

const NEW_SCRIPT = `-- Runs on the game server when it starts. Help > Scripting lists everything you can use.
game.onPlayerJoin(function(player)
  print(player.name .. " joined")
end)
`;

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const newId = (prefix) => prefix + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 7);
const isTyping = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

export class Builder {
	/**
	 * @param {HTMLElement} container
	 * @param {{ place: object, source: { kind: 'new'|'file'|'site', name?: string, origin?: string, placeId?: number },
	 *           playerName?: string, onExit(): void }} opts
	 */
	constructor(container, opts) {
		this.container = container;
		this.opts = opts;
		this.place = opts.place;
		this.source = opts.source;
		this.selection = null; // { type: 'part'|'script'|'settings', id? }
		this.undoStack = [];
		this.redoStack = [];
		this.dirty = false;
		this.tool = 'move';
		this.snap = 1;
		this.filter = '';
		this.keys = new Set();
		this.yaw = 0;
		this.pitch = -0.35;
		this.paused = false;
		this.disposed = false;
		this.editor = null; // { scriptId, cm }
		this.buildDom();
		try {
			this.buildScene();
		} catch (e) {
			window.removeEventListener('keydown', this.onKeyDown);
			window.removeEventListener('keyup', this.onKeyUp);
			window.removeEventListener('blur', this.onBlur);
			this.root.remove();
			throw e;
		}
		this.loadPlace(this.place, true);
		this.unsubLog = window.rer.onTestLog((m) => this.output(m.level, m.source, m.text));
		this.output('info', 'builder', 'Ready. Press Help for controls and the scripting guide.');
		this.last = performance.now();
		this.frame = requestAnimationFrame((t) => this.loop(t));
	}

	// ================================================================== DOM

	buildDom() {
		const btn = (label, onclick, title, cls = '') => el('button', { class: 'btn small ' + cls, onclick, title }, label);
		// a big ribbon button: a picture-like glyph over its label, like the old Studio's ribbon
		const big = (glyph, label, onclick, title, cls = '') => el('button', { class: 'rb-btn ' + cls, onclick, title },
			el('span', { class: 'rb-glyph' }, glyph), el('span', { class: 'rb-label' }, label));
		const group = (caption, ...items) => el('div', { class: 'rb-group' }, el('div', { class: 'rb-items' }, ...items), el('div', { class: 'rb-caption' }, caption));
		const stack = (...items) => el('div', { class: 'rb-stack' }, ...items);
		this.titleEl = el('span', { class: 'title' });
		this.toolButtons = {};
		const toolBtn = (tool, glyph, label, key) => {
			const b = big(glyph, label, () => this.setTool(tool), `${label} (${key})`);
			(this.toolButtons[tool] ||= []).push(b);
			return b;
		};
		this.snapSelect = el('select', { title: 'Move and scale in steps of', onchange: () => this.setSnap(Number(this.snapSelect.value)) },
			...[[1, 'Snap 1'], [0.5, 'Snap 0.5'], [0.25, 'Snap 0.25'], [0.1, 'Snap 0.1'], [0, 'Snap off']].map(([v, l]) => el('option', { value: String(v) }, l)));
		this.publishBtn = btn('Publish', () => this.publish(), 'Upload to the website as a new version', 'primary');

		// quick-access strip: file actions and the place's name
		this.bar = el('div', { class: 'studio-top' },
			el('span', { class: 'studio-brand' }, 'RE:R Studio'),
			btn('\u2190 Start Page', () => this.leave(), 'Back to the start page'),
			btn('New', () => this.newPlace(), 'Start a new place'),
			btn('Open file', () => this.openFile(), 'Open a .rerplace file'),
			btn('Save file', () => this.saveFile(), 'Save to a .rerplace file (Ctrl+S)'),
			this.publishBtn,
			btn('Undo', () => this.undo(), 'Undo (Ctrl+Z)'),
			btn('Redo', () => this.redo(), 'Redo (Ctrl+Y)'),
			this.titleEl,
			el('span', { class: 'grow' }),
			btn('Help', () => showHelp(), 'Controls and scripting guide'));

		// colour and material apply to the selected part
		this.materialSelect = el('select', { title: 'Material of the selected part', onchange: () => this.paint({ material: this.materialSelect.value }) },
			...MATERIALS.map((m) => el('option', { value: m }, m[0].toUpperCase() + m.slice(1))));
		this.colorSwatch = el('span', { class: 'rb-swatch' });
		this.anchorBtn = big('\u2693', 'Anchor', () => this.toggleAnchor(), 'Anchored parts stay where they are; others fall');
		const colorBtn = el('button', { class: 'rb-btn', title: 'Colour of the selected part', onclick: (e) => this.openPalette(e.currentTarget) },
			this.colorSwatch, el('span', { class: 'rb-label' }, 'Color \u25BE'));
		const shapeButtons = () => SHAPES.map((s) => btn(s[0].toUpperCase() + s.slice(1), () => this.insertPart({ shape: s }), `Insert a ${s}`));
		const playBtn = () => big('\u25B6', 'Play', () => this.playTest(), 'Play this place on this computer (F5)', 'good');

		const tabs = {
			Home: [
				group('Clipboard',
					big('\uD83D\uDCCB', 'Paste', () => this.paste(), 'Paste (Ctrl+V)'),
					stack(btn('Copy', () => this.copy(), 'Copy (Ctrl+C)'), btn('Cut', () => this.cut(), 'Cut (Ctrl+X)'), btn('Duplicate', () => this.duplicate(), 'Duplicate (Ctrl+D)'))),
				group('Tools',
					toolBtn('select', '\u2196', 'Select', 1), toolBtn('move', '\u2725', 'Move', 2), toolBtn('rotate', '\u21BB', 'Rotate', 3), toolBtn('scale', '\u2922', 'Scale', 4)),
				group('Insert',
					big('\u25A0', 'Part', () => this.insertPart({ shape: 'block' }), 'Insert a block'),
					stack(...shapeButtons().slice(1))),
				group('Edit', colorBtn, stack(this.materialSelect, this.snapSelect), this.anchorBtn),
				group('Test', playBtn()),
			],
			Model: [
				group('Parts', ...shapeButtons(),
					btn('Spawn', () => this.insertPart({ kind: 'spawn', shape: 'block', size: [6, 1, 6], color: '#e8e8e8', material: 'smooth', name: 'Spawn' }), 'Insert a spawn')),
				group('Advanced', big('\uD83D\uDCDC', 'Script', () => this.insertScript(), 'Insert a script'),
					big('\u2699', 'World', () => this.select({ type: 'settings' }), 'Gravity, sky and other world settings')),
				group('Models', big('\uD83E\uDDF0', 'Toolbox', () => this.togglePanel('toolbox', true), 'Ready-made models')),
			],
			Test: [
				group('Test', playBtn()),
				group('Output', big('\u2716', 'Clear', () => this.outputLog.replaceChildren(), 'Clear the output')),
			],
			View: [
				group('Show', ...['toolbox', 'explorer', 'properties', 'output'].map((p) => {
					const b = big('\u25A3', p[0].toUpperCase() + p.slice(1), () => this.togglePanel(p), `Show or hide ${p}`);
					b.dataset.panel = p;
					return b;
				})),
			],
		};
		this.tabBar = el('div', { class: 'rb-tabs' });
		this.ribbonBody = el('div', { class: 'rb-body' });
		this.showTab = (name) => {
			this.tab = name;
			this.tabBar.replaceChildren(...Object.keys(tabs).map((t) => el('button', { class: 'rb-tab' + (t === name ? ' active' : ''), onclick: () => this.showTab(t) }, t)));
			this.ribbonBody.replaceChildren(...tabs[name]);
			this.markTool();
			this.updateRibbon();
		};
		this.ribbon = el('div', { class: 'ribbon' }, this.tabBar, this.ribbonBody);

		this.toolboxPanel = el('div', { class: 'toolbox' },
			...TOOLBOX.map((m) => el('button', { class: 'toolbox-item', title: m.about, onclick: () => this.insertModel(m) },
				el('span', { class: 'toolbox-icon', style: `background:${m.icon}` }),
				el('span', { class: 'toolbox-name' }, m.name))));
		this.left = el('div', { class: 'builder-left' },
			el('div', { class: 'panel-head' }, 'Toolbox', el('button', { class: 'panel-x', title: 'Hide', onclick: () => this.togglePanel('toolbox', false) }, '\u00D7')),
			el('div', { class: 'note toolbox-note' }, 'Click a model to put it where the camera looks.'),
			this.toolboxPanel);

		this.filterInput = el('input', { placeholder: 'Search', oninput: () => { this.filter = this.filterInput.value.trim().toLowerCase(); this.renderExplorer(); } });
		this.explorer = el('div', { class: 'explorer' });
		this.explorerPane = el('div', { class: 'pane explorer-pane' },
			el('div', { class: 'panel-head' }, 'Explorer', el('button', { class: 'panel-x', title: 'Hide', onclick: () => this.togglePanel('explorer', false) }, '\u00D7')),
			el('div', { class: 'props' }, this.filterInput), this.explorer);

		this.canvas = el('canvas', { tabindex: '0' });
		this.viewport = el('div', { class: 'viewport' }, this.canvas,
			el('div', { class: 'viewport-hint' }, 'Right-drag: look \u00B7 WASD/QE: fly \u00B7 Click: select \u00B7 F: focus'));
		this.outputLog = el('div', { class: 'output-log' });
		this.outputEl = el('div', { class: 'output' },
			el('div', { class: 'panel-head' }, 'Output', el('span', { class: 'row' },
				el('button', { class: 'btn small', onclick: () => this.outputLog.replaceChildren() }, 'Clear'),
				el('button', { class: 'panel-x', title: 'Hide', onclick: () => this.togglePanel('output', false) }, '\u00D7'))),
			this.outputLog);
		this.center = el('div', { class: 'builder-center' }, this.viewport, this.outputEl);

		this.propsHead = el('div', { class: 'panel-head' }, 'Properties');
		this.props = el('div', { class: 'props' });
		this.propertiesPane = el('div', { class: 'pane properties-pane' }, this.propsHead, this.props);
		this.right = el('div', { class: 'builder-right' }, this.explorerPane, this.propertiesPane);

		this.body = el('div', { class: 'builder-body' }, this.left, this.center, this.right);
		this.root = el('div', { class: 'builder studio' }, this.bar, this.ribbon, this.body);
		this.container.append(this.root);
		this.panels = { toolbox: true, explorer: true, properties: true, output: true, ...readPanels() };
		this.showTab('Home');
		this.applyPanels();

		this.onKeyDown = (e) => this.handleKey(e, true);
		this.onKeyUp = (e) => this.handleKey(e, false);
		this.onBlur = () => this.keys.clear();
		window.addEventListener('keydown', this.onKeyDown);
		window.addEventListener('keyup', this.onKeyUp);
		window.addEventListener('blur', this.onBlur);
	}

	// ---------------------------------------------------------------- Studio panels, ribbon state, clipboard, toolbox

	markTool() {
		for (const [k, list] of Object.entries(this.toolButtons)) for (const b of list) b.classList.toggle('active', k === this.tool);
	}

	togglePanel(name, show = !this.panels[name]) {
		this.panels[name] = show;
		try {
			localStorage.setItem(PANELS_KEY, JSON.stringify(this.panels));
		} catch {}
		this.applyPanels();
	}

	applyPanels() {
		const p = this.panels;
		this.left.classList.toggle('hidden', !p.toolbox);
		this.explorerPane.classList.toggle('hidden', !p.explorer);
		this.propertiesPane.classList.toggle('hidden', !p.properties);
		this.right.classList.toggle('hidden', !p.explorer && !p.properties);
		this.outputEl.classList.toggle('hidden', !p.output);
		this.body.style.gridTemplateColumns = `${p.toolbox ? '210px ' : ''}1fr${p.explorer || p.properties ? ' 290px' : ''}`;
		this.center.style.gridTemplateRows = p.output ? '1fr auto' : '1fr';
		for (const b of this.ribbonBody.querySelectorAll('[data-panel]')) b.classList.toggle('active', !!p[b.dataset.panel]);
	}

	/** Show the selected part's colour, material and anchoring on the ribbon. */
	updateRibbon() {
		if (!this.colorSwatch) return;
		const part = this.selectedPart();
		this.colorSwatch.style.background = part ? part.color : 'transparent';
		this.materialSelect.disabled = !part;
		if (part) this.materialSelect.value = part.material;
		this.anchorBtn.classList.toggle('active', !!(part && part.anchored));
		this.anchorBtn.disabled = !part;
	}

	paint(changes) {
		const part = this.selectedPart();
		if (!part) return toast('Select a part first.', 'error');
		this.editPart(part.id, changes);
		this.renderProps();
		this.updateRibbon();
	}

	toggleAnchor() {
		const part = this.selectedPart();
		if (part) this.paint({ anchored: !part.anchored });
	}

	openPalette(anchor) {
		if (this.palette) return this.closePalette();
		const r = anchor.getBoundingClientRect();
		this.palette = el('div', { class: 'palette', style: `left:${r.left}px;top:${r.bottom + 2}px` },
			...PALETTE.map((c) => el('button', { class: 'palette-color', title: c, style: `background:${c}`, onclick: () => { this.closePalette(); this.paint({ color: c }); } })));
		document.body.append(this.palette);
		this.onPaletteAway = (e) => {
			if (this.palette && !this.palette.contains(e.target) && !anchor.contains(e.target)) this.closePalette();
		};
		setTimeout(() => window.addEventListener('pointerdown', this.onPaletteAway), 0);
	}

	closePalette() {
		if (this.palette) this.palette.remove();
		this.palette = null;
		if (this.onPaletteAway) window.removeEventListener('pointerdown', this.onPaletteAway);
	}

	copy() {
		const part = this.selectedPart();
		if (!part) return toast('Select a part to copy.', 'error');
		studioClipboard = JSON.parse(JSON.stringify(part));
		toast(`Copied ${part.name}`);
	}

	cut() {
		if (!this.selectedPart()) return toast('Select a part to cut.', 'error');
		this.copy();
		this.deleteSelection();
	}

	/** Paste the copied part (from this or another place) on top of the selection, or where the camera looks. */
	paste() {
		if (!studioClipboard) return toast('Copy a part first.', 'error');
		const target = this.selectedPart();
		if (target) {
			const copy = { ...studioClipboard, position: [target.position[0], round(target.position[1] + target.size[1] / 2 + studioClipboard.size[1] / 2), target.position[2]] };
			return this.addParts([copy]);
		}
		this.insertPart({ ...studioClipboard });
	}

	/** Add parts in one undo step, with fresh ids, and select the first. */
	addParts(list) {
		if (this.place.parts.length + list.length > LIMITS.maxParts) return toast(`A place can have at most ${LIMITS.maxParts} parts.`, 'error');
		const errors = [];
		const parts = list.map((p) => placeLib.normalizePart({ ...p, id: newId('p') }, errors));
		if (errors.length) return toast(errors[0], 'error');
		this.change(() => this.place.parts.push(...parts));
		this.select({ type: 'part', id: parts[0].id });
		if (this.tool === 'select') this.setTool('move');
	}

	/** Toolbox: put a model's parts on the surface the camera looks at. */
	insertModel(model) {
		this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
		const hit = this.raycaster.intersectObjects(this.world.group.children, false)[0];
		const at = hit && hit.distance < 300 ? hit.point : this.camera.position.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).multiplyScalar(40));
		const g = this.snap || 0.001;
		const snapTo = (n) => round(Math.round(n / g) * g);
		const base = [snapTo(at.x), round(at.y), snapTo(at.z)];
		this.addParts(model.parts.map((p) => ({
			...p,
			position: [round(base[0] + p.position[0]), round(base[1] + p.position[1]), round(base[2] + p.position[2])],
		})));
		this.output('info', 'studio', `Inserted ${model.name} (${model.parts.length} parts)`);
	}

	updateTitle() {
		const where = this.source.kind === 'site' ? ` \u2014 place ${this.source.placeId}` : this.source.kind === 'file' ? ` \u2014 ${this.source.name}` : '';
		this.titleEl.textContent = (this.dirty ? '\u2022 ' : '') + this.place.name + where;
		this.titleEl.title = this.titleEl.textContent;
	}

	output(level, source, text) {
		const line = el('div', { class: 'console-line ' + level }, `${new Date().toLocaleTimeString()}  [${source}] ${text}`);
		this.outputLog.append(line);
		while (this.outputLog.childElementCount > 500) this.outputLog.firstChild.remove();
		this.outputLog.scrollTop = this.outputLog.scrollHeight;
	}

	// ================================================================== 3D

	buildScene() {
		this.renderer = makeRenderer(this.canvas);
		this.world = createWorld(this.renderer);
		this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
		this.camera.rotation.order = 'YXZ';
		this.camera.position.set(0, 30, 60);
		this.raycaster = new THREE.Raycaster();

		this.grid = new THREE.GridHelper(512, 128, 0x000000, 0x000000);
		this.grid.material.transparent = true;
		this.grid.material.opacity = 0.12;
		this.grid.position.y = 0.02;
		this.world.scene.add(this.grid);

		this.gizmo = new TransformControls(this.camera, this.canvas);
		this.gizmo.setSpace('local');
		this.world.scene.add(this.gizmo.getHelper());
		this.gizmo.addEventListener('dragging-changed', (e) => {
			this.dragging = e.value;
			if (e.value) this.dragStart = placeLib.serializePlace(this.place);
			else this.finishDrag();
		});
		this.gizmo.addEventListener('objectChange', () => this.gizmoMoved());
		this.setSnap(1);
		this.setTool('move');

		this.selectionLines = null;

		// mouse: right button looks around, left click selects
		this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
		this.canvas.addEventListener('pointerdown', (e) => {
			this.canvas.focus();
			if (e.button === 2) {
				this.looking = true;
				this.lookX = e.clientX;
				this.lookY = e.clientY;
				this.canvas.setPointerCapture(e.pointerId);
			} else if (e.button === 0 && !(this.gizmo.object && this.gizmo.axis)) {
				this.clickX = e.clientX;
				this.clickY = e.clientY;
			}
		});
		this.canvas.addEventListener('pointermove', (e) => {
			if (!this.looking) return;
			this.yaw -= (e.clientX - this.lookX) * 0.005;
			this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - (e.clientY - this.lookY) * 0.005));
			this.lookX = e.clientX;
			this.lookY = e.clientY;
		});
		this.canvas.addEventListener('pointerup', (e) => {
			if (e.button === 2) this.looking = false;
			if (e.button === 0 && !this.dragging && this.clickX !== undefined && Math.hypot(e.clientX - this.clickX, e.clientY - this.clickY) < 5) this.pick(e);
			this.clickX = undefined;
		});
		this.canvas.addEventListener('wheel', (e) => {
			e.preventDefault();
			const dir = new THREE.Vector3();
			this.camera.getWorldDirection(dir);
			this.camera.position.addScaledVector(dir, -Math.sign(e.deltaY) * (e.shiftKey ? 20 : 6));
		}, { passive: false });
	}

	loop(t) {
		if (this.disposed) return;
		this.frame = requestAnimationFrame((n) => this.loop(n));
		const dt = Math.min(0.1, (t - this.last) / 1000);
		this.last = t;
		if (this.paused) return;
		this.fly(dt);
		this.camera.rotation.set(this.pitch, this.yaw, 0);
		if (this.selectionLines) {
			const mesh = this.world.parts.get(this.selection && this.selection.id);
			if (mesh) {
				mesh.updateMatrixWorld();
				this.selectionLines.matrix.copy(mesh.matrixWorld);
			}
		}
		this.world.followSun(this.camera.position);
		fitToCanvas(this.renderer, this.camera);
		this.renderer.render(this.world.scene, this.camera);
	}

	fly(dt) {
		if (document.activeElement !== this.canvas || this.keys.has('Control')) return;
		const speed = (this.keys.has('Shift') ? 90 : 30) * dt;
		const forward = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
		const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
		const k = (c) => this.keys.has(c);
		const move = new THREE.Vector3();
		if (k('w')) move.add(forward);
		if (k('s')) move.sub(forward);
		if (k('d')) move.add(right);
		if (k('a')) move.sub(right);
		if (k('e')) move.y += 1;
		if (k('q')) move.y -= 1;
		if (move.lengthSq()) this.camera.position.addScaledVector(move.normalize(), speed);
	}

	pick(e) {
		const rect = this.canvas.getBoundingClientRect();
		const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(ndc, this.camera);
		const hit = this.raycaster.intersectObjects(this.world.group.children, false)[0];
		this.select(hit ? { type: 'part', id: hit.object.userData.partId } : null);
	}

	focusSelection() {
		const part = this.selectedPart();
		if (!part) return;
		const reach = Math.max(...part.size) * 1.5 + 8;
		const dir = new THREE.Vector3();
		this.camera.getWorldDirection(dir);
		const target = new THREE.Vector3(...part.position);
		this.camera.position.copy(target).addScaledVector(dir, -reach);
	}

	setTool(tool) {
		this.tool = tool;
		this.markTool();
		if (tool === 'select') this.gizmo.detach();
		else {
			this.gizmo.setMode(tool === 'move' ? 'translate' : tool);
			this.attachGizmo();
		}
	}

	setSnap(v) {
		this.snap = v;
		this.snapSelect.value = String(v);
		this.gizmo.setTranslationSnap(v || null);
		this.gizmo.setScaleSnap(v || null);
		this.gizmo.setRotationSnap(v ? 15 * DEG : null);
	}

	attachGizmo() {
		const mesh = this.selection && this.selection.type === 'part' ? this.world.parts.get(this.selection.id) : null;
		if (mesh && this.tool !== 'select') this.gizmo.attach(mesh);
		else this.gizmo.detach();
	}

	/** The gizmo changed the mesh: copy it into the part (live), clamped to the place limits. */
	gizmoMoved() {
		const part = this.selectedPart();
		const mesh = part && this.world.parts.get(part.id);
		if (!mesh) return;
		const lim = LIMITS.maxCoordinate;
		const clampPos = (n) => round(Math.max(-lim, Math.min(lim, n)));
		const clampSize = (n) => round(Math.max(LIMITS.minSize, Math.min(LIMITS.maxSize, Math.abs(n))));
		part.position = [clampPos(mesh.position.x), clampPos(mesh.position.y), clampPos(mesh.position.z)];
		part.size = [clampSize(mesh.scale.x), clampSize(mesh.scale.y), clampSize(mesh.scale.z)];
		const r = mesh.rotation;
		part.rotation = [round(r.x / DEG, 2), round(r.y / DEG, 2), round(r.z / DEG, 2)];
		mesh.position.set(...part.position);
		mesh.scale.set(...part.size);
		this.renderProps(true);
	}

	finishDrag() {
		const before = this.dragStart;
		this.dragStart = null;
		if (!before) return;
		if (before !== placeLib.serializePlace(this.place)) {
			this.pushUndo(before);
			this.markDirty();
			const part = this.selectedPart();
			if (part) this.world.upsertPart(part); // refresh textures for the new size
		}
	}

	updateSelectionLines() {
		if (this.selectionLines) {
			this.world.scene.remove(this.selectionLines);
			this.selectionLines.geometry.dispose();
			this.selectionLines.material.dispose();
			this.selectionLines = null;
		}
		const mesh = this.selection && this.selection.type === 'part' ? this.world.parts.get(this.selection.id) : null;
		if (!mesh) return;
		const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), new THREE.LineBasicMaterial({ color: 0x00a2ff, depthTest: false, transparent: true }));
		lines.matrixAutoUpdate = false;
		lines.renderOrder = 10;
		this.selectionLines = lines;
		this.world.scene.add(lines);
	}

	// ================================================================== place + selection

	loadPlace(place, fresh) {
		this.place = place;
		this.world.applySettings(place.settings);
		// update meshes in place: only parts that changed look get new materials
		const ids = new Set(place.parts.map((p) => p.id));
		for (const id of [...this.world.parts.keys()]) if (!ids.has(id)) this.world.removePart(id);
		for (const p of place.parts) this.world.upsertPart(p);
		if (fresh) {
			this.undoStack = [];
			this.redoStack = [];
			this.dirty = false;
			const spawn = place.parts.find((p) => p.kind === 'spawn');
			const c = spawn ? spawn.position : [0, 0, 0];
			this.camera.position.set(c[0], c[1] + 25, c[2] + 45);
			this.yaw = 0;
			this.pitch = -0.45;
		}
		if (this.selection && !this.selectionExists(this.selection)) this.selection = null;
		this.select(this.selection);
		this.renderExplorer();
		this.updateTitle();
		this.publishBtn.disabled = this.source.kind !== 'site';
		this.publishBtn.title = this.source.kind === 'site' ? `Upload to ${this.source.origin} as a new version of place ${this.source.placeId}` : 'Open one of your places from the home screen to publish';
	}

	selectionExists(sel) {
		if (sel.type === 'part') return this.place.parts.some((p) => p.id === sel.id);
		if (sel.type === 'script') return this.place.scripts.some((s) => s.id === sel.id);
		return sel.type === 'settings';
	}

	selectedPart() {
		return this.selection && this.selection.type === 'part' ? this.place.parts.find((p) => p.id === this.selection.id) : null;
	}

	selectedScript() {
		return this.selection && this.selection.type === 'script' ? this.place.scripts.find((s) => s.id === this.selection.id) : null;
	}

	select(sel) {
		this.selection = sel;
		this.attachGizmo();
		this.updateSelectionLines();
		this.renderProps();
		this.updateRibbon();
		for (const item of this.explorer.querySelectorAll('.tree-item')) {
			item.classList.toggle('selected', !!sel && item.dataset.type === sel.type && (item.dataset.id || undefined) === sel.id);
		}
	}

	markDirty() {
		this.dirty = true;
		this.updateTitle();
	}

	/** Save the state before a change so it can be undone. Pass the serialized "before" if it was taken earlier. */
	pushUndo(before = placeLib.serializePlace(this.place)) {
		this.undoStack.push(before);
		if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
		this.redoStack = [];
	}

	/** Run a change with undo, dirty marking and a redraw. */
	change(fn) {
		this.closeEditor();
		this.pushUndo();
		fn();
		this.markDirty();
		this.loadPlace(this.place, false);
		this.updateRibbon();
	}

	undo() {
		this.closeEditor();
		if (!this.undoStack.length) return toast('Nothing to undo');
		this.redoStack.push(placeLib.serializePlace(this.place));
		this.loadPlace(placeLib.parsePlace(this.undoStack.pop()), false);
		this.markDirty();
	}

	redo() {
		this.closeEditor();
		if (!this.redoStack.length) return toast('Nothing to redo');
		this.undoStack.push(placeLib.serializePlace(this.place));
		this.loadPlace(placeLib.parsePlace(this.redoStack.pop()), false);
		this.markDirty();
	}

	// ================================================================== explorer

	renderExplorer() {
		const f = this.filter;
		const sel = this.selection;
		const item = (type, id, label, kind, extraCls = '') =>
			el('div', {
				class: 'tree-item ' + extraCls + (sel && sel.type === type && sel.id === id ? ' selected' : ''),
				'data-type': type,
				'data-id': id,
				onclick: () => this.select(type === 'settings' ? { type } : { type, id }),
				ondblclick: () => (type === 'script' ? this.openEditor(id) : type === 'part' ? this.focusSelection() : null),
			}, label, kind ? el('span', { class: 'kind' }, kind) : null);

		const parts = this.place.parts.filter((p) => !f || p.name.toLowerCase().includes(f));
		const scripts = this.place.scripts.filter((s) => !f || s.name.toLowerCase().includes(f));
		const nodes = [
			item('settings', undefined, 'World settings'),
			el('div', { class: 'tree-group' }, `Scripts (${this.place.scripts.length})`),
			...scripts.map((s) => item('script', s.id, s.name, s.enabled ? '' : 'off', s.enabled ? '' : 'disabled')),
			el('div', { class: 'tree-group' }, `Parts (${this.place.parts.length})`),
			...parts.slice(0, EXPLORER_LIMIT).map((p) => item('part', p.id, p.name, p.kind === 'spawn' ? 'spawn' : p.shape === 'block' ? '' : p.shape)),
		];
		if (parts.length > EXPLORER_LIMIT) nodes.push(el('div', { class: 'tree-group' }, `${parts.length - EXPLORER_LIMIT} more: use Search`));
		this.explorer.replaceChildren(...nodes);
	}

	// ================================================================== properties

	renderProps(liveOnly = false) {
		const part = this.selectedPart();
		if (liveOnly) {
			// only refresh the transform fields while dragging (keeps focus elsewhere intact)
			if (!part || !this.vecInputs) return;
			for (const key of ['position', 'size', 'rotation']) this.vecInputs[key].forEach((input, i) => (input.value = String(part[key][i])));
			return;
		}
		this.vecInputs = null;
		const sel = this.selection;
		if (!sel) {
			this.propsHead.textContent = 'Properties';
			return this.props.replaceChildren(el('div', { class: 'note' }, 'Select a part, a script or World settings.'));
		}
		if (sel.type === 'part' && part) return this.renderPartProps(part);
		if (sel.type === 'script') {
			const script = this.selectedScript();
			if (script) return this.renderScriptProps(script);
		}
		if (sel.type === 'settings') return this.renderSettingsProps();
		this.props.replaceChildren();
	}

	row(label, input) {
		return el('div', { class: 'prop' }, el('label', { title: label }, label), input);
	}

	/** Apply a part change from the properties panel; refuses values the place format would reject. */
	editPart(id, changes) {
		const current = this.place.parts.find((p) => p.id === id);
		if (!current) return;
		const errors = [];
		const next = placeLib.normalizePart({ ...current, ...changes }, errors);
		if (errors.length) {
			toast(errors[0].replace(/^parts\[0\]\./, ''), 'error');
			return this.renderProps();
		}
		this.change(() => Object.assign(current, next));
	}

	renderPartProps(part) {
		this.propsHead.textContent = part.kind === 'spawn' ? 'Spawn' : 'Part';
		const id = part.id;
		const text = (key, max = LIMITS.maxNameLength) => el('input', { value: part[key], maxlength: String(max), onchange: (e) => this.editPart(id, { [key]: e.target.value }) });
		const select = (key, list) => el('select', { onchange: (e) => this.editPart(id, { [key]: e.target.value }) }, ...list.map((v) => el('option', { value: v, selected: part[key] === v }, v)));
		const check = (key) => el('input', { type: 'checkbox', checked: part[key], onchange: (e) => this.editPart(id, { [key]: e.target.checked }) });
		this.vecInputs = {};
		const vec = (key, step) => {
			const inputs = [0, 1, 2].map((i) => el('input', {
				type: 'number', step: String(step), value: String(part[key][i]), title: 'XYZ'[i],
				onchange: (e) => {
					const n = Number(e.target.value);
					if (!Number.isFinite(n)) return this.renderProps();
					const v = part[key].slice();
					v[i] = n;
					this.editPart(id, { [key]: v });
				},
			}));
			this.vecInputs[key] = inputs;
			return el('div', { class: 'vec' }, ...inputs);
		};
		this.props.replaceChildren(
			this.row('Name', text('name')),
			this.row('Kind', select('kind', KINDS)),
			this.row('Shape', select('shape', SHAPES)),
			this.row('Position', vec('position', 1)),
			this.row('Size', vec('size', 1)),
			this.row('Rotation', vec('rotation', 15)),
			this.row('Color', el('input', { type: 'color', value: part.color, onchange: (e) => this.editPart(id, { color: e.target.value }) })),
			this.row('Material', select('material', MATERIALS)),
			this.row('Transparency', el('input', { type: 'number', min: '0', max: '1', step: '0.1', value: String(part.transparency), onchange: (e) => this.editPart(id, { transparency: Number(e.target.value) }) })),
			this.row('Can collide', check('canCollide')),
			this.row('Anchored', check('anchored')),
			this.row('Tags', el('input', {
				value: part.tags.join(' '), placeholder: 'words for scripts',
				onchange: (e) => this.editPart(id, { tags: e.target.value.split(/[\s,]+/).filter(Boolean) }),
			})),
			this.row('Id', el('input', { value: part.id, readonly: true, title: 'Scripts can use world.get(id)' })),
			el('div', { class: 'row wrap' },
				el('button', { class: 'btn small', onclick: () => this.duplicate() }, 'Duplicate'),
				el('button', { class: 'btn small danger', onclick: () => this.deleteSelection() }, 'Delete')),
		);
	}

	renderScriptProps(script) {
		this.propsHead.textContent = 'Script';
		const id = script.id;
		const set = (changes) => this.change(() => Object.assign(this.place.scripts.find((s) => s.id === id), changes));
		this.props.replaceChildren(
			this.row('Name', el('input', { value: script.name, maxlength: String(LIMITS.maxNameLength), onchange: (e) => set({ name: e.target.value.trim().slice(0, LIMITS.maxNameLength) || 'Script' }) })),
			this.row('Enabled', el('input', { type: 'checkbox', checked: script.enabled, onchange: (e) => set({ enabled: e.target.checked }) })),
			el('div', { class: 'note' }, `${new TextEncoder().encode(script.source).length.toLocaleString()} bytes (limit ${LIMITS.maxScriptBytes / 1024} KB)`),
			el('div', { class: 'row wrap' },
				el('button', { class: 'btn small primary', onclick: () => this.openEditor(id) }, 'Edit script'),
				el('button', { class: 'btn small danger', onclick: () => this.deleteSelection() }, 'Delete')),
		);
	}

	renderSettingsProps() {
		this.propsHead.textContent = 'World settings';
		const s = this.place.settings;
		const set = (key, value) => {
			const merged = { ...s, [key]: value };
			const r = placeLib.validatePlace({ format: placeLib.FORMAT, version: placeLib.VERSION, settings: merged });
			if (!r.ok) {
				toast(r.errors[0], 'error');
				return this.renderProps();
			}
			this.change(() => (this.place.settings = r.place.settings));
		};
		const num = (key, step = 1) => el('input', { type: 'number', step: String(step), value: String(s[key]), onchange: (e) => set(key, Number(e.target.value)) });
		const color = (key) => el('input', { type: 'color', value: s[key], onchange: (e) => set(key, e.target.value) });
		this.props.replaceChildren(
			this.row('Place name', el('input', {
				value: this.place.name, maxlength: String(LIMITS.maxNameLength),
				onchange: (e) => this.change(() => (this.place.name = e.target.value.trim().slice(0, LIMITS.maxNameLength) || 'Place')),
			})),
			this.row('Gravity', num('gravity', 10)),
			this.row('Walk speed', num('walkSpeed')),
			this.row('Jump power', num('jumpPower', 5)),
			this.row('Max health', num('maxHealth', 10)),
			this.row('Fall height', num('fallHeight', 10)),
			this.row('Sky', color('skyColor')),
			this.row('Ambient', color('ambientColor')),
			this.row('Fog', color('fogColor')),
			this.row('Fog end', num('fogEnd', 100)),
			el('div', { class: 'note' }, 'Fall height: players below this height die. The place name is only shown in the builder; the website keeps its own game name.'),
			el('button', { class: 'btn small', onclick: () => this.change(() => (this.place.settings = { ...DEFAULT_SETTINGS })) }, 'Reset to defaults'),
		);
	}

	// ================================================================== editing actions

	insertPart(props) {
		if (this.place.parts.length >= LIMITS.maxParts) return toast(`A place can have at most ${LIMITS.maxParts} parts.`, 'error');
		const size = props.size || (props.shape === 'ball' ? [4, 4, 4] : props.shape === 'cylinder' ? [4, 4, 4] : [4, 1, 2]);
		// drop it where the camera looks: on the surface it points at, or 30 studs ahead
		this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
		const hit = this.raycaster.intersectObjects(this.world.group.children, false)[0];
		const at = hit && hit.distance < 300 ? hit.point : this.camera.position.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).multiplyScalar(30));
		const g = this.snap || 0.001;
		const snapTo = (n) => round(Math.round(n / g) * g);
		// on a surface: rest on top of it; in the air: just float there
		const position = [snapTo(at.x), hit ? round(at.y + size[1] / 2) : snapTo(at.y), snapTo(at.z)];
		const errors = [];
		const part = placeLib.normalizePart({ id: newId('p'), name: props.name || props.shape[0].toUpperCase() + props.shape.slice(1), color: '#a3a2a5', ...props, size, position }, errors);
		if (errors.length) return toast(errors[0], 'error');
		this.change(() => this.place.parts.push(part));
		this.select({ type: 'part', id: part.id });
		if (this.tool === 'select') this.setTool('move');
	}

	insertScript() {
		if (this.place.scripts.length >= LIMITS.maxScripts) return toast(`A place can have at most ${LIMITS.maxScripts} scripts.`, 'error');
		const script = { id: newId('s'), name: 'Script', source: NEW_SCRIPT, enabled: true };
		this.change(() => this.place.scripts.push(script));
		this.select({ type: 'script', id: script.id });
		this.openEditor(script.id);
	}

	duplicate() {
		const part = this.selectedPart();
		if (!part) return;
		if (this.place.parts.length >= LIMITS.maxParts) return toast(`A place can have at most ${LIMITS.maxParts} parts.`, 'error');
		const copy = { ...part, id: newId('p'), position: [part.position[0], round(part.position[1] + part.size[1]), part.position[2]], tags: part.tags.slice(), size: part.size.slice(), rotation: part.rotation.slice() };
		this.change(() => this.place.parts.push(copy));
		this.select({ type: 'part', id: copy.id });
	}

	deleteSelection() {
		const sel = this.selection;
		if (!sel || sel.type === 'settings') return;
		this.change(() => {
			if (sel.type === 'part') this.place.parts = this.place.parts.filter((p) => p.id !== sel.id);
			else this.place.scripts = this.place.scripts.filter((s) => s.id !== sel.id);
		});
		this.select(null);
	}

	// ================================================================== script editor

	openEditor(scriptId) {
		this.closeEditor();
		const script = this.place.scripts.find((s) => s.id === scriptId);
		if (!script) return;
		this.select({ type: 'script', id: scriptId });
		const before = placeLib.serializePlace(this.place);
		let changed = false;
		const sizeNote = el('span', { class: 'muted' });
		const host = el('div', { class: 'script-editor' });
		const head = el('div', { class: 'panel-head' },
			el('span', {}, `Script: ${script.name}`, '  ', sizeNote),
			el('div', { class: 'row' },
				el('button', { class: 'btn small', onclick: () => showHelp('scripting') }, 'Scripting help'),
				el('button', { class: 'btn small primary', onclick: () => this.closeEditor() }, 'Done')));
		const body = el('div', { style: 'flex:1;min-height:0;display:flex;flex-direction:column' });
		host.append(head, body);
		this.viewport.append(host);
		const showSize = (text) => {
			const bytes = new TextEncoder().encode(text).length;
			sizeNote.textContent = bytes > LIMITS.maxScriptBytes ? `too long: ${bytes.toLocaleString()} bytes, the limit is ${LIMITS.maxScriptBytes / 1024} KB` : '';
			sizeNote.className = bytes > LIMITS.maxScriptBytes ? 'error-text' : 'muted';
		};
		const cm = createScriptEditor(body, script.source, (text) => {
			const s = this.place.scripts.find((x) => x.id === scriptId);
			if (!s) return;
			s.source = text;
			showSize(text);
			if (!changed) {
				changed = true;
				this.pushUndo(before);
				this.markDirty();
			}
		});
		showSize(script.source);
		this.editor = { scriptId, cm, host };
		cm.focus();
	}

	closeEditor() {
		if (!this.editor) return;
		const { cm, host } = this.editor;
		this.editor = null;
		cm.destroy();
		host.remove();
		if (this.selection && this.selection.type === 'script') this.renderProps();
	}

	// ================================================================== keyboard

	handleKey(e, down) {
		if (this.paused) return;
		const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
		if (!down) return this.keys.delete(key);
		if (e.ctrlKey && key === 's') {
			e.preventDefault();
			return this.saveFile();
		}
		if (key === 'F5') {
			e.preventDefault();
			return this.playTest();
		}
		if (isTyping(e.target)) return;
		this.keys.add(key);
		if (e.ctrlKey || e.metaKey) {
			if (key === 'z' && !e.shiftKey) return (e.preventDefault(), this.undo());
			if (key === 'y' || (key === 'z' && e.shiftKey)) return (e.preventDefault(), this.redo());
			if (key === 'd') return (e.preventDefault(), this.duplicate());
			if (key === 'c') return (e.preventDefault(), this.copy());
			if (key === 'x') return (e.preventDefault(), this.cut());
			if (key === 'v') return (e.preventDefault(), this.paste());
			return;
		}
		if (key === 'Delete') return this.deleteSelection();
		if (document.activeElement !== this.canvas) return;
		if (key === 'f') return this.focusSelection();
		const tool = { 1: 'select', 2: 'move', 3: 'rotate', 4: 'scale' }[key];
		if (tool) this.setTool(tool);
	}

	// ================================================================== files, publish, play-test

	async confirmDiscard() {
		if (!this.dirty) return true;
		return modal({
			title: 'Unsaved changes',
			body: 'You have changes that are not saved to a file or published. Throw them away?',
			buttons: [{ label: 'Keep editing', value: false }, { label: 'Throw away', value: true, class: 'danger' }],
		});
	}

	async newPlace() {
		if (!(await this.confirmDiscard())) return;
		this.closeEditor();
		this.source = { kind: 'new' };
		this.selection = null;
		this.loadPlace(placeLib.defaultPlace('New place'), true);
	}

	async openFile() {
		if (!(await this.confirmDiscard())) return;
		let file;
		try {
			file = await window.rer.openFile();
		} catch (e) {
			return toast(e.message, 'error');
		}
		if (!file) return;
		const r = placeLib.validatePlace(file.text);
		if (!r.ok) return modal({ title: 'Cannot open this file', body: r.errors.slice(0, 8).join('\n') });
		this.closeEditor();
		this.selection = null;
		if (this.source.kind === 'site') {
			// editing a website place: the file replaces its contents, ready to publish
			this.pushUndo();
			this.loadPlace(r.place, false);
			this.markDirty();
			return toast(`Opened ${file.name}. Publish to upload it to place ${this.source.placeId}.`);
		}
		this.source = { kind: 'file', name: file.name };
		this.loadPlace(r.place, true);
	}

	/** Check the whole place the same way the website and game servers will. */
	checkPlace() {
		const text = placeLib.serializePlace(this.place);
		const r = placeLib.validatePlace(text);
		if (!r.ok) {
			modal({ title: 'This place has problems', body: r.errors.slice(0, 8).join('\n') });
			return null;
		}
		return text;
	}

	async saveFile() {
		const text = this.checkPlace();
		if (!text) return;
		try {
			if (await window.rer.saveFile(placeLib.serializePlace(this.place, true), this.place.name)) {
				if (this.source.kind !== 'site') this.dirty = false;
				this.updateTitle();
				toast('Saved', 'good');
			}
		} catch (e) {
			toast(e.message, 'error');
		}
	}

	async publish() {
		if (this.source.kind !== 'site') return;
		const text = this.checkPlace();
		if (!text) return;
		const ok = await modal({
			title: 'Publish',
			body: `Upload this as a new version of place ${this.source.placeId} on ${this.source.origin}? Players who join after this get the new version.`,
			buttons: [{ label: 'Cancel', value: false }, { label: 'Publish', value: true, class: 'primary' }],
		});
		if (!ok) return;
		this.publishBtn.disabled = true;
		const r = await window.rer.api(this.source.origin, 'POST', `/rer/v1/places/${this.source.placeId}/publish`, text);
		this.publishBtn.disabled = false;
		if (!r.ok) return modal({ title: 'Publish failed', body: r.message });
		this.dirty = false;
		this.updateTitle();
		this.output('info', 'builder', `Published to place ${this.source.placeId} on ${this.source.origin}`);
		toast('Published', 'good');
	}

	async playTest() {
		if (this.paused) return;
		const text = this.checkPlace();
		if (!text) return;
		this.closeEditor();
		this.paused = true;
		this.output('info', 'builder', 'Starting play-test...');
		let server;
		try {
			server = await window.rer.startTest(JSON.parse(text), this.opts.playerName || 'Builder');
		} catch (e) {
			this.paused = false;
			return modal({ title: 'Play-test failed', body: e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
		}
		const layer = el('div');
		document.body.append(layer);
		this.suspend();
		try {
			this.testView = new GameView(layer, {
				address: server.address,
				ticket: server.ticket,
				title: `Play-test: ${this.place.name}`,
				local: true,
				onExit: (reason) => {
					this.testView = null;
					layer.remove();
					window.rer.stopTest();
					this.resume();
					this.output('info', 'builder', 'Play-test ended' + (reason ? `: ${reason}` : ''));
				},
			});
		} catch (e) {
			layer.remove();
			window.rer.stopTest();
			this.resume();
			modal({ title: 'Play-test failed', body: e.message });
		}
	}

	/** Hide and stop drawing (a game is shown on top). */
	suspend() {
		this.paused = true;
		this.keys.clear();
		this.looking = false;
		this.root.classList.add('hidden');
	}

	resume() {
		if (this.disposed) return;
		this.root.classList.remove('hidden');
		this.paused = false;
		this.last = performance.now();
		this.canvas.focus();
	}

	async leave() {
		if (!(await this.confirmDiscard())) return;
		this.dispose();
		this.opts.onExit();
	}

	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		cancelAnimationFrame(this.frame);
		this.closePalette();
		this.closeEditor();
		if (this.testView) this.testView.exit(null);
		this.unsubLog();
		window.removeEventListener('keydown', this.onKeyDown);
		window.removeEventListener('keyup', this.onKeyUp);
		window.removeEventListener('blur', this.onBlur);
		this.gizmo.detach();
		this.gizmo.dispose();
		this.world.setParts([]);
		this.renderer.dispose();
		this.root.remove();
	}
}
