'use strict';
// Runs the manager and a real game instance against a fake website.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const WebSocket = require('ws');
const { place: placeLib } = require('rer-engine');

const AUTH = 'test-authorization-' + crypto.randomBytes(8).toString('hex');

function fakeWebsite() {
	const calls = [];
	const store = new Map();
	const tickets = new Map([['good-ticket', { userId: 5, username: 'Tester' }], ['creator-ticket', { userId: 1, username: 'Owner', isCreator: true }]]);
	const place = placeLib.defaultPlace();
	place.scripts.push({ id: 'game', name: 'Game', enabled: true, source: `
		game.onPlayerJoin(function(p)
			p.stats.Visits = store.increment("visits")
			print("hello " .. p.name)
		end)
		chat.onMessage(function(p, text) if text == "kill me" then p.health = 0 end end)
	` });
	const server = http.createServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			const b = JSON.parse(body || '{}');
			calls.push([req.url, b]);
			const reply = (code, obj) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(obj));
			};
			if (b.authorization !== AUTH) return reply(403, { error: 'bad auth' });
			switch (req.url) {
				case '/gs/v2/place':
					return reply(200, { placeId: 99, creatorId: 1, maxPlayers: 10, place });
				case '/gs/v2/validate-join': {
					const t = tickets.get(b.ticket);
					if (!t) return reply(403, { error: 'invalid ticket' });
					tickets.delete(b.ticket);
					return reply(200, { ...t, appearance: { head: '#f5cd30' } });
				}
				case '/gs/v2/filter':
					if (b.text.includes('slur')) return reply(200, { text: null, blocked: true });
					return reply(200, { text: b.text.replace(/badword/g, '#######') });
				case '/gs/v2/store/increment': {
					const v = (store.get(b.key) || 0) + b.by;
					store.set(b.key, v);
					return reply(200, { value: v });
				}
				default:
					return reply(200, {});
			}
		});
	});
	return { server, calls };
}

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

function client(port) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const msgs = [];
	const waiters = [];
	ws.on('message', (raw) => {
		const m = JSON.parse(raw);
		msgs.push(m);
		for (const w of [...waiters]) if (w.match(m)) {
			waiters.splice(waiters.indexOf(w), 1);
			w.resolve(m);
		}
	});
	const next = (match, ms = 5000) => {
		const found = msgs.find(match);
		if (found) return Promise.resolve(found);
		return new Promise((resolve, reject) => {
			waiters.push({ match, resolve });
			setTimeout(() => reject(new Error('timed out waiting for message')), ms);
		});
	};
	const open = new Promise((r) => ws.on('open', r));
	return { ws, msgs, next, open, send: (o) => ws.send(JSON.stringify(o)) };
}

test('manager starts a game, players join, chat, scripts and shutdown', async () => {
	const site = fakeWebsite();
	const sitePort = await listen(site.server);
	process.env.RER_GS_AUTHORIZATION = AUTH;
	process.env.RER_GS_WEBSITE = `http://127.0.0.1:${sitePort}`;
	process.env.RER_GS_CONFIG = '/nonexistent.json';
	const cfg = require('../src/config').load();
	const { createServer, games } = require('../src/manager');
	const mgr = createServer(cfg);
	const mgrPort = await listen(mgr);
	const call = async (method, args = [], auth = AUTH) => {
		const r = await fetch(`http://127.0.0.1:${mgrPort}/api/public-method/`, { method: 'POST', headers: { 'roblox-server-authorization': auth, 'content-type': 'application/json' }, body: JSON.stringify({ method, arguments: args }) });
		return [r.status, await r.json()];
	};
	try {
		assert.equal((await call('getStatus', [], 'wrong'))[0], 401);
		assert.deepEqual(await call('getStatus'), [200, { data: [] }]);
		const serverId = crypto.randomUUID();
		const gamePort = 53000 + Math.floor(Math.random() * 500);
		assert.deepEqual(await call('startGame', [99, serverId, gamePort]), [200, {}]);
		assert.equal((await call('startGame', [99, serverId, gamePort]))[0], 500);
		const [, st] = await call('getStatus');
		assert.deepEqual(st.data, [{ id: serverId, placeId: 99, playerCount: 0, port: gamePort, isFull: false }]);

		// a bad ticket is refused
		const bad = client(gamePort);
		await bad.open;
		bad.send({ t: 'hello', ticket: 'nope', version: 1 });
		assert.match((await bad.next((m) => m.t === 'kick')).reason, /verify/);

		const a = client(gamePort);
		await a.open;
		a.send({ t: 'hello', ticket: 'good-ticket', version: 1 });
		const welcome = await a.next((m) => m.t === 'welcome');
		assert.equal(welcome.you.name, 'Tester');
		assert.deepEqual(welcome.place.scripts, [], 'script source is not sent to players');
		assert.equal(welcome.place.parts.length, 2);
		assert.deepEqual((await a.next((m) => m.t === 'stats')).stats, { Visits: 1 });

		const b = client(gamePort);
		await b.open;
		b.send({ t: 'hello', ticket: 'creator-ticket', version: 1 });
		await b.next((m) => m.t === 'welcome');
		assert.equal((await a.next((m) => m.t === 'joined')).player.name, 'Owner');
		// the creator sees script output
		assert.match((await b.next((m) => m.t === 'log' && /hello Owner/.test(m.text))).text, /hello Owner/);

		a.send({ t: 'chat', text: 'this badword here' });
		assert.equal((await b.next((m) => m.t === 'chat' && m.from === 5)).text, 'this ####### here');

		a.send({ t: 'chat', text: 'a slur' });
		assert.match((await a.next((m) => m.t === 'chat' && m.system && /not sent/.test(m.text))).text, /breaks the rules/);

		// moving is reflected in snapshots
		const spawnY = welcome.players.find((p) => p.id === 5).position[1];
		await new Promise((r) => setTimeout(r, 1600)); // after the join grace period
		a.send({ t: 'input', p: [1, spawnY, 1], r: 0, s: 'walk', seq: 1 });
		await b.next((m) => m.t === 'snap' && m.players.some((p) => p[0] === 5 && p[1] === 1));
		// a teleport is corrected and reported
		a.send({ t: 'input', p: [400, spawnY, 1], r: 0, s: 'walk', seq: 2 });
		await a.next((m) => m.t === 'tp');
		await new Promise((r) => setTimeout(r, 300));
		assert.ok(site.calls.some(([url, body]) => url === '/gs/v2/flag' && body.userId === 5));

		a.send({ t: 'chat', text: 'kill me' });
		assert.equal((await b.next((m) => m.t === 'hp' && m.id === 5)).health, 0);

		const [, st2] = await call('getStatus');
		assert.equal(st2.data[0].playerCount, 2);

		a.ws.close();
		assert.equal((await b.next((m) => m.t === 'left')).id, 5);
		await new Promise((r) => setTimeout(r, 300));
		assert.ok(site.calls.some(([url, body]) => url === '/gs/players/report' && body.eventType === 'Leave' && body.userId === 5));

		await call('shutdown', [serverId]);
		assert.match((await b.next((m) => m.t === 'kick')).reason, /shutting down/);
		for (let i = 0; i < 50 && games.size; i++) await new Promise((r) => setTimeout(r, 100));
		assert.equal(games.size, 0);
	} finally {
		for (const g of games.values()) g.child.kill('SIGKILL');
		mgr.close();
		site.server.close();
	}
});
