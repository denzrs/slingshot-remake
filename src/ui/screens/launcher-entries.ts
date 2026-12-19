import { t, type Key as TKey } from '../../platform/i18n';
import type { GameMode } from '../../sim/modes';
import { dailyMenuHint, dailyScreen } from '../daily/daily';
import type { MenuItem } from '../menu/menu';
import { modeArt } from '../menu/mode-icons';
import { modeName } from '../menu/mode-name';
import { quickHint } from '../presets/quick-game';
import { statsAvailable, statsScreen } from '../stats/stats';
import type { App } from './app';
import { onlineItem } from './online';
import { keepRoomBadge, keepRoomInMenu } from '../lobby/keep-room';
import { roomRailItem } from './room-badge';
import { openSettings } from './settings';
import { prepareModeScreen } from './setup';
import { tutorialScreen } from './tutorial';
import { UTILITY_ENTRIES, utilityPlace } from './utilities';

/** The halves of the title screen: the game's two, and a section of an extension (`ext:<extension id>`). */
export type LauncherSection = 'local' | 'online' | `ext:${string}`;

/**
 * A place on the title screen where entries stand:
 * - `navigation`: the rail on the left (the two halves, statistics, help, settings, a page of an extension)
 * - `modes`: the mode cards of the local half
 * - `daily`: the quick game and the daily challenge under them
 * - `online`: the cards of the online half
 * - `tournament`: the tournament card under those
 */
export type LauncherSlot = 'navigation' | 'modes' | 'daily' | 'online' | 'tournament';

/** The slots that hold cards rather than the rail: what `launcherCards` can return. */
export type LauncherCardSlot = Exclude<LauncherSlot, 'navigation'>;

/**
 * What kind of entry of the rail this is, which decides its look and its place: the halves ("Local", "Online") and the sections of
 * extensions are the things to play, a page is a door to a screen of an extension, and the utilities (statistics, help, settings) stand
 * at the foot in a smaller style. Each is drawn in the class `launcher__entry--<kind>`.
 */
export type RailKind = 'half' | 'section' | 'page' | 'utility';

/** What an entry may ask of the title screen it stands on. */
export interface LauncherContext {
  app: App;
  /** The half or section that is open. */
  section(): LauncherSection;
  choose(section: LauncherSection): void;
  quickGame(): void;
  /** Whether a quick game is being picked right now. */
  quickWaiting(): boolean;
}

/** One group of cards of a place under a small heading (`ExtensionSection.blocks`). */
export interface PanelBlock {
  /** The heading over the block, if it has one. */
  title?: string;
  /** Cards laid out like the mode cards, or strips laid out like the quick game and tournament rows. */
  layout: 'cards' | 'strips';
  /** The cards of the block, built once for each build of the title screen; the title screen sets their `section`. */
  items(): MenuItem[];
}

/** One place of a section: its title in the switch, and its cards. A section without places has one, with the id `''` and no title. */
export interface PanelPlace {
  id: string;
  title: string;
  /** The cards, built once for each build of the title screen; the title screen sets their `section`. Empty for a place with `blocks`. */
  items(): MenuItem[];
  /** The strips under the cards, laid out like the game's quick game and tournament rows; built once for each build of the title screen. */
  strips?(): MenuItem[];
  /** Groups of cards, each under a small heading, in place of `items` and `strips`. */
  blocks?: PanelBlock[];
}

/** A part of an extension's own that a section shows in place of cards: built once for each build of the title screen. */
export interface PanelBody {
  el: HTMLElement;
  /** Rows the menu draws and navigates under `el`. */
  items: MenuItem[];
  update?(): void;
  dispose?(): void;
}

/** What an entry of the rail shows in the content area while it is chosen, when it is a section of its own rather than a page. */
export interface LauncherPanel {
  /** The heading over the cards. */
  title: string;
  /** Where the cards stand: one place, or several with a switch in the head of the content area (a place the player leaves is remembered). */
  places: PanelPlace[];
  /** Whether the entry is out of the rail now, as its item says. */
  hidden?(): boolean;
  /** The part of the extension's own that stands in place of the cards (the `places` are one place without cards then); built once for each build of the title screen. */
  body?(): PanelBody;
  /** The line over the heading, with the open place's title after it: the entry's group. */
  group?: string;
  /** One sentence under the heading. */
  description?: string;
}

/**
 * One entry of the title screen: where it stands, in which order within that place (small first), and how it is drawn.
 * The game's own modes, rows and pages are entries like any other; an extension adds its own to the same list.
 * An entry of the rail with a `panel` is a section: its `id` is the `LauncherSection` it chooses.
 */
