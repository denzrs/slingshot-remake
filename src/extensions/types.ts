import type { ExtraRuleDefinition, ExtraRuleValue } from '../data/extraRules';
import type { TableRules } from '../data/roomRules';
import type { Palette } from '../data/palette';
import type { Settings } from '../data/settings';
import type { FieldLayer } from '../render/field-layers';
import type { ShipDesign } from '../render/ship-designs';
import type { LookRegistration } from '../render/looks';
import type { Look } from '../data/look';
import type { Fx } from '../render/extension-fx';
import type { PlanetStyleRegistration } from '../render/planet-style-art';
import type { SunKindRegistration } from '../render/sun-kinds';
import type { SoundSpec } from '../platform/sound-registry';
import type { LanguagePack, LocalizedText } from '../platform/i18n';
import type { CpuLevelDefinition } from '../sim/cpu-levels';
import type { Mechanic } from '../sim/mechanics';
import type { ObjectData, ObjectGenerator, ObjectKind } from '../sim/objects';
import type { ShotEnd, ShotNote } from '../sim/physics';
import type { PowerUpDefinition } from '../sim/powerups';
import type { PowerUpLook } from '../render/powerup-art';
import type { AnomalyLook } from '../render/anomaly-art';
import type { AnomalyDefinition } from '../sim/anomalies';
import type { BonusDefinition } from '../game/bonuses';
import type { GameEvent, GameModeDefinition, Match, Mode } from '../game';
import type { GameMode } from '../sim/modes';
import type { MenuItem, Screen } from '../ui/menu/menu';
import type { App } from '../ui/screens';
import type { HelpPage, PreviewHook } from '../ui/screens/extension-help';
import type { SettingsGroup } from '../ui/screens/settings-rows';

/**
 * What an extension may use is on this page. The shape is experimental: it can change between versions, and an
 * extension written against it is rebuilt with the game.
 */

/**
 * A line of text in both languages the game is written in, and any other by its code (`{ de, en, nl }`): the text of the
 * language in force, otherwise English, then German (`localized`).
 */
export type LocalText = LocalizedText;

/** What an observer is told about a player: enough to name them and colour a line. */
export interface PlayerInfo {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  /** The team in a team game, null in free for all. */
  readonly team: number | null;
  readonly cpu: boolean;
}

/** A match as an observer sees it: it can listen and look, not change anything. */
export interface MatchView {
  readonly mode: Mode;
  /** The players now (a seat's name and colour are fixed for the whole match). */
  players(): readonly PlayerInfo[];
  /** Listen to the match's events (`GameEvent`) that the viewer may be shown (`Match.mayShow`: all of them, unless the match holds some back). Listeners go when the match does. */
  on(listener: (event: GameEvent) => void): void;
}

export interface ObserverContext {
  match: MatchView;
  /** A layer over the field that lets every click through: show what you have in here. Removed with the match. */
  overlay: HTMLElement;
  /**
   * The match itself when it is one of this class (an instance of it or of a subclass), otherwise `undefined`: for an observer that
   * belongs to a match of its own and shows what that match keeps beyond what `match` tells.
   *
   * ```ts
   * const mine = matchOf(MyMatch);
   * if (!mine) return; // some other match: this overlay has nothing to say
   * ```
   *
   * This is a deliberately wide door: what you get is the real match, with everything a match has, and nothing stops you from
   * calling what changes it. The observer rule ("it reads, it never changes the game") is then yours to keep, since a change
   * made here is not seen by a guest online and puts that game out of step. The other fields of the context stay read-only.
   */
  matchOf<T extends Match>(type: abstract new (...args: never[]) => T): T | undefined;
  /**
   * Where a point of the field is in the coordinates of `overlay` (CSS px from its top left corner), with the field placed as the renderer
   * places it: the plate centred with its margin, the touch layout, a phone held upright with the field turned. The overlay's size is
   * the window's, so a thing placed at the returned point (`left` and `top` of an absolutely positioned element) lies over that point
   * of the field. Field units are those of the match (1280 × 800, or what the build asked for with `setFieldSize`). `null` while no such place exists: before the first frame,
   * while a menu is open over the field and its picture is stretched over the window, and while the killcam's camera moves. Ask again
   * every frame or after every resize: the place follows the window.
   */
  fieldPoint(x: number, y: number): { x: number; y: number } | null;
  /** CSS px of the overlay per field unit, to size something with the field (a ring round a ship), or `null` where `fieldPoint` is. */
  fieldScale(): number | null;
  /** The real match, whatever its class: the same wide door as `matchOf`, for an observer that only needs to read something every match has. */
  readonly raw: Match;
}

