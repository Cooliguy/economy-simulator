// Drawing a place with three.js: sky, light, and one mesh per part. Shared by play mode and the builder.
import * as THREE from 'three';

const DEG = Math.PI / 180;

// ------------------------------------------------------------------ materials
// Every surface texture is drawn here in code (small noise patterns), so the app ships no image assets.

function noiseCanvas(size, draw) {
	const c = document.createElement('canvas');
	c.width = c.height = size;
	const g = c.getContext('2d');
	draw(g, size);
	return c;
}

function rand(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

const PATTERNS = {
	grass: (g, n) => {
		const r = rand(7);
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, n, n);
		for (let i = 0; i < 900; i++) {
			const v = 200 + Math.floor(r() * 55);
			g.fillStyle = `rgb(${v},${v},${v})`;
			g.fillRect(r() * n, r() * n, 1 + r() * 2, 2 + r() * 4);
		}
	},
	sand: (g, n) => {
		const r = rand(11);
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, n, n);
		for (let i = 0; i < 2500; i++) {
			const v = 215 + Math.floor(r() * 40);
			g.fillStyle = `rgb(${v},${v},${v})`;
			g.fillRect(r() * n, r() * n, 1, 1);
		}
	},
	wood: (g, n) => {
		const r = rand(3);
		for (let y = 0; y < n; y++) {
			const v = 205 + Math.floor(25 * Math.sin(y * 0.35 + Math.sin(y * 0.05) * 3) + r() * 12);
			g.fillStyle = `rgb(${v},${v},${v})`;
			g.fillRect(0, y, n, 1);
		}
	},
	brick: (g, n) => {
		g.fillStyle = '#c8c8c8';
		g.fillRect(0, 0, n, n);
		const bh = n / 4;
		const bw = n / 2;
		g.fillStyle = '#ffffff';
		for (let row = 0; row < 4; row++) {
			const off = row % 2 ? bw / 2 : 0;
			for (let x = -bw; x < n + bw; x += bw) g.fillRect(x + off + 2, row * bh + 2, bw - 4, bh - 4);
		}
	},
	slate: (g, n) => {
		const r = rand(5);
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, n, n);
		for (let i = 0; i < 40; i++) {
			const v = 190 + Math.floor(r() * 50);
			g.fillStyle = `rgb(${v},${v},${v})`;
			g.beginPath();
			g.moveTo(r() * n, r() * n);
			g.lineTo(r() * n, r() * n);
			g.lineTo(r() * n, r() * n);
			g.fill();
		}
	},
	metal: (g, n) => {
		const r = rand(9);
		for (let x = 0; x < n; x++) {
			const v = 220 + Math.floor(r() * 30);
			g.fillStyle = `rgb(${v},${v},${v})`;
			g.fillRect(x, 0, 1, n);
		}
	},
	fabric: (g, n) => {
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, n, n);
		g.fillStyle = '#dddddd';
		for (let i = 0; i < n; i += 4) {
			g.fillRect(i, 0, 1, n);
			g.fillRect(0, i, n, 1);
		}
	},
	plastic: (g, n) => {
		// a faint panel edge so big flat parts still show their scale
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, n, n);
		g.strokeStyle = 'rgba(0,0,0,0.07)';
		g.lineWidth = 2;
		g.strokeRect(1, 1, n - 2, n - 2);
	},
};

const textureCache = new Map();
function patternTexture(name) {
	if (!PATTERNS[name]) return null;
	if (!textureCache.has(name)) {
		const tex = new THREE.CanvasTexture(noiseCanvas(128, PATTERNS[name]));
		tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.anisotropy = 4;
		textureCache.set(name, tex);
	}
	return textureCache.get(name);
}

// ------------------------------------------------------------------ studs
// Plastic boxes get the classic look: round studs on the top face and inlets underneath, one per stud
// (one world unit). Both are drawn here (colour shading plus a matching bump map).

const STUD_PX = 64;

