/**
 * What a CPU says about how a shot went: a taunt for a near miss, a kill, its own death or an own goal.
 * Each level has its own voice (Kepler cheery, Newton a sore loser, Einstein smug, Hawking dry), with the
 * odd line from the namesake themselves. The lines live in the language files as `banter.<level>.<kind>.<n>`.
 */
import { cpuBase, cpuLevelDefinition, type CpuBanterKind, type CpuLevel } from '../sim/cpu-levels';
import type { Rng } from '../sim/rng';
import { pick, t, type Key } from '../platform/i18n';

export type BanterKind = CpuBanterKind;

/** Something a CPU might remark on: `player` is the CPU, `other` the enemy it concerns (null for an own goal). */
export interface BanterCue {
  kind: BanterKind;
  player: number;
  other: number | null;
}

/** A shot that passes an enemy hull this close (px from its edge) is a near miss worth a remark. */
export const NEAR_MISS_GAP = 45;

/** Lines each level has for each kind of cue. */
export const BANTER_LINES = 5;

/** How likely a CPU is to say something about a cue: an own goal is always worth a word, a near miss only often. */
const CHANCE: Readonly<Record<BanterKind, number>> = { nearMiss: 0.55, kill: 0.6, died: 0.6, ownGoal: 1 };

/** Quiet time after anybody spoke, and after the same CPU did (ms): a chat full of robots helps nobody. */
const ANYONE_COOLDOWN = 4000;
const SPEAKER_COOLDOWN = 15000;

export class Banter {
  private lastAny = -Infinity;
  private readonly lastBy = new Map<number, number>();
  private readonly lastLine = new Map<string, number>();

  constructor(private readonly rng: Rng = Math.random) {}

  /** The line the CPU says for this cue at time `now` (ms), or null when it keeps quiet. */
  line(level: CpuLevel, cue: BanterCue, name: string, now: number): string | null {
    if (now - this.lastAny < ANYONE_COOLDOWN) return null;
    if (now - (this.lastBy.get(cue.player) ?? -Infinity) < SPEAKER_COOLDOWN) return null;
    if (this.rng() >= CHANCE[cue.kind]) return null;
    // A level of an extension says what it has for this kind, in the language on screen; for the kinds it has nothing for, or when this build does not know it, its base level speaks.
    const own = cpuLevelDefinition(level)?.banter?.[cue.kind];
    const voice = own?.length ? own : null;
    const pool = `${voice ? level : cpuBase(level)}.${cue.kind}`;
    const count = voice ? voice.length : BANTER_LINES;
    // Never the line it said last time, for the same kind of remark.
    const previous = this.lastLine.get(pool);
    let n = Math.floor(this.rng() * count);
    if (n === previous && count > 1) n = (n + 1) % count;
    this.lastLine.set(pool, n);
    this.lastAny = now;
    this.lastBy.set(cue.player, now);
    if (voice) return pick(voice[n]).replace(/\{name\}/g, name);
    return t(`banter.${pool}.${n}` as Key, { name });
  }
}
