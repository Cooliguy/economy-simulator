'use strict';
// The RE:R place file: one JSON document that holds a whole game world. The website stores it as the place
// asset's content, the game server loads it, and the builder in the client app edits and publishes it.
//
// {
//   "format": "rer-place", "version": 1,
//   "settings": { gravity, walkSpeed, jumpPower, maxHealth, fallHeight, skyColor, ambientColor, fogColor, fogEnd },
//   "parts":   [ { id, name, kind, shape, position, size, rotation, color, transparency, material, anchored,
//                  canCollide, tags } ],
//   "scripts": [ { id, name, source, enabled } ]
// }
//
// Every part is a box for collision. `shape` only changes how it is drawn ("block", "ball", "cylinder", "wedge").
// `kind` is "part" or "spawn": players appear on top of a random spawn part.

const FORMAT = 'rer-place';
const VERSION = 1;

const LIMITS = Object.freeze({
	maxBytes: 8 * 1024 * 1024,
	maxParts: 10000,
	maxScripts: 200,
	maxScriptBytes: 100 * 1024,
	maxNameLength: 100,
	maxTags: 16,
	maxCoordinate: 100000,
	minSize: 0.05,
	maxSize: 2048,
});

const MATERIALS = Object.freeze(['plastic', 'smooth', 'wood', 'brick', 'grass', 'sand', 'slate', 'metal', 'ice', 'neon', 'glass', 'fabric']);
const SHAPES = Object.freeze(['block', 'ball', 'cylinder', 'wedge']);
const KINDS = Object.freeze(['part', 'spawn']);

const DEFAULT_SETTINGS = Object.freeze({
	gravity: 196.2,
	walkSpeed: 16,
	jumpPower: 50,
	maxHealth: 100,
	fallHeight: -250,
	skyColor: '#8ec9f5',
	ambientColor: '#8a8a8a',
	fogColor: '#c5def2',
	fogEnd: 1500,
});

const SETTING_RANGES = Object.freeze({
	gravity: [0, 2000],
	walkSpeed: [0, 200],
	jumpPower: [0, 500],
	maxHealth: [1, 100000],
	fallHeight: [-100000, 0],
	fogEnd: [50, 100000],
});

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Works in Node (game server) and in the browser (the game app's builder), so no Buffer here.
const utf8Length = (s) => (typeof Buffer !== 'undefined' ? Buffer.byteLength(s, 'utf8') : new TextEncoder().encode(s).length);
const isBytes = (v) => (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) || v instanceof Uint8Array;
const bytesToString = (v) => (typeof Buffer !== 'undefined' && Buffer.isBuffer(v) ? v.toString('utf8') : new TextDecoder().decode(v));
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

class PlaceError extends Error {
	constructor(errors) {
		super(errors.slice(0, 5).join('; ') + (errors.length > 5 ? ` (and ${errors.length - 5} more)` : ''));
		this.name = 'PlaceError';
		this.errors = errors;
	}
}

function isNum(v) {
	return typeof v === 'number' && Number.isFinite(v);
}

function cleanName(v, fallback) {
	if (typeof v !== 'string') return fallback;
	// strip control characters, collapse to the length limit
	const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, LIMITS.maxNameLength);
	return s.length ? s : fallback;
}

function vec(v, label, errors, { def, min = -LIMITS.maxCoordinate, max = LIMITS.maxCoordinate } = {}) {
	if (v === undefined && def) return def.slice();
	if (!Array.isArray(v) || v.length !== 3 || !v.every(isNum)) {
		errors.push(`${label} must be an array of 3 numbers`);
		return def ? def.slice() : [0, 0, 0];
	}
	if (v.some((n) => n < min || n > max)) errors.push(`${label} is out of range (${min} to ${max})`);
	return [v[0], v[1], v[2]];
}

function normalizeColor(v, label, errors, def) {
	if (v === undefined) return def;
	if (typeof v !== 'string' || !COLOR_RE.test(v)) {
		errors.push(`${label} must be a colour like "#a1b2c3"`);
		return def;
	}
	return v.toLowerCase();
}

