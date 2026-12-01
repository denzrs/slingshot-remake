# Extending the game

This is the guide. [extensions.md](extensions.md) is the reference for every part; read it when a part here is not enough. The examples are real files in [`docs/examples/`](examples/): `tests/extensions/walkthrough.test.ts` installs them, so they compile and run.

## The idea

The game has a fixed core and an extension layer on top. The core is the simulation, the matches, the renderer, the net code and the Rust relay. The layer adds things beside the core and never changes how it works:

```text
 extension (one plain object in one file)
        │ defineExtension({ powerUps, rules, looks, ... })
        ▼
 src/extensions/    registry (is it well formed? is it on?)  ·  host (starts it, gives it each match)
        │ registers by name `<extension id>:<name>`
        ▼
 registries in the core      sim: power-ups, anomalies, mechanics, CPU levels, planet styles, world objects
                             data: rules, looks, palettes   game: bonuses, game modes   platform: languages, sounds, cosmetics
        │
        ▼                                                     online only
 the game reads the registries as it reads its own lists ──►  relay: the operator's manifest says which names a room may use;
                                                              each client says which it has; a table plays by what everybody has
```

Four rules follow from that.

1. **An extension adds, the core decides.** The physics of a flight (nebulae, plasma, wormholes, defences, storms) is not extendable. An extension adds mechanics beside it: a force, a drag, a touch, a hit. `tests/golden/` keeps every flight of the game's own as it was.
2. **Everything is named `<extension id>:<name>`** and exists in German and English (more languages may follow). A part written wrong is left out with a message on the console; the game goes on.
3. **Online, nobody invents anything.** A room can use a part only when the relay's operator listed it, and a table plays by the **smallest common set**: what a client lacks falls away for everybody, and the lobby says so.
4. **Built in, not loaded.** An extension is part of the build. Nothing is fetched at run time.

[architecture.md](architecture.md) says which folder may import which; `src/extensions/` sits above `ui/` and only `main.ts` imports it.

## A first extension

Create `src/extensions/local/my-ext.ts`. The game finds every file in `bundled/` and `local/` when it builds; there is no list to keep.

```ts
import { defineExtension } from '../registry';

export default defineExtension({
  id: 'my-ext',                                    // lower case, digits, hyphens
  title: { de: 'Meine Erweiterung', en: 'My extension' },
  description: { de: '...', en: '...' },
  optIn: true,                                     // off until the address says ?ext=my-ext
  powerUps: [{
    id: 'lob',
    weight: 0.5,
    name: { de: 'Lobschuss', en: 'Lob shot' },
    color: '#ffb36b',
    symbol(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y + r * 0.4, r * 0.9, Math.PI, 0); ctx.stroke(); },
    mechanic: { force: (_shot, pull) => { pull.ay -= 25; } },   // the next shot is pushed upward
  }],
});
```

Run `npm run dev` and open `http://localhost:5173/?nointro&debug&ext=my-ext`. The power-up is in the rules (Regeln anpassen → Power-ups); it is never on by itself. `npm run typecheck` and `npx vitest run` must stay green.

## What can be added

Each row is a small, complete example in `docs/examples/`. The reference section tells the rest.

