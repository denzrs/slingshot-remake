import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { ClassicMatch, HorizonMatch, createMatch } from '../../src/game';
import { choosePalette } from '../../src/data/palette';
import { ExtensionHost } from '../../src/extensions/host';
import { fieldLayers, unregisterFieldLayer } from '../../src/render/field-layers';
import { unregisterMechanic } from '../../src/sim/mechanics';
import { chooseShipDesigns, shipDesignFor } from '../../src/render/ship-designs';
import type { Extension } from '../../src/extensions/types';
import type { App } from '../../src/ui/screens';
import { entriesOf, EXTENSION_ORDER, type LauncherContext } from '../../src/ui/screens/launcher-entries';

const both = (text: string) => ({ de: text, en: text });
const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const newMatch = () => createMatch('classic', { ...DEFAULT_SETTINGS, seats }, { seats, seed: 3 });

/** A layer that is only an object: the host never looks inside. */
function fakeLayer(removed: string[]): (id: string) => HTMLElement {
  return (id) => ({ remove: () => removed.push(id) }) as unknown as HTMLElement;
}

afterEach(() => vi.restoreAllMocks());

describe('observers', () => {
  it('see every event of a match, and know the players by name and colour', () => {
    const seen: string[] = [];
    const names: string[] = [];
    const extension: Extension = {
      id: 'spy', title: both('spy'), description: both('spy'),
      observe: ({ match }) => {
        names.push(...match.players().map((p) => p.name));
        match.on((event) => seen.push(event.type));
      },
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]) });
    const match = newMatch();
    host.attach(match);
    match.applyRemoteEvent({ type: 'round' });
    match.applyRemoteEvent({ type: 'volley' });
    expect(seen).toEqual(['round', 'volley']);
    expect(names).toHaveLength(2);
  });

  it('can ask for the real match by its class: the match itself for its class and subclasses, nothing for any other', () => {
    class Mine extends ClassicMatch {}
    class Other extends ClassicMatch {}
    const seen: Record<string, unknown> = {};
    const extension: Extension = {
      id: 'wide', title: both('x'), description: both('x'),
      observe: ({ matchOf, raw }) => {
        seen.raw = raw;
        seen.classic = matchOf(ClassicMatch);
        seen.mine = matchOf(Mine);
        seen.other = matchOf(Other);
        seen.horizon = matchOf(HorizonMatch);
      },
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]) });
    const match = new Mine({ ...DEFAULT_SETTINGS, seats }, { seats, seed: 3 });
    match.newMatch();
    host.attach(match);
    expect(seen.raw).toBe(match);
    expect(seen.classic).toBe(match);
    expect(seen.mine).toBe(match);
    expect(seen.other).toBeUndefined();
    expect(seen.horizon).toBeUndefined();
  });

  it('place a point of the field over the overlay as the renderer does, and say so when there is no such place', () => {
    const seen: { point: unknown; scale: unknown }[] = [];
    const extension: Extension = {
      id: 'over', title: both('x'), description: both('x'),
      observe: ({ fieldPoint, fieldScale }) => {
        // Asked later, as an overlay does each frame, not when the match starts.
        queueMicrotask(() => seen.push({ point: fieldPoint(100, 50), scale: fieldScale() }));
      },
    };
    const placement = { scale: 0.5, offsetX: 20, offsetY: 30 };
    const withField = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]), field: () => placement });
    withField.attach(newMatch());
    const without = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]) });
    without.attach(newMatch());
    return Promise.resolve().then(() => {
      expect(seen[0]).toEqual({ point: { x: 70, y: 55 }, scale: 0.5 });
      expect(seen[1]).toEqual({ point: null, scale: null });
    });
  });

  it('answer null for a point while the renderer has no place for the field (a menu over it, the killcam)', () => {
    let answer: unknown = 'unset';
    const extension: Extension = { id: 'none', title: both('x'), description: both('x'), observe: ({ fieldPoint }) => { answer = fieldPoint(0, 0); } };
    new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]), field: () => null }).attach(newMatch());
    expect(answer).toBeNull();
  });

  it('give a plain match of the game back as it is, and the typed answer is usable without a cast', () => {
    let kills = -1;
    const extension: Extension = {
      id: 'typed', title: both('x'), description: both('x'),
      observe: ({ matchOf }) => { kills = matchOf(ClassicMatch)?.players.length ?? -1; },
    };
    new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]) }).attach(newMatch());
    expect(kills).toBe(2);
  });

  it('are taken down with the match: the cleanup runs once and the layer goes', () => {
    const removed: string[] = [];
    const cleanup = vi.fn();
    const extension: Extension = { id: 'tidy', title: both('x'), description: both('x'), observe: () => cleanup };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer(removed) });
    const match = newMatch();
    host.attach(match);
    expect(cleanup).not.toHaveBeenCalled();
    match.dispose();
    match.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(removed).toEqual(['tidy']);
  });

  it('cannot break the game: a throwing observer or listener is named, and the others go on', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen: string[] = [];
    const broken: Extension = { id: 'broken', title: both('x'), description: both('x'), observe: () => { throw new Error('boom'); } };
    const clumsy: Extension = { id: 'clumsy', title: both('x'), description: both('x'), observe: ({ match }) => match.on(() => { throw new Error('boom'); }) };
    const fine: Extension = { id: 'fine', title: both('x'), description: both('x'), observe: ({ match }) => match.on((event) => seen.push(event.type)) };
    const host = new ExtensionHost({ app: {} as App, extensions: [broken, clumsy, fine], layer: fakeLayer([]) });
    const match = newMatch();
    host.attach(match);
    match.applyRemoteEvent({ type: 'round' });
    expect(seen).toEqual(['round']);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('are not given a match that is already over: the cleanup still runs', () => {
    const cleanup = vi.fn();
    const extension: Extension = { id: 'late', title: both('x'), description: both('x'), observe: () => cleanup };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], layer: fakeLayer([]) });
    const match = newMatch();
    match.dispose();
    host.attach(match);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe('title screen entries', () => {
  const page = { hint: { de: 'Seite', en: 'Page' }, open: vi.fn() };
  const mode = { hint: { de: 'Spiel', en: 'Game' }, create: vi.fn(() => newMatch()) };
  const extension: Extension = { id: 'both', title: { de: 'Beides', en: 'Both' }, description: both('x'), page, mode };
  const context = (app: App): LauncherContext => ({ app, section: () => 'local', choose: vi.fn(), quickGame: vi.fn(), quickWaiting: () => false });

  it('come in the language of the moment: a page for the rail, a mode for the cards', () => {
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], lang: () => 'de' });
    const entries = host.entries();
    expect(entries.map((e) => [e.id, e.slot])).toEqual([['both', 'navigation'], ['both-mode', 'modes']]);
    const [pageItem, modeItem] = entries.map((e) => e.item(context({} as App)));
    expect(pageItem).toMatchObject({ section: 'navigation', label: 'Beides' });
    expect(modeItem).toMatchObject({ section: 'modes', label: 'Beides', hint: 'Spiel' });
    const english = new ExtensionHost({ app: {} as App, extensions: [extension], lang: () => 'en' });
    expect(english.entries().map((e) => e.item(context({} as App)).label)).toEqual(['Both', 'Both']);
  });

  it('open the page on the menu, and play the mode through the app', () => {
    const push = vi.fn();
    const startMatch = vi.fn();
    const app = { menu: { push }, startMatch } as unknown as App;
    const host = new ExtensionHost({ app, extensions: [extension], lang: () => 'en' });
    const [pageItem, modeItem] = host.entries().map((e) => e.item(context(app)));
    if (pageItem.kind !== 'action' || modeItem.kind !== 'action') throw new Error('actions were expected');
    pageItem.run();
    expect(push).toHaveBeenCalledTimes(1);
    push.mock.calls[0][0]();
    expect(page.open).toHaveBeenCalledWith(app);
    modeItem.run();
    const make = startMatch.mock.calls[0][0] as (s: typeof DEFAULT_SETTINGS) => unknown;
    make(DEFAULT_SETTINGS);
    expect(mode.create).toHaveBeenCalledWith(DEFAULT_SETTINGS, app);
    // A new game from the pause menu plays the mode again: its card has no setup page to open.
    const options = startMatch.mock.calls[0][1] as { newGame: () => void; title: unknown };
    options.newGame();
    expect(startMatch).toHaveBeenCalledTimes(2);
    // The pause page names the match by its card, on the first game and on a new one.
    expect(options.title).toEqual(extension.title);
    expect(startMatch.mock.calls[1][1]).toMatchObject({ title: extension.title });
  });

  describe('of a page that says where it stands and when it is out', () => {
    const open = vi.fn();
    const withPage = (id: string, extra: Partial<NonNullable<Extension['page']>>): Extension => ({ id, title: both(id), description: both('x'), page: { hint: both('x'), open, ...extra } });
    const app = {} as App;

    it('ask for the default place when they ask for nothing, which is before the utilities at the foot of the rail', () => {
      const [entry] = new ExtensionHost({ app, extensions: [withPage('plain', {})] }).entries();
      expect(entry.order).toBe(EXTENSION_ORDER.navigation);
      expect(entry.item(context(app))).not.toHaveProperty('hidden');
    });

    it('stand where `order` puts them in the rail, among the game\'s own entries', () => {
      const host = new ExtensionHost({ app, extensions: [withPage('first', { order: 5 }), withPage('last', { order: 70 }), withPage('plain', {})] });
      const ids = entriesOf('navigation', host.entries()).map((entry) => entry.id);
      // Statistics, help and settings stand last whatever a page asks for.
      expect(ids).toEqual(['first', 'local', 'online', 'plain', 'last', 'stats', 'help', 'settings']);
    });

    it('keep the order of the extensions when they ask for the same place', () => {
      const host = new ExtensionHost({ app, extensions: [withPage('b', { order: 40 }), withPage('a', { order: 40 })] });
      expect(entriesOf('navigation', host.entries()).map((entry) => entry.id).filter((id) => id === 'a' || id === 'b')).toEqual(['b', 'a']);
    });

    it('are left out while `hidden` says so, asked again every time', () => {
      let offline = true;
      const [entry] = new ExtensionHost({ app, extensions: [withPage('net', { hidden: () => offline })] }).entries();
      const item = entry.item(context(app));
      if (item.kind !== 'action') throw new Error('an action was expected');
      expect(item.hidden?.()).toBe(true);
      offline = false;
      expect(item.hidden?.()).toBe(false);
    });

    it('stay when `hidden` throws, and the failure is named once', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const [entry] = new ExtensionHost({ app, extensions: [withPage('broken', { hidden: () => { throw new Error('no'); } })] }).entries();
      const item = entry.item(context(app));
      if (item.kind !== 'action') throw new Error('an action was expected');
      expect(item.hidden?.()).toBe(false);
      expect(item.hidden?.()).toBe(false);
      expect(error).toHaveBeenCalledTimes(1);
    });
  });

  it('end a game with the screen of the mode that started it, and only that one', () => {
    const screen = { build: () => document.createElement('div'), items: [] };
    const end = vi.fn(() => screen);
    const made = newMatch();
    const other = newMatch();
    const startMatch = vi.fn((make: (s: typeof DEFAULT_SETTINGS) => unknown) => make(DEFAULT_SETTINGS));
    const app = { menu: { push: vi.fn() }, startMatch } as unknown as App;
    const withEnd: Extension = { id: 'ends', title: both('x'), description: both('x'), mode: { hint: both('x'), create: () => made, end } };
    const host = new ExtensionHost({ app, extensions: [withEnd], lang: () => 'en' });
    const item = host.entries()[0].item(context(app));
    if (item.kind !== 'action') throw new Error('an action was expected');
    expect(host.endScreen(app, made)).toBeNull();
    item.run();
    expect(host.endScreen(app, made)).toBe(screen);
    expect(end).toHaveBeenCalledWith(app, made);
    expect(host.endScreen(app, other)).toBeNull();
  });

  it('show only in the local half', () => {
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], lang: () => 'en' });
    const online = { ...context({} as App), section: () => 'online' as const };
    const item = host.entries()[1].item(online);
    expect(item.kind === 'action' && item.hidden?.()).toBe(true);
  });
});

