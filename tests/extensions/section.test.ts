import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLang, setLang, t } from '../../src/platform/i18n';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { entriesOf, EXTENSION_ORDER, launcherItems, resetEntryFilter, setEntryFilter, type LauncherContext, type LauncherSection, type LauncherSlot } from '../../src/ui/screens/launcher-entries';
import { launcherCards } from '../../src/ui/screens/launcher-cards';
import { headedRows } from '../../src/ui/menu/rail-groups';
import { railKind } from '../../src/ui/screens/launcher-entries';
import { firstCards, homeSection, placeAfter, placeArea, placeStep, placeSwitch, placeToOpen, railPlace, sectionCards, sectionPanels, sectionStrips, sectionToOpen, stripArea } from '../../src/ui/screens/launcher-sections';

const both = (text: string) => ({ de: text, en: text });
const card = (label: string, extra: Partial<Extract<MenuItem, { kind: 'action' }>> = {}): MenuItem => ({ kind: 'action', label, run: () => undefined, ...extra });
const app = { today: () => '2026-12-14', tournamentHint: () => '' } as unknown as App;
const labelOf = (item: MenuItem): string => ('label' in item ? String(item.label) : '');

const withSection = (id: string, section: Partial<NonNullable<Extension['section']>> | undefined, rest: Partial<Extension> = {}): Extension => ({
  id, title: both(id), description: both('x'), ...(section ? { section: { title: both(id), items: () => [card('one'), card('two')], ...section } } : {}), ...rest,
});

/** A title screen that is only its state: which section is open and what choosing one does, as `gameTitleScreen` wires it. */
function titleState(host: ExtensionHost, remembered: LauncherSection = 'local') {
  const extra = host.entries();
  const rail = entriesOf('navigation', extra);
  const sections = sectionPanels(rail);
  const state = { open: sectionToOpen(remembered, rail), places: new Map<LauncherSection, string>() };
  const context: LauncherContext = { app, section: () => state.open, choose: (section) => { state.open = section; }, quickGame: () => undefined, quickWaiting: () => false };
  const entries = (slot: LauncherSlot) => launcherItems(slot, context, extra);
  const railItem = (label: string): MenuItem => {
    const item = entries('navigation').find((entry) => labelOf(entry) === label);
    if (!item) throw new Error(`no entry "${label}" in the rail`);
    return item;
  };
  const choose = (label: string): void => {
    const item = railItem(label);
    if (item.kind !== 'action') throw new Error('an action was expected');
    item.run();
  };
  /** The labels of the cards in sight. */
  const shown = (items: MenuItem[]) => items.filter((item) => !item.hidden?.()).map(labelOf);
  const placeOf = (section: LauncherSection) => state.places.get(section);
  const choosePlace = (section: LauncherSection, place: string): void => { state.places.set(section, place); };
  return {
    state, rail, sections, railItem, choose, shown, entries,
    cards: () => sectionCards(sections, () => state.open, placeOf),
    /** The switch between places, as `gameTitleScreen` puts it in the head of the content area. */
    switch: () => placeSwitch(sections, () => state.open, placeOf, choosePlace),
    /** Presses a key on the title screen the way its listener reads it: the place it steps to, if it steps. */
    press: (key: string, onSwitch = false): void => {
      const own = sections.find((section) => section.id === state.open);
      const direction = placeStep({ key, altKey: false, ctrlKey: false, metaKey: false }, { inField: false, onSwitch });
      if (own && own.panel.places.length > 1 && direction) choosePlace(own.id, placeAfter(own.panel.places, placeToOpen(placeOf(own.id), own.panel.places), direction));
    },
    place: (section: LauncherSection) => placeToOpen(placeOf(section), sections.find((s) => s.id === section)?.panel.places ?? []),
  };
}

const MODES = (): string[] => [t('mode.classic'), t('mode.horizon'), t('mode.solar')];
const LOCAL = (): string => t('launcher.local');

afterEach(() => {
  vi.restoreAllMocks();
  resetEntryFilter();
});

