# Hosting Retro Economy: Redux

[← Back to the README](../README.md)

- [What you need](#what-you-need)
- [The easy way: app.js](#the-easy-way-appjs)
- [On a hosting panel](#on-a-hosting-panel)
- [First account and staff](#first-account-and-staff)
- [Games](#games)
- [HTTPS and Cloudflare](#https-and-cloudflare)
- [Settings worth knowing](#settings-worth-knowing)
- [Security and privacy](#security-and-privacy)
- [Manual setup](#manual-setup)
- [Troubleshooting](#troubleshooting)

## What you need

| | Version | Used for |
| --- | --- | --- |
| Node.js | 18 or newer (22 LTS is best; 25+ works through a fix in app.js) | frontend, game server, migrations, `app.js` |
| .NET SDK | 8 (6+ works) | the website backend |
| PostgreSQL | 13 or newer | the database |
| Redis | any recent | sessions, rate limits, caches |
| Go | optional | item and clothing uploads |
| git | optional | updates in a git checkout (otherwise `app.js` downloads the code itself) |

The site runs on Linux, or on Windows with WSL for Redis. A small VPS works: 2 CPU cores and 4 GB of RAM is plenty to start.

## The easy way: app.js

```bash
git clone https://github.com/Cooliguy/economy-simulator.git
cd economy-simulator
node app.js setup
node app.js start
```

`setup` asks a few questions and does everything else:

- **It asks for:**
  - the public URL;
  - the port;
  - the database login;
  - whether to run game servers;
  - the address players connect to for games.
- **Then it:**
  - writes every config file with matching random secrets;
  - creates the database and runs the migrations;
  - installs packages and builds everything.

You can re-run it safely.

`start` runs the website, frontend, upload service and game server, and restarts anything that crashes. Logs go to
`logs/<service>.log`. Press Ctrl+C to stop everything.

| Command | What it does |
| --- | --- |
| `node app.js` | Set up on the first run, then start |
| `node app.js setup` | Setup (add `--yes` to use defaults and environment variables, with no questions) |
| `node app.js start` | Start everything (`--no-games`, `--no-uploads`, `--no-migrate`) |
| `node app.js status` | Show which parts answer |
| `node app.js owner-invite` | Print a one-time sign-up link for the owner |
| `node app.js set-owner <username>` | Make that account the owner, then restart |
| `node app.js update` | Get the newest code now, then install and build again (restart afterwards) |
| `node app.js build` / `migrate` | Just that step |

### Automatic updates

`node app.js` and `node app.js start` keep the site up to date by themselves:

1. Every 10 minutes, `app.js` asks GitHub for the newest commit on its branch (`RER_REPO`, `RER_BRANCH`).
2. If the code here is older, it gets the new code:
   - in a git checkout, with `git merge --ff-only` (skipped if you have local changes or are on another branch);
   - otherwise, it downloads that commit and copies it over the folder. Your config files, `storage/` and `logs/` are kept, because they aren't part of the code.
3. It installs packages where the package lists changed, then builds. The site keeps running meanwhile (on Windows, it stops first, because Windows locks running files).
4. It stops the services and starts them again on the new code. New database migrations run on that start, and a new `app.js` is used too.

If a check or build fails, the site keeps running and `app.js` tries again at the next check. To control it:

| Setting | Effect |
| --- | --- |
| `RER_AUTO_UPDATE=0` or `--no-auto-update` | No automatic updates (`node app.js update` still works) |
| `RER_UPDATE_MINUTES=30` | Check every 30 minutes instead of 10 |

The game app updates itself too, from this repository's [releases](https://github.com/Cooliguy/economy-simulator/releases): it downloads a new version in the background and installs it when the player closes it. A new app version reaches players once a release is published (Actions → RE:R game → Run workflow, with a tag like `v1.0.2`).

For setup with no questions, `app.js` reads these environment variables:

- the database: `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`;
- `RER_PUBLIC_URL` (default `https://rer.framebound.win`);
- `RER_REDIS`;
- `RER_GAME_HOST`.

## On a hosting panel

Some hosts only let you upload files and set a start command, such as Pterodactyl panels. On those:

1. Upload **`app.js`** on its own. It's attached to every [release](https://github.com/Cooliguy/economy-simulator/releases/latest).
2. Set the start command to `node app.js`.
3. Start the server.

On the first start, `app.js` does this:

1. Downloads the rest of the code from GitHub. Set `RER_REPO` or `RER_BRANCH` to change where from.
2. Listens on port **34984** on all network interfaces. Set `RER_PORT` to choose another port, or `RER_PORT=panel` to use the port the panel gives (`PORT` or `SERVER_PORT`).
3. Sets itself up with no questions, then starts the site.

While it sets up, a "starting up" page answers on that port. If something is missing, such as PostgreSQL, the page says what. The console says how to fix it. app.js tries again by itself after 1, 2, 5 and then every 10 minutes, so there is no need to restart it once the problem is fixed.

If app.js stops unexpectedly (for example the system stops a build that ran out of memory), it starts again after a pause and shows the page meanwhile. Building needs about 3 GB of memory. Set `RER_RESTART_ON_CRASH=0` to turn this off.

If the site shows Cloudflare's "Web server is down" (error 521), nothing answers on port 34984: check that app.js is running, that the console says `Website port: 34984`, and that the domain points at that port.

> ⚠️ **Check two things before you pick a panel host:**
> - It must have .NET 8, PostgreSQL and Redis. Many game-server panels don't.
> - Games need no extra ports: players' apps connect through the website's own address (port 443 behind Cloudflare).

## First account and staff

Sign-ups need an invite. If a stranger signed up first, they could take over the site, so the first account works like this:

1. With the site running, run `node app.js owner-invite` and open the link it prints.
2. Sign up, then run `node app.js set-owner <your username>` and restart.
3. Open `/admin/` on your site for the admin panel.

**What the owner can do:**

- The owner has every staff permission.
- Only the owner and staff given `MakeItemLimited` or `SetRobuxPrice` can release **Limiteds** or price items in **Rebux**.
- Staff award Rebux for events from **Admin → Grant Event Rebux**. Every grant is logged.

## Games

| Part | Where | Notes |
| --- | --- | --- |
| Game server manager | `127.0.0.1:3189` | Keep it local. The website starts games through it. |
| Running games | TCP **53640–53649** (local) | One process per game. Players' apps reach them through the website at `wss://(site)/rer/v1/play/(port)`, so these ports stay closed. Set `"Rer": { "GameConnection": "direct" }` in appsettings.json to have apps connect to them straight instead (then open them). |
| Game app | players' PCs | Installer from the [latest release](https://github.com/Cooliguy/economy-simulator/releases/latest) |
| Browser player | `/rer-play/play.html?placeId=…` | Phones, tablets (iPhone, iPad, Android) and PCs without the app play here, with touch controls on touch screens. `app.js build` builds it from `services/rer-web-player` into the frontend's public folder. Needs the relay (the default connection), not `"direct"`. |

**How a game runs:**

1. **Join:** the player presses **Play**. The website creates a one-time ticket and opens the RE:R desktop app with a join link (`rbxrer://` today; `rer-player://` once `Rer:AppProtocol` is set, see below).
2. **Server:** the app asks the website for a server, and the manager starts the game if none is running.
3. **Connect:** the app joins over a WebSocket. The game server checks the ticket with the website, then loads the place.
4. **Shut down:** a game with no players closes after 2 minutes.

**Phones and tablets:** on a touch screen the **Play** button opens the browser player instead of the app. Computers get a blue **Play in browser** button under it too. Touch controls: a stick for the left thumb, a **Jump** button, one finger to turn the camera, two fingers to zoom.

**Antivirus blocks the app:** the installer isn't code signed, so Windows and some antivirus programs warn about it or block it. Players don't need it: **Play in browser** is the same game with nothing to install. Don't ask players to turn their antivirus off. The lasting fix is a code signing certificate for the installer, and reporting the false alarm to the antivirus maker.

**The game is slow:** the bar at the top of the game shows the ping and the frames per second. A low fps is the player's device: the game lowers its own graphics when it stays slow, and Menu > Settings can turn shadows and studs off. A high ping is the connection or the server.

**The download link:** the website's **Download the app** link is `Rer:ClientDownloadUrl` in `appsettings.json`. By default it points at the newest installer:
`https://github.com/Cooliguy/economy-simulator/releases/latest/download/RE-R-Setup.exe`.

**Players' games:** each player can make up to 10 games from **Develop → Create New Game**. Staff can make more from the admin panel (**Create game**). Players edit their games in the app and press **Publish** to upload them.

**More than one game machine:** run `services/rer-game-server` on each one and list them all in `services/Roblox/Roblox.Website/game-servers.json`:

```json
[ { "ip": "10.0.0.5:3189", "domain": "games2.example.com", "maxServerCount": 10 } ]
```

## HTTPS and Cloudflare

- Put HTTPS in front of the website with Cloudflare, Caddy or nginx.
- If the proxy runs on the same machine, choose listen address `127.0.0.1` in setup.
- **Cloudflare's proxy (orange cloud) does not carry game ports.** Point a second name, such as `games.example.com`, at the server with the **grey cloud (DNS only)**, and use it as the game host in setup.
- Players' apps connect to games with plain `ws://` by default. That works even when the website uses HTTPS. To encrypt game traffic as well:
  1. Put the game ports behind a TLS proxy.
  2. Set `"Rer": { "GameSocketScheme": "wss" }`.
- Set `Privacy:TrustCloudflareHeaders` to `true` **only** if the site can't be reached any way except through Cloudflare.

## Settings worth knowing

All of these are in `services/Roblox/Roblox.Website/appsettings.json`. That file holds secrets, so never commit it.

| Setting | What it does |
| --- | --- |
| `BaseUrl` | The site's public address |
| `OwnerUserId` | The owner account (set by `app.js set-owner`) |
| `Economy:*` | Tix rewards: per minute played, session and daily caps, login bonus, creator visit rewards |
| `Rer:ClientDownloadUrl` | Where "Download the app" points |
| `Rer:GameSocketScheme` | `ws` or `wss` for game connections |
| `Rer:AppProtocol` | The link the Play button opens: `rbxrer` (default) or `rer-player`. The app registers `rer-player` from v1.0.2 on, so switch only once players have that version |
| `Privacy:IpHashKey` | Key for hashing IP addresses. Keep it secret, and never change it after launch |

The text filter's word lists are in `services/Roblox/Roblox.Libraries/Json/text-filter.json`.

**Code names:** the code still uses the old names in places. Rebux are `robux` (`balance_robux`, `CurrencyType.Robux`, `SetRobuxPrice`), and Tix are `tickets`. Only what players and staff see was renamed.

## Security and privacy

**Data:**

- **IP addresses are never stored.**
  - Every IP becomes `HMAC-SHA256(Privacy:IpHashKey, IP + context)` before it reaches Redis, the database, metrics or the admin panel.
  - IPv6 addresses are cut to their /64 first.
  - Changing the key resets IP-based rate limits.

**Secrets:**

- Shared secrets are compared in constant time, and the site fails closed when one is empty. They include `Authorization`, `GameServerAuthorization`, `AssetValidation:Authorization`, `Jwt:Sessions` and `Secrets:*`.
- **If you ever ran the original source, rotate your secrets.** Its hard-coded secrets are public and now rejected at startup.
- Never commit `appsettings.json`, `game-servers.json`, `app.config.json` or any `config.json`. Git already ignores them.

**Games:**

- Game scripts run in a sandbox on the server:
  - no file, network or OS access;
  - a time limit on each run;
  - memory caps.
- The app only talks to `/rer/v1/` on the websites you add. A new website has to be confirmed before you join a game on it.
- Swagger (`/swagger`) is only on in Debug builds.

## Manual setup

If you don't want to use `app.js`:

1. **Database:** create a PostgreSQL user and database. Put the connection in `services/api/config.json`:
   ```json
   { "knex": { "client": "pg", "connection": { "host": "127.0.0.1", "user": "postgres", "password": "postgres", "database": "rer" } } }
   ```
   Then run `npm i` and `npx knex migrate:latest` in `services/api`.
2. **Website config:** in `services/Roblox/Roblox.Website`, copy `appsettings.example.json` to `appsettings.json`, and `game-servers.example.json` to `game-servers.json`. Fill in the database, Redis and `Directories` settings.
   Replace every `CHANGE_ME` with a fresh random secret, for example from `openssl rand -base64 48`. The site refuses to start with missing, short or placeholder secrets.
3. **Website:** run `DOTNET_ROLL_FORWARD=Major dotnet run` in that folder. The site is at `http://localhost:5000/`.
4. **Frontend:** follow `services/website/docs/get-started.md`. Set the API format to `http://localhost:5000/apisite/{0}{1}`.
5. **Admin panel:** run `npm i`, then `npm run dev`, in `services/admin`.
6. **Uploads:** in `services/AssetValidationServiceV2`, run `AVS_AUTHORIZATION="<AssetValidation:Authorization>" go run main.go`.
   It listens on `127.0.0.1:4300`. Keep it local.
7. **Games:** in `services/rer-game-server`:
   1. Create `config.json` with `authorization` set to `GameServerAuthorization` and `website` set to the site's address.
   2. Run `npm i`, then `node src/manager.js`.
   3. List the server in `game-servers.json`.
8. **Owner:** get your first account with an invite (see [First account and staff](#first-account-and-staff)) and put its id in `OwnerUserId`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| **"PostgreSQL / Redis is not reachable"** | Start them: `sudo service postgresql start`, `sudo service redis-server start` |
| **Play does nothing** | The app isn't installed. Use the "Download the app" link, or the installer from Releases |
| **"No game servers are available"** | The game server isn't running (`node app.js status`), or `game-servers.json` points at the wrong address |
| **The app can't connect to a game** | The game server isn't running (`node app.js status`). With `GameConnection` set to `direct`: ports 53640–53649 are closed, or the game host is behind Cloudflare's orange cloud |
| **The website is down but other things run** | Check `logs/website.log`. A secret is often missing or still says `CHANGE_ME` |
| **Games won't start ("Cannot start game server")** | The game server must reach the website on its current port. `node app.js start` sets this each time; look for `game server reaches the website at …` in the output |
| **A hat or accessory doesn't show** | Only RE:R models (.glb, see below) are drawn. Old Roblox hats and gear have no RE:R model. Gear can't be made yet |

## Changing an account's user id

`node app.js move-user <name or id> <new id>` gives an account another user id. The new id must be free. Stop the site first. Everything the account owns moves with it (items, places, money, friends, messages, groups, logs). Its sign-ins are deleted, so it signs in again. If it is the owner, the owner setting follows it.

On a hosting panel without a shell, set the variable `RER_MOVE_USERS` instead and restart, for example `RER_MOVE_USERS=Thepa1:3,JohnDih:2`. The moves run in order, before the site starts. Each one is done once. A move whose account does not exist yet waits for a later restart. So you can sign that account up and restart again.

## The owner on a panel

On every start, if no owner is set yet and an account named **Cooliguy** exists, app.js makes it the owner. To pick another account, set `RER_OWNER=<username>` and restart (this also replaces an earlier owner). `RER_OWNER=none` turns this off.

## Staff (admin and moderators)

The owner always has full access to `/admin/`. To give another account access:

- **In the browser (owner only):** open `/admin/`, find the user, open them, and under *Quick Config* press **Full Admin** or **Moderator**. Single permissions can be added or removed there too.
- **With a console:** `node app.js staff <name> admin` (everything except handing out permissions, which stays with the owner), `node app.js staff <name> mod` (moderation: bans, reports, appeals, item and text review), or `node app.js staff <name> none` to take access away. `node app.js staff <name>` shows what an account has. This works while the site runs; no restart.

## Accessories (hats and the like)

Accessories are 3D models you make yourself. Staff with *Create Item* make them in `/admin/` → **Create Item**:

1. Download the **accessory template** (linked on that page, or `/rer/v1/accessory-template.glb`) and open it in Blender. It is the RE:R character: one unit is one body unit, the feet stand at the middle, the character faces front.
2. Model the hat (hair, wings, …) where it should sit on the character. Give it colours, and at most one picture per material.
3. Delete the template character, then **File → Export → glTF 2.0** with *Format: glTF Binary (.glb)*. Leave compression (Draco) off.
4. On Create Item choose the type (Hat, Hair, Face, Neck, Shoulder, Front, Back or Waist accessory), upload the .glb, set a Tix price, and press **Create Asset**.

Limits: 20,000 triangles, 4 MB, pictures up to 1024 × 1024 (PNG or JPEG, inside the file), and it must stay near the character. The website draws the catalog picture and avatar pictures from the model, and the RE:R app puts it on the character in games (it moves with the body). **Update Item Model** uploads a new version of an accessory.

### Copying your own Roblox items

`/admin/` → **Copy My Roblox Item** brings items you made on Roblox over as RE:R items: accessories become RE:R 3D models (placed where Roblox's R6 character wears them), shirts, pants and t-shirts keep their picture. It only copies items made by the Roblox accounts the site owner sets at the top of that page:

1. **Roblox creators**: `user:123456` (the number in your roblox.com/users/…/profile link) and/or `group:456` for items made in a group. Only the owner can change this list.
2. **Open Cloud API key**: Roblox only gives item files to signed-in requests. Make a key at create.roblox.com → Open Cloud → API Keys on the account that made the items, with the *Legacy Assets* read permission, and paste it there. It is kept in the database and never shown again.
3. Paste the item's Roblox link, set a Tix price and press **Copy**. Staff need the *CreateAssetCopiedFromRoblox* permission to use the page.

Newer Roblox meshes can be Draco-compressed, which RE:R can't read; the page then says so. For those, insert the accessory in Roblox Studio, right-click → **Export Selection** (.obj), open it in Blender, export a .glb and use **Create Item**.

*Copy Asset* and *Copy Bundle* (the original pages, for any Roblox item) are in the menu too; they make Roblox-format files, which RE:R games can't show as accessories.

## Behind Cloudflare

The website believes Cloudflare's `cf-connecting-ip` header (the visitor's real address) for requests that come from Cloudflare's own addresses or from this machine (a Cloudflare Tunnel). Requests from anywhere else can't fake it. Pressing Play needs this: the game app must have the same address as the browser.
