import { afterEach, describe, expect, it } from 'vitest';
import { entriesOf, EXTENSION_ORDER, LAUNCHER_ENTRIES, resetEntryFilter, setEntryFilter, type LauncherEntry } from '../../src/ui/screens/launcher-entries';

const ids = (slot: Parameters<typeof entriesOf>[0], extra: readonly LauncherEntry[] = []) => entriesOf(slot, extra).map((e) => e.id);
const stub = (id: string, slot: LauncherEntry['slot'], order: number): LauncherEntry => ({ id, slot, order, item: () => ({ kind: 'action', label: id, run: () => undefined }) });

describe('the title screen entries', () => {
  it('list what the menu is made of, place by place', () => {
    expect(ids('navigation')).toEqual(['local', 'online', 'stats', 'help', 'settings']);
    expect(ids('modes')).toEqual(['classic', 'horizon', 'solar']);
    expect(ids('daily')).toEqual(['quick', 'daily']);
    expect(ids('online')).toEqual(['find', 'create', 'code']);
    expect(ids('tournament')).toEqual(['tournament']);
  });

  it('give every entry a name of its own and an order that is not shared inside a place', () => {
    expect(new Set(LAUNCHER_ENTRIES.map((e) => e.id)).size).toBe(LAUNCHER_ENTRIES.length);
    for (const slot of ['navigation', 'modes', 'daily', 'online', 'tournament'] as const) {
      const orders = entriesOf(slot, []).map((e) => e.order);
      expect(new Set(orders).size).toBe(orders.length);
    }
  });

  it('put a page of an extension in the rail before statistics, help and settings, which stand last, and a mode after the game\'s own', () => {
    const extra = [stub('lexicon', 'navigation', EXTENSION_ORDER.navigation), stub('heavy', 'modes', EXTENSION_ORDER.modes)];
    expect(ids('navigation', extra)).toEqual(['local', 'online', 'lexicon', 'stats', 'help', 'settings']);
    expect(ids('modes', extra)).toEqual(['classic', 'horizon', 'solar', 'heavy']);
  });

  describe('with a filter', () => {
    afterEach(resetEntryFilter);

    it('leave out what a build does not want, the game\'s own entries too, and show the rest as before', () => {
      const extra = [stub('heavy', 'modes', EXTENSION_ORDER.modes)];
      setEntryFilter((entry) => entry.id !== 'horizon');
      expect(ids('modes', extra)).toEqual(['classic', 'solar', 'heavy']);
      resetEntryFilter();
      expect(ids('modes', extra)).toEqual(['classic', 'horizon', 'solar', 'heavy']);
    });
  });
});
