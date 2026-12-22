'use strict';
// Character collision for the RE:R engine.
//
// Parts never move by physics (scripts can move them, which counts as a teleport), so the only moving body is
// the player's character: an axis-aligned box that never rotates. Each part is an oriented box (OBB). Overlap and
// push-out use the separating axis test on 15 axes (3 box axes, 3 part axes, 9 cross products), which gives the
// smallest push (minimum translation vector) that frees the character from the part.

const { v3, rotationMatrix, matAxes, clamp } = require('./math');

const CHARACTER = Object.freeze({
	halfExtents: [1, 2.5, 1], // 2 x 5 x 2 studs
	maxStepUp: 1.1, // ledges this high are climbed without jumping
	maxSubstep: 0.4, // studs moved per collision pass, so fast falls don't pass through thin parts
	groundNormalY: 0.65, // surfaces steeper than ~50 degrees are walls
	terminalVelocity: 250,
});

/** Precompute what collision needs from a part: centre, axes, half sizes and its world bounding box. */
function makeCollider(part) {
	const m = rotationMatrix(part.rotation);
	const axes = matAxes(m);
	const half = [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
	// world-space AABB of the OBB, for quick rejection
	const ext = [0, 1, 2].map((k) => Math.abs(axes[0][k]) * half[0] + Math.abs(axes[1][k]) * half[1] + Math.abs(axes[2][k]) * half[2]);
	return {
		id: part.id,
		center: part.position.slice(),
		axes,
		half,
		min: v3.sub(part.position, ext),
		max: v3.add(part.position, ext),
	};
}

const WORLD_AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/**
 * Separating-axis test between an axis-aligned box (centre c, half extents h) and a collider.
 * Returns null if they do not overlap, otherwise { normal, depth } where moving the box by normal * depth
 * separates them (normal points from the part towards the box).
 */
function boxVsCollider(c, h, col) {
	// quick reject on bounding boxes
	for (let k = 0; k < 3; k++) {
		if (c[k] + h[k] <= col.min[k] || c[k] - h[k] >= col.max[k]) return null;
	}
	const d = v3.sub(c, col.center);
	let best = null;
	let bestDepth = Infinity;
	const test = (axis) => {
		const len = v3.len(axis);
		if (len < 1e-6) return true; // parallel edges give a zero axis; skip it
		const n = [axis[0] / len, axis[1] / len, axis[2] / len];
		const ra = Math.abs(n[0]) * h[0] + Math.abs(n[1]) * h[1] + Math.abs(n[2]) * h[2];
		const rb = Math.abs(v3.dot(n, col.axes[0])) * col.half[0] + Math.abs(v3.dot(n, col.axes[1])) * col.half[1] + Math.abs(v3.dot(n, col.axes[2])) * col.half[2];
		const dist = v3.dot(d, n);
		const overlap = ra + rb - Math.abs(dist);
		if (overlap <= 0) return false;
		// prefer face axes on near-ties: edge axes give odd pushes on flat floors
		if (overlap < bestDepth - 1e-6) {
			bestDepth = overlap;
			best = dist < 0 ? v3.scale(n, -1) : n;
		}
		return true;
	};
	for (const a of WORLD_AXES) if (!test(a)) return null;
	for (const a of col.axes) if (!test(a)) return null;
	for (const a of WORLD_AXES) for (const b of col.axes) if (!test(v3.cross(a, b))) return null;
	return { normal: best, depth: bestDepth };
}

/**
 * A set of colliders with a uniform grid for broad-phase lookups. Rebuild a part's entry with update() when a
 * script moves, resizes or rotates it.
 */
class CollisionWorld {
	constructor(parts = [], cellSize = 16) {
		this.cellSize = cellSize;
		this.colliders = new Map(); // id -> collider
		this.cells = new Map(); // "x,y,z" -> Set(id)
		this.big = new Set(); // colliders too large for the grid (e.g. baseplates)
		for (const p of parts) this.update(p);
	}

	_cellRange(col) {
		const s = this.cellSize;
		return [0, 1, 2].map((k) => [Math.floor(col.min[k] / s), Math.floor(col.max[k] / s)]);
	}

	_forCells(col, fn) {
		const r = this._cellRange(col);
		for (let x = r[0][0]; x <= r[0][1]; x++) for (let y = r[1][0]; y <= r[1][1]; y++) for (let z = r[2][0]; z <= r[2][1]; z++) fn(`${x},${y},${z}`);
	}

	_cellCount(col) {
		const r = this._cellRange(col);
		return (r[0][1] - r[0][0] + 1) * (r[1][1] - r[1][0] + 1) * (r[2][1] - r[2][0] + 1);
	}

	remove(id) {
		const col = this.colliders.get(id);
		if (!col) return;
		this.colliders.delete(id);
		if (this.big.delete(id)) return;
		this._forCells(col, (key) => {
			const set = this.cells.get(key);
			if (set) {
				set.delete(id);
				if (!set.size) this.cells.delete(key);
			}
		});
	}

	/** Add, replace or (when the part no longer collides) remove a part. */
	update(part) {
		this.remove(part.id);
		if (part.canCollide === false) return;
		const col = makeCollider(part);
		this.colliders.set(part.id, col);
		if (this._cellCount(col) > 64) {
			this.big.add(part.id);
			return;
		}
		this._forCells(col, (key) => {
			let set = this.cells.get(key);
			if (!set) this.cells.set(key, (set = new Set()));
			set.add(part.id);
		});
	}

	/** Colliders whose bounding box touches the given box. */
	query(min, max) {
		const out = new Set(this.big);
		const s = this.cellSize;
		const lo = min.map((v) => Math.floor(v / s));
		const hi = max.map((v) => Math.floor(v / s));
		for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
			const set = this.cells.get(`${x},${y},${z}`);
			if (set) for (const id of set) out.add(id);
		}
		const result = [];
		for (const id of out) {
			const c = this.colliders.get(id);
			if (c && c.max[0] >= min[0] && c.min[0] <= max[0] && c.max[1] >= min[1] && c.min[1] <= max[1] && c.max[2] >= min[2] && c.min[2] <= max[2]) result.push(c);
		}
		return result;
	}

	/** Ids of parts overlapping (or within `margin` of) a box. Used for touch events. */
	touching(center, half, margin = 0.1) {
		const h = v3.add(half, [margin, margin, margin]);
		const hits = [];
		for (const c of this.query(v3.sub(center, h), v3.add(center, h))) if (boxVsCollider(center, h, c)) hits.push(c.id);
		return hits;
	}

	/** Push a box out of everything it overlaps. Returns the contacts used. */
	resolve(center, half, iterations = 4) {
		const contacts = [];
		for (let it = 0; it < iterations; it++) {
			let deepest = null;
			for (const c of this.query(v3.sub(center, half), v3.add(center, half))) {
				const hit = boxVsCollider(center, half, c);
				if (hit && hit.depth > 1e-5 && (!deepest || hit.depth > deepest.depth)) deepest = { ...hit, id: c.id };
			}
			if (!deepest) break;
			center[0] += deepest.normal[0] * (deepest.depth + 1e-4);
			center[1] += deepest.normal[1] * (deepest.depth + 1e-4);
			center[2] += deepest.normal[2] * (deepest.depth + 1e-4);
			contacts.push(deepest);
		}
		return contacts;
	}
}