describe('a section of the title screen', () => {
  it('stands in the rail at its order among the game\'s own entries, and right after Online when it asks for nothing', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('plain', {}), withSection('first', { order: 5 }), withSection('arena', { order: 15 })] });
    expect(entriesOf('navigation', host.entries()).map((entry) => entry.id)).toEqual(['ext:first', 'local', 'ext:arena', 'online', 'ext:plain', 'stats', 'help', 'settings']);
    expect(host.entries().find((entry) => entry.id === 'ext:plain')?.order).toBe(EXTENSION_ORDER.section);
  });

  it('is a rail entry like the halves: selected while open, chosen without leaving the title screen', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [withSection('arena', {})] }));
    const entry = title.railItem('arena');
    if (entry.kind !== 'action') throw new Error('an action was expected');
    expect(entry.section).toBe('navigation');
    expect(entry.selected?.()).toBe(false);
    entry.run();
    expect(title.state.open).toBe('ext:arena');
    expect(entry.selected?.()).toBe(true);
    const local = title.railItem(LOCAL());
    if (local.kind !== 'action') throw new Error('an action was expected');
    expect(local.selected?.()).toBe(false);
  });

  it('shows its cards and hides the game\'s halves while it is chosen, and restores them when "local" is chosen again', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [withSection('arena', {})] }));
    expect(title.shown(title.entries('modes'))).toEqual(MODES());
    expect(title.shown(title.cards())).toEqual([]);

    title.choose('arena');
    expect(title.shown(title.entries('modes'))).toEqual([]);
    expect(title.shown(title.entries('daily'))).toEqual([]);
    expect(title.shown(title.entries('online'))).toEqual([]);
    expect(title.shown(title.entries('tournament'))).toEqual([]);
    expect(title.shown(title.cards())).toEqual(['one', 'two']);

    title.choose(LOCAL());
    expect(title.shown(title.entries('modes'))).toEqual(MODES());
    expect(title.shown(title.cards())).toEqual([]);
  });

  it('puts each card into the area of its section, whatever it named, and keeps a hidden of its own', () => {
    let gone = true;
    const title = titleState(new ExtensionHost({ app, extensions: [withSection('arena', { items: () => [{ ...card('a'), section: 'modes' }, card('b', { hidden: () => gone })] })] }), 'ext:arena');
    expect(title.cards().map((item) => item.section)).toEqual(['ext:arena', 'ext:arena']);
    expect(title.shown(title.cards())).toEqual(['a']);
    gone = false;
    expect(title.shown(title.cards())).toEqual(['a', 'b']);
  });

  it('builds its cards anew with each title screen, so that they follow a change of language', () => {
    const items = vi.fn(() => [card('one')]);
    const host = new ExtensionHost({ app, extensions: [withSection('arena', { items })] });
    titleState(host).cards();
    titleState(host).cards();
    expect(items).toHaveBeenCalledTimes(2);
  });

  it('is left out by the entry filter, as the game\'s own halves are, and the title screen opens on a half that is left', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('arena', {})] });
    setEntryFilter((entry) => entry.id !== 'ext:arena' && entry.id !== 'online');
    const title = titleState(host, 'ext:arena');
    expect(title.rail.map((entry) => entry.id)).toEqual(['local', 'stats', 'help', 'settings']);
    expect(title.sections).toEqual([]);
    expect(title.state.open).toBe('local');
  });

  it('can be the half that the game\'s own are filtered out for', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('arena', {})] });
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    const title = titleState(host, 'ext:arena');
    expect(title.rail.map((entry) => entry.id)).toEqual(['ext:arena', 'stats', 'help', 'settings']);
    expect(title.state.open).toBe('ext:arena');
    expect(title.shown(title.cards())).toEqual(['one', 'two']);
  });

  it('is not what the title screen opens on when it is gone, or its entry is out of the rail now', () => {
    let offline = true;
    const host = new ExtensionHost({ app, extensions: [withSection('net', { hidden: () => offline })] });
    expect(titleState(host, 'ext:net').state.open).toBe('local');
    offline = false;
    expect(titleState(host, 'ext:net').state.open).toBe('ext:net');
    expect(titleState(new ExtensionHost({ app, extensions: [] }), 'ext:net').state.open).toBe('local');
    expect(titleState(host, 'online').state.open).toBe('online');
  });

  it('is out of the rail while `hidden` says so, asked again every time', () => {
    let offline = true;
    const item = titleState(new ExtensionHost({ app, extensions: [withSection('net', { hidden: () => offline })] })).railItem('net');
    expect(item.hidden?.()).toBe(true);
    offline = false;
    expect(item.hidden?.()).toBe(false);
  });

  it('stays in the rail when `hidden` throws, named once on the console', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const item = titleState(new ExtensionHost({ app, extensions: [withSection('bad', { hidden: () => { throw new Error('no'); } })] })).railItem('bad');
    expect(item.hidden?.()).toBe(false);
    expect(item.hidden?.()).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('does not touch the page or the mode of the same extension', () => {
    const open = vi.fn();
    const host = new ExtensionHost({ app, extensions: [withSection('both', {}, { page: { hint: both('x'), open } })] });
    expect(entriesOf('navigation', host.entries()).map((entry) => entry.id)).toEqual(['local', 'online', 'ext:both', 'both', 'stats', 'help', 'settings']);
  });

  it('enters from the side it stands on, and the game\'s halves keep theirs when a build leaves one out of the rail', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [withSection('arena', { order: 15 })] }));
    expect(railPlace(title.rail, 'local')).toBeLessThan(railPlace(title.rail, 'ext:arena'));
    expect(railPlace(title.rail, 'ext:arena')).toBeLessThan(railPlace(title.rail, 'online'));
    expect(railPlace([], 'local')).toBeLessThan(railPlace([], 'online'));
  });

  it('sends the focus to the first cards of the section that opens', () => {
    expect(firstCards('local')).toBe('modes');
    expect(firstCards('online')).toBe('online');
    expect(firstCards('ext:arena')).toBe('ext:arena');
  });
});