function studCanvas(kind, forBump) {
	return noiseCanvas(STUD_PX, (g, n) => {
		const c = n / 2;
		const r = n * 0.3;
		g.fillStyle = forBump ? 'rgb(128,128,128)' : '#ffffff';
		g.fillRect(0, 0, n, n);
		if (kind === 'top') {
			if (forBump) {
				// a raised disc with a soft edge
				const grad = g.createRadialGradient(c, c, r * 0.7, c, c, r * 1.12);
				grad.addColorStop(0, 'rgb(255,255,255)');
				grad.addColorStop(1, 'rgb(128,128,128)');
				g.fillStyle = grad;
				g.beginPath();
				g.arc(c, c, r * 1.12, 0, Math.PI * 2);
				g.fill();
				return;
			}
			// shadow on the lower right, light on the upper left, a flat top
			g.fillStyle = 'rgba(0,0,0,0.16)';
			g.beginPath();
			g.arc(c + 2.5, c + 2.5, r, 0, Math.PI * 2);
			g.fill();
			const grad = g.createLinearGradient(c - r, c - r, c + r, c + r);
			grad.addColorStop(0, '#ffffff');
			grad.addColorStop(1, '#d9d9d9');
			g.fillStyle = grad;
			g.beginPath();
			g.arc(c, c, r, 0, Math.PI * 2);
			g.fill();
			g.strokeStyle = 'rgba(0,0,0,0.12)';
			g.lineWidth = 1.5;
			g.stroke();
			g.fillStyle = 'rgba(255,255,255,0.7)';
			g.beginPath();
			g.arc(c - r * 0.35, c - r * 0.35, r * 0.28, 0, Math.PI * 2);
			g.fill();
		} else {
			// an inlet: a sunken ring
			g.fillStyle = forBump ? 'rgb(40,40,40)' : 'rgba(0,0,0,0.22)';
			g.beginPath();
			g.arc(c, c, r, 0, Math.PI * 2);
			g.fill();
			g.fillStyle = forBump ? 'rgb(128,128,128)' : '#ffffff';
			g.beginPath();
			g.arc(c, c, r * 0.62, 0, Math.PI * 2);
			g.fill();
		}
		if (!forBump) {
			// a faint line between studs, so big plates show their size
			g.strokeStyle = 'rgba(0,0,0,0.05)';
			g.lineWidth = 1;
			g.strokeRect(0.5, 0.5, n - 1, n - 1);
		}
	});
}

const studCache = new Map();
function studTexture(kind, forBump) {
	const key = kind + (forBump ? ':bump' : '');
	if (!studCache.has(key)) {
		const tex = new THREE.CanvasTexture(studCanvas(kind, forBump));
		tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
		if (!forBump) tex.colorSpace = THREE.SRGBColorSpace;
		tex.anisotropy = 8;
		studCache.set(key, tex);
	}
	return studCache.get(key);
}

/** Studs on/off (a setting in the game menu; on by default). */
const STUDS_KEY = 'rer.studs';
export function studsEnabled() {
	try {
		return localStorage.getItem(STUDS_KEY) !== 'off';
	} catch {
		return true;
	}
}
export function setStudsEnabled(on) {
	try {
		localStorage.setItem(STUDS_KEY, on ? 'on' : 'off');
	} catch {
		// settings can't be saved: only this session
	}
}

function studFace(base, kind, repeatU, repeatV) {
	const mat = base.clone();
	mat.map = studTexture(kind, false).clone();
	mat.map.repeat.set(repeatU, repeatV);
	mat.map.needsUpdate = true;
	mat.bumpMap = studTexture(kind, true).clone();
	mat.bumpMap.repeat.set(repeatU, repeatV);
	mat.bumpMap.needsUpdate = true;
	mat.bumpScale = kind === 'top' ? 2.5 : 1.5;
	return mat;
}

