import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage, platform, resetPlatform, setPlatform, type Entitlements } from '../../src/platform/ports';
import { featuresFromConfig, WEB_PLATFORM } from '../../src/platform/web-adapter';
import { loadSettings, saveSettings, SETTINGS_KEY, hasSavedSettings } from '../../src/data/settings-store';
import { finishOnboarding, needsOnboarding, ONBOARDING_KEY } from '../../src/data/onboarding';
import { onlineAllowed, setOnline, ONLINE_KEY } from '../../src/data/online';
import { browserId } from '../../src/data/browserId';
import { keepTournamentTokenInTab, loadTournamentToken, saveTournamentToken } from '../../src/data/tournamentToken';
import { extensionStore, extensionStoreKey } from '../../src/data/extension-store';
import { enabledExtensions } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';

afterEach(() => {
  resetPlatform();
  vi.unstubAllGlobals();
});

const both = (text: string) => ({ de: text, en: text });
const observer = (id: string, extra: Partial<Extension> = {}): Extension => ({ id, title: both(id), description: both(id), observe: () => {}, ...extra });

/** What a host answers with: its own storage, and a source of features it asks. */
function fakeEntitlements(unlocked: string[]): Entitlements & { unlock(feature: string): void } {
  const listeners = new Set<() => void>();
  return {
    isUnlocked: (feature) => unlocked.includes(feature),
    onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    unlock(feature) {
      unlocked.push(feature);
      listeners.forEach((listener) => listener());
    },
  };
}

describe('the web build', () => {
  it('is the platform until a host replaces a port', () => {
    expect(platform()).toBe(WEB_PLATFORM);
  });

  it('reads the browser\'s storage at each call, so a stub (or a storage that comes later) is seen', () => {
    const values: Record<string, string> = {};
    vi.stubGlobal('localStorage', { getItem: (key: string) => values[key] ?? null, setItem: (key: string, value: string) => { values[key] = value; }, removeItem: (key: string) => { delete values[key]; }, clear: () => {} });
    platform().storage.setItem('a', '1');
    expect(values).toEqual({ a: '1' });
    expect(platform().storage.getItem('a')).toBe('1');
    platform().storage.removeItem('a');
    expect(platform().storage.getItem('a')).toBeNull();
  });

  it('keeps tab storage apart from the browser\'s', () => {
    const local = memoryStorage();
    const session = memoryStorage();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    platform().tabStorage.setItem('k', 'tab');
    expect(session.getItem('k')).toBe('tab');
    expect(local.getItem('k')).toBeNull();
  });

  it('fails inside the caller when storage is missing, as the bare global did', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => platform().storage.getItem('a')).toThrow();
    expect(needsOnboarding()).toBe(true);
  });

  it('has no pass for any relay', () => {
    expect(platform().relayPass.current('wss://relay.example')).toBeNull();
  });

  it('unlocks the features its build names, none when it names none', () => {
    expect(featuresFromConfig(undefined)('extras')).toBe(false);
    expect(featuresFromConfig('')('extras')).toBe(false);
    expect(featuresFromConfig(' a, b ')('b')).toBe(true);
    expect(featuresFromConfig('a,b')('c')).toBe(false);
    expect(featuresFromConfig('*')('anything')).toBe(true);
  });
});