describe('a section that is not well formed', () => {
  const broken: [string, unknown][] = [
    ['without a title', { items: () => [] }],
    ['with a title in one language', { title: { de: 'Arena', en: '' }, items: () => [] }],
    ['without items', { title: both('Arena') }],
    ['with items that are no function', { title: both('Arena'), items: [] }],
    ['with an order that is not a number', { title: both('Arena'), items: () => [], order: Number.NaN }],
    ['with an order that is infinite', { title: both('Arena'), items: () => [], order: Infinity }],
    ['with a hidden that is no function', { title: both('Arena'), items: () => [], hidden: true }],
    ['that is no object', 'arena'],
  ];

  it.each(broken)('%s is left out, named once on the console, and the rest of the extension stays', (_name, section) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension = { ...withSection('arena', undefined), section, page: { hint: both('x'), open: () => undefined } } as unknown as Extension;
    const host = new ExtensionHost({ app, extensions: [extension] });
    expect(host.entries().map((entry) => entry.id)).toEqual(['arena']);
    host.entries();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/arena.*section/);
  });
});

describe('a section whose items throw', () => {
  it('leaves the area empty, names it once, and leaves the title screen usable', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [withSection('arena', { items: () => { throw new Error('broken'); } }), withSection('fine', {})] });
    const title = titleState(host, 'ext:arena');
    expect(title.shown(title.cards())).toEqual([]);
    expect(title.cards().filter((item) => item.section === 'ext:arena')).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('arena');
    // The broken section can be chosen and left, the others and the game's own halves go on as before.
    title.choose(LOCAL());
    expect(title.shown(title.entries('modes'))).toEqual(MODES());
    title.choose('arena');
    expect(title.shown(title.entries('modes'))).toEqual([]);
    title.choose('fine');
    expect(title.shown(title.cards())).toEqual(['one', 'two']);
  });

  it('is named also when `items` returns something that is no list', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [withSection('arena', { items: (() => 'cards') as unknown as () => MenuItem[] })] });
    expect(titleState(host, 'ext:arena').cards()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

const place = (id: string, labels: string[], extra: Partial<NonNullable<NonNullable<Extension['section']>['places']>[number]> = {}) => ({ id, title: both(id), items: () => labels.map((label) => card(label)), ...extra });
const withPlaces = (id: string, places: unknown, rest: Partial<Extension> = {}): Extension =>
  ({ id, title: both(id), description: both('x'), section: { title: both(id), places }, ...rest }) as unknown as Extension;
const TWO = (): Extension => withPlaces('arena', [place('local', ['a1', 'a2']), place('online', ['b1'])]);

describe('a section with places', () => {
  it('shows the cards of the first place, and the switch while the section is open', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [TWO()] }));
    expect(title.shown(title.switch())).toEqual([]);
    title.choose('arena');
    expect(title.shown(title.switch())).toEqual(['local', 'online']);
    expect(title.shown(title.cards())).toEqual(['a1', 'a2']);
    expect(title.switch().map((item) => item.section)).toEqual(['places', 'places']);
    expect(title.switch().map((item) => item.kind === 'action' && item.selected?.())).toEqual([true, false]);
  });

  it('puts the cards of each place into an area of its own', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [TWO()] }), 'ext:arena');
    expect(title.cards().map((item) => item.section)).toEqual(['ext:arena/local', 'ext:arena/local', 'ext:arena/online']);
    expect(placeArea('ext:arena', 'online')).toBe('ext:arena/online');
    expect(placeArea('ext:arena', '')).toBe('ext:arena');
  });

  it('moves between the places with Q and E, round at both ends, and shows the cards of the place it lands on', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [TWO()] }), 'ext:arena');
    title.press('e');
    expect(title.place('ext:arena')).toBe('online');
    expect(title.shown(title.cards())).toEqual(['b1']);
    expect(title.switch().map((item) => item.kind === 'action' && item.selected?.())).toEqual([false, true]);
    title.press('E');
    expect(title.place('ext:arena')).toBe('local');
    title.press('q');
    expect(title.place('ext:arena')).toBe('online');
    title.press('Q');
    expect(title.place('ext:arena')).toBe('local');
  });

  it('moves with the arrows only while the focus is on the switch', () => {
    const title = titleState(new ExtensionHost({ app, extensions: [TWO()] }), 'ext:arena');
    title.press('ArrowRight');
    expect(title.place('ext:arena')).toBe('local');
    title.press('ArrowRight', true);
    expect(title.place('ext:arena')).toBe('online');
    title.press('ArrowLeft', true);
    expect(title.place('ext:arena')).toBe('local');
  });

  it('leaves the keys alone with a modifier, in a text field, for other keys, and in a section that has one place only', () => {
    const key = (name: string, modifier: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey', boolean>> = {}) => ({ key: name, altKey: false, ctrlKey: false, metaKey: false, ...modifier });
    expect(placeStep(key('e', { ctrlKey: true }), { inField: false, onSwitch: false })).toBeNull();
    expect(placeStep(key('e', { metaKey: true }), { inField: false, onSwitch: false })).toBeNull();
    expect(placeStep(key('q', { altKey: true }), { inField: false, onSwitch: false })).toBeNull();
    expect(placeStep(key('e'), { inField: true, onSwitch: false })).toBeNull();
    expect(placeStep(key('w'), { inField: false, onSwitch: true })).toBeNull();
    expect(placeStep(key('ArrowDown'), { inField: false, onSwitch: true })).toBeNull();
    const single = titleState(new ExtensionHost({ app, extensions: [withPlaces('one', [place('only', ['x'])])] }), 'ext:one');
    expect(single.switch()).toEqual([]);
    single.press('e');
    expect(single.place('ext:one')).toBe('only');
  });

  it('has a switch only for the sections that have more than one place, and keeps each section\'s own place', () => {
    const host = new ExtensionHost({ app, extensions: [TWO(), withPlaces('second', [place('x', ['x1']), place('y', ['y1'])]), withSection('flat', {})] });
    const title = titleState(host, 'ext:arena');
    expect(title.switch().length).toBe(4);
    title.press('e');
    title.choose('second');
    expect(title.place('ext:second')).toBe('x');
    expect(title.shown(title.cards())).toEqual(['x1']);
    title.choose('arena');
    expect(title.place('ext:arena')).toBe('online');
    title.choose('flat');
    expect(title.shown(title.cards())).toEqual(['one', 'two']);
    expect(title.shown(title.switch())).toEqual([]);
  });

  it('shows the first place when the one remembered is gone, and keeps a hidden of a card of its own', () => {
    const panel = sectionPanels(entriesOf('navigation', new ExtensionHost({ app, extensions: [TWO()] }).entries()))[0].panel;
    expect(placeToOpen('gone', panel.places)).toBe('local');
    expect(placeToOpen(undefined, panel.places)).toBe('local');
    expect(placeToOpen('online', panel.places)).toBe('online');
    expect(placeAfter(panel.places, 'local', 'previous')).toBe('online');
    expect(placeAfter(panel.places, 'online', 'next')).toBe('local');
    let gone = true;
    const title = titleState(new ExtensionHost({ app, extensions: [withPlaces('arena', [place('local', [], { items: () => [card('a', { hidden: () => gone })] })])] }), 'ext:arena');
    expect(title.shown(title.cards())).toEqual([]);
    gone = false;
    expect(title.shown(title.cards())).toEqual(['a']);
  });

  it('focuses the first cards of the place that is open', () => {
    expect(firstCards('ext:arena', 'online')).toBe('ext:arena/online');
    expect(firstCards('ext:arena')).toBe('ext:arena');
    expect(firstCards('local', 'online')).toBe('modes');
  });

  it('builds the cards of every place anew with each title screen, so that they follow a change of language', () => {
    const items = vi.fn(() => [card('one')]);
    const host = new ExtensionHost({ app, extensions: [withPlaces('arena', [place('a', [], { items }), place('b', [], { items })])] });
    titleState(host).cards();
    expect(items).toHaveBeenCalledTimes(2);
  });

  it('names a place whose items throw once, leaves that place empty, and keeps the other', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [withPlaces('arena', [place('a', [], { items: () => { throw new Error('broken'); } }), place('b', ['b1'])])] });
    const title = titleState(host, 'ext:arena');
    expect(title.cards().map(labelOf)).toEqual(['b1']);
    title.cards();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/arena.*place "a"/);
  });
});