const SURFACE = {
	plastic: { roughness: 0.6, metalness: 0, tile: 0 },
	smooth: { roughness: 0.35, metalness: 0, tile: 0 },
	wood: { roughness: 0.8, metalness: 0, tile: 4 },
	brick: { roughness: 0.9, metalness: 0, tile: 3 },
	grass: { roughness: 1, metalness: 0, tile: 8 },
	sand: { roughness: 1, metalness: 0, tile: 6 },
	slate: { roughness: 0.95, metalness: 0, tile: 6 },
	metal: { roughness: 0.35, metalness: 0.8, tile: 6 },
	ice: { roughness: 0.1, metalness: 0.1, tile: 0, opacity: 0.85 },
	neon: { roughness: 0.4, metalness: 0, tile: 0, glow: true },
	glass: { roughness: 0.05, metalness: 0.2, tile: 0, opacity: 0.35 },
	fabric: { roughness: 1, metalness: 0, tile: 2 },
};

/** The material for a part: one material, or six (one per box face) for studded plastic boxes. */
function makeMaterial(part) {
	const base = makeFaceMaterial(part);
	if ((part.shape || 'block') !== 'block' || (part.material || 'plastic') !== 'plastic' || !studsEnabled()) return base;
	if (base.map) {
		base.map.dispose();
		base.map = null;
	}
	const [sx, , sz] = part.size;
	// BoxGeometry face order: +x, -x, +y (top), -y (bottom), +z, -z
	return [base, base, studFace(base, 'top', sx, sz), studFace(base, 'bottom', sx, sz), base, base];
}

function makeFaceMaterial(part) {
	const s = SURFACE[part.material] || SURFACE.plastic;
	const color = new THREE.Color(part.color);
	const opacity = Math.min(s.opacity ?? 1, 1 - part.transparency);
	const mat = new THREE.MeshStandardMaterial({
		color,
		roughness: s.roughness,
		metalness: s.metalness,
		transparent: opacity < 1,
		opacity,
		depthWrite: opacity >= 0.99,
	});
	if (s.glow) {
		mat.emissive = color.clone();
		mat.emissiveIntensity = 0.9;
	}
	const tex = s.tile ? patternTexture(part.material in PATTERNS ? part.material : 'plastic') : null;
	if (tex) {
		mat.map = tex.clone();
		mat.map.needsUpdate = true;
		mat.map.repeat.set(Math.max(1, Math.max(part.size[0], part.size[2]) / s.tile), Math.max(1, Math.max(part.size[1], part.size[2]) / s.tile));
	}
	return mat;
}

// ------------------------------------------------------------------ geometry

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitBall = new THREE.SphereGeometry(0.5, 24, 16);
const unitCylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
const unitWedge = (() => {
	// a ramp: full height at the back (-z), down to nothing at the front (+z)
	const g = new THREE.BufferGeometry();
	const v = [
		// bottom
		-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5,
		// back
		-0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5,
		// slope
		-0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5,
		// left
		-0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5,
		// right
		0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, 0.5,
	];
	g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
	g.computeVertexNormals();
	const uv = [];
	for (let i = 0; i < v.length / 3; i++) uv.push(v[i * 3] + 0.5, v[i * 3 + 1] + 0.5);
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	return g;
})();

function geometryFor(shape) {
	switch (shape) {
		case 'ball':
			return unitBall;
		case 'cylinder':
			return unitCylinder;
		case 'wedge':
			return unitWedge;
		default:
			return unitBox;
	}
}

/** Place a mesh where the part says (position, Euler XYZ degrees, size as scale). */
export function applyTransform(obj, part) {
	obj.position.set(part.position[0], part.position[1], part.position[2]);
	obj.rotation.set(part.rotation[0] * DEG, part.rotation[1] * DEG, part.rotation[2] * DEG, 'XYZ');
	obj.scale.set(part.size[0], part.size[1], part.size[2]);
}

/** The part's opacity (for camera and click checks; materials can be an array). */
export function meshOpacity(mesh) {
	const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
	return m ? m.opacity : 1;
}

