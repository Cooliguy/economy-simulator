// Builds the RE:R starter games (place files) into ../ and lists them in ../games.json.
// Run: node make_games.js   (checks every place with the engine's own rules before writing it)
'use strict';
const fs = require('fs');
const path = require('path');
const placeLib = require('../../../../rer-engine/src/place.js');

const OUT = path.dirname(__dirname);
const GAMES = [];

/** A place being built: parts get unique ids from their name. */
class Builder {
	constructor() {
		this.parts = [];
		this.scripts = [];
		this.used = new Map();
	}
	part(name, position, size, props = {}) {
		const base = (props.id || name).replace(/[^A-Za-z0-9_-]/g, '');
		const n = (this.used.get(base) || 0) + 1;
		this.used.set(base, n);
		const id = n === 1 ? base : base + '-' + n;
		const p = { id, name, position: position.map(round), size: size.map(round), ...props };
		delete p.id;
		this.parts.push({ id, ...p });
		return id;
	}
	script(name, source) {
		this.scripts.push({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, source: source.trim() + '\n' });
	}
}
const round = (v) => Math.round(v * 100) / 100;

function game(slug, name, description, settings, build) {
	GAMES.push({ slug, name, description, settings, build });
}

// Shared Lua: a saved number per player ("wins:12"), shown on the player list.
const SAVED_STAT = `
-- A number saved for each player (kept between visits) and shown on the player list.
local function loadSaved(player, stat, key)
  local value = store.get(key .. ":" .. player.id)
  if player.inGame then player.stats[stat] = tonumber(value) or 0 end
end
local function addSaved(player, stat, key, amount)
  local total = store.increment(key .. ":" .. player.id, amount or 1)
  if player.inGame then player.stats[stat] = total end
  return total
end
`;

// ---------------------------------------------------------------- Lava Obby

