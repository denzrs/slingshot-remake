/**
 * What one seat of a game that keeps secrets is sent of the shots (`Match.mayHaveShot`). Every shot starts at its owner's ship, so the shots
 * of a snapshot, the finished ones in `trails` and the volley in the air, are cut down to the owners a seat may have.
 */
import type { ShotEnd } from '../sim/physics';
import type { VolleySnapshot } from '../sim/volley';

interface OwnedTrail {
  owner: number;
}

/** The part of a snapshot that is made of shots. */
export interface ShotsOfSnapshot<T extends OwnedTrail = OwnedTrail> {
  trails: T[];
  volley: VolleySnapshot | null;
}

/** What a flight's shot becomes for a seat that may not have it: it has an owner and an end, no place and no way. Nothing steps it. */
const LOST: ShotEnd = { kind: 'lost' };

/** The owners of the shots a snapshot holds, finished or in the air. */
export function shotOwners(shots: ShotsOfSnapshot): Set<number> {
  const owners = new Set<number>();
  for (const trail of shots.trails) owners.add(trail.owner);
  for (const shot of shots.volley?.shots ?? []) owners.add(shot.owner);
  return owners;
}

/**
 * The shots of `owners` alone. A finished trail of anybody else is left out. A shot in the air is left in its place in the volley, which
 * the guest builds from the aims by index, but without its trail, its place, its speed and its aim: it is over, and nothing is drawn.
 * The trails that stay are the very objects of the snapshot, so a sender that tells appended trails from new ones still can.
 */
export function onlyShotsOf<T extends OwnedTrail>(shots: ShotsOfSnapshot<T>, owners: ReadonlySet<number>): ShotsOfSnapshot<T> {
  const volley = shots.volley;
  return {
    trails: shots.trails.filter((trail) => owners.has(trail.owner)),
    volley: volley && {
      ...volley,
      aims: volley.aims.map((aim) => (owners.has(aim.player) ? aim : { ...aim, angle: 0, power: 0 })),
      shots: volley.shots.map((shot) => (owners.has(shot.owner) ? shot : { owner: shot.owner, trail: [], x: 0, y: 0, vx: 0, vy: 0, time: 0, end: LOST, style: null })),
    },
  };
}
