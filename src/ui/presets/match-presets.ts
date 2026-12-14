import { ANOMALIES } from '../../sim/config';
import { GAME_MODES, type AnyGameMode, type GameMode } from '../../sim/modes';
import { loadCustomPresets, loadOverride, type CustomPreset } from '../../data/customPresets';
import { defaultRoomRules } from '../../data/roomRules';
import { extraValue, registeredRules, ruleListedIn, sameExtraValue, type ExtraRuleDefinition } from '../../data/extraRules';
import type { Key } from '../../platform/i18n';
import type { RoomRules } from '../../net/net';
import type { PowerUpKind } from '../../sim/powerups';
import { powerModeOf, rulesFor, type RuleRow } from '../menu/rules';

/** The chaos strength the Mayhem preset starts at in all three modes: Wild. */
export const MAYHEM_PRESET_LEVEL = 2;

type PresetRuleFactory = (base: RoomRules) => RoomRules;

/** Each game mode owns its regular preset group, even when two groups currently share entries. */
const PRESET_GROUPS = {
  // The first preset is what a new setup starts on: all ships at once plays smoothly against CPUs, taking turns follows.
  classic: {
    simultaneous: (base) => ({ ...base, simultaneousShots: true }),
    standard: (base) => base,
    mayhem: (base) => ({ ...base, mayhem: MAYHEM_PRESET_LEVEL, styleBonuses: true, simultaneousShots: true }),
  },
  // Every Solar System preset fires simultaneously, so it has no separate "All at once" card.
  solar: {
    standard: (base) => ({ ...base, simultaneousShots: true }),
    powerups: (base) => ({ ...base, simultaneousShots: true, powerUps: true, powerUpAmount: 3 }),
    mayhem: (base) => ({ ...base, mayhem: MAYHEM_PRESET_LEVEL, styleBonuses: true, simultaneousShots: true }),
  },
  horizon: {
    standard: (base) => base,
    trickshot: (base) => ({ ...base, maxPower: 60, edges: 'wall', styleBonuses: true }),
    mayhem: (base) => ({ ...base, mayhem: MAYHEM_PRESET_LEVEL, styleBonuses: true }),
  },
} satisfies Record<GameMode, Record<string, PresetRuleFactory>>;

export type MatchPreset = { [Mode in GameMode]: keyof typeof PRESET_GROUPS[Mode] }[GameMode];

/** The three modes have separate preset groups. Only Classic's Standard fires one ship at a time. */
export function presetsForMode(mode: GameMode): readonly MatchPreset[] {
  return Object.keys(PRESET_GROUPS[mode]) as MatchPreset[];
}

/** The card's name: each mode names its Standard for what sets it apart (turns, the black hole, the orbit). */
export const presetLabelKey = (preset: MatchPreset, mode: GameMode): Key =>
  (preset === 'standard' ? `preset.standard.${mode}` : `preset.${preset}`);

/** The hint's text key: each mode describes its own Standard, since Classic's is the one where the ships take turns. */
export const presetHintKey = (preset: MatchPreset, mode: GameMode): Key =>
  (preset === 'standard' ? `preset.standard.${mode}.hint` : `preset.${preset}.hint`);

export function presetRules(preset: MatchPreset, mode: GameMode): RoomRules {
  const factory = (PRESET_GROUPS[mode] as Record<string, PresetRuleFactory>)[preset];
  if (!factory) throw new Error(`Preset "${preset}" is not defined for ${mode}`);
  return factory(defaultRoomRules());
}

/** What the rules page's reset goes back to: a Mayhem game to the Mayhem preset at its strength, any other one to the standard rules. */
export function resetRules(rules: RoomRules, mode: GameMode): { id: 'mayhem' | 'standard'; rules: RoomRules } {
  const { mayhem } = rules;
  return mayhem ? { id: 'mayhem', rules: { ...presetRules('mayhem', mode), mayhem } } : { id: 'standard', rules: defaultRoomRules() };
}

/** What choosing the card gives: the rules the player saved over the preset, else the original ones. */
export function savedPresetRules(preset: MatchPreset, mode: GameMode): RoomRules {
  return loadOverride(mode, preset) ?? presetRules(preset, mode);
}

/** Whether the player has changed a built-in preset and kept it that way. */
export const isOverridden = (preset: MatchPreset, mode: GameMode): boolean => loadOverride(mode, preset) !== null;