export function makePartMesh(part) {
	const mesh = new THREE.Mesh(geometryFor(part.shape), makeMaterial(part));
	mesh.userData.partId = part.id;
	mesh.userData.shape = part.shape;
	mesh.userData.look = lookKey(part);
	mesh.castShadow = part.transparency < 0.5;
	mesh.receiveShadow = true;
	applyTransform(mesh, part);
	return mesh;
}

const lookKey = (p) => [p.shape, p.color, p.material, p.transparency, ...p.size.map((v) => Math.round(v * 100) / 100)].join('|');

/** Update an existing mesh; rebuilds the material only when the look changed. */
export function updatePartMesh(mesh, part) {
	if (mesh.userData.shape !== part.shape) {
		mesh.geometry = geometryFor(part.shape);
		mesh.userData.shape = part.shape;
	}
	const key = lookKey(part);
	if (mesh.userData.look !== key) {
		disposeMaterial(mesh.material);
		mesh.material = makeMaterial(part);
		mesh.userData.look = key;
		mesh.castShadow = part.transparency < 0.5;
	}
	applyTransform(mesh, part);
}

// ------------------------------------------------------------------ batches
// Play mode draws all solid parts of one kind (shape + material) in one go instead of one by one: a place with
// hundreds of parts then costs a phone or tablet a handful of draw calls instead of more than a thousand.
// Each part keeps its own position, size, colour and texture repeat.

/** Metal without reflections is drawn darker, like the full material looks. */
const SIMPLE_TINT = { metal: '#999999' };

/** The material for a whole batch: white, coloured per part, with the texture repeat taken from each part. */
function batchMaterial(source, material, simple) {
	const glow = !!(SURFACE[material] || SURFACE.plastic).glow;
	let mat = source;
	if (simple) {
		mat = new THREE.MeshLambertMaterial({ color: SIMPLE_TINT[material] || '#ffffff', map: source.map });
		mat.emissive.copy(source.emissive);
		mat.emissiveIntensity = source.emissiveIntensity;
		if (source.bumpMap) source.bumpMap.dispose();
		source.dispose();
	}
	mat.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 partRepeat;')
			.replace('#include <uv_vertex>', `#include <uv_vertex>
				#ifdef USE_MAP
					vMapUv *= partRepeat;
				#endif
				#ifdef USE_BUMPMAP
					vBumpMapUv *= partRepeat;
				#endif`);
		// neon glows in the part's own colour
		if (glow) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb;');
	};
	mat.customProgramCacheKey = () => 'rer-parts' + (glow ? '-glow' : '');
	return mat;
}

const hasStuds = (part) => (part.shape || 'block') === 'block' && (part.material || 'plastic') === 'plastic' && studsEnabled();

/** How often the part's texture repeats across it. */
function textureRepeat(part) {
	if (hasStuds(part)) return [part.size[0], part.size[2]];
	const { tile } = SURFACE[part.material] || SURFACE.plastic;
	if (!tile) return [1, 1];
	return [Math.max(1, Math.max(part.size[0], part.size[2]) / tile), Math.max(1, Math.max(part.size[1], part.size[2]) / tile)];
}

const placer = new THREE.Object3D();
const tint = new THREE.Color();

class Batch {
	constructor(group, part, simple) {
		this.group = group;
		this.list = []; // the records drawn, by instance number
		const made = makeMaterial({ ...part, color: '#ffffff', transparency: 0, size: [1, 1, 1] });
		const done = new Map();
		const convert = (m) => {
			if (!done.has(m)) done.set(m, batchMaterial(m, part.material || 'plastic', simple));
			return done.get(m);
		};
		this.material = Array.isArray(made) ? made.map(convert) : convert(made);
		this.shape = part.shape;
		this.grow(16);
	}