describe('a section whose places are not well formed', () => {
  const valid = place('a', ['x']);
  const broken: [string, unknown][] = [
    ['an empty list', []],
    ['that are no list', 'a'],
    ['one without an id', [{ ...valid, id: undefined }, place('b', [])]],
    ['one with an empty id', [{ ...valid, id: ' ' }]],
    ['two with one id', [valid, place('a', ['y'])]],
    ['one without a title', [{ ...valid, title: undefined }]],
    ['one with a title in one language', [{ ...valid, title: { de: 'A', en: '' } }]],
    ['one without items', [{ ...valid, items: undefined }]],
    ['one with items that are no function', [{ ...valid, items: [] }]],
    ['one that is no object', ['a']],
  ];

  it.each(broken)('%s: the section is left out, named once on the console, and the rest of the extension stays', (_name, places) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension = withPlaces('arena', places, { page: { hint: both('x'), open: vi.fn() } });
    const host = new ExtensionHost({ app, extensions: [extension] });
    expect(host.entries().map((entry) => entry.id)).toEqual(['arena']);
    host.entries();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/arena.*section/);
  });

  it.each([
    ['both items and places', { title: both('Arena'), items: () => [], places: [place('a', [])] }],
    ['neither items nor places', { title: both('Arena') }],
  ])('%s: the section is left out, named once on the console, and the extension stays', (_name, section) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension = { id: 'arena', title: both('arena'), description: both('x'), section, page: { hint: both('x'), open: () => undefined } } as unknown as Extension;
    const host = new ExtensionHost({ app, extensions: [extension] });
    expect(host.entries().map((entry) => entry.id)).toEqual(['arena']);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('the first section or half of the rail', () => {
  const rail = (host: ExtensionHost) => entriesOf('navigation', host.entries());

  it('is "Local" while it stands there, whatever stands before it', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('early', { order: 5 })] });
    expect(homeSection(rail(host))).toBe('local');
    expect(sectionToOpen('ext:gone', rail(host))).toBe('local');
    expect(sectionToOpen('ext:early', rail(host))).toBe('ext:early');
  });

  it('is the first section of the rail when the build took "Local" out, and when it took both halves out', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('late', { order: 70 }), withSection('arena', {})] });
    setEntryFilter((entry) => entry.id !== 'local');
    expect(homeSection(rail(host))).toBe('online');
    expect(sectionToOpen('local', rail(host))).toBe('online');
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    expect(homeSection(rail(host))).toBe('ext:arena');
    expect(sectionToOpen('local', rail(host))).toBe('ext:arena');
    expect(sectionToOpen('online', rail(host))).toBe('ext:arena');
    expect(sectionToOpen('ext:late', rail(host))).toBe('ext:late');
  });

  it('skips a section whose entry is out of the rail now', () => {
    let offline = true;
    const host = new ExtensionHost({ app, extensions: [withSection('net', { hidden: () => offline, order: 5 }), withSection('arena', {})] });
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    expect(homeSection(rail(host))).toBe('ext:arena');
    offline = false;
    expect(homeSection(rail(host))).toBe('ext:net');
  });

  it('is "Local" when nothing stands in the rail', () => {
    setEntryFilter(() => false);
    expect(homeSection(rail(new ExtensionHost({ app, extensions: [] })))).toBe('local');
  });
});

