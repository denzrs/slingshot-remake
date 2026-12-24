/**
 * The web build's side of the ports in `ports.ts`: the browser's storage, audio, page visibility, clipboard, windows and
 * fullscreen, and the features its build configuration unlocks. A host application does not use this file: it answers the
 * ports itself (`setPlatform`).
 */
import type { Entitlements, KeyValueStorage, Lifecycle, Platform } from './ports';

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
  relayPass: { current: () => null, onChange: () => () => {} },
};
