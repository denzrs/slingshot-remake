import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/platform/i18n';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { entriesOf, EXTENSION_ORDER, launcherItems, resetEntryFilter, setEntryFilter, type LauncherContext, type LauncherSection, type LauncherSlot } from '../../src/ui/screens/launcher-entries';
import { firstCards, railPlace, sectionCards, sectionPanels, sectionToOpen } from '../../src/ui/screens/launcher-sections';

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
  const state = { open: sectionToOpen(remembered, sections) };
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
  return { state, rail, sections, railItem, choose, shown, entries, cards: () => sectionCards(sections, () => state.open) };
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
