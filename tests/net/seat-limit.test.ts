import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { MultiplayerSession, type Transport } from '../../src/net/multiplayer';
import type { RoomRules, ServerMessage } from '../../src/net/net';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { DEFAULT_SEATS, SEAT_CEILING, setSeatLimit } from '../../src/sim/config';
import { resetPlatform, setPlatform } from '../../src/platform/ports';
import { generateKeyPairSync } from 'node:crypto';
import { publicKeyText, signPass } from '../../scripts/relay-pass';
import { createRoomOptions } from '../../src/ui/lobby/open-room';
import { loadLobbyPrefs } from '../../src/data/lobbyPrefs';

afterEach(() => {
  setSeatLimit(DEFAULT_SEATS);
  resetPlatform();
});

/** A relay that says nothing about its limit, or says `maxSeats`: what the session learns from the room list. */
function fakeTransport(): Transport & { say(message: ServerMessage): void; sent: unknown[] } {
  let listener: (message: ServerMessage) => void = () => {};
  const sent: unknown[] = [];
  return {
    address: 'ws://fake',
    setAddress() {},
    async connect() {},
    onMessage(next) { listener = next; },
    send(message) { sent.push(message); },
    close() {},
    say: (message) => listener(message),
    sent,
  };
}

const session = (transport: Transport) => new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted() {}, matchRestarted() {}, matchEnded() {} }, transport);

describe('how many seats a client offers', () => {
  it('is six from a relay that does not say, whatever the build holds', () => {
    setSeatLimit(10);
    const transport = fakeTransport();
    const s = session(transport);
    expect(s.seatLimit).toBe(DEFAULT_SEATS);
    transport.say({ type: 'lobby_update', rooms: [] });
    expect(s.seatLimit).toBe(DEFAULT_SEATS);
  });

  it('is the smaller of what the build holds and what the relay seats', () => {
    for (const [build, relay, offered] of [[10, 6, 6], [10, 10, 10], [6, 10, 6], [10, 8, 8], [8, 10, 8]] as const) {
      setSeatLimit(build);
      const transport = fakeTransport();
      const s = session(transport);
      transport.say({ type: 'lobby_update', rooms: [], maxSeats: relay });
      expect(s.seatLimit, `build ${build}, relay ${relay}`).toBe(offered);
    }
  });

  it('does not believe a relay past the ceiling or a number that is none', () => {
    setSeatLimit(SEAT_CEILING);
    const transport = fakeTransport();
    const s = session(transport);
    transport.say({ type: 'lobby_update', rooms: [], maxSeats: 99 });
    expect(s.seatLimit).toBe(SEAT_CEILING);
    transport.say({ type: 'lobby_update', rooms: [], maxSeats: 'ten' as unknown as number });
    expect(s.seatLimit).toBe(DEFAULT_SEATS);
  });

  it('asks for a room no bigger than that, however many seats were remembered', () => {
    const prefs = { ...loadLobbyPrefs('ws://x'), capacity: 10 };
    expect(createRoomOptions(prefs, 'Ada', 'Room', '').maxPlayers).toBe(DEFAULT_SEATS);
    expect(createRoomOptions(prefs, 'Ada', 'Room', '', 10).maxPlayers).toBe(10);
    expect(createRoomOptions(prefs, 'Ada', 'Room', '', 8).maxPlayers).toBe(8);
  });

  const room = (maxPlayers: number) => ({ id: 'AB12', name: 'Room', mode: 'ffa', gameMode: 'classic', maxPlayers, players: [], status: 'waiting' }) as unknown as Extract<ServerMessage, { type: 'room_update' }>['room'];

  it('stays in a room of more seats than the build opens, up to the ceiling', () => {
    const transport = fakeTransport();
    const s = session(transport);
    transport.say({ type: 'room_update', room: room(SEAT_CEILING), you: { playerId: 0, host: false } });
    expect(s.room?.maxPlayers).toBe(10);
    expect(s.notice).toBeNull();
    expect(transport.sent).toEqual([]);
  });

  it('leaves a room with more seats than any build holds', () => {
    const transport = fakeTransport();
    const s = session(transport);
    transport.say({ type: 'room_update', room: room(6), you: { playerId: 0, host: false } });
    expect(s.room?.maxPlayers).toBe(6);
    transport.say({ type: 'room_update', room: room(SEAT_CEILING + 1), you: { playerId: 0, host: false } });
    expect(s.room).toBeNull();
    expect(s.notice).toContain('more seats');
    expect(transport.sent).toContainEqual({ type: 'leave_room' });
  });

  it('opens a room of six at the most on a relay that seats ten, also from inside a room of ten', () => {
    const transport = fakeTransport();
    const s = session(transport);
    transport.say({ type: 'lobby_update', rooms: [], maxSeats: SEAT_CEILING });
    transport.say({ type: 'room_update', room: room(SEAT_CEILING), you: { playerId: 0, host: false } });
    expect(s.seatLimit).toBe(DEFAULT_SEATS);
    const prefs = { ...loadLobbyPrefs('ws://x'), capacity: SEAT_CEILING };
    expect(createRoomOptions(prefs, 'Ada', 'Room', '', s.seatLimit).maxPlayers).toBe(DEFAULT_SEATS);
  });
});

