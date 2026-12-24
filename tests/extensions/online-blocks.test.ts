import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRoomRules } from '../../src/data/roomRules';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { setOnline } from '../../src/data/online';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { registeredRuleIds, unregisterRule } from '../../src/data/extraRules';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import { ExtensionHost } from '../../src/extensions/host';
import { registeredGameModes } from '../../src/sim/modes';
import {
  codeJoinBlock, connectOnline, defineExtension, ONLINE_BLOCK_PARTS as BLOCK_PARTS, ONLINE_BLOCK_PROPERTIES as BLOCK_PROPERTIES, onlineConnectionBlock, openRoomBlock, roomActionsBlock, roomBriefingBlock, roomHeadBlock, roomListBlock, roomSeatsBlock,
} from '../../src/extensions/api';
import { DEFAULT_SERVER, MultiplayerSession, type Transport } from '../../src/net/multiplayer';
import type { RoomInfo, ServerMessage } from '../../src/net/net';
import { setLang, t } from '../../src/platform/i18n';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { createLobbyContext } from '../../src/ui/lobby/context';
import { createRoomOptions } from '../../src/ui/lobby/open-room';
import { lobbyExtra } from '../../src/ui/lobby/lock';
import { bindOnlineRoom, resetOnlineRoom } from '../../src/ui/lobby/keep-room';

import { setOnlineQuestions } from '../../src/ui/lobby/online-actions';
import { setOnlineSessionFactory } from '../../src/ui/lobby/online-state';
import type { App } from '../../src/ui/screens';
import { FakeElement, installFakeDom, removeFakeDom } from '../fake-dom';

type Sent = { type: string; [key: string]: unknown };

/** The relay a page of blocks talks to: it answers what a test says and keeps what the client sent. */
function fakeRelay() {
  let listener: (message: ServerMessage) => void = () => {};
  const relay = {
    address: 'ws://relay.example:8080',
    sent: [] as Sent[],
    react: (_message: Sent): void => {},
    setAddress(address: string) { relay.address = address; },
    async connect() {},
    onMessage(next: (message: ServerMessage) => void) { listener = next; },
    send(message: unknown) { relay.sent.push(message as Sent); relay.react(message as Sent); },
    close() {},
    say: (message: ServerMessage) => listener(message),
    of: (type: string) => relay.sent.filter((message) => message.type === type),
  };
  return relay as typeof relay & Transport;
}

const player = (id: number, name: string, ready = false) => ({ id, name, avatar: 'rocket' as const, ready, team: 0 as const, cpu: null });
const roomOf = (change: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'K7QX', name: 'Ada\'s room', number: 1, visibility: 'public', symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(),
  maxPlayers: 4, status: 'waiting', locked: false, players: [player(0, 'Ada', true)], spectators: [], ...change,
} as RoomInfo);

/** Listeners the fake elements keep, so a test can press a button of a page. */
const listeners = new WeakMap<object, Map<string, ((event: unknown) => void)[]>>();
function click(target: object): void {
  const el = target as FakeElement;
  for (const listener of listeners.get(el)?.get('click') ?? []) listener({ preventDefault() {}, stopPropagation() {}, target: el });
}
const walk = (target: object): FakeElement[] => {
  const el = target as FakeElement;
  return [el, ...el.children.flatMap((child) => (typeof child === 'string' ? [] : walk(child)))];
};
/** The name a part carries: `data-part`, which code may also write as `dataset.part`. */
const partName = (node: FakeElement) => node.attributes.get('data-part') ?? node.dataset.part;
const parts = (el: object, name: string) => walk(el).filter((node) => partName(node) === name);
const part = (el: object, name: string) => {
  const found = parts(el, name)[0];
  if (!found) throw new Error(`no part "${name}"`);
  return found;
};


