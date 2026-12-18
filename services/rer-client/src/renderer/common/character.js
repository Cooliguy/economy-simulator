// The RE:R character: the classic blocky figure (box torso, arms and legs, a rounded head with a smiley face).
// The shapes come from assets/models/r6_rigged.fbx, turned into character-mesh.json by tools/convert-character.mjs.
// About 5 studs tall (the collision box is 2 x 5 x 2, feet at the object's origin), facing -Z.
// Body colours come from the player's avatar on the website.
import * as THREE from 'three';
import MODEL from './character-mesh.json';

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

/** The face texture for the head: white (the material colour tints it) with a smiley drawn on the front. */
let faceTexture = null;
function face() {
	if (faceTexture) return faceTexture;
	const size = 512;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d');
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, size, size);
	// Draw in head units (x across, y up, the head's middle at y 0.5) using the model's map from head to texture.
	const { u, v } = MODEL.parts.head.faceMap;
	g.setTransform(u[0] * size, 0, 0, -v[0] * size, u[1] * size, (1 - v[1]) * size);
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
	faceTexture = new THREE.CanvasTexture(canvas);
	faceTexture.colorSpace = THREE.SRGBColorSpace;
	faceTexture.anisotropy = 4;
	return faceTexture;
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

function nameTag(text) {
	const canvas = document.createElement('canvas');
	const g = canvas.getContext('2d');
	const font = 'bold 40px "Segoe UI", Arial, sans-serif';
	g.font = font;
	const w = Math.ceil(g.measureText(text).width) + 24;
	canvas.width = w;
	canvas.height = 56;
	g.font = font;
	g.fillStyle = 'rgba(0,0,0,0.35)';
	g.beginPath();
	g.roundRect(0, 4, w, 48, 12);
	g.fill();
	g.fillStyle = '#ffffff';
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	g.fillText(text, w / 2, 29);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
	sprite.scale.set((w / 56) * 0.55, 0.55, 1);
	sprite.renderOrder = 10;
	return sprite;
}

export class Character {
	constructor({ name, appearance, showName = true, style = getBodyStyle() }) {
		const c = { ...DEFAULT_COLORS, ...(appearance || {}) };
		this.root = new THREE.Group();
		this.body = new THREE.Group(); // tilts when dead
		this.root.add(this.body);

		const legTop = U * 2; // hips
		const torsoTop = legTop + U * 2; // shoulders

		this.body.add(part('torso', c.torso, 0, legTop, style));
		this.head = part('head', c.head, 0, torsoTop, 'rounded', face());
		this.body.add(this.head);
		// The figure faces -Z, so its left side is at -X.
		this.leftArm = part('leftArm', c.leftArm, -U * 1.5, torsoTop, style);
		this.rightArm = part('rightArm', c.rightArm, U * 1.5, torsoTop, style);
		this.leftLeg = part('leftLeg', c.leftLeg, -U * 0.5, legTop, style);
		this.rightLeg = part('rightLeg', c.rightLeg, U * 0.5, legTop, style);
		this.body.add(this.leftArm, this.rightArm, this.leftLeg, this.rightLeg);

		if (showName && name) {
			this.tag = nameTag(name);
			this.tag.position.y = torsoTop + U * 1.9;
			this.root.add(this.tag);
		}
		this.phase = 0;
		this.state = 'idle';
		this.deadFor = 0;
	}

	setVisible(v) {
		this.body.visible = v;
	}

	/** Animate one frame. state: idle | walk | jump | fall | dead */
	animate(state, dt) {
		this.state = state;
		const swing = (target, k = 12) => (cur) => cur + (target - cur) * Math.min(1, dt * k);
		if (state === 'dead') {
			this.deadFor += dt;
			this.body.rotation.x = swing(-Math.PI / 2, 6)(this.body.rotation.x);
			this.body.position.y = swing(0.6, 6)(this.body.position.y);
			return;
		}
		this.deadFor = 0;
		this.body.rotation.x = swing(0)(this.body.rotation.x);
		this.body.position.y = swing(0)(this.body.position.y);
		let arm = 0;
		let leg = 0;
		let lift = 0;
		if (state === 'walk') {
			this.phase += dt * 9;
			arm = Math.sin(this.phase) * 0.8;
			leg = Math.sin(this.phase) * 0.7;
		} else if (state === 'jump' || state === 'fall') {
			lift = state === 'jump' ? -2.6 : -2.2;
			leg = 0.25;
		} else {
			this.phase += dt * 2;
			arm = Math.sin(this.phase) * 0.05;
		}
		this.leftArm.rotation.x = swing(lift ? lift : arm)(this.leftArm.rotation.x);
		this.rightArm.rotation.x = swing(lift ? lift : -arm)(this.rightArm.rotation.x);
		this.leftLeg.rotation.x = swing(-leg)(this.leftLeg.rotation.x);
		this.rightLeg.rotation.x = swing(state === 'walk' ? leg : -leg)(this.rightLeg.rotation.x);
	}

	dispose() {
		// Geometry and the face texture are shared between characters; only the materials and name tag are ours.
		this.root.traverse((o) => {
			if (!o.material) return;
			if (o.material.map && o.material.map !== faceTexture) o.material.map.dispose();
			o.material.dispose();
		});
	}
}
