import type { RailKind } from './launcher-entries';

/** What the tab bar needs to know of an entry of the rail. */
export interface TabEntry {
  id: string;
  kind: RailKind;
  /** The group text of the entry, if it has one. */
  group?: string;
  /** The text of the entry in the rail. */
  label: string;
  /** Whether the entry is out of the rail now. */
  hidden: boolean;
  /** The picture the entry gives its group. */
  icon?: () => Node | null;
}

/** A tab of the bar at the foot of a phone's title screen: one group of the rail. */
export interface RailTab {
  /** The group text, or `own:<entry id>` for an entry that has no group and stands alone. */
  id: string;
  /** The text on the tab: the group, or the label of the lone entry. */
  title: string;
  /** The entries that stand in the row at the top of the content while the tab is open, in the order of the rail. */
  entries: string[];
  /** The section the tab opens: its first half or section. */
  target: string;
  /** The picture of the first entry of the group that gives one. */
  icon?: () => Node | null;
}

/**
 * The tabs a phone shows for the rail, in the order of the rail: none unless an entry has a group (then the rail stays the grid it is).
 * Each group is a tab; a half or section without a group is a tab of its own, named by its label; a page with a group joins the tab of
 * its group when that has a half or section, and every other page is left to {@link entryShown}. Utilities never are tabs: a phone has
 * them as icons beside the wordmark.
 */
export function railTabs(rail: readonly TabEntry[]): RailTab[] {
  const shown = rail.filter((entry) => !entry.hidden && entry.kind !== 'utility');
  if (!shown.some((entry) => entry.group)) return [];
  const tabs = new Map<string, RailTab>();
  for (const entry of shown) {
    if (entry.kind === 'page') continue;
    const id = entry.group ?? `own:${entry.id}`;
    const tab = tabs.get(id) ?? { id, title: entry.group ?? entry.label, entries: [], target: entry.id };
    tab.entries.push(entry.id);
    if (!tab.icon && entry.icon) tab.icon = entry.icon;
    tabs.set(id, tab);
  }
  for (const entry of shown) if (entry.kind === 'page' && entry.group) tabs.get(entry.group)?.entries.push(entry.id);
  // The entries of a tab stand in the order of the rail, however they were collected.
  const place = new Map(rail.map((entry, index) => [entry.id, index]));
  for (const tab of tabs.values()) tab.entries.sort((a, b) => place.get(a)! - place.get(b)!);
  return [...tabs.values()];
}

/** The tab that holds an entry, if any. */
export const tabOf = (tabs: readonly RailTab[], entry: string): RailTab | undefined => tabs.find((tab) => tab.entries.includes(entry));

/**
 * Whether the row at the top of a phone's content shows an entry while `open` is the open half or section: the entries of its tab, and the
 * pages that belong to no tab. With no tabs every entry is shown (the grid of today).
 */
export function entryShown(tabs: readonly RailTab[], entry: TabEntry, open: string): boolean {
  if (!tabs.length || entry.kind === 'utility') return true;
  const own = tabOf(tabs, entry.id);
  return own ? tabOf(tabs, open) === own || (!tabOf(tabs, open) && own === tabs[0]) : true;
}
