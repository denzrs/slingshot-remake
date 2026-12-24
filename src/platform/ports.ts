/**
 * What the game needs from the machine it runs on, as a few small ports: the interfaces, and the one place that holds the
 * ports in force. The web build uses the browser's own (`WEB_PLATFORM`, in `web-adapter.ts`); a host application replaces
 * the ports it does differently with `setPlatform` before the game starts, and the game reads them through `platform()`
 * instead of reaching for `localStorage` and the like itself.
 * See `docs/platform-seam.md` for the ports there are, the ones still to come and what a host has to answer.
 */

import { WEB_PLATFORM } from './web-adapter';

/**
 * Text kept under a key, the shape of the browser's `Storage`: reads are synchronous (a host reads its file or keychain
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
 * (`Extension.requires`); who unlocks it is the platform's business: the web build reads its build configuration, a host asks
 * its own source. The game never learns how or why.
 */
export interface Entitlements {
  isUnlocked(feature: string): boolean;
  /** Calls back after the answer for some feature may have changed; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
}

/**
 * Where the game's sound is made. `platform/audio.ts` asks for its one context here, when the first sound is played after a
 * gesture; a host that makes its own output hands back an object that does what an `AudioContext` does for the game (gain
 * nodes, buffers, oscillators). The sound registry (`sound-registry.ts`) plays through `Sound`, which owns that context, so an
 * extension's sounds come out of the same output.
 */
export interface AudioOutput {
  createContext(): AudioContext;
}

/** When the app is sent away and brought back: a tab hidden and shown, an app suspended and resumed. Each returns the unsubscribe. */
export interface Lifecycle {
  onSuspend(listener: () => void): () => void;
  onResume(listener: () => void): () => void;
}

/** Putting a text where the player can paste it. Rejects when it could not (blocked, no permission): the caller says so. */
export interface Sharing {
  copy(text: string): Promise<void>;
}

/** Showing a page of the web: a tab of its own in a browser, the system browser in a host. */
export interface Links {
  open(url: string): void;
}

/** The whole screen for the game, where the host has the notion; a host that is fullscreen already answers `true` and does nothing on `toggle`. */
export interface Fullscreen {
  toggle(): void;
  isActive(): boolean;
}

/**
 * The pass this build shows a relay, to open rooms with more seats than the relay gives everybody (`docs/multiplayer.md`,
 * "Passes"): a short text the relay's operator signed. Where it comes from is the host's business; the game only hands it on.
 */
export interface RelayPass {
  /** The pass for the relay at this address, or null. Asked with the address so that a pass never goes to a relay it was not meant for. */
  current(relay: string): string | null;
  /** Calls back after `current` may answer differently; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
}

export interface Platform {
  /** What lasts between visits. */
  storage: KeyValueStorage;
  /** What lasts only as long as this tab or window (the browser's `sessionStorage`). A host with one window may answer with `storage`'s twin held in memory. */
  tabStorage: KeyValueStorage;
  entitlements: Entitlements;
  audio: AudioOutput;
  lifecycle: Lifecycle;
  sharing: Sharing;
  links: Links;
  fullscreen: Fullscreen;
  relayPass: RelayPass;
}

/** A storage that keeps everything in memory: a host's stand-in until its own is ready, and what tests use. */
export function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, String(value)),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
}

let current: Platform = WEB_PLATFORM;

/** The ports in force. Read it where it is used, not once at load, so a host's override (made before the game starts) is seen. */
export function platform(): Platform {
  return current;
}

/**
 * For a host (and tests): replaces the ports it names, keeps the web build's for the rest. Call it once, before the game
 * starts. Each call starts again from the web build's ports, so two calls do not add up.
 */
export function setPlatform(override: Partial<Platform>): void {
  current = { ...WEB_PLATFORM, ...override };
}

export function resetPlatform(): void {
  current = WEB_PLATFORM;
}
