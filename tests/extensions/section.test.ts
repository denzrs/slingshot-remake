import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/platform/i18n';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { entriesOf, EXTENSION_ORDER, launcherItems, resetEntryFilter, setEntryFilter, type LauncherContext, type LauncherSection, type LauncherSlot } from '../../src/ui/screens/launcher-entries';
import { launcherCards } from '../../src/ui/screens/launcher-cards';
import { firstCards, homeSection, placeAfter, placeArea, placeStep, placeSwitch, placeToOpen, railPlace, sectionCards, sectionPanels, sectionToOpen } from '../../src/ui/screens/launcher-sections';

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
    expect(entriesOf('navigation', host.entries()).map((entry) => entry.id)).toEqual(['local', 'online', 'ext:both', 'stats', 'both', 'help', 'settings']);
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
