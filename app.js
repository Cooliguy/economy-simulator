#!/usr/bin/env node
'use strict';
/*
 * Retro Economy: Redux - host launcher
 * ====================================
 * One script to set up, run and update the whole site on a hosting machine. It only uses Node's
 * built-in modules, so it works before anything is installed.
 *
 *   node app.js                     Set up on the first run, then start (handy on hosting panels).
 *   node app.js setup               First-time setup (safe to re-run): checks tools, writes every config
 *                                   file with matching random secrets, installs, migrates, builds.
 *   node app.js start               Start everything and keep it running (restarts crashed services).
 *        --no-games                 ...without the game server
 *        --no-uploads               ...without the asset validation (upload) service
 *        --no-migrate               ...without applying new database migrations first
 *        --no-auto-update           ...without checking for (and installing) new code
 *   node app.js status              Show which services are reachable.
 *   node app.js owner-invite        Print a one-time sign-up link for the site owner's account.
 *   node app.js set-owner <name>    Make an existing account the site owner (restart afterwards). On a panel: set
 *                                   RER_OWNER=<name> and restart (with no owner set, an account named Cooliguy
 *                                   becomes owner by itself).
 *   node app.js move-user <name or id> <new id>
 *                                   Give an account another user id (the id must be free). Stop the site first.
 *                                   Everything the account owns moves with it, and its logins are signed out.
 *                                   On a panel: set RER_MOVE_USERS=Name:3,Other:2 and restart instead; each
 *                                   move runs once, before the site starts (one whose account does not exist
 *                                   yet waits for a later restart).
 *   node app.js staff <name> [admin|mod|none]
 *                                   Give an account admin or moderator access to /admin/ (none takes it away;
 *                                   no level shows what it has). Works while the site runs. The owner can also
 *                                   do this in /admin/: open the user, then Quick Config.
 *   node app.js update              Get the newest code now, then install and build again (restart afterwards).
 *   node app.js build | migrate     Run just that step.
 *
 * Updates: while the site runs, app.js checks GitHub for new code on its branch every 10 minutes. When there is
 * some, it downloads it (or runs git pull in a git checkout), installs and builds it while the site keeps running,
 * then restarts the services on the new code (migrations run on that start). Set RER_AUTO_UPDATE=0 or pass
 * --no-auto-update to turn this off, and RER_UPDATE_MINUTES to check more or less often.
 *
 * PostgreSQL (13+) and Redis must already be installed and running; this script checks for them but does
 * not manage them. Ctrl+C stops every service it started.
 *
 * On a hosting panel (only app.js uploaded, started as plain "node app.js"):
 *   - if the rest of the code is missing, it is downloaded from GitHub first (RER_REPO / RER_BRANCH change where from);
 *   - the website listens on port 34984 (RER_PORT changes it; RER_PORT=panel uses the panel's PORT/SERVER_PORT);
 *   - the first start runs setup without questions, then starts the site. A "starting up" page answers on
 *     that port meanwhile. Set PGHOST/PGUSER/PGPASSWORD/PGDATABASE, RER_REDIS and RER_PUBLIC_URL if the defaults
 *     do not fit.
 *
 * "setup" asks a few questions. To run it without questions: node app.js setup --yes, with the standard
 * PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD variables and optionally RER_PUBLIC_URL and RER_REDIS set.
 *
 * Files it writes (all git-ignored, never commit them - they hold secrets):
 *   app.config.json                                 launcher choices (port, which services run)
 *   services/Roblox/Roblox.Website/appsettings.json website config + secrets
 *   services/Roblox/Roblox.Website/game-servers.json
 *   services/api/config.json                        database settings for migrations
 *   services/rer-game-server/config.json            game server config (shares a secret with the website)
 *   services/website/config.json                    frontend config
 * plus the storage/ and logs/ folders.
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const ROOT = __dirname;

// Node.js 25 and newer removed buffer.SlowBuffer, which the website frontend's Next.js 12 still uses, so its build
// and server crash there. Give every Node process app.js starts a small stand-in for it.
(function nodeCompat() {
	if (Number(process.versions.node.split('.')[0]) < 25 || require('buffer').SlowBuffer) return;
	const shim = path.join(ROOT, '.rer-node-compat.cjs');
	const code = "'use strict';\n// Written by app.js: brings back buffer.SlowBuffer (removed in Node.js 25) for Next.js 12.\n" +
		"const b = require('buffer');\n" +
		"if (!b.SlowBuffer) {\n" +
		"\tfunction SlowBuffer(size) { return b.Buffer.allocUnsafeSlow(size); }\n" +
		"\tSlowBuffer.prototype = Object.create(Uint8Array.prototype);\n" +
		"\tb.SlowBuffer = SlowBuffer;\n" +
		"}\n";
	try {
		if (!fs.existsSync(shim) || fs.readFileSync(shim, 'utf8') !== code) fs.writeFileSync(shim, code);
	} catch { return; }
	const opt = `--require "${shim.replace(/\\/g, '/')}"`;
	if (!(process.env.NODE_OPTIONS || '').includes('.rer-node-compat')) process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, opt].filter(Boolean).join(' ');
})();
// Where the code comes from when only app.js was uploaded, and the site's public address by default.
const REPO = process.env.RER_REPO || 'Cooliguy/economy-simulator';
const BRANCH = process.env.RER_BRANCH || 'claude/awesome-cray-lhxhjb';
const HOME_URL = 'https://rer.framebound.win';
// The website's port: 34984, the port rer.framebound.win's traffic is sent to, on all network interfaces.
// A hosting panel's PORT / SERVER_PORT is NOT used, because it can differ from the port the domain points at.
// Set RER_PORT to use another port (RER_PORT=panel uses the panel's port).
const DEFAULT_PORT = 34984;
const HOST_PORT = (() => {
	const want = process.env.RER_PORT;
	if (want === 'panel') return Number(process.env.PORT || process.env.SERVER_PORT) || DEFAULT_PORT;
	return Number(want) || DEFAULT_PORT;
})();
const isWin = process.platform === 'win32';
const DIR = {
	website: path.join(ROOT, 'services', 'Roblox', 'Roblox.Website'),
	solution: path.join(ROOT, 'services', 'Roblox'),
	frontend: path.join(ROOT, 'services', 'website'),
	admin: path.join(ROOT, 'services', 'admin'),
	api: path.join(ROOT, 'services', 'api'),
	engine: path.join(ROOT, 'services', 'rer-engine'),
	gameServer: path.join(ROOT, 'services', 'rer-game-server'),
	webPlayer: path.join(ROOT, 'services', 'rer-web-player'), // plays games in a browser (phones, tablets)
	avs: path.join(ROOT, 'services', 'AssetValidationServiceV2'),
	storage: path.join(ROOT, 'storage'),
	logs: path.join(ROOT, 'logs'),
};
const FILE = {
	launcher: path.join(ROOT, 'app.config.json'),
	appsettings: path.join(DIR.website, 'appsettings.json'),
	appsettingsExample: path.join(DIR.website, 'appsettings.example.json'),
	gameServers: path.join(DIR.website, 'game-servers.json'),
	gameServersExample: path.join(DIR.website, 'game-servers.example.json'),
	knex: path.join(DIR.api, 'config.json'),
	gameServerConfig: path.join(DIR.gameServer, 'config.json'),
	frontendConfig: path.join(DIR.frontend, 'config.json'),
	avsBinary: path.join(DIR.avs, isWin ? 'avs.exe' : 'avs'),
};
// Fixed by the code: the website proxies page requests to the frontend on this port (FrontendProxyMiddleware).
const FRONTEND_PORT = 3185;
const MIN_NODE_MAJOR = 18;

// ---------------------------------------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------------------------------------
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = { red: paint(31), green: paint(32), yellow: paint(33), blue: paint(34), magenta: paint(35), cyan: paint(36), gray: paint(90), bold: paint(1) };
const say = (...a) => console.log(...a);
// The last step is kept in a file, so that after a crash the "starting up" page can say where it happened.
const STEP_FILE = path.join(ROOT, '.rer-last-step');
const step = (s) => {
	say('\n' + c.bold(c.cyan('==> ' + s)));
	try { fs.writeFileSync(STEP_FILE, s.replace(/\s*\(.*$/, '')); } catch { /* not important */ }
};
const ok = (s) => say(c.green('  ok   ') + s);
const warn = (s) => say(c.yellow('  warn ') + s);
const fail = (s) => say(c.red('  fail ') + s);

class UserError extends Error {}

// ---------------------------------------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------------------------------------
const exists = (p) => fs.existsSync(p);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
const secret = () => crypto.randomBytes(48).toString('base64');
const isPlaceholder = (v) => typeof v !== 'string' || v.trim() === '' || v.includes('CHANGE_ME');
const withSlash = (p) => (p.endsWith(path.sep) ? p : p + path.sep);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Copy keys that exist in `template` but are missing from `target` (recursively). Never overwrites. */
function fillMissing(target, template) {
	for (const [k, v] of Object.entries(template)) {
		if (!(k in target)) target[k] = v;
		else if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') fillMissing(target[k], v);
	}
	return target;
}

/** Find an executable on PATH. On Windows npm/npx are .cmd files, which need a shell to run. */
function which(cmd) {
	const exts = isWin ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
	for (const dir of (process.env.PATH || '').split(path.delimiter)) {
		for (const ext of exts) {
			const full = path.join(dir, cmd + ext.toLowerCase());
			const fullUpper = path.join(dir, cmd + ext);
			if (exists(full)) return full;
			if (exists(fullUpper)) return fullUpper;
		}
	}
	return null;
}

function capture(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { encoding: 'utf8', shell: isWin && /\.(cmd|bat)$/i.test(cmd), ...opts });
	return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), error: r.error };
}

/** Run a command with its output shown; rejects on a non-zero exit. */
function run(cmd, args, opts = {}) {
	return new Promise((resolve, reject) => {
		say(c.gray(`  $ ${path.basename(cmd)} ${args.join(' ')}${opts.cwd ? '   (in ' + path.relative(ROOT, opts.cwd) + ')' : ''}`));
		const child = spawn(cmd, args, {
			stdio: 'inherit',
			shell: isWin && /\.(cmd|bat)$/i.test(cmd),
			...opts,
			env: { ...process.env, ...(opts.env || {}) },
		});
		child.on('error', reject);
		child.on('exit', (code) => (code === 0 ? resolve() : reject(new UserError(`${path.basename(cmd)} ${args[0] || ''} failed (exit code ${code})`))));
	});
}

