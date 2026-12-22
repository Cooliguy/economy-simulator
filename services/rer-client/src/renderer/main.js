// The app's page. Opened by itself it is RE:R Studio (start page and the builder); opened by a website's Play button it only
// shows that game and closes when the game ends. Join links that arrive while Studio is open play on top of it.
import { el, modal, toast } from './ui.js';
import { Home } from './home/home.js';
import { Builder } from './builder/builder.js';
import { GameView } from './play/game.js';
import placeLib from 'rer-engine/src/place.js';

const app = document.getElementById('app');

// page errors go to rer.log (Studio start page: "Open log file")
window.addEventListener('error', (e) => window.rer.log(`${e.message} at ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => window.rer.log('unhandled: ' + String((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));

/** A problem starting 3D: offer software 3D ("safe graphics"), which works on almost any computer. */
async function problem(title, e) {
	const message = cleanError(e);
	window.rer.log(`${title}: ${message}`);
	const state = await window.rer.state().catch(() => ({}));
	if (/WebGL|3D graphics/i.test(message) && !state.safeGraphics) {
		const useSafe = await modal({
			title,
			body: message + '\n\nRE:R can draw without the graphics card instead (slower, but works on almost any computer).',
			buttons: [{ label: 'Close', value: false }, { label: 'Use safe graphics', value: true, class: 'primary' }],
		});
		if (useSafe) return window.rer.setSafeGraphics(true);
		return;
	}
	await modal({ title, body: message });
}
const cleanError = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

let base = null; // { kind: 'home'|'builder', view }
let game = null; // { view, layer }
let joinBox = null; // the "joining..." overlay
let gameMode = false; // opened by a Play button: no Studio, close when the game ends
let switchingGame = false;

/** Game mode: a plain loading backdrop behind the join box, like the old game client's. */
function showGameBackdrop() {
	document.title = 'RE:R';
	app.replaceChildren(el('div', { class: 'player-backdrop' },
		el('img', { class: 'player-logo', src: 'logo.png', alt: 'RE:R' }),
		el('div', { class: 'player-note' }, 'Starting the game...')));
}

/** Game mode ends with the game: say why if needed, then close the window. */
async function endGameMode(title, message) {
	if (message) await modal({ title, body: message });
	window.close();
}

function showHome() {
	document.title = 'RE:R Studio';
	if (base) base.view.dispose();
	base = { kind: 'home', view: new Home(app, { onPlay: launch, onEdit: openBuilder }) };
}

/** New-place templates on the start page. */
function templatePlace(template) {
	const place = placeLib.defaultPlace('New place');
	const baseplate = place.parts.find((p) => p.id === 'baseplate');
	if (template === 'baseplate' && baseplate) Object.assign(baseplate, { color: '#63676b', material: 'plastic' });
	if (template === 'empty') place.parts = place.parts.filter((p) => p.kind === 'spawn').map((p) => ({ ...p, position: [0, 0.5, 0] }));
	return place;
}

async function openBuilder(sitePlace, file, template) {
	let place;
	let source;
	if (sitePlace) {
		const r = await window.rer.api(sitePlace.origin, 'GET', `/rer/v1/places/${sitePlace.placeId}/file`);
		if (!r.ok) return modal({ title: 'Cannot open this place', body: r.message });
		const checked = placeLib.validatePlace(r.data);
		if (!checked.ok) return modal({ title: 'Cannot open this place', body: checked.errors.slice(0, 8).join('\n') });
		place = checked.place;
		source = { kind: 'site', origin: sitePlace.origin, placeId: sitePlace.placeId, name: sitePlace.name };
	} else if (file) {
		const checked = placeLib.validatePlace(file.text);
		if (!checked.ok) return modal({ title: 'Cannot open this file', body: checked.errors.slice(0, 8).join('\n') });
		place = checked.place;
		source = { kind: 'file', name: file.name };
	} else {
		place = templatePlace(template);
		source = { kind: 'new' };
	}
	if (base) base.view.dispose();
	base = null;
	try {
		base = { kind: 'builder', view: new Builder(app, { place, source, onExit: () => showHome() }) };
	} catch (e) {
		showHome();
		problem('Cannot open Studio', e);
	}
}

/** Play from the home screen: ask the website for a join link, then follow it like one from the browser. */
async function launch(origin, placeId) {
	const r = await window.rer.api(origin, 'GET', `/rer/v1/launch?placeId=${encodeURIComponent(placeId)}`);
	if (!r.ok) return modal({ title: 'Cannot play', body: r.message });
	try {
		await window.rer.joinLink(r.data.url);
	} catch (e) {
		toast(cleanError(e), 'error');
	}
}

// ------------------------------------------------------------------ joining games

function setJoinStatus(message) {
	if (!joinBox) {
		const text = el('p', {});
		joinBox = el('div', { class: 'overlay' },
			el('div', { class: 'overlay-box' },
				el('div', { class: 'spinner' }),
				text,
				el('div', { class: 'row end' }, el('button', { class: 'btn', onclick: () => closeJoin(true) }, 'Cancel'))));
		joinBox.text = text;
		document.body.append(joinBox);
	}
	joinBox.text.textContent = message;
}

let cancelledJoin = false;
function closeJoin(cancelled) {
	if (joinBox) joinBox.remove();
	joinBox = null;
	cancelledJoin = !!cancelled;
	if (cancelled && gameMode && !game) endGameMode();
}

window.rer.onJoinStatus(({ message }) => {
	cancelledJoin = false;
	setJoinStatus(message);
});

window.rer.onJoinError(({ message }) => {
	closeJoin(false);
	if (gameMode && !game) return endGameMode('Could not join', message);
	modal({ title: 'Could not join', body: message });
});

window.rer.onJoinPlay(async ({ address, ticket, site, placeId }) => {
	const wasCancelled = cancelledJoin && !joinBox;
	closeJoin(false);
	if (wasCancelled) {
		if (gameMode && !game) endGameMode();
		return;
	}
	if (game) {
		// another Play press while playing: leave this game for the new one without closing the window
		switchingGame = true;
		game.view.exit(null);
		switchingGame = false;
	}
	if (base && base.view.suspend) base.view.suspend();
	const layer = el('div');
	document.body.append(layer);
	let view;
	try {
		view = new GameView(layer, {
			address,
			ticket,
			title: `${site.replace(/^https?:\/\//, '')} \u00B7 place ${placeId}`,
			site,
			local: false,
			onExit: (reason) => {
				layer.remove();
				if (game && game.view === view) game = null;
				if (gameMode && !switchingGame) return endGameMode('Disconnected', reason);
				if (base && base.view.resume) base.view.resume();
				if (reason) modal({ title: 'Disconnected', body: reason });
			},
		});
	} catch (e) {
		layer.remove();
		if (base && base.view.resume) base.view.resume();
		await problem('Cannot start the game', e);
		if (gameMode) window.close();
		return;
	}
	game = { view, layer };
});

window.rer.state().then((state) => {
	gameMode = state.mode === 'game';
	if (gameMode) showGameBackdrop();
	else showHome();
}, () => showHome());
