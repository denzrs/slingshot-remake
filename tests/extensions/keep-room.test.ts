import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { defaultRoomRules } from '../../src/data/roomRules';
import { onlineRoom, onOnlineRoomChange, setKeepRoomInMenu } from '../../src/extensions/api';
import { MultiplayerSession, type Transport } from '../../src/net/multiplayer';
import type { RoomInfo, ServerMessage } from '../../src/net/net';
import { setLang } from '../../src/platform/i18n';
import { bindOnlineRoom, canKeepRoom, keepRoomInMenu, leaveRoomForMenu, resetOnlineRoom } from '../../src/ui/lobby/keep-room';
import type { App } from '../../src/ui/screens';
import { badgeKey, roomBadge } from '../../src/ui/screens/room-badge';

/** A relay that says what a test tells it to, and keeps what the client sent. */
function fakeTransport(): Transport & { say(message: ServerMessage): void; sent: { type: string; [key: string]: unknown }[] } {
  let listener: (message: ServerMessage) => void = () => {};
  const sent: { type: string; [key: string]: unknown }[] = [];
  return {
    address: 'ws://fake',
    setAddress() {},
    async connect() {},
    onMessage(next) { listener = next; },
    send(message) { sent.push(message as { type: string }); },
    close() {},
    say: (message) => listener(message),
    sent,
  };
}

const player = (id: number, name: string, ready = false) => ({ id, name, avatar: 'rocket' as const, ready, team: 0 as const, cpu: null });
const roomOf = (change: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'abc', name: 'Ada\'s room', number: 1, visibility: 'public', symbol: 'planet', color: 'teal', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(),
  maxPlayers: 4, status: 'waiting', locked: false, players: [player(0, 'Ada', true), player(1, 'Ben')], spectators: [], ...change,
} as RoomInfo);

let transport: ReturnType<typeof fakeTransport>;
let session: MultiplayerSession;
let started: unknown[];
/** The relay puts the player into a room: as its host (seat 0) or as a guest (seat 1). */
const enter = (room: RoomInfo, you: { playerId: number; host: boolean; spectator?: boolean } = { playerId: 1, host: false }) => transport.say({ type: 'room_update', room, you });
const app = (): Pick<App, 'toTitle'> & { titles: number } => {
  const spy = { titles: 0, toTitle() { spy.titles++; } };
  return spy;
};

beforeEach(() => {
  setLang('en');
  started = [];
  transport = fakeTransport();
  session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted: (match) => { started.push(match); }, matchRestarted() {}, matchEnded() {} }, transport);
  bindOnlineRoom(session);
});
afterEach(resetOnlineRoom);

