import type { Settings } from '../data/settings';
import { gameModeInfo, registerGameModeInfo, unregisterGameModeInfo, type GameModeInfo } from '../sim/modes';
import type { ClassicMatch } from './classic';
import type { HorizonMatch } from './horizon';
import type { MatchOptions } from './match';

/** The matches a game of a room can be: one of Classic's family or Event Horizon's, which the host runs and the guests follow. */
export type RoomMatch = ClassicMatch | HorizonMatch;

/**
 * A game mode an extension adds: what the menus say of it (`GameModeInfo`) and how a match of it is made.
 *
 * `create` is called for every match of the mode, on the host's device and wherever the match is flown again (a local game, a
 * replay), with the settings and options a room's match is made from. It returns a **subclass of the match of `family`**
 * (`ClassicMatch`, `SolarMatch` or `HorizonMatch`) and does not call `newMatch` itself. A guest online rebuilds the host's match
 * from state patches: the base class sends what every mode shares (`snapshot`), a mode that keeps state of its own that a guest
 * must see overrides `snapshot` and `restoreSnapshot` and adds it, as `SolarMatch` does (see `docs/extensions.md`).
 */
export interface GameModeDefinition extends GameModeInfo {
  create(settings: Settings, options: MatchOptions): RoomMatch;
}

const creators = new Map<string, GameModeDefinition['create']>();

/** Adds a game mode, to the menus' list and to the matches `createMatch` can make. False when it was refused (`registerGameModeInfo`). */
export function registerGameMode(definition: GameModeDefinition): boolean {
  const { create, ...info } = definition;
  if (typeof create !== 'function' || !registerGameModeInfo(info)) return false;
  creators.set(definition.id, create);
  return true;
}

/** Takes a mode away again (a test's, mostly). */
export function unregisterGameMode(id: string): boolean {
  creators.delete(id);
  return unregisterGameModeInfo(id);
}

/** A match of a mode of an extension, or null when this build does not have the mode. */
export function createExtensionMatch(mode: string, settings: Settings, options: MatchOptions): RoomMatch | null {
  const create = creators.get(mode);
  const info = gameModeInfo(mode);
  if (!create || !info) return null;
  const match = create(settings, options);
  if (match.mode !== info.family) {
    throw new Error(`The game mode ${mode} is built on ${info.family}, but its match plays ${match.mode}.`);
  }
  return match;
}