const npm = () => which('npm') || (isWin ? 'npm.cmd' : 'npm');

function canConnect(host, port, timeoutMs = 2000) {
	return new Promise((resolve) => {
		const s = net.connect({ host, port });
		const done = (r) => { s.destroy(); resolve(r); };
		s.setTimeout(timeoutMs, () => done(false));
		s.once('connect', () => done(true));
		s.once('error', () => done(false));
	});
}

async function ask(rl, question, def) {
	if (!rl) return def;
	const answer = await new Promise((r) => rl.question(`  ${question}${def !== undefined && def !== '' ? c.gray(` [${def}]`) : ''}: `, r));
	return answer.trim() === '' ? def : answer.trim();
}

// ---------------------------------------------------------------------------------------------------------
// Connection strings
// ---------------------------------------------------------------------------------------------------------
/** Parse an Npgsql connection string ("Host=..;Port=..;Database=..;Username=..;Password=.."). */
function parsePg(conn) {
	const out = {};
	const re = /\s*([^=;]+?)\s*=\s*("((?:[^"]|"")*)"|[^;]*)\s*(;|$)/g;
	let m;
	while ((m = re.exec(conn || '')) && m[0] !== '') {
		const value = m[3] !== undefined ? m[3].replace(/""/g, '"') : m[2];
		out[m[1].toLowerCase()] = value;
	}
	return {
		host: out.host || out.server || '127.0.0.1',
		port: Number(out.port || 5432),
		database: out.database || out.db || 'rer',
		user: out.username || out['user id'] || out.user || 'postgres',
		password: out.password || '',
	};
}
function formatPg(pg) {
	const q = (v) => (/[;"=\s]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
	return `Host=${q(pg.host)};Port=${pg.port};Database=${q(pg.database)};Username=${q(pg.user)};Password=${q(pg.password)}`;
}
/** StackExchange.Redis style: "host:port,password=...". Only the endpoint is needed for health checks. */
function parseRedis(conn) {
	const endpoint = String(conn || '127.0.0.1:6379').split(',')[0].trim();
	const i = endpoint.lastIndexOf(':');
	return i > 0 ? { host: endpoint.slice(0, i), port: Number(endpoint.slice(i + 1)) } : { host: endpoint, port: 6379 };
}
function hostPort(url, fallbackPort) {
	const u = new URL(url);
	return { host: u.hostname, port: Number(u.port || fallbackPort) };
}

// ---------------------------------------------------------------------------------------------------------
// Launcher config (app.config.json)
// ---------------------------------------------------------------------------------------------------------
const LAUNCHER_DEFAULTS = {
	websitePort: 5000,
	// 0.0.0.0 = reachable from other machines. Use 127.0.0.1 when a reverse proxy (nginx, Caddy, Cloudflare Tunnel)
	// on this machine forwards traffic to the site.
	listen: '0.0.0.0',
	services: { frontend: true, assetValidation: true, gameServer: true },
	// host name or IP players' game apps connect to (game ports 53640-53649 must be reachable there)
	gameHost: '',
};
// The website hands out these ports to running games (GameServerService.GetPreferredPortForGameServer).
const GAME_PORTS = '53640-53649';
function loadLauncher() {
	const launcher = fillMissing(exists(FILE.launcher) ? readJson(FILE.launcher) : {}, JSON.parse(JSON.stringify(LAUNCHER_DEFAULTS)));
	if (HOST_PORT) {
		// the hosting panel decides the port, and its proxy reaches us from outside
		launcher.websitePort = HOST_PORT;
		launcher.listen = '0.0.0.0';
	}
	return launcher;
}

function loadAppSettings() {
	if (!exists(FILE.appsettings)) throw new UserError('services/Roblox/Roblox.Website/appsettings.json is missing. Run "node app.js setup" first.');
	return readJson(FILE.appsettings);
}

// ---------------------------------------------------------------------------------------------------------
// Database access (uses the "pg" package that services/api installs)
// ---------------------------------------------------------------------------------------------------------
function pgModule() {
	const p = path.join(DIR.api, 'node_modules', 'pg');
	if (!exists(p)) throw new UserError('Database packages are not installed yet. Run "node app.js setup" first.');
	return require(p);
}
async function withDb(fn, database) {
	const settings = parsePg(loadAppSettings().Postgres);
	const { Client } = pgModule();
	const client = new Client({ ...settings, database: database || settings.database });
	await client.connect();
	try { return await fn(client, settings); } finally { await client.end(); }
}

async function ensureDatabase() {
	const settings = parsePg(loadAppSettings().Postgres);
	if (!/^[A-Za-z0-9_]+$/.test(settings.database)) throw new UserError(`Database name "${settings.database}" may only use letters, numbers and _`);
	try {
		await withDb(async (db) => {
			const found = await db.query('SELECT 1 FROM pg_database WHERE datname = $1', [settings.database]);
			if (found.rowCount === 0) {
				await db.query(`CREATE DATABASE "${settings.database}"`);
				ok(`created database "${settings.database}"`);
			} else ok(`database "${settings.database}" exists`);
		}, 'postgres');
	} catch (e) {
		if (e && e.code === '28P01') throw e; // wrong password: no point trying again
		// Some hosts don't let this user open the "postgres" maintenance database. The database may still exist.
		await withDb(async () => ok(`database "${settings.database}" exists`)).catch(() => {
			throw new UserError(`Could not open or create database "${settings.database}" (${e.message}). Create it yourself, e.g.: createdb ${settings.database}`);
		});
	}
}

// ---------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------
function checkTools({ needGo }) {
	step('Checking installed tools');
	let good = true;
	const nodeMajor = Number(process.versions.node.split('.')[0]);
	if (nodeMajor >= MIN_NODE_MAJOR) ok(`Node.js ${process.versions.node}`);
	else { fail(`Node.js ${process.versions.node} is too old - install Node ${MIN_NODE_MAJOR} LTS or newer (https://nodejs.org)`); good = false; }

	if (!which('npm')) { fail('npm was not found (it comes with Node.js)'); good = false; }

	const dotnet = which('dotnet');
	if (!dotnet) {
		fail('.NET SDK not found - install the .NET 8 SDK (https://dotnet.microsoft.com/download)');
		good = false;
	} else {
		const sdks = capture(dotnet, ['--list-sdks']).out.split('\n').map((l) => parseInt(l, 10)).filter((n) => n > 0);
		if (sdks.some((v) => v >= 6)) ok(`.NET SDK ${Math.max(...sdks)}`);
		else { fail('.NET SDK 6 or newer is required (the .NET 8 SDK works) - https://dotnet.microsoft.com/download'); good = false; }
	}

	const go = which('go');
	if (go) ok('Go ' + (capture(go, ['version']).out.match(/go\d+(\.\d+)+/) || ['found'])[0]);
	else if (needGo) warn('Go not found - item/clothing uploads need it (https://go.dev/dl). The site still runs without uploads.');

	if (which('git')) ok('git');
	else warn('git not found - "node app.js update" needs it');

	if (!good) throw new UserError('Install the missing tools above, then run "node app.js setup" again.');
	return { hasGo: !!go };
}

async function checkDataServices(settings) {
	const pg = parsePg(settings.Postgres);
	const redis = parseRedis(settings.Redis);
	let good = true;
	if (await canConnect(pg.host, pg.port)) ok(`PostgreSQL reachable at ${pg.host}:${pg.port}`);
	else {
		fail(`PostgreSQL is not reachable at ${pg.host}:${pg.port}. Install PostgreSQL 13+ and start it` +
			(isWin ? ' (Windows installer: https://www.postgresql.org/download/windows/).' : ' (e.g. "sudo apt install postgresql" then "sudo service postgresql start").'));
		good = false;
	}
	if (await canConnect(redis.host, redis.port)) ok(`Redis reachable at ${redis.host}:${redis.port}`);
	else {
		fail(`Redis is not reachable at ${redis.host}:${redis.port}. Install Redis and start it` +
			(isWin ? ' (on Windows, install it inside WSL: "sudo apt install redis-server" then "sudo service redis-server start").' : ' (e.g. "sudo apt install redis-server").'));
		good = false;
	}
	return good;
}

// ---------------------------------------------------------------------------------------------------------
// setup: config files
// ---------------------------------------------------------------------------------------------------------
async function writeConfigs({ interactive, hasGo }) {
	step('Configuration');
	const isNew = !exists(FILE.appsettings);
	const settings = isNew ? readJson(FILE.appsettingsExample) : readJson(FILE.appsettings);
	fillMissing(settings, readJson(FILE.appsettingsExample)); // pick up settings added by newer versions
	const launcher = loadLauncher();

	const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
	try {
		if (rl) say(c.gray('  Press Enter to keep the value in [brackets].'));
		// Public URL players type in their browser.
		let publicUrl;
		for (;;) {
			publicUrl = (await ask(rl, 'Public URL of the site (what players will type in the browser)', process.env.RER_PUBLIC_URL || (isNew ? HOME_URL : settings.BaseUrl) || HOME_URL)).replace(/\/+$/, '');
			try {
				const u = new URL(publicUrl);
				if (u.protocol === 'http:' || u.protocol === 'https:') break;
			} catch { /* fall through */ }
			if (!rl) throw new UserError(`Invalid public URL "${publicUrl}"`);
			warn('Please enter a full URL starting with http:// or https://');
		}
		settings.BaseUrl = publicUrl;
		// the website's "Download the app" link: the newest installer on this repository's GitHub Releases
		settings.Rer = settings.Rer || {};
		if (!settings.Rer.ClientDownloadUrl) settings.Rer.ClientDownloadUrl = `https://github.com/${REPO}/releases/latest/download/RE-R-Setup.exe`;
		launcher.websitePort = Number(await ask(rl, 'Port the website listens on', launcher.websitePort));
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(publicUrl).hostname);
		if (!exists(FILE.launcher)) launcher.listen = local ? '127.0.0.1' : '0.0.0.0';
		launcher.listen = await ask(rl, 'Listen address (0.0.0.0 = open to the network, 127.0.0.1 = this machine / reverse proxy only)', launcher.listen);

		const pg = parsePg(isPlaceholder(settings.Postgres) && isNew ? 'Host=127.0.0.1;Port=5432;Database=rer;Username=postgres;Password=' : settings.Postgres);
		if (pg.password.includes('CHANGE_ME')) pg.password = '';
		// The standard PostgreSQL environment variables work as defaults (handy for "setup --yes").
		const env = process.env;
		if (env.PGHOST) pg.host = env.PGHOST;
		if (env.PGPORT) pg.port = Number(env.PGPORT);
		if (env.PGDATABASE) pg.database = env.PGDATABASE;
		if (env.PGUSER) pg.user = env.PGUSER;
		if (env.PGPASSWORD) pg.password = env.PGPASSWORD;
		pg.host = await ask(rl, 'PostgreSQL host', pg.host);
		pg.port = Number(await ask(rl, 'PostgreSQL port', pg.port));
		pg.database = await ask(rl, 'PostgreSQL database name (created if missing)', pg.database);
		pg.user = await ask(rl, 'PostgreSQL user', pg.user);
		pg.password = await ask(rl, 'PostgreSQL password', pg.password);
		settings.Postgres = formatPg(pg);
		settings.Redis = await ask(rl, 'Redis address', process.env.RER_REDIS || settings.Redis || '127.0.0.1:6379');

		const runGames = await ask(rl, 'Run the game server on this machine? (y/n)', launcher.services.gameServer ? 'y' : 'n');
		launcher.services.gameServer = /^y/i.test(runGames);
		if (launcher.services.gameServer) {
			const fallbackHost = new URL(publicUrl).hostname;
			launcher.gameHost = await ask(rl, `Address players' game apps connect to for games (domain or IP of this machine, no port; ports ${GAME_PORTS} must be open)`, process.env.RER_GAME_HOST || launcher.gameHost || fallbackHost);
		}
		launcher.services.assetValidation = hasGo || exists(FILE.avsBinary);
	} finally {
		if (rl) rl.close();
	}

	// Secrets: only ever filled in when missing. Existing ones are kept, because changing them logs everyone out
	// (Jwt), resets IP-based rate limits and bans (IpHashKey) or breaks the link to a running game server.
	const filled = [];
	const fill = (obj, key, label) => { if (isPlaceholder(obj[key])) { obj[key] = secret(); filled.push(label); } };
	settings.Secrets = settings.Secrets || {};
	settings.Privacy = settings.Privacy || {};
	settings.Jwt = settings.Jwt || {};
	settings.AssetValidation = settings.AssetValidation || {};
	settings.Render = settings.Render || {};
	fill(settings.Secrets, 'UserAgentBypass', 'Secrets:UserAgentBypass');
	fill(settings.Secrets, 'Verification', 'Secrets:Verification');
	fill(settings.Privacy, 'IpHashKey', 'Privacy:IpHashKey');
	fill(settings, 'Authorization', 'Authorization');
	fill(settings, 'GameServerAuthorization', 'GameServerAuthorization');
	fill(settings, 'RccAuthorization', 'RccAuthorization');
	fill(settings, 'BotAuthorization', 'BotAuthorization');
	fill(settings.Jwt, 'Sessions', 'Jwt:Sessions');
	fill(settings.AssetValidation, 'Authorization', 'AssetValidation:Authorization');
	if (isPlaceholder(settings.AssetValidation.BaseUrl)) settings.AssetValidation.BaseUrl = 'http://127.0.0.1:4300';
	// The website talks to the game server's render socket (ws://, "thumbnailWebsocketPort") with the game server key.
	if (isPlaceholder(settings.Render.BaseUrl) || /^https?:/i.test(settings.Render.BaseUrl)) settings.Render.BaseUrl = 'ws://127.0.0.1:3040';
	if (isPlaceholder(settings.Render.Authorization)) settings.Render.Authorization = settings.GameServerAuthorization;

	// Nobody is owner until "set-owner" is run, so the first stranger to sign up can't become owner.
	if (isNew) settings.OwnerUserId = '0';

	// Folders: point the example's /srv/rer/... paths at this checkout, and create them.
	const d = settings.Directories = settings.Directories || {};
	const want = {
		Asset: path.join(DIR.storage, 'asset'),
		Storage: DIR.storage,
		Thumbnails: path.join(DIR.storage, 'thumbnails'),
		GroupIcons: path.join(DIR.storage, 'groupicons'),
		Public: path.join(DIR.api, 'public'),
		XmlTemplates: path.join(DIR.solution, 'Roblox.Libraries', 'Templates'),
		JsonData: path.join(DIR.solution, 'Roblox.Libraries', 'Json'),
		AdminBundle: path.join(DIR.admin, 'public'), // must hold index.html and build/bundle.js
		EconomyChatBundle: path.join(DIR.storage, 'economychat'),
	};
	for (const [k, v] of Object.entries(want)) {
		// Older example configs pointed AdminBundle at public/build/, which has no index.html.
		const wrongAdmin = k === 'AdminBundle' && d[k] && !exists(path.join(d[k], 'index.html'));
		if (!d[k] || d[k].startsWith('/srv/rer/') || !exists(d[k]) || wrongAdmin) d[k] = withSlash(v);
		fs.mkdirSync(d[k], { recursive: true });
	}
	settings.Moderation = settings.Moderation || {};
	if (!settings.Moderation.FilterListPath || settings.Moderation.FilterListPath.startsWith('/srv/rer/') || !exists(settings.Moderation.FilterListPath))
		settings.Moderation.FilterListPath = path.join(want.JsonData, 'text-filter.json');

	writeJson(FILE.appsettings, settings);
	ok(`${isNew ? 'created' : 'updated'} appsettings.json` + (filled.length ? ` (new secrets: ${filled.join(', ')})` : ''));

	// game-servers.json: which game servers the website uses. With one game server on this machine (the usual
	// setup) it is rewritten from the answers above; a file listing other machines is left alone.
	if (!launcher.gameHost) launcher.gameHost = new URL(settings.BaseUrl).hostname;
	let gameServers = exists(FILE.gameServers) ? readJson(FILE.gameServers) : { GameServers: [] };
	const entries = Array.isArray(gameServers.GameServers) ? gameServers.GameServers : [];
	const onlyLocal = entries.length === 0 || (entries.length === 1 && /^(https?:\/\/)?(127\.0\.0\.1|localhost):3189\/?$/.test(String(entries[0].ip)));
	if (onlyLocal) {
		gameServers = { GameServers: [{ ip: '127.0.0.1:3189', domain: launcher.gameHost, maxServerCount: 10 }] };
		writeJson(FILE.gameServers, gameServers);
		ok(`wrote game-servers.json (players connect to ${launcher.gameHost}:${GAME_PORTS})`);
	} else ok('kept game-servers.json (it lists more than this machine)');

	// Migrations (knex) read services/api/config.json - always derived from appsettings so they never disagree.
	const pg = parsePg(settings.Postgres);
	writeJson(FILE.knex, { knex: { client: 'pg', connection: { host: pg.host, port: pg.port, user: pg.user, password: pg.password, database: pg.database } } });
	ok('wrote services/api/config.json');

	// Game server config: its "authorization" must equal GameServerAuthorization.
	const gs = exists(FILE.gameServerConfig) ? readJson(FILE.gameServerConfig) : {};
	fillMissing(gs, { listen: '127.0.0.1', port: 3189, gameListen: '0.0.0.0', maxGames: 10, maxPlayers: 30 });
	gs.authorization = settings.GameServerAuthorization;
	gs.website = `http://127.0.0.1:${launcher.websitePort}`;
	writeJson(FILE.gameServerConfig, gs);
	ok('wrote services/rer-game-server/config.json (secret matches the website)');

	writeJson(FILE.launcher, launcher);
	ok('wrote app.config.json');
	return { settings, launcher };
}

async function writeFrontendConfig(settings) {
	if (!exists(FILE.frontendConfig)) await run(process.execPath, [path.join('util', 'create_config.js')], { cwd: DIR.frontend });
	const cfg = readJson(FILE.frontendConfig);
	cfg.publicRuntimeConfig = cfg.publicRuntimeConfig || {};
	cfg.publicRuntimeConfig.backend = cfg.publicRuntimeConfig.backend || {};
	cfg.publicRuntimeConfig.backend.baseUrl = settings.BaseUrl;
	cfg.publicRuntimeConfig.backend.apiFormat = settings.BaseUrl + '/apisite/{0}{1}';
	// Always off: the browser talks to the website directly (same address). With it on, the frontend server sends
	// every API call out through the public address (and Cloudflare) itself, and the site stops responding.
	cfg.publicRuntimeConfig.backend.proxyEnabled = false;
	writeJson(FILE.frontendConfig, cfg);
	ok('frontend config points at ' + settings.BaseUrl);
}

// ---------------------------------------------------------------------------------------------------------
// setup: install / build / migrate
// ---------------------------------------------------------------------------------------------------------
async function npmInstall(dir) {
	const hasLock = exists(path.join(dir, 'package-lock.json'));
	try {
		await run(npm(), [hasLock ? 'ci' : 'install', '--no-audit', '--no-fund'], { cwd: dir });
	} catch (e) {
		if (!hasLock) throw e;
		warn('npm ci failed, retrying with npm install');
		await run(npm(), ['install', '--no-audit', '--no-fund'], { cwd: dir });
	}
}

async function installAll(launcher) {
	step('Installing packages (this can take a few minutes)');
	const dirs = [DIR.api, DIR.frontend, DIR.admin];
	if (launcher.services.gameServer) dirs.push(DIR.engine, DIR.gameServer, DIR.webPlayer);
	for (const dir of dirs) await npmInstall(dir);
}

async function migrate() {
	step('Database');
	await ensureDatabase();
	await run(process.execPath, [path.join('node_modules', 'knex', 'bin', 'cli.js'), 'migrate:latest'], { cwd: DIR.api });
}

async function buildAll(launcher) {
	step('Building the website (.NET)');
	// The upstream code has hundreds of old compiler warnings; only show errors so real problems stand out.
	await run(which('dotnet') || 'dotnet', ['build', path.join(DIR.website, 'Roblox.Website.csproj'), '-c', 'Release', '-nologo', '-v', 'q', '-clp:ErrorsOnly']);

	// before the frontend: it serves the player from its public folder (/rer-play/play.html)
	if (launcher.services.gameServer) await buildWebPlayer();

	step('Building the frontend');
	await run(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'build'], { cwd: DIR.frontend, env: { NEXT_TELEMETRY_DISABLED: '1' } });

	step('Building the admin panel');
	await run(process.execPath, [path.join('node_modules', 'webpack', 'bin', 'webpack.js')], { cwd: DIR.admin, env: { NODE_ENV: 'production' } });

	const go = which('go');
	if (go) {
		step('Building the upload validation service (Go)');
		await run(go, ['build', '-o', path.basename(FILE.avsBinary), '.'], { cwd: DIR.avs });
	} else if (launcher.services.assetValidation) {
		warn('Go is not installed, so the upload validation service was not built. Uploads stay disabled.');
	}
	markBuilt();
}

