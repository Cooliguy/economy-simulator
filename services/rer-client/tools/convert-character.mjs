// Turns the character model (assets/models/r6_rigged.fbx, made in Blender) into
// src/renderer/common/character-mesh.json, the compact form the app loads.
// Run after changing the model: node tools/convert-character.mjs
//
// The model has six rigid parts, each skinned 100% to one bone. Every part is cut out into its own mesh,
// placed relative to the joint it swings from, turned to face -Z and scaled so 100 model units = one body unit.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// FBXLoader tries to load the model's texture through the DOM; there is none here and the texture isn't used.
globalThis.self = globalThis;
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'assets/models/r6_rigged.fbx');
const dst = path.join(root, 'src/renderer/common/character-mesh.json');

const buf = fs.readFileSync(src);
const model = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
model.updateMatrixWorld(true);
const mesh = model.getObjectByProperty('type', 'SkinnedMesh');
if (!mesh) throw new Error('no skinned mesh in the model');
const geo = mesh.geometry;

// Bone name -> our part name and the joint it swings from (model units: feet at y -200, hips at 0, shoulders at 200).
const PARTS = {
	Torso: { part: 'torso', joint: [0, 0, 0] },
	Head: { part: 'head', joint: [0, 200, 0] },
	Left_Arm: { part: 'leftArm', joint: [150, 200, 0] },
	Right_Arm: { part: 'rightArm', joint: [-150, 200, 0] },
	Left_Leg: { part: 'leftLeg', joint: [50, 0, 0] },
	Right_Leg: { part: 'rightLeg', joint: [-50, 0, 0] },
};

const tris = {}; // part -> { pos: [], nrm: [], uv: [] }
const bones = mesh.skeleton.bones;
const v = new THREE.Vector3();
const n = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
const { position, normal, uv, skinIndex, skinWeight } = geo.attributes;
for (let i = 0; i < position.count; i++) {
	let best = 0;
	let bestW = -1;
	for (let k = 0; k < 4; k++) {
		const w = skinWeight.getComponent(i, k);
		if (w > bestW) { bestW = w; best = skinIndex.getComponent(i, k); }
	}
	const info = PARTS[bones[best].name];
	if (!info) throw new Error('unknown bone ' + bones[best].name);
	mesh.getVertexPosition(i, v);
	v.applyMatrix4(mesh.matrixWorld);
	n.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
	const t = (tris[info.part] ||= { pos: [], nrm: [], uv: [] });
	// Relative to the joint, then turned half a circle about Y so the face (+Z in the model) points to -Z.
	t.pos.push(-(v.x - info.joint[0]) / 100, (v.y - info.joint[1]) / 100, -(v.z - info.joint[2]) / 100);
	t.nrm.push(-n.x, n.y, -n.z);
	t.uv.push(uv.getX(i), uv.getY(i));
}

const round = (a, d) => Array.from(a, (x) => Math.round(x * d) / d || 0);
const out = { units: 'one body unit (the torso is 2 x 2 x 1)', parts: {} };
for (const [part, t] of Object.entries(tris)) {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(t.nrm, 3));
	if (part === 'head') g.setAttribute('uv', new THREE.Float32BufferAttribute(t.uv, 2));
	const m = mergeVertices(g, 1e-4);
	const entry = { position: round(m.attributes.position.array, 1e4), normal: round(m.attributes.normal.array, 1e3), index: Array.from(m.index.array) };
	if (part === 'head') {
		// Only the head is textured. Store its UVs stretched to fill 0..1, plus where the middle of its front is,
		// so the app can draw the face on a small canvas in the right place.
		const a = m.attributes.uv.array;
		let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
		for (let i = 0; i < a.length; i += 2) { u0 = Math.min(u0, a[i]); u1 = Math.max(u1, a[i]); v0 = Math.min(v0, a[i + 1]); v1 = Math.max(v1, a[i + 1]); }
		const uvs = new Float32Array(a.length);
		for (let i = 0; i < a.length; i += 2) { uvs[i] = (a[i] - u0) / (u1 - u0); uvs[i + 1] = (a[i + 1] - v0) / (v1 - v0); }
		entry.uv = round(uvs, 1e4);
		// Fit u = ax + b and v = cy + d over the front of the head (the face side, -Z after turning).
		const p = m.attributes.position.array;
		const fit = (coord, tex) => {
			let sx = 0, sy = 0, sxx = 0, sxy = 0, k = 0;
			for (let i = 0; i < p.length / 3; i++) {
				if (p[i * 3 + 2] > -0.55) continue;
				const x = p[i * 3 + coord];
				const y = uvs[i * 2 + tex];
				sx += x; sy += y; sxx += x * x; sxy += x * y; k++;
			}
			const a1 = (k * sxy - sx * sy) / (k * sxx - sx * sx);
			return [Math.round(a1 * 1e4) / 1e4, Math.round(((sy - a1 * sx) / k) * 1e4) / 1e4];
		};
		entry.faceMap = { u: fit(0, 0), v: fit(1, 1) }; // u = u[0] * x + u[1], v = v[0] * y + v[1] (head-local)
	}
	out.parts[part] = entry;
}
fs.writeFileSync(dst, JSON.stringify(out));
for (const [k, p] of Object.entries(out.parts)) console.log(k, p.position.length / 3, 'vertices', p.index.length / 3, 'triangles');
if (out.parts.head) console.log('face map', JSON.stringify(out.parts.head.faceMap));
console.log('wrote', path.relative(root, dst), fs.statSync(dst).size, 'bytes');