describe('the game\'s own cards, for a section to show', () => {
  const labels = (slot: Parameters<typeof launcherCards>[1]) => launcherCards(app, slot).map(labelOf);

  it('are the three mode cards of "Local", the quick game and the daily challenge, the online cards and the tournament', () => {
    expect(labels('modes')).toEqual(MODES());
    expect(labels('daily')).toEqual([t('mode.quick'), t('mode.daily')]);
    expect(labels('online')).toEqual([t('flow.find'), t('flow.create'), t('flow.code')]);
    expect(labels('tournament')).toEqual([t('tournament.title')]);
  });

  it('are in sight whichever section is open, since the section that shows them decides', () => {
    for (const slot of ['modes', 'daily', 'online', 'tournament'] as const) {
      expect(launcherCards(app, slot).every((item) => !item.hidden?.())).toBe(true);
    }
  });

  it('leave out what the entry filter leaves out', () => {
    setEntryFilter((entry) => entry.id !== 'horizon' && entry.id !== 'daily');
    expect(labels('modes')).toEqual([t('mode.classic'), t('mode.solar')]);
    expect(labels('daily')).toEqual([t('mode.quick')]);
  });

  it('stand in a section of an extension: its own areas, shown while its place is open', () => {
    const ext = withPlaces('arena', [{ id: 'local', title: both('Local'), items: () => [...launcherCards(app, 'modes'), ...launcherCards(app, 'daily')] }, { id: 'online', title: both('Online'), items: () => [...launcherCards(app, 'online'), ...launcherCards(app, 'tournament')] }]);
    const title = titleState(new ExtensionHost({ app, extensions: [ext] }), 'ext:arena');
    expect(title.shown(title.cards())).toEqual([...MODES(), t('mode.quick'), t('mode.daily')]);
    title.press('e');
    expect(title.shown(title.cards())).toEqual([t('flow.find'), t('flow.create'), t('flow.code'), t('tournament.title')]);
    expect(new Set(title.cards().map((item) => item.section))).toEqual(new Set(['ext:arena/local', 'ext:arena/online']));
  });
});

