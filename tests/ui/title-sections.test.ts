import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import { setLang, t } from '../../src/platform/i18n';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { resetEntryFilter, setEntryFilter } from '../../src/ui/screens/launcher-entries';
import { gameTitleScreen } from '../../src/ui/screens/title';
import { bindOnlineRoom, resetOnlineRoom, setKeepRoomInMenu } from '../../src/ui/lobby/keep-room';
import type { MultiplayerSession } from '../../src/net/multiplayer';
import { FakeElement, installFakeDom, removeFakeDom } from '../fake-dom';

vi.mock('../../src/ui/presets/quick-game', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/presets/quick-game')>()), prepareQuickGame: () => undefined }));

// The ticker in the head of the screen runs on timers and a `dataset`, which the fake document does not have, and is no part of what is tested here.
vi.mock('../../src/ui/stats/facts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/stats/facts')>()), menuTicker: () => document.createElement('div') }));

vi.mock('../../src/ui/screens/credits', () => ({ creditsBadge: () => document.createElement('div'), coffeeButton: () => document.createElement('div') }));

const both = (text: string) => ({ de: text, en: text });
const card = (label: string): MenuItem => ({ kind: 'action', label, run: () => undefined });
const labelOf = (item: MenuItem): string => ('label' in item ? String(item.label) : '');

const arena: Extension = {
  id: 'my-ext', title: both('my-ext'), description: both('x'),
  section: {
    title: both('Arena'),
    places: [
      { id: 'local', title: { de: 'Lokal', en: 'Local' }, items: () => [card('a1'), card('a2')] },
      { id: 'online', title: { de: 'Online', en: 'Online' }, items: () => [card('b1')] },
    ],
  },
};

type Listener = (event: unknown) => void;
let keys: Listener[] = [];

/** The real title screen on a fake document: the screen the menu is given, and what a key pressed on it does. */
function open(extensions: Extension[]): { screen: Screen; press: (key: string) => void; shown: () => string[]; selected: () => string[]; focused: { section: string; options?: FocusOptions }[]; pushed: (() => Screen)[] } {
  const focused: { section: string; options?: FocusOptions }[] = [];
  const pushed: (() => Screen)[] = [];
  const app = {
    settings: { ...DEFAULT_SETTINGS }, today: () => '2026-12-15', tournamentHint: () => '', extraEntries: new ExtensionHost({ app: { menu: { push: (screen: () => Screen) => { pushed.push(screen); } } } as unknown as App, extensions }).entries(),
    menu: { refresh: () => undefined, push: (screen: () => Screen) => { pushed.push(screen); }, focusSection: (section: string, options?: FocusOptions) => { focused.push({ section, options }); } },
  } as unknown as App;
  const screen = gameTitleScreen(app);
  return {
    screen,
    focused,
    pushed,
    // The listener is the one the screen put on the document.
    press: (key) => { for (const listener of keys) listener({ key, altKey: false, ctrlKey: false, metaKey: false, target: Object.assign(new (globalThis as unknown as { Element: new () => object }).Element(), { closest: () => null }), preventDefault: () => undefined, stopPropagation: () => undefined }); },
    shown: () => screen.items.filter((item) => !item.hidden?.() && item.section !== 'navigation' && item.section !== 'language' && item.section !== 'places' && !String(item.section).endsWith('mobile')).map(labelOf),
    selected: () => screen.items.filter((item) => item.section === 'navigation' && item.kind === 'action' && item.selected?.()).map(labelOf),
  };
}

