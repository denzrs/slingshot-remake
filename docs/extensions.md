# Extensions

The reference. For a walkthrough with runnable examples, start with [extending.md](extending.md).

An extension adds something to the game without changing the game's own files: a ticker over the field, a page in the menu, a match of your own. It is a plain object in one file. The shape of it is **experimental**: it can change between versions, and an extension is rebuilt with the game.

## What an extension can do

An extension has an id, a title and a description in both languages, and any of these things it does:

| Part | What it does | Example |
| --- | --- | --- |
| `observe` | Looks at every match that starts and shows something about it. It gets a read-only view of the match and a layer over the field. It reads, it never changes the game. | [`kill-ticker`](../src/extensions/bundled/kill-ticker.ts) |
| `page` | Adds an entry to the menu's left rail that opens a page of the menu (see "Pages of your own"). | [`planet-lexicon`](../src/extensions/bundled/planet-lexicon.ts), [`match-setup`](../src/extensions/bundled/match-setup.ts) |
| `section` | Adds a section to the title screen, a rail entry beside "Local" and "Online" that fills the content area with cards of its own while it is chosen (see "A section of the title screen"), in one or several places with a switch between them. | [`section`](examples/section.ts), [`section-places`](examples/section-places.ts) |
| `mode` | Adds a card to the launcher that plays a match of its own, a subclass of one of the game's matches. | [`heavy-planets`](../src/extensions/bundled/heavy-planets.ts) |
| `gameModes` | A game mode of your own, like Classic or the Solar System: offered in the setup and the create-room pagers, played offline and in rooms (see below). | [`double-stakes`](../src/extensions/bundled/double-stakes.ts) |
| `powerUps` | Power-ups of your own: a pickup, armed with the key, carried by the next shot (see below). | [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) |
| `helpPages`, `help`, `preview` | Pages for the help screen, a text for each power-up and anomaly, and a scene that shows it (see "Help and tutorial pages"). | [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts), [`crosswind`](../src/extensions/bundled/crosswind.ts) |
| `worldObjects` | Things in the world of your own: a mirror, a wall, a bumper, a portal pair, as real data of the world (see below). | [`mirror-walls`](../src/extensions/bundled/mirror-walls.ts) |
| `anomalies` | Anomalies of your own: a rule of the match that flies every shot with a mechanic (see below). | [`crosswind`](../src/extensions/bundled/crosswind.ts) |
| `bonuses` | Extras of your own for a kill in a versus match, beside first blood, bounty and revenge: a pure function of a plain record of the kill (see below). | [`long-range`](../src/extensions/bundled/long-range.ts) |
| `effects`, `sounds` | Effects (rings, sparks, flashes, callouts) and sounds for your power-ups and anomalies, on the display side only (see below). | [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts), [`crosswind`](../src/extensions/bundled/crosswind.ts) |
| `cpuLevels` | CPU levels of your own: a personality for a CPU seat, as numbers that tune the planner plus two pure hooks and lines to say (see below). | [`pilots`](../src/extensions/bundled/pilots.ts) |
| `rules` | Rules of your own for the rules of a game: a switch, a choice or a set, on the rules page and in a room's rules (see below). | [`thick-air`](../src/extensions/bundled/thick-air.ts) |
| `palettes`, `ships` | Colour sets for the players and ship designs, added when the game starts (see below). | |
| `avatars`, `emblems`, `roomSymbols`, `roomColors` | The symbol a player shows, a tournament team's emblem, a room's symbol and colour, which other players see online (see below). | [`badge-pack`](../src/extensions/bundled/badge-pack.ts) |
| `badges` | A small mark beside a player's name, in addition to the avatar, which other players see online ([Badges](#badges)). | [`badge.ts`](examples/badge.ts) |
| `planetStyles`, `sunKinds` | Kinds of world and of sun of your own: how a planet or a sun looks in every look, where it turns up, what it plays like (see below). | [`prism-worlds`](../src/extensions/bundled/prism-worlds.ts) |
| `looks` | A look of your own: how the playing field is drawn, chosen in Settings → Graphics (see below). | [`radar-look`](../src/extensions/bundled/radar-look.ts) |
| `settingsRows` | A row for the settings page, in one of its groups, that works like the game's own: a device preference of the extension's, never on the wire (see below). | [`settings-row`](examples/settings-row.ts) |
| `languages` | A language beyond German and English, offered in the language picker (see below). | [`language-nl`](../src/extensions/bundled/language-nl.ts) |
| `start` | Runs once when the game starts: the place to put what the player chose last time back in force. | |

The title screen is built from one list, `LAUNCHER_ENTRIES` in [`launcher-entries.ts`](../src/ui/screens/launcher-entries.ts): the rail on the left (`navigation`), the mode cards, the quick game and the daily challenge, the online cards and the tournament each have a place (a `slot`), and the game's own modes, rows and pages are entries in it like any other. The mode cards arrange themselves: up to three stand as they always did, and beyond that the rows are as even as they can be (four are two and two, five are three and two) and fill the width, so no row ends in one lonely card; the frame grows with them instead of squeezing the footer. The cards of a section are laid out the same way, except that one or two of them lie down and take half the row each, so a short row is not left a third or two thirds empty. A `page` or `mode` of an extension becomes an entry of the same kind, put into the rail or among the mode cards, and a `section` becomes an entry of the rail that has a `panel`: the cards it shows in the content area. Read that file to see what the menu is made of.

The examples sit in `src/extensions/bundled/`. They load in a development build (`npm run dev`, the tests) and are not part of a production build. They are off until the page address asks for them: `/?ext=kill-ticker`, or several at once, `/?ext=kill-ticker,heavy-planets,planet-lexicon`. An extension that is not marked `optIn` is on without being asked.

## Write one

Add a file to `src/extensions/local/` that exports an extension as its default. The build picks up every file in `local/` when it starts, and in a development build every example in `bundled/`; there is no list to keep.

```ts
import { defineExtension } from '../api';

export default defineExtension({
  id: 'shot-counter', // lower case, digits and hyphens: the name in ?ext=
  title: { de: 'Schusszähler', en: 'Shot counter' },
  description: { de: 'Zählt die Schüsse eines Spiels.', en: 'Counts the shots of a match.' },
  optIn: true,
  observe({ match, overlay }) {
    let shots = 0;
    const label = document.createElement('div');
    overlay.append(label);
    match.on((event) => {
      if (event.type === 'fire') label.textContent = String(++shots);
    });
  },
});
```

The `match` of an observer lists the players (`players()`: name, colour, team) and sends the match's events (`on`, the `GameEvent` type in [`match-types.ts`](../src/game/match-types.ts)). `overlay` is a layer over the field that lets every click through; it goes away with the match. Return a function from `observe` to clean up what you started, such as timers: it runs once when the match ends.

**The real match.** `match` is a read-only view. An observer that belongs to a match of its own (a subclass with state the view does not show) asks for the match itself:

```ts
observe({ matchOf, overlay }) {
  const mine = matchOf(MyMatch);   // MyMatch (or a subclass of it), or undefined for any other match
  if (!mine) return;               // not this extension's match: nothing to show
  overlay.append(…);               // read mine.something, listen with match.on
}
```

`matchOf(Class)` answers an instance of that class or of a subclass, otherwise `undefined`, so the check and the type go together (`matchOf(ClassicMatch)`, `matchOf(HorizonMatch)`; `Match`, `ClassicMatch`, `HorizonMatch`, `SolarMatch` and `ChallengeMatch` are in `api.ts`). `raw` is the same match whatever its class, typed as `Match`. **This is a deliberately wide door.** The view cannot change the game; the real match can: nothing stops an observer from calling a method that does. Keep to the observer rule and only read, or what you change is changed on this device alone and an online game is out of step. The rest of the context (`match`, `overlay`) stays as it was, and a match started through your own `mode` or `page` is the usual one to ask for, so you need no registry of your own to find it.

**Over a ship.** To lay something over a point of the field, ask where it is instead of working out the renderer's layout (the centred plate and its margin, the touch layout, a phone held upright with the field turned): the context has `fieldPoint(x, y)`, the point in the overlay's coordinates (CSS px from its top left corner), and `fieldScale()`, CSS px per field unit.

```ts
observe({ match, overlay, matchOf, fieldPoint, fieldScale }) {
  const ring = document.createElement('div');
  overlay.append(ring);
  const place = () => {
    const at = fieldPoint(ship.x, ship.y);   // null while there is no place (see below)
    const scale = fieldScale();
    ring.hidden = !at || scale === null;
    if (at && scale !== null) ring.style.transform = `translate(${at.x}px, ${at.y}px) …`;
    requestAnimationFrame(place);
  };
  place();
}
```

The answer is the renderer's own: it positions the ships and the rest of the field with the same function (`fieldToScreen` in [`layout.ts`](../src/render/layout.ts)), so it follows when the window, the touch layout or the turn of the field changes. Ask again each frame or after each resize, never once. It is `null` while the field has no place that stays put: before the first frame, while a menu is open over it (the picture is then stretched over the whole window), and during the killcam's camera moves. A ship's field position is in the match (`matchOf(ClassicMatch)?.world.ships`).

A page returns a `Screen`, as the game's own pages do (`menuPage` is the frame). A mode returns a match from `create(settings, app)`; the settings are the player's own, and a new game calls `create` again.

## Keeping clear of the HUD

An overlay or a match with its own top display (`ownHud`) has to stay out of what the core puts at the top of the screen: the pause button on the left and the recording mark on the right. Do not work out the margins with numbers of your own (`100vw - 132px`): the core publishes them as three CSS variables on the page's root, so every overlay inherits them.

| Variable | Is | From |
| --- | --- | --- |
| `--hud-inset-left` | How far the pause button reaches in from the left edge of the screen, with a gap: the button's own left, width and the gap. | The stylesheet (`touch.css`): the button is placed by the same variables (`--hud-pause-left`, `--hud-pause-size`, `--hud-pause-gap`), so this is where it stands, upright and on a tablet too. |
| `--hud-inset-right` | How far the recording mark in the top right corner reaches in from the right edge of the screen, counted from the screen's edge, so the margin of the field's plate is in it. | The HUD: the numbers it draws the mark with (`HUD_TOP` in [`layout.ts`](../src/render/layout.ts)), written by the renderer whenever the window or the field changes size. |
| `--hud-inset-top` | Where the HUD's top row starts, in px from the top of the screen: the line the round label is drawn on, below the notch and the plate's margin. | The same. |

```css
.my-top-bar {
  position: absolute;
  top: var(--hud-inset-top);
  left: var(--hud-inset-left);
  right: var(--hud-inset-right);
}
```

The reservation is always there, whether or not the recording mark is showing, so a display does not jump when a clip starts. The variables are set on the root before the first frame and follow every resize; in the upright phone layout the field is turned and the numbers are those of the HUD's box, not of the plate. Read them with `var()` and not once in script: they change. They describe the core's HUD only, not the controls at the foot of a touch screen.

## Pages of your own

A `page` adds an entry to the title screen's left rail that opens a page of the menu: `open(app)` returns a `Screen` (`menuPage` is the frame, `h` builds elements). The pieces the game's own pages are made of come from [`api.ts`](../src/extensions/api.ts), so a page does not copy them.

**Where the entry stands, and when it is out.** By default the entry stands in the rail after the halves and sections, among the pages, and is always shown; statistics, help and settings always stand after every page and section, at the foot of the rail in a smaller style. Three optional fields of `page` change that:

