import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { setOnline } from '../../src/data/online';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { defineExtension, setKeepRoomInMenu, setOnlineScreens } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import { DEFAULT_SERVER, type MultiplayerSession } from '../../src/net/multiplayer';
import { setLang } from '../../src/platform/i18n';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { bindOnlineRoom, resetOnlineRoom } from '../../src/ui/lobby/keep-room';
import { createOnlineRoute, type OnlineRouteDeps } from '../../src/ui/lobby/online-route';
import { isOnlineSection, resetOnlineScreens } from '../../src/ui/lobby/online-screens';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { entriesOf } from '../../src/ui/screens/launcher-entries';
import { roomBadge } from '../../src/ui/screens/room-badge';
import { gameTitleScreen } from '../../src/ui/screens/title';
import { FakeElement, installFakeDom, removeFakeDom } from '../fake-dom';

vi.mock('../../src/ui/presets/quick-game', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/presets/quick-game')>()), prepareQuickGame: () => undefined }));
vi.mock('../../src/ui/stats/facts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/ui/stats/facts')>()), menuTicker: () => document.createElement('div') }));
vi.mock('../../src/ui/screens/credits', () => ({ creditsBadge: () => document.createElement('div'), coffeeButton: () => document.createElement('div') }));

const both = (text: string) => ({ de: text, en: text });
const card = (label: string): MenuItem => ({ kind: 'action', label, run: () => undefined });
const labelOf = (item: MenuItem): string => ('label' in item ? String(item.label) : '');

/** Lets the document tree be walked, as the title screen's build is. */
const walk = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap((child) => (typeof child === 'string' ? [] : walk(child)))];

describe('a section with a panel of its own', () => {
  let panel: { update: ReturnType<typeof vi.fn<() => void>>; dispose: ReturnType<typeof vi.fn<() => void>>; el: FakeElement };

  const extension = (build: Extension['section']): Extension => ({ id: 'my-ext', title: both('my-ext'), description: both('x'), section: build });
  const withPanel = (items: MenuItem[] = [card('p1')]): Extension =>
    extension({
      title: both('Page'),
      panel: () => {
        panel = { update: vi.fn<() => void>(), dispose: vi.fn<() => void>(), el: document.createElement('div') as unknown as FakeElement };
        return { el: panel.el as unknown as HTMLElement, items, update: panel.update, dispose: panel.dispose };
      },
    });

  function open(extensions: Extension[]) {
    const app = {
      settings: { ...DEFAULT_SETTINGS }, today: () => '2026-12-15', tournamentHint: () => '', extraEntries: new ExtensionHost({ app: {} as App, extensions }).entries(),
      menu: { refresh: () => undefined, push: () => undefined, focusSection: () => undefined },
    } as unknown as App;
    const screen = gameTitleScreen(app);
    const choose = (label: string): void => {
      const row = screen.items.find((item) => item.section === 'navigation' && labelOf(item) === label);
      if (row?.kind !== 'action') throw new Error(`no rail entry ${label}`);
      row.run();
    };
    const shown = (): string[] => screen.items.filter((item) => !item.hidden?.() && !['navigation', 'language', 'places', 'room'].includes(String(item.section)) && !String(item.section).endsWith('mobile')).map(labelOf);
    return { screen, choose, shown };
  }

  beforeEach(() => {
    installFakeDom();
    setLang('en');
    Object.defineProperty(FakeElement.prototype, 'isConnected', { get: () => true, configurable: true });
    Object.assign(FakeElement.prototype, { contains: () => false, querySelector: () => null, closest: () => null, nodeType: 1 });
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('getComputedStyle', () => ({ height: '0px' }));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    (document as unknown as Record<string, unknown>).addEventListener = () => undefined;
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    removeFakeDom();
  });

  it('is drawn in the content area, in a host of its own, and its rows join the navigation', () => {
    const title = open([withPanel()]);
    const tree = title.screen.build() as unknown as FakeElement;
    const host = walk(tree).find((node) => node.attributes.get('data-panel') === 'ext:my-ext');
    expect(host?.children).toContain(panel.el);
    // The rows of the panel are items of the screen, shown while the section is open.
    expect(title.screen.items.map(labelOf)).toContain('p1');
    expect(title.shown()).not.toContain('p1');
    title.choose('Page');
    expect(title.shown()).toEqual(['p1']);
    // The host is shown with its section only.
    title.screen.update?.();
    expect(host?.hidden).toBe(false);
    title.choose('Local / Solo');
    title.screen.update?.();
    expect(host?.hidden).toBe(true);
  });

  it('is told when the title screen refreshes and when it is left', () => {
    const title = open([withPanel()]);
    title.screen.update?.();
    expect(panel.update).toHaveBeenCalled();
    expect(panel.dispose).not.toHaveBeenCalled();
    title.screen.dispose?.();
    expect(panel.dispose).toHaveBeenCalledTimes(1);
  });

  it('may have no rows: its own buttons take the focus', () => {
    const title = open([withPanel([])]);
    title.choose('Page');
    expect(title.shown()).toEqual([]);
  });

  it('that cannot be built leaves the area empty and is named once; a hook that throws does not stop the screen', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = open([extension({ title: both('Page'), panel: () => { throw new Error('boom'); } })]);
    broken.choose('Page');
    expect(broken.shown()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    const noElement = open([extension({ title: both('Page'), panel: () => ({ items: [] }) as never })]);
    noElement.choose('Page');
    expect(error.mock.calls.flat().join(' ')).toContain('element');
    const hook = open([extension({ title: both('Page'), panel: () => ({ el: document.createElement('div') as unknown as HTMLElement, items: [], update: () => { throw new Error('late'); } }) })]);
    expect(() => hook.screen.update?.()).not.toThrow();
  });

  it('is one of items, places and panel: a section that gives two is left out with a message', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const both2 = open([extension({ title: both('Page'), items: () => [card('x')], panel: () => ({ el: document.createElement('div') as unknown as HTMLElement, items: [] }) })]);
    expect(both2.screen.items.some((item) => labelOf(item) === 'Page')).toBe(false);
    expect(error.mock.calls.flat().join(' ')).toContain('more than one of items, places and panel');
  });

  it('has no strips: a section with a panel and strips keeps the panel and names the strips', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const title = open([extension({ title: both('Page'), panel: () => ({ el: document.createElement('div') as unknown as HTMLElement, items: [card('p1')] }), strips: () => [card('s1')] })]);
    title.choose('Page');
    expect(title.shown()).toEqual(['p1']);
    expect(error.mock.calls.flat().join(' ')).toContain('section.strips is not read when the section has a panel');
  });
});

