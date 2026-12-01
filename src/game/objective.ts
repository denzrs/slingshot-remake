import { CHALLENGE } from '../sim/config';
import type { StyleKind } from '../sim/physics';
import { scoreChallengeHit } from '../sim/scoring';
import type { RoundTitle } from './match-types';

/** What a sector of a single-player run knows when a volley has landed. */
export interface SectorState {
  targetsLeft: number;
  shotsLeft: number;
  /** The pilot's own shot hit the pilot. */
  selfHit: boolean;
}

/** The shot that has just hit a target. */
export interface HitInfo {
  /** Shots spent since the last target went down, this one included. */
  attempt: number;
  power: number;
  fixedPower: boolean;
  /** The trick shots it flew. */
  kinds: StyleKind[];
}

export type SectorEnd = Extract<RoundTitle, 'cleared' | 'outOfShots' | 'selfHit'>;

/**
 * What a sector asks of the player: when it is over, what a hit and a clear pay, and whether the end of a sector is the
 * end of the run. A match of the daily challenge's kind (`ChallengeMatch`) asks its objective all of this.
 */
export interface Objective {
  /** `cleared`, `outOfShots` or `selfHit` once the sector is decided; null while it goes on. */
  verdict(state: SectorState): SectorEnd | null;
  /** What one hit pays, and the factor it was multiplied by. */
  points(hit: HitInfo): { points: number; multiplier: number };
  /** Points on top of the shots' own for a sector that ended so. */
  bonus(title: RoundTitle): number;
  /** Whether a sector that ended so also ends the run: an endless run stops at the first one it fails. */
  endsRun(title: RoundTitle): boolean;
}

/** Clear every target before the shots run out: the daily challenge's own goal. Every sector counts, whether cleared or not. */
export const CLEAR_TARGETS: Objective = {
  verdict: ({ targetsLeft, shotsLeft, selfHit }) => {
    if (selfHit) return 'selfHit';
    if (targetsLeft === 0) return 'cleared';
    return shotsLeft <= 0 ? 'outOfShots' : null;
  },
  points: ({ attempt, power, fixedPower, kinds }) => scoreChallengeHit(attempt, power, fixedPower, kinds),
  bonus: (title) => (title === 'cleared' ? CHALLENGE.CLEAR_BONUS : 0),
  endsRun: () => false,
};
