import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import { setLang } from '../../src/platform/i18n';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { resetEntryFilter } from '../../src/ui/screens/launcher-entries';
import { TITLE_SCREEN_ATTRIBUTES, TITLE_SCREEN_KINDS, TITLE_SCREEN_PARTS, TITLE_SCREEN_PROPERTIES } from '../../src/ui/screens/title-parts';
import { gameTitleScreen } from '../../src/ui/screens/title';
import { resetUtilityPlace, setUtilityPlace } from '../../src/ui/screens/utilities';
import { FakeElement, installFakeDom, removeFakeDom } from '../fake-dom';

vi.mock('../../src/ui/presets/quick-game', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/presets/quick-game')>()), prepareQuickGame: () => undefined }));
vi.mock('../../src/ui/stats/facts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/stats/facts')>()), menuTicker: () => document.createElement('div') }));
vi.mock('../../src/ui/screens/credits', () => ({ creditsBadge: () => document.createElement('div'), coffeeButton: () => document.createElement('div') }));

const both = (text: string) => ({ de: text, en: text });
const card = (label: string, extra: Partial<Extract<MenuItem, { kind: 'action' }>> = {}): MenuItem => ({ kind: 'action', label, run: () => undefined, ...extra });
const labelOf = (item: MenuItem): string => ('label' in item ? String(item.label) : '');
const attrOf = (el: FakeElement, name: string): string | undefined => el.attributes.get(name);

/** Every element of a fake tree, depth first. */
const walk = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap((child) => (typeof child === 'string' ? [] : walk(child)))];
const withPart = (root: FakeElement, part: string): FakeElement[] => walk(root).filter((el) => attrOf(el, 'data-part') === part);

const disposed = vi.fn();
const updated = vi.fn();

const shaped: Extension = {
  id: 'my-ext', title: both('my-ext'), description: both('x'),
  header: {
    order: 10,
    part: () => ({ el: document.createElement('span'), items: [card('Level')], update: updated, dispose: disposed }),
  },
  section: {
    title: both('Arena'),
    size: 'small',
    blocks: [
      { title: { de: 'Modi', en: 'Modes' }, items: () => [card('m1', { hint: 'x', icon: () => document.createElement('i') }), card('m2')] },
      { title: { de: 'Herausforderungen', en: 'Challenges' }, layout: 'strips', items: () => [card('c1')] },
    ],
  },
};

function open(extensions: Extension[]): { screen: Screen; root: FakeElement } {
  const pushed: (() => Screen)[] = [];
  const host = new ExtensionHost({ app: { menu: { push: (screen: () => Screen) => pushed.push(screen) } } as unknown as App, extensions });
  const app = {
    settings: { ...DEFAULT_SETTINGS }, today: () => '2026-12-15', tournamentHint: () => '', extraEntries: host.entries(), headerParts: host.headerParts(),
    menu: { refresh: () => undefined, push: () => undefined, focusSection: () => undefined },
  } as unknown as App;
  const screen = gameTitleScreen(app);
  return { screen, root: screen.build() as unknown as FakeElement };
}

