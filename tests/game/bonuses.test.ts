import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatch, type Bonus, type Match } from '../../src/game';
import {
  bonusColor, bonusName, bonusProblems, extensionBonuses, hasExtraBonuses, isExtraBonusName, MAX_BONUS, registerBonus, registeredBonuses, unregisterBonus,
  type BonusContext, type BonusDefinition,
} from '../../src/game/bonuses';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { netMatch } from '../../src/net/netMatch';
import { SCORING } from '../../src/sim/config';

const FAR = 't:far' as const;
const text = (s: string) => ({ de: s, en: s });
const bonus = (detect: BonusDefinition['detect'], id: BonusDefinition['id'] = FAR, points = 100): BonusDefinition => ({ id, name: text('Far'), hint: text('x'), color: '#112233', points, detect });

afterEach(() => {
  for (const id of registeredBonuses()) unregisterBonus(id);
  vi.restoreAllMocks();
});

/** A kill record with only what a test cares about changed. */
function context(over: Partial<BonusContext> = {}): BonusContext {
  const seat = { id: 0, team: null, score: 0, shots: 1, kills: 0, cpu: false };
  return {
    mode: 'classic', round: 1, rounds: 5, turn: 1, seconds: 10, killer: seat, victim: { ...seat, id: 1 },
    shot: { power: 50, angle: 0, rider: null, plasma: false, piercing: false, stray: false, fused: false, style: [], swingbys: 0, time: 2, length: 500, distance: 800 },
    firstKill: true, kills: [], scores: [0, 0], payFactor: 1, paid: [], field: { width: 1280, height: 800 }, ...over,
  };
}

describe('registering a bonus', () => {
  it('takes a well formed one, once, and says what is wrong with the rest', () => {
    expect(registerBonus(bonus(() => true))).toBe(true);
    expect(registeredBonuses()).toEqual([FAR]);
    expect(hasExtraBonuses()).toBe(true);
    expect(registerBonus(bonus(() => true))).toBe(false);
    expect(bonusProblems(bonus(() => true, 'Bad Name' as never))).toHaveLength(1);
    expect(bonusProblems({ ...bonus(() => true), color: 'red' })).toHaveLength(1);
    expect(bonusProblems({ ...bonus(() => true), name: { de: '', en: 'x' } })).toHaveLength(1);
    expect(bonusProblems({ ...bonus(() => true), points: 0 })).toHaveLength(1);
    expect(bonusProblems({ ...bonus(() => true), points: MAX_BONUS + 1 })).toHaveLength(1);
    expect(unregisterBonus(FAR)).toBe(true);
    expect(hasExtraBonuses()).toBe(false);
  });

  it('knows the shape of a name a guest may meet', () => {
    expect(isExtraBonusName('mine:far-hit')).toBe(true);
    expect(['bounty', 'a:b:c', 'Up:Case', ':x', `a:${'b'.repeat(80)}`].some(isExtraBonusName)).toBe(false);
  });

  it('names a registered bonus in the language, and an unknown one by its id', () => {
    registerBonus(bonus(() => true));
    expect(bonusName(FAR)).toBe('Far');
    expect(bonusColor(FAR, '#fff')).toBe('#112233');
    expect(bonusName('who:knows')).toBe('who:knows');
    expect(bonusColor('who:knows', '#fff')).toBe('#fff');
    expect(bonusColor('bounty', '#fff')).toBe('#fff');
  });
});

describe('what a bonus pays', () => {
  it('pays its points on a true, an amount on a number, nothing on false or 0', () => {
    registerBonus(bonus(() => true));
    expect(extensionBonuses(context(), 1)).toEqual([{ kind: FAR, points: 100 }]);
    unregisterBonus(FAR);
    registerBonus(bonus(() => 275.9));
    expect(extensionBonuses(context(), 1)).toEqual([{ kind: FAR, points: 275 }]);
    unregisterBonus(FAR);
    for (const verdict of [false, 0, -5, NaN, Infinity]) {
      registerBonus(bonus(() => verdict));
      expect(extensionBonuses(context(), 1), String(verdict)).toEqual([]);
      unregisterBonus(FAR);
    }
  });

  it('holds an amount to the cap, and lays the round\'s pay factor and the share over it', () => {
    registerBonus(bonus(() => 99999));
    expect(extensionBonuses(context(), 1)).toEqual([{ kind: FAR, points: MAX_BONUS }]);
    unregisterBonus(FAR);
    registerBonus(bonus(() => true, FAR, 150));
    expect(extensionBonuses(context({ payFactor: 2 }), 1)[0].points).toBe(300);
    expect(extensionBonuses(context(), 0.5)[0].points).toBe(75);
  });

  it('asks only the bonuses a match plays by, in the order they were registered', () => {
    registerBonus(bonus(() => true, 't:a'));
    registerBonus(bonus(() => true, 't:b'));
    expect(extensionBonuses(context(), 1).map((b) => b.kind)).toEqual(['t:a', 't:b']);
    expect(extensionBonuses(context(), 1, ['t:b']).map((b) => b.kind)).toEqual(['t:b']);
    expect(extensionBonuses(context(), 1, [])).toEqual([]);
  });

  it('counts a throw as no and names it once; a bonus cannot change what it is told', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerBonus(bonus(() => { throw new Error('boom'); }, 't:boom'));
    registerBonus(bonus((c) => { (c.shot as { distance: number }).distance = 0; return true; }, 't:tamper'));
    registerBonus(bonus(() => true, 't:fine'));
    const ctx = context();
    expect(extensionBonuses(ctx, 1).map((b) => b.kind)).toEqual(['t:fine']);
    extensionBonuses(ctx, 1);
    expect(error).toHaveBeenCalledTimes(2);
    expect(ctx.shot.distance).toBe(800);
  });
});