game('lava-obby', 'Lava Obby', 'Jump across 10 stages over a sea of lava. Checkpoints save your stage; reach the gold pad to win!',
	{ skyColor: '#f4a261', fogColor: '#f7c59f', fogEnd: 900, ambientColor: '#9a8a80' },
	(b) => {
		b.part('Lava', [0, -2, 150], [200, 2, 420], { color: '#ff4b1f', material: 'neon', tags: ['kill'] });
		b.part('SpawnLocation', [0, 0.5, 0], [12, 1, 12], { kind: 'spawn', color: '#a3a2a5', material: 'smooth' });
		b.part('Start Sign', [0, 5, -6.5], [12, 6, 1], { color: '#1e2a38' });
		b.part('Start Stripe', [0, 6.5, -5.9], [10, 1, 0.2], { color: '#ffb703', material: 'neon', canCollide: false });

		let z = 6; // the far edge of the last platform
		let y = 0; // its top
		const colors = ['#4ea8de', '#80ed99', '#ffd166', '#c77dff', '#ff8fab', '#48cae4', '#f4d35e', '#90be6d', '#f28482', '#9d4edd'];
		const pad = (stage) => {
			// a checkpoint: a platform with a green pad on it
			z += 4;
			b.part('Platform', [0, y - 0.5, z + 4], [10, 1, 8], { color: '#6c757d', material: 'slate' });
			b.part('Checkpoint ' + stage, [0, y + 0.1, z + 4], [6, 0.2, 6], {
				id: 'checkpoint' + stage, color: '#38b000', material: 'neon', canCollide: false, tags: ['checkpoint'],
			});
			z += 8;
		};
		const stages = [
			(c) => { // stepping stones
				for (let i = 0; i < 5; i++) {
					z += 4;
					b.part('Stone', [(i % 2 ? 3 : -3), y - 0.5, z + 2], [4, 1, 4], { color: c });
					z += 4;
				}
			},
			(c) => { // a long path with kill bricks to jump over
				z += 3;
				b.part('Path', [0, y - 0.5, z + 15], [6, 1, 30], { color: c });
				for (const k of [7, 15, 23]) b.part('Kill Brick', [0, y + 0.5, z + k], [6, 1, 1], { color: '#d00000', material: 'neon', tags: ['kill'] });
				z += 30;
			},
			(c) => { // stairs up
				for (let i = 0; i < 5; i++) {
					z += 3;
					y += 2.5;
					b.part('Step', [0, y - 0.5, z + 2], [6, 1, 4], { color: c });
					z += 4;
				}
			},
			(c) => { // platforms that fade in and out
				for (let i = 0; i < 5; i++) {
					z += 3.5;
					b.part('Fading Platform', [0, y - 0.5, z + 2.5], [6, 1, 5], { color: c, material: 'glass', tags: ['fade'] });
					z += 5;
				}
			},
			(c) => { // a narrow beam
				z += 3;
				b.part('Beam', [0, y - 0.5, z + 15], [1.6, 1, 30], { color: c, material: 'wood' });
				z += 30;
			},
			(c) => { // a moving kill wall sweeping across a wide floor
				z += 3;
				b.part('Floor', [0, y - 0.5, z + 12], [16, 1, 24], { color: c });
				b.part('Sweeper', [0, y + 1.5, z + 8], [2, 3, 1], { color: '#d00000', material: 'neon', tags: ['kill', 'sweep'] });
				b.part('Sweeper', [0, y + 1.5, z + 16], [2, 3, 1], { color: '#d00000', material: 'neon', tags: ['kill', 'sweep'] });
				z += 24;
			},
			(c) => { // zig-zag jumps up and down
				for (let i = 0; i < 6; i++) {
					z += 3.5;
					y += i % 2 ? -2 : 2;
					b.part('Block', [(i % 2 ? -3 : 3), y - 1, z + 1.5], [3, 2, 3], { color: c });
					z += 3;
				}
			},
			(c) => { // moving platforms over the lava
				for (let i = 0; i < 3; i++) {
					z += 3;
					b.part('Moving Platform', [0, y - 0.5, z + 3], [6, 1, 6], { color: c, material: 'metal', tags: ['slide'] });
					z += 6;
				}
			},
			(c) => { // a path of tiny pillars
				for (let i = 0; i < 7; i++) {
					z += 3.5;
					b.part('Pillar', [Math.sin(i) * 3, y - 0.5, z + 1], [2, 1, 2], { color: c, shape: 'cylinder' });
					z += 2;
				}
			},
			(c) => { // the last climb, with kill bricks on the steps
				for (let i = 0; i < 6; i++) {
					z += 3;
					y += 2;
					b.part('Tower Step', [0, y - 0.5, z + 2.5], [6, 1, 5], { color: c, material: 'brick' });
					if (i % 2 === 1) b.part('Kill Brick', [i % 4 === 1 ? -2 : 2, y + 0.5, z + 2.5], [2, 1, 5], { color: '#d00000', material: 'neon', tags: ['kill'] });
					z += 5;
				}
			},
		];
		stages.forEach((build, i) => {
			build(colors[i]);
			if (i < stages.length - 1) pad(i + 1);
		});
		z += 4;
		b.part('Win Platform', [0, y - 0.5, z + 6], [14, 1, 12], { color: '#6c757d', material: 'slate' });
		b.part('Win Pad', [0, y + 0.1, z + 6], [8, 0.2, 8], { id: 'win', color: '#ffd60a', material: 'neon', canCollide: false });
		b.part('Trophy Base', [0, y + 1, z + 10.5], [2, 2, 2], { color: '#ffd60a', material: 'metal' });
		b.part('Trophy', [0, y + 3, z + 10.5], [2, 2, 2], { color: '#ffd60a', material: 'metal', shape: 'ball' });

		b.script('Obby', SAVED_STAT + `
-- Lava and red bricks kill you.
for _, part in ipairs(world.withTag("kill")) do
  part:onTouch(function(player) if player.alive then player:kill() end end)
end

-- Checkpoints: touch one to save your stage; you come back there when you die.
local stage = {}
local checkpoints = {}
for _, part in ipairs(world.withTag("checkpoint")) do
  local n = tonumber(string.match(part.name, "%d+"))
  checkpoints[n] = part
  part:onTouch(function(player)
    if (stage[player.id] or 0) < n then
      stage[player.id] = n
      player.stats.Stage = n
      player:message("Checkpoint! Stage " .. n, 2)
    end
  end)
end

local function sendToStage(player)
  local cp = checkpoints[stage[player.id] or 0]
  if cp then player.position = cp.position + vec(0, 3, 0) end
end

game.onPlayerJoin(function(player)
  stage[player.id] = 0
  player.stats.Stage = 0
  player:onRespawn(function() sendToStage(player) end)
  loadSaved(player, "Wins", "wins")
end)
game.onPlayerLeave(function(player) stage[player.id] = nil end)

-- The gold pad: a win, then back to the start.
local winners = {}
world.get("win"):onTouch(function(player)
  if winners[player.id] then return end
  winners[player.id] = true
  chat.system(player.name .. " beat the Lava Obby!")
  player:message("You win! Back to the start...", 3)
  addSaved(player, "Wins", "wins", 1)
  wait(3)
  winners[player.id] = nil
  if player.inGame then
    stage[player.id] = 0
    player.stats.Stage = 0
    player:respawn()
  end
end)

-- Fading platforms: solid for 2.5 seconds, gone for 1.5.
spawn(function()
  local fading = world.withTag("fade")
  while true do
    for i, p in ipairs(fading) do
      delay((i - 1) * 0.4, function() p.transparency = 0.8; p.canCollide = false end)
      delay((i - 1) * 0.4 + 1.5, function() p.transparency = 0.2; p.canCollide = true end)
    end
    wait(4)
  end
end)

-- Moving things: platforms slide left and right, sweepers sweep.
local movers = {}
for _, p in ipairs(world.withTag("slide")) do table.insert(movers, { part = p, home = p.position, reach = 4, speed = 0.8 }) end
for _, p in ipairs(world.withTag("sweep")) do table.insert(movers, { part = p, home = p.position, reach = 6.5, speed = 1.8 }) end
spawn(function()
  while true do
    local t = time()
    for i, m in ipairs(movers) do
      m.part.position = m.home + vec(math.sin(t * m.speed + i) * m.reach, 0, 0)
    end
    wait(0.1)
  end
end)
`);
	});