describe('the title screen with a section of two places', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
    keys = [];
    // What the fake document lacks and the title screen's key listener reads: the page is on screen, and an element is an `Element`.
    Object.defineProperty(FakeElement.prototype, 'isConnected', { get: () => true, configurable: true });
    Object.assign(FakeElement.prototype, {
      contains(this: FakeElement, node: unknown): boolean { return node === this || this.children.some((child) => typeof child !== 'string' && (child as unknown as { contains(n: unknown): boolean }).contains(node)); },
      querySelector: () => null,
      closest: () => null,
    });
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    (document as unknown as Record<string, unknown>).addEventListener = (type: string, listener: Listener) => { if (type === 'keydown') keys.push(listener); };
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    resetEntryFilter();
    removeFakeDom();
  });

  it('opens on the section, with its rail entry selected, when the build took both halves out, and Escape stays there', () => {
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    const title = open([arena]);
    expect(title.selected()).toEqual(['Arena']);
    expect(title.shown()).toEqual(['a1', 'a2']);
    expect(title.screen.focusItem).toBe(title.screen.items.findIndex((item) => item.section === 'ext:my-ext/local'));
    expect(title.screen.onEscape?.()).toBeUndefined();
    expect(title.selected()).toEqual(['Arena']);
  });

  it('has no room badge by default, and a header place for it that stays empty', () => {
    const title = open([]);
    expect(title.screen.items.some((item) => item.section === 'room')).toBe(false);
  });

  it('puts the room a build keeps in the header, with the buttons of the header in the focus order, and leaves it out for a tournament\'s room', () => {
    const room = (tournament: boolean) => ({ id: 'abc', name: 'Ada\'s room', gameMode: 'classic', players: [], maxPlayers: 4, status: 'waiting', symbol: 'planet', color: 'teal', tournament });
    const fake = (tournament: boolean) => ({ room: room(tournament), you: { playerId: 0, host: true }, subscribe: () => () => undefined }) as unknown as MultiplayerSession;
    setKeepRoomInMenu(true);
    bindOnlineRoom(fake(false));
    const title = open([]);
    const sections = title.screen.items.map((item) => item.section);
    expect(labelOf(title.screen.items[sections.indexOf('room')])).toBe('In a room · Ada\'s room');
    expect(sections.indexOf('room')).toBeGreaterThan(sections.indexOf('settings-mobile'));
    // On a wide window it is an entry of the rail, first of the small ones, with the room's name under it.
    const rail = title.screen.items.filter((item) => item.section === 'navigation').map((item) => ('className' in item ? String(item.className) : ''));
    const entry = title.screen.items.find((item) => item.kind === 'action' && String(item.className).includes('launcher__room-nav'));
    expect(entry).toMatchObject({ label: 'In a room', hint: 'Ada\'s room' });
    expect(rail.findIndex((name) => name.includes('launcher__room-nav'))).toBe(rail.findIndex((name) => name.includes('launcher__entry--utility')));
    expect((title.screen.build() as unknown as FakeElement).all('launcher__room')).toHaveLength(1);
    bindOnlineRoom(fake(true));
    const without = open([]).screen.items;
    expect(without.some((item) => item.section === 'room')).toBe(false);
    expect(without.find((item) => item.kind === 'action' && String(item.className).includes('launcher__room-nav'))?.hidden?.()).toBe(true);
    resetOnlineRoom();
  });

  it('shows the switch with one button for each place, the first selected', () => {
    const title = open([arena]);
    const choose = title.screen.items.find((item) => labelOf(item) === 'Arena');
    if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
    choose.run();
    const tabs = title.screen.items.filter((item) => item.section === 'places');
    expect(tabs.map(labelOf)).toEqual(['Local', 'Online']);
    expect(tabs.map((tab) => tab.kind === 'action' && tab.selected?.())).toEqual([true, false]);
    expect(title.shown()).toEqual(['a1', 'a2']);
  });

  it('moves between the places with Q and E, goes round at the ends, and brings the cards of the other place', () => {
    const title = open([arena]);
    const choose = title.screen.items.find((item) => labelOf(item) === 'Arena');
    if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
    choose.run();
    title.press('e');
    expect(title.shown()).toEqual(['b1']);
    title.press('e');
    expect(title.shown()).toEqual(['a1', 'a2']);
    title.press('q');
    expect(title.shown()).toEqual(['b1']);
    // The arrows only move between places while the focus is on the switch (a card's arrows go to its neighbour).
    title.press('ArrowLeft');
    expect(title.shown()).toEqual(['b1']);
  });

  it('remembers the place of the section for the next time the title screen is built, and goes to the first when the place is gone', () => {
    const first = open([arena]);
    const choose = first.screen.items.find((item) => labelOf(item) === 'Arena');
    if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
    choose.run();
    // The place is kept in the page, as the section is: whatever an earlier visit left is where this one starts.
    const before = first.shown();
    first.press('e');
    const left = first.shown();
    expect(left).not.toEqual(before);
    keys = [];
    const again = open([arena]);
    expect(again.selected()).toEqual(['Arena']);
    expect(again.shown()).toEqual(left);
    // An extension that has dropped that place the next time: the section shows its first.
    keys = [];
    const first_place = arena.section!.places![0];
    expect(open([{ ...arena, section: { ...arena.section!, places: [{ ...first_place, id: 'only' }] } }]).shown()).toEqual(['a1', 'a2']);
  });

  it('opens on "Local" as it always did while the halves stand in the rail, and Escape on the cards of a section goes back to it', () => {
    const plain = open([]);
    expect(plain.selected()).toEqual([t('launcher.local')]);
    expect(plain.shown()).toEqual([t('mode.classic'), t('mode.horizon'), t('mode.solar'), t('mode.quick'), t('mode.daily')]);
    keys = [];
    const title = open([arena]);
    const choose = title.screen.items.find((item) => labelOf(item) === 'Arena');
    if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
    choose.run();
    expect(title.selected()).toEqual(['Arena']);
    title.screen.onEscape?.();
    expect(title.selected()).toEqual([t('launcher.local')]);
  });

  describe('the strips under the cards of a place', () => {
    const strip = (label: string): MenuItem => ({ kind: 'action', label, hint: 'h', icon: () => document.createElement('span') as never, run: () => undefined });
    const arcade = (extra: Partial<NonNullable<NonNullable<Extension['section']>['places']>[number]> = {}, section: Record<string, unknown> = {}): Extension => ({
      id: 'strip-ext', title: both('strip-ext'), description: both('x'),
      section: {
        title: both('Arena'),
        places: [
          { id: 'local', title: { de: 'Lokal', en: 'Local' }, items: () => [card('m1'), card('m2'), card('m3')], strips: () => [strip('quick')], ...extra },
          { id: 'online', title: { de: 'Online', en: 'Online' }, items: () => [card('o1'), card('o2'), card('o3')], strips: () => [strip('tournament')] },
        ],
        ...section,
      },
    });
    const inArea = (title: ReturnType<typeof open>, area: string): string[] => title.screen.items.filter((item) => item.section === area && !item.hidden?.()).map(labelOf);
    const all = (node: FakeElement | string, className: string): FakeElement[] =>
      typeof node === 'string' ? [] : [...(node.classList.contains(className) ? [node] : []), ...node.children.flatMap((child) => all(child, className))];
    const start = (extension: Extension) => {
      vi.stubGlobal('getComputedStyle', () => ({ height: '0' }));
      const title = open([extension]);
      title.screen.onEscape?.();
      const root = title.screen.build() as unknown as FakeElement;
      title.screen.update?.();
      const choose = title.screen.items.find((item) => labelOf(item) === 'Arena');
      if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
      choose.run();
      // The place the last visit left on is remembered: come in on the first.
      if (inArea(title, 'ext:strip-ext/online').length) title.press('e');
      return { title, root };
    };

    it('shows a row of three cards and one strip under it, and switching the place switches the strips', () => {
      const { title } = start(arcade());
      expect(inArea(title, 'ext:strip-ext/local')).toEqual(['m1', 'm2', 'm3']);
      expect(inArea(title, 'strips:ext:strip-ext/local')).toEqual(['quick']);
      expect(inArea(title, 'strips:ext:strip-ext/online')).toEqual([]);
      title.press('e');
      expect(inArea(title, 'ext:strip-ext/online')).toEqual(['o1', 'o2', 'o3']);
      expect(inArea(title, 'strips:ext:strip-ext/online')).toEqual(['tournament']);
      expect(inArea(title, 'strips:ext:strip-ext/local')).toEqual([]);
      // The strips are none of the cards: three stay a row of three, a third each.
      expect(title.shown().filter((label) => label !== 'tournament')).toEqual(['o1', 'o2', 'o3']);
    });

    it('has a row for the strips of each place right under its cards, drawn as the game draws its own, and shows it with its place', () => {
      const { title, root } = start(arcade());
      const wraps = all(root, 'launcher__strips');
      expect(wraps.map((wrap) => wrap.attributes.get('data-section'))).toEqual(['strips:ext:strip-ext/local', 'strips:ext:strip-ext/online']);
      expect(wraps.every((wrap) => wrap.classList.contains('launcher__daily'))).toBe(true);
      const [content] = all(root, 'launcher__content');
      const areas = content.children.filter((child): child is FakeElement => typeof child !== 'string').map((child) => child.attributes.get('data-section'));
      expect(areas.slice(areas.indexOf('ext:strip-ext/local'), areas.indexOf('ext:strip-ext/local') + 2)).toEqual(['ext:strip-ext/local', 'strips:ext:strip-ext/local']);
      // The menu puts the rows in; a row with a strip in it is shown while its place is open, and one without is not.
      for (const wrap of wraps) wrap.append(new FakeElement('button'));
      title.screen.update?.();
      expect(wraps.map((wrap) => wrap.hidden)).toEqual([false, true]);
      title.press('e');
      title.screen.update?.();
      expect(wraps.map((wrap) => wrap.hidden)).toEqual([true, false]);
      expect(wraps[0].children).toHaveLength(1);
      expect(wraps[0].children.map((child) => (typeof child === 'string' ? child : child.style['--span']))).toEqual(['6']);
    });

    it('lets each strip take half the width when there are two, and keeps the strips a row of their own for a place without cards beside them', () => {
      const { title, root } = start(arcade({ strips: () => [strip('a'), strip('b')] }));
      const [wrap] = all(root, 'launcher__strips');
      wrap.append(new FakeElement('button'), new FakeElement('button'));
      title.screen.update?.();
      expect(wrap.children.map((child) => (typeof child === 'string' ? child : child.style['--span']))).toEqual(['3', '3']);
    });

    it('has no row of strips for a place that gives none, and leaves the game\'s own halves as they were', () => {
      const { title, root } = start(arcade({ strips: undefined }));
      expect(inArea(title, 'strips:ext:strip-ext/local')).toEqual([]);
      const [local] = all(root, 'launcher__strips');
      expect(local.hidden).toBe(true);
      const halves = ['launcher__daily', 'launcher__tournament'].flatMap((name) => all(root, name)).filter((wrap) => !wrap.classList.contains('launcher__strips'));
      expect(halves.map((wrap) => wrap.attributes.get('data-section'))).toEqual(['daily', 'tournament']);
    });

    it('names a strips that is no function once on the console, leaves the strips out and keeps the cards', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { title } = start(arcade({ strips: 'no' as never }));
      expect(inArea(title, 'ext:strip-ext/local')).toEqual(['m1', 'm2', 'm3']);
      expect(inArea(title, 'strips:ext:strip-ext/local')).toEqual([]);
      title.press('e');
      expect(inArea(title, 'strips:ext:strip-ext/online')).toEqual(['tournament']);
      expect(error.mock.calls.filter((call) => String(call[0]).includes('strips must be a function'))).toHaveLength(1);
      error.mockRestore();
    });

    it('names a strips that throws once, leaves its row empty and keeps the cards', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { title } = start(arcade({ strips: () => { throw new Error('boom-strips'); } }));
      expect(inArea(title, 'ext:strip-ext/local')).toEqual(['m1', 'm2', 'm3']);
      expect(inArea(title, 'strips:ext:strip-ext/local')).toEqual([]);
      expect(error.mock.calls.filter((call) => String(call[0]).includes('strips of its place'))).toHaveLength(1);
      error.mockRestore();
    });
  });

  describe('the head of the content area', () => {
    const described: Extension = {
      ...arena,
      section: { ...arena.section!, group: { de: 'Gegeneinander', en: 'Versus' }, description: { de: 'Wer zuletzt fliegt, gewinnt.', en: 'The last ship flying wins.' } },
    };
    /** Every element of a tree with this class. */
    const all = (node: FakeElement | string, className: string): FakeElement[] =>
      typeof node === 'string' ? [] : [...(node.classList.contains(className) ? [node] : []), ...node.children.flatMap((child) => all(child, className))];
    /** What the head shows now: the path line, the title and the description, each as text, or null while it is out of sight. */
    const head = (root: FakeElement) => {
      const text = (className: string): string | null => {
        const [el] = all(root, className);
        return el && !el.hidden ? el.children.filter((child) => typeof child === 'string').join('') : null;
      };
      const [title] = all(root, 'launcher__section-line').flatMap((line) => line.children.filter((child): child is FakeElement => typeof child !== 'string' && child.tagName === 'H2'));
      return { path: text('launcher__section-path'), title: title.children.join(''), description: text('launcher__section-description') };
    };
    const build = (extension: Extension) => {
      vi.stubGlobal('getComputedStyle', () => ({ height: '0' }));
      const title = open([extension]);
      const root = title.screen.build() as unknown as FakeElement;
      title.screen.update?.();
      const choose = title.screen.items.find((item) => labelOf(item) === 'Arena');
      if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
      return { title, root, choose: () => { choose.run(); title.screen.update?.(); }, press: (key: string) => { title.press(key); title.screen.update?.(); } };
    };

    it('shows the group, then the open place, over the title, and the description under it, following the place', () => {
      const own = build(described);
      own.choose();
      expect(head(own.root)).toEqual({ path: 'Versus / Local', title: 'Arena', description: 'The last ship flying wins.' });
      own.press('e');
      expect(head(own.root)).toEqual({ path: 'Versus / Online', title: 'Arena', description: 'The last ship flying wins.' });
      own.press('q');
      expect(head(own.root).path).toBe('Versus / Local');
    });

    it('shows the group alone for a section of one place, the place alone without a group, and neither for the halves', () => {
      const single = build({ ...described, section: { ...described.section!, places: undefined, items: () => [card('a1')] } });
      single.choose();
      expect(head(single.root)).toEqual({ path: 'Versus', title: 'Arena', description: 'The last ship flying wins.' });
      keys = [];
      const noGroup = build({ ...arena, section: { ...arena.section!, description: described.section!.description } });
      noGroup.choose();
      expect(head(noGroup.root).path).toBe('Local');
      expect(head(noGroup.root).description).toBe('The last ship flying wins.');
      keys = [];
      const bare = build(arena);
      // The title screen remembers the section the last visit left on; Escape goes back to "Local".
      bare.title.screen.onEscape?.();
      bare.title.screen.update?.();
      expect(head(bare.root)).toEqual({ path: null, title: t('launcher.choose'), description: null });
      bare.choose();
      expect(head(bare.root)).toEqual({ path: 'Local', title: 'Arena', description: null });
    });

    it('reads the texts in the language of the page', () => {
      setLang('de');
      const own = build(described);
      own.choose();
      expect(head(own.root)).toEqual({ path: 'Gegeneinander / Lokal', title: 'Arena', description: 'Wer zuletzt fliegt, gewinnt.' });
    });
  });
});