/** The browser game player (phones and tablets). Never fatal: the rest of the site works without it. */
async function buildWebPlayer() {
	step('Building the browser game player (phones and tablets)');
	try {
		if (!exists(path.join(DIR.webPlayer, 'node_modules', 'esbuild')) || !exists(path.join(DIR.webPlayer, 'node_modules', 'three'))) await npmInstall(DIR.webPlayer);
		await run(process.execPath, ['build.js'], { cwd: DIR.webPlayer });
		return true;
	} catch (e) {
		warn('The browser game player was not built (' + (e && e.message) + '). Phones and tablets cannot play until it is.');
		return false;
	}
}
const webPlayerBuilt = () => exists(path.join(DIR.frontend, 'public', 'rer-play', 'play.html'));

function websiteDll() {
	const base = path.join(DIR.website, 'bin', 'Release');
	if (!exists(base)) return null;
	for (const tfm of fs.readdirSync(base).sort().reverse()) {
		const dll = path.join(base, tfm, 'Roblox.Website.dll');
		if (exists(dll)) return dll;
	}
	return null;
}

// ---------------------------------------------------------------------------------------------------------
// start: process supervisor
// ---------------------------------------------------------------------------------------------------------
class Service {
	constructor(opts) {
		Object.assign(this, opts);
		this.failures = 0;
		this.stopping = false;
		this.child = null;
		fs.mkdirSync(DIR.logs, { recursive: true });
		const logPath = path.join(DIR.logs, this.name + '.log');
		// Keep at most one old log around so the disk doesn't fill up.
		try { if (fs.statSync(logPath).size > 20 * 1024 * 1024) fs.renameSync(logPath, logPath + '.old'); } catch { /* no log yet */ }
		this.log = fs.createWriteStream(logPath, { flags: 'a' });
	}