describe('the rail of the title screen with groups, badges and kinds', () => {
  const language = getLang();
  beforeEach(() => setLang('en'));
  afterEach(() => setLang(language));
  const group = (de: string, en: string) => ({ de, en });
  const versus = group('Gegeneinander', 'Versus');
  const solo = group('Allein', 'Solo');
  const page = (id: string, extra: Partial<NonNullable<Extension['page']>> = {}): Extension => ({ id, title: both(id), description: both('x'), page: { hint: both('x'), open: () => ({ build: () => ({}) as HTMLElement, items: [] }), ...extra } });
  const rail = (extensions: Extension[]) => {
    const host = new ExtensionHost({ app, extensions });
    const title = titleState(host);
    const rows = title.entries('navigation');
    return { host, title, rows, labels: rows.map(labelOf) };
  };
  /** The rows that carry a heading, as the menu decides it from what each row says. */
  const headings = (rows: MenuItem[]): string[] => {
    const heads = headedRows(rows.map((row) => ({ group: row.kind === 'action' ? row.group : undefined, hidden: !!row.hidden?.() })));
    return rows.filter((_, i) => heads[i]).map((row) => `${row.kind === 'action' ? row.group : ''} over ${labelOf(row)}`);
  };
  const sectionIn = (id: string, extra: Partial<NonNullable<Extension['section']>> = {}, rest: Partial<Extension> = {}): Extension =>
    withSection(id, { order: 25, ...extra }, rest);

  it('puts one heading over each run of a group, and the badge after the label of its entry', () => {
    const { rows, labels } = rail([
      sectionIn('a', { group: versus, badge: () => ({ de: 'online', en: 'online' }) }),
      sectionIn('b', { group: versus, order: 26 }),
      sectionIn('c', { group: solo, order: 27 }),
      page('p', { order: 28 }),
    ]);
    expect(labels).toEqual([LOCAL(), t('launcher.online'), 'a', 'b', 'c', 'p', t('stats.title'), t('common.help'), t('common.settings')]);
    expect(headings(rows)).toEqual(['Versus over a', 'Solo over c']);
    const [, , a, b] = rows;
    expect(a).toMatchObject({ badge: 'online' });
    expect(b).not.toHaveProperty('badge');
  });

  it('ends a run at an entry without a group, and starts a heading again after it', () => {
    const { rows } = rail([sectionIn('a', { group: versus }), page('p', { order: 26 }), sectionIn('b', { group: versus, order: 27 })]);
    expect(headings(rows)).toEqual(['Versus over a', 'Versus over b']);
  });

  it('puts the heading over the next entry of a run when the first is out of the rail', () => {
    let gone = true;
    const { rows } = rail([sectionIn('a', { group: versus, hidden: () => gone }), sectionIn('b', { group: versus, order: 26 })]);
    expect(headings(rows)).toEqual(['Versus over b']);
    gone = false;
    expect(headings(rows)).toEqual(['Versus over a']);
  });

  it('gives a page a group too, in the language of the page', () => {
    setLang('de');
    const { rows } = rail([page('p', { group: versus })]);
    expect(rows.find((row) => labelOf(row) === 'p')).toMatchObject({ group: 'Gegeneinander' });
  });

  it('reads the badge each time the rail is built, and none when it is null', () => {
    let word: { de: string; en: string } | null = { de: 'neu', en: 'new' };
    const host = new ExtensionHost({ app, extensions: [sectionIn('a', { badge: () => word })] });
    const badgeOf = (): unknown => titleState(host).entries('navigation').find((row) => labelOf(row) === 'a')?.['badge' as keyof MenuItem];
    expect(badgeOf()).toBe('new');
    word = null;
    expect(badgeOf()).toBeUndefined();
    word = { de: 'neu', en: 'newer' };
    expect(badgeOf()).toBe('newer');
  });

  it('shows no badge for one that throws or returns anything else, and names a throw once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bad = (badge: unknown): Extension => sectionIn('a', { badge: badge as never });
    for (const badge of [() => { throw new Error('boom'); }, () => 'online', () => ({ de: 'x' }), () => 42, () => undefined]) {
      const row = titleState(new ExtensionHost({ app, extensions: [bad(badge)] })).entries('navigation').find((entry) => labelOf(entry) === 'a');
      expect(row, 'the section stays').toBeDefined();
      expect(row).not.toHaveProperty('badge');
    }
    expect(error.mock.calls.filter((call) => call.some((arg) => String(arg).includes('boom')))).toHaveLength(1);
    const host = new ExtensionHost({ app, extensions: [bad(() => { throw new Error('twice'); })] });
    titleState(host).entries('navigation');
    titleState(host).entries('navigation');
    expect(error.mock.calls.filter((call) => call.some((arg) => String(arg).includes('twice')))).toHaveLength(1);
    error.mockRestore();
  });

  it('leaves out only the field that is not well formed, and names it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [sectionIn('a', { group: { de: 'Nur', en: '' }, description: { de: 'x' } as never, badge: 'online' as never })] });
    const title = titleState(host);
    titleState(host);
    const row = title.entries('navigation').find((entry) => labelOf(entry) === 'a');
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty('group');
    expect(row).not.toHaveProperty('badge');
    const own = title.sections[0];
    expect(own.panel).not.toHaveProperty('group');
    expect(own.panel).not.toHaveProperty('description');
    expect(title.shown(title.cards())).toEqual([]);
    expect(error.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('Extension a:'))).toHaveLength(1);
    expect(String(error.mock.calls.find(([message]) => String(message).includes('Extension a:'))?.[0])).toMatch(/group.*description.*badge/);
    error.mockRestore();
  });

  it('leaves out the group of a page that has no text in both languages, and keeps the page', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rows } = rail([page('p', { group: { de: 'Nur', en: '' } })]);
    expect(rows.find((row) => labelOf(row) === 'p')).not.toHaveProperty('group');
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('gives each entry the class of its kind, and stands the utilities after the rest, in any order of the extensions', () => {
    const { host, rows } = rail([page('late', { order: 70 }), sectionIn('a'), page('early', { order: 1 })]);
    const kinds = rows.map((row) => /launcher__entry--(\w+)/.exec(row.kind === 'action' ? row.className ?? '' : '')?.[1]);
    expect(kinds).toEqual(['page', 'half', 'half', 'section', 'page', 'utility', 'utility', 'utility']);
    expect(entriesOf('navigation', host.entries()).map(railKind)).toEqual(kinds);
    // The pages keep the class they had.
    expect(rows.filter((row) => row.kind === 'action' && row.className?.includes('launcher__extension-nav'))).toHaveLength(2);
  });

  it('is styled by kind, never by where an entry stands', () => {
    const css = readFileSync(new URL('../../src/ui/menu/launcher.css', import.meta.url), 'utf8');
    const positional = css.split('\n').filter((line) => /\.launcher__nav[^{]*:(nth-child|nth-of-type|first-child|last-child|first-of-type|last-of-type)/.test(line));
    expect(positional).toEqual([]);
    for (const kind of ['utility', 'page']) expect(css).toContain(`.launcher__entry--${kind}`);
  });
});

