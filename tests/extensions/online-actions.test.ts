import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultRoomRules } from '../../src/data/roomRules';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { setOnline } from '../../src/data/online';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import {
  addOnlineCpu, createOnlineRoom, joinOnlineRoom, leaveOnlineRoom, onlineRoom, removeOnlineCpu, setOnlineCpu, setOnlineReady, setOnlineRoomLook, setOnlineRoomMode, setOnlineRoomRules,
  setOnlineTeam, startOnlineGame,
} from '../../src/extensions/api';
import { DEFAULT_SERVER, MultiplayerSession, type Transport } from '../../src/net/multiplayer';
import type { RoomInfo, ServerMessage } from '../../src/net/net';
import { setLang, t } from '../../src/platform/i18n';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { bindOnlineRoom, resetOnlineRoom } from '../../src/ui/lobby/keep-room';
import { setOnlineQuestions } from '../../src/ui/lobby/online-actions';
import type { App } from '../../src/ui/screens';

type Sent = { type: string; [key: string]: unknown };

/** A relay that answers what the client sends as a test says, and can refuse the connection. */
function fakeRelay() {
  let listener: (message: ServerMessage) => void = () => {};
  const relay = {
    address: 'ws://relay.example:8080',
    refuse: false,
    sent: [] as Sent[],
    /** What the relay says to a message; nothing by default. */
    react: (_message: Sent): void => {},
    setAddress(address: string) { relay.address = address; },
    async connect() { if (relay.refuse) throw new Error('refused'); },
    onMessage(next: (message: ServerMessage) => void) { listener = next; },
    send(message: unknown) { relay.sent.push(message as Sent); relay.react(message as Sent); },
    close() {},
    say: (message: ServerMessage) => listener(message),
    of: (type: string) => relay.sent.filter((message) => message.type === type),
  };
  return relay as typeof relay & Transport;
}

const player = (id: number, name: string, ready = false, change: Partial<RoomInfo['players'][number]> = {}) => ({ id, name, avatar: 'rocket' as const, ready, team: 0 as const, cpu: null, ...change });
const roomOf = (change: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'K7QX', name: 'Ada\'s room', number: 1, visibility: 'public', symbol: 'planet', color: '#ff8660', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(),
  maxPlayers: 4, status: 'waiting', locked: false, players: [player(0, 'Ada', true)], spectators: [], ...change,
} as RoomInfo);

let relay: ReturnType<typeof fakeRelay>;
let session: MultiplayerSession;
const app = {} as App;
/** What the player answers when asked; each list is used up in order. */
let answers: { consent: boolean[]; name: (string | null)[]; password: (string | null)[]; leave: boolean[]; asked: string[] };

/** The relay seats the player in `room` as guest 1, or as host 0. */
const seat = (room: RoomInfo, you = { playerId: 1, host: false }) => relay.say({ type: 'room_update', room, you });

beforeEach(() => {
  setPlatform({ storage: memoryStorage() });
  setLang('en');
  setOnline(true);
  answers = { consent: [], name: [], password: [], leave: [], asked: [] };
  setOnlineQuestions({
    consent: async () => { answers.asked.push('consent'); return answers.consent.shift() ?? false; },
    name: async (question) => { answers.asked.push(`name:${question.kind}`); return answers.name.shift() ?? null; },
    password: async ({ wrong }) => { answers.asked.push(wrong ? 'password:wrong' : 'password'); return answers.password.shift() ?? null; },
    leave: async (_app, { room, other }) => { answers.asked.push(`leave:${room}>${other}`); return answers.leave.shift() ?? false; },
  });
  relay = fakeRelay();
  session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted() {}, matchRestarted() {}, matchEnded() {} }, relay);
  bindOnlineRoom(session);
  saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: 'Ben' });
});
afterEach(() => {
  setOnlineQuestions(null);
  resetOnlineRoom();
  resetPlatform();
});