describe('a host that overrides storage', () => {
  it('has settings, the introduction and the online choice kept in its storage', () => {
    const host = memoryStorage();
    setPlatform({ storage: host });
    expect(hasSavedSettings()).toBe(false);
    saveSettings({ ...loadSettings(), colorblind: true });
    expect(hasSavedSettings()).toBe(true);
    expect(host.getItem(SETTINGS_KEY)).not.toBeNull();
    expect(loadSettings().colorblind).toBe(true);

    expect(needsOnboarding()).toBe(true);
    finishOnboarding();
    expect(host.getItem(ONBOARDING_KEY)).toBe('done');
    expect(needsOnboarding()).toBe(false);

    setOnline(true);
    expect(host.getItem(ONLINE_KEY)).toBe('on');
    expect(onlineAllowed()).toBe(true);
  });

  it('keeps nothing in the browser\'s storage', () => {
    const browser = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
    vi.stubGlobal('localStorage', browser);
    setPlatform({ storage: memoryStorage() });
    saveSettings(loadSettings());
    finishOnboarding();
    browserId();
    extensionStore('probe', { version: 1, fallback: () => ({ n: 0 }), check: (v): v is { n: number } => !!v }).write({ n: 1 });
    expect(browser.getItem).not.toHaveBeenCalled();
    expect(browser.setItem).not.toHaveBeenCalled();
  });

  it('keeps the browser id there, the same one on the next read', () => {
    const host = memoryStorage();
    setPlatform({ storage: host });
    const id = browserId();
    expect(host.getItem('slingshot.browser.v1')).toBe(id);
    expect(browserId()).toBe(id);
  });

  it('keeps an extension\'s store there, and "delete my data" clears it', () => {
    const host = memoryStorage();
    setPlatform({ storage: host });
    const store = extensionStore('probe', { version: 1, fallback: () => ({ n: 0 }), check: (v): v is { n: number } => typeof (v as { n?: unknown })?.n === 'number' });
    expect(store.write({ n: 7 })).toBe(true);
    expect(host.getItem(extensionStoreKey('probe'))).toContain('"n":7');
    expect(store.read()).toEqual({ n: 7 });
    platform().storage.clear();
    expect(store.read()).toEqual({ n: 0 });
  });

  it('keeps the tournament token in tab storage when the tab is somebody else', () => {
    const host = memoryStorage();
    const tab = memoryStorage();
    setPlatform({ storage: host, tabStorage: tab });
    const token = { token: 'secret', server: 'wss://relay.example', at: Date.now() };
    saveTournamentToken(token);
    expect(host.getItem('slingshot.tournament.v1')).not.toBeNull();
    host.clear();
    keepTournamentTokenInTab();
    saveTournamentToken(token);
    expect(tab.getItem('slingshot.tournament.v1')).not.toBeNull();
    expect(host.getItem('slingshot.tournament.v1')).toBeNull();
    expect(loadTournamentToken()?.token).toBe('secret');
    // Back to the browser's for the other tests in this file.
    setPlatform({});
  });

  it('is left alone by a second setPlatform: each call starts from the web build', () => {
    const host = memoryStorage();
    setPlatform({ storage: host });
    setPlatform({ entitlements: fakeEntitlements([]) });
    expect(platform().storage).toBe(WEB_PLATFORM.storage);
  });
});

describe('what an extension requires', () => {
  it('stays off while the feature is locked and comes on when the host unlocks it', () => {
    const host = fakeEntitlements([]);
    setPlatform({ entitlements: host });
    const list = [observer('plain'), observer('extras', { requires: 'extras' })];
    expect(enabledExtensions(list).map((e) => e.id)).toEqual(['plain']);
    const changed = vi.fn();
    platform().entitlements.onChange(changed);
    host.unlock('extras');
    expect(changed).toHaveBeenCalledOnce();
    expect(enabledExtensions(list).map((e) => e.id)).toEqual(['plain', 'extras']);
  });

  it('is asked on top of the enabled rule, not instead of it', () => {
    setPlatform({ entitlements: fakeEntitlements(['extras']) });
    expect(enabledExtensions([observer('extras', { requires: 'extras', optIn: true })]).map((e) => e.id)).toEqual([]);
    expect(enabledExtensions([observer('extras', { requires: 'extras', optIn: true })], '?ext=extras').map((e) => e.id)).toEqual(['extras']);
  });

  it('is locked in a web build that names no features', () => {
    expect(enabledExtensions([observer('extras', { requires: 'extras' })])).toEqual([]);
  });
});