/** Move a box down by up to `dist` in small steps until it rests on ground. Changes `center`. */
function sweepDown(world, center, half, dist, step = 0.2) {
	let moved = 0;
	while (moved < dist) {
		const d = Math.min(step, dist - moved);
		center[1] -= d;
		moved += d;
		const hits = world.resolve(center, half);
		if (hits.some((h) => h.normal[1] >= CHARACTER.groundNormalY)) return hits;
	}
	return null;
}

/**
 * Advance one character by dt seconds.
 * state: { position: [x,y,z] (feet), velocity: [x,y,z], grounded: bool }
 * input: { move: [x, z] wanted direction (length <= 1, world space), jump: bool }
 * settings: place settings (gravity, walkSpeed, jumpPower).
 * Returns the same state object, changed in place, plus `landed` and `contacts` for this step.
 */
function stepCharacter(world, state, input, settings, dt) {
	dt = clamp(dt, 0, 0.1);
	const half = CHARACTER.halfExtents;
	const mv = input.move || [0, 0];
	const mlen = Math.hypot(mv[0], mv[1]);
	const dir = mlen > 1 ? [mv[0] / mlen, mv[1] / mlen] : mv;

	// horizontal speed follows input directly (snappy classic feel); vertical is physics
	state.velocity[0] = dir[0] * settings.walkSpeed;
	state.velocity[2] = dir[1] * settings.walkSpeed;
	if (input.jump && state.grounded) {
		state.velocity[1] = settings.jumpPower;
		state.grounded = false;
	}
	state.velocity[1] = Math.max(state.velocity[1] - settings.gravity * dt, -CHARACTER.terminalVelocity);

	const wasGrounded = state.grounded;
	const total = v3.scale(state.velocity, dt);
	const steps = Math.max(1, Math.ceil(v3.len(total) / CHARACTER.maxSubstep));
	const delta = v3.scale(total, 1 / steps);
	const center = [state.position[0], state.position[1] + half[1], state.position[2]];
	let grounded = false;
	const contacts = [];

	for (let i = 0; i < steps; i++) {
		const before = center.slice();
		center[0] += delta[0];
		center[1] += delta[1];
		center[2] += delta[2];
		let hits = world.resolve(center, half);

		// step up small ledges: if a wall stopped us while on the ground, try again from higher up
		const blockedSideways = hits.some((h) => Math.abs(h.normal[1]) < CHARACTER.groundNormalY);
		if (blockedSideways && (wasGrounded || grounded) && (delta[0] || delta[2])) {
			const trial = [before[0] + delta[0], before[1] + CHARACTER.maxStepUp, before[2] + delta[2]];
			const trialHits = world.resolve(trial, half);
			const stillBlocked = trialHits.some((h) => Math.abs(h.normal[1]) < CHARACTER.groundNormalY);
			// only accept if it went further than the blocked attempt and there is room above
			const progress = (p) => (p[0] - before[0]) * delta[0] + (p[2] - before[2]) * delta[2];
			if (!stillBlocked && progress(trial) > progress(center) + 1e-4) {
				// settle back down onto the ledge in small steps so the push-out stays vertical
				const landing = sweepDown(world, trial, half, CHARACTER.maxStepUp + 0.05);
				if (landing) {
					center[0] = trial[0];
					center[1] = trial[1];
					center[2] = trial[2];
					hits = landing;
				}
			}
		}

		for (const h of hits) {
			contacts.push(h);
			if (h.normal[1] >= CHARACTER.groundNormalY) {
				grounded = true;
				if (state.velocity[1] < 0) state.velocity[1] = 0;
			} else if (h.normal[1] <= -CHARACTER.groundNormalY) {
				if (state.velocity[1] > 0) state.velocity[1] = 0;
			}
		}
	}

	// stay glued to the floor when walking down gentle slopes or small steps
	if (!grounded && wasGrounded && state.velocity[1] <= 0) {
		const probe = center.slice();
		if (sweepDown(world, probe, half, 0.6) && probe[1] < center[1]) {
			center[0] = probe[0];
			center[1] = probe[1];
			center[2] = probe[2];
			grounded = true;
			state.velocity[1] = 0;
		}
	}
	if (!grounded) {
		// resting exactly on a surface: check just below the feet
		const probe = [center[0], center[1] - 0.02, center[2]];
		if (world.resolve(probe.slice(), half).some((h) => h.normal[1] >= CHARACTER.groundNormalY) && state.velocity[1] <= 0) {
			grounded = true;
			state.velocity[1] = 0;
		}
	}

	state.position[0] = center[0];
	state.position[1] = center[1] - half[1];
	state.position[2] = center[2];
	state.landed = grounded && !wasGrounded;
	state.grounded = grounded;
	state.contacts = contacts;
	return state;
}

