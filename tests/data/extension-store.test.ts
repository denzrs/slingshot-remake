import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTENSION_STORE_LIMIT, extensionStore, extensionStoreKey } from '../../src/data/extension-store';

/** A browser's storage in memory, so that what one test writes can be read back and looked at. */
function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  vi.stubGlobal('localStorage', storage);
  return items;
}

afterEach(() => vi.unstubAllGlobals());

interface Progress { stars: Record<string, number> }
const isProgress = (value: unknown): value is Progress => !!value && typeof value === 'object' && typeof (value as Progress).stars === 'object';
const progress = (version = 1, extra: Partial<Parameters<typeof extensionStore<Progress>>[1]> = {}) =>
  extensionStore<Progress>('career', { version, fallback: () => ({ stars: {} }), check: isProgress, ...extra });

describe('an extension\'s store', () => {
  it('gives the fallback when nothing is stored, a fresh one each time', () => {
    fakeStorage();
    const store = progress();
    expect(store.read()).toEqual({ stars: {} });
    expect(store.read()).not.toBe(store.read());
  });

  it('keeps what was written, under a key of the extension\'s own', () => {
    const items = fakeStorage();
    expect(progress().write({ stars: { a: 3 } })).toBe(true);
    expect([...items.keys()]).toEqual([extensionStoreKey('career')]);
    expect(progress().read()).toEqual({ stars: { a: 3 } });
  });

  it('keeps two extensions apart', () => {
    fakeStorage();
    progress().write({ stars: { a: 1 } });
    const other = extensionStore<Progress>('editor', { version: 1, fallback: () => ({ stars: {} }), check: isProgress });
    expect(other.read()).toEqual({ stars: {} });
  });

  it('takes an older version through migrate, and drops a newer one it cannot know', () => {
    fakeStorage({ [extensionStoreKey('career')]: JSON.stringify({ v: 1, data: { stars: { a: 2 } } }) });
    const migrated = progress(2, { migrate: (data) => ({ stars: { ...(data as Progress).stars, b: 0 } }) });
    expect(migrated.read()).toEqual({ stars: { a: 2, b: 0 } });
    fakeStorage({ [extensionStoreKey('career')]: JSON.stringify({ v: 5, data: { stars: { a: 2 } } }) });
    expect(progress(2).read()).toEqual({ stars: {} });
  });

  it('falls back on what is broken or of the wrong shape', () => {
    for (const raw of ['not json', 'null', JSON.stringify({ v: 1, data: 7 }), JSON.stringify({ data: { stars: {} } })]) {
      fakeStorage({ [extensionStoreKey('career')]: raw });
      expect(progress().read()).toEqual({ stars: {} });
    }
  });

  it('is not kept when it is too big, and says so', () => {
    const items = fakeStorage();
    const store = progress();
    expect(store.write({ stars: { big: 'x'.repeat(EXTENSION_STORE_LIMIT) as unknown as number } })).toBe(false);
    expect(items.size).toBe(0);
  });

  it('keeps the value for this visit when storage refuses it', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {},
    });
    const store = progress();
    expect(store.write({ stars: { a: 1 } })).toBe(false);
    expect(store.read()).toEqual({ stars: { a: 1 } });
  });

  it('forgets on clear', () => {
    fakeStorage();
    const store = progress();
    store.write({ stars: { a: 1 } });
    store.clear();
    expect(store.read()).toEqual({ stars: {} });
  });
});