/** Whether two lists hold the same items, in any order. */
const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((item) => b.includes(item));

/**
 * The rules extensions added that two sets of rules play differently in a mode. The game's own presets never set one, so a preset
 * stands for the default of each; a player's own preset holds what it was saved with.
 */
export function changedExtraRules(rules: RoomRules, baseline: RoomRules, mode: AnyGameMode): ExtraRuleDefinition[] {
  return registeredRules().filter((rule) => ruleListedIn(rule, mode)
    && !sameExtraValue(extraValue(rules.extra, rule.id) ?? rule.default, extraValue(baseline.extra, rule.id) ?? rule.default));
}

/** Whether a set of rules plays as the expected ones in a mode: rules the mode doesn't have, and rows that are out of play in both, don't count. */
function sameRules(rules: RoomRules, expected: RoomRules, mode: GameMode, anyMayhemLevel = false): boolean {
  if (rules.powerUps !== expected.powerUps) return false;
  if (changedExtraRules(rules, expected, mode).length) return false;
  return rulesFor(mode).every(({ key, when, inactive }) => {
    if (key === 'powerUpKinds' && !rules.powerUps && !expected.powerUps) return true;
    if (when && !when(rules) && !when(expected)) return true;
    if (inactive?.(rules) && inactive(expected)) return true;
    const a = rules[key], b = expected[key];
    if (key === 'mayhem' && anyMayhemLevel) return (a as number) > 0 === (b as number) > 0;
    return Array.isArray(a) && Array.isArray(b) ? sameItems(a, b) : a === b;
  });
}

/** Match the actual rules, including manual edits, rather than remembering a potentially stale label. Mayhem stays itself at any strength. */
export function matchingPreset(rules: RoomRules, mode: GameMode): MatchPreset | undefined {
  return presetsForMode(mode).find((preset) => sameRules(rules, savedPresetRules(preset, mode), mode, true));
}

/** The player's own preset that plays exactly as these rules, if any. */
export function matchingCustom(rules: RoomRules, mode: GameMode): CustomPreset | undefined {
  return loadCustomPresets(mode).find((preset) => sameRules(rules, preset.rules, mode));
}

/** The rule rows whose value differs, ignoring conditional values that are inactive on both sides. */
export function changedRules(rules: RoomRules, baseline: RoomRules, mode: GameMode, online = false): RuleRow[] {
  const changed: RuleRow[] = [];
  for (const row of rulesFor(mode, online)) {
    if (row.key === 'fixedPower') {
      // A different cap or fixed level counts under the rows of its own, below.
      if (powerModeOf(rules) !== powerModeOf(baseline) || (powerModeOf(rules) === 'cap' && rules.maxPower !== baseline.maxPower) || (powerModeOf(rules) === 'fixed' && rules.fixedPowerLevel !== baseline.fixedPowerLevel)) changed.push(row);
      continue;
    }
    if (row.key === 'maxPower' || row.key === 'fixedPowerLevel') continue;
    // The table's own switches, one click away in the room: a different pick, not a change to the preset.
    if (row.key === 'betting' || row.key === 'chatPlayersOnly') continue;
    if (row.when && !row.when(rules) && !row.when(baseline)) continue;
    if (row.inactive && row.inactive(rules) && row.inactive(baseline)) continue;

    const value = (source: RoomRules): unknown => row.key === 'powerUpKinds'
      ? source.powerUps ? source.powerUpKinds : []
      : source[row.key];
    const current = value(rules);
    const original = value(baseline);
    const equal = Array.isArray(current) && Array.isArray(original) ? sameItems(current, original) : current === original;
    if (!equal) changed.push(row);
  }
  return changed;
}

/** Count differing rule rows. */
export const presetChangeCount = (rules: RoomRules, baseline: RoomRules, mode: GameMode, online = false): number => changedRules(rules, baseline, mode, online).length;