// ---------------------------------------------------------------- Falling Floor

game('falling-floor', 'Falling Floor', 'Two floors of tiles that crumble under your feet. Keep moving and be the last one standing!',
	{ skyColor: '#a2d2ff', fogEnd: 1200 },
	(b) => {
		// the lobby
		b.part('Lobby', [0, -0.5, -80], [40, 1, 40], { color: '#8d99ae', material: 'smooth' });
		b.part('SpawnLocation', [0, 0.5, -80], [10, 1, 10], { kind: 'spawn', color: '#edf2f4', material: 'smooth' });
		for (const [x, z, w, d] of [[0, -100, 40, 1], [0, -60, 40, 1], [-20, -80, 1, 40], [20, -80, 1, 40]])
			b.part('Lobby Wall', [x, 2, z], [w, 5, d], { color: '#2b2d42' });
		b.part('Board', [0, 7, -99], [24, 6, 0.6], { color: '#2b2d42' });
		b.part('Board Light', [0, 7, -98.6], [20, 0.6, 0.2], { color: '#ef233c', material: 'neon', canCollide: false });
		// the arena: two floors of 6 x 6 tiles over a pit
		const colors = [['#ff595e', '#ffca3a'], ['#8ac926', '#1982c4']];
		[[40, 0], [24, 1]].forEach(([y, layer]) => {
			for (let i = 0; i < 10; i++)
				for (let j = 0; j < 10; j++) {
					b.part('Tile', [(i - 4.5) * 6, y, (j - 4.5) * 6], [5.9, 1, 5.9], {
						id: `tile-${layer}-${i}-${j}`, color: colors[layer][(i + j) % 2], tags: ['tile'],
					});
				}
		});
		b.part('Pit', [0, 4, 0], [120, 2, 120], { color: '#3a0ca3', material: 'neon', tags: ['kill'] });
		for (const [x, z, w, d] of [[0, -32, 64, 1], [0, 32, 64, 1], [-32, 0, 1, 64], [32, 0, 1, 64]])
			b.part('Arena Wall', [x, 30, z], [w, 56, d], { color: '#ffffff', material: 'glass', transparency: 0.85 });

		b.script('Rounds', SAVED_STAT + `
local tiles = world.withTag("tile")
local homes = {}
for _, t in ipairs(tiles) do homes[t.id] = { color = t.color } end

local inRound = {}
local roundOn = false

for _, p in ipairs(world.withTag("kill")) do
  p:onTouch(function(player) if player.alive then player:kill() end end)
end

-- A tile you step on shakes for a moment, then falls.
local falling = {}
local function drop(tile)
  if falling[tile.id] or not roundOn then return end
  falling[tile.id] = true
  tile.color = "#ff8800"
  delay(0.6, function()
    tile.transparency = 1
    tile.canCollide = false
  end)
end
for _, t in ipairs(tiles) do
  t:onTouch(function(player) if inRound[player.id] then drop(t) end end)
end

local function resetTiles()
  falling = {}
  for _, t in ipairs(tiles) do
    t.color = homes[t.id].color
    t.transparency = 0
    t.canCollide = true
  end
end

local function alive()
  local list = {}
  for _, player in ipairs(players.all()) do
    if inRound[player.id] and player.alive then table.insert(list, player) end
  end
  return list
end

game.onPlayerJoin(function(player)
  loadSaved(player, "Wins", "wins")
  player:onDied(function() inRound[player.id] = nil end)
  if roundOn then player:message("A round is on. You play in the next one!", 4) end
end)
game.onPlayerLeave(function(player) inRound[player.id] = nil end)

while true do
  resetTiles()
  while players.count() == 0 do wait(1) end
  for n = 10, 1, -1 do
    if n == 10 or n <= 3 then chat.system("Next round in " .. n .. "...") end
    wait(1)
  end
  local list = players.all()
  if #list > 0 then
    roundOn = true
    local playing = 0
    for _, player in ipairs(list) do
      if player.alive then
        inRound[player.id] = true
        playing = playing + 1
        player.position = vec(math.random(-24, 24), 43, math.random(-24, 24))
        player:message("Keep moving! The floor is falling!", 3)
      end
    end
    local started = time()
    -- the round: random tiles fall too, faster and faster
    while true do
      local left = alive()
      if (playing > 1 and #left <= 1) or #left == 0 or time() - started > 90 then break end
      if time() - started > 5 then
        for _ = 1, math.min(6, math.floor((time() - started) / 10) + 1) do
          drop(tiles[math.random(#tiles)])
        end
      end
      wait(0.5)
    end
    roundOn = false
    local left = alive()
    if playing > 1 and #left == 1 then
      chat.system(left[1].name .. " is the last one standing!")
      addSaved(left[1], "Wins", "wins", 1)
    elseif #left > 1 then
      -- time is up: everyone still standing wins
      local names = {}
      for _, player in ipairs(left) do
        table.insert(names, player.name)
        addSaved(player, "Wins", "wins", 1)
      end
      chat.system("Time is up! Winners: " .. table.concat(names, ", "))
    elseif playing == 1 then
      chat.system("You lasted " .. math.floor(time() - started) .. " seconds!")
    else
      chat.system("Nobody survived!")
    end
    for _, player in ipairs(players.all()) do
      if inRound[player.id] and player.alive then player:respawn() end
    end
    inRound = {}
    wait(3)
  end
end
`);
	});