describe('joining a room', () => {
  it('connects, sends the player\'s name and avatar, and resolves when the relay seats the player', async () => {
    relay.react = (message) => { if (message.type === 'join_room') seat(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben')] })); };
    const result = await joinOnlineRoom(app, { room: 'K7QX' });
    expect(result).toEqual({ ok: true });
    expect(session.connected).toBe(true);
    expect(relay.of('join_room')).toEqual([expect.objectContaining({ roomId: 'K7QX', name: 'Ben' })]);
    expect(relay.of('join_room')[0].password).toBeUndefined();
    expect(onlineRoom()?.seats.find((s) => s.you)?.name).toBe('Ben');
    // The connection that worked is remembered, as the lobby does.
    expect(loadLobbyPrefs(DEFAULT_SERVER).autoConnect).toBe(true);
  });

  it('joins by code, and watches from the stands when asked', async () => {
    relay.react = (message) => { if (message.type === 'join_room') seat(roomOf(), { playerId: -1, host: false, spectator: true } as never); };
    expect(await joinOnlineRoom(app, { code: ' K7QX ', spectate: true })).toEqual({ ok: true });
    expect(relay.of('join_room')[0]).toMatchObject({ roomId: 'K7QX', spectate: true });
    expect(onlineRoom()?.you.spectator).toBe(true);
  });

  it('opens a connection that is already there without another', async () => {
    await session.connect(DEFAULT_SERVER);
    relay.sent.length = 0;
    relay.react = (message) => { if (message.type === 'join_room') seat(roomOf()); };
    expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
    expect(relay.of('lobby')).toEqual([]);
  });

  it('turns an empty target into "gone", without asking anything', async () => {
    expect(await joinOnlineRoom(app, { code: '  ' })).toMatchObject({ ok: false, reason: 'gone' });
    expect(relay.sent).toEqual([]);
  });

  it('says why a room is full or gone, in the lobby\'s words', async () => {
    relay.react = () => relay.say({ type: 'error', message: 'Room is full' });
    expect(await joinOnlineRoom(app, { room: 'a' })).toEqual({ ok: false, reason: 'full', message: t('relay.room.full') });
    relay.react = () => relay.say({ type: 'error', message: 'Room not found or no longer accepting players' });
    expect(await joinOnlineRoom(app, { room: 'a' })).toEqual({ ok: false, reason: 'gone', message: t('relay.room.gone') });
    relay.react = () => relay.say({ type: 'error', message: 'Server busy – try again shortly' });
    expect(await joinOnlineRoom(app, { room: 'a' })).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('speaks the language in force', async () => {
    setLang('de');
    relay.react = () => relay.say({ type: 'error', message: 'Room is full' });
    const result = await joinOnlineRoom(app, { room: 'a' });
    expect(result).toEqual({ ok: false, reason: 'full', message: t('relay.room.full') });
    expect((result as { message: string }).message).not.toBe('Room is full');
  });

  describe('from a waiting room', () => {
    const inRoomAda = async (change: Partial<RoomInfo> = {}) => {
      await session.connect(DEFAULT_SERVER);
      seat(roomOf(change));
      relay.sent.length = 0;
    };
    const otherRoom = (): RoomInfo => roomOf({ id: 'ZZ99', name: 'Grace\'s room', players: [player(0, 'Grace', true), player(1, 'Ben')] });

    it('asks the player whether to leave, then leaves the room and joins the other one', async () => {
      await inRoomAda();
      relay.say({ type: 'lobby_update', rooms: [{ ...roomOf(), id: 'ZZ99', name: 'Grace\'s room', host: 'Grace', players: 1, cpus: 0, spectators: 0 } as never] });
      relay.react = (message) => { if (message.type === 'join_room') seat(otherRoom()); };
      answers.leave = [true];
      expect(await joinOnlineRoom(app, { room: 'ZZ99' })).toEqual({ ok: true });
      // The question names both rooms, as the list calls them.
      expect(answers.asked).toEqual(['leave:Ada\'s room>Grace\'s room']);
      expect(relay.sent.map((message) => message.type)).toEqual(['leave_room', 'join_room']);
      expect(onlineRoom()?.id).toBe('ZZ99');
    });

    it('names the room by its code when the list does not know it', async () => {
      await inRoomAda();
      relay.react = (message) => { if (message.type === 'join_room') seat(otherRoom()); };
      answers.leave = [true];
      await joinOnlineRoom(app, { code: 'ZZ99' });
      expect(answers.asked).toEqual(['leave:Ada\'s room>ZZ99']);
    });

    it('stays where it is when the player says no, and sends nothing', async () => {
      await inRoomAda();
      answers.leave = [false];
      expect(await joinOnlineRoom(app, { room: 'ZZ99' })).toEqual({ ok: false, reason: 'declined', message: t('multiplayer.leaveFor.declined', { room: 'Ada\'s room' }) });
      expect(relay.sent).toEqual([]);
      expect(onlineRoom()?.id).toBe('K7QX');
    });

    it('opens a room the same way: asks, leaves, opens', async () => {
      await inRoomAda();
      relay.react = (message) => { if (message.type === 'create_room') seat(roomOf({ id: 'NEW1', name: 'New' }), { playerId: 0, host: true }); };
      answers.leave = [true];
      expect(await createOnlineRoom(app, {})).toEqual({ ok: true });
      expect(answers.asked).toEqual(['leave:Ada\'s room>null']);
      expect(relay.sent.map((message) => message.type)).toEqual(['leave_room', 'create_room']);
      expect(onlineRoom()?.id).toBe('NEW1');
    });

    it('does not open a room when the player says no', async () => {
      await inRoomAda();
      answers.leave = [false];
      expect(await createOnlineRoom(app, {})).toMatchObject({ ok: false, reason: 'declined' });
      expect(relay.sent).toEqual([]);
      expect(onlineRoom()?.id).toBe('K7QX');
    });

    it('says in German what it asks, and what the player stays in', async () => {
      setLang('de');
      await inRoomAda();
      answers.leave = [false];
      const result = await joinOnlineRoom(app, { room: 'ZZ99' });
      expect((result as { message: string }).message).toBe('Du bleibst in „Ada\'s room“.');
    });

    it('refuses without a question and sends nothing while a game is on', async () => {
      await inRoomAda({ status: 'playing' });
      expect(await joinOnlineRoom(app, { room: 'other' })).toMatchObject({ ok: false, reason: 'refused' });
      expect(await createOnlineRoom(app, {})).toMatchObject({ ok: false, reason: 'refused' });
      expect(answers.asked).toEqual([]);
      expect(relay.sent).toEqual([]);
    });

    it('refuses without a question and sends nothing in a tournament\'s match room', async () => {
      await inRoomAda({ tournament: true } as Partial<RoomInfo>);
      expect(await joinOnlineRoom(app, { room: 'other' })).toMatchObject({ ok: false, reason: 'refused' });
      expect(await createOnlineRoom(app, {})).toMatchObject({ ok: false, reason: 'refused' });
      expect(answers.asked).toEqual([]);
      expect(relay.sent).toEqual([]);
    });

    it('does not leave when the room started a game while the player was being asked', async () => {
      await inRoomAda();
      setOnlineQuestions({ leave: async () => { seat(roomOf({ status: 'playing' })); return true; } });
      expect(await joinOnlineRoom(app, { room: 'ZZ99' })).toMatchObject({ ok: false, reason: 'refused' });
      expect(relay.sent).toEqual([]);
    });
  });

  describe('a password', () => {
    const lockedRelay = (right: string) => {
      relay.react = (message) => {
        if (message.type !== 'join_room') return;
        if (message.password === right) seat(roomOf({ locked: true }));
        else relay.say({ type: 'error', message: 'Wrong password', field: 'password' });
      };
    };

    it('is passed on as given, and a refused one is the caller\'s to correct, without asking the player', async () => {
      lockedRelay('open-sesame');
      expect(await joinOnlineRoom(app, { room: 'K7QX', password: 'open-sesame' })).toEqual({ ok: true });
      await session.disconnect();
      resetOnlineRoom();
      bindOnlineRoom(session);
      expect(await joinOnlineRoom(app, { room: 'K7QX', password: 'nope' })).toEqual({ ok: false, reason: 'password', message: t('multiplayer.passwordWrong') });
      expect(answers.asked).toEqual([]);
    });

    it('is asked of the player when the room is locked and none was given, and the join goes on with the answer', async () => {
      lockedRelay('open-sesame');
      answers.password = ['open-sesame'];
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
      expect(answers.asked).toEqual(['password']);
      expect(relay.of('join_room').map((message) => message.password)).toEqual([undefined, 'open-sesame']);
    });

    it('is asked again, saying it was wrong, until the player gets it right or gives up', async () => {
      lockedRelay('open-sesame');
      answers.password = ['guess', 'open-sesame'];
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
      expect(answers.asked).toEqual(['password', 'password:wrong']);
    });

    it('ends as "password", with the lobby\'s words, when the player turns the question down', async () => {
      lockedRelay('open-sesame');
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'password', message: t('multiplayer.passwordNeeded') });
      answers.password = ['guess', null];
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'password', message: t('multiplayer.passwordWrong') });
    });

    it('is not asked again once the relay says there were too many tries', async () => {
      relay.react = (message) => { if (message.type === 'join_room') relay.say({ type: 'error', message: 'Too many wrong passwords – reconnect to try again', field: 'password' }); };
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'password', message: t('relay.password.tooMany') });
      expect(answers.asked).toEqual([]);
    });
  });

  describe('the consent to go online', () => {
    beforeEach(() => setOnline(false));

    it('is asked for when online is off, and a "no" ends the call as "declined" before anything is sent', async () => {
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'declined', message: t('online.off') });
      expect(answers.asked).toEqual(['consent']);
      expect(relay.sent).toEqual([]);
      expect(session.connected).toBe(false);
    });

    it('lets the call go on after a "yes"', async () => {
      answers.consent = [true];
      relay.react = (message) => { if (message.type === 'join_room') seat(roomOf()); };
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
    });

    it('is not asked when online is on', async () => {
      setOnline(true);
      relay.react = (message) => { if (message.type === 'join_room') seat(roomOf()); };
      await joinOnlineRoom(app, { room: 'K7QX' });
      expect(answers.asked).toEqual([]);
    });
  });

  describe('the player\'s name', () => {
    it('is asked when there is none, remembered, and a "no" ends the call as "declined"', async () => {
      saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), name: '' });
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'declined', message: t('multiplayer.nameRequired') });
      expect(relay.of('join_room')).toEqual([]);
      answers.name = ['Cy'];
      relay.react = (message) => { if (message.type === 'join_room') seat(roomOf()); };
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
      expect(relay.of('join_room')[0].name).toBe('Cy');
      expect(loadLobbyPrefs(DEFAULT_SERVER).name).toBe('Cy');
    });

    it('is offered a free one when the relay says it is taken, and the join goes on with the pick', async () => {
      relay.react = (message) => {
        if (message.type !== 'join_room') return;
        if (message.name === 'Ben') relay.say({ type: 'error', message: 'That name is taken in this room', field: 'name', suggestion: 'Ben2' });
        else seat(roomOf());
      };
      answers.name = ['Ben2'];
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: true });
      expect(answers.asked).toEqual(['name:taken']);
      expect(relay.of('join_room').map((message) => message.name)).toEqual(['Ben', 'Ben2']);
      expect(loadLobbyPrefs(DEFAULT_SERVER).name).toBe('Ben2');
    });

    it('ends as "name" when the player keeps the taken one, or the relay has none to offer', async () => {
      relay.react = (message) => { if (message.type === 'join_room') relay.say({ type: 'error', message: 'That name is taken in this room', field: 'name', suggestion: 'Ben2' }); };
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'name', message: t('relay.name.taken') });
      relay.react = (message) => { if (message.type === 'join_room') relay.say({ type: 'error', message: 'That name is not allowed', field: 'name' }); };
      expect(await joinOnlineRoom(app, { room: 'K7QX' })).toEqual({ ok: false, reason: 'name', message: t('relay.name.refused') });
    });
  });

  it('ends as "offline" when no connection comes up', async () => {
    relay.refuse = true;
    const result = await joinOnlineRoom(app, { room: 'K7QX' });
    expect(result).toMatchObject({ ok: false, reason: 'offline' });
    expect(relay.sent).toEqual([]);
    expect(loadLobbyPrefs(DEFAULT_SERVER).autoConnect).toBe(false);
  });
});

