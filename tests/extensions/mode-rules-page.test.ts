import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registeredRuleIds, unregisterRule } from '../../src/data/extraRules';
import { DEFAULT_SETTINGS, type Settings } from '../../src/data/settings';
import { rulesOf, type RoomRules } from '../../src/data/roomRules';
import { defineExtension } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import { setLang } from '../../src/platform/i18n';
import { gameModeInfo, hidesPresets, registeredGameModes, type AnyGameMode } from '../../src/sim/modes';
import { changedExtraRules } from '../../src/ui/presets/match-presets';
import { ruleItems, rulesFor, type RuleSource } from '../../src/ui/menu/rules';
import type { App } from '../../src/ui/screens';
import { prepareModeScreen } from '../../src/ui/screens/setup';
import { installFakeDom, removeFakeDom } from '../fake-dom';

const ARENA = 'my-ext:arena';
const OTHER = 'my-ext:other';
const both = (text: string) => ({ de: text, en: text });

const mode = (id: string, extra: object = {}) => ({
  id,
  title: { de: `Titel ${id}`, en: `Title ${id}` },
  hint: { de: 'Ein Spiel', en: 'A game' },
  family: 'classic' as const,
  create: (settings: never, options: never) => new ClassicMatch(settings, options),
  ...extra,
});

const rule = (id: string, modes?: AnyGameMode[]) => ({
  id, kind: 'flag' as const, default: false, options: [], label: both(`Rule ${id}`), hint: both(`Hint ${id}`), group: 'match' as const, ...(modes ? { modes } : {}),
});

/** An extension with a mode that has no rounds, has no use for presets, and two rules of its own; and a second mode of the same family. */
const myExt = defineExtension({
  id: 'my-ext',
  title: both('Example'),
  description: both('Example'),
  rules: [
    { id: 'time', kind: 'choice', default: 180, options: [60, 120, 180, 300], label: both('Time'), hint: both('Game length'), group: 'match', modes: [ARENA] },
    rule('target', [ARENA]),
    rule('family', ['classic']),
    rule('anywhere'),
    rule('either', [ARENA, 'horizon']),
  ],
  gameModes: [
    mode('arena', { hideRules: ['rounds', 'suddenDeath', 'simultaneousShots'], hidePresets: true }),
    mode('other'),
  ],
});

/** A second extension whose rule is bound to a mode of the first one. */
const neighbour = defineExtension({
  id: 'next-ext',
  title: both('Neighbour'),
  description: both('Neighbour'),
  rules: [rule('across', [ARENA])],
});

const labels = (mode: AnyGameMode, online = false): string[] => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  const source: RuleSource = { get: () => rulesOf(settings), patch: (values) => { Object.assign(settings, values); } };
  return ruleItems(mode, source, online).map(({ item }) => ('label' in item ? String(item.label) : ''));
};

let host: ExtensionHost;
beforeEach(() => {
  setLang('en');
  host = new ExtensionHost({ app: {} as App, extensions: [myExt, neighbour] });
  host.start();
});
afterEach(() => {
  for (const id of registeredGameModes()) unregisterGameMode(id);
  for (const id of registeredRuleIds()) unregisterRule(id);
  vi.restoreAllMocks();
});

