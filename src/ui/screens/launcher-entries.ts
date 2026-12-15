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
import { openSettings } from './settings';
import { prepareModeScreen } from './setup';
import { tutorialScreen } from './tutorial';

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

/** One place of a section: its title in the switch, and its cards. A section without places has one, with the id `''` and no title. */
export interface PanelPlace {
  id: string;
  title: string;
  /** The cards, built once for each build of the title screen; the title screen sets their `section`. */
  items(): MenuItem[];
}

/** What an entry of the rail shows in the content area while it is chosen, when it is a section of its own rather than a page. */
export interface LauncherPanel {
  /** The heading over the cards. */
  title: string;
  /** Where the cards stand: one place, or several with a switch in the head of the content area (a place the player leaves is remembered). */
  places: PanelPlace[];
  /** Whether the entry is out of the rail now, as its item says. */
  hidden?(): boolean;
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
  panel?: LauncherPanel;
}

/** Where the entries of an extension go: a section into the rail right after Online, a page between statistics and help, a mode after the game's own. */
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
  { id: 'local', slot: 'navigation', order: 10, item: (c) => ({ kind: 'action', section: 'navigation', label: t('launcher.local'), selected: () => c.section() === 'local', run: () => c.choose('local') }) },
  { id: 'online', slot: 'navigation', order: 20, item: (c) => ({ kind: 'action', section: 'navigation', label: t('launcher.online'), selected: () => c.section() === 'online', run: () => c.choose('online') }) },
  { id: 'stats', slot: 'navigation', order: 30, item: (c) => statsItem(c.app, 'navigation', 'launcher__stats-nav') },
  { id: 'help', slot: 'navigation', order: 50, item: (c) => ({ kind: 'action', section: 'navigation', className: 'launcher__tutorial-nav', label: t('common.help'), run: () => c.app.menu.push(tutorialScreen(c.app)) }) },
  { id: 'settings', slot: 'navigation', order: 60, item: (c) => ({ kind: 'action', section: 'navigation', className: 'launcher__settings-nav', label: t('common.settings'), run: () => openSettings(c.app) }) },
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

/** The entries of one place: the game's and those of the extensions together, by their order. */
export function entriesOf(slot: LauncherSlot, extra: readonly LauncherEntry[]): LauncherEntry[] {
  return [...LAUNCHER_ENTRIES, ...extra].filter((entry) => entry.slot === slot && filter(entry)).sort((a, b) => a.order - b.order);
}

export const launcherItems = (slot: LauncherSlot, context: LauncherContext, extra: readonly LauncherEntry[]): MenuItem[] =>
  entriesOf(slot, extra).map((entry) => entry.item(context));
