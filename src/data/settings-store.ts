/**
 * Keeping the settings on the device: reading them back (`loadSettings`, with what an older copy lacks filled in), writing
 * them (`saveSettings`) and the rules of extensions that wait for their extension (`restoreExtraRules`). It reaches the
 * storage port, so `sim/` and `game/` never import it: a match takes the `Settings` it is given (`settings.ts`).
 */
import { isCpuLevel } from '../sim/cpu-levels';
import { DEBRIS, seatLimit } from '../sim/config';
import { detectLang, isLangCode } from '../platform/i18n';
import { platform } from '../platform/ports';
import { lookFrom } from './look';
import { extraFrom } from './extraRules';
import { roomRulesFrom } from './roomRules';
import { activeSeats, CREW_DEFAULT, CREW_DEFAULT_1, DEFAULT_SETTINGS, fitSeats, playableTeamCounts, teamNamesFrom, type Settings } from './settings';

export const SETTINGS_KEY = 'slingshot.settings.v1';

/** Whether this device has kept settings before, which tells a returning player from a new one. */
export function hasSavedSettings(): boolean {
  try {
    return platform().storage.getItem(SETTINGS_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadSettings(): Settings {
  try {
    const raw = platform().storage.getItem(SETTINGS_KEY);
    if (raw) {
      const { sound: legacySoundValue, ...parsed } = JSON.parse(raw) as Partial<Settings> & { sound?: unknown };
      const s: Settings = { ...DEFAULT_SETTINGS, ...parsed, seats: [...DEFAULT_SETTINGS.seats], seatTeams: [...DEFAULT_SETTINGS.seatTeams] };
      const legacySound = typeof legacySoundValue === 'boolean' ? legacySoundValue : undefined;
      s.menuSounds = typeof parsed.menuSounds === 'boolean' ? parsed.menuSounds : legacySound ?? DEFAULT_SETTINGS.menuSounds;
      s.gameSounds = typeof parsed.gameSounds === 'boolean' ? parsed.gameSounds : legacySound ?? DEFAULT_SETTINGS.gameSounds;
      // A seat is a person, nobody, or a CPU level: one of the game's, or spelled like an extension's (which stays saved while that extension is off: it plays as Newton until it is back). Anything else is the default seat.
      if (Array.isArray(parsed.seats)) parsed.seats.slice(0, seatLimit()).forEach((seat, i) => (s.seats[i] = seat === 'human' || seat === 'off' || isCpuLevel(seat) ? seat : DEFAULT_SETTINGS.seats[i] ?? 'off'));
      if (Array.isArray(parsed.seatTeams)) parsed.seatTeams.slice(0, seatLimit()).forEach((team, i) => (s.seatTeams[i] = team));
      s.teamNames = teamNamesFrom(parsed.teamNames);
      if (s.teamMode !== 0 && !(playableTeamCounts() as number[]).includes(s.teamMode)) s.teamMode = 0;
      for (const key of ['contours', 'particles', 'stepDownDetail', 'aimCardDodge', 'menuBackground', 'statsTicker', 'lessMenuMotion', 'colorblind', 'gamepad', 'menuSounds', 'gameSounds'] as const) {
        if (typeof s[key] !== 'boolean') s[key] = DEFAULT_SETTINGS[key];
      }
      s.look = lookFrom(s.look) ?? DEFAULT_SETTINGS.look;
      if (s.wheelSide !== 'left') s.wheelSide = 'right';
      if (s.touchControls !== 'stick') s.touchControls = 'wheel';
      if (!Object.hasOwn(DEBRIS, s.debris)) s.debris = DEFAULT_SETTINGS.debris;
      // The rules of the game: only what the game still offers, anything else back to the standard ones.
      delete s.extra;
      Object.assign(s, roomRulesFrom(parsed));
      // The rules of extensions are not registered yet: what was saved for them waits for `restoreExtraRules`.
      savedExtra = parsed.extra;
      s.language = isLangCode(parsed.language) ? parsed.language : detectLang();
      if (activeSeats(s).length < 2) s.seats = [...DEFAULT_SETTINGS.seats];
      // A copy still holding the old default line-up was never changed by the player: it moves to the new one, once.
      if (parsed.crewDefault !== CREW_DEFAULT && s.teamMode === 0 && s.seats.every((seat, i) => seat === CREW_DEFAULT_1[i])) s.seats = [...DEFAULT_SETTINGS.seats];
      s.crewDefault = CREW_DEFAULT;
      return fitSeats(s);
    }
  } catch {
    // Storage blocked or corrupt — fall back to defaults.
  }
  return fitSeats({ ...DEFAULT_SETTINGS, seats: [...DEFAULT_SETTINGS.seats], seatTeams: [...DEFAULT_SETTINGS.seatTeams], teamNames: [], powerUpKinds: [...DEFAULT_SETTINGS.powerUpKinds], anomalies: [...DEFAULT_SETTINGS.anomalies], language: detectLang() });
}

/** What was saved for the rules of extensions, kept until they are registered (the settings are loaded before the extensions start). */
let savedExtra: unknown;

/** Puts back what was saved for the rules of extensions, once they are registered: only the rules this build has, at legal values. */
export function restoreExtraRules(settings: Settings): void {
  const extra = { ...extraFrom(savedExtra), ...settings.extra };
  if (Object.keys(extra).length) settings.extra = extra;
}

export function saveSettings(s: Settings): void {
  try {
    platform().storage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Not fatal: settings just won't survive a reload.
  }
}