// ---------------------------------------------------------------- Disaster Island

game('disaster-island', 'Disaster Island', 'Meteors, floods and acid rain hit a little island. Hide, climb and survive to earn points!',
	{ skyColor: '#90caf9', fogEnd: 1000 },
	(b) => {
		b.part('Ocean', [0, -3, 0], [600, 2, 600], { color: '#1d6fa5', material: 'glass', transparency: 0.1 });
		b.part('Island', [0, -1, 0], [140, 2, 140], { color: '#4f9d4a', material: 'grass' });
		b.part('Beach', [0, -1.2, 0], [156, 2, 156], { color: '#e9d8a6', material: 'sand' });
		b.part('Lobby', [0, 79.5, -160], [36, 1, 36], { color: '#adb5bd', material: 'smooth' });
		b.part('SpawnLocation', [0, 80.5, -160], [10, 1, 10], { kind: 'spawn', color: '#f8f9fa', material: 'smooth' });
		for (const [x, z, w, d] of [[0, -178, 36, 1], [0, -142, 36, 1], [-18, -160, 1, 36], [18, -160, 1, 36]])
			b.part('Lobby Rail', [x, 82, z], [w, 4, d], { color: '#ffffff', material: 'glass', transparency: 0.6 });
		// houses
		const house = (x, z, color) => {
			b.part('House Floor', [x, 0.25, z], [16, 0.5, 14], { color: '#8b5e34', material: 'wood' });
			b.part('House Wall', [x, 5, z - 7], [16, 9, 1], { color });
			b.part('House Wall', [x - 8, 5, z], [1, 9, 14], { color });
			b.part('House Wall', [x + 8, 5, z], [1, 9, 14], { color });
			b.part('House Wall', [x - 5, 5, z + 7], [6, 9, 1], { color });
			b.part('House Wall', [x + 5, 5, z + 7], [6, 9, 1], { color });
			b.part('House Wall', [x, 8, z + 7], [4, 3, 1], { color });
			b.part('Roof', [x, 9.75, z], [18, 1.5, 16], { color: '#6d2e46', material: 'slate' });
		};
		house(-35, -25, '#f2cc8f');
		house(30, 20, '#81b29a');
		house(-30, 35, '#e07a5f');
		// a watch tower to climb (stairs around it)
		b.part('Tower', [35, 15, -35], [8, 30, 8], { color: '#6c757d', material: 'brick' });
		for (let i = 0; i < 14; i++) {
			const a = i * Math.PI / 2;
			const side = i % 4;
			const off = [[0, -6], [6, 0], [0, 6], [-6, 0]][side];
			b.part('Tower Step', [35 + off[0], 1 + i * 2.1, -35 + off[1]], side % 2 ? [4, 1, 8] : [8, 1, 4], { color: '#adb5bd', material: 'slate' });
			void a;
		}
		b.part('Tower Top', [35, 30.5, -35], [12, 1, 12], { color: '#adb5bd', material: 'slate' });
		// trees and rocks
		for (const [x, z] of [[-50, -50], [-10, 45], [50, -5], [5, -50], [-55, 5], [55, 50]]) {
			b.part('Trunk', [x, 4, z], [2, 8, 2], { color: '#7f5539', material: 'wood', shape: 'cylinder' });
			b.part('Leaves', [x, 9, z], [8, 7, 8], { color: '#2d6a4f', material: 'grass', shape: 'ball' });
		}
		b.part('Rock', [0, 1.5, 10], [10, 4, 8], { color: '#8d99ae', material: 'slate' });

		b.script('Disasters', SAVED_STAT + `
local LOBBY = vec(0, 84, -160)
local inRound = {}
local roundOn = false

game.onPlayerJoin(function(player)
  loadSaved(player, "Survived", "survived")
  player:onDied(function() inRound[player.id] = nil end)
end)
game.onPlayerLeave(function(player) inRound[player.id] = nil end)

local function hurtOnTouch(part, damage)
  part:onTouch(function(player)
    if not player.alive then return end
    if damage then player.health = player.health - damage else player:kill() end
  end)
end

-- Things that fall from the sky: moved down a step at a time, gone when they land.
local falling = {}
local function fallLoop()
  while roundOn or #falling > 0 do
    for i = #falling, 1, -1 do
      local f = falling[i]
      if f.part.exists then
        local pos = f.part.position - vec(0, f.speed * 0.1, 0)
        if pos.y < 0 then
          f.part:destroy()
          table.remove(falling, i)
        else
          f.part.position = pos
        end
      else
        table.remove(falling, i)
      end
    end
    wait(0.1)
  end
end

local disasters = {
  {
    name = "Meteor Shower",
    warning = "Meteors are coming! Get under a roof!",
    run = function(seconds)
      local ends = time() + seconds
      while time() < ends do
        if #falling < 10 then
          local size = math.random(3, 6)
          local meteor = world.create{
            name = "Meteor", shape = "ball", material = "neon", color = "#ff6d00", canCollide = false,
            size = vec(size, size, size), position = vec(math.random(-70, 70), 90, math.random(-70, 70)),
          }
          hurtOnTouch(meteor)
          table.insert(falling, { part = meteor, speed = 45 })
        end
        wait(0.4)
      end
    end,
  },
  {
    name = "Flood",
    warning = "The water is rising! Climb up high!",
    run = function(seconds)
      local water = world.create{
        name = "Flood", color = "#0077b6", material = "glass", transparency = 0.35, canCollide = false,
        size = vec(160, 2, 160), position = vec(0, -2, 0),
      }
      local start = time()
      while time() - start < seconds do
        local t = (time() - start) / seconds
        local level = t < 0.7 and (t / 0.7) * 24 or 24 - ((t - 0.7) / 0.3) * 26
        water.size = vec(160, level + 4, 160)
        water.position = vec(0, (level - 4) / 2, 0)
        -- under water: you lose health until you get out
        for _, player in ipairs(players.all()) do
          if player.alive and player.position.y < level - 1 then player.health = player.health - 5 end
        end
        wait(0.25)
      end
      water:destroy()
    end,
  },
  {
    name = "Acid Rain",
    warning = "Acid rain! Find a roof!",
    run = function(seconds)
      local ends = time() + seconds
      while time() < ends do
        for _ = 1, 3 do
          if #falling < 30 then
            local drop = world.create{
              name = "Acid", shape = "ball", material = "neon", color = "#9ef01a", canCollide = false,
              size = vec(0.8, 1.6, 0.8), position = vec(math.random(-70, 70), 60, math.random(-70, 70)),
            }
            hurtOnTouch(drop, 15)
            table.insert(falling, { part = drop, speed = 60 })
          end
        end
        wait(0.3)
      end
    end,
  },
}

while true do
  while players.count() == 0 do wait(1) end
  chat.system("Next disaster in 15 seconds. Head to the island!")
  for _, player in ipairs(players.all()) do
    if player.alive then player.position = vec(math.random(-40, 40), 3, math.random(-40, 40)) end
  end
  wait(12)
  local d = disasters[math.random(#disasters)]
  roundOn = true
  inRound = {}
  for _, player in ipairs(players.all()) do
    if player.alive then inRound[player.id] = true end
    player:message(d.name .. "! " .. d.warning, 4)
  end
  chat.system("Disaster: " .. d.name .. "!")
  spawn(fallLoop)
  d.run(35)
  roundOn = false
  wait(2)
  local names = {}
  for _, player in ipairs(players.all()) do
    if inRound[player.id] and player.alive then
      table.insert(names, player.name)
      addSaved(player, "Survived", "survived", 1)
    end
  end
  if #names > 0 then chat.system("Survivors: " .. table.concat(names, ", ")) else chat.system("Nobody survived the " .. d.name .. "!") end
  for _, player in ipairs(players.all()) do
    if player.alive then player.position = LOBBY else player:respawn() end
  end
  wait(5)
end
`);
	});