	print(line, isErr) {
		const tag = this.color(`[${this.name}]`.padEnd(13));
		(isErr ? process.stderr : process.stdout).write(`${tag} ${line}\n`);
		this.log.write(`${new Date().toISOString()} ${line}\n`);
	}

	start() {
		this.startedAt = Date.now();
		this.print(c.gray(`starting: ${path.basename(this.cmd)} ${this.args.join(' ')}`));
		const child = spawn(this.cmd, this.args, { cwd: this.cwd, env: { ...process.env, ...this.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		this.child = child;
		readline.createInterface({ input: child.stdout }).on('line', (l) => this.print(l, false));
		readline.createInterface({ input: child.stderr }).on('line', (l) => this.print(l, true));
		child.on('error', (e) => this.print(c.red('could not start: ' + e.message), true));
		child.on('exit', (code, signal) => {
			this.child = null;
			if (this.stopping) { this.print(c.gray('stopped')); this.onStopped && this.onStopped(); return; }
			// A service that ran for a minute is considered healthy again, so short-lived crashes back off.
			if (Date.now() - this.startedAt > 60_000) this.failures = 0;
			this.failures++;
			const delay = Math.min(30_000, 1000 * 2 ** (this.failures - 1));
			this.print(c.red(`exited (${signal || 'code ' + code}); restarting in ${Math.round(delay / 1000)}s` + (this.failures >= 5 ? ` - it keeps crashing, check logs/${this.name}.log` : '')), true);
			this.timer = setTimeout(() => this.start(), delay);
		});
	}

	stop() {
		this.stopping = true;
		clearTimeout(this.timer);
		return new Promise((resolve) => {
			if (!this.child) return resolve();
			this.onStopped = resolve;
			this.child.kill('SIGTERM');
			// Give it 10 seconds to shut down cleanly, then force it.
			setTimeout(() => { if (this.child) this.child.kill('SIGKILL'); }, 10_000).unref();
		});
	}
}

async function start(flags, page = null) {
	const settings = loadAppSettings();
	const launcher = loadLauncher();
	const want = {
		frontend: launcher.services.frontend,
		assetValidation: launcher.services.assetValidation && !flags.has('--no-uploads'),
		gameServer: launcher.services.gameServer && !flags.has('--no-games'),
	};

	step('Checking PostgreSQL and Redis');
	if (!(await checkDataServices(settings))) throw new UserError('Start PostgreSQL and Redis, then run "node app.js start" again.');
	if (!flags.has('--no-migrate')) await migrate();
	if (process.env.RER_MOVE_USERS) await movesFromEnvironment();
	await ownerFromEnvironment(settings);

	const dll = websiteDll();
	if (!dll) throw new UserError('The website is not built yet. Run "node app.js build" (or "node app.js setup").');
	// The website reads appsettings.json and game-servers.json from its build folder (a copy made at build time),
	// so refresh those copies on every start. Otherwise edits made since the last build (e.g. set-owner) are ignored.
	for (const f of [FILE.appsettings, FILE.gameServers]) {
		if (exists(f)) fs.copyFileSync(f, path.join(path.dirname(dll), path.basename(f)));
	}
	if (want.frontend && exists(FILE.frontendConfig)) {
		await writeFrontendConfig(settings); // keeps proxyEnabled off
		// The frontend keeps the config it was built with: build it again if that one still had the proxy on.
		const built = path.join(DIR.frontend, '.next', 'required-server-files.json');
		if (exists(built) && /"proxyEnabled":\s*true/.test(fs.readFileSync(built, 'utf8'))) {
			step('Building the frontend again (to turn its proxy off)');
			await run(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'build'], { cwd: DIR.frontend, env: { NEXT_TELEMETRY_DISABLED: '1' } });
		}
	}
	if (want.frontend && !exists(path.join(DIR.frontend, 'node_modules'))) await npmInstall(DIR.frontend);
	if (want.frontend && !exists(path.join(DIR.frontend, '.next', 'BUILD_ID'))) {
		// e.g. right after the frontend moved to services/website: build it now instead of stopping
		step('Building the frontend');
		await writeFrontendConfig(settings);
		await run(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'build'], { cwd: DIR.frontend, env: { NEXT_TELEMETRY_DISABLED: '1' } });
	}
	// An update is built by the app.js that was running before it, which may be older than the browser player:
	// build the player now if it is missing (before the frontend starts, which only sees public files present then).
	if (want.frontend && launcher.services.gameServer && exists(DIR.webPlayer) && !webPlayerBuilt()) await buildWebPlayer();
	if (Number(settings.OwnerUserId || 0) === 0) warn('No site owner is set yet - run "node app.js owner-invite" (see the end of this output).');

	const services = [];
	services.push(new Service({
		name: 'website', color: c.blue,
		cmd: which('dotnet') || 'dotnet',
		args: [dll, '--urls', `http://${launcher.listen.includes(':') ? `[${launcher.listen}]` : launcher.listen}:${launcher.websitePort}`],
		cwd: DIR.website, // appsettings.json, wwwroot and Razor content are found relative to here
		// The project targets .NET 6; roll forward lets it run on a newer installed runtime (e.g. .NET 8).
		env: { ASPNETCORE_ENVIRONMENT: process.env.ASPNETCORE_ENVIRONMENT || 'Production', DOTNET_ROLL_FORWARD: process.env.DOTNET_ROLL_FORWARD || 'Major' },
	}));
	if (want.frontend) services.push(new Service({
		name: 'frontend', color: c.magenta,
		cmd: process.execPath,
		args: [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(FRONTEND_PORT), '-H', '127.0.0.1'],
		cwd: DIR.frontend,
		env: { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
	}));
	if (want.assetValidation) {
		if (!exists(FILE.avsBinary)) warn('Upload validation service is not built (needs Go) - uploads are disabled.');
		else {
			const avs = hostPort(settings.AssetValidation.BaseUrl, 4300);
			services.push(new Service({
				name: 'uploads', color: c.yellow,
				cmd: FILE.avsBinary, args: [], cwd: DIR.avs,
				env: { AVS_AUTHORIZATION: settings.AssetValidation.Authorization, AVS_LISTEN: `${avs.host}:${avs.port}` },
			}));
		}
	}
	if (want.gameServer) {
		if (!exists(path.join(DIR.engine, 'node_modules', 'fengari')) || !exists(path.join(DIR.gameServer, 'node_modules', 'ws'))) warn('Game server packages are missing - run "node app.js setup". Skipping it.');
		else {
			// The game server fetches places and checks joins on the website, so it must use the port the website
			// runs on now (config.json only got the port from setup time) and the same secret.
			const website = `http://127.0.0.1:${launcher.websitePort}`;
			const gs = exists(FILE.gameServerConfig) ? readJson(FILE.gameServerConfig) : {};
			if (gs.website !== website || gs.authorization !== settings.GameServerAuthorization) {
				gs.website = website;
				gs.authorization = settings.GameServerAuthorization;
				writeJson(FILE.gameServerConfig, gs);
				ok(`game server reaches the website at ${website}`);
			}
			services.push(new Service({
				name: 'games', color: c.green,
				cmd: process.execPath, args: [path.join('src', 'manager.js')], cwd: DIR.gameServer,
				env: { NODE_ENV: 'production', RER_GS_WEBSITE: website },
			}));
		}
	}

	if (page) await page.close(); // free the site's port for the website
	step(`Starting ${services.map((s) => s.name).join(', ')}  (Ctrl+C to stop)`);
	for (const s of services) s.start();
	if (autoUpdateOn(flags)) scheduleUpdates(() => Promise.all(services.map((s) => s.stop())));

	let shuttingDown = false;
	const shutdown = async () => {
		if (shuttingDown) { say(c.red('\nForcing exit.')); process.exit(1); }
		shuttingDown = true;
		say(c.yellow('\nStopping all services... (press Ctrl+C again to force)'));
		await Promise.all(services.map((s) => s.stop()));
		process.exit(0);
	};
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);
	if (isWin) process.on('SIGHUP', shutdown); // console window closed

	// Announce when the site answers.
	const probeHost = launcher.listen === '0.0.0.0' || launcher.listen === '::' ? '127.0.0.1' : launcher.listen;
	for (let i = 0; i < 120 && !shuttingDown; i++) {
		if (await canConnect(probeHost, launcher.websitePort, 1000)) {
			say('\n' + c.bold(c.green(`  Site is up: ${settings.BaseUrl}   (admin panel: ${settings.BaseUrl}/admin/)`)));
			if (Number(settings.OwnerUserId || 0) === 0)
				say(c.yellow('  Next: run "node app.js owner-invite" in another terminal and send the link to the site owner.\n'));
			return;
		}
		await sleep(1000);
	}
	if (!shuttingDown) warn(`The website has not opened port ${launcher.websitePort} after 2 minutes - check the [website] output above or logs/website.log`);
}

// ---------------------------------------------------------------------------------------------------------
// Other commands
// ---------------------------------------------------------------------------------------------------------
async function status() {
	const settings = loadAppSettings();
	const launcher = loadLauncher();
	const pg = parsePg(settings.Postgres);
	const redis = parseRedis(settings.Redis);
	const gs = exists(FILE.gameServerConfig) ? readJson(FILE.gameServerConfig) : {};
	const avs = hostPort(settings.AssetValidation.BaseUrl, 4300);
	const local = launcher.listen === '0.0.0.0' || launcher.listen === '::' ? '127.0.0.1' : launcher.listen;
	const rows = [
		['PostgreSQL', pg.host, pg.port, true],
		['Redis', redis.host, redis.port, true],
		['Website', local, launcher.websitePort, true],
		['Frontend', '127.0.0.1', FRONTEND_PORT, launcher.services.frontend],
		['Uploads (AVS)', avs.host, avs.port, launcher.services.assetValidation],
		['Game server', '127.0.0.1', gs.port || 3189, launcher.services.gameServer],
	];
	step('Status');
	for (const [name, host, port, enabled] of rows) {
		const up = await canConnect(host, port, 1500);
		const label = up ? c.green('up  ') : enabled ? c.red('down') : c.gray('off ');
		say(`  ${label}  ${name.padEnd(14)} ${c.gray(host + ':' + port)}`);
	}
	say(`\n  Public URL: ${settings.BaseUrl}`);
	say(`  Owner user id: ${Number(settings.OwnerUserId || 0) || c.yellow('not set (node app.js owner-invite)')}`);
	if (launcher.services.gameServer) say(`  Players' game apps connect to: ${launcher.gameHost || '(not set)'} ports ${GAME_PORTS}`);
}

async function ownerInvite() {
	const settings = loadAppSettings();
	const id = crypto.randomUUID(); // the sign-up page only accepts GUID invite ids
	await withDb((db) => db.query('INSERT INTO user_invite (id) VALUES ($1)', [id]));
	step('Owner sign-up link (works once)');
	say('\n  ' + c.bold(`${settings.BaseUrl}/auth/signup?inviteId=${id}`) + '\n');
	say('  1. Send this link privately to the person who will own the site. Anyone with it can create one account.');
	say('  2. After they have signed up, run:  ' + c.bold('node app.js set-owner <their username>'));
	say('  3. Restart the site (Ctrl+C, then node app.js start). The owner can then invite and promote staff from /admin/.');
}

async function setOwner(username) {
	if (!username) throw new UserError('Usage: node app.js set-owner <username>');
	const row = await withDb(async (db) => (await db.query('SELECT id, username FROM "user" WHERE lower(username) = lower($1)', [username])).rows[0]);
	if (!row) throw new UserError(`No account named "${username}" exists yet. Sign up first (node app.js owner-invite creates a link).`);
	const settings = loadAppSettings();
	settings.OwnerUserId = String(row.id);
	writeJson(FILE.appsettings, settings);
	ok(`${row.username} (user id ${row.id}) is now the site owner.`);
	say('  Restart the site for this to take effect (Ctrl+C, then node app.js start).');
}

// ---------------------------------------------------------------------------------------------------------
// move-user: give an account another user id
// ---------------------------------------------------------------------------------------------------------
// Columns that hold a user id but are not named like one; creator ids only for user creators (type 1).
const USER_ID_EXTRA = [
	['asset', 'creator_id', 'creator_type = 1'],
	['universe', 'creator_id', 'creator_type = 1'],
	['asset_version', 'creator_id', null],
	['user_conversation', 'creator_id', null],
];
// Named like user ids but they are not: robux amounts, user_asset ids and a group audit range.
const NOT_USER_IDS = /(_robux$|^user_asset_id$|^user_id_range_change$)/;

/**
 * Move one account to a free user id: every row that points at it (found by column name, so tables added later
 * are covered too), the account itself, the owner setting, and its sign-ins in Redis (deleted, so an old login
 * can never open whichever account gets its old id). Runs in one transaction: all or nothing.
 */
async function moveUser(who, newIdText) {
	const newId = Number(newIdText);
	if (!who || !Number.isSafeInteger(newId) || newId < 1) throw new UserError('Usage: node app.js move-user <username or id> <new id>');
	const settings = loadAppSettings();
	const result = await withDb(async (db) => {
		await db.query('BEGIN');
		try {
			const user = (await db.query(
				/^\d+$/.test(who) ? 'SELECT id, username FROM "user" WHERE id = $1' : 'SELECT id, username FROM "user" WHERE lower(username) = lower($1)',
				[who])).rows[0];
			if (!user) throw new UserError(`No account "${who}" exists.`);
			const oldId = Number(user.id);
			if (oldId === newId) {
				await db.query('ROLLBACK');
				return { user, oldId, moved: 0 };
			}
			const taken = (await db.query('SELECT username FROM "user" WHERE id = $1', [newId])).rows[0];
			if (taken) throw new UserError(`User id ${newId} already belongs to ${taken.username}. Move that account first.`);
			const cols = (await db.query(
				`SELECT table_name, column_name FROM information_schema.columns
				 WHERE table_schema = 'public' AND data_type IN ('bigint', 'integer') AND table_name <> 'user'
				   AND (column_name LIKE '%user_id%' OR column_name IN ('author_id', 'actor_id'))`)).rows
				.filter((r) => !NOT_USER_IDS.test(r.column_name))
				.map((r) => [r.table_name, r.column_name, null]);
			let moved = 0;
			for (const [table, column, where] of [...cols, ...USER_ID_EXTRA]) {
				const exists = (await db.query('SELECT 1 FROM information_schema.columns WHERE table_schema = \'public\' AND table_name = $1 AND column_name = $2', [table, column])).rowCount;
				if (!exists) continue;
				const r = await db.query(`UPDATE "${table}" SET "${column}" = $1 WHERE "${column}" = $2${where ? ' AND ' + where : ''}`, [newId, oldId]);
				moved += r.rowCount;
			}
			await db.query('UPDATE "user" SET id = $1 WHERE id = $2', [newId, oldId]);
			// keep new sign-ups from ever getting an id that is now taken
			await db.query(`SELECT setval(pg_get_serial_sequence('"user"', 'id'), GREATEST((SELECT max(id) FROM "user"), 1))`);
			await db.query('COMMIT');
			return { user, oldId, moved };
		} catch (e) {
			await db.query('ROLLBACK').catch(() => {});
			throw e;
		}
	});
	if (result.oldId === newId) return ok(`${result.user.username} already has user id ${newId}`);
	ok(`${result.user.username}: user id ${result.oldId} -> ${newId} (${result.moved} rows updated)`);
	if (Number(settings.OwnerUserId || 0) === result.oldId) {
		settings.OwnerUserId = String(newId);
		writeJson(FILE.appsettings, settings);
		ok('the owner setting follows it');
	}
	const signedOut = await deleteSessions([result.oldId, newId], settings).catch((e) => {
		warn('Could not sign the account out in Redis (' + e.message + '). Restart Redis or change Jwt:Sessions to sign everyone out.');
		return 0;
	});
	ok(`signed out ${signedOut} login${signedOut === 1 ? '' : 's'} of user ids ${result.oldId} and ${newId}`);
	return result;
}

/** Delete the website's sign-ins (Redis keys sess:v1:<id>, value JSON with userId) of these user ids. */
async function deleteSessions(userIds, settings) {
	const lib = path.join(DIR.api, 'node_modules', 'ioredis');
	if (!exists(lib)) throw new Error('the ioredis package is not installed');
	const Redis = require(lib);
	const conn = String(settings.Redis || '127.0.0.1:6379');
	const { host, port } = parseRedis(conn);
	const password = (conn.match(/password=([^,]*)/i) || [])[1];
	const redis = new Redis({ host, port, password: password || undefined, lazyConnect: true, maxRetriesPerRequest: 1 });
	await redis.connect();
	let removed = 0;
	try {
		let cursor = '0';
		do {
			const [next, keys] = await redis.scan(cursor, 'MATCH', 'sess:v1:*', 'COUNT', 500);
			cursor = next;
			for (const key of keys) {
				const value = await redis.get(key);
				let id = null;
				try { id = Number(JSON.parse(value).userId); } catch { /* not a session */ }
				if (userIds.includes(id)) removed += await redis.del(key);
			}
		} while (cursor !== '0');
		for (const id of userIds) await redis.del('user_collections_json_' + id);
	} finally {
		redis.disconnect();
	}
	return removed;
}

/** RER_MOVE_USERS="Name:3,Other:2": run each move once, before the site starts. */
async function movesFromEnvironment() {
	const list = String(process.env.RER_MOVE_USERS || '').split(',').map((x) => x.trim()).filter(Boolean);
	for (const item of list) {
		const m = item.match(/^(.+):(\d+)$/);
		if (!m) { warn(`RER_MOVE_USERS: "${item}" should look like Name:3`); continue; }
		const [, who, id] = m;
		try {
			const current = await withDb(async (db) => (await db.query(
				/^\d+$/.test(who) ? 'SELECT id, username FROM "user" WHERE id = $1' : 'SELECT id, username FROM "user" WHERE lower(username) = lower($1)', [who])).rows[0]);
			if (!current) { warn(`RER_MOVE_USERS: no account "${who}" yet - this move waits for a later restart`); continue; }
			if (Number(current.id) === Number(id)) continue; // done already
			step(`Moving ${current.username} to user id ${id}`);
			await moveUser(who, id);
		} catch (e) {
			fail(`RER_MOVE_USERS ${item}: ${e.message}`);
		}
	}
}

// The account that owns the site when none is set yet (the owner can sell limiteds and has every staff power).
const DEFAULT_OWNER = 'Cooliguy';

/**
 * Set the owner on start, for panels without a console: RER_OWNER=<name> makes that account the owner (also
 * replacing an earlier owner). Without it, an account named Cooliguy becomes owner while no owner is set.
 * RER_OWNER=none turns this off.
 */
async function ownerFromEnvironment(settings) {
	const asked = (process.env.RER_OWNER || '').trim();
	if (asked.toLowerCase() === 'none') return;
	const current = Number(settings.OwnerUserId || 0);
	if (!asked && current !== 0) return; // an owner is set: keep it
	const name = asked || DEFAULT_OWNER;
	const row = await withDb(async (db) => (await db.query('SELECT id, username FROM "user" WHERE lower(username) = lower($1)', [name])).rows[0]).catch(() => null);
	if (!row) {
		if (asked) warn(`RER_OWNER: no account named "${name}" yet - sign it up, then restart`);
		return;
	}
	if (Number(row.id) === current) return;
	settings.OwnerUserId = String(row.id);
	writeJson(FILE.appsettings, settings);
	ok(`${row.username} (user id ${row.id}) is the site owner`);
}

async function update() {
	step(`Checking ${REPO} (${BRANCH}) for new code`);
	const updated = await getUpdate();
	if (!updated) return ok('Already up to date');
	step('Update finished. Restart the site (Ctrl+C, then node app.js) - a running site does this by itself');
}

async function setup(flags) {
	say(c.bold('Retro Economy: Redux - host setup'));
	const { hasGo } = checkTools({ needGo: true });
	const interactive = !flags.has('--yes') && process.stdin.isTTY;
	const { settings, launcher } = await writeConfigs({ interactive, hasGo });

	step('Checking PostgreSQL and Redis');
	const dataOk = await checkDataServices(settings);

	if (!flags.has('--skip-install')) await installAll(launcher);
	await writeFrontendConfig(settings);
	if (dataOk) await migrate();
	else warn('Skipped database migrations - they run automatically on "node app.js start" once PostgreSQL is up.');
	if (!flags.has('--skip-build')) await buildAll(launcher);

	step('Setup complete');
	say(`  Start the site:        ${c.bold('node app.js start')}`);
	say(`  Create the owner:      ${c.bold('node app.js owner-invite')}   (while the site is running)`);
	say(`  Check what's running:  ${c.bold('node app.js status')}`);
	if (launcher.services.gameServer) say(c.gray(`\n  Games run on local ports ${GAME_PORTS}; players' apps reach them through the website, so no extra ports need to be open.`));
	if (launcher.listen === '0.0.0.0') say(c.yellow(`\n  The site will listen on all network interfaces (port ${launcher.websitePort}). Use HTTPS in front of it (Cloudflare, Caddy or nginx) before sharing it publicly.`));
	say(c.gray('\n  Never share or commit appsettings.json, app.config.json or the config.json files: they contain secrets.'));
}

// ---------------------------------------------------------------------------------------------------------
// staff: admin / moderator access to /admin/
// ---------------------------------------------------------------------------------------------------------
// Moderator preset; keep in step with the "Moderator" Quick Config button in services/admin.
const MOD_PERMISSIONS = ['GetStats', 'GetUsersList', 'GetUserDetailed', 'GetUsersOnline', 'GetUsersInGame', 'BanUser',
	'UnbanUser', 'GetAdminLogs', 'CreateMessage', 'GetAdminMessages', 'GetPreviousUsernames', 'ResetUsername',
	'ResetDescription', 'GetUserCommentHistory', 'GetUserStatusHistory', 'GetAllUserStatuses', 'DeleteUserStatus',
	'GetAllAssetComments', 'DeleteComment', 'DeleteForumPost', 'LockForumThread', 'GetGroupWall', 'DeleteGroupWallPost',
	'GetGroupStatus', 'DeleteGroupStatus', 'GetPendingGroupIcons', 'GetAssetModerationDetails', 'GetPendingModerationItems',
	'GetPendingModerationGameIcons', 'SetGameIconModerationStatus', 'SetAssetModerationStatus',
	'SetGroupIconModerationStatus', 'GetDetailsFromThumbnail', 'ManageReports', 'ManageAppeals', 'ReviewModerationFlags'];

/** The staff permission names in order: the database stores each as its position in the C# Access enum. */
function staffPermissionNames() {
	const src = fs.readFileSync(path.join(DIR.solution, 'Roblox.Models', 'Enums', 'Staff.cs'), 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
	const body = src.match(/enum\s+Access\s*\{([\s\S]*?)\}/);
	if (!body) throw new Error('Could not read the staff permission list (Roblox.Models/Enums/Staff.cs)');
	const names = body[1].split(',').map((x) => x.trim()).filter(Boolean);
	if (names.some((n) => !/^[A-Za-z_]\w*$/.test(n))) throw new Error('Unexpected entry in the staff permission list');
	return names;
}

async function setStaff(who, level) {
	if (!who || (level && !['admin', 'mod', 'none'].includes(level)))
		throw new UserError('Usage: node app.js staff <username or id> [admin|mod|none]');
	const names = staffPermissionNames();
	const wanted = level === 'admin' ? names.filter((n) => n !== 'SetPermissions') // handing out permissions stays with the owner
		: level === 'mod' ? MOD_PERMISSIONS : [];
	for (const n of wanted) if (!names.includes(n)) throw new Error(`Unknown staff permission ${n}`);
	const owner = Number(loadAppSettings().OwnerUserId || 0);
	await withDb(async (db) => {
		const user = (await db.query(
			/^\d+$/.test(who) ? 'SELECT id, username FROM "user" WHERE id = $1' : 'SELECT id, username FROM "user" WHERE lower(username) = lower($1)',
			[who])).rows[0];
		if (!user) throw new UserError(`No account "${who}" exists.`);
		const id = Number(user.id);
		if (level) {
			await db.query('BEGIN');
			try {
				await db.query('DELETE FROM user_permission WHERE user_id = $1', [id]);
				for (const n of wanted)
					await db.query('INSERT INTO user_permission (user_id, permission) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, names.indexOf(n)]);
				await db.query('COMMIT');
			} catch (e) { await db.query('ROLLBACK'); throw e; }
		}
		const have = (await db.query('SELECT permission FROM user_permission WHERE user_id = $1 ORDER BY permission', [id])).rows
			.map((r) => names[Number(r.permission)] || `#${r.permission}`);
		const settings = loadAppSettings();
		if (level === 'none') ok(`${user.username} (user id ${id}) is no longer staff.`);
		else if (level) ok(`${user.username} (user id ${id}) is now ${level === 'admin' ? 'an admin' : 'a moderator'} (${have.length} permissions).`);
		else say(`  ${user.username} (user id ${id}): ${have.length ? have.length + ' permissions: ' + have.join(', ') : 'not staff'}`);
		if (id === owner) say('  This account is the owner: it always has every permission.');
		else if (have.length) say('  Sign in as that account and open ' + c.bold(`${settings.BaseUrl}/admin/`) + ' (no restart needed).');
	});
}

function help() {
	const lines = fs.readFileSync(__filename, 'utf8').split('\n');
	const startI = lines.findIndex((l) => l.includes('Set up on the first run'));
	const endI = lines.findIndex((l, i) => i > startI && l.trim() === '*');
	say(lines.slice(startI, endI).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
}

// ---------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------
// Updates: find new code on GitHub, download it, install and build it, restart on it
// ---------------------------------------------------------------------------------------------------------
const VERSION_FILE = path.join(ROOT, '.rer-version'); // the commit downloaded code came from (not used with git)
const BUILT_FILE = path.join(ROOT, '.rer-built'); // the commit that was last built all the way through
const UPDATE_EXIT_CODE = 75; // "restart me on the new code", for the supervisor in main()

function updateMinutes() {
	const v = process.env.RER_UPDATE_MINUTES;
	const n = v === undefined || v === '' ? 10 : Number(v);
	return Number.isFinite(n) && n >= 0 ? n : 10;
}
const autoUpdateOn = (flags) => process.env.RER_AUTO_UPDATE !== '0' && !flags.has('--no-auto-update') && updateMinutes() > 0;
const isGitCheckout = () => exists(path.join(ROOT, '.git')) && !!which('git');

/** GET a small text resource over HTTPS (follows redirects). */
function httpsText(url, redirects = 5) {
	return new Promise((resolve, reject) => {
		const req = require('https').get(url, { headers: { 'user-agent': 'rer-app-js' }, timeout: 30_000 }, (res) => {
			if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
				res.resume();
				return resolve(httpsText(new URL(res.headers.location, url).toString(), redirects - 1));
			}
			if (res.statusCode !== 200) {
				res.resume();
				return reject(new UserError(`${url} answered HTTP ${res.statusCode}`));
			}
			let text = '';
			res.setEncoding('utf8');
			res.on('data', (d) => {
				text += d;
				if (text.length > 2_000_000) req.destroy(new Error('answer too large'));
			});
			res.on('end', () => resolve(text));
		});
		req.on('timeout', () => req.destroy(new Error('timed out')));
		req.on('error', reject);
	});
}

/**
 * The newest commit on the branch, from GitHub's git endpoint (the same one "git fetch" uses, so there is no API
 * rate limit). Lines look like "<4 hex length><40 hex sha> refs/heads/<branch>\n".
 */
async function latestCommit() {
	const text = await httpsText(`https://github.com/${REPO}.git/info/refs?service=git-upload-pack`);
	const branch = BRANCH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const m = new RegExp(`(?:^|\\n)[0-9a-f]{4}([0-9a-f]{40}) refs/heads/${branch}(?:\\0|\\n)`).exec(text);
	if (!m) throw new UserError(`Branch ${BRANCH} was not found in ${REPO}`);
	return m[1];
}

/** Remember that the code as it is now was built all the way through. */
function markBuilt() {
	const sha = currentCommit();
	if (sha) fs.writeFileSync(BUILT_FILE, sha + '\n');
}

/**
 * True when the code is newer than the last build that finished, for example when a build was stopped halfway
 * (out of memory, a restart) after the new code was already downloaded.
 */
function needsBuild() {
	const sha = currentCommit();
	if (!sha) return false;
	try {
		return fs.readFileSync(BUILT_FILE, 'utf8').trim() !== sha;
	} catch { /* none yet: written by app.js versions from this one on */ }
	// no record yet: the frontend build is up to date when it is newer than the code
	const buildId = path.join(DIR.frontend, '.next', 'BUILD_ID');
	if (!exists(buildId)) return true;
	let codeTime = 0;
	if (isGitCheckout()) codeTime = Number(capture('git', ['log', '-1', '--format=%ct'], { cwd: ROOT }).out.trim()) * 1000 || 0;
	else if (exists(VERSION_FILE)) codeTime = fs.statSync(VERSION_FILE).mtimeMs;
	if (fs.statSync(buildId).mtimeMs < codeTime) return true;
	markBuilt();
	return false;
}

function currentCommit() {
	if (isGitCheckout()) {
		const r = capture('git', ['rev-parse', 'HEAD'], { cwd: ROOT });
		return r.code === 0 ? r.out.trim() : null;
	}
	try {
		return fs.readFileSync(VERSION_FILE, 'utf8').trim() || null;
	} catch {
		return null;
	}
}

/**
 * Delete the files the installed version had and the new one (unpacked in newDir) no longer has. Left behind, they
 * can break the build: .NET compiles every .cs file it finds. Only files that came with the installed version and
 * were not changed since are deleted; everything else in this folder is left alone.
 */
async function removeDroppedFiles(newDir) {
	const installed = currentCommit();
	if (!installed) return;
	const archive = path.join(ROOT, '.rer-update.tar.gz');
	const oldDir = path.join(ROOT, '.rer-update', 'old');
	try {
		fs.mkdirSync(oldDir, { recursive: true });
		await download(`https://codeload.github.com/${REPO}/tar.gz/${installed}`, archive);
		await run('tar', ['-xzf', archive, '--strip-components=1', '-C', oldDir]);
		let removed = 0;
		const walk = (rel) => {
			for (const entry of fs.readdirSync(path.join(oldDir, rel), { withFileTypes: true })) {
				const name = path.join(rel, entry.name);
				if (entry.isDirectory()) { walk(name); continue; }
				const here = path.join(ROOT, name);
				if (!entry.isFile() || exists(path.join(newDir, name)) || !exists(here) || !fs.lstatSync(here).isFile()) continue;
				if (!fs.readFileSync(here).equals(fs.readFileSync(path.join(oldDir, name)))) {
					warn(`${name} is no longer part of the code, but it was changed here, so it was kept`);
					continue;
				}
				fs.rmSync(here);
				removed++;
				// and its folder, once that is empty
				for (let dir = path.dirname(here); dir !== ROOT && !fs.readdirSync(dir).length; dir = path.dirname(dir)) fs.rmdirSync(dir);
			}
		};
		walk('');
		if (removed) ok(`Removed ${removed} old code file${removed > 1 ? 's' : ''} the new version no longer has`);
	} catch (e) {
		warn(`Old code files were not cleaned up (${e.message || e})`);
	}
}

/** Download one commit of the code and unpack it over this folder. Files that never were in the code are kept. */
async function downloadCommit(sha) {
	if (!which('tar')) throw new UserError('"tar" is needed to unpack the code.');
	const archive = path.join(ROOT, '.rer-update.tar.gz');
	const work = path.join(ROOT, '.rer-update');
	const unpacked = path.join(work, 'new');
	fs.rmSync(work, { recursive: true, force: true });
	fs.mkdirSync(unpacked, { recursive: true });
	try {
		await download(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, archive);
		await run('tar', ['-xzf', archive, '--strip-components=1', '-C', unpacked]);
		if (!exists(path.join(unpacked, 'services', 'Roblox'))) throw new UserError('The downloaded code looks incomplete');
		// only now, with the whole download unpacked, replace the files
		fs.cpSync(unpacked, ROOT, { recursive: true, force: true });
		await removeDroppedFiles(unpacked);
		fs.writeFileSync(VERSION_FILE, sha + '\n');
	} finally {
		fs.rmSync(work, { recursive: true, force: true });
		fs.rmSync(archive, { force: true });
	}
}

/** Hashes of the package lists, to install packages only where they changed. */
function packageListHashes(dirs) {
	const out = {};
	for (const dir of dirs) {
		try {
			out[dir] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'package-lock.json'))).digest('hex');
		} catch {
			out[dir] = null;
		}
	}
	return out;
}