describe('starting', () => {
  const palette = {
    players: ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'],
    teams: [['#aa0000', '#bb0000', '#cc0000'], ['#00aa00', '#00bb00', '#00cc00'], ['#0000aa', '#0000bb', '#0000cc']],
    danger: '#ff00ff',
  };

  afterEach(() => {
    choosePalette(null);
    chooseShipDesigns(null);
    vi.restoreAllMocks();
  });

  it('adds the colour sets and ship designs of an extension under its own name, then lets it start', () => {
    const start = vi.fn();
    const extension: Extension = {
      id: 'looks-pack', title: both('x'), description: both('x'),
      palettes: { warm: palette },
      ships: [{ id: 'wing', ship: () => undefined }],
      start,
    };
    const app = {} as App;
    new ExtensionHost({ app, extensions: [extension] }).start();
    expect(start).toHaveBeenCalledWith(app);
    expect(choosePalette('looks-pack:warm')).toBe(true);
    chooseShipDesigns(() => 'looks-pack:wing');
    expect(shipDesignFor(0)?.id).toBe('looks-pack:wing');
  });

  it('adds the mechanics of an extension under its own name, and names one it leaves out', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const extension: Extension = {
      id: 'wind-pack', title: both('x'), description: both('x'),
      mechanics: [{ id: 'gust', applies: () => false, force: () => undefined }, { id: 'Not Well', applies: () => false, force: () => undefined }],
    };
    new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
    expect(error).toHaveBeenCalledTimes(1);
    expect(unregisterMechanic('wind-pack:gust')).toBe(true);
    expect(unregisterMechanic('wind-pack:Not Well')).toBe(false);
  });

  it('adds the field layers of an extension under its own name', () => {
    const extension: Extension = { id: 'draw-pack', title: both('x'), description: both('x'), fieldLayers: [{ id: 'mirror', draw: () => undefined }] };
    new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
    expect(fieldLayers().map((l) => l.id)).toEqual(['draw-pack:mirror']);
    expect(unregisterFieldLayer('draw-pack:mirror')).toBe(true);
  });

  it('names what it leaves out, and one that throws on start does not stop the next', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const next = vi.fn();
    const broken: Extension = { id: 'broken-pack', title: both('x'), description: both('x'), palettes: { bad: { ...palette, danger: 'red' } }, start: () => { throw new Error('boom'); } };
    const fine: Extension = { id: 'fine-pack', title: both('x'), description: both('x'), start: next };
    new ExtensionHost({ app: {} as App, extensions: [broken, fine] }).start();
    expect(next).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
    expect(choosePalette('broken-pack:bad')).toBe(false);
  });
});