function normalizeSettings(s, errors) {
	const out = { ...DEFAULT_SETTINGS };
	if (s === undefined) return out;
	if (typeof s !== 'object' || s === null || Array.isArray(s)) {
		errors.push('settings must be an object');
		return out;
	}
	for (const [key, [lo, hi]] of Object.entries(SETTING_RANGES)) {
		if (s[key] === undefined) continue;
		if (!isNum(s[key]) || s[key] < lo || s[key] > hi) errors.push(`settings.${key} must be a number from ${lo} to ${hi}`);
		else out[key] = s[key];
	}
	for (const key of ['skyColor', 'ambientColor', 'fogColor']) out[key] = normalizeColor(s[key], `settings.${key}`, errors, out[key]);
	return out;
}

function normalizePart(p, i, errors, ids) {
	const label = `parts[${i}]`;
	if (typeof p !== 'object' || p === null || Array.isArray(p)) {
		errors.push(`${label} must be an object`);
		return null;
	}
	let id = p.id;
	if (typeof id !== 'string' || !ID_RE.test(id)) {
		errors.push(`${label}.id must be 1-64 letters, digits, _ or -`);
		id = `p${i}`;
	}
	if (ids.has(id)) errors.push(`${label}.id "${id}" is used twice`);
	ids.add(id);
	const pick = (key, list, def) => {
		if (p[key] === undefined) return def;
		if (!list.includes(p[key])) {
			errors.push(`${label}.${key} must be one of ${list.join(', ')}`);
			return def;
		}
		return p[key];
	};
	const bool = (key, def) => {
		if (p[key] === undefined) return def;
		if (typeof p[key] !== 'boolean') errors.push(`${label}.${key} must be true or false`);
		return p[key] === true;
	};
	let transparency = 0;
	if (p.transparency !== undefined) {
		if (!isNum(p.transparency) || p.transparency < 0 || p.transparency > 1) errors.push(`${label}.transparency must be from 0 to 1`);
		else transparency = p.transparency;
	}
	let tags = [];
	if (p.tags !== undefined) {
		if (!Array.isArray(p.tags) || p.tags.length > LIMITS.maxTags || !p.tags.every((t) => typeof t === 'string' && ID_RE.test(t))) {
			errors.push(`${label}.tags must be up to ${LIMITS.maxTags} short words`);
		} else tags = [...new Set(p.tags)];
	}
	return {
		id,
		name: cleanName(p.name, 'Part'),
		kind: pick('kind', KINDS, 'part'),
		shape: pick('shape', SHAPES, 'block'),
		position: vec(p.position, `${label}.position`, errors, { def: [0, 0, 0] }),
		size: vec(p.size, `${label}.size`, errors, { def: [4, 1, 2], min: LIMITS.minSize, max: LIMITS.maxSize }),
		rotation: vec(p.rotation, `${label}.rotation`, errors, { def: [0, 0, 0], min: -360, max: 360 }),
		color: normalizeColor(p.color, `${label}.color`, errors, '#a3a2a5'),
		transparency,
		material: pick('material', MATERIALS, 'plastic'),
		anchored: bool('anchored', true),
		canCollide: bool('canCollide', true),
		tags,
	};
}

function normalizeScript(s, i, errors, ids) {
	const label = `scripts[${i}]`;
	if (typeof s !== 'object' || s === null || Array.isArray(s)) {
		errors.push(`${label} must be an object`);
		return null;
	}
	let id = s.id;
	if (typeof id !== 'string' || !ID_RE.test(id)) {
		errors.push(`${label}.id must be 1-64 letters, digits, _ or -`);
		id = `s${i}`;
	}
	if (ids.has(id)) errors.push(`${label}.id "${id}" is used twice`);
	ids.add(id);
	let source = s.source;
	if (typeof source !== 'string') {
		errors.push(`${label}.source must be text`);
		source = '';
	} else if (utf8Length(source) > LIMITS.maxScriptBytes) {
		errors.push(`${label}.source is larger than ${LIMITS.maxScriptBytes / 1024} KB`);
	}
	if (s.enabled !== undefined && typeof s.enabled !== 'boolean') errors.push(`${label}.enabled must be true or false`);
	return { id, name: cleanName(s.name, 'Script'), source, enabled: s.enabled !== false };
}

/**
 * Check a place and fill in every default. Accepts a parsed object, a JSON string or a Buffer.
 * Returns { ok: true, place } or { ok: false, errors: [...] }. Never throws.
 */
