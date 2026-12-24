import { isPowerUp } from '../sim/powerups';
import { BONUS_KINDS, FIELD_MAX, isFieldSize, KILL_SOURCES, SEAT_CEILING, SUDDEN_DEATH_KINDS } from '../sim/config';
import { Packr, Unpackr } from 'msgpackr';
import type { StatePatch } from './netsync';
import { isExtraBonusName, MAX_EXTRA_BONUSES } from '../game/bonuses';

// Records are a msgpackr extension, not plain MessagePack, and rmp-serde cannot decode them.
const encoder = new Packr({ useRecords: false });
const decoder = new Unpackr({ useRecords: false });

const STATE_MAGIC = new Uint8Array([0x53, 0x4c, 0x4e, 0x47]); // SLNG
const STATE_VERSION = 1;
const STATE_KIND = 1;
/** The kind of a frame for one seat: the part of the state only that seat may have. The header has the seat after the sequence. */
const STATE_KIND_SEAT = 2;
const STATE_HEADER_BYTES = 14;
const SEAT_HEADER_BYTES = 16;
/** A seat is two bytes in the header. */
const MAX_SEAT = 0xffff;
/** A supernova shatters at most this many planets (the field holds 8, and a few planted by power-ups), none bigger than this. */
const NOVA_PLANETS = 16;
const NOVA_PLANET_RADIUS = 200;
/** The blast and the ships it takes lie on the field, give or take this much: the sound times each blast by its distance. */
const NOVA_MARGIN = 400;

/** Match JSON.stringify's omission of optional object fields, recursively. */
function normalizeMessagePackValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => item === undefined ? null : normalizeMessagePackValue(item));
  }
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, normalizeMessagePackValue(item)]),
    );
  }
  return value;
}

/** MessagePack helpers restricted to standard maps/arrays for Rust interoperability. */
export function packMessage(value: unknown): Uint8Array {
  return encoder.pack(normalizeMessagePackValue(value));
}

export function unpackMessage(bytes: Uint8Array): unknown {
  return decoder.unpack(bytes);
}

/** Encode state updates with a readable fixed header and opaque MessagePack payload. */
export function packWireMessage(value: unknown): Uint8Array {
  if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'seat_state') return packSeatState(value as SeatMessage);
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'state') {
    return packMessage(value);
  }
  const message = value as { seq?: unknown; patch?: unknown; events?: unknown };
  validateStateMessage(message);
  const payload = packMessage({ patch: message.patch, events: message.events });
  const bytes = new Uint8Array(STATE_HEADER_BYTES + payload.byteLength);
  bytes.set(STATE_MAGIC, 0);
  bytes[4] = STATE_VERSION;
  bytes[5] = STATE_KIND;
  new DataView(bytes.buffer).setBigUint64(6, BigInt(message.seq as number), false);
  bytes.set(payload, STATE_HEADER_BYTES);
  return bytes;
}

/** What a seat's frame says: its part of the state, the shots it is sent, or both. */
interface SeatMessage {
  seq?: unknown;
  seat?: unknown;
  state?: unknown;
  shots?: unknown;
}

/**
 * A frame for one seat: the readable header (the sequence of the public frame it goes with, and the seat) and what is the seat's alone:
 * its part of the state (`null` when the seat has none any more) and the change in the shots it is sent (`null` when it is sent what
 * everybody is). A frame holds the one, the other or both. The relay reads the header to know where to send it and never the payload.
 */
function packSeatState(message: SeatMessage): Uint8Array {
  validateSeatMessage(message);
  const payload = packMessage({ state: message.state, shots: message.shots });
  const bytes = new Uint8Array(SEAT_HEADER_BYTES + payload.byteLength);
  bytes.set(STATE_MAGIC, 0);
  bytes[4] = STATE_VERSION;
  bytes[5] = STATE_KIND_SEAT;
  const view = new DataView(bytes.buffer);
  view.setBigUint64(6, BigInt(message.seq as number), false);
  view.setUint16(14, message.seat as number, false);
  bytes.set(payload, SEAT_HEADER_BYTES);
  return bytes;
}