/**
 * An extension is a plain object with an id, a name and any of three things it can do:
 *
 * - `observe`: look at every match that starts and show something about it (an overlay, a counter). It reads, it never
 *   changes the game, so nothing it does can go out of step online.
 * - `page`: add a card to the launcher that opens a page of the menu.
 * - `mode`: add a card to the launcher that starts a match of its own, a subclass of one of the game's matches.
 *
 * Extensions are put into the build, never loaded from an address at run time: add a file to `src/extensions/local/`
 * that exports one as its default (`docs/extensions.md`).
 */
export type { Fx, ShotNote, SoundSpec };

/** A shot an effect handler is told about: who fired it, in whose colour, and where it is and where it is heading (field units). */
export interface FxShot {
  /** The seat that fired it. */
  player: number;
  /** That seat's colour. */
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/**
 * Effects and sounds for a power-up of an extension, on the display side only: each handler gets an `Fx` (a few pieces to draw with
 * and `fx.sound`) and what happened. They never change the match, and every client that has the extension derives them the same way
 * from what the game sends anyway, so an online guest sees and hears what the host does (a client without the extension sees the
 * game's own pickup and none of the rest). A handler that throws is named once on the console and left out; nothing runs while
 * the player has no handler registered.
 *
 * The three that answer a pickup on the field (`spawn`, `fade`, `pickup`) may return `'replace'` to leave out the game's own effect and
 * sound for it (a pickup's burst and chirp); without it theirs happens as well.
 */
export interface PowerUpEffects {
  /** The pickup appeared on the field. */
  spawn?(fx: Fx, at: { x: number; y: number }): void | 'replace';
  /** The pickup ran out before anybody took it. */
  fade?(fx: Fx, at: { x: number; y: number }): void | 'replace';
  /** A ship took it: where it lay, and the ship (its seat, colour and place). */
  pickup?(fx: Fx, taken: { x: number; y: number; player: number; color: string; ship: { x: number; y: number } }): void | 'replace';
  /** A shot that carries it left the ship. */
  fire?(fx: Fx, shot: FxShot): void;
  /** The flight of a shot that carried it is over: how it ended (`ShotEnd['kind']`: ship, planet, hole, lost, timeout, …), where. */
  end?(fx: Fx, shot: FxShot, end: ShotEnd['kind']): void;
  /** Its mechanic called `shot.note(kind, value)`: a plain record at the shot's place (`ShotNote`). */
  note?(fx: Fx, note: ShotNote, shot: FxShot): void;
}

/**
 * Effects and sounds for an anomaly of an extension, in every match that chose it (same rules as `PowerUpEffects`). `fire`, `end` and
 * `note` are told about every shot of such a match.
 */
export interface AnomalyEffects {
  /** The alarm that opens the match (and every round of a Mayhem match): the size of the field, to place something in it. */
  alert?(fx: Fx, field: { width: number; height: number }): void;
  fire?(fx: Fx, shot: FxShot): void;
  end?(fx: Fx, shot: FxShot, end: ShotEnd['kind']): void;
  note?(fx: Fx, note: ShotNote, shot: FxShot): void;
}

/** A power-up an extension adds: what it does (`PowerUpDefinition` without the id's prefix) and how it looks. */
export interface ExtensionPowerUp extends Omit<PowerUpDefinition, 'id'>, Omit<PowerUpLook, 'name'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  name: LocalText;
  /** What it shows and sounds on the display (see `PowerUpEffects`). */
  effects?: PowerUpEffects;
  /** What it does, for the help: a few sentences in both languages, plain text (at most 420 characters each). Without it the help lists the name only. */
  help?: LocalText;
  /** Scripts the help's scene of it (`PreviewScene`); without it the help shows a plain shot and one that carries it, side by side. */
  preview?: PreviewHook;
}

/** An anomaly an extension adds: what it does (`AnomalyDefinition` without the id's prefix) and how it looks. */
export interface ExtensionAnomaly extends Omit<AnomalyDefinition, 'id'>, Omit<AnomalyLook, 'name' | 'hint'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  name: LocalText;
  /** What it does, in a sentence. */
  hint: LocalText;
  /** What it shows and sounds on the display (see `AnomalyEffects`). */
  effects?: AnomalyEffects;
  /** What it does, for the help: a few sentences in both languages, plain text (at most 420 characters each), after the hint. */
  help?: LocalText;
  /** Scripts the help's scene of it (`PreviewScene`); without it the help shows a plain shot and one flown under the anomaly, side by side. */
  preview?: PreviewHook;
}

/** An extra an extension adds to the Wertung: `BonusDefinition` with the name of its own (the extension's id goes in front of it). */
export interface ExtensionBonus extends Omit<BonusDefinition, 'id'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
}

