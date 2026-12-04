import { FIELD, PHYSICS } from './config';
import type { ActiveMechanics, Contact, Mechanic, Pull } from './mechanics';
import type { Shot, ShotEnd, World } from './physics';
import { createRng, hashSeed, type Rng } from './rng';

/**
 * Objects of the world: things an extension puts on the field that are real data of the world, not a mechanic with a picture
 * beside it. A mirror, a wall, a pair of portals, a bumper, a field, a bar that turns. An object is plain JSON in
 * `World.objects` (a kind, a place and some parameters), so it is made from the seed, copied with the world, sent in a snapshot,
 * replayed, laid out by hand, saved in a map file and flown by the CPU's planner like a planet is. A kind says what an
 * object of it does to a shot (the stages of a mechanic, given the object), how to tell what is wrong with one, and how to draw it.
 *
 * Nothing here runs in a world without objects: the shot looks at `world.objects` once, when it is made, and the step is the
 * step it was. An object never changes during a flight; one that moves is a function of the flight's time (`shot.time`), so every
 * shot of the volley, the planner and a replay agree on where it is.
 */

/** Anything that survives a trip through JSON. */
export type ObjectValue = number | string | boolean | null | ObjectValue[] | { [key: string]: ObjectValue };

/** What an object carries besides its place: plain JSON. */
export type ObjectData = { [key: string]: ObjectValue };

/** One object of the world. `kind` is the name of its kind (`mine:mirror`); `x`, `y` is where it stands, in field units. */
export interface WorldObject<D extends ObjectData = ObjectData> {
  kind: string;
  x: number;
  y: number;
  data?: D;
}

/** What `draw` is told of the frame. */
export interface ObjectScene {
  world: World;
  /** The renderer's clock in seconds, for what moves for show. */
  time: number;
  /** Seconds of flight of the volley in the air (0 between flights): the clock an object that moves by `shot.time` is drawn by. */
  flight: number;
}

export type ObjectDraw<D extends ObjectData = ObjectData> = (ctx: CanvasRenderingContext2D, object: WorldObject<D>, scene: ObjectScene) => void;

/**
 * What an object of a kind does. The stages are those of a mechanic (`mechanics.ts`, same order, same rules: a pure function of the
 * shot, the object and what the shot keeps in `shot.memory`), and each also gets the object and its place in `world.objects`.
 * A kind with no stage costs the step nothing; one with a stage costs a call per object per step it acts at.
 */
export interface ObjectKind<D extends ObjectData = ObjectData> {
  /** A name of its own: lower case, digits and hyphens, with the extension's id in front (`mine:mirror`) when it comes from one. */
  id: string;
  /** What it is called, to show in an editor's list. */
  name?: { de: string; en: string };
  /** What an object of this kind has when it is made without some of its data (`createObject`). */
  defaults?: D;
  /** What is wrong with an object of this kind, as a sentence each; empty when it is fine. Plain data in, no side effects. */
  problems?(object: WorldObject<D>): string[];
  /** Whether the object occupies the point, with `margin` to spare: a ship may not be put where it does. A kind that does not say covers nothing. */
  covers?(object: WorldObject<D>, x: number, y: number, margin: number): boolean;
  force?(shot: Shot, object: WorldObject<D>, pull: Pull, index: number): void;
  drag?(shot: Shot, object: WorldObject<D>, index: number): void;
  /**
   * After the shot has moved this step. Bend it or move it (`shot.x`, `shot.vx`, …); `fromX`, `fromY` is where it was when the step
   * began. True stops the shot: it ends as lost, unless a mechanic's `hit` lets it through (it is asked with a `Contact` of kind
   * `object` and this object's place). A bounce is no end and asks nobody.
   */
  touch?(shot: Shot, object: WorldObject<D>, fromX: number, fromY: number, index: number): boolean | void;
  /** The flight is over. It may write what it learned into `shot.memory`. */
  end?(shot: Shot, object: WorldObject<D>, end: ShotEnd, index: number): void;
  /** Draws it in field units, over the planets and trails and under the field layers and ships, in every look. */
  draw?: ObjectDraw<D>;
  /** What to draw instead in one look (by its id, `forged`, `holo`, `mine:scope`, …): the kind's own `draw` stands in for every look not named here. */
  drawIn?: Record<string, ObjectDraw<D>>;
}

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*(:[a-z0-9]+(-[a-z0-9]+)*)?$/;

const kinds = new Map<string, ObjectKind>();

/** Adds a kind. False when its name is not well formed or taken. */
export function registerObjectKind<D extends ObjectData>(kind: ObjectKind<D>): boolean {
  if (!WELL_FORMED.test(kind.id) || kinds.has(kind.id)) return false;
  kinds.set(kind.id, kind as unknown as ObjectKind);
  return true;
}

/** Takes a kind away again (a test's, mostly). False when there is none by that name. */
export function unregisterObjectKind(id: string): boolean {
  return kinds.delete(id);
}

