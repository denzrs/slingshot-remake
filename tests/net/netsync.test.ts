import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createMatch } from '../../src/game';
import type { ClassicMatch } from '../../src/game/classic';
import type { HorizonMatch } from '../../src/game/horizon';
import { SnapshotDecoder, SnapshotEncoder } from '../../src/net/netsync';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';

/** Trail points are rounded on the wire; round the expected side the same way before comparing. */
function normalized(value: unknown): unknown {
  const round = (n: number) => Math.round(n * 10) / 10 + 0;
  // A reviver would run once per trail coordinate, which is slow for the thousands of points a snapshot carries.
  const walk = (node: unknown, key?: string): unknown => {
    if (Array.isArray(node)) return key === 'trail' || key === 'points' ? node.map(round) : node.map((item) => walk(item));
    if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      for (const k of Object.keys(record)) record[k] = walk(record[k], k);
    }
    return node;
  };
  return walk(JSON.parse(JSON.stringify(value)));
}

const seats = (n: number): Seat[] => [...Array(n).fill('hard'), ...Array(6 - n).fill('off')];

/** Host and guest: every patch the host encodes must rebuild exactly the host's snapshot on the guest. */
function sync(mode: 'classic' | 'horizon') {
  const host = createMatch(mode, { ...DEFAULT_SETTINGS, rounds: 2, seats: seats(4) }, { seats: seats(4), seed: 7, deterministicCpu: true }) as ClassicMatch | HorizonMatch;
  const encoder = new SnapshotEncoder();
  const decoder = new SnapshotDecoder();
  for (let i = 0; i < 60 * 40 && host.phase !== 'gameOver'; i++) {
    host.update(1 / 60);
    if (i % 4) continue;
    // Over the wire and back, exactly as the relay would do it.
    const patch = JSON.parse(JSON.stringify(encoder.encode(host.snapshot())));
    const rebuilt = decoder.apply(patch);
    expect(rebuilt).not.toBeNull();
    // toEqual on snapshots with thousands of trail points is slow; only reach for it to explain a mismatch.
    const actual = normalized(rebuilt);
    const expected = normalized(host.snapshot());
    if (!isDeepStrictEqual(actual, expected)) expect(actual).toEqual(expected);
  }
}

describe('state patches', () => {
  it('stays null until a full frame has arrived, however many partial patches come first', () => {
    const decoder = new SnapshotDecoder();
    expect(decoder.apply({ volley: null, phase: 'aiming' })).toBeNull();
    const host = createMatch('classic', { ...DEFAULT_SETTINGS, rounds: 2, seats: seats(2) }, { seats: seats(2), seed: 7, deterministicCpu: true }) as ClassicMatch;
    const full = JSON.parse(JSON.stringify(new SnapshotEncoder().encode(host.snapshot())));
    expect(decoder.apply(full)?.world).toBeDefined();
  });


  it('sends a trail list whole when a trail was left out or let in between, and only the news when trails were added at the end', () => {
    const trail = (owner: number) => ({ owner, points: [owner, owner], volley: 0 });
    const [a, b, c, d] = [trail(0), trail(1), trail(2), trail(1)];
    const encoder = new SnapshotEncoder();
    const decoder = new SnapshotDecoder();
    const send = (trails: unknown[]) => {
      const patch = JSON.parse(JSON.stringify(encoder.encode({ trails, volley: null })));
      return { from: patch.trails.from as number, items: (decoder.merge(patch).trails as unknown[]).length };
    };
    expect(send([a, c])).toEqual({ from: 0, items: 2 });
    expect(send([a, c, d])).toEqual({ from: 2, items: 3 });
    // b is let in between the ones the guest has: the list is not the old one with more at the end.
    expect(send([a, b, c, d])).toEqual({ from: 0, items: 4 });
    // c is left out in the middle, and the list is as long as it was before the one that came after.
    expect(send([a, b, d, trail(2)])).toEqual({ from: 0, items: 4 });
  });

  for (const mode of ['classic', 'horizon'] as const) {
    it(`rebuilds the ${mode} host state exactly`, () => {
      sync(mode);
    }, 30_000);
  }

  it('sends nothing for an unchanged state apart from the clock', () => {
    const host = createMatch('classic', { ...DEFAULT_SETTINGS, seats: seats(3) }, { seats: seats(3) }) as ClassicMatch;
    const encoder = new SnapshotEncoder();
    encoder.encode(host.snapshot());
    expect(Object.keys(encoder.encode(host.snapshot()))).toEqual([]);
  });
});