/** What the lobby's widgets need of an element beyond the shared fake DOM, which has the tree and the text only. */
function widenFakeElement(): void {
  const proto = FakeElement.prototype as unknown as Record<string, unknown> & FakeElement;
  const kids = (el: FakeElement) => el.children.filter((child): child is FakeElement => typeof child !== 'string');
  const own = (name: string, fn: unknown) => { if (!(name in proto)) Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true }); };
  own('toggleAttribute', function (this: FakeElement, name: string, force?: boolean) {
    const on = force ?? !this.attributes.has(name);
    if (on) this.attributes.set(name, ''); else this.attributes.delete(name);
    return on;
  });
  own('removeAttribute', function (this: FakeElement, name: string) { this.attributes.delete(name); if (name === 'hidden') this.hidden = false; });
  own('getAttribute', function (this: FakeElement, name: string) { return this.attributes.get(name) ?? null; });
  own('hasAttribute', function (this: FakeElement, name: string) { return this.attributes.has(name); });
  own('appendChild', function (this: FakeElement, node: FakeElement) { this.append(node); return node; });
  own('prepend', function (this: FakeElement, ...nodes: FakeElement[]) { for (const node of nodes) node.parent = this; this.children.unshift(...nodes); });
  own('insertBefore', function (this: FakeElement, node: FakeElement, ref: FakeElement | null) {
    this.children = this.children.filter((child) => child !== node);
    const at = ref ? this.children.indexOf(ref) : -1;
    node.parent = this;
    if (at < 0) this.children.push(node); else this.children.splice(at, 0, node);
    return node;
  });
  own('remove', function (this: FakeElement) { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; });
  own('contains', function (this: FakeElement, node: FakeElement) { let at: FakeElement | null = node; while (at) { if (at === this) return true; at = at.parent; } return false; });
  own('querySelector', function (this: FakeElement, selector: string) { return (this as unknown as { querySelectorAll(s: string): FakeElement[] }).querySelectorAll(selector)[0] ?? null; });
  own('querySelectorAll', function (this: FakeElement, selector: string) {
    const all: FakeElement[] = [];
    const visit = (el: FakeElement) => { for (const child of kids(el)) { all.push(child); visit(child); } };
    visit(this);
    const attr = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
    if (attr) return all.filter((el) => (attr[2] === undefined ? el.attributes.has(attr[1]) : el.attributes.get(attr[1]) === attr[2]));
    const cls = /^\.([\w-]+)$/.exec(selector);
    if (cls) return all.filter((el) => el.classList.contains(cls[1]));
    return [];
  });
  own('closest', function () { return null; });
  own('focus', function () {});
  own('blur', function () {});
  own('select', function () {});
  own('scrollIntoView', function () {});
  own('setAttributeNS', function (this: FakeElement, _ns: string | null, name: string, value: string) { this.setAttribute(name, value); });
  own('getBoundingClientRect', function () { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; });
  own('isConnected', true);
  own('innerHTML', '');
  own('value', '');
  own('type', '');
  own('checked', false);
  own('disabled', false);
  own('placeholder', '');
  own('title', '');
  own('id', '');
}

let relay: ReturnType<typeof fakeRelay>;
let session: MultiplayerSession;
const app = { today: () => '2026-12-15', settings: { ...DEFAULT_SETTINGS }, menu: { sound: { play() {} } } } as unknown as App;

beforeEach(() => {
  installFakeDom();
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag), createElementNS: (_ns: string, tag: string) => new FakeElement(tag), createTextNode: (text: string) => text, body: new FakeElement('body'), addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null });
  widenFakeElement();
  (FakeElement.prototype as unknown as Record<string, unknown>).addEventListener = function (this: FakeElement, type: string, listener: (event: unknown) => void) {
    const map = listeners.get(this) ?? new Map();
    map.set(type, [...(map.get(type) ?? []), listener]);
    listeners.set(this, map);
  };
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  class Observer { observe() {} disconnect() {} unobserve() {} }
  vi.stubGlobal('MutationObserver', Observer);
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { fn(); return 0; });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  setPlatform({ storage: memoryStorage() });
  setLang('en');
  setOnline(true);
  setOnlineQuestions({ consent: async () => true, name: async () => 'Ben', password: async () => null });
  relay = fakeRelay();
  session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted() {}, matchRestarted() {}, matchEnded() {} }, relay);
  bindOnlineRoom(session);
  setOnlineSessionFactory(() => session);
  saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ben' });
});
afterEach(() => {
  setOnlineQuestions(null);
  setOnlineSessionFactory(null);
  resetOnlineRoom();
  resetPlatform();
  removeFakeDom();
});