function validateSeatMessage(message: SeatMessage): void {
  if (!Number.isSafeInteger(message.seq) || (message.seq as number) < 0) throw new Error('Invalid state sequence');
  if (!Number.isSafeInteger(message.seat) || (message.seat as number) < 0 || (message.seat as number) > MAX_SEAT) throw new Error('Invalid seat');
  if (message.state === undefined && message.shots === undefined) throw new Error('Invalid seat state');
}

/** Decode standard MessagePack messages or state envelopes from the relay. */
export function unpackWireMessage(bytes: Uint8Array): unknown {
  if (!isStateEnvelope(bytes)) {
    const value = unpackMessage(bytes);
    if (value && typeof value === 'object' && !Array.isArray(value) && (value as { type?: unknown }).type === 'state') {
      throw new Error('State messages require a versioned envelope');
    }
    return value;
  }
  if (bytes.byteLength > 5 && bytes[4] === STATE_VERSION && bytes[5] === STATE_KIND_SEAT) return unpackSeatState(bytes);
  if (bytes.byteLength < STATE_HEADER_BYTES || bytes[4] !== STATE_VERSION || bytes[5] !== STATE_KIND) {
    throw new Error('Invalid state envelope header');
  }
  const { seq, payload: payloadBytes } = readStateEnvelope(bytes);
  const payload = unpackMessage(payloadBytes);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid state envelope payload');
  }
  const state = { ...(payload as { patch?: unknown; events?: unknown }), type: 'state', seq };
  validateStateMessage(state);
  return state;
}

function unpackSeatState(bytes: Uint8Array): { type: 'seat_state'; seq: number; seat: number; state?: unknown; shots?: StatePatch | null } {
  if (bytes.byteLength <= SEAT_HEADER_BYTES) throw new Error('Invalid state envelope header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seq = Number(view.getBigUint64(6, false));
  const seat = view.getUint16(14, false);
  const payload = unpackMessage(bytes.subarray(SEAT_HEADER_BYTES));
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('state' in payload || 'shots' in payload)) throw new Error('Invalid state envelope payload');
  const { state, shots } = payload as { state?: unknown; shots?: StatePatch | null };
  const message = { type: 'seat_state' as const, seq, seat, ...('state' in payload ? { state } : {}), ...('shots' in payload ? { shots } : {}) };
  validateSeatMessage(message);
  return message;
}

/** Read a state sequence and the opaque payload slice without decoding the payload. */
export function readStateEnvelope(bytes: Uint8Array): { seq: number; payload: Uint8Array } {
  if (!isStateEnvelope(bytes)) throw new Error('Invalid state envelope magic');
  if (bytes.byteLength <= STATE_HEADER_BYTES || bytes[4] !== STATE_VERSION || bytes[5] !== STATE_KIND) {
    throw new Error('Invalid state envelope header');
  }
  const seq = Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(6, false));
  if (!Number.isSafeInteger(seq)) throw new Error('Invalid state sequence');
  return { seq, payload: bytes.subarray(STATE_HEADER_BYTES) };
}

function validateStateMessage(message: { seq?: unknown; patch?: unknown; events?: unknown }): void {
  if (!Number.isSafeInteger(message.seq) || (message.seq as number) < 0) {
    throw new Error('Invalid state sequence');
  }
  if (!message.patch || typeof message.patch !== 'object' || Array.isArray(message.patch)) {
    throw new Error('Invalid state patch');
  }
  checkFieldSize((message.patch as { world?: unknown }).world);
  if (!Array.isArray(message.events) || !message.events.every(isGameEvent)) throw new Error('Invalid state events');
}

