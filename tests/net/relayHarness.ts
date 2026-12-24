import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { MultiplayerSession, type NetMatch, type Transport } from '../../src/net/multiplayer';
import type { RoomRules, ServerMessage } from '../../src/net/net';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';

export class RustTransport implements Transport {
  private url = '';
  /** Closed on purpose by the test: no reconnecting, and the relay is told so it frees the seat at once. */
  private closing = false;
  private socket: WebSocket | null = null;
  get rawSocket(): WebSocket | null { return this.socket; }
  private edit: (message: ServerMessage) => ServerMessage;
  private listener: ((message: ServerMessage) => void) | null = null;
  private messageWaiters = new Set<{ predicate: (message: ServerMessage) => boolean; resolve: () => void }>();
  private activeTransports: Set<RustTransport>;

  waitForMessage(predicate: (message: ServerMessage) => boolean): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.messageWaiters.add({ predicate, resolve });
    return promise;
  }

  constructor(activeTransports: Set<RustTransport>, edit: (message: ServerMessage) => ServerMessage = (message) => message) {
    this.activeTransports = activeTransports;
    this.edit = edit;
    activeTransports.add(this);
  }

  get address(): string { return this.url; }

  setAddress(url: string): void { this.url = url; }

  onMessage(listener: (message: ServerMessage) => void): void { this.listener = listener; }

  /** While set, `connect` waits for it: a test keeps a dropped client away for as long as it needs to look at the room. */
  holdConnect: Promise<void> | null = null;

  async connect(): Promise<void> {
    await this.holdConnect;
    this.closing = false;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const socket = new WebSocket(this.url);
    this.socket = socket;
    let opened = false;
    socket.on('open', () => { opened = true; resolve(); });
    socket.on('error', (error) => { if (!opened) reject(error); });
    socket.on('message', (data) => {
      try {
        const message = unpackWireMessage(data as Buffer) as ServerMessage;
        const edited = this.edit(message);
        this.listener?.(edited);
        for (const waiter of this.messageWaiters) {
          if (!waiter.predicate(edited)) continue;
          this.messageWaiters.delete(waiter);
          waiter.resolve();
        }
      } catch {
        this.listener?.({ type: 'error', message: 'Malformed relay response' });
      }
    });
    socket.on('close', () => {
      this.activeTransports.delete(this);
      if (opened && !this.closing) this.listener?.({ type: 'closed', message: 'Test relay connection closed' });
    });
    await promise;
  }

  send(message: Parameters<Transport['send']>[0]): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open');
    this.socket.send(packWireMessage(JSON.parse(JSON.stringify(message))));
  }

  async close(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    this.closing = true;
    if (!socket || socket.readyState === WebSocket.CLOSED) return;
    const closed = once(socket, 'close');
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(packWireMessage({ type: 'leave_room' }));
      socket.close();
    } else socket.terminate();
    await closed;
  }
}

export interface Client {
  session: MultiplayerSession;
  /** The match this client mirrors (or runs, for the host). */
  match(): NetMatch;
  syncElapsed: number;
}

export const defaultRoomRules: RoomRules = {
  rounds: 2,
  maxPlanets: 3,
  invisiblePlanets: false,
  edges: 'wall' as const,
  fixedPower: true,
  fixedPowerLevel: 55,
  maxPower: 100,
  shotTime: 30,
  styleBonuses: true,
  neighborGrace: 0,
  simultaneousShots: false,
  killcam: 'auto',
  hiddenAim: false,
  fadingTrails: 0,
  suddenDeath: true,
  mayhem: 0,
  betting: false,
  chatPlayersOnly: false,
  powerUps: false,
  powerUpKinds: ['preview', 'teleport', 'splitter', 'antigravity', 'shield'],
  powerUpAmount: 2,
  anomalies: [],
};

async function freePort(): Promise<number> {
  const listener = createServer();
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const address = listener.address();
    if (!address || typeof address === 'string') { reject(new Error('Could not get test port')); return; }
    listener.close((error) => (error ? reject(error) : resolve(address.port)));
  });
  return promise;
}

