import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { BOARD_KEEP_DAYS, Leaderboard, BoardRejected, oldestBoardDay, type BoardConnection } from '../../src/net/leaderboard';
import { withProtocol } from '../../src/net/net';
import { shiftDate } from '../../src/sim/challenge';
import { CHALLENGE } from '../../src/sim/config';
import { readFileSync } from 'node:fs';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import type { ServerMessage } from '../../src/net/net';

/**
 * The daily leaderboard against the real relay: a run posted over the wire, the board read back,
 * and what the relay refuses to take. The relay is the same binary the deployment ships, with its
 * board file pointed at a throwaway directory.
 */
let serverProcess: ChildProcess;
let serverUrl: string;
let dataDir: string;

/** One connection to the relay, as the leaderboard client needs it. */
class RelayConnection implements BoardConnection {
  private socket: WebSocket | null = null;
  private listener: ((message: ServerMessage) => void) | null = null;
  private opened = false;

  constructor(private readonly url: string) {}

  onMessage(listener: (message: ServerMessage) => void): void {
    this.listener = listener;
  }

  async connect(): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.on('open', () => {
      this.opened = true;
      resolve();
    });
    socket.on('error', (error) => {
      if (!this.opened) reject(error);
    });
    socket.on('message', (data) => {
      try {
        this.listener?.(unpackWireMessage(data as Buffer) as ServerMessage);
      } catch {
        this.listener?.({ type: 'error', message: 'Malformed relay response' });
      }
    });
    socket.on('close', () => {
      if (this.opened) this.listener?.({ type: 'closed', message: 'Relay connection closed' });
    });
    await promise;
  }

  send(message: Parameters<BoardConnection['send']>[0]): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open');
    this.socket.send(packWireMessage(JSON.parse(JSON.stringify(message))));
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
  }
}

/** The client the app uses, on a connection to the test relay. */
const onRelay = (): Leaderboard => new Leaderboard(() => new RelayConnection(serverUrl));

async function freePort(): Promise<number> {
  const listener = createServer();
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const address = listener.address();
    if (!address || typeof address === 'string') {
      reject(new Error('Could not get test port'));
      return;
    }
    listener.close((error) => (error ? reject(error) : resolve(address.port)));
  });
  return promise;
}

