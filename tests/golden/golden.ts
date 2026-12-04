import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';

/**
 * Golden records: what the simulation did on the day they were recorded, kept in a file next to the test. A change to the
 * simulation that is meant to leave every flight as it was (a refactor, a new hook that nothing uses yet) must leave
 * these as they are; one that is meant to change a flight records the new ones with `UPDATE_GOLDEN=1 npx vitest run
 * tests/golden` and says why in the commit.
 */

const FILE = (name: string): string => join(__dirname, 'records', `${name}.json`);

/** A short, stable hash of a string (FNV-1a, 32 bit), written in hex. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** A number with the digits that matter and no more, so that a change in the last bits of a float is not a change of the flight. */
export const num = (value: number, digits = 3): string => (Object.is(value, -0) ? 0 : value).toFixed(digits);

export function checkGolden(name: string, actual: Record<string, string>): void {
  const file = FILE(name);
  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(actual, null, 1)}\n`);
    return;
  }
  expect(existsSync(file), `No golden record ${name}: record it with UPDATE_GOLDEN=1 npx vitest run tests/golden`).toBe(true);
  const recorded = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  const changed = Object.keys({ ...recorded, ...actual }).filter((key) => recorded[key] !== actual[key]);
  expect(changed.map((key) => `${key}: ${recorded[key] ?? '(none)'} -> ${actual[key] ?? '(none)'}`)).toEqual([]);
}
