# Working on Slingshot

The README covers setup and releases.

## Layout

Where a file belongs, and which folder may import which: [`docs/architecture.md`](docs/architecture.md). `tests/layering.test.ts` fails on an import that points up.

## Testing in a browser

A fresh browser is offered the first-run introduction (look picker, then the tutorial), which covers the menu. Open the game with `?nointro` to start at the title menu: `http://localhost:5173/?nointro`. It saves nothing and combines with the other parameters (`?nointro&debug`, `?nointro&try=name`). Leave it out only when the introduction itself is under test.

The introduction also asks whether to use the online features (`src/data/online.ts`); until the player says yes, nothing connects to the relay and the menu shows online rows greyed. A `?nointro` visit counts as online without saving it, unless the browser chose offline before; switch it under Einstellungen → Online-Funktionen to test the offline menu.

The daily challenge's page shows a shot of the day only to a player who has posted a run, and only with a relay. In a dev build `?nointro&fakeshot` gives it a sample shot, to look at the card in a short window.

In a dev build `?seats=10` raises the seat limit for a visit (a build that embeds the game does it with `setSeatLimit`): the crew page and the room form offer that many seats, and a relay started with `MAX_SEATS=10` seats them.

`npm run dev:local` starts both at once: the relay with demo statistics (its own `slingshot-stats-demo.db`), then the page already pointed at it, opened at `/?nointro&debug`.

`npm run dev:phone` is the same on a real phone in the same Wi-Fi: it serves the page and the relay to the local network and prints a QR code to scan. `/dev/looks.html` and the other dev pages open there too. `LAN_HOST=<address>` when it picks the wrong network.

Frame times come back from the phone to the dev server, a JSON object a line in `perf-reports.jsonl`: `/dev/perf.html` breaks a planet in every look by itself (`?run=forged` for one), and a game opened with `?perf` (as `dev:phone` does) sends the seconds round every planet that breaks in it ([`perf-report.ts`](src/debug/perf-report.ts)).

An online game needs the relay (`npm run dev:server`, port 8080) and two tabs: one creates a room under Online spielen, the other joins it.

To test online alone, open the game with `?nointro&debug` and use Online-Bots in the DEV panel: a bot is a connection of its own that the relay takes for a person (it joins your room, gets ready, founds or joins a tournament team and comes to its matches), and that `npm run dev:server` hands to the game as a CPU, so your page plays it ([`online-bots.ts`](src/debug/online-bots.ts)). A bot never hosts: open the room or the match yourself. Its "View" button opens a tab that takes its seat and tournament person over ([`impersonate.ts`](src/debug/impersonate.ts)), to see the room, the bracket and the game as the bot sees them; the host still plays its turns, and closing that tab takes the bot out of its room.

To watch a whole tournament run, create one and press "Turnier simulieren" under Online-Bots: it fills the bracket with bot teams and starts it, and a dev relay plays every match between bot teams out by itself, round by round, with drawn points and no game to watch ([`simulate.rs`](server/src/room/simulate.rs)). Found a team of your own first to play your matches for real. The bracket and the Arena (Q/E) show it as it goes.

To look at the bracket alone, without a relay, open `/dev/tournament.html` (`npm run dev`): it simulates a whole tournament in the page with 2 to 16 teams, from registration through the draw to the champion, step by step, level by level or on its own ([`bracket-gallery.ts`](src/ui/tournament/bracket-gallery.ts)). `?teams=n&phase=running|live|finished` opens it there.

## Language

UI labels live in `src/platform/i18n.ts` (every key in both languages). An extension may add a language ([`docs/extensions.md`](docs/extensions.md)); read a text an extension gives with `pick(text)`, not `text[getLang()]`, and dates and numbers with `intlLocale()`, `fmt` and `fmtInt`.

## Looks

How the playing field is drawn (Einfach, Forged, Holo) lives in `src/render/looks/`: one painter per look, one method per element ([`painter.ts`](src/render/looks/painter.ts), layout in [`docs/architecture.md`](docs/architecture.md)). The renderer never branches on the look; to change how something looks in a look, edit that look's file. Check it in `npm run dev` at `/dev/looks.html`.

## Presets

For a new or changed match preset idea, follow [`add-game-preset`](.agents/skills/add-game-preset/SKILL.md). It covers the three independent mode groups, both match setup flows, translations, and card art.

## Extensions

To add something to the game from outside its files (an overlay that watches a match, a page on the launcher, a match of its own), write an extension: start with [`docs/extending.md`](docs/extending.md) (the guide and runnable examples in `docs/examples/`), then [`docs/extensions.md`](docs/extensions.md) (the reference). Add it to `src/extensions/local/`, switch an opt-in one on with `?ext=name`. An extension imports the game from [`src/extensions/api.ts`](src/extensions/api.ts) only (add a name there when one is missing); `tests/layering.test.ts` fails on a deep import. An extension does not touch `src/net/`, `server/` or the rules a room shares.

`tests/extensions/seams.test.ts` guards the extension layer: it fails when a field is added to `Extension` without being classified (online or local), read by the host or registry, listed in the relay manifest if a room shares it, and written up in `docs/extending.md` and `docs/extensions.md`.

## Simulation

`tests/golden/` flies hundreds of flights, volleys and whole CPU matches from fixed seeds and compares each with what it did when it was recorded (`tests/golden/records/`). A change to `src/sim/` or to a match that is meant to leave every flight as it was (a refactor, a hook nothing uses yet) must leave them green; one that is meant to change a flight records the new ones with `UPDATE_GOLDEN=1 npx vitest run tests/golden`, and the commit says why. `npm run bench:sim` measures what a step costs: run it before and after a change to `Shot.step`.

## Trying a rule idea

A new rule idea starts as an experiment, not as a rule: [`src/game/experiments.ts`](src/game/experiments.ts), checked with `this.trying('name')` in a match, switched on with `?try=name` or the dev panel (`?debug`). It stays out of `RoomRules`, the wire, the relay, the presets and `i18n` until it has been played and kept.

## Wire

For any change to what client and relay say to each other (messages, state patches and their events, room rules, `server/protocol-contract.json`, or relay code that builds or validates them), follow [`change-wire-protocol`](.agents/skills/change-wire-protocol/SKILL.md). `tests/protocol-wire.test.ts` is red until the change is recorded with `npm run protocol`.

## Relay proofs

A few small functions of the relay are proved for every input with [Kani](https://model-checking.github.io/kani/): the state frame headers (`codec.rs`), who counts as one client (`admission.rs`), the constant-time comparison of a password hash (`auth.rs`) and a client's calendar day (`protocol.rs`), each in a `#[cfg(kani)] mod proofs` beside its tests. `cargo kani` in `server/` runs them (`--harness <part of a name>` for some); they take about eight minutes, nearly all of it the comparison, and `cargo test` does not build them. Give a proof whose input has a length left open a `#[kani::unwind]` bound, or it unrolls for ever. Kani suits a function of numbers and bytes; where the inputs are few, as in the bracket (`tournament/bracket.rs`), a test that tries every one of them proves as much in a fraction of the time.