async function waitForServer(url: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (serverProcess.exitCode === null && Date.now() < deadline) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const socket = new WebSocket(url);
    socket.once('open', () => {
      socket.close();
      resolve();
    });
    socket.once('error', reject);
    try {
      await promise;
      return;
    } catch {
      // The process has been spawned but its listener may not be up yet; there is no event to
      // await for that, and retrying without a breath would trip the relay's per-IP connect limit.
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  throw new Error(serverProcess.exitCode === null ? 'Rust relay did not become ready within 15 seconds' : 'Rust relay exited before becoming ready');
}

beforeAll(async () => {
  const port = await freePort();
  serverUrl = `ws://127.0.0.1:${port}`;
  dataDir = await mkdtemp(join(tmpdir(), 'slingshot-board-'));
  const binary = fileURLToPath(new URL('../../server/target/debug/slingshot-server', import.meta.url));
  serverProcess = spawn(binary, [], {
    env: {
      ...process.env,
      PORT: String(port),
      ALLOW_ALL_ORIGINS: '1',
      CONNECTIONS_PER_IP_PER_SECOND: '1000',
      MAX_MESSAGES_PER_SECOND: '100000',
      MAX_BYTES_PER_SECOND: '1000000000',
      DB_REQUESTS_PER_MINUTE: '1000000',
      DATABASE: join(dataDir, 'slingshot.db'),
      RUST_LOG: process.env.RELAY_LOG ?? 'info',
    },
    stdio: process.env.RELAY_LOG ? 'inherit' : 'ignore',
  });
  await waitForServer(serverUrl);
});

afterAll(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    const exited = once(serverProcess, 'exit');
    serverProcess.kill('SIGTERM');
    await exited;
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

// The relay keeps the boards of the last few days only, so the days here count back from today.
const TODAY = new Date().toISOString().slice(0, 10);
const daysAgo = (days: number): string => shiftDate(TODAY, -days);
const DAY = TODAY;
const OTHER_DAY = daysAgo(1);

describe('daily leaderboard', () => {
  it('posts a run and hands the board back with the run on it', async () => {
    const boards = onRelay();
    const board = await boards.submit(DAY, 'Ada', 4200);
    expect(board.day).toBe(DAY);
    expect(board.entries).toContainEqual({ rank: 1, name: 'Ada', score: 4200 });
    expect(board.you).toEqual({ rank: 1, name: 'Ada', score: 4200 });

    // A second look at the board needs no posting, and shows the same run.
    const seen = await boards.top(DAY);
    expect(seen.entries).toContainEqual({ rank: 1, name: 'Ada', score: 4200 });
  });

  it('keeps a player to one run a day, their best', async () => {
    const boards = onRelay();
    await boards.submit(OTHER_DAY, 'Ada', 900);
    const worse = await boards.submit(OTHER_DAY, 'Ada', 300);
    expect(worse.entries).toEqual([{ rank: 1, name: 'Ada', score: 900 }]);

    const better = await boards.submit(OTHER_DAY, 'Ada', 1500);
    expect(better.entries).toEqual([{ rank: 1, name: 'Ada', score: 1500 }]);
    expect(better.you).toEqual({ rank: 1, name: 'Ada', score: 1500 });
  });

  it('keeps two people behind one address apart by their names', async () => {
    // Every run here comes from the same address, like two people on one VPN.
    const boards = onRelay();
    const day = daysAgo(7);
    await boards.submit(day, 'Ada', 900);
    const grace = await boards.submit(day, 'Grace', 1500);
    expect(grace.entries).toEqual([{ rank: 1, name: 'Grace', score: 1500 }, { rank: 2, name: 'Ada', score: 900 }]);
    expect(grace.you).toEqual({ rank: 1, name: 'Grace', score: 1500 });
    expect((await boards.top(day, 'Ada')).you).toEqual({ rank: 2, name: 'Ada', score: 900 });
  });

  it('keeps each day its own board', async () => {
    const boards = onRelay();
    await boards.submit(daysAgo(2), 'Cy', 7000);
    const seen = await boards.top(daysAgo(2), 'Cy');
    expect(seen.entries).toEqual([{ rank: 1, name: 'Cy', score: 7000 }]);
    expect(seen.you).toEqual({ rank: 1, name: 'Cy', score: 7000 });
    // Without the name it was posted under, a look finds no run of the caller's.
    expect((await boards.top(daysAgo(2))).you).toBeNull();

    const today = await boards.top(daysAgo(3), 'Cy');
    expect(today.entries).toEqual([]);
    expect(today.you).toBeNull();
  });

  it('refuses a run that is not a run', async () => {
    const boards = onRelay();
    await expect(boards.submit('today', 'Ada', 100)).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit('2026-02-30', 'Ada', 100)).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(DAY, '   ', 100)).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(DAY, 'Ada', -1)).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(DAY, 'Ada', 10_000_001)).rejects.toThrow(/Invalid daily run/);
    await expect(boards.top('nope')).rejects.toThrow(/Invalid day/);

    // Nothing of that reached the board.
    const seen = await boards.top(daysAgo(4));
    expect(seen.entries).toEqual([]);
  });

  it('answers a connection that names its browser, as the game connects', async () => {
    const boards = new Leaderboard(() => new RelayConnection(withProtocol(`${serverUrl}/?b=AAECAwQFBgcICQoLDA0ODw`)));
    expect((await boards.top(TODAY)).day).toBe(TODAY);
  });

  it('takes runs only for the days it keeps a board for', async () => {
    const boards = onRelay();
    await expect(boards.submit(shiftDate(TODAY, 30), 'Ada', 100)).rejects.toThrow(/board is not open/);
    await expect(boards.submit(daysAgo(30), 'Ada', 100)).rejects.toThrow(/board is not open/);
    // Looking is never refused: a day it does not keep has an empty board.
    expect((await boards.top(shiftDate(TODAY, 30))).entries).toEqual([]);
    // A player ahead of UTC is already on tomorrow.
    expect((await boards.submit(shiftDate(TODAY, 1), 'Kiri', 300)).you?.score).toBe(300);
  });

  it('takes a name down to what the rest of the game shows', async () => {
    const boards = onRelay();
    const long = 'Bartholomew Featherstonehaugh';
    const board = await boards.submit(daysAgo(5), `  ${long}  `, 5);
    expect(board.you?.name).toBe(long.slice(0, 24));
  });

  it('refuses a name the board will not carry, and says so', async () => {
    const boards = onRelay();
    const rejected = await boards.submit(daysAgo(6), 'fuck', 9999).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(BoardRejected);
    expect((rejected as Error).message).toBe('That name is not allowed');

    // Nothing of it reached the board.
    expect((await boards.top(daysAgo(6))).entries).toEqual([]);
  });
});