describe('a client with a pass', () => {
  /** A host's port: the pass it has for `ws://fake`, which the test renews, and the addresses it was asked about. */
  function hostWith(pass: string | null) {
    const listeners = new Set<() => void>();
    const host = {
      pass,
      asked: [] as string[],
      renew(next: string | null) {
        host.pass = next;
        for (const listener of listeners) listener();
      },
    };
    setPlatform({
      relayPass: {
        current: (relay) => (host.asked.push(relay), host.pass),
        onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
      },
    });
    return host;
  }
  const list = (passes?: boolean): ServerMessage => ({ type: 'lobby_update', rooms: [], maxSeats: 6, passes });
  const passesSent = (transport: { sent: unknown[] }) => transport.sent.filter((m) => (m as { type: string }).type === 'pass');

  it('sends it once to a relay that takes passes, and again when the port has a new one', () => {
    setSeatLimit(10);
    const host = hostWith('first');
    const transport = fakeTransport();
    session(transport);
    transport.say(list(true));
    transport.say(list(true));
    expect(passesSent(transport)).toEqual([{ type: 'pass', pass: 'first' }]);
    expect(host.asked).toEqual(['ws://fake']);
    host.renew('second');
    expect(passesSent(transport).at(-1)).toEqual({ type: 'pass', pass: 'second' });
  });

  it('sends none to a relay that does not say it takes them, nor when the port has none', () => {
    const host = hostWith('kept');
    const quiet = fakeTransport();
    session(quiet);
    quiet.say(list());
    host.renew('renewed');
    expect(passesSent(quiet)).toEqual([]);
    expect(host.asked).toEqual([]);

    hostWith(null);
    const transport = fakeTransport();
    session(transport);
    transport.say(list(true));
    expect(passesSent(transport)).toEqual([]);
  });

  it('offers what the pass was answered with, until a refusal or a new connection', async () => {
    setSeatLimit(10);
    hostWith('kept');
    const transport = fakeTransport();
    const s = session(transport);
    const answered = () => {
      transport.say(list(true));
      transport.say({ type: 'pass', maxSeats: 10 });
    };
    transport.say(list(true));
    expect(s.seatLimit).toBe(6);
    transport.say({ type: 'pass', maxSeats: 10 });
    expect(s.seatLimit).toBe(10);

    transport.say({ type: 'pass_refused', reason: 'expired' });
    expect(s.seatLimit).toBe(6);
    expect(s.notice).toBeNull();

    transport.say({ type: 'pass', maxSeats: 10 });
    await s.connect('ws://fake');
    expect(s.seatLimit).toBe(6);
    answered();
    expect(passesSent(transport)).toHaveLength(2);
    expect(s.seatLimit).toBe(10);

    transport.say({ type: 'closed', message: 'gone' });
    expect(s.seatLimit).toBe(6);
  });

  it('offers no more than the build holds, and fewer once the relay refuses a room', () => {
    setSeatLimit(8);
    hostWith('kept');
    const transport = fakeTransport();
    const s = session(transport);
    transport.say(list(true));
    transport.say({ type: 'pass', maxSeats: 10 });
    expect(s.seatLimit).toBe(8);
    transport.say({ type: 'error', message: 'You can open rooms of up to 6 seats here' });
    expect(s.seatLimit).toBe(6);
  });
});

