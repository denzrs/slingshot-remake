# Extending the game

This guide shows how to extend the game. [extensions.md](extensions.md) is the reference for every part. The examples are real files in [`docs/examples/`](examples/), and `tests/extensions/walkthrough.test.ts` installs them, so they compile and run.

## The idea

The game has a fixed core and an extension layer on top. The core holds the simulation, the matches, the renderer, the net code and the Rust relay. The layer adds things beside the core and leaves how it works alone:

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

Four rules hold.

1. **Extensions sit beside the physics.** The physics of a flight (nebulae, plasma, wormholes, defences, storms) is closed. An extension adds mechanics next to it: a force, a drag, a touch, a hit. `tests/golden/` records every flight of the game's own, and a change that moves one fails.
2. **Every part has the name `<extension id>:<name>`** and every text in German and English (more languages may follow). The host leaves out a part written wrong and names it on the console. The game goes on.
3. **Online, the relay lists what a room may use.** A room takes a part only when the relay's operator listed it. A table plays by the **smallest common set**: what one client lacks, nobody plays, and the lobby says so.
4. **An extension is part of the build.** The game fetches no code at run time.

[architecture.md](architecture.md) says which folder may import which; `src/extensions/` sits above `ui/` and only `main.ts` imports it. An extension file imports the game from one place, [`src/extensions/api.ts`](../src/extensions/api.ts) (`defineExtension`, the matches to build a mode on, the types of a shot and a world, and the few helpers the examples use; for a mode of your own also Dark Matter, the aimed and teleport spots, and `Shot` for a CPU that flies its own candidates), and from its own folder; `tests/layering.test.ts` fails on any other import.

## A first extension

Create `src/extensions/local/my-ext.ts`. The build picks up every file in `local/`, so you keep no list. The examples in `bundled/` load in development and tests only; a production build leaves them out.

