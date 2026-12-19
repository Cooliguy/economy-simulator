'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Settings, siteOrigin } = require('../src/main/settings');

test('siteOrigin keeps only http(s) origins', () => {
	assert.strictEqual(siteOrigin('https://example.com/games/1?x=2'), 'https://example.com');
	assert.strictEqual(siteOrigin('http://localhost:5000'), 'http://localhost:5000');
	assert.strictEqual(siteOrigin(' HTTPS://Example.COM '), 'https://example.com');
	for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'rbxrer://join/', 'rer-player://join/', 'https://user:pw@example.com', 'not a url', '', null, undefined, 42]) {
		assert.strictEqual(siteOrigin(bad), null, String(bad));
	}
});

test('Settings saves, reloads and survives a broken file', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rer-settings-'));
	const s = new Settings(dir);
	assert.deepStrictEqual(s.data.sites, []);
	s.addSite('https://a.example');
	s.addSite('https://b.example');
	s.addSite('https://a.example');
	const again = new Settings(dir);
	assert.deepStrictEqual(again.data.sites, ['https://a.example', 'https://b.example']);
	assert.strictEqual(again.data.lastSite, 'https://a.example');
	again.removeSite('https://a.example');
	assert.strictEqual(new Settings(dir).data.lastSite, 'https://b.example');

	fs.writeFileSync(path.join(dir, 'settings.json'), '{"sites": "nope", "lastSite": {"x": 1}}');
	assert.deepStrictEqual(new Settings(dir).data, { sites: [], lastSite: null });
	fs.writeFileSync(path.join(dir, 'settings.json'), '{"sites": ["javascript:alert(1)", "https://ok.example/x", 5], "lastSite": "javascript:alert(1)"}');
	assert.deepStrictEqual(new Settings(dir).data, { sites: ['https://ok.example'], lastSite: 'https://ok.example' });
	fs.writeFileSync(path.join(dir, 'settings.json'), 'garbage');
	assert.deepStrictEqual(new Settings(dir).data, { sites: [], lastSite: null });
});

test('Settings starts with the home site, and keeps what the player chose later', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rer-settings-'));
	const home = ['https://rer.example/', 'javascript:x'];
	const s = new Settings(dir, home);
	assert.deepStrictEqual(s.data, { sites: ['https://rer.example'], lastSite: 'https://rer.example' });
	s.removeSite('https://rer.example');
	assert.deepStrictEqual(new Settings(dir, home).data.sites, [], 'a removed home site stays removed');
});
