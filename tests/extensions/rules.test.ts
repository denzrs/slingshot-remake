import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyExtra, extraFrom, extraRuleProblems, extraValue, registerRule, registeredRuleIds, unregisterRule, withExtraValue, type ExtraRuleDefinition } from '../../src/data/extraRules';
import { defaultRoomRules, roomRulesFrom, rulesOf } from '../../src/data/roomRules';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { loadSettings, restoreExtraRules, saveSettings } from '../../src/data/settings-store';
import { createMatch } from '../../src/game';
import thickAir from '../../src/extensions/bundled/thick-air';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';
import { netMatch } from '../../src/net/netMatch';
import { withProtocol } from '../../src/net/net';
import { unregisterMechanic } from '../../src/sim/mechanics';
import { Shot, type ShotRules } from '../../src/sim/physics';
import { generateWorld } from '../../src/sim/world';
import { ruleItems, type RuleSource } from '../../src/ui/menu/rules';
import type { App } from '../../src/ui/screens';

const both = (text: string) => ({ de: text, en: text });

const drag: ExtraRuleDefinition = {
  id: 'mine:drag', kind: 'choice', default: 'none', options: ['none', 'light', 'heavy'], label: both('Drag'), hint: both('Slows.'), group: 'shots',
  optionLabels: { heavy: { de: 'Dick', en: 'Thick' } },
};
const fog: ExtraRuleDefinition = { id: 'mine:fog', kind: 'flag', default: false, options: [], label: both('Fog'), hint: both('Fog.'), group: 'field' };
const tags: ExtraRuleDefinition = { id: 'mine:tags', kind: 'set', default: ['a'], options: ['a', 'b', 'c'], label: both('Tags'), hint: both('Tags.'), group: 'twists' };
const level: ExtraRuleDefinition = { id: 'pro:level', kind: 'choice', default: 2, options: [1, 2, 3], label: both('Level'), hint: both('Level.'), group: 'online' };

const addAll = () => [drag, fog, tags, level].forEach((rule) => expect(registerRule(rule)).toBe(true));

/** A browser's storage that is only a map. */
function storage(): void {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
}

afterEach(() => {
  for (const id of registeredRuleIds()) unregisterRule(id);
  unregisterMechanic('thick-air:drag');
  vi.unstubAllGlobals();
});

describe('the registry of rules', () => {
  it('takes well formed rules and refuses a second one with the same name', () => {
    expect(registerRule(drag)).toBe(true);
    expect(registerRule(drag)).toBe(false);
    expect(registeredRuleIds()).toEqual(['mine:drag']);
    expect(unregisterRule('mine:drag')).toBe(true);
    expect(registeredRuleIds()).toEqual([]);
  });

  it('says what is wrong with one that is not well formed', () => {
    const problems = (change: Partial<ExtraRuleDefinition>) => extraRuleProblems({ ...drag, ...change });
    expect(problems({})).toEqual([]);
    expect(problems({ id: 'Mine:Drag' }).join()).toMatch(/name/);
    expect(problems({ id: 'drag' }).join()).toMatch(/name/);
    expect(problems({ label: { de: '', en: 'x' } }).join()).toMatch(/label/);
    expect(problems({ hint: { de: 'x', en: ' ' } }).join()).toMatch(/hint/);
    expect(problems({ default: 'sideways' }).join()).toMatch(/default/);
    expect(problems({ options: [] }).join()).toMatch(/options/);
    expect(problems({ options: ['none', 'none'] }).join()).toMatch(/twice/);
    expect(problems({ options: ['none', 7], default: 'none' }).join()).toMatch(/numbers or all words/);
    // A word that reads as a number would be one on the wire.
    expect(problems({ options: ['1', '2'], default: '1' }).join()).toMatch(/words/);
    expect(extraRuleProblems({ ...fog, default: 'yes' as unknown as boolean }).join()).toMatch(/default/);
    expect(extraRuleProblems({ ...fog, options: ['x'] }).join()).toMatch(/no options/);
    expect(extraRuleProblems({ ...tags, options: [1, 2], default: [] }).join()).toMatch(/words/);
    expect(extraRuleProblems({ ...tags, default: ['z'] }).join()).toMatch(/default/);
    expect(extraRuleProblems({ ...tags, default: [] })).toEqual([]);
  });
});

