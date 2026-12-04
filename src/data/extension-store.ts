/**
 * What an extension remembers between visits: one blob of JSON per extension, under a key of its own, with a version.
 * An extension never touches another's key or the game's. A stored value that is of an older version goes through
 * `migrate`; one that is broken, or that `check` turns down, is replaced by the fallback.
 */

import { platform } from '../platform/ports';

export interface ExtensionStoreOptions<T> {
  /** The version of the shape of what is stored. Raise it when the shape changes, and say how to carry the old one over in `migrate`. */
  version: number;
  /** What a visitor with nothing stored (or nothing usable) gets. A fresh value each time: it is never shared. */
  fallback: () => T;
  /** Whether a stored value has the shape this version expects. */
  check: (value: unknown) => value is T;
  /** Brings what an earlier version stored up to date; return anything `check` can judge. */
  migrate?: (value: unknown, from: number) => unknown;
}

export interface ExtensionStore<T> {
  read(): T;
  /** False when it was not kept (storage blocked or full, or the value too big): it stays for this visit. */
  write(value: T): boolean;
  clear(): void;
}

/** About 200 KB of text: more than any extension needs, and well under what a browser allows one site. */
export const EXTENSION_STORE_LIMIT = 200_000;

const PREFIX = 'slingshot.ext.';

export const extensionStoreKey = (id: string): string => `${PREFIX}${id}`;

/** For one extension, by its id. Without storage it keeps the value in memory, so what was written is read back this visit. */
export function extensionStore<T>(id: string, options: ExtensionStoreOptions<T>): ExtensionStore<T> {
  const key = extensionStoreKey(id);
  let memory: { value: T } | null = null;

  const fromStorage = (): T | null => {
    try {
      const raw = platform().storage.getItem(key);
      if (!raw) return null;
      const stored: unknown = JSON.parse(raw);
      if (!stored || typeof stored !== 'object') return null;
      const { v, data } = stored as { v?: unknown; data?: unknown };
      if (typeof v !== 'number' || v > options.version) return null;
      const value = v === options.version ? data : options.migrate?.(data, v);
      return options.check(value) ? value : null;
    } catch {
      return null;
    }
  };

  return {
    read() {
      if (memory) return memory.value;
      return fromStorage() ?? options.fallback();
    },
    write(value) {
      memory = { value };
      let text: string;
      try {
        text = JSON.stringify({ v: options.version, data: value });
      } catch {
        return false;
      }
      if (text.length > EXTENSION_STORE_LIMIT) return false;
      try {
        platform().storage.setItem(key, text);
        memory = null;
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      memory = null;
      try {
        platform().storage.removeItem(key);
      } catch {
        // Nothing to remove, or no way to: the next read is the fallback either way.
      }
    },
  };
}
