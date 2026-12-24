import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { defaultRoomRules } from '../../src/data/roomRules';
import { saveLobbyPrefs, loadLobbyPrefs } from '../../src/data/lobbyPrefs';
import {
  onlineConnection, onlineRoom, onlineRooms, onlineRoomsStatus, onOnlineConnectionChange, onOnlineRoomChange, onOnlineRoomsChange, watchOnlineRooms,
} from '../../src/extensions/api';
import { MultiplayerSession, DEFAULT_SERVER, type Transport } from '../../src/net/multiplayer';
import type { LobbyRoom, RoomInfo, ServerMessage } from '../../src/net/net';
import { setLang } from '../../src/platform/i18n';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { bindOnlineRoom, resetOnlineRoom } from '../../src/ui/lobby/keep-room';

/** A relay that says what a test tells it to, keeps what the client sent, and can refuse the connection. */
function fakeTransport(): Transport & { say(message: ServerMessage): void; sent: { type: string; [key: string]: unknown }[]; refuse: boolean } {
  let listener: (message: ServerMessage) => void = () => {};
  const transport = {
    address: 'ws://relay.example:8080',
    refuse: false,
    sent: [] as { type: string; [key: string]: unknown }[],
    setAddress(address: string) { transport.address = address; },
    async connect() { if (transport.refuse) throw new Error('refused'); },
    onMessage(next: (message: ServerMessage) => void) { listener = next; },
    send(message: unknown) { transport.sent.push(message as { type: string }); },
    close() {},
    say: (message: ServerMessage) => listener(message),
  };
  return transport as never;
}

const player = (id: number, name: string, ready = false, change: Partial<RoomInfo['players'][number]> = {}) => ({ id, name, avatar: 'rocket' as const, ready, team: 0 as const, cpu: null, ...change });
const roomOf = (change: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'K7QX', name: 'Ada\'s room', number: 3, visibility: 'private', symbol: 'planet', color: 'teal', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(),
  maxPlayers: 4, status: 'waiting', locked: true, players: [player(0, 'Ada', true), player(1, 'Ben'), player(2, 'CPU', true, { cpu: 'medium' })], spectators: [{ id: 0, name: 'Cy' }], ...change,
} as RoomInfo);
const listing = (change: Partial<LobbyRoom> = {}): LobbyRoom => ({
  id: 'r1', name: 'First', host: 'Ada', number: 1, symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', mayhem: 0, players: 2, cpus: 0, maxPlayers: 4, locked: false, status: 'waiting', spectators: 0, ...change,
} as LobbyRoom);

let transport: ReturnType<typeof fakeTransport>;
let session: MultiplayerSession;
const lobbyRequests = () => transport.sent.filter((message) => message.type === 'lobby').length;
const connect = async () => {
  await session.connect('ws://relay.example:8080');
  transport.say({ type: 'lobby_update', rooms: [listing(), listing({ id: 'r2', name: 'Second', number: 2, status: 'playing', spectators: 20 })] });
};

beforeEach(() => {
  setPlatform({ storage: memoryStorage() });
  setLang('en');
  transport = fakeTransport();
  session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted() {}, matchRestarted() {}, matchEnded() {} }, transport);
  bindOnlineRoom(session);
});
afterEach(() => {
  resetOnlineRoom();
  resetPlatform();
});