describe('the cards and the rail of the title screen', () => {
  const section = (id: string, group: string | null, count: number): Extension => ({
    id, title: both(id), description: both('x'),
    section: { title: both(id), ...(group ? { group: both(group) } : {}), items: () => Array.from({ length: count }, (_, i) => card(`${id}-${i}`)) },
  });
  /** Every element of a tree with this class. */
  const all = (node: FakeElement | string, className: string): FakeElement[] =>
    typeof node === 'string' ? [] : [...(node.classList.contains(className) ? [node] : []), ...node.children.flatMap((child) => all(child, className))];
  /** The area with this `data-section` of the built screen, filled with `count` cards as the menu does, and laid out. */
  const laidOut = (extensions: Extension[], area: string, count: number): FakeElement => {
    vi.stubGlobal('getComputedStyle', () => ({ height: '0' }));
    const title = open(extensions);
    const root = title.screen.build() as unknown as FakeElement;
    const wrap = all(root, 'launcher__modes').find((el) => el.attributes.get('data-section') === area);
    if (!wrap) throw new Error(`no area ${area}`);
    wrap.children = Array.from({ length: count }, () => Object.assign(new FakeElement('button'), { className: 'item item--card' }));
    title.screen.update?.();
    return wrap;
  };
  const spans = (wrap: FakeElement): string[] => wrap.children.map((child) => (child as FakeElement).style['--span']);
  const wide = (wrap: FakeElement): boolean[] => wrap.children.map((child) => (child as FakeElement).classList.contains('item--wide'));

  beforeEach(() => {
    installFakeDom();
    setLang('en');
    keys = [];
    Object.assign(FakeElement.prototype, { contains: () => false, querySelector: () => null, closest: () => null });
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    (document as unknown as Record<string, unknown>).addEventListener = () => undefined;
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    resetEntryFilter();
    removeFakeDom();
  });

  it('lay one card of a section down and give it half the row', () => {
    const wrap = laidOut([section('a', null, 1)], 'ext:a', 1);
    expect(spans(wrap)).toEqual(['3']);
    expect(wide(wrap)).toEqual([true]);
  });

  it('lay two cards of a section down, half the row each', () => {
    const wrap = laidOut([section('a', null, 2)], 'ext:a', 2);
    expect(spans(wrap)).toEqual(['3', '3']);
    expect(wide(wrap)).toEqual([true, true]);
  });

  it('keep three cards of a section as the game has them, a third each and upright', () => {
    const wrap = laidOut([section('a', null, 3)], 'ext:a', 3);
    expect(spans(wrap)).toEqual(['2', '2', '2']);
    expect(wide(wrap)).toEqual([false, false, false]);
  });

  it('leave the cards of the game’s own halves at a third of the row, upright, however few', () => {
    const two = laidOut([], 'modes', 2);
    expect(spans(two)).toEqual(['2', '2']);
    expect(wide(two)).toEqual([false, false]);
    const one = laidOut([], 'modes', 1);
    expect(spans(one)).toEqual(['2']);
    expect(wide(one)).toEqual([false]);
  });

  it('focus the cards of the chosen section without scrolling the screen', () => {
    const title = open([section('a', 'Versus', 2), section('b', 'Versus', 1)]);
    const choose = title.screen.items.find((item) => labelOf(item) === 'b');
    if (choose?.kind !== 'action') throw new Error('the rail entry was expected');
    choose.run();
    expect(title.focused).toEqual([{ section: 'ext:b', options: { preventScroll: true } }]);
  });

  it('set the rail small when it has groups or more than four entries, and as it always was otherwise', () => {
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    const compact = (extensions: Extension[]): boolean => all(open(extensions).screen.build() as unknown as FakeElement, 'launcher--compact').length > 0;
    expect(compact([section('a', 'Versus', 1), section('b', 'Versus', 1)])).toBe(true);
    expect(compact([section('a', null, 1), section('b', null, 1), section('c', null, 1), section('d', null, 1), section('e', null, 1)])).toBe(true);
    expect(compact([section('a', null, 1), section('b', null, 1), section('c', null, 1), section('d', null, 1)])).toBe(false);
    resetEntryFilter();
    expect(compact([])).toBe(false);
    expect(compact([section('a', null, 1)])).toBe(false);
  });
});