/**
 * A CPU level an extension adds: `CpuLevelDefinition` with the name of its own (the extension's id goes in front of it). `plan` is plain
 * data that tunes the planner within bounds (`CPU_PLAN_BOUNDS`), `chooseTarget` and `scoreShot` are pure hooks that re-rank what it found.
 */
export interface ExtensionCpuLevel extends Omit<CpuLevelDefinition, 'id'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
}

/** A kind of world an extension adds: `PlanetStyleRegistration` with a name of its own and a weight that may be left out (never by itself). */
export interface ExtensionPlanetStyle extends Omit<PlanetStyleRegistration, 'id' | 'weight'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  weight?: number;
}

/** A kind of sun an extension adds: `SunKindRegistration` with a name of its own. */
export interface ExtensionSunKind extends Omit<SunKindRegistration, 'id'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
}

/** A look an extension adds: `LookRegistration` with the name of its own and a title in both languages. */
export interface ExtensionLook extends Omit<LookRegistration, 'id' | 'title' | 'extends'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  title: LocalText;
  extends?: Look;
}

/** The name of a rule of the game's own table (a key of `RULES` in `roomRules.ts`), as `hideRules` of a game mode names it. */
export type RuleKey = keyof TableRules;

/**
 * A game mode an extension adds (`docs/extensions.md`): a game like Classic, Event Horizon or the Solar System, named `<extension id>:<id>`, played
 * offline and in rooms. It is built on one of the game's own modes (`family`) and its match is a subclass of that mode's, so a room runs it as
 * any other: the host plays the match and the guests follow its state. It changes what is scored and how a round goes, never how a shot flies.
 */
export interface ExtensionGameMode extends Omit<GameModeDefinition, 'id' | 'title' | 'hint' | 'hideRules'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  title: LocalText;
  /** What it is, in a sentence: on its card and in the room list. */
  hint: LocalText;
  family: GameMode;
  /**
   * Rows of the game's own rules (the keys of `RULES`) this mode does not use: its rules pages, the setup page and the room's, leave them
   * out, and so do the quick controls above them. Only what the page lists changes: the values, the presets, `rules.extra`, the relay's
   * lists and the wire are as before, and a hidden rule keeps its value in `rules` (the match decides what it does with it). The shot
   * power takes its cap and fixed level with it, the power-up kinds their amount. A key that is not a rule of the game is reported once
   * on the console and ignored.
   */
  hideRules?: readonly RuleKey[];
  /** The mode's rules pages leave out the preset cards. The presets still start the rules of a game; only the cards are not listed. */
  hidePresets?: boolean;
}

/**
 * A rule an extension adds to the rules of a game (`docs/extensions.md`): a switch, a choice or a set, named `<extension id>:<id>`. It is
 * on the rules page and in the room's rules, saved with the settings and the presets. Its value reaches a flight as
 * `shot.rules.extraRules['<extension id>:<id>']` when it differs from the default (the mechanic reads it there).
 */
export interface ExtensionRule extends Omit<ExtraRuleDefinition, 'id' | 'group'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  /** The block of the rules page it is listed in; the twists when left out. */
  group?: ExtraRuleDefinition['group'];
  /**
   * What the rule does to a flight: the stages of a mechanic, without a name and without `applies`. It acts in every shot of a match
   * whose rules give the rule a value for which `acts` is true. A mechanic of a rule acts in an online game too, once the relay has
   * been told about the rule and every client at the table has it (the table plays by the smallest set).
   */
  mechanic?: Omit<Mechanic, 'id' | 'applies' | 'source'>;
  /** Whether the mechanic acts at this value. By default: a switch when it is on, a choice when it is not the default, a set when it is not empty. */
  acts?(value: ExtraRuleValue): boolean;
  /**
   * Objects this rule lays on the worlds of the matches whose rules give it a value for which `acts` is true: one generator or several, told
   * the value. This is how objects reach an online game: the rule is on only when every client at the table has it, so the world every
   * client flies has only objects every client has (`docs/extensions.md`).
   */
  objects?(value: ExtraRuleValue): ObjectGenerator | readonly ObjectGenerator[];
}

/** A kind of object an extension adds to the world (`ObjectKind` with the name of its own and a name in both languages). */
export interface ExtensionWorldObject<D extends ObjectData = ObjectData> extends Omit<ObjectKind<D>, 'id' | 'name'> {
  /** The name of its own: lower case, digits and hyphens. The extension's id goes in front of it. */
  id: string;
  name: LocalText;
}

/** A cosmetic an extension adds, by the name of its own (lower case, digits and hyphens; the extension's id goes in front of it) and a name in both languages. */
interface ExtensionCosmetic {
  id: string;
  name: LocalText;
  /**
   * Whether the cosmetic is on offer right now, for a progression of your own (a level, a purchase). While it returns false it is in no
   * picker and not announced to the relay, and a saved choice of it goes out as the game's default. Asked each time a list is built, so a
   * change needs no restart. It is synchronous and must not throw (a throw counts as false and is logged once). It never affects drawing:
   * this client still draws it when another player wears it. Local to the client, never sent. Left out: always on offer.
   */
  available?: () => boolean;
}