	grow(size) {
		const old = this.mesh;
		const geometry = geometryFor(this.shape).clone();
		this.repeat = new THREE.InstancedBufferAttribute(new Float32Array(size * 2), 2);
		geometry.setAttribute('partRepeat', this.repeat);
		const mesh = (this.mesh = new THREE.InstancedMesh(geometry, this.material, size));
		mesh.setColorAt(0, tint.set('#ffffff'));
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		mesh.frustumCulled = false; // its parts are all over the place
		mesh.count = this.list.length;
		this.size = size;
		this.list.forEach((rec, i) => this.write(rec, i));
		this.group.add(mesh);
		if (old) this.drop(old);
	}

	drop(mesh) {
		this.group.remove(mesh);
		mesh.geometry.dispose();
		mesh.dispose();
	}

	write(rec, i) {
		rec.index = i;
		applyTransform(placer, rec.part);
		placer.updateMatrix();
		this.mesh.setMatrixAt(i, placer.matrix);
		this.mesh.setColorAt(i, tint.set(rec.part.color));
		this.repeat.setXY(i, ...textureRepeat(rec.part));
		this.mesh.instanceMatrix.needsUpdate = true;
		this.mesh.instanceColor.needsUpdate = true;
		this.repeat.needsUpdate = true;
	}

	add(rec) {
		if (this.list.length === this.size) this.grow(this.size * 2);
		this.list.push(rec);
		this.mesh.count = this.list.length;
		this.write(rec, this.list.length - 1);
	}

	remove(rec) {
		const last = this.list.pop();
		if (last !== rec) {
			this.list[rec.index] = last;
			this.write(last, rec.index);
		}
		this.mesh.count = this.list.length;
	}

	dispose() {
		this.drop(this.mesh);
		disposeMaterial(this.material);
	}
}

/** The parts of a place in play mode. Solid parts go into batches; see-through ones are drawn one by one. */
class PartBatches {
	constructor(group, simple) {
		this.group = group;
		this.simple = simple;
		this.records = new Map(); // id -> { part, opacity, batch | mesh | neither (invisible) }
		this.batches = new Map();
		this.probe = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial());
		this.probe.matrixAutoUpdate = false;
		this.sphere = new THREE.Sphere();
	}

	upsert(part) {
		const opacity = Math.min((SURFACE[part.material] || SURFACE.plastic).opacity ?? 1, 1 - part.transparency);
		const key = opacity >= 1 ? [part.shape || 'block', part.material || 'plastic', hasStuds(part)].join('|') : opacity > 0 ? 'mesh' : 'none';
		let rec = this.records.get(part.id);
		if (rec && rec.key !== key) {
			this.remove(part.id);
			rec = null;
		}
		if (rec) {
			Object.assign(rec, { part, opacity });
			if (rec.batch) rec.batch.write(rec, rec.index);
			else if (rec.mesh) updatePartMesh(rec.mesh, part);
			return;
		}
		rec = { part, opacity, key };
		this.records.set(part.id, rec);
		if (key === 'none') return;
		if (key === 'mesh') {
			rec.mesh = makePartMesh(part);
			this.group.add(rec.mesh);
			return;
		}
		if (!this.batches.has(key)) this.batches.set(key, new Batch(this.group, part, this.simple));
		rec.batch = this.batches.get(key);
		rec.batch.add(rec);
	}

	remove(id) {
		const rec = this.records.get(id);
		if (!rec) return;
		this.records.delete(id);
		if (rec.batch) rec.batch.remove(rec);
		else if (rec.mesh) {
			this.group.remove(rec.mesh);
			disposePartMesh(rec.mesh);
		}
	}

	clear() {
		for (const id of [...this.records.keys()]) this.remove(id);
		for (const b of this.batches.values()) b.dispose();
		this.batches.clear();
	}

	/** Distance to the nearest part (more solid than see-through) the ray hits, or null. */
	castRay(raycaster) {
		let nearest = null;
		const hits = [];
		for (const { part, opacity } of this.records.values()) {
			if (opacity <= 0.5) continue;
			this.sphere.center.set(part.position[0], part.position[1], part.position[2]);
			this.sphere.radius = Math.hypot(part.size[0], part.size[1], part.size[2]) / 2;
			if (!raycaster.ray.intersectsSphere(this.sphere)) continue;
			this.probe.geometry = geometryFor(part.shape);
			applyTransform(this.probe, part);
			this.probe.updateMatrix();
			this.probe.matrixWorld.copy(this.probe.matrix);
			this.probe.raycast(raycaster, hits);
		}
		for (const h of hits) if (nearest === null || h.distance < nearest) nearest = h.distance;
		return nearest;
	}
}

