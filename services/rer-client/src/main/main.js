'use strict';
// RE:R game app: main process. Opens rer-player:// (and older rbxrer://) join links from the website, signs in to RE:R websites for the
// builder, and runs offline play-tests.
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, utilityProcess, Menu } = require('electron');
const { Settings, siteOrigin } = require('./settings');
const site = require('./site');
const { startUpdater } = require('./updater');
// The app's data folder must have a name Windows allows: "RE:R" (with a colon) is not a valid folder name there, and
// without its data folder the app cannot start. Set it before anything uses it.
app.setName('RE-R');
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'RE-R'));
const diag = require('./diagnostics');

// Join links the website's Play button opens: rer-player:// now, rbxrer:// from older websites.
const PROTOCOLS = ['rer-player', 'rbxrer'];
const isJoinLink = (s) => typeof s === 'string' && PROTOCOLS.some((p) => s.startsWith(p + '://'));
const isDev = !app.isPackaged;

// Windows passes the protocol link on the command line; in development, electron needs the script path too.
for (const protocol of PROTOCOLS) {
	if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(protocol, process.execPath, [path.resolve(process.argv[1])]);
	else app.setAsDefaultProtocolClient(protocol);
}

diag.install();

if (!app.requestSingleInstanceLock()) {
	// RE:R is already open: it gets this start's arguments (see 'second-instance') and comes to the front
	diag.log('already running: passed on to the open window');
	app.quit();
} else {
	let win = null;
	let settings = null;
	let pendingLink = process.argv.find(isJoinLink) || null;
	// Opened by a website's Play button: the window only shows that game (and closes after it). Opened by itself: RE:R Studio.
	const launchedForGame = !!pendingLink;
	let tester = null;
	let updater = null;

	const send = (channel, payload) => win && !win.isDestroyed() && win.webContents.send(channel, payload);

	async function handleLink(link) {
		if (!win) {
			pendingLink = link;
			return;
		}
		if (win.isMinimized()) win.restore();
		win.focus();
		let url;
		try {
			url = new URL(link);
		} catch {
			return;
		}
		if (url.hostname !== 'join') return;
		const origin = siteOrigin(url.searchParams.get('site'));
		const ticket = url.searchParams.get('ticket') || '';
		const placeId = Number(url.searchParams.get('placeId')) || 0;
		if (!origin || !ticket || ticket.length > 4096) return send('join:error', { message: 'That join link is broken. Press Play on the website again.' });
		if (!settings.hasSite(origin)) {
			const answer = await dialog.showMessageBox(win, {
				type: 'question',
				buttons: ['Connect', 'Cancel'],
				defaultId: 1,
				cancelId: 1,
				title: 'New website',
				message: `Join a game on ${origin}?`,
				detail: 'Only continue if you just pressed Play on this website yourself.',
			});
			if (answer.response !== 0) return;
		}
		settings.addSite(origin);
		send('join:status', { message: 'Finding a server...', placeId, site: origin });
		try {
			const data = await site.join(origin, ticket, (message) => send('join:status', { message, placeId, site: origin }));
			diag.log(`join: place ${placeId} on ${origin}: server found`);
			send('join:play', { address: data.address, ticket, site: origin, placeId });
		} catch (e) {
			diag.log(`join: place ${placeId} on ${origin} failed:`, e.message);
			send('join:error', { message: e.message });
		}
	}

	function createWindow() {
		win = new BrowserWindow({
			width: 1280,
			height: 800,
			minWidth: 900,
			minHeight: 600,
			title: launchedForGame ? 'RE:R' : 'RE:R Studio',
			backgroundColor: '#1d2a38',
			icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
			webPreferences: {
				preload: path.join(__dirname, 'preload.js'),
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
			},
		});
		Menu.setApplicationMenu(null);
		diag.watchWindow(win);
		win.webContents.setWindowOpenHandler(({ url }) => {
			if (/^https?:\/\//.test(url)) shell.openExternal(url);
			return { action: 'deny' };
		});
		win.webContents.on('will-navigate', (e) => e.preventDefault());
		win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
		win.webContents.on('did-finish-load', () => {
			if (pendingLink) {
				const link = pendingLink;
				pendingLink = null;
				handleLink(link);
			}
		});
		win.webContents.on('before-input-event', (_e, input) => {
			if (isDev && input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
		});
		win.on('closed', () => {
			win = null;
		});
	}

	// ---------------------------------------------------------------- IPC (see preload.js)
	const checkSite = (origin) => {
		const o = siteOrigin(origin);
		if (!o || !settings.hasSite(o)) throw new Error('Unknown website');
		return o;
	};

	ipcMain.handle('state', async () => ({
		version: app.getVersion(),
		mode: launchedForGame ? 'game' : 'studio',
		safeGraphics: diag.safeGraphicsOn(),
		sites: settings.data.sites,
		lastSite: settings.data.lastSite,
	}));
	ipcMain.handle('app:openLog', async () => diag.openLog());
	ipcMain.handle('app:log', async (_e, text) => diag.log('page:', String(text).slice(0, 2000)));
	ipcMain.handle('app:safeGraphics', async (_e, on) => {
		diag.setSafeGraphics(!!on);
		diag.relaunch();
	});
	ipcMain.handle('site:add', async (_e, url) => {
		const origin = siteOrigin(url);
		if (!origin) throw new Error('Enter the website address, like https://example.com');
		settings.addSite(origin);
		return origin;
	});
	ipcMain.handle('site:remove', async (_e, origin) => {
		const o = checkSite(origin);
		await site.signOut(o);
		settings.removeSite(o);
	});
	ipcMain.handle('site:user', async (_e, origin) => site.signedInUser(checkSite(origin)));
	ipcMain.handle('site:signIn', async (_e, origin) => site.signIn(checkSite(origin), win));
	ipcMain.handle('site:signOut', async (_e, origin) => site.signOut(checkSite(origin)));
	ipcMain.handle('site:api', async (_e, origin, method, apiPath, body) => {
		try {
			return { ok: true, data: await site.api(checkSite(origin), method, apiPath, body) };
		} catch (e) {
			return { ok: false, status: e.status || 0, message: e.message };
		}
	});
	ipcMain.handle('update:state', async () => (updater ? updater.state() : { status: 'off' }));
	ipcMain.handle('update:install', async () => updater && updater.install());
	ipcMain.handle('site:texture', async (_e, origin, id) => {
		try {
			return { ok: true, ...(await site.texture(checkSite(origin), id)) };
		} catch (e) {
			return { ok: false, message: e.message };
		}
	});
	ipcMain.handle('site:accessory', async (_e, origin, id) => {
		try {
			return { ok: true, model: await site.accessory(checkSite(origin), id) };
		} catch (e) {
			return { ok: false, message: e.message };
		}
	});
	ipcMain.handle('site:open', async (_e, origin, pagePath) => {
		const o = checkSite(origin);
		if (typeof pagePath !== 'string' || !pagePath.startsWith('/')) return;
		await shell.openExternal(o + pagePath);
	});

	ipcMain.handle('file:open', async () => {
		const r = await dialog.showOpenDialog(win, { filters: [{ name: 'RE:R place', extensions: ['rerplace', 'json'] }], properties: ['openFile'] });
		if (r.canceled || !r.filePaths[0]) return null;
		const file = r.filePaths[0];
		if (fs.statSync(file).size > 8 * 1024 * 1024) throw new Error('That file is larger than 8 MB.');
		return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
	});
	ipcMain.handle('file:save', async (_e, text, suggestedName) => {
		const r = await dialog.showSaveDialog(win, {
			defaultPath: String(suggestedName || 'place').replace(/[^\w .-]/g, '_') + '.rerplace',
			filters: [{ name: 'RE:R place', extensions: ['rerplace'] }],
		});
		if (r.canceled || !r.filePath) return false;
		fs.writeFileSync(r.filePath, String(text));
		return true;
	});

	ipcMain.handle('test:start', async (_e, placeDoc, name) => {
		if (tester) tester.kill();
		tester = utilityProcess.fork(path.join(__dirname, 'localserver.js'), [], { serviceName: 'RE:R play-test' });
		const proc = tester;
		return new Promise((resolve, reject) => {
			proc.on('message', (m) => {
				if (m.type === 'started') resolve({ address: m.address, ticket: m.ticket });
				else if (m.type === 'error') reject(new Error(m.message));
				else if (m.type === 'log') send('test:log', { level: m.level, source: m.source, text: m.text });
			});
			proc.on('exit', () => {
				if (tester === proc) tester = null;
				reject(new Error('The test server stopped.'));
			});
			proc.postMessage({ type: 'start', place: placeDoc, name: String(name || 'Player').slice(0, 20) });
		});
	});
	// Play pressed inside the app: the page asked the website for a join link (/rer/v1/launch) and hands it back here.
	ipcMain.handle('join:link', async (_e, link) => {
		if (!isJoinLink(link) || !/^[a-z-]+:\/\/join\//.test(link) || link.length > 8192) return;
		await handleLink(link);
	});
	ipcMain.handle('test:stop', async () => {
		if (tester) tester.kill();
		tester = null;
	});

	// ---------------------------------------------------------------- app lifecycle
	app.on('second-instance', (_e, argv) => {
		const link = argv.find(isJoinLink);
		if (link) handleLink(link);
		else if (win) win.focus();
	});
	app.on('open-url', (e, link) => {
		e.preventDefault();
		handleLink(link);
	});
	app.whenReady().then(() => {
		settings = new Settings(app.getPath('userData'), require('../../package.json').rerHomeSites || []);
		createWindow();
		diag.log(launchedForGame ? 'window open: game' : 'window open: studio');
		updater = startUpdater(send);
	}).catch((e) => diag.showError('RE:R could not start', e));
	app.on('window-all-closed', () => {
		if (tester) tester.kill();
		app.quit();
	});
}
