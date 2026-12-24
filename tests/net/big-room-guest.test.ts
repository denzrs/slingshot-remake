import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NetMatch } from '../../src/net/multiplayer';
import { DEFAULT_SEATS, setFieldSize, setSeatLimit } from '../../src/sim/config';
import { createRelayHarness, defaultRoomRules, type RustTransport, waitForSession } from './relayHarness';

const relay = createRelayHarness('slingshot-big', { MAX_SEATS: '10' });
const BIG = { width: 1600, height: 1000 };

beforeAll(() => relay.start());
afterEach(async () => {
  setSeatLimit(DEFAULT_SEATS);
  setFieldSize(null);
  await relay.closeTransports();
});
afterAll(() => relay.stop());

describe('a guest whose build holds six, in a room of ten', () => {
  it('plays the match to the end, on the host\'s field with all ten ships', async () => {
    // The host's build: ten seats and a bigger field. Both builds run in this process, so the limit goes back to six for the guest.
    setSeatLimit(10);
    setFieldSize(() => BIG);
    let hostMatch: NetMatch | null = null;
    let guestMatch: NetMatch | null = null;
    const host = await relay.connectSession({ matchStarted: (match) => { hostMatch = match; } });
    host.createRoom({ name: 'Anna', mode: 'ffa', gameMode: 'classic', rules: { ...defaultRoomRules, rounds: 1, killcam: 'off' }, maxPlayers: 10 });
    await waitForSession(host, () => host.room !== null);

    setSeatLimit(DEFAULT_SEATS);
    const guest = await relay.connectSession({ matchStarted: (match) => { guestMatch = match; } });
    await waitForSession(guest, () => guest.rooms.some((room) => room.id === host.room!.id));
    guest.joinRoom(host.room!.id, 'Ben');
    await waitForSession(host, () => host.room?.players.length === 2);
    for (let i = 0; i < 8; i++) host.addCpu('easy');
    await waitForSession(guest, () => guest.room?.players.length === 10);
    guest.setReady(true);
    await waitForSession(host, () => host.room!.players.every((player, i) => i === 0 || player.ready));
    host.startGame();
    await waitForSession(host, () => hostMatch !== null);
    await waitForSession(guest, () => guestMatch !== null);

    const running = hostMatch! as NetMatch;
    const mirrored = guestMatch! as NetMatch;
    const DT = 1 / 30;
    for (let i = 0; i < 40_000 && mirrored.phase !== 'gameOver'; i++) {
      const state = (guest.client as RustTransport).waitForMessage((message) => message.type === 'state');
      if (running.phase === 'aiming') {
        host.input({ kind: 'aim', angle: 0, power: 55 });
        host.input({ kind: 'fire' });
        guest.input({ kind: 'aim', angle: 180, power: 55 });
        guest.input({ kind: 'fire' });
      }
      running.update(DT);
      if (running.phase === 'roundOver' && running.phaseTime > 1) host.advance();
      host.update(DT);
      guest.update(DT);
      await state;
    }

    expect(running.phase).toBe('gameOver');
    expect(mirrored.phase).toBe('gameOver');
    expect(mirrored.players).toHaveLength(10);
    expect(mirrored.world.ships).toHaveLength(10);
    expect({ width: mirrored.world.width, height: mirrored.world.height }).toEqual(BIG);
    expect(mirrored.players.map((p) => p.score)).toEqual(running.players.map((p) => p.score));
    expect(guest.room?.players).toHaveLength(10);
    expect(guest.notice).toBeNull();
  }, 120_000);
});
