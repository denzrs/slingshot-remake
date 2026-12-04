import { registerLook } from '../render/looks';
import type { Extension } from './types';

/** Adds the looks of an extension, named `<extension id>:<id>`; one that is not well formed or is taken is named on the console and left out. */
export function registerExtensionLooks(extension: Extension): void {
  for (const look of extension.looks ?? []) {
    const problems = registerLook({ ...look, id: `${extension.id}:${look.id}` });
    if (problems.length) console.error(`Extension ${extension.id}: the look ${look.id} was left out. ${problems.join('; ')}.`);
  }
}