describe('the title screen an extension shapes', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
    disposed.mockClear();
    updated.mockClear();
    Object.defineProperty(FakeElement.prototype, 'isConnected', { get: () => true, configurable: true });
    Object.assign(FakeElement.prototype, { nodeType: 1, contains: () => false, querySelector: () => null, closest: () => null });
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal('getComputedStyle', () => ({ height: '0px' }));
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    (document as unknown as Record<string, unknown>).addEventListener = () => undefined;
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    resetEntryFilter();
    resetUtilityPlace();
    removeFakeDom();
  });

  it('draws a header part in the line of the wordmark, and its rows stand among the rows of the screen', () => {
    const { screen, root } = open([shaped]);
    const [brand] = withPart(root, 'brand');
    const [parts] = withPart(root, 'header-parts');
    const [part] = withPart(root, 'header-part');
    expect(brand.children).toContain(parts);
    expect(parts.children).toContain(part);
    expect(attrOf(part, 'data-entry')).toBe('my-ext');
    // The wordmark stands before the part, and the phone's icons after it.
    const names = brand.children.map((child) => (typeof child === 'string' ? '' : child.className));
    expect(names.findIndex((name) => name.includes('wordmark'))).toBeLessThan(names.findIndex((name) => name.includes('launcher__header-parts')));
    expect(names.findIndex((name) => name.includes('launcher__header-parts'))).toBeLessThan(names.findIndex((name) => name.includes('launcher__stats-mobile')));
    // Its row is a row of the menu, in the area the part stands in: the keys and the controller reach it.
    const row = screen.items.find((item) => labelOf(item) === 'Level');
    expect(row?.section).toBe('header:my-ext');
    expect(withPart(root, 'header-part')[0].children.some((child) => typeof child !== 'string' && attrOf(child, 'data-section') === 'header:my-ext')).toBe(true);
  });

  it('runs a part\'s update with the screen\'s, and its dispose when the screen goes', () => {
    const { screen } = open([shaped]);
    screen.update?.();
    expect(updated).toHaveBeenCalledTimes(1);
    screen.dispose?.();
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('orders the parts by their number, and the same number by the order of the extensions', () => {
    const part = (id: string, order?: number): Extension => ({ id, title: both(id), description: both('x'), header: { ...(order === undefined ? {} : { order }), part: () => ({ el: document.createElement('span') }) } });
    const { root } = open([part('late', 60), part('first'), part('second'), part('early', 5)]);
    expect(withPart(root, 'header-part').map((el) => attrOf(el, 'data-entry'))).toEqual(['early', 'first', 'second', 'late']);
  });

  it('leaves a part out that cannot be built, and keeps the header', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken: Extension = { id: 'broken', title: both('b'), description: both('x'), header: { part: () => { throw new Error('no'); } } };
    const { root } = open([broken, shaped]);
    expect(withPart(root, 'header-part').map((el) => attrOf(el, 'data-entry'))).toEqual(['my-ext']);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('keeps statistics, help and settings in the rail, as the icons of a phone beside the wordmark too', () => {
    const { screen, root } = open([]);
    const rail = screen.items.filter((item) => item.section === 'navigation').map(labelOf);
    expect(rail).toEqual(expect.arrayContaining(['Statistics', 'Flight training', 'Settings']));
    expect(attrOf(withPart(root, 'launcher')[0], 'data-part')).toBe('launcher');
    expect(withPart(root, 'launcher')[0].className).not.toContain('launcher--utility-header');
  });

  it('takes the three utilities out of the rail with setUtilityPlace(\'header\'), and leaves the icons beside the wordmark on every width', () => {
    setUtilityPlace('header');
    const { screen, root } = open([]);
    const rail = screen.items.filter((item) => item.section === 'navigation').map(labelOf);
    expect(rail).toEqual(['Local / Solo', 'Play online']);
    expect(withPart(root, 'launcher')[0].className).toContain('launcher--utility-header');
    for (const section of ['stats-mobile', 'tutorial-mobile', 'settings-mobile']) expect(screen.items.some((item) => item.section === section)).toBe(true);
  });

  it('refuses a place that is neither', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setUtilityPlace('footer' as 'rail');
    expect(open([]).screen.items.filter((item) => item.section === 'navigation').map(labelOf)).toContain('Statistics');
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('draws a section\'s blocks, each with its heading and its cards in an area of its own', () => {
    const { screen, root } = open([shaped]);
    expect(withPart(root, 'block-title').map((el) => el.textContent)).toEqual(['Modes', 'Challenges']);
    const blocks = withPart(root, 'block');
    expect(blocks.map((el) => attrOf(el, 'data-layout'))).toEqual(['cards', 'strips']);
    // The cards of the first block take the focus when the section opens; the second block's are in an area beside it.
    expect(screen.items.filter((item) => item.section?.startsWith('ext:my-ext')).map((item) => [labelOf(item), item.section])).toEqual([
      ['m1', 'ext:my-ext'], ['m2', 'ext:my-ext'], ['c1', 'ext:my-ext#1'],
    ]);
    const [first, second] = blocks;
    expect(withPart(first, 'cards')).toHaveLength(1);
    expect(withPart(second, 'strips')).toHaveLength(1);
    expect(attrOf(withPart(first, 'cards')[0], 'data-section')).toBe('ext:my-ext');
    expect(attrOf(withPart(second, 'strips')[0], 'data-section')).toBe('ext:my-ext#1');
    expect(withPart(root, 'blocks')).toHaveLength(1);
  });

  it('puts the section\'s name and kind on its rail entry, its cards and its tab, and the game\'s own on the rest', () => {
    const { screen } = open([shaped]);
    const rail = screen.items.filter((item): item is Extract<MenuItem, { kind: 'action' }> => item.kind === 'action' && item.section === 'navigation');
    const named = Object.fromEntries(rail.map((item) => [labelOf(item), [item.attrs?.['data-entry'], item.attrs?.['data-kind']]]));
    expect(named).toMatchObject({ 'Local / Solo': ['local', 'half'], 'Play online': ['online', 'half'], Arena: ['my-ext', 'section'], Statistics: ['stats', 'utility'], 'Flight training': ['help', 'utility'], Settings: ['settings', 'utility'] });
    const cards = screen.items.filter((item): item is Extract<MenuItem, { kind: 'action' }> => item.kind === 'action' && !!item.section?.startsWith('ext:my-ext'));
    expect(cards.map((item) => item.attrs)).toEqual(cards.map(() => ({ 'data-entry': 'my-ext', 'data-kind': 'section' })));
    const classic = screen.items.find((item) => item.kind === 'action' && item.section === 'modes');
    expect(classic?.kind === 'action' && classic.attrs).toMatchObject({ 'data-kind': 'half' });
  });

  it('draws an entry small when its extension says so, and keeps its kind', () => {
    const { screen } = open([shaped]);
    const entry = screen.items.find((item) => labelOf(item) === 'Arena');
    expect(entry?.kind === 'action' && entry.className).toContain('launcher__entry--section');
    expect(entry?.kind === 'action' && entry.className).toContain('launcher__entry--small');
    expect(entry?.kind === 'action' && entry.attrs?.['data-size']).toBe('small');
  });

  it('has each name of the contract on the screen or in the stylesheet', () => {
    const { root } = open([shaped]);
    const parts = new Set(walk(root).map((el) => attrOf(el, 'data-part')));
    // `panel` and `room-badge` need a section with a panel and a kept room; the screen's source sets them.
    const titleSource = readFileSync(new URL('../../src/ui/screens/title.ts', import.meta.url), 'utf8');
    for (const name of Object.keys(TITLE_SCREEN_PARTS)) {
      if (name === 'panel' || name === 'room-badge') expect(titleSource, `data-part="${name}"`).toContain(`'data-part': '${name}'`);
      else expect(parts, `data-part="${name}"`).toContain(name);
    }
    const css = readFileSync(new URL('../../src/ui/menu/launcher.css', import.meta.url), 'utf8');
    for (const name of Object.keys(TITLE_SCREEN_PROPERTIES)) expect(css, name).toContain(`var(${name}`);
    const sources = ['src/ui/screens/title.ts', 'src/ui/screens/launcher-entries.ts', 'src/ui/screens/launcher-sections.ts'].map((path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')).join('\n');
    for (const name of TITLE_SCREEN_ATTRIBUTES) expect(sources, name).toContain(name.startsWith('data-') ? name : `'${name}'`);
    expect([...TITLE_SCREEN_KINDS]).toEqual(['half', 'section', 'page', 'utility']);
  });
});