/**
 * Server side movement check. Given the last accepted feet position, the new one the client reports and the
 * time between them, decide whether the move is believable. Generous on purpose: lag and frame hitches make
 * honest clients look fast for a moment. Returns { ok, reason }.
 */
function checkMove(prev, next, dt, settings, opts = {}) {
	const slack = opts.slack ?? 1.6;
	dt = Math.max(dt, 0.05);
	const horizontal = Math.hypot(next[0] - prev[0], next[2] - prev[2]);
	const maxH = settings.walkSpeed * slack * dt + 2;
	if (horizontal > maxH) return { ok: false, reason: `moved ${horizontal.toFixed(1)} studs sideways in ${dt.toFixed(2)}s (limit ${maxH.toFixed(1)})` };
	const up = next[1] - prev[1];
	// highest possible jump plus climbing ledges along the way
	const jumpHeight = settings.gravity > 0 ? (settings.jumpPower * settings.jumpPower) / (2 * settings.gravity) : Infinity;
	const maxUp = Math.min(jumpHeight, settings.jumpPower * dt) * slack + CHARACTER.maxStepUp * Math.ceil(horizontal / 2 + 1) + 1;
	if (up > maxUp) return { ok: false, reason: `rose ${up.toFixed(1)} studs in ${dt.toFixed(2)}s (limit ${maxUp.toFixed(1)})` };
	return { ok: true };
}

module.exports = { CHARACTER, makeCollider, boxVsCollider, CollisionWorld, stepCharacter, checkMove };
