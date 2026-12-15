import { describe, expect, it } from 'vitest';
import { entryShown, railTabs, tabOf, type TabEntry } from '../../src/ui/screens/launcher-tabs';

const entry = (id: string, kind: TabEntry['kind'], group?: string, extra: Partial<TabEntry> = {}): TabEntry => ({ id, kind, label: id.toUpperCase(), hidden: false, ...(group ? { group } : {}), ...extra });
const UTILITIES = [entry('stats', 'utility'), entry('help', 'utility'), entry('settings', 'utility')];

describe('the tabs of a phone for the rail', () => {
  it('are none while no entry has a group, so the rail stays the grid of today', () => {
    expect(railTabs([entry('local', 'half'), entry('online', 'half'), entry('a', 'section'), ...UTILITIES])).toEqual([]);
  });

  it('are one for each group, in the order of the rail, with the entries of the group and the first as the one a tab opens', () => {
    const tabs = railTabs([entry('a', 'section', 'Versus'), entry('b', 'section', 'Versus'), entry('c', 'section', 'Solo'), entry('d', 'section', 'Kit'), entry('e', 'section', 'Kit'), ...UTILITIES]);
    expect(tabs.map((tab) => [tab.title, tab.entries, tab.target])).toEqual([['Versus', ['a', 'b'], 'a'], ['Solo', ['c'], 'c'], ['Kit', ['d', 'e'], 'd']]);
  });

  it('make a tab of its own, named by its label, of a half or section without a group', () => {
    const tabs = railTabs([entry('a', 'section', 'Versus'), entry('b', 'section')]);
    expect(tabs.map((tab) => [tab.id, tab.title, tab.entries])).toEqual([['Versus', 'Versus', ['a']], ['own:b', 'B', ['b']]]);
  });

  it('never make a tab of a utility, and leave an entry that is out of the rail out', () => {
    const tabs = railTabs([entry('a', 'section', 'Versus'), entry('b', 'section', 'Solo', { hidden: true }), ...UTILITIES]);
    expect(tabs.map((tab) => tab.title)).toEqual(['Versus']);
    expect(tabs.flatMap((tab) => tab.entries)).toEqual(['a']);
  });

  it('put a page into the tab of its group, and leave a page that has no group or no section in its group to every tab', () => {
    const rail = [entry('a', 'section', 'Versus'), entry('p', 'page', 'Versus'), entry('c', 'section', 'Solo'), entry('q', 'page'), entry('r', 'page', 'Lone'), ...UTILITIES];
    const tabs = railTabs(rail);
    expect(tabs.map((tab) => tab.entries)).toEqual([['a', 'p'], ['c']]);
    const shownWhile = (open: string) => rail.filter((e) => entryShown(tabs, e, open)).map((e) => e.id);
    expect(shownWhile('a')).toEqual(['a', 'p', 'q', 'r', 'stats', 'help', 'settings']);
    expect(shownWhile('c')).toEqual(['c', 'q', 'r', 'stats', 'help', 'settings']);
  });

  it('take the picture of the first entry of a group that gives one', () => {
    const first = () => null;
    const second = () => null;
    const [tab] = railTabs([entry('a', 'section', 'Versus'), entry('b', 'section', 'Versus', { icon: first }), entry('c', 'section', 'Versus', { icon: second })]);
    expect(tab.icon).toBe(first);
  });

  it('show every entry while there are no tabs, and the first tab for a section that is in none', () => {
    const rail = [entry('a', 'half'), entry('b', 'section')];
    expect(rail.every((e) => entryShown([], e, 'a'))).toBe(true);
    const grouped = [entry('a', 'section', 'Versus'), entry('b', 'section', 'Solo')];
    const tabs = railTabs(grouped);
    expect(grouped.map((e) => entryShown(tabs, e, 'gone'))).toEqual([true, false]);
    expect(tabOf(tabs, 'b')?.title).toBe('Solo');
  });
});
