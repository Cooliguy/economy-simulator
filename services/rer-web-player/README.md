# rer-web-player

Plays RE:R games in a web browser: phones, tablets and computers without the app. The website serves it at
`/rer-play/play.html?placeId=…`, and the game page's **Play** button opens it on touch screens.

The game itself is the app's play mode (`services/rer-client/src/renderer/play`), so the app and the browser play the
same way. This package only brings what that needs to build (esbuild and three), without the app's Electron packages.

```
npm ci
node build.js        # writes services/website/public/rer-play/ (not committed)
```

`node app.js build` does this before building the frontend. Next.js only sees new public files when it starts, so restart
the site after building by hand.
