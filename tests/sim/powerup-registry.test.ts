import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { DEFAULT_ROOM_RULES, roomRulesFrom } from '../../src/data/roomRules';
import { ChallengeMatch } from '../../src/game';
import { packWireMessage } from '../../src/net/messagepack';
import { withProtocol } from '../../src/net/net';
import { Shot, type ShotRules } from '../../src/sim/physics';
import { layoutSector, type Challenge, type Sector, type SectorSpec } from '../../src/sim/challenge';
import { allPowerUps, cpuIgnores, isPowerUp, pickKind, POWER_UP_KINDS, registerPowerUp, registeredPowerUps, unregisterPowerUp, weightOf, type AnyPowerUp } from '../../src/sim/powerups';
import { Volley } from '../../src/sim/volley';
import { generateWorld } from '../../src/sim/world';
import { createRng } from '../../src/sim/rng';

const world = () => generateWorld(5, { maxPlanets: 4, players: 3, blackHole: false, teams: null });
/** The rules of an online game: nothing from outside acts in it (no `extra`). */
const online: ShotRules = { edges: 'void', timeLimit: 10 };

const ghost = { id: 'mine:ghost' as const, weight: 1, mechanic: { hit: () => true } };

afterEach(() => {
  for (const id of registeredPowerUps()) unregisterPowerUp(id);
});

describe('registering a power-up', () => {
  it('makes it a kind the build knows, after the game\'s own', () => {
    expect(isPowerUp('mine:ghost')).toBe(false);
    expect(registerPowerUp(ghost)).toBe(true);
    expect(isPowerUp('mine:ghost')).toBe(true);
    expect(allPowerUps()).toEqual([...POWER_UP_KINDS, 'mine:ghost']);
    expect(weightOf('mine:ghost')).toBe(1);
    expect(unregisterPowerUp('mine:ghost')).toBe(true);
    expect(isPowerUp('mine:ghost')).toBe(false);
  });

  it('refuses a name that is not well formed or taken, and a weight that is not a number above zero', () => {
    for (const id of ['ghost', 'Mine:ghost', 'mine:', ':ghost', 'mine:gh ost', 'a:b:c', 'preview'] as AnyPowerUp[]) expect(registerPowerUp({ ...ghost, id: id as 'a:b' })).toBe(false);
    expect(registerPowerUp({ ...ghost, weight: 0 })).toBe(false);
    expect(registerPowerUp({ ...ghost, weight: Number.NaN })).toBe(false);
    expect(registerPowerUp(ghost)).toBe(true);
    expect(registerPowerUp(ghost)).toBe(false);
    expect(registeredPowerUps()).toEqual(['mine:ghost']);
  });

  it('is drawn by weight beside the game\'s own, and a CPU may leave it lying', () => {
    registerPowerUp({ ...ghost, weight: 1000, cpuIgnores: true });
    const rng = createRng(3);
    const drawn = Array.from({ length: 50 }, () => pickKind(rng, ['mine:ghost', 'teleport']));
    expect(drawn.filter((kind) => kind === 'mine:ghost').length).toBeGreaterThan(45);
    expect(cpuIgnores('mine:ghost')).toBe(true);
    expect(cpuIgnores('teleport')).toBe(false);
  });
});

describe('a power-up that is carried by a shot', () => {
  const w = world();
  const fly = (rider: string | null, angle: number) => {
    const shot = new Shot(w, 0, angle, 70, online, false, [], false, false, rider);
    let end = shot.step();
    for (let i = 0; i < 5000 && !end; i++) end = shot.step();
    return end?.kind;
  };
  /** An angle at which a plain shot ends on a planet. */
  const towardsAPlanet = () => {
    for (let angle = -80; angle <= 80; angle += 2) if (fly(null, angle) === 'planet') return angle;
    throw new Error('no shot ends on a planet');
  };

  it('has its mechanic act in that shot, in an online game too, and in no other shot', () => {
    registerPowerUp(ghost);
    const angle = towardsAPlanet();
    expect(new Shot(world(), 0, 20, 70, online, false, [], false, false, 'mine:ghost').mechanicIds).toEqual(['mine:ghost']);
    expect(new Shot(world(), 0, 20, 70, online).mechanicIds).toEqual([]);
    // The ghost flies through the planet; the plain shot of the same game does not.
    expect(fly('mine:ghost', angle)).not.toBe('planet');
    expect(fly(null, angle)).toBe('planet');
  });

  it('goes with the shot when it is forked, and is gone once the power-up is taken away', () => {
    registerPowerUp(ghost);
    const shot = new Shot(world(), 0, 20, 70, online, false, [], false, false, 'mine:ghost');
    expect(shot.fork(0.05).rider).toBe('mine:ghost');
    unregisterPowerUp('mine:ghost');
    expect(new Shot(world(), 0, 20, 70, online, false, [], false, false, 'mine:ghost').mechanicIds).toEqual([]);
  });

  it('is handed from the aim to the volley\'s shot', () => {
    registerPowerUp(ghost);
    const volley = new Volley(world(), [{ player: 0, angle: 20, power: 70, rider: 'mine:ghost' }], online, false);
    expect(volley.shots[0].shot.rider).toBe('mine:ghost');
  });
});