describe('opening a room', () => {
  const createdAs = (name = 'Ben') => (message: Sent) => {
    if (message.type === 'create_room') seat(roomOf({ name: String(message.roomName), players: [player(0, name)] }), { playerId: 0, host: true });
  };

  it('sends what the room form starts with: the remembered game, rules, capacity and look, and a room named after the player', async () => {
    relay.react = createdAs();
    expect(await createOnlineRoom(app)).toEqual({ ok: true });
    const [sent] = relay.of('create_room');
    expect(sent).toMatchObject({ name: 'Ben', gameMode: 'classic', mode: 'ffa', maxPlayers: 4, roomName: t('multiplayer.roomNamePlaceholder', { name: 'Ben' }), visibility: 'public', symbol: 'planet' });
    expect(sent.rules).toEqual(loadLobbyPrefs(DEFAULT_SERVER).rules);
    expect(onlineRoom()).toMatchObject({ host: true });
  });

  it('takes what it is given in place of the form\'s: the game (on its first preset), a name, who may find it, a password, the seats and the look', async () => {
    relay.react = createdAs();
    await createOnlineRoom(app, { gameMode: 'solar', name: ' My table ', visibility: 'private', password: 'pw', maxPlayers: 3, look: { symbol: 'moon' } });
    const [sent] = relay.of('create_room');
    expect(sent).toMatchObject({ gameMode: 'solar', roomName: 'My table', visibility: 'private', password: 'pw', maxPlayers: 3, symbol: 'moon' });
    expect((sent.rules as { rounds: number }).rounds).toBeGreaterThan(0);
    // The player's own remembered pick is left as it was.
    expect(loadLobbyPrefs(DEFAULT_SERVER).gameMode).toBe('classic');
  });

  it('keeps the seats between two and what the build and the relay allow', async () => {
    relay.react = createdAs();
    await createOnlineRoom(app, { maxPlayers: 1 });
    await session.leaveRoom();
    await createOnlineRoom(app, { maxPlayers: 99 });
    expect(relay.of('create_room').map((message) => message.maxPlayers)).toEqual([2, session.seatLimit]);
  });

  it('refuses a game this build does not have, before anything goes out', async () => {
    const result = await createOnlineRoom(app, { gameMode: 'nope:nothing' as never });
    expect(result).toMatchObject({ ok: false, reason: 'refused' });
    expect(relay.sent).toEqual([]);
  });

  it('declines when the consent is turned down, and reports what the relay refuses', async () => {
    setOnline(false);
    expect(await createOnlineRoom(app)).toMatchObject({ ok: false, reason: 'declined' });
    setOnline(true);
    relay.react = () => relay.say({ type: 'error', message: 'Server busy – try again shortly' });
    expect(await createOnlineRoom(app)).toEqual({ ok: false, reason: 'refused', message: t('relay.server.busy') });
  });
});

