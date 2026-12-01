import { isCpuLevel, type CpuLevel } from '../sim/cpu-levels';
import { AIM, DEBRIS, MAX_PLAYERS, type Debris } from '../sim/config';
import { detectLang, isLangCode } from '../platform/i18n';
import { lookFrom, type Look } from './look';
import { copyExtra, extraFrom } from './extraRules';
import { DEFAULT_ROOM_RULES, rulesOf, roomRulesFrom, type RoomRules } from './roomRules';
import { platform } from '../platform/ports';

/** Who flies a seat: a person at the keyboard, a CPU of some strength, or nobody. */
export type Seat = 'human' | CpuLevel | 'off';

/**
 * One bag of settings, two homes in the UI: the rules of a game (seats, teams, rounds, planets, bounce,
 * flight time, …) are set on the setup screen right before it starts; the settings screen only keeps
 * what concerns this device (look, sound, language, and menu display).
 */
export interface Settings extends RoomRules {
  /** Always MAX_PLAYERS long; seats that aren't 'off' take part, keeping their number and colour. */
  seats: Seat[];
  /** The field's graphics: the original classic plate, or forged (glowing, rendered ships and planets) or holo (a projection in lines). */
  look: Look;
  contours: boolean;
  particles: boolean;
  /** Forged's shaded planets, sun, gas clouds and storm clouds are drawn smaller while frames run slow; off keeps them at full detail. */
  stepDownDetail: boolean;
  /** The card with the angle and power steps aside when the aim line would run over it. */
  aimCardDodge: boolean;
  /** How far the sparks of explosions and wreckage coast before they come to rest. */
  debris: Debris;
  /** The title screen and menus show a CPU match playing behind them; off leaves the plate empty. */
  menuBackground: boolean;
  /** Show the rotating statistics banner in the title menu and multiplayer lobby. */
  statsTicker: boolean;
  /** Menus change pages without sliding, fading or flaring: moving through them is instant. */
  lessMenuMotion: boolean;
  /** Colours of the ships and teams that stay apart for every kind of colour blindness. */
  colorblind: boolean;
  /** Touch screens: the side of the screen the aiming control sits on. The wheel's power bar is opposite. */
  wheelSide: 'left' | 'right';
  /** The wheel and power bar remain the default; the pull-back stick controls both together. */
  touchControls: 'wheel' | 'stick';
  /** A game controller (standard layout) aims, fires and moves about the menus. Only a setting of this browser, never part of a room. */
  gamepad: boolean;
  menuSounds: boolean;
  gameSounds: boolean;
  /** `de`, `en` or the id of a language an extension adds. A code this build lacks is kept (the pack may be back) and the browser's language is used meanwhile (`setLang`). */
  language: string;
  /** 0 = free for all, otherwise the number of teams (2 or 3). */
  teamMode: number;
  /** Team per seat (0-based), MAX_PLAYERS long; only read in team mode. */
  seatTeams: number[];
  /** Which default line-up this copy was saved under, so a saved copy of an older default can follow the new one once. */
  crewDefault: number;
}

/** 2: a new setup starts with you against three CPUs (it was two humans before). */
const CREW_DEFAULT = 2;
const CREW_DEFAULT_1: readonly Seat[] = ['human', 'human', 'off', 'off', 'off', 'off'];

export const DEFAULT_SETTINGS: Settings = {
  ...rulesOf(DEFAULT_ROOM_RULES),
  // Most players start alone: you against three CPUs. Playing with friends changes the crew once and the choice is kept.
  seats: ['human', 'medium', 'medium', 'medium', 'off', 'off'],
  look: 'classic',
  contours: true,
  particles: true,
  stepDownDetail: true,
  aimCardDodge: true,
  debris: 'medium',
  menuBackground: true,
  statsTicker: true,
  lessMenuMotion: false,
  colorblind: false,
  wheelSide: 'right',
  touchControls: 'wheel',
  gamepad: true,
  menuSounds: true,
  gameSounds: true,
  language: 'de',
  teamMode: 0,
  seatTeams: [0, 1, 0, 1, 0, 1],
  crewDefault: CREW_DEFAULT,
};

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
      if (Array.isArray(parsed.seats)) parsed.seats.slice(0, MAX_PLAYERS).forEach((seat, i) => (s.seats[i] = seat === 'human' || seat === 'off' || isCpuLevel(seat) ? seat : DEFAULT_SETTINGS.seats[i]));
      if (Array.isArray(parsed.seatTeams)) parsed.seatTeams.slice(0, MAX_PLAYERS).forEach((team, i) => (s.seatTeams[i] = team));
      if (![0, 2, 3].includes(s.teamMode)) s.teamMode = 0;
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
      return s;
    }
  } catch {
    // Storage blocked or corrupt — fall back to defaults.
  }
  return { ...DEFAULT_SETTINGS, seats: [...DEFAULT_SETTINGS.seats], seatTeams: [...DEFAULT_SETTINGS.seatTeams], powerUpKinds: [...DEFAULT_SETTINGS.powerUpKinds], anomalies: [...DEFAULT_SETTINGS.anomalies], language: detectLang() };
}