describe('the list of open rooms', () => {
  it('is empty, and idle, before there is a connection', () => {
    expect(onlineRooms()).toEqual([]);
    expect(onlineRoomsStatus()).toBe('idle');
  });

  it('is the list the lobby shows, in its order, as plain data', async () => {
    await connect();
    const rooms = onlineRooms();
    expect(rooms.map((room) => room.id)).toEqual(['r1', 'r2']);
    expect(rooms[0]).toEqual({
      id: 'r1', number: 1, name: 'First', host: 'Ada', symbol: 'planet', color: '#ff8660', gameMode: 'classic', mode: 'ffa', mayhem: 0, players: 2, cpus: 0, maxPlayers: 4,
      locked: false, status: 'waiting', spectators: 0, yours: false, joinable: true, watchable: true,
    });
    // A running game is watched, not joined; a full stands are closed.
    expect(rooms[1]).toMatchObject({ status: 'playing', joinable: false, watchable: false });
    expect(onlineRoomsStatus()).toBe('loaded');
  });

  it('is a copy: changing what was read changes nothing', async () => {
    await connect();
    (onlineRooms() as unknown as { name: string }[])[0].name = 'changed';
    expect(onlineRooms()[0].name).toBe('First');
  });

  it('opens a room of ten to joining and watching, though the build opens rooms of six at the most', async () => {
    await session.connect('ws://relay.example:8080');
    transport.say({ type: 'lobby_update', rooms: [listing({ maxPlayers: 10 })], maxSeats: 10 });
    expect(onlineRooms()[0]).toMatchObject({ maxPlayers: 10, joinable: true, watchable: true });
    expect(session.seatLimit).toBe(6);
  });

  it('lets a person take the seat of a CPU in a full room, and not a seat of a room laid out for more ships than any build holds', async () => {
    await session.connect('ws://relay.example:8080');
    transport.say({ type: 'lobby_update', rooms: [listing({ players: 4, cpus: 1 }), listing({ id: 'r2', players: 4, cpus: 0 }), listing({ id: 'r3', maxPlayers: 99 })] });
    expect(onlineRooms().map((room) => room.joinable)).toEqual([true, false, false]);
  });

  it('tells a list that could not be loaded from an empty one', async () => {
    await session.connect('ws://relay.example:8080');
    expect(onlineRoomsStatus()).toBe('loading');
    transport.say({ type: 'error', message: 'Relay is busy' });
    expect(onlineRoomsStatus()).toBe('failed');
    transport.say({ type: 'lobby_update', rooms: [] });
    expect(onlineRoomsStatus()).toBe('loaded');
    expect(onlineRooms()).toEqual([]);
  });

  it('tells a listener when the list or its status changes, and stops when asked', async () => {
    let told = 0;
    const stop = onOnlineRoomsChange(() => told++);
    await session.connect('ws://relay.example:8080');
    const afterConnect = told;
    expect(afterConnect).toBeGreaterThan(0);
    transport.say({ type: 'lobby_update', rooms: [listing()] });
    expect(told).toBe(afterConnect + 1);
    transport.say({ type: 'lobby_update', rooms: [listing()] });
    expect(told).toBe(afterConnect + 1);
    transport.say({ type: 'lobby_update', rooms: [listing({ players: 3 })] });
    expect(told).toBe(afterConnect + 2);
    stop();
    transport.say({ type: 'lobby_update', rooms: [] });
    expect(told).toBe(afterConnect + 2);
  });

  it('keeps telling the others when a listener throws', async () => {
    const quiet = console.error;
    console.error = () => {};
    let told = 0;
    onOnlineRoomsChange(() => { throw new Error('boom'); });
    onOnlineRoomsChange(() => told++);
    await session.connect('ws://relay.example:8080');
    console.error = quiet;
    expect(told).toBeGreaterThan(0);
  });
});

describe('asking the relay for the list', () => {
  it('asks for nothing without a watcher', async () => {
    await connect();
    expect(lobbyRequests()).toBe(1); // the one the session sends on connecting, as it always did
    transport.say({ type: 'room_update', room: roomOf(), you: { playerId: 1, host: false } });
    session.leaveRoom();
    expect(onlineRoomsStatus()).toBe('loading');
    expect(lobbyRequests()).toBe(1);
    transport.say({ type: 'error', message: 'Relay is busy' });
    expect(lobbyRequests()).toBe(1);
  });

  it('asks once for a list that is not here, while a page shows it, and not again for each answer', async () => {
    await connect();
    transport.say({ type: 'room_update', room: roomOf(), you: { playerId: 1, host: false } });
    session.leaveRoom();
    const stop = watchOnlineRooms();
    expect(lobbyRequests()).toBe(2);
    transport.say({ type: 'lobby_update', rooms: [listing()] });
    transport.say({ type: 'lobby_update', rooms: [listing(), listing({ id: 'r2' })] });
    expect(lobbyRequests()).toBe(2);
    stop();
  });

  it('does not ask for a list that is loaded, and asks again for one that failed', async () => {
    await connect();
    const stop = watchOnlineRooms();
    expect(lobbyRequests()).toBe(1);
    stop();
    session.leaveRoom();
    transport.say({ type: 'error', message: 'Relay is busy' });
    const again = watchOnlineRooms();
    expect(lobbyRequests()).toBe(2);
    again();
  });

  it('stops being a watcher once, however often the function is called', async () => {
    await connect();
    const first = watchOnlineRooms();
    const second = watchOnlineRooms();
    first();
    first();
    // The second watcher is still there: the waiting room asks for the list, and leaving it puts the list back to be asked for.
    transport.say({ type: 'room_update', room: roomOf(), you: { playerId: 1, host: false } });
    expect(lobbyRequests()).toBe(2);
    session.leaveRoom();
    expect(lobbyRequests()).toBe(3);
    second();
  });
});