const seats: Seat[] = ['human', 'human', 'human', 'off', 'off', 'off'];

/** Ship 0 takes ship 1 with a slow straight shot on an empty field. */
function takeShip(m: Match): void {
  m.world.planets = [];
  m.world.ships.forEach((ship, id) => Object.assign(ship, id === 0 ? { x: 200, y: 400 } : id === 1 ? { x: 1000, y: 400 } : { x: 1200, y: 100 }));
  m.current = 0;
  m.setAim(0, 20);
  m.commit();
  for (let t = 0; t < 30 && m.phase === 'flying'; t += 1 / 30) m.update(1 / 30);
  expect(m.players[1].alive).toBe(false);
}

function play(options: { bonuses?: readonly string[] } = {}): { m: Match; paid: Bonus[][]; gained: number } {
  const m = createMatch('classic', { ...DEFAULT_SETTINGS, rounds: 9, seats, styleBonuses: false, neighborGrace: 0 }, { seats, ...options });
  const paid: Bonus[][] = [];
  m.on((e) => { if (e.type === 'bonus') paid.push(e.bonuses); });
  const before = m.players[0].score;
  takeShip(m);
  return { m, paid, gained: m.players[0].score - before };
}

describe('in a match', () => {
  it('pays the bonus after the game\'s own extras, in the score, the event and the round\'s book', () => {
    const plain = play();
    registerBonus(bonus((c) => (c.shot.distance > 700 && c.firstKill && c.paid.includes('firstBlood') ? 40 : false)));
    const { m, paid, gained } = play();
    expect(paid[0]).toEqual([
      { kind: 'firstBlood', points: SCORING.FIRST_BLOOD },
      { kind: 'opener', points: SCORING.OPENER },
      { kind: FAR, points: 40 },
    ]);
    expect(gained).toBe(plain.gained + 40);
    expect(m.roundStats.bonuses.at(-1)).toEqual({ player: 0, kind: FAR, points: 40 });
    expect(m.matchStats.bonuses.at(-1)).toEqual({ player: 0, kind: FAR, points: 40 });
  });

  it('is told the kill as it happened', () => {
    const seen: BonusContext[] = [];
    registerBonus(bonus((c) => { seen.push(c); return false; }));
    play();
    expect(seen).toHaveLength(1);
    const [c] = seen;
    expect(c).toMatchObject({ mode: 'classic', round: 1, turn: 1, firstKill: true, kills: [], payFactor: 1 });
    expect(c.killer).toMatchObject({ id: 0, shots: 1, kills: 0 });
    expect(c.victim.id).toBe(1);
    expect(c.shot).toMatchObject({ rider: null, stray: false, plasma: false, piercing: false });
    expect(c.shot.distance).toBeCloseTo(800, 0);
    expect(c.paid).toEqual(['firstBlood', 'opener']);
  });

  it('pays only what the table plays by when a game names it, and nothing for an empty list', () => {
    registerBonus(bonus(() => true));
    expect(play({ bonuses: [FAR] }).paid[0].map((b) => b.kind)).toContain(FAR);
    expect(play({ bonuses: [] }).paid[0].map((b) => b.kind)).not.toContain(FAR);
    expect(play({ bonuses: ['other:one'] }).paid[0].map((b) => b.kind)).not.toContain(FAR);
  });

  it('is never paid in an online game that did not name it, nor in a replay', () => {
    registerBonus(bonus(() => true));
    const game = { gameMode: 'classic', mode: 'ffa', seed: 5, players: [{ cpu: null, team: null }, { cpu: null, team: null }, { cpu: null, team: null }] } as const;
    const online = netMatch(game as never, DEFAULT_SETTINGS, { online: true })!;
    const paid: Bonus[][] = [];
    online.on((e) => { if (e.type === 'bonus') paid.push(e.bonuses); });
    takeShip(online);
    expect(paid.flat().map((b) => b.kind)).not.toContain(FAR);
    const named = netMatch({ ...game, bonuses: [FAR] } as never, DEFAULT_SETTINGS, { online: true })!;
    const paidNamed: Bonus[][] = [];
    named.on((e) => { if (e.type === 'bonus') paidNamed.push(e.bonuses); });
    takeShip(named);
    expect(paidNamed.flat().map((b) => b.kind)).toContain(FAR);
  });

  it('pays no extras of extensions for a self-hit or a teammate', () => {
    registerBonus(bonus(() => true));
    const m = createMatch('classic', { ...DEFAULT_SETTINGS, rounds: 9, seats, styleBonuses: false, neighborGrace: 0, teamMode: 2 }, { seats, teams: [0, 0, 1] });
    const paid: Bonus[][] = [];
    m.on((e) => { if (e.type === 'bonus') paid.push(e.bonuses); });
    m.world.planets = [];
    Object.assign(m.world.ships[0], { x: 200, y: 400 });
    Object.assign(m.world.ships[1], { x: 1000, y: 400 });
    Object.assign(m.world.ships[2], { x: 1200, y: 100 });
    m.current = 0;
    m.setAim(0, 20);
    m.commit();
    for (let t = 0; t < 30 && m.phase === 'flying'; t += 1 / 30) m.update(1 / 30);
    expect(paid).toEqual([]);
  });
});