// ---------------------------------------------------------------- Coin Rush

game('coin-rush', 'Coin Rush', 'Run, jump and climb around the park to grab coins. Your coins are saved, so come back for more!',
	{ skyColor: '#bde0fe', fogEnd: 1400 },
	(b) => {
		b.part('Grass', [0, -0.5, 0], [300, 1, 300], { color: '#5a9e4b', material: 'grass' });
		b.part('SpawnLocation', [0, 0.5, 0], [10, 1, 10], { kind: 'spawn', color: '#ffd60a', material: 'smooth' });
		b.part('Path', [0, 0.05, 40], [8, 0.1, 70], { color: '#ddb892', material: 'sand' });
		b.part('Path', [40, 0.05, 0], [70, 0.1, 8], { color: '#ddb892', material: 'sand' });
		b.part('Pond', [-45, 0.05, -45], [36, 0.2, 30], { color: '#4cc9f0', material: 'glass' });
		// hills: stacked blocks
		for (const [x, z, s] of [[-60, 40, 30], [60, -55, 26], [70, 60, 20]]) {
			for (let k = 0; k < 4; k++)
				b.part('Hill', [x, 1 + k * 2, z], [s - k * 6, 2, s - k * 6], { color: k % 2 ? '#6aa84f' : '#5a9e4b', material: 'grass' });
		}
		// trees
		for (const [x, z] of [[-20, 20], [25, 30], [-30, -10], [15, -40], [45, 25], [-70, -5], [80, 10], [-15, 70], [30, -80]]) {
			b.part('Trunk', [x, 4, z], [2, 8, 2], { color: '#7f5539', material: 'wood', shape: 'cylinder' });
			b.part('Leaves', [x, 9.5, z], [9, 8, 9], { color: '#38a3a5', material: 'grass', shape: 'ball' });
		}
		// a tall tower with a big coin on top (climb the stepping blocks around it)
		b.part('Tower', [0, 20, -70], [10, 40, 10], { color: '#9d0208', material: 'brick' });
		for (let i = 0; i < 18; i++) {
			const off = [[0, -8], [8, 0], [0, 8], [-8, 0]][i % 4];
			b.part('Tower Block', [off[0], 1.5 + i * 2.2, -70 + off[1]], [5, 1, 5], { color: '#faa307', material: 'wood' });
		}
		b.part('Tower Top', [0, 40.5, -70], [12, 1, 12], { color: '#e85d04', material: 'slate' });
		// coins: their spots
		const spots = [];
		for (let i = 0; i < 24; i++) {
			const a = (i / 24) * Math.PI * 2;
			const r = 18 + (i % 3) * 20;
			spots.push([Math.cos(a) * r, 2, Math.sin(a) * r]);
		}
		for (const [x, z, s] of [[-60, 40, 30], [60, -55, 26], [70, 60, 20]]) spots.push([x, 2 + 4 * 2 + 1, z]);
		spots.forEach(([x, y, z]) => b.part('Coin', [x, y, z], [2, 2, 0.4], { color: '#ffd60a', material: 'metal', shape: 'cylinder', rotation: [90, 0, 0], canCollide: false, tags: ['coin'] }));
		b.part('Big Coin', [0, 44, -70], [5, 5, 1], { id: 'bigcoin', color: '#ffb703', material: 'neon', shape: 'cylinder', rotation: [90, 0, 0], canCollide: false });

		b.script('Coins', SAVED_STAT + `
game.onPlayerJoin(function(player)
  loadSaved(player, "Coins", "coins")
  player:message("Grab the coins! The big one is on top of the tower.", 4)
end)

local function coin(part, value, respawnAfter)
  local taken = false
  part:onTouch(function(player)
    if taken or not player.alive then return end
    taken = true
    part.transparency = 1
    addSaved(player, "Coins", "coins", value)
    if value > 1 then chat.system(player.name .. " grabbed the big coin! +" .. value) end
    delay(respawnAfter, function()
      part.transparency = 0
      taken = false
    end)
  end)
end

for _, part in ipairs(world.withTag("coin")) do coin(part, 1, 10) end
coin(world.get("bigcoin"), 25, 60)

-- coins turn slowly
local all = world.withTag("coin")
table.insert(all, world.get("bigcoin"))
local turn = 0
while true do
  turn = (turn + 30) % 360
  for _, part in ipairs(all) do part.rotation = vec(90, turn, 0) end
  wait(0.25)
end
`);
	});

