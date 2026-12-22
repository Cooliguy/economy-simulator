'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { CollisionWorld } = require('../src/physics');
const { Ragdoll } = require('../src/ragdoll');

const part = (id, position, size, rotation = [0, 0, 0]) => ({ id, position, size, rotation, canCollide: true });
const NO_TURN = [0, 0, 0, 1];
const run = (doll, seconds, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) doll.step(dt); };
/** The body the game breaks up: head, torso, arms, legs, standing on y = 0. */
const body = () => [
	{ half: [0.55, 0.55, 0.55], position: [0, 4.15, 0] },
	{ half: [0.9, 0.9, 0.45], position: [0, 2.7, 0] },
	{ half: [0.45, 0.9, 0.45], position: [-1.35, 2.7, 0] },
	{ half: [0.45, 0.9, 0.45], position: [1.35, 2.7, 0] },
	{ half: [0.45, 0.9, 0.45], position: [-0.45, 0.9, 0] },
	{ half: [0.45, 0.9, 0.45], position: [0.45, 0.9, 0] },
].map((p, i) => ({ ...p, quaternion: NO_TURN, velocity: [(i - 2) * 2, 6, (i % 3) * 3 - 3], spin: [i, 3 - i, 2] }));

test('a body falls to pieces that end up at rest on the floor, not in it', () => {
	const doll = new Ragdoll(new CollisionWorld([part(1, [0, -0.5, 0], [100, 1, 100])]), body());
	run(doll, 4);
	for (const p of doll.pieces) {
		const lowest = Math.min(...p.world.map((v) => v[1]));
		assert.ok(lowest > -0.1, `sank to ${lowest}`);
		assert.ok(p.position[1] < 2.5, `hangs at ${p.position[1]}`);
		assert.ok(Math.hypot(...p.velocity) < 0.5, `still moving at ${Math.hypot(...p.velocity)}`);
	}
});

test('a piece dropped on a ledge lands on the ledge', () => {
	const world = new CollisionWorld([part(1, [0, -0.5, 0], [100, 1, 100]), part(2, [0, 5, 0], [6, 1, 6])]);
	const doll = new Ragdoll(world, [{ half: [0.45, 0.9, 0.45], position: [0, 9, 0], quaternion: NO_TURN, spin: [2, 0, 1] }]);
	run(doll, 3);
	assert.ok(doll.pieces[0].position[1] > 5.8, `at ${doll.pieces[0].position[1]}`);
});

test('a wall stops a piece', () => {
	const world = new CollisionWorld([part(1, [0, -0.5, 0], [100, 1, 100]), part(2, [5, 5, 0], [1, 10, 20])]);
	const doll = new Ragdoll(world, [{ half: [0.55, 0.55, 0.55], position: [0, 3, 0], quaternion: NO_TURN, velocity: [50, 0, 0] }]);
	run(doll, 2);
	assert.ok(doll.pieces[0].position[0] < 4.5, `at ${doll.pieces[0].position[0]}`);
});

test('pieces slide down a steep ramp and falling very fast does not go through the floor', () => {
	const ramp = new CollisionWorld([part(1, [0, 0, 0], [40, 1, 10], [0, 0, 45])]);
	const slider = new Ragdoll(ramp, [{ half: [0.5, 0.5, 0.5], position: [0, 2, 0], quaternion: NO_TURN }]);
	run(slider, 1);
	assert.ok(slider.pieces[0].position[0] < -2, `at ${slider.pieces[0].position[0]}`);
	const floor = new CollisionWorld([part(1, [0, -0.5, 0], [100, 1, 100])]);
	const fast = new Ragdoll(floor, [{ half: [0.45, 0.9, 0.45], position: [0, 30, 0], quaternion: NO_TURN, velocity: [0, -250, 0] }]);
	run(fast, 3);
	assert.ok(fast.pieces[0].position[1] > 0.3, `at ${fast.pieces[0].position[1]}`);
});

test('two pieces dropped on the same spot do not end up inside each other', () => {
	const box = (y) => ({ half: [0.5, 0.5, 0.5], position: [0, y, 0], quaternion: NO_TURN });
	const doll = new Ragdoll(new CollisionWorld([part(1, [0, -0.5, 0], [100, 1, 100])]), [box(1), box(3)]);
	run(doll, 3);
	const [a, b] = doll.pieces;
	assert.ok(Math.hypot(...a.position.map((v, k) => v - b.position[k])) > 0.9);
});