describe('a page made of the online blocks', () => {
  it('every block is a part with an element, its items, an update and a dispose', () => {
    const blocks = [
      onlineConnectionBlock(app), roomListBlock(app), openRoomBlock(app), codeJoinBlock(app), roomHeadBlock(app), roomSeatsBlock(app), roomBriefingBlock(app), roomActionsBlock(app),
    ];
    for (const block of blocks) {
      expect(block.el).toBeTruthy();
      expect(Array.isArray(block.items)).toBe(true);
      expect(typeof block.update).toBe('function');
      expect(typeof block.dispose).toBe('function');
      block.dispose();
    }
  });

  it('plays join, ready and leave through the blocks, following the session by itself', async () => {
    await session.connect(DEFAULT_SERVER);
    const head = roomHeadBlock(app);
    const seats = roomSeatsBlock(app);
    const actions = roomActionsBlock(app);
    // Out of a room the room's parts are hidden.
    expect(head.el.hidden).toBe(true);
    expect(seats.el.hidden).toBe(true);
    expect(actions.ready.hidden).toBe(true);

    // The relay seats the player as a guest; the parts follow without a call from the page.
    relay.say({ type: 'room_update', room: roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben')] }), you: { playerId: 1, host: false } });
    expect(head.el.hidden).toBe(false);
    expect(seats.el.hidden).toBe(false);
    expect(part(head.el, 'room-code').textContent).toContain('K7QX');
    expect(parts(seats.el, 'seat').map((seat) => seat.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Ada'), expect.stringContaining('Ben')]));

    // Ready goes to the relay through the same function an extension can call.
    expect(actions.ready.hidden).toBe(false);
    click(actions.ready);
    expect(relay.of('ready')).toEqual([expect.objectContaining({ ready: true })]);
    relay.say({ type: 'room_update', room: roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben', true)] }), you: { playerId: 1, host: false } });
    expect(actions.ready.textContent).toBe(t('multiplayer.unready'));

    // Leaving sends the message and empties the room; the parts hide again.
    click(actions.leave);
    expect(relay.of('leave_room')).toHaveLength(1);
    expect(head.el.hidden).toBe(true);
    expect(seats.el.hidden).toBe(true);
    for (const block of [head, seats, actions]) block.dispose();
  });

  it('a block that is disposed stops following the session', async () => {
    await session.connect(DEFAULT_SERVER);
    const head = roomHeadBlock(app);
    head.dispose();
    relay.say({ type: 'room_update', room: roomOf(), you: { playerId: 0, host: true } });
    expect(head.el.hidden).toBe(true);
  });
});

describe('the names a page can rely on', () => {
  /** The names a block draws, in the states a page meets it in. */
  const drawn = (block: { el: object }) => new Set(walk(block.el).map(partName).filter(Boolean));

  it('joins and watches a room of ten from the list, and keeps one past the ceiling closed', async () => {
    await session.connect(DEFAULT_SERVER);
    const list = roomListBlock(app);
    const listed = (maxPlayers: number) => ({ id: 'K7QX', name: 'Ada', host: 'Ada', number: 1, symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', mayhem: 0, players: 7, cpus: 0, maxPlayers, locked: false, status: 'waiting', spectators: 0 });
    const show = (maxPlayers: number) => relay.say({ type: 'lobby_update', rooms: [listed(maxPlayers)], maxSeats: 10 } as ServerMessage);
    const buttons = () => ['room-join', 'room-watch'].map((name) => part(list.el, name) as FakeElement & { disabled: boolean });

    show(11);
    expect(buttons().map((b) => b.disabled)).toEqual([true, true]);

    show(10);
    const [join, watch] = buttons();
    expect([join.disabled, watch.disabled]).toEqual([false, false]);
    click(join);
    await vi.waitFor(() => expect(relay.of('join_room')).toHaveLength(1));
    click(watch);
    await vi.waitFor(() => expect(relay.of('join_room')).toHaveLength(2));
    const [joined, watched] = relay.of('join_room');
    expect(joined).toMatchObject({ roomId: 'K7QX' });
    expect(joined.spectate).toBeFalsy();
    expect(watched).toMatchObject({ roomId: 'K7QX', spectate: true });
    list.dispose();
  });

  it('every data-part a part lists is drawn by it', async () => {
    // Out of a room, not connected, then connected: the blocks of the lobby's pages.
    const lobby = {
      connection: onlineConnectionBlock(app), roomList: roomListBlock(app), openRoom: openRoomBlock(app), codeJoin: codeJoinBlock(app),
    };
    const found = new Map<string, Set<string>>();
    const collect = (blocks: Record<string, { el: object }>) => {
      for (const [name, block] of Object.entries(blocks)) found.set(name, new Set([...(found.get(name) ?? []), ...drawn(block)]));
    };
    collect(lobby);
    await session.connect(DEFAULT_SERVER);
    relay.say({ type: 'lobby_update', rooms: [{ id: 'K7QX', name: 'Ada', host: 'Ada', number: 1, symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', mayhem: 0, players: 1, cpus: 0, maxPlayers: 4, locked: false, status: 'waiting', spectators: 0 }] } as ServerMessage);
    collect(lobby);
    // In a room, as its host with a guest and a CPU seat.
    relay.say({ type: 'room_update', room: roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben'), { ...player(2, 'Newton', true), cpu: 'medium' } as never] }), you: { playerId: 0, host: true } });
    const room = { roomHead: roomHeadBlock(app), roomSeats: roomSeatsBlock(app), roomBriefing: roomBriefingBlock(app), roomActions: roomActionsBlock(app) };
    collect(room);
    const missing = Object.entries(BLOCK_PARTS).flatMap(([name, names]) => (name === 'dialogs' ? [] : names.filter((part) => !(found.get(name) ?? new Set()).has(part)).map((part) => `${name}:${part}`)));
    expect(missing).toEqual([]);
  });

  it('draws no name that is not listed', async () => {
    const listed = new Set(Object.values(BLOCK_PARTS).flat() as string[]);
    await session.connect(DEFAULT_SERVER);
    relay.say({ type: 'room_update', room: roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben')] }), you: { playerId: 0, host: true } });
    const blocks = [onlineConnectionBlock(app), roomHeadBlock(app), roomSeatsBlock(app), roomBriefingBlock(app), roomActionsBlock(app)];
    for (const block of blocks) for (const name of drawn(block)) expect({ name, listed: listed.has(name as string) }).toEqual({ name, listed: true });
  });

  it('lists the custom properties with what they stand for', () => {
    expect(Object.keys(BLOCK_PROPERTIES).sort()).toEqual(['--lobby-code-color', '--lobby-gap', '--lobby-hint-color', '--lobby-radius', '--lobby-ready-color']);
    for (const meaning of Object.values(BLOCK_PROPERTIES)) expect(meaning.length).toBeGreaterThan(10);
  });
});

describe('blocks in any container', () => {
  it('draws the picture of the code field as the code-art part, and leaves it out on request', () => {
    const withArt = codeJoinBlock(app);
    expect(parts(withArt.el, 'code-art')).toHaveLength(1);
    const alone = codeJoinBlock(app, { art: false });
    expect(parts(alone.el, 'code-art')).toHaveLength(0);
    expect(parts(alone.el, 'code-input')).toHaveLength(1);
    withArt.dispose();
    alone.dispose();
  });

  describe('a game without preset cards', () => {
    let host: ExtensionHost;
    beforeEach(() => {
      const mode = {
        id: 'arena', title: { de: 'Arena', en: 'Arena' }, hint: { de: 'Ein Spiel', en: 'A game' }, family: 'classic' as const, hidePresets: true,
        create: (settings: never, options: never) => new ClassicMatch(settings, options),
      };
      host = new ExtensionHost({ app: {} as App, extensions: [defineExtension({ id: 'my-ext', title: { de: 'Beispiel', en: 'Example' }, description: { de: 'Beispiel', en: 'Example' }, gameModes: [mode] })] });
      host.start();
    });
    afterEach(() => {
      for (const id of registeredGameModes()) unregisterGameMode(id);
      for (const id of registeredRuleIds()) unregisterRule(id);
    });

    it('draws the preset-cards part hidden and empty, so the column keeps no height for nothing', async () => {
      await session.connect(DEFAULT_SERVER);
      saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), gameMode: 'my-ext:arena' });
      relay.say({ type: 'room_update', room: roomOf({ gameMode: 'my-ext:arena' as never, players: [player(0, 'Ben', true)] }), you: { playerId: 0, host: true } });
      const briefing = roomBriefingBlock(app);
      const cards = part(briefing.el, 'preset-cards');
      expect(cards.hidden).toBe(true);
      expect(cards.children).toHaveLength(0);
      briefing.dispose();
    });

    it('still draws the cards for a game that has presets', async () => {
      await session.connect(DEFAULT_SERVER);
      relay.say({ type: 'room_update', room: roomOf({ players: [player(0, 'Ben', true)] }), you: { playerId: 0, host: true } });
      const briefing = roomBriefingBlock(app);
      const cards = part(briefing.el, 'preset-cards');
      expect(cards.hidden).toBeFalsy();
      expect(cards.children.length).toBeGreaterThan(0);
      briefing.dispose();
    });
  });

  describe('connectOnline', () => {
    const remember = (autoConnect: boolean) => saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), autoConnect });

    it('connects the way the lobby does on opening when the player was connected before', async () => {
      remember(true);
      const result = await connectOnline(app, { quiet: true });
      expect(result).toEqual({ ok: true });
      expect(session.connected).toBe(true);
    });

    it('does nothing for a quiet call when the player was not connected before', async () => {
      remember(false);
      const result = await connectOnline(app, { quiet: true });
      expect(result).toEqual({ ok: false, reason: 'declined', message: '' });
      expect(session.connected).toBe(false);
    });

    it('connects whenever it is called without quiet, and remembers it', async () => {
      remember(false);
      expect(await connectOnline(app)).toEqual({ ok: true });
      expect(session.connected).toBe(true);
      expect(loadLobbyPrefs(DEFAULT_SERVER).autoConnect).toBe(true);
    });

    it('does nothing more while connected or connecting', async () => {
      remember(true);
      const connect = vi.spyOn(session, 'connect');
      const first = connectOnline(app, { quiet: true });
      const second = connectOnline(app, { quiet: true });
      expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }]);
      expect(await connectOnline(app, { quiet: true })).toEqual({ ok: true });
      expect(connect).toHaveBeenCalledTimes(1);
    });

    it('asks nobody when online is off and a quiet call is made', async () => {
      setOnline(false);
      remember(true);
      const consent = vi.fn(async () => true);
      setOnlineQuestions({ consent });
      expect(await connectOnline(app, { quiet: true })).toEqual({ ok: false, reason: 'declined', message: '' });
      expect(consent).not.toHaveBeenCalled();
      expect(session.connected).toBe(false);
    });

    it('says why when the relay cannot be reached', async () => {
      remember(true);
      relay.connect = async () => { throw new Error('refused'); };
      const result = await connectOnline(app, { quiet: true });
      expect(result.ok).toBe(false);
      expect(session.connected).toBe(false);
      expect(loadLobbyPrefs(DEFAULT_SERVER).autoConnect).toBe(false);
    });

    it('lets the connection block of the page wait for it instead of showing its card', async () => {
      remember(true);
      const pending = connectOnline(app, { quiet: true });
      const connection = onlineConnectionBlock(app);
      expect(part(connection.el, 'connect-card').hidden).toBe(true);
      await pending;
      expect(session.connected).toBe(true);
      expect(part(connection.el, 'connect-card').hidden).toBe(true);
      connection.dispose();
    });
  });
});

describe('the list, the form and the code field while the player waits in a room', () => {
  const listed = (id: string, name: string, number: number) => ({ id, name, host: name, number, symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', mayhem: 0, players: 1, cpus: 0, maxPlayers: 4, locked: false, status: 'waiting', spectators: 0 });
  const rows = (el: object) => parts(el, 'room-row');
  /** How many lists were asked for since the player sat down in the room. */
  let askedInRoom = 0;
  const inWaitingRoom = async (change: Partial<RoomInfo> = {}) => {
    await session.connect(DEFAULT_SERVER);
    relay.say({ type: 'lobby_update', rooms: [listed('K7QX', 'Ada', 1), listed('ZZ99', 'Grace', 2)] } as ServerMessage);
    const before = relay.of('lobby').length;
    relay.say({ type: 'room_update', room: roomOf(change), you: { playerId: 0, host: true } });
    askedInRoom = relay.of('lobby').length - before;
  };

  it('hide in a room, as they always did, and ask the relay for nothing there', async () => {
    const blocks = [roomListBlock(app), openRoomBlock(app), codeJoinBlock(app)];
    await inWaitingRoom();
    for (const block of blocks) expect(block.el.hidden).toBe(true);
    // The room is not a place to ask for the list.
    expect(askedInRoom).toBe(0);
    for (const block of blocks) block.dispose();
  });

  it('stay shown with `inRoom`, and the list draws the rows of the list, the player\'s own room marked and not offered', async () => {
    const list = roomListBlock(app, { inRoom: true });
    const open = openRoomBlock(app, { inRoom: true });
    const code = codeJoinBlock(app, { inRoom: true });
    await inWaitingRoom();
    for (const block of [list, open, code]) expect(block.el.hidden).toBe(false);
    // Asked for in the room, once.
    expect(askedInRoom).toBe(1);
    relay.say({ type: 'lobby_update', rooms: [listed('K7QX', 'Ada', 1), listed('ZZ99', 'Grace', 2), listed('AB12', 'Linus', 3)], live: true } as ServerMessage);
    expect(rows(list.el).map((row) => row.attributes.get('data-room'))).toEqual(['K7QX', 'ZZ99', 'AB12']);
    const own = rows(list.el)[0];
    expect(own.attributes.has('data-yours')).toBe(true);
    expect(parts(own, 'room-join')).toHaveLength(0);
    expect(parts(own, 'room-watch')).toHaveLength(0);
    expect(parts(rows(list.el)[1], 'room-join')).toHaveLength(1);
    // The list follows what the relay sends.
    relay.say({ type: 'lobby_update', rooms: [listed('K7QX', 'Ada', 1)] } as ServerMessage);
    expect(rows(list.el)).toHaveLength(1);
    for (const block of [list, open, code]) block.dispose();
  });

  it('hide again while a game is on or in a tournament\'s match, and the list is not asked for there', async () => {
    const list = roomListBlock(app, { inRoom: true });
    const open = openRoomBlock(app, { inRoom: true });
    await inWaitingRoom({ status: 'playing' });
    expect(list.el.hidden).toBe(true);
    expect(open.el.hidden).toBe(true);
    expect(askedInRoom).toBe(0);
    relay.say({ type: 'room_update', room: roomOf({ tournament: true } as Partial<RoomInfo>), you: { playerId: 0, host: true } });
    expect(list.el.hidden).toBe(true);
    list.dispose();
    open.dispose();
  });

  it('tell the relay to stop when the page lets go of the list', async () => {
    const list = roomListBlock(app, { inRoom: true });
    await inWaitingRoom();
    relay.say({ type: 'lobby_update', rooms: [], live: true } as ServerMessage);
    list.dispose();
    expect(relay.of('lobby_stop')).toHaveLength(1);
  });

  it('join another room from a row after asking the player to leave this one', async () => {
    const asked: string[] = [];
    setOnlineQuestions({ leave: async (_app, { room, other }) => { asked.push(`${room}>${other}`); return true; } });
    const list = roomListBlock(app, { inRoom: true });
    await inWaitingRoom();
    relay.say({ type: 'lobby_update', rooms: [listed('K7QX', 'Ada', 1), listed('ZZ99', 'Grace', 2)], live: true } as ServerMessage);
    click(part(rows(list.el)[1], 'room-join'));
    await vi.waitFor(() => expect(relay.of('join_room')).toHaveLength(1));
    expect(asked).toEqual(["Ada's room>Grace"]);
    expect(relay.sent.map((message) => message.type)).toEqual(expect.arrayContaining(['leave_room', 'join_room']));
    expect(relay.sent.findIndex((message) => message.type === 'leave_room')).toBeLessThan(relay.sent.findIndex((message) => message.type === 'join_room'));
    expect(relay.of('join_room')[0]).toMatchObject({ roomId: 'ZZ99' });
    list.dispose();
  });

  it('stay in the room when the player says no', async () => {
    setOnlineQuestions({ leave: async () => false });
    const open = openRoomBlock(app, { inRoom: true });
    await inWaitingRoom();
    click(open.create);
    await Promise.resolve();
    await Promise.resolve();
    expect(relay.of('leave_room')).toEqual([]);
    expect(relay.of('create_room')).toEqual([]);
    expect(session.room?.id).toBe('K7QX');
    open.dispose();
  });

  it('open a room from the form after asking, and leave the old one first', async () => {
    setOnlineQuestions({ leave: async () => true });
    const open = openRoomBlock(app, { inRoom: true });
    await inWaitingRoom();
    click(open.create);
    await vi.waitFor(() => expect(relay.of('create_room')).toHaveLength(1));
    expect(relay.sent.findIndex((message) => message.type === 'leave_room')).toBeLessThan(relay.sent.findIndex((message) => message.type === 'create_room'));
    open.dispose();
  });
});

describe('a lobby locked to a mode, opened with values for its rules', () => {
  const DUEL = 'my-ext:duel';
  const OBJECTIVE = 'my-ext:objective';
  beforeEach(() => {
    new ExtensionHost({
      app: {} as App,
      extensions: [defineExtension({
        id: 'my-ext', title: { de: 'Beispiel', en: 'Example' }, description: { de: 'Beispiel', en: 'Example' },
        gameModes: [{ id: 'duel', title: { de: 'Duell', en: 'Duel' }, hint: { de: 'Ein Spiel', en: 'A game' }, family: 'classic' as const, create: (settings, options) => new ClassicMatch(settings, options) }],
        rules: [{ id: 'objective', kind: 'choice', default: 0, options: [0, 1, 2], label: { de: 'Ziel', en: 'Objective' }, hint: { de: 'Was zählt.', en: 'What counts.' }, group: 'match', modes: [DUEL] },
          { id: 'wild', kind: 'flag', default: false, options: [], label: { de: 'Wild', en: 'Wild' }, hint: { de: 'Wild.', en: 'Wild.' }, group: 'twists' },
        ],
      })],
    }).start();
  });
  afterEach(() => {
    for (const id of registeredGameModes()) unregisterGameMode(id);
    for (const id of registeredRuleIds()) unregisterRule(id);
  });

  /** The briefing of a lobby opened with these options, as the lobby screen makes it. */
  const open = (options: Parameters<typeof lobbyExtra>[0]) => {
    const context = createLobbyContext(app, session, { lock: options?.mode ?? null, extra: lobbyExtra(options) });
    return { context, briefing: roomBriefingBlock(app, { context, picker: false }) };
  };

  it('starts the room it opens on those values', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ben', rules: { ...defaultRoomRules(), mayhem: 2 } });
    const { context, briefing } = open({ mode: DUEL, extra: { [OBJECTIVE]: 1, 'my-ext:wild': true } });
    expect(context.prefs.gameMode).toBe(DUEL);
    expect(context.prefs.rules.extra).toEqual({ [OBJECTIVE]: 1, 'my-ext:wild': true });
    expect(createRoomOptions(context.prefs, 'Ben', 'Room', '').rules.extra).toEqual({ [OBJECTIVE]: 1, 'my-ext:wild': true });
    expect(parts(briefing.el, 'preset-cards')[0]?.hidden).toBeFalsy();
    briefing.dispose();
    context.dispose();
  });

  it('leaves the saved rules of the player as they were, also when the lobby saves', () => {
    const own = { ...defaultRoomRules(), mayhem: 2 };
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ben', gameMode: 'solar', rules: own });
    const before = loadLobbyPrefs(DEFAULT_SERVER);
    const { context, briefing } = open({ mode: DUEL, extra: { [OBJECTIVE]: 2 } });
    context.prefs.capacity = 3;
    context.save();
    const after = loadLobbyPrefs(DEFAULT_SERVER);
    expect(after.gameMode).toBe('solar');
    expect(after.rules).toEqual(before.rules);
    expect(after.rules.extra).toBeUndefined();
    expect(after.capacity).toBe(3);
    briefing.dispose();
    context.dispose();
  });

  it('starts on the same values again when the game restarts in the same mode, and on none for a lobby without values', () => {
    const { context, briefing } = open({ mode: DUEL, extra: { [OBJECTIVE]: 1 } });
    briefing.startGame();
    expect(context.prefs.rules.extra).toEqual({ [OBJECTIVE]: 1 });
    briefing.dispose();
    context.dispose();
    const plain = open({ mode: DUEL });
    expect(plain.context.prefs.rules.extra).toBeUndefined();
    plain.briefing.dispose();
    plain.context.dispose();
  });

  it('starts the room on a rule that is no rule of the mode with the default, and leaves the rest', () => {
    const { context, briefing } = open({ mode: DUEL, extra: { 'my-ext:gone': true, [OBJECTIVE]: 1 } });
    expect(context.prefs.rules.extra).toEqual({ [OBJECTIVE]: 1 });
    briefing.dispose();
    context.dispose();
  });
});