describe('the title screen of a phone when the rail has groups', () => {
  const section = (id: string, group: string | null): Extension => ({
    id, title: both(id), description: both('x'),
    section: { title: both(id), ...(group ? { group: both(group) } : {}), items: () => [card(`${id}-card`)] },
  });
  const five = [section('a', 'Versus'), section('b', 'Versus'), section('c', 'Solo'), section('d', 'Kit'), section('e', 'Kit')];
  const isPhone = (phone: boolean) => vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined, matchMedia: () => ({ matches: phone }) });
  /** The entries of the rail in sight, the utilities (statistics, help, settings: always there) left out. */
  const rail = (title: ReturnType<typeof open>, phone: boolean): string[] => {
    isPhone(phone);
    const utilities = [t('stats.title'), t('common.help'), t('common.settings')];
    return title.screen.items.filter((item) => item.section === 'navigation' && !item.hidden?.()).map(labelOf).filter((label) => !utilities.includes(label));
  };
  const tabs = (title: ReturnType<typeof open>) => title.screen.items.filter((item) => item.section === 'tabs');
  const press = (item: MenuItem): void => { if (item.kind !== 'action') throw new Error('an action was expected'); item.run(); };

  beforeEach(() => {
    installFakeDom();
    setLang('en');
    keys = [];
    Object.assign(FakeElement.prototype, { contains: () => false, querySelector: () => null, closest: () => null });
    vi.stubGlobal('Element', class {});
    setEntryFilter((entry) => entry.id !== 'local' && entry.id !== 'online');
    (document as unknown as Record<string, unknown>).addEventListener = () => undefined;
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    resetEntryFilter();
    removeFakeDom();
  });

  it('has one tab for each group, first among the rows, and only the entries of the open group in the row at the top', () => {
    isPhone(true);
    const title = open(five);
    expect(tabs(title).map(labelOf)).toEqual(['Versus', 'Solo', 'Kit']);
    expect(title.screen.items.findIndex((item) => item.section === 'tabs')).toBe(0);
    expect(tabs(title).every((tab) => !tab.hidden?.())).toBe(true);
    expect(rail(title, true)).toEqual(['a', 'b']);
    expect(tabs(title).map((tab) => tab.kind === 'action' && tab.selected?.())).toEqual([true, false, false]);
  });

  it('shows the entries of another group when its tab is chosen, and marks the tab', () => {
    isPhone(true);
    const title = open(five);
    press(tabs(title)[2]);
    expect(rail(title, true)).toEqual(['d', 'e']);
    expect(tabs(title).map((tab) => tab.kind === 'action' && tab.selected?.())).toEqual([false, false, true]);
    press(tabs(title)[0]);
    expect(rail(title, true)).toEqual(['a', 'b']);
  });

  it('has the tab bar in the tree, and the rail as a whole on every other width', () => {
    isPhone(false);
    const title = open(five);
    const root = title.screen.build() as unknown as FakeElement;
    const classes = (node: FakeElement | string): string[] => (typeof node === 'string' ? [] : [node.className, ...node.children.flatMap(classes)]);
    expect(classes(root).some((name) => name.includes('launcher__tabs'))).toBe(true);
    expect(classes(root).some((name) => name.includes('launcher--grouped'))).toBe(true);
    expect(tabs(title).every((tab) => tab.hidden?.())).toBe(true);
    expect(rail(title, false)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('makes a tab of its own of a section without a group', () => {
    isPhone(true);
    const title = open([section('a', 'Versus'), section('b', null)]);
    expect(tabs(title).map(labelOf)).toEqual(['Versus', 'b']);
  });

  describe('with a group of pages', () => {
    const page = (id: string, group: string | null, extra: Partial<NonNullable<Extension['page']>> = {}): Extension => ({
      id, title: both(id), description: both('x'),
      page: { hint: both('x'), open: vi.fn(() => ({ build: () => document.createElement('div'), items: [] }) as Screen), ...(group ? { group: both(group) } : {}), ...extra },
    });
    const classesOf = (node: FakeElement | string): string[] => (typeof node === 'string' ? [] : [node.className, ...node.children.flatMap(classesOf)]);
    const selected = (title: ReturnType<typeof open>) => tabs(title).map((tab) => tab.kind === 'action' && tab.selected?.());
    // What a visit leaves open is remembered; the next test comes in on a rail that has no group of pages.
    afterEach(() => { open([section('a', 'Versus')]).screen.onEscape?.(); });

    it('has a tab for each group of pages alone, after the groups of sections: the third opens the page', () => {
      isPhone(true);
      const kit = page('p', 'Kit');
      const title = open([section('a', 'Versus'), section('c', 'Solo'), kit]);
      expect(tabs(title).map(labelOf)).toEqual(['Versus', 'Solo', 'Kit']);
      expect(tabs(title).every((tab) => !tab.hidden?.())).toBe(true);
      press(tabs(title)[2]);
      expect(title.pushed).toHaveLength(1);
      title.pushed[0]();
      expect(kit.page!.open).toHaveBeenCalledTimes(1);
      // A page that is the only one of its group opens and leaves the title screen as it was: the open section is still marked, and no row stands for the page.
      expect(selected(title)).toEqual([true, false, false]);
      expect(rail(title, true)).toEqual(['a']);
    });

    it('leaves a page of a group of sections in the row of its group, and a page without a group in every row', () => {
      isPhone(true);
      const title = open([section('a', 'Versus'), section('c', 'Solo'), page('p', 'Versus'), page('q', null), page('r', 'Kit')]);
      expect(tabs(title).map(labelOf)).toEqual(['Versus', 'Solo', 'Kit']);
      expect(rail(title, true)).toEqual(['a', 'p', 'q']);
      press(tabs(title)[1]);
      expect(rail(title, true)).toEqual(['c', 'q']);
      // The page of the group of pages has no row on its own while it is not open.
      expect(rail(title, false)).toEqual(['a', 'c', 'p', 'q', 'r']);
    });

    it('shows the row of the pages of a group with several, with the first open, and the tab marked, until a section is chosen', () => {
      isPhone(true);
      const first = page('p1', 'Kit');
      const title = open([section('a', 'Versus'), first, page('p2', 'Kit'), page('q', null)]);
      expect(tabs(title).map(labelOf)).toEqual(['Versus', 'Kit']);
      press(tabs(title)[1]);
      title.pushed[0]();
      expect(first.page!.open).toHaveBeenCalledTimes(1);
      expect(selected(title)).toEqual([false, true]);
      expect(rail(title, true)).toEqual(['p1', 'p2', 'q']);
      // Closing the page brings the title screen back as it stands: built anew, still on the group of pages, and Escape leaves it.
      const again = open([section('a', 'Versus'), first, page('p2', 'Kit'), page('q', null)]);
      expect(selected(again)).toEqual([false, true]);
      expect(rail(again, true)).toEqual(['p1', 'p2', 'q']);
      expect(classesOf(again.screen.build() as unknown as FakeElement).some((name) => name.includes('launcher--pages'))).toBe(true);
      again.screen.onEscape?.();
      expect(selected(again)).toEqual([true, false]);
      expect(rail(again, true)).toEqual(['a', 'q']);
      expect(classesOf(again.screen.build() as unknown as FakeElement).some((name) => name.includes('launcher--pages'))).toBe(false);
    });

    it('goes back to the sections from the row of pages by the tab of a section, the open one included', () => {
      isPhone(true);
      const extensions = [section('a', 'Versus'), page('p1', 'Kit'), page('p2', 'Kit')];
      const title = open(extensions);
      press(tabs(title)[1]);
      expect(selected(title)).toEqual([false, true]);
      press(tabs(title)[0]);
      expect(selected(title)).toEqual([true, false]);
      expect(rail(title, true)).toEqual(['a']);
    });

    it('takes the picture of its first page that gives one for the tab', () => {
      isPhone(true);
      const svg = { nodeType: 1 } as unknown as SVGElement;
      const title = open([section('a', 'Versus'), page('p1', 'Kit'), page('p2', 'Kit', { icon: () => svg })]);
      const [, kit] = tabs(title);
      expect(kit.kind === 'action' && kit.icon?.()).toBe(svg);
      press(kit);
      title.pushed[0]();
      press(tabs(title)[0]);
    });
  });

  it('is the grid of today, with no tab bar, when no entry has a group', () => {
    isPhone(true);
    const title = open([section('a', null), section('b', null)]);
    expect(tabs(title)).toEqual([]);
    const root = title.screen.build() as unknown as FakeElement;
    const classes = (node: FakeElement | string): string[] => (typeof node === 'string' ? [] : [node.className, ...node.children.flatMap(classes)]);
    expect(classes(root).some((name) => name.includes('launcher__tabs') || name.includes('launcher--grouped'))).toBe(false);
    expect(rail(title, true)).toEqual(['a', 'b']);
  });
});