describe('what an extension reads of the room the player is in', () => {
  it('is nothing outside a room, and nothing before there is a session', () => {
    expect(onlineRoom()).toBeNull();
    resetOnlineRoom();
    expect(onlineRoom()).toBeNull();
  });

  it('says which room, its game, whether the player hosts it, how full it is and whether it waits', () => {
    enter(roomOf(), { playerId: 1, host: false });
    expect(onlineRoom()).toMatchObject({ id: 'abc', name: 'Ada\'s room', gameMode: 'classic', host: false, players: 2, maxPlayers: 4, waiting: true, tournament: false });
    enter(roomOf({ status: 'playing', gameMode: 'solar' }), { playerId: 0, host: true });
    expect(onlineRoom()).toMatchObject({ gameMode: 'solar', host: true, waiting: false });
  });

  it('does not make a spectator a host, and names a tournament\'s room', () => {
    enter(roomOf({ tournament: true }), { playerId: -1, host: true, spectator: true });
    expect(onlineRoom()).toMatchObject({ host: false, tournament: true });
  });

  it('tells a listener when the room changes, and not for the rest of what the session hears', () => {
    let told = 0;
    const stop = onOnlineRoomChange(() => told++);
    enter(roomOf());
    expect(told).toBe(1);
    // The same room again, and a line in the chat: nothing a section shows is different.
    enter(roomOf());
    transport.say({ type: 'chat', id: 0, spectator: false, name: 'Ada', text: 'hi' });
    expect(told).toBe(1);
    // Somebody joins, the host switches the game, the room is left.
    enter(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben'), player(2, 'Cy')] }));
    expect(told).toBe(2);
    enter(roomOf({ gameMode: 'horizon' }));
    expect(told).toBe(3);
    session.leaveRoom();
    expect(told).toBe(4);
    expect(onlineRoom()).toBeNull();
    stop();
    enter(roomOf());
    expect(told).toBe(4);
  });

  it('keeps telling the others when a listener throws', () => {
    const quiet = console.error;
    console.error = () => {};
    let told = 0;
    onOnlineRoomChange(() => { throw new Error('boom'); });
    onOnlineRoomChange(() => told++);
    enter(roomOf());
    console.error = quiet;
    expect(told).toBe(1);
  });
});

describe('a build that does not keep the room', () => {
  it('is the default: nothing is kept, and there is no badge', () => {
    expect(keepRoomInMenu()).toBe(false);
    enter(roomOf());
    expect(canKeepRoom(session)).toBe(false);
    expect(roomBadge(app() as unknown as App)).toBeNull();
    expect(badgeKey()).toBe('');
  });
});

describe('a build that keeps the room while the player browses the menu', () => {
  beforeEach(() => setKeepRoomInMenu(true));

  it('keeps a waiting room that is no tournament\'s, and nothing else', () => {
    expect(canKeepRoom(session)).toBe(false);
    enter(roomOf());
    expect(canKeepRoom(session)).toBe(true);
    enter(roomOf({ tournament: true }));
    expect(canKeepRoom(session)).toBe(false);
    enter(roomOf({ status: 'playing' }));
    expect(canKeepRoom(session)).toBe(false);
  });

  it('goes to the title screen with the room and the connection kept, and a ready guest is not ready any more', () => {
    enter(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben', true)] }), { playerId: 1, host: false });
    const page = app();
    leaveRoomForMenu(session, page);
    expect(page.titles).toBe(1);
    expect(transport.sent).toContainEqual({ type: 'ready', ready: false });
    expect(transport.sent.some((message) => message.type === 'leave_room')).toBe(false);
    expect(session.room?.id).toBe('abc');
  });

  it('sends nothing for a guest who was not ready, or for the host', () => {
    enter(roomOf(), { playerId: 1, host: false });
    leaveRoomForMenu(session, app());
    enter(roomOf(), { playerId: 0, host: true });
    leaveRoomForMenu(session, app());
    expect(transport.sent).toEqual([]);
  });

  it('shows the way back as a badge with the room\'s name, in the language of the player', () => {
    enter(roomOf());
    const page = { ...app(), openLobby: () => { page.opened++; }, opened: 0 };
    const badge = roomBadge(page as unknown as App);
    expect(badge).toMatchObject({ kind: 'action', section: 'room', label: 'In a room · Ada\'s room' });
    expect(badge?.kind === 'action' && badge.hidden?.()).toBe(false);
    if (badge?.kind === 'action') badge.run();
    expect(page.opened).toBe(1);
    setLang('de');
    expect(roomBadge(page as unknown as App)).toMatchObject({ label: 'Im Raum · Ada\'s room' });
    // Gone with the room, and none for a tournament's.
    session.leaveRoom();
    expect(badge?.kind === 'action' && badge.hidden?.()).toBe(true);
    expect(roomBadge(page as unknown as App)).toBeNull();
    enter(roomOf({ tournament: true }));
    expect(roomBadge(page as unknown as App)).toBeNull();
  });

  it('starts the match the host starts for a guest who is on the title screen', () => {
    enter(roomOf(), { playerId: 1, host: false });
    leaveRoomForMenu(session, app());
    enter(roomOf({ status: 'playing' }), { playerId: 1, host: false });
    transport.say({
      type: 'game_start', roomId: 'abc', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(), hostId: 0, seed: 7,
      players: [{ id: 0, name: 'Ada', avatar: 'rocket', team: 0, cpu: null }, { id: 1, name: 'Ben', avatar: 'rocket', team: 0, cpu: null }],
    });
    expect(started).toHaveLength(1);
    expect(session.match).toBe(started[0]);
  });

  it('leaves the room for "Raum verlassen", as it always did', () => {
    enter(roomOf());
    session.leaveRoom();
    expect(transport.sent.some((message) => message.type === 'leave_room')).toBe(true);
    expect(session.room).toBeNull();
    expect(canKeepRoom(session)).toBe(false);
  });
});
