// The RE:R character: the classic blocky figure (box torso, arms and legs, a rounded head with a smiley face).
// The shapes come from assets/models/r6_rigged.fbx, turned into character-mesh.json by tools/convert-character.mjs.
// About 5 studs tall (the collision box is 2 x 5 x 2, feet at the object's origin), facing -Z.
// Body colours come from the player's avatar on the website, and so do the face, shirt, pants and t-shirt
// pictures they wear (585 x 559 clothing template; faces go on the front of the head).
import * as THREE from 'three';
import MODEL from './character-mesh.json';
import physics from 'rer-engine/src/physics.js';
import ragdollLib from 'rer-engine/src/ragdoll.js';

/** Seconds between limb poses: about 10 poses a second. */
const POSE_STEP = 0.1;

const DEFAULT_COLORS = {
	head: '#f2c79b',
	torso: '#3d7fd9',
	leftArm: '#f2c79b',
	rightArm: '#f2c79b',
	leftLeg: '#33415c',
	rightLeg: '#33415c',
};

const U = 0.9; // one body "unit": the torso is 2 x 2 x 1 units

// Body style, a setting on the home page: 'rounded' (the model's bevelled blocks) or 'sharp' (plain boxes).
// The head always keeps the model's rounded shape.
const STYLE_KEY = 'rer.bodyStyle';
export const BODY_STYLES = ['rounded', 'sharp'];
export function getBodyStyle() {
	try {
		const s = localStorage.getItem(STYLE_KEY);
		return BODY_STYLES.includes(s) ? s : 'rounded';
	} catch {
		return 'rounded';
	}
}
export function setBodyStyle(style) {
	if (!BODY_STYLES.includes(style)) return;
	try {
		localStorage.setItem(STYLE_KEY, style);
	} catch {
		// not saved; the default is used next time
	}
}

// The model's parts, built once and shared by every character.
const geometries = {};
function geometry(part, style = 'rounded') {
	if (style === 'sharp' && part !== 'head') {
		const key = part + ':sharp';
		if (geometries[key]) return geometries[key];
		// A plain box filling the same space as the rounded part.
		const box = new THREE.Box3().setFromBufferAttribute(geometry(part).attributes.position);
		const size = box.getSize(new THREE.Vector3());
		const center = box.getCenter(new THREE.Vector3());
		const g = new THREE.BoxGeometry(size.x, size.y, size.z);
		g.translate(center.x, center.y, center.z);
		return (geometries[key] = g);
	}
	if (geometries[part]) return geometries[part];
	const p = MODEL.parts[part];
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(p.position, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(p.normal, 3));
	if (p.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(p.uv, 2));
	g.setIndex(p.index);
	g.scale(U, U, U);
	return (geometries[part] = g);
}