/** A drawn cosmetic: SVG path data on a 24 × 24 grid, one string per shape; cut-outs are holes (drawn even-odd), tinted in the colour around it. */
interface ExtensionShape extends ExtensionCosmetic {
  paths: string[];
}

export type ExtensionAvatar = ExtensionShape;

/** A badge beside a player's name: a shape like an avatar's, with a colour of its own if it wants one. */
export type ExtensionBadge = ExtensionShape & {
  /** `#rrggbb`; without it the badge takes the player's colour. */
  color?: string;
};
export type ExtensionEmblem = ExtensionShape;
export type ExtensionRoomSymbol = ExtensionShape;
export interface ExtensionRoomColor extends ExtensionCosmetic {
  /** `#rrggbb` */
  color: string;
}

/** A row an extension adds to the settings page (`Extension.settingsRows`). */
export interface SettingsRow {
  /** Lower case, digits and hyphens, once in the extension. The extension's id goes in front of it. */
  id: string;
  /** The group of the page it stands in: one of the page's own six. A row of `touch` is shown on a touch device only. */
  group: SettingsGroup;
  /**
   * The row, built each time the page is built: read texts with `pick(text)` and values with `get()` here, not once, so the page follows a
   * change of language and what the player did elsewhere. Any row of the page's kinds (`segmented`, `toggle`, `choice`, `slider`, `action`);
   * its `section` is set by the page.
   */
  item(app: App): MenuItem;
}

/** What `ExtensionHeader.part` returns: an element for the header, its rows, and what to do when the title screen refreshes or goes. */
export interface ExtensionHeaderPart {
  el: HTMLElement;
  /** Rows the menu draws and navigates: they stand after `el` in the header and join the title screen's keyboard and controller navigation. Left out, there are none. */
  items?: MenuItem[];
  /** The title screen refreshed (`app.menu.refresh()`): draw again what is read from outside. */
  update?(): void;
  /** The title screen is left, or built again: stop what the part started. The next build makes a new part. */
  dispose?(): void;
  /**
   * Where the part stands on a phone (a window up to 760 px wide). `'line'` (the default) is a line of its own under the wordmark's; `'icons'` keeps
   * it in the wordmark's line, before the icons of statistics, help and settings, and the wordmark gives way to it. Make a part that asks for `'icons'`
   * about as wide as one of the icons (40 px): the wordmark leaves that much room for it, no more.
   */
  phone?: 'line' | 'icons';
}

/** A place in the header of the title screen (`Extension.header`): drawn after the wordmark, in `order`. */
export interface ExtensionHeader {
  /** Smaller first (50 when left out); parts with the same number stand in the order of the extensions. A number that is not finite leaves the part out, with a message. The order is among the parts: the game's own room slot is a line of its own under the wordmark's. */
  order?: number;
  /** The part, built each time the title screen is built (so read texts with `pick(text)` here); a throw leaves the header without it and is named once on the console. */
  part(app: App): ExtensionHeaderPart;
}

type ActionRow = Extract<MenuItem, { kind: 'action' }>;

/**
 * A card or row of a section (`items`, `strips`, `blocks`): a row of the menu, except that the `label` and the `badge` of an action may be
 * functions that return the text. They are read when the title screen is built and again on every `app.menu.refresh()`, so a badge that counts
 * something ("3 open") follows what it counts once the extension has called `refresh`. A card (an action with an `icon` and a `hint`) draws its
 * `badge` as a small tag in a corner, in the colour `badgeTone` picks (`'accent'` when left out).
 */
export type SectionRow =
  | Exclude<MenuItem, { kind: 'action' }>
  | (Omit<ActionRow, 'label' | 'badge'> & { label: string | (() => string); badge?: string | (() => string) });

/**
 * One group of cards of a section or a place (`ExtensionSection.blocks`): a small heading and the cards under it, drawn as the game draws cards
 * (`'cards'`) or its low strips (`'strips'`).
 */
export interface ExtensionBlock {
  /** The heading over the block; without it the block has none. Needs both languages (else it is left out, with a message). */
  title?: LocalText;
  /** `'cards'` (the default) are drawn as the mode cards are, `'strips'` as the quick game and the daily challenge are. */
  layout?: 'cards' | 'strips';
  /** The cards, built each time the title screen is built, as `ExtensionSection.items` is. */
  items(app: App): SectionRow[];
}

