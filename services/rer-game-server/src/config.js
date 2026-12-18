'use strict';
// Settings come from config.json next to package.json (written by app.js setup), then environment variables.
//   RER_GS_LISTEN / RER_GS_PORT       where the manager listens for the website (default 127.0.0.1:3189)
//   RER_GS_GAME_LISTEN                address game ports bind to (default 0.0.0.0)
//   RER_GS_AUTHORIZATION              must equal GameServerAuthorization in the website's appsettings.json
//   RER_GS_WEBSITE                    the website as this machine reaches it (default http://127.0.0.1:5000)
const fs = require('fs');
const path = require('path');

function load() {
	const file = process.env.RER_GS_CONFIG || path.join(__dirname, '..', 'config.json');
	let json = {};
	if (fs.existsSync(file)) json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
	const env = process.env;
	const cfg = {
		listen: env.RER_GS_LISTEN || json.listen || '127.0.0.1',
		port: Number(env.RER_GS_PORT || json.port || 3189),
		gameListen: env.RER_GS_GAME_LISTEN || json.gameListen || '0.0.0.0',
		authorization: env.RER_GS_AUTHORIZATION || json.authorization || '',
		website: (env.RER_GS_WEBSITE || json.website || 'http://127.0.0.1:5000').replace(/\/+$/, ''),
		maxGames: Number(env.RER_GS_MAX_GAMES || json.maxGames || 10),
		maxPlayers: Number(json.maxPlayers || 30),
		idleShutdownSeconds: Number(json.idleShutdownSeconds || 120),
		instanceMemoryMB: Number(json.instanceMemoryMB || 512),
		scriptMemoryMB: Number(json.scriptMemoryMB || 300),
	};
	if (!cfg.authorization || cfg.authorization.length < 16) {
		throw new Error('rer-game-server: set "authorization" in config.json (or RER_GS_AUTHORIZATION) to the website\'s GameServerAuthorization value');
	}
	return cfg;
}

module.exports = { load };