describe('the values of the rules of extensions', () => {
  it('are only the ones that differ from the default; a missing rule is its default', () => {
    addAll();
    expect(extraFrom({ 'mine:drag': 'none', 'mine:fog': false, 'mine:tags': ['a'], 'pro:level': 2 })).toEqual({});
    expect(extraFrom({ 'mine:drag': 'heavy', 'mine:fog': true, 'mine:tags': ['c', 'b'], 'pro:level': 3 })).toEqual({
      'mine:drag': 'heavy', 'mine:fog': true, 'mine:tags': ['b', 'c'], 'pro:level': 3,
    });
    expect(extraValue(undefined, 'mine:drag')).toBe('none');
    expect(extraValue({ 'mine:drag': 'light' }, 'mine:drag')).toBe('light');
    expect(extraValue({ 'mine:drag': 'sideways' } as never, 'mine:drag')).toBe('none');
    expect(extraValue({}, 'made:up')).toBeUndefined();
  });

  it('drop what is not legal or not known', () => {
    addAll();
    expect(extraFrom({ 'mine:drag': 'sideways', 'mine:fog': 1, 'mine:tags': ['a', 'a'], 'pro:level': 4, 'made:up': true })).toEqual({});
    expect(extraFrom({ 'mine:tags': 'b' })).toEqual({});
    expect(extraFrom(null)).toEqual({});
    expect(extraFrom([])).toEqual({});
    expect(extraFrom('x')).toEqual({});
    expect(extraFrom(JSON.parse('{"__proto__": {"mine:fog": true}}'))).toEqual({});
  });

  it('are set one at a time: at the default the entry goes', () => {
    addAll();
    const one = withExtraValue(undefined, 'mine:fog', true);
    expect(one).toEqual({ 'mine:fog': true });
    expect(withExtraValue(one, 'mine:drag', 'light')).toEqual({ 'mine:fog': true, 'mine:drag': 'light' });
    expect(withExtraValue(one, 'mine:fog', false)).toEqual({});
    expect(withExtraValue(one, 'mine:drag', 'sideways')).toEqual(one);
    expect(one).toEqual({ 'mine:fog': true });
  });

  it('are copied apart, and none at all is no copy', () => {
    const extra = { 'mine:tags': ['b'] };
    const copy = copyExtra(extra)!;
    expect(copy).toEqual(extra);
    (copy['mine:tags'] as string[]).push('c');
    expect(extra['mine:tags']).toEqual(['b']);
    expect(copyExtra({})).toBeUndefined();
    expect(copyExtra(undefined)).toBeUndefined();
  });
});

