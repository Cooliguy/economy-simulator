'use strict';
// The builder's offline play-test server: runs a place with scripts and only accepts its own ticket.
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { LocalServer } = require('../src/main/localserver');
const { place: placeLib } = require('rer-engine');

function client(address) {
	const ws = new WebSocket(address);
	const inbox = [];
	const waiters = [];
	ws.on('message', (raw) => {
		const m = JSON.parse(raw);
		inbox.push(m);
		for (const w of [...waiters]) if (w.match(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
	});
	return {
		ws,
		opened: new Promise((r, j) => { ws.once('open', r); ws.once('error', j); }),
		closed: new Promise((r) => ws.once('close', r)),
		send: (o) => ws.send(JSON.stringify(o)),
		next: (match, ms = 5000) => {
			const found = inbox.find(match);
			if (found) return Promise.resolve(found);
			return new Promise((resolve, reject) => {
				waiters.push({ match, resolve });
				setTimeout(() => reject(new Error('timed out')), ms);
			});
		},
	};
}

test('play-test server runs scripts and checks the ticket', async () => {
	const logs = [];
	const server = new LocalServer({ onLog: (level, source, text) => logs.push({ level, source, text }) });
	const doc = placeLib.defaultPlace('Test');
	doc.scripts.push({ id: 'x', name: 'Hello', source: 'game.onPlayerJoin(function(p) print("hi " .. p.name) end)', enabled: true });
	const { address, ticket } = await server.start(doc, 'Tester');
	assert.match(address, /^ws:\/\/127\.0\.0\.1:\d+$/);
	try {
		const bad = client(address);
		await bad.opened;
		bad.send({ t: 'hello', ticket: 'wrong', version: 1 });
		await bad.closed;

		const c = client(address);
		await c.opened;
		c.send({ t: 'hello', ticket, version: 1 });
		const welcome = await c.next((m) => m.t === 'welcome');
		assert.strictEqual(welcome.you.name, 'Tester');
		assert.strictEqual(welcome.you.isCreator, true);
		assert.ok(welcome.place.parts.length >= 2);
		assert.ok(welcome.place.scripts.every((s) => s.source === undefined), 'script source is not sent to players');
		const log = await c.next((m) => m.t === 'log' && /hi Tester/.test(m.text));
		assert.strictEqual(log.source, 'Hello');
		assert.ok(logs.some((l) => /hi Tester/.test(l.text)));
		c.ws.close();
	} finally {
		await server.stop();
	}
});

test('play-test server refuses a broken place', async () => {
	const server = new LocalServer();
	await assert.rejects(server.start({ format: 'rer-place', version: 1, parts: 'no' }), /parts must be a list/);
	await server.stop();
});
