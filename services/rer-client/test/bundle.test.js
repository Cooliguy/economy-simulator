'use strict';
// The page bundle must build, keep its Content-Security-Policy, and not pull in Node-only code.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');

test('renderer bundle builds and stays browser-only', () => {
	execFileSync(process.execPath, [path.join(root, 'build.js')], { cwd: root, stdio: 'pipe' });
	const js = fs.readFileSync(path.join(root, 'dist/app.js'), 'utf8');
	const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
	assert.ok(js.length > 100000);
	assert.doesNotMatch(js, /require\("(fengari|fs|child_process|electron|ws)"\)/);
	assert.match(html, /Content-Security-Policy/);
	assert.match(html, /script-src 'self'/);
	assert.doesNotMatch(html, /unsafe-eval/);
	// page code builds text with el()/textContent only
	const src = fs.readdirSync(path.join(root, 'src/renderer'), { recursive: true }).filter((f) => f.endsWith('.js'));
	for (const f of src) {
		const code = fs.readFileSync(path.join(root, 'src/renderer', f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
		assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
	}
});
