import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { SecretPickMatch } from '../../docs/examples/secret-pick';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { registerGameMode, unregisterGameMode } from '../../src/game';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { MultiplayerSession, type NetMatch, type Transport } from '../../src/net/multiplayer';
import { withProtocol, type RoomRules, type ServerMessage } from '../../src/net/net';
import { turnReport } from '../../src/game/roundReport';
import { netMatch } from '../../src/net/netMatch';
import { StatsBoard } from '../../src/net/statsBoard';

/**
 * A mode that keeps part of its state for one seat, played through the real relay: the host, two seats and the stands, each its own
 * connection. What is private must not reach any other connection: not in a decoded message, and not as a frame at all.
 */
const MODE = 'example-secret:pick';
const rules: RoomRules = { rounds: 2, maxPlanets: 3, invisiblePlanets: false, edges: 'wall' as const, fixedPower: true, fixedPowerLevel: 55, maxPower: 100, shotTime: 30, styleBonuses: true, neighborGrace: 0, simultaneousShots: false, killcam: 'auto', hiddenAim: false, fadingTrails: 0, suddenDeath: true, mayhem: 0, betting: false, chatPlayersOnly: false, powerUps: false, powerUpKinds: ['preview', 'teleport', 'splitter', 'antigravity', 'shield'], powerUpAmount: 2, anomalies: [] };

let relay: ChildProcess;
let relayUrl: string;
const links = new Set<Link>();

/** A connection to the relay that opens its address as a browser would (`withProtocol`: the modes it has, and the ones it keeps secrets for), and keeps every frame it was sent. */
class Link implements Transport {
  url = '';
  private socket: WebSocket | null = null;
  private listener: ((message: ServerMessage) => void) | null = null;
  /** Every frame the relay sent this connection, as it came: raw, and read. */
  readonly frames: Uint8Array[] = [];
  readonly messages: ServerMessage[] = [];

  /** `claims` edits the address the way an older build's would have it. */
  constructor(private readonly claims: (address: URL) => void = () => {}) {
    links.add(this);
  }

  get address(): string { return this.url; }
  setAddress(url: string): void { this.url = url; }
  onMessage(listener: (message: ServerMessage) => void): void { this.listener = listener; }

  async connect(): Promise<void> {
    const address = new URL(withProtocol(this.url));
    this.claims(address);
    const socket = new WebSocket(address.toString());
    this.socket = socket;
    socket.on('message', (data) => {
      const bytes = new Uint8Array(data as Buffer);
      this.frames.push(bytes);
      const message = unpackWireMessage(bytes) as ServerMessage;
      this.messages.push(message);
      this.listener?.(message);
    });
    await once(socket, 'open');
  }

  send(message: Parameters<Transport['send']>[0]): void {
    this.socket!.send(packWireMessage(JSON.parse(JSON.stringify(message))));
  }

  async close(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    if (!socket || socket.readyState === WebSocket.CLOSED) return;
    const closed = once(socket, 'close');
    socket.terminate();
    await closed;
  }

  /** The frames for one seat that this connection was sent, by their readable header (kind 2). */
  get seatFrames(): Uint8Array[] {
    return this.frames.filter((frame) => frame.byteLength > 5 && frame[0] === 0x53 && frame[5] === 2);
  }
}

async function freePort(): Promise<number> {
  const listener = createServer();
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const address = listener.address();
    if (!address || typeof address === 'string') { reject(new Error('no port')); return; }
    listener.close((error) => (error ? reject(error) : resolve(address.port)));
  });
  return promise;
}

