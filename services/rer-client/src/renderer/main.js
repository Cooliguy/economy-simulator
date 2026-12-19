// The app's page: switches between the home screen, the builder and games, and follows join links from websites.
import { el, modal, toast } from './ui.js';
import { Home } from './home/home.js';
import { Builder } from './builder/builder.js';
import { GameView } from './play/game.js';
import placeLib from 'rer-engine/src/place.js';

const app = document.getElementById('app');
const cleanError = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

let base = null; // { kind: 'home'|'builder', view }
let game = null; // { view, layer }
let joinBox = null; // the "joining..." overlay

function showHome() {
	if (base) base.view.dispose();
	base = { kind: 'home', view: new Home(app, { onPlay: launch, onEdit: openBuilder }) };
}

async function openBuilder(sitePlace, file) {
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
		place = placeLib.defaultPlace('New place');
		source = { kind: 'new' };
	}
	if (base) base.view.dispose();
	base = null;
	try {
		base = { kind: 'builder', view: new Builder(app, { place, source, onExit: () => showHome() }) };
	} catch (e) {
		showHome();
		modal({ title: 'Cannot open the builder', body: e.message });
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
}

window.rer.onJoinStatus(({ message }) => {
	cancelledJoin = false;
	setJoinStatus(message);
});

window.rer.onJoinError(({ message }) => {
	closeJoin(false);
	modal({ title: 'Could not join', body: message });
});

window.rer.onJoinPlay(({ address, ticket, site, placeId }) => {
	const wasCancelled = cancelledJoin && !joinBox;
	closeJoin(false);
	if (wasCancelled) return;
	if (game) game.view.exit(null);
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
				if (base && base.view.resume) base.view.resume();
				if (reason) modal({ title: 'Disconnected', body: reason });
			},
		});
	} catch (e) {
		layer.remove();
		if (base && base.view.resume) base.view.resume();
		return modal({ title: 'Cannot start the game', body: e.message });
	}
	game = { view, layer };
});

showHome();