describe('a rule bound to a game mode of an extension', () => {
  it('is listed on the page of that mode and on no other', () => {
    const on = (name: string, where: AnyGameMode) => labels(where).includes(name);
    for (const name of ['Time', 'Rule target']) {
      expect(on(name, ARENA), `${name} on arena`).toBe(true);
      expect(on(name, 'classic'), `${name} on classic`).toBe(false);
      expect(on(name, 'solar'), `${name} on solar`).toBe(false);
      expect(on(name, OTHER), `${name} on a second mode of the family`).toBe(false);
    }
  });

  it('can be bound to modes of the game and of an extension together, and to a mode of another extension', () => {
    expect(labels('horizon')).toContain('Rule either');
    expect(labels(ARENA)).toContain('Rule either');
    expect(labels('classic')).not.toContain('Rule either');
    expect(labels(ARENA)).toContain('Rule across');
    expect(labels(OTHER)).not.toContain('Rule across');
  });

  it('is in the summary of changes on its own mode, and nowhere else', () => {
    const rules = { ...rulesOf(DEFAULT_SETTINGS), extra: { 'my-ext:time': 300 } } as RoomRules;
    const baseline = rulesOf(DEFAULT_SETTINGS);
    expect(changedExtraRules(rules, baseline, ARENA).map(({ id }) => id)).toEqual(['my-ext:time']);
    expect(changedExtraRules(rules, baseline, 'classic')).toEqual([]);
    expect(changedExtraRules(rules, baseline, OTHER)).toEqual([]);
  });

  it('keeps its value in the rules, as every rule does', () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    const source: RuleSource = { get: () => rulesOf(settings), patch: (values) => { Object.assign(settings, values); } };
    const time = ruleItems(ARENA, source).find(({ item }) => 'label' in item && item.label === 'Time')!.item;
    if (time.kind !== 'slider') throw new Error('a choice of numbers is a slider');
    time.set(300);
    expect(rulesOf(settings).extra).toEqual({ 'my-ext:time': 300 });
  });
});

describe('a rule bound to a game mode of the game', () => {
  it('is listed as before, on every mode built on it', () => {
    expect(labels('classic')).toContain('Rule family');
    expect(labels(ARENA)).toContain('Rule family');
    expect(labels(OTHER)).toContain('Rule family');
    // Solar and Event Horizon are other modes of the game: a rule that names Classic is not theirs, as it never was.
    expect(labels('solar')).not.toContain('Rule family');
    expect(labels('horizon')).not.toContain('Rule family');
  });

  it('and one that names no mode is listed everywhere', () => {
    for (const where of ['classic', 'solar', 'horizon', ARENA, OTHER] as const) expect(labels(where)).toContain('Rule anywhere');
  });
});

describe('a game mode that hides rules', () => {
  it('has the rows of its family less the hidden ones, on the rules of a setup page and of a room', () => {
    for (const online of [false, true]) {
      const hidden = ['Rounds', 'Sudden death', 'Simultaneous shots'];
      const classic = labels('classic', online);
      const arena = labels(ARENA, online);
      for (const name of hidden) {
        expect(classic.map((label) => label.toLowerCase()), `${name} on classic`).toContain(name.toLowerCase());
        expect(arena.map((label) => label.toLowerCase()), `${name} on arena`).not.toContain(name.toLowerCase());
      }
      // Everything else is still there, in the order of the family's page.
      expect(arena.filter((label) => classic.includes(label))).toEqual(classic.filter((label) => !hidden.some((name) => name.toLowerCase() === label.toLowerCase())));
      expect(labels(OTHER, online).filter((label) => classic.includes(label))).toEqual(classic);
    }
  });

  it('leaves the rows of the game as they were for a mode that hides nothing, and for the game\'s own', () => {
    expect(rulesFor(OTHER).map((row) => row.key)).toEqual(rulesFor('classic').map((row) => row.key));
    expect(rulesFor(ARENA).map((row) => row.key)).not.toContain('rounds');
    expect(rulesFor('classic').map((row) => row.key)).toContain('rounds');
  });

  it('takes the rows that follow another along: the cap with the shot power, the amount with the power-up kinds', () => {
    host.add([defineExtension({
      id: 'quiet',
      title: both('Quiet'),
      description: both('Quiet'),
      gameModes: [mode('plain', { hideRules: ['fixedPower', 'powerUpKinds'] })],
    })]);
    const keys = rulesFor('quiet:plain').map((row) => row.key);
    for (const key of ['fixedPower', 'maxPower', 'fixedPowerLevel', 'powerUpKinds', 'powerUpAmount']) expect(keys, key).not.toContain(key);
    const classic = rulesFor('classic').map((row) => row.key);
    for (const key of ['fixedPower', 'maxPower', 'fixedPowerLevel', 'powerUpKinds', 'powerUpAmount']) expect(classic, key).toContain(key);
  });

  it('does not touch the values: what a player set before stays in the rules', () => {
    const settings: Settings = { ...structuredClone(DEFAULT_SETTINGS), rounds: 7, suddenDeath: true, simultaneousShots: true };
    const source: RuleSource = { get: () => rulesOf(settings), patch: (values) => { Object.assign(settings, values); } };
    ruleItems(ARENA, source, true);
    expect(rulesOf(settings)).toMatchObject({ rounds: 7, suddenDeath: true, simultaneousShots: true });
  });

  it('reports a key that is no rule of the game once, and ignores it', () => {
    for (const id of registeredGameModes()) unregisterGameMode(id);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    new ExtensionHost({ app: {} as App, extensions: [defineExtension({
      id: 'my-ext',
      title: both('Example'),
      description: both('Example'),
      gameModes: [mode('arena', { hideRules: ['rounds', 'bogus', 'bogus', 'extra'] })],
    })] }).start();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('bogus');
    expect(String(error.mock.calls[0][0])).toContain('extra');
    expect(gameModeInfo(ARENA)?.hideRules).toEqual(['rounds']);
    expect(rulesFor(ARENA).map((row) => row.key)).not.toContain('rounds');
    expect(rulesFor(ARENA).length).toBe(rulesFor('classic').length - 1);
  });
});