beforeAll(async () => {
  const port = await freePort();
  relayUrl = `ws://127.0.0.1:${port}`;
  const binary = fileURLToPath(new URL('../../server/target/debug/slingshot-server', import.meta.url));
  relay = spawn(binary, [], {
    env: { ...process.env, PORT: String(port), ALLOW_ALL_ORIGINS: '1', ALLOWED_ORIGINS: '', STATS: '1', EXTRA_GAME_MODES: MODE, CONNECTIONS_PER_IP_PER_SECOND: '1000', MAX_MESSAGES_PER_SECOND: '100000', MAX_BYTES_PER_SECOND: '1000000000', DATABASE: join(tmpdir(), `slingshot-secret-${port}.db`), RUST_LOG: 'warn' },
    stdio: process.env.RELAY_LOG ? 'inherit' : 'ignore',
  });
  const deadline = Date.now() + 15_000;
  for (;;) {
    const socket = new WebSocket(relayUrl);
    const ok = await new Promise<boolean>((resolve) => { socket.once('open', () => { socket.close(); resolve(true); }); socket.once('error', () => resolve(false)); });
    if (ok) break;
    if (Date.now() > deadline) throw new Error('The relay did not start');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  registerGameMode({
    id: MODE,
    family: 'classic',
    title: { de: 'Geheime Zahl', en: 'Secret pick' },
    hint: { de: '', en: '' },
    secret: true,
    create: (settings, options) => new SecretPickMatch(settings, options),
  });
});

afterEach(async () => {
  await Promise.all([...links].map((link) => link.close()));
  links.clear();
});

afterAll(async () => {
  unregisterGameMode(MODE);
  if (relay && relay.exitCode === null) {
    const exited = once(relay, 'exit');
    relay.kill('SIGTERM');
    await exited;
  }
});

interface Seat {
  session: MultiplayerSession;
  link: Link;
  match: () => SecretPickMatch;
}

async function until(done: () => boolean, what: string, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function connect(claims?: (address: URL) => void): Promise<Seat> {
  let match: NetMatch | null = null;
  const link = new Link(claims);
  const session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted: (m) => { match = m; }, matchRestarted() {}, matchEnded() {} }, link);
  await session.connect(relayUrl);
  return { session, link, match: () => match as unknown as SecretPickMatch };
}

/** A running room: the host, Anna (seat 1) and Ben (seat 2) at the table, a fan in the stands. */
async function table(): Promise<{ host: Seat; anna: Seat; ben: Seat; fan: Seat; tick: () => void }> {
  const [host, anna, ben, fan] = [await connect(), await connect(), await connect(), await connect()];
  host.session.createRoom({ name: 'Host', mode: 'ffa', gameMode: MODE, rules, maxPlayers: 3 });
  await until(() => host.session.room !== null, 'the room');
  const id = host.session.room!.id;
  await until(() => anna.session.rooms.some((room) => room.id === id), 'the lobby');
  for (const [seat, name] of [[anna, 'Anna'], [ben, 'Ben']] as const) {
    seat.session.joinRoom(id, name);
    await until(() => seat.session.room?.id === id, `${name} in the room`);
    seat.session.setReady(true);
  }
  await until(() => host.session.room!.players.slice(1).every((player) => player.ready), 'everybody ready');
  host.session.startGame();
  await until(() => !!host.match() && !!anna.match() && !!ben.match(), 'the game');
  fan.session.joinRoom(id, 'Fan', undefined, undefined, true);
  await until(() => !!fan.match(), 'the stands');
  // The host's own frames: its session sends state at the sync rate, as the app's loop drives it.
  const tick = (): void => host.session.update(1 / 30);
  return { host, anna, ben, fan, tick };
}

/** Whether a decoded message carries `key` anywhere inside it. */
const hasKey = (value: unknown, key: string): boolean =>
  !!value && typeof value === 'object' && (key in value || Object.values(value).some((inner) => hasKey(inner, key)));