export const HANDPICKED_IDS = [
  'pinballRiot', 'blindSonar', 'siegeRun', 'spacetimeRift', 'nebulaLock', 'singlePlanetMayhem',
  'orbitalSniper', 'solarSailer', 'eclipseRicochet', 'totalEclipse', 'cosmicMaelstrom', 'hyperOrbit',
  'escapeVelocity', 'horizonShadow', 'gravityCentrifuge', 'planetEater', 'singularityBlitz', 'deathSpiral',
  'bubbleWrap', 'hostileArchitecture', 'noForwardingAddress', 'theUnlearning',
  'ringRoad', 'lapRecord', 'eventLoop',
  'pinballKing', 'supernova', 'bigBang', 'theCollapse', 'chainReaction', 'secondChance',
  'blackout', 'echolocation', 'blindFuse',
] as const;
export type HandpickedId = (typeof HANDPICKED_IDS)[number];
export interface HandpickedPreset {
  id: HandpickedId;
  /** The game mode it is played in, whose rules and description it uses. */
  mode: GameMode;
  rules: RoomRules;
}

type HandpickedSpec = { id: HandpickedId; patch: Partial<RoomRules> };

/**
 * Focused anomaly pairings, an explosive Big Bang, and The Collapse with every anomaly but Dark Matter (all of them at
 * once in the dark would be too much). Dark Matter has its own: alone, with Pinball, with the fuse.
 * Black-hole pickups let the White Hole combinations work in Classic and Solar as well as Event Horizon.
 */
/** The Collapse: every anomaly at once, but Dark Matter. */
export const COLLAPSE_ANOMALIES = ANOMALIES.filter((anomaly) => anomaly !== 'darkMatter');

const ANOMALY_PICKS: readonly HandpickedSpec[] = [
  { id: 'pinballKing', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, edges: 'wall', styleBonuses: true, anomalies: ['trickShots', 'pinball'] } },
  { id: 'supernova', patch: { rounds: 5, shotTime: 20, maxPlanets: 3, anomalies: ['fuse', 'fusion'] } },
  { id: 'bigBang', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, edges: 'wall', anomalies: ['fuse', 'fusion', 'unstable'], powerUps: true, powerUpKinds: ['splitter'], powerUpAmount: 3 } },
  { id: 'theCollapse', patch: { rounds: 5, shotTime: 30, maxPlanets: 6, edges: 'wall', styleBonuses: true, anomalies: COLLAPSE_ANOMALIES, powerUps: true, powerUpKinds: ['blackhole', 'splitter', 'shield'], powerUpAmount: 4 } },
  { id: 'chainReaction', patch: { rounds: 5, shotTime: 30, maxPlanets: 6, edges: 'wall', styleBonuses: true, anomalies: ['pinball', 'unstable'], powerUps: true, powerUpKinds: ['splitter', 'shield'], powerUpAmount: 3 } },
  { id: 'secondChance', patch: { rounds: 5, shotTime: 30, maxPlanets: 3, edges: 'void', styleBonuses: true, anomalies: ['trickShots', 'whiteHole'], powerUps: true, powerUpKinds: ['blackhole'], powerUpAmount: 3 } },
  { id: 'blackout', patch: { rounds: 5, shotTime: 30, maxPlanets: 5, anomalies: ['darkMatter'], powerUps: true, powerUpKinds: ['preview', 'splitter'], powerUpAmount: 3 } },
  { id: 'echolocation', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, edges: 'wall', styleBonuses: true, anomalies: ['pinball', 'darkMatter'] } },
  { id: 'blindFuse', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, anomalies: ['fuse', 'darkMatter'] } },
];
const anomalyPick = (id: HandpickedId): HandpickedSpec => ANOMALY_PICKS.find((pick) => pick.id === id)!;
const pickups = (powerUpKinds: PowerUpKind[], powerUpAmount: number): Partial<RoomRules> => ({ powerUps: true, powerUpKinds, powerUpAmount });

/**
 * Each mode owns its authored daily combinations; every pick uses simultaneous shots. The anomaly combinations are spread
 * through each list at their own places, so that on a given day at most two of the three modes recommend one.
 */