describe('the cards of a place picked by id', () => {
  const ids = (slot: Parameters<typeof launcherCards>[1], pick?: readonly string[]) => launcherCards(app, slot, pick).map(labelOf);

  it('are the entries of the place whose id is listed, in the order of the place', () => {
    expect(ids('daily', ['daily'])).toEqual([t('mode.daily')]);
    expect(ids('daily', ['quick'])).toEqual([t('mode.quick')]);
    expect(ids('daily', ['daily', 'quick'])).toEqual([t('mode.quick'), t('mode.daily')]);
    expect(ids('online', ['code', 'find'])).toEqual([t('flow.find'), t('flow.code')]);
    expect(ids('modes', ['solar', 'classic'])).toEqual([t('mode.classic'), t('mode.solar')]);
    expect(ids('tournament', ['tournament'])).toHaveLength(1);
  });

  it('are all of the place without ids, and none for an empty list', () => {
    expect(ids('daily')).toEqual(ids('daily', ['quick', 'daily']));
    expect(ids('daily', [])).toEqual([]);
  });

  it('ignore an id that the place does not have (one of another place included)', () => {
    expect(ids('daily', ['daily', 'nope', 'classic'])).toEqual([t('mode.daily')]);
    expect(ids('daily', ['nope'])).toEqual([]);
  });

  it('leave out what the build\'s entry filter leaves out', () => {
    setEntryFilter((entry) => entry.id !== 'daily');
    expect(ids('daily', ['daily', 'quick'])).toEqual([t('mode.quick')]);
  });

  it('show only while their section is open, like the cards of a whole place', () => {
    const host = new ExtensionHost({ app, extensions: [withSection('a', { items: (a) => launcherCards(a, 'daily', ['daily']) })] });
    const title = titleState(host);
    expect(title.shown(title.cards())).toEqual([]);
    title.choose('a');
    expect(title.shown(title.cards())).toEqual([t('mode.daily')]);
  });
});

describe('the icon of a group on the tab bar', () => {
  const svg = { nodeType: 1 } as unknown as SVGElement;
  const iconOf = (icon: unknown): Node | null | undefined => {
    const host = new ExtensionHost({ app, extensions: [withSection('a', { group: both('Versus'), icon: icon as never })] });
    return host.entries().find((entry) => entry.id === 'ext:a')?.icon?.();
  };

  it('is the element the section gives, asked each time', () => {
    expect(iconOf(() => svg)).toBe(svg);
    expect(iconOf(undefined)).toBeUndefined();
  });

  it('shows none when it throws or returns anything but an element, and names a throw once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const bad of [() => { throw new Error('boom-icon'); }, () => 'svg', () => null, () => ({}), () => 7]) expect(iconOf(bad)).toBeNull();
    expect(error.mock.calls.filter((call) => call.some((arg) => String(arg).includes('boom-icon')))).toHaveLength(1);
    error.mockRestore();
  });

  it('leaves out only the icon when it is not a function, and names it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [withSection('a', { icon: 'svg' as never })] });
    const entry = host.entries().find((e) => e.id === 'ext:a');
    expect(entry).toBeDefined();
    expect(entry).not.toHaveProperty('icon');
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('section.icon');
    error.mockRestore();
  });
});


