import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { extensionStore } from '../../src/data/extension-store';
import { setLang } from '../../src/platform/i18n';
import { defineExtension, enabledExtensions, problemsWith } from '../../src/extensions/registry';
import { ExtensionHost } from '../../src/extensions/host';
import { segmentedRow } from '../../src/extensions/settings-rows';
import type { Extension, SettingsRow } from '../../src/extensions/types';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { openSettings } from '../../src/ui/screens/settings';
import { FakeElement } from '../fake-dom';

const both = (text: string) => ({ de: text, en: text });

/** A browser's storage in memory, for the store of an extension. */
function fakeStorage(): Map<string, string> {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  return items;
}

/** The page as far as the settings screen and its sheet touch it: elements that take listeners, and a window that is wide and has a mouse. */
function fakePage(): void {
  vi.stubGlobal('document', {
    createElement: (tag: string) => Object.assign(new FakeElement(tag), { addEventListener() {}, removeEventListener() {}, focus() {}, scrollLeft: 0, scrollWidth: 0, clientWidth: 0, contains: () => false }),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
}

type Show = 'always' | 'end';

/** A counter with a setting for when it is shown: the example of the docs. */
function counterExtension(extra: Partial<Extension> = {}, row: Partial<SettingsRow> = {}): Extension {
  const store = extensionStore<{ show: Show }>('counter', {
    version: 1,
    fallback: () => ({ show: 'always' }),
    check: (value): value is { show: Show } => !!value && typeof value === 'object' && ['always', 'end'].includes((value as { show: string }).show),
  });
  return defineExtension({
    id: 'counter', title: both('Counter'), description: both('A counter'),
    settingsRows: [{
      id: 'show', group: 'display',
      item: () => segmentedRow({
        store,
        label: { de: 'Zähler im Spiel zeigen', en: 'Show counter in the game' },
        options: [{ value: 'always', label: { de: 'Immer', en: 'Always' } }, { value: 'end', label: { de: 'Nur am Ende', en: 'At the end only' } }],
        read: (stored) => stored.show,
        write: (stored, show: Show) => ({ ...stored, show }),
      }),
      ...row,
    }],
    ...extra,
  });
}

/** The settings page of a game that has these extensions on, as the screen the menu would build: its rows in the order the arrow keys visit them. */
function settingsPage(extensions: Extension[]): { screen: () => Screen; rows: () => MenuItem[] } {
  const host = new ExtensionHost({ app: {} as App, extensions });
  host.start();
  let factory: (() => Screen) | null = null;
  const app = {
    settings: { ...DEFAULT_SETTINGS }, settingsChanged: () => undefined, online: false, isFullscreen: () => false, toggleFullscreen: () => undefined,
    menu: { push: (make: () => Screen) => { factory = make; }, back: () => undefined, rebuild: () => undefined, refresh: () => undefined },
    extraSettingsRows: host.settingsRows(),
  } as unknown as App;
  openSettings(app);
  const screen = () => factory!();
  return { screen, rows: () => screen().items };
}

const labelsOf = (items: MenuItem[], section: string): string[] => items.filter((item) => item.section === section).map((item) => ('label' in item ? item.label : ''));

beforeEach(() => {
  fakeStorage();
  fakePage();
  setLang('en');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLang('de');
});

describe('a settings row of an extension', () => {
  it('stands at the end of its group, among the page\'s own rows, with the group\'s section', () => {
    const { rows } = settingsPage([counterExtension()]);
    const items = rows();
    const display = labelsOf(items, 'prefs-display');
    expect(display.at(-1)).toBe('Show counter in the game');
    expect(display.length).toBeGreaterThan(5);
    // Behind the last row of the group and before the first of the next one, so the arrow keys visit it where it is drawn.
    const at = items.findIndex((item) => 'label' in item && item.label === 'Show counter in the game');
    expect(items[at - 1].section).toBe('prefs-display');
    expect(items[at + 1].section).toBe('prefs-language');
    // The page's two buttons stay last.
    expect(items.slice(-2).map((item) => item.section)).toEqual(['actions', 'actions']);
  });

  it('is a real row: in the keyboard order, not hidden, and changes the extension\'s own value', () => {
    const { rows } = settingsPage([counterExtension()]);
    const row = rows().find((item) => 'label' in item && item.label === 'Show counter in the game');
    if (row?.kind !== 'segmented') throw new Error('expected a segmented row');
    expect(row.hidden?.() ?? false).toBe(false);
    expect(row.options.map((option) => option.label)).toEqual(['Always', 'At the end only']);
    expect(row.get()).toBe('always');
    // What a press of the right arrow does to a segmented row: it sets the next value.
    row.set(row.options[1].value);
    expect(row.get()).toBe('end');
    row.set('not an option');
    expect(row.get()).toBe('end');
  });

  it('keeps its value in the extension\'s own store and nowhere else', () => {
    const items = fakeStorage();
    const { rows } = settingsPage([counterExtension()]);
    const row = rows().find((item) => 'label' in item && item.label === 'Show counter in the game');
    if (row?.kind !== 'segmented') throw new Error('expected a segmented row');
    row.set('end');
    expect([...items.keys()]).toEqual(['slingshot.ext.counter']);
    expect(JSON.parse(items.get('slingshot.ext.counter')!)).toEqual({ v: 1, data: { show: 'end' } });
  });

  it('follows the language and the value when the page is built again', () => {
    const { screen } = settingsPage([counterExtension()]);
    const labelOf = () => screen().items.map((item) => ('label' in item ? item.label : '')).filter((label) => label.includes('Zähler') || label.includes('counter'));
    expect(labelOf()).toEqual(['Show counter in the game']);
    setLang('de');
    expect(labelOf()).toEqual(['Zähler im Spiel zeigen']);
  });

  it('goes after the rows of an extension that was added earlier in the same group, and into any group the page has', () => {
    const second = defineExtension({
      id: 'second', title: both('Second'), description: both('Second'),
      settingsRows: [
        { id: 'a', group: 'display', item: () => ({ kind: 'toggle', label: 'Second display', get: () => true, set: () => undefined }) },
        { id: 'b', group: 'access', item: () => ({ kind: 'toggle', label: 'Second access', get: () => true, set: () => undefined }) },
        { id: 'c', group: 'language', item: () => ({ kind: 'toggle', label: 'Second language', get: () => true, set: () => undefined }) },
        { id: 'd', group: 'device', item: () => ({ kind: 'toggle', label: 'Second device', get: () => true, set: () => undefined }) },
        { id: 'e', group: 'online', item: () => ({ kind: 'toggle', label: 'Second online', get: () => true, set: () => undefined }) },
      ],
    });
    const items = settingsPage([counterExtension(), second]).rows();
    expect(labelsOf(items, 'prefs-display').slice(-2)).toEqual(['Show counter in the game', 'Second display']);
    for (const group of ['access', 'language', 'device', 'online']) expect(labelsOf(items, `prefs-${group}`).at(-1)).toBe(`Second ${group}`);
  });

  it('is left out of the touch group on a device with a mouse, and shown on one with a finger', () => {
    const touchRow = defineExtension({
      id: 'finger', title: both('Finger'), description: both('Finger'),
      settingsRows: [{ id: 'size', group: 'touch', item: () => ({ kind: 'toggle', label: 'Big targets', get: () => false, set: () => undefined }) }],
    });
    expect(settingsPage([touchRow]).rows().some((item) => 'label' in item && item.label === 'Big targets')).toBe(false);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('coarse'), addEventListener() {}, removeEventListener() {} }));
    const items = settingsPage([touchRow]).rows();
    expect(labelsOf(items, 'prefs-touch').at(-1)).toBe('Big targets');
  });
});