describe('a relay and its operator\'s limit', () => {
  const relays: { limit: string | null; url: string; process: ChildProcess }[] = [];
  const sockets = new Set<WebSocket>();

  async function freePort(): Promise<number> {
    const listener = createServer();
    return new Promise((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', () => {
        const address = listener.address();
        if (!address || typeof address === 'string') { reject(new Error('no port')); return; }
        listener.close((error) => (error ? reject(error) : resolve(address.port)));
      });
    });
  }

  async function startRelay(limit: string | null, more: Record<string, string> = {}): Promise<string> {
    const port = await freePort();
    const url = `ws://127.0.0.1:${port}`;
    const binary = fileURLToPath(new URL('../../server/target/debug/slingshot-server', import.meta.url));
    const env: Record<string, string | undefined> = { ...process.env, PORT: String(port), ALLOW_ALL_ORIGINS: '1', ALLOWED_ORIGINS: '', CONNECTIONS_PER_IP_PER_SECOND: '1000', DATABASE: join(tmpdir(), `slingshot-seats-${port}.db`), RUST_LOG: 'warn', ...more };
    if (limit === null) delete env.MAX_SEATS;
    else env.MAX_SEATS = limit;
    const child = spawn(binary, [], { env, stdio: 'ignore' });
    relays.push({ limit, url, process: child });
    const deadline = Date.now() + 15_000;
    for (;;) {
      try {
        await new Promise<void>((resolve, reject) => {
          const probe = new WebSocket(url);
          probe.once('open', () => { probe.close(); resolve(); });
          probe.once('error', reject);
        });
        return url;
      } catch {
        if (Date.now() > deadline || child.exitCode !== null) throw new Error('relay did not start');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
  }

  const rules = { rounds: 1, maxPlanets: 3, invisiblePlanets: false, edges: 'wall', fixedPower: true, fixedPowerLevel: 55, maxPower: 100, shotTime: 30, styleBonuses: true, neighborGrace: 0, simultaneousShots: false, killcam: 'auto', hiddenAim: false, fadingTrails: 0, suddenDeath: true, mayhem: 0, betting: false, chatPlayersOnly: false, powerUps: false, powerUpKinds: ['preview'], powerUpAmount: 2, anomalies: [] } as unknown as RoomRules;

  /** Opens a connection, asks for a team room of `seats`, and returns what the relay said back (the room list, then the room or the refusal). */
  async function ask(url: string, seats: number, pass?: string): Promise<{ lobby: { maxSeats?: number }; reply: { type: string; message?: string; room?: { maxPlayers: number } } }> {
    const socket = new WebSocket(url);
    sockets.add(socket);
    const heard: { type: string; [key: string]: unknown }[] = [];
    socket.on('message', (data: Buffer) => heard.push(unpackWireMessage(new Uint8Array(data)) as { type: string }));
    await once(socket, 'open');
    const until = async (type: string) => {
      for (let i = 0; i < 200 && !heard.some((m) => m.type === type); i++) await new Promise((resolve) => setTimeout(resolve, 10));
      return heard.find((m) => m.type === type)!;
    };
    socket.send(packWireMessage({ type: 'lobby' }));
    const lobby = await until('lobby_update');
    if (pass) socket.send(packWireMessage({ type: 'pass', pass }));
    socket.send(packWireMessage({ type: 'create_room', name: 'Host', mode: 'team', gameMode: 'classic', rules, maxPlayers: seats }));
    for (let i = 0; i < 200 && !heard.some((m) => m.type === 'room_update' || m.type === 'error'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return { lobby: lobby as { maxSeats?: number }, reply: heard.find((m) => m.type === 'room_update' || m.type === 'error') as never };
  }

  afterEach(() => {
    for (const socket of sockets) socket.terminate();
    sockets.clear();
  });

  afterAll(async () => {
    for (const { process: child } of relays) {
      if (child.exitCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
    }
  });

  let plain: string;
  let ten: string;
  beforeAll(async () => {
    plain = await startRelay(null);
    ten = await startRelay('10');
  }, 60_000);

  it('seats six when the operator sets nothing: a seventh is refused', async () => {
    const six = await ask(plain, 6);
    expect(six.lobby.maxSeats).toBe(6);
    expect(six.reply.type).toBe('room_update');
    const seven = await ask(plain, 7);
    expect(seven.reply.type).toBe('error');
    expect(seven.reply.message).toContain('at most 6');
  });

  it('takes a pass the script signs, for a room past OPEN_SEATS', async () => {
    const key = generateKeyPairSync('ed25519').privateKey;
    const url = await startRelay('10', { OPEN_SEATS: '6', PASS_KEYS: publicKeyText(key) });
    const without = await ask(url, 7);
    expect(without.lobby).toMatchObject({ maxSeats: 6, passes: true });
    expect(without.reply.message).toBe('You can open rooms of up to 6 seats here');
    const pass = signPass(key, { v: 1, exp: Math.floor(Date.now() / 1000) + 600, maxSeats: 10 });
    const full = await ask(url, 10, pass);
    expect(full.reply.room?.maxPlayers).toBe(10);
  }, 30_000);

  it('seats ten when the operator sets MAX_SEATS=10, and an eleventh is refused', async () => {
    const full = await ask(ten, 10);
    expect(full.lobby.maxSeats).toBe(10);
    expect(full.reply.type).toBe('room_update');
    expect(full.reply.room?.maxPlayers).toBe(10);
    const over = await ask(ten, 11);
    expect(over.reply.type).toBe('error');
  });
});