/**
 * What `ExtensionSection.panel` returns: a part of the page of the extension's own, drawn in the content area where a section's cards stand.
 * The parts of the lobby (`roomListBlock` and the others) have this shape, so one or several of them can be the panel.
 */
export interface ExtensionPanel {
  /** The element, drawn under the heading of the section. */
  el: HTMLElement;
  /**
   * Rows the menu draws and navigates (cards, buttons of the menu's own kinds), under `el`, with the focus moving into them from the rail and
   * the other rows by the arrow keys. Empty for a panel whose buttons are its own: they take the focus by Tab and Enter, as any button does.
   */
  items: MenuItem[];
  /** The title screen refreshed (`app.menu.refresh()`, a resize, a change of language): draw again what is read from outside. */
  update?(): void;
  /** The title screen is left, or built again: stop what the panel started. The next build makes a new panel. */
  dispose?(): void;
}

/**
 * A section of the title screen (`Extension.section`): an entry in the rail that, when chosen, shows its own cards in the content
 * area, as "Local" and "Online" do.
 */
export interface ExtensionSection {
  /** The text of the rail entry and the heading over the cards. */
  title: LocalText;
  /**
   * Where the entry stands in the rail, smaller first (`EXTENSION_ORDER.section`, 25, when left out: right after Online). The game's
   * own entries are 10 (local), 20 (online), 30 (statistics), 50 (help) and 60 (settings); entries with the same number stand in the
   * order of the extensions. Statistics, help and settings always stand after the halves, sections and pages, in a smaller style. A number
   * that is not finite leaves the section out, with a message; the extension stays.
   */
  order?: number;
  /**
   * A small heading over the run of entries of the rail that have this same text and stand next to each other (the game's own entries
   * have none; a `page` may give one too). Without both languages only the heading is left out, with a message on the console. Not shown
   * on a phone, where the entries stand in a grid. On a phone with groups in the rail the groups are a bar of tabs at the foot of the screen
   * and the entries of the open group a row at the top of the content; an entry without a group is a tab of its own.
   */
  group?: LocalText;
  /**
   * A short word in the mono font after the label in the rail ("online", "new"), in the accent colour: `null` for none. Read each time
   * the rail is built, so it may follow state. Not a function leaves it out, with a message; a function that throws, or returns anything
   * but a text in both languages or `null`, shows none (named once on the console).
   */
  badge?(): LocalText | null;
  /**
   * The picture of the section's group on the tab bar of a phone (see `group`): an SVG element, built each time the title screen is built. The
   * first entry of a group that gives one names it. Not a function leaves only the icon out, with a message; one that throws or returns
   * anything but an element shows the tab without a picture (a throw is named once).
   */
  icon?(): SVGElement;
  /** One sentence under the heading over the cards, for what the activity is. Without both languages it is left out, with a message. */
  description?: LocalText;
  /**
   * Whether the entry is left out of the rail right now (for example while the game is offline). Asked each time the title screen
   * refreshes, so keep it cheap; a throw is named on the console and counts as shown. Left out, the entry is always shown.
   */
  hidden?(): boolean;
  /**
   * The cards, built each time the title screen is built: read texts with `pick(text)` here, not once, so the screen follows a change
   * of language. Cards of kind `action` with an `icon` (`modeArt`) and a `hint` look like the game's own mode cards; the `section` of each is set by
   * the title screen. A throw leaves the area empty and is named once on the console. Give `items`, `places` or `panel` or `blocks`, one of them.
   */
  items?(app: App): SectionRow[];
  /**
   * A part of the extension's own in the place of the cards: the content area shows `el`, and the `items` join the title screen's navigation.
   * Built each time the title screen is built (so read texts with `pick(text)` here), and disposed with it. A throw leaves the area empty and is
   * named once on the console. A section gives `items`, `places` or `panel`, one of them: `strips` are not read with a panel.
   */
  panel?(app: App): ExtensionPanel;
  /**
   * A second list under the cards, drawn as the game draws its quick game, daily challenge and tournament: low cards with the picture on the
   * left, side by side and filling the width (one takes the whole width, two take half each). Called when `items` is, with the same rules for
   * the rows (`launcherCards(app, 'daily')` and `'tournament'` return the game's own). The strips do not count for the layout of the cards:
   * three cards stay a row of three. The focus goes down from the cards into the strips. For a section with `places`, give `strips` on each
   * place; one here is left out then. Not a function leaves the strips out, named once on the console; one that throws, or returns anything but a list, leaves
   * the strip row empty and is named once.
   */
  strips?(app: App): SectionRow[];
  /**
   * Several groups of cards, each under a small heading, in the place of `items` and `strips` (see `ExtensionBlock`). The focus moves from block
   * to block as it moves from the cards to the strips. For a section with `places`, give `blocks` on a place instead. Not a list, or a block that is
   * not well formed, is left out, with a message on the console.
   */
  blocks?: ExtensionBlock[];
  /**
   * `'small'` draws the entry in the small style of a page in the rail, for a section that is a door more than a place to play. It stands where
   * `order` puts it and opens its cards as any section does. Left out, the entry is drawn as a section.
   */
  size?: 'small';
  /**
   * The cards in several places, with a switch in the head of the content area (the keys Q and E, and the arrows while the focus is on
   * the switch, move between them; the place the player left is remembered with the section). Needs at least one place, each with
   * an `id` of its own and a title in both languages; with one place there is no switch. Give `items` or `places`, not both.
   */
  places?: ExtensionSectionPlace[];
}

