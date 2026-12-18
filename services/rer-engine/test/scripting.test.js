'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, place } = require('..');

function makeGame(scripts, opts = {}) {
	let now = 1000;
	const p = place.parsePlace({
		format: 'rer-place', version: 1,
		parts: [
			{ id: 'floor', name: 'Floor', position: [0, -0.5, 0], size: [200, 1, 200] },
			{ id: 'spawn', kind: 'spawn', position: [0, 0.5, 0], size: [6, 1, 6] },
			{ id: 'lava', name: 'Lava', position: [30, 0.5, 0], size: [6, 1, 6], color: '#ff3300', tags: ['hazard'] },
			{ id: 'coin', name: 'Coin', position: [-30, 2, 0], size: [2, 2, 2], canCollide: false },
		],
		scripts: scripts.map((source, i) => ({ id: 's' + i, name: 'S' + i, source })),
	});
	const logs = [];
	const events = [];
	const game = new Game(p, { clock: () => now, checkMovement: false, ...opts });
	game.on('log', (level, source, text) => logs.push(`${level} ${source}: ${text}`));
	for (const ev of ['chat', 'message', 'stats', 'health', 'teleport', 'partChanged', 'partAdded', 'partRemoved', 'kick', 'settings', 'playerSettings']) {
		game.on(ev, (...args) => events.push([ev, ...args]));
	}
	const advance = async (ms, step = 50) => {
		for (let t = 0; t < ms; t += step) {
			now += step;
			game.tick();
			await new Promise((r) => setImmediate(r));
		}
	};
	return { game, logs, events, advance, info: () => logs.filter((l) => l.startsWith('info')).map((l) => l.replace(/^info \S+: /, '')) };
}

test('print, globals and sandbox', async () => {
	const { game, logs, info } = makeGame([`
		print("hello", 1 + 1, nil, true)
		print(io, os.execute, debug, require, load, dofile, package, collectgarbage)
		print(type(os.time()), os.clock() >= 0)
		print(typeof(vec(1,2,3)), tostring(vec(1,2,3) + vec(1,1,1)), (vec(3,4,0)):length())
		print(rgb(255, 0, 128))
		print(pcall(string.rep, "x", 2000000))
	`]);
	game.start();
	assert.deepEqual(info().slice(0, 5), ['hello\t2\tnil\ttrue', 'nil\tnil\tnil\tnil\tnil\tnil\tnil\tnil', 'number\ttrue', 'vec\t(2, 3, 4)\t5.0', '#ff0080']);
	assert.match(info()[5], /^false\t.*too long/);
	assert.equal(logs.filter((l) => l.startsWith('error')).length, 0, logs.join('\n'));
});

test('bytecode cannot be loaded and syntax errors are reported', () => {
	const { game, logs } = makeGame(['\x1bLua garbage', 'local x = = 1']);
	game.start();
	assert.equal(logs.filter((l) => l.startsWith('error')).length, 2, logs.join('\n'));
});

test('runaway loops are stopped, even inside pcall', async () => {
	const { game, logs, info, advance } = makeGame([
		'while true do end',
		'while true do pcall(function() while true do end end) end',
		'print("other scripts still run")',
		'local i = 0 while true do i = i + 1 if i % 1000 == 0 then wait() end if i > 5000 then print("waiting loop ok") break end end',
	], { sliceMs: 30 });
	game.start();
	await advance(500);
	assert.equal(logs.filter((l) => l.includes('without wait()')).length, 2, logs.join('\n'));
	assert.ok(info().includes('other scripts still run'));
	assert.ok(info().includes('waiting loop ok'), logs.join('\n'));
});

test('wait, spawn and delay', async () => {
	const { game, info, advance } = makeGame([`
		spawn(function(a) print("spawned " .. a) end, "x")
		delay(0.5, function() print("delayed") end)
		local t = wait(1)
		print("waited", t >= 1 and t < 1.2)
	`]);
	game.start();
	assert.deepEqual(info(), []);
	await advance(100);
	assert.deepEqual(info(), ['spawned x']);
	await advance(500);
	assert.deepEqual(info(), ['spawned x', 'delayed']);
	await advance(600);
	assert.deepEqual(info(), ['spawned x', 'delayed', 'waited\ttrue']);
});

test('parts: read, change, create, clone, destroy, tags', async () => {
	const { game, events, logs, advance } = makeGame([`
		local lava = world:find("Lava")
		assert(lava.color == "#ff3300")
		assert(lava:hasTag("hazard") and #world.withTag("hazard") == 1)
		lava.color = rgb(0, 0, 255)
		lava.position = lava.position + vec(0, 10, 0)
		local ok, err = pcall(function() lava.size = vec(0, 1, 1) end)
		assert(not ok and err:find("size"), err)
		ok, err = pcall(function() lava.id = "x" end)
		assert(not ok)
		ok, err = pcall(function() return lava.nope end)
		assert(not ok and err:find("no property"))
		local p = world:create({ name = "Made", position = vec(1, 2, 3), color = "#00ff00" })
		assert(p.name == "Made" and p.position == vec(1,2,3))
		local c = p:clone()
		assert(c.id ~= p.id and c.name == "Made")
		assert(world:get(c.id) == c)
		c:destroy()
		assert(not c.exists)
		ok, err = pcall(function() return c.name end)
		assert(not ok and err:find("destroyed"))
		print("done")
	`]);
	game.start();
	await advance(100);
	assert.equal(logs.filter((l) => l.startsWith('error')).length, 0, logs.join('\n'));
	assert.equal(game.parts.get('lava').color, '#0000ff');
	assert.deepEqual(game.parts.get('lava').position, [30, 10.5, 0]);
	assert.ok(events.some((e) => e[0] === 'partAdded'));
	assert.ok(events.some((e) => e[0] === 'partRemoved'));
	assert.equal(game.parts.size, 5);
});