/**
 * Get the newest code if there is any, then install and build it. Returns false when already up to date.
 * beforeBuild runs once the code is in place, before building (used on Windows, where running files are locked).
 */
async function getUpdate({ beforeBuild } = {}) {
	const git = isGitCheckout();
	let latest;
	if (git) {
		// a checkout is up to date when it already has the branch's newest commit (it may also have newer ones)
		const r = capture('git', ['fetch', '--quiet', 'origin', BRANCH], { cwd: ROOT });
		if (r.code !== 0) throw new UserError('git fetch failed: ' + r.out.trim().split('\n').pop());
		latest = capture('git', ['rev-parse', 'FETCH_HEAD'], { cwd: ROOT }).out.trim();
		if (capture('git', ['merge-base', '--is-ancestor', latest, 'HEAD'], { cwd: ROOT }).code === 0) return buildIfNeeded({ beforeBuild });
	} else {
		latest = await latestCommit();
		if (currentCommit() === latest) return buildIfNeeded({ beforeBuild });
	}
	const current = currentCommit();
	step(`New code on ${BRANCH}: ${current ? current.slice(0, 7) : 'unknown'} -> ${latest.slice(0, 7)}`);
	const launcher = loadLauncher();
	const dirs = [DIR.api, DIR.frontend, DIR.admin];
	if (launcher.services.gameServer) dirs.push(DIR.engine, DIR.gameServer, DIR.webPlayer);
	const before = packageListHashes(dirs);

	if (git) {
		const branch = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT }).out.trim();
		if (branch !== BRANCH) throw new UserError(`This checkout is on branch ${branch}, but updates follow ${BRANCH}. Switch branch or set RER_BRANCH.`);
		if (capture('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: ROOT }).out.trim())
			throw new UserError('This checkout has local changes, so it was not updated. Commit or undo them.');
		await run('git', ['merge', '--ff-only', latest], { cwd: ROOT });
	} else {
		await downloadCommit(latest);
	}
	ok('Code updated');

	const after = packageListHashes(dirs);
	for (const dir of dirs) {
		if (!(before[dir] !== after[dir] || !exists(path.join(dir, 'node_modules')))) continue;
		if (dir === DIR.webPlayer) {
			// optional: buildWebPlayer() reports it if this fails
			await npmInstall(dir).catch((e) => warn('Installing the browser game player failed: ' + e.message));
			continue;
		}
		await npmInstall(dir);
	}
	await writeFrontendConfig(loadAppSettings());
	if (beforeBuild) await beforeBuild();
	await buildAll(launcher);
	return true;
}

