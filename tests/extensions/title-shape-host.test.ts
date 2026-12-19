import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionHost } from '../../src/extensions/host';
import { blockProblems, headerProblems, railTexts, sectionProblems, stripProblems } from '../../src/extensions/sections';
import type { Extension, SectionRow } from '../../src/extensions/types';
import { setLang } from '../../src/platform/i18n';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import type { LauncherContext, LauncherEntry } from '../../src/ui/screens/launcher-entries';

const both = (text: string) => ({ de: text, en: text });
const app = { menu: { push: () => undefined } } as unknown as App;
const context = { app, section: () => 'local', choose: () => undefined, quickGame: () => undefined, quickWaiting: () => false } as unknown as LauncherContext;

const withSection = (section: Partial<NonNullable<Extension['section']>>, extra: Partial<Extension> = {}): Extension => ({ id: 'my-ext', title: both('my-ext'), description: both('x'), section: { title: both('Arena'), ...section } as NonNullable<Extension['section']>, ...extra });
const entryOf = (entries: LauncherEntry[]): LauncherEntry => entries.find((entry) => entry.id === 'ext:my-ext')!;
const cardsOf = (entries: LauncherEntry[]): MenuItem[] => entryOf(entries).panel!.places[0].items();
const blocksOf = (entries: LauncherEntry[]) => entryOf(entries).panel!.places[0].blocks!;
type Action = Extract<MenuItem, { kind: 'action' }>;

describe('the rows of a section whose words follow something', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => vi.restoreAllMocks());

  const rows = (items: SectionRow[]): MenuItem[] => cardsOf(new ExtensionHost({ app, extensions: [withSection({ items: () => items })] }).entries());

  it('reads a label and a badge that are functions now, and hands the menu the functions to read them again', () => {
    let open = 1;
    const [row] = rows([{ kind: 'action', label: () => `Rooms ${open}`, badge: () => `${open} open`, run: () => undefined }]) as Action[];
    expect(row.label).toBe('Rooms 1');
    expect(row.badge).toBe('1 open');
    open = 4;
    expect(row.liveLabel?.()).toBe('Rooms 4');
    expect(row.liveBadge?.()).toBe('4 open');
  });

  it('leaves a text label and badge as they are', () => {
    const [row] = rows([{ kind: 'action', label: 'Rooms', badge: 'new', badgeTone: 'muted', run: () => undefined }]) as Action[];
    expect(row).toMatchObject({ label: 'Rooms', badge: 'new', badgeTone: 'muted' });
    expect(row.liveLabel).toBeUndefined();
    expect(row.liveBadge).toBeUndefined();
  });

  it('drops a tone that is none of the three', () => {
    const [row] = rows([{ kind: 'action', label: 'Rooms', badge: 'new', badgeTone: 'red' as 'muted', run: () => undefined }]) as Action[];
    expect(row.badgeTone).toBeUndefined();
  });

  it('keeps the text a function gave last when it throws later, and names it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail = false;
    const [row] = rows([{ kind: 'action', label: () => { if (fail) throw new Error('no'); return 'Rooms'; }, run: () => undefined }]) as Action[];
    expect(row.label).toBe('Rooms');
    fail = true;
    expect(row.liveLabel?.()).toBe('Rooms');
    expect(row.liveLabel?.()).toBe('Rooms');
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('keeps the text a function gave last when it returns no text', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let value: unknown = 'a';
    const [row] = rows([{ kind: 'action', label: () => value as string, run: () => undefined }]) as Action[];
    value = 3;
    expect(row.liveLabel?.()).toBe('a');
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('gives the rail\'s own badge the same way: read again, empty for none', () => {
    let count: string | null = '2';
    const host = new ExtensionHost({ app, extensions: [withSection({ items: () => [], badge: () => (count ? both(count) : null) })] });
    const row = entryOf(host.entries()).item(context) as Action;
    expect(row.badge).toBe('2');
    count = null;
    expect(row.liveBadge?.()).toBe('');
    count = '5';
    expect(row.liveBadge?.()).toBe('5');
  });
});