```ts
import { defineExtension } from '../api';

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

Run `npm run dev` and open `http://localhost:5173/?nointro&debug&ext=my-ext`. You find the power-up under Regeln anpassen → Power-ups. It is never on by itself. Keep `npm run typecheck` and `npx vitest run` green.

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
| A small live field on a page of your own: planets, ships and shots drawn by the game's painters in any look, with an overlay and seat colours for that view only (an export, not a field) | `createFieldView` | [a snippet](extensions.md#a-field-of-your-own) | [A field of your own](extensions.md#a-field-of-your-own) |
| Avatars, emblems, room symbols and colours that others see | `avatars`, `emblems`, `roomSymbols`, `roomColors` | [`cosmetics.ts`](examples/cosmetics.ts) | [Avatars, emblems and room looks](extensions.md#avatars-emblems-and-room-looks) |
| A badge beside the player's name, which others see | `badges` (`setOnlineBadge` says which one is worn) | [`badge.ts`](examples/badge.ts) | [Badges](extensions.md#badges) |
| A kind of planet or sun | `planetStyles`, `sunKinds` | [`world.ts`](examples/world.ts) | [Planet styles and sun kinds](extensions.md#planet-styles-and-sun-kinds) |
| A personality for a CPU seat | `cpuLevels` | [`cpu-level.ts`](examples/cpu-level.ts) | [CPU levels of your own](extensions.md#cpu-levels-of-your-own) |
| A setting on the settings page | `settingsRows` | [`settings-row.ts`](examples/settings-row.ts) | [A setting of your own](extensions.md#a-setting-of-your-own) |
| A section of the title screen: a rail entry beside Local and Online with cards of its own, or with two or more places and a switch between them, and optionally strips under the cards, a group heading, a badge, a description and a phone's tab bar (also for a group of pages); or with a `section.panel` of your own in place of the cards | `section` | [`section.ts`](examples/section.ts), [`section-places.ts`](examples/section-places.ts), [`online-page.ts`](examples/online-page.ts) | [A section of the title screen](extensions.md#a-section-of-the-title-screen), [a panel in place of the cards](extensions.md#a-panel-in-place-of-the-cards) |
| The shape of the title screen: a part in the header beside the wordmark (`header` with `header.order` and `header.part(app)`), groups of cards under small headings (`section.blocks`, and `place.blocks` on a place of a section), a tag in the corner of a card, a label or badge that follows a count, a small entry (`section.size`, `page.size`), the utilities as icons in the header (`setUtilityPlace`), the ticker of tips where you want it (`setTickerPlace`, `titleTicker`), the credits and the language switch in the foot, at the bottom of the rail, or not at all (`setTitleFootPlace`), a header part that stays beside the icons on a phone (`phone: 'icons'`), and the names a stylesheet may go by | `header`, `section.blocks`, `section.size`, `page.size` | [`title-shape.ts`](examples/title-shape.ts) | [Shaping the title screen](extensions.md#shaping-the-title-screen) |
| A language | `languages` | [`language.ts`](examples/language.ts) | [Languages of your own](extensions.md#languages-of-your-own) |
| A chapter of the help | `helpPages` | [`help.ts`](examples/help.ts) | [Help and tutorial pages](extensions.md#help-and-tutorial-pages) |
| Things in the world (a mirror, a wall, a portal) | `worldObjects` | [`mirror-walls`](../src/extensions/bundled/mirror-walls.ts) | [Things in the world](extensions.md#things-in-the-world) |
| Colour sets for the players and ship designs (`choosePalette`, `chooseShipDesigns` put them on the seats) | `palettes`, `ships` | none yet: the shapes are in the reference | [Colour sets and ship designs](extensions.md#colour-sets-and-ship-designs) |
| A force, drag or touch on every flight, and a picture that goes with it | `mechanics`, `fieldLayers` | [`mirror-walls`](../src/extensions/bundled/mirror-walls.ts) | [Mechanics on a flying shot](extensions.md#mechanics-on-a-flying-shot) |
| Something to run once when the game starts, such as putting a saved choice back | `start` | none yet: the reference shows it | [Remembering things](extensions.md#remembering-things) |
| Effects and sounds for your power-ups and anomalies | `effects`, `sounds` | [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) | [Effects and sounds](extensions.md#effects-and-sounds) |
| Something that watches a match, or a page in the menu | `observe`, `page`, `mode` | [`kill-ticker`](../src/extensions/bundled/kill-ticker.ts), [`planet-lexicon`](../src/extensions/bundled/planet-lexicon.ts) | the top of the reference |
| A page that picks rules, shows the crew and starts a match of your own, with a name for the pause page | `page` | [`match-setup`](../src/extensions/bundled/match-setup.ts) | [Pages of your own](extensions.md#pages-of-your-own) |

One extension can use several fields: one id, one file. The examples in `src/extensions/bundled/` (development only) are larger versions of these, with effects, help scenes and a proven map.

**Shaping the title screen.** A section can be more than a row of cards. `section.blocks` (and `place.blocks`) put the cards in groups under small headings, each group as cards or as low strips; a card with an `icon` draws its `badge` as a tag in a corner, and its `label` and `badge` may be functions that `app.menu.refresh()` reads again. `header` adds a part beside the wordmark whose buttons join the keyboard and controller navigation. `section.size` and `page.size` draw an entry small. A part that is small enough to stay in the wordmark's line on a phone says `phone: 'icons'`. A build that embeds the game can put statistics, help and settings in the header with `setUtilityPlace('header')`, and a page of yours opens them with `openStatistics`, `openHelp` and `openSettings`. It can move the ticker of tips with `setTickerPlace('header' | 'brand' | 'foot' | 'none')`, and `titleTicker(app)` builds one for a page or a part of yours. It can move the credits and the language switch with `setTitleFootPlace('foot' | 'rail' | 'none')`. A stylesheet goes by `data-entry`, `data-kind` and `data-part` and the custom properties `--entry-accent`, `--rail-size`, `--rail-row-height`, `--card-radius` and `--wordmark-size`, never by the class names, which may change. [`title-shape.ts`](examples/title-shape.ts) puts the parts together; the [reference](extensions.md#shaping-the-title-screen) lists every name.

### A mechanic is a pure function

A power-up, an anomaly or a rule acts on a flight through a **mechanic**: functions at the stages of the step (`force`, `drag`, `touch`, `hit`, `end`). A mechanic reads the shot and the world and nothing else. It has no clock, no dice and no state of its own; `shot.memory` holds plain data that the shot and a volley's snapshot carry. So the CPU can plan with it, a guest can follow a host, and a replay flies the same flight again. The rule example shows the shape:

```ts
rules: [{
  id: 'on', kind: 'flag', default: false, options: [],
  label: { de: 'Gegenwind', en: 'Headwind' },
  hint: { de: 'Ein Wind von rechts bremst jeden Schuss.', en: 'A wind from the right slows every shot.' },
  group: 'shots',
  mechanic: { force: (_shot, pull) => { pull.ax -= 20; } },
}]
```

A game mode changes scoring and the round and leaves the flight alone. It subclasses one of the game's matches and overrides what a hit pays (`game-mode.ts`). It may also override `ownHud` to draw its own top HUD in place of the game's; it then shows the scores itself ([reference](extensions.md#game-modes-of-your-own)). A mode that plans a CPU's shot by itself sets the aim on the player and fires it with the protected `fireFor(id)`, which does not need the seat to be a person ([reference](extensions.md#game-modes-of-your-own)). A mode that must keep something secret in a room, not just not draw it, registers with `secret: true` and overrides `seatState`, `restoreSeatState` and `receiveSecret`: a seat's part of the state reaches that seat alone and a seat's answer reaches the host alone (`secret-pick.ts`, [reference](extensions.md#secret-state)). A mode in which a ship's place is secret overrides `mayHaveShot(seat, owner)` too, since every shot starts at its owner's ship: each seat is then sent the shots it may have and no others ([reference](extensions.md#secret-shots)). A page of yours can open the online lobby locked to the mode, so that its pager, its room list and the rooms it opens are that mode's alone: `app.openLobby('rooms', { mode: 'my-ext:duel' })`; a page that does so puts the row through `onlineItem(app, row)` first, which asks the player to turn online on ([reference](extensions.md#a-lobby-for-your-mode)). A mode that is meant for rooms, or whose local game is a `page` of its own, says `online: 'only'` and stays out of local play: no card on the Local overview, no tab in the local mode pager, skipped by Q/E and swipe ([reference](extensions.md#game-modes-of-your-own)). A mode that has no rounds, no sudden death or no use for the presets says so with `hideRules: ['rounds', 'suddenDeath']` and `hidePresets: true`, and its setup page and its room's rules page leave those out; a rule of yours that belongs to one mode lists itself there with `modes: ['my-ext:arena']`. Both change only what the pages list: the values stay in the rules, and the relay and the wire do not know either ([reference](extensions.md#game-modes-of-your-own), [rules](extensions.md#rules-of-your-own)).

## Online

The relay has to know every part that changes a match. The operator writes one JSON file, the manifest, and starts the relay with `EXTENSIONS_FILE=path` (or `EXTENSIONS` holding the JSON). [`docs/examples/relay-manifest.json`](examples/relay-manifest.json) is the manifest for the examples. The test derives it from the extensions, so the two stay in step:

```json
{
  "powerUps": ["example-lob:lob"],
  "anomalies": ["example-updraft:updraft"],
  "rules": ["example-headwind:on=flag"],
  "gameModes": ["example-triple:triple"],
  "bonuses": ["example-bonus:close"]
}
```

A rule carries its shape (`=flag`, `=choice:a|b|c`, `=set:a|b|c`). Everything else is a name. The twelve kinds, the limits and the older `EXTRA_*` variables are in [multiplayer.md](multiplayer.md#running-the-relay). For a deploy, the manifest goes in as `RELAY_EXTENSIONS`.

At a table:

- Each client names the parts it has in its connection address. The relay keeps the names it knows.
- Power-ups, anomalies, rules, bonuses, planet styles and sun kinds play by the **smallest set**. The table drops a name that somebody lacks, and the lobby shows who lacks what.
- A **game mode** is the identity of a room. Only clients that have it create, join or watch it.
- **Cosmetics** are for seeing. A client without the extension draws a neutral stand-in, and the relay lets it in. A cosmetic with `available` is offered, and announced, only while it returns true (for one that is earned); drawing never asks it.
- A **badge** decorates a seat and is the client's own claim. A client without the extension draws nothing, and the relay lets it in.
- A **CPU level** runs on the host's page, so only the host needs it.
- **Looks**, **languages** and **settings rows** are choices of one device and never cross the wire. A field view (`createFieldView`) draws in any look on this device only and sends nothing.

A match started through a `mode` card stays on the device. For rooms use `gameModes`.

### Reading and acting on the online state

A section can draw its own view of online play: [`online-rooms.ts`](examples/online-rooms.ts) lists the rooms that are open, joins one, opens one and marks the one the player is in. The views (`onlineRooms()`, `onlineRoom()` with its seats, `onlineConnection()`) are plain data with change events, and `watchOnlineRooms()` asks the relay for the list while a page shows it. `joinOnlineRoom` and `createOnlineRoom` do what the lobby's buttons do, ask the player for what is missing, and say how they ended:

```ts
import { defineExtension, joinOnlineRoom, onlineRooms, onOnlineRoomsChange, watchOnlineRooms } from '../api';

let stop = (): void => {};
export default defineExtension({
  id: 'my-ext',
  title: { de: 'Offene Räume', en: 'Open rooms' },
  description: { de: 'Listet offene Räume.', en: 'Lists open rooms.' },
  start: (app) => void onOnlineRoomsChange(() => app.menu.rebuild()),
  section: {
    title: { de: 'Räume', en: 'Rooms' },
    items: (app) => {
      stop();
      stop = watchOnlineRooms();   // asked for while the section is built, until the next build
      return onlineRooms().map((room) => ({
        kind: 'action', label: room.name, hint: `${room.players}/${room.maxPlayers}`, disabled: !room.joinable,
        run: async () => {
          const result = await joinOnlineRoom(app, { room: room.id });   // asks for a name or a password if it must
          if (result.ok) app.openLobby();                                // the room, in the game's own lobby
          else if (result.reason !== 'declined') console.warn(result.message);
        },
      }));
    },
  },
});
```

Reference: [the online state](extensions.md#the-online-state), [acting on it](extensions.md#acting-on-the-online-state).

### Building a room page from the lobby's parts

The game's lobby is made of eight parts, exported for any page: `onlineConnectionBlock`, `roomListBlock`, `openRoomBlock`, `codeJoinBlock`, `roomHeadBlock`, `roomSeatsBlock`, `roomBriefingBlock` and `roomActionsBlock`. Each is `(app, options?) => { el, items, update, dispose }` and follows the session by itself, so a page puts the `el`s where it wants them, spreads the `items` into its navigation and disposes the parts when it closes. A room page that shows the seats and the buttons and nothing else:

```ts
import { roomActionsBlock, roomSeatsBlock, type App } from '../api';

export function seatsPage(app: App) {
  const seats = roomSeatsBlock(app);
  const actions = roomActionsBlock(app, { onLeave: () => app.menu.back() });
  const el = document.createElement('div');
  el.append(seats.el, actions.el);
  return { el, items: [...seats.items, ...actions.items], dispose: () => { seats.dispose(); actions.dispose(); } };
}
```

A part looks as in the lobby in any container, so the page only places it. A page that should open on a relay the player used before calls `void connectOnline(app, { quiet: true })` when it is built, as the lobby does on opening ([connecting](extensions.md#acting-on-the-online-state)). A page restyles a part through its `data-part` names and the `--lobby-*` custom properties ([the list](extensions.md#the-lobbys-parts)).

### Online play as a page of your own

A section can show a `panel` of its own in place of cards: `section.panel(app)` returns `{ el, items, update?, dispose? }`, the shape of the lobby's parts, so a section can be made of them. A build can also send every way into the lobby and into a room to such a page, and keep the way back to a waiting room in the header of the title screen:

```ts
import { defineExtension, roomActionsBlock, roomListBlock, roomSeatsBlock, setKeepRoomInMenu, setOnlineScreens } from '../api';

export default defineExtension({
  id: 'my-ext',
  title: { de: 'Online', en: 'Online' },
  description: { de: 'Online spielen auf einer Seite.', en: 'Online play on one page.' },
  start() {
    setKeepRoomInMenu(true, { badge: 'header' });                       // the way back stands in the header
    setOnlineScreens({ lobby: () => ({ section: 'my-ext' }), room: () => ({ section: 'my-ext' }) });
  },
  section: {
    title: { de: 'Online', en: 'Online' },
    panel: (app) => {
      const parts = [roomListBlock(app), roomSeatsBlock(app), roomActionsBlock(app)];
      const el = document.createElement('div');
      el.append(...parts.map((part) => part.el));
      return { el, items: parts.flatMap((part) => part.items), dispose: () => parts.forEach((part) => part.dispose()) };
    },
  },
});
```

[`online-page.ts`](examples/online-page.ts) is the whole example. Reference: [a panel in place of the cards](extensions.md#a-panel-in-place-of-the-cards), [screens of your own for online play](extensions.md#screens-of-your-own-for-online-play), [keeping the room while the player browses](extensions.md#keeping-the-room-while-the-player-browses-the-menu).


## From outside the game's folders

An extension can live outside `src/extensions/local/`. A second repository or a host around the game installs its extensions by name before the game starts. The order of the imports is the order of the calls:

```ts
// entry.ts
import './platform';          // setPlatform({ storage, entitlements, ... }), the ports of the host
import './extensions';     // installExtension(extension) for each of yours
import '../src/main';      // the game reads both when it starts
```

```ts
// extensions/index.ts
import { installExtension } from '../src/extensions';
import powerUp from './power-up';
for (const extension of [powerUp]) installExtension(extension);
```

An extension with `requires: 'some-feature'` stays off until `platform().entitlements.isUnlocked('some-feature')` says yes. When a feature unlocks while the game runs, `entitlements.onChange` fires and `ExtensionHost.add` starts the extensions that became available. [platform-seam.md](platform-seam.md) lists the ports a host can replace: storage, entitlements, audio, lifecycle, sharing, links and fullscreen.

## Taking an example into a production build

The examples in `src/extensions/bundled/` run in `npm run dev` and in the tests. A production build leaves them out, so that nobody ships one by accident. Take in the ones you want, one at a time. There are two ways.

**Import the file you want.** Install it from an entry file, as in the section above. Only the files you import reach the bundle:

```ts
// extensions/index.ts
import { installExtension } from '../src/extensions';
import ghostShot from '../src/extensions/bundled/ghost-shot';
import radarLook from '../src/extensions/bundled/radar-look';
for (const extension of [ghostShot, radarLook]) installExtension(extension);
```

The source stays where it is, and you pick up fixes to the example when you merge. This suits a host or a second repository.

**Copy the file into `local/`.** Copy `bundled/ghost-shot.ts` to `src/extensions/local/ghost-shot.ts`, with its `.css` or other siblings, and the build finds it. The relative imports keep working, because both folders sit at the same depth. From then on the file is yours: change it freely, and expect no updates from the example. This suits a single-repository game that wants its own variant.

Either way, check these before you ship:

1. **Opt-in.** Every example has `optIn: true` and stays off until the address says `?ext=<id>`. To have it on for everyone, leave `optIn` out (or set it to `false`) in your copy. An imported example keeps its flag; override it with `installExtension({ ...ghostShot, optIn: false })`. An extension with `requires` stays off until the platform unlocks that feature, with or without `optIn`.
2. **Online.** Add the example's names to the relay's manifest (see [Online](#online)), or a room will not use them. `docs/examples/relay-manifest.json` shows the shape.
3. **Size and cost.** Each example adds its code to the bundle. A mechanic or a look adds per-step or per-frame work, so run `npm run bench:sim` and `/dev/perf.html` with it in.
4. **Tests.** The tests of an example import it from `bundled/`. If you copy it, copy its test next to your other tests and change the import.

## Testing and measuring

- Keep the logic in plain functions and test those. `tests/extensions/host.test.ts` runs an observer against a real match, and `tests/extensions/walkthrough.test.ts` installs an extension and reads the registries.
- A match of your own is led through its rounds with `src/extensions/testing.ts` (`startSession`: aim, fire, press a key, play a round; for tests only, see [Testing a match of your own](extensions.md#testing-a-match-of-your-own)).
- Try it in the browser with `?nointro&debug&ext=my-ext`. The dev pages take `?ext=` too: `/dev/looks.html` lists your look, `/dev/planets.html` and `/dev/suns.html` your styles.
- A mechanic runs in every step of a flight, thousands of times while the CPU plans. Run `npm run bench:sim` before and after your change: it measures what a hook costs.
- Measure anything you draw per frame (`/dev/perf.html`, on a phone too). A cached sprite is cheaper than live drawing.
- Online: start the relay with your manifest (`npm run dev:server` reads the same variables), then open two tabs or use the DEV panel's bots (`?nointro&debug`, see [AGENTS.md](../AGENTS.md)).

## Limits

- The physics of the game's own flights and the `RoomRules` the wire shares are closed. Add a rule beside them.
- `src/net/` and `server/` are the core's. When a point you need is missing, add the point to the core first.
- The game fetches no code at run time. It has no counter for extensions: the statistics hold aggregates of what the game itself reports.
- A power-up, mechanic or object does not run in the daily challenge, in a replay of a game that never had it, or in an online game the relay was not told about.

## Checklist

1. Write every text in German and English. A file that lacks one is left out.
2. Name each part `<extension id>:<name>`, in lower case.
3. Keep mechanics pure: no clock, no dice.
4. Add a test, then run `npm run typecheck` and `npx vitest run`. The golden flights must stay green.
5. For online play, put the names in the manifest and check with two clients.
6. Measure per-frame drawing.
