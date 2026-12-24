<h1 align="center">
  <img src="docs/readme-header.png" alt="Slingshot" width="800">
</h1>

A web remake of the Linux classic [Slingshot](https://wiki.ubuntuusers.de/Spiele/Slingshot/): up to six spaceships fire at each other, and every shot is bent by the gravity of the planets in between. Classic duels, a solar system whose orbits turn after every shot, a gravity royale with a growing black hole (Event Horizon), a daily challenge, CPU opponents and online multiplayer. The UI is available in German and English.

## Getting started

You need [Node.js](https://nodejs.org/) and npm; the multiplayer relay and the tests also need the stable [Rust toolchain](https://rustup.rs/) (including Cargo).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/ – runs on any web server
```

Arrow keys aim (← → angle, ↑ ↓ power), Enter fires. All controls, modes and rules are in [docs/game.md](docs/game.md).

### Multiplayer

Online games go through a small Rust relay. Start it in a second terminal and connect to it from **Multiplayer** in the client (default `ws://localhost:8080`):

```bash
npm run dev:server
```

Hosting, TLS, the relay's environment variables and how online play works are covered in [docs/multiplayer.md](docs/multiplayer.md).

## Documentation

- [docs/game.md](docs/game.md) – controls, game modes, setup, CPU opponents, rules and scoring
- [docs/multiplayer.md](docs/multiplayer.md) – playing online (rooms, bets and fans) and running the relay
- [docs/bets.md](docs/bets.md) – the round bet, escape pods, fans and calls in detail, with their constants
- [docs/architecture.md](docs/architecture.md) – how `src/` is laid out and which folder may import which
- [docs/extending.md](docs/extending.md) – how to extend the game: the idea, a first extension, what can be added, online, and runnable examples
- [docs/extensions.md](docs/extensions.md) – the reference for every extension part: adding a ticker, a menu page or a match of your own without changing the game's files
- [benchmarks/README.md](benchmarks/README.md) – the benchmarks

## Development

To inspect the statistics UI with sample history, start `npm run dev:server:stats-demo` in one terminal and run `VITE_MULTIPLAYER_SERVER=ws://localhost:8080 npm run dev` in another. Open `http://localhost:5173/stats`. The demo flag implies `--stats`, writes only to `slingshot-stats-demo.db` (override with `STATS_DEMO_DATABASE`), and refreshes its synthetic statistics on each start; it ignores `DATABASE` and `LEADERBOARD_DB` so normal relay data stays untouched.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server at http://localhost:5173 |
| `npm run dev:phone` | Dev server and relay for a phone in the same Wi-Fi, with a QR code to open the game |
| `npm run build` | Typecheck and build the client into `dist/` |
| `npm run typecheck` | Typecheck the client, tests, benchmarks and scripts |
| `npm run screens` | Build the game and walk every menu page at 13 window sizes in headless Chrome (about 4 minutes with the relay running); fails if anything is cut off (see `scripts/screens.ts`) |
| `npm run screens:quick` | The same at three sizes, under a minute |
| `npm run screens:onboarding` | Check the first-run picker at 12 desktop, phone and landscape sizes: no page scrolling, clipped actions or missing previews |
| `npm run screens -- --compare [ref]` | What the working tree changed on each page since `HEAD` (or another commit): DOM, element positions and styles; the earlier run is kept in `.screens-baseline/` |
| `npm run shot -- --out <file>` | Screenshot of the running game (headless Chrome; see `scripts/shot.ts`) |
| `npm test` | Run all tests (fast unit/UI/extension tests, heavy simulation sweeps, and relay integration tests) |
| `npm run test:fast` | Run only the fast unit, UI, render, data, and extension tests (no Rust build needed) |
| `npm run test:sim` | Run the heavy simulation, golden match, replay, and challenge sector sweeps |
| `npm run test:net` | Run the online/relay tests (builds `server/target/debug/slingshot-server` only when stale) |
| `npm run test:changed` | Run only the tests affected by uncommitted git changes |
| `npm run dev:server` | Rust multiplayer relay (port `8080`, override with `PORT`) |
| `npm run dev:server:stats-demo` | Relay with a separate, refreshed demo database for the Stats page |
| `npm run build:server` | Build the Rust relay in release mode |
| `npm run bench:relay -- ws://localhost:8080` | Measure Rust relay latency, fan-out, real 30 Hz snapshots and synthetic large payloads |

**Dev hub.** `npm run dev` serves `/dev/`: all development pages share a fixed navigation header. HTML entry points live together in `dev/`: Looks, Presets, Daily challenges, Card symbols, Aim predictor and the Results screen (use `/dev/results.html?check` for its browser regression checks). In development, a "Debug" button in the footer links straight to this hub. These pages are excluded from the production build and return 404 on the preview server. Old gallery and debug URLs redirect to their new locations during development.

**Onboarding.** The first app visit offers a graphics picker with live match previews of gravity, a solar system and a black hole, followed by an in-game tutorial (aim, power, first hit, a shot around a planet) on the normal field with keyboard, gamepad or touch controls. The flight preview is a switch there, off in the planet lesson as in a real game. The tutorial ends in a first duel against one easy CPU; leaving it any other way also counts as done, and the help page can play it again. `/dev/onboarding.html` previews the complete flow and the tutorial at desktop and mobile sizes; `/?preview=onboarding` and `/?preview=onboarding-training` (or `npm run dev:onboarding`) force either entry in development without changing the saved graphics or onboarding progress.

**Look gallery.** `npm run dev` also serves `/dev/looks.html`: the real field renderer once per look on the same scenes (field, Solar System, event horizon, power-ups, effects), to compare the looks side by side. It is not part of the build. It can also remember the pixels of every scene and list what changed after an edit, to check a refactor of the drawing code.

**Preset gallery.** `npm run dev` also serves `/dev/presets.html`: every standard and authored daily preset, grouped by game mode, with its actual card art, localized description, anomalies and complete rules. It includes this browser's saved custom presets, supports German/English and filters, and is not part of the production build.

**Daily challenges.** `npm run dev` also serves `/dev/daily.html`: inspect past, current and upcoming challenges, their 5 sectors with live world previews, known proof solutions, rules and anomalies, with shortcuts to fly or test each sector directly.

**Debug aim.** `DEBUG_AIM=1 npm run dev` serves the aim-predictor page at `/dev/aim.html`, and shows the in-game seed badge that links to it with the seed, mode and aim of the round on screen. Without the variable the page 404s and the badge stays hidden.

**Tests.** Vitest splits the suite into four projects in `vite.config.ts` (`fast`, `isolated`, `sim`, `net`). `npm run test:fast` runs the unit, UI, render, data, and extension tests in seconds without needing Cargo; `npm run test:net` automatically builds the Rust relay binary in `tests/net/setup-relay.ts` only when `server/` sources are newer than the binary (or skips it with `SKIP_RELAY_BUILD=1`); `npm run test:sim` runs the heavy golden, replay, and challenge sweeps and can be sharded with `--shard=i/n`. Vitest runs test files in parallel but the tests inside one file one after the other, so put a long-running test in a file of its own instead of adding it to a big one. Under Vitest every read of an imported binding goes through a getter, which doubled the cost of `Shot.step` until it read its `PHYSICS` constants once into locals; do the same in other hot loops. Comparing huge snapshots with `toEqual` is slow too, so `tests/net/netsync.test.ts` and `tests/game/snapshot-roundtrip.test.ts` only fall back to it to explain a mismatch.

**Installed app and offline.** A production build registers a service worker (`sw.js`, emitted by `vite.config.ts` from `scripts/pwa/sw.js`) that caches the whole build under a name derived from its file list. Local play (hotseat, against the CPU) then works offline; online play still needs the network and the relay is never cached. A new build installs beside the old one and waits: the menus show "a new version is ready" and switch on a tap, never during a match, since an old client against a new relay would break it. As a second net the relay turns away a client built for an older wire protocol (see [docs/multiplayer.md](docs/multiplayer.md)), and the client then offers the same reload. Chrome on Android offers an install button, iOS gets a hint to use Share → Add to Home Screen. The dev server has no worker. When testing a build locally, clear the site's storage between builds or use a private window, or the browser keeps showing the cached one.

**Releases.** Every merge to `main` that passes typecheck and tests is tagged with the next minor version (`vX.Y.0` → `vX.(Y+1).0`), released on GitHub and deployed to GitHub Pages. A commit since the last release with `[major]` in its message makes it a major bump instead (`v(X+1).0.0`); with squash merges that is the PR title or description. A release whose only changes since the last one are `src/platform/i18n.ts`, Markdown files, `.github/` workflows, `deploy/` files or tests is a patch bump instead (`vX.Y.Z` → `vX.Y.(Z+1)`). Pushing a tag such as `v2.0.0` by hand also works.

## Credits & license

🎯 **Special shoutout to [matthias-Q](https://github.com/matthias-Q)**, co-contributor to this project and the original idea behind this remake.

Slingshot is a from-scratch remake of the game of the same name, written in Python/Pygame by [Jonathan Musther and Bart Mak](https://libregamewiki.org/Slingshot) (2007, GPL-2.0-or-later). This project reuses none of its code or assets; it only follows the original's game idea and rules.

This program is free software: you can redistribute it and/or modify it under the terms of the [GNU General Public License](LICENSE) as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but without any warranty; without even the implied warranty of merchantability or fitness for a particular purpose.

Fonts are bundled via [Fontsource](https://fontsource.org/) and licensed under the [SIL Open Font License 1.1](https://openfontlicense.org/):

- [B612 and B612 Mono](https://github.com/polarsys/b612) – © The B612 Project Authors
- [Big Shoulders Stencil Display](https://github.com/xotypeco/big_shoulders) – © Google Inc. / The Big Shoulders Project Authors
