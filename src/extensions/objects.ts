import { extraValue, type ExtraRuleValue } from '../data/extraRules';
import { registerObjectKind, registerObjectRule, type ObjectGenerator } from '../sim/objects';
import type { Extension } from './types';

/** What is wrong with the kinds of world object an extension brings, as a sentence each. */
export function objectKindProblems(extension: Extension): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const kind of extension.worldObjects ?? []) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(kind.id ?? '')) problems.push(`world object "${kind.id}" is not lower case letters, digits and hyphens`);
    if (seen.has(kind.id)) problems.push(`world object ${kind.id} is listed twice`);
    seen.add(kind.id);
    if (!kind.name?.de?.trim() || !kind.name?.en?.trim()) problems.push(`world object ${kind.id} needs a name in both languages`);
    for (const stage of ['problems', 'covers', 'force', 'drag', 'touch', 'end', 'draw'] as const) {
      if (kind[stage] !== undefined && typeof kind[stage] !== 'function') problems.push(`world object ${kind.id}: ${stage} is not a function`);
    }
    for (const [look, draw] of Object.entries(kind.drawIn ?? {})) if (typeof draw !== 'function') problems.push(`world object ${kind.id}: the drawing for the look ${look} is not a function`);
    if (!(kind.draw || Object.keys(kind.drawIn ?? {}).length)) problems.push(`world object ${kind.id} draws nothing: give it a draw`);
  }
  for (const rule of extension.rules ?? []) if (rule.objects !== undefined && typeof rule.objects !== 'function') problems.push(`rule ${rule.id}: objects is not a function`);
  return problems;
}

/** Puts the kinds of an extension into the world's registry (with its id in front of each name). Says on the console what was left out. */
export function registerExtensionObjects(extension: Extension): void {
  for (const kind of extension.worldObjects ?? []) {
    const id = `${extension.id}:${kind.id}`;
    if (!registerObjectKind({ ...kind, id, name: { de: kind.name.de ?? kind.name.en, en: kind.name.en } })) console.error(`Extension ${extension.id}: the world object ${kind.id} was left out: its name is not well formed or is taken.`);
  }
}

/**
 * Lets a rule of an extension lay objects: when the rule's value acts, its generators are asked for each world. Objects of a kind this
 * build does not have are left out when the world is made, so a rule that names a kind of another extension is harmless.
 */
export function registerRuleObjects(ruleId: string, make: (value: ExtraRuleValue) => ObjectGenerator | readonly ObjectGenerator[], acts: (value: ExtraRuleValue) => boolean): void {
  if (!registerObjectRule(ruleId, (extra) => {
    const value = extraValue(extra as Record<string, ExtraRuleValue> | undefined, ruleId);
    return value !== undefined && acts(value) ? make(value) : null;
  })) console.error(`The objects of the rule ${ruleId} were left out: its name is taken.`);
}
