import { pick } from '../platform/i18n';
import type { ExtensionStore } from '../data/extension-store';
import type { MenuItem } from '../ui/menu/menu';
import { isSettingsGroup, SETTINGS_GROUPS, type SettingsRowEntry } from '../ui/screens/settings-rows';
import type { Extension, LocalText, SettingsRow } from './types';

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The settings rows of an extension as the page takes them, named `<extension id>:<id>`, and what is wrong with the ones left out. A row that
 * is not well formed (no id, an id twice, a group the page does not have, no `item`) only drops itself: the others stay, and so does the
 * extension. A row whose `item` throws is dropped from the page it failed on, named once on the console.
 */
export function resolveSettingsRows(extension: Extension): { entries: SettingsRowEntry[]; problems: string[] } {
  const entries: SettingsRowEntry[] = [];
  const problems: string[] = [];
  const rows: unknown = extension.settingsRows ?? [];
  if (!Array.isArray(rows)) return { entries, problems: ['settingsRows is not a list'] };
  const seen = new Set<string>();
  const failed = new Set<string>();
  for (const row of rows as (SettingsRow | undefined)[]) {
    const own = typeof row?.id === 'string' ? row.id : '';
    const name = own || '?';
    if (!row || !ID.test(own)) problems.push(`settings row "${name}" is not lower case letters, digits and hyphens`);
    else if (seen.has(own)) problems.push(`settings row ${own} is there twice`);
    else if (!isSettingsGroup(row.group)) problems.push(`settings row ${own}: group is ${SETTINGS_GROUPS.join(', ')}`);
    else if (typeof row.item !== 'function') problems.push(`settings row ${own} needs item(app) that returns a row`);
    else {
      seen.add(own);
      const id = `${extension.id}:${own}`;
      entries.push({
        id,
        group: row.group,
        item: (app) => {
          try {
            const item = row.item(app);
            if (item && typeof item === 'object' && typeof item.kind === 'string') return item;
            throw new Error('item did not return a row');
          } catch (error) {
            if (!failed.has(id)) {
              failed.add(id);
              console.error(`Extension ${extension.id}: the settings row ${own} was left out of the page.`, error);
            }
            return null;
          }
        },
      });
    }
  }
  return { entries, problems };
}

/** What `segmentedRow` takes. */
export interface SegmentedRowOptions<T, V extends string | number | boolean> {
  /** The extension's own store: the value is a device preference of the extension's and nothing else. */
  store: ExtensionStore<T>;
  label: LocalText;
  /** The segments, with their names in both languages. */
  options: readonly { value: V; label: LocalText }[];
  /** The value the stored data holds now. A value that is none of the options is shown as the first option. */
  read(stored: T): V;
  /** The stored data with the chosen value in it. */
  write(stored: T, value: V): T;
  /** Runs after the choice was stored, for an extension that has to act on it. */
  changed?(value: V): void;
}

/**
 * A `segmented` row for `SettingsRow.item` that reads and keeps its value in the extension's own store. The texts are read with `pick` each
 * time the row is built, so the page follows the language; a value that is not one of the options is never written.
 */
export function segmentedRow<T, V extends string | number | boolean>(options: SegmentedRowOptions<T, V>): MenuItem {
  const values = options.options.map((option) => option.value);
  return {
    kind: 'segmented',
    label: pick(options.label),
    options: options.options.map((option) => ({ value: option.value, label: pick(option.label) })),
    get: () => {
      const value = options.read(options.store.read());
      return values.includes(value) ? value : values[0];
    },
    set: (value) => {
      if (!values.includes(value as V)) return;
      options.store.write(options.write(options.store.read(), value as V));
      options.changed?.(value as V);
    },
  };
}
