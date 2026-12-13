/**
 * What every cosmetic an extension adds has in common (avatars, emblems, a room's symbol and colour): a name of the form
 * `extension:name`, a name in both languages, and how it falls back when a client does not have the extension.
 *
 * The fallback is the client's, not the relay's. The relay passes an extension's name on to everybody at the table as it got it
 * (it only checks it against the operator's list), and a client that does not know the name draws a built-in one in its place,
 * chosen by a hash of the name (`placeholderFor`): the same on every client and on every visit, and never a crash. See
 * `docs/multiplayer.md`.
 */

/** The name an extension gives a cosmetic: `extension:name`, lower case, digits and hyphens on both sides of the colon. */
export type ExtensionName = `${string}:${string}`;

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/** Whether a value is well formed as an extension's name (it says nothing about whether anyone has registered it). */
export function isExtensionName(value: unknown): value is ExtensionName {
  return typeof value === 'string' && value.length <= 64 && NAME.test(value);
}

import type { LocalizedText } from '../platform/i18n';

/** A name in German and English, and in any other language by its code. */
export type CosmeticText = LocalizedText;

/** FNV-1a: small, fast and the same everywhere. */
export function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The built-in choice that stands in for a name this client does not have: always the same one for the same name. */
export function placeholderFor<T>(options: readonly T[], name: string): T {
  return options[hashOf(name) % options.length];
}

/** The most an extension build can register of one kind: they travel in the address of the connection. */
export const MAX_REGISTERED = 32;

/** What shapes a drawn cosmetic may have: SVG path data on a 24 × 24 grid, cut-outs as holes (even-odd). */
export function pathProblems(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length === 0) return ['it needs paths (SVG path data on a 24 × 24 grid)'];
  if (paths.length > 16) return ['it has more than 16 paths'];
  let total = 0;
  for (const path of paths) {
    if (typeof path !== 'string' || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/.test(path) || !/^\s*[Mm]/.test(path)) return ['a path is not SVG path data (it starts with M and holds only path commands and numbers)'];
    total += path.length;
  }
  return total > 4000 ? ['its paths are longer than 4000 characters'] : [];
}

export interface Cosmetic {
  id: ExtensionName;
  name: CosmeticText;
  /**
   * Whether the client offers it right now: in a picker and in what it announces and sends. Asked each time a list is built, so a change
   * takes effect without a restart; no `available` means always. It never affects drawing (`has`, `get`). Must be synchronous and not throw.
   */
  available?: () => boolean;
}

/** The names registered for one kind of cosmetic, in the order they were added. */
export class CosmeticRegistry<D extends Cosmetic> {
  private readonly items = new Map<string, D>();
  /** The names whose `available` threw, so that a throw is logged once and not on every list. */
  private readonly threw = new Set<string>();

  constructor(private readonly check: (definition: D) => string[] = () => []) {}

  /** Adds one. What is wrong with it when it was left out (its name is not well formed or taken, it is not well formed, the kind is full); empty when it was added. */
  register(definition: D): string[] {
    const problems = this.problems(definition);
    if (problems.length === 0) this.items.set(definition.id, definition);
    return problems;
  }

  problems(definition: D): string[] {
    const problems: string[] = [];
    if (!isExtensionName(definition.id)) problems.push(`"${definition.id}" is not extension:name in lower case, digits and hyphens`);
    else if (this.items.has(definition.id)) problems.push(`"${definition.id}" is taken`);
    if (!definition.name?.de?.trim() || !definition.name?.en?.trim()) problems.push('it needs a name in both languages');
    if (definition.available !== undefined && typeof definition.available !== 'function') problems.push('available must be a function');
    if (this.items.size >= MAX_REGISTERED) problems.push(`there are already ${MAX_REGISTERED}`);
    return [...problems, ...this.check(definition)];
  }

  get(name: unknown): D | undefined {
    return typeof name === 'string' ? this.items.get(name) : undefined;
  }

  has(name: unknown): boolean {
    return this.get(name) !== undefined;
  }

  all(): D[] {
    return [...this.items.values()];
  }

  /** Whether a name is registered and offered right now (`available`); for what the client sends. `has` is for drawing and ignores `available`. */
  owns(name: unknown): boolean {
    const definition = this.get(name);
    return definition !== undefined && this.offered(definition);
  }

  /** The names this client offers right now, in the order they were added: what it announces and what its pickers list. A name whose `available` says no is left out. */
  ids(): ExtensionName[] {
    return this.all().filter((definition) => this.offered(definition)).map((definition) => definition.id) as ExtensionName[];
  }

  /** A throw in `available` counts as false and is named on the console once. */
  private offered(definition: D): boolean {
    if (!definition.available) return true;
    try {
      return Boolean(definition.available());
    } catch (error) {
      if (!this.threw.has(definition.id)) {
        this.threw.add(definition.id);
        console.error(`The cosmetic ${definition.id}: available threw, so it is not offered.`, error);
      }
      return false;
    }
  }

  /** For tests. */
  clear(): void {
    this.items.clear();
    this.threw.clear();
  }
}
