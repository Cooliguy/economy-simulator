'use strict';
// Small JSON settings file in the app's user data folder: the websites the player trusts, and the last one used.
const fs = require('fs');
const path = require('path');

class Settings {
	/**
	 * @param {string} dir          folder for settings.json
	 * @param {string[]} [defaults] websites known on first run (the app's home site)
	 */
	constructor(dir, defaults = []) {
		this.file = path.join(dir, 'settings.json');
		const known = [...new Set(defaults.map(siteOrigin).filter(Boolean))];
		this.data = { sites: known, lastSite: known[0] || null };
		try {
			const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
			const sites = Array.isArray(saved.sites) ? saved.sites.map(siteOrigin).filter(Boolean) : [];
			this.data.sites = [...new Set(sites)];
			this.data.lastSite = sites.includes(saved.lastSite) ? saved.lastSite : sites[0] || null;
		} catch {
			/* first run, or a broken file: start empty */
		}
	}
	save() {
		fs.mkdirSync(path.dirname(this.file), { recursive: true });
		fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
	}
	hasSite(origin) {
		return this.data.sites.includes(origin);
	}
	addSite(origin) {
		if (!this.hasSite(origin)) this.data.sites.push(origin);
		this.data.lastSite = origin;
		this.save();
	}
	removeSite(origin) {
		this.data.sites = this.data.sites.filter((s) => s !== origin);
		if (this.data.lastSite === origin) this.data.lastSite = this.data.sites[0] || null;
		this.save();
	}
}

/** Normalize a site URL to its origin (scheme://host[:port]); returns null when it is not http(s). */
function siteOrigin(url) {
	try {
		const u = new URL(String(url).trim());
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		if (u.username || u.password) return null;
		return u.origin;
	} catch {
		return null;
	}
}

module.exports = { Settings, siteOrigin };
