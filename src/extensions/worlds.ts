import { registerPlanetStyle } from '../render/planet-style-art';
import { registerSunKind } from '../render/sun-kinds';
import type { Extension } from './types';

const LOCAL = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** What is wrong with the planet styles and sun kinds an extension brings, as a sentence each; empty when they are fine. */
export function worldProblems(extension: Extension): string[] {
  const problems: string[] = [];
  for (const [what, list] of [['planet style', extension.planetStyles], ['sun kind', extension.sunKinds]] as const) {
    const seen = new Set<string>();
    for (const item of list ?? []) {
      if (!LOCAL.test(item.id ?? '')) problems.push(`${what} "${item.id}" is not lower case letters, digits and hyphens`);
      if (seen.has(item.id)) problems.push(`${what} ${item.id} is listed twice`);
      seen.add(item.id);
      if (!item.name?.de?.trim() || !item.name?.en?.trim()) problems.push(`${what} ${item.id} needs a name in both languages`);
      if (!item.hint?.de?.trim() || !item.hint?.en?.trim()) problems.push(`${what} ${item.id} needs a hint in both languages`);
    }
  }
  return problems;
}

/**
 * Adds the planet styles and sun kinds of an extension, named `<extension id>:<id>`. One that cannot be added is named on the console and
 * left out. They only change a world when a match asks for them (`MatchOptions.worldStyles`), so adding them changes nothing by itself.
 */
export function registerExtensionWorlds(extension: Extension): void {
  for (const { id, weight, ...rest } of extension.planetStyles ?? []) {
    const problems = registerPlanetStyle({ ...rest, id: `${extension.id}:${id}`, weight: weight ?? 0 });
    if (problems.length) console.error(`Extension ${extension.id}: the planet style ${id} was left out. ${problems.join('; ')}.`);
  }
  for (const { id, ...rest } of extension.sunKinds ?? []) {
    const problems = registerSunKind({ ...rest, id: `${extension.id}:${id}` });
    if (problems.length) console.error(`Extension ${extension.id}: the sun kind ${id} was left out. ${problems.join('; ')}.`);
  }
}
