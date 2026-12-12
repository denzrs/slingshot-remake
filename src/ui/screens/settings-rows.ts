import type { MenuItem } from '../menu/menu';
import type { App } from './app';

/** The groups of the settings page, in the order the page shows them. An extension may put a row into one of these and cannot add a group. */
export const SETTINGS_GROUPS = ['display', 'language', 'device', 'online', 'access', 'touch'] as const;

export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

export const isSettingsGroup = (value: unknown): value is SettingsGroup => SETTINGS_GROUPS.includes(value as SettingsGroup);

/** The section of the page a group's rows carry, which the sheet on a phone shows one at a time. */
export const groupSection = (group: SettingsGroup): string => `prefs-${group}`;

/** A row an extension adds to the settings page: where it stands, and how to build it. */
export interface SettingsRowEntry {
  /** `<extension id>:<id>`. */
  id: string;
  group: SettingsGroup;
  /** The row as it is now, or null when it could not be built (the reason is on the console). Asked each time the page is built. */
  item(app: App): MenuItem | null;
}

/**
 * The page's own rows with those of the extensions in: each goes after the last row of its group, in the order of the entries, with
 * the section of the group so that the sheet treats it as its own. A group the page does not show on this device (touch, on a
 * device with a mouse) takes none.
 */
export function withExtraRows(items: readonly MenuItem[], entries: readonly SettingsRowEntry[], app: App, shown: (group: SettingsGroup) => boolean): MenuItem[] {
  const all = [...items];
  for (const entry of entries) {
    if (!shown(entry.group)) continue;
    const item = entry.item(app);
    if (!item) continue;
    const section = groupSection(entry.group);
    const last = all.map((other) => other.section).lastIndexOf(section);
    if (last < 0) continue;
    all.splice(last + 1, 0, { ...item, section } as MenuItem);
  }
  return all;
}