describe('the shot of the day', () => {
  const shot = (points: number) => ({ points, sector: 2, down: [1], attempt: 2, left: 1, angle: 123.25, power: 61.5, trail: [10.5, 20, 30, 40.5] });

  it('keeps one shot for a day across all players, the one that paid the most', async () => {
    const boards = onRelay();
    const day = daysAgo(4);
    expect((await boards.top(day)).shot).toBeNull();

    // The board comes back with the shot, whole, however a number crossed the wire.
    const posted = await boards.submit(day, 'Ada', 500, shot(800));
    expect(posted.shot).toEqual({ ...shot(800), name: 'Ada' });

    // The run counts apart from its shot: a higher score with a weaker shot takes the board, not the shot.
    const stronger = await boards.submit(day, 'Ada', 900, shot(100));
    expect(stronger.you?.score).toBe(900);
    expect(stronger.shot?.points).toBe(800);

    const noShot = await boards.submit(day, 'Ada', 950);
    expect(noShot.shot?.points).toBe(800);

    const damaged = { ...shot(1200), terrain: [0, 1, 5] };
    const better = await boards.submit(day, 'Ada', 10, damaged);
    expect(better.shot).toEqual({ ...damaged, name: 'Ada' });
    expect((await onRelay().top(day)).shot).toEqual({ ...damaged, name: 'Ada' });
    expect(better.you?.score).toBe(950);
  });

  it('refuses a run with a broken shot', async () => {
    const boards = onRelay();
    await expect(boards.submit(daysAgo(6), 'Ada', 100, { ...shot(100), sector: CHALLENGE.SECTORS })).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(daysAgo(6), 'Ada', 100, { ...shot(100), trail: [1, 2, 3] })).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(daysAgo(6), 'Ada', 100, { ...shot(100), trail: new Array(CHALLENGE.SHOT_TRAIL * 2 + 2).fill(1) })).rejects.toThrow(/Invalid daily run/);
    await expect(boards.submit(daysAgo(6), 'Ada', 100, { ...shot(100), terrain: [-1] })).rejects.toThrow(/Invalid daily run/);
    expect((await boards.top(daysAgo(6))).entries).toEqual([]);
  });
});

describe('paging through past boards', () => {
  const contract = JSON.parse(readFileSync(fileURLToPath(new URL('../../server/protocol-contract.json', import.meta.url)), 'utf8')) as { daily: { keepDays: number; sectors: number; shotTrail: number } };

  it('keeps as many days as the relay does', () => {
    expect(BOARD_KEEP_DAYS).toBe(contract.daily.keepDays);
  });

  it('holds a shot to what the relay takes', () => {
    expect(CHALLENGE.SECTORS).toBe(contract.daily.sectors);
    expect(CHALLENGE.SHOT_TRAIL).toBe(contract.daily.shotTrail);
  });

  it('stops at the oldest day the relay still holds', () => {
    expect(oldestBoardDay('2026-10-23')).toBe('2026-10-16');
  });

  it('never goes before the first challenge', () => {
    expect(oldestBoardDay(CHALLENGE.EPOCH)).toBe(CHALLENGE.EPOCH);
    expect(oldestBoardDay(shiftDate(CHALLENGE.EPOCH, 2))).toBe(CHALLENGE.EPOCH);
  });
});

// Last in the file: it fills a day's board, which the tests above read as empty.
describe('the names one address may post under', () => {
  it('turns away the name that would be one too many from one address', async () => {
    const boards = onRelay();
    const day = daysAgo(6);
    for (let n = 0; n < 10; n++) await boards.submit(day, `Player ${n}`, 100 + n);
    await expect(boards.submit(day, 'One too many', 500)).rejects.toThrow(/Too many names/);
    // A name that is on the board already still posts.
    const again = await boards.submit(day, 'Player 0', 900);
    expect(again.you).toEqual({ rank: 1, name: 'Player 0', score: 900 });
  });
});