export interface LauncherEntry {
  id: string;
  slot: LauncherSlot;
  order: number;
  item(context: LauncherContext): MenuItem;
  /** Whether the entry exists at all now (a setting of the build decides); an entry that does not is not in the lists the title screen reads. Left out: it does. */
  available?(): boolean;
  panel?: LauncherPanel;
  /** For an entry of the rail: its kind (a `panel` makes it a section, else a page when left out). */
  rail?: RailKind;
  /** For an entry of the rail: the picture of its group on the tab bar of a phone (null for none); read each time the title screen is built. */
  icon?: () => Node | null;
  /** For an entry of the rail: the small heading over the run of entries with the same text that stand next to each other. */
  group?: string;
  /** For an entry of the rail: drawn in the small, quiet style of the utilities, though it keeps the place and the behaviour of its kind. */
  small?: boolean;
}

/** Where the entries of an extension go: a section into the rail right after Online, a page after the sections (statistics, help and settings stand last), a mode after the game's own. */
export const EXTENSION_ORDER = { section: 25, navigation: 35, modes: 100 } as const;

const local = ({ section }: LauncherContext) => () => section() !== 'local';
const online = ({ section }: LauncherContext) => () => section() !== 'online';

const modeEntry = (mode: GameMode, order: number): LauncherEntry => ({
  id: mode,
  slot: 'modes',
  order,
  item: (context) => ({
    kind: 'action', section: 'modes', label: modeName(mode), hint: t(`mode.${mode}.hint`),
    icon: () => modeArt(mode),
    hidden: local(context),
    run: () => context.app.menu.push(prepareModeScreen(context.app, mode)),
  }),
});

/**
 * The statistics page has two doors: a line in the menu, and on a phone an icon up by the wordmark. Offline it stays,
 * greyed: the player sees what online would add. A build without a relay has no statistics at all.
 */
export const statsItem = (app: App, section: string, className: string): MenuItem =>
  onlineItem(app, { kind: 'action', section, className, hidden: () => !statsAvailable(), label: t('stats.title'), run: () => app.menu.push(() => statsScreen(app)) });

const onlineCard = (id: string, order: number, flow: 'rooms' | 'create' | 'code', label: TKey, hint: TKey): LauncherEntry => ({
  id,
  slot: 'online',
  order,
  item: (context) => onlineItem(context.app, {
    kind: 'action', section: 'online', hidden: online(context), label: t(label), hint: t(hint), icon: () => modeArt(flow),
    run: () => context.app.openLobby(flow),
  }),
});

/**
 * Everything the game puts on its title screen, in the order it stands there. Read this list to see what the menu is made of.
 */
export const LAUNCHER_ENTRIES: readonly LauncherEntry[] = [
  // The rail on the left.
  { id: 'local', slot: 'navigation', order: 10, rail: 'half', item: (c) => ({ kind: 'action', section: 'navigation', label: t('launcher.local'), selected: () => c.section() === 'local', run: () => c.choose('local') }) },
  { id: 'online', slot: 'navigation', order: 20, rail: 'half', item: (c) => ({ kind: 'action', section: 'navigation', label: t('launcher.online'), selected: () => c.section() === 'online', run: () => c.choose('online') }) },
  // The room a build keeps while the player browses the menu (`setKeepRoomInMenu`): the way back, first of the small entries. Hidden without a room.
  { id: 'room', slot: 'navigation', order: 5, rail: 'utility', available: () => keepRoomInMenu() && keepRoomBadge() === 'rail', item: (c) => roomRailItem(c.app) },
  { id: 'stats', slot: 'navigation', order: 30, rail: 'utility', item: (c) => statsItem(c.app, 'navigation', 'launcher__stats-nav') },
  { id: 'help', slot: 'navigation', order: 50, rail: 'utility', item: (c) => ({ kind: 'action', section: 'navigation', className: 'launcher__tutorial-nav', label: t('common.help'), run: () => c.app.menu.push(tutorialScreen(c.app)) }) },
  { id: 'settings', slot: 'navigation', order: 60, rail: 'utility', item: (c) => ({ kind: 'action', section: 'navigation', className: 'launcher__settings-nav', label: t('common.settings'), run: () => openSettings(c.app) }) },
  // The local half: the modes, then the quick game and the daily challenge.
  modeEntry('classic', 10),
  modeEntry('horizon', 20),
  modeEntry('solar', 30),
  {
    id: 'quick', slot: 'daily', order: 10,
    item: (c) => ({ kind: 'action', section: 'daily', hidden: local(c), label: t('mode.quick'), hint: quickHint(), status: () => (c.quickWaiting() ? t('mode.quick.waiting') : ''), icon: () => modeArt('quick'), run: c.quickGame }),
  },
  { id: 'daily', slot: 'daily', order: 20, item: (c) => ({ kind: 'action', section: 'daily', hidden: local(c), label: t('mode.daily'), hint: dailyMenuHint(c.app.today()), icon: () => modeArt('daily'), run: () => c.app.menu.push(() => dailyScreen(c.app)) }) },
  // The online half.
  onlineCard('find', 10, 'rooms', 'flow.find', 'flow.findHint'),
  onlineCard('create', 20, 'create', 'flow.create', 'flow.createHint'),
  onlineCard('code', 30, 'code', 'flow.code', 'flow.codeHint'),
  { id: 'tournament', slot: 'tournament', order: 10, item: (c) => onlineItem(c.app, { kind: 'action', section: 'tournament', hidden: online(c), label: t('tournament.title'), hint: c.app.tournamentHint(), icon: () => modeArt('tournament'), run: () => c.app.openTournament() }) },
];