describe('the rules of a game with the rules of extensions', () => {
  it('start without any, and carry only what this build has and the rule allows', () => {
    expect(defaultRoomRules().extra).toBeUndefined();
    expect(roomRulesFrom({ rounds: 3 }).extra).toBeUndefined();
    // Nothing is registered yet: whatever was saved for a rule this build does not have is dropped.
    expect(roomRulesFrom({ extra: { 'mine:fog': true } }).extra).toBeUndefined();
    addAll();
    expect(roomRulesFrom({ extra: { 'mine:fog': true, 'mine:drag': 'sideways', 'made:up': 1 } }).extra).toEqual({ 'mine:fog': true });
    expect(roomRulesFrom({ extra: { 'mine:fog': false } }).extra).toBeUndefined();
  });

  it('are copied by rulesOf without sharing the values', () => {
    addAll();
    const rules = roomRulesFrom({ extra: { 'mine:tags': ['b'] } });
    const copy = rulesOf(rules);
    expect(copy.extra).toEqual({ 'mine:tags': ['b'] });
    expect(copy.extra).not.toBe(rules.extra);
    (copy.extra!['mine:tags'] as string[]).push('c');
    expect(rules.extra!['mine:tags']).toEqual(['b']);
  });

  it('are kept in the saved settings, and put back once the rules are registered (the settings are read first)', () => {
    storage();
    saveSettings({ ...DEFAULT_SETTINGS, extra: { 'mine:fog': true, 'mine:drag': 'light' } });
    const loaded = loadSettings();
    // Nothing is registered at this point: the rules are not there yet.
    expect(loaded.extra).toBeUndefined();
    addAll();
    restoreExtraRules(loaded);
    expect(loaded.extra).toEqual({ 'mine:fog': true, 'mine:drag': 'light' });
  });

  it('are in the address a client opens a socket on, by name', () => {
    expect(new URL(withProtocol('ws://relay.example')).searchParams.has('r')).toBe(false);
    addAll();
    expect(new URL(withProtocol('ws://relay.example')).searchParams.get('r')).toBe('mine:drag,mine:fog,mine:tags,pro:level');
  });

  it('are the room\'s in an online match, never what this device has set up for offline games', () => {
    addAll();
    const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
    const base = { ...DEFAULT_SETTINGS, seats, extra: { 'mine:fog': true } };
    const game = (rules: object) => ({ roomId: 'r', mode: 'ffa' as const, gameMode: 'classic' as const, hostId: 0, seed: 4, rules, players: [{ id: 0, name: 'A', avatar: 'ship-0', team: null, cpu: null }, { id: 1, name: 'B', avatar: 'ship-1', team: null, cpu: 'easy' }] });
    const plain = netMatch(game({}) as never, base)!;
    expect(plain.settings.extra).toBeUndefined();
    expect(plain.rules.extraRules).toBeUndefined();
    const played = netMatch(game({ extra: { 'mine:drag': 'heavy' } }) as never, base)!;
    expect(played.settings.extra).toEqual({ 'mine:drag': 'heavy' });
    expect(played.rules.extraRules).toEqual({ 'mine:drag': 'heavy' });
  });
});

describe('the rules page', () => {
  const sourceOf = (start = defaultRoomRules()): RuleSource & { rules: ReturnType<typeof defaultRoomRules> } => {
    const source = { rules: start, get: () => source.rules, patch: (values: object) => { source.rules = { ...source.rules, ...values }; } };
    return source;
  };
  const extraItems = (source: RuleSource, online = false) => ruleItems('classic', source, online).filter((entry) => entry.key === 'extra');

  it('lists them in the block they ask for: a switch as a toggle, words as a bar, a set as tiles, numbers as a slider', () => {
    addAll();
    const items = extraItems(sourceOf(), true);
    expect(items.map((entry) => [entry.group, entry.item.kind])).toEqual([['shots', 'segmented'], ['field', 'toggle'], ['twists', 'tiles'], ['online', 'slider']]);
    expect(items.every((entry) => entry.item.hint)).toBe(true);
    const segmented = items[0].item;
    if (segmented.kind !== 'segmented') throw new Error('a bar was expected');
    expect(segmented.options.map((option) => option.label)).toEqual(['none', 'light', 'Dick']);
  });

  it('leaves out a block that is only for online rooms while offline', () => {
    addAll();
    expect(extraItems(sourceOf()).map((entry) => entry.group)).toEqual(['shots', 'field', 'twists']);
  });

  it('changes the rules\' values and takes an entry out when it is back at its default', () => {
    addAll();
    const source = sourceOf();
    const [dragItem, fogItem, tagsItem] = extraItems(source).map((entry) => entry.item);
    if (dragItem.kind !== 'segmented' || fogItem.kind !== 'toggle' || tagsItem.kind !== 'tiles') throw new Error('unexpected controls');
    expect(dragItem.get()).toBe('none');
    dragItem.set('heavy');
    fogItem.set(true);
    tagsItem.set(['c', 'b']);
    expect(source.rules.extra).toEqual({ 'mine:drag': 'heavy', 'mine:fog': true, 'mine:tags': ['b', 'c'] });
    expect(tagsItem.get()).toEqual(['b', 'c']);
    dragItem.set('none');
    fogItem.set(false);
    tagsItem.set(['a']);
    expect(source.rules.extra).toBeUndefined();
    expect(fogItem.get()).toBe(false);
  });
});