// ---------------------------------------------------------------- Retro Town

game('retro-town', 'Retro Town', 'A little town to hang out in: shops, a park with a fountain and rooftops to explore. Try the launch pads!',
	{ skyColor: '#a8dadc', fogEnd: 1500 },
	(b) => {
		b.part('Ground', [0, -0.5, 0], [400, 1, 400], { color: '#6a994e', material: 'grass' });
		b.part('Road', [0, 0.05, 0], [16, 0.1, 300], { color: '#3d405b', material: 'slate' });
		b.part('Road', [0, 0.06, 0], [300, 0.1, 16], { color: '#3d405b', material: 'slate' });
		for (let i = -140; i <= 140; i += 20) {
			if (Math.abs(i) < 12) continue;
			b.part('Road Line', [0, 0.12, i], [0.6, 0.05, 8], { color: '#f2e8cf', material: 'smooth', canCollide: false });
			b.part('Road Line', [i, 0.12, 0], [8, 0.05, 0.6], { color: '#f2e8cf', material: 'smooth', canCollide: false });
		}
		for (const s of [-1, 1]) {
			b.part('Sidewalk', [s * 11, 0.25, 0], [6, 0.5, 300], { color: '#b8b8b8', material: 'smooth' });
			b.part('Sidewalk', [0, 0.26, s * 11], [300, 0.5, 6], { color: '#b8b8b8', material: 'smooth' });
		}
		b.part('SpawnLocation', [30, 0.5, 30], [10, 1, 10], { kind: 'spawn', color: '#f4a261', material: 'smooth' });
		// shops: a box with a door gap, a sign and a flat roof you can stand on
		const shop = (x, z, w, d, h, color, sign, signColor, facing) => {
			const f = facing; // +1: door faces +z, -1: faces -z
			b.part('Shop Wall', [x, h / 2, z - f * d / 2], [w, h, 1], { color });
			b.part('Shop Wall', [x - w / 2, h / 2, z], [1, h, d], { color });
			b.part('Shop Wall', [x + w / 2, h / 2, z], [1, h, d], { color });
			b.part('Shop Wall', [x - (w / 4 + 1.5), h / 2, z + f * d / 2], [w / 2 - 3, h, 1], { color });
			b.part('Shop Wall', [x + (w / 4 + 1.5), h / 2, z + f * d / 2], [w / 2 - 3, h, 1], { color });
			b.part('Shop Wall', [x, (h + 8) / 2, z + f * d / 2], [6, h - 8, 1], { color });
			b.part('Shop Window', [x - w / 4 - 1.5, 5, z + f * (d / 2 + 0.05)], [w / 2 - 6, 4, 0.2], { color: '#bde0fe', material: 'glass', canCollide: false });
			b.part('Shop Floor', [x, 0.3, z], [w, 0.6, d], { color: '#e9edc9', material: 'wood' });
			b.part('Roof', [x, h + 0.5, z], [w + 2, 1, d + 2], { color: '#495057', material: 'slate' });
			b.part(sign, [x, h + 3, z + f * (d / 2)], [w * 0.7, 3, 0.6], { color: signColor, material: 'neon', canCollide: false });
			b.part('Counter', [x, 1.8, z - f * d / 4], [w * 0.6, 3, 2], { color: '#bc6c25', material: 'wood' });
			b.part('Launch Pad', [x + w / 2 + 3, 0.6, z + f * (d / 2 + 3)], [4, 0.2, 4], {
				color: '#00f5d4', material: 'neon', canCollide: false, tags: ['launch'],
			});
			return [x, h + 2, z];
		};
		const roofs = [
			shop(-40, 30, 30, 22, 14, '#e76f51', 'Pizza Place', '#ffbe0b', -1),
			shop(40, -32, 28, 20, 12, '#457b9d', 'Toy Shop', '#ff006e', 1),
			shop(-40, -32, 26, 20, 18, '#9c6644', 'Cafe', '#8338ec', 1),
			shop(42, 60, 26, 20, 12, '#2a9d8f', 'Arcade', '#3a86ff', -1),
		];
		// the park: fountain, benches, trees, lamps
		b.part('Park', [-45, 0.1, 85], [60, 0.2, 50], { color: '#80b918', material: 'grass' });
		b.part('Fountain Base', [-45, 0.75, 85], [16, 1.5, 16], { color: '#adb5bd', material: 'slate', shape: 'cylinder' });
		b.part('Fountain Water', [-45, 1.5, 85], [14, 0.4, 14], { color: '#4cc9f0', material: 'glass', shape: 'cylinder', canCollide: false });
		b.part('Fountain Pillar', [-45, 3.5, 85], [2, 4, 2], { color: '#adb5bd', material: 'slate', shape: 'cylinder' });
		b.part('Fountain Top', [-45, 6, 85], [5, 1, 5], { color: '#4cc9f0', material: 'glass', shape: 'cylinder' });
		for (const [x, z] of [[-60, 75], [-30, 75], [-60, 95], [-30, 95]]) {
			b.part('Bench Seat', [x, 1.4, z], [6, 0.4, 2], { color: '#8b5e34', material: 'wood' });
			b.part('Bench Back', [x, 2.3, z + (z < 85 ? -1 : 1)], [6, 1.6, 0.3], { color: '#8b5e34', material: 'wood' });
			b.part('Bench Leg', [x, 0.6, z], [5.4, 1.2, 1.6], { color: '#343a40', material: 'metal' });
		}
		for (const [x, z] of [[-70, 65], [-20, 65], [-70, 105], [-20, 105], [70, -80], [-75, -75], [80, 25]]) {
			b.part('Trunk', [x, 4, z], [2, 8, 2], { color: '#7f5539', material: 'wood', shape: 'cylinder' });
			b.part('Leaves', [x, 9.5, z], [9, 8, 9], { color: '#2d6a4f', material: 'grass', shape: 'ball' });
		}
		for (let i = -120; i <= 120; i += 40) {
			for (const s of [-1, 1]) {
				b.part('Lamp Post', [s * 13.5, 5, i + 6], [0.6, 10, 0.6], { color: '#343a40', material: 'metal', shape: 'cylinder' });
				b.part('Lamp', [s * 13.5, 10.3, i + 6], [1.4, 1.4, 1.4], { color: '#fff3b0', material: 'neon', shape: 'ball', canCollide: false });
			}
		}
		// cars parked on the road
		for (const [x, z, c] of [[-5, -60, '#e63946'], [5, 70, '#ffb703'], [60, -5, '#219ebc']]) {
			const along = Math.abs(x) < 10;
			b.part('Car', [x, 1.4, z], along ? [5, 2, 9] : [9, 2, 5], { color: c, material: 'metal' });
			b.part('Car Top', [x, 3.1, z], along ? [4.4, 1.6, 5] : [5, 1.6, 4.4], { color: '#caf0f8', material: 'glass' });
			for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
				const wx = along ? dx * 2.6 : dx * 3.2;
				const wz = along ? dz * 3.2 : dz * 2.6;
				b.part('Wheel', [x + wx, 0.8, z + wz], along ? [0.6, 1.6, 1.6] : [1.6, 1.6, 0.6], {
					color: '#212529', shape: 'cylinder', rotation: along ? [0, 0, 90] : [90, 0, 0],
				});
			}
		}
		b.script('Town', `
-- Each shop's launch pad throws you onto its roof.
local roofs = ${JSON.stringify(roofs).replace(/\[/g, '{').replace(/\]/g, '}')}
local pads = world.withTag("launch")
for i, pad in ipairs(pads) do
  local roof = roofs[i]
  pad:onTouch(function(player)
    if not player.alive then return end
    player.position = vec(roof[1], roof[2], roof[3])
    player:message("Wheee! Jump off when you are done.", 2)
  end)
end

game.onPlayerJoin(function(player)
  chat.system("Welcome to Retro Town, " .. player.name .. "!")
end)

-- the fountain bobs up and down
local top = world.find("Fountain Top")
local home = top.position
while true do
  top.position = home + vec(0, math.sin(time() * 2) * 0.6, 0)
  wait(0.2)
end
`);
	});

// ---------------------------------------------------------------- write

const list = [];
for (const g of GAMES) {
	const b = new Builder();
	g.build(b);
	const doc = { format: 'rer-place', version: 1, name: g.name, settings: g.settings, parts: b.parts, scripts: b.scripts };
	const checked = placeLib.validatePlace(doc);
	if (!checked.ok) throw new Error(g.slug + ': ' + checked.errors.slice(0, 5).join('; '));
	fs.writeFileSync(path.join(OUT, g.slug + '.json'), JSON.stringify(doc));
	list.push({ file: g.slug, name: g.name, description: g.description });
	console.log(g.slug, b.parts.length, 'parts');
}
fs.writeFileSync(path.join(OUT, 'games.json'), JSON.stringify(list, null, 1) + '\n');
