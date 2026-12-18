import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadLobbyPrefs } from '../../src/data/lobbyPrefs';
import { defaultRoomRules, rulesOf, type RoomRules } from '../../src/data/roomRules';
import { defineExtension, onlineRoom, setOnlineRoomGame } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { MultiplayerSession, DEFAULT_SERVER, type Transport } from '../../src/net/multiplayer';
import type { RoomInfo, ServerMessage } from '../../src/net/net';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { registeredGameModes } from '../../src/sim/modes';
import { bindOnlineRoom, resetOnlineRoom } from '../../src/ui/lobby/keep-room';
import { PresetCards } from '../../src/ui/presets/preset-cards';
import type { App } from '../../src/ui/screens';

const DUEL = 'my-ext:duel';

/** An extension with one room game, as any extension of the game can have. */
const myExt = defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: 'Ein Spiel für Räume.', en: 'A game for rooms.' },
  gameModes: [{
    id: 'duel',
    title: { de: 'Duell', en: 'Duel' },
    hint: { de: 'Zwei Schiffe', en: 'Two ships' },
    family: 'classic',
    create: (settings, options) => new ClassicMatch(settings, options),
  }],
});

type Sent = { type: string; rules?: RoomRules; gameMode?: string };
function fakeTransport(): Transport & { say(message: ServerMessage): void; sent: Sent[] } {
  let listener: (message: ServerMessage) => void = () => {};
  const sent: Sent[] = [];
  return {
    address: 'ws://fake',
    setAddress() {},
    async connect() {},
    onMessage(next) { listener = next; },
    send(message) { sent.push(message as Sent); },
    close() {},
    say: (message) => listener(message),
    sent,
  };
}

const roomOf = (change: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'abc', name: 'Ada\'s room', number: 1, visibility: 'public', symbol: 'planet', color: 'teal', mode: 'ffa', gameMode: 'classic', rules: defaultRoomRules(),
  maxPlayers: 4, status: 'waiting', locked: false,
  players: [{ id: 0, name: 'Ada', avatar: 'rocket', ready: true, team: 0, cpu: null }, { id: 1, name: 'Ben', avatar: 'rocket', ready: false, team: 0, cpu: null }],
  spectators: [], ...change,
} as RoomInfo);

let transport: ReturnType<typeof fakeTransport>;
let session: MultiplayerSession;
const host = { playerId: 0, host: true };
const enter = (room: RoomInfo, you: { playerId: number; host: boolean; spectator?: boolean } = host) => transport.say({ type: 'room_update', room, you });

beforeEach(() => {
  setPlatform({ storage: memoryStorage() });
  new ExtensionHost({ app: {} as App, extensions: [myExt] }).start();
  transport = fakeTransport();
  session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted() {}, matchRestarted() {}, matchEnded() {} }, transport);
  bindOnlineRoom(session);
});
afterEach(() => {
  resetOnlineRoom();
  for (const id of registeredGameModes()) unregisterGameMode(id);
  resetPlatform();
});

/** What picking the mode in the room's pager gives: the cards start over on the mode's first preset. */
function pagerRules(mode: 'classic' | 'horizon' | 'solar', current: RoomRules): RoomRules {
  let applied: RoomRules | null = null;
  new PresetCards({
    mode: () => mode, online: true, rules: () => current, apply: (rules) => { applied = rules; }, repaint() {}, rebuild() {}, showCreator() {}, today: () => '2026-12-18',
  }).start();
  return applied!;
}

describe('the host of a waiting room sets its game from outside the lobby', () => {
  it('sends the mode with its first preset\'s rules, as the room\'s pager does', () => {
    const room = roomOf({ rules: { ...defaultRoomRules(), betting: true, chatPlayersOnly: true } });
    enter(room);
    expect(setOnlineRoomGame('solar')).toBe(true);
    expect(transport.sent).toHaveLength(1);
    const [message] = transport.sent;
    expect(message.type).toBe('set_rules');
    expect(message.gameMode).toBe('solar');
    expect(rulesOf(message.rules!)).toEqual(rulesOf(pagerRules('solar', room.rules)));
    // The table's switches are not part of a preset: they stay as the room has them.
    expect(message.rules).toMatchObject({ betting: true, chatPlayersOnly: true });
  });

  it('does the same for the game mode of an extension, on the family\'s first preset', () => {
    const room = roomOf();
    enter(room);
    expect(setOnlineRoomGame(DUEL)).toBe(true);
    expect(transport.sent[0]).toMatchObject({ type: 'set_rules', gameMode: DUEL });
    expect(rulesOf(transport.sent[0].rules!)).toEqual(rulesOf(pagerRules('classic', room.rules)));
  });

  it('remembers the pick for the next lobby, as the pager does', () => {
    enter(roomOf());
    setOnlineRoomGame('horizon');
    const prefs = loadLobbyPrefs(DEFAULT_SERVER);
    expect(prefs.gameMode).toBe('horizon');
    expect(prefs.rules).toEqual(rulesOf(transport.sent[0].rules!));
  });

  it('leaves a room that plays the mode already as it is, and says that it does', () => {
    enter(roomOf({ gameMode: DUEL }));
    expect(setOnlineRoomGame(DUEL)).toBe(true);
    expect(transport.sent).toEqual([]);
  });

  it('is what a card of an extension does, in a section that reads the room', () => {
    enter(roomOf());
    let opened = 0;
    const card = () => {
      const room = onlineRoom();
      if (room?.host && setOnlineRoomGame(DUEL)) opened++;
    };
    card();
    expect(opened).toBe(1);
    expect(transport.sent).toHaveLength(1);
  });
});

describe('says no, and sends nothing', () => {
  const no = (mode: string = DUEL) => {
    expect(setOnlineRoomGame(mode as never)).toBe(false);
    expect(transport.sent).toEqual([]);
    expect(loadLobbyPrefs(DEFAULT_SERVER).gameMode).toBe('classic');
  };

  it('outside a room, and before there is a session', () => {
    no();
    resetOnlineRoom();
    no();
  });

  it('for a guest, and for somebody in the stands', () => {
    enter(roomOf(), { playerId: 1, host: false });
    no();
    enter(roomOf(), { playerId: -1, host: true, spectator: true });
    no();
  });

  it('while a game is on, and in a tournament\'s room', () => {
    enter(roomOf({ status: 'playing' }));
    no();
    enter(roomOf({ tournament: true }));
    no();
  });

  it('for a mode this build does not have', () => {
    enter(roomOf());
    no('my-ext:gone');
    no('');
  });
});
