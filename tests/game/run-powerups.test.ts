import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ChallengeMatch } from '../../src/game';
import { layoutSector, type Challenge, type Sector, type SectorSpec } from '../../src/sim/challenge';
import type { PowerUpKind } from '../../src/sim/powerups';

const empty: Challenge = { dateKey: '', number: 0, theme: 'classic', sectors: [] };

/** A run on one open field with a planet to lay a placement on, that hands the pilot what it is told to. */
class Armed extends ChallengeMatch {
  reportsAsDaily = false;
  constructor(private readonly kinds: PowerUpKind[]) {
    super(structuredClone(DEFAULT_SETTINGS), empty);
  }
  protected get usesPowerUps(): boolean {
    return true;
  }
  protected sectorCount(): number {
    return 1;
  }
  protected loadout(_spec: SectorSpec): PowerUpKind[] {
    return this.kinds;
  }
  protected makeSector(): Sector {
    return layoutSector({
      planets: [{ x: 640, y: 160, radius: 40, style: 'rocky', seed: 1 }],
      pilot: { x: 200, y: 500 },
      targets: [{ x: 1000, y: 500 }],
      shots: 4,
    });
  }
}

const started = (kinds: PowerUpKind[]) => {
  const match = new Armed(kinds);
  match.newMatch();
  if (match.revealing) match.skipReveal();
  return match;
};

describe('power-ups in a run', () => {
  it('are off unless the run asks for them: nothing is held, nothing lies on the field', () => {
    const plain = new ChallengeMatch(structuredClone(DEFAULT_SETTINGS), empty);
    expect(plain.powerUps).toBe(false);
    const match = started(['plasma']);
    expect(match.powerUps).toBe(true);
    expect(match.pickups).toEqual([]);
  });

  it('are handed to the pilot from the loadout, one at a time', () => {
    const match = started(['plasma', 'piercing']);
    expect(match.pilot.powerUp).toBe('plasma');
  });

  it('are used as in any match: the key arms a plasma shot, and the shot flies as one and uses it up', () => {
    const match = started(['plasma', 'piercing']);
    match.usePowerUp();
    expect(match.pilot.armed).toBe(true);
    match.pilot.angle = 0;
    match.pilot.power = 80;
    match.commit();
    expect(match.phase).toBe('flying');
    expect(match.volley?.shots.every((s) => s.plasma)).toBe(true);
    // The first is spent, and the next waits in the hand once the flight is over.
    expect(match.pilot.powerUp).toBeNull();
    for (let i = 0; i < 60 * 60 && match.phase === 'flying'; i++) match.update(1 / 60);
    if (match.phase === 'aiming') expect(match.pilot.powerUp).toBe('piercing');
    // A volley is over, and the field has laid nothing: what the pilot holds comes from the loadout alone.
    expect(match.pickups).toEqual([]);
  });

  it('can open a placement, such as the planet killer, which the pilot lays instead of shooting', () => {
    const match = started(['planetkiller']);
    expect(match.placingFor(0)).toBe(false);
    match.usePowerUp();
    expect(match.placingFor(0)).toBe(true);
    match.usePowerUp();
    expect(match.placingFor(0)).toBe(false);
  });

  it('a splitter is armed from the start, and a plain shot costs no power-up', () => {
    expect(started(['splitter']).pilot.armed).toBe(true);
    const plain = started([]);
    expect(plain.pilot.powerUp).toBeNull();
    plain.pilot.angle = 0;
    plain.pilot.power = 80;
    plain.commit();
    expect(plain.volley?.shots.some((s) => s.plasma)).toBe(false);
  });

  it('splits once a flight: a splitter taken by a shot that has split waits for the next shot', () => {
    const match = started(['splitter']);
    match.pilot.angle = 0;
    match.pilot.power = 80;
    match.commit();
    for (let i = 0; i < 30; i++) match.update(1 / 60);
    match.commit();
    const shots = match.volley!.shots.length;
    expect(shots).toBe(3);
    expect(match.pilot.powerUp).toBeNull();
    // One of the forks flies through a second splitter: it is held, not ready, and the fire key splits nothing more.
    const { x, y } = match.volley!.shots[0].shot;
    match.pickups.push({ id: 99, kind: 'splitter', x, y, born: 0 });
    match.update(1 / 60);
    expect(match.pilot.powerUp).toBe('splitter');
    expect(match.pilot.armed).toBe(false);
    match.commit();
    expect(match.volley!.shots.length).toBe(shots);
    // The next shot takes it along, ready to split.
    for (let i = 0; i < 60 * 60 && match.phase === 'flying'; i++) match.update(1 / 60);
    expect(match.phase).toBe('aiming');
    match.commit();
    expect(match.pilot.armed).toBe(true);
  });
});