/** A world on the wire says how big its field is: a size no match can be played on is a bad state. */
function checkFieldSize(world: unknown): void {
  if (!world || typeof world !== 'object') return;
  const { width, height } = world as { width?: unknown; height?: unknown };
  if ((width !== undefined || height !== undefined) && !isFieldSize(width, height)) throw new Error('Invalid state field size');
}

function isGameEvent(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  const finite = (key: string) => typeof event[key] === 'number' && Number.isFinite(event[key]);
  const index = (key: string) => Number.isSafeInteger(event[key]) && (event[key] as number) >= 0;
  const kindOf = (kind: unknown): boolean => isPowerUp(kind);
  const record = (candidate: unknown): candidate is Record<string, unknown> =>
    !!candidate && typeof candidate === 'object' && !Array.isArray(candidate);
  const within = (n: unknown, size: number) => typeof n === 'number' && n >= -NOVA_MARGIN && n <= size + NOVA_MARGIN;
  // An event does not say how big its game's field is, so it is held against the biggest.
  const onField = (x: unknown, y: unknown) => within(x, FIELD_MAX.width) && within(y, FIELD_MAX.height);
  switch (event.type) {
    case 'round': case 'gameOver': case 'roundEnd': case 'volley': case 'collapse': case 'fall': case 'freeFire':
      return true;
    case 'suddenDeath':
      return (SUDDEN_DEATH_KINDS as readonly unknown[]).includes(event.kind);
    case 'supernova':
      // Each ship sets off a blast of its own on screen and in the speakers: no more of them than any room seats (the host's room may seat more than this build opens).
      return onField(event.x, event.y) && Array.isArray(event.ships) && event.ships.length <= SEAT_CEILING && event.ships.every((ship) => record(ship)
        && Number.isSafeInteger(ship.ship) && (ship.ship as number) >= 0
        && onField(ship.x, ship.y) && typeof ship.angle === 'number' && Number.isFinite(ship.angle))
        && Array.isArray(event.planets) && event.planets.length <= NOVA_PLANETS && event.planets.every((planet) => record(planet) && typeof planet.color === 'string'
          && [planet.x, planet.y, planet.radius].every((n) => typeof n === 'number' && Number.isFinite(n))
          && (planet.radius as number) > 0 && (planet.radius as number) <= NOVA_PLANET_RADIUS);
    case 'killcam':
      return typeof event.active === 'boolean' && typeof event.recording === 'boolean';
    case 'turn': case 'lock':
      return index('player');
    case 'fire':
      return index('player') && finite('x') && finite('y') && finite('angle') && finite('power');
    case 'impact':
      return index('player') && finite('x') && finite('y') && finite('vx') && finite('vy');
    case 'explode':
      return index('ship') && finite('x') && finite('y') && finite('vx') && finite('vy');
    case 'fizzle':
      return index('player') && finite('x') && finite('y') && finite('vx') && finite('vy') && typeof event.lost === 'boolean';
    case 'clash':
      return finite('x') && finite('y') && finite('points')
        && Array.isArray(event.players) && event.players.length === 2 && event.players.every((id) => Number.isSafeInteger(id) && (id as number) >= 0)
        && Array.isArray(event.velocities) && event.velocities.length === 2
        && event.velocities.every((velocity) => record(velocity) && typeof velocity.x === 'number' && Number.isFinite(velocity.x)
          && typeof velocity.y === 'number' && Number.isFinite(velocity.y));
    case 'devour':
      return finite('x') && finite('y') && finite('toX') && finite('toY') && typeof event.color === 'string'
        && finite('vx') && finite('vy');
    case 'style':
      return index('player') && ['swingby', 'bank', 'graze', 'photon', 'airtime'].includes(String(event.kind))
        && finite('x') && finite('y');
    case 'kill': {
      const kill = event.record;
      return record(kill) && (kill.killer === null || (Number.isSafeInteger(kill.killer) && (kill.killer as number) >= 0))
        && Number.isSafeInteger(kill.victim) && (kill.victim as number) >= 0
        && typeof kill.points === 'number' && Number.isFinite(kill.points)
        && typeof kill.self === 'boolean' && typeof kill.friendly === 'boolean'
        && (kill.source === undefined || (KILL_SOURCES as readonly unknown[]).includes(kill.source))
        && Array.isArray(kill.combo) && kill.combo.every((kind) => ['swingby', 'bank', 'graze', 'photon', 'airtime'].includes(String(kind)))
        && typeof kill.multiplier === 'number' && Number.isFinite(kill.multiplier)
        && Number.isSafeInteger(kill.shots) && typeof kill.power === 'number' && Number.isFinite(kill.power)
        && typeof kill.at === 'number' && Number.isFinite(kill.at);
    }
    case 'pickup':
      return index('player') && kindOf(event.kind) && (event.dropped === null || kindOf(event.dropped)) && finite('x') && finite('y');
    case 'pickupSpawn': case 'pickupFade':
      return kindOf(event.kind) && finite('x') && finite('y');
    case 'teleport':
      return index('player') && finite('fromX') && finite('fromY') && finite('toX') && finite('toY');
    case 'blackhole':
      return index('player') && finite('x') && finite('y');
    case 'planetShatter':
      return finite('x') && finite('y') && finite('radius') && typeof event.color === 'string' && event.color.length <= 32;
    case 'planetKiller':
      return index('player') && finite('x') && finite('y') && finite('radius');
    case 'wormhole':
      return index('player') && finite('x') && finite('y') && finite('toX') && finite('toY');
    case 'nebula':
      return index('player') && finite('x') && finite('y');
    case 'defense':
      return index('player') && finite('x') && finite('y');
    case 'antigravity':
      return index('player') && finite('x') && finite('y') && finite('radius') && typeof event.reversed === 'boolean';
    case 'defenseFire':
      return index('player') && finite('x') && finite('y') && finite('toX') && finite('toY');
    case 'defenseMiss':
      return index('player') && finite('x') && finite('y');
    case 'defenseWrecked':
      return index('player') && index('by') && finite('x') && finite('y');
    case 'shotdown':
      return index('player') && finite('x') && finite('y') && finite('vx') && finite('vy') && finite('points');
    case 'multiKill':
      return index('player') && finite('kills') && finite('points') && finite('x') && finite('y');
    case 'bonus':
      // The extras of extensions are named `extension:name`: a guest takes one it has never heard of, and shows it by its name.
      return index('player') && finite('x') && finite('y') && Array.isArray(event.bonuses) && event.bonuses.length <= BONUS_KINDS.length + MAX_EXTRA_BONUSES
        && event.bonuses.every((b) => record(b) && (typeof b.kind === 'string' && ((BONUS_KINDS as readonly unknown[]).includes(b.kind) || isExtraBonusName(b.kind))) && typeof b.points === 'number' && Number.isFinite(b.points));
    case 'split':
      return index('player') && finite('x') && finite('y');
    case 'shield':
      return index('ship') && finite('x') && finite('y');
    case 'armed': case 'blast':
      return index('player') && finite('x') && finite('y');
    case 'warning':
      return index('player') && index('ship') && finite('x') && finite('y');
    case 'fusion':
      return finite('x') && finite('y')
        && Array.isArray(event.players) && event.players.length === 2 && event.players.every((id) => Number.isSafeInteger(id) && (id as number) >= 0);
    default:
      return false;
  }
}

function isStateEnvelope(bytes: Uint8Array): boolean {
  return bytes.byteLength >= STATE_MAGIC.length
    && bytes[0] === STATE_MAGIC[0]
    && bytes[1] === STATE_MAGIC[1]
    && bytes[2] === STATE_MAGIC[2]
    && bytes[3] === STATE_MAGIC[3];
}
