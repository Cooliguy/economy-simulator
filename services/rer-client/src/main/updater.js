'use strict';
// Keeps the installed app up to date from the GitHub Releases of the RE:R repository (the "publish" setting in
// package.json). It checks shortly after start and every 30 minutes, downloads a new version by itself in the
// background, and installs it when the app closes, or straight away from the home page's "Restart now" button.
// electron-updater checks the download against the release's latest.yml (SHA-512) before installing it.
const { app } = require('electron');

const FIRST_CHECK_MS = 5 * 1000;
const CHECK_EVERY_MS = 30 * 60 * 1000;

function startUpdater(send) {
	const state = { status: 'idle', version: app.getVersion(), newVersion: null, percent: 0, message: null };
	const set = (changes) => {
		Object.assign(state, changes);
		send('update:status', { ...state });
	};
	const api = {
		state: () => ({ ...state }),
		install() {},
	};
	// Only installed copies update (not "npm start"), and only where there are release files for them.
	if (!app.isPackaged || (process.platform !== 'win32' && !process.env.APPIMAGE)) {
		state.status = 'off';
		return api;
	}
	let autoUpdater;
	try {
		({ autoUpdater } = require('electron-updater'));
	} catch (e) {
		state.status = 'off';
		state.message = e.message;
		return api;
	}
	autoUpdater.autoDownload = true;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.allowPrerelease = false;
	autoUpdater.allowDowngrade = false;
	autoUpdater.logger = null;

	autoUpdater.on('checking-for-update', () => state.status !== 'ready' && set({ status: 'checking', message: null }));
	autoUpdater.on('update-not-available', () => set({ status: 'current' }));
	autoUpdater.on('update-available', (info) => set({ status: 'downloading', newVersion: info.version, percent: 0 }));
	autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
	autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', newVersion: info.version, percent: 100 }));
	autoUpdater.on('error', (e) => state.status !== 'ready' && set({ status: 'error', message: String((e && e.message) || e).slice(0, 200) }));

	let checking = false;
	const check = async () => {
		if (checking || state.status === 'ready') return;
		checking = true;
		try {
			await autoUpdater.checkForUpdates();
		} catch {
			// reported through the 'error' event; try again next time
		} finally {
			checking = false;
		}
	};
	setTimeout(check, FIRST_CHECK_MS);
	setInterval(check, CHECK_EVERY_MS).unref();

	api.install = () => {
		if (state.status === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); // silent, then reopen
	};
	return api;
}

module.exports = { startUpdater };