describe('the build\'s own online screens', () => {
  const room = { id: 'K7QX', name: 'Ada\'s room', gameMode: 'classic', players: [], maxPlayers: 4, status: 'waiting', symbol: 'planet', color: 'teal', tournament: undefined };
  type FakeSession = { room: unknown; tournament: unknown; connected: boolean; connecting: boolean; connect: ReturnType<typeof vi.fn> };
  let session: FakeSession;
  let opened: string[];
  let route: ReturnType<typeof createOnlineRoute>;
  let deps: OnlineRouteDeps;
  let onTitle: ReturnType<typeof vi.fn<() => void>>;
  const screenOf = (name: string): Screen => ({ name }) as unknown as Screen;
  const log = (how: string) => (factory: () => Screen) => opened.push(`${how}:${(factory() as unknown as { name: string }).name}`);

  beforeEach(() => {
    setPlatform({ storage: memoryStorage() });
    setOnline(true);
    session = { room: null, tournament: undefined, connected: true, connecting: false, connect: vi.fn(async () => undefined) };
    opened = [];
    onTitle = vi.fn<() => void>();
    vi.stubGlobal('location', { search: '', hash: '', href: 'https://game.example/' });
    vi.stubGlobal('history', { replaceState: vi.fn() });
    deps = {
      app: { today: () => '2026-12-15' } as unknown as App,
      menu: { open: log('open'), push: log('push') },
      session: () => session as unknown as MultiplayerSession,
      options: () => undefined,
      lobby: (_app, _session, entry) => screenOf(`core-lobby(${entry ?? '-'})`),
      title: () => screenOf('title'),
      onTitle,
    };
    route = createOnlineRoute(deps);
  });
  afterEach(() => {
    resetOnlineScreens();
    vi.unstubAllGlobals();
    resetPlatform();
  });

  it('are the game\'s own while the build gave none', () => {
    route.open(undefined, undefined);
    route.open('create', undefined);
    session.room = room;
    route.show(undefined, 'open');
    expect(opened).toEqual(['open:core-lobby(-)', 'push:core-lobby(create)', 'open:core-lobby(-)']);
  });

  it('take every entry of the lobby, with the options it was opened with', () => {
    const lobby = vi.fn((_app: App, entry: string, options?: unknown) => screenOf(`mine(${entry}${options ? '+options' : ''})`));
    setOnlineScreens({ lobby });
    route.open('rooms', undefined);
    route.open('create', undefined);
    route.open('code', undefined);
    route.open(undefined, undefined);
    route.open(undefined, { mode: 'classic' });
    expect(opened).toEqual(['push:mine(rooms)', 'push:mine(create)', 'push:mine(code)', 'open:mine(rooms)', 'push:mine(rooms)']);
    expect(lobby).toHaveBeenLastCalledWith(deps.app, 'rooms', undefined);
  });

  it('take the way back to a kept room, the room a match ends in and a room just joined, each to the room screen', () => {
    setOnlineScreens({ lobby: () => screenOf('mine-lobby'), room: () => screenOf('mine-room') });
    session.room = room;
    route.open(undefined, undefined);   // the badge: openLobby() with a room
    route.show(undefined, 'open');      // a match ended
    expect(opened).toEqual(['open:mine-room', 'open:mine-room']);
    // Leaving the room is back to the lobby, on the list.
    session.room = null;
    route.show('rooms', 'open');
    expect(opened.at(-1)).toBe('open:mine-lobby');
  });

  it('leave a screen that was left out the game\'s, and a tournament\'s room the game\'s whatever is given', () => {
    setOnlineScreens({ lobby: () => screenOf('mine-lobby') });
    session.room = room;
    route.show(undefined, 'open');
    session.room = { ...room, tournament: { code: 'T' } };
    session.tournament = { code: 'T' };
    setOnlineScreens({ room: () => screenOf('mine-room') });
    route.show(undefined, 'open');
    expect(opened).toEqual(['open:core-lobby(-)', 'open:core-lobby(-)']);
  });

  it('show the title screen on the extension\'s section when a screen is `{ section }`, and remember the page', () => {
    setOnlineScreens({ lobby: () => ({ section: 'my-ext' }), room: () => ({ section: 'my-ext' }) });
    expect(isOnlineSection('my-ext')).toBe(false);
    route.open('create', undefined);
    expect(opened).toEqual(['open:title']);
    expect(onTitle).toHaveBeenCalledTimes(1);
    expect(isOnlineSection('my-ext')).toBe(true);
    expect(isOnlineSection('other')).toBe(false);
  });

  it('connect a lobby of the build\'s own to the relay the player used, as the game\'s lobby does, and not one that was not used', () => {
    setOnlineScreens({ lobby: () => screenOf('mine') });
    route.show('rooms', 'open');
    expect(session.connect).not.toHaveBeenCalled();
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), autoConnect: true, server: 'ws://relay.example:8080' });
    session.connected = false;
    route.show('rooms', 'open');
    expect(session.connect).toHaveBeenCalledWith('ws://relay.example:8080');
  });

  it('take an invite link: the code page opens, the link leaves the address, the room is joined, then the room screen shows', async () => {
    setOnlineScreens({ lobby: () => screenOf('mine-lobby'), room: () => screenOf('mine-room') });
    vi.stubGlobal('location', { search: '?join=K7QX', hash: '#pw=pw', href: 'https://game.example/?join=K7QX#pw=pw' });
    const join = vi.spyOn(await import('../../src/ui/lobby/online-actions'), 'joinOnlineRoom').mockImplementation(async () => {
      session.room = room;
      return { ok: true };
    });
    expect(route.takeInvite('open')).toBe(true);
    expect(opened).toEqual(['open:mine-lobby']);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', 'https://game.example/');
    expect(join).toHaveBeenCalledWith(deps.app, { room: 'K7QX', password: 'pw' });
    await Promise.resolve();
    await Promise.resolve();
    expect(opened).toEqual(['open:mine-lobby', 'open:mine-room']);
    join.mockRestore();
  });

  it('does not join an invite to another relay unasked, and has nothing to do without an invite', async () => {
    setOnlineScreens({ lobby: () => screenOf('mine-lobby') });
    expect(route.takeInvite('open')).toBe(false);
    vi.stubGlobal('location', { search: '?join=K7QX&server=wss://other.example', hash: '', href: 'https://game.example/?join=K7QX&server=wss://other.example' });
    const join = vi.spyOn(await import('../../src/ui/lobby/online-actions'), 'joinOnlineRoom');
    expect(route.takeInvite('open')).toBe(true);
    expect(join).not.toHaveBeenCalled();
    expect(opened).toEqual(['open:mine-lobby']);
    join.mockRestore();
  });
});