describe('the strips under the cards of a section', () => {
  const strip = (label: string, extra: Partial<Extract<MenuItem, { kind: 'action' }>> = {}) => card(label, { icon: () => ({}) as never, hint: 'h', ...extra });
  const withStrips = (id: string, section: Partial<NonNullable<Extension['section']>>): Extension => withSection(id, section);
  const strips = (host: ExtensionHost, open: LauncherSection) => {
    const title = titleState(host, open);
    return { title, items: () => sectionStrips(title.sections, () => title.state.open, (section) => title.state.places.get(section)) };
  };

  it('stand in an area of their own for each place, apart from the cards, and are shown with their place', () => {
    const host = new ExtensionHost({ app, extensions: [withStrips('arena', {
      items: undefined,
      places: [
        { id: 'local', title: both('Local'), items: () => [card('m1'), card('m2'), card('m3')], strips: () => [strip('quick')] },
        { id: 'online', title: both('Online'), items: () => [card('o1')], strips: () => [strip('t1'), strip('t2')] },
      ],
    })] });
    const own = strips(host, 'ext:arena');
    expect(own.items().map((item) => [labelOf(item), item.section])).toEqual([
      ['quick', stripArea('ext:arena', 'local')], ['t1', stripArea('ext:arena', 'online')], ['t2', stripArea('ext:arena', 'online')],
    ]);
    expect(own.title.shown(own.title.cards())).toEqual(['m1', 'm2', 'm3']);
    expect(own.title.shown(own.items())).toEqual(['quick']);
    own.title.press('e');
    expect(own.title.shown(own.title.cards())).toEqual(['o1']);
    expect(own.title.shown(own.items())).toEqual(['t1', 't2']);
    // The area of the strips is no area of any cards, whatever the ids of the places are.
    expect(stripArea('ext:arena', 'local')).not.toBe(placeArea('ext:arena', 'strips'));
  });

  it('come from `strips` of a section that has `items`, and are shown while the section is open, a hidden of their own still applying', () => {
    const host = new ExtensionHost({ app, extensions: [withStrips('arena', { strips: () => [strip('one'), strip('two', { hidden: () => true })] })] });
    const own = strips(host, 'local');
    expect(own.title.shown(own.items())).toEqual([]);
    own.title.choose('arena');
    expect(own.title.shown(own.items())).toEqual(['one']);
    expect(own.items().map((item) => item.section)).toEqual([stripArea('ext:arena', ''), stripArea('ext:arena', '')]);
  });

  it('are the game\'s own strips when they come from `launcherCards`', () => {
    const host = new ExtensionHost({ app, extensions: [withStrips('arena', { items: (a) => launcherCards(a, 'modes'), strips: (a) => launcherCards(a, 'daily', ['quick']) })] });
    const own = strips(host, 'ext:arena');
    expect(own.title.shown(own.title.cards())).toEqual(MODES());
    expect(own.title.shown(own.items())).toEqual([t('mode.quick')]);
  });

  it('are none for a section that gives none, and the area is not there', () => {
    const own = strips(new ExtensionHost({ app, extensions: [withStrips('arena', {})] }), 'ext:arena');
    expect(own.items()).toEqual([]);
    const place = own.title.sections[0].panel.places[0];
    expect(place.strips).toBeUndefined();
  });

  it('are left out when `strips` is no function, named once on the console, and the cards stay', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [withStrips('arena', { strips: 'strips' as never })] });
    const own = strips(host, 'ext:arena');
    host.entries();
    expect(own.items()).toEqual([]);
    expect(own.title.shown(own.title.cards())).toEqual(['one', 'two']);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/arena.*section\.strips must be a function/);
  });

  it('are left out of a place whose `strips` is no function, and of a section that has places and `strips` of its own, each named once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const places = [
      { id: 'a', title: both('A'), items: () => [card('a1')], strips: 'no' as never },
      { id: 'b', title: both('B'), items: () => [card('b1')], strips: () => [strip('b-strip')] },
    ];
    const host = new ExtensionHost({ app, extensions: [withStrips('arena', { items: undefined, places, strips: () => [strip('lost')] })] });
    host.entries();
    const own = strips(host, 'ext:arena');
    expect(own.items().map(labelOf)).toEqual(['b-strip']);
    expect(own.title.shown(own.title.cards())).toEqual(['a1']);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/section\.strips is not read.*section\.places\[0\]\.strips must be a function/);
  });

  it('leave their row empty when `strips` throws or returns no list, named once, and the cards stay', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const [name, strips_] of [['throws', () => { throw new Error('boom-strips'); }], ['no list', () => 'x']] as const) {
      const host = new ExtensionHost({ app, extensions: [withStrips(`arena-${name.replace(' ', '')}`, { strips: strips_ as never })] });
      const own = strips(host, `ext:arena-${name.replace(' ', '')}` as LauncherSection);
      expect(own.items()).toEqual([]);
      own.items();
      expect(own.title.shown(own.title.cards())).toEqual(['one', 'two']);
    }
    const named = error.mock.calls.filter((call) => String(call[0]).includes('strips of its section'));
    expect(named).toHaveLength(2);
  });
});

describe('the icon of a page', () => {
  const svg = { nodeType: 1 } as unknown as SVGElement;
  const pageWith = (icon: unknown): Extension => ({ id: 'p', title: both('p'), description: both('x'), page: { hint: both('x'), open: () => undefined as never, group: both('Kit'), icon: icon as never } });
  const iconOf = (icon: unknown): Node | null | undefined => new ExtensionHost({ app, extensions: [pageWith(icon)] }).entries().find((entry) => entry.id === 'p')?.icon?.();

  it('is the element the page gives, asked each time, and none when it gives none', () => {
    expect(iconOf(() => svg)).toBe(svg);
    expect(iconOf(undefined)).toBeUndefined();
  });

  it('shows none when it throws or returns anything but an element, and names a throw once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [pageWith(() => { throw new Error('boom-page-icon'); })] });
    const entry = host.entries().find((e) => e.id === 'p');
    expect(entry?.icon?.()).toBeNull();
    expect(entry?.icon?.()).toBeNull();
    expect(iconOf(() => 'svg')).toBeNull();
    expect(error.mock.calls.filter((call) => call.some((arg) => String(arg).includes('boom-page-icon')))).toHaveLength(1);
  });

  it('leaves out only the icon when it is not a function, named once, and the page stays in the rail', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ExtensionHost({ app, extensions: [pageWith('svg')] });
    const entry = host.entries().find((e) => e.id === 'p');
    host.entries();
    expect(entry).toBeDefined();
    expect(entry?.icon).toBeUndefined();
    expect(entry?.group).toBe('Kit');
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/page\.icon must be a function/);
  });
});
