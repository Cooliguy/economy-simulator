'use strict';
// Builds the browser game player into the website's public folder (services/website/public/rer-play/), where the
// site serves it at /rer-play/play.html?placeId=... . The game itself is the RE:R app's play mode
// (services/rer-client/src/renderer/play), so the app and the browser always play the same way; this package only
// brings what that needs to build (esbuild and three) without the app's own, much larger, packages.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = __dirname;
const client = path.join(root, '..', 'rer-client');
const out = path.resolve(process.env.RER_WEB_PLAYER_OUT || path.join(root, '..', 'website', 'public', 'rer-play'));

async function main() {
	fs.rmSync(out, { recursive: true, force: true });
	fs.mkdirSync(out, { recursive: true });
	fs.copyFileSync(path.join(root, 'src', 'play.html'), path.join(out, 'play.html'));
	fs.copyFileSync(path.join(client, 'assets', 'logo.png'), path.join(out, 'logo.png'));
	// the app's sheet (play mode looks the same), then the browser page's own rules
	fs.writeFileSync(path.join(out, 'player.css'),
		fs.readFileSync(path.join(client, 'src', 'renderer', 'style.css'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'src', 'web.css'), 'utf8'));
	await esbuild.build({
		entryPoints: [path.join(root, 'src', 'player.js')],
		bundle: true,
		format: 'iife',
		platform: 'browser',
		// Safari 15 is the oldest browser on iPhones and iPads that still get updates
		target: ['es2020', 'safari15', 'chrome90', 'firefox90'],
		outfile: path.join(out, 'player.js'),
		minify: true,
		legalComments: 'none',
		logLevel: 'warning',
		// the app's files import "three" and "rer-engine/..."; find them here, since the app's packages aren't installed
		nodePaths: [path.join(root, 'node_modules')],
		alias: { 'rer-engine': path.join(root, '..', 'rer-engine') },
		external: ['fengari'],
		define: { 'process.env.NODE_ENV': '"production"' },
	});
	console.log('rer-web-player: built ' + path.relative(process.cwd(), out));
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
