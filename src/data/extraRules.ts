import type { LocalizedText } from '../platform/i18n';
import type { ExtraRuleValue } from '../sim/physics';
import { baseMode, isExtensionModeName, isGameMode, type AnyGameMode } from '../sim/modes';

export type { ExtraRuleValue };

/**
 * A rule an extension adds to the rules of a game: a switch, a choice or a set, named `<extension id>:<id>`. The closed table
 * (`RULES` in `roomRules.ts`) is what the relay's contract records; these are open, like the power-ups and anomalies of extensions.
 * Their values live in `RoomRules.extra`, and only the ones that differ from the default are in there: a missing value is the default.
 */
export type ExtraRuleKind = 'flag' | 'choice' | 'set';

/** The block of the rules page an extension's rule is listed in. */
export type ExtraRuleGroup = 'match' | 'field' | 'shots' | 'twists' | 'online';

export const EXTRA_RULE_GROUPS: readonly ExtraRuleGroup[] = ['match', 'field', 'shots', 'twists', 'online'];

export type ExtraRuleText = LocalizedText;

export interface ExtraRuleDefinition {
  /** `extension:name`, lower case, digits and hyphens on both sides of the colon. */
  id: string;
  kind: ExtraRuleKind;
  /** A switch: a boolean. A choice: one of the options. A set: some of the options, in their order (may be empty). */
  default: ExtraRuleValue;
  /** What a choice offers (all numbers or all words) and what a set is made of; none for a switch. */
  options: readonly (number | string)[];
  /** What an option is called, by `String(option)`; an option without one is shown as it is. */
  optionLabels?: Record<string, ExtraRuleText>;
  label: ExtraRuleText;
  hint: ExtraRuleText;
  /** The block it is listed in; `twists` when left out. */
  group: ExtraRuleGroup;
  /**
   * Where the rule is listed; every mode when left out. A name of one of the game's own modes lists it on the page of every mode built
   * on it (an extension's too); the full name of a mode of an extension (`my-ext:arena`) lists it on the page of that mode alone.
   * Only what the pages list: the value, `rules.extra` and the relay do not look at it.
   */
  modes?: readonly AnyGameMode[];
}

/** Whether a rule is listed on the rules page of a mode: it names the mode itself, or the game's mode the mode is built on; every mode when it names none. */
export const ruleListedIn = (rule: Pick<ExtraRuleDefinition, 'modes'>, mode: AnyGameMode): boolean =>
  !rule.modes || rule.modes.includes(mode) || rule.modes.includes(baseMode(mode));

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;
/** A word option: lower case, digits and hyphens, and never one that reads as a number (it would be one on the wire). */
const WORD = /^[a-z][a-z0-9-]*$/;

const definitions = new Map<string, ExtraRuleDefinition>();

const isWord = (value: unknown): value is string => typeof value === 'string' && WORD.test(value);

/** What is wrong with a definition, as a sentence each; empty when it can be registered. */
export function extraRuleProblems(definition: ExtraRuleDefinition): string[] {
  const problems: string[] = [];
  const { id, kind, options } = definition;
  if (!WELL_FORMED.test(id)) problems.push('its name is not well formed (extension:name, lower case, digits and hyphens)');
  if (!['flag', 'choice', 'set'].includes(kind)) problems.push('its kind is none of flag, choice and set');
  for (const field of ['label', 'hint'] as const) {
    if (!definition[field]?.de?.trim() || !definition[field]?.en?.trim()) problems.push(`its ${field} needs both languages`);
  }
  if (definition.modes !== undefined && (!Array.isArray(definition.modes) || definition.modes.some((mode) => !isGameMode(mode) && !isExtensionModeName(mode)))) {
    problems.push('modes names game modes: the game\'s own, or an extension\'s as extension:name');
  }
  if (kind === 'flag') {
    if (options.length) problems.push('a switch has no options');
    if (typeof definition.default !== 'boolean') problems.push('a switch\'s default is true or false');
    return problems;
  }
  if (kind !== 'choice' && kind !== 'set') return problems;
  if (!options.length || options.length > 32) problems.push('it needs from one to 32 options');
  if (new Set(options).size !== options.length) problems.push('an option is listed twice');
  const numbers = options.every((option) => Number.isSafeInteger(option));
  const words = options.every(isWord);
  if (kind === 'set' ? !words : !numbers && !words) problems.push(kind === 'set' ? 'the options of a set are words (lower case, digits and hyphens, starting with a letter)' : 'the options are all whole numbers or all words (lower case, digits and hyphens, starting with a letter)');
  if (problems.length) return problems;
  if (!isExtraLegal(definition, definition.default)) problems.push('its default is not one of its options');
  return problems;
}

