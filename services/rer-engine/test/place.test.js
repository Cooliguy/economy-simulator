'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { place } = require('..');

test('default place is valid and round-trips', () => {
	const p = place.defaultPlace();
	const again = place.parsePlace(place.serializePlace(p));
	assert.deepEqual(again, p);
	assert.equal(p.parts.filter((x) => x.kind === 'spawn').length, 1);
});

test('fills defaults', () => {
	const p = place.parsePlace({ format: 'rer-place', version: 1, parts: [{ id: 'a' }] });
	assert.equal(p.parts[0].anchored, true);
	assert.deepEqual(p.parts[0].size, [4, 1, 2]);
	assert.equal(p.settings.walkSpeed, 16);
	assert.deepEqual(p.scripts, []);
});

test('rejects bad input without throwing', () => {
	assert.equal(place.validatePlace('nope').ok, false);
	assert.equal(place.validatePlace('{}').ok, false);
	assert.equal(place.validatePlace({ format: 'rer-place', version: 99 }).ok, false);
	const r = place.validatePlace({
		format: 'rer-place', version: 1,
		parts: [{ id: 'a', size: [0, 1, 1] }, { id: 'a', color: 'red' }, { id: 'bad id!' }, { id: 'n', position: [NaN, 0, 0] }],
		scripts: [{ id: 's', source: 5 }],
		settings: { walkSpeed: 9999 },
	});
	assert.equal(r.ok, false);
	const all = r.errors.join('\n');
	for (const want of ['size is out of range', 'used twice', 'colour', 'letters, digits', '3 numbers', 'source must be text', 'walkSpeed']) {
		assert.ok(all.includes(want), `missing error about ${want}:\n${all}`);
	}
});

test('limits part count and script size', () => {
	const parts = Array.from({ length: place.LIMITS.maxParts + 1 }, (_, i) => ({ id: 'p' + i }));
	assert.equal(place.validatePlace({ format: 'rer-place', version: 1, parts }).ok, false);
	const big = 'x'.repeat(place.LIMITS.maxScriptBytes + 1);
	assert.equal(place.validatePlace({ format: 'rer-place', version: 1, scripts: [{ id: 's', source: big }] }).ok, false);
});

test('strips control characters from names and accepts a BOM', () => {
	const p = place.parsePlace('\ufeff' + JSON.stringify({ format: 'rer-place', version: 1, name: 'Hi\u0000\u0007 there', parts: [] }));
	assert.equal(p.name, 'Hi there');
});

test('spawn point is on top of a spawn part', () => {
	const p = place.defaultPlace();
	for (let i = 0; i < 50; i++) {
		const s = place.pickSpawn(p);
		assert.ok(Math.abs(s[0]) <= 2 && Math.abs(s[2]) <= 2);
		assert.ok(s[1] > 1 && s[1] < 1.2);
	}
});