describe('the list in a waiting room', () => {
  const enter = (change: Partial<RoomInfo> = {}) => transport.say({ type: 'room_update', room: roomOf({ id: 'r1', ...change }), you: { playerId: 1, host: false } });
  const sent = (type: string) => transport.sent.filter((message) => message.type === type).length;

  it('is asked for by a watcher in a waiting room, once, and follows what the relay sends there', async () => {
    await connect();
    const stop = watchOnlineRooms();
    enter();
    expect(sent('lobby')).toBe(2);
    // The list the player had on entering stays until the answer comes.
    expect(onlineRoomsStatus()).toBe('loaded');
    transport.say({ type: 'lobby_update', rooms: [listing()], live: true });
    expect(onlineRoomsStatus()).toBe('loaded');
    let told = 0;
    const listen = onOnlineRoomsChange(() => told++);
    transport.say({ type: 'lobby_update', rooms: [listing(), listing({ id: 'r9', name: 'New', number: 9 })] });
    expect(onlineRooms().map((room) => room.id)).toEqual(['r1', 'r9']);
    expect(told).toBe(1);
    // Not asked again for each answer, and not again when the room changes.
    enter({ name: 'Renamed' });
    expect(sent('lobby')).toBe(2);
    listen();
    stop();
  });

  it('marks the room the player sits in and offers neither a seat nor the stands there', async () => {
    await connect();
    const stop = watchOnlineRooms();
    enter();
    transport.say({ type: 'lobby_update', rooms: [listing(), listing({ id: 'r2', name: 'Second', number: 2 })], live: true });
    expect(onlineRooms().map((room) => [room.id, room.yours, room.joinable, room.watchable])).toEqual([['r1', true, false, false], ['r2', false, true, true]]);
    stop();
  });

  it('is not asked for without a watcher, nor by a page that has nothing to show in a room', async () => {
    await connect();
    enter();
    expect(sent('lobby')).toBe(1);
    expect(onlineRoomsStatus()).toBe('idle');
  });

  it('tells the relay when the last watcher stops, and not before', async () => {
    await connect();
    const first = watchOnlineRooms();
    const second = watchOnlineRooms();
    enter();
    transport.say({ type: 'lobby_update', rooms: [listing()], live: true });
    first();
    expect(sent('lobby_stop')).toBe(0);
    second();
    second();
    expect(sent('lobby_stop')).toBe(1);
    expect(onlineRoomsStatus()).toBe('idle');
  });

  it('says nothing to a relay that answered the one list and did not keep it', async () => {
    await connect();
    const stop = watchOnlineRooms();
    enter();
    transport.say({ type: 'lobby_update', rooms: [listing()] });
    stop();
    expect(sent('lobby_stop')).toBe(0);
  });

  it('asks in no game and no tournament match room, stops when the room starts one, and asks again when it waits', async () => {
    await connect();
    const stop = watchOnlineRooms();
    enter({ status: 'playing' });
    expect(sent('lobby')).toBe(1);
    enter({ tournament: true } as Partial<RoomInfo>);
    expect(sent('lobby')).toBe(1);
    enter();
    expect(sent('lobby')).toBe(2);
    transport.say({ type: 'lobby_update', rooms: [listing()], live: true });
    enter({ status: 'playing' });
    expect(sent('lobby_stop')).toBe(1);
    enter();
    expect(sent('lobby')).toBe(3);
    stop();
  });

  it('forgets the request with the room: leaving needs no stop, and the next room is asked in anew', async () => {
    await connect();
    const stop = watchOnlineRooms();
    enter();
    transport.say({ type: 'lobby_update', rooms: [listing()], live: true });
    session.leaveRoom();
    expect(sent('lobby_stop')).toBe(0);
    expect(sent('lobby')).toBe(3);
    transport.say({ type: 'lobby_update', rooms: [listing()] });
    enter({ id: 'r2' });
    expect(sent('lobby')).toBe(4);
    stop();
  });
});

