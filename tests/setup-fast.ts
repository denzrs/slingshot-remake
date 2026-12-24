import { afterAll, vi } from 'vitest';
import { resetAvatars } from '../src/data/avatars';
import { resetBadges } from '../src/data/badges';
import { resetEmblems } from '../src/data/emblems';
import { resetRoomLooks } from '../src/data/roomLook';
import { resetEnabledRule } from '../src/extensions/registry';
import { languages, setLang, unregisterLanguage } from '../src/platform/i18n';
import { resetPlatform } from '../src/platform/ports';
import { DEFAULT_SEATS, setSeatLimit } from '../src/sim/config';
import { resetOnlineRoom } from '../src/ui/lobby/keep-room';
import { resetExtensionHelp } from '../src/ui/screens/extension-help';
import { resetFooterBranding } from '../src/ui/screens/footer-branding';
import { resetLegalPages } from '../src/ui/screens/legal-pages';
import { resetTitleFootPlace } from '../src/ui/screens/title-foot';
import { resetTickerPlace } from '../src/ui/screens/title-ticker';
import { resetUtilityPlace } from '../src/ui/screens/utilities';

const WATCHED_GLOBALS = [
  'document',
  'window',
  'localStorage',
  'navigator',
  'location',
  'Image',
  'Path2D',
  'HTMLElement',
  'SVGElement',
  'AudioContext',
  'webkitAudioContext',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'matchMedia',
  'devicePixelRatio',
] as const;

const saved = WATCHED_GLOBALS.map((key) => ({
  key,
  descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
}));

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const { key, descriptor } of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  for (const lang of languages()) {
    if (lang.id !== 'de' && lang.id !== 'en') unregisterLanguage(lang.id);
  }
  setLang('de');
  setSeatLimit(DEFAULT_SEATS);
  resetPlatform();
  resetEnabledRule();
  resetAvatars();
  resetBadges();
  resetEmblems();
  resetRoomLooks();
  resetOnlineRoom();
  resetExtensionHelp();
  resetFooterBranding();
  resetLegalPages();
  resetTitleFootPlace();
  resetTickerPlace();
  resetUtilityPlace();
});