/** Draws on a head texture in head units (x across, y up, the head's middle at y 0.5). */
function headCanvas(draw) {
	const size = 512;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d');
	g.fillStyle = '#ffffff'; // white: the material colour (skin) tints it
	g.fillRect(0, 0, size, size);
	const { u, v } = MODEL.parts.head.faceMap; // the model's map from the head's front to its texture
	g.setTransform(u[0] * size, 0, 0, -v[0] * size, u[1] * size, (1 - v[1]) * size);
	draw(g);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/** The default face texture, shared by everyone without an uploaded face. */
let faceTexture = null;
function face() {
	if (faceTexture) return faceTexture;
	faceTexture = headCanvas((g) => {
		// The classic smiley: two tall, narrow eyes and a wide curved smile.
		g.fillStyle = '#111111';
		for (const x of [-0.11, 0.11]) {
			g.beginPath();
			g.ellipse(x, 0.66, 0.034, 0.075, 0, 0, Math.PI * 2);
			g.fill();
		}
		g.strokeStyle = '#111111';
		g.lineWidth = 0.055;
		g.lineCap = 'round';
		g.lineJoin = 'round';
		g.beginPath();
		g.moveTo(-0.19, 0.44);
		g.quadraticCurveTo(0, 0.1, 0.19, 0.44);
		g.stroke();
	});
	return faceTexture;
}

/** A head texture with an uploaded face picture covering the front of the head. */
function faceFromPicture(image) {
	return headCanvas((g) => {
		// The front spans x -0.6..0.6 and y -0.1..1.1. Seen from the front, +x is on the viewer's left.
		g.translate(0.6, 1.1);
		g.scale(-1.2 / image.width, -1.2 / image.height);
		g.imageSmoothingQuality = 'high';
		g.drawImage(image, 0, 0);
	});
}

// ----- clothing: the 585 x 559 template -----
// Each body part's faces map to panels of the template. Sides are named by their outward direction in the
// character's space (it faces -Z, so -Z is the front and +X is the character's right).
const TEMPLATE_W = 585;
const TEMPLATE_H = 559;
const TORSO_PANELS = {
	'+y': [231, 8, 128, 64], '-y': [231, 204, 128, 64],
	'-z': [231, 74, 128, 128], '+z': [427, 74, 128, 128],
	'+x': [165, 74, 64, 128], '-x': [361, 74, 64, 128],
};
const RIGHT_LIMB_PANELS = { // the right arm (shirts) and right leg (pants), at +X
	'+y': [217, 289, 64, 64], '-y': [217, 485, 64, 64],
	'-z': [217, 355, 64, 128], '+z': [85, 355, 64, 128],
	'+x': [151, 355, 64, 128], '-x': [19, 355, 64, 128],
};
const LEFT_LIMB_PANELS = { // the left arm and left leg, at -X
	'+y': [308, 289, 64, 64], '-y': [308, 485, 64, 64],
	'-z': [308, 355, 64, 128], '+z': [440, 355, 64, 128],
	'+x': [506, 355, 64, 128], '-x': [374, 355, 64, 128],
};
const PANELS = { torso: TORSO_PANELS, rightArm: RIGHT_LIMB_PANELS, rightLeg: RIGHT_LIMB_PANELS, leftArm: LEFT_LIMB_PANELS, leftLeg: LEFT_LIMB_PANELS };

/**
 * A copy of a body part's geometry with texture coordinates into the clothing template. Each triangle goes to
 * the panel of the side it faces and is projected flat onto it, so the bevels of rounded parts work too.
 */
function templateGeometry(part, style) {
	const key = part + ':' + style + ':template';
	if (geometries[key]) return geometries[key];
	const base = geometry(part, style);
	const g = base.index ? base.toNonIndexed() : base.clone();
	const pos = g.attributes.position;
	const box = new THREE.Box3().setFromBufferAttribute(pos);
	const { min, max } = box;
	const size = box.getSize(new THREE.Vector3());
	const panels = PANELS[part];
	const uv = new Float32Array(pos.count * 2);
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();
	const n = new THREE.Vector3();
	for (let i = 0; i < pos.count; i += 3) {
		a.fromBufferAttribute(pos, i);
		b.fromBufferAttribute(pos, i + 1);
		c.fromBufferAttribute(pos, i + 2);
		n.crossVectors(b.clone().sub(a), c.clone().sub(a));
		const ax = Math.abs(n.x);
		const ay = Math.abs(n.y);
		const az = Math.abs(n.z);
		const side = ax >= ay && ax >= az ? (n.x > 0 ? '+x' : '-x') : ay >= az ? (n.y > 0 ? '+y' : '-y') : n.z > 0 ? '+z' : '-z';
		const [rx, ry, rw, rh] = panels[side];
		for (let k = 0; k < 3; k++) {
			const p = k === 0 ? a : k === 1 ? b : c;
			const fx = (p.x - min.x) / size.x; // 0..1 across each axis
			const fy = (p.y - min.y) / size.y;
			const fz = (p.z - min.z) / size.z;
			let px;
			let py;
			switch (side) {
				case '-z': px = 1 - fx; py = 1 - fy; break;
				case '+z': px = fx; py = 1 - fy; break;
				case '+x': px = 1 - fz; py = 1 - fy; break;
				case '-x': px = fz; py = 1 - fy; break;
				case '+y': px = 1 - fx; py = 1 - fz; break;
				default: px = 1 - fx; py = fz; // -y
			}
			// stay half a pixel inside the panel so neighbouring panels don't bleed in
			px = rx + 0.5 + Math.min(1, Math.max(0, px)) * (rw - 1);
			py = ry + 0.5 + Math.min(1, Math.max(0, py)) * (rh - 1);
			uv[(i + k) * 2] = px / TEMPLATE_W;
			uv[(i + k) * 2 + 1] = 1 - py / TEMPLATE_H;
		}
	}
	g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	return (geometries[key] = g);
}

/** Template areas: the torso panels (top) and the two limb blocks (bottom left: right limb, bottom right: left limb). */
const TORSO_AREA = [0, 0, TEMPLATE_W, 280];
const RIGHT_LIMB_AREA = [0, 280, 295, TEMPLATE_H - 280];
const LEFT_LIMB_AREA = [295, 280, TEMPLATE_W - 295, TEMPLATE_H - 280];

function templateTexture(draw) {
	const canvas = document.createElement('canvas');
	canvas.width = TEMPLATE_W;
	canvas.height = TEMPLATE_H;
	const g = canvas.getContext('2d');
	draw(g);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	tex.generateMipmaps = false;
	tex.minFilter = THREE.LinearFilter;
	return tex;
}

function drawIn(g, image, area) {
	g.save();
	g.beginPath();
	g.rect(...area);
	g.clip();
	g.drawImage(image, 0, 0, TEMPLATE_W, TEMPLATE_H);
	g.restore();
}

/** A t-shirt picture fitted (not stretched) onto the front of the torso. */
function drawTShirt(g, image) {
	const [x, y, w, h] = TORSO_PANELS['-z'];
	const scale = Math.min(w / image.width, h / image.height);
	const dw = image.width * scale;
	const dh = image.height * scale;
	g.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

const PICTURE_ID = /^[1-9][0-9]{0,17}$/;

// ----- accessories: 3D models from the website (see RerAccessory there) -----
// Each part is plain lists in character space and body units (feet at the origin, facing -Z), with a colour and
// at most one picture. They hang on the body, so they move (and fall over) with the character.

const HEX = /^#[0-9a-f]{6}$/;
const PICTURE_URL = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/;
const MAX_ACCESSORY_POINTS = 40000;

function numbers(list, length) {
	if (!Array.isArray(list) || list.length !== length) return null;
	const out = new Float32Array(length);
	for (let i = 0; i < length; i++) {
		const v = list[i];
		if (typeof v !== 'number' || !Number.isFinite(v)) return null;
		out[i] = v;
	}
	return out;
}

/** One checked accessory part as geometry (in studs), or null when the data is not what the website sends. */
export function accessoryGeometry(p) {
	if (!p || !Array.isArray(p.position) || p.position.length % 3 !== 0) return null;
	const count = p.position.length / 3;
	if (count === 0 || count > MAX_ACCESSORY_POINTS) return null;
	const position = numbers(p.position, count * 3);
	const normal = numbers(p.normal, count * 3);
	if (!position || !normal) return null;
	if (!Array.isArray(p.index) || p.index.length % 3 !== 0 || p.index.length === 0) return null;
	const index = new Uint32Array(p.index.length);
	for (let i = 0; i < p.index.length; i++) {
		const v = p.index[i];
		if (!Number.isInteger(v) || v < 0 || v >= count) return null;
		index[i] = v;
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(position, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
	if (p.uv != null) {
		const uv = numbers(p.uv, count * 2);
		if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	}
	g.setIndex(new THREE.BufferAttribute(index, 1));
	g.scale(U, U, U);
	return g;
}

async function accessoryPicture(url) {
	const m = typeof url === 'string' && PICTURE_URL.exec(url);
	if (!m) return null;
	const bin = atob(m[2]);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/' + m[1] }));
	const tex = new THREE.Texture(bitmap);
	tex.flipY = false; // glTF pictures: (0, 0) is the top left
	tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/** One part of the body, swinging from its joint at (x, y). */
function part(name, color, x, y, style, map) {
	const pivot = new THREE.Group();
	const mesh = new THREE.Mesh(geometry(name, style), new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.7, map: map || null }));
	mesh.castShadow = true;
	pivot.add(mesh);
	pivot.position.set(x, y, 0);
	return pivot;
}

/** A canvas sprite: draw(g) paints a w x h canvas; world height in units. */
function canvasSprite(w, h, height, draw) {
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	draw(canvas.getContext('2d'));
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
	sprite.scale.set((w / h) * height, height, 1);
	sprite.renderOrder = 10;
	return sprite;
}

const TAG_FONT = 'bold 40px Arial, "Segoe UI", sans-serif';

/** The classic name above the head: white bold text with a dark outline, no box. */
function nameTag(text) {
	const probe = document.createElement('canvas').getContext('2d');
	probe.font = TAG_FONT;
	const w = Math.ceil(probe.measureText(text).width) + 16;
	return canvasSprite(w, 52, 0.62, (g) => {
		g.font = TAG_FONT;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.lineJoin = 'round';
		g.lineWidth = 7;
		g.strokeStyle = 'rgba(0,0,0,0.85)';
		g.strokeText(text, w / 2, 27);
		g.fillStyle = '#ffffff';
		g.fillText(text, w / 2, 27);
	});
}

/** A small green-on-red health bar shown under the name while a player is hurt. */
function healthBar() {
	const canvas = document.createElement('canvas');
	canvas.width = 128;
	canvas.height = 16;
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
	sprite.scale.set(1.6, 0.2, 1);
	sprite.renderOrder = 10;
	sprite.userData.draw = (frac) => {
		const g = canvas.getContext('2d');
		g.clearRect(0, 0, 128, 16);
		g.fillStyle = '#000000';
		g.fillRect(0, 0, 128, 16);
		g.fillStyle = '#d42a2a';
		g.fillRect(2, 2, 124, 12);
		g.fillStyle = '#3fd13f';
		g.fillRect(2, 2, Math.round(124 * Math.max(0, Math.min(1, frac))), 12);
		tex.needsUpdate = true;
	};
	return sprite;
}

const BUBBLE_FONT = '30px Arial, "Segoe UI", sans-serif';

/** A classic speech bubble: white rounded box with a little tail, dark text, wrapped to a few lines. */
function speechBubble(text) {
	const probe = document.createElement('canvas').getContext('2d');
	probe.font = BUBBLE_FONT;
	const words = text.split(/\s+/);
	const lines = [];
	let line = '';
	for (const word of words) {
		const next = line ? line + ' ' + word : word;
		if (probe.measureText(next).width > 420 && line) {
			lines.push(line);
			line = word;
		} else line = next;
	}
	if (line) lines.push(line);
	const shown = lines.slice(0, 4);
	if (lines.length > 4) shown[3] = shown[3].replace(/.{0,3}$/, '...');
	const w = Math.min(460, Math.ceil(Math.max(...shown.map((l) => probe.measureText(l).width))) + 40);
	const h = shown.length * 36 + 30 + 18;
	const sprite = canvasSprite(w, h, (h / 52) * 0.62, (g) => {
		const bh = h - 18;
		g.fillStyle = '#ffffff';
		g.strokeStyle = 'rgba(0,0,0,0.35)';
		g.lineWidth = 3;
		g.beginPath();
		g.roundRect(2, 2, w - 4, bh - 4, 18);
		g.fill();
		g.stroke();
		g.beginPath();
		g.moveTo(w / 2 - 12, bh - 4);
		g.lineTo(w / 2, h - 2);
		g.lineTo(w / 2 + 12, bh - 4);
		g.closePath();
		g.fill();
		g.font = BUBBLE_FONT;
		g.fillStyle = '#222222';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		shown.forEach((l, i) => g.fillText(l, w / 2, 15 + 18 + i * 36));
	});
	sprite.center.set(0.5, 0);
	return sprite;
}

export class Character {
	/**
	 * @param {{ name: string, appearance?: object, showName?: boolean, style?: string,
	 *   loadPicture?: (id: string) => Promise<ImageBitmap> }} opts  loadPicture fetches face and clothing pictures
	 */
	constructor({ name, appearance, showName = true, style = getBodyStyle(), loadPicture = null, loadAccessory = null }) {
		const c = { ...DEFAULT_COLORS, ...(appearance || {}) };
		this.root = new THREE.Group();
		this.body = new THREE.Group(); // tilts when dead
		this.root.add(this.body);

		const legTop = U * 2; // hips
		const torsoTop = legTop + U * 2; // shoulders

		this.torso = part('torso', c.torso, 0, legTop, style);
		this.body.add(this.torso);
		this.head = part('head', c.head, 0, torsoTop, 'rounded', face());
		this.body.add(this.head);
		// The figure faces -Z, so its left side is at -X.
		this.leftArm = part('leftArm', c.leftArm, -U * 1.5, torsoTop, style);
		this.rightArm = part('rightArm', c.rightArm, U * 1.5, torsoTop, style);
		this.leftLeg = part('leftLeg', c.leftLeg, -U * 0.5, legTop, style);
		this.rightLeg = part('rightLeg', c.rightLeg, U * 0.5, legTop, style);
		this.body.add(this.leftArm, this.rightArm, this.leftLeg, this.rightLeg);
		this.colors = c;
		this.style = style;
		this.ownTextures = [];
		this.disposed = false;

		// Uploaded face and clothing pictures load in the background; until then the plain body shows.
		const ids = {};
		for (const k of ['face', 'shirt', 'pants', 'tshirt']) {
			const id = appearance && appearance[k];
			if (typeof id === 'string' && PICTURE_ID.test(id)) ids[k] = id;
		}
		if (loadPicture && Object.keys(ids).length) this.dress(ids, loadPicture).catch((e) => console.warn('clothing:', e.message));

		// Accessories (hats and the like) load in the background too.
		const accessoryIds = appearance && typeof appearance.accessories === 'string'
			? [...new Set(appearance.accessories.split(',').filter((id) => PICTURE_ID.test(id)))].slice(0, 10)
			: [];
		if (loadAccessory) {
			for (const id of accessoryIds) {
				loadAccessory(id)
					.then((model) => this.putOn(model))
					.catch((e) => console.warn('accessory ' + id + ':', e.message));
			}
		}

		this.headTop = torsoTop + U * 1.3;
		if (showName && name) {
			this.tag = nameTag(name);
			this.tag.position.y = torsoTop + U * 1.9;
			this.root.add(this.tag);
			this.health = healthBar();
			this.health.position.y = torsoTop + U * 1.55;
			this.health.visible = false;
			this.root.add(this.health);
		}
		this.bubbles = [];
		this.phase = 0;
		this.state = 'idle';
		this.deadFor = 0;
	}

	async dress(ids, loadPicture) {
		const loaded = await Promise.all(Object.entries(ids).map(async ([k, id]) => {
			try {
				return [k, await loadPicture(id)];
			} catch {
				return [k, null]; // missing or not approved: leave that part plain
			}
		}));
		if (this.disposed) return;
		const pic = Object.fromEntries(loaded.filter(([, v]) => v));
		const isTemplate = (img) => img && img.width === TEMPLATE_W && img.height === TEMPLATE_H;
		const shirt = isTemplate(pic.shirt) ? pic.shirt : null;
		const pants = isTemplate(pic.pants) ? pic.pants : null;
		const tshirt = pic.tshirt || null;
		const c = this.colors;

		if (pic.face) this.wear(this.head, this.own(faceFromPicture(pic.face)), null, true);

		if (shirt || pants || tshirt) {
			// Torso and arms share one texture: body colours, then pants (torso only), shirt, t-shirt.
			const upper = this.own(templateTexture((g) => {
				for (const [area, color] of [[TORSO_AREA, c.torso], [RIGHT_LIMB_AREA, c.rightArm], [LEFT_LIMB_AREA, c.leftArm]]) {
					g.fillStyle = color;
					g.fillRect(...area);
				}
				if (pants) drawIn(g, pants, TORSO_AREA);
				if (shirt) g.drawImage(shirt, 0, 0);
				if (tshirt) drawTShirt(g, tshirt);
			}));
			this.wear(this.torso, upper, templateGeometry('torso', this.style));
			if (shirt) {
				this.wear(this.rightArm, upper, templateGeometry('rightArm', this.style));
				this.wear(this.leftArm, upper, templateGeometry('leftArm', this.style));
			}
		}
		if (pants) {
			const lower = this.own(templateTexture((g) => {
				for (const [area, color] of [[RIGHT_LIMB_AREA, c.rightLeg], [LEFT_LIMB_AREA, c.leftLeg]]) {
					g.fillStyle = color;
					g.fillRect(...area);
				}
				drawIn(g, pants, RIGHT_LIMB_AREA);
				drawIn(g, pants, LEFT_LIMB_AREA);
			}));
			this.wear(this.rightLeg, lower, templateGeometry('rightLeg', this.style));
			this.wear(this.leftLeg, lower, templateGeometry('leftLeg', this.style));
		}
	}

	/** Add an accessory model (as the website sends it) to the body. */
	async putOn(model) {
		if (this.disposed || !model || !Array.isArray(model.parts)) return;
		const group = new THREE.Group();
		group.userData.accessory = true;
		for (const p of model.parts.slice(0, 32)) {
			const geom = accessoryGeometry(p);
			if (!geom) continue;
			const opacity = typeof p.opacity === 'number' && Number.isFinite(p.opacity) ? Math.min(1, Math.max(0, p.opacity)) : 1;
			let map = null;
			if (p.picture && geom.attributes.uv) {
				try {
					map = await accessoryPicture(p.picture);
				} catch {
					map = null; // the plain colour
				}
			}
			if (this.disposed) {
				geom.dispose();
				if (map) map.dispose();
				return;
			}
			if (map) this.own(map);
			const material = new THREE.MeshStandardMaterial({
				color: new THREE.Color(typeof p.color === 'string' && HEX.test(p.color) ? p.color : '#cccccc'),
				map,
				roughness: 0.7,
				side: THREE.DoubleSide,
				opacity,
				// see-through parts of a picture are cut out, as the website's pictures do
				alphaTest: map || opacity < 1 ? 0.5 : 0,
			});
			const mesh = new THREE.Mesh(geom, material);
			mesh.castShadow = true;
			mesh.userData.ownGeometry = true;
			group.add(mesh);
		}
		if (group.children.length) this.body.add(group);
	}

	own(texture) {
		this.ownTextures.push(texture);
		return texture;
	}

	/**
	 * Put a texture on a body part. Clothing textures carry the body colour, so the material goes white; the
	 * head's texture is white around the face and keeps the skin colour from the material.
	 */
	wear(pivot, texture, geom, keepColor = false) {
		const mesh = pivot.children[0];
		if (geom) mesh.geometry = geom;
		mesh.material.map = texture;
		if (!keepColor) mesh.material.color.set('#ffffff');
		mesh.material.needsUpdate = true;
	}

	setVisible(v) {
		this.body.visible = v;
	}

	/** Show how hurt the player is under their name (hidden at full health). */
	setHealth(frac) {
		if (!this.health) return;
		const f = Math.round(Math.max(0, Math.min(1, frac)) * 100) / 100;
		if (this.health.userData.frac === f) return;
		this.health.userData.frac = f;
		this.health.visible = f < 1 && f > 0;
		if (this.health.visible) this.health.userData.draw(f);
	}

	/** A speech bubble over the head for a while (at most three at a time; newer ones push older ones up). */
	say(text) {
		if (this.disposed || !text) return;
		const bubble = speechBubble(String(text).slice(0, 200));
		bubble.userData.age = 0;
		this.bubbles.unshift(bubble);
		this.root.add(bubble);
		while (this.bubbles.length > 3) this.dropBubble(this.bubbles[this.bubbles.length - 1]);
	}

	dropBubble(b) {
		this.root.remove(b);
		b.material.map.dispose();
		b.material.dispose();
		this.bubbles = this.bubbles.filter((x) => x !== b);
	}

	updateBubbles(dt) {
		let y = this.headTop + (this.tag ? U * 1.4 : U * 0.6);
		for (const b of [...this.bubbles]) {
			b.userData.age += dt;
			if (b.userData.age > 12) {
				this.dropBubble(b);
				continue;
			}
			if (!b.userData.placed) {
				b.position.y = y;
				b.userData.placed = true;
			} else b.position.y += (y - b.position.y) * Math.min(1, dt * 10);
			b.material.opacity = b.userData.age > 10 ? Math.max(0, 1 - (b.userData.age - 10) / 2) : 1;
			y += b.scale.y + 0.1;
		}
	}

	/**
	 * The classic death: the body falls apart, and from then on no animation moves it. Every piece is a real physics
	 * object that keeps the speed and pose the player died with, tumbles, and lands on whatever is there.
	 * physicsWorld: { collision, gravity, velocity }; without it the pieces land on a flat floor at the feet.
	 */
	breakApart({ collision, gravity = 60, velocity = [0, 0, 0] } = {}) {
		if (this.pieces) return;
		this.root.updateMatrixWorld(true);
		if (!collision) {
			const p = this.root.getWorldPosition(new THREE.Vector3());
			collision = new physics.CollisionWorld([{ id: 0, position: [p.x, p.y - 1, p.z], size: [200, 2, 200], rotation: [0, 0, 0] }]);
		}
		const middle = this.torso.getWorldPosition(new THREE.Vector3());
		const kick = (n) => (Math.random() - 0.5) * n;
		this.pieces = [this.head, this.torso, this.leftArm, this.rightArm, this.leftLeg, this.rightLeg].map((pivot) => {
			const home = { position: pivot.position.clone(), quaternion: pivot.quaternion.clone() };
			// turn each piece around its own middle: move the mesh so the pivot sits at its centre
			const mesh = pivot.children[0];
			mesh.geometry.computeBoundingBox();
			const box = mesh.geometry.boundingBox;
			const centre = box.getCenter(new THREE.Vector3());
			const position = pivot.localToWorld(centre.clone());
			mesh.position.sub(centre);
			const out = position.clone().sub(middle);
			return {
				pivot,
				home,
				centre,
				half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray(),
				position: position.toArray(),
				quaternion: pivot.getWorldQuaternion(new THREE.Quaternion()).toArray(),
				velocity: [velocity[0] + out.x * 3 + kick(6), velocity[1] + 4 + Math.random() * 8, velocity[2] + out.z * 3 + kick(6)],
				spin: [kick(10), kick(6), kick(10)],
			};
		});
		this.ragdoll = new ragdollLib.Ragdoll(collision, this.pieces);
		this.ragdollGravity = gravity;
		this.placePieces();
		// accessories ride along with the piece they sit on: hats with the head, backpacks with the torso
		const box = new THREE.Box3();
		this.accessoryGroups = this.body.children.filter((c) => c.userData.accessory).map((g) => {
			const at = box.setFromObject(g).getCenter(new THREE.Vector3());
			let nearest = null;
			let best = Infinity;
			for (const p of this.pieces) {
				const d = box.setFromObject(p.pivot.children[0]).distanceToPoint(at);
				if (d < best) {
					best = d;
					nearest = p.pivot;
				}
			}
			return { g, nearest, position: g.position.clone(), quaternion: g.quaternion.clone(), scale: g.scale.clone() };
		});
		for (const a of this.accessoryGroups) a.nearest.attach(a.g);
	}

	/** Show the pieces where the physics has them (world space), wherever the character itself is meanwhile. */
	placePieces() {
		this.root.updateMatrixWorld();
		const turn = this.body.getWorldQuaternion(new THREE.Quaternion()).invert();
		this.pieces.forEach((p, i) => {
			const b = this.ragdoll.pieces[i];
			this.body.worldToLocal(p.pivot.position.fromArray(b.position));
			p.pivot.quaternion.fromArray(b.quaternion).premultiply(turn);
		});
	}

	reassemble() {
		if (!this.pieces) return;
		for (const a of this.accessoryGroups || []) {
			this.body.add(a.g);
			a.g.position.copy(a.position);
			a.g.quaternion.copy(a.quaternion);
			a.g.scale.copy(a.scale);
		}
		for (const p of this.pieces) {
			p.pivot.children[0].position.add(p.centre);
			p.pivot.position.copy(p.home.position);
			p.pivot.quaternion.copy(p.home.quaternion);
		}
		this.pieces = null;
		this.ragdoll = null;
		this.accessoryGroups = null;
	}

	/** Animate one frame. state: idle | walk | jump | fall | dead; physicsWorld: see breakApart */
	animate(state, dt, physicsWorld) {
		this.state = state;
		this.updateBubbles(dt);
		if (state === 'dead') {
			this.deadFor += dt;
			this.breakApart(physicsWorld);
			this.ragdoll.step(dt, this.ragdollGravity);
			this.placePieces();
			if (this.tag) this.tag.visible = false;
			if (this.health) this.health.visible = false;
			return;
		}
		this.deadFor = 0;
		if (this.pieces) {
			this.reassemble();
			if (this.tag) this.tag.visible = true;
		}
		// Limbs move in steps, about 10 times a second, for a clunky old-game look (the character itself still
		// moves smoothly). A change of state (starting a jump, stopping) shows at once.
		this.poseClock = (this.poseClock || 0) + dt;
		if (this.poseClock < POSE_STEP && state === this.poseState) return;
		dt = this.poseClock;
		this.poseClock = 0;
		this.poseState = state;
		let arm = 0;
		let leg = 0;
		let lift = 0;
		if (state === 'walk') {
			// a footstep each time a leg swings through (twice per stride)
			const stepBefore = Math.floor(this.phase / Math.PI);
			this.phase += dt * 9;
			if (Math.floor(this.phase / Math.PI) !== stepBefore && this.onStep) this.onStep();
			arm = Math.sin(this.phase) * 0.8;
			leg = Math.sin(this.phase) * 0.7;
		} else if (state === 'jump' || state === 'fall') {
			// the classic jump: both arms straight up (a touch forward), legs straight. Characters face -Z, so a
			// positive turn about X swings a hanging arm forward and up.
			lift = state === 'jump' ? 3.0 : 2.7;
			leg = 0;
		} else {
			this.phase += dt * 2;
			arm = Math.sin(this.phase) * 0.05;
		}
		// snap straight to the pose, no easing in between
		this.leftArm.rotation.x = lift ? lift : arm;
		this.rightArm.rotation.x = lift ? lift : -arm;
		this.leftLeg.rotation.x = -leg;
		this.rightLeg.rotation.x = state === 'walk' ? leg : -leg;
	}

	dispose() {
		// Geometry and the default face are shared between characters; materials, the name tag and the
		// textures made for this character's clothing are its own.
		this.disposed = true;
		for (const t of this.ownTextures) t.dispose();
		this.root.traverse((o) => {
			if (o.userData && o.userData.ownGeometry && o.geometry) o.geometry.dispose();
			if (!o.material) return;
			const map = o.material.map;
			if (map && map !== faceTexture && !this.ownTextures.includes(map)) map.dispose();
			o.material.dispose();
		});
	}
}
