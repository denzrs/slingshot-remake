import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRoomRules } from '../../src/data/roomRules';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { setOnline } from '../../src/data/online';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import {
  codeJoinBlock, ONLINE_BLOCK_PARTS as BLOCK_PARTS, ONLINE_BLOCK_PROPERTIES as BLOCK_PROPERTIES, onlineConnectionBlock, openRoomBlock, roomActionsBlock, roomBriefingBlock, roomHeadBlock, roomListBlock, roomSeatsBlock,
} from '../../src/extensions/api';
import { DEFAULT_SERVER, MultiplayerSession, type Transport } from '../../src/net/multiplayer';
import type { RoomInfo, ServerMessage } from '../../src/net/net';
import { setLang, t } from '../../src/platform/i18n';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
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