describe('the room with its seats', () => {
  const enter = (room = roomOf(), you: { playerId: number; host: boolean; spectator?: boolean } = { playerId: 1, host: false }) => transport.say({ type: 'room_update', room, you });

  it('says who sits where, who is ready, who is a CPU, which seat is the player\'s and which is the host\'s', () => {
    enter();
    const room = onlineRoom()!;
    expect(room).toMatchObject({ id: 'K7QX', code: 'K7QX', number: 3, visibility: 'private', locked: true, mode: 'ffa', host: false, you: { host: false, spectator: false } });
    expect(room.seats.map((seat) => [seat.id, seat.name, seat.ready, seat.cpu, seat.host, seat.you])).toEqual([
      [0, 'Ada', true, null, true, false],
      [1, 'Ben', false, null, false, true],
      [2, 'CPU', true, 'medium', false, false],
    ]);
    expect(room.seats[0].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(room.spectators).toEqual([{ id: 0, name: 'Cy' }]);
    expect(room.rules).toEqual(defaultRoomRules());
    expect(room.table).toEqual([]);
  });

  it('colours the seats of a team game by their team', () => {
    enter(roomOf({ mode: 'team', players: [player(0, 'Ada', true, { team: 0 }), player(1, 'Ben', false, { team: 1 })] }));
    const [first, second] = onlineRoom()!.seats;
    expect(first.color).not.toBe(second.color);
  });

  it('has no seat of its own for somebody in the stands', () => {
    enter(roomOf(), { playerId: -1, host: true, spectator: true });
    const room = onlineRoom()!;
    expect(room.seats.some((seat) => seat.you)).toBe(false);
    expect(room).toMatchObject({ host: false, you: { host: false, spectator: true } });
  });

  it('says what of the host\'s choice the table cannot play, in the briefing\'s words', () => {
    enter(roomOf({ table: { powerUps: [{ kind: 'shield', lacking: ['Ben'] }] } as RoomInfo['table'] }));
    expect(onlineRoom()!.table).toHaveLength(1);
    expect(onlineRoom()!.table[0]).toContain('Ben');
  });

  it('holds no password, token or secret of a seat', () => {
    enter(roomOf(), { playerId: 1, host: false, token: 'TOP-SECRET-TOKEN' } as never);
    const text = JSON.stringify(onlineRoom());
    expect(text).not.toMatch(/token|password|secret/i);
  });

  it('is a copy: changing it changes nothing', () => {
    enter();
    const room = onlineRoom()!;
    room.seats[0].name = 'changed';
    room.rules.rounds = 99;
    room.spectators.pop();
    expect(onlineRoom()!.seats[0].name).toBe('Ada');
    expect(onlineRoom()!.rules.rounds).toBe(defaultRoomRules().rounds);
    expect(onlineRoom()!.spectators).toHaveLength(1);
  });

  it('tells a listener when a seat gets ready or the rules change', () => {
    let told = 0;
    onOnlineRoomChange(() => told++);
    enter();
    expect(told).toBe(1);
    enter(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben', true), player(2, 'CPU', true, { cpu: 'medium' })] }));
    expect(told).toBe(2);
    enter(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben', true), player(2, 'CPU', true, { cpu: 'medium' })], rules: { ...defaultRoomRules(), rounds: 9 } }));
    expect(told).toBe(3);
  });
});

describe('the connection', () => {
  it('is off before one is made, and says the name the player chose', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ada' });
    expect(onlineConnection()).toEqual({ state: 'off', name: 'Ada', relay: '' });
  });

  it('goes through connecting to connected, and shows the relay without its scheme', async () => {
    const states: string[] = [];
    onOnlineConnectionChange(() => states.push(onlineConnection().state));
    await session.connect('ws://relay.example:8080');
    expect(states).toEqual(['connecting', 'connected']);
    expect(onlineConnection().relay).toBe('relay.example:8080');
    session.disconnect();
    expect(onlineConnection()).toMatchObject({ state: 'off', relay: '' });
  });

  it('is failed after an attempt that did not work, until the next one or a disconnect', async () => {
    transport.refuse = true;
    await expect(session.connect('ws://relay.example:8080')).rejects.toThrow();
    expect(onlineConnection().state).toBe('failed');
    transport.refuse = false;
    await session.connect('ws://relay.example:8080');
    expect(onlineConnection().state).toBe('connected');
  });

  it('tells a listener when the name changes', () => {
    let told = 0;
    onOnlineConnectionChange(() => told++);
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ada' });
    expect(told).toBe(1);
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ada' });
    expect(told).toBe(1);
    saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ben' });
    expect(told).toBe(2);
  });

  it('is off, with the name, without a session', () => {
    resetOnlineRoom();
    expect(onlineConnection().state).toBe('off');
  });
});
