import { seatLimit } from '../sim/config';
import { createMatch, type ClassicMatch, type HorizonMatch, type MatchOptions } from '../game';
import type { ReplayScript } from '../game/replay';
import { roomRulesFrom } from '../data/roomRules';
import type { Avatar } from '../data/avatars';
import { badgeFrom } from '../data/badges';
import type { NetworkCpuLevel, RoomMode, RoomRules } from './net';
import { registeredPlanetStyles, registeredSunKindIds } from '../sim/planet-styles';
import { allPowerUps } from '../sim/powerups';
import { allAnomalies } from '../sim/anomalies';
import { ruleDefinition } from '../data/extraRules';
import { baseMode, isAnyGameMode, type AnyGameMode } from '../sim/modes';
import type { Seat, Settings } from '../data/settings';

export type NetMatch = ClassicMatch | HorizonMatch;

/** What an online game is made of: the room's rules and who sits where, and the seed its worlds grow from. */
export interface NetGame {
  gameMode: AnyGameMode;
  mode: RoomMode;
  rules?: RoomRules;
  /** The extras of extensions the table pays (`game_start`'s `bonuses`). Missing: none, as in a replay of a game from before them. */
  bonuses?: readonly string[];
  /** The planet styles and sun kinds of extensions the table's worlds may hold (`game_start`'s `planetStyles` and `sunKinds`). Missing: none, as in a replay of a game from before them. */
  planetStyles?: readonly string[];
  sunKinds?: readonly string[];
  seed: number;
  players: { cpu: NetworkCpuLevel | null; team: 0 | 1 | null; name?: string; avatar?: Avatar; badge?: string }[];
}

/**
 * The names a game needs that this build does not have: the planet styles and sun kinds of its table, and the power-ups, anomalies
 * and rules of extensions its rules chose. Every client builds a world from the seed and flies it by the rules, so a build without one
 * would lay other worlds or fly the recorded shots by other physics; it must not play it. `roomRulesFrom` would drop what it does not
 * know without a word, so this reads the rules as the relay kept them.
 * Bonuses are not asked for: a replay without one flies the same and shows lower points, which is no wrong picture.
 */
export function replayNeeds(game: Pick<NetGame, 'planetStyles' | 'sunKinds' | 'rules'>): string[] {
  const styles = new Set<string>(registeredPlanetStyles());
  const suns = new Set<string>(registeredSunKindIds());
  const rules = (game.rules ?? {}) as Partial<Record<'powerUps' | 'powerUpKinds' | 'anomalies' | 'extra', unknown>>;
  const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);
  const powerUps = new Set<string>(allPowerUps());
  const anomalies = new Set<string>(allAnomalies());
  const extra = typeof rules.extra === 'object' && rules.extra !== null && !Array.isArray(rules.extra) ? Object.keys(rules.extra) : [];
  return [
    ...(game.planetStyles ?? []).filter((name) => !styles.has(name)),
    ...(game.sunKinds ?? []).filter((name) => !suns.has(name)),
    ...(rules.powerUps === true ? names(rules.powerUpKinds).filter((name) => !powerUps.has(name)) : []),
    ...names(rules.anomalies).filter((name) => !anomalies.has(name)),
    ...extra.filter((id) => !ruleDefinition(id)),
  ];
}

/**
 * The match of an online game, built the same way for the people playing it and for whoever flies it again later,
 * so both get the same match from the same game. The room's rules decide, not whatever this person has set up
 * for offline games: from this device only the display settings (lines, particles, menu and game sounds, language) carry over.
 * A `script` makes it a replay.
 */
export function netMatch(game: NetGame, base: Settings, extra: Pick<MatchOptions, 'online' | 'script' | 'follower'> = {}): NetMatch | null {
  // A game of a mode this build does not have (an extension's, off here) cannot be played or flown again: it would be Classic by mistake.
  if (!isAnyGameMode(game.gameMode)) return null;
  // A replay of worlds of styles this build lacks would fly into other worlds (`replayNeeds`; the stats page says which before it gets here).
  // A live game is not refused: the relay names only what every client at the table has.
  if (extra.script && replayNeeds(game).length) return null;
  // A CPU seat plays the level the host gave it; the host's simulation runs it for everybody.
  const seats: Seat[] = Array.from({ length: Math.max(seatLimit(), game.players.length) }, (_, i) => (i < game.players.length ? (game.players[i].cpu ?? 'human') : 'off'));
  const settings: Settings = {
    ...base,
    // Through `roomRulesFrom`, so a stored game from before the loop (a yes/no `bounce`) still plays by its walls.
    ...roomRulesFrom(game.rules),
    // The rules of extensions are the room's too: what this device has set up for offline games never reaches an online one.
    extra: roomRulesFrom(game.rules).extra,
    seats,
    seatTeams: [...base.seatTeams],
    // The names this person gave the teams of local games are not the table's.
    teamNames: [],
    teamMode: game.mode === 'team' ? 2 : 0,
  };
  const names = game.players.map((p) => p.name);
  const match = createMatch(game.gameMode, settings, {
    seats,
    // A replay does not know the names: the seats are called what they are called without one.
    names: names.every((name) => name !== undefined) ? (names as string[]) : undefined,
    avatars: game.players.every((p) => p.avatar !== undefined) ? game.players.map((p) => p.avatar!) : undefined,
    badges: game.players.map((p) => badgeFrom(p.badge)),
    teams: game.mode === 'team' ? game.players.map((p) => p.team ?? 0) : undefined,
    simultaneous: baseMode(game.gameMode) === 'horizon' || settings.simultaneousShots || settings.anomalies.includes('fusion'),
    seed: game.seed,
    // An online game pays the extras its table has in common, never what this device alone has registered.
    bonuses: game.bonuses ?? [],
    // Every client builds the world from the seed, so every one has to know the same kinds to lay the same worlds.
    ...(game.planetStyles?.length || game.sunKinds?.length ? { worldStyles: { planets: game.planetStyles ?? [], suns: game.sunKinds ?? [] } } : {}),
    ...extra,
  });
  return match.mode === 'classic' || match.mode === 'solar' || match.mode === 'horizon' ? (match as NetMatch) : null;
}

export type { ReplayScript };
