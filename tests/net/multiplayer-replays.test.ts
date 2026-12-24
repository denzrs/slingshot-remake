import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import type { SeatChange } from '../../src/game/replay';
import { reportLocalGame, trackLocalGame } from '../../src/net/localStats';
import type { NetMatch } from '../../src/net/multiplayer';
import type { LocalGameReport, RoomRules } from '../../src/net/net';
import { netMatch } from '../../src/net/netMatch';
import { StatsBoard } from '../../src/net/statsBoard';
import { POWER_UP_KINDS } from '../../src/sim/powerups';
import { createRelayHarness, defaultRoomRules as rules, type RustTransport, waitForSession } from './relayHarness';

const relay = createRelayHarness('slingshot-replays');

beforeAll(() => relay.start());
afterEach(() => relay.closeTransports());
afterAll(() => relay.stop());

describe('statistics and replays', () => {
  async function flyAgainFromTheRelay(dropGuest: boolean): Promise<void> {
    let hostMatch: NetMatch | null = null;
    const hostSession = await relay.connectSession({ matchStarted: (match) => { hostMatch = match; } });
    const guestSession = await relay.connectSession();
    const playRules: RoomRules = { ...rules, rounds: 2, maxPlanets: 5, edges: 'void' as const, fixedPower: false, powerUps: true, powerUpAmount: 4, powerUpKinds: [...POWER_UP_KINDS] };
    hostSession.createRoom({ name: 'Anna', mode: 'ffa', gameMode: 'classic', rules: playRules, maxPlayers: 3 });
    await waitForSession(hostSession, () => hostSession.room !== null);
    await waitForSession(guestSession, () => guestSession.rooms.some((room) => room.id === hostSession.room!.id));
    guestSession.joinRoom(hostSession.room!.id, 'Ben');
    await waitForSession(hostSession, () => hostSession.room?.players.length === 2);
    hostSession.addCpu('easy');
    await waitForSession(hostSession, () => hostSession.room?.players.length === 3);
    guestSession.setReady(true);
    await waitForSession(hostSession, () => hostSession.room!.players.slice(1).every((player) => player.ready));
    // The relay has kept the games of the tests before this one: only a game that is not among them is ours (a clock is no help
    // when the test before ended in the same second).
    const board = () => new StatsBoard(() => { const transport = relay.transport(); transport.setAddress(relay.serverUrl); return transport; });
    const known = new Set((await board().overview()).games.map((g) => g.id));
    hostSession.startGame();
    await waitForSession(hostSession, () => hostMatch !== null);
    const match = hostMatch!;
    const changes: SeatChange[] = [];
    match.onSeatChange((change) => changes.push(change));
    let dropped = false;

    // Both people shoot towards the nearest ship still flying, a little further off with every shot; the CPU thinks for itself.
    // (The offset follows the shot count and not the clock: a flight takes the same number of frames every time, so a
    // clock-driven aim can fall into step with it and repeat one blocked shot for good.)
    const dt = 1 / 30;
    const shots = new Map<number, number>();
    const bearing = (from: number): number => {
      const me = match.world.ships[from];
      const [target] = match.players
        .filter((q) => q.id !== from && q.alive)
        .map((q) => match.world.ships[q.id])
        .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
      return target ? (Math.atan2(-(target.y - me.y), target.x - me.x) * 180) / Math.PI : 90;
    };
    for (let i = 0; i < 60_000 && match.phase !== 'gameOver'; i++) {
      for (const p of match.players) {
        if (p.cpu || !match.canAim(p.id)) continue;
        const n = shots.get(p.id) ?? 0;
        shots.set(p.id, n + 1);
        match.setPlayerAim(p.id, bearing(p.id) + (((n * 37 + p.id * 91) % 41) - 20), 35 + ((n * 13 + p.id * 29) % 55));
        match.commitPlayer(p.id);
      }
      // The guest's connection is cut while a turn after the first volley is being aimed: the room tells the host, which passes the
      // seat over. The worlds are new each run and the first round may be over after one volley, so round 2 counts as well; and the
      // host is waited for, or the game could be over before the room's word of it has arrived.
      if (dropGuest && !dropped && match.phase === 'aiming' && (match.round > 1 || match.shotLog.turn > 0)) {
        dropped = true;
        (guestSession.client as RustTransport).rawSocket!.terminate();
        await waitForSession(hostSession, () => changes.some((c) => c.change === 'away'));
      }
      match.update(dt);
      hostSession.update(dt);
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
      // Let the sockets run now and then: a loop that never yields leaves the guest unread, and the relay
      // drops a client whose backlog grows (which ends the game early and nothing is kept for it).
      if (i % 200 === 199) await new Promise((resolve) => setImmediate(resolve));
    }
    expect(match.phase).toBe('gameOver');
    // What the room told the host went to the relay with the rest, and the game flies as it was played.
    if (dropGuest) {
      expect(dropped).toBe(true);
      expect(changes.some((c) => c.change === 'away'), 'the host passed the seat over').toBe(true);
    }

    // The relay writes behind a queue: ask until the game is on the list and flyable.
    let game;
    for (let i = 0; i < 400 && !game; i++) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      const overview = await board().overview();
      game = overview.games.find((g) => g.replay && !known.has(g.id));
    }
    expect(game, 'the game is on the list and can be flown again').toBeDefined();
    expect(game!.rounds).toBe(2);
    const data = await board().replay(game!.id);
    expect(data).not.toBeNull();
    expect(data!.seats).toHaveLength(3);

    // Fly it from what the relay has: the same ships end up with the same scores.
    if (dropGuest) expect(data!.seatChanges?.some((c) => c.change === 'away'), 'the relay kept that the guest dropped out').toBe(true);
    const again = netMatch({ ...data!, players: data!.seats }, DEFAULT_SETTINGS, { script: { turns: data!.turns, seatChanges: data!.seatChanges } })!;
    for (let i = 0; i < 60_000 && again.replayState === 'playing' && again.phase !== 'gameOver'; i++) again.update(dt);
    expect(again.replayState, `replay of ${data!.turns.length} turns, ${data!.seats.length} seats: the host ended in round ${match.round}, the replay in round ${again.round} (${again.phase})`).not.toBe('drifted');
    expect(again.phase).toBe('gameOver');
    expect(again.players.map((p) => Math.round(p.score))).toEqual(match.players.map((p) => Math.round(p.score)));
    expect(again.round).toBe(match.round);
  }

  it('a game played on the relay can be flown again from what the relay kept, with the same result', () => flyAgainFromTheRelay(false), 120_000);

  it('and so can one in which a guest lost the connection, so that the seat was passed over', () => flyAgainFromTheRelay(true), 120_000);

  it('keeps a game played on one device, without turns, and lists it as local and not to be watched again', async () => {
    const seats = ['easy', 'easy', 'off', 'off', 'off', 'off'] as const;
    const settings = { ...cloneSettings(DEFAULT_SETTINGS), rounds: 2, seats: [...seats] };
    const match = createMatch('horizon', settings, { seats: [...seats], seed: 6, deterministicCpu: true });
    let report: LocalGameReport | null = null;
    trackLocalGame(match, settings, (sent) => { report = sent; });
    for (let i = 0; i < 100_000 && match.phase !== 'gameOver'; i++) {
      match.update(1 / 30);
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
    }
    expect(report).not.toBeNull();
    const transport = relay.transport();
    transport.setAddress(relay.serverUrl);
    await reportLocalGame(report!, transport);

    const board = () => new StatsBoard(() => { const t = relay.transport(); t.setAddress(relay.serverUrl); return t; });
    let game;
    for (let i = 0; i < 400 && !game; i++) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      game = (await board().overview()).games.find((g) => g.local && g.gameMode === 'horizon');
    }
    expect(game, 'the game is on the list').toBeDefined();
    expect(game).toMatchObject({ local: true, replay: false, rounds: 2, cpus: 2, humans: 0 });
    expect(await board().replay(game!.id)).toBeNull();
  }, 60_000);

  it('keeps the game when a guest\'s connection drops and comes back', async () => {
    const { host, guest } = await relay.startRoom('classic');
    const guestTransport = guest.session.client as RustTransport;
    // The guest stays away until the host has been looked at: a fast reconnect would otherwise bring the seat back
    // in the same stretch of messages as the drop, and the seat would never be seen away.
    const comeBack = Promise.withResolvers<void>();
    guestTransport.holdConnect = comeBack.promise;
    const held = waitForSession(host.session, () => host.session.room?.players[1].connected === false);
    guestTransport.rawSocket!.terminate();
    await held;
    // The room and the game are still there, only the seat is marked: the game goes on without it.
    expect(host.session.room?.status).toBe('playing');
    expect(guest.session.match).not.toBeNull();
    expect(host.match().players[1]).toMatchObject({ away: true, alive: true });
    // The seat stays targetable until the volley has resolved and the next aiming phase begins.
    expect(host.match().world.ships[1].alive).toBe(true);
    comeBack.resolve();
    await waitForSession(host.session, () => host.session.room?.players[1].connected === true);
    expect(host.match().players[1].away).toBe(false);
    expect(host.match().world.ships[1].alive).toBe(true);
    await waitForSession(guest.session, () => !guest.session.reconnecting && guest.session.connected);
    expect(guest.session.room?.status).toBe('playing');
    expect(guest.session.you.playerId).toBe(1);
    // The host's next frame reaches the guest over the new connection.
    const state = guestTransport.waitForMessage((message) => message.type === 'state');
    host.session.update(1 / 30);
    await state;
    expect(host.session.room?.status).toBe('playing');
  }, 30_000);

  it('keeps the room when the host\'s connection drops and comes back', async () => {
    const { host, guest } = await relay.startRoom('classic');
    const hostTransport = host.session.client as RustTransport;
    const held = waitForSession(guest.session, () => guest.session.room?.players[0].connected === false);
    hostTransport.rawSocket!.terminate();
    await held;
    expect(guest.session.room?.status).toBe('playing');
    await waitForSession(guest.session, () => guest.session.room?.players[0].connected === true);
    await waitForSession(host.session, () => !host.session.reconnecting && host.session.connected);
    expect(host.session.isHost).toBe(true);
    const state = (guest.session.client as RustTransport).waitForMessage((message) => message.type === 'state');
    host.session.update(1 / 30);
    await state;
    expect(guest.session.room?.status).toBe('playing');
  }, 30_000);

  it('keeps the guests posted while the host draws no frames', async () => {
    const { guest } = await relay.startRoom('classic');
    // Nobody calls `update`, as in a hidden tab: the state still comes, from the host's heartbeat.
    await (guest.session.client as RustTransport).waitForMessage((message) => message.type === 'state');
  }, 10_000);
});
