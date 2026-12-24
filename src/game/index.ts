import type { Challenge, DailyShot } from '../sim/challenge';
import type { Settings } from '../data/settings';
import { ChallengeMatch, ShotReplay } from './challenge';
import { ClassicMatch } from './classic';
import { HorizonMatch } from './horizon';
import { SolarMatch } from './solar';
import type { Match, MatchOptions } from './match';
import { isGameMode, type AnyGameMode } from '../sim/modes';
import { createExtensionMatch } from './extension-modes';

export { ChallengeMatch, ShotReplay, type ChallengeResult, type RoundNames, type SectorResult, type ShotLog } from './challenge';
export { ClassicMatch } from './classic';
export { MAX_SECRET_BYTES } from './match';
export { HorizonMatch } from './horizon';
export { SolarMatch } from './solar';
export * from './match';
export { registerGameMode, unregisterGameMode, type GameModeDefinition, type RoomMatch } from './extension-modes';

/** A match of a mode: the game's own, or one an extension added (Classic's, when this build does not have that one). */
export function createMatch(mode: AnyGameMode, settings: Settings, options: MatchOptions = {}): Match {
  const match = !isGameMode(mode) ? (createExtensionMatch(mode, settings, options) ?? new ClassicMatch(settings, options))
    : mode === 'horizon' ? new HorizonMatch(settings, options) : mode === 'solar' ? new SolarMatch(settings, options) : new ClassicMatch(settings, options);
  if (!isGameMode(mode)) match.gameModeId = mode;
  match.newMatch();
  return match;
}

export function createChallenge(settings: Settings, challenge: Challenge): ChallengeMatch {
  const match = new ChallengeMatch(settings, challenge);
  match.newMatch();
  return match;
}

/** The shot of a day, flown again. */
export function createShotReplay(settings: Settings, challenge: Challenge, shot: DailyShot & { name: string }): ShotReplay {
  const match = new ShotReplay(settings, challenge, shot);
  match.newMatch();
  return match;
}