/** What was saved for the rules of extensions, kept until they are registered (the settings are loaded before the extensions start). */
let savedExtra: unknown;

/** Puts back what was saved for the rules of extensions, once they are registered: only the rules this build has, at legal values. */
export function restoreExtraRules(settings: Settings): void {
  const extra = { ...extraFrom(savedExtra), ...settings.extra };
  if (Object.keys(extra).length) settings.extra = extra;
}

/** The power a ship starts a round with — or shoots with when it is fixed — never above the cap. */
export const startPower = (s: Pick<Settings, 'fixedPower' | 'fixedPowerLevel' | 'maxPower'>): number => Math.min(s.fixedPower ? s.fixedPowerLevel : AIM.DEFAULT_POWER, s.maxPower);

/** The copy a match plays by, so changing the setup later never alters a game in progress. */
export function cloneSettings(s: Settings): Settings {
  const copy: Settings = { ...s, seats: [...s.seats], seatTeams: [...s.seatTeams], powerUpKinds: [...s.powerUpKinds], anomalies: [...s.anomalies] };
  const extra = copyExtra(s.extra);
  if (extra) copy.extra = extra;
  else delete copy.extra;
  return copy;
}

export function saveSettings(s: Settings): void {
  try {
    platform().storage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Not fatal: settings just won't survive a reload.
  }
}

/** Seat numbers (0-based) that take part. */
export function activeSeats(s: Settings): number[] {
  return s.seats.flatMap((seat, i) => (seat === 'off' ? [] : [i]));
}

/** A match needs at least this many ships. */
export const MIN_SEATS = 2;

/** The seat a new ship would take: the first free one, or null when all six are taken. */
export function freeSeat(s: Settings): number | null {
  const i = s.seats.indexOf('off');
  return i < 0 ? null : i;
}

/** How many ships each team has among the seats that take part; empty in free for all. */
export function teamCounts(s: Settings): number[] {
  if (!s.teamMode) return [];
  const counts: number[] = Array.from({ length: s.teamMode }, () => 0);
  for (const i of activeSeats(s)) counts[s.seatTeams[i] % s.teamMode]++;
  return counts;
}

/** Seats a human or CPU in the requested slot (or the first free one), on the smallest team. */
export function addSeat(s: Settings, flier: Exclude<Seat, 'off'>, slot?: number): number | null {
  const i = slot ?? freeSeat(s);
  if (i === null || !Number.isInteger(i) || i < 0 || i >= MAX_PLAYERS || s.seats[i] !== 'off') return null;
  if (s.teamMode) {
    const counts = teamCounts(s);
    s.seatTeams[i] = counts.indexOf(Math.min(...counts));
  }
  s.seats[i] = flier;
  return i;
}

/** Takes a ship out of the match; false when that would leave fewer than the two a match needs. */
export function removeSeat(s: Settings, i: number): boolean {
  if (s.seats[i] === 'off' || activeSeats(s).length <= MIN_SEATS) return false;
  s.seats[i] = 'off';
  return true;
}

/** Deals the ships out to the teams one after the other, so the teams are as even as they can be. */
export function balanceTeams(s: Settings): void {
  if (!s.teamMode) return;
  activeSeats(s).forEach((seat, k) => (s.seatTeams[seat] = k % s.teamMode));
}

/**
 * Team per active seat, or null when the match is free for all. Teams only make sense with at
 * least three ships spread over at least two teams; anything else falls back to free for all.
 */
export function seatTeamsFor(s: Settings, seats: number[]): number[] | null {
  if (!s.teamMode || seats.length < 3) return null;
  const teams = seats.map((i) => s.seatTeams[i] % s.teamMode);
  return new Set(teams).size >= 2 ? teams : null;
}
