import { platform } from '../platform/ports';
import { extraRuleProblems } from '../data/extraRules';
import { soundProblems } from '../platform/sound-registry';
import { checkLanguage } from '../platform/i18n';
import { cpuPlanProblems } from '../sim/cpu-levels';
import { bonusProblems } from '../game/bonuses';
import { helpPageProblems, kindHelpProblems } from '../ui/screens/extension-help';
import { cosmeticProblems } from './cosmetics';
import { worldProblems } from './worlds';
import { objectKindProblems } from './objects';
import type { ObjectData } from '../sim/objects';
import { isGameMode } from '../sim/modes';
import type { Extension, ExtensionWorldObject } from './types';

/** The URL parameter that switches opt-in extensions on: `?ext=kill-ticker` (several: `?ext=a,b`). */
export const EXTENSION_PARAM = 'ext';

const ID = /^[a-z][a-z0-9-]*$/;

/** Writes an extension with its types checked; the file that holds it exports the result as its default. */
export function defineExtension(extension: Extension): Extension {
  return extension;
}

/** Writes a kind of world object with the type of its data checked (`worldObjects: [defineWorldObject<MirrorData>({ … })]`). */
export function defineWorldObject<D extends ObjectData>(kind: ExtensionWorldObject<D>): ExtensionWorldObject {
  return kind as unknown as ExtensionWorldObject;
}

/** Effect handlers are functions: what is wrong with those a power-up or an anomaly brings. */
function effectProblems(owner: string, effects: object | undefined): string[] {
  if (effects === undefined) return [];
  if (typeof effects !== 'object' || effects === null) return [`${owner}: effects is not an object of handlers`];
  return Object.entries(effects).filter(([, handler]) => handler !== undefined && typeof handler !== 'function').map(([name]) => `${owner}: the effect handler ${name} is not a function`);
}

