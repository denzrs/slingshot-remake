import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ClassicMatch, type MatchOptions } from '../../src/extensions/api';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { registerGameMode, unregisterGameMode } from '../../src/game';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { MultiplayerSession, type NetMatch, type Transport } from '../../src/net/multiplayer';
import { withProtocol, type RoomRules, type ServerMessage } from '../../src/net/net';
import { netMatch } from '../../src/net/netMatch';
import { StatsBoard } from '../../src/net/statsBoard';

/**
 * A mode in which every seat shoots and keeps its shots from the others (`mayHaveShot`), played through the real relay: the host, two seats
 * and the stands, each its own connection. A seat's decoded frames must hold its own shots and no other seat's, and the stands none.
 */
class FogMatch extends ClassicMatch {
  /** Once set, every seat may have every shot. */
  revealed = false;
  /** How often the host was asked. */
  asked = 0;

  constructor(settings: ConstructorParameters<typeof ClassicMatch>[0], options: MatchOptions) {
    super(settings, options);
  }

  mayHaveShot(seat: number, owner: number): boolean {
    this.asked++;
    return seat === owner || this.revealed;
  }
}

const MODE = 'my-ext:fog';
const rules: RoomRules = { rounds: 2, maxPlanets: 3, invisiblePlanets: false, edges: 'wall' as const, fixedPower: true, fixedPowerLevel: 55, maxPower: 100, shotTime: 30, styleBonuses: true, neighborGrace: 0, simultaneousShots: true, killcam: 'auto', hiddenAim: false, fadingTrails: 0, suddenDeath: true, mayhem: 0, betting: false, chatPlayersOnly: false, powerUps: false, powerUpKinds: ['preview', 'teleport', 'splitter', 'antigravity', 'shield'], powerUpAmount: 2, anomalies: [] };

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
    title: { de: 'Nebel', en: 'Fog' },
    hint: { de: '', en: '' },
    secret: true,
    create: (settings, options) => new FogMatch(settings, options),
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
  match: () => FogMatch;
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
  return { session, link, match: () => match as unknown as FogMatch };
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

type Wire = { owner: number; trail: { points: number[] } };

/** The owners of the shots a decoded state patch (or a seat's `shots`) holds, with the points they carry: a finished trail, or a shot in the air. */
function shotsIn(patch: { trails?: { items: { owner: number; points: number[] }[] }; volley?: { shots: Wire[] } | null } | null | undefined): { owner: number; points: number }[] {
  return [
    ...(patch?.trails?.items ?? []).map((trail) => ({ owner: trail.owner, points: trail.points.length })),
    ...(patch?.volley?.shots ?? []).map((shot) => ({ owner: shot.owner, points: shot.trail.points.length })),
  ];
}


/** Every coordinate of the shots a patch holds, as sent. */
function shotPoints(patch: unknown): number[] {
  const p = patch as { trails?: { items: { points: number[] }[] }; volley?: { shots: { trail: { points: number[] } }[] } | null } | null | undefined;
  return [...(p?.trails?.items ?? []).flatMap((trail) => trail.points), ...(p?.volley?.shots ?? []).flatMap((shot) => shot.trail.points)];
}

