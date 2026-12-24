import { describe, expect, it } from 'vitest';
import { packMessage, packWireMessage, readStateEnvelope, unpackWireMessage } from '../../src/net/messagepack';

describe('bonus events', () => {
  const bonus = (kinds: string[]) => ({ type: 'state', seq: 1, patch: {}, events: [{ type: 'bonus', player: 0, x: 10, y: 20, bonuses: kinds.map((kind) => ({ kind, points: 50 })) }] });

  it('carry the game\'s own extras and those of extensions, also ones this client has never heard of', () => {
    for (const kinds of [['firstBlood', 'opener'], ['firstBlood', 'who:knows'], ['made-up:far-hit']]) {
      const state = bonus(kinds);
      expect(unpackWireMessage(packWireMessage(state))).toEqual(state);
    }
  });

  it('refuse a kind that is neither the game\'s nor shaped like an extension\'s', () => {
    for (const kind of ['luck', 'Up:Case', 'a:b:c', `x:${'y'.repeat(80)}`]) expect(() => unpackWireMessage(packWireMessage(bonus([kind]))), kind).toThrow();
  });
});

describe('state wire envelope', () => {
  it('carries a shattered planet event and persistent terrain damage', () => {
    const state = { type: 'state', seq: 3, patch: { planets: [{ seed: 7, fractures: [0, 1.2] }] },
      events: [{ type: 'planetShatter', x: 640, y: 400, radius: 30, color: '#ef8469' }] };
    expect(unpackWireMessage(packWireMessage(state))).toEqual(state);
  });

  it('refuses a shattered planet whose colour is no colour', () => {
    const state = { type: 'state', seq: 4, patch: {}, events: [{ type: 'planetShatter', x: 640, y: 400, radius: 30, color: '#'.padEnd(200, 'f') }] };
    expect(() => unpackWireMessage(packWireMessage(state))).toThrow();
  });

  it('keeps sequence in the header and preserves the MessagePack payload bytes', () => {
    const state = { type: 'state', seq: 0x010203040506, patch: { t: 7, board: [1, 2] }, events: [] };
    const frame = packWireMessage(state);
    const payload = packMessage({ patch: state.patch, events: state.events });

    expect(Array.from(frame.subarray(0, 14))).toEqual([
      0x53, 0x4c, 0x4e, 0x47, 1, 1, 0, 0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(Array.from(frame.subarray(14))).toEqual(Array.from(payload));
    expect(unpackWireMessage(frame)).toEqual(state);
  });

  it('continues to accept legacy MessagePack control messages', () => {
    const message = { type: 'state', seq: 3, patch: {}, events: [] };
    expect(unpackWireMessage(packWireMessage({ type: 'lobby' }))).toEqual({ type: 'lobby' });
    expect(unpackWireMessage(packMessage({ type: 'lobby' }))).toEqual({ type: 'lobby' });
    expect(() => unpackWireMessage(packMessage(message))).toThrow('State messages require a versioned envelope');
  });

  it('rejects an unsupported envelope version', () => {
    const frame = packWireMessage({ type: 'state', seq: 1, patch: {}, events: [] });
    frame[4] = 2;
    expect(() => unpackWireMessage(frame)).toThrow('Invalid state envelope header');
  });

  it('can inspect the envelope sequence while preserving invalid payload bytes opaquely', () => {
    const frame = packWireMessage({ type: 'state', seq: 19, patch: {}, events: [] });
    const payload = new Uint8Array([0xc1]);
    const malformedPayloadFrame = new Uint8Array(14 + payload.byteLength);
    malformedPayloadFrame.set(frame.subarray(0, 14));
    malformedPayloadFrame.set(payload, 14);

    const envelope = readStateEnvelope(malformedPayloadFrame);
    expect(envelope.seq).toBe(19);
    expect(Array.from(envelope.payload)).toEqual([0xc1]);
    expect(() => unpackWireMessage(malformedPayloadFrame)).toThrow();
  });

  it('rejects missing state fields and invalid sequence numbers on both wire forms', () => {
    expect(() => packWireMessage({ type: 'state', seq: -1, patch: {}, events: [] })).toThrow('Invalid state sequence');
    const invalidSeq = packWireMessage({ type: 'state', seq: 1, patch: {}, events: [] });
    new DataView(invalidSeq.buffer).setBigUint64(6, BigInt(Number.MAX_SAFE_INTEGER) + 1n, false);
    expect(() => unpackWireMessage(invalidSeq)).toThrow('Invalid state sequence');
    expect(() => packWireMessage({ type: 'state', seq: 1, patch: [], events: [] })).toThrow('Invalid state patch');
    expect(() => packWireMessage({ type: 'state', seq: 1, patch: {}, events: {} })).toThrow('Invalid state events');
  });

  it('rejects malformed game events in state frames', () => {
    expect(() => packWireMessage({
      type: 'state', seq: 1, patch: {}, events: [{ type: 'turn', player: -1 }],
    })).toThrow('Invalid state events');
    const malformedPayload = packMessage({ patch: {}, events: [{ type: 'unknown' }] });
    const frame = new Uint8Array(14 + malformedPayload.length);
    frame.set([0x53, 0x4c, 0x4e, 0x47, 1, 1]);
    new DataView(frame.buffer).setBigUint64(6, 1n, false);
    frame.set(malformedPayload, 14);
    expect(() => unpackWireMessage(frame)).toThrow('Invalid state events');
  });

  it('checks sudden death events, and keeps a supernova to what a room can hold', () => {
    const send = (event: Record<string, unknown>) => () => packWireMessage({ type: 'state', seq: 1, patch: {}, events: [event] });
    const ship = (i: number) => ({ ship: i, x: 10, y: 20, angle: 45 });
    const planet = { x: 300, y: 200, radius: 30, color: '#fff' };
    const nova = (ships: unknown[], planets: unknown[]) => ({ type: 'supernova', x: 600, y: 400, ships, planets });

    expect(send({ type: 'suddenDeath', kind: 'gravity' })).not.toThrow();
    expect(send({ type: 'suddenDeath', kind: 'redGiant' })).not.toThrow();
    expect(send({ type: 'freeFire' })).not.toThrow();
    expect(send({ type: 'suddenDeath' })).toThrow('Invalid state events');
    expect(send({ type: 'suddenDeath', kind: 'meteors' })).toThrow('Invalid state events');

    const ships = (n: number) => Array.from({ length: n }, (_, i) => ship(i));
    expect(send(nova(ships(6), [planet]))).not.toThrow();
    // As many as any room seats, also in a build that opens rooms of six: the host's room may be bigger.
    expect(send(nova(ships(10), []))).not.toThrow();
    expect(send(nova(ships(11), []))).toThrow('Invalid state events');
    expect(send(nova([], Array(17).fill(planet)))).toThrow('Invalid state events');
    expect(send(nova([], [{ ...planet, radius: 1e9 }]))).toThrow('Invalid state events');
    expect(send(nova([], [{ ...planet, radius: -5 }]))).toThrow('Invalid state events');
    expect(send(nova([{ ...ship(0), angle: Infinity }], []))).toThrow('Invalid state events');
    expect(send({ ...nova([], []), x: 1e300 })).toThrow('Invalid state events');
    expect(send({ ...nova([], []), y: -1e300 })).toThrow('Invalid state events');
    expect(send(nova([{ ...ship(0), x: 1e300 }], []))).toThrow('Invalid state events');
  });

  it('accepts a kill by the sun or the horizon, and nothing else as a source', () => {
    const kill = (source?: unknown) => () => packWireMessage({ type: 'state', seq: 1, patch: {}, events: [{ type: 'kill', record: {
      killer: null, victim: 0, points: 0, self: false, friendly: false, combo: [], multiplier: 1, shots: 0, power: 0, at: 1, ...(source === undefined ? {} : { source }),
    } }] });
    expect(kill()).not.toThrow();
    expect(kill('sun')).not.toThrow();
    expect(kill('horizon')).not.toThrow();
    expect(kill('ufo')).toThrow('Invalid state events');
  });

  it('rejects malformed and non-map envelope payloads', () => {
    const malformed = new Uint8Array([0x53, 0x4c, 0x4e, 0x47, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0xc1]);
    expect(() => unpackWireMessage(malformed)).toThrow();

    const scalar = packMessage(1);
    const frame = new Uint8Array(14 + scalar.byteLength);
    frame.set([0x53, 0x4c, 0x4e, 0x47, 1, 1]);
    frame.set(scalar, 14);
    expect(() => unpackWireMessage(frame)).toThrow('Invalid state envelope payload');
  });

});

describe('what a client announces of its bonuses', () => {
  it('is nothing without any, and the ids it has in `w` with them', async () => {
    const { withProtocol } = await import('../../src/net/net');
    const { registerBonus, unregisterBonus } = await import('../../src/game/bonuses');
    expect(new URL(withProtocol('ws://relay.example:8080')).searchParams.has('w')).toBe(false);
    const text = { de: 'x', en: 'x' };
    registerBonus({ id: 'mine:far-hit', name: text, hint: text, color: '#aabbcc', points: 10, detect: () => true });
    expect(new URL(withProtocol('ws://relay.example:8080')).searchParams.get('w')).toBe('mine:far-hit');
    unregisterBonus('mine:far-hit');
  });
});

describe('the frame for one seat', () => {
  const seat = { type: 'seat_state', seq: 0x0102030405, seat: 3, state: { pick: 7, spot: [4.5, 9] } };

  it('has the sequence and the seat in a readable header, and a payload the relay never has to read', () => {
    const frame = packWireMessage(seat);
    expect(Array.from(frame.subarray(0, 16))).toEqual([0x53, 0x4c, 0x4e, 0x47, 1, 2, 0, 0, 0, 1, 2, 3, 4, 5, 0, 3]);
    expect(Array.from(frame.subarray(16))).toEqual(Array.from(packMessage({ state: seat.state })));
    expect(unpackWireMessage(frame)).toEqual(seat);
  });

  it('carries the shots a seat is sent with or without its part of the state, and takes them away with null', () => {
    const shots = { trails: { from: 0, items: [{ owner: 3, points: [1, 2, 3, 4], volley: 0 }] }, volley: null };
    const both = { ...seat, shots };
    expect(unpackWireMessage(packWireMessage(both))).toEqual(both);
    const only = { type: 'seat_state', seq: 7, seat: 3, shots };
    expect(unpackWireMessage(packWireMessage(only))).toEqual(only);
    expect('state' in (unpackWireMessage(packWireMessage(only)) as object)).toBe(false);
    expect(unpackWireMessage(packWireMessage({ type: 'seat_state', seq: 7, seat: 3, shots: null }))).toEqual({ type: 'seat_state', seq: 7, seat: 3, shots: null });
    // A frame that says nothing is none.
    expect(() => packWireMessage({ type: 'seat_state', seq: 7, seat: 3 })).toThrow();
  });

  it('is not a public state frame: the readable header of the one the relay hands to everybody refuses it', () => {
    expect(() => readStateEnvelope(packWireMessage(seat))).toThrow();
  });

  it('takes a part away with null, and refuses a seat that is not a seat or a state that is nothing', () => {
    expect(unpackWireMessage(packWireMessage({ ...seat, state: null }))).toEqual({ ...seat, state: null });
    for (const bad of [{ seat: -1 }, { seat: 65536 }, { seat: 1.5 }, { seq: -1 }, { seq: 1.5 }, { state: undefined }]) {
      expect(() => packWireMessage({ ...seat, ...bad }), JSON.stringify(bad)).toThrow();
    }
    const frame = packWireMessage(seat);
    expect(() => unpackWireMessage(frame.subarray(0, 16))).toThrow();
  });

  it('leaves the public frame of a game without secrets as it was, byte for byte', () => {
    const state = { type: 'state', seq: 9, patch: { t: 1 }, events: [] };
    const frame = packWireMessage(state);
    expect(frame[5]).toBe(1);
    expect(frame.byteLength).toBe(14 + packMessage({ patch: state.patch, events: state.events }).byteLength);
  });
});