/** Whether an entry is shown at all. */
export type EntryFilter = (entry: LauncherEntry) => boolean;

const showAll: EntryFilter = () => true;
let filter: EntryFilter = showAll;

/**
 * Lets a build that embeds the game leave entries off its title screen, the game's own included: `(entry) => entry.id !== 'horizon'`.
 * It hides the door only; the mode itself stays in rooms, presets and statistics.
 */
export function setEntryFilter(next: EntryFilter): void {
  filter = next;
}

export function resetEntryFilter(): void {
  filter = showAll;
}

/** The kind of an entry of the rail: what it says, else a section when it has a panel, else a page. */
export const railKind = (entry: LauncherEntry): RailKind => entry.rail ?? (entry.panel ? 'section' : 'page');

/** The entries of one place: the game's and those of the extensions together, by their order. The utilities of the rail stand after the rest of it. */
export function entriesOf(slot: LauncherSlot, extra: readonly LauncherEntry[]): LauncherEntry[] {
  const foot = (entry: LauncherEntry): number => (slot === 'navigation' && railKind(entry) === 'utility' ? 1 : 0);
  // With the utilities in the header (`setUtilityPlace`) the game's own three have no entry in the rail.
  const inRail = (entry: LauncherEntry): boolean => utilityPlace() === 'rail' || entry.slot !== 'navigation' || !UTILITY_ENTRIES.includes(entry.id) || !LAUNCHER_ENTRIES.includes(entry);
  return [...LAUNCHER_ENTRIES, ...extra].filter((entry) => entry.slot === slot && (entry.available?.() ?? true) && inRail(entry) && filter(entry)).sort((a, b) => foot(a) - foot(b) || a.order - b.order);
}

/** The row of an entry; in the rail it carries the class of its kind (the look goes by kind, never by position) and the group heading it stands under. */
function rowOf(entry: LauncherEntry, context: LauncherContext): MenuItem {
  const item = entry.item(context);
  if (item.kind !== 'action') return item;
  // The names a stylesheet can go by: the entry (an extension's id, or the game's own entry) and the kind of the rail entry it stands for.
  const kind = entry.slot === 'navigation' ? railKind(entry) : 'half';
  const attrs = { ...item.attrs, ...entryAttrs(entry.id, kind) };
  if (entry.slot !== 'navigation') return { ...item, attrs };
  const className = [item.className, `launcher__entry--${kind}`, ...(entry.small ? ['launcher__entry--small'] : [])].filter(Boolean).join(' ');
  return { ...item, className, attrs: { ...attrs, ...(entry.small ? { 'data-size': 'small' } : {}) }, ...(entry.group ? { group: entry.group } : {}) };
}

/** The extension an entry id stands for (`ext:my-ext` is the section of `my-ext`), else the id itself. */
export const entryName = (id: string): string => (id.startsWith('ext:') ? id.slice(4) : id);

/** `data-entry` and `data-kind` of a row of the rail, a tab or a card: what a stylesheet goes by (see `TITLE_SCREEN_ATTRIBUTES`). */
export const entryAttrs = (id: string, kind: RailKind): Record<string, string> => ({ 'data-entry': entryName(id), 'data-kind': kind });

/** The rows of one place; with `ids`, only the entries of that place whose `id` is listed, in the order the place has them (an id the place does not have is ignored). */
export const launcherItems = (slot: LauncherSlot, context: LauncherContext, extra: readonly LauncherEntry[], ids?: readonly string[]): MenuItem[] =>
  entriesOf(slot, extra).filter((entry) => !ids || ids.includes(entry.id)).map((entry) => rowOf(entry, context));
