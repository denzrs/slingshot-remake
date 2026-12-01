import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_RULES, roomRulesFrom } from '../../src/data/roomRules';
import crosswind from '../../src/extensions/bundled/crosswind';
import { ExtensionHost } from '../../src/extensions/host';
import { anomalyColor, anomalyHint, anomalyName, unregisterAnomalyLook } from '../../src/render/anomaly-art';
import { allAnomalies, anomaliesOf, anomalyRules, isAnyAnomaly, registerAnomaly, registeredAnomalies, unregisterAnomaly } from '../../src/sim/anomalies';
import { ANOMALIES } from '../../src/sim/config';
import { Shot, type ShotRules } from '../../src/sim/physics';
import { generateWorld } from '../../src/sim/world';
import { withProtocol } from '../../src/net/net';
import type { App } from '../../src/ui/screens';

const world = () => generateWorld(5, { maxPlanets: 4, players: 3, blackHole: false, teams: null });
/** The rules of an online game: nothing from outside acts in it (no `extra`). */
const base: ShotRules = { edges: 'void', timeLimit: 10 };
const wind = { id: 'mine:wind' as const, mechanic: { force: (_s: Shot, pull: { ax: number; ay: number }) => void (pull.ax += 80) } };

afterEach(() => {
  for (const id of registeredAnomalies()) {
    unregisterAnomaly(id);
    unregisterAnomalyLook(id);
  }
});

const flyTo = (rules: ShotRules) => {
  const shot = new Shot(world(), 0, 20, 70, rules);
  for (let i = 0; i < 60; i++) shot.step();
  return { x: shot.x, vx: shot.vx };
};

describe('registering an anomaly', () => {
  it('makes it a kind the build knows, after the game\'s own', () => {
    expect(isAnyAnomaly('mine:wind')).toBe(false);
    expect(registerAnomaly(wind)).toBe(true);
    expect(isAnyAnomaly('mine:wind')).toBe(true);
    expect(allAnomalies()).toEqual([...ANOMALIES, 'mine:wind']);
    expect(unregisterAnomaly('mine:wind')).toBe(true);
    expect(isAnyAnomaly('mine:wind')).toBe(false);
  });

  it('refuses a name that is not well formed or taken', () => {
    for (const id of ['wind', 'Mine:wind', 'mine:', 'a:b:c', 'pinball']) expect(registerAnomaly({ ...wind, id: id as 'a:b' })).toBe(false);
    expect(registerAnomaly(wind)).toBe(true);
    expect(registerAnomaly(wind)).toBe(false);
  });
});

describe('an anomaly of an extension in a flight', () => {
  it('acts in every shot of a match that chose it, in an online game too, and in no other', () => {
    registerAnomaly(wind);
    const plain = flyTo(base);
    const chosen = flyTo({ ...base, ...anomalyRules(['mine:wind'], 10, 1) });
    expect(chosen.vx).toBeGreaterThan(plain.vx + 5);
    expect(flyTo(base)).toEqual(plain);
    expect(new Shot(world(), 0, 20, 70, { ...base, ...anomalyRules(['mine:wind'], 10, 1) }).mechanicIds).toEqual(['mine:wind']);
  });

  it('is in the rules as chosen, beside the game\'s own, and drops out when the build does not know it', () => {
    registerAnomaly(wind);
    const rules = { ...base, ...anomalyRules(['pinball', 'mine:wind'], 10, 1) };
    expect(rules.pinball).toBe(true);
    expect(anomaliesOf(rules)).toEqual(['pinball', 'mine:wind']);
    expect(anomalyRules(['mine:ghost'], 10, 1).extraAnomalies).toBeUndefined();
    unregisterAnomaly('mine:wind');
    expect(anomaliesOf(rules)).toEqual(['pinball']);
  });

  it('leaves a flight of the game\'s own anomalies exactly as it was', () => {
    expect(anomalyRules(['pinball'], 10, 1)).not.toHaveProperty('extraAnomalies');
  });
});

describe('what a room may hold', () => {
  it('lets a chosen anomaly of an extension stand in the rules, and drops one the build does not know', () => {
    const rules = { ...DEFAULT_ROOM_RULES, anomalies: ['pinball', 'mine:wind'] as never };
    expect(roomRulesFrom(rules).anomalies).toEqual(['pinball']);
    registerAnomaly(wind);
    expect(roomRulesFrom(rules).anomalies).toEqual(['pinball', 'mine:wind']);
    expect(roomRulesFrom(undefined).anomalies).toEqual([]);
  });
});

describe('what a client tells the relay', () => {
  it('names the anomalies of its extensions in the address, and says nothing when it has none', () => {
    expect(new URL(withProtocol('ws://relay.test:8080')).searchParams.has('a')).toBe(false);
    registerAnomaly(wind);
    registerAnomaly({ ...wind, id: 'mine:mirror' });
    expect(new URL(withProtocol('ws://relay.test:8080')).searchParams.get('a')).toBe('mine:wind,mine:mirror');
  });
});

describe('the crosswind example', () => {
  it('is an anomaly named after the extension, with a name, a hint and a colour, once the game starts', () => {
    new ExtensionHost({ app: {} as App, extensions: [crosswind] }).start();
    expect(isAnyAnomaly('crosswind:wind')).toBe(true);
    expect(anomalyName('crosswind:wind')).toBeTruthy();
    expect(anomalyHint('crosswind:wind')).toBeTruthy();
    expect(anomalyColor('crosswind:wind')).toBe('#7fd6c2');
    expect(anomalyColor('pinball')).toBe('#4a7ce0');
  });

  it('pushes a shot to the right when the match chose it', () => {
    new ExtensionHost({ app: {} as App, extensions: [crosswind] }).start();
    const plain = flyTo(base);
    const windy = flyTo({ ...base, ...anomalyRules(['crosswind:wind'], 10, 1) });
    expect(windy.vx).toBeGreaterThan(plain.vx + 3);
  });

  it('draws its symbol without throwing', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => void calls.push(`${String(name)}:${args.length}`) }) as unknown as CanvasRenderingContext2D;
    expect(() => crosswind.anomalies![0].symbol(ctx, 0, 0, 8)).not.toThrow();
    expect(calls.length).toBeGreaterThan(5);
  });
});