/** Adds a rule. False when it is not well formed or its name is taken. */
export function registerRule(definition: ExtraRuleDefinition): boolean {
  if (extraRuleProblems(definition).length || definitions.has(definition.id)) return false;
  definitions.set(definition.id, { ...definition, options: [...definition.options] });
  return true;
}

/** Takes a rule away again (a test's, mostly). */
export function unregisterRule(id: string): boolean {
  return definitions.delete(id);
}

/** The rules of extensions this build has, in the order they were added. */
export const registeredRules = (): ExtraRuleDefinition[] => [...definitions.values()];

/** The names of the rules of extensions this build has. */
export const registeredRuleIds = (): string[] => [...definitions.keys()];

export const ruleDefinition = (id: string): ExtraRuleDefinition | undefined => definitions.get(id);

/** Whether a value is a legal one for the rule: a boolean for a switch, one of the options for a choice, distinct options for a set. */
export function isExtraLegal(definition: ExtraRuleDefinition, value: unknown): boolean {
  switch (definition.kind) {
    case 'flag':
      return typeof value === 'boolean';
    case 'choice':
      return definition.options.some((option) => option === value);
    case 'set':
      return Array.isArray(value) && new Set(value).size === value.length && value.every((item) => definition.options.includes(item));
  }
}

/** A value in the rule's own shape: a set in the order of its options, anything else as it is. */
const shaped = (definition: ExtraRuleDefinition, value: ExtraRuleValue): ExtraRuleValue =>
  definition.kind === 'set' ? definition.options.filter((option) => (value as readonly unknown[]).includes(option)) as string[] : value;

/** Whether two values of a rule are the same one. */
export const sameExtraValue = (a: ExtraRuleValue, b: ExtraRuleValue): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A rule's value in a set of rules: what is there, or the default. */
export function extraValue(extra: Readonly<Record<string, ExtraRuleValue>> | undefined, id: string): ExtraRuleValue | undefined {
  const definition = definitions.get(id);
  if (!definition) return undefined;
  const given = extra && Object.hasOwn(extra, id) ? extra[id] : undefined;
  return given !== undefined && isExtraLegal(definition, given) ? shaped(definition, given) : definition.default;
}

/**
 * The values of the rules of extensions out of anything saved or told: only rules this build has, only legal values, in the rule's
 * own shape, and only those that differ from the default (a missing one is the default). Anything else is dropped.
 */
export function extraFrom(value: unknown): Record<string, ExtraRuleValue> {
  const extra: Record<string, ExtraRuleValue> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return extra;
  for (const definition of definitions.values()) {
    if (!Object.hasOwn(value, definition.id)) continue;
    const given = (value as Record<string, unknown>)[definition.id];
    if (!isExtraLegal(definition, given)) continue;
    const kept = shaped(definition, given as ExtraRuleValue);
    if (!sameExtraValue(kept, definition.default)) extra[definition.id] = kept;
  }
  return extra;
}

/** A copy of the values, or none at all when every rule is at its default. */
export function copyExtra(extra: Readonly<Record<string, ExtraRuleValue>> | undefined): Record<string, ExtraRuleValue> | undefined {
  if (!extra) return undefined;
  const entries = Object.entries(extra).map(([id, value]): [string, ExtraRuleValue] => [id, Array.isArray(value) ? [...value] : value]);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** A set of values with one rule set to a value: at its default the entry goes. */
export function withExtraValue(extra: Readonly<Record<string, ExtraRuleValue>> | undefined, id: string, value: ExtraRuleValue): Record<string, ExtraRuleValue> {
  const definition = definitions.get(id);
  const next = { ...extra };
  if (!definition || !isExtraLegal(definition, value)) return next;
  const kept = shaped(definition, value);
  if (sameExtraValue(kept, definition.default)) delete next[id];
  else next[id] = kept;
  return next;
}
