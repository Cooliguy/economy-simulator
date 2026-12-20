<div align="center">

<img src="docs/images/logo.png" alt="Retro Economy: Redux" width="320">

# Retro Economy: Redux

**A community-run classic-style game website with its own game engine, game app and RE:R Studio.**

[![Download for Windows](https://img.shields.io/badge/Download-RE--R%20for%20Windows-00a2ff?style=for-the-badge&logo=windows)](https://github.com/Cooliguy/economy-simulator/releases/latest/download/RE-R-Setup.exe)
[![Latest release](https://img.shields.io/github/v/release/Cooliguy/economy-simulator?style=for-the-badge&label=Latest)](https://github.com/Cooliguy/economy-simulator/releases/latest)
[![Website](https://img.shields.io/badge/Play-rer.framebound.win-2fb34a?style=for-the-badge)](https://rer.framebound.win)

[Play](#-playing) · [Make games](#-making-games) · [Host a server](#-hosting) · [How it works](#-how-it-works) · [Full hosting guide](docs/HOSTING.md) · [Scripting reference](services/rer-engine/README.md)

<img src="docs/images/game.jpg" alt="Playing a game in the RE:R app" width="820">

</div>

---

## ✨ What is it?

Retro Economy: Redux (**RE:R**) is a classic-style game website with its own engine. It has:

- an avatar shop, trading, groups, forums and friends;
- an app for Windows where you play the games people make;
- a builder for making your own games, with Lua scripting.

Everything that runs the games was written for RE:R: the engine, the game server, the app and the builder. RE:R does not use or ship anything from Roblox.

| | |
| --- | --- |
| 🎮 **Play** | Press **Play** on a game page. The RE:R app opens and joins the game: chat, player list, stats and more. |
| 🧱 **Build** | Use parts, a move/rotate/scale gizmo, world settings, undo/redo and play-testing on your own PC. |
| 📜 **Script** | Lua 5.3 scripts run safely on the game server. They can use events, player stats, saved data and chat. |
| 🎟️ **Tix economy** | You earn Tix (T$) by playing. Rebux (R$) are rare and only handed out at events. |
| 🛡️ **Safe by default** | IP addresses are hashed, text is filtered, people review moderation reports, and bans can be appealed. |

## 🎮 Playing

1. **[Download RE-R-Setup.exe](https://github.com/Cooliguy/economy-simulator/releases/latest/download/RE-R-Setup.exe)** and install it.
   Windows may warn you, because the installer isn't code-signed. Choose *More info → Run anyway*.
2. Make an account on **[rer.framebound.win](https://rer.framebound.win)**.
3. Open any game and press **Play**. The app opens and puts you in the game.

The app keeps itself up to date: it checks for a new version every 30 minutes, downloads it in the background and installs it when you close the app (or press **Restart now** on its home page).

**Controls:**

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Move |
| `Space` | Jump |
| Right mouse + drag | Turn the camera |
| Mouse wheel | Zoom |
| `/` | Chat |
| `Esc` | Menu (reset character, leave) |
| `F9` | Script output (only for the game's creator) |

### 💰 The economy

- **Tix (T$)** is the everyday currency.
  - You earn 2 Tix a minute after your first 3 minutes on a live server, up to 120 a session and 600 a day.
  - You get 10 Tix for logging in each day.
  - Game creators get 1 Tix for each unique visitor per day.
- **Rebux (R$)** are rare. Nobody earns them automatically: staff hand them out at events.
- **Who can sell what:**
  - Anyone can make clothing and other items (UGC) and sell them for Tix.
  - Only the site owner and staff they trust can price items in Rebux or release **Limiteds**.

### 🎩 Accessories

Hats, hair and other accessories are 3D models (.glb from Blender), built around the RE:R character template. Staff make them in `/admin/` → **Create Item**; they show in the catalog, on avatar pictures and on characters in games, and can be sold for Tix or made Limited. Your own Roblox accessories and clothing can be brought over with **Copy My Roblox Item**. See [docs/HOSTING.md](docs/HOSTING.md#accessories-hats-and-the-like).

### 👕 Faces and clothing

Players make their own look with PNG pictures, on the website under **Develop**:

| Item | Picture | Where it goes |
|---|---|---|
| **Face** | square PNG, 32 to 1024 pixels, transparent background | the front of the head (skin colour shows through) |
| **Shirt** | 585 × 559 PNG on the [clothing template](services/website/public/img/clothing-template.png) | torso and arms |
| **Pants** | the same 585 × 559 template | torso and legs (shirts go over pants) |
| **T-Shirt** | any PNG or JPEG | the front of the torso, over the shirt |

- Every upload waits in the staff review queue. Only approved pictures are shown on the website or in games.
- Creators can sell their faces and clothing for Tix.
- In games, everyone appears in the face and clothes they wear on the website. Anyone without an uploaded face gets the classic smiley.
- In the app, **Character style** on the home page switches bodies between rounded and sharp edges.

## 🧱 Making games

<img src="docs/images/builder.jpg" alt="The RE:R builder" width="820">

1. On the website, go to **Develop → Create New Game** (up to 10 games each). It starts as a baseplate.
2. Open the RE:R app, sign in to the website, and press **Edit** on your place.
3. Build:
   - **Insert** blocks, balls, cylinders, wedges and spawns.
   - **Move, rotate and scale** them with the gizmo (keys `2`, `3` and `4`).
   - **Set colours and materials** in Properties.
   - **Fly around** with right-drag and `WASD`.
4. Press **▶ Play-test** to try the game on your own PC, scripts included.
5. Press **Publish**. Everyone who joins after that plays the new version.

You can also build offline and save `.rerplace` files.

### 📜 Scripting

<img src="docs/images/scripting.jpg" alt="Lua script editor" width="820">

Scripts are **Lua**. They run on the game server, so players can't change them.

```lua
-- Give everyone a coin counter that is saved between visits
game.onPlayerJoin(function(player)
  local coins = store.get("coins:" .. player.id) or 0
  player.stats.Coins = coins
  player:message("Welcome, " .. player.name .. "!", 3)
end)

-- Touch the gold part to collect a coin
local coin = world.find("Coin")
coin:onTouch(function(player)
  player.stats.Coins = store.increment("coins:" .. player.id, 1)
end)
```

The builder has a built-in guide (**Help → Scripting**). The full reference is in
**[services/rer-engine/README.md](services/rer-engine/README.md)**.

## 🖥️ Hosting

The quickest way is one file: **`app.js`**.

**Needs:** Node.js 18+, the .NET 8 SDK, PostgreSQL 13+ and Redis. Go is optional; it's only for item uploads.

```bash
git clone https://github.com/Cooliguy/economy-simulator.git
cd economy-simulator
node app.js setup      # asks a few questions, writes every config with fresh secrets, builds everything
node app.js start      # runs the website, game server and the rest; restarts anything that crashes
```

**On a hosting panel**, upload only [`app.js`](https://github.com/Cooliguy/economy-simulator/releases/latest/download/app.js) and set the start command to `node app.js`. On the first start, it:

- downloads the rest of the code;
- listens on port 34984 (`RER_PORT` changes it);
- sets itself up;
- shows a "starting up" page until the site is ready.

| Command | What it does |
| --- | --- |
| `node app.js` | Set up on the first run, then start |
| `node app.js start` | Start everything (`--no-games`, `--no-uploads`) |
| `node app.js status` | Show what's running |
| `node app.js owner-invite` | Make a sign-up link for the owner account |
| `node app.js set-owner <name>` | Make that account the site owner |
| `node app.js update` | Get the latest code now and rebuild |

**Updates are automatic.** While the site runs, `app.js` checks GitHub for new code every 10 minutes. When it finds some, it downloads it, installs and builds it while the site keeps running, then restarts on the new code (a few seconds of downtime). Set `RER_AUTO_UPDATE=0` to turn this off, or `RER_UPDATE_MINUTES` to change how often it checks.

> **For games**, players' apps connect through the website's own address (`wss://your-site/rer/v1/play/...`), so no extra ports need to be open, and it works behind Cloudflare. The games themselves run on local ports 53640–53649.

Everything else is in the **[full hosting guide](docs/HOSTING.md)**: manual setup, HTTPS, game servers, security settings and the app's download link.

## 🔧 How it works

```text
 Players' PCs                              Your server
┌──────────────┐   https (pages, login)   ┌──────────────────────────────┐
│  Browser     │ ───────────────────────▶ │  Website (ASP.NET + Next.js) │◀──▶ PostgreSQL, Redis
└──────────────┘                          │  /rer/v1 · /gs/v2 APIs       │
┌──────────────┐   rer-player:// link     └──────────────▲───────────────┘
│  RE:R app    │ ◀── from the Play button                │ place files, join checks,
│  (Electron)  │                                         │ chat filter, saved data
│              │   WebSocket, 20 ticks/s  ┌──────────────┴───────────────┐
│              │ ───────────────────────▶ │  Game server (Node.js)       │
└──────────────┘   via the website relay  │  one process per game + Lua  │
                                          └──────────────────────────────┘
```

| Folder | What's inside |
| --- | --- |
| `services/Roblox` | The website backend (ASP.NET Core, C#). The folder keeps its original name. |
| `services/website` | The website frontend (Next.js) |
| `services/rer-engine` | The shared game engine: place format, physics, network protocol, Lua scripting |
| `services/rer-game-server` | Starts and runs games, one process each |
| `services/rer-client` | The Windows app: play, build, play-test, publish |
| `services/api` | Database migrations (knex) |
| `services/admin` | The admin panel |
| `services/AssetValidationServiceV2` | Checks uploaded items (Go) |
| `app.js` | Sets up, runs and updates everything |

## 🧪 Development

```bash
# engine, game server and app tests
cd services/rer-engine && npm ci && npm test
cd ../rer-game-server && npm ci && npm test
cd ../rer-client && npm ci && npm test

# run the app from source (F12 opens dev tools)
cd services/rer-client && npm start

# website unit tests
cd services/Roblox && DOTNET_ROLL_FORWARD=Major dotnet test Roblox.UnitTest
```

GitHub Actions runs the tests on every change.

To publish a new release, open **Actions → RE:R game → Run workflow** and enter a tag such as `v1.0.1`. The release gets:

- the Windows installer;
- `app.js`;
- the source code.

## 📄 License

The original 2022 source release and its license are in [LICENSE.TXT](LICENSE.TXT).
RE:R is a fan project. It isn't affiliated with or endorsed by Roblox Corporation.