describe('a settings row that is wrong', () => {
  const ok: SettingsRow = { id: 'fine', group: 'display', item: () => ({ kind: 'toggle', label: 'Fine', get: () => true, set: () => undefined }) };

  it('drops itself with a message and leaves the other rows and the extension alone', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension = defineExtension({
      id: 'mixed', title: both('Mixed'), description: both('Mixed'),
      settingsRows: [
        ok,
        { ...ok, id: 'fine' },
        { ...ok, id: '' },
        { ...ok, id: 'Not Valid' },
        { ...ok, id: 'nowhere', group: 'sound' as never },
        { ...ok, id: 'empty', item: undefined as never },
      ],
    });
    expect(problemsWith(extension)).toEqual([]);
    expect(enabledExtensions([extension])).toEqual([extension]);
    const items = settingsPage([extension]).rows();
    expect(labelsOf(items, 'prefs-display').filter((label) => label === 'Fine')).toHaveLength(1);
    const said = error.mock.calls.map((call) => String(call[0]));
    expect(said).toHaveLength(5);
    expect(said.every((line) => line.startsWith('Extension mixed: a settings row was left out'))).toBe(true);
    expect(said.join('\n')).toContain('there twice');
    expect(said.join('\n')).toContain('group is display, language, device, online, access, touch');
  });

  it('is left off the page when building it throws, named once however often the page is built', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension = defineExtension({
      id: 'brittle', title: both('Brittle'), description: both('Brittle'),
      settingsRows: [{ id: 'broken', group: 'display', item: () => { throw new Error('no value yet'); } }, ok, { id: 'empty', group: 'display', item: () => undefined as never }],
    });
    const { screen } = settingsPage([extension]);
    for (let i = 0; i < 3; i++) expect(labelsOf(screen().items, 'prefs-display').at(-1)).toBe('Fine');
    const said = error.mock.calls.map((call) => String(call[0]));
    expect(said.filter((line) => line.includes('the settings row broken was left out'))).toHaveLength(1);
    expect(said.filter((line) => line.includes('the settings row empty was left out'))).toHaveLength(1);
  });

  it('is refused as a whole when the field is not a list, and counts as something the extension does when it is the only thing', () => {
    expect(problemsWith({ ...counterExtension(), settingsRows: 'show' as never })).toEqual(['settingsRows is not a list']);
    expect(problemsWith(defineExtension({ id: 'empty', title: both('E'), description: both('E'), settingsRows: [] }))).toHaveLength(1);
    expect(problemsWith(counterExtension())).toEqual([]);
  });
});

describe('the segmented row helper', () => {
  it('shows the first option for a stored value that is none of them, and never writes one', () => {
    const items = fakeStorage();
    const store = extensionStore<{ show: string }>('odd', { version: 1, fallback: () => ({ show: 'gone' }), check: (value): value is { show: string } => !!value });
    const row = segmentedRow({
      store, label: both('Odd'),
      options: [{ value: 'a', label: both('A') }, { value: 'b', label: both('B') }],
      read: (stored) => stored.show, write: (_stored, show: string) => ({ show }),
    });
    if (row.kind !== 'segmented') throw new Error('expected a segmented row');
    expect(row.get()).toBe('a');
    row.set('c');
    expect(items.size).toBe(0);
  });
});