function validatePlace(input) {
	const errors = [];
	let doc = input;
	try {
		if (isBytes(doc)) doc = bytesToString(doc);
		if (typeof doc === 'string') {
			if (utf8Length(doc) > LIMITS.maxBytes) return { ok: false, errors: [`place is larger than ${LIMITS.maxBytes / 1024 / 1024} MB`] };
			doc = JSON.parse(doc.charCodeAt(0) === 0xfeff ? doc.slice(1) : doc);
		}
	} catch (e) {
		return { ok: false, errors: ['place is not valid JSON'] };
	}
	if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return { ok: false, errors: ['place must be a JSON object'] };
	if (doc.format !== FORMAT) return { ok: false, errors: [`not a place file (format must be "${FORMAT}")`] };
	if (!Number.isInteger(doc.version) || doc.version < 1) errors.push('version must be a whole number');
	else if (doc.version > VERSION) errors.push(`place was made by a newer version (${doc.version}); this engine reads version ${VERSION}`);

	const parts = doc.parts === undefined ? [] : doc.parts;
	const scripts = doc.scripts === undefined ? [] : doc.scripts;
	if (!Array.isArray(parts)) errors.push('parts must be a list');
	else if (parts.length > LIMITS.maxParts) errors.push(`too many parts (${parts.length}, the limit is ${LIMITS.maxParts})`);
	if (!Array.isArray(scripts)) errors.push('scripts must be a list');
	else if (scripts.length > LIMITS.maxScripts) errors.push(`too many scripts (${scripts.length}, the limit is ${LIMITS.maxScripts})`);
	if (errors.length) return { ok: false, errors };

	const partIds = new Set();
	const scriptIds = new Set();
	const place = {
		format: FORMAT,
		version: VERSION,
		name: cleanName(doc.name, 'Place'),
		settings: normalizeSettings(doc.settings, errors),
		parts: parts.map((p, i) => normalizePart(p, i, errors, partIds)).filter(Boolean),
		scripts: scripts.map((s, i) => normalizeScript(s, i, errors, scriptIds)).filter(Boolean),
	};
	if (errors.length) return { ok: false, errors };
	return { ok: true, place };
}

/** Like validatePlace, but throws a PlaceError on bad input. */
function parsePlace(input) {
	const r = validatePlace(input);
	if (!r.ok) throw new PlaceError(r.errors);
	return r.place;
}

function serializePlace(place, pretty = false) {
	return JSON.stringify(place, null, pretty ? '\t' : undefined);
}

/** A new, empty world: a large baseplate, one spawn and a starter script. */
function defaultPlace(name = 'Baseplate') {
	return parsePlace({
		format: FORMAT,
		version: VERSION,
		name,
		settings: {},
		parts: [
			{ id: 'baseplate', name: 'Baseplate', position: [0, -0.5, 0], size: [512, 1, 512], color: '#5c8a4a', material: 'grass' },
			{ id: 'spawn', name: 'Spawn', kind: 'spawn', position: [0, 0.5, 0], size: [6, 1, 6], color: '#e8e8e8', material: 'smooth' },
		],
		scripts: [
			{
				id: 'welcome',
				name: 'Welcome',
				source: [
					'-- Runs on the game server. See the scripting guide in the builder (Help > Scripting).',
					'game.onPlayerJoin(function(player)',
					'  chat.system(player.name .. " joined the game")',
					'end)',
					'',
				].join('\n'),
			},
		],
	});
}

/** Pick a spawn location (position of the character's feet) for a new or respawning player. */
function pickSpawn(place, random = Math.random) {
	const spawns = place.parts.filter((p) => p.kind === 'spawn');
	if (!spawns.length) return [0, 5, 0];
	const s = spawns[Math.floor(random() * spawns.length) % spawns.length];
	const top = s.position[1] + s.size[1] / 2;
	const jitter = () => (random() - 0.5) * Math.max(0, Math.min(s.size[0], s.size[2]) - 2);
	return [s.position[0] + jitter(), top + 0.05, s.position[2] + jitter()];
}

module.exports = {
	FORMAT,
	VERSION,
	LIMITS,
	MATERIALS,
	SHAPES,
	KINDS,
	DEFAULT_SETTINGS,
	PlaceError,
	validatePlace,
	parsePlace,
	normalizePart: (p, errors = []) => normalizePart(p, 0, errors, new Set()),
	serializePlace,
	defaultPlace,
	pickSpawn,
};