describe('the way back to a kept room in the header of the title screen', () => {
  const fakeSession = (): MultiplayerSession => ({
    room: { id: 'K7QX', name: 'Ada\'s room', gameMode: 'classic', players: [], maxPlayers: 4, status: 'waiting', symbol: 'planet', color: 'teal', tournament: undefined, locked: false, visibility: 'public', mode: 'ffa' },
    you: { playerId: 0, host: true }, subscribe: () => () => undefined,
  }) as unknown as MultiplayerSession;
  const app = { openLobby: () => undefined } as unknown as App;

  beforeEach(() => {
    setPlatform({ storage: memoryStorage() });
    setLang('en');
  });
  afterEach(() => {
    resetOnlineRoom();
    resetOnlineScreens();
    resetPlatform();
  });

  it('is an entry of the rail by default, and a badge in the header when the build asks for it', () => {
    setKeepRoomInMenu(true);
    expect(entriesOf('navigation', []).some((entry) => entry.id === 'room')).toBe(true);
    setKeepRoomInMenu(true, { badge: 'header' });
    expect(entriesOf('navigation', []).some((entry) => entry.id === 'room')).toBe(false);
    setKeepRoomInMenu(true, { badge: 'rail' });
    expect(entriesOf('navigation', []).some((entry) => entry.id === 'room')).toBe(true);
    // A build that does not keep the room has neither.
    setKeepRoomInMenu(false, { badge: 'header' });
    expect(entriesOf('navigation', []).some((entry) => entry.id === 'room')).toBe(false);
  });

  it('names the game as well as the room, and is out of the way on the page that shows the room only', () => {
    setKeepRoomInMenu(true, { badge: 'header' });
    bindOnlineRoom(fakeSession());
    let onRoomPage = false;
    const badge = roomBadge(app, () => onRoomPage);
    if (badge?.kind !== 'action') throw new Error('the badge was expected');
    expect(badge.label).toBe('In a room · Ada\'s room');
    expect(badge.hint).toBe('Classic');
    expect(badge.hidden?.()).toBe(false);
    onRoomPage = true;
    expect(badge.hidden?.()).toBe(true);
    // In the rail's place the badge stays as it was, whichever page: the rail entry is the way back there.
    setKeepRoomInMenu(true);
    const plain = roomBadge(app, () => true);
    if (plain?.kind !== 'action') throw new Error('the badge was expected');
    expect(plain.hint).toBeUndefined();
    expect(plain.hidden?.()).toBe(false);
  });
});