function disposeMaterial(m) {
	if (Array.isArray(m)) {
		for (const one of new Set(m)) disposeMaterial(one);
		return;
	}
	if (m.map) m.map.dispose();
	if (m.bumpMap) m.bumpMap.dispose();
	m.dispose();
}

export function disposePartMesh(mesh) {
	disposeMaterial(mesh.material);
}

// ------------------------------------------------------------------ sky
// The classic sky: deep blue overhead fading to a pale horizon, a bright sun and soft round clouds, drawn
// into one picture around the world (the place's sky colour sets the blue).

function skyTexture(skyColor) {
	const W = 2048;
	const H = 1024;
	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const g = canvas.getContext('2d');
	const base = new THREE.Color(skyColor);
	const top = base.clone().multiplyScalar(0.62);
	const horizon = base.clone().lerp(new THREE.Color('#ffffff'), 0.55);
	const below = base.clone().lerp(new THREE.Color('#ffffff'), 0.35);
	const grad = g.createLinearGradient(0, 0, 0, H);
	grad.addColorStop(0, '#' + top.getHexString());
	grad.addColorStop(0.3, '#' + base.getHexString());
	grad.addColorStop(0.5, '#' + horizon.getHexString());
	grad.addColorStop(1, '#' + below.getHexString());
	g.fillStyle = grad;
	g.fillRect(0, 0, W, H);

	// the sun, in the direction the world's sun light comes from
	const sunX = W * 0.62;
	const sunY = H * 0.17;
	const glow = g.createRadialGradient(sunX, sunY, 0, sunX, sunY, 140);
	glow.addColorStop(0, 'rgba(255,255,240,1)');
	glow.addColorStop(0.15, 'rgba(255,255,230,0.95)');
	glow.addColorStop(0.35, 'rgba(255,250,210,0.35)');
	glow.addColorStop(1, 'rgba(255,250,210,0)');
	g.fillStyle = glow;
	g.fillRect(sunX - 140, sunY - 140, 280, 280);

	// clouds: clusters of soft white puffs near the horizon band
	const r = rand(12345);
	for (let i = 0; i < 26; i++) {
		const cx = r() * W;
		const cy = H * (0.28 + r() * 0.17);
		const size = 30 + r() * 55;
		const puffs = 5 + Math.floor(r() * 6);
		for (let k = 0; k < puffs; k++) {
			const px = cx + (k - puffs / 2) * size * 0.55 + (r() - 0.5) * size * 0.4;
			const py = cy - Math.sin((k / (puffs - 1)) * Math.PI) * size * 0.45 + (r() - 0.5) * size * 0.2;
			const pr = size * (0.45 + r() * 0.35);
			for (const x of [px, px - W, px + W]) {
				const puff = g.createRadialGradient(x, py, 0, x, py, pr);
				puff.addColorStop(0, 'rgba(255,255,255,0.92)');
				puff.addColorStop(0.6, 'rgba(255,255,255,0.7)');
				puff.addColorStop(1, 'rgba(255,255,255,0)');
				g.fillStyle = puff;
				g.beginPath();
				g.arc(x, py, pr, 0, Math.PI * 2);
				g.fill();
			}
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.mapping = THREE.EquirectangularReflectionMapping;
	tex.colorSpace = THREE.SRGBColorSpace;
	return { texture: tex, horizon };
}

// ------------------------------------------------------------------ scene

/**
 * A scene with sky, fog and sun. Returns { scene, sun, applySettings(settings), parts: Map(id -> mesh),
 * setParts(list), upsertPart(part), removePart(id) }.
 * batched: draw parts in batches (play mode; the builder needs a mesh per part). Then there is castRay(raycaster)
 * instead of parts to pick from. simple: cheaper materials, for phones and tablets.
 */
export function createWorld(renderer, { batched = false, simple = false } = {}) {
	const scene = new THREE.Scene();
	// soft and clean: plenty of sky light so shadows stay light, a warm sun, blurred shadow edges
	const hemi = new THREE.HemisphereLight(0xffffff, 0x9a9a8c, 1.3);
	scene.add(hemi);
	const sun = new THREE.DirectionalLight(0xfff6e8, 1.35);
	sun.position.set(60, 120, 40);
	sun.castShadow = true;
	sun.shadow.mapSize.set(2048, 2048);
	const sc = sun.shadow.camera;
	sc.left = sc.bottom = -120;
	sc.right = sc.top = 120;
	sc.near = 1;
	sc.far = 400;
	sun.shadow.bias = -0.0005;
	sun.shadow.normalBias = 0.04;
	sun.shadow.radius = 4;
	sun.shadow.blurSamples = 12;
	scene.add(sun);
	scene.add(sun.target);
	const ambient = new THREE.AmbientLight(0x8a8a8a, 0.7);
	scene.add(ambient);
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;

	const parts = new Map();
	const group = new THREE.Group();
	scene.add(group);
	const batches = batched ? new PartBatches(group, simple) : null;

	const world = {
		scene,
		sun,
		parts,
		group,
		applySettings(s) {
			if (world.skyFor !== s.skyColor) {
				if (world.sky) world.sky.dispose();
				const sky = skyTexture(s.skyColor);
				world.sky = sky.texture;
				world.skyFor = s.skyColor;
				scene.background = sky.texture;
			}
			scene.fog = new THREE.Fog(new THREE.Color(s.fogColor), s.fogEnd * 0.35, s.fogEnd);
			ambient.color = new THREE.Color(s.ambientColor);
			hemi.color = new THREE.Color(s.skyColor).lerp(new THREE.Color(0xffffff), 0.6);
		},
		/** Keep the shadow area around the camera's focus. */
		followSun(center) {
			sun.position.set(center.x + 60, center.y + 120, center.z + 40);
			sun.target.position.copy(center);
		},
		setParts(list) {
			if (batches) batches.clear();
			for (const mesh of parts.values()) {
				group.remove(mesh);
				disposePartMesh(mesh);
			}
			parts.clear();
			for (const p of list) world.upsertPart(p);
		},
		upsertPart(p) {
			if (batches) return batches.upsert(p);
			const mesh = parts.get(p.id);
			if (mesh) updatePartMesh(mesh, p);
			else {
				const m = makePartMesh(p);
				parts.set(p.id, m);
				group.add(m);
			}
		},
		castRay: (raycaster) => batches.castRay(raycaster),
		removePart(id) {
			if (batches) return batches.remove(id);
			const mesh = parts.get(id);
			if (!mesh) return;
			group.remove(mesh);
			disposePartMesh(mesh);
			parts.delete(id);
		},
	};
	return world;
}

export const NO_3D_MESSAGE = 'Your computer could not start 3D graphics (WebGL). Update your graphics driver, then restart the app.';

export function makeRenderer(canvas) {
	let renderer;
	try {
		renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
	} catch {
		throw new Error(NO_3D_MESSAGE);
	}
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	// the classic look: bright, saturated colours (no filmic tone mapping)
	renderer.toneMapping = THREE.NoToneMapping;
	return renderer;
}

/** Resize renderer + camera to the canvas's CSS size. Call every frame (cheap when nothing changed). */
export function fitToCanvas(renderer, camera) {
	const canvas = renderer.domElement;
	const w = canvas.clientWidth;
	const h = canvas.clientHeight;
	if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
		renderer.setSize(w, h, false);
		camera.aspect = w / Math.max(h, 1);
		camera.updateProjectionMatrix();
	}
}
