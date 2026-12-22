import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { badgeDefinition, resetBadges } from '../../src/data/badges';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { defineExtension, setOnlineBadge } from '../../src/extensions/api';
import { registerExtensionCosmetics } from '../../src/extensions/cosmetics';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { MultiplayerSession, type NetMatch, type Transport } from '../../src/net/multiplayer';
import { withProtocol, type RoomRules, type ServerMessage } from '../../src/net/net';
import { describeRoom } from '../../src/ui/lobby/online-state';

/** The badge of a seat (`Extension.badges`, `setOnlineBadge`), through the real relay: what one client wears, what the others are told. */
const extension = defineExtension({
  id: 'my-ext',
  title: { de: 'Beispiel', en: 'Example' },
  description: { de: 'Eine Plakette.', en: 'A badge.' },
  badges: [
    { id: 'gold', name: { de: 'Gold', en: 'Gold' }, color: '#ffd27a', paths: ['M12 2 22 22H2Z'] },
    // The operator of this test's relay does not list this one.
    { id: 'tin', name: { de: 'Blech', en: 'Tin' }, paths: ['M4 4h16v16H4Z'] },
  ],
});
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
  constructor(private readonly claims: (address: URL) => void = () => {}, private readonly wears = true) {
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
    // Every session of this file is one page, so a client without the extension is one whose badge message never leaves.
    if (!this.wears && message.type === 'set_badge') return;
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
    env: { ...process.env, PORT: String(port), ALLOW_ALL_ORIGINS: '1', ALLOWED_ORIGINS: '', EXTRA_BADGES: 'my-ext:gold', CONNECTIONS_PER_IP_PER_SECOND: '1000', MAX_MESSAGES_PER_SECOND: '100000', MAX_BYTES_PER_SECOND: '1000000000', DATABASE: join(tmpdir(), `slingshot-badges-${port}.db`), RUST_LOG: 'warn' },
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
});

afterEach(async () => {
  resetBadges();
  await Promise.all([...links].map((link) => link.close()));
  links.clear();
});

afterAll(async () => {
  if (relay && relay.exitCode === null) {
    const exited = once(relay, 'exit');
    relay.kill('SIGTERM');
    await exited;
  }
});

async function until(done: () => boolean, what: string, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** One client. Every client of this file shares the page's registry, so what one "has" is set around its connection: the address says it. */
async function connect(claims?: (address: URL) => void, wears = true) {
  let match: NetMatch | null = null;
  const link = new Link(claims, wears);
  const session = new MultiplayerSession({ settings: () => cloneSettings(DEFAULT_SETTINGS), matchStarted: (m) => { match = m; }, matchRestarted() {}, matchEnded() {} }, link);
  await session.connect(relayUrl);
  return { session, link, match: () => match as NetMatch | null, badges: () => describeRoom(session)?.seats.map((seat) => seat.badge) };
}

/** Said in an update of the room, as it came over the wire: a seat without a badge has no such field. */
const lastSeats = (link: Link): object[] => link.messages.flatMap((message) => (message.type === 'room_update' ? [message.room.players] : [])).at(-1)!;

async function room() {
  // The guest connects first, while nothing is installed: it is the client without the extension.
  const guest = await connect(undefined, false);
  registerExtensionCosmetics(extension);
  const host = await connect();
  return { host, guest };
}

async function enter(host: Awaited<ReturnType<typeof connect>>, guest: Awaited<ReturnType<typeof connect>>): Promise<void> {
  host.session.createRoom({ name: 'Host', mode: 'ffa', gameMode: 'classic', rules, maxPlayers: 2 });
  await until(() => host.session.room !== null, 'the room');
  guest.session.joinRoom(host.session.room!.id, 'Guest');
  await until(() => guest.session.room !== null && host.session.room!.players.length === 2, 'the guest');
}

describe('a seat badge', () => {
  it('worn before the room reaches the other client, in the room and in the game', async () => {
    const { host, guest } = await room();
    setOnlineBadge('my-ext:gold');
    // Only the host: the guest's session was connected before anything was worn, and hears of the change while it is in no room.
    await enter(host, guest);
    expect(guest.badges()).toEqual(['my-ext:gold', null]);
    expect(lastSeats(guest.link)[1]).not.toHaveProperty('badge');

    guest.session.setReady(true);
    await until(() => !!host.session.room?.players[1].ready, 'ready');
    host.session.startGame();
    await until(() => !!guest.match(), 'the game');
    expect(guest.match()!.players.map((player) => player.badge)).toEqual(['my-ext:gold', null]);
    // The client without the extension has nothing to draw for it.
    resetBadges();
    expect(badgeDefinition(guest.match()!.players[0].badge)).toBeNull();
  });

  it('is said on connecting, changed in the room by `setOnlineBadge`, and taken off with null', async () => {
    registerExtensionCosmetics(extension);
    setOnlineBadge('my-ext:gold');
    const host = await connect();
    const guest = await connect();
    await enter(host, guest);
    // Both clients are this page, so both wear it.
    await until(() => guest.badges()?.join() === 'my-ext:gold,my-ext:gold', 'both badges');
    setOnlineBadge(null);
    await until(() => guest.badges()?.every((badge) => badge === null) ?? false, 'no badge');
    setOnlineBadge('my-ext:gold');
    await until(() => host.badges()?.every((badge) => badge === 'my-ext:gold') ?? false, 'the badge again');
  });

  it('that the operator did not list is refused, and one the client does not claim too', async () => {
    registerExtensionCosmetics(extension);
    const host = await connect();
    const unclaimed = await connect((address) => address.searchParams.delete('bd'));
    await enter(host, unclaimed);
    setOnlineBadge('my-ext:tin');
    for (const seat of [host, unclaimed]) await until(() => seat.link.messages.some((message) => message.type === 'badge_refused'), 'the refusal');
    setOnlineBadge('my-ext:gold');
    await until(() => host.badges()?.[0] === 'my-ext:gold', 'the listed one');
    expect(host.badges()).toEqual(['my-ext:gold', null]);
    // A refusal is no error a player reads.
    expect(host.session.notice).toBeNull();
  });

  it('sends nothing new for a game without one', async () => {
    const host = await connect();
    const guest = await connect();
    await enter(host, guest);
    for (const seat of lastSeats(guest.link)) expect(seat).not.toHaveProperty('badge');
    expect(new URL(withProtocol(relayUrl)).searchParams.has('bd')).toBe(false);
  });
});
