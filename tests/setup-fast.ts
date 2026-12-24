import { afterAll, vi } from 'vitest';
import { resetAvatars } from '../src/data/avatars';
import { resetBadges } from '../src/data/badges';
import { resetEmblems } from '../src/data/emblems';
import { registeredRuleIds, unregisterRule } from '../src/data/extraRules';
import { resetRoomLooks } from '../src/data/roomLook';
import { resetEnabledRule } from '../src/extensions/registry';
import { registeredBonuses, unregisterBonus } from '../src/game/bonuses';
import { unregisterGameMode } from '../src/game/extension-modes';
import { languages, setLang, unregisterLanguage } from '../src/platform/i18n';
import { resetPlatform } from '../src/platform/ports';
import { unregisterAnomalyLook } from '../src/render/anomaly-art';
import { fieldLayers, unregisterFieldLayer } from '../src/render/field-layers';
import { registeredPlanetStyleArts, unregisterPlanetStyleArt } from '../src/render/planet-style-art';
import { unregisterPowerUpLook } from '../src/render/powerup-art';
import { registeredSunKinds, unregisterSunKind } from '../src/render/sun-kinds';
import { registeredAnomalies, unregisterAnomaly } from '../src/sim/anomalies';
import { DEFAULT_SEATS, setSeatLimit } from '../src/sim/config';
import { registeredCpuLevels, unregisterCpuLevel } from '../src/sim/cpu-levels';
import { registeredGameModes } from '../src/sim/modes';
import { objectKindIds, unregisterObjectKind } from '../src/sim/objects';
import {
  registeredPlanetStyles,
  registeredSunKindIds,
  unregisterPlanetStyle,
  unregisterSunGeneration,
} from '../src/sim/planet-styles';
import { registeredPowerUps, unregisterPowerUp } from '../src/sim/powerups';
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
  for (const id of registeredGameModes()) unregisterGameMode(id);
  for (const id of registeredPowerUps()) {
    unregisterPowerUp(id);
    unregisterPowerUpLook(id);
  }
  for (const id of registeredAnomalies()) {
    unregisterAnomaly(id);
    unregisterAnomalyLook(id);
  }
  for (const id of registeredCpuLevels()) unregisterCpuLevel(id);
  for (const id of registeredBonuses()) unregisterBonus(id);
  for (const id of registeredRuleIds()) unregisterRule(id);
  for (const id of registeredPlanetStyles()) unregisterPlanetStyle(id);
  for (const art of registeredPlanetStyleArts()) unregisterPlanetStyleArt(art.id);
  for (const id of registeredSunKindIds()) unregisterSunGeneration(id);
  for (const sun of registeredSunKinds()) {
    if (typeof sun.kind === 'string') unregisterSunKind(sun.kind);
  }
  for (const id of objectKindIds()) unregisterObjectKind(id);
  for (const layer of [...fieldLayers()]) unregisterFieldLayer(layer.id);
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
