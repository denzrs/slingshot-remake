import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { loadSettings, saveSettings } from '../../src/data/settings-store';
import { enabledExtensions, problemsWith } from '../../src/extensions/registry';
import pilots, { carefulCost } from '../../src/extensions/bundled/pilots';
import { ExtensionHost } from '../../src/extensions/host';
import { Banter } from '../../src/game/banter';
import { createMatch } from '../../src/game';
import { setLang } from '../../src/platform/i18n';
import type { Aim, CpuDecision } from '../../src/sim/ai';
import {
  CPU_PLAN_BOUNDS,
  cpuBase,
  cpuLevelChoices,
  cpuLevelKnown,
  cpuLevelName,
  cpuLevelPlan,
  cpuPlanProblems,
  registerCpuLevel,
  registeredCpuLevels,
  reranked,
  unregisterCpuLevel,
  type CpuLevel,
  type CpuLevelDefinition,
} from '../../src/sim/cpu-levels';
import { simulateShot, type World } from '../../src/sim/physics';
import { createRng } from '../../src/sim/rng';
import type { App } from '../../src/ui/screens';
import { planShotNow } from '../helpers';

const DAREDEVIL: CpuLevel = 'pilots:daredevil';
const CAREFUL: CpuLevel = 'pilots:careful';
const rules = { edges: 'void' as const, timeLimit: 20 };

const field = (ships: [number, number][]): World => ({
  width: 1280,
  height: 800,
  planets: [],
  ships: ships.map(([x, y]) => ({ x, y, alive: true })),
  holes: [],
  nebulae: [],
  wormholes: [],
  defenses: [],
  version: 0,
});

const startPilots = (): void => new ExtensionHost({ app: {} as App, extensions: [pilots] }).start();

const definition = (over: Partial<CpuLevelDefinition> = {}): CpuLevelDefinition => ({
  id: 'mine:test',
  name: { de: 'Test', en: 'Test' },
  hint: { de: 'Ein Test.', en: 'A test.' },
  ...over,
});