/** What is wrong with an extension, as a sentence each; empty when it is fine. */
export function problemsWith(extension: Extension): string[] {
  const problems: string[] = [];
  if (!ID.test(extension.id)) problems.push(`id "${extension.id}" is not lower case letters, digits and hyphens`);
  for (const field of ['title', 'description'] as const) {
    const text = extension[field];
    if (!text?.de?.trim() || !text?.en?.trim()) problems.push(`${field} needs both languages`);
  }
  if (extension.page && (!extension.page.hint?.de?.trim() || !extension.page.hint?.en?.trim())) problems.push('page.hint needs both languages');
  if (extension.page?.order !== undefined && !Number.isFinite(extension.page.order)) problems.push('page.order must be a finite number');
  if (extension.page?.hidden !== undefined && typeof extension.page.hidden !== 'function') problems.push('page.hidden must be a function');
  if (extension.mode && (!extension.mode.hint?.de?.trim() || !extension.mode.hint?.en?.trim())) problems.push('mode.hint needs both languages');
  for (const powerUp of extension.powerUps ?? []) {
    if (!powerUp.name?.de?.trim() || !powerUp.name?.en?.trim()) problems.push(`power-up ${powerUp.id} needs a name in both languages`);
    if (!/^#[0-9a-f]{6}$/i.test(powerUp.color ?? '')) problems.push(`power-up ${powerUp.id} needs a colour as #rrggbb`);
    if (typeof powerUp.symbol !== 'function') problems.push(`power-up ${powerUp.id} needs a symbol to draw`);
    for (const problem of effectProblems(`power-up ${powerUp.id}`, powerUp.effects)) problems.push(problem);
    problems.push(...kindHelpProblems(`power-up ${powerUp.id}`, powerUp.help, powerUp.preview));
  }
  for (const anomaly of extension.anomalies ?? []) {
    if (!anomaly.name?.de?.trim() || !anomaly.name?.en?.trim()) problems.push(`anomaly ${anomaly.id} needs a name in both languages`);
    if (!anomaly.hint?.de?.trim() || !anomaly.hint?.en?.trim()) problems.push(`anomaly ${anomaly.id} needs a hint in both languages`);
    if (!/^#[0-9a-f]{6}$/i.test(anomaly.color ?? '')) problems.push(`anomaly ${anomaly.id} needs a colour as #rrggbb`);
    if (typeof anomaly.symbol !== 'function') problems.push(`anomaly ${anomaly.id} needs a symbol to draw`);
    for (const problem of effectProblems(`anomaly ${anomaly.id}`, anomaly.effects)) problems.push(problem);
    problems.push(...kindHelpProblems(`anomaly ${anomaly.id}`, anomaly.help, anomaly.preview));
  }
  for (const mode of extension.gameModes ?? []) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(mode.id ?? '')) problems.push(`game mode "${mode.id}" is not lower case letters, digits and hyphens`);
    if (!mode.title?.de?.trim() || !mode.title?.en?.trim()) problems.push(`game mode ${mode.id} needs a title in both languages`);
    if (!mode.hint?.de?.trim() || !mode.hint?.en?.trim()) problems.push(`game mode ${mode.id} needs a hint in both languages`);
    if (!isGameMode(mode.family)) problems.push(`game mode ${mode.id}: family is classic, solar or horizon`);
    if (mode.art !== undefined && !isGameMode(mode.art)) problems.push(`game mode ${mode.id}: art is classic, solar or horizon`);
    if (mode.online !== undefined && mode.online !== 'only') problems.push(`game mode ${mode.id}: online is 'only' or left out`);
    if (mode.hideRules !== undefined && (!Array.isArray(mode.hideRules) || mode.hideRules.some((key) => typeof key !== 'string'))) problems.push(`game mode ${mode.id}: hideRules is a list of rule names`);
    if (mode.hidePresets !== undefined && typeof mode.hidePresets !== 'boolean') problems.push(`game mode ${mode.id}: hidePresets is true or false`);
    if (typeof mode.create !== 'function') problems.push(`game mode ${mode.id} needs create(settings, options) that returns a match`);
  }
  const ownModes = new Set((extension.gameModes ?? []).map((mode) => `${extension.id}:${mode.id}`));
  for (const bonus of extension.bonuses ?? []) {
    for (const problem of bonusProblems({ ...bonus, id: `${extension.id}:${bonus.id}` })) problems.push(`bonus ${bonus.id}: ${problem}`);
  }
  for (const look of extension.looks ?? []) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(look.id ?? '')) problems.push(`look "${look.id}" is not lower case letters, digits and hyphens`);
    if (!look.title?.de?.trim() || !look.title?.en?.trim()) problems.push(`look ${look.id} needs a title in both languages`);
    if (!look.painter || typeof look.painter !== 'object') problems.push(`look ${look.id} needs a painter`);
  }
  for (const rule of extension.rules ?? []) {
    const { id, mechanic: _mechanic, acts: _acts, objects: _objects, group, ...definition } = rule;
    for (const problem of extraRuleProblems({ ...definition, id: `${extension.id}:${id}`, group: group ?? 'twists' })) problems.push(`rule ${id}: ${problem}`);
    // A mode named with this extension's id has to be one of its own: a typo would list the rule nowhere.
    for (const mode of Array.isArray(definition.modes) ? definition.modes : []) {
      if (typeof mode === 'string' && mode.startsWith(`${extension.id}:`) && !ownModes.has(mode)) problems.push(`rule ${id}: "${mode}" is not a game mode of this extension`);
    }
  }
  for (const [name, spec] of Object.entries(extension.sounds ?? {})) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) problems.push(`sound "${name}" is not lower case letters, digits and hyphens`);
    for (const problem of soundProblems(spec)) problems.push(`sound ${name}: ${problem}`);
  }
  problems.push(...helpPageProblems(extension.helpPages, { powerUps: (extension.powerUps ?? []).map((p) => p.id), anomalies: (extension.anomalies ?? []).map((a) => a.id) }));
  problems.push(...cosmeticProblems(extension));
  problems.push(...worldProblems(extension));
  problems.push(...objectKindProblems(extension));
  for (const level of extension.cpuLevels ?? []) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(level.id ?? '')) problems.push(`CPU level "${level.id}" is not lower case letters, digits and hyphens`);
    if (!level.name?.de?.trim() || !level.name?.en?.trim()) problems.push(`CPU level ${level.id} needs a name in both languages`);
    if (!level.hint?.de?.trim() || !level.hint?.en?.trim()) problems.push(`CPU level ${level.id} needs a hint in both languages`);
    if (level.base !== undefined && !['easy', 'medium', 'hard'].includes(level.base)) problems.push(`CPU level ${level.id}: base is easy, medium or hard`);
    for (const problem of cpuPlanProblems(level.plan)) problems.push(`CPU level ${level.id}: ${problem}`);
    for (const hook of ['chooseTarget', 'scoreShot'] as const) if (level[hook] !== undefined && typeof level[hook] !== 'function') problems.push(`CPU level ${level.id}: ${hook} is not a function`);
    for (const [kind, lines] of Object.entries(level.banter ?? {})) {
      if (!['nearMiss', 'kill', 'died', 'ownGoal'].includes(kind)) problems.push(`CPU level ${level.id}: banter "${kind}" is not nearMiss, kill, died or ownGoal`);
      else if (!Array.isArray(lines) || lines.some((line) => !line?.de?.trim() || !line?.en?.trim())) problems.push(`CPU level ${level.id}: every banter line needs both languages`);
    }
  }
  for (const pack of extension.languages ?? []) {
    // A language whose id is taken is for `registerLanguage` to say (it knows the order); the rest is known now.
    for (const problem of checkLanguage(pack).problems) if (!problem.endsWith('is taken by another pack')) problems.push(problem);
  }
  if (extension.settingsRows !== undefined && !Array.isArray(extension.settingsRows)) problems.push('settingsRows is not a list');
  const does = extension.settingsRows?.length || extension.languages?.length || extension.cpuLevels?.length || extension.planetStyles?.length || extension.sunKinds?.length || extension.avatars?.length || extension.badges?.length || extension.emblems?.length || extension.roomSymbols?.length || extension.roomColors?.length || extension.rules?.length || extension.anomalies?.length || extension.bonuses?.length || extension.looks?.length || extension.observe || extension.page || extension.section || extension.mode || extension.gameModes?.length || extension.powerUps?.length || extension.mechanics?.length || extension.fieldLayers?.length || extension.worldObjects?.length || extension.palettes || extension.ships?.length || extension.helpPages?.length || extension.start;
  if (!does) problems.push('does nothing: it needs observe, page, section, mode, gameModes, languages, powerUps, planetStyles, sunKinds, anomalies, cpuLevels, bonuses, rules, mechanics, fieldLayers, worldObjects, palettes, ships, looks, settingsRows, avatars, badges, emblems, roomSymbols, roomColors, helpPages or start');
  return problems;
}