async function waitForServer(serverProcess: ChildProcess, url: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (serverProcess.exitCode === null && Date.now() < deadline) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const socket = new WebSocket(url);
    socket.once('open', () => { socket.close(); resolve(); });
    socket.once('error', reject);
    try { await promise; return; } catch {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  throw new Error(serverProcess.exitCode === null ? 'Rust relay did not become ready within 15 seconds' : 'Rust relay exited before becoming ready');
}

export function waitForSession(session: MultiplayerSession, predicate: () => boolean): Promise<void> {
  if (predicate()) return Promise.resolve();
  const { promise, resolve } = Promise.withResolvers<void>();
  const unsubscribe = session.subscribe(() => {
    if (!predicate()) return;
    unsubscribe();
    resolve();
  });
  if (predicate()) { unsubscribe(); resolve(); }
  return promise;
}

/** `extraEnv` sets what an operator would, such as `MAX_SEATS`. */
export function createRelayHarness(dbPrefix = 'slingshot', extraEnv: Record<string, string> = {}) {
  const activeTransports = new Set<RustTransport>();
  let serverProcess: ChildProcess;
  let serverUrl = '';

  const transport = (edit?: (message: ServerMessage) => ServerMessage) => new RustTransport(activeTransports, edit);

  const start = async (): Promise<void> => {
    const port = await freePort();
    serverUrl = `ws://127.0.0.1:${port}`;
    const binary = fileURLToPath(new URL('../../server/target/debug/slingshot-server', import.meta.url));
    serverProcess = spawn(binary, [], {
      // The relay opens a daily leaderboard wherever it runs; this one writes it to a throwaway file
      // rather than leaving a board behind in the working tree.
      env: {
        ...process.env,
        PORT: String(port),
        ALLOW_ALL_ORIGINS: '1',
        ALLOWED_ORIGINS: '',
        STATS: '1',
        RENAME_COOLDOWN_MS: '50',
        CONNECTIONS_PER_IP_PER_SECOND: '1000',
        MAX_MESSAGES_PER_SECOND: '100000',
        MAX_BYTES_PER_SECOND: '1000000000',
        DB_REQUESTS_PER_MINUTE: '1000000',
        DATABASE: join(tmpdir(), `${dbPrefix}-${port}.db`),
        RUST_LOG: process.env.RUST_LOG ?? 'info',
        ...extraEnv,
      },
      stdio: process.env.RELAY_LOG ? 'inherit' : 'ignore',
    });
    await waitForServer(serverProcess, serverUrl);
  };

  const closeTransports = async (): Promise<void> => {
    await Promise.all([...activeTransports].map((t) => t.close()));
    activeTransports.clear();
  };

  const stop = async (): Promise<void> => {
    if (serverProcess && serverProcess.exitCode === null) {
      const exited = once(serverProcess, 'exit');
      serverProcess.kill('SIGTERM');
      await exited;
    }
  };

  const connectSession = async (
    hooks: Partial<ConstructorParameters<typeof MultiplayerSession>[0]> = {},
    settings = DEFAULT_SETTINGS,
    edit?: (message: ServerMessage) => ServerMessage,
  ): Promise<MultiplayerSession> => {
    const session = new MultiplayerSession(
      { settings: () => cloneSettings(settings), matchStarted() {}, matchRestarted() {}, matchEnded() {}, ...hooks },
      transport(edit),
    );
    await session.connect(serverUrl);
    return session;
  };

  const startRoom = async (
    gameMode: 'classic' | 'solar' | 'horizon',
    names = ['Anna', 'Ben'],
    roomRules: RoomRules = defaultRoomRules,
  ): Promise<{ host: Client; guest: Client }> => {
    let hostMatch: NetMatch | null = null;
    let guestMatch: NetMatch | null = null;
    const hostSession = await connectSession({ matchStarted: (match) => { hostMatch = match; } });
    const guestSession = await connectSession({ matchStarted: (match) => { guestMatch = match; } });
    hostSession.createRoom({ name: names[0], mode: 'ffa', gameMode, rules: roomRules, maxPlayers: 2 });
    await waitForSession(hostSession, () => hostSession.room !== null);
    await waitForSession(guestSession, () => guestSession.rooms.some((room) => room.id === hostSession.room!.id));
    guestSession.joinRoom(hostSession.room!.id, names[1]);
    await waitForSession(guestSession, () => guestSession.room?.players.length === 2);
    await waitForSession(hostSession, () => hostSession.room?.players.length === 2);
    guestSession.setReady(true);
    await waitForSession(hostSession, () => hostSession.room!.players.slice(1).every((player) => player.ready));
    await waitForSession(guestSession, () => guestSession.room!.players.slice(1).every((player) => player.ready));
    hostSession.startGame();
    await waitForSession(hostSession, () => hostMatch !== null);
    await waitForSession(guestSession, () => guestMatch !== null);
    return {
      host: { session: hostSession, match: () => hostMatch!, syncElapsed: 0 },
      guest: { session: guestSession, match: () => guestMatch!, syncElapsed: 0 },
    };
  };

  return {
    get serverUrl() { return serverUrl; },
    transport,
    start,
    closeTransports,
    stop,
    connectSession,
    startRoom,
  };
}
