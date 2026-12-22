'use strict';
// Problems on players' computers: a log file (rer.log in the app's data folder), a clear message instead of a silent
// failure, and "safe graphics" (software 3D) for computers whose graphics driver crashes or has no working WebGL.
// Safe graphics turns itself on after a graphics crash and stays on until the player turns it off on the start page.
const fs = require('fs');
const path = require('path');
const { app, dialog, shell } = require('electron');

const MAX_LOG_BYTES = 512 * 1024;
let logFile = null;
let shownError = false;

function dataDir() {
	return app.getPath('userData');
}

function log(...parts) {
	const line = `${new Date().toISOString()} ${parts.map((p) => (p instanceof Error ? p.stack || p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
	try {
		if (!logFile) {
			fs.mkdirSync(dataDir(), { recursive: true });
			logFile = path.join(dataDir(), 'rer.log');
			// keep the log small: start over when it gets big, keeping the previous one
			if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) fs.renameSync(logFile, logFile + '.old');
		}
		fs.appendFileSync(logFile, line);
	} catch {
		// nowhere to write: not worth stopping the app for
	}
}

const safeFlag = () => path.join(dataDir(), 'safe-graphics');
const safeGraphicsOn = () => process.argv.includes('--safe-graphics') || fs.existsSync(safeFlag());

function setSafeGraphics(on) {
	try {
		if (on) fs.writeFileSync(safeFlag(), 'Delete this file to use the graphics card again.\n');
		else fs.rmSync(safeFlag(), { force: true });
	} catch (e) {
		log('could not change safe graphics:', e);
	}
}

/** Start again with the same arguments (a join link stays), e.g. after changing safe graphics. */
function relaunch() {
	app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--safe-graphics') });
	app.exit(0);
}

function showError(title, error) {
	log(title, error);
	if (shownError) return;
	shownError = true;
	const message = String((error && error.message) || error);
	try {
		dialog.showErrorBox(`RE:R: ${title}`, `${message}\n\nDetails are in this file:\n${path.join(dataDir(), 'rer.log')}\n\nSend it to the website's staff if this keeps happening.`);
	} catch {}
}

/** Call before app is ready. */
function install() {
	log(`start: RE:R ${app.getVersion()} on ${process.platform} ${process.arch} (${require('os').release()}), electron ${process.versions.electron}, args: ${process.argv.slice(1).map((a) => (/^(rer-player|rbxrer):/.test(a) ? a.split('?')[0] + '?...' : a)).join(' ')}`);
	process.on('uncaughtException', (e) => showError('Something went wrong', e));
	process.on('unhandledRejection', (e) => log('unhandled rejection:', e));

	if (safeGraphicsOn()) {
		log('safe graphics: on (software 3D)');
		app.disableHardwareAcceleration();
		app.commandLine.appendSwitch('use-angle', 'swiftshader');
		app.commandLine.appendSwitch('enable-unsafe-swiftshader');
	}

	app.on('child-process-gone', (_e, details) => {
		log('process gone:', details);
		if (details.type === 'GPU' && details.reason !== 'clean-exit' && !safeGraphicsOn()) {
			log('graphics crashed: switching to safe graphics and starting again');
			setSafeGraphics(true);
			relaunch();
		}
	});
	app.on('render-process-gone', (_e, _wc, details) => {
		log('page gone:', details);
		if (details.reason !== 'clean-exit') showError('The window stopped working', new Error(`The page stopped (${details.reason}, code ${details.exitCode}). Close RE:R and open it again.`));
	});
}

/** Log page problems of a window. */
function watchWindow(win) {
	const wc = win.webContents;
	wc.on('did-fail-load', (_e, code, desc, url) => showError('The window could not load', new Error(`${desc} (${code}) ${url}`)));
	wc.on('preload-error', (_e, file, error) => showError('The window could not start', error));
	wc.on('console-message', (e, oldLevel, oldMessage) => {
		const level = e.level !== undefined ? e.level : oldLevel;
		const message = e.message !== undefined ? e.message : oldMessage;
		if (level === 'error' || level === 3) log('page error:', message);
	});
	wc.on('unresponsive', () => log('window not responding'));
	wc.on('responsive', () => log('window responding again'));
}

function openLog() {
	log('log opened by the player');
	shell.showItemInFolder(path.join(dataDir(), 'rer.log'));
}

module.exports = { log, install, watchWindow, safeGraphicsOn, setSafeGraphics, relaunch, openLog, showError };
