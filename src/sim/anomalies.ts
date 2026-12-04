import { ANOMALIES, ANOMALY, PHYSICS, type Anomaly } from './config';
import { registerMechanic, unregisterMechanic, type Mechanic } from './mechanics';
import type { ShotRules } from './physics';

/**
 * An anomaly that does not come with the game but from an extension: the extension's id, a colon, its own name (`mine:wind`).
 * Where the game's own are a closed list, these are open: whatever has been registered (`registerAnomaly`) is a kind.
 */
export type ExtraAnomaly = `${string}:${string}`;

/** Any anomaly a match can play by: one of the game's or one registered from outside. */
export type AnyAnomaly = Anomaly | ExtraAnomaly;

/**
 * What an extension says about an anomaly of its own. What it does to a flight is a mechanic that acts in every shot of a match that
 * chose the anomaly; how it looks and what it is called is told to the pictures (`registerAnomalyLook`).
 */
export interface AnomalyDefinition {
  /** `extension:name`, lower case, digits and hyphens on both sides of the colon. */
  id: ExtraAnomaly;
  /** The stages of a mechanic, without a name (it is the anomaly's) and without `applies` (it acts in the shots of a match that chose the anomaly). */
  mechanic?: Omit<Mechanic, 'id' | 'applies' | 'source'>;
}

const definitions = new Map<string, AnomalyDefinition>();

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Adds an anomaly. False when the id is not well formed or taken. Its mechanic is registered with it and acts in every shot of a
 * match that chose it, in an online game as well: what may be in an online game is decided by the relay's list of anomalies
 * it knows and by what every client at the table has, never here.
 */
export function registerAnomaly(definition: AnomalyDefinition): boolean {
  if (!WELL_FORMED.test(definition.id) || definitions.has(definition.id)) return false;
  const { id } = definition;
  if (definition.mechanic && !registerMechanic({ ...definition.mechanic, id, applies: (shot) => shot.rules.extraAnomalies?.includes(id) === true }, 'anomaly')) return false;
  definitions.set(id, { ...definition });
  return true;
}

/** Takes an anomaly away again (a test's, mostly). */
export function unregisterAnomaly(id: string): boolean {
  if (!definitions.delete(id)) return false;
  unregisterMechanic(id);
  return true;
}

/** The registered anomalies, in the order they were added. */
export const registeredAnomalies = (): ExtraAnomaly[] => [...definitions.keys()] as ExtraAnomaly[];

/** Whether the build knows this kind: one of the game's or a registered one. */
export const isAnyAnomaly = (kind: unknown): kind is AnyAnomaly =>
  typeof kind === 'string' && ((ANOMALIES as readonly string[]).includes(kind) || definitions.has(kind));

/** Every anomaly this build knows, the game's first. */
export const allAnomalies = (): AnyAnomaly[] => [...ANOMALIES, ...registeredAnomalies()];

/** A number from 0 to 1, the same for the same seed and unlike for another. Not a draw from any stream, so a round without fuses plays as ever. */
function hash01(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Zeitzünder: how long a shot's fuse burns this round, in seconds. Somewhere between a quarter and a half of the
 * shot time, made from the round's world seed, so the host, every guest and a replay all know it without being told.
 * When shot power is capped or fixed to low levels, the fuse is extended so the blast can reach across the battlefield.
 */
export function fuseSeconds(shotTime: number, worldSeed: number, maxPower?: number): number {
  const share = ANOMALY.FUSE_MIN + hash01(worldSeed, 0x7f17e) * (ANOMALY.FUSE_MAX - ANOMALY.FUSE_MIN);
  let fuse = Math.max(ANOMALY.FUSE_FLOOR, Math.round(shotTime * share * 10) / 10);
  if (maxPower !== undefined && maxPower > 0) {
    // Minimum time to cross the field (~850px) at max available launch speed.
    const crossTime = 850 / (maxPower * PHYSICS.SPEED_PER_POWER);
    if (crossTime > fuse) {
      fuse = Math.min(Math.max(shotTime - 0.5, ANOMALY.FUSE_FLOOR), Math.max(fuse, Math.round(crossTime * 10) / 10));
    }
  }
  return Math.max(ANOMALY.FUSE_FLOOR, fuse);
}

/** The anomalies a flight's rules play by, in their usual order: the game's own, then those of extensions. */
export function anomaliesOf(rules: ShotRules): AnyAnomaly[] {
  const own: AnyAnomaly[] = ANOMALIES.filter((anomaly) => (anomaly === 'fuse' ? !!rules.fuse : !!rules[anomaly]));
  return rules.extraAnomalies?.length ? [...own, ...rules.extraAnomalies.filter((id): id is ExtraAnomaly => definitions.has(id))] : own;
}

/** The part of a flight's rules the anomalies set: what a mode adds to its edges and shot time. */
export function anomalyRules(
  anomalies: readonly AnyAnomaly[],
  shotTime: number,
  worldSeed: number,
  maxPower?: number,
): Pick<ShotRules, 'trickShots' | 'pinball' | 'fuse' | 'fusion' | 'whiteHole' | 'unstable' | 'darkMatter' | 'extraAnomalies'> {
  if (!anomalies.length) return {};
  const extra = anomalies.filter((anomaly) => !(ANOMALIES as readonly string[]).includes(anomaly) && definitions.has(anomaly));
  return {
    ...(extra.length ? { extraAnomalies: extra } : {}),
    trickShots: anomalies.includes('trickShots'),
    pinball: anomalies.includes('pinball'),
    fuse: anomalies.includes('fuse') ? fuseSeconds(shotTime, worldSeed, maxPower) : 0,
    fusion: anomalies.includes('fusion'),
    whiteHole: anomalies.includes('whiteHole'),
    unstable: anomalies.includes('unstable'),
    darkMatter: anomalies.includes('darkMatter'),
  };
}
