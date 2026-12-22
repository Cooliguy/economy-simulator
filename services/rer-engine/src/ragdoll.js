'use strict';
// Loose body pieces as real rigid boxes: they fall, tumble, bounce, slide and pile up on the place's parts and on
// each other. Only for looks (each player's own screen runs it when someone dies); the server never needs it.
//
// Every piece is a box with points spread over its surface. A point inside a part (or another piece) is a contact,
// and contacts push back with impulses, including friction.

const { v3 } = require('./math');

const STEP = 1 / 120;
const MAX_STEPS = 12; // per call, so a slow frame can't snowball
const MAX_SPEED = 60; // half a stud per step: pieces don't shoot through floors
const MAX_SPIN = 25;
const POINT_SPACING = 0.6;
const FRICTION = 0.5;
const BOUNCE = 0.3;
const SOLVER_PASSES = 6;

/** The three axes (world space) of a box turned by quaternion [x, y, z, w]. */
function axesOf([x, y, z, w]) {
	return [
		[1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
		[2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
		[2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
	];
}

/** Points over a box's surface, no further apart than POINT_SPACING. */
function surfacePoints(half) {
	const steps = half.map((h) => Math.max(1, Math.ceil((2 * h) / POINT_SPACING)));
	const out = [];
	for (let i = 0; i <= steps[0]; i++) for (let j = 0; j <= steps[1]; j++) for (let k = 0; k <= steps[2]; k++) {
		if (i % steps[0] && j % steps[1] && k % steps[2]) continue; // inside the box
		out.push([(i / steps[0]) * 2 * half[0] - half[0], (j / steps[1]) * 2 * half[1] - half[1], (k / steps[2]) * 2 * half[2] - half[2]]);
	}
	return out;
}

function limit(v, max) {
	const len = v3.len(v);
	if (len > max) for (let k = 0; k < 3; k++) v[k] *= max / len;
}

/** How deep a point is inside a box, and the shortest way out. Null when it is outside. */
function pointInBox(p, center, axes, half) {
	const dx = p[0] - center[0];
	const dy = p[1] - center[1];
	const dz = p[2] - center[2];
	let depth = Infinity;
	let axis = 0;
	let sign = 1;
	for (let k = 0; k < 3; k++) {
		const a = axes[k];
		const d = dx * a[0] + dy * a[1] + dz * a[2];
		const inside = half[k] - Math.abs(d);
		if (inside <= 0) return null;
		if (inside < depth) {
			depth = inside;
			axis = k;
			sign = d < 0 ? -1 : 1;
		}
	}
	return { depth, normal: v3.scale(axes[axis], sign) };
}

class Ragdoll {
	/**
	 * @param {{ query(min, max): object[] }} world  the place's CollisionWorld
	 * @param {{ half, position, quaternion, velocity?, spin? }[]} pieces  half sizes, centre, turn [x, y, z, w]
	 */
	constructor(world, pieces) {
		this.world = world;
		this.time = 0;
		this.pieces = pieces.map((p) => {
			const [x, y, z] = p.half;
			const mass = 8 * x * y * z;
			return {
				half: p.half.slice(),
				position: p.position.slice(),
				quaternion: p.quaternion.slice(),
				velocity: (p.velocity || [0, 0, 0]).slice(),
				spin: (p.spin || [0, 0, 0]).slice(),
				invMass: 1 / mass,
				invInertia: [3 / (mass * (y * y + z * z)), 3 / (mass * (x * x + z * z)), 3 / (mass * (x * x + y * y))],
				radius: Math.hypot(x, y, z),
				points: surfacePoints(p.half),
				axes: axesOf(p.quaternion),
			};
		});
	}

	/** Move everything on by dt seconds. */
	step(dt, gravity = 60) {
		this.time += dt;
		for (let i = 0; this.time >= STEP && i < MAX_STEPS; i++) {
			this.time -= STEP;
			this._substep(gravity);
		}
		if (this.time > STEP) this.time = 0;
	}

	_substep(gravity) {
		for (const b of this.pieces) {
			b.velocity[1] -= gravity * STEP;
			limit(b.velocity, MAX_SPEED);
			limit(b.spin, MAX_SPIN);
			for (let k = 0; k < 3; k++) {
				b.velocity[k] *= 1 - 0.2 * STEP;
				b.spin[k] *= 1 - 1.5 * STEP;
				b.position[k] += b.velocity[k] * STEP;
			}
			// turn by the spin
			const [x, y, z, w] = b.quaternion;
			const [sx, sy, sz] = b.spin;
			const h = STEP / 2;
			const q = [
				x + h * (sx * w + sy * z - sz * y),
				y + h * (sy * w + sz * x - sx * z),
				z + h * (sz * w + sx * y - sy * x),
				w - h * (sx * x + sy * y + sz * z),
			];
			const len = Math.hypot(...q);
			b.quaternion = q.map((v) => v / len);
			b.axes = axesOf(b.quaternion);
			b.world = b.points.map((p) => [0, 1, 2].map((k) => b.position[k] + b.axes[0][k] * p[0] + b.axes[1][k] * p[1] + b.axes[2][k] * p[2]));
		}

		const contacts = [];
		const pushes = []; // the deepest contact of each touching pair, to move them apart
		const touch = (a, other, center, axes, half) => {
			let deepest = null;
			for (const p of a.world) {
				const hit = pointInBox(p, center, axes, half);
				if (!hit) continue;
				contacts.push(this._contact(a, other, p, hit.normal));
				if (!deepest || hit.depth > deepest.depth) deepest = hit;
			}
			if (deepest) pushes.push({ a, b: other, ...deepest });
		};
		for (const a of this.pieces) {
			a.touching = false;
			const r = [a.radius, a.radius, a.radius];
			for (const c of this.world.query(v3.sub(a.position, r), v3.add(a.position, r))) touch(a, null, c.center, c.axes, c.half);
			for (const b of this.pieces) if (a !== b && v3.dist(a.position, b.position) < a.radius + b.radius) touch(a, b, b.position, b.axes, b.half);
		}
		for (let i = 0; i < SOLVER_PASSES; i++) for (const c of contacts) this._solve(c);
		for (const { a, b, normal, depth } of pushes) {
			const move = Math.max(0, depth - 0.01) * 0.4;
			const share = b ? b.invMass / (a.invMass + b.invMass) : 0;
			for (let k = 0; k < 3; k++) {
				a.position[k] += normal[k] * move * (1 - share);
				if (b) b.position[k] -= normal[k] * move * share;
			}
		}
		// come to rest instead of trembling
		for (const b of this.pieces) if (b.touching && v3.len(b.velocity) < 0.8 && v3.len(b.spin) < 0.8) {
			for (let k = 0; k < 3; k++) {
				b.velocity[k] *= 0.9;
				b.spin[k] *= 0.9;
			}
		}
	}

	_contact(a, b, point, normal) {
		a.touching = true;
		if (b) b.touching = true;
		const c = { a, b, normal, ra: v3.sub(point, a.position), rb: b ? v3.sub(point, b.position) : null, pushed: 0 };
		const speed = v3.dot(this._relative(c), normal);
		c.bounce = speed < -4 ? -speed * BOUNCE : 0;
		c.mass = this._mass(c, normal);
		return c;
	}

	/** Speed of a's contact point against b's (or against the still world). */
	_relative({ a, b, ra, rb }) {
		const v = v3.add(a.velocity, v3.cross(a.spin, ra));
		return b ? v3.sub(v, v3.add(b.velocity, v3.cross(b.spin, rb))) : v;
	}

	/** How much a push along n at the contact speeds the two apart, as a mass. */
	_mass({ a, b, ra, rb }, n) {
		let k = a.invMass + v3.dot(v3.cross(this._turn(a, v3.cross(ra, n)), ra), n);
		if (b) k += b.invMass + v3.dot(v3.cross(this._turn(b, v3.cross(rb, n)), rb), n);
		return 1 / k;
	}

	/** The change of spin a turning push gives a piece. */
	_turn(body, t) {
		const out = [0, 0, 0];
		for (let k = 0; k < 3; k++) {
			const amount = v3.dot(body.axes[k], t) * body.invInertia[k];
			for (let i = 0; i < 3; i++) out[i] += body.axes[k][i] * amount;
		}
		return out;
	}

	_push(body, r, impulse, sign) {
		const turn = this._turn(body, v3.cross(r, impulse));
		for (let k = 0; k < 3; k++) {
			body.velocity[k] += impulse[k] * body.invMass * sign;
			body.spin[k] += turn[k] * sign;
		}
	}

	_solve(c) {
		const apply = (impulse) => {
			this._push(c.a, c.ra, impulse, 1);
			if (c.b) this._push(c.b, c.rb, impulse, -1);
		};
		// apart: only ever push, never pull
		const before = c.pushed;
		c.pushed = Math.max(0, before + (c.bounce - v3.dot(this._relative(c), c.normal)) * c.mass);
		apply(v3.scale(c.normal, c.pushed - before));
		// friction against the sideways slide
		const v = this._relative(c);
		const slide = v3.sub(v, v3.scale(c.normal, v3.dot(v, c.normal)));
		const speed = v3.len(slide);
		if (speed < 1e-4) return;
		const dir = v3.scale(slide, 1 / speed);
		apply(v3.scale(dir, -Math.min(speed * this._mass(c, dir), FRICTION * c.pushed / SOLVER_PASSES)));
	}
}

module.exports = { Ragdoll };
