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

const SURFACE = {
	plastic: { roughness: 0.55, metalness: 0, tile: 4 },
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

function makeMaterial(part) {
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

const lookKey = (p) => [p.shape, p.color, p.material, p.transparency, Math.round(p.size[0]), Math.round(p.size[1]), Math.round(p.size[2])].join('|');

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

function disposeMaterial(m) {
	if (m.map) m.map.dispose();
	m.dispose();
}

export function disposePartMesh(mesh) {
	disposeMaterial(mesh.material);
}

// ------------------------------------------------------------------ scene

/**
 * A scene with sky, fog and sun. Returns { scene, sun, applySettings(settings), parts: Map(id -> mesh),
 * setParts(list), upsertPart(part), removePart(id) }.
 */
export function createWorld(renderer) {
	const scene = new THREE.Scene();
	const hemi = new THREE.HemisphereLight(0xffffff, 0x445544, 0.9);
	scene.add(hemi);
	const sun = new THREE.DirectionalLight(0xffffff, 1.6);
	sun.position.set(60, 120, 40);
	sun.castShadow = true;
	sun.shadow.mapSize.set(2048, 2048);
	const sc = sun.shadow.camera;
	sc.left = sc.bottom = -120;
	sc.right = sc.top = 120;
	sc.near = 1;
	sc.far = 400;
	sun.shadow.bias = -0.0005;
	scene.add(sun);
	scene.add(sun.target);
	const ambient = new THREE.AmbientLight(0x8a8a8a, 0.6);
	scene.add(ambient);
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;

	const parts = new Map();
	const group = new THREE.Group();
	scene.add(group);

	const world = {
		scene,
		sun,
		parts,
		group,
		applySettings(s) {
			scene.background = new THREE.Color(s.skyColor);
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
			for (const mesh of parts.values()) {
				group.remove(mesh);
				disposePartMesh(mesh);
			}
			parts.clear();
			for (const p of list) world.upsertPart(p);
		},
		upsertPart(p) {
			const mesh = parts.get(p.id);
			if (mesh) updatePartMesh(mesh, p);
			else {
				const m = makePartMesh(p);
				parts.set(p.id, m);
				group.add(m);
			}
		},
		removePart(id) {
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
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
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