/** One place of a section (`ExtensionSection.places`): a short title in the switch, and the cards that stand there. */
export interface ExtensionSectionPlace {
  /** Not empty, and not used by another place of the section: it is the key under which the chosen place is remembered. */
  id: string;
  /** The text in the switch. */
  title: LocalText;
  /** The cards of this place, built each time the title screen is built, as `ExtensionSection.items` is. Give `items` or `blocks`, not both. */
  items?(app: App): SectionRow[];
  /** The strips under the cards of this place, as `ExtensionSection.strips` has them. */
  strips?(app: App): SectionRow[];
  /** Groups of cards under small headings in place of `items` and `strips`, as `ExtensionSection.blocks` has them. */
  blocks?: ExtensionBlock[];
}

export interface Extension {
  /** Lower case, digits and hyphens: it is the name in `?ext=` and the key of the extension's layer. */
  id: string;
  title: LocalText;
  description: LocalText;
  /** Off until the page address asks for it with `?ext=id`. The extensions included as examples are. */
  optIn?: boolean;
  /**
   * A feature name that must be unlocked on this device for the extension to be on (`platform().entitlements`): a build or a
   * host application says which are. Without it the extension is on for everybody.
   */
  requires?: string;
  observe?(context: ObserverContext): void | (() => void);
  page?: {
    hint: LocalText;
    open(app: App): Screen;
    /**
     * Where the entry stands in the rail, smaller first (`EXTENSION_ORDER.navigation`, 35, when left out: after the halves and sections).
     * The game's own entries are 10 (local), 20 (online), 30 (statistics), 50 (help) and 60 (settings); entries with the same number
     * stand in the order of the extensions; among the pages and sections only, as statistics, help and settings always stand last.
     * A number that is not finite is refused.
     */
    order?: number;
    /** A small heading over the run of entries of the rail with this same text, as `section.group` (without both languages it is left out, with a message). */
    group?: LocalText;
    /**
     * The picture of the page's group on the tab bar of a phone, as `section.icon` is: an SVG element, built each time the title screen is built. A
     * group that holds only pages is a tab of its own; the first entry of a group that gives an icon names it. Not a function leaves only the icon out, with a message.
     */
    icon?(): SVGElement;
    /**
     * Whether the entry is left out of the rail right now (for example while the game is offline). Asked each time the title screen
     * refreshes, so keep it cheap and let it read what it needs; a throw is named on the console and counts as shown. Left out, the entry is always shown.
     */
    hidden?(): boolean;
    /** `'small'` draws the entry in the small, quiet style of a utility (as `section.size` does), keeping the place and behaviour of a page. */
    size?: 'small';
  };
  /**
   * A part of the extension's own in the header of the title screen, beside the wordmark (`ExtensionHeader`): a player's level, a status. Its rows
   * join the title screen's navigation; local to the device.
   */
  header?: ExtensionHeader;
  /**
   * A section of the title screen next to "Local" and "Online": a rail entry that keeps the player on the title screen and fills its
   * content area with the cards of `items` while it is chosen. Local to the device, nothing of it reaches a room. A section that is not well
   * formed is left out, with a message on the console; the rest of the extension stays.
   */
  section?: ExtensionSection;
  /**
   * Colour sets for the players, by name: added to the game when it starts, and chosen with `choosePalette`. The colour-blind
   * setting always wins over a chosen set. A set that is not well formed is left out, with a message on the console.
   */
  palettes?: Record<string, Palette>;
  /** Ship designs: added when the game starts, and put on seats with `chooseShipDesigns`. */
  ships?: ShipDesign[];
  /**
   * Avatars of your own, named `<extension id>:<id>`: the symbol a player shows in an online game, drawn in the player's colour from SVG
   * `paths` on a 24 × 24 grid like the game's own. The picker offers the ones this client has. Others see it only when they have the extension
   * too; a client without it draws a neutral avatar of the game's in its place and is never refused for it. Online the relay's operator must
   * name it (`EXTRA_AVATARS`), or it is refused (see `docs/extensions.md`).
   */
  avatars?: ExtensionAvatar[];
  /**
   * Badges of your own, named `<extension id>:<id>`: a small mark a player's seat shows beside the name, in addition to the avatar, in the
   * room, the HUD and the results of an online game. `setOnlineBadge` says which one this player wears. It is the client's own claim and
   * only decorates. A client without the extension draws nothing. Online the relay's operator must name it (`EXTRA_BADGES`).
   */
  badges?: ExtensionBadge[];
  /** Emblems of your own for tournament teams (same rules as `avatars`; `EXTRA_EMBLEMS`). */
  emblems?: ExtensionEmblem[];
  /** Symbols of your own for a room in the lobby (same rules as `avatars`; `EXTRA_ROOM_SYMBOLS`). */
  roomSymbols?: ExtensionRoomSymbol[];
  /** Colours of your own for a room and a tournament team, as `#rrggbb` (same rules as `avatars`; `EXTRA_ROOM_COLORS`). */
  roomColors?: ExtensionRoomColor[];
  /**
   * Kinds of world of your own, named `<extension id>:<id>`: how a planet looks (`art`: drawn like one of the game's own, with a picture of
   * your own over it if you like, in every look), where it turns up (`weight` and conditions; 0, the default, is never by itself) and
   * what it plays like (`density`, `durability`). A world holds one only when a match asks for it (`MatchOptions.worldStyles`): the
   * worlds of every other seed are the game's own. Online only when the relay's operator named it (`EXTRA_PLANET_STYLES`) and every
   * client at the table has it; a client that meets one it does not have draws a plain world of the game's in its place.
   */
  planetStyles?: ExtensionPlanetStyle[];
  /** Kinds of sun of your own for the Solar System, named `<extension id>:<id>`, built on one of the game's (same rules as `planetStyles`; `EXTRA_SUN_KINDS`). */
  sunKinds?: ExtensionSunKind[];
  /**
   * Looks of your own: how the playing field is drawn, named `<extension id>:<id>`, chosen with the game's own in Settings →
   * Graphics. A look is built on another (`extends`: a built-in look or one added before it) and draws only the elements it
   * changes (`painter`, `LookPainter` in `render/looks/painter.ts`), or extends none and draws them all. It is a choice of one
   * device: never sent to the relay or the other players, and no rule depends on it. A saved choice whose extension is not in
   * the build is drawn as the Simple look until the extension is back.
   */
  looks?: ExtensionLook[];
  /**
   * Rows of your own for the settings page, each in one of its groups (`display`, `language`, `device`, `online`, `access`, `touch`), after the
   * game's own rows of that group, extensions in the order they were added. They look and work like the game's own: arrow keys, gamepad, touch and
   * the sheet on a phone. The value is the extension's, kept in its own `extensionStore`: a device preference and nothing else. It is not part of
   * `Settings`, of a room or its rules, and never sent to the relay or the other players. A row that is not well formed, or whose `item` throws,
   * is left out alone, with a message on the console.
   */
  settingsRows?: SettingsRow[];
  /**
   * Mechanics on a flying shot (wind, a mirror, a field): added when the game starts, named `<extension id>:<id>`. Each acts
   * at one or more stages of the step (`force`, `drag`, `touch`). They act only in the flights of a match that stays on this
   * device (a mode of an extension), never in an online game, a replay or the daily.
   */
  mechanics?: Mechanic[];
  /**
   * Pictures on the playing field (a mirror, a wind): drawn in field units over the planets and trails, under the ships, in the
   * matches where the mechanics from outside act. Named `<extension id>:<id>`.
   */
  fieldLayers?: FieldLayer[];
  /**
   * Kinds of object that are part of the world: a mirror, a wall, a bumper, a portal pair (`docs/extensions.md`). An object is plain data in
   * `World.objects`, so it is made from the seed (a rule's `objects`, a mode's `worldObjects`), copied with the world, sent in snapshots, replayed, laid out by hand and saved in a
   * map file; a kind says what it does to a shot at each stage of the step, how to tell what is wrong with one, and how to draw it. Named `<extension id>:<id>`.
   */
  worldObjects?: ExtensionWorldObject[];
  /**
   * Power-ups of your own, named `<extension id>:<id>`. A pickup on the field, held one at a time and armed with the key like a
   * preview, carried by the next shot, which has the mechanic of the power-up (`mechanic`: the stages of a mechanic) acting in it.
   * In a match that stays on this device they are chosen in the power-up menu like the game's own. In an online game a room can lay
   * one only when the relay knows it by name (see `docs/extensions.md`); until then it never leaves this device.
   */
  powerUps?: ExtensionPowerUp[];
  /**
   * Anomalies of your own, named `<extension id>:<id>`: a rule of the match that is on from the first shot to the last. A match that
   * chooses one flies every shot with its mechanic (`mechanic`: the stages of a mechanic). They are chosen in the anomalies menu
   * like the game's own and are never on by themselves. In an online game a room lays one only when the relay knows it by name and every
   * client at the table has it (see `docs/extensions.md`).
   */
  anomalies?: ExtensionAnomaly[];
  /**
   * Extras of your own for a kill in a versus match (the Wertung), named `<extension id>:<id>`: each is a pure function of a plain record of the
   * kill (`BonusContext`: who hit whom, the round and turn, the shot's facts, the kills so far, the scores) that says whether the kill earns it and
   * how much. They are paid beside the game's own extras (first blood, bounty, revenge …), shown with their name and colour, and counted in
   * the round's report. They add to a hit; the game's own points (`SCORING`) stay as they are. In an online game the host pays them, the relay
   * has to know them by name (`EXTRA_BONUSES`) and the table plays by the smallest set (see `docs/extensions.md`).
   */
  bonuses?: ExtensionBonus[];
  /**
   * Sounds of your own, by name, played with `fx.sound(name)` from an effect handler: tones and noise (`SynthSound`, like the game's
   * own, nothing to bundle) or a recording that ships with the extension (`{ url }`). They are game sounds: they follow the player's
   * sound setting, play nothing where there is no audio, and the same sound is not played twice within 40 ms. A sound that is not
   * well formed is left out, with a message on the console.
   */
  sounds?: Record<string, SoundSpec>;
  /**
   * Rules of your own for the rules of a game, named `<extension id>:<id>`: a switch, a choice or a set (`ExtensionRule`). They stand on the
   * rules page and in the room's rules like the game's own, and are saved with them; a value that is not legal or a rule the build does not have is dropped. Online a room
   * has one only when the relay's operator named it (`EXTRA_RULES`, see `docs/multiplayer.md`) and every client at the table has it:
   * otherwise it falls back to its default for everybody.
   */
  rules?: ExtensionRule[];
  /**
   * CPU levels of your own, named `<extension id>:<id>`: a personality for a CPU seat (`ExtensionCpuLevel`). Each is plain numbers that tune
   * how the planner aims, learns and picks its victims, built on one of the game's three levels, with two optional pure hooks (`chooseTarget`,
   * `scoreShot`) and lines to say in both languages. They are chosen where the game's own levels are, offline and in a room. The CPUs of an
   * online game are played by the host's page, so a level only has to be on the host's; the relay lets a seat take it only when its operator
   * named it (`EXTRA_CPU_LEVELS`). A seat whose level this build lacks plays as Newton and shows a neutral label.
   */
  cpuLevels?: ExtensionCpuLevel[];
  /**
   * Languages beyond German and English (`LanguagePack`: an id like `nl`, its name in itself, strings by the game's own keys, optional
   * plural and number rules and fonts). They are offered in the language pickers once the extension is on and remembered like the
   * built-in two. A key a pack lacks is English, never a raw key; unknown keys and texts with other `{placeholders}` than the English
   * one are left out and named on the console. Left to right only. The relay and the wire carry no language, so nothing is gated online.
   */
  languages?: LanguagePack[];
  /**
   * Runs once when the game starts, after the colour sets and ship designs are added: the place to put what the player
   * chose last time (kept with `extensionStore`) back in force.
   */
  start?(app: App): void;
  /**
   * Pages of the help of your own: each is a chapter of the help screen (reached from the menu's Help), after the game's own, with
   * paragraphs, lists, a picture of the extension's bundle and one preview scene (`HelpPage`). The extension's mode, if it has
   * one, is listed on the help's Extensions page with a button that plays it. Optional: without it nothing is added.
   */
  helpPages?: HelpPage[];
  /**
   * Game modes of your own, named `<extension id>:<id>`: a mode is the identity of a room, so it is offered where the game's own are (the
   * setup pager, the create-room pager, the title screen) and a room can play it. With `online: 'only'` a mode is for rooms: it has no card
   * on the Local overview and no tab in the local pager, and Q/E and swipe skip it. Online a room plays one only when the relay's operator named it
   * (`EXTRA_GAME_MODES`, see `docs/multiplayer.md`) and only clients that have it can create, join or watch such a room; the room list shows
   * it to the others as needing an extension. `mode` below is the older, device-only card: use that for a run of your own that never goes online.
   */
  gameModes?: ExtensionGameMode[];
  mode?: {
    hint: LocalText;
    /** The match to play, built from the player's own settings. Called again for a new game. */
    create(settings: Settings, app: App): Match;
    /**
     * The screen that ends a game of this mode. Left out, a single-player run (a `ChallengeMatch` that does not report as the
     * daily challenge) ends on a plain result card, and any other match on the game's own standings.
     */
    end?(app: App, match: Match): Screen;
  };
}

