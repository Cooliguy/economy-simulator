RETRO ECONOMY: REDUX (RE:R)
===========================
A community-focused 2016 revival with a gameplay-first economy:
* Tix (T$) are the everyday currency: earned by playing on live servers (2 Tix/min after 3 minutes, up to 120 per session
  and 600 per day), 10 daily login Tix, and 1 Tix per unique daily visitor for game creators. Tunable under "Economy"
  in appsettings.json.
* Rebux (R$) are rare: nobody earns them automatically. Staff award them for events from Admin > Grant Event Rebux
  (audit logged). Only the owner (OwnerUserId) and staff with "SetRobuxPrice"/"MakeItemLimited" can price items in
  Rebux or release Limiteds. Anyone can sell their own creations for Tix. The Rebux/Tix currency exchange is closed.
  Note: in code, the database and the API, Rebux are still called "robux" (e.g. balance_robux, CurrencyType.Robux,
  permission SetRobuxPrice) and Tix "tickets". Only the names players and staff see were changed.
* Moderation: a configurable text filter (Roblox.Libraries/Json/text-filter.json), a human review queue instead of
  automatic bans, and ban appeals.

This is the source code as of December 15, 2022. Some parts have been removed due to them being irrelevant to most people (e.g. a deployment program). Although it's easy to get the basics up and running, you will probably have to make many changes for it to be completely functional.

This requires Linux or Windows + WSL. It might also work on Mac, but I haven't tried.

Postgresql (13+) and redis are required. If you're on windows, you will need to install WSL, and then install redis with WSL.

HOSTING (the easy way): app.js
------------------------------
Install Node.js 18+, the .NET 8 SDK, PostgreSQL 13+, Redis and git (Go is needed for uploads), clone this
repository, then from its folder run:

  node app.js setup          asks a few questions, writes every config file with matching random secrets,
                             creates the database, runs migrations and builds everything (safe to re-run)
  node app.js start          runs the website, frontend, upload service and (if chosen) the game server,
                             restarts anything that crashes, logs to logs/<service>.log. Ctrl+C stops it all.
  node app.js owner-invite   prints a one-time sign-up link for the site owner. After they sign up:
  node app.js set-owner <username>   then restart. Until this is done nobody is owner, so a stranger who signs
                             up first can't take over the site.
  node app.js status         shows which parts are running
  node app.js update         pulls the latest code, then installs, migrates and builds again

On a hosting panel you can upload just app.js and set the start command to "node app.js": it downloads the rest
of the code, uses the port the panel gives (PORT / SERVER_PORT), sets itself up on the first start and shows a
"starting up" page meanwhile. The host still needs .NET 8, PostgreSQL and Redis, and games need TCP ports
53640-53649 open - many game-server panels only give one port, so check that first.

Put HTTPS in front of the site (Cloudflare, Caddy or nginx) before sharing it publicly, and choose listen address
127.0.0.1 during setup when that proxy runs on the same machine. The manual steps below do the same thing by hand.

GAMES (the RE:R engine)
-----------------------
RE:R games run on its own engine, written for this project. Nothing from Roblox is used: old .rbxl places will not
open. There are three parts:

* services/rer-engine        the shared engine: place format (JSON), physics, the network protocol and Lua 5.3
                             scripting (sandboxed, runs only on the game server). See services/rer-engine/README.md
                             for the place format and the full scripting reference.
* services/rer-game-server   the game server. A manager (127.0.0.1:3189) starts one process per running game on
                             TCP ports 53640-53649. "node app.js start" runs it when you answered "y" to games.
* services/rer-client        the RE:R app for Windows (Electron + three.js): players install it once, then the
                             Play button on the website opens it and joins the game. It also has the builder:
                             make places, write scripts, play-test offline and publish to the website.

For players to join from other computers:
  1. Open TCP ports 53640-53649 to the game host you entered in setup (firewall / router).
  2. Build the app installer: push to GitHub and download "RE-R-Setup" from the "RE:R game" workflow run
     (Actions tab), or on a Windows PC run: cd services/rer-engine && npm ci, then
     cd ../rer-client && npm ci && npm run dist:win (the installer is in services/rer-client/release).
  3. Put the installer somewhere public and set "Rer": { "ClientDownloadUrl": "<that link>" } in appsettings.json,
     so the website's "Download the app" link works.
  4. If the site uses HTTPS, browsers and the app expect secure game connections too: put the game ports behind a
     TLS proxy and set "Rer": { "GameSocketScheme": "wss" }. Plain "ws" is fine on a LAN or for testing.