export const objectKind = (id: string): ObjectKind | undefined => kinds.get(id);

/** The names of the kinds this build has, in the order they were added. */
export const objectKindIds = (): string[] => [...kinds.keys()];

/** The kinds of the objects in a world that this build does not have, each once. A client that has none of them must not play it. */
export function unknownObjectKinds(objects: readonly WorldObject[] | undefined): string[] {
  const unknown = new Set<string>();
  for (const object of objects ?? []) if (!kinds.has(object.kind)) unknown.add(object.kind);
  return [...unknown];
}

/** Makes an object of a kind: the data given laid over the kind's `defaults`. Throws on a kind this build does not have. */
export function createObject<D extends ObjectData = ObjectData>(kind: string, x: number, y: number, data?: Partial<D>): WorldObject<D> {
  const found = kinds.get(kind);
  if (!found) throw new Error(`There is no object kind ${kind}.`);
  const merged = { ...found.defaults, ...data } as D;
  return Object.keys(merged).length ? { kind, x, y, data: merged } : { kind, x, y };
}

/** A copy that shares nothing with the original. */
export const cloneObject = (object: WorldObject): WorldObject => (object.data ? { ...object, data: structuredClone(object.data) } : { ...object });

const isFinite2 = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Whether a value survives JSON as it is: numbers that are finite, text, switches, null, lists and records of those. */
export function isPlainData(value: unknown, depth = 0): value is ObjectValue {
  if (depth > 8) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isPlainData(item, depth + 1));
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.values(value).every((item) => isPlainData(item, depth + 1));
  return false;
}

/** The kind's English name for a sentence ("mirror wall"): its first letter in lower case, or the kind's id. */
export const objectLabel = (object: WorldObject): string => {
  const name = objectKind(object.kind)?.name?.en;
  return name ? name[0].toLowerCase() + name.slice(1) : object.kind;
};

/**
 * What is wrong with an object, as a sentence each: a kind this build does not have, a place that is not a number or lies outside the
 * field, data that is not plain JSON, and whatever the kind itself finds. Empty when it can be played.
 */
export function objectProblems(object: WorldObject, field: { width: number; height: number } = FIELD): string[] {
  const kind = kinds.get(object.kind);
  if (!kind) return [`The object ${String(object.kind)} is not known to this build.`];
  const name = objectLabel(object);
  const problems: string[] = [];
  if (!isFinite2(object.x) || !isFinite2(object.y)) return [`A ${name} has no place.`];
  if (object.x < 0 || object.y < 0 || object.x > field.width || object.y > field.height) problems.push(`A ${name} is outside the field.`);
  if (object.data !== undefined && !(typeof object.data === 'object' && object.data !== null && isPlainData(object.data))) return [...problems, `A ${name} carries data that is not plain JSON.`];
  try {
    problems.push(...(kind.problems?.(object) ?? []));
  } catch (error) {
    problems.push(`A ${name} could not be checked: ${error instanceof Error ? error.message : String(error)}.`);
  }
  return problems;
}

/** The first object of the list that covers the point, or null. */
export function objectAt(objects: readonly WorldObject[] | undefined, x: number, y: number, margin = 0): WorldObject | null {
  for (const object of objects ?? []) if (kinds.get(object.kind)?.covers?.(object, x, y, margin)) return object;
  return null;
}

/** What is wrong with the objects of a world, as sentences: each object's own problems, and a ship that stands in one. */
export function worldObjectProblems(world: Pick<World, 'width' | 'height' | 'ships'> & { objects?: readonly WorldObject[] }): string[] {
  const problems: string[] = [];
  for (const object of world.objects ?? []) problems.push(...objectProblems(object, world));
  world.ships.forEach((ship, i) => {
    const hit = objectAt(world.objects, ship.x, ship.y, PHYSICS.SHIP_RADIUS);
    if (hit) problems.push(`${i === 0 ? 'The pilot' : `Ship ${i}`} is inside a ${objectLabel(hit)}.`);
  });
  return [...new Set(problems)];
}

/**
 * Makes objects for a world. It gets the world as it stands (planets, holes and ships already in place, to keep clear of them) and a
 * stream of dice of its own, which belongs to this generator and this seed alone: it is the same on every client and never
 * touches the stream the world was made from. It returns the objects it wants; whatever is not well formed, outside the field or on a
 * ship is left out.
 */
export type ObjectGenerator = (world: World, rng: Rng) => WorldObject[];

/** Whether a disc of radius `r` at the point stands clear of every planet, black hole and ship of the world (a margin to spare). */
export function clearOfBodies(world: World, x: number, y: number, r: number, margin = 24): boolean {
  return world.planets.every((p) => Math.hypot(p.x - x, p.y - y) > p.radius + r + margin)
    && world.holes.every((h) => Math.hypot(h.x - x, h.y - y) > h.radius + r + margin)
    && world.ships.every((s) => Math.hypot(s.x - x, s.y - y) > PHYSICS.SHIP_RADIUS + r + margin);
}