describe('inside the room', () => {
  beforeEach(async () => {
    await session.connect(DEFAULT_SERVER);
    relay.sent.length = 0;
  });
  const asGuest = (change: Partial<RoomInfo> = {}) => seat(roomOf({ players: [player(0, 'Ada', true), player(1, 'Ben')], ...change }));
  const asHost = (change: Partial<RoomInfo> = {}) => seat(roomOf({ players: [player(0, 'Ben', true)], ...change }), { playerId: 0, host: true });

  it('does nothing, and says no, without a room', () => {
    expect(setOnlineReady(true)).toBe(false);
    expect(startOnlineGame()).toBe(false);
    expect(leaveOnlineRoom()).toBe(false);
    expect(addOnlineCpu('medium')).toBe(false);
    expect(relay.sent).toEqual([]);
  });

  it('lets a guest get ready and leave, and no more', () => {
    asGuest();
    expect(onlineRoom()?.can).toEqual({ ready: true, start: false, rules: false, cpus: false, team: false, mode: false, look: false, leave: true });
    expect(setOnlineReady(true)).toBe(true);
    expect(relay.of('ready')).toEqual([expect.objectContaining({ ready: true })]);
    for (const attempt of [() => startOnlineGame(), () => addOnlineCpu('medium'), () => setOnlineRoomMode('team'), () => setOnlineRoomRules(defaultRoomRules()), () => setOnlineRoomLook({ visibility: 'private' }), () => setOnlineTeam(1)]) {
      expect(attempt()).toBe(false);
    }
    expect(relay.sent.map((message) => message.type)).toEqual(['ready']);
    expect(leaveOnlineRoom()).toBe(true);
    expect(relay.of('leave_room')).toHaveLength(1);
    expect(onlineRoom()).toBeNull();
  });

  it('lets the host start only when everybody is ready and a second person is here, and says why not', () => {
    asHost({ players: [player(0, 'Ben', true), player(1, 'Ada')] });
    expect(onlineRoom()).toMatchObject({ can: { start: false, ready: false, rules: true, cpus: true, mode: true, look: true }, startHint: [t('multiplayer.startNeedReady')] });
    expect(startOnlineGame()).toBe(false);
    asHost({ players: [player(0, 'Ben', true), player(1, 'Ada', true)] });
    expect(onlineRoom()?.can.start).toBe(true);
    expect(startOnlineGame()).toBe(true);
    expect(relay.of('start_game')).toHaveLength(1);
  });

  it('puts CPUs in free seats, changes them and takes them out, for the host only', () => {
    asHost();
    expect(addOnlineCpu('easy')).toBe(true);
    expect(relay.of('add_cpu')).toEqual([expect.objectContaining({ level: 'easy' })]);
    asHost({ players: [player(0, 'Ben', true), player(1, 'CPU', true, { cpu: 'easy' })] });
    expect(setOnlineCpu(1, { level: 'hard' })).toBe(true);
    expect(relay.of('set_cpu')).toEqual([expect.objectContaining({ playerId: 1, level: 'hard' })]);
    // A person's seat is no CPU's; a change that changes nothing is none.
    expect(setOnlineCpu(0, { level: 'hard' })).toBe(false);
    expect(setOnlineCpu(1, {})).toBe(false);
    // A team means a team game.
    expect(setOnlineCpu(1, { team: 1 })).toBe(false);
    expect(removeOnlineCpu(1)).toBe(true);
    expect(removeOnlineCpu(0)).toBe(false);
    expect(relay.of('remove_cpu')).toHaveLength(1);
  });

  it('does not put a CPU in a room that is full', () => {
    asHost({ maxPlayers: 2, players: [player(0, 'Ben', true), player(1, 'Ada')] });
    expect(addOnlineCpu('medium')).toBe(false);
  });

  it('moves teams in a team game: the player to one, a CPU to the other', () => {
    asHost({ mode: 'team', players: [player(0, 'Ben', true, { team: 0 }), player(1, 'CPU', true, { cpu: 'easy', team: 0 })] });
    expect(setOnlineTeam(1)).toBe(true);
    expect(setOnlineCpu(1, { team: 1 })).toBe(true);
    expect(addOnlineCpu('easy', 1)).toBe(true);
    expect(relay.sent.map((message) => message.type)).toEqual(['set_team', 'set_cpu', 'add_cpu']);
    expect(setOnlineTeam(2 as never)).toBe(false);
  });

  it('changes the room\'s mode, look and rules for the host, and remembers the rules as the pager does', () => {
    asHost();
    expect(setOnlineRoomMode('team')).toBe(true);
    expect(relay.of('set_mode')).toEqual([expect.objectContaining({ mode: 'team' })]);
    expect(setOnlineRoomLook({ visibility: 'private', symbol: 'moon' })).toBe(true);
    expect(relay.of('set_room')[0].look).toMatchObject({ visibility: 'private', symbol: 'moon', color: '#ff8660' });
    const rules = { ...defaultRoomRules(), rounds: 7 };
    expect(setOnlineRoomRules(rules, 'horizon')).toBe(true);
    expect(relay.of('set_rules')[0]).toMatchObject({ gameMode: 'horizon' });
    expect(loadLobbyPrefs(DEFAULT_SERVER)).toMatchObject({ gameMode: 'horizon' });
    expect(loadLobbyPrefs(DEFAULT_SERVER).rules.rounds).toBe(7);
    expect(setOnlineRoomRules(rules, 'nope:nothing' as never)).toBe(false);
  });

  it('does nothing in a tournament\'s room, where the setup is the tournament\'s, nor for somebody in the stands', () => {
    asHost({ tournament: true });
    expect(onlineRoom()?.can).toMatchObject({ rules: false, mode: false, look: false, cpus: true });
    expect(setOnlineRoomRules(defaultRoomRules())).toBe(false);
    seat(roomOf(), { playerId: -1, host: true, spectator: true } as never);
    expect(onlineRoom()?.can).toEqual({ ready: false, start: false, rules: false, cpus: false, team: false, mode: false, look: false, leave: true });
    expect(setOnlineReady(true)).toBe(false);
  });

  it('does nothing while a game is on', () => {
    asHost({ status: 'playing' });
    expect(onlineRoom()?.can).toEqual({ ready: false, start: false, rules: false, cpus: false, team: false, mode: false, look: false, leave: true });
    expect(setOnlineRoomMode('team')).toBe(false);
  });
});
