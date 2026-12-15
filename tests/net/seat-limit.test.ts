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
import { createRoomOptions } from '../../src/ui/lobby/open-room';
import { loadLobbyPrefs } from '../../src/data/lobbyPrefs';

afterEach(() => setSeatLimit(DEFAULT_SEATS));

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

  it('leaves a room with more seats than the build holds', () => {
    const transport = fakeTransport();
    const s = session(transport);
    const room = (maxPlayers: number) => ({ id: 'AB12', name: 'Room', mode: 'ffa', gameMode: 'classic', maxPlayers, players: [], status: 'waiting' }) as unknown as Extract<ServerMessage, { type: 'room_update' }>['room'];
    transport.say({ type: 'room_update', room: room(6), you: { playerId: 0, host: false } });
    expect(s.room?.maxPlayers).toBe(6);
    transport.say({ type: 'room_update', room: room(8), you: { playerId: 0, host: false } });
    expect(s.room).toBeNull();
    expect(s.notice).toContain('more seats');
    expect(transport.sent).toContainEqual({ type: 'leave_room' });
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

  async function startRelay(limit: string | null): Promise<string> {
    const port = await freePort();
    const url = `ws://127.0.0.1:${port}`;
    const binary = fileURLToPath(new URL('../../server/target/debug/slingshot-server', import.meta.url));
    const env: Record<string, string | undefined> = { ...process.env, PORT: String(port), ALLOW_ALL_ORIGINS: '1', ALLOWED_ORIGINS: '', CONNECTIONS_PER_IP_PER_SECOND: '1000', DATABASE: join(tmpdir(), `slingshot-seats-${port}.db`), RUST_LOG: 'warn' };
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
  async function ask(url: string, seats: number): Promise<{ lobby: { maxSeats?: number }; reply: { type: string; message?: string; room?: { maxPlayers: number } } }> {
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

  it('seats ten when the operator sets MAX_SEATS=10, and an eleventh is refused', async () => {
    const full = await ask(ten, 10);
    expect(full.lobby.maxSeats).toBe(10);
    expect(full.reply.type).toBe('room_update');
    expect(full.reply.room?.maxPlayers).toBe(10);
    const over = await ask(ten, 11);
    expect(over.reply.type).toBe('error');
  });
});
