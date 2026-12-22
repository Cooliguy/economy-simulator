// RE:R Studio's start page: new places from templates, files, and your places on the websites this app knows.
import { el, modal, toast } from '../ui.js';
import { getBodyStyle, setBodyStyle } from '../common/character.js';

const fmtDate = (s) => {
	const d = new Date(s);
	return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};
const cleanError = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export class Home {
	/**
	 * @param {HTMLElement} container
	 * @param {{ onPlay(origin, placeId), onEdit({ origin, placeId, name } | null, file?, template?) }} opts
	 */
	constructor(container, opts) {
		this.container = container;
		this.opts = opts;
		this.sites = [];
		this.site = null;
		this.user = null;
		this.places = null;
		this.root = el('div', { class: 'home studio-light' });
		container.append(this.root);
		// app updates: downloaded in the background by the main process, shown at the bottom of the side bar
		this.updateEl = el('div', { class: 'update-note' });
		this.offUpdate = window.rer.onUpdateStatus((u) => this.showUpdate(u));
		window.rer.updateState().then((u) => this.showUpdate(u)).catch(() => {});
		this.refresh();
	}

	async refresh(selectOrigin) {
		const state = await window.rer.state();
		this.version = state.version;
		this.safeGraphics = !!state.safeGraphics;
		this.sites = state.sites || [];
		const want = selectOrigin || (this.site && this.sites.includes(this.site) ? this.site : state.lastSite);
		this.site = this.sites.includes(want) ? want : this.sites[0] || null;
		this.user = null;
		this.places = null;
		this.render();
		if (this.site) await this.loadSite();
	}

	async loadSite() {
		const origin = this.site;
		this.loading = true;
		this.render();
		try {
			this.user = await window.rer.signedInUser(origin);
			if (this.user) {
				const r = await window.rer.api(origin, 'GET', '/rer/v1/my-places');
				this.places = r.ok ? r.data.data || [] : null;
				this.placesError = r.ok ? null : r.message;
			}
		} catch (e) {
			this.placesError = cleanError(e);
		}
		if (origin !== this.site) return;
		this.loading = false;
		this.render();
	}

	async addSite(input) {
		const value = input.value.trim();
		if (!value) return;
		try {
			const origin = await window.rer.addSite(/^https?:\/\//i.test(value) ? value : 'https://' + value);
			input.value = '';
			await this.refresh(origin);
		} catch (e) {
			toast(cleanError(e), 'error');
		}
	}

	async removeSite(origin) {
		const ok = await modal({
			title: 'Remove website',
			body: `Remove ${origin} from this app and sign out of it?`,
			buttons: [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, class: 'danger' }],
		});
		if (!ok) return;
		await window.rer.removeSite(origin);
		await this.refresh();
	}

	async signIn() {
		try {
			const user = await window.rer.signIn(this.site);
			if (user) toast(`Signed in as ${user.username}`, 'good');
		} catch (e) {
			toast(cleanError(e), 'error');
		}
		await this.loadSite();
	}

	async signOut() {
		await window.rer.signOut(this.site);
		await this.loadSite();
	}

	render() {
		const side = el('div', { class: 'home-side' },
			el('img', { class: 'home-logo', src: 'logo.png', alt: 'RE:R' }),
			el('h3', {}, 'Websites'),
			el('div', { class: 'site-list' },
				...this.sites.map((o) => el('div', {
					class: 'site-item' + (o === this.site ? ' selected' : ''),
					onclick: () => { this.site = o; this.user = null; this.places = null; this.loadSite(); },
				}, o.replace(/^https?:\/\//, ''))),
				this.sites.length ? null : el('div', { class: 'muted' }, 'None yet.')),
			this.addSiteForm(),
			el('div', { class: 'grow' }),
			this.updateEl,
			el('div', { class: 'muted' }, `RE:R app ${this.version || ''}`),
		);
		const main = el('div', { class: 'home-main' }, ...this.mainContent());
		this.root.replaceChildren(side, main);
	}

	showUpdate(u) {
		if (!u) return;
		const parts = [];
		if (u.status === 'checking') parts.push(el('div', { class: 'muted' }, 'Checking for updates...'));
		else if (u.status === 'current') parts.push(el('div', { class: 'muted' }, 'Up to date'));
		else if (u.status === 'error') parts.push(el('div', { class: 'muted' }, 'Could not check for updates. Trying again later.'));
		else if (u.status === 'downloading') parts.push(el('div', {}, `Downloading update ${u.newVersion || ''}... ${u.percent || 0}%`));
		else if (u.status === 'ready') {
			parts.push(
				el('div', {}, `Update ${u.newVersion || ''} is ready.`),
				el('button', { class: 'btn small primary', onclick: () => window.rer.installUpdate() }, 'Restart now'),
				el('div', { class: 'muted' }, 'Or it installs when you close the app.'));
		}
		this.updateEl.replaceChildren(...parts);
	}

	addSiteForm() {
		const input = el('input', { placeholder: 'example.com', class: 'grow', onkeydown: (e) => e.key === 'Enter' && this.addSite(input) });
		return el('div', { class: 'row' }, input, el('button', { class: 'btn small', onclick: () => this.addSite(input) }, 'Add'));
	}

	mainContent() {
		const out = [];
		const template = (id, name, about, color) => el('button', { class: 'template', onclick: () => this.opts.onEdit(null, null, id) },
			el('span', { class: 'template-pic', style: `background:${color}` }),
			el('span', { class: 'template-name' }, name),
			el('span', { class: 'muted' }, about));
		out.push(el('div', { class: 'card' },
			el('h1', {}, 'RE:R Studio'),
			el('p', { class: 'muted' }, 'Build places here. To play a game, press Play on its page on the website.'),
			el('h3', {}, 'New'),
			el('div', { class: 'template-row' },
				template('baseplate', 'Baseplate', 'Grey studded plate', '#63676b'),
				template('grass', 'Flat grass', 'A big grass field', '#5c8a4a'),
				template('empty', 'Empty', 'Only a spawn', '#e8e8e8')),
			el('div', { class: 'row' },
				el('button', { class: 'btn', onclick: () => this.openFile() }, 'Open file'))));

		if (this.site) {
			const head = el('div', { class: 'row' },
				el('h2', { class: 'grow' }, this.site),
				el('button', { class: 'btn small', onclick: () => window.rer.openOnSite(this.site, '/') }, 'Open website'),
				el('button', { class: 'btn small danger', onclick: () => this.removeSite(this.site) }, 'Remove'));
			const body = [];
			if (this.loading && !this.user) body.push(el('p', { class: 'muted' }, 'Loading...'));
			else if (!this.user) {
				body.push(el('p', {}, 'Sign in to open your places in Studio and publish them.'),
					el('button', { class: 'btn primary', onclick: () => this.signIn() }, 'Sign in'));
			} else {
				body.push(el('div', { class: 'row' },
					el('p', { class: 'grow' }, 'Signed in as ', el('b', {}, this.user.username)),
					el('button', { class: 'btn small', onclick: () => this.signOut() }, 'Sign out')));
				body.push(el('h3', {}, 'Your places'));
				if (this.placesError) body.push(el('p', { class: 'error-text' }, this.placesError));
				else if (!this.places) body.push(el('p', { class: 'muted' }, 'Loading...'));
				else if (!this.places.length) {
					body.push(el('p', { class: 'muted' }, 'You have no places yet. Make one on the website (Develop > Create New Game), then come back to edit it here.'),
						el('button', { class: 'btn small', onclick: () => window.rer.openOnSite(this.site, '/develop') }, 'Create on the website'));
				} else {
					body.push(el('div', { class: 'place-grid' }, ...this.places.map((p) => el('div', { class: 'place-card' },
						el('div', { class: 'name' }, p.name),
						el('div', { class: 'muted' }, `Place ${p.placeId}` + (p.updatedAt ? ` \u00B7 updated ${fmtDate(p.updatedAt)}` : '')),
						el('div', { class: 'row' },
							el('button', { class: 'btn small good', onclick: () => this.opts.onPlay(this.site, p.placeId) }, 'Play'),
							el('button', { class: 'btn small primary', onclick: () => this.opts.onEdit({ origin: this.site, placeId: p.placeId, name: p.name }) }, 'Edit'),
							el('button', { class: 'btn small', onclick: () => window.rer.openOnSite(this.site, `/games/${p.placeId}/--`) }, 'Page'))))));
				}
			}
			out.push(el('div', { class: 'card' }, head, ...body));
		}

		out.push(el('div', { class: 'card' },
			el('h2', {}, 'Problems?'),
			el('p', { class: 'muted' }, 'If games or Studio show a black or white screen, or the app closes by itself, turn on safe graphics (draws without the graphics card). The log file tells the staff what went wrong.'),
			el('div', { class: 'row' },
				el('button', { class: 'btn' + (this.safeGraphics ? ' primary' : ''), onclick: () => window.rer.setSafeGraphics(!this.safeGraphics) },
					this.safeGraphics ? 'Safe graphics: ON (turn off)' : 'Safe graphics: off (turn on)'),
				el('button', { class: 'btn', onclick: () => window.rer.openLog() }, 'Open log file'))));

		const style = getBodyStyle();
		const styleButton = (value, label) => el('button', {
			class: 'btn' + (style === value ? ' primary' : ''),
			onclick: () => {
				setBodyStyle(value);
				this.render();
			},
		}, label);
		out.push(el('div', { class: 'card' },
			el('h2', {}, 'Character style'),
			el('p', { class: 'muted' }, 'How bodies look in games on this computer. Heads stay rounded either way.'),
			el('div', { class: 'row' }, styleButton('rounded', 'Rounded edges'), styleButton('sharp', 'Sharp edges'))));
		return out;
	}

	async openFile() {
		let file;
		try {
			file = await window.rer.openFile();
		} catch (e) {
			return toast(cleanError(e), 'error');
		}
		if (file) this.opts.onEdit(null, file);
	}

	dispose() {
		if (this.offUpdate) this.offUpdate();
		this.root.remove();
	}
}
