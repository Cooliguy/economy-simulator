'use strict';
// The automatic graphics quality: steps down on slow devices, undoes what doesn't help, leaves fast ones alone.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/play/quality.js')));

/** A pretend device: cost(ratio, shadows) says how long a frame takes. */
async function play(cost, { touch = false, chosen = false, start = 2 } = {}) {
	const { AutoQuality } = await load();
	const d = { ratio: start, shadows: !touch };
	const renderer = { getPixelRatio: () => d.ratio, setPixelRatio: (r) => { d.ratio = r; } };
	const q = new AutoQuality(renderer, { touch, shadows: () => d.shadows && !chosen, setShadows: (on) => { d.shadows = on; } });
	for (let i = 0; i < 90 * 20; i++) q.frame(cost(d.ratio, d.shadows));
	return d;
}

test('a fast computer keeps full quality', async () => {
	assert.deepStrictEqual(await play(() => 16.7), { ratio: 2, shadows: true });
});
test('a device slowed by pixels gets fewer of them, and keeps shadows when those cost nothing', async () => {
	const d = await play((r) => r * r * 15);
	assert.ok(d.ratio <= 1.25, `ratio ${d.ratio}`);
	assert.strictEqual(d.shadows, true);
});
test('shadows go first when they are what is slow, unless the player chose them', async () => {
	assert.deepStrictEqual(await play((r, s) => (s ? 40 : 16)), { ratio: 2, shadows: false });
	assert.strictEqual((await play((r, s) => (s ? 40 : 16), { chosen: true })).shadows, true);
});
test('a tablet locked to 30 fps is not made blurry for nothing', async () => {
	assert.strictEqual((await play(() => 33.3, { touch: true })).ratio, 1.5);
});
