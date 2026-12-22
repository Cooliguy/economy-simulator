'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { physics, place, rotationMatrix, mulMat } = require('..');
const { CollisionWorld, stepCharacter, boxVsCollider, makeCollider, checkMove } = physics;

const settings = place.DEFAULT_SETTINGS;
const part = (id, position, size, rotation = [0, 0, 0], extra = {}) => ({ id, position, size, rotation, canCollide: true, ...extra });
const run = (world, state, input, seconds, dt = 1 / 60) => {
	for (let t = 0; t < seconds; t += dt) stepCharacter(world, state, input, settings, dt);
	return state;
};

test('rotation matrix matches XYZ order', () => {
	const m = rotationMatrix([0, 90, 0]);
	const v = mulMat(m, [1, 0, 0]);
	assert.ok(Math.abs(v[0]) < 1e-9 && Math.abs(v[2] + 1) < 1e-9);
});

test('SAT finds no hit for separated boxes and the right push for overlaps', () => {
	const col = makeCollider(part('a', [0, 0, 0], [4, 2, 4]));
	assert.equal(boxVsCollider([0, 5, 0], [1, 1, 1], col), null);
	const hit = boxVsCollider([0, 1.5, 0], [1, 1, 1], col);
	assert.deepEqual(hit.normal, [0, 1, 0]);
	assert.ok(Math.abs(hit.depth - 0.5) < 1e-9);
	// rotated 45 degrees around Y: corner sticks out to x = 2*sqrt(2)
	const rot = makeCollider(part('r', [0, 0, 0], [4, 2, 4], [0, 45, 0]));
	assert.equal(boxVsCollider([3.9, 0, 0], [1, 1, 1], rot), null);
	assert.ok(boxVsCollider([3.7, 0, 0], [1, 1, 1], rot));
});

test('character falls and lands on the baseplate', () => {
	const world = new CollisionWorld(place.defaultPlace().parts);
	const s = run(world, { position: [20, 30, 20], velocity: [0, 0, 0], grounded: false }, {}, 3);
	assert.equal(s.grounded, true);
	assert.ok(Math.abs(s.position[1] - 0) < 0.01, `feet at ${s.position[1]}`);
});

test('character walks, is stopped by a wall, and jumps', () => {
	const world = new CollisionWorld([part('floor', [0, -0.5, 0], [200, 1, 200]), part('wall', [10, 5, 0], [2, 10, 20])]);
	const s = run(world, { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true }, { move: [1, 0] }, 2);
	assert.ok(s.position[0] <= 8.01 && s.position[0] > 7.9, `x = ${s.position[0]}`);
	assert.equal(s.grounded, true);
	// jump: peak height should be about jumpPower^2 / (2 g) = 6.37
	let peak = 0;
	const j = { position: [0, 0, -5], velocity: [0, 0, 0], grounded: true };
	stepCharacter(world, j, { jump: true }, settings, 1 / 60);
	for (let i = 0; i < 120; i++) {
		stepCharacter(world, j, {}, settings, 1 / 60);
		peak = Math.max(peak, j.position[1]);
	}
	assert.ok(peak > 5.8 && peak < 6.8, `peak ${peak}`);
	assert.equal(j.grounded, true);
});

test('steps up small ledges but not tall ones', () => {
	const world = new CollisionWorld([part('floor', [0, -0.5, 0], [200, 1, 200]), part('step', [10, 0.5, 0], [6, 1, 20]), part('tall', [-10, 1.5, 0], [6, 3, 20])]);
	const a = run(world, { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true }, { move: [1, 0] }, 0.6);
	assert.ok(a.position[0] > 8 && Math.abs(a.position[1] - 1) < 0.05, `stepped to ${a.position}`);
	const b = run(world, { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true }, { move: [-1, 0] }, 1.2);
	assert.ok(b.position[0] > -7.01 && b.position[1] < 0.05, `blocked at ${b.position}`);
});

test('fast falls do not pass through thin floors', () => {
	const world = new CollisionWorld([part('thin', [0, 0, 0], [50, 0.2, 50])]);
	const s = { position: [0, 200, 0], velocity: [0, -250, 0], grounded: false };
	run(world, s, {}, 2, 1 / 20);
	assert.ok(Math.abs(s.position[1] - 0.1) < 0.02, `y ${s.position[1]}`);
});

test('walks up a gentle ramp and slides off a steep one', () => {
	const world = new CollisionWorld([part('floor', [0, -0.5, 0], [400, 1, 400]), part('ramp', [20, 0, 0], [30, 1, 10], [0, 0, 20])]);
	const s = run(world, { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true }, { move: [1, 0] }, 1.5);
	assert.ok(s.position[1] > 1.5 && s.position[0] > 20, `climbed to ${s.position}`);
});

test('collision world grid finds parts and supports updates', () => {
	const world = new CollisionWorld([part('a', [100, 0, 100], [2, 2, 2]), part('big', [0, -1, 0], [2000, 1, 2000])]);
	assert.deepEqual(world.touching([100, 1.5, 100], [1, 0.5, 1]).sort(), ['a']);
	world.update(part('a', [0, 50, 0], [2, 2, 2]));
	assert.deepEqual(world.touching([100, 1.5, 100], [1, 0.5, 1]), []);
	world.update(part('a', [0, 50, 0], [2, 2, 2], [0, 0, 0], { canCollide: false }));
	assert.deepEqual(world.touching([0, 50, 0], [1, 1, 1]), []);
	assert.deepEqual(world.touching([0, -1, 0], [1, 1, 1]), ['big']);
});

test('movement check allows normal play and catches teleports', () => {
	assert.equal(checkMove([0, 0, 0], [0.8, 0, 0], 0.05, settings).ok, true);
	assert.equal(checkMove([0, 0, 0], [0, 2.4, 0], 0.05, settings).ok, true);
	assert.equal(checkMove([0, 0, 0], [60, 0, 0], 0.05, settings).ok, false);
	assert.equal(checkMove([0, 0, 0], [0, 40, 0], 0.1, settings).ok, false);
});
