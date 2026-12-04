import { addObjectMechanics } from './objects';
import type { Shot, ShotEnd } from './physics';

/**
 * Mechanics: rules of a flight that are not written into `Shot.step` but hang on it. The step asks the registry once, when a
 * shot is made, which mechanics act in this shot, and calls only those, at the stage each belongs to. A flight in which
 * none acts pays nothing for them beyond one check. Three stages, in the order the step runs them:
 *
 * - `force`: adds to (or scales) the pull on the shot at its place, after the pull of the planets and the black holes
 * - `drag`: changes the speed after the pull has acted, before the shot moves
 * - `touch`: after the shot has moved and met the edge of the field, before it meets a ship or a planet: moves it, bends
 *   it, or swallows it
 *
 * Two more stages are asked only when something happens, so they cost nothing in a flight that goes on without contact:
 *
 * - `hit`: the shot has come into a ship, a planet or a black hole and would end there; the mechanic may let it through
 * - `end`: the flight has ended; the mechanic is told how, to keep a count in `shot.memory` or the like
 *
 * A mechanic is a function of the shot, the world and what it keeps in `shot.memory` (plain data, copied when the shot is
 * forked) and nothing else: no memory of its own, no dice, no clock. The same state always gives the same flight, so a replay,
 * a restored snapshot and the CPU's planning, which flies the same physics thousands of times, all agree.
 */

/** The pull on a shot in this step, which the force stage adds to. */
export interface Pull {
  ax: number;
  ay: number;
}

/** What a shot has come into: the place in the world's `ships` (by seat), `planets` or `holes`. */
export interface Contact {
  kind: 'ship' | 'planet' | 'hole' | 'object';
  /** The place in the world's `ships`, `planets`, `holes` or `objects`. */
  index: number;
}

export interface Mechanic {
  /**
   * Where it comes from; set by `registerMechanic`. The game's own act in every flight, those from outside only where `rules.extra`
   * is set, a power-up's wherever a shot carries that power-up and an anomaly's in every shot of a match that chose it (the room's rules decide which may turn up), and a rule's wherever the rule has a value that makes it act (the relay's list decides which rules a room may have).
   */
  source?: 'game' | 'extension' | 'powerup' | 'anomaly' | 'rule';
  /** A name of its own: lower case, digits and hyphens, with the extension's id in front (`mine:wind`) when it comes from one. */
  id: string;
  /** Whether it acts in this shot. Asked once, when the shot is made, never per step: only what is true for the whole flight belongs here. */
  applies(shot: Shot): boolean;
  force?(shot: Shot, pull: Pull): void;
  drag?(shot: Shot): void;
  /** `fromX`, `fromY` is where the shot was when the step began. True swallows the shot: it ends as lost. */
  touch?(shot: Shot, fromX: number, fromY: number): boolean | void;
  /**
   * The shot has come into a ship, a planet or a black hole and the flight would end there. True lets it through: it flies on as if it
   * had not met it (armour, a gate, a ghost shot). Asked on every step the shot is inside. A bounce (a shield, pinball, a white hole)
   * is no end and is not asked.
   */
  hit?(shot: Shot, contact: Contact): boolean | void;
  /** The flight is over. It cannot change how; it may write what it learned into `shot.memory`. */
  end?(shot: Shot, end: ShotEnd): void;
}

/**
 * What acts in one shot, by stage; a stage nobody uses is null. The mechanics themselves are kept, not their functions taken
 * apart: calling a method on the object is what the compiler can speed up, a function cut loose or bound to its object is not.
 */
export interface ActiveMechanics {
  ids: string[];
  forces: (Mechanic & Required<Pick<Mechanic, 'force'>>)[] | null;
  drags: (Mechanic & Required<Pick<Mechanic, 'drag'>>)[] | null;
  touches: (Mechanic & Required<Pick<Mechanic, 'touch'>>)[] | null;
  hits: (Mechanic & Required<Pick<Mechanic, 'hit'>>)[] | null;
  ends: (Mechanic & Required<Pick<Mechanic, 'end'>>)[] | null;
}

const registry: Mechanic[] = [];

/**
 * Adds a mechanic. False when the name is not well formed or taken. They act in the order they were added. One from outside
 * the game (the default) acts only in the flights of a match that stays on this device (`rules.extra`).
 */
export function registerMechanic(mechanic: Mechanic, source: 'game' | 'extension' | 'powerup' | 'anomaly' | 'rule' = 'extension'): boolean {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*(:[a-z0-9]+(-[a-z0-9]+)*)?$/.test(mechanic.id) || registry.some((m) => m.id === mechanic.id)) return false;
  registry.push({ ...mechanic, source });
  return true;
}

/** Takes a mechanic away again (a test's, mostly). False when there is none by that name. */
export function unregisterMechanic(id: string): boolean {
  const at = registry.findIndex((m) => m.id === id);
  if (at < 0) return false;
  registry.splice(at, 1);
  return true;
}

/** The mechanics that act in a shot being made, or null when none does: what the step checks. */
export function activeMechanics(shot: Shot): ActiveMechanics | null {
  let active: ActiveMechanics | null = null;
  for (const mechanic of registry) {
    if (mechanic.source === 'extension' && !shot.rules.extra) continue;
    if (!mechanic.applies(shot)) continue;
    active ??= { ids: [], forces: null, drags: null, touches: null, hits: null, ends: null };
    active.ids.push(mechanic.id);
    if (mechanic.force) (active.forces ??= []).push(mechanic as Required<Pick<Mechanic, 'force'>> & Mechanic);
    if (mechanic.drag) (active.drags ??= []).push(mechanic as Required<Pick<Mechanic, 'drag'>> & Mechanic);
    if (mechanic.touch) (active.touches ??= []).push(mechanic as Required<Pick<Mechanic, 'touch'>> & Mechanic);
    if (mechanic.hit) (active.hits ??= []).push(mechanic as Required<Pick<Mechanic, 'hit'>> & Mechanic);
    if (mechanic.end) (active.ends ??= []).push(mechanic as Required<Pick<Mechanic, 'end'>> & Mechanic);
  }
  // The objects of the world: a world without any pays this one check, when the shot is made.
  const objects = shot.world.objects;
  return objects?.length ? addObjectMechanics(active, objects) : active;
}