Creating a game: Create > Games on the website makes a place with a starter baseplate. Open the app, add the website,
sign in, and press Edit on the place. Publish uploads a new version; servers started after that use it.

Developing the app: cd services/rer-client && npm install && npm start (F12 opens dev tools). Tests: npm test in
each of the three folders.

Note: services/game-server is the old Roblox (RCC) game server. RE:R does not use it any more; avatar and item
pictures are still drawn by the old render service, which needs an RCC image that is not included.

1. Create a PG user, DB, and create a file called "config.json" in services/api. Put this in it (replacing the DB, User, and Pass with your credentials):

{
    "knex": {
	"client": "pg",
        "connection": {
        "host": "127.0.0.1",
        "user": "postgres",
        "password": "postgres",
        "database": "db_name_here"
        }
    }
}

2. Install nodejs, go (lang), and dotnet 6. go into the services/api directory in a terminal, run "npm i", then run "npx knex migrate:latest".

3. Go into the services/Roblox/Roblox.Website folder and copy "appsettings.example.json" to "appsettings.json" and "game-servers.example.json" to "game-servers.json". Put in your DB info and any other configurable things. Also make sure to edit the "Directories" stuff so they point at the exact path of this checkout.
   Every value marked CHANGE_ME must be replaced with a fresh random secret, e.g. the output of: openssl rand -base64 48
   The site refuses to start if a required secret is missing, shorter than 32 characters, or still says CHANGE_ME. See "SECURITY & PRIVACY" below.

4. Go into the "services/Roblox/Roblox.Website" folder in a terminal, and run "dotnet run". If everything is successful, you should be able to visit the site at "http://localhost:5000/".

5. Start up the "admin" service by opening a new terminal, going into the "services/admin" folder, and running "npm i" then "npm run dev".

6. Open "services/2016-roblox-main/docs/get-started.md" and follow the guide for setting up 2016-roblox (this is the frontend). You should change the "https://{0}.roblox.com{1}" api format to "http://localhost:5000/apisite/{0}{1}"

7. Register an account, then copy your user id and put it in "OwnerUserId" (inside appsettings). Signing up needs an invite or an approved application, so for the very first account run "node app.js owner-invite" (or insert a row into user_invite and open /auth/signup?inviteId=<id>). The owner implicitly has every staff permission and is the only account (besides staff you grant "MakeItemLimited"/"SetRobuxPrice") that can release Limited items or price items in Rebux. ctrl+c the "dotnet run" command to close it, then run it again to start the site back up. You should now be able to go to "http://localhost:5000/admin/" for admin stuff.

8. In order to upload things, you will have to start up the "asset validation service". Go into "services/AssetValidationServiceV2" in a terminal and run:
   AVS_AUTHORIZATION="<same value as AssetValidation:Authorization in appsettings>" go run main.go
   Optional: AVS_LISTEN (default 127.0.0.1:4300 - keep it on localhost), AVS_MAX_BODY_MB (default 100).
   For systemd, put those variables in /etc/rer/asset-validation.env (chmod 600).

9. The game server (services/rer-game-server) reads config.json: set "authorization" to the same value as
   GameServerAuthorization and "website" to the site's address, run "npm i", then "node src/manager.js". List it in
   game-servers.json ("ip": "127.0.0.1:3189", "domain": the host players connect to). See GAMES above.

SECURITY & PRIVACY (Retro Economy: Redux)
-----------------------------------------
* Raw IP addresses are never stored. Every IP is turned into HMAC-SHA256(Privacy:IpHashKey, normalized IP + context salt)
  before it touches Redis, the database, metrics or the admin panel. IPv6 is reduced to its /64 first. Without the key the
  hashes cannot be reversed by brute-forcing the IPv4 space. Keep Privacy:IpHashKey secret and do not change it after launch:
  changing it resets IP-based rate limits.
* Privacy:TrustCloudflareHeaders - only set true if the site is ONLY reachable through Cloudflare. Otherwise clients could
  spoof the cf-connecting-ip header.
* All shared secrets (Authorization, GameServerAuthorization, RccAuthorization, AssetValidation:Authorization, Jwt:Sessions,
  Secrets:*) are compared in constant time and fail closed when empty.
* ROTATE THESE NOW if you ever ran the original source: the old hard-coded user-agent bypass and verification secrets were
  public in the repository and are now rejected at startup. Rotating Jwt:Sessions logs everyone out; rotating
  Secrets:UserAgentBypass invalidates existing captcha-bypass cookies. Both are safe to rotate.
* Swagger (/swagger) is only enabled in Debug builds.
* Never commit appsettings.json, game-servers.json or services/game-server/config.json (they are git-ignored).
