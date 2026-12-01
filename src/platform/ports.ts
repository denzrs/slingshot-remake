/**
 * What the game needs from the machine it runs on, as a few small ports. The web build uses the browser's own
 * (`WEB_PLATFORM`); a host application replaces the ports it does differently with `setPlatform` before the game
 * starts, and the game reads them through `platform()` instead of reaching for `localStorage` and the like itself.
 * See `docs/platform-seam.md` for the ports there are, the ones still to come and what a shell has to answer.
 */

/**
 * Text kept under a key, the shape of the browser's `Storage`: reads are synchronous (a shell reads its file or keychain
 * into memory when it starts), a write may be saved later. Any call may throw (blocked, full, no such storage): callers
 * treat that as "nothing kept" and carry on. Keys are the game's own and values are text, JSON mostly.
 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Forgets everything the game kept here ("delete my data"). */
  clear(): void;
}

/**
 * Says which features of the game this device may use. A feature is a short name the game or an extension chooses
 * (`Extension.requires`); who unlocks it is the platform's business: the web build reads its build configuration, a shell asks
 * its own source. The game never learns how or why.
 */
export interface Entitlements {
  isUnlocked(feature: string): boolean;
  /** Calls back after the answer for some feature may have changed; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
}

/**
 * Where the game's sound is made. `platform/audio.ts` asks for its one context here, when the first sound is played after a
 * gesture; a shell that wants native output hands back an object that does what an `AudioContext` does for the game (gain
 * nodes, buffers, oscillators). The sound registry (`sound-registry.ts`) plays through `Sound`, which owns that context, so an
 * extension's sounds come out of the same output.
 */
export interface AudioOutput {
  createContext(): AudioContext;
}

/** When the app is sent away and brought back: a tab hidden and shown, a native app suspended and resumed. Each returns the unsubscribe. */
export interface Lifecycle {
  onSuspend(listener: () => void): () => void;
  onResume(listener: () => void): () => void;
}

/** Putting a text where the player can paste it. Rejects when it could not (blocked, no permission): the caller says so. */
export interface Sharing {
  copy(text: string): Promise<void>;
}

/** Showing a page of the web: a tab of its own in a browser, the system browser in a shell. */
export interface Links {
  open(url: string): void;
}

/** The whole screen for the game, where the host has the notion; a shell that is fullscreen already answers `true` and does nothing on `toggle`. */
export interface Fullscreen {
  toggle(): void;
  isActive(): boolean;
}

export interface Platform {
  /** What lasts between visits. */
  storage: KeyValueStorage;
  /** What lasts only as long as this tab or window (the browser's `sessionStorage`). A shell with one window may answer with `storage`'s twin held in memory. */
  tabStorage: KeyValueStorage;
  entitlements: Entitlements;
  audio: AudioOutput;
  lifecycle: Lifecycle;
  sharing: Sharing;
  links: Links;
  fullscreen: Fullscreen;
}

/** A storage that keeps everything in memory: a shell's stand-in until its own is ready, and what tests use. */
export function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, String(value)),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
}

/**
 * The browser's storage, looked up at each call, never kept: a blocked or missing `localStorage` then fails inside the
 * caller's own `try`, as it always did, and a page that gets storage later (or a test that stubs it) is read as it is.
 */
function browserStorage(which: 'localStorage' | 'sessionStorage'): KeyValueStorage {
  const area = (): Storage => globalThis[which];
  return {
    getItem: (key) => area().getItem(key),
    setItem: (key, value) => area().setItem(key, value),
    removeItem: (key) => area().removeItem(key),
    clear: () => area().clear(),
  };
}

/**
 * The features a build unlocks, from `VITE_UNLOCKED_FEATURES`: names separated by commas, or `*` for all. A build that
 * names none unlocks none, so a feature that asks for one stays off in it.
 */
export function featuresFromConfig(config: string | undefined): (feature: string) => boolean {
  const names = new Set((config ?? '').split(',').map((name) => name.trim()).filter(Boolean));
  return (feature) => names.has('*') || names.has(feature);
}

const webEntitlements = (): Entitlements => {
  const unlocked = featuresFromConfig(import.meta.env.VITE_UNLOCKED_FEATURES);
  return { isUnlocked: unlocked, onChange: () => () => {} };
};

/** Each of these looks the browser up at the call, never at load: a test that stubs `document` or `navigator` is read as it is. */
const webLifecycle: Lifecycle = {
  onSuspend: (listener) => {
    const hear = (): void => {
      if (document.visibilityState === 'hidden') listener();
    };
    document.addEventListener('visibilitychange', hear);
    return () => document.removeEventListener('visibilitychange', hear);
  },
  onResume: (listener) => {
    const hear = (): void => {
      if (document.visibilityState === 'visible') listener();
    };
    document.addEventListener('visibilitychange', hear);
    return () => document.removeEventListener('visibilitychange', hear);
  },
};

/** The web build's ports: the browser's storage, audio, page visibility, clipboard, windows and fullscreen, and the features its build configuration unlocks. */
export const WEB_PLATFORM: Platform = {
  storage: browserStorage('localStorage'),
  tabStorage: browserStorage('sessionStorage'),
  entitlements: webEntitlements(),
  audio: { createContext: () => new AudioContext() },
  lifecycle: webLifecycle,
  sharing: { copy: (text) => navigator.clipboard.writeText(text) },
  links: { open: (url) => void window.open(url, '_blank', 'noopener') },
  fullscreen: {
    toggle: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.().catch(() => {});
    },
    isActive: () => !!document.fullscreenElement,
  },
};

let current: Platform = WEB_PLATFORM;

/** The ports in force. Read it where it is used, not once at load, so a shell's override (made before the game starts) is seen. */
export function platform(): Platform {
  return current;
}

/**
 * For a shell (and tests): replaces the ports it names, keeps the web build's for the rest. Call it once, before the game
 * starts. Each call starts again from the web build's ports, so two calls do not add up.
 */
export function setPlatform(override: Partial<Platform>): void {
  current = { ...WEB_PLATFORM, ...override };
}

export function resetPlatform(): void {
  current = WEB_PLATFORM;
}