/** The newest code is here already: build it if its build never finished. Returns true when it built. */
async function buildIfNeeded({ beforeBuild } = {}) {
	if (!needsBuild()) return false;
	step('The newest code is here, but its build never finished: building it now');
	const launcher = loadLauncher();
	const dirs = [DIR.api, DIR.frontend, DIR.admin];
	if (launcher.services.gameServer) dirs.push(DIR.engine, DIR.gameServer);
	// (not npm ci everywhere: it empties node_modules, which the running site still uses)
	for (const dir of dirs) if (!exists(path.join(dir, 'node_modules'))) await npmInstall(dir);
	await writeFrontendConfig(loadAppSettings());
	if (beforeBuild) await beforeBuild();
	await buildAll(launcher);
	return true;
}

/** While the site runs: check for new code now and then, and restart on it. */
function scheduleUpdates(stopServices) {
	const every = updateMinutes() * 60_000;
	let busy = false;
	let stopped = false;
	const check = async () => {
		if (busy) return;
		busy = true;
		try {
			const updated = await getUpdate({
				beforeBuild: isWin ? async () => { stopped = true; await stopServices(); } : null,
			});
			if (updated) {
				step('Restarting on the new code');
				if (!stopped) await stopServices();
				process.exit(UPDATE_EXIT_CODE);
			}
		} catch (e) {
			warn(`Update check failed: ${e.message || e}. Trying again in ${updateMinutes()} minutes.`);
			// on Windows the services were stopped to build: bring them back on whatever is there now
			if (stopped) process.exit(UPDATE_EXIT_CODE);
		} finally {
			busy = false;
		}
	};
	setTimeout(check, 60_000).unref();
	setInterval(check, every).unref();
	say(c.gray(`  Checking ${REPO} (${BRANCH}) for updates every ${updateMinutes()} minutes. RER_AUTO_UPDATE=0 turns this off.`));
}

