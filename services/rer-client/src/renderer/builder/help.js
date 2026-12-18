// The builder's Help window: building controls and the scripting guide. Built from plain data with el(), so it can
// never inject markup.
import { el, modal } from '../ui.js';

const code = (s) => el('code', {}, s);
const pre = (s) => el('pre', {}, s);
const p = (...c) => el('p', {}, ...c);
const h2 = (s) => el('h2', {}, s);
const table = (rows) => el('table', {}, ...rows.map(([a, b]) => el('tr', {}, el('td', {}, a), el('td', {}, b))));

function buildingHelp() {
	return [
		h2('Moving around'),
		table([
			['Right mouse + drag', 'Look around'],
			['W A S D', 'Fly (click the 3D view first)'],
			['Q / E', 'Down / up'],
			['Shift', 'Fly faster'],
			['Mouse wheel', 'Move forward / back'],
			['F', 'Look at the selected part'],
		]),
		h2('Editing'),
		table([
			['Left click', 'Select a part'],
			['1 2 3 4', 'Select / Move / Rotate / Scale tool'],
			['Ctrl+D', 'Duplicate the selected part'],
			['Delete', 'Delete the selected part or script'],
			['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
			['Ctrl+S', 'Save to a file on this computer'],
			['F5', 'Play-test'],
		]),
		p('Snap sets the grid for moving and scaling (rotation snaps to 15 degrees). Turn it off for free movement.'),
		p('Spawn parts are where players appear. A place with no spawn starts players at (0, 5, 0).'),
		p('Can collide off means players walk through the part, but it still reports touches to scripts.'),
		p('Anchored is saved with the part for scripts to read; parts do not fall on their own yet.'),
		h2('Saving and publishing'),
		p('Save file keeps a .rerplace file on this computer. Publish uploads the place to the website as a new version: ',
			'open one of your places from the home screen (Your places > Edit) to publish back to it. ',
			'Players who join after you publish get the new version.'),
		p('Play-test runs the place on this computer with the same engine the game servers use, scripts included. ',
			'Only you can join it. Script output shows in the Output panel and in game with F9.'),
	];
}

function scriptingHelp() {
	return [
		h2('Scripts'),
		p('Scripts are Lua 5.3. They run on the game server, never on players\u2019 computers, so players cannot change them. ',
			'Every enabled script starts when the server starts. All scripts of a place share one Lua world, so a global set in one script ',
			'can be read by another.'),
		p('A script must not run for long without pausing: call ', code('wait()'), ' inside long loops. ',
			'A script that runs more than a tenth of a second without waiting is stopped. ',
			'Not available: files, ', code('require'), ', ', code('load'), ', ', code('debug'), ', and most of ', code('os'), '.'),
		pre(`-- a spinning platform
local platform = world.find("Spinner")
while true do
  local r = platform.rotation
  platform.rotation = vec(r.x, (r.y + 3) % 360, r.z)
  wait(0.05)
end`),
		h2('Basics'),
		table([
			['print(...) / warn(...)', 'Write to the Output panel (and F9 in game, for you only)'],
			['wait(seconds)', 'Pause this script. Returns after at least 1/30 s'],
			['spawn(fn, ...)', 'Run fn on its own, right away'],
			['delay(seconds, fn, ...)', 'Run fn on its own after a while'],
			['time()', 'Seconds since the server started'],
			['vec(x, y, z)', 'A 3D vector: + - * / work; v:length(), v:unit(), a:dot(b), a:cross(b), a:lerp(b, t), a:distance(b)'],
			['rgb(r, g, b)', 'A colour from 0-255 values, like "#ff8000"'],
			['typeof(v)', 'Like type(), but also "vec", "Part", "Player", "Stats"'],
		]),
		h2('world'),
		table([
			['world.find(name)', 'First part with this name, or nil'],
			['world.findAll(name)', 'List of parts with this name'],
			['world.get(id)', 'Part by id, or nil'],
			['world.withTag(tag)', 'List of parts with this tag'],
			['world.all()', 'Every part'],
			['world.create{ ... }', 'Make a part: world.create{ name = "Ball", shape = "ball", position = vec(0, 20, 0), size = vec(4, 4, 4), color = "#ff0000" }'],
		]),
		h2('Parts'),
		p('Read and set: ', code('name kind shape position size rotation color transparency material anchored canCollide tags'),
			'. Read only: ', code('id exists'), '. Rotation is in degrees.'),
		table([
			['part:destroy()', 'Remove the part'],
			['part:clone()', 'Copy it; returns the new part'],
			['part:hasTag(t) / addTag(t) / removeTag(t)', 'Tags are short words you choose'],
			['part:onTouch(function(player, part) end)', 'A player started touching the part. Returns a connection'],
		]),
		p('Shapes: ', code('block ball cylinder wedge'), '. Kinds: ', code('part spawn'),
			'. Materials: ', code('plastic smooth wood brick grass sand slate metal ice neon glass fabric'), '.'),
		h2('players'),
		table([
			['players.all()', 'Everyone in the game'],
			['players.get(id) / players.find(name)', 'One player, or nil'],
			['players.count()', 'How many players'],
		]),
		h2('A player'),
		p('Read: ', code('id name position health maxHealth walkSpeed jumpPower alive inGame'),
			'. Set: ', code('position health maxHealth walkSpeed jumpPower'), '.'),
		table([
			['player.stats.Coins = 10', 'Show a stat on the player list (up to 6, numbers or short text)'],
			['player:kill() / player:respawn()', ''],
			['player:message(text, seconds)', 'A big message on that player\u2019s screen'],
			['player:kick(reason)', 'Remove the player from this server'],
			['player:onChat(fn(text))', 'That player chatted'],
			['player:onDied(fn()) / player:onRespawn(fn())', ''],
		]),
		h2('game and chat'),
		table([
			['game.onPlayerJoin(fn(player))', 'Someone joined'],
			['game.onPlayerLeave(fn(player))', 'Someone left'],
			['game.getSetting(name) / game.setSetting(name, value)', 'gravity walkSpeed jumpPower maxHealth fallHeight skyColor ambientColor fogColor fogEnd'],
			['game.placeId', 'This place\u2019s id (text; "0" in a play-test)'],
			['chat.system(text)', 'A system line in everyone\u2019s chat (filtered like player chat)'],
			['chat.onMessage(fn(player, text))', 'Anyone chatted'],
		]),
		p('Every on... function returns a connection: ', code('conn:disconnect()'), ' stops it, ', code('conn:connected()'), ' tells if it still runs.'),
		h2('Saved data (store)'),
		p('Keeps values between servers and visits, per place. Keys are up to 100 letters, digits, spaces, _ . : or -. ',
			'Values are numbers, text, true/false or tables (up to 64 KB). These calls wait for the website, so they pause the script for a moment. ',
			'In a play-test the data lives only until the test ends.'),
		table([
			['store.get(key)', 'The saved value, or nil'],
			['store.set(key, value)', 'Save a value (nil clears it)'],
			['store.increment(key, by)', 'Add to a number and return the new value (safe when two servers do it at once)'],
		]),
		pre(`game.onPlayerJoin(function(player)
  local visits = store.increment("visits:" .. player.id, 1)
  player.stats.Visits = visits
  player:message("Welcome back! Visit number " .. visits, 3)
end)`),
	];
}

export function showHelp(tab = 'building') {
	const body = el('div', { class: 'help' });
	const tabs = el('div', { class: 'row' });
	const show = (which) => {
		body.replaceChildren(...(which === 'building' ? buildingHelp() : scriptingHelp()));
		for (const b of tabs.children) b.classList.toggle('active', b.dataset.tab === which);
	};
	tabs.append(
		el('button', { class: 'btn small', 'data-tab': 'building', onclick: () => show('building') }, 'Building'),
		el('button', { class: 'btn small', 'data-tab': 'scripting', onclick: () => show('scripting') }, 'Scripting'),
	);
	show(tab);
	const box = modal({ title: 'Help', body: el('div', {}, tabs, body), buttons: [{ label: 'Close', value: true }] });
	document.querySelector('.overlay:last-child .overlay-box')?.classList.add('wide');
	return box;
}