describe('an extension with a rule', () => {
  const ext = (rules: Extension['rules'], extra: Partial<Extension> = {}): Extension => ({ id: 'mine', title: both('x'), description: both('x'), rules, ...extra });

  it('counts as doing something and is checked for what is wrong with its rules', () => {
    expect(problemsWith(ext([{ id: 'fog', kind: 'flag', default: false, options: [], label: both('Fog'), hint: both('Fog') }]))).toEqual([]);
    expect(problemsWith(ext([{ id: 'Fog', kind: 'flag', default: false, options: [], label: both('Fog'), hint: both('Fog') }])).join()).toMatch(/rule Fog: .*name/);
    expect(problemsWith(ext([{ id: 'fog', kind: 'flag', default: false, options: [], label: { de: 'Nebel', en: '' }, hint: both('Fog') }])).join()).toMatch(/label/);
  });

  it('is registered under the extension\'s name when the game starts, with the mechanic acting where the value says', () => {
    const acted: string[] = [];
    const host = new ExtensionHost({
      app: {} as App,
      extensions: [ext([{
        id: 'fog', kind: 'flag', default: false, options: [], label: both('Fog'), hint: both('Fog'),
        mechanic: { force: () => { acted.push('fog'); } },
      }])],
    });
    host.start();
    expect(registeredRuleIds()).toEqual(['mine:fog']);
    const world = generateWorld(5, { maxPlanets: 3, players: 2, blackHole: false, teams: null });
    const fly = (rules: ShotRules) => new Shot(world, 0, 20, 70, rules).mechanicIds;
    expect(fly({ edges: 'void', timeLimit: 5 })).toEqual([]);
    expect(fly({ edges: 'void', timeLimit: 5, extraRules: { 'mine:fog': true } })).toEqual(['mine:fog']);
    expect(fly({ edges: 'void', timeLimit: 5, extraRules: { 'mine:fog': false } })).toEqual([]);
    unregisterMechanic('mine:fog');
  });

  it('is left out with a message when its name is taken or not well formed', () => {
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      registerRule({ ...fog, id: 'mine:fog' });
      new ExtensionHost({ app: {} as App, extensions: [ext([{ id: 'fog', kind: 'flag', default: false, options: [], label: both('Fog'), hint: both('Fog') }])] }).start();
    } finally {
      console.error = log;
    }
    expect(errors).toHaveLength(1);
  });
});

describe('thick air', () => {
  const world = generateWorld(5, { maxPlanets: 3, players: 2, blackHole: false, teams: null });
  const fly = (extraRules?: ShotRules['extraRules']) => {
    const shot = new Shot(world, 0, 20, 70, { edges: 'void', timeLimit: 10, ...(extraRules ? { extraRules } : {}) });
    let end = shot.step();
    for (let steps = 0; !end && steps < 4000; steps++) end = shot.step();
    return { x: shot.x, y: shot.y, speed: Math.hypot(shot.vx, shot.vy), time: shot.time };
  };

  it('is a choice of its own named after the extension, off by default', () => {
    new ExtensionHost({ app: {} as App, extensions: [thickAir] }).start();
    expect(registeredRuleIds()).toEqual(['thick-air:drag']);
    expect(extraValue(undefined, 'thick-air:drag')).toBe('none');
    expect(thickAir.optIn).toBe(true);
  });

  it('slows a shot more the thicker the air is, and leaves a flight in the default air as it was', () => {
    const before = fly();
    new ExtensionHost({ app: {} as App, extensions: [thickAir] }).start();
    expect(fly()).toEqual(before);
    const light = fly({ 'thick-air:drag': 'light' });
    const heavy = fly({ 'thick-air:drag': 'heavy' });
    expect(light).not.toEqual(before);
    expect(heavy.speed).toBeLessThan(light.speed);
    expect(light.speed).toBeLessThan(before.speed);
  });

  it('acts in a match whose rules chose it, and only there', () => {
    new ExtensionHost({ app: {} as App, extensions: [thickAir] }).start();
    const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
    const make = (extra?: Record<string, string>) => createMatch('classic', { ...DEFAULT_SETTINGS, seats, ...(extra ? { extra } : {}) }, { seats, seed: 3 });
    expect(make().rules.extraRules).toBeUndefined();
    expect(make({ 'thick-air:drag': 'heavy' }).rules.extraRules).toEqual({ 'thick-air:drag': 'heavy' });
  });
});