describe('what a room may hold', () => {
  it('lets a chosen power-up of an extension stand in the rules, and drops one the build does not know', () => {
    const rules = { ...DEFAULT_ROOM_RULES, powerUps: true, powerUpKinds: ['teleport', 'mine:ghost'] as AnyPowerUp[] };
    expect(roomRulesFrom(rules).powerUpKinds).toEqual(['teleport']);
    registerPowerUp(ghost);
    expect(roomRulesFrom(rules).powerUpKinds).toEqual(['teleport', 'mine:ghost']);
    // The standard rules lay only the game's own: an extension's is never on by itself.
    expect(roomRulesFrom(undefined).powerUpKinds).toEqual([...POWER_UP_KINDS]);
  });

  it('lets a message name it only while the build knows it', () => {
    const message = (kind: string) => ({ type: 'state', seq: 1, patch: {}, events: [{ type: 'pickupSpawn', kind, x: 100, y: 100 }] });
    expect(() => packWireMessage(message('mine:ghost'))).toThrow();
    registerPowerUp(ghost);
    expect(() => packWireMessage(message('mine:ghost'))).not.toThrow();
    expect(() => packWireMessage(message('laser'))).toThrow();
  });
});

describe('what a client tells the relay', () => {
  it('names the power-ups of its extensions in the address, and says nothing when it has none', () => {
    expect(new URL(withProtocol('ws://relay.test:8080')).searchParams.has('x')).toBe(false);
    registerPowerUp(ghost);
    registerPowerUp({ ...ghost, id: 'mine:armour' });
    expect(new URL(withProtocol('ws://relay.test:8080')).searchParams.get('x')).toBe('mine:ghost,mine:armour');
  });
});

describe('in a match', () => {
  const empty: Challenge = { dateKey: '', number: 0, theme: 'classic', sectors: [] };

  class Armed extends ChallengeMatch {
    reportsAsDaily = false;
    constructor() {
      super(structuredClone(DEFAULT_SETTINGS), empty);
    }
    protected get usesPowerUps(): boolean {
      return true;
    }
    protected sectorCount(): number {
      return 1;
    }
    protected loadout(_spec: SectorSpec): AnyPowerUp[] {
      return ['mine:ghost'];
    }
    protected makeSector(): Sector {
      return layoutSector({ planets: [{ x: 640, y: 160, radius: 40, style: 'rocky', seed: 1 }], pilot: { x: 200, y: 500 }, targets: [{ x: 1000, y: 500 }], shots: 4 });
    }
  }

  it('is armed with the key, rides the next shot and is used up by it', () => {
    registerPowerUp(ghost);
    const match = new Armed();
    match.newMatch();
    if (match.revealing) match.skipReveal();
    expect(match.pilot.powerUp).toBe('mine:ghost');
    match.usePowerUp();
    expect(match.pilot.armed).toBe(true);
    match.pilot.angle = 0;
    match.pilot.power = 80;
    match.commit();
    expect(match.volley?.shots.every((s) => s.shot.rider === 'mine:ghost')).toBe(true);
    expect(match.pilot.powerUp).toBeNull();
    expect(match.pilot.armed).toBe(false);
  });

  it('is held, not armed, until the key is pressed: the next shot flies plain', () => {
    registerPowerUp(ghost);
    const match = new Armed();
    match.newMatch();
    if (match.revealing) match.skipReveal();
    match.pilot.angle = 0;
    match.pilot.power = 80;
    match.commit();
    expect(match.volley?.shots.every((s) => s.shot.rider === null)).toBe(true);
    expect(match.pilot.powerUp).toBe('mine:ghost');
  });
});