test('players: join, touch kills, stats, respawn, chat, leave', async () => {
	const { game, events, logs, info, advance } = makeGame([`
		game.onPlayerJoin(function(player)
			player.stats.Coins = 0
			print("join " .. player.name)
			player:onDied(function() print(player.name .. " died") end)
			player:onRespawn(function() print(player.name .. " respawned") end)
		end)
		game.onPlayerLeave(function(player) print("left " .. player.id) end)
		world:find("Lava"):onTouch(function(player) player.health = 0 end)
		local conn = world:find("Coin"):onTouch(function(player, part)
			player.stats.Coins = player.stats.Coins + 1
			part.transparency = 1
		end)
		chat.onMessage(function(player, text)
			if text == "/speed" then player.walkSpeed = 32 end
			if text == "/bye" then conn:disconnect() end
		end)
	`]);
	game.start();
	game.addPlayer({ id: 7, name: 'Builder' });
	await advance(100);
	assert.ok(info().includes('join Builder'));
	assert.deepEqual(game.playersById.get(7).stats, { Coins: 0 });

	game.move(7, [-30, 0, 0], 0, 'walk');
	await advance(100);
	assert.equal(game.playersById.get(7).stats.Coins, 1);
	assert.equal(game.parts.get('coin').transparency, 1);
	// still touching: no second touch
	game.move(7, [-30.2, 0, 0], 0, 'walk');
	await advance(100);
	assert.equal(game.playersById.get(7).stats.Coins, 1);

	game.chat(7, '/speed');
	await advance(100);
	assert.equal(game.playersById.get(7).walkSpeed, 32);
	game.chat(7, '/bye');
	await advance(100);
	game.move(7, [0, 0, 0], 0, 'walk');
	game.move(7, [-30, 0, 0], 0, 'walk');
	await advance(100);
	assert.equal(game.playersById.get(7).stats.Coins, 1, 'handler was disconnected');

	game.move(7, [30, 1, 0], 0, 'walk');
	await advance(100);
	assert.equal(game.playersById.get(7).health, 0);
	assert.ok(info().includes('Builder died'));
	await advance(4500);
	assert.equal(game.playersById.get(7).health, 100);
	assert.ok(info().includes('Builder respawned'));
	assert.ok(events.some((e) => e[0] === 'teleport' && e[1] === 7));

	game.removePlayer(7);
	await advance(100);
	assert.ok(info().includes('left 7'));
	assert.equal(logs.filter((l) => l.startsWith('error')).length, 0, logs.join('\n'));
});

test('falling out of the world kills', async () => {
	const { game } = makeGame([]);
	game.start();
	game.addPlayer({ id: 1, name: 'A' });
	game.move(1, [0, -300, 0], 0, 'fall');
	assert.equal(game.playersById.get(1).health, 0);
});

test('store saves values and reports errors to the script', async () => {
	const { game, info, logs, advance } = makeGame([`
		store.set("best", { score = 10, name = "A", list = {1, 2, 3} })
		local v = store:get("best")
		print(v.score, v.name, #v.list)
		print(store.increment("visits"), store.increment("visits", 5))
		print(store.get("missing"))
		local ok, err = pcall(store.get, "bad key!")
		print(ok)
		ok, err = pcall(store.get, "boom")
		print(ok, err)
	`], {
		store: Object.assign(new (require('..').MemoryStore)(), {
			get(key) { return key === 'boom' ? Promise.reject(new Error('backend down')) : require('..').MemoryStore.prototype.get.call(this, key); },
		}),
	});
	game.start();
	await advance(1000);
	assert.deepEqual(info(), ['10\tA\t3', '1\t6', 'nil', 'false', 'false\tstore.get failed: backend down'], logs.join('\n'));
});

test('wait inside coroutine.wrap gives a clear error', async () => {
	const { game, logs, advance } = makeGame(['coroutine.wrap(function() wait(1) end)()']);
	game.start();
	await advance(100);
	assert.ok(logs.some((l) => l.includes('use spawn() instead')), logs.join('\n'));
});

test('settings changes reach players', async () => {
	const { game, events, advance } = makeGame(['game.onPlayerJoin(function() game.setSetting("jumpPower", 80) end)']);
	game.start();
	game.addPlayer({ id: 3, name: 'C' });
	await advance(100);
	assert.equal(game.playersById.get(3).jumpPower, 80);
	assert.ok(events.some((e) => e[0] === 'settings'));
});