/** Flies simultaneous shots on the host until every seat has a finished trail, and stops there, before the round can move on. */
async function flyUntilEverySeatShot(host: Seat, tick: () => void): Promise<void> {
  const match = host.match();
  for (let i = 0; i < 20_000 && new Set(match.trails.map((trail) => trail.owner)).size < 3; i++) {
    for (const p of match.players) {
      if (p.cpu || !match.canAim(p.id)) continue;
      match.setPlayerAim(p.id, 20 + ((i * 37 + p.id * 91) % 120), 40 + ((i * 13 + p.id * 29) % 50));
      match.commitPlayer(p.id);
    }
    match.update(1 / 30);
    tick();
    if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
    if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(new Set(match.trails.map((trail) => trail.owner))).toEqual(new Set([0, 1, 2]));
  for (let i = 0; i < 6; i++) { tick(); await new Promise((resolve) => setTimeout(resolve, 15)); }
}

const owners = (trails: { owner: number }[]): number[] => [...new Set(trails.map((trail) => trail.owner))].sort();

describe('a mode that keeps shots from the other seats, through the relay', () => {
  it('sends each seat its own shots and nobody else\'s, and the stands none, while the host has all of them', async () => {
    const { host, anna, ben, fan, tick } = await table();
    await flyUntilEverySeatShot(host, tick);
    expect(host.match().asked).toBeGreaterThan(0);

    // The host knows everything; a seat knows what it fired, and the stands what every seat may have: nothing.
    expect(owners(host.match().trails)).toEqual([0, 1, 2]);
    await until(() => owners(anna.match().trails).length > 0 && owners(ben.match().trails).length > 0, 'the seats\' own shots');
    expect(owners(anna.match().trails)).toEqual([1]);
    expect(owners(ben.match().trails)).toEqual([2]);
    expect(fan.match().trails).toEqual([]);
    // The seat's own trails are the host's, point for point (to a tenth of a field unit).
    const lengths = (seat: Seat) => seat.match().trails.map((trail) => trail.points.length);
    expect(lengths(anna)).toEqual(host.match().trails.filter((trail) => trail.owner === 1).map((trail) => trail.points.length));

    // And on the wire: the public frame holds no shot of anybody's, a seat's frame holds its own and the points of no other.
    for (const [seat, id] of [[anna, 1], [ben, 2]] as const) {
      const publicShots = seat.link.messages.flatMap((message) => (message.type === 'state' ? shotsIn(message.patch as never) : []));
      // A shot in the air is a name in the volley and nothing else, in the frame everybody is sent.
      expect(publicShots.every((shot) => shot.points === 0)).toBe(true);
      const own = seat.link.messages.flatMap((message) => (message.type === 'seat_state' && message.shots ? shotsIn(message.shots as never) : []));
      expect(own.some((shot) => shot.owner === id && shot.points > 0)).toBe(true);
      expect(own.filter((shot) => shot.owner !== id).every((shot) => shot.points === 0)).toBe(true);
    }
    expect(fan.link.messages.flatMap((message) => (message.type === 'state' ? shotsIn(message.patch as never) : [])).every((shot) => shot.points === 0)).toBe(true);
    expect(fan.link.seatFrames).toHaveLength(0);
    expect(host.link.seatFrames).toHaveLength(0);
    // Every point of a trail Ben was sent is Ben's: Anna's first point is the place her ship is at.
    const annaStart = host.match().trails.find((trail) => trail.owner === 1)!.points.slice(0, 2).map((n) => Math.round(n * 10) / 10);
    for (const link of [ben.link, fan.link]) {
      const points = link.messages.flatMap((message) => (message.type === 'state' ? [...shotPoints(message.patch)] : message.type === 'seat_state' ? [...shotPoints(message.shots)] : []));
      expect(points.some((p, i) => p === annaStart[0] && points[i + 1] === annaStart[1])).toBe(false);
    }
  }, 60_000);

  it('gives every seat every shot once the mode lets it, and takes the seat\'s own frame away', async () => {
    const { host, anna, ben, fan, tick } = await table();
    await flyUntilEverySeatShot(host, tick);
    await until(() => owners(anna.match().trails).length > 0, 'the seat\'s own shots');
    expect(owners(anna.match().trails)).toEqual([1]);

    host.match().revealed = true;
    for (let i = 0; i < 6; i++) { tick(); await new Promise((resolve) => setTimeout(resolve, 15)); }
    await until(() => [anna, ben, fan].every((seat) => owners(seat.match().trails).length === 3), 'the shots at every seat and in the stands');
    for (const seat of [anna, ben, fan]) expect(owners(seat.match().trails)).toEqual([0, 1, 2]);
    // The seats were told to go back to the public ones, once.
    expect(anna.link.messages.filter((message) => message.type === 'seat_state' && message.shots === null)).toHaveLength(1);

    // And withheld again, the seat is sent its own once more, from the start of the trail list.
    host.match().revealed = false;
    for (let i = 0; i < 6; i++) { tick(); await new Promise((resolve) => setTimeout(resolve, 15)); }
    await until(() => owners(anna.match().trails).length === 1, 'the shots to be withheld again');
    expect(owners(anna.match().trails)).toEqual([1]);
    // The stands are sent what every seat may have: nothing again.
    await until(() => fan.match().trails.length === 0, 'the stands to lose them');
  }, 60_000);

  it('is a replay that shows every shot, flown again from the seed and the turns', async () => {
    const { host, anna, ben, tick } = await table();
    const match = host.match();
    const board = (): StatsBoard => new StatsBoard(() => { const link = new Link(); link.setAddress(relayUrl); return link; });
    const known = new Set((await board().overview()).games.map((g) => g.id));
    for (let i = 0; i < 60_000 && match.phase !== 'gameOver'; i++) {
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
    expect(anna.match().asked + ben.match().asked).toBe(0);
    let game;
    for (let i = 0; i < 100 && !game; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      game = (await board().overview()).games.find((g) => g.replay && !known.has(g.id));
    }
    expect(game, 'the game is a replay').toBeDefined();
    const data = await board().replay(game!.id);
    expect(data).not.toBeNull();
    const again = netMatch({ ...data!, players: data!.seats }, DEFAULT_SETTINGS, { script: { turns: data!.turns, skipped: data!.skipped, seatChanges: data!.seatChanges, secrets: data!.secrets } })! as unknown as FogMatch;
    const seen = new Set<number>();
    for (let i = 0; i < 60_000 && again.replayState === 'playing' && again.phase !== 'gameOver'; i++) {
      again.update(1 / 30);
      again.trails.forEach((trail) => seen.add(trail.owner));
      again.volley?.shots.forEach((shot) => { if (shot.trail.length > 2) seen.add(shot.owner); });
    }
    expect(again.replayState).not.toBe('drifted');
    // Every seat's shots are in the replay, and nobody was asked who may have them: there is no seat to send them to.
    expect([...seen].sort()).toEqual([0, 1, 2]);
    expect(again.asked).toBe(0);
  }, 120_000);
});
