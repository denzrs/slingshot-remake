import type { CpuLevel } from '../sim/cpu-levels';
import { AIM, seatLimit, type Debris } from '../sim/config';
import type { Look } from './look';
import { copyExtra } from './extraRules';
import { DEFAULT_ROOM_RULES, rulesOf, type RoomRules } from './roomRules';

/** Who flies a seat: a person at the keyboard, a CPU of some strength, or nobody. */
export type Seat = 'human' | CpuLevel | 'off';

/**
 * One bag of settings, two homes in the UI: the rules of a game (seats, teams, rounds, planets, bounce,
 * flight time, …) are set on the setup screen right before it starts; the settings screen only keeps
 * what concerns this device (look, sound, language, and menu display).
 */
export interface Settings extends RoomRules {
  /** `seatLimit()` long once fitted (`fitSeats`); seats that aren't 'off' take part, keeping their number and colour. A shorter list reads as 'off' past its end. */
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
  /** Team per seat (0-based), as long as `seats`; only read in team mode. */
  seatTeams: number[];
  /** The players' own names for the teams of a local game, by team; an empty or missing one is the game's. Never part of a room. */
  teamNames: string[];
  /** Which default line-up this copy was saved under, so a saved copy of an older default can follow the new one once. */
  crewDefault: number;
}

/** 2: a new setup starts with you against three CPUs (it was two humans before). */
export const CREW_DEFAULT = 2;
export const CREW_DEFAULT_1: readonly Seat[] = ['human', 'human', 'off', 'off', 'off', 'off'];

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
  teamNames: [],
  crewDefault: CREW_DEFAULT,
};


/** The power a ship starts a round with — or shoots with when it is fixed — never above the cap. */
export const startPower = (s: Pick<Settings, 'fixedPower' | 'fixedPowerLevel' | 'maxPower'>): number => Math.min(s.fixedPower ? s.fixedPowerLevel : AIM.DEFAULT_POWER, s.maxPower);

/** The copy a match plays by, so changing the setup later never alters a game in progress. */
export function cloneSettings(s: Settings): Settings {
  const copy: Settings = { ...s, seats: [...s.seats], seatTeams: [...s.seatTeams], teamNames: [...s.teamNames], powerUpKinds: [...s.powerUpKinds], anomalies: [...s.anomalies] };
  const extra = copyExtra(s.extra);
  if (extra) copy.extra = extra;
  else delete copy.extra;
  return copy;
}

/** Seat numbers (0-based) that take part. */
export function activeSeats(s: Settings): number[] {
  return s.seats.flatMap((seat, i) => (seat === 'off' ? [] : [i]));
}

/** How many teams a local team game is dealt into. */
export type TeamCount = 2 | 3 | 4 | 5;

/** Every team count a local game can be dealt into, fewest first; `playableTeamCounts` names the ones the seat limit allows. */
export const TEAM_COUNTS: readonly TeamCount[] = [2, 3, 4, 5];

/** The team counts a local game can be dealt into: 2 and 3 always, 4 and 5 while the seats hold two ships a team at the least. */
export function playableTeamCounts(): TeamCount[] {
  return TEAM_COUNTS.filter((n) => n <= 3 || seatLimit() >= 2 * n);
}

/** The longest name a team of a local game can be given. */
export const TEAM_NAME_MAX = 16;

/** A team's name as it is kept: single spaces, none around it, no longer than `TEAM_NAME_MAX`; anything but text is no name. */
export function cleanTeamName(value: unknown): string {
  return typeof value === 'string' ? [...value.replace(/\s+/g, ' ').trim()].slice(0, TEAM_NAME_MAX).join('').trim() : '';
}

/** The team names out of a saved copy, one per team a game can have. */
export function teamNamesFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.slice(0, Math.max(...TEAM_COUNTS)).map(cleanTeamName) : [];
}

/** A match needs at least this many ships. */
export const MIN_SEATS = 2;

/**
 * Makes the seat lists as long as `seatLimit()`: a list saved with six seats gets 'off' seats and alternating teams after them
 * (so a copy from before a build raised the limit reads as it did), a longer one is cut. Changes `s` and returns it.
 */
export function fitSeats(s: Settings): Settings {
  const limit = seatLimit();
  s.seats.length = Math.min(s.seats.length, limit);
  s.seatTeams.length = Math.min(s.seatTeams.length, limit);
  while (s.seats.length < limit) s.seats.push('off');
  while (s.seatTeams.length < limit) s.seatTeams.push(s.seatTeams.length % 2);
  return s;
}

/** The seat a new ship would take: the first free one, or null when all of `seatLimit()` are taken. */
export function freeSeat(s: Settings): number | null {
  const i = s.seats.indexOf('off');
  if (i >= 0) return i;
  return s.seats.length < seatLimit() ? s.seats.length : null;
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
  fitSeats(s);
  const i = slot ?? freeSeat(s);
  if (i === null || !Number.isInteger(i) || i < 0 || i >= seatLimit() || s.seats[i] !== 'off') return null;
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