describe('the setup page of a mode', () => {
  beforeEach(installFakeDom);
  afterEach(removeFakeDom);

  const app = (): App => {
    const settings: Settings = structuredClone(DEFAULT_SETTINGS);
    return { settings, settingsChanged: () => {}, menu: { refresh: () => {}, rebuild: () => {}, push: () => {} }, today: () => '2026-12-14' } as unknown as App;
  };
  const itemsOf = (where: AnyGameMode) => prepareModeScreen(app(), where)().items;
  const named = (items: ReturnType<typeof itemsOf>, section: string) => items.filter((item) => item.section === section);
  const text = (items: ReturnType<typeof itemsOf>) => items.map((item) => ('label' in item ? String(item.label) : ''));

  it('lists the preset cards and the rounds of Classic', () => {
    const items = itemsOf('classic');
    expect(named(items, 'presets').length).toBeGreaterThan(0);
    expect(text(named(items, 'quick'))).toContain('Rounds');
  });

  it('leaves out the preset cards and the rows its mode hides, and keeps the rest', () => {
    const items = itemsOf(ARENA);
    expect(hidesPresets(ARENA)).toBe(true);
    expect(named(items, 'presets')).toEqual([]);
    expect(named(items, 'presets-own')).toEqual([]);
    expect(text(named(items, 'quick'))).not.toContain('Rounds');
    expect(text(named(items, 'quick'))).toContain('Max. flight time');
    expect(named(items, 'actions').length).toBeGreaterThan(0);
  });

  it('keeps the cards of a second mode of the same family', () => {
    expect(named(itemsOf(OTHER), 'presets').length).toBeGreaterThan(0);
  });
});

describe('the check of an extension', () => {
  it('accepts a rule bound to a mode of its own, of the game or of another extension', () => {
    expect(problemsWith(myExt)).toEqual([]);
    expect(problemsWith(neighbour)).toEqual([]);
  });

  it('names a rule bound to a mode of its own that it does not have', () => {
    const typo = defineExtension({ ...myExt, rules: [rule('lost', ['my-ext:aren'])] });
    expect(problemsWith(typo).join()).toMatch(/rule lost: "my-ext:aren" is not a game mode of this extension/);
  });

  it('names a rule bound to something that is no game mode', () => {
    const odd = defineExtension({ ...myExt, rules: [rule('odd', ['arena' as never])] });
    expect(problemsWith(odd).join()).toMatch(/rule odd: .*modes/);
  });

  it('names a mode whose hideRules or hidePresets is not what it says', () => {
    const wrong = defineExtension({ ...myExt, gameModes: [mode('arena', { hideRules: 'rounds', hidePresets: 'yes' })] });
    const problems = problemsWith(wrong).join();
    expect(problems).toMatch(/hideRules is a list/);
    expect(problems).toMatch(/hidePresets is true or false/);
  });

  it('lets an unknown key in hideRules through: it is the console that reports it', () => {
    const unknown = defineExtension({ ...myExt, gameModes: [mode('arena', { hideRules: ['bogus'] })], rules: [] });
    expect(problemsWith(unknown)).toEqual([]);
  });
});