/**
 * Lets the generators lay their objects on a world, from the world's seed. With no generators nothing happens, no dice are rolled and
 * the world is exactly the one it was: `objects` is not even set. Each generator has a stream of its own (`seed`, its place in the
 * list), so adding another does not move the objects of the first.
 */
export function generateObjects(world: World, seed: number, generators: readonly ObjectGenerator[]): void {
  if (!generators.length) return;
  const made: WorldObject[] = [];
  generators.forEach((generate, i) => {
    for (const object of generate(world, createRng(hashSeed('world-objects', seed, i)))) {
      if (objectProblems(object, world).length || world.ships.some((ship) => objectAt([object], ship.x, ship.y, PHYSICS.SHIP_RADIUS))) continue;
      made.push(cloneObject(object));
    }
  });
  if (made.length) world.objects = [...(world.objects ?? []), ...made];
}

// ————————————————————————————— Objects from rules —————————————————————————————

/** What a rule of an extension makes of its value in a match's rules: generators, or none when the rule is at a value that adds nothing. */
export type ObjectRule = (extra: Readonly<Record<string, unknown>> | undefined) => ObjectGenerator | readonly ObjectGenerator[] | null;

const rules = new Map<string, ObjectRule>();

/** A rule of an extension (`mine:mirrors`) that lays objects on the worlds of the matches whose rules give it a value that does. False when the name is taken. */
export function registerObjectRule(ruleId: string, rule: ObjectRule): boolean {
  if (rules.has(ruleId)) return false;
  rules.set(ruleId, rule);
  return true;
}

export const unregisterObjectRule = (ruleId: string): boolean => rules.delete(ruleId);

/**
 * The generators the rules of a match call for, in the order the rules were registered. This is how objects reach an online game:
 * a rule is on only when every client at the table has it (the relay's list and the smallest set), and a client that has the
 * rule has the extension and so the kind.
 */
export function ruleObjectGenerators(extra: Readonly<Record<string, unknown>> | undefined): ObjectGenerator[] {
  if (!extra || !rules.size) return [];
  const made: ObjectGenerator[] = [];
  for (const rule of rules.values()) {
    const generators = rule(extra);
    if (!generators) continue;
    made.push(...(Array.isArray(generators) ? generators : [generators as ObjectGenerator]));
  }
  return made;
}

// ————————————————————————————— In the step —————————————————————————————

interface Placed {
  object: WorldObject;
  index: number;
}

/**
 * What the objects of a world do to a shot, as mechanics: one per kind that has a stage, which loops over that kind's objects. Added
 * to the shot's own list when it is made, so the step runs them where it runs every mechanic and has not changed. Called only for a
 * world that has objects; kinds with nothing to do in a flight (a picture only) add nothing.
 */
export function addObjectMechanics(active: ActiveMechanics | null, objects: readonly WorldObject[]): ActiveMechanics | null {
  let groups: Map<ObjectKind, Placed[]> | null = null;
  for (let index = 0; index < objects.length; index++) {
    const kind = kinds.get(objects[index].kind);
    if (!kind || !(kind.force || kind.drag || kind.touch || kind.end)) continue;
    groups ??= new Map();
    const list = groups.get(kind);
    if (list) list.push({ object: objects[index], index });
    else groups.set(kind, [{ object: objects[index], index }]);
  }
  if (!groups) return active;
  active ??= { ids: [], forces: null, drags: null, touches: null, hits: null, ends: null };
  for (const [kind, placed] of groups) {
    const id = `object:${kind.id}`;
    active.ids.push(id);
    const base = { id, applies: () => true };
    const { force, drag, touch, end } = kind;
    if (force) (active.forces ??= []).push({ ...base, force(shot: Shot, pull: Pull) { for (let i = 0; i < placed.length; i++) force.call(kind, shot, placed[i].object, pull, placed[i].index); } });
    if (drag) (active.drags ??= []).push({ ...base, drag(shot: Shot) { for (let i = 0; i < placed.length; i++) drag.call(kind, shot, placed[i].object, placed[i].index); } });
    if (touch) {
      (active.touches ??= []).push({
        ...base,
        touch(shot: Shot, fromX: number, fromY: number) {
          for (let i = 0; i < placed.length; i++) {
            if (touch.call(kind, shot, placed[i].object, fromX, fromY, placed[i].index) !== true) continue;
            // Stopped by the object: a mechanic may let the shot through, as it may through a planet.
            if (shot.letsThrough({ kind: 'object', index: placed[i].index } satisfies Contact)) continue;
            return true;
          }
          return false;
        },
      });
    }
    if (end) (active.ends ??= []).push({ ...base, end(shot: Shot, how: ShotEnd) { for (let i = 0; i < placed.length; i++) end.call(kind, shot, placed[i].object, how, placed[i].index); } } as Mechanic & Required<Pick<Mechanic, 'end'>>);
  }
  return active;
}