describe('a mode that keeps secrets, through the relay', () => {
  it('gives each seat its own part, and the stands and the other seat none, before the reveal', async () => {
    const { host, anna, ben, fan, tick } = await table();
    // Two seats answer in secret: the relay hands each answer to the host alone.
    expect(anna.match().pick(4)).toBe(true);
    expect(ben.match().pick(9)).toBe(true);
    await until(() => host.match().seatState(1) !== null && host.match().seatState(2) !== null, 'both answers at the host');
    expect(host.match().seatState(1)).toEqual({ mine: 4 });

    for (let i = 0; i < 6; i++) { tick(); await new Promise((resolve) => setTimeout(resolve, 15)); }
    await until(() => anna.match().ownPick === 4 && ben.match().ownPick === 9, 'each seat to hear its own pick');

    // Each seat was sent frames for its seat, and no other.
    const seatsSeen = (link: Link): number[] => link.messages.flatMap((message) => (message.type === 'seat_state' ? [message.seat] : []));
    expect(new Set(seatsSeen(anna.link))).toEqual(new Set([1]));
    expect(new Set(seatsSeen(ben.link))).toEqual(new Set([2]));
    // The stands, and the host (who has it all), were sent no seat's frame at all.
    expect(fan.link.seatFrames).toHaveLength(0);
    expect(host.link.seatFrames).toHaveLength(0);
    // Nobody but the owner has the private key anywhere in what they were sent, and the public state shows nothing revealed yet.
    for (const link of [fan.link, host.link]) expect(link.messages.some((message) => hasKey(message, 'mine'))).toBe(false);
    expect(anna.link.messages.filter((message) => message.type !== 'seat_state').some((message) => hasKey(message, 'mine'))).toBe(false);
    expect(ben.link.messages.some((message) => hasKey(message, 'mine') && message.type !== 'seat_state')).toBe(false);
    expect(anna.match().snapshot().revealed).toEqual([]);
    expect(fan.match().snapshot().revealed).toEqual([]);
    expect(fan.match().ownPick).toBeNull();
    // A seat's own part says nothing of the other's.
    const annaPart = anna.link.messages.filter((message) => message.type === 'seat_state');
    expect(JSON.stringify(annaPart)).not.toContain('9');
  });

  it('shows every answer together at the reveal, to the seats and to the stands, and takes the private part away', async () => {
    const { host, anna, ben, fan, tick } = await table();
    anna.match().pick(4);
    ben.match().pick(9);
    await until(() => host.match().seatState(2) !== null, 'the answers');
    tick();
    await until(() => anna.match().ownPick === 4 && ben.match().ownPick === 9, 'the private parts');

    host.match()['reveal']();
    for (let i = 0; i < 4; i++) { tick(); await new Promise((resolve) => setTimeout(resolve, 15)); }
    const both = [{ seat: 1, pick: 4 }, { seat: 2, pick: 9 }];
    await until(() => [anna, ben, fan].every((seat) => seat.match().snapshot().revealed?.length === 2), 'the reveal everywhere');
    // The order is the host's: the one in which the answers reached it, which two connections do not fix.
    const bySeat = (picks: { seat: number; pick: number }[] | undefined) => [...(picks ?? [])].sort((a, b) => a.seat - b.seat);
    for (const seat of [anna, ben, fan]) expect(bySeat(seat.match().snapshot().revealed)).toEqual(both);
    expect(fan.match().snapshot().revealed).toEqual(host.match().snapshot().revealed);
    // The part is gone from the seats: the host sent each `null` once.
    await until(() => anna.match().ownPick === null && ben.match().ownPick === null, 'the parts to be taken away');
    expect(anna.link.messages.filter((message) => message.type === 'seat_state').at(-1)).toMatchObject({ seat: 1, state: null });
    expect(fan.link.seatFrames).toHaveLength(0);
  });

  it('is not written down anywhere a replay or the statistics read: a report holds what every client saw', async () => {
    const { host, anna, ben, tick } = await table();
    anna.match().pick(4);
    ben.match().pick(9);
    await until(() => host.match().seatState(2) !== null, 'the answers');
    tick();
    // The host builds its reports from the match's public parts: players, shots, scores. The private answers are in none of them.
    const report = turnReport(host.match());
    expect(hasKey(report, 'mine')).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/"pick"/);
    expect(hasKey(host.match().snapshot(), 'mine')).toBe(false);
  });

  it('is a replay once the game is over: the answers the host heard come back from the relay for the mode to take in again', async () => {
    const { host, anna, ben, tick } = await table();
    const match = host.match();
    const board = (): StatsBoard => new StatsBoard(() => { const link = new Link(); link.setAddress(relayUrl); return link; });
    const known = new Set((await board().overview()).games.map((g) => g.id));
    // The seats answer once a turn, while it is being aimed; the host aims for all of them, as the other relay tests do.
    const answered = new Set<string>();
    const given: { player: number; value: number }[] = [];
    for (let i = 0; i < 60_000 && match.phase !== 'gameOver'; i++) {
      if (match.phase === 'aiming' && !answered.has(`${match.round}:${match.shotLog.turn}`)) {
        answered.add(`${match.round}:${match.shotLog.turn}`);
        const value = (answered.size % 9) + 1;
        const [who, seat] = answered.size % 2 ? [1, anna] : [2, ben];
        if (seat.match().pick(value)) given.push({ player: who, value });
      }
      for (const p of match.players) {
        if (p.cpu || !match.canAim(p.id)) continue;
        match.setPlayerAim(p.id, 20 + ((i * 37 + p.id * 91) % 120), 40 + ((i * 13 + p.id * 29) % 50));
        match.commitPlayer(p.id);
      }
      match.update(1 / 30);
      tick();
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
      if (i % 100 === 99) await new Promise((resolve) => setImmediate(resolve));
    }
    expect(match.phase).toBe('gameOver');
    expect(given.length).toBeGreaterThan(2);
    // The relay writes behind a queue: ask until the game is on the list and flyable.
    let game;
    for (let i = 0; i < 100 && !game; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      game = (await board().overview()).games.find((g) => g.replay && !known.has(g.id));
    }
    expect(game, 'the game is a replay: its host told the relay what its seats answered').toBeDefined();
    const data = await board().replay(game!.id);
    expect(data).not.toBeNull();
    // What the host heard is in it, as the seats sent it. Not every answer: the host's loop runs ahead of the sockets, so some reach it
    // after the game, and the order is that of arrival, which two connections do not fix.
    const recorded = data!.secrets!.map((a) => `${a.player}:${a.value}`);
    expect(recorded.length).toBeGreaterThan(0);
    const unused = given.map((a) => `${a.player}:${a.value}`);
    for (const answer of recorded) {
      const at = unused.indexOf(answer);
      expect(at, `answer ${answer} was sent by a seat`).toBeGreaterThanOrEqual(0);
      unused.splice(at, 1);
    }
    // Each has a place in the game: a turn of a round of the rules, and a moment.
    for (const a of data!.secrets!) expect(a).toMatchObject({ round: expect.any(Number), turn: expect.any(Number), when: expect.stringMatching(/^(flight|aiming|between)$/) });
    // And the mode takes them in again: the replay flies to the same end.
    const again = netMatch({ ...data!, players: data!.seats }, DEFAULT_SETTINGS, { script: { turns: data!.turns, skipped: data!.skipped, seatChanges: data!.seatChanges, secrets: data!.secrets } })!;
    for (let i = 0; i < 60_000 && again.replayState === 'playing' && again.phase !== 'gameOver'; i++) again.update(1 / 30);
    expect(again.replayState).not.toBe('drifted');
    expect(again.phase).toBe('gameOver');
    expect(again.players.map((p) => Math.round(p.score))).toEqual(match.players.map((p) => Math.round(p.score)));
  }, 120_000);

  it('keeps a client that cannot keep a mode\'s secrets out of its room, at a seat and in the stands', async () => {
    const [host, old] = [await connect(), await connect((address) => address.searchParams.delete('s'))];
    host.session.createRoom({ name: 'Host', mode: 'ffa', gameMode: MODE, rules, maxPlayers: 3 });
    await until(() => host.session.room !== null, 'the room');
    const id = host.session.room!.id;
    await until(() => old.session.rooms.some((room) => room.id === id), 'the lobby');
    for (const spectate of [false, true]) {
      const before = old.link.messages.length;
      old.session.joinRoom(id, 'Old', undefined, undefined, spectate);
      await until(() => old.link.messages.length > before && old.link.messages.slice(before).some((message) => message.type === 'error'), 'the refusal');
      expect(old.link.messages.slice(before).find((message) => message.type === 'error')).toMatchObject({ message: 'This game mode keeps secrets that your version cannot hold' });
    }
    expect(old.session.room).toBeNull();
    // It still plays the game's own modes, and a client that says it can keep them sits down.
    const fresh = await connect();
    fresh.session.joinRoom(id, 'New');
    await until(() => fresh.session.room?.id === id, 'a client that can keep them');
  });
});