describe('the title screen with the room in the header', () => {
  beforeEach(() => {
    installFakeDom();
    setPlatform({ storage: memoryStorage() });
    setLang('en');
    Object.defineProperty(FakeElement.prototype, 'isConnected', { get: () => true, configurable: true });
    Object.assign(FakeElement.prototype, { contains: () => false, querySelector: () => null, closest: () => null, nodeType: 1 });
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('getComputedStyle', () => ({ height: '0px' }));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    (document as unknown as Record<string, unknown>).addEventListener = () => undefined;
    (document as unknown as Record<string, unknown>).removeEventListener = () => undefined;
  });
  afterEach(() => {
    resetOnlineRoom();
    resetOnlineScreens();
    resetPlatform();
    removeFakeDom();
  });

  it('shows the badge on every page but the one the build\'s room screen is', () => {
    const page = defineExtension({
      id: 'my-ext', title: both('my-ext'), description: both('x'),
      section: { title: both('Online page'), panel: () => ({ el: document.createElement('div') as unknown as HTMLElement, items: [] }) },
    });
    setKeepRoomInMenu(true, { badge: 'header' });
    setOnlineScreens({ room: () => ({ section: 'my-ext' }) });
    // The page has been shown as the room's (the player came in through the room screen).
    const room = { id: 'K7QX', name: 'Ada\'s room', gameMode: 'classic', players: [], maxPlayers: 4, status: 'waiting', symbol: 'planet', color: 'teal', tournament: undefined };
    bindOnlineRoom({ room, you: { playerId: 0, host: true }, subscribe: () => () => undefined } as unknown as MultiplayerSession);
    const app = {
      settings: { ...DEFAULT_SETTINGS }, today: () => '2026-12-15', tournamentHint: () => '', openLobby: () => undefined,
      extraEntries: new ExtensionHost({ app: {} as App, extensions: [page] }).entries(),
      menu: { refresh: () => undefined, push: () => undefined, focusSection: () => undefined },
    } as unknown as App;
    // Asking for the room screen is what remembers its page.
    createOnlineRoute({
      app, menu: { open: () => undefined, push: () => undefined }, session: () => ({ room, tournament: undefined, connected: true }) as unknown as MultiplayerSession, options: () => undefined,
      lobby: () => ({}) as Screen, title: () => ({}) as Screen, onTitle: () => undefined,
    }).show(undefined, 'open');
    const title = gameTitleScreen(app);
    const tree = title.build() as unknown as FakeElement;
    expect(walk(tree).some((node) => node.className.split(' ').includes('launcher--room-header'))).toBe(true);
    const badge = title.items.find((item) => item.section === 'room');
    const choose = (label: string): void => {
      const row = title.items.find((item) => item.section === 'navigation' && labelOf(item) === label);
      if (row?.kind === 'action') row.run();
    };
    choose('Local / Solo');
    expect(badge?.hidden?.()).toBe(false);
    choose('Online page');
    expect(badge?.hidden?.()).toBe(true);
    choose('Local / Solo');
    expect(badge?.hidden?.()).toBe(false);
  });
});
