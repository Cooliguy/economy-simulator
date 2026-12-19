'use strict';
// Bundles the app's pages (src/renderer) into dist/. Run with --watch while working on the client.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = __dirname;
const out = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

function copyStatic() {
	fs.mkdirSync(out, { recursive: true });
	for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(root, 'src/renderer', f), path.join(out, f));
	fs.copyFileSync(path.join(root, 'assets/logo.png'), path.join(out, 'logo.png'));
}

const options = {
	entryPoints: [path.join(root, 'src/renderer/main.js')],
	bundle: true,
	format: 'iife',
	platform: 'browser',
	target: ['chrome140'],
	outfile: path.join(out, 'app.js'),
	sourcemap: watch ? 'inline' : false,
	minify: !watch,
	legalComments: 'none',
	logLevel: 'info',
	// The engine's place/physics/protocol files are plain CommonJS with no Node-only code; nothing may pull in the
	// Lua runtime (that only runs in the game server and the local test server).
	external: ['fengari'],
	define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
};

async function main() {
	fs.rmSync(out, { recursive: true, force: true });
	copyStatic();
	if (watch) {
		const ctx = await esbuild.context(options);
		await ctx.watch();
		fs.watch(path.join(root, 'src/renderer'), (_e, f) => f && /\.(html|css)$/.test(f) && copyStatic());
	} else {
		await esbuild.build(options);
	}
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
