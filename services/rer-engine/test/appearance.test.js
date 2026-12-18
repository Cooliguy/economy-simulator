'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanAppearance } = require('../src/game');

test('appearance keeps colours and picture ids only', () => {
	const a = cleanAppearance({
		head: '#F2C79B', torso: 'red', leftArm: '#12345', face: '42', shirt: 7, pants: '0', tshirt: '../x', hat: '5', __proto__: { x: 1 },
	});
	assert.deepStrictEqual(a, { head: '#f2c79b', face: '42', shirt: '7' });
	assert.strictEqual(cleanAppearance(null), null);
	assert.strictEqual(cleanAppearance('x'), null);
	assert.strictEqual(cleanAppearance({ torso: 'javascript:1' }), null);
});