const HANDPICKED: Record<GameMode, readonly HandpickedSpec[]> = {
  classic: [
    { id: 'pinballRiot', patch: { rounds: 3, shotTime: 20, maxPlanets: 2, edges: 'wall', fixedPower: true, fixedPowerLevel: 95, fadingTrails: 1, ...pickups(['splitter', 'antigravity', 'shield'], 3) } },
    { id: 'blindSonar', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, invisiblePlanets: true, edges: 'wall', fixedPower: true, fixedPowerLevel: 65, hiddenAim: true, fadingTrails: 2, styleBonuses: true, ...pickups(['splitter', 'piercing'], 2) } },
    { id: 'siegeRun', patch: { rounds: 5, shotTime: 30, maxPlanets: 6, maxPower: 45, hiddenAim: true, neighborGrace: 1, ...pickups(['defense', 'planetkiller', 'piercing', 'shield'], 4) } },
    anomalyPick('pinballKing'),
    { id: 'spacetimeRift', patch: { rounds: 5, shotTime: 20, maxPlanets: 3, edges: 'wall', hiddenAim: true, fadingTrails: 2, ...pickups(['wormhole', 'blackhole', 'teleport', 'splitter'], 4) } },
    { id: 'nebulaLock', patch: { rounds: 5, shotTime: 30, maxPlanets: 5, maxPower: 70, mayhem: 1, ...pickups(['nebula', 'plasma', 'antigravity', 'blackhole'], 4) } },
    anomalyPick('supernova'),
    anomalyPick('blackout'),
    { id: 'singlePlanetMayhem', patch: { rounds: 7, shotTime: 20, maxPlanets: 1, fixedPower: true, fixedPowerLevel: 60, hiddenAim: true, neighborGrace: 1, mayhem: 3 } },
    { id: 'bubbleWrap', patch: { rounds: 5, shotTime: 30, maxPlanets: 3, edges: 'wall', styleBonuses: true, ...pickups(['shield', 'splitter'], 4) } },
    { id: 'hostileArchitecture', patch: { rounds: 5, shotTime: 30, maxPlanets: 6, maxPower: 45, ...pickups(['defense', 'planetkiller'], 4) } },
    { id: 'ringRoad', patch: { rounds: 5, shotTime: 20, maxPlanets: 3, edges: 'loop', styleBonuses: true, fadingTrails: 2 } },
    anomalyPick('echolocation'),
    anomalyPick('bigBang'),
    anomalyPick('chainReaction'),
    anomalyPick('secondChance'),
    anomalyPick('theCollapse'),
    anomalyPick('blindFuse'),
  ],
  // Solar and Horizon have equal rotation lengths and take turns: an anomaly pick at every even place, so their anomaly
  // slots never meet after the mode offsets. Each has two of the three Dark Matter picks; Classic has all three.
  solar: [
    anomalyPick('supernova'),
    { id: 'orbitalSniper', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, fixedPower: true, fixedPowerLevel: 55, ...pickups(['defense', 'piercing', 'antigravity'], 3) } },
    anomalyPick('chainReaction'),
    { id: 'solarSailer', patch: { rounds: 5, shotTime: 30, maxPlanets: 5, maxPower: 35, ...pickups(['nebula', 'plasma', 'preview'], 3) } },
    anomalyPick('bigBang'),
    { id: 'eclipseRicochet', patch: { rounds: 3, shotTime: 20, maxPlanets: 3, edges: 'wall', hiddenAim: true, fadingTrails: 1, ...pickups(['splitter', 'wormhole', 'shield'], 3) } },
    anomalyPick('pinballKing'),
    { id: 'totalEclipse', patch: { rounds: 5, shotTime: 20, maxPlanets: 7, invisiblePlanets: true, fadingTrails: 4, ...pickups(['planetkiller', 'splitter'], 2) } },
    anomalyPick('secondChance'),
    { id: 'cosmicMaelstrom', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, mayhem: 2, fixedPower: true, fixedPowerLevel: 75, ...pickups(['blackhole', 'teleport', 'antigravity'], 3) } },
    anomalyPick('theCollapse'),
    { id: 'hyperOrbit', patch: { rounds: 7, shotTime: 10, maxPlanets: 2, edges: 'wall', fixedPower: true, fixedPowerLevel: 90, mayhem: 3 } },
    anomalyPick('blackout'),
    { id: 'theUnlearning', patch: { rounds: 5, shotTime: 30, maxPlanets: 5, fixedPower: true, fixedPowerLevel: 60, fadingTrails: 2, ...pickups(['antigravity'], 4) } },
    anomalyPick('blindFuse'),
    { id: 'lapRecord', patch: { rounds: 5, shotTime: 30, maxPlanets: 4, edges: 'loop', ...pickups(['preview', 'splitter', 'plasma'], 3) } },
  ],
  horizon: [
    anomalyPick('bigBang'),
    { id: 'escapeVelocity', patch: { rounds: 3, shotTime: 30, maxPlanets: 2, maxPower: 40, ...pickups(['antigravity', 'teleport'], 2) } },
    anomalyPick('chainReaction'),
    { id: 'horizonShadow', patch: { rounds: 5, shotTime: 20, maxPlanets: 3, hiddenAim: true, fadingTrails: 1, fixedPower: true, fixedPowerLevel: 60, ...pickups(['wormhole', 'shield', 'piercing'], 3) } },
    anomalyPick('pinballKing'),
    { id: 'gravityCentrifuge', patch: { rounds: 5, shotTime: 20, maxPlanets: 4, edges: 'wall', fixedPower: true, fixedPowerLevel: 85, ...pickups(['antigravity', 'nebula', 'plasma', 'splitter'], 4) } },
    anomalyPick('supernova'),
    { id: 'planetEater', patch: { rounds: 5, shotTime: 20, maxPlanets: 6, maxPower: 65, ...pickups(['defense', 'planetkiller', 'blackhole', 'teleport'], 4) } },
    anomalyPick('secondChance'),
    { id: 'singularityBlitz', patch: { rounds: 3, shotTime: 10, maxPlanets: 1, edges: 'wall', hiddenAim: true, mayhem: 2, ...pickups(['teleport', 'splitter', 'shield'], 3) } },
    anomalyPick('theCollapse'),
    { id: 'deathSpiral', patch: { rounds: 7, shotTime: 20, maxPlanets: 3, maxPower: 50, fadingTrails: 2, mayhem: 3, ...pickups(['blackhole', 'wormhole', 'nebula', 'piercing'], 4) } },
    anomalyPick('blackout'),
    { id: 'noForwardingAddress', patch: { rounds: 5, shotTime: 20, maxPlanets: 3, hiddenAim: true, fadingTrails: 1, ...pickups(['teleport'], 4) } },
    anomalyPick('echolocation'),
    { id: 'eventLoop', patch: { rounds: 5, shotTime: 30, maxPlanets: 3, edges: 'loop', maxPower: 60, fadingTrails: 1, ...pickups(['antigravity', 'splitter', 'shield'], 3) } },
  ],
};

