# rer-engine

The RE:R game engine. It is shared by the game server (`services/rer-game-server`) and the game app
(`services/rer-client`), so both sides run the same physics and read places the same way. It is written for RE:R:
no Roblox code, file formats or assets are used, and `.rbxl` places do not load.

| File | What it does |
| --- | --- |
| `src/place.js` | The place format: checking, defaults and limits. It runs in the browser too. |
| `src/physics.js` | Box-shaped character movement against parts (blocks, balls, cylinders and wedges as oriented boxes), steps, slopes, and the movement check the server uses against speed hacks |
| `src/protocol.js` | The WebSocket messages between the app and a game server (JSON, 20 ticks a second) |
| `src/scripting.js` | Lua 5.3 scripting through fengari, a Lua VM written in JavaScript. It runs only on the server and is sandboxed |
| `src/game.js` | One running game: parts, players, health, stats, chat and scripts |
| `src/session.js` | Connects a `Game` to network connections: the tick loop, snapshots and rate limits |

Run the tests with `npm test`.

## Place format

A place is one JSON file, at most 8 MB:

```json
{
  "format": "rer-place",
  "version": 1,
  "name": "My place",
  "settings": { "gravity": 196.2, "walkSpeed": 16, "jumpPower": 50, "maxHealth": 100, "fallHeight": -250,
                "skyColor": "#8ec9f5", "ambientColor": "#8a8a8a", "fogColor": "#c5def2", "fogEnd": 1500 },
  "parts": [
    { "id": "baseplate", "name": "Baseplate", "kind": "part", "shape": "block",
      "position": [0, -0.5, 0], "size": [512, 1, 512], "rotation": [0, 0, 0],
      "color": "#5c8a4a", "transparency": 0, "material": "grass",
      "anchored": true, "canCollide": true, "tags": [] }
  ],
  "scripts": [
    { "id": "welcome", "name": "Welcome", "source": "print('hi')", "enabled": true }
  ]
}
```

Rules for a place:

- Distances are in studs, and Y points up.
- `position` is the centre of the part.
- `rotation` is in degrees, applied X, then Y, then Z.
- Every field except `format` and `version` has a default.

Each part field takes these values:

| Field | Values |
| --- | --- |
| `kind` | `part` or `spawn`. A spawn is where players appear. |
| `shape` | `block`, `ball`, `cylinder` or `wedge`. A wedge is full height at -Z and slopes down towards +Z. |
| `material` | `plastic`, `smooth`, `wood`, `brick`, `grass`, `sand`, `slate`, `metal`, `ice`, `neon`, `glass` or `fabric` |

The place has these limits:

- At most 10,000 parts and 200 scripts.
- Each script's source is at most 100 KB.
- Each part size is 0.05 to 2048 studs.
- Coordinates are within ±100,000.
- A part has at most 16 tags. Ids and tags are 1-64 characters from `A-Z a-z 0-9 _ -`.

`validatePlace(input)` never throws. It returns either `{ ok: true, place }` or `{ ok: false, errors }`.

The website runs the same checks before it saves a place. They are in C#, in
`Roblox.Services/Games/RerPlace.cs`.

## Scripting reference

Scripts are Lua 5.3. They run on the game server and never on players' computers. Every enabled script starts when
the server starts, and all scripts of a place share one Lua state.

The sandbox:

- Libraries available: base, `string`, `table`, `math`, `utf8`, `coroutine`, and `os.time` / `os.clock` /
  `os.difftime`.
- Not available: `io`, `debug`, `require`/`package`, `load`, `dofile`, `loadfile`, `collectgarbage`, and
  precompiled bytecode.
- A script that runs for more than 100 ms without calling `wait()` is stopped.
- `string.rep` results are capped at 1,000,000 characters.
- All scripts stop if the server process uses too much memory.

Library functions accept both `world.find(x)` and `world:find(x)`.

### Globals

| Call | Notes |
| --- | --- |
| `print(...)`, `warn(...)` | Output appears in the builder's Output panel and, in game, in F9. Only the place's creator sees it |
| `wait(s)` | Pause this script for at least 1/30 s |
| `spawn(fn, ...)`, `delay(s, fn, ...)` | Run a function on its own thread |
| `time()` | Seconds since the server started |
| `vec(x, y, z)` | 3D vector: `+ - * /`, `==`, `v:length()`, `v:unit()`, `a:dot(b)`, `a:cross(b)`, `a:lerp(b, t)`, `a:distance(b)` |
| `rgb(r, g, b)` | Colour string from 0-255 values |
| `typeof(v)` | Like `type`, plus `"vec"`, `"Part"`, `"Player"` and `"Stats"` |

### world

- `world.find(name)` and `world.get(id)` return one part, or nil.
- `world.findAll(name)`, `world.withTag(tag)` and `world.all()` return lists.
- `world.create{ props }` makes a part and returns it.

The `props` table takes any part field, and vectors can be `vec`s.

### Part

- Read and write: `name kind shape position size rotation color transparency material anchored canCollide tags`.
- Read only: `id`, `exists`.
- Methods: `destroy()`, `clone()`, `hasTag(t)`, `addTag(t)`, `removeTag(t)`.
- `onTouch(function(player, part) end)` fires when a player starts touching the part. It fires even when
  `canCollide` is false.

`anchored` is stored, but parts do not move by physics yet.

### players and Player

The `players` table has these functions:

- `players.all()` returns every player in the game.
- `players.get(id)` and `players.find(name)` return one player, or nil.
- `players.count()` returns the number of players.

A Player has these fields:

- Read: `id name position health maxHealth walkSpeed jumpPower alive inGame`.
- Write: `position health maxHealth walkSpeed jumpPower`.

`player.stats.<Name> = value` shows a stat on the player list:

- The value is a number or text up to 50 characters. `nil` removes the stat.
- A player shows at most 6 stats.

Player methods:

- `kill()`, `respawn()`.
- `message(text, seconds)` shows a banner on that player's screen.
- `kick(reason)`.
- `onChat(fn(text))`, `onDied(fn())`, `onRespawn(fn())`.

### game, chat, store

| Call | Notes |
| --- | --- |
| `game.onPlayerJoin(fn(player))`, `game.onPlayerLeave(fn(player))` | |
| `game.getSetting(k)`, `game.setSetting(k, v)` | Any key of `settings` |
| `game.placeId` | Text; `"0"` in an offline play-test |
| `chat.system(text)` | System chat line. The website's text filter checks it |
| `chat.onMessage(fn(player, text))` | |
| `store.get(key)`, `store.set(key, value)`, `store.increment(key, by)` | Saved data for each place, kept by the website |

Store rules:

- Keys are 1-100 characters from letters, digits, space and `_ . : -`.
- A value is at most 64 KB as JSON.
- `increment` is atomic.
- Each server can make at most 600 calls a minute.

Every `on...` function returns a connection with `disconnect()` and `connected()`.

## Using the engine (for the game server and the app)

```js
const { place, Game, Session } = require('rer-engine');
const game = new Game(place.parsePlace(json), { placeId, store /* { get, set, increment } returning promises */ });
const session = new Session(game, { filterChat, filterSystem, onSuspicious, onLog });
session.start();
const handle = session.join({ send(obj) {}, close() {} }, { id, name, appearance, isCreator });
session.receive(handle, parsedClientMessage); // from protocol.parseClientMessage(rawFrame)
session.leave(handle);
```