describe('the blocks of a section', () => {
  beforeEach(() => setLang('en'));

  it('become the blocks of its one place, with the heading in the language now and the layout of each', () => {
    const entries = new ExtensionHost({ app, extensions: [withSection({ blocks: [
      { title: { de: 'Modi', en: 'Modes' }, items: () => [{ kind: 'action', label: 'a', run: () => undefined }] },
      { layout: 'strips', items: () => [] },
    ] })] }).entries();
    const blocks = blocksOf(entries);
    expect(blocks.map((block) => [block.title, block.layout])).toEqual([['Modes', 'cards'], [undefined, 'strips']]);
    expect(blocks[0].items().map((item) => ('label' in item ? item.label : ''))).toEqual(['a']);
    expect(cardsOf(entries)).toEqual([]);
  });

  it('become the blocks of a place too', () => {
    const entries = new ExtensionHost({ app, extensions: [withSection({ places: [
      { id: 'a', title: both('A'), blocks: [{ items: () => [] }] },
      { id: 'b', title: both('B'), items: () => [] },
    ] })] }).entries();
    const [a, b] = entryOf(entries).panel!.places;
    expect(a.blocks).toHaveLength(1);
    expect(b.blocks).toBeUndefined();
  });

  it('leave a block empty that throws, and name it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const entries = new ExtensionHost({ app, extensions: [withSection({ blocks: [{ items: () => { throw new Error('no'); } }] })] }).entries();
    const [block] = blocksOf(entries);
    expect(block.items()).toEqual([]);
    expect(block.items()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('leave the section out when they are not well formed, or come with items or places', () => {
    const problems = (section: Partial<NonNullable<Extension['section']>>) => sectionProblems(withSection(section));
    expect(problems({ blocks: [{ items: () => [] }] })).toEqual([]);
    expect(problems({ blocks: [{ items: () => [] }], items: () => [] })).toEqual(['section has more than one of items, places and blocks: give one of them']);
    expect(problems({ blocks: [] })).toEqual(['section.blocks needs at least one block']);
    expect(problems({ blocks: [{ title: { de: 'x' } as never, items: () => [] }] })).toEqual(['section.blocks[0].title needs both languages']);
    expect(problems({ blocks: [{ layout: 'wide' as 'cards', items: () => [] }] })).toEqual(["section.blocks[0].layout must be 'cards' or 'strips'"]);
    expect(problems({ blocks: [{ items: 3 as never }] })).toEqual(['section.blocks[0].items must be a function that returns the cards']);
    expect(problems({ places: [{ id: 'a', title: both('A'), items: () => [], blocks: [{ items: () => [] }] }] })).toEqual(['section.places[0] has both items and blocks: give one of them']);
    expect(problems({})).toEqual(['section needs items (a function that returns the cards), places (a list), blocks (a list) or panel (a function that returns a part of its own)']);
  });

  it('say that strips are not read beside blocks', () => {
    expect(stripProblems({ blocks: [], strips: () => [] })).toHaveLength(1);
    expect(stripProblems({ places: [{ blocks: [], strips: () => [] }] })).toHaveLength(1);
    expect(blockProblems(undefined, 'x')).toEqual(['x must be a list']);
  });

  it('take only \'small\' as a size, and say so otherwise', () => {
    expect(railTexts('section', { size: 'small' })).toMatchObject({ small: true, problems: [] });
    expect(railTexts('page', { size: 'big' })).toMatchObject({ problems: ["page.size must be 'small' and was left out"] });
    const entries = new ExtensionHost({ app, extensions: [withSection({ items: () => [], size: 'small' }, { page: { hint: both('h'), size: 'small', open: () => ({ build: () => document.createElement('div'), items: [] }) } })] }).entries();
    expect(entries.map((entry) => [entry.id, entry.small])).toEqual([['my-ext', true], ['ext:my-ext', true]]);
  });
});

describe('the header part of an extension', () => {
  const part = (header: Extension['header']): Extension => ({ id: 'my-ext', title: both('my-ext'), description: both('x'), header });
  const el = { nodeType: 1 } as unknown as HTMLElement;

  it('is checked: a function, and a finite order', () => {
    expect(headerProblems(part({ part: () => ({ el }) }))).toEqual([]);
    expect(headerProblems(part({ part: 3 as never }))).toEqual(['header.part must be a function that returns { el, items?, update?, dispose? }']);
    expect(headerProblems(part({ order: Number.NaN, part: () => ({ el }) }))).toEqual(['header.order must be a finite number']);
    expect(headerProblems({ id: 'x', title: both('x'), description: both('x') })).toEqual([]);
  });

  it('is left out with a message when it has a problem, and built on demand otherwise', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const built = vi.fn(() => ({ el }));
    const host = new ExtensionHost({ app, extensions: [part({ order: Number.NaN, part: built }), { ...part({ order: 7, part: built }), id: 'good' }] });
    const parts = host.headerParts();
    expect(parts.map(({ id, order }) => [id, order])).toEqual([['good', 7]]);
    expect(built).not.toHaveBeenCalled();
    expect(parts[0].build()?.el).toBe(el);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('gives the part\'s rows and guards its hooks', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const items: MenuItem[] = [{ kind: 'action', label: 'a', run: () => undefined }];
    const body = new ExtensionHost({ app, extensions: [part({ part: () => ({ el, items, update: () => { throw new Error('no'); } }) })] }).headerParts()[0].build()!;
    expect(body.items).toBe(items);
    expect(() => body.update?.()).not.toThrow();
    expect(body.dispose).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('stands on a line of its own on a phone unless it asks for the icons, and names a value that is neither once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const phoneOf = (phone?: unknown): string | undefined => new ExtensionHost({ app, extensions: [part({ part: () => ({ el, ...(phone === undefined ? {} : { phone: phone as never }) }) })] }).headerParts()[0].build()?.phone;
    expect(phoneOf()).toBe('line');
    expect(phoneOf('line')).toBe('line');
    expect(phoneOf('icons')).toBe('icons');
    expect(error).not.toHaveBeenCalled();
    const host = new ExtensionHost({ app, extensions: [part({ part: () => ({ el, phone: 'beside' as never }) })] });
    expect(host.headerParts()[0].build()?.phone).toBe('line');
    host.headerParts()[0].build();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('leaves a part with no element out', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body = new ExtensionHost({ app, extensions: [part({ part: () => ({ el: 'x' as never }) })] }).headerParts()[0].build();
    expect(body).toBeNull();
    error.mockRestore();
  });
});