export function handpickedPresets(mode: GameMode): HandpickedPreset[] {
  const defaults = defaultRoomRules();
  return HANDPICKED[mode].map(({ id, patch }) => ({
    id,
    mode,
    rules: {
      ...defaults,
      ...patch,
      powerUpKinds: [...(patch.powerUpKinds ?? defaults.powerUpKinds)],
      anomalies: [...(patch.anomalies ?? defaults.anomalies)],
      simultaneousShots: true,
    },
  }));
}

/** Whether two handpicked combinations are the same authored pick for the same game mode. */
export const samePick = (a: HandpickedPreset | undefined, b: HandpickedPreset): boolean => !!a && a.id === b.id && a.mode === b.mode;

let cachedPickDay = '';
let cachedPickLength = 0;
let cachedPickIndex = 0;

/** Stable per day/device, distinct across modes, with no consecutive repeats within a mode. */
export function pickOfTheDay(mode: GameMode, day: string): HandpickedPreset {
  const picks = handpickedPresets(mode);
  if (day !== cachedPickDay || picks.length !== cachedPickLength) {
    const [year, month, date] = day.split('-').map(Number);
    const days = Math.abs(Math.floor(Date.UTC(year, month - 1, date) / 86_400_000));
    let seed = 0x51a95;
    let index = 0;
    for (let i = 0; i < days; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      // Move on by at least one: today's combination cannot equal yesterday's.
      index = (index + 1 + (seed >>> 0) % (picks.length - 1)) % picks.length;
    }
    cachedPickDay = day;
    cachedPickLength = picks.length;
    cachedPickIndex = index;
  }
  // Distinct offsets keep the modes on different authored combinations each day.
  const modeOffset = GAME_MODES.indexOf(mode);
  return picks[(cachedPickIndex + modeOffset) % picks.length];
}

export function matchingHandpicked(rules: RoomRules, mode: GameMode): HandpickedPreset | undefined {
  return handpickedPresets(mode).find((pick) => sameRules(rules, pick.rules, mode));
}