afterEach(() => {
  for (const id of registeredCpuLevels()) unregisterCpuLevel(id);
  setLang('en');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('registering a CPU level', () => {
  it('takes a well formed level and lists it after the game’s own', () => {
    expect(registerCpuLevel(definition())).toBe(true);
    expect(registeredCpuLevels()).toEqual(['mine:test']);
    expect(cpuLevelChoices()).toEqual(['easy', 'medium', 'hard', 'hawking', 'mine:test']);
    expect(cpuLevelKnown('mine:test')).toBe(true);
  });

  it.each([
    ['an id without the extension in front', definition({ id: 'test' as never })],
    ['an upper case id', definition({ id: 'Mine:Test' as never })],
    ['a missing name in one language', definition({ name: { de: 'Test', en: ' ' } })],
    ['a missing hint', definition({ hint: undefined as never })],
    ['Hawking as the base', definition({ base: 'hawking' as never })],
  ])('refuses %s', (_, level) => {
    expect(registerCpuLevel(level)).toBe(false);
    expect(registeredCpuLevels()).toEqual([]);
  });

  it('refuses a name that is taken', () => {
    expect(registerCpuLevel(definition())).toBe(true);
    expect(registerCpuLevel(definition())).toBe(false);
  });

  it('moves a plan number outside its bounds to the nearest end and drops what it does not know', () => {
    registerCpuLevel(definition({ plan: { effort: 40, angle: -3, selfMargin: Number.NaN, nonsense: 1 } as never }));
    expect(cpuLevelPlan('mine:test')).toEqual({ effort: 1, angle: 0.3 });
  });

  it('says what is wrong with a plan', () => {
    expect(cpuPlanProblems({ effort: 1, angle: 4 })).toEqual([]);
    expect(cpuPlanProblems({ effort: 2 })).toEqual(['plan.effort is 2, outside 0.2 to 1']);
    expect(cpuPlanProblems({ angle: 'wide' } as never)).toEqual(['plan.angle is not a number']);
    expect(cpuPlanProblems({ speed: 3 } as never)).toEqual(['plan.speed is not a known setting']);
  });
});

describe('what a build that lacks a level does with it', () => {
  it('plays it as the level it is built on, and an unknown one as Newton', () => {
    startPilots();
    expect(cpuBase(DAREDEVIL)).toBe('medium');
    expect(cpuBase(CAREFUL)).toBe('hard');
    expect(cpuBase('other:level')).toBe('medium');
    expect(cpuBase(null)).toBe('medium');
    expect(cpuLevelKnown('other:level')).toBe(false);
  });

  it('names the levels it has in the language on screen and the others with a neutral label', () => {
    startPilots();
    setLang('de');
    expect(cpuLevelName(DAREDEVIL)).toBe('Draufgänger');
    expect(cpuLevelName('other:level')).toBe('Erweiterungs-CPU');
    setLang('en');
    expect(cpuLevelName(CAREFUL)).toBe('Careful one');
    expect(cpuLevelName('other:level')).toBe('Extension CPU');
    expect(cpuLevelName('hawking')).toBe('Hawking');
  });

  it('plans an unknown level exactly as Newton, from the same seed', () => {
    const world = field([[100, 400], [900, 300], [1100, 600]]);
    for (let seed = 1; seed <= 5; seed++) {
      const opts = { rules, attempt: 2, fixedPower: null, rng: createRng(seed) };
      const newton = planShotNow(world, 0, { ...opts, level: 'medium' });
      const missing = planShotNow(world, 0, { ...opts, level: 'other:level', rng: createRng(seed) });
      expect(missing).toEqual(newton);
    }
  });
});

describe('the cost a level may add', () => {
  it('never turns a hit into a miss or a miss into a hit', () => {
    expect(reranked(-1, 50)).toBe(-0.01);
    expect(reranked(-1, -50)).toBeCloseTo(-51);
    expect(reranked(30, -500)).toBe(0);
    expect(reranked(30, 20)).toBe(50);
  });

  it('leaves a shot that would kill its own side as bad as it was, and cuts what is asked of it', () => {
    expect(reranked(1e6, -1000)).toBe(1e6);
    expect(reranked(30, 5e6)).toBe(1030);
    expect(reranked(30, 0)).toBe(30);
  });
});

describe('a level of an extension in the planner', () => {
  beforeEach(startPilots);

  /** Plans many shots in a world with two enemies, one a little nearer, and counts the ones whose planned shot hits the farther one (seat 2). */
  function farShare(level: CpuLevel): number {
    const world = field([[640, 400], [140, 400], [1240, 400]]);
    let far = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const found: { searched: CpuDecision['searched'] } = { searched: null };
      planShotNow(world, 0, { rules, level, attempt: 0, fixedPower: null, rng: createRng(seed), onDecision: (decision) => (found.searched = decision.searched) });
      const end = found.searched ? simulateShot(world, 0, found.searched.angle, found.searched.power, rules).end : null;
      if (end?.kind === 'ship' && end.ship === 2) far++;
    }
    return far;
  }

  it('chooseTarget steers the sweep: a level that wants the farther enemy hits it more often than Newton, who spends less power on the near one', () => {
    registerCpuLevel(definition({
      base: 'medium',
      plan: { focus: 10, powerFrugality: 0, optimizeHitPower: false },
      chooseTarget: ({ enemies }) => enemies[enemies.length - 1].id,
    }));
    const [steered, newton] = [farShare('mine:test'), farShare('medium')];
    expect(steered).toBeGreaterThan(newton + 8);
  });

  it('the daredevil aims looser than Newton: its launch lands further from the shot it found', () => {
    const world = field([[100, 400], [1180, 400], [640, 100]]);
    const spread = (level: CpuLevel): number => {
      let total = 0;
      for (let seed = 1; seed <= 30; seed++) {
        planShotNow(world, 0, {
          rules, level, attempt: 0, fixedPower: null, rng: createRng(seed),
          onDecision: (decision) => decision.searched && (total += Math.abs(((decision.launch.angle - decision.searched.angle + 540) % 360) - 180)),
        });
      }
      return total;
    };
    expect(spread(DAREDEVIL)).toBeGreaterThan(spread('medium') * 1.15);
  });

  it('searches less than the level it is built on', () => {
    const world = field([[100, 400], [1180, 400], [640, 100]]);
    const considered = (level: CpuLevel): number => {
      let total = 0;
      for (let seed = 1; seed <= 10; seed++) planShotNow(world, 0, { rules, level, attempt: 0, fixedPower: null, rng: createRng(seed), onDecision: (decision) => (total += decision.considered) });
      return total;
    };
    expect(considered(DAREDEVIL)).toBeLessThan(considered('medium'));
  });

  it('a careful pilot keeps its shots further from home than Einstein, other things equal', () => {
    // A small planet beside the shooter bends flights back past it, so passing home is common.
    const world: World = { ...field([[400, 400], [900, 400]]), planets: [{ x: 470, y: 450, radius: 24, mass: 90_000, seed: 1, style: 'rocky', tint: '#fff' }] };
    const nearest = (level: CpuLevel): number => {
      let worst = Infinity;
      for (let seed = 1; seed <= 12; seed++) {
        const aim = planShotNow(world, 0, { rules, level, attempt: 12, fixedPower: null, rng: createRng(seed) });
        worst = Math.min(worst, simulateShot(world, 0, aim.angle, aim.power, rules).selfClosest);
      }
      return worst;
    };
    expect(nearest(CAREFUL)).toBeGreaterThanOrEqual(nearest('hard') - 0.001);
    expect(carefulCost({ selfClosest: 20 })).toBeGreaterThan(carefulCost({ selfClosest: 100 }));
    expect(carefulCost({ selfClosest: 300 })).toBe(0);
  });

  it('is told plain data, and a hook that throws or answers nonsense is left out without stopping the planner', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    unregisterCpuLevel(DAREDEVIL);
    registerCpuLevel(definition({ id: DAREDEVIL as never, chooseTarget: () => { throw new Error('no'); }, scoreShot: () => Number.NaN }));
    const world = field([[100, 400], [1180, 400]]);
    const level = planShotNow(world, 0, { rules, level: DAREDEVIL, attempt: 0, fixedPower: null, rng: createRng(3) });
    expect(Number.isFinite(level.angle) && Number.isFinite(level.power)).toBe(true);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('hands the hooks what the planner holds: the enemies nearest first, and the candidate it flew', () => {
    const seen: { enemies: number[]; grudge: number | null }[] = [];
    const candidates: { hit: boolean; aim: Aim }[] = [];
    registerCpuLevel(definition({
      chooseTarget: (context) => { seen.push({ enemies: context.enemies.map((e) => e.id), grudge: context.grudgeTarget }); return null; },
      scoreShot: (_context, candidate) => { candidates.push({ hit: candidate.hit, aim: candidate.aim }); return 0; },
    }));
    const world = field([[100, 400], [1180, 400], [300, 400]]);
    planShotNow(world, 0, { rules, level: 'mine:test', attempt: 1, fixedPower: null, rng: createRng(2), grudgeTarget: 1 });
    expect(seen).toEqual([{ enemies: [2, 1], grudge: 1 }]);
    expect(candidates.length).toBeGreaterThan(50);
    expect(candidates.some((c) => c.hit)).toBe(true);
  });
});

describe('a whole seeded match', () => {
  const DT = 1 / 60;

  function play(seats: Seat[], seed: number): { summary: string; considered: number } {
    const settings = { ...cloneSettings(DEFAULT_SETTINGS), rounds: 2, seats, powerUps: false, maxPlanets: 5 };
    let considered = 0;
    const match = createMatch('classic', settings, { seats, seed, deterministicCpu: true, simultaneous: false, onCpuDecision: (report) => (considered += report.considered) });
    const events: string[] = [];
    match.on((event) => events.push(JSON.stringify(event)));
    let updates = 0;
    while (match.phase !== 'gameOver' && updates < 300_000) {
      match.update(DT);
      updates++;
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
    }
    return { summary: `${match.phase}:${updates}:${match.players.map((p) => p.score).join(',')}:${events.join('|')}`, considered };
  }

  const crew = (level: Seat): Seat[] => [level, 'medium', 'hard', 'off', 'off', 'off'];

  it('plays out the same twice', () => {
    startPilots();
    expect(play(crew(DAREDEVIL), 21).summary).toBe(play(crew(DAREDEVIL), 21).summary);
  });

  it('is not the match Newton plays, and the daredevil thinks less than Newton does', () => {
    startPilots();
    const bold = play(crew(DAREDEVIL), 21);
    const steady = play(crew('medium'), 21);
    expect(bold.summary).not.toBe(steady.summary);
    expect(bold.considered).toBeLessThan(steady.considered);
  });

  it('a seat whose level the build lacks plays as Newton, to the last shot', () => {
    // Nothing registered: the seat is a level this host has never heard of.
    expect(play(crew('other:level'), 21).summary).toBe(play(crew('medium'), 21).summary);
  });
});

describe('what a level says', () => {
  const cue = { kind: 'kill' as const, player: 1, other: 0 };

  it('speaks its own lines in the language on screen, and names the enemy', () => {
    startPilots();
    setLang('de');
    const line = new Banter(() => 0).line(DAREDEVIL, cue, 'Ada', 0);
    expect(line).toBe('Volles Risiko, Ada, volle Punkte.');
    setLang('en');
    expect(new Banter(() => 0).line(DAREDEVIL, cue, 'Ada', 0)).toBe('Full risk, Ada, full reward.');
  });

  it('speaks in its base level’s voice for the kinds it has no lines for', () => {
    startPilots();
    setLang('en');
    const own = new Banter(() => 0).line(CAREFUL, cue, 'Ada', 0);
    const base = new Banter(() => 0).line('hard', cue, 'Ada', 0);
    expect(own).toBe(base);
    expect(new Banter(() => 0).line(DAREDEVIL, { kind: 'died', player: 1, other: 0 }, 'Ada', 0)).toBe(new Banter(() => 0).line('medium', { kind: 'died', player: 1, other: 0 }, 'Ada', 0));
  });
});

describe('seats saved with a level of an extension', () => {
  function storage(initial: Record<string, unknown>): void {
    const values = new Map<string, string>([['slingshot.settings.v1', JSON.stringify(initial)]]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  }

  it('keeps a level spelled like an extension’s while the extension is off, and replaces anything else with the default seat', () => {
    storage({ seats: ['human', 'pilots:daredevil', 'easy', 7, 'Nonsense', 'off'] });
    const seats = loadSettings().seats;
    expect(seats.slice(0, 3)).toEqual(['human', 'pilots:daredevil', 'easy']);
    expect(seats[3]).toBe(DEFAULT_SETTINGS.seats[3]);
    expect(seats[4]).toBe(DEFAULT_SETTINGS.seats[4]);
  });

  it('saves and loads it', () => {
    storage({});
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.seats = ['human', 'pilots:careful', 'off', 'off', 'off', 'off'];
    saveSettings(settings);
    expect(loadSettings().seats[1]).toBe('pilots:careful');
  });
});

describe('the pilots example', () => {
  it('is well formed, opt in, and registers both levels when the game starts', () => {
    expect(problemsWith(pilots)).toEqual([]);
    expect(enabledExtensions([pilots], '')).toEqual([]);
    expect(enabledExtensions([pilots], '?ext=pilots')).toEqual([pilots]);
    startPilots();
    expect(registeredCpuLevels()).toEqual([DAREDEVIL, CAREFUL]);
  });

  it('is left out with a message when a level is broken', () => {
    const broken = { ...pilots, id: 'broken', cpuLevels: [{ id: 'x', name: { de: 'X', en: 'X' }, hint: { de: '', en: 'x' }, plan: { effort: 3 }, scoreShot: 'no' as never }] };
    expect(problemsWith(broken)).toEqual([
      'CPU level x needs a hint in both languages',
      'CPU level x: plan.effort is 3, outside 0.2 to 1',
      'CPU level x: scoreShot is not a function',
    ]);
  });
});

describe('planning cost', () => {
  it('a level of an extension can only think less than its base: its effort is at most 1', () => {
    expect(CPU_PLAN_BOUNDS.effort[1]).toBe(1);
    expect(CPU_PLAN_BOUNDS.lookahead[1]).toBe(12);
  });
});