| Field | |
| --- | --- |
| `order` | A number: where the entry stands in the rail, smaller first. The game's own entries are 10 (local), 20 (online), 30 (statistics), 50 (help) and 60 (settings); the default is `EXTENSION_ORDER.navigation`, 35. The order is among the halves, sections and pages: statistics, help and settings stand after all of them whatever number a page has. Entries with the same number keep the order of the extensions. A number that is not finite leaves the extension out, with a message. |
| `group` | `{ de, en }`: a small heading over the run of entries of the rail that have this same text and stand next to each other (see [Groups, badges and a head for a section](#groups-badges-and-a-head-for-a-section)). Without both languages the heading is left out, named once on the console, and the page stays. |
| `icon()` | Returns an SVG element: the picture of the page's group on the tab bar of a phone, as `section.icon` is (see [Groups, badges and a head for a section](#groups-badges-and-a-head-for-a-section)). A group that holds only pages is a tab of its own there; the first entry of a group that gives an icon names it. Not a function leaves only the icon out, named once on the console, and the page stays. |
| `hidden()` | Returns true while the entry is out of the rail, for example `() => !onlineAllowed()` while the game is offline. It is asked each time the title screen refreshes, so keep it cheap. A hook that throws is named once on the console and the entry stays. |
| `size` | `'small'`: the entry is drawn in the small, quiet style of a utility, as `section.size` does (see [Shaping the title screen](#shaping-the-title-screen)). |

**The crew panel.** `crewSection(app)` ([`crew-section.ts`](../src/ui/screens/crew-section.ts)) is the panel the game's own setup page shows under "Spieler": the heading, one coloured ship per seat (grouped by team when teams are in play), the line "1 Mensch · 3 CPUs" and the row "Mitspieler ändern", which opens the players page. The game's setup page is built from the same function, so the two cannot drift apart. It reads `app.settings` only and knows nothing about the mode of the page it stands in.

| Member | |
| --- | --- |
| `el` | The panel. Put it into the page, for example in `aside`. |
| `item` | The row that opens the players page (`openPlayers`). Add it to the screen's `items`: the menu fills the panel's slot (`data-section="players"`) with it. |
| `update()` | Draws the ships and the line again from `app.settings`. Call it from the screen's `update`, which the menu runs after a change (and when the page is shown again after the players page). |

```ts
const crew = crewSection(app);
return {
  build: () => menuPage({ title: 'Mine', body: [], aside: [crew.el] }),
  items: [crew.item],
  update: () => crew.update(),
};
```

**What `api.ts` gives a page.** A page of your own needs no import from inside the game:

| Name | What for |
| --- | --- |
| `menuPage`, `menuGroup`, `h` | The frame of a page, a labelled group of rows (`menuGroup(title, section)`: the rows whose `section` is that name go in), and element building. |
| `MenuItem`, `Screen` | The types of a row (`action`, `choice`, `toggle`, `slider`, `segmented`, …) and of a page. |
| `openPlayers(app, options?)`, `setPlayersRows(rows)` | Opens the players page, as the crew panel's row does. `options.rows` and `setPlayersRows` put rows beside the ship count; see below. `options.teams` (`readonly TeamCount[] \| false`, `TeamCount` being `2 \| 3 \| 4 \| 5`) names the team counts the page offers next to free for all, or with `false` leaves the team choice out; see below. |
| `activeSeats(settings)`, `seatTeamsFor(settings, seats)`, `Settings` | Which seats take part and which team each is in. |
| `seatColor(seat)`, `teamColor(team, shade?)` | The colour of a seat or a team (a chosen palette and the colour-blind setting apply). |
| `t`, `tn`, `pick` | The game's own texts by key (`t('common.back')`), a count in the right form (`tn('lineup.human', 2)`), and a `{ de, en }` pair in the language in force (`pick(text)`, or `localized`). Never read `text[getLang()]`. |

**Limiting the teams of the players page.** Without a second argument the page offers free for all, 2 teams and 3 teams, and 4 teams and 5 teams where the seat limit holds two ships a team at the least: 4 while `seatLimit()` is 8 or more, 5 while it is 10 (see the seat-limit paragraph under [What decides which extensions are on](#what-decides-which-extensions-are-on)). A match that plays only two teams passes `{ teams: [2] }`: the choice then shows "Free for all" and "2 teams", and a game last set to three teams is dealt out to two (`balanceTeams`) when the page opens, so the page never shows a state it cannot produce. A game set to a count the page does not offer is dealt to the largest count it does. A count the seat limit does not allow is left out, as an unknown count is: `{ teams: [2, 5] }` offers 2 with six seats and 2 and 5 with ten. An empty list, or one with no count the seat limit allows, counts as not given. The option belongs to that one page: nothing is stored in `Settings`, nothing is sent, and the game's own setup page and every other call are unchanged. (An online room's lobby offers two teams only, a tournament keeps its team sizes, and neither needs the option.)

**Rows beside the ship count.** `options.rows` is a function `(app) => MenuItem[]`. Its rows stand in the roster's heading right after "Ships · 4/10", and ↑/↓ visit them between the team choice and the first ship. `setPlayersRows(rows)` does the same for every players page whose caller gave no `rows`, the one the game's own setup page opens included; call it once, before that page is opened, and with `null` to take the rows away. `rows: () => []` on a call means none, whatever was set. The function is asked each time the page is built (and again when a ship is added or removed), so a row can depend on free for all or teams; it has to be cheap and leave the settings alone. A row's own `section` is ignored. Its `set` may change `seats`, `seatTeams` and `teamMode` and call `app.menu.rebuild()`: the page shows the new crew and the focus stays on the row. A `choice` there is its value between two arrows, with the label for screen readers only. A function that throws is named once on the console and the page opens without the rows. An online room's lobby and the crew of a tournament are other pages and have no such rows.

```ts
// my-ext: one row that seats a game of a size at once.
const sizeRow = (app: App): MenuItem => ({
  kind: 'choice', label: pick({ de: 'Größe', en: 'Size' }),
  options: [2, 3, 4, 5].map((n) => ({ value: n, label: `${n}v${n}` })),
  get: () => sizeOf(app.settings),
  set: (n) => { seat(app.settings, n as number); app.settingsChanged(); app.menu.rebuild(); },
});

openPlayers(app, { teams: [2], rows: (app) => [sizeRow(app)] }); // this page
setPlayersRows((app) => [sizeRow(app)]);                         // every page opened without `rows`
```


`{ teams: false }` is the page for a match without teams: no row for free for all or teams, one roster without team columns, and the crew drawn as free for all whatever `teamMode` holds. `teamMode` and `seatTeams` of the settings are the player's, shared with every other mode, so the page neither changes nor stores them (it does not deal the ships out with `balanceTeams`, and a seat added there takes no team). Other parts of the app that read them, `crewSection` among them, still show the player's team setup.

```ts
import { openPlayers } from './api';

// from the extension's own setup page
run: () => openPlayers(app, { teams: [2] }),
// a match that is always played free for all
run: () => openPlayers(app, { teams: false }),
```

**Starting a match from a page.** `app.settings` is what the player has set (seats, teams, rules); a page may read it and, like the game's own pages, change it and call `app.settingsChanged()`. `app.startMatch(make, options?)` plays a match of your own: it closes the menu and calls `make` with a copy of the settings, and `make` returns a match, usually a subclass of one of the game's (`ClassicMatch`, `SolarMatch`). A rematch on the game-over page calls `make` again. `options.newGame` is what "Neues Spiel" in the pause menu runs for this match: push your own setup page with `app.menu.push(...)`, or start the match again. Without it the pause menu shows no "Neues Spiel", because the setup page of a game mode would replace your match with that mode's. `options.title` is what the pause page calls the match above "Pause" (a `{ de, en }` text or a plain string, read when the page is built, so a language change is followed); without it the page names the game mode your match is built on, so a subclass of `ClassicMatch` would say "Klassisch". (`app.ownMatch` holds the options while such a match is on screen; the pause menu reads it.) Call `newMatch()` on the match before returning it, as the `mode` examples do. Such a match stays on this device (no room, no statistics) and flies under the mechanics of extensions. The same `startMatch` is what a `mode` card calls, with a `newGame` that plays the mode again from the player's settings and the extension's `title`; a page gives you the choice of rules before it starts.

[`match-setup`](../src/extensions/bundled/match-setup.ts) is the example of the whole chain: an entry in the rail, a page that picks a rule, shows `crewSection` and starts a subclass of `ClassicMatch` with `app.startMatch`, giving it a `newGame` and a `title` (`/?ext=match-setup`). `tests/extensions/match-setup.test.ts` runs it from the entry to the match.

## A section of the title screen

A `page` opens a new screen. A `section` keeps the player on the title screen: it adds an entry to the rail that, when chosen, fills the content area with cards of its own, the way "Local" and "Online" do. Use it when an extension has several modes or doors of its own that belong beside the game's two halves rather than behind one rail entry.

```ts
import { defineExtension, modeArt, pick, prepareModeScreen } from '../api';

export default defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: '…', en: '…' },
  section: {
    title: { de: 'Arena', en: 'Arena' },
    order: 15,                                   // between local (10) and online (20)
    items: (app) => [
      { kind: 'action', label: pick({ de: 'Klassisch', en: 'Classic' }), hint: pick({ de: '…', en: '…' }), icon: () => modeArt('classic'), run: () => app.menu.push(prepareModeScreen(app, 'classic')) },
      { kind: 'action', label: pick({ de: 'Räume', en: 'Rooms' }), hint: pick({ de: '…', en: '…' }), run: () => app.openLobby('rooms', { mode: 'my-ext:arena' }) },
    ],
  },
});
```

A section that has things to play on this device and things to play online can say so with `places` instead of `items` (see [Places in a section](#places-in-a-section)).

| Field | |
| --- | --- |
| `title` | `{ de, en }`: the text of the rail entry and the heading over the cards. Needs both languages. |
| `order` | A number: where the entry stands in the rail, smaller first. The game's own entries are 10 (local), 20 (online), 30 (statistics), 50 (help) and 60 (settings); the default is `EXTENSION_ORDER.section`, 25, right after online. Statistics, help and settings always stand after every half, section and page. Entries with the same number keep the order of the extensions. A number that is not finite leaves the section out, with a message. |
| `hidden()` | Returns true while the entry is out of the rail, for example `() => !onlineAllowed()` while the game is offline. It is asked each time the title screen refreshes, so keep it cheap. A hook that throws is named once on the console and the entry stays. |
| `group` | `{ de, en }`: a small heading in the rail over the run of entries with this same text that stand next to each other, and the first part of the line over the title of the section's head. |
| `icon()` | Returns an SVG element: the picture of the section's group on the tab bar of a phone (see [Groups, badges and a head for a section](#groups-badges-and-a-head-for-a-section)). The first entry of a group that gives one names it. |
| `badge()` | Returns `{ de, en }` or `null`: a short word in the mono font after the label of the entry, in the accent colour. Read each time the rail is built. |
| `description` | `{ de, en }`: one sentence under the title of the section's head. |
| `items(app)` | Returns the cards, as rows of the menu. It is called each time the title screen is built (a change of language builds it again), so read texts with `pick(text)` inside it and not once outside. The `section` of each row is set by the title screen, and a `hidden` of a row's own still applies. A row with an `icon` and a `hint` looks like the game's own mode cards; the cards fill their rows evenly as the game's own do. Give `items`, `places`, `panel` or `blocks`, one of them. The `label` and the `badge` of a row may be functions (see [Words that follow something](#words-that-follow-something)). |
| `panel(app)` | Returns a part of the extension's own, `{ el, items, update?, dispose? }`, in the place of the cards (see [A panel in place of the cards](#a-panel-in-place-of-the-cards)). |
| `strips(app)` | Returns a second list under the cards, drawn as the game draws its quick game, daily challenge and tournament: low cards with the picture on the left, side by side and filling the width (see [Strips under the cards](#strips-under-the-cards)). Called when `items` is. A section with `places` gives `strips` on each place instead, and a section with a `panel` gives none. |
| `blocks` | A list of groups of cards, each under a small heading, instead of `items` (see [Groups of cards under headings](#groups-of-cards-under-headings)). |
| `places` | A list of places, each with its own cards, instead of `items` (next part). |
| `size` | `'small'`: the entry is drawn in the small, quiet style of a utility (see [Shaping the title screen](#shaping-the-title-screen)). It keeps the place and the behaviour of a section. |

**How it behaves.** The entry is selected in the rail while its section is open. Choosing it shows its cards and hides those of the game's halves; choosing "Local" (or Escape on the cards) brings them back. The content enters from the side the entry stands on, the frame reserves the height of the tallest section, and the arrow keys and the focus work as they do for the halves: right from the entry enters its cards, left from a card goes back to the entry. The chosen section is remembered for the next time the title screen is built; one that is gone then (the extension is off, `hidden` is true, the entry is filtered out) opens on "Local", or on the first half or section of the rail when a build has left "Local" out (see [When a build leaves a half out](#when-a-build-leaves-a-half-out)). The entry is an entry of the title screen's `navigation` slot like the halves, so `setEntryFilter` can leave it out and the game's own halves alike (it matches `entry.id`, which is `ext:<extension id>` for a section).

**What it does not do.** The game's own modes stay in "Local" unless a section takes their cards with `launcherCards` (see below). A section is local to the device: nothing of it goes over the wire, the relay's manifest does not list it, and a room does not know it. A cards' `run` can open anything a page can, including the online lobby locked to a mode of yours (see [A lobby for your mode](#a-lobby-for-your-mode)).

**Not well formed.** A section without a title in both languages, with more than one of `items`, `places`, `panel` and `blocks` or with none of them, or with an `order` or `hidden` of the wrong kind, is left out and named once on the console; the extension stays, with whatever else it does. The same goes for `places` that are not a list or are empty, a place without an `id` or with one that another place has, a place without a title in both languages, and a place whose `items` is not a function (or that gives `items` and `blocks`). `blocks` that are not a list, are empty, or hold a block with a `title` that lacks a language, a `layout` that is neither `'cards'` nor `'strips'` or an `items` that is not a function leave the section out the same way. A `size` that is not `'small'` leaves only the size out. An `items` that throws, or returns something that is no list, leaves the area empty and is named once on the console; the section can still be chosen and left, and the rest of the title screen is as it was.

**What `api.ts` gives it.** Besides the names of [Pages of your own](#pages-of-your-own): `modeArt(kind)` is the picture of one of the game's cards (`'classic'`, `'horizon'`, `'solar'`, `'quick'`, `'daily'`, `'rooms'`, `'create'`, `'code'`, `'tournament'`, …; `ModeArt` is the type of the names), and `prepareModeScreen(app, mode)` returns the game's setup page for a game mode, to push with `app.menu.push(...)`. `launcherCards(app, slot, ids?)` returns the game's own cards of one place of the title screen, to put among the cards of a section (`LauncherCardSlot` is the type of the names; with `ids`, only the entries of that place whose id is listed, in the order the place has them: `launcherCards(app, 'daily', ['daily'])` is the daily challenge alone, and an id the place does not have is ignored): `'modes'` (the three mode cards of "Local"), `'daily'` (the quick game and the daily challenge), `'online'` (find a room, open a room, join by code) and `'tournament'`. They are the entries the title screen itself builds, so a card does what the game's own does (the quick game picks a game and starts it, an online card asks for the online features first), and a build's `setEntryFilter` leaves out the same cards of them. Call it inside `items`, as for any card, and the cards are shown as long as the section, and the place of it, is open. `tests/extensions/section.test.ts` shows each part; [`section.ts`](examples/section.ts) and [`section-places.ts`](examples/section-places.ts) are the whole examples.

### Groups, badges and a head for a section

A rail with several sections of different kinds (played against others, played alone, things to build) reads as a column of equal words. Three optional fields of `section` (and `group` of `page`) say more, without changing anything for an extension that leaves them out.

```ts
section: {
  title: { de: 'Arena', en: 'Arena' },
  group: { de: 'Gegeneinander', en: 'Versus' },     // a heading over the run of entries with the same group
  badge: () => ({ de: 'online', en: 'online' }),      // a word after the label; null for none
  description: { de: 'Wer zuletzt fliegt, gewinnt.', en: 'The last ship flying wins.' },
  places: [ /* … */ ],
},
```

- **Groups.** Entries of the rail that have the same `group` text and stand next to each other (in the order of the rail) get one small heading above the first of them. An entry without a group (the game's own have none) ends a run, so the same text twice with another entry between makes two headings. An entry that is out of the rail now (`hidden()`) neither breaks a run nor carries the heading: the next entry of the run does. On a phone the entries stand in a grid and the headings are left out.
- **A compact rail.** A rail that has a group, or more than four entries (the utilities not counted), is set smaller on every width but a phone's: type of about 21px in rows of 40px, the headings with their space above and none below, the first one on the line of the path over the title of the section, and the title of the open section (30px) the largest word of the menu. Six sections, a page and the utilities then fit a laptop's window (1440 × 790, 1024 × 768) under the wordmark without the screen scrolling; a section with more cards than a row holds is set a little closer there too. A rail without groups and with up to four entries, and the title screen of the game's own halves, keep the size they have always had. Choosing a section moves the focus to its cards without scrolling the screen.
- **Kinds.** Each entry of the rail has a kind and carries the class of it: `launcher__entry--half` ("Local", "Online"), `--section`, `--page` and `--utility` (statistics, help, settings). The look goes by kind, never by position. Halves and sections are drawn alike on every width, in the grid two to a row on a phone; a page keeps its small look on a phone; the utilities stand after all the others, set off from them, in a smaller style. (On a phone the utilities are the icons up by the wordmark.) The order of the rail is the kind first (utilities last), then `order`.
- **Badge.** `badge()` is asked each time the rail is built (so each time the title screen is built or a language changes). A word is short: it stands in the rail beside the label. A `badge` that is not a function leaves only the badge out; one that throws, or returns anything but a text in both languages or `null`, shows none (a throw is named once on the console).
- **The head.** The head of the content area shows a line over the title, the `group` and the title of the open place joined with " / " as the setup pages join theirs ("Versus / Local"; a section with one place shows the group alone, a section without a group the place alone, and with neither there is no line), then the title with the switch of its places, then the `description` under them. The line follows the place as it changes, and it is shown for the sections of extensions only: the game's two halves have their heading alone.
- **A phone.** With no group in the rail a phone keeps its grid of entries above the content, every half and section drawn alike. When some entry has a group, the groups become a bar of tabs at the foot of the screen (the group's text, and the `icon` of its first entry that gives one) and the entries of the open group a row of buttons at the top of the content, three to the width and the rest scrolling sideways. A half or section without a group is a tab of its own, named by its label; a page with a group stands in the row of that group (when the group has a half or section), and a page without one in every row. A group whose entries are all pages is a tab of its own too (its text, and the `icon` of its first entry that gives one: `page.icon`); choosing it opens the first page of the group, and with more than one page the row of its pages stays at the top when the page is closed, so that each can be opened, with no cards under it. Choosing a tab opens its first half or section; the tab of the open section is marked. Statistics, help and settings are the icons beside the wordmark, as they are without groups. The tab bar comes first in the focus order, then the row of entries, then the cards; the arrows follow the layout. The bars that stand at the foot of the window (the hint to install the game, a seasonal strip) stand on the tab bar while it is shown, so that it can be tapped; a bar of an extension that is fixed to the foot does the same with `bottom: var(--foot-bar-bottom, <its usual>)`.
- **Not well formed.** A `group` or `description` without both languages, or a `badge` or `icon` that is not a function, leaves only that field out, named once on the console (`group` and `icon` of a `page` too); the section and the page stay. An `icon` that throws or returns anything but an element shows the tab without a picture (a throw is named once).

[`section-places.ts`](examples/section-places.ts) shows them; `tests/extensions/section.test.ts` and `tests/ui/title-sections.test.ts` run each part.

### Places in a section

A section whose cards belong in two or more groups (what is played on this device and what is played online, say) gives `places` in place of `items`: each place has a short title and cards of its own, and the head of the content area shows a switch with a button for each place.

```ts
import { defineExtension, launcherCards } from '../api';

export default defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: '…', en: '…' },
  section: {
    title: { de: 'Arena', en: 'Arena' },
    places: [
      { id: 'local', title: { de: 'Lokal', en: 'Local' }, items: (app) => [...launcherCards(app, 'modes'), ...launcherCards(app, 'daily')] },
      { id: 'online', title: { de: 'Online', en: 'Online' }, items: (app) => [...launcherCards(app, 'online'), ...launcherCards(app, 'tournament')] },
    ],
  },
});
```

| Field of a place | |
| --- | --- |
| `id` | A text that is not empty, and one that no other place of the section has. The chosen place is remembered under it. |
| `title` | `{ de, en }`: the text of the button in the switch. Needs both languages. |
| `items(app)` | Returns the cards of this place, as `items` does for a section: called each time the title screen is built, the `section` of each row set by the title screen. A throw leaves this place empty and is named once on the console; the other places stay. |
| `strips(app)` | Optional: the strips under the cards of this place, as `strips` of a section (see [Strips under the cards](#strips-under-the-cards)). |

**How it behaves.** The first place is open when the section is chosen. The switch stands in the head of the content area, next to the heading (each place a button in the display font), with the keys it answers to (`‹ Q`, `E ›`) beside it, as the online lobby's pager does. Q and E move to the previous and the next place from anywhere on the title screen while the section is open, and the left and right arrow do while the focus is on the switch; past the last place the next goes round to the first. The focus goes to the button of the place that opens. A click on a button chooses its place. Each place has an area of its own on the screen, so its cards fill their rows evenly whatever the other places hold, and the frame reserves the height of the tallest place. The place the player left a section on is remembered like the section: the next title screen of the same page opens on it, and a place that no longer exists (the extension changed) opens on the first. A section with one place has no switch, and the keys do nothing.

### Strips under the cards

The game's own "Local" half has its three mode cards in a row and the quick game with the daily challenge as long, low strips under them; "Online" has the tournament as one such strip under its three cards. A section's cards are one list in one grid, so the same four cards would be two rows of two big cards. `strips` gives a second list that is drawn the game's way: under the cards, in a row of its own, each strip low with the picture on the left and the words beside it.

```ts
places: [
  {
    id: 'local',
    title: { de: 'Lokal', en: 'Local' },
    items: (app) => launcherCards(app, 'modes'),              // three cards in a row, as the game's own
    strips: (app) => launcherCards(app, 'daily', ['quick']),  // one long strip under them
  },
  {
    id: 'online',
    title: { de: 'Online', en: 'Online' },
    items: (app) => launcherCards(app, 'online'),
    strips: (app) => launcherCards(app, 'tournament'),
  },
],
```

A section with `items` gives `strips` beside it; a section with `places` gives it on each place (a `strips` on the section itself is left out then). It is called when `items` is, each time the title screen is built, and its rows are the rows of any card: the `section` of each is set by the title screen, a `hidden` of a row's own still applies, and a row with an `icon` and a `hint` is drawn as the game's strip is (the picture on the left, the title, the hint under it).

**How it behaves.** One strip takes the whole width, two take half each, and three or more fill their rows evenly (three are two and one). The strips do not count for the layout of the cards: three cards stay a row of three, and the place keeps its own switch, focus and height. The strips stand under the cards and are shown and hidden with their place. The focus goes down from the cards into the strips and back up, as on the game's "Local" half, and left from a strip goes to the rail. A place with no strips has no row under its cards. On a phone the strips stand under the cards, one to the width, as the game's do. The game's own halves look as they did.

**Not well formed.** A `strips` that is not a function is left out and named once on the console; the section and its cards stay. A `strips` that throws, or returns something that is no list, leaves the strip row empty and is named once.

### A panel in place of the cards

A section shows cards. A section that needs more (a list of rooms beside panels of its own, a form, the seats of a room) gives a `section.panel(app)` in place of `items` and `places`:

```ts
import { defineExtension, roomListBlock, type App } from '../api';

export default defineExtension({
  id: 'my-ext',
  title: { de: 'Räume', en: 'Rooms' },
  description: { de: 'Offene Räume.', en: 'Open rooms.' },
  section: {
    title: { de: 'Räume', en: 'Rooms' },
    panel: (app: App) => {
      const list = roomListBlock(app);
      return { el: list.el, items: list.items, update: list.update, dispose: list.dispose };   // a part of the lobby has this shape
    },
  },
});
```

`panel(app)` returns `{ el, items, update?, dispose? }`, the same shape as the lobby's parts ([the lobby's parts](#the-lobbys-parts)), so one part, or several in one element, are the panel:

- `el` is drawn in the content area of the title screen, under the heading of the section, where the cards of another section stand. The extension owns what is inside; the title screen shows and hides the element with its section, and does not touch the element's own `hidden`.
- `items` are rows of the menu (cards and the other kinds of rows), drawn under `el` and joining the title screen's keyboard and controller navigation: the arrows move into them from the rail and between them, left goes back to the rail. Leave it empty for a panel whose buttons are its own: they take the focus by Tab and Enter as any button does. Choosing the section moves the focus to the first row, or to the first button of `el` when there is no row.
- `update()` runs each time the title screen refreshes (`app.menu.refresh()`, a resize, a change of language), so a panel reads what it shows from outside there. A panel that follows something by itself, as the lobby's parts follow the session, needs nothing here.
- `dispose()` runs when the title screen is left or built again. The next build calls `panel(app)` again, so read texts with `pick(text)` inside it.

The panel is the section's whole content: the heading and the description stay (they are the section's `title` and `description`), the cards, the strips and the switch of places are not drawn. A section gives one of `items`, `places` and `panel`: with more than one the section is left out, with a message on the console; `strips` next to a `panel` is left out and named once. A `panel` that is not a function, that throws, or returns something without an element `el` leaves the area empty and is named once; a throw in `update` or `dispose` is named once and the screen goes on.

`tests/extensions/online-screens.test.ts` is the test; [`online-page.ts`](examples/online-page.ts) is a section whose panel is the whole of online play.

### When a build leaves a half out

`setEntryFilter((e) => e.id !== 'local' && e.id !== 'online')` takes the game's two halves out of the rail, and a section can then be what the title screen is about. The title screen opens on "Local" while it stands in the rail, otherwise on the first half or section of the rail (the sections whose entry is hidden at that moment do not count), with its entry selected, and Escape on the cards goes back to that same one: from the first section it stays where it is. A section that was chosen and is gone on the next visit falls back the same way.

### Groups of cards under headings

A section that has two kinds of cards (modes and challenges, say) gives `section.blocks` instead of `items` and `strips`: a list of blocks, each with a small heading and its cards. A place of a section gives `place.blocks` the same way.

```ts
section: {
  title: { de: 'Arena', en: 'Arena' },
  blocks: [
    { title: { de: 'Modi', en: 'Modes' }, items: (app) => modeCards(app) },
    { title: { de: 'Herausforderungen', en: 'Challenges' }, layout: 'strips', items: (app) => challenges(app) },
  ],
},
```

| Field of a block | |
| --- | --- |
| `title` | `{ de, en }`: the small heading over the block. Without it the block has none. |
| `layout` | `'cards'` (the default): the cards are drawn as the game's mode cards are, filling their row evenly. `'strips'`: low cards with the picture on the left, as the quick game and the daily challenge are (see [Strips under the cards](#strips-under-the-cards)). |
| `items(app)` | Returns the rows of the block, as `items` does for a section: called each time the title screen is built, the `section` of each row set by the title screen, a `hidden` of a row's own still applying. A throw leaves the block empty and is named once on the console. |

**How it behaves.** The blocks stand one under the other in the order of the list. A block with no card in it is left out with its heading. The focus moves from block to block as it moves from the cards to the strips on the game's own halves: the arrows follow the layout, and the first block holds the cards that take the focus when the section opens. A section with `blocks` gives no `strips` (one on the section or the place is left out, with a message: give a block with the layout `'strips'`). Each block is an element with `data-part="block"` and `data-layout`, its heading `data-part="block-title"`, its cards `data-part="cards"` or `"strips"`.

### Words that follow something

The `label` and the `badge` of a card, a strip and a row of a block may be functions that return the text. They are read when the title screen is built and again on every `app.menu.refresh()`, so a badge that counts something ("3 open") follows it once the extension has said that it changed:

```ts
section: {
  title: { de: 'Arena', en: 'Arena' },
  // The rail entry's own badge is read again the same way.
  badge: () => ({ de: `${open()} offen`, en: `${open()} open` }),
  items: (app) => [
    { kind: 'action', label: () => pick({ de: `Räume (${open()})`, en: `Rooms (${open()})` }), run: () => app.openLobby('rooms') },
  ],
},
// somewhere the count changes:
app.menu.refresh();
```

A function that throws, or returns something that is not a text, keeps the text it gave last and is named once on the console. The rail's `badge()` already returned `null` for none; for a card, an empty text shows no tag.

**A tag on a card.** A card (an action with an `icon`) draws its `badge` as a small tag in a corner: `{ kind: 'action', label, hint, icon, badge: pick({ de: 'neu', en: 'new' }), run }`. `badgeTone` picks its colour from the game's palette: `'accent'` (the default), `'online'` or `'muted'`. A row without an `icon` draws the badge after its label, as the rail does.

### Shaping the title screen

**A part in the header.** `header` puts something beside the wordmark: a player's level, a status.

```ts
defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: '…', en: '…' },
  header: {
    order: 10,
    part: (app) => {
      const el = h('span', null, '');
      return {
        el,
        items: [{ kind: 'action', label: pick({ de: 'Stufe', en: 'Level' }), run: () => app.menu.push(levelPage(app)) }],
        update: () => { el.textContent = pick({ de: `Stufe ${level()}`, en: `Level ${level()}` }); },
      };
    },
  },
});
```

`Extension.header` is `{ order?, part }`; the fields are `header.order` and `header.part(app)`.

| Field of `header` | |
| --- | --- |
| `order` | A number, smaller first; 50 when left out. Parts with the same number keep the order of the extensions. A number that is not finite leaves the part out, with a message. |
| `part(app)` | Builds the part each time the title screen is built (read texts with `pick(text)` here): `{ el, items?, update?, dispose?, phone? }`. `el` stands in the line of the wordmark, after it and before the game's own icons; `items` are rows of the menu that stand after `el` and join the title screen's keyboard and controller navigation; `update` runs on every `app.menu.refresh()`; `dispose` runs when the title screen is built again or left. A part that throws, or returns no `el`, leaves the header without it and is named once on the console. |

The game's own room slot (see [Keeping the room while the player browses the menu](#keeping-the-room-while-the-player-browses-the-menu)) is a line of its own under the wordmark's, so the order of the parts is among the parts.

**A part on a phone.** From 760 px down a part stands on a line of its own under the wordmark, as `phone: 'line'` (the default) says. A small part, such as a ring with a number, costs a whole line there. `phone: 'icons'` in what `part(app)` returns keeps it in the wordmark's line instead, before the icons of statistics, help and settings; the wordmark gives way to it as it does for the icons. The wordmark leaves room for about 48 px for each such part, so make it as wide as an icon (40 px). A part that asks for `'icons'` and one that does not can stand together: the first stays in the line, the other takes a line of its own. A value that is neither stands on a line of its own and is named once on the console.

```ts
header: { part: (app) => ({ el: myRing(), phone: 'icons' }) },
```

**The ticker.** The title screen's ticker of tips and facts stands under the wordmark's line. A build that embeds the game can say where, with `setTickerPlace(place)` from `api.ts`, before the title screen is built:

| Place | Where the ticker stands |
| --- | --- |
| `'header'` | In a line of its own under the wordmark's. The default. |
| `'brand'` | In the wordmark's line, in the room left between the wordmark and the parts and icons, one line high; its label and its arrows stay. A phone has no room there: the ticker stands in the `'header'` line while the window is that narrow. |
| `'foot'` | Over the foot, in the width of the frame. |
| `'none'` | Nowhere: the game builds no ticker. |

A value that is none of these leaves the setting as it was and is named on the console. The ticker carries `data-part="ticker"` wherever it stands.

An extension that wants the tips in a page of its own or in a header part says `'none'` and builds one: `titleTicker(app)` returns `{ el, dispose }`, the same ticker (tips, or the relay's facts where there is a relay that keeps statistics and the player has them on, with its label, its arrows and its keyboard). Put `el` where you like and call `dispose` where the page or the part is disposed: it stops the ticker's timers.

```ts
import { defineExtension, h, setTickerPlace, titleTicker } from '../api';

setTickerPlace('none');
defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: '…', en: '…' },
  section: {
    title: { de: 'Mein Modus', en: 'My mode' },
    panel: (app) => {
      const ticker = titleTicker(app);
      return { el: h('div', null, ticker.el), items: [], dispose: ticker.dispose };
    },
  },
});
```

**The foot.** The foot of the title screen holds the keys line, the language switch, the credits block (credit line, version tag, privacy and terms links) and the coffee or dev link. A build that embeds the game can say where the credits and the language switch stand, with `setTitleFootPlace(place)` from `api.ts`, before the title screen is built:

| Place | Where they stand |
| --- | --- |
| `'foot'` | In the foot, in the row under the content. The default. |
| `'rail'` | In a block under the rail's last entry, in the rail's width, at the bottom of the frame (`data-part="rail-foot"`); the content takes the frame's whole height beside it. The foot keeps the keys line and the coffee or dev link. The language switch stays a row of the menu, after the rows of the content in the order of the keyboard. A phone has no rail beside the content: both stay in the foot there, and go back to the rail when the window is wide again. |
| `'none'` | Nowhere: the game builds no foot (no credits, no keys line, no coffee or dev link) and no language row, so the keyboard has no row that nobody sees. The language is still in the settings. |

A value that is none of these leaves the setting as it was and is named on the console. The credit and the privacy and terms links are the player's way to the legal pages: a build that says `'none'` shows them itself (`setLegalPages` gives it the texts), or leaves its players without them.

```ts
import { setTitleFootPlace } from '../api';

setTitleFootPlace('rail');
```

**Statistics, help and settings in the header.** A build that embeds the game can say `setUtilityPlace('header')` (from `api.ts`, before the title screen is built). The three entries leave the rail and are the icons beside the wordmark on every width, as they are on a phone. The default is `'rail'`. A page of an extension can open the pages itself: `openStatistics(app)` (nothing opens in a build without a relay, which has no statistics), `openHelp(app)` and `openSettings(app)`.

**Small entries.** `section.size` and `page.size` take `'small'`: the entry is drawn like statistics and help (small type, no capitals, a quiet colour). It keeps its kind: its place in the rail, its tab on a phone and what choosing it does.

**What a stylesheet may go by.** The class names of the title screen are internal and may change. These are kept, and `TITLE_SCREEN_PARTS`, `TITLE_SCREEN_ATTRIBUTES`, `TITLE_SCREEN_KINDS` and `TITLE_SCREEN_PROPERTIES` in `api.ts` list them (`tests/ui/title-shape.test.ts` checks them against the screen).

| Attribute | Where |
| --- | --- |
| `data-entry` | Every row of the rail, tab of a phone and card. The id of the extension (a section's rail entry and its cards carry the same one), or of the game's own entry (`local`, `online`, `stats`, `help`, `settings`, a mode such as `classic`). |
| `data-kind` | The kind of the rail entry it stands for: `half`, `section`, `page` or `utility`. |
| `data-size` | `small` on an entry whose extension asked for it. |
| `data-part` | `launcher` (the frame), `header`, `brand` (the line of the wordmark), `wordmark`, `ticker` (the ticker, wherever it stands and in the one `titleTicker` builds), `header-parts` and `header-part` (a part of an extension, with its `data-entry`), `rail`, `content`, `content-head`, `blocks`, `block` (with `data-layout`), `block-title`, `cards`, `strips`, `panel` (the element of a section's panel), `room-badge` (the header line of a kept room), `foot` and `rail-foot` (the block of the credits and the language at the bottom of the rail, only with `setTitleFootPlace('rail')`). |

| Custom property | What it sets |
| --- | --- |
| `--entry-accent` | The accent colour of an entry: its selected row in the rail, its badge, the selected card. |
| `--rail-size` | The type size of the rows of the rail. |
| `--rail-row-height` | The least height of a row of the rail. |
| `--card-radius` | The radius of a card's corners. |
| `--wordmark-size` | The type size of the wordmark. Unset, it is the game's own size for the window (`clamp(76px, min(10vw, 17vh), 144px)` on a wide window, smaller on a phone, where it also gives way to the icons). A seasonal decoration of the wordmark follows the size. |

Set them on any of these elements, for example `[data-entry="my-ext"] { --entry-accent: #7fe3cf }` gives a section its own colour in the rail and on its cards, `[data-part="rail"] { --rail-size: 22px }` sets every row of the rail and `[data-part="brand"] { --wordmark-size: 64px }` makes the wordmark smaller. [`title-shape.ts`](examples/title-shape.ts) shows the header part, blocks, a tag and a live badge together.

## A single-player run of your own

A mode can return a `ChallengeMatch` (the daily challenge's kind of match: one pilot, stationary targets, a limited number of shots, sector after sector) and change what makes a run what it is, by subclassing it:

| What | How |
| --- | --- |
| Where the worlds come from | override `makeSector(index)`. By default a world is built from the sector's description in the `Challenge` (`buildSector`); a run can hand back endless waves, fixed levels or a world laid out by hand. A run that is not the daily asks for its worlds anew on a retry |
| How many sectors | override `sectorCount()`; 0 is a run that goes on until its objective ends it |
| What a sector asks and pays | set `objective` ([`objective.ts`](../src/game/objective.ts)): `verdict` (when a sector is over: `cleared`, `outOfShots`, `selfHit`), `points` (what a hit pays), `bonus` (what a sector pays when it ends), `endsRun` (whether that ends the whole run). The default, `CLEAR_TARGETS`, is the daily challenge's own |
| What the run is called | override `heading()`: the title and the line under it, in the field's heading and on the pause page |
| What its rounds are called | override `roundNames()`: any of `label(n)` (the top block and the pause page, "Wave 3"), `cleared` (the banner's title after a cleared round), `bonus(n)` (the bonus in that banner), `next` (the key hint under it) and `count(n)` (the result card). Shown as given, in the language in force; one left out stays the game's own ("sector") |
| Whether it is the day's | set `reportsAsDaily = false`. A run that does is recorded as the daily result and ends on the daily's card; one that does not never touches the daily's records or board |
| How it ends | give the mode an `end(app, match)` that returns a `Screen`. Without one a run ends on a plain result card (`runResultScreen`: title, score, sectors cleared, fly again) |

The score of a run is `total`, the pilot's points: what the objective pays for hits and sectors.

## Remembering things

`extensionStore(id, { version, fallback, check, migrate? })` ([`extension-store.ts`](../src/data/extension-store.ts)) gives an extension one blob of JSON under a key of its own, with a version: `read()`, `write(value)` (false when it was not kept: storage blocked or full, or over 200 KB), `clear()`. A stored value of an older version goes through `migrate`; one that is broken, of a newer version or turned down by `check` is replaced by `fallback()`. Without working storage the value is kept for the visit.

## A world laid out by hand

`layoutSector({ planets, holes?, pilot, targets, shots, rules? })` (in [`sim/challenge.ts`](../src/sim/challenge.ts)) makes a sector with everything where it was put, in place of one grown from a seed: return it from `makeSector`. A planet takes a place, a size, and optionally a density, a style (as given) and a seed for its looks. `layoutProblems` says in words what is wrong with a layout (a target in a planet, outside the field, no target, no shot); `layoutSector` throws on one. The targets are not proven reachable by default, so `solutions` is empty: that is up to whoever lays the sector out, or to the proof below.

### Proving a world

`proveSector(sector, options)` ([`sim/challenge.ts`](../src/sim/challenge.ts)) flies real shots to find a way to each target and returns a `SectorProof`: per target `reachable` and a witness `shot` (`angle`, `power`) with the `window` in degrees that still hits, the `unreachable` targets, and `problems` in words (`Target 2 cannot be reached with these rules.`). It is pure and deterministic, and bounded: at most `budget` flights (6000 by default, about half a second when nothing is found; the witnesses' windows add up to 18 each). It sweeps a grid of angles and powers (`angleStep`, `powers`), then closes in on the places where a shot passed closest to a target; shots a sector already knows (`sector.solutions`) are tried first, one flight each. A witness is a real shot, so *reachable* is certain; *unreachable* is only "no shot found", and `complete` is false when the budget ran out before the search was through (the message then says so).

The proof flies the sector's own rules with `options.rules` laid over them, which is where mechanics from outside come in: `{ extra: true }` lets the mechanics of extensions act (as in a run that is not the daily), `extraAnomalies: ['mine:wind']` names the anomalies the match plays by. A world that a mirror makes solvable is proven with the mirror, one that a wall of its own makes impossible is reported.

- **Riders.** `riders: ['mine:ghost']` tries each power-up of an extension, in this order, for a target no plain shot reaches. The first that unlocks it is named in the witness (`shot.rider`, `Solution.rider`) and in `notes` (`Target 2 can only be reached with the power-up mine:ghost.`). It is a fact the author may want to act on, not a problem (hand the rider out by `loadout`, or move the target). A target a plain shot reaches never names a rider; the game's own power-ups are not tried.
- **Targets in a row.** A target that is only reachable once another is down has `shot.after` (the targets to clear first) and a note.
- `layoutSector(layout, true)` (or `layoutSector(layout, options)`) keeps the witnesses in `solutions`. `checkLayout(layout, options)` is the editor's call: `layoutProblems` and the proof in one, never throws, and returns `{ problems, sector, proof }` (`sector` is null while the layout makes no sense).
- A world grown from a seed is proven the same way: `proveSector(buildSector(spec), { rules })`. `buildSector(spec, { rules })` grows it under those rules, so every target is placed and proven with the mechanics acting; without `rules` it is the sector the daily has, unchanged.

## Power-ups in a run

A run that sets `usesPowerUps` to true holds power-ups as any match does: the key arms a plasma, piercing or preview, a splitter forks the shot on the fire press, a planet killer or a black hole is aimed and laid with fire (it costs no shot). They are not found on the field but handed to the pilot by `loadout(spec)`: the kinds in order, the next as soon as the hands are empty. The field's own pickups are off.

## Mechanics on a flying shot

`mechanics: [mechanic]` adds rules of a flight that hang on the step of the simulation ([`mechanics.ts`](../src/sim/mechanics.ts)). A mechanic has a name, `applies(shot)` (does it act in this shot? asked once, when the shot is made, never per step) and any of these stages, in the order the step runs them:

| Stage | When | What it may do |
| --- | --- | --- |
| `force(shot, pull)` | after the pull of the planets and black holes | add to or scale the pull (`pull.ax += …`), a wind or a field |
| `drag(shot)` | after the pull has changed the speed, before the shot moves | change `shot.vx`, `shot.vy` |
| `touch(shot, fromX, fromY)` | after the shot has moved and met the edge, before it meets a ship or planet | move it or bend it (`shot.x`, `shot.vx`, …): a mirror; return `true` to swallow it (it ends as lost) |
| `hit(shot, contact)` | the shot is in a ship, a planet or a black hole, or an object stopped it, and would end there | return `true` to let it through (armour, a gate, a ghost shot); a bounce is no end and is not asked |
| `end(shot, end)` | the flight is over | learn how it ended, e.g. keep a count in `shot.memory`; it cannot change the end |

`hit` and `end` run only when something happens, so a flight without contact pays nothing for them.

A mechanic is a function of the shot, the world and what it keeps in `shot.memory(id, create)` (plain data, copied when the shot is forked, so a split shot has its own copy) and nothing else: no memory of its own, no dice, no clock. That is what lets a replay, a restored snapshot and the CPU's planning, which flies the same physics thousands of times, all agree. A flight in which no mechanic acts pays one check for them; the registry measures about 3 to 5 ns per mechanic that acts (`npm run bench:sim`), where the step itself takes 60 to 150 ns.

A mechanic from an extension acts only in the flights of a match that stays on this device: a mode of an extension is one, an online game, a replay and the daily challenge never are, so what only one player has can never put a game out of step. The mechanic of a power-up is the exception, because the relay's list says what a room may lay (next section). The game's own (sudden death's ship pull is the first) act in every flight; the rest of the step (plasma, clouds, edges, hits) stays written into it: an extension adds rules beside the game's physics, it never changes how the game's own plasma, clouds, wormholes, defenses or storms behave. That is deliberate. `tests/golden/` holds what flights did when they were recorded; a change to the simulation that should leave them as they were must leave them green.

`fieldLayers: [layer]` draws what the mechanic is: a layer has `draw(ctx, { world, time })`, in field units, over the planets and trails and under the ships, in the same matches the mechanics act in. A layer that throws is named once on the console and left out.

## Things in the world

A mechanic with a field layer fakes a thing: it keeps its own numbers and draws a picture, and the world does not know it is there. `worldObjects: [kind]` makes it real. An **object** is plain JSON in `World.objects` (`{ kind: 'mine:mirror', x, y, data: { length: 120, angle: 35 } }`, [`objects.ts`](../src/sim/objects.ts)), so it is made from the seed, copied with the world (`cloneWorld`), sent in a snapshot, flown again by the killcam and the replay, laid out by hand, proven by `proveSector`, planned around by the CPU, which flies the same physics, and saved in a map file. A world without objects has no `objects` key at all: its hashes are the ones the golden records hold, and the step does not cost a nanosecond more (a shot looks at `world.objects` once, when it is made).

A kind is a name (`<extension id>:<id>`, in the extension `id` alone) and what an object of it does:

| Part | What it does |
| --- | --- |
| `name` | In both languages, for an editor's list. |
| `defaults` | What `createObject(kind, x, y, data)` fills in. |
| `problems(object)` | What is wrong with an object, as a sentence each (`A mirror wall is between 24 and 520 long.`). `objectProblems` adds a place outside the field, data that is not plain JSON and a kind this build does not have. |
| `covers(object, x, y, margin)` | Whether it occupies a point, so no ship or target is put on it (`layoutProblems`, generators). |
| `force`, `drag`, `touch`, `end` | The stages of a mechanic, each given the object and its place in `world.objects` (`touch(shot, object, fromX, fromY, index)`). Same rules as a mechanic: a pure function of the shot, the object and `shot.memory`. A kind with none costs the step nothing. |
| `draw(ctx, object, { world, time, flight })`, `drawIn` | In field units, over the planets and trails, under the field layers and ships, in every look. `drawIn: { forged: draw }` is a drawing for one look (by its id, an extension's look too); the rest use `draw`. `time` is the renderer's clock, `flight` the seconds the volley in the air has flown. A drawing that throws is named once and left out. |

**It always acts, because it is in the world.** Unlike a mechanic from outside (which acts only where `rules.extra` is set), an object acts in every flight of the world it stands in: online, in a replay, in the daily if a sector has one. What keeps a game in step is not a switch but that the world arrives with its objects: the host makes it, the snapshot carries it. A kind this build does not have does nothing and is drawn as nothing; `unknownObjectKinds(world.objects)` names it, and the relay-side rule below keeps such a world from a client that lacks the kind.

**Stopping and passing.** `touch` may bend or move the shot (a mirror: mirror `shot.x` and `shot.vx`, as the edge does). It may also return `true`: the shot stops there and ends as lost. A mechanic's `hit` is asked first, with `{ kind: 'object', index }` (`Contact`), and may let the shot through, as it may through a planet: [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts)-style riders pass walls. A bounce is no end and asks nobody.

**Moving objects.** There is no `step(world, dt)`: nothing in the world changes during a flight, which is what lets the planner (thousands of flights), the volley, a guest and the killcam agree. An object that moves is a function of the flight's time: `touch` reads `shot.time` and works out where the bar is (`test:flicker` in `tests/sim/objects.test.ts` is one); `draw` reads `scene.flight`. What a kind wants to remember between steps goes in `shot.memory`. A volley's snapshot carries it (`memory` on each shot), so a guest that restores one mid-flight goes on from the same state; it has to be plain data.

### Where objects come from

- **A rule** (`rules: [{ …, objects(value) { return generator } }]`): when the rule's value acts (the same `acts` as its mechanic), every world of the match gets the generator's objects. This is the way into an online game, see below. `Match.worldObjects()` asks the rules; a mode that is a subclass of a match overrides it to add its own.
- **A generator** is `(world, rng) => WorldObject[]`: it gets the world as it stands (to keep clear of planets, holes and ships: `clearOfBodies`) and dice of its own, drawn from the world's seed and the generator's place in the list, so it is the same on every client, a second generator does not move the first one's objects, and the dice the world itself was made from are never touched. What it makes wrong (a kind this build lacks, outside the field, on a ship, a problem of the kind's own) is left out. With no generator, nothing is rolled and the world is the one it was. `generateWorld(seed, { objects: [...] })` takes them directly.
- **A sector**: `buildSector(spec, { objects })` grows the world with the objects in, before the targets are placed, so every target has a witness shot flown with the objects acting; `layoutSector({ …, objects })` takes objects laid by hand, and `layoutProblems` says when a ship stands in one. [`MirrorRun`](../src/extensions/bundled/mirror-walls.ts) is a run that does the first.

### A map file

`serializeSector(layout, title?)` and `parseSector(text)` ([`sector-file.ts`](../src/sim/sector-file.ts)) are what a map editor saves and loads: a `slingshot-sector` JSON with a `version` (1; a newer file is turned down in words), the layout with its planets, holes, pilot, targets, shots, rules and objects (`kind`, `x`, `y`, `data`). `serializeSector` never throws and writes the same text for the same map. `parseSector` never throws either: it returns `{ layout, title, problems, unknownKinds, version }`. `layout` is null when the text is no map file (not JSON, another format, a newer version, too big: 96 KB at most; 40 planets, 24 targets, 200 objects) or lacks what a layout needs; otherwise it is the map, and `problems` says in sentences what is still wrong with it (`layoutProblems`: a target in a planet; an object that is no kind of this build, which is also in `unknownKinds`, so the editor can say "turn on the extension"). A map saved with an extension that is off is kept as it is and saved again unchanged.

### Online

Objects belong to the world the host makes from the seed, and every client flies that world, so **a kind may only be in a room's worlds when every client at the table has it**. That is the rule of the power-ups, anomalies and rules: the operator names what a room may have, clients say what they have, the table plays by the smallest set. Objects ride on the rules: an extension adds a rule with `objects` (`mirror-walls:mirrors`), the relay's operator names it (`EXTRA_RULES=mirror-walls:mirrors=choice:0|1|2|3`, [multiplayer](multiplayer.md)), and the rule falls back to its default for everybody when somebody at the table lacks it, so then no object is laid. Whoever has the rule has the extension and so the kind. The relay never sees an object: the host's snapshot carries `world.objects` as data, and a guest or somebody in the stands who comes without the rule is kept out of a game that plays by it, as with any rule. Nothing in the relay changed for this; a kind of object has no name of its own on the relay, because it is always bound to a rule.

## Game modes of your own

`gameModes: [mode]` adds games like Classic, Event Horizon and the Solar System, named `<extension id>:<id>` (`double-stakes:stakes`). A mode has a `title` and a `hint` in both languages, a `family` (the game's own mode it is built on: `classic`, `solar` or `horizon`), an optional `art` (whose picture stands for it, the family's by default), an optional `secret: true` (the mode keeps part of its state for one seat: see [Secret state](#secret-state)), an optional `online: 'only'` (see below), optional `hideRules` and `hidePresets` (see below) and `create(settings, options)`, which returns a **subclass of the family's match** (`ClassicMatch`, `SolarMatch`, `HorizonMatch`); `createMatch` calls `newMatch` itself. The family is what the rules page, the presets and the pictures are: a mode plays Classic's rules or the Solar System's, and an extension changes what is scored and how a round goes, never how a shot flies (the same decision as for mechanics). `createMatch` refuses a match that is not of its family.

```ts
gameModes: [{
  id: 'stakes',
  title: { de: 'Doppelte Beute', en: 'Double stakes' },
  hint: { de: 'Jeder Treffer zählt doppelt', en: 'Every hit pays double' },
  family: 'classic',
  create: (settings, options) => new DoubleStakesMatch(settings, options),
}],
```

**Online only.** A mode is offered in local play too: a card on the Local overview, a tab in the local mode pager, a step in the Q/E and swipe cycle, and the game's setup page for it. A mode that is meant for rooms, or whose local game is a `page` or `mode` of its own, says `online: 'only'` and stays out of all four. The create-room pager, the room list and rooms keep it, and everything that makes a room is as for any mode. Left out, nothing changes. Only the host and the local screens read the flag (`localGameModes()` in [`modes.ts`](../src/sim/modes.ts) is the list local play uses; the lobby keeps `allGameModes()`), so the relay's manifest and the wire do not carry it. The check is `online` being `'only'` or left out. `tests/extensions/online-only-mode.test.ts` shows each part.

**The rules page of a mode.** The setup page and the room's rules page of a mode are the family's: the rows and the preset cards of `classic`, `solar` or `horizon`. A mode that has no use for some of them says which, and the page leaves them out for that mode alone:

```ts
gameModes: [{
  id: 'arena', family: 'classic', /* title, hint, create */
  hideRules: ['rounds', 'suddenDeath', 'simultaneousShots'],
  hidePresets: true,
}],
```

`hideRules` is a list of rules of the game's own table (`RuleKey`, the keys of `RULES` in [`roomRules.ts`](../src/data/roomRules.ts)). The rows go from the full rules page, the room's rules page, the quick controls above them (the rounds and the shot clock) and the summary of changed rules. A row that stands for several rules takes them along: `fixedPower` the cap and the fixed level, `powerUpKinds` the amount and the power-up summary, `anomalies` the anomalies' picker. A key that is no rule of the game is reported once on the console and ignored. `hidePresets: true` leaves out the preset cards of both pages; the presets still decide which rules a game starts with. **Only what the page lists changes.** A hidden rule keeps its value in `rules`, saved, sent and replayed as before, so a match that does not use it has to override it itself (`rounds: 1`, `simultaneousShots: true`). The wire, the relay's lists, the presets and `rules.extra` are as they were, and nothing here is in the relay's manifest: both fields are read by the local client's pages. A mode that leaves them out changes nothing. Rules of an extension are not hidden this way: leave a rule off a mode by naming the modes it exists in (`modes`, see [Rules of your own](#rules-of-your-own)).

[`double-stakes`](../src/extensions/bundled/double-stakes.ts) overrides `killPoints` and nothing else. **What a mode needs to play online:** the host runs the match and the guests rebuild it from the host's state patches (`snapshot()` / `restoreSnapshot()`, [`netsync.ts`](../src/net/netsync.ts)), so everything a guest has to see must be in the snapshot. The base match sends everything the modes share (players, world, trails, scores, power-ups, events); a mode that keeps state of its own overrides both and adds it, as `SolarMatch` does with the turn of its system. A mode with no state of its own (a scoring change, a world made another way in `startRound`: the world is in the snapshot) needs nothing. Keep the match a function of its seed, the room's rules and the turns, with no clock and no dice of its own, so a replay flies it again. A mode that must keep something from the other seats, not only from the picture, uses [secret state](#secret-state). `tests/game/snapshot-roundtrip.test.ts` and `tests/extensions/game-modes.test.ts` show how to test it.

**Its own HUD.** A mode that draws its own overview over the field (an `observe` layer or a match that paints itself) overrides `get ownHud(): boolean` to return `true` (the margins to keep clear of are in "Keeping clear of the HUD"). The core HUD then leaves out its top block: the round label, the twist chips, the scoreboard (or the two duel blocks) and the kill feed. Everything else stays (aim readout, notices, turn toast, skip vote, bets card, round banner and scorecard, hints, reveals, killcam, pause button). The mode has to show the scores itself from then on, because the core no longer does. It holds for a run on `ChallengeMatch` too: its top block is the heading, the sector with its rule chips, the score, the target and shot pips and the power-up slot, and the aim readout, the banner at the end of a sector, the hints and the anomaly alert stay. The default is `false`, so a match that does not override it draws as before.

**What a viewer is shown.** A mode that keeps something from the person at the screen (what only another player was meant to see) has two public, narrow hooks on the match to override. Both default to "yes, show it", so a match that overrides neither draws as it always did, and neither touches the simulation, the snapshot, the scores or `tests/golden/`.

| Hook | Asked | Says |
| --- | --- | --- |
| `mayShow(event): boolean` | for every event, on the display side: the game's own display (the effect and the sound of the event) and the `match.on` of an observer's view (`onShown`). | Whether this viewer is shown the event. `emit` still tells every other listener: the host still reports the event to the relay, the statistics and a replay in full; `raw.on` of an observer still hears everything. Cheap and pure, since it runs for every event; a throw is named once and counts as yes. |
| `shipVisible(id): boolean` | for each ship, each frame, by the renderer (as `aimVisible(id)` is for the aim). | Whether the ship is drawn for this viewer, with what stands round it: the selection ring, the shot clock, the aim marks, a ping, also while it falls into a black hole. The ship stays in the world, the snapshot and the scores, and a shot in the air is still drawn. |

```ts
class MyMatch extends ClassicMatch {
  shipVisible(id: number): boolean { return id === this.viewer || !this.hiddenNow(id); }
  mayShow(event: GameEvent): boolean { return event.type !== 'fire' || this.shotIsKnown(event.player); }
}
```

Both change the picture on this screen only. Every client of a room still receives the same state from the host, and the hooks do not alter what is sent. When a client must not have the knowledge at all, not even in memory or in the network traffic, the mode keeps it as secret state (below).

### A lobby for your mode

A game mode is listed with the others in the online lobby. To give it a lobby of its own, open the lobby locked to it from a page of yours:

```ts
// inside a page's open(app) of my-ext
app.openLobby('rooms', { mode: 'my-ext:duel' });
```

`app.openLobby(entry?, options?)` takes `entry` as before (`'rooms'`, `'create'` or `'code'`; the room list by default). `options.mode` is any mode of the game or of an extension (`AnyGameMode`, from [`api.ts`](../src/extensions/api.ts), as are `LobbyEntry` and `LobbyOptions`). While it is set:

- the pager of the host of a waiting room offers that mode only, with nothing to switch to;
- the room list shows the rooms that play it, and no others (the relay still sends them all; the list is filtered on the client);
- a room opened there plays it, with the rules of that mode's first preset;
- the page and the line above it name the mode (the mode's name in front of the section, and after "Online"), in the language the extension gave its `title` in;
- the lobby is a page on top of the one that opened it, so Back returns there, also when you leave out `entry`;
- the player's own pick (what the open lobby had last) and their rules stay as they were. The relay, the name, the room's look, the capacity and the avatar are saved as usual.

**Opening a room on rules of your own: `extra`.** A card that stands for one way to play the mode ("duel, first to three") wants the room its player opens to start on that way, not on the rules the player used last. `options.extra` (with `mode`) gives values for rules the mode's extension registered:

```ts
app.openLobby('rooms', { mode: 'my-ext:duel', extra: { 'my-ext:objective': 1 } });
```

- The names are the ones of `rules.extra`: `<extension id>:<rule>`; `ExtraRuleValue` (from `api.ts`) is the type of a value.
- A room opened during this visit starts on the first preset of the mode with these values on top. The host can still edit them (in the room's rules, as any other rule) before and after the room is open; "Reset" on the card the lobby started on goes back to them, and choosing another card plays that card's rules, as it always does. The values apply again to each room opened from the visit's lobby, the list a match ends in included.
- Nothing is written to the player's saved rules: they are as they were after the visit, as with `mode` alone.
- A name that is not a rule listed for the locked mode (unknown, or listed for other modes by its `modes`), and a value its rule does not have (a choice's option it lacks, a flag that is not a boolean), is left out with a message on the console, once, when the lobby is opened; the rest are kept. A value equal to the rule's default is the same as none. Without `mode` (or with a mode this build does not have) there is nothing to start on, and the whole of `extra` is left out the same way. `filter` does not take `extra`.
- Only the rules of extensions. The game's own table rules (`mayhem`, the number of rounds, …) are not set this way, and a room that is already open is not changed (`setOnlineRoomRules` does that).

`tests/extensions/locked-lobby.test.ts` shows each part.

**Ask before you connect.** `app.openLobby` connects to the relay as soon as the lobby opens, and it does not ask whether the player has turned the online features on. A page that opens the lobby goes through the game's own gate, as the game's online rows do. `onlineItem(app, row)` (from `api.ts`) takes an `action` row and returns it greyed while online is off ("Online ist aus" in the corner of a card); choosing it shows the consent page and runs the row after a yes. With online on the row is returned as it is.

```ts
import { onlineItem } from '../api';
// in a page's items
onlineItem(app, { kind: 'action', section: 'actions', label: 'Online', run: () => app.openLobby('rooms', { mode: 'my-ext:duel' }) })
```

`requireOnline(app, run)` is the same for a `run` of your own (a button that is not a row), and `onlineAllowed(): boolean` only reads the choice, for a page that wants to show something else while online is off. All three are the game's own, unchanged: what the consent page says and when the lobby connects stay as they were. `tests/extensions/online-consent.test.ts` is the test.

**Narrowing the list without locking: `filter`.** `options.filter` (`AnyGameMode | 'all'`) is for a card that says "the rooms of this game" and still lets the player roam. The room list gets a row of chips above it, "All" and one per mode this build has, each with the number of rooms that play it, and the given one is chosen; the player switches between them.

```ts
// a strip under the cards of my-ext's section: the rooms of one mode
onlineItem(app, { kind: 'action', label: pick(TEXT.play), run: () => app.openLobby('rooms', { filter: 'my-ext:duel' }) })
// an entry of its own for every room: the chips shown, "All" chosen
onlineItem(app, { kind: 'action', label: pick(TEXT.rooms), run: () => app.openLobby('rooms', { filter: 'all' }) })
```

- Nothing is locked: the pager of the host of a waiting room offers every mode, and a room opened while a mode is chosen starts on it (that mode's first preset). With "All" chosen a room starts on the player's own pick, as in the open lobby.
- The chips stay for the visit, the room list a match ends in included. The chosen chip is not saved, and neither is the mode a room was opened on: while a mode is chosen the player's own pick and rules stay as they were (the same as with `mode`); with "All" chosen the lobby saves what it is given, as the open lobby does.
- The lobby is a page on top of the one that opened it, so Back returns there. The list is filtered on the client: the relay still sends every room, and the wire and the room's rules are unchanged.
- `mode` wins over `filter`: with both, the lobby is locked and has no chips. A `filter` for a mode this build does not have counts as `'all'`. Without `filter` there are no chips and the lobby is the one it was.

**When to use which.** Use `mode` when the lobby is the game's own for one mode and a host there should not be able to leave it (a page that is about that mode only). Use `filter` when the card names a mode but the player may look at, join or open a room of another, or when you want one entry for all rooms with the chips.

Without `options` the lobby is the one every mode shares. A mode this build does not have locks nothing: the lobby opens as without options. Joining by invite or by code works as in the open lobby: a room of another mode that is joined that way shows its own game while it is open. Statistics, tournaments and quick join for a mode are not part of this. `tests/extensions/locked-lobby.test.ts` and `tests/extensions/lobby-filter.test.ts` are the tests.

### The online state

An extension can draw its own view of online play from three read-only views: the list of open rooms, the room the player is in with its seats, and the connection. All are plain data copied from what the game's one online session holds, in the shape the core's lobby draws it: no session object and no wire type, and nothing secret (no password, token or seat secret). Every call returns a new copy, so changing what you got changes nothing. They are the same whether or not the build keeps the room while the player browses the menu ([below](#keeping-the-room-while-the-player-browses-the-menu)).

```ts
import { onlineConnection, onlineRoom, onlineRooms, onlineRoomsStatus, onOnlineConnectionChange, onOnlineRoomChange, onOnlineRoomsChange, watchOnlineRooms } from '../api';

const stop = watchOnlineRooms();              // asks the relay for the list while a page shows it; stop() when the page closes
const stopListening = onOnlineRoomsChange(() => draw(onlineRooms(), onlineRoomsStatus()));
const room = onlineRoom();                    // the room with its seats, or null
room?.seats.forEach((seat) => seat.you && seat.ready);
onlineConnection().state;                     // 'off' | 'connecting' | 'connected' | 'failed'
```

**The list of open rooms.** `onlineRooms()` is the list the lobby shows, in the order it shows it. A listing is `{ id, number, name, host, symbol, color, gameMode, mode, mayhem, players, cpus, maxPlayers, locked, status, spectators, yours, joinable, watchable }`:

- `host` is the host's name, `mode` is `'ffa'` or `'team'`, `mayhem` is the strength of the room's chaos (above 0 for a Mayhem room, played in `gameMode`), `locked` says the room asks for a password, `status` is `'waiting'` or `'playing'`, `spectators` counts the people in the stands.
- `joinable` is true when a seat can be taken: the room waits, has a free seat (or one a CPU gives up), is not laid out for more than ten ships (the most any build holds; `seatLimit()` does not bound it), and plays a game mode this build has. `watchable` is true when the room is one this build can show and the stands have room.
- `yours` marks the room the player sits in (while they sit in one). It is in the list, and it is neither `joinable` nor `watchable`: a page that draws the list in a room shows it as the player's own.
- `onlineRoomsStatus()` tells an empty list from one that is not here: `'idle'` (no connection, or the player is in a room and no page asked for the list there), `'loading'`, `'loaded'`, `'failed'` (the relay said something instead of a list).
- `onOnlineRoomsChange(listener)` calls `listener` when the list or its status changes.
- `watchOnlineRooms()` asks the relay for the list, as the lobby's "try again" does, when a connected player has none yet or the last try failed, and keeps asking for it again after the player leaves a room, until every watcher has stopped. It returns the function that stops watching (a second call does nothing). Without a watcher this module asks the relay for nothing: `onlineRooms()` is then the last list the session heard, or an empty one.
- **In a waiting room** a watcher asks for the list there too, once, and the relay then sends every change of it, as it does outside a room, until the last watcher stops, the player leaves, or the room starts a game (a game or a tournament's match room is not asked; a room that waits again is). `onlineRooms()`, `onlineRoomsStatus()` and `onOnlineRoomsChange` follow it as they do outside; the list the player had on entering stays until the first answer. A relay that does not keep the list for a player in a room (an older one) answers that one request: the list is then right once and does not refresh, and nothing says so as an error. The game's own lobby never shows the list in a room, so it never asks for it there. It does not connect: connecting is the player's, or what `joinOnlineRoom` and `createOnlineRoom` do first ([acting on the online state](#acting-on-the-online-state)).

**The room.** `onlineRoom()` keeps the fields of the section below and adds:

- `code` (what joins the room; it is `id`), `number`, `visibility` (`'public'` or `'private'`), `locked`, `mode` (`'ffa'` or `'team'`), `rules` (the host's rules for the game, a copy);
- `seats`: everybody in the room in seat order, `{ id, name, avatar, badge, color, team, ready, cpu, host, you }`. `badge` is the seat's [badge](#badges) as `extension:name`, or `null`; `cpu` is the CPU's level, or `null` for a person; `color` is the colour the lobby draws the seat in (its team's in a team game); `host` marks the host's seat and `you` the player's own;
- `spectators`: the people in the stands, `{ id, name }`;
- `you`: `{ host, spectator }`, who the player is here; somebody in the stands has no seat, so no seat has `you` set;
- `table`: what of the host's choice the people here cannot play, as the lines the briefing shows (in the language in force, empty when nothing falls away; only while the room waits);
- `can` and `startHint`: what the player may do here, and why the host cannot start yet ([acting on the online state](#acting-on-the-online-state)).

**The connection.** `onlineConnection()` is `{ state, name, relay }`. `state` is `'off'` (not connected, and no attempt failed), `'connecting'` (an attempt, or a reconnect, is under way), `'connected'`, or `'failed'` (the last attempt did not work, until the next attempt or a disconnect). `name` is the player's online name, empty while there is none. `relay` is the address as the lobby's bar shows it (without `ws://`), empty while not connected and in a build that was given its relay. `onOnlineConnectionChange(listener)` calls `listener` when any of the three changes, a new name saved in the lobby included.

Every `onOnline…Change` returns the function that stops the listening. A listener that throws is named on the console and the others are still called. A listener is only worked out for while there is one: the views cost nothing for a game without an extension that uses them. Use `app.menu.refresh()` (rows that show a state) or `app.menu.rebuild()` (a section whose cards change) in them. The online session exists once the player has used online play; without it the list is empty and idle, the room is `null`, and the connection is `off`.

`tests/extensions/online-state.test.ts` is the test.

### Acting on the online state

The actions of the core's lobby are calls an extension can make: join a room, open one, and what is done inside a room. They take the path the lobby's own buttons take (the room view's buttons call the same functions, and the lobby's room form builds its request with the same code), so the two cannot drift apart, and they add what a page of an extension does not have around it: the consent to go online, the connection, the player's name and a room's password.

```ts
import { createOnlineRoom, joinOnlineRoom, setOnlineReady, startOnlineGame, leaveOnlineRoom } from '../api';

const result = await joinOnlineRoom(app, { room: listing.id });   // or { code: 'K7QX' }
if (!result.ok) showMessage(result.message);                        // already in the player's language
await createOnlineRoom(app, { gameMode: 'classic' });               // the room form's defaults for the rest
setOnlineReady(true);
```

**Connecting.** `connectOnline(app, { quiet? })` connects to the relay the lobby would use (the build's own, or the one the player last used) and resolves, like the calls below, with an `OnlineResult` that says how it ended; it never rejects. It turns online on first when it is off (the player is asked), as `joinOnlineRoom` does. Called while connected, it resolves `ok` at once; called while a connection is coming up, it waits for that one, so a second call changes nothing. With `quiet: true` it does what the lobby does when it opens: it connects only when the player was connected last time (or the build was given a relay), says nothing about connecting, and asks nobody; for a player who was not connected before it does nothing and resolves `declined` with an empty `message`. The connection block of the page waits for a quiet connect instead of showing its card for a moment, so call it when the page is built, before or after placing the block. A page that wants the lobby's behaviour calls `void connectOnline(app, { quiet: true })` once when it opens.

**Joining and opening.** Both take the `app` of your page and resolve (they never reject) with an `OnlineResult`: `{ ok: true }` once the relay has put the player in the room, or `{ ok: false, reason, message }`. `message` is the text the lobby shows for it, in the language in force. `reason` is one of:

| `reason` | When |
| --- | --- |
| `declined` | The player turned the consent to go online, the question about their name, a room's password question, or the question whether to leave the room they are in down. Nothing was sent. |
| `offline` | No connection to the relay came up, or it was lost while waiting for the answer (no answer in 15 seconds counts as lost). |
| `password` | The room is locked and the password was missing, wrong, or tried too often. |
| `full` | The room has no seat to take. |
| `gone` | The room is gone, no longer takes players, or `room` and `code` were empty. |
| `name` | The relay does not take the player's name, and the player did not take the free one it offered. |
| `refused` | Anything else: the relay's other refusals, a game mode this build does not have, being in a game or in a tournament's match room already. |

- `joinOnlineRoom(app, { room?, code?, password?, spectate? })`: `room` is the id a listing has, `code` the code a player is told (it is the same thing; `room` wins). A password you give is sent as it is, and a wrong one ends as `password` without asking the player. Without one, the player is asked when the room turns out to be locked, and again, saying so, while they get it wrong. `spectate` watches from the stands; a game that is under way is watched whatever it says.
- `createOnlineRoom(app, { gameMode?, rules?, name?, visibility?, password?, maxPlayers?, look? })`: what is left out is what the room form starts with, the player's remembered room settings. A `gameMode` that is not the remembered one starts on that mode's first preset unless `rules` says otherwise; `maxPlayers` is kept between two and what this build and the relay seat; the room is named after the player when there is no `name`. The player's remembered pick of a game in the lobby is not changed. A game mode this build does not have is `refused` before anything is sent.
- Both start by asking for what is missing, over whatever page is shown, as the lobby's own dialogs do: online is turned on after a "yes" on the page that asks for it (`requireOnline`); a connection is made to the relay the lobby would use (the build's own, or the one the player last used); a name is asked for when there is none (and the player is offered a free one when the relay says theirs is taken, as in the lobby); a password when one is needed. What the player answers is remembered as in the lobby.
- **Being in a room already.** In a waiting room the player is asked, in the game's own dialog ("Leave “{room}” and join “{other}”?", or "Leave “{room}” and open a new room?"; German too), whether to leave it. On a yes the room is left (the player stays connected) and the call goes on as from outside a room; on a no it resolves `declined` with "You stay in “{room}”." and sends nothing. The question comes before the others (a name, a password), so a player who says no is asked nothing else; a failure after a yes (a wrong password, a full room) leaves the player in no room. In a running game and in a tournament's match room nothing is asked and nothing is left: the call is `refused`, with nothing sent. A host with dialogs of its own answers the question with `setOnlineQuestions({ leave })` (`leave(app, { room, other })`, `other` is `null` for a room to open). Neither call shows the room: `app.openLobby()` does ([above](#a-lobby-for-your-mode)), once the result is `ok`.

**Inside the room.** Each returns `false`, and sends nothing, when the player may not do it now, and `true` when it went out. They change the room, and the room's change reaches your listeners ([the online state](#the-online-state)); nothing is optimistic.

| Call | What it does | Who may |
| --- | --- | --- |
| `setOnlineReady(ready)` | Gets ready, or not | A guest of a waiting room (`can.ready`) |
| `startOnlineGame()` | Starts the game | The host, with a second person, everybody ready, and somebody in each team of a team game (`can.start`; `startHint` says what is missing) |
| `leaveOnlineRoom()` | Leaves the room, still connected | Anybody in a room, the stands included |
| `addOnlineCpu(level, team?)` | Puts a CPU in a free seat (`team` only in a team game) | The host of a waiting room (`can.cpus`) |
| `setOnlineCpu(seatId, { level?, team? })` | Changes a CPU's level or team | As above, for a seat that is a CPU |
| `removeOnlineCpu(seatId)` | Takes a CPU out | As above |
| `setOnlineTeam(team)` | Moves the player to team 0 or 1 | A person in a waiting team game that is no tournament's (`can.team`) |
| `setOnlineRoomMode(mode)` | Free for all (`'ffa'`) or teams (`'team'`) | The host of a waiting room that is no tournament's (`can.mode`) |
| `setOnlineRoomRules(rules, gameMode?)` | Sets the rules, and the game when `gameMode` is given | As above (`can.rules`) |
| `setOnlineRoomLook({ visibility?, symbol?, color? })` | Changes who may find the room, and its symbol and colour | As above (`can.look`) |

`setOnlineRoomGame(mode)` ([below](#setting-the-rooms-game)) stays, and goes through `setOnlineRoomRules`. The rules the host sets are what the host's lobby shows from then on, as when they change them in the room, so the lobby's remembered pick follows them.

**What the player may do.** `onlineRoom().can` is `{ ready, start, rules, cpus, team, mode, look, leave }`, the answer to "may I?" for each call above, the same table the room view uses to grey its controls. A page greys the same controls from it. Nothing is allowed while a game is on, and nothing but `leave` in the stands.

`tests/extensions/online-actions.test.ts` is the test.

### The lobby's parts

The core's lobby is made of eight parts, and an extension can put any of them on a page of its own: a room list in a section, a room's seats beside a map. `lobbyScreen` is built from these same exports and nothing else, so the page you build looks and behaves as the lobby does, and a fix to a part reaches both.

```ts
import { roomActionsBlock, roomHeadBlock, roomSeatsBlock, type App } from '../api';

function roomPage(app: App) {
  const head = roomHeadBlock(app);
  const seats = roomSeatsBlock(app);
  const actions = roomActionsBlock(app, { onLeave: () => app.menu.back() });
  const parts = [head, seats, actions];
  return {
    el: h('div', null, head.el, seats.el, actions.el),
    items: parts.flatMap((part) => part.items),
    dispose: () => parts.forEach((part) => part.dispose()),
  };
}
```

Every part is `(app, options?) => { el, items, update, dispose }`:

- `el` is the part's element; put it anywhere. A part that has nothing to show in the state the session is in (the room's parts out of a room, the room list in one) sets `el.hidden` itself; `inRoom` ([below](#the-parts-for-the-time-before-a-room-in-a-room)) keeps the three parts for the time before a room shown in a waiting room.
- `items` are the rows the part adds to the page's keyboard and controller navigation. They are empty today, because the parts' buttons take the focus as any button does; spread them anyway, so a part that gets rows later needs no change on your page.
- `update()` draws the part again. A part **follows the session by itself**, so a page calls it only when something the part reads from outside changed.
- `dispose()` stops the part following the session and takes its dialogs away. Call it when the page closes. A page keeps no subscription of its own.

Parts on one page share what they must: the player's name and the connection (so a name asked for once is not asked again), the game and rules of a room that is about to be opened, and the remembered settings. They agree with each other and with the lobby. Their dialogs (name, password, look, all the rules) open over whatever page is shown, as the lobby's do. A part that needs the relay's room list asks for it as `watchOnlineRooms()` does, for as long as it is placed.

| Part | What it is | Options and extras |
| --- | --- | --- |
| `onlineConnectionBlock` | The connection card before there is a connection (relay address, the player's name) and the bar after it (name, symbol, relay, a way to disconnect), with the line the relay's notices go to | `message()` is the line's text |
| `roomListBlock` | The open rooms, each with a button to join or watch, the password field of a locked room, and the chips by game mode | `inRoom`, `filter` (a game mode id or `'all'`: shows the chips, starting on it), `onFilter(value)`, `chips`, `row(listing, el)` (add a badge or a line to a row; the join button stays), `empty` (an element in place of "no open rooms"), `onOpen` (shows the list's "open a room" button) |
| `openRoomBlock` | The form for opening a room: look, name, visibility, password, seats | `inRoom`, `gameMode` (the game the room plays; it starts on that game's first preset), `onCreated()`; `create` is the button, `dialogOpen()` and `closeDialog()` |
| `codeJoinBlock` | The field for a room's code, the choice between sitting down and watching, and the password | `inRoom`, `art` (default on; `false` leaves out the picture beside the field, for a narrow box); `join` is the button; `notice()` is the relay's notice under the code |
| `roomHeadBlock` | The room's symbol, code, the buttons that copy the code, the invite link and the password, and who may find it | `dialogOpen()` and `closeDialog()` for the look dialog |
| `roomSeatsBlock` | The players: seats with name, readiness, CPU level and remove, teams, the free seats with "invite" and "+ CPU", and the stands | |
| `roomBriefingBlock` | What the host plays: the game's presets, the quick rules and the link to all of them; a guest reads the same | `gameModes` (the games the host can pick from; one alone shows no choice), `picker` (default on); `begin()`, `startGame()`, `dialogOpen()`, `closeDialog()` |
| `roomActionsBlock` | Ready, start, leave, the way back to the menu, the line that says why the game cannot start, and the place the room chat's button comes to | `onLeave()`; `ready`, `start`, `leave`, `toMenu` and `startHint` are the elements |

The buttons call the same functions as the calls in [acting on the online state](#acting-on-the-online-state): the page does not need to wire anything, and a page that wants its own buttons uses the calls instead.

#### The parts for the time before a room, in a room

`roomListBlock`, `openRoomBlock` and `codeJoinBlock` are for the time before a room: on a page of your own they hide while the player is in one. A page that is also shown to a player who waits in a room (a lobby page of your own, reached from the title screen with [`setKeepRoomInMenu`](#keeping-the-room-while-the-player-browses-the-menu)) sets `inRoom: true` on them (it is an option of these three parts only, `OnlineInRoomOptions` in `api.ts`, default `false`):

```ts
// An extension's lobby page, also shown while the player waits in a room.
const list = roomListBlock(app, { inRoom: true });   // rows drawn and kept fresh in a room
const code = codeJoinBlock(app, { inRoom: true });
const open = openRoomBlock(app, { inRoom: true });
```

- With `inRoom` a part stays shown while the player waits in a room that is not a tournament's match, and hides again while a game is on or in a tournament's match, as it does without the option. The list asks the relay for the list there (`watchOnlineRooms()` in a room, above) for as long as it is placed, draws its rows, and tells the relay to stop sending when it is disposed. The player's own room is a row like the others, marked "Your room" (`data-yours` on the row, `data-part="room-yours"` on the mark) and without a join or watch button.
- Joining from a row or the code field, or opening a room from the form, then goes the road of `joinOnlineRoom` and `createOnlineRoom` ([below](#acting-on-the-online-state)): the player is asked whether to leave the room they are in, the room is left on a yes, and the other one is joined or opened. On a no nothing is sent and the player stays.
- Without `inRoom` nothing changes: the part hides in a room, asks the relay for nothing there, and the game's own lobby, which never shows these parts in a room, never sends the request.

**In any container.** A part looks as it does in the lobby wherever you place it: in a `div` of your own inside a section's panel, in a column, in a narrow box. The look is scoped to the class every part's root carries (`lobby-block`), not to the lobby's page, so a part needs no class of the game's on its container. A part's root takes the flow of its container: it sets no grid column or row of its own, and the lobby places its seats and briefing from its own layout (`.room-deck__layout > …`), not from the parts. Parts that the lobby shows in a room (the seats, the briefing, the room's head) look as they do in the lobby's room page, at any width and height of the window. A game without preset cards (`hidePresets`) draws the `preset-cards` part hidden, so the briefing keeps no empty area; the lobby's own page does the same. The class name is internal like the others: do not write rules for it.

**Styling.** Class names inside a part are internal. What a page can rely on is the `data-part` names, and these custom properties; set a property on a part or above it, and each has the lobby's own look as its default.

| `data-part` of | Names (one element each, except where a part repeats) |
| --- | --- |
| `onlineConnectionBlock` | `connection`, `connection-bar`, `connection-state`, `connection-status`, `connect-card`, `connect`, `disconnect` |
| `roomListBlock` | `room-list`, `room-chips`, `room-count`, `room-open`, `room-rows`, `room-row` (one per room, with `data-room`), `room-join`, `room-watch`, `room-empty` |
| `openRoomBlock` | `open-room`, `open-capacity`, `open-create` |
| `codeJoinBlock` | `code-join`, `code-art` (the picture beside the field), `code-input`, `code-password`, `code-join-button` |
| `roomHeadBlock` | `room-head`, `room-symbol`, `room-code`, `room-copy-code`, `room-copy-invite`, `room-copy-password`, `room-lock`, `room-visibility` |
| `roomSeatsBlock` | `room-seats`, `room-seats-list`, `room-count`, `room-mode`, `room-reset-teams`, `room-stands`, `room-watch-note`, `seat` (one per seat, with `data-seat`), `seat-name`, `seat-ready`, `seat-cpu-level`, `seat-remove`, `seat-empty`, `seat-invite`, `seat-add-cpu` |
| `roomBriefingBlock` | `room-briefing`, `game-picker`, `briefing`, `preset-cards`, `quick-controls`, `rules-link` |
| `roomActionsBlock` | `room-actions`, `chat-slot`, `start-hint`, `ready`, `start`, `leave`, `to-menu` |

| Custom property | What it sets |
| --- | --- |
| `--lobby-gap` | The space between the pieces inside a part: the rows of a list, the seats |
| `--lobby-radius` | The corner radius of the cards of a part: a room row, a seat |
| `--lobby-ready-color` | The colour of "ready" on a seat |
| `--lobby-code-color` | The colour of the room's code |
| `--lobby-hint-color` | The colour of the line that says why the game cannot start |

The names and the properties are exported as `ONLINE_BLOCK_PARTS` and `ONLINE_BLOCK_PROPERTIES`; `tests/extensions/online-blocks.test.ts` checks that each part draws each of its names (in a room with a guest and a CPU, as in the list) and draws no name that is not listed. The room's chat button finds `[data-part="chat-slot"]` the way it finds the lobby's own place for it.

### The room the player is in

A section of the title screen can show whether the player waits in an online room, and offer the way back. Both calls only read.

```ts
import { onlineRoom, onOnlineRoomChange } from '../api';

const room = onlineRoom(); // { id, name, gameMode, host, players, maxPlayers, waiting, tournament, symbol, color, seats, ... } | null
// in a section: draw again when the room changes
const stop = onOnlineRoomChange(() => app.menu.refresh());
```

- `onlineRoom()` is `null` outside a room. Otherwise `id`, `name` and `gameMode` (an `AnyGameMode`) say which room; `host` is true for the one who hosts it (never for somebody in the stands); `players` counts the seats taken, people and CPUs, of `maxPlayers`; `waiting` is false while a game is on; `tournament` is true for the room of a tournament's match, which has its own way back; `symbol` and `color` are the room's look (what `roomSymbols` and `roomColors` of an extension add are possible values). The seats and the rest are in [the online state](#the-online-state).
- `onOnlineRoomChange(listener)` calls `listener` when what `onlineRoom()` would say is another: a room is entered or left, somebody joins, leaves or gets ready, the host switches the game or changes the rules. A line in the chat or a new room list does not call it. It returns the function that stops the listening. A listener that throws is named on the console and the others are still called. Use `app.menu.refresh()` (rows that show a state) or `app.menu.rebuild()` (a section whose cards change) in it.
- The room belongs to the game's one online session, which exists once the player has used online play. Without a session, and without a room, `onlineRoom()` is `null` and nothing is ever called.

`tests/extensions/keep-room.test.ts` is the test.

### Setting the room's game

A section that shows the cards of one game mode can offer "play this in my room" to the host of a waiting room. `setOnlineRoomGame(mode)` (from [`api.ts`](../src/extensions/api.ts)) does what choosing the mode in the room's pager does, without the lobby on screen:

```ts
import { onlineRoom, setOnlineRoomGame } from '../api';

const room = onlineRoom();
if (room?.host) {
  const ok = setOnlineRoomGame('my-ext:duel'); // true when the room plays it now
  if (ok) app.openLobby(); // back to the room, now playing Duel
}
```

- The room's game becomes `mode`, on the mode's first preset (the one the pager starts on, with the player's own edits of it), and everybody in the room sees it at once. The table's switches (betting, who may chat) stay as the room has them. The lobby's remembered pick is updated as the pager updates it, so the next lobby starts from it. It is the message the pager sends (`set_rules` with a game mode), so the wire and the relay are as they were; the relay still refuses the change, as for the pager, when somebody in the room lacks the mode.
- It returns `true` when the room plays the mode afterwards, and `false`, sending nothing, when there is no room, the player is not its host (a guest, or somebody in the stands), the room is not waiting, it is a tournament's, or the mode is not one this build has. A room that already plays the mode is left as it is and gives `true`.
- It changes nothing else of the room, and it does not ask the others to agree; a guest cannot call it to any effect. Reading the room first (`onlineRoom()`, [above](#the-room-the-player-is-in)) tells a card whether to offer it.

`tests/extensions/room-game.test.ts` is the test.

### Keeping the room while the player browses the menu

By default the room view is the whole of the room: leaving it (Escape, or "Raum verlassen") leaves the room, and `app.toTitle()` ends the connection. A build that embeds the game, with several sections on its title screen, can let the player look around and come back, with a setting, as it sets `setEntryFilter`:

```ts
import { setKeepRoomInMenu } from '../api'; // or from ui/lobby/keep-room

setKeepRoomInMenu(true); // before the game starts
```

`setKeepRoomInMenu(on, { badge? })` takes where the way back stands: `badge: 'rail'` (the default) is the entry of the rail described below, `badge: 'header'` is a badge at the right of the title screen's header on a wide window as well, with the room's name and its game ("Im Raum · Ada's Raum", "Klassisch" under it) and the room's symbol and colour. The badge is left out on the page that shows the room (see [Screens of your own for online play](#screens-of-your-own-for-online-play)) and stands on every other page of the title screen; a phone has it under the wordmark either way, and the rail entry is not there in `'header'` mode.

It is off by default, and it is a setting of the build, not a field of an extension. While it is on:

- the room view of a waiting room has a button "Menü" ("Menu") beside "Raum verlassen". It goes to the title screen and keeps the room and the connection. A guest who was ready is not ready any more (the same message as the ready button), because they left the room's page. Escape on the room view does the same. "Raum verlassen" leaves, as before;
- the title screen shows the way back to the room. On a window wide enough for the rail it is an entry of the rail, "Im Raum" ("In a room") with the room's name under it, standing first of the small entries under the halves and the sections; on a phone, which has no rail, it is a small badge under the wordmark, "Im Raum · <room name>" ("In a room · <room name>") with the room's symbol and colour. Either opens the lobby on the room view, and either stands in the focus order of the title screen, so the keyboard and a gamepad reach it. It is drawn again when the room is entered, left or renamed;
- `app.openLobby()` while the player is in a room opens the room view, whatever `entry` it is given;
- `app.toTitle()` does not end the connection while the player is in such a room; otherwise it does as before;
- a game the host starts begins wherever the player is in the menu, and a game that ends goes back to the room view, as it always did.

A tournament's room keeps its own way back (the bracket): it has no "Menü" and no badge, and `app.toTitle()` ends the connection. A room whose game is on is not kept either. Nothing goes over the wire that was not there: the ready flag is the one the ready button sends, and the relay is not told that the player is on the title screen. `tests/extensions/keep-room.test.ts` and `tests/ui/title-sections.test.ts` are the tests.

### Screens of your own for online play

Every way into online play opens the game's lobby, and every way into a room its room page. A build can show screens of its own in their place, as it can show a title screen of its own (`setTitleScreen`):

```ts
import { setOnlineScreens } from '../api';

setOnlineScreens({
  lobby: (app, entry, options) => myLobby(app, entry, options),   // entry: 'rooms' | 'create' | 'code'
  room: (app) => ({ section: 'my-ext' }),                         // or a screen
});
```

It is a setting of the build, not a field of an extension: call it before the game starts, as `setEntryFilter` is called (an extension that is the build's online page may call it in `start`). A screen left out stays the game's. Each function returns a `Screen` of the menu, or `{ section }`: the id of an extension, which shows the title screen on that extension's section, whose [panel](#a-panel-in-place-of-the-cards) draws the page. The lobby and the room can be two screens, or two names for one section that shows whichever the player is in (the lobby's parts hide themselves out of their state).

What takes the given screens:

| Way in | Opens |
| --- | --- |
| `app.openLobby()`, and `app.openLobby(entry, options)` for the cards of the Online half and any extension's card | `lobby(app, entry, options)`; without an `entry` it is `'rooms'`. With the player in a room it is `room(app)` instead, whatever the entry |
| The way back to a kept room (`setKeepRoomInMenu`): the badge or the rail entry | `room(app)` |
| An invite link in the address | `lobby(app, 'code')`, and the room is joined by the game (`joinOnlineRoom`, as the lobby does: a relay other than the player's own is not joined unasked); once the relay seats the player, `room(app)` |
| A match that ends | `room(app)`, the room it was played in |
| Leaving a room (`leaveOnlineRoom`) | `lobby(app, 'rooms')` |
| The lobby opens on a relay the player used before | The game connects to it by itself, quietly, before it calls `lobby`, as the game's lobby does |

A tournament's screens stay the game's: a room that is a tournament's never gets `room(app)`. `lobby` gets the `options` `openLobby` was given (`mode`, `filter`). Handing over the screens changes nothing for a build that does not call it.

`tests/extensions/online-screens.test.ts` is the test; [`online-page.ts`](examples/online-page.ts) shows the whole: a section made of the lobby's parts that is the page for every way in, with the way back to a kept room in the header everywhere else.

### Secret state

`mayShow` and `shipVisible` decide what a screen draws. The client still has the data: whoever looks in the network traffic or in the page's memory finds it. That is fine for Dark Matter and wrong for a mode in which something has to stay secret, such as where a ship hides. A mode that registers with `secret: true` can keep a part of its state for one seat, and take a secret answer from one seat, that the relay hands to the host alone.

| Hook (on the match) | Who | Says |
| --- | --- | --- |
| `seatState(seat): unknown` | host, every frame, for each person at the table | What `seat` alone may have, as something JSON carries, or `null` for nothing. It is sent to that seat's connection in a frame of its own, and only when it changed. A part that is made public moves into `snapshot()` and this answers `null` from then on: the seat is sent a `null` once, which takes the part away. |
| `restoreSeatState(state)` | the seat's own guest | Puts the part back, or `null` when there is none (yet, or any more). Keep it in a field of your own. It may arrive before or after the host's snapshot, and a snapshot never needs it. |
| `mayHaveShot(seat, owner): boolean` | host, every frame, after `seatState`, for each person at the table and each owner of a shot in the frame | Whether `seat` is sent the shots of `owner`: the finished ones in `trails` and the one in the air in `volley`. Default `true` for everybody. See [Secret shots](#secret-shots). |
| `receiveSecret(seat, value)` | host | A seat's answer, in the order the host took it in. Nobody else was told it was sent. It is untrusted input: check its shape and whether `seat` may answer now. The host's own answer comes through here too. |
| `sendSecret(value): boolean` | any seat | Sends an answer. The relay gives it to the host and to nobody else. False when it was not sent: a local game, a replay, the stands, nothing to send (`null`, `undefined`) or more than `MAX_SECRET_BYTES` (2048) of JSON. |

All five default to nothing (`mayHaveShot` to yes), so a mode that overrides none of them plays and is sent exactly as before. A mode that sets `secret: true` and overrides none of them is allowed too, and only changes who may sit at its table.

What the mode has to get right is where the secret lives:

- **Out of everything that goes to everybody.** `snapshot()`, the players, the world and the events (`emit`) are sent to every client, the stands included, and the base match puts all of `players` in the snapshot. Keep the secret in a field of your own and hand it out through `seatState`. When it is revealed, put the revealed value in `snapshot()` (public from then on) and stop returning it from `seatState`.
- **The host knows everything.** Its match holds every seat's part, and the host's own screen can read all of it, so draw only what `this.viewer` may see. A guest holds its own part and nothing else.
- **Reveal together, in the host's order.** Keep the answers until a boundary the match decides (the end of a turn, `onTurnEnd`) and then act on all of them. The host decides which of two answers that came at once counts first: the order `receiveSecret` was called in. The match stays a function of its seed, the rules and what was sent: no clock and no dice of its own.
- **A replay gives the answers back.** The host notes every answer it hears with the turn and the moment it came at, as it does for a seat that drops out, and reports them after the round. A replay calls `receiveSecret(seat, value)` again at the same moment, in the same order, and everything else (the snapshot, the reveal, the score) follows from the seed, the rules, the shots and those answers: so `receiveSecret` and what acts on the answers may depend on nothing else. A replay is offered for a game that is over, so it can show every answer, also one the mode never revealed. A round may hold 256 answers: past that the game is not offered as a replay.
- **Snapshots may lack the part.** A guest restores the host's public snapshot with or without its own part, and with the mode's own fields missing (a host of another build, the first frame, a seat that has just come back): `restoreSnapshot` must not need `restoreSeatState` first, and neither may throw on `null`.

```ts
class SecretPick extends ClassicMatch {
  private picks = new Map<number, number>();     // host: every seat's answer, in the order it came
  revealed: { seat: number; pick: number }[] = []; // everybody: shown at the end of the turn
  seatState(seat: number) { const pick = this.picks.get(seat); return pick === undefined ? null : { mine: pick }; }
  receiveSecret(seat: number, value: unknown) { if (Number.isInteger(value)) this.picks.set(seat, value as number); }
  snapshot() { return { ...super.snapshot(), revealed: this.revealed }; }
  private reveal() { this.revealed = [...this.picks].map(([seat, pick]) => ({ seat, pick })); this.picks.clear(); }
}
```

[`secret-pick.ts`](examples/secret-pick.ts) is the whole mode, with the guest's half (`restoreSeatState`, `restoreSnapshot`, the seat's button calling `sendSecret`). A hide-and-seek mode is the same with a different answer: each hider's place is in a private map and returned from `seatState(hider)`, each turn's `{ stay: true }` or `{ jump: [x, y] }` comes in through `receiveSecret`, and at the end of the shot the host moves the found ships and every answer's outcome into `snapshot()` together.

#### Secret shots

Every shot starts at the ship of whoever fired it. In a mode where a ship's place is secret, `trails` and `volley` in `snapshot()` give it away: the base match puts both into the one snapshot that goes to every client. `mayHaveShot(seat, owner)` says which of them a seat may have, and the net layer does the rest:

```ts
class MyMatch extends ClassicMatch {
  // Every seat has its own shots; everybody has all of them once the place is revealed.
  mayHaveShot(seat: number, owner: number): boolean { return seat === owner || this.revealed; }
}
```

- **What a seat is sent.** The public frame holds the shots that every person at the table may have. A seat that may have more is sent the shots it may have in a frame of its own, after the public one (`shots` in the seat's frame, patched the way the public state is), and its screen puts them in place of the public ones. A seat that may have no more than the public frame holds is sent nothing extra. **The stands** get the public frame only, so a shot that some seat may not have is not in what they see until the mode lets every seat have it (and goes out of it again if the mode takes it back).
- **What is left out.** A finished trail of an owner the seat may not have is not in its `trails`. The shot of such an owner in the air stays in its place in the `volley`, so that the others keep their numbers, but without a trail, a place, a speed or an aim: it has ended, and nothing is drawn or flown. The owner of the shot is still named.
- **What stays as it is.** The host's own screen has every shot, and so does a replay, which flies the game again from the seed and the shots. `snapshot()`, `seatState` and the rest of the snapshot are not changed by this: the players and the world go to everybody, as above. The killcam and the shot log are not sent per seat, and hold the place of the shot: a mode that keeps shots secret says `killcam: 'off'`. A shot of Fusion that two owners share counts as its first owner's.
- **What a guest has.** `dark` (Dark Matter) and every screen read the shots the seat has, so a seat sees the matter its own shots cleared and, of the others, what it was sent. `restoreSnapshot` gets a snapshot with fewer trails; nothing needs the others'.
- **Pure, and cheap.** Asked about 30 times a second for each seat and each owner in the frame: answer from the match's state. A throw counts as no, and is named on the console.

**Online it means:** the relay hands each seat's part to that seat's connection and to nobody else (not the other seats, not the stands, not the host's own seat, which has the match), and a secret to the host only; it keeps neither. A client says it can keep a mode's secrets (`?s=` on its address), and a room whose host's client keeps a mode's secrets is open only to clients that do, at a seat and in the stands. The others are told "This game mode keeps secrets that your version cannot hold". The stands see the public snapshot and the reveals when they are made. The statistics are written down as for any game, and a game of a secret mode is a replay too: the host reports what the seats answered with each round's report, once the round is over, and the replay gives every answer to `receiveSecret` again at the moment it came. Until the round is over the relay holds none. See [multiplayer.md](multiplayer.md#secret-state-of-game-modes).

**The banner at the end of a round.** The banner that opens a round's end on the field has three texts: the title ("Niemand übrig"), the line under it (who won the round and what it paid, or that no ship survived) and the small line (the last kill). They fit the game's own rules, and a mode with other rules may need to say something else. Override `roundText(summary)` and return only what differs; a part left out stays the game's own text, and the default, `{}`, changes nothing:

```ts
class Elimination extends ClassicMatch {
  roundText(summary: RoundSummary): { title?: string; line?: string; detail?: string } {
    return summary.survivor === null ? { line: pick({ de: 'Der Himmel ist leer.', en: 'The sky is clear.' }) } : {};
  }
}
```

It is asked each frame the banner is up, so keep it cheap and a function of the summary and the match; the texts are shown as given, so write them in the language in force (`pick`, `t`). It is for the banner on the field only: the awards under it, the pause page and the game-over page keep their own texts (a single-player run says its title and line through `heading()`, above). `RoundSummary` (`title`, `survivor`, `team`, `bonus`, `lastKill`) is exported from [`api.ts`](../src/extensions/api.ts).

**Firing a CPU seat's own aim.** A mode that plans a CPU's shot by itself (it searches with less than the core's planner knows, say) sets `angle` and `power` on the player and then has to fire them. `commitPlayer(id)` will not do it: it asks `canAim`, which is false for every CPU seat so that the human input paths (`adjustPlayer`, `setPlayerAim`, the fire key) can never steer one. A `ClassicMatch` (and so `SolarMatch` and the other subclasses of it) has a protected `fireFor(id)` for this. It does what `commitPlayer(id)` does for a seat on turn in the aiming phase and fires the aim that is set on the player, but the seat need not be a person and nothing about it is touched: `p.cpu` stays what it was before, during and after the shot, so the banter, the events and the host's online handling see a CPU throughout.

```ts
class OwnPlanner extends ClassicMatch {
  protected updatePhase(dt: number): void {
    const p = this.players[this.current];
    if (this.phase === 'aiming' && p?.cpu && this.searchDone(p)) {
      p.angle = this.found.angle;
      p.power = this.found.power;
      this.fireFor(p.id);
      return;
    }
    if (!p?.cpu) super.updatePhase(dt); // a CPU's turn is this mode's own
  }
}
```

Every other guard stays: it does nothing for a seat that is not on turn (in a simultaneous salvo: one that has locked in, is out or is away), or in a replay; while a round's announcement is up it ends the announcement instead; in a flight it forks an armed splitter; a ship that aims a placement lays it and spends its shot; and the bet window and a salvo's lock go the way they go for a person, so the shot leaves through the same `fire()` or `lock()`. `canAim` is not asked (overriding it changes nothing here, and human input keeps going through it alone). The hook is local to the host's simulation: it adds nothing to the wire, the room's rules or the relay, and a match that does not call it plays as before. It is `ClassicMatch`'s only: `HorizonMatch` has none. `tests/game/fire-for.test.ts` pins it.

**What `api.ts` gives a mode.** A mode on `ClassicMatch` that hides the field, teleports ships or plays its CPUs by itself needs no import from inside the game:

| Name | What for |
| --- | --- |
| `MatchOptions`, `PlayerState`, `RoundTitle` | The types of what a match is made with, of a seat in it (`this.players`) and of a round's ending (`RoundSummary.title`). They are the ones `GameEvent` and `RoundSummary` come with; `../game` and `match-types` name the same types. |
| `DarkMatter`, `DARK_FOUND_RADIUS` | Dark Matter: the type of the matter that hides the field from each player but where their own shots flew, and how close (in field units) a rival's shot must come to a ship for it to be found. |
| `aimedSpot(world, from, angle, power, ship?)`, `teleportLanding(world, owner)` | Where an aim reaches, walked back to somewhere a ship may rest (pass `ship` for a teleport and it is also kept clear of the other ships), and the test of where ship `owner` may land, made once and asked of many spots. |
| `Shot`, `ShotRules`, `StyleKind` | A CPU that plans by itself flies its candidates in the real physics: `new Shot(world, shooter, angle, power, rules)`, then `shot.step()` until it returns an end. Leave out the constructor's other five parameters (style tracking, spared ships, armor piercing, plasma, rider): they are the game's own bookkeeping and may change. A planner that only needs the outcome of a flight may find `cpuLevels` enough. |
| `Volley`, `VolleyEvent` | The types of a flight and of what happens in it, for a mode that overrides `ClassicMatch.onVolleyEvent(volley, e, live)`: `import { ClassicMatch, type Volley, type VolleyEvent } from '../api'`. Types only: the constructor of `Volley` and anything that changes a flight stay the game's. (`VolleyShot` is the one shot of a flight.) |
| `PHYSICS`, `POWER_RANGE`, `FIELD` | The scale of the flight (`SHIP_RADIUS`, `MUZZLE`, `DT`, ...) and the ends of a power (`POWER_RANGE.MIN`, `.MAX`), read only. The game's `AIM` is not offered: it holds the menu's lists of caps and steps, and those belong to the game. |

**Where it appears.** In the title screen's mode cards (local half), in the pager of the setup page and of the create-room page (the host of a waiting room pages through the modes and the room follows), in the room list and the room itself, and in the statistics' game list. Its rules page and presets are the family's (`baseMode(mode)`); a custom preset made under it is the family's. The tournament does not offer it (every team plays every match, and only some clients have the mode), nor do the quick game and the preset gallery. `mode` (the older entry above) stays what it was: a card that plays one match on this device, never in a room.

**Online** a mode is the identity of a room, so the smallest-set rule of power-ups does not apply. The relay creates a room of it only when its operator named it (`EXTRA_GAME_MODES=double-stakes:stakes`, see [multiplayer](multiplayer.md)), and only a client that announced it (`?g=` on its address) can create, join or watch such a room. The room list shows the room to the others with a mark ("Braucht eine Erweiterung") and without a join or watch button, and a relay turns an attempt away with an error; a host cannot change a waiting room to the mode while somebody in it lacks it. A client that lacks a mode cannot fly a replay of its games either (the statistics list says so). The statistics keep each round under the mode's own name, and the page counts the modes of extensions together.

## Power-ups of your own

`powerUps: [powerUp]` adds power-ups, named `<extension id>:<id>`. A power-up lies on the field like the game's own (`weight`: how often, the game's run from 0.2 to 0.8), a ship holds one at a time, the key arms it and the next shot carries it and uses it up. What it does is a `mechanic` (the stages above, without a name and without `applies`: it acts in the shots that carry it); how it looks is a `color`, a `symbol(ctx, x, y, r)` and a `name` in both languages ([`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) lets a shot through planets with one `hit`). `cpuIgnores: true` makes a CPU leave it lying. A power-up of an extension is **never on by itself**: the standard rules lay only the game's own, and the power-up menu lists it once the extension is on.

What may be in an online game is decided by the relay, not by the extension. The relay lays the game's own power-ups and the names its operator gave it (`EXTRA_POWER_UPS=mine:ghost`, see [multiplayer](multiplayer.md)); it refuses any other in a room's rules and in a report, so a client cannot invent one. Clients say which of them they have, and **a table plays by the smallest set**: when a game starts, the power-ups every client at the table has are laid and the rest of the host's choice is left out, so a table of players with and without your extension plays with what all can read (if nothing of the choice is left, without power-ups). Offline there is no list: whatever is registered can be chosen. A rider reaches the statistics too: the host's shot log names it in the shot's `rider` and `powerUp` (the relay accepts the names the operator gave it, like everywhere else), and the relay's facts say how often it flew and how often it hit (next section).

### What a CPU does with it

Without more, a CPU takes the power-up and arms it at once, and the next shot carries it whether that helps or not. `cpu: { wantsToArm(context) }` lets the power-up say when to arm it (`PowerUpCpu` in [`powerups.ts`](../src/sim/powerups.ts)). A CPU with such a power-up keeps it back, plans its shot plain as ever, and then asks `wantsToArm` once. Without a `wantsToArm` (`cpu: {}`) it arms when the plain plan found no hit. On a yes the CPU arms the power-up and **plans again with the rider flown in every candidate shot**: the planner runs the same physics as the shot will, so the mechanic of the power-up acts in the plan as it will in the flight, and the new plan is the one it fires. If that plan finds no hit either, the CPU takes its plain plan back and keeps the power-up for a later shot; the power-up is spent only by a shot it rode. On a no it keeps it.

The `context` is plain data and a pure function of it, so a decision is the same in a replay and a test: the `world`, the `shooter`, the CPU's `level` (`easy`, `medium`, `hard`, `hawking`), the `enemies` and `friends` as seats, the `rules`, the `plain` plan (`aim`, and `blind`: the finished plan hits nobody) and `fly(aim, withRider)`, which flies one shot in the real physics, plain or carrying the power-up. A decision may ask different things of different levels, so they still differ: [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) is armed by every CPU when its plan is blind, and by all but the easiest when a planet stands on the line to the nearest enemy. The question is asked once per plan and only while the power-up is held, so a match without such a power-up plans as before, and one with it pays at most a second plan per shot that decides to use it (`tests/game/cpu-extension-powerups.test.ts` pins both).

What a power-up that is aimed and laid (a placement) would tell the CPU is not part of this yet: the power-ups of an extension are riders only.

## Anomalies of your own

`anomalies: [anomaly]` adds anomalies, named `<extension id>:<id>`. An anomaly is a rule of the whole match, chosen in the anomalies menu among the game's own and on from the first shot to the last: every shot of a match that chose it flies with its `mechanic` (the stages above, without a name and without `applies`). It has a `color`, a `symbol(ctx, x, y, r)` and a `name` and a `hint` in both languages, which the alarm at the start of a match, the round's chips and the rules pages show like those of the game's own ([`crosswind`](../src/extensions/bundled/crosswind.ts) pushes every shot to the right with one `force`). It is never on by itself: a new game starts with none, and a saved choice that the build no longer knows is dropped. A CPU needs nothing more to cope with one: it plans every shot in the physics of its match, so the mechanic of a chosen anomaly acts in the plan as in the shot, and the shot it picks is the one that hits in the crosswind (`tests/game/cpu-extension-powerups.test.ts`).

Online it follows the power-ups' rule: the relay lays only the anomalies its operator named (`EXTRA_ANOMALIES=mine:wind`, see [multiplayer](multiplayer.md)), refuses any other in a room's rules, and **a table plays by the smallest set**: the anomalies every client at the table has, beside the game's own. The mechanic acts wherever a match chose the anomaly, so a client without the extension must not be at the table of a game that uses it (the relay keeps it out of the stands of such a game).

## Extras for the Wertung

`bonuses: [bonus]` adds extras to the scoring of a versus match, named `<extension id>:<id>`: what a kill of an enemy pays on top of its points, as first blood, the bounty or revenge do. A bonus is a pure function of what happened:

```ts
bonuses: [{
  id: 'far-hit',
  name: { de: 'Fernschuss', en: 'Long range' },
  hint: { de: 'Ein Treffer aus über der halben Feldbreite.', en: 'A hit from more than half the width of the field.' },
  color: '#7fd1ff',
  points: 150,
  detect: ({ shot }) => !shot.stray && shot.distance >= 700,
}],
```

`detect(context)` is asked once for every kill of an enemy (not for a self-hit or a teammate; the daily challenge pays no extras at all), after the game's own extras and before the kill is noted. It says `false` (or 0) for nothing, `true` for the bonus's `points`, or a number of points. Whole points, 1 to 2000 for one kill, times what the round's points count for (a jackpot round pays double) and the share of a melted shot, rounded, as for the game's own extras. It can only add: there is no way to take points away, and `SCORING` itself stays closed, so a hit's own points are never replaced. A bonus that throws is named once on the console and counts as no.

The `context` ([`BonusContext`](../src/game/bonuses.ts)) is frozen, plain data, the same on every machine:

| Field | What it tells |
| --- | --- |
| `mode`, `round`, `rounds`, `turn`, `seconds` | The match's mode, the round from 1 (and how many there are, 0 if endless), the volley of the round the kill is in, and the seconds since the round began |
| `killer`, `victim` | A seat: `id`, `team`, `score` as the volley went up, `shots` fired this round, `kills` (enemies taken this round before this one), `cpu` |
| `shot` | `power`, `angle`, `rider` (`plasma`, `piercing`, `preview` or an extension's power-up, else null), `plasma`, `piercing`, `stray` (a defense's missile that lost its shot), `fused`, `style` (the trick shots it made: `swingby`, `bank`, `graze`, `photon`, `airtime`), `swingbys`, `time` (seconds in the air), `length` of its path and `distance` from the shooter's ship to the victim's |
| `firstKill`, `kills` | Whether it is the round's first enemy kill, and the enemy kills so far this round as `{ killer, victim }` |
| `scores`, `payFactor` | Everybody's score as the volley went up; what the round's points count for |
| `paid` | The game's own extras this kill pays (`firstBlood`, `bounty`, …), to make a bonus that only fits where none does |
| `field` | The size of the field |

So a bonus can ask whether a kill was a bank shot (`shot.style.includes('bank')`), came with a rider, took the leader (`scores[victim]` against the others) or was the third kill of a round (`killer.kills === 2`). It is a function of this record and nothing else: no clock, no dice, no memory of its own, so a test calls it with a record and gets the same answer. What an end-of-round extra (the comeback) or a card's mark (what a kill would pay) says is not part of it yet: a bonus is paid per kill and has no mark.

It is shown where the game's own extras are: the callout over the kill, in the bonus's own name and colour; the round's report to the relay (`bonuses`, with the name); and a block "Extras aus Erweiterungen" on the match's statistics page with what each paid to whom. With no bonus registered the match asks nothing and pays nothing for it: golden records are the same.

**Online.** The points are the host's, like all points: it detects and pays, and the guests are told by the `bonus` events. The relay accepts a bonus name in a report when it is one of the game's own or one its operator named (`EXTRA_BONUSES=long-range:far-hit`, see [multiplayer](multiplayer.md)), clients say which they have (`?w=`), and **a table plays by the smallest set**: `game_start` names the bonuses every client at the table has (`bonuses`), and the host's match pays those only. An online game never pays a bonus that this device alone has. A guest that meets a bonus name it does not have shows it by the name, uppercase, in the sodium colour; it never fails on it. The relay keeps the table's bonuses with the game (`stat_matches.extras`) and gives them back in its replay (`bonuses`), so a replay pays the ones this build has; one it lacks is not paid, and the replay flies the same with fewer points.

The statistics keep an extra by its name; the fact that names the most-paid extra ranks the game's own only (a fact numbers its kinds by their place in the game's list), and the points of an extension's extras are in the totals.

**Not covered.** A bonus is paid for a kill, never at the end of a round, and it has no mark on the scorecard: a round-end extra (the game's own `comeback` is one) is not an extension point yet. The statistics count a bonus in `bonusPoints` and in the table, but the fact `topBonus` ("the extra paid most often") names the game's own only, since a fact carries a kind as its place in the game's own list and an operator's name has none.

## CPU levels of your own

`cpuLevels: [level]` adds levels for a CPU seat, named `<extension id>:<id>`, next to Kepler, Newton, Einstein and Hawking. A level does not search for itself: the game's planner does ([`ai.ts`](../src/sim/ai.ts)), and the level changes what it aims at, how hard it tries and what it counts as a good shot ([`cpu-levels.ts`](../src/sim/cpu-levels.ts)). [`pilots`](../src/extensions/bundled/pilots.ts) has a daredevil and a careful one.

| Field | |
| --- | --- |
| `name`, `hint` | In both languages. The name is on the seat's picker, the hint its tooltip. |
| `base` | `easy`, `medium` (the default) or `hard`: the level it is built on. It takes that level's numbers, search and way of handling power-ups, and is what the level plays as where its extension is missing. Hawking is not a base: its search flies whole trick shots and costs more. |
| `plan` | Numbers that replace the base's: `angle` and `power` (aim error on the first shot), `decay` (how fast it learns), `selfMargin` (how close to home a shot may pass), `powerFrugality`, `optimizeHitPower`, `distanceBias`, `grudge`, `pickupAppetite`, `greed` (0 to 1: how much it cares what a kill pays, as the marks on the cards show), plus `effort` (the share of the base's search it does), `lookahead` (seconds of flight) and `focus` (see `chooseTarget`). Each has bounds (`CPU_PLAN_BOUNDS`); an extension with a number outside them is left out with a message, and a number that gets in anyway is moved to the nearest end. |
| `chooseTarget(context)` | The enemy it wants this shot (a seat) or `null`. The sweep then aims at that enemy `focus` times more often than at the others. It still takes a hit on any enemy it finds. The `context` has the `world`, the `shooter`, the living `enemies` (seat, position and distance, nearest first), the `friends`, the shots fired this round (`attempt`) and who shot this CPU down last, in this round or the one before (`grudgeTarget`). |
| `scoreShot(context, candidate)` | A number added to the planner's cost of one candidate shot (lower is better): re-ranks what it found. The `candidate` is the aim, whether it `hit`, how it ended, how close it came to the enemies and to home, and how many pickups and enemy cannons it met. It can never turn a miss into a hit or a hit into a miss, never excuse a shot that would kill the CPU or a teammate, and is cut to ±1000. |
| `banter` | Lines for `nearMiss`, `kill`, `died` and `ownGoal`, in both languages (`{name}` is the enemy's name). A kind left out is said in the base level's voice. |

Both hooks are pure functions of what they are given, like `wantsToArm`: no dice, no clock, never a change to the `world`. That is what keeps a seeded match the same in a replay and in a test. A hook that throws or answers something that is not a number (or a seat) is named once on the console and counts as not there.

**What it costs.** A level can only think less than its base: `effort` runs from 0.2 to 1, and `lookahead` is at most what the match allows. The hooks run per candidate (`scoreShot` for every shot the planner flies, a few hundred a plan), so keep them cheap. The game's own levels pay nothing for any of this: they have no hooks, the search is unchanged and `tests/golden/` stays as it was. `npm run bench:sim` shows what planning costs.

**Where it can be chosen.** On the players page and in a room's CPU seats, after the game's four, once the extension is on. The choice is saved with the seats. A saved seat whose extension is not on is kept (it plays as Newton and shows as "Extension CPU", or "Erweiterungs-CPU") until the extension is back or the player picks another; a seat that is not even spelled like a level is replaced by the default.

**Online.** The host's page plays the CPUs, so a level only has to be in the host's build. What travels is its name, and the relay checks it like every name an extension brings: it seats a level only when its operator named it (`EXTRA_CPU_LEVELS=pilots:daredevil,pilots:careful`, `RELAY_EXTRA_CPU_LEVELS` in the deploy, see [multiplayer](multiplayer.md)). The relay names the seat after the level ("Daredevil"). A client without the extension shows that name and a neutral label for the level and never refuses a room for it; a host without the extension plays the seat as Newton. There is nothing to announce and no smallest set.

## Effects and sounds

A power-up or an anomaly can show and sound what it does. `effects` on it is an object of handlers; each gets an `fx` (a few pieces to draw with, below) and what happened. `sounds: { name: spec }` on the extension names the sounds `fx.sound(name)` plays. Handlers run on the display side only and never change the match, so they cannot put an online game out of step.

| Handler | When | Gets |
| --- | --- | --- |
| power-up `spawn`, `fade` | the pickup appears on the field, or runs out | its place |
| power-up `pickup` | a ship takes it | where it lay, the seat, its colour and the ship's place |
| power-up `fire`, `end` | a shot that carries it leaves the ship, and its flight is over | the shot (seat, colour, place, velocity); `end` also how it ended (`ship`, `planet`, `hole`, `lost`, `timeout` …) |
| `note` (power-up and anomaly) | the mechanic called `shot.note(kind, value?)` | a plain record at the shot's place (`ShotNote`) |
| anomaly `alert` | the alarm that opens the match (every round in Mayhem) | the size of the field |
| anomaly `fire`, `end` | every shot of a match that chose it | as above |

`spawn`, `fade` and `pickup` may return `'replace'` to leave out the game's own burst and sound for that event (`ghost-shot` does, for a pickup of its own look); otherwise theirs happens as well.

`fx` ([`extension-fx.ts`](../src/render/extension-fx.ts)) is not the renderer: `burst` (sparks), `ring`, `flash` (a fireball), `beam` (a streak), `callout` (text, or a `{ de, en }` pair), `shake` and `sound`, all in field units and `#rrggbb`. Every size is held to a limit and every kind spends from a budget of a frame (`FX_BUDGET`), so a handler that fires for forty shots cannot flood the field. Sparks and fireballs follow the player's particle setting, `shake` the reduced-motion one.

**A mechanic stays a pure function.** It does not draw or play anything. If it wants an effect it calls `shot.note('through')` (at most 16 wait to be taken, and nothing is kept unless a handler listens: the flight the CPU plans pays nothing), and the display turns the note into a `note` handler call. The simulation never reads a note, so the flight is the same with or without it.

**Sounds.** A sound is either tones and noise, as the game's own are (`{ tones: [{ from, to, dur, vol, type, at }], hiss: [{ from, to, dur, vol, at }] }`, at most 8 and 4, 3 s long, 20 to 12000 Hz), or a recording that ships with the extension (`{ url }`, from `import url from './boom.ogg'`; it loads when the match starts, and if it is late on its first play it is skipped after a second). They are game sounds: they follow "Spielsounds", play nothing where there is no audio, and the same sound is not played twice within 40 ms. The registry ([`sound-registry.ts`](../src/platform/sound-registry.ts)) only keeps the names; where a sound plays is a `SoundOutput` (`setSoundOutput`), which the game's `Sound` is.

**What an online guest sees.** Nothing new goes over the wire. A pickup's events already carry the power-up's name; the host's snapshots carry each shot's rider and the guest carries the flight on itself (and so produces the notes), so a client that has the extension derives the same calls: it sees and hears what the host does. A guest turns a note into an effect once even though a fresh snapshot makes it fly some steps again (by the shot's time). A client without the extension has no handler and sees the game's own pickup effect and nothing else; it cannot sit at a table that lays an anomaly of the extension anyway. A killcam does not call the handlers again.

With no handler registered the game pays nothing: the events, the frame and the alarm return at a check.

## Rules of your own

`rules: [rule]` adds rules to the rules of a game, named `<extension id>:<id>`. A rule is one of three kinds, and a value out of what it offers:

| `kind` | Value | `options` | The rules page shows it as |
| --- | --- | --- | --- |
| `flag` | `true` or `false` | none | a switch |
| `choice` | one of the options | all whole numbers or all words (lower case, digits and hyphens, starting with a letter) | a bar for up to four words, otherwise a slider |
| `set` | some of the options, each once, in the options' order (may be none) | words | tiles |

A rule has a `default` (a legal value), a `label` and a `hint` in both languages (the hint is the tooltip on the label), `optionLabels` for the words and numbers it offers (`{ heavy: { de: 'Dick', en: 'Thick' } }`; an option without one is shown as it is), a `group` (the block of the rules page: `match`, `field`, `shots`, `twists`, the default, or `online`, which is only in the rules of an online room) and optionally `modes` (where the rules page lists it: see below). Written wrong, the extension is left out and the console says what is wrong (`extraRuleProblems`).

The values live in `rules.extra`, a record from the rule's name to its value, beside the closed table of the game's own rules (`RULES` in [`roomRules.ts`](../src/data/roomRules.ts)), not in it, and not in the relay's contract. **Only values that differ from the default are in `extra`; a rule that is missing has its default** (`extraValue(extra, id)` reads it that way), and `extra` itself is missing when no rule differs. Settings, presets and rooms save and send `extra` as they do the rest of the rules. `roomRulesFrom` drops every rule the build does not have and every value that is not legal, so a saved rule of an extension that is switched off is gone the next time the settings are saved. The settings are read before the extensions start, so what was saved for a rule is put back when the rule is registered (`restoreExtraRules`).

**Where a rule is listed.** `modes` says on which rules pages the rule stands (the setup page and the room's, the summary of changed rules); left out, it is on every one. A name of the game's own modes (`'classic'`) lists it on that mode's page and on the page of every mode of an extension built on it (`family: 'classic'`). The full name of a mode of an extension (`'my-ext:arena'`) lists it on the page of that mode alone, not on Classic's and not on another mode of the same family. Both kinds may be mixed (`modes: ['horizon', 'my-ext:arena']`), and a mode of another extension may be named: a name that has the extension's own id must be one of its modes, or the extension is left out and the console says so. **This is a client-side listing and nothing else.** The value, `rules.extra`, the relay's `EXTRA_RULES` and what a table shares do not look at `modes`; a rule that is not listed for a game keeps the value it had.

What the rule does is up to the extension. A rule with a `mechanic` (the stages above, without a name and without `applies`) acts in every shot of a match whose rules give it a value for which `acts(value)` is true (by default: a switch that is on, a choice that is not its default, a set that is not empty). The mechanic reads the value from `shot.rules.extraRules['<extension id>:<id>']`, which holds only the values that differ from the default, so use `extraValue` for the default when it matters; [`thick-air`](../src/extensions/bundled/thick-air.ts) is a choice of "none, light, heavy" whose `drag` stage slows every shot by it. A rule needs no mechanic if something else reads its value: a mode, an observer or a power-up of the same extension can take it from the match's settings (`match.settings.extra`).

**Presets and tournaments.** The game's own presets and the preset gallery never set a rule of an extension: a preset stands for the default of each. What a player has set counts everywhere else: a game whose rule differs from a preset is no longer that preset (`matchingPreset`), and the setup page lists it among the changed rules (`changedExtraRules`). A player's own preset keeps `extra` with the rest. A tournament template holds the game's own rules only and a file with `extra` in it is refused: it travels between people and relays that may not have the extension, and a tournament has to play the same everywhere.

Unlike the mechanics of a mode, the mechanic of a rule acts online too, for the table's smallest set can only have a rule that every client has (next paragraph). The daily challenge, training and replays of games that never had the rule fly without it.

**Online** a room has a rule only when the relay's operator named it, with the shape of its value: `EXTRA_RULES=thick-air:drag=choice:none|light|heavy` (`extension:name=flag`, `=choice:a|b|c` or `=set:a|b|c`, several separated by commas, see [multiplayer](multiplayer.md)). The relay refuses a room's rules that name any other rule or give one an illegal value, so a client cannot invent one, and it does not know a default: it takes the values that differ from it and nothing else, so the operator's list needs only the shape, and the default is the extension's own. Clients say which rules they have, and **a table plays by the smallest set**: a rule that somebody at the table (the host, the guests, the stands) lacks is at its default for everybody in the game's rules, and the rest keep the host's values. The lobby says which rules fall away and for whom, as it does for power-ups. A running game that plays by a rule keeps out of its stands whoever lacks it.

## Colour sets and ship designs

- `palettes: { name: palette }` adds colour sets (`Palette` in [`palette.ts`](../src/data/palette.ts): six player colours, at least three teams of three shades, a drone colour, all as `#rrggbb`). A game plays up to five teams: a set with three takes the game's own fourth and fifth family for teams 4 and 5, so only a set that wants its own colours there needs to bring five. They are named `<extension id>:<name>` and chosen with `choosePalette(name)` (null for the game's own). The colour-blind setting always wins over a chosen set.
- `ships: [design]` adds ship designs (`ShipDesign` in [`ship-designs.ts`](../src/render/ship-designs.ts): an `id` and a `ship(ctx, color, time, thrust, phase)` that draws in the ship's own frame, nose along +x, as a look's does). They are named `<extension id>:<id>`. `chooseShipDesigns(seat => id | null)` (from [`api.ts`](../src/extensions/api.ts), with the `ShipDesign` type) says which seat flies which, by the full name; null leaves a seat to the look, and so does a name that no design has. A design is drawn in every look, so keep it cheap: it runs for every ship every frame.
- Use the chooser like this:
  - **One chooser is active.** A second `chooseShipDesigns(fn)` replaces the first, whoever made it (two extensions that both choose fight, and the later call wins), and `chooseShipDesigns(null)` takes it away: every ship is the look's own again. Nothing clears it when a match ends, so it stays until you change it. Set it in `start` (from the player's saved choice) or at the beginning of a match from `observe`, and clear it where you set it.
  - **It is asked for every ship every frame.** `fn` gets `player.seat` (0-based, the seat's place in the room, not the index in `match.players`) once per drawn ship per frame, so it must be cheap and must not allocate: look the id up in an array or a constant, never build an object, a string or a closure in it. It is asked for a ship that is flying and for one that a black hole is taking; the escape pods of the shot down are drawn by the look and never ask.
  - **Seats are not the local setup in some matches.** Online, `seat` is the seat the room gave, the same on every client, and each client asks its own `fn`: you dress a seat with your design for you alone, and a table full of players with designs sees every ship in the design its own screen chose. In a replay the seats are those of the recording. A choice that goes by "my ship" has to know which seat is the player's. An observer's `raw` (the match itself) has it: `raw.viewer` is the player at this screen online and `null` in hot-seat, so `raw.players[raw.viewer].seat` is the seat. `raw.fansOn` is true in an online match and `raw.replaying` while a recording flies. Keep the match from `observe` where `fn` can reach it, and return `null` for every seat that is none of your business.
  - **It is drawn on this device only.** The design, the choice and the seat they sit on are never sent to the relay or to the other players, as with a look or a colour set.
  - **The flame is yours to draw.** A design draws the whole ship, engine plume included, and `drawEngineFlame` of the game's own looks is not in `api.ts`: it needs the caller to have set `globalCompositeOperation = 'lighter'` and is not a promise the game makes to extensions. `hullPath(ctx)` is, if you want the game's hull as a starting point. `thrust` is 0 while idle and 1 while this ship aims, `phase` is different for each ship so that two flames do not flicker in step.
- Put the player's choice back in `start`, from the extension's store.

## Avatars, emblems and room looks

`avatars`, `emblems`, `roomSymbols` and `roomColors` add to what other players see of you: the symbol beside a player's name in the lobby, the HUD and the tournament, a team's emblem, and a room's symbol and colour (also a team's colour). Each has an `id` (the extension's id goes in front: `badge-pack:fox`), a `name` in both languages and, to draw it, `paths`: SVG path data on a 24 × 24 grid, one string per shape, cut-outs as holes (even-odd), tinted in the colour of whoever wears it, as the game's own are drawn (`AVATAR_PATHS`). A colour is a `color` as `#rrggbb` instead. There are no images: a picture could not take the player's colour, and the HUD draws an avatar from a cached `Path2D` that costs nothing a frame. The pickers (the lobby's profile and look dialog, the tournament's team card) list the ones the client has after the game's own.

```ts
avatars: [{ id: 'fox', name: { de: 'Fuchs', en: 'Fox' }, paths: ['M2.5 3 8 7.2c1.2-.5 …Z'] }],
roomColors: [{ id: 'sunset', name: { de: 'Abendrot', en: 'Sunset' }, color: '#ff7a45' }],
```

**Online** the relay's operator lists them (`EXTRA_AVATARS=badge-pack:fox`, `EXTRA_EMBLEMS`, `EXTRA_ROOM_SYMBOLS`, `EXTRA_ROOM_COLORS`, see [multiplayer](multiplayer.md)). A client announces what it owns in its address and can use only that. Everybody at the table gets the name as it was picked.

**A client without the extension sees a stand-in.** It draws a built-in avatar, emblem, symbol or colour chosen by a hash of the name (always the same for the same name, from a short list of calm ones), shows its name as that stand-in's, and is never refused or crashed by a name it does not know. `avatarPaths`, `emblemPaths`, `roomColorCss` and the lobby's icons do this; code that draws one of these goes through them and never indexes `AVATAR_PATHS` with a name from the wire. A saved choice whose extension is not in this visit keeps its name in the settings and goes out as the game's default until the extension is back.

**Offering one only when it is earned.** Each of the four takes an optional `available: () => boolean`, for cosmetics that come from a progression of your own (a level, an unlock):

```ts
avatars: [
  { id: 'comet', name: { de: 'Komet', en: 'Comet' }, paths: ['M3 21 12 12'], available: () => myLevel() >= 5 },
],
```

While it returns false the cosmetic is in no picker, is not announced in the connection address, and a saved choice of it goes out as the game's default (as a choice whose extension is missing does); when it returns true again the saved name goes out as it is. The game asks each time it builds a list (a picker opens, a message is sent, a connection is made), so a change needs no restart. `available` is synchronous and must not throw: a throw counts as false and is named on the console once. It is local to the client and never sent, and it never affects drawing: a client that has the extension still draws the cosmetic when another player wears it, whatever `available` says here. The relay does not know about it and keeps checking names against the operator's list only. Without `available` a cosmetic is always on offer. The names go to the relay in the connection address, so one that becomes available while a connection is open is announced from the next connection on, and the relay refuses it until then ("That symbol is not one your game has").

**Why a ship design or a colour set is not sent.** Both stay a choice of this device, like a look. A ship design is drawn in the field for every ship every frame, so showing a stranger's would need its drawing in every client (or a stand-in per frame) and a new field on every seat in `room_update`, `game_start` and the host's snapshots: a wire change across the relay's room code for something no rule depends on. A colour set is worse: the seat colours are what a game reads players by (teams, the kill ticker, a colour-blind setting that always wins), and two clients that paint the same seat in two colours would make a table's talk of "the red one" wrong. The avatar and the room's colour already tell others who you are; a design or a set is for your own eyes.

**On the results page.** A player's avatar shows in the room and the HUD. A build that embeds the game can show it on the page that ends a match too: `setResultAvatars(true)` (from `api.ts`), called before the page is built. Each player's row in the ranking then has the avatar in the player's colour before the name, in place of the small mark in the standings; the badge stays where it is. A team game shows it in the players' list of the statistics page, not in the rows of the teams. A player without an avatar, as in every offline game, keeps the row as it was, and so do the bets' lists. The default is `false`.

## Badges

A badge is a small mark a player's seat shows beside the name, **in addition to** the avatar: an achievement, a skill tier, a club sign. It is for any extension; the game has none of its own.

```ts
defineExtension({
  id: 'my-ext',
  badges: [{ id: 'gold', name: { de: 'Gold', en: 'Gold' }, color: '#ffd27a', paths: ['M12 2 …Z'] }],
  // ...
});

import { setOnlineBadge } from '@core/extensions/api';
setOnlineBadge('my-ext:gold'); // or null for none
```

- `id` (the extension's id goes in front), a `name` in both languages and `paths` on the 24 × 24 grid, as for [avatars](#avatars-emblems-and-room-looks). `color` is `#rrggbb`; without it the badge takes the player's colour. `available` works as it does there.
- `setOnlineBadge(badge)` says which one this player wears. Call it before joining a room or while in one. It is kept while the page is open and not saved, so call it from `start`.
- The game draws it in the room's seats, the HUD, the standings of the pause menu and the result of an online match. It is not in the tournament's roster, the room list or the statistics. A seat wears at most one.
- Your own screens and HUD parts read it from `OnlineSeat.badge` and from `PlayerState.badge` of an online match. A running match keeps the badges it started with; the room's seats change at once, and the next game is made with them.
- **It is the client's own claim and decorates only.** No rule, score, order or matchmaking reads it, and nothing checks that the player earned it. Do not build on it as proof of anything.
- **Online** the relay's operator lists the names (`EXTRA_BADGES`, or `badges` in the [relay manifest](multiplayer.md)). The relay refuses any other, and the seat has no badge.
- **A client without the extension draws nothing.** Unlike an avatar there is no stand-in, and nobody is turned away for another's badge.

## Planet styles and sun kinds

A planet style is a kind of world of your own, named `<extension id>:<id>` like the game's `rocky` or `lava`; a sun kind is the same for the sun of a Solar System (the game's are yellow, orange, red, blue and pulsing). A world holds one only when a match asks for it. Every other world, for every seed, is the game's own, byte for byte.

```ts
planetStyles: [{
  id: 'prism',
  name: { de: 'Prisma', en: 'Prism' }, hint: { de: '…', en: '…' },   // in the planet lexicon
  tints: ['#9fd8e6', '#b9b6f0'],            // the colours a planet of it may have
  weight: 0.5,                              // share of the planets that fit; 0 (default): never by itself
  from: ['rocky', 'ice'], radius: { min: 20 }, solar: true,   // optional: which planets may become it
  density: { min: 1.1, max: 1.8 },          // optional: replaces the 0.75 to 1.3 the game draws
  durability: 2,                            // optional: times the hits it takes under Unstable
  art: { like: 'crystal', paint(ctx, { radius, seed, tint, look, ps }) { … } },
}],
sunKinds: [{ id: 'violet', ..., from: 'blue', weight: 0.9, ramp: […], beat: 'pulsing' }],
```

**Looks.** `art.like` names one of the game's styles. Every look draws the planet as that style, with its own textures, light and motion, so the style works in Simple, Forged and Holo without a painter for each. `art.paint` draws once over it, in field units with the planet's middle at (0, 0), clipped to the disc unless `art.reach` (1 to 3, as a multiple of the radius) lets it draw a ring or halo. The result is one sprite per planet, cached and stamped like the game's own, so a frame without such a planet costs nothing and one with it costs a `drawImage`. `paint` is static: for motion, pick a `like` that has it. A sun kind is one of the game's (`from`) with the fields it changes (`ramp`, `corona`, `glows`, `core`, `loops`, `chromosphere`, `wash`, `holo`, `spots`, `reach`, `grain`, `churn`, `beat`: steady, pulsing or flaring), drawn by every look.

**Generation.** The match asks by name: `new SolarMatch(settings, { worldStyles: { planets: ['my-ext:prism'], suns: ['my-ext:violet'] } })` (`MatchOptions`). Planets keep their places, sizes and seeds; the roll for each planet comes from its own seed, never from the world's random stream, so only the dress of some changes. `weight` is the share of the planets that fit `from`, `radius` and `solar`. `density` is mapped onto the range you give, so the world's layout does not move, and `durability` becomes `planet.tough`. A planet laid by hand takes any style (`layoutSector`, `PlacedPlanet.style`); an explicit density is kept. A sun of an extension's kind is a sun whose seed is 2^31 or more: the top 11 bits name the kind, the low 20 keep the seed, and two names that read the same there are refused when the second is registered.

**In the data.** A planet's `style` is a string and `tough` a number; the sun's kind is in its seed. Snapshots, replays and `structuredClone` carry them as they are. A style this build does not have (an old snapshot) is drawn as one of six plain worlds of the game's (`fallbackStyle`: the same for the same name, in every look) and never throws. Its colours are those of that stand-in. A replay never meets one: the relay keeps the table's `planetStyles` and `sunKinds` with the game and returns them with the replay, and a build that lacks one does not fly it (`replayNeeds`): the statistics page says "Dieses Spiel braucht eine Erweiterung, die hier aus ist" and names it, since worlds laid without the style would not be the game's.

**Online.** The relay's operator names the styles (`EXTRA_PLANET_STYLES=my-ext:prism`) and the sun kinds (`EXTRA_SUN_KINDS=my-ext:violet`); a client says which it has (`?p=`, `?k=` on its address); `game_start` carries those every client at the table has (`planetStyles`, `sunKinds`) and each client asks for those. Every client builds the world from the seed, so a client without a style would lay another world: it falls away for the table instead. Nothing is a rule of the room, so the host chooses nothing, and a table that names none lays the game's own worlds. See `docs/multiplayer.md`.

[`prism-worlds`](../src/extensions/bundled/prism-worlds.ts) is the example (`?ext=prism-worlds`: a mode with glassy planets and a violet sun). The planet lexicon lists the styles and sun kinds of every extension that is on, and `/dev/planets.html`, `/dev/suns.html` and `/dev/looks.html` show them in every look with `?ext=name`.

## Looks

`looks: [look]` adds looks, named `<extension id>:<id>`. A look is how every element of the playing field is drawn (Einfach, Forged and Holo are the game's own); the picker in Settings → Graphics lists the ones an extension adds after them.

```ts
looks: [{
  id: 'scope',
  title: { de: 'Radar', en: 'Radar' },
  extends: 'classic', // a built-in look, or one an extension added before this
  painter: { ship, shot, backdropArt }, // only the elements that differ
}],
```

- `painter` is a `Partial<LookPainter>` ([`painter.ts`](../src/render/looks/painter.ts): one method per element, in field units). With `extends`, every element it leaves out is drawn as the look it extends draws it, so a look can change one ship and nothing else. Without `extends` it must draw all of them (the registry names the missing ones). A key that is no element, or of another kind than the engraved look's, is refused.
- `title` is the name in the picker, in both languages. A `note` in the painter is the line in the gallery; left out, it is the extended look's.
- Draw cheap. Whatever is painted once belongs in `backdropArt` and `border` (they are built into the plate when the window is sized, so a frame pays nothing for them); `sky` and `post` run every frame. A ship runs for every ship every frame. Sprites over live drawing: the game's own looks cache what they can.
- Look at it beside the others on `/dev/looks.html?ext=name` and in a game with `?ext=name`.
- To show your look on a page of your own before it is chosen, draw a scene in it with [a field of your own](#a-field-of-your-own); the player's look stays as it is.

**A look is a device preference and nothing else.** It changes pixels only, in the player's own window. It is never sent to the relay or to the other players, no room rule, message or statistic carries it, and the simulation never reads it (`Settings.look` stays in this device's storage; the `RoomLook` of the lobby is a room's emblem and colour, another thing). Two players at one table can each play in a different look, and a client without your extension plays any game as before.

**A look that is not in this build.** The saved choice keeps its name (a visit without `?ext=name` does not wipe it), but this build draws the Simple look, and the picker shows that, until the extension is back; then the choice takes effect without a click. The first-run picker offers only the game's own looks. Nothing in the game changes for the built-in looks: they are found by name as before, and an extension's painter is only called while that look is chosen.

## An overlay over every look

A look replaces the player's choice. An overlay keeps it and draws on top of it, in whatever look is chosen: a season, an event, a theme for a weekend. `setLookOverlay(overlay)` (from [`api.ts`](../src/extensions/api.ts), as are `strokePolyline`, `choosePalette`, `extensionStore` and the `App` type; it lives in [`render/looks/index.ts`](../src/render/looks/index.ts)) lays one on, `setLookOverlay(null)` takes it away. Call it from `start` or later, as often as you like; one overlay is on at a time.

```ts
setLookOverlay({
  planetStyle({ radius, seed, style, tint }) { … }, // as which style a planet is drawn on this device
  planet(ctx, { radius, seed, style, tint }, ps) { … }, // once per planet, cached with its sprite
  trail(ctx, points, wormholes, color, rank, fade) { … },
  liveTrail(ctx, points, wormholes, color, plasma, time, ended) { … },
  sky(ctx, frame) { … },                          // every frame, under the field
  effects(ctx, frame) { … },                      // every frame, among the effects, in field units
  callout(ctx, text) { … },                       // every floating text; true when you drew it
  post(ctx, frame) { … },                         // every frame, over the field
});
```

- Every part is optional and is drawn after the look's own, with the same arguments (`LookPainter` in [`painter.ts`](../src/render/looks/painter.ts); `effects` is the exception, below). Each runs between `save` and `restore`.
- `planet` paints once into a layer over the planet's sprite, in field units round (0, 0), with room to `radius * 1.25`. The renderer keeps it with the sprite, so a frame pays one `drawImage` a planet. Putting an overlay on or off makes the sprites again.
- `planetStyle({ radius, seed, style, tint })` names the style a planet is drawn as on this device: one of the game's own (the keys of `PLANET_TINTS`, but `star`), or `null` to leave it. The look then draws the planet as it would one of that style, in the same place, size and seed, with its textures, light and variants and a tint from that style's own set, picked by the seed. A seed that locks an ice or lava world gives its locked variant. Your `planet` part is handed the style that is shown. Decide from the planet alone, as the example does, so every screen agrees.
- A name the game does not draw (a style of an extension, `star`, a misspelling), a non-string or `null` keeps the planet as it is; a throw is named once and takes the overlay away. A world of an extension is asked about as the game style it is drawn like. The answer is asked each time the planet is drawn, and the sprite is made again when it changes, so keep it cheap. The planet in the world is untouched: its style, mass, durability (`tough`) and hit box stay what every client at the table shares, and the simulation never asks. Changing those is `worldStyles`.
- `effects(ctx, frame)` draws an animation of your own where the game draws its blasts. A frame is painted in this order: `sky`, planets, trails, ships and pickups, the game's rings, blasts, beams and sparks, **your `effects`**, the callouts (the points of a hit), the escape pods, the matter of the Dark Matter anomaly, `post`. So the callouts stay readable and what the dark hides stays hidden, which `post` cannot do. It is handed the `frame` that `sky` and `post` get, and the context is in field units with the camera and the shake applied, clipped to the plate in a killcam. A [field view](#a-field-of-your-own) calls it after its ships and shots and before `post`. It is not the `effects` of a `LookPainter`, which is the style of the game's own effects; yours draws in addition to them. It is told nothing about the match: hear events with `match.on`, and keep the time of your own animation by `frame.time`, the clock of the screen that draws it. Like `planetStyle`, it is looked for when the overlay is first drawn: an object that gains the part later has to be set again.
- `callout(ctx, text)` writes the floating texts ("+850", "DOUBLE KILL ×2 +300") in the game's place. It is asked for each one on every frame it shows, where the game writes it, so order, dark matter, camera, shake and killcam clip stay. Return `true` when you drew it; `false` leaves it to the game. `text` is `{ text, kind, color, big, age, life, seed }`: `age` is how long it has shown and `life` how long it stays in all (seconds), `seed` is the same for one text on every frame. The context has (0, 0) at the middle of the text, upright however the field is turned, centred alignment, and the game's rise, landing size, small-screen enlargement and fade applied: draw your letters and copy no numbers. The fade is in `globalAlpha`, so multiply it rather than set it. `kind` (`CalloutKind`) is one of `points`, `friendlyFire`, `multiKill`, `bonus`, `clash`, `intercepted`, `style`, `armed`, `cheer`, `bet`, `call` and `extension` (a text from `fx.callout`). A throw is named once and takes the overlay away, and the game writes the text. Looked for when the overlay is first drawn, as `effects` is.
- `sky`, `effects`, `post`, `trail` and `liveTrail` run every frame. Keep them cheap. Something that does not move belongs in a DOM layer of your own over the canvas, which the compositor lays on for nothing. `strokePolyline(ctx, points, wormholes)` strokes a track and breaks it at a wormhole or a loop, as the looks do.
- A part that throws is named once on the console and the overlay is taken away; the frame goes on.
- With no overlay, `painterFor` returns the look's painter as before and a frame costs nothing more; an overlay that leaves `effects` or `planetStyle` out adds nothing for them either.
- Like a look, it changes pixels on this device only. Nothing is sent to the relay or the other players.

```ts
import { setLookOverlay, type LookOverlay } from '@core/extensions/api';

const overlay: LookOverlay = {
  // Every second world is ice, the rest lava; the planet's seed decides, so every screen agrees.
  planetStyle(planet) {
    return (planet.seed & 1) === 0 ? 'ice' : 'lava';
  },
};
setLookOverlay(overlay);
```

A ring of your own where something blew up, under the points that float up from the same spot:

```ts
import { setLookOverlay, type LookOverlay } from '@core/extensions/api';

// Filled by a `match.on` handler; `since` is stamped on the first frame that draws the ring.
const blasts: { x: number; y: number; since?: number }[] = [];

const overlay: LookOverlay = {
  // Field units; the camera, the shake and the clip of the killcam are already set.
  effects(ctx, frame) {
    for (const blast of blasts) {
      const age = frame.time - (blast.since ??= frame.time);
      if (age > 1) continue;
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = '#8fe9ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(blast.x, blast.y, 80 * age, 0, Math.PI * 2);
      ctx.stroke();
    }
  },
};
setLookOverlay(overlay);
```

`choosePalette(name)` (see [colour sets](#colour-sets-and-ship-designs)) and `extensionStore` (see [remembering things](#remembering-things)) go with it: the [`winter`](../src/extensions/local/winter.ts) extension in `local/` lays ice on the planets and sparkles on the tracks, dresses the players in its colours, puts its own CSS on the menu and remembers whether the player turned it off. It is on for everybody in December; `?season=winter` turns it on outside December, `?season=off` keeps it off for a visit.

## A field of your own

An overlay and a look change the player's field. To show planets, ships and shots on a page of your own, such as a look picker that shows each look before it is chosen, `createFieldView(host, options)` (from [`api.ts`](../src/extensions/api.ts); it lives in [`render/field-view.ts`](../src/render/field-view.ts)) adds a canvas to `host` and draws a scene you describe with the same painters the game's field uses, in any look this build has. It is an export, not a field of `Extension`.

```ts
import { createFieldView } from '../api';

const view = createFieldView(host, { look: 'forged', width: 640 });     // `host` is an element; the view adds and sizes its canvas
view.setScene({
  planets: [{ x: 580, y: 460, radius: 90, style: 'crystal', seed: 3 }],
  ships: [{ x: 300, y: 300, angle: -0.2, seat: 0, design: 'my-ext:falcon', thrust: 0.4 }],
  shots: [
    { seat: 0, points: [320, 300, 360, 270, 410, 255], live: true },     // in the air: a live track and a head
    { seat: 1, points: [880, 300, 800, 280, 700, 300] },                 // finished: a trail
  ],
});
view.setLook('holo');                                                    // any look by name; the player's setting stays
view.setOverlay({ sky(ctx, frame) { … } });                              // a `LookOverlay` for this view only
view.setColours(['#ff8660', '#6fe3c8']);                                 // seat colours for this view only
view.setCamera({ x: 300, y: 300, zoom: 3 });                             // up close; null shows the whole field
view.setSize(host.clientWidth, host.clientHeight);                       // a canvas in proportions of its own
view.start();                                                            // its own loop, paused while the host is hidden
view.dispose();                                                          // when the page goes
```

- **The scene is plain data**, in field units (`FIELD.width` by `FIELD.height`, 1280 by 800, whatever `setFieldSize` says of matches). It is drawn in this order: the plate, planets, finished trails, shots in the air, ships. Every list may be left out. A view has no match: no HUD, no sun, no black hole, no pointer handling.
- **Planets** take `x`, `y`, `radius` and optionally a `style` (the game's own or an extension's; a name this build does not have is a rocky world), a `seed` (the same style and seed make the same world in a look; 1 by default) and a `tint`. Sprites are made once per planet and kept by the view, so two views in two looks do not evict each other.
- **Ships** take `x`, `y`, an `angle` in radians as a canvas turns (0 points right, positive turns down the screen), a `seat` (the colour), a `thrust` from 0 to 1 and a `design`, the full name of a [ship design](#colour-sets-and-ship-designs) (`my-ext:falcon`). Without one, or with a name no design has, the look draws its own ship. A design named here is drawn whatever `chooseShipDesigns` says: the choice stays the player's.
- **Shots** take a `seat` and `points`, flat `x, y, x, y, …` with the oldest first. `live: true` draws what the game draws for a shot in the air (the live track and its head at the last point); otherwise the track is a finished trail. Keep the points as close as a flight's are: a step of more than 60 field units is taken for a portal jump, and the line breaks there. A track of fewer than two points is left out.
- **`look`** is any look this build has, an extension's too (`allLooks()` lists them). A name it does not have is drawn as the Simple look. Without one the view follows the player's own look. `setLook(null)` goes back to that.
- **`setOverlay(overlay)`** takes a [`LookOverlay`](#an-overlay-over-every-look) for this view alone, and nothing else is laid over it: the game's own overlay (`setLookOverlay`) is for the player's field and is not drawn in a view. An overlay that throws is named once on the console and taken off this view.
- **`setColours(list)`** gives the colour of each seat by index for this view alone. A seat the list does not reach has the colour of the player's palette. `choosePalette` is not called and nothing of the player's is changed.
- **`width`** is the canvas's width in CSS pixels, its height follows the field's proportions (`setWidth(n)` changes it, `setWidth()` fits the host). The canvas never grows past its host (`max-width: 100%`). `frame: false` leaves out the plate's border.
- **`setCamera({ x, y, zoom })`** puts the field point `x`, `y` in the middle of the canvas. `zoom` is counted from the whole field: 1 shows it all, 3 a third of its width. The canvas stays the size it is, so a close-up costs no more pixels. Sprites are made for the zoomed scale, again only when the zoom changes; moving the centre alone makes nothing anew. `setCamera(null)` shows the whole field. A camera does not move by itself. `fieldPoint` answers through it.
- **`setSize(width, height)`** gives the canvas a CSS size of its own, such as the host's. At zoom 1 the whole field fits in it, centred, and the backdrop fills the rest. `setWidth` goes back to the field's proportions.
- **The loop.** `start()` draws on the animation clock; the look's `time` is the seconds the view has run, so everything that moves does. It pauses while the host is hidden, off the page or in a tab that is not shown. `stop()` leaves the last frame standing. A view that is not running draws one frame after each change, so a still needs no loop. `draw()` draws one frame at once.
- **`view.canvas`** is the canvas the view added to its host, for a snapshot or a style of your own.
- **`fieldPoint(clientX, clientY)`** says where a pointer is on the field, in field units (it may lie outside it). Pointer handling is yours: the view listens to nothing.
- **It writes nothing global.** The player's look, overlay, palette and ship chooser stay as they were. A view is always drawn straight, even while the game's own field is turned on a phone held upright, and the game's turn is put back after each frame. It is a device matter like a look: nothing reaches the relay or another player.
- **Cost.** A view draws what the look draws, so a view in Forged runs its shaders. Keep few views running; `stop()` those that are off screen if the host does not hide them, and `dispose()` the ones a page leaves. `createFieldView` throws where there is no document.

## A setting of your own

`settingsRows: [row]` puts rows on the settings page, where a player looks for a setting of this device.

```ts
settingsRows: [{
  id: 'show',          // the row is named `<extension id>:show`
  group: 'display',    // display, language, device, online, access or touch
  item: () => segmentedRow({
    store,             // the extension's own `extensionStore`
    label: { de: 'Zähler im Spiel zeigen', en: 'Show counter in the game' },
    options: [
      { value: 'always', label: { de: 'Immer', en: 'Always' } },
      { value: 'end', label: { de: 'Nur am Ende', en: 'At the end only' } },
    ],
    read: (stored) => stored.show,
    write: (stored, show) => ({ ...stored, show }),
  }),
}],
```

- A row is `{ id, group, item(app) }`. `id` is lower case letters, digits and hyphens, once in the extension. `group` is one of the page's six (`display`, `language`, `device`, `online`, `access`, `touch`); an extension cannot add a seventh. The row of group `touch` is shown on a touch device only, as the game's own touch rows are.
- `item(app)` returns a row of the menu (`MenuItem`: `segmented`, `toggle`, `choice`, `slider` or `action`). It is called each time the page is built, not once: read texts with `pick(text)` and values with `get()` inside it, so the page follows a change of language and shows what is stored now. The page sets the row's `section`; do not set it.
- The row stands at the end of its group, after the game's own rows, and the rows of several extensions in the order the extensions were added. It is a row like any other: it takes focus, the arrow keys and a gamepad change it, it works by touch, and on a phone it is in the sheet of its group.
- `segmentedRow({ store, label, options, read, write, changed? })` builds a `segmented` row that keeps its value in your `extensionStore`: it shows the first option for a stored value that is none of them, and writes only an option. Texts are `{ de, en }` pairs, read with `pick` when the row is built. For a toggle or a slider write the `MenuItem` yourself.
- Put the value back in force in `start`, from the same store, as for any saved choice (see "Remembering things"), and act on a change in `changed`.
- A row that is not well formed (no id or one twice, a group the page does not have, no `item`) is left out alone, and so is a row whose `item` throws or returns no row, with a message on the console. The extension and its other rows stay.

**A setting is a device preference and nothing else.** The value belongs to the extension and lives in its own store. It is not part of `Settings`, of a room or its rules, and it never goes over the wire: no relay, no manifest entry, no message and no statistic carries it, and no rule depends on it. Two players at one table can each have a different value, and a client without your extension plays any game as before.

## Languages of your own

`languages: [pack]` adds a language beyond German and English. It stands beside them in the language picker (the title screen's switch, Settings, the introduction), under its own name, and is remembered like them. [`language-nl`](../src/extensions/bundled/language-nl.ts) is the example: about fifty menu texts in Dutch, switched on with `/?ext=language-nl`.

```ts
languages: [{
  id: 'nl',               // short lower case code (nl, pt-br): what is saved and what the page's `lang` says. Not de or en
  name: 'Nederlands',     // the language in itself, so it can be found from any language
  locale: 'nl-NL',        // for dates and numbers; by default the id
  strings: { 'common.back': 'Terug', 'players.player': 'Speler {n}' },
  plural: (n) => (n === 1 ? 'one' : 'other'), // optional; by default the locale's own rules
  format: { decimal: ',', integer: (n) => String(n) }, // optional; by default the locale's
  fonts: [{ family: 'body', url: cyrillicWoff2, unicodeRange: 'U+0400-04FF' }], // optional, see below
}],
```

- **Strings** are typed by the game's own keys (`Key`, the English table in [`i18n.ts`](../src/platform/i18n.ts)), so a typo is a compile error. A pack is partial: **a key it lacks is English, never a raw key**. The pack's table is English with its strings laid over, built when the language is first chosen, so `t()` costs what it did (`npm run bench:i18n` measures it; a lookup is one property read).
- **What is checked** when the game starts: an id that is not well formed, a taken id, no name, `direction` other than `'ltr'`, a locale that is none and a font without a `unicodeRange` keep the pack out (the extension is left out with them, as for every other part). A key the game does not know and a text whose `{placeholders}` differ from the English one (`{n}`, `{name}`) are left out of the pack; the console names all of them as one list per kind, and English shows there. A pack for JSON-sourced strings gets the same check. `tests/extensions/language-missing.test.ts` registers every pack in the build and fails on a problem; `npm run lang:missing` prints how much of the game each pack covers, `LANG_MISSING=nl npm run lang:missing` the keys still English, `LANG_MISSING=nl:english …` with the English text beside each.
- **Counts.** `tn()` asks the pack's `plural(n)` (`zero`, `one`, `two`, `few`, `many`, `other`) and takes the table's `.one` or `.other`; a language with more forms adds keys `lineup.human.few` and `.many` to its strings (the keys that come in pairs: `ExtraPluralKey`), checked against the `.other` text. A form it lacks is `.other`.
- **Right to left is out of scope.** The layout is not mirrored; a pack with another `direction` is refused.
- **The choice.** It is saved in `settings.language` like German and English. The settings are read before the extensions start: a saved language the build does not have yet is kept, the browser's language (German or English) is spoken meanwhile, and when the pack registers the page switches to it. A visit without `?ext=` keeps the saved choice and speaks the browser's language; the first visit never picks a pack by itself (the browser's language chooses between German and English only).
- **`LocalText` takes more codes.** `{ de, en, nl }`: a title, hint, name or option label an extension gives is read in the language in force, otherwise English, then German (`localized()` in extensions, `pick()` in the game's own files; never `text[getLang()]`, which knows only German and English). `de` and `en` stay required. This holds for the names of power-ups, anomalies, looks, rules, CPU levels and so on that go through `pick`. `getLang()` returns the built-in language that stands in (English for a pack), `getLangCode()` the language itself; for dates and numbers use `intlLocale()` and `fmt`, `fmtInt`, `fmtNum`, not a hard-coded locale.
- **What stays English.** The relay's own error messages (the ones a player can meet are keyed as `relay.*` and so translate with the rest; any other stays as the relay says it), and the privacy and terms pages (legal texts, German and English only). The CPUs' remarks (`banter.*`), the tutorial and the tooltips are ordinary keys and translate like the rest.

**Fonts.** The game ships three families: B612 (body) and B612 Mono, both Latin only, and Big Shoulders Stencil Display (headings), Latin, Latin Extended and Vietnamese. So Dutch, French, Spanish, Italian, Portuguese and Scandinavian languages are covered. Turkish (ş ğ İ), Polish (ł ą ę ś ć ż ź ń), Czech, Romanian and Hungarian letters beyond Latin-1 are in the display font but **missing from the body and mono fonts**: they show in the system font, a different face in the middle of a word. Cyrillic, Greek, Armenian, Georgian and every other script are missing from all three. A pack brings what is missing with `fonts`: a woff2 file under the family it adds to (`body` is B612, `display` Big Shoulders, `mono` B612 Mono) and the `unicodeRange` it covers (`U+0100-017F, U+0218-021B` for Latin Extended-A, `U+0400-04FF` for Cyrillic). It is added to that family with `FontFace`, so it applies to the menus and the canvas alike, only for those characters (the game's own glyphs are never replaced), and it is fetched when the language is chosen and taken away when another is. Import the file so the build bundles it (`import url from './cyrillic.woff2?url'`). A font for the body and mono in one file works as two entries with the same url. Cyrillic text in the headings wants a `display` font too, with a similar condensed look.

**Online.** The relay and the wire carry no language: a room, a lobby message or a report never says which language a client speaks, so nothing has to be agreed at a table and nothing is gated. Two players can each play in a different language. What a player types (names, chat) is not translated, and the CPUs' remarks are sent as the host's text in the host's language, as they were with two.

## Rules

- **Built in, not loaded.** An extension is part of the build. Nothing is fetched from an address at run time.
- **Observers do not change the game.** They get a view without setters. What an observer does cannot put an online game out of step.
- **A `mode` has no online play and no statistics.** A match started through `app.startMatch` stays on this device and is not reported to the relay. For play in rooms use `gameModes` (above). Do not touch `src/net/`, `server/` or the rules a room shares.
- **Both languages.** Titles, descriptions and hints are given as `{ de, en }` (more codes may follow, see Languages of your own). A file that lacks one of the two is left out, with a message on the console.
- **One bad extension does not stop the game.** One that throws, or whose id is taken, is named on the console and left alone.
- **Styles.** An extension imports its own CSS file (`import './mine.css'`) and does not edit `src/style.css`.
- **From outside the folder.** A host or a second repository adds extensions with `installExtension(extension)` (`src/extensions/installed.ts`) from an entry file that runs before the game: `import './my-extensions'` above `import './main'`, as with `setPlatform`. The glob over `local/` (and, in development, `bundled/`) stays for files in this repository.
- **Layers.** `src/extensions/` sits above `ui/`; nothing imports it except `main.ts` ([architecture](architecture.md)). An extension file (`local/`, `bundled/`, the examples) imports the game from [`api.ts`](../src/extensions/api.ts) only, not from `sim/`, `render/` or `ui/` directly. If you need a name it lacks, add it there. `tests/layering.test.ts` checks both.

## What the statistics make of it

An extension adds nothing to the statistics by itself, and needs to do nothing: a relay that keeps statistics (`--stats`, see [multiplayer](multiplayer.md)) understands the names the operator gave it. A shot that carried your power-up is stored with it as its `rider` (the same text column that holds `plasma`, so an existing database needs no migration), a round's rules list your power-up and anomaly by name, and the relay makes four facts for each name from that, with no query written for it: how often the power-up flew and how often those shots hit, how many of the rounds with power-ups lay it, how many rounds were played with the anomaly, and how well shots hit with it on against none. They show on the statistics page and in the menu's ticker, worded with the names you registered (`name` of the power-up's and the anomaly's look), or with the id for a player whose build lacks your extension. The facts exist only for the names in `EXTRA_POWER_UPS` and `EXTRA_ANOMALIES`: a name the operator did not give the relay is refused in a report, so it has no row and no fact.

There is no extension point for counters of your own, on purpose. The statistics are aggregates of what the game itself reports, with no player, no name and no free text in them. A counter of an extension would be a new field in the host's report and a new table, checked by the relay against every extension, and it is the one place where something that is not an aggregate (a counter per seat, a string, a number per player) could slip in. Nothing needs it yet: what a power-up or anomaly does shows in the shots, hits and rounds the relay already counts. If one does, it belongs in the game's report next to them, as a count under a name from the operator's list, capped per round and written like the other aggregates, with the same pruning.

## What decides which extensions are on

`enabledExtensions` (in [`registry.ts`](../src/extensions/registry.ts)) keeps the sound ones and drops the opt-in ones that were not asked for. An extension with `requires: 'feature'` is also dropped while the platform has not unlocked that feature (`platform().entitlements`, see [platform-seam.md](platform-seam.md)); that check sits on top of the rule, so the rule cannot let it in. A build that embeds the game can replace that rule with `setEnabledRule`, and leave entries off the title screen, the game's own included, with `setEntryFilter` (in [`launcher-entries.ts`](../src/ui/screens/launcher-entries.ts)). That hides the door only: a mode stays in rooms, presets and statistics. A build that wants a different menu altogether sets its own title screen with `setTitleScreen` (in [`title.ts`](../src/ui/screens/title.ts)): a `Screen` written in code, which reaches the game only through `App`, as the game's own does; `gameTitleScreen` stays available to build on.

The footer of the game's own title screen has two parts a build may change: the credit line and the "Buy me a coffee" link. `setFooterBranding({ credit?, coffee? })` (in [`footer-branding.ts`](../src/ui/screens/footer-branding.ts), also exported from `api.ts`) sets them, and `resetFooterBranding()` puts the game's own back, for a test. `credit` is a `LocalText` that replaces the whole line, the heart and the links to the authors included; it is read with `pick` each time the page is built, so a change of language is followed. `coffee: false` leaves the link out even where `VITE_COFFEE_URL` is set; without a URL there is no link, whatever is asked. Both fields are optional, and a build that sets neither looks as the game does. This changes the footer and nothing else: no behaviour, no rule and no other page. Call it once at start, before the title screen is first built; a build with a title screen of its own (`setTitleScreen`) draws its own footer and does not need it.

The game's privacy page and terms page are the game's own text. `setLegalPages({ privacy?, terms? })` (in [`legal-pages.ts`](../src/ui/screens/legal-pages.ts), also exported from `api.ts`) replaces either one completely, and `resetLegalPages()` puts the game's own back, for a test. A page is a `LegalText`: a `LegalPage` (`{ updated, sections }`, a section being `{ title, body }` with the lines of [`PrivacySection`](../src/ui/screens/privacy-text.ts)) for `de` and for `en`, and for any other language by its code; a language the text lacks reads in English, then German. A page that is not given keeps the game's text. The address, the footer link, the page's title and its layout stay; only the text changes. A build that hides the coffee link or sets its own credit should also replace the privacy page: the game's text names that link and the GitHub links, and says who runs the game and where it is hosted. Like the footer, this changes text and nothing else.

A match and a room a build sets up hold six ships. A build that embeds the game can raise that, up to ten, for team games of 4v4 or 5v5: `setSeatLimit(n)` (in [`config.ts`](../src/sim/config.ts), also exported from `api.ts`) sets it, once, before the game starts, and `seatLimit()` reads it, for an extension that lays out something per seat (a scoreboard, say). A number outside 2 to 10 is brought inside, and a game that never calls `setSeatLimit` plays exactly as before. With it raised, the crew page and the setup offer that many seats, a team game deals them into two or three teams (four from eight seats and five from ten, two ships a team at the least: the players page offers them, and the colours and the names Ember, Frost, Nebula, Flare and Tide, in German Glut, Frost, Nebel, Blitz and Flut, tell them apart), `seats` and `seatTeams` of the settings are that long (a copy saved with six reads as it did, the new seats off), and a ship past the palette's sixth colour (and a team member past its family's third shade) is drawn in a lighter or darker shade of the same colour, so ten ships stay apart in both palettes. Online, a room has the smaller of this and what its relay allows (`MAX_SEATS`, see [multiplayer](multiplayer.md#seats-in-a-room)): the relay says so with its room list, and the form for a new room offers no more. The limit bounds what a build sets up and the rooms it opens, not the rooms it enters: every build joins and watches a room of up to ten seats, with the host's number of ships and size of field, so an extension that draws something per ship in a running match counts the match's ships, not `seatLimit()`. With more than six ships on a screen too narrow for a card each, such as a phone, the scoreboard of the game's own matches takes a compact form ([`compact-board.ts`](../src/render/compact-board.ts)): a line for each team with its total and one mark for each ship (without teams, a mark and a score for each), which says whether the ship is still aiming, ready, flying, shot down, away or gone, and of the power-ups only the player's own; `ownHud` leaves it out like the full one. Nothing about how a shot flies changes with the number of ships, and online rooms keep two teams and tournaments their team sizes. In the dev server, `?seats=10` raises it for a visit.

**The size of the field.** A match is played on 1280 × 800 (`FIELD`). A build can ask for a bigger field for some games, for one with many ships say: `setFieldSize(choose)`, called once before the game starts, like `setSeatLimit`. The match asks it as it starts, with its mode (an extension's mode by its own id) and its number of ships, and `null` keeps the usual size:

```ts
setFieldSize(({ mode, ships }) => (mode === 'classic' && ships > 8 ? { width: 1600, height: 1000 } : null));
```

A size is 16:10, from 1280 × 800 to 1920 × 1200, its width in steps of 80; another one is brought to the smallest of these that holds it. The world carries the size (`world.width`, `world.height`): **read it there, not from `FIELD`**, wherever an extension places or draws something on the field (a match class, a world object, an overlay). `ObserverContext.fieldPoint` and `fieldScale` follow it. Nothing is zoomed or moved: the whole field is on screen, so everything on it is drawn smaller, and the physics keeps its numbers. What is laid out over the field grows with it: the orbits of a Solar System (with its storm and its red giant) and, in Event Horizon, the hole's size, its growth and how far it pulls things in each volley. Masses stay, so a shot bends as it did. Online the host's build decides and the others take the size from the state; a replay keeps the size it was played on. The daily, training and the title screen are always 1280 × 800, as are the scenes of `createFieldView`.

## Help and tutorial pages

Everything an extension adds can explain itself on the help screen (the title screen's Help, "Flugtraining"). All of it is optional; with no extension the help is the game's own, page for page.

**Power-ups and anomalies.** Give a power-up or an anomaly `help: { de, en }`: a few plain sentences (at most 420 characters a language, no markup: no tags, code ticks, `**` or links; a text that breaks this leaves the extension out, with a message on the console). The help lists every power-up and anomaly the build knows: the game's own as ever, an extension's anomalies on the Anomalies page after the game's, its power-ups on a page of their own after the field effects. Each shows its name, colour and symbol from the same registry the rules page uses, its hint (anomalies) and your `help`, and a **scene**: a miniature field where shots fly in the game's own physics, a plain one (dashed, grey) and one that carries the power-up or flies under the anomaly. Without a `preview` the scene is two ships and a planet between them with one shot each. To script your own, give the power-up or anomaly a `preview(scene)`:

```ts
preview(scene) {
  scene.ships({ x: 130, y: 400 }, { x: 1150, y: 400 });   // two to four ships, in field units (1280 × 800)
  scene.planet(640, 400, 70, 'rocky');                      // at most six; 'rocky', 'gas' or 'ice'
  scene.shot({ angle: 0, power: 50, plain: true });         // without the effect, for comparison
  scene.shot({ angle: 0, power: 50 });                      // with it (`from`: which ship, `at`: seconds)
}
```

The scene never draws by hand and never changes a match; ships and planets stay inside the field, six shots at most, and a script that throws or shoots nothing is replaced by the generic scene (a throw is named on the console).

**Pages of your own.** `helpPages: [{ id, title, body }]` adds each page as a chapter of the help, after the game's, titled with the extension's name (`"Extension: Page"`, or the page's title when both are the same). A body is a list of blocks, each text in both languages and plain:

| Block | |
| --- | --- |
| `{ kind: 'paragraph', text }` | a paragraph (600 characters) |
| `{ kind: 'list', items }` | one to eight items (160 characters each) |
| `{ kind: 'image', url, alt }` | a picture the extension brings: a path of its own bundle (an imported asset) or a `data:image/` address, never an address on the web (nothing is fetched from elsewhere). `alt` describes it |
| `{ kind: 'preview', powerUp? , anomaly?, scene?, caption? }` | the scene beside the text, one to a page: a power-up or an anomaly of the extension by its own id (it shows as on its own page, with its `preview`), or a `scene` script on the plain field |

At most six pages, twelve blocks to a page. The ids of pages are unique within the extension.

**Modes and the overview.** An extension with a mode or help pages also stands on the help's **Extensions** page: its title and description, the mode's hint with a **Play** button that starts the mode like its card does, and a button for each help page. To link to your pages from a page of your own, push `openExtensionHelp(app, 'my-extension', 'page-id')` (`ui/screens/tutorial.ts`) onto the menu; without a page id it opens on the overview.

**Not covered.** The first-run introduction (`src/ui/onboarding`: look picker, then the tutorial round) is the game's own and shows nothing from extensions; there is no hook for it. The in-game rules pages list every power-up and every anomaly (`allPowerUps`, `allAnomalies`) and every rule an extension adds with their names and symbols, but take no `help` text; the preview scene is on the help screen only. The mode's card on the title screen shows its `hint` and has no link to the help; the Extensions page is the way to it.

The examples: [`ghost-shot`](../src/extensions/bundled/ghost-shot.ts) (help text, scene with a planet on the line between the ships, one help page) and [`crosswind`](../src/extensions/bundled/crosswind.ts) (the same for an anomaly).

## Test one

`tests/extensions/` shows how: keep what an extension computes in a plain function and test it (`tickerSegments`), and run an observer against a real match as `host.test.ts` does. The registry test goes through every extension in the build and fails on one that is broken.

### Testing a match of your own

A subclass of one of the game's matches needs a match with no browser that a test can lead through its rounds by command. [`src/extensions/testing.ts`](../src/extensions/testing.ts) is that, for tests only: nothing in the game imports it and [`api.ts`](../src/extensions/api.ts) does not export it, so it reaches no bundle. It uses the game's own code (`update`, `setAim`, `adjust`, `commit`, `advance`), so a match under test takes the paths it takes in the game.

```ts
import { startSession, testSettings } from '../../src/extensions/testing';

const session = startSession((settings) => new MyMatch(settings, { seed: 7 }), testSettings({ rounds: 2 }));
session.until((match) => match.isHumanTurn);   // the announcement is over, the human may aim
session.shoot(30, 55);                         // aim, fire, run until the flight is over
session.press('ArrowLeft');                    // a key, as the page maps it
session.playRound();                           // the CPUs shoot, a human on turn fires as aimed
session.nextRound();                           // from the round's end to the next round
expect(session.events.map((event) => event.type)).toContain('roundEnd');
```

| Member | |
| --- | --- |
| `testSettings(patch?)` | The game's settings with no sounds and no animated menu, a human and a CPU, three rounds; `patch` is laid over them. |
| `startSession(make, settings?)` | Starts the match `make(settings)` returns (with `newMatch()` if it has not been) and returns a session. `make` is what a page hands `app.startMatch`. |
| `session.match`, `session.events` | The match, and every event it told, in order. |
| `run(seconds)`, `until(done, limit?)` | Runs frames of 1/30 s; `until` runs until `done(match)` holds and says false when `limit` seconds (120 by default) passed first. |
| `aim(angle, power)`, `fire()`, `shoot(angle, power)` | The game's `setAim` and `commit`; `shoot` does both and runs until the flight is over (false when it is not a human's turn to aim). |
| `press(code, { shift? })` | A key by `KeyboardEvent.code`, as the page's keyboard handler applies it offline: the arrows aim (shift: large steps), Enter and Space fire, skip the announcement or go on from a round's end, `KeyP` arms a power-up, Escape takes a placement back. True when the key did something. |
| `playRound(limit?)`, `nextRound()`, `finish(limit?)` | Play a round out (CPUs by themselves, a human on turn fires as aimed, a killcam is skipped), go on from its end (after the game's own pause), and play to the end of the game. |

It leads a match on this device. An online game, the relay and the wire are not part of it (`tests/net/` is where those are tested).
