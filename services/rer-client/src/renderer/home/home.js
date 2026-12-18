// Home screen: the websites this app knows, sign in, your places (play or edit), and offline building.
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
	 * @param {{ onPlay(origin, placeId), onEdit({ origin, placeId, name } | null, file?) }} opts
	 */
	constructor(container, opts) {
		this.container = container;
		this.opts = opts;
		this.sites = [];
		this.site = null;
		this.user = null;
		this.places = null;
		this.root = el('div', { class: 'home' });
		container.append(this.root);
		this.refresh();
	}

	async refresh(selectOrigin) {
		const state = await window.rer.state();
		this.version = state.version;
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
			el('div', { class: 'muted' }, `RE:R app ${this.version || ''}`),
		);
		const main = el('div', { class: 'home-main' }, ...this.mainContent());
		this.root.replaceChildren(side, main);
	}

	addSiteForm() {
		const input = el('input', { placeholder: 'example.com', class: 'grow', onkeydown: (e) => e.key === 'Enter' && this.addSite(input) });
		return el('div', { class: 'row' }, input, el('button', { class: 'btn small', onclick: () => this.addSite(input) }, 'Add'));
	}

	mainContent() {
		const out = [];
		out.push(el('div', { class: 'card' },
			el('h1', {}, 'Welcome to RE:R'),
			el('p', {}, 'To play a game, press Play on its page on an RE:R website: this app opens and joins the game.'),
			el('p', { class: 'muted' }, 'Add a website on the left and sign in to edit your own places, or build offline below.')));

		if (this.site) {
			const head = el('div', { class: 'row' },
				el('h2', { class: 'grow' }, this.site),
				el('button', { class: 'btn small', onclick: () => window.rer.openOnSite(this.site, '/') }, 'Open website'),
				el('button', { class: 'btn small danger', onclick: () => this.removeSite(this.site) }, 'Remove'));
			const body = [];
			if (this.loading && !this.user) body.push(el('p', { class: 'muted' }, 'Loading...'));
			else if (!this.user) {
				body.push(el('p', {}, 'Sign in to see your places, edit them in the builder and publish.'),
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
			el('h2', {}, 'Build offline'),
			el('p', { class: 'muted' }, 'Make a place on this computer and save it as a file. You can open it later and publish it to one of your places.'),
			el('div', { class: 'row' },
				el('button', { class: 'btn primary', onclick: () => this.opts.onEdit(null) }, 'New place'),
				el('button', { class: 'btn', onclick: () => this.openFile() }, 'Open file'))));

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
		this.root.remove();
	}
}
