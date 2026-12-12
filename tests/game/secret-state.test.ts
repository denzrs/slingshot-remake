import { describe, expect, it } from 'vitest';
import { SecretPickMatch } from '../../docs/examples/secret-pick';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { ClassicMatch, MAX_SECRET_BYTES } from '../../src/game';

const seats: Seat[] = ['human', 'human', 'human', 'easy', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats };
const options = { seats, seed: 11, online: true };

/** The host's match and the match a guest at seat `viewer` has built from the same game. */
function host(): SecretPickMatch {
  const match = new SecretPickMatch(settings, options);
  match.newMatch();
  match.viewer = 0;
  return match;
}
function guest(viewer: number): SecretPickMatch {
  const match = new SecretPickMatch(settings, options);
  match.newMatch();
  match.viewer = viewer;
  return match;
}

describe('a mode that keeps part of its state for one seat', () => {
  it('sends nothing extra when it keeps nothing: the game\'s own matches have no private part and no secret to take', () => {
    const plain = new ClassicMatch(settings, { seats, seed: 11 });
    plain.newMatch();
    for (let seat = 0; seat < 4; seat++) expect(plain.seatState(seat)).toBeNull();
    expect(plain.sendSecret(3)).toBe(false);
    plain.receiveSecret(1, 3);
    plain.restoreSeatState({ anything: 1 });
    // The snapshot is the base snapshot: no key of a secret mode's in it, before or after.
    expect(Object.keys(plain.snapshot())).not.toContain('revealed');
    expect(Object.keys(plain.snapshot())).toEqual(Object.keys(new ClassicMatch(settings, { seats, seed: 11 }).snapshot()));
  });

  it('keeps a seat\'s answer out of the public snapshot and hands it to that seat alone', () => {
    const match = host();
    const before = JSON.stringify(match.snapshot());
    match.receiveSecret(1, 4);
    match.receiveSecret(2, 9);
    // Nothing about it in what everybody is sent.
    expect(JSON.stringify(match.snapshot())).toBe(before);
    expect(match.seatState(1)).toEqual({ mine: 4 });
    expect(match.seatState(2)).toEqual({ mine: 9 });
    expect(match.seatState(3)).toBeNull();
    // The host knows its own, and only takes a seat's answer once, as the first.
    match.receiveSecret(1, 6);
    expect(match.seatState(1)).toEqual({ mine: 4 });
  });

  it('takes in only what it can use, whoever sends it: a value of the wrong shape, a seat that is not a person', () => {
    const match = host();
    for (const bad of [0, 10, 2.5, '3', null, undefined, { pick: 3 }, [3]]) match.receiveSecret(1, bad);
    match.receiveSecret(3, 5); // seat 3 is a CPU
    match.receiveSecret(9, 5); // no such seat
    for (let seat = 0; seat < 6; seat++) expect(match.seatState(seat)).toBeNull();
  });

  it('reveals the answers together: they move into the public snapshot and out of every seat\'s own part', () => {
    const match = host();
    match.receiveSecret(2, 9);
    match.receiveSecret(1, 4);
    match['reveal']();
    // In the order the host took them in: it decides which of two answers at once counts first.
    expect(match.snapshot().revealed).toEqual([{ seat: 2, pick: 9 }, { seat: 1, pick: 4 }]);
    expect(match.seatState(1)).toBeNull();
    expect(match.seatState(2)).toBeNull();
    // The next turn starts with none.
    match.receiveSecret(1, 5);
    expect(match.seatState(1)).toEqual({ mine: 5 });
  });

  it('is rebuilt by a guest from the public snapshot and its own part, in either order, and with parts missing', () => {
    const hosted = host();
    hosted.receiveSecret(1, 4);
    hosted.receiveSecret(2, 9);
    const snapshot = JSON.parse(JSON.stringify(hosted.snapshot()));

    const anna = guest(1);
    // The snapshot first, or the part first; neither needs the other.
    anna.restoreSeatState(hosted.seatState(1));
    anna.restoreSnapshot(snapshot);
    expect(anna.ownPick).toBe(4);
    const ben = guest(2);
    ben.restoreSnapshot(snapshot);
    expect(ben.ownPick).toBeNull();
    ben.restoreSeatState(hosted.seatState(2));
    expect(ben.ownPick).toBe(9);

    // Nothing of the other seat is anywhere in the match a guest has: not in a field, not in a snapshot it would send on.
    expect(anna.snapshot().revealed).toEqual([]);
    expect(JSON.stringify(anna.snapshot())).not.toContain('mine');
    expect(Object.values(anna as unknown as Record<string, unknown>).some((value) => value instanceof Map && [...value.values()].includes(9))).toBe(false);

    // A snapshot without the mode's own part (a host of an older build, or an empty frame) and a part taken away both leave the match standing.
    const bare = JSON.parse(JSON.stringify(snapshot));
    delete bare.revealed;
    expect(() => anna.restoreSnapshot(bare)).not.toThrow();
    expect(anna.snapshot().revealed).toEqual([]);
    anna.restoreSeatState(null);
    expect(anna.ownPick).toBeNull();
    expect(() => anna.restoreSeatState('not a part')).not.toThrow();
    expect(() => anna.restoreSeatState({ mine: 'x' })).not.toThrow();
    expect(anna.ownPick).toBeNull();
  });

  it('sends a secret only from a seat, and only what the relay would take', () => {
    const match = guest(1);
    const sent: unknown[] = [];
    // Before the net layer is there (a local game, a replay): nobody to tell.
    expect(match.pick(5)).toBe(false);
    match.secretOut = (value) => sent.push(value);
    expect(match.pick(5)).toBe(true);
    expect(match.sendSecret({ jump: [3, 4], stay: false })).toBe(true);
    expect(sent).toEqual([5, { jump: [3, 4], stay: false }]);
    for (const bad of [undefined, null, 'x'.repeat(MAX_SECRET_BYTES), () => 1]) expect(match.sendSecret(bad as unknown)).toBe(false);
    expect(sent).toHaveLength(2);
    // The stands have no seat to answer from.
    match.viewer = null;
    expect(match.sendSecret(5)).toBe(false);
  });
});