/**
 * "start" and "auto" run under a small supervisor: it starts the real launcher as a child process and starts it
 * again when it exits to restart on new code. That way a new app.js is picked up too.
 */
function supervise() {
	return new Promise(() => {
		let child = null;
		let stopping = false;
		let crashes = 0;
		let startedAt = 0;
		// With nobody at a console (a hosting panel), a crash - for example the system stopping a build that ran out
		// of memory - restarts the launcher after a pause, with a page on the site's port meanwhile, so the site
		// never just disappears. At a console, the error is shown and app.js exits as usual.
		const keepAlive = !process.stdin.isTTY && process.env.RER_RESTART_ON_CRASH !== '0';
		const launch = () => {
			startedAt = Date.now();
			child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, RER_SUPERVISED: '1' } });
			child.on('exit', (code, signal) => {
				child = null;
				if (stopping) return process.exit(0);
				if (code === UPDATE_EXIT_CODE) return launch();
				if (code === 0 || !keepAlive) return process.exit(code === null ? (signal ? 1 : 0) : code);
				if (Date.now() - startedAt > 30 * 60_000) crashes = 0; // it ran fine for a while
				const minutes = [1, 2, 5, 10][Math.min(crashes++, 3)];
				fail(`app.js stopped (${signal ? 'killed by ' + signal + (signal === 'SIGKILL' ? ' - often the server ran out of memory' : '') : 'exit code ' + code}). Starting again in ${minutes} minute${minutes > 1 ? 's' : ''}.`);
				let where = '';
				try { where = fs.readFileSync(STEP_FILE, 'utf8').slice(0, 80); } catch { /* none */ }
				const page = startupPage(HOST_PORT);
				page.set(`The server stopped unexpectedly${where ? ` (during: ${where})` : ''} and starts again in ${minutes} minute${minutes > 1 ? 's' : ''}`);
				setTimeout(async () => {
					await page.close();
					if (!stopping) launch();
				}, minutes * 60_000);
			});
		};
		// Ctrl+C reaches the child too (same console); a panel's stop signal may only reach this process.
		process.on('SIGINT', () => { stopping = true; if (!child) process.exit(0); });
		for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => { stopping = true; child ? child.kill(sig) : process.exit(0); });
		launch();
	});
}