| You want | Field | Example | Reference |
| --- | --- | --- | --- |
| A power-up, armed with a key, carried by the next shot | `powerUps` | [`power-up.ts`](examples/power-up.ts) | [Power-ups of your own](extensions.md#power-ups-of-your-own) |
| A rule of the whole match, chosen in the anomalies menu | `anomalies` | [`anomaly.ts`](examples/anomaly.ts) | [Anomalies of your own](extensions.md#anomalies-of-your-own) |
| A switch, a choice or a set on the rules page | `rules` | [`rule.ts`](examples/rule.ts) | [Rules of your own](extensions.md#rules-of-your-own) |
| Extra points for a kill | `bonuses` | [`bonus.ts`](examples/bonus.ts) | [Extras for the Wertung](extensions.md#extras-for-the-wertung) |
| A game mode like Classic, played offline and in rooms | `gameModes` | [`game-mode.ts`](examples/game-mode.ts) | [Game modes of your own](extensions.md#game-modes-of-your-own) |
| How the field is drawn | `looks` | [`look.ts`](examples/look.ts) | [Looks](extensions.md#looks) |
| Avatars, emblems, room symbols and colours that others see | `avatars`, `emblems`, `roomSymbols`, `roomColors` | [`cosmetics.ts`](examples/cosmetics.ts) | [Avatars, emblems and room looks](extensions.md#avatars-emblems-and-room-looks) |
| A kind of planet or sun | `planetStyles`, `sunKinds` | [`world.ts`](examples/world.ts) | [Planet styles and sun kinds](extensions.md#planet-styles-and-sun-kinds) |
| A personality for a CPU seat | `cpuLevels` | [`cpu-level.ts`](examples/cpu-level.ts) | [CPU levels of your own](extensions.md#cpu-levels-of-your-own) |
| A language | `languages` | [`language.ts`](examples/language.ts) | [Languages of your own](extensions.md#languages-of-your-own) |
| A chapter of the help | `helpPages` | [`help.ts`](examples/help.ts) | [Help and tutorial pages](extensions.md#help-and-tutorial-pages) |
| Things in the world (a mirror, a wall, a portal) | `worldObjects` | [`mirror-walls`](../src/extensions/bundled/mirror-walls.ts) | [Things in the world](extensions.md#things-in-the-world) |
| Effects and sounds for your power-ups and anomalies | `effects`, `sounds` | [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) | [Effects and sounds](extensions.md#effects-and-sounds) |
| Something that watches a match, or a page in the menu | `observe`, `page`, `mode` | [`kill-ticker`](../src/extensions/bundled/kill-ticker.ts), [`planet-lexicon`](../src/extensions/bundled/planet-lexicon.ts) | the top of the reference |

An extension may use several fields at once: one id, one file. The bundled examples in `src/extensions/bundled/` are the larger versions of these (effects, help scenes, a proven map).

### A mechanic is a pure function

What a power-up, an anomaly or a rule does to a flight is a **mechanic**: functions at the stages of the step (`force`, `drag`, `touch`, `hit`, `end`). They read the shot and the world and nothing else: no clock, no dice, no state of their own (`shot.memory` is plain data the shot carries, and a volley's snapshot carries it too). That is what lets the CPU plan with them, a guest follow a host, and a replay fly the same flight again. The rule example shows the shape:

```ts
rules: [{
  id: 'on', kind: 'flag', default: false, options: [],
  label: { de: 'Gegenwind', en: 'Headwind' },
  hint: { de: 'Ein Wind von rechts bremst jeden Schuss.', en: 'A wind from the right slows every shot.' },
  group: 'shots',
  mechanic: { force: (_shot, pull) => { pull.ax -= 20; } },
}]
```

A game mode changes **scoring** and the round, never the flight: it is a subclass of one of the game's matches that overrides what it pays (`game-mode.ts`).

## Online

Parts that change a match have to be known to the relay. The operator writes one JSON file, the manifest, and starts the relay with `EXTENSIONS_FILE=path` (or `EXTENSIONS` holding the JSON). [`docs/examples/relay-manifest.json`](examples/relay-manifest.json) is the manifest for the examples; the test derives it from the extensions, so the two cannot drift:

```json
{
  "powerUps": ["example-lob:lob"],
  "anomalies": ["example-updraft:updraft"],
  "rules": ["example-headwind:on=flag"],
  "gameModes": ["example-triple:triple"],
  "bonuses": ["example-bonus:close"]
}
```

A rule needs its shape (`=flag`, `=choice:a|b|c`, `=set:a|b|c`); everything else is a name. The twelve kinds, the limits and the older `EXTRA_*` variables are in [multiplayer.md](multiplayer.md#running-the-relay). For a deploy, the manifest goes in as `RELAY_EXTENSIONS`.

What happens at a table:

- Each client says in its connection address which names it has. The relay keeps the ones it knows.
- Power-ups, anomalies, rules, bonuses, planet styles and sun kinds play by the **smallest set**: a name somebody at the table lacks is cut for all, and the lobby shows who lacks what.
- A **game mode** is the identity of a room: only clients that have it can create, join or watch it.
- **Cosmetics** are seen, not played: a client without the extension draws a neutral stand-in and is never turned away.
- A **CPU level** is played by the host's page, so only the host needs it.
- **Looks** and **languages** are local choices of a device and never cross the wire.

A match started through a `mode` card stays on the device. For rooms use `gameModes`.

## From outside the game's folders

An extension need not live in `src/extensions/local/`. A second repository, or a shell around the game, installs its extensions by name before the game starts. The order of the imports is the order of the calls:

```ts
// entry.ts
import './shell';          // setPlatform({ storage, entitlements, ... })  — the ports of the host
import './extensions';     // installExtension(extension) for each of yours
import '../src/main';      // the game reads both when it starts
```

```ts
// extensions/index.ts
import { installExtension } from '../src/extensions';
import powerUp from './power-up';
for (const extension of [powerUp]) installExtension(extension);
```

An extension with `requires: 'some-feature'` is off until `platform().entitlements.isUnlocked('some-feature')` says yes. If a feature is unlocked while the game runs, `entitlements.onChange` fires and `ExtensionHost.add` starts the extensions that became available. The ports a host may replace (storage, entitlements, audio, lifecycle, sharing, links, fullscreen) are in [platform-seam.md](platform-seam.md).

## Testing and measuring

- Keep the logic in plain functions and test those. `tests/extensions/host.test.ts` runs an observer against a real match; `tests/extensions/walkthrough.test.ts` shows how to install an extension and read the registries.
- Try it in the browser with `?nointro&debug&ext=my-ext`. The dev pages take `?ext=` too: `/dev/looks.html` lists your look, `/dev/planets.html` and `/dev/suns.html` your styles.
- A mechanic runs in every step of every flight, thousands of times when the CPU plans. Run `npm run bench:sim` before and after; the cost of a hook is measured there.
- Anything drawn per frame needs measuring (`/dev/perf.html`, a phone included). A cached sprite beats live drawing.
- Online: start the relay with your manifest (`npm run dev:server` takes the same variables) and use the DEV panel's bots (`?nointro&debug`, [AGENTS.md](../AGENTS.md)) or two tabs.

## What it cannot do

- Change the physics of the game's own flights, or the `RoomRules` the wire shares. Add a rule beside them.
- Touch `src/net/` or `server/`. If something you need is missing, the point is added to the core first.
- Fetch code at run time, count players, or report to anything. The statistics are aggregates of what the game reports and have no counter of your own.
- Run a power-up, mechanic or object in the daily challenge, in a replay of a game that never had it, or in an online game the relay was not told about.

## Checklist

1. Both languages for every text; a file that lacks one is left out.
2. A name `<extension id>:<name>`, lower case.
3. Pure mechanics, no clock, no dice.
4. A test, `npm run typecheck`, `npx vitest run` (golden flights stay green).
5. Online: the name in the manifest; checked with two clients.
6. Per-frame drawing measured.