/** The extensions a page address asks for by name. */
export function extensionsAsked(search: string): ReadonlySet<string> {
  const asked = new URLSearchParams(search).get(EXTENSION_PARAM)?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
  return new Set(asked);
}

/** Says whether an extension is on. A build that embeds the game may replace this with `setEnabledRule`. */
export type EnabledRule = (extension: Extension, asked: ReadonlySet<string>) => boolean;

const ON_UNLESS_OPT_IN: EnabledRule = (extension, asked) => !extension.optIn || asked.has(extension.id);

let rule: EnabledRule = ON_UNLESS_OPT_IN;

export function setEnabledRule(next: EnabledRule): void {
  rule = next;
}

export function resetEnabledRule(): void {
  rule = ON_UNLESS_OPT_IN;
}

/**
 * The extensions that are on, in the order given. A broken one (see `problemsWith`) or a second one with an id already
 * taken is left out and named on the console, so one bad file cannot stop the game.
 */
export function enabledExtensions(all: readonly Extension[], search = ''): Extension[] {
  const asked = extensionsAsked(search);
  const seen = new Set<string>();
  const on: Extension[] = [];
  for (const extension of all) {
    const problems = problemsWith(extension);
    if (seen.has(extension.id)) problems.push(`id "${extension.id}" is taken by another extension`);
    if (problems.length) {
      console.error(`Extension ${extension.id ?? '?'} left out: ${problems.join('; ')}`);
      continue;
    }
    seen.add(extension.id);
    // What an extension `requires` is unlocked by the platform's entitlements, whatever the enabled rule says.
    if (extension.requires && !platform().entitlements.isUnlocked(extension.requires)) continue;
    if (rule(extension, asked)) on.push(extension);
  }
  return on;
}