// ---------------------------------------------------------------------------------------------------------
// Hosting panels: fetch the code, show a "starting up" page, set up on first start
// ---------------------------------------------------------------------------------------------------------
function download(url, file, redirects = 5) {
	return new Promise((resolve, reject) => {
		require('https').get(url, { headers: { 'user-agent': 'rer-app-js' } }, (res) => {
			if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
				res.resume();
				return resolve(download(new URL(res.headers.location, url).toString(), file, redirects - 1));
			}
			if (res.statusCode !== 200) {
				res.resume();
				return reject(new UserError(`Downloading ${url} failed (HTTP ${res.statusCode})`));
			}
			const out = fs.createWriteStream(file);
			res.pipe(out);
			out.on('finish', () => out.close(resolve));
			out.on('error', reject);
		}).on('error', reject);
	});
}

/** Only app.js is here: download the rest of the code from GitHub next to it. Existing files are kept. */
async function fetchCode() {
	if (exists(path.join(ROOT, 'services', 'Roblox')) && exists(path.join(ROOT, 'services', 'rer-game-server'))) return;
	step(`Downloading the RE:R code (${REPO}, branch ${BRANCH})`);
	if (!which('tar')) throw new UserError('"tar" is needed to unpack the code. Install it, or upload the whole repository instead of only app.js.');
	const archive = path.join(ROOT, '.rer-code.tar.gz');
	const sha = await latestCommit().catch(() => null); // remembered, so updates know what is installed
	await download(`https://codeload.github.com/${REPO}/tar.gz/${sha || 'refs/heads/' + BRANCH}`, archive);
	// keep files that already exist (this app.js, configs): GNU tar --skip-old-files, otherwise -k
	const tarArgs = (keep) => ['-xzf', archive, keep, '--strip-components=1', '-C', ROOT];
	await run('tar', tarArgs(isWin ? '-k' : '--skip-old-files')).catch(() => run('tar', tarArgs('-k'))).catch(() => {
		/* some tars report kept files as errors; the check below decides */
	});
	fs.rmSync(archive, { force: true });
	if (!exists(path.join(ROOT, 'services', 'Roblox'))) throw new UserError('The code could not be unpacked. Upload the whole repository instead of only app.js.');
	if (sha) fs.writeFileSync(VERSION_FILE, sha + '\n');
	ok('Code downloaded');
}

/** While setting up, answer on the site's port so visitors see a message instead of an error. */
function startupPage(port) {
	if (!port) return { closed: false, close() { this.closed = true; }, set() {} };
	let status = 'Setting up';
	const server = require('http').createServer((_req, res) => {
		res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '60', 'cache-control': 'no-store' });
		res.end(`<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="refresh" content="30"><title>RE:R is starting</title>` +
			`<body style="font-family:sans-serif;background:#1b1d22;color:#e8eaee;text-align:center;padding-top:15vh">` +
			`<h1>Retro Economy: Redux is starting up</h1><p>${status.replace(/[<>&]/g, '')}... this page refreshes by itself.</p></body>`);
	});
	server.on('error', () => {}); // port busy: skip the page
	server.listen(port, '0.0.0.0');
	const page = {
		closed: false,
		set(s) { status = s; },
		close() {
			page.closed = true;
			return new Promise((r) => server.close(() => r()));
		},
	};
	return page;
}

/** Plain "node app.js": set up on the first run (no questions when nobody can answer), then start. */
function announcePort() {
	const panel = Number(process.env.PORT || process.env.SERVER_PORT) || 0;
	say(c.bold(`  Website port: ${HOST_PORT}`) + (panel && panel !== HOST_PORT ? c.yellow(`  (the panel's port is ${panel}; set RER_PORT=panel to use that instead)`) : ''));
}

async function auto(flags) {
	announcePort();
	const page = startupPage(HOST_PORT);
	const waits = [1, 2, 5, 10]; // minutes between tries
	for (let attempt = 0; ; attempt++) {
		try {
			await fetchCode();
			if (!exists(FILE.appsettings) || !websiteDll()) {
				page.set('Installing and building (this takes a few minutes the first time)');
				if (!process.stdin.isTTY) flags.add('--yes');
				await setup(flags);
			}
			page.set('Starting');
			const settings = loadAppSettings();
			if (!(await checkDataServices(settings))) throw new UserError('PostgreSQL and Redis must be running before the site can start (see above)');
			return await start(flags, page);
		} catch (e) {
			if (page.closed) throw e; // the services were already started
			// Keep the "starting up" page up with the reason and try again by itself, instead of exiting:
			// on a hosting panel an exit leaves nothing on the port and visitors get an error from the proxy.
			const minutes = waits[Math.min(attempt, waits.length - 1)];
			const reason = e instanceof UserError ? e.message : (e && e.code === 'ECONNREFUSED') ? `Could not connect to ${e.address}:${e.port}` : 'see the server console';
			if (e instanceof UserError) fail(e.message); else console.error(e);
			page.set(`Waiting: ${reason}. Trying again in ${minutes} minute${minutes > 1 ? 's' : ''}`);
			say(c.yellow(`\n  Fix the problem above. app.js tries again in ${minutes} minute${minutes > 1 ? 's' : ''}; the site shows a "starting up" page until then.`));
			await sleep(minutes * 60_000);
			page.set('Trying again');
		}
	}
}

/**
 * The frontend used to live in services/2016-roblox-main. After an update the code is in services/website, but the
 * installed packages and the frontend config are still in the old folder: move them over (no reinstall needed), drop
 * the old build output, and leave the rest of the old folder (only old code) for the owner to delete.
 */
function moveOldFrontendFolder() {
	const old = path.join(ROOT, 'services', '2016-roblox-main');
	if (!exists(old) || !exists(DIR.frontend)) return;
	let moved = false;
	for (const name of ['node_modules', 'config.json']) {
		const from = path.join(old, name);
		const to = path.join(DIR.frontend, name);
		if (exists(from) && !exists(to)) {
			try {
				fs.renameSync(from, to);
				moved = true;
			} catch (e) {
				warn(`Could not move ${from} to ${to}: ${e.message}`);
			}
		}
	}
	fs.rmSync(path.join(old, '.next'), { recursive: true, force: true });
	if (moved) {
		ok('Moved the frontend packages and config from services/2016-roblox-main to services/website');
		say('  The old folder services/2016-roblox-main is no longer used and can be deleted.');
	}
}

async function main() {
	const [command = 'auto', ...rest] = process.argv.slice(2);
	moveOldFrontendFolder();
	const flags = new Set(rest.filter((a) => a.startsWith('--')));
	const args = rest.filter((a) => !a.startsWith('--'));
	if (['auto', 'start'].includes(command) && !process.env.RER_SUPERVISED) return supervise();
	if (!['help', '--help', '-h', 'auto'].includes(command)) await fetchCode();
	switch (command) {
		case 'auto': return auto(flags);
		case 'setup': return setup(flags);
		case 'start': return start(flags);
		case 'status': return status();
		case 'migrate': return migrate();
		case 'build': return buildAll(loadLauncher());
		case 'owner-invite': return ownerInvite();
		case 'set-owner': return setOwner(args[0]);
		case 'move-user': {
			const launcher = loadLauncher();
			if (await canConnect('127.0.0.1', launcher.websitePort, 1000) || await canConnect('127.0.0.1', FRONTEND_PORT, 1000))
				throw new UserError(`The site is running (port ${launcher.websitePort}). Stop it first: the website keeps sign-ins in memory.`);
			return moveUser(args[0], args[1]);
		}
		case 'staff': return setStaff(args[0], args[1] && args[1].toLowerCase());
		case 'update': return update();
		case 'help': case '--help': case '-h': return help();
		default:
			fail(`Unknown command "${command}"`);
			help();
			process.exitCode = 1;
	}
}

main().catch((e) => {
	if (e instanceof UserError) fail(e.message);
	else if (e && e.code === 'ECONNREFUSED') fail(`Could not connect to ${e.address}:${e.port} - is PostgreSQL running?`);
	else if (e && e.code === '28P01') fail('PostgreSQL rejected the password. Run "node app.js setup" again to fix it.');
	else console.error(e);
	process.exit(1);
});