describe('the ports a host answers besides storage', () => {
  it('has the web build answer each from the browser, looked up at the call', async () => {
    const copied: string[] = [];
    const opened: unknown[][] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => void copied.push(text) } });
    vi.stubGlobal('window', { open: (...args: unknown[]) => void opened.push(args) });
    await platform().sharing.copy('abc');
    platform().links.open('https://example.org/privacy');
    expect(copied).toEqual(['abc']);
    expect(opened).toEqual([['https://example.org/privacy', '_blank', 'noopener']]);
    const fullscreen = { fullscreenElement: null as unknown, exitFullscreen: vi.fn(), documentElement: { requestFullscreen: vi.fn(async () => {}) } };
    vi.stubGlobal('document', fullscreen);
    expect(platform().fullscreen.isActive()).toBe(false);
    platform().fullscreen.toggle();
    expect(fullscreen.documentElement.requestFullscreen).toHaveBeenCalled();
    fullscreen.fullscreenElement = {};
    expect(platform().fullscreen.isActive()).toBe(true);
    platform().fullscreen.toggle();
    expect(fullscreen.exitFullscreen).toHaveBeenCalled();
  });

  it('tells suspend and resume from the page being hidden and shown', () => {
    const heard: (() => void)[] = [];
    const page = { visibilityState: 'visible', addEventListener: (_: string, l: () => void) => void heard.push(l), removeEventListener: vi.fn() };
    vi.stubGlobal('document', page);
    const events: string[] = [];
    const stopSuspend = platform().lifecycle.onSuspend(() => events.push('suspend'));
    platform().lifecycle.onResume(() => events.push('resume'));
    page.visibilityState = 'hidden';
    heard.forEach((l) => l());
    expect(events).toEqual(['suspend']);
    page.visibilityState = 'visible';
    heard.forEach((l) => l());
    expect(events).toEqual(['suspend', 'resume']);
    stopSuspend();
    expect(page.removeEventListener).toHaveBeenCalled();
  });

  it('lets a host hand the game its own: sound output, sharing, links, fullscreen and lifecycle', async () => {
    const shared: string[] = [];
    const opened: string[] = [];
    const context = { marker: 'native' } as unknown as AudioContext;
    let active = false;
    setPlatform({
      audio: { createContext: () => context },
      sharing: { copy: async (text) => void shared.push(text) },
      links: { open: (url) => void opened.push(url) },
      fullscreen: { toggle: () => void (active = !active), isActive: () => active },
    });
    expect(platform().audio.createContext()).toBe(context);
    await platform().sharing.copy('x');
    platform().links.open('https://example.org');
    platform().fullscreen.toggle();
    expect(shared).toEqual(['x']);
    expect(opened).toEqual(['https://example.org']);
    expect(platform().fullscreen.isActive()).toBe(true);
    // What it leaves out stays the web build's.
    expect(platform().lifecycle).toBe(WEB_PLATFORM.lifecycle);
  });

  it('creates the game\'s audio context through the port, and plays nothing when the host has none', async () => {
    const { Sound } = await import('../../src/platform/audio');
    const created = vi.fn(() => { throw new Error('no audio'); });
    setPlatform({ audio: { createContext: created } });
    const sound = new Sound();
    sound.unlock();
    expect(created).toHaveBeenCalledTimes(1);
    expect(() => sound.fire(50)).not.toThrow();
  });
});

describe('a feature unlocked while the game runs', () => {
  it('turns its extensions on through the host, once, and leaves the others alone', async () => {
    const { ExtensionHost } = await import('../../src/extensions/host');
    const entitlements = fakeEntitlements([]);
    setPlatform({ entitlements });
    const free = observer('free');
    const paid = observer('paid', { requires: 'extras' });
    const all = [free, paid];
    const host = new ExtensionHost({ app: {} as never, extensions: enabledExtensions(all) });
    host.start();
    entitlements.onChange(() => host.add(enabledExtensions(all)));
    expect(host.has('free')).toBe(true);
    expect(host.has('paid')).toBe(false);
    entitlements.unlock('extras');
    expect(host.has('paid')).toBe(true);
    // Unlocking again adds nothing twice.
    const started = vi.fn();
    host.add([{ ...paid, start: started }]);
    expect(started).not.toHaveBeenCalled();
  });
});
