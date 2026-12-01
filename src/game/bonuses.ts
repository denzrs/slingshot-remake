import { pick, t, type Key, type LocalizedText } from '../platform/i18n';
import { BONUS_KINDS, type AnyBonus, type BonusKind, type ExtraBonus } from '../sim/config';
import type { StyleKind } from '../sim/physics';
import type { Mode } from './match-types';

/**
 * The extras a kill can pay beyond the game's own (`BONUS_KINDS`): an extension registers one (`registerBonus`) and the match asks it about
 * every kill of an enemy, where it asks the built-in ones. A bonus is a pure function of what happened (`BonusContext`): it reads, it
 * never changes the match, and what it pays goes through the same books as every extra (the callouts, the round's report, the
 * statistics' facts). It cannot replace the game's own scoring (`SCORING`), only add to a hit.
 */

/** A line of text in German and English, and in any other language by its code. */
export type BonusText = LocalizedText;

/** A player as a bonus sees them at the moment of a kill. */
export interface BonusSeat {
  readonly id: number;
  /** The team in a team game, null in free for all. */
  readonly team: number | null;
  /** Score as the volley in the air went up (a kill of this very volley is not in it). */
  readonly score: number;
  /** Shots fired this round, this one included for the killer. */
  readonly shots: number;
  /** Enemy ships taken so far this round, this kill not counted. */
  readonly kills: number;
  readonly cpu: boolean;
}

/** The shot that hit, as it flew. */
export interface BonusShot {
  /** Power 0 to 100 and the angle in degrees as it was aimed. */
  readonly power: number;
  readonly angle: number;
  /** The power-up it carried (`'plasma'`, `'piercing'`, `'preview'` or an extension's name), null for a plain shot. */
  readonly rider: string | null;
  readonly plasma: boolean;
  readonly piercing: boolean;
  /** A defense's missile that lost its shot and flew on. */
  readonly stray: boolean;
  /** Fusion: two shots melted into this one. */
  readonly fused: boolean;
  /** The trick shots it made on the way, in order (`swingby`, `bank`, `graze`, `photon`, `airtime`), as many times as it made them. */
  readonly style: readonly StyleKind[];
  /** How often it swung by a body. */
  readonly swingbys: number;
  /** Seconds in the air. */
  readonly time: number;
  /** The length of its path, in field units. */
  readonly length: number;
  /** From the shooter's ship to the victim's, in field units, as the ships stand. */
  readonly distance: number;
}

/** A kill earlier in this round: who took whom. */
export interface BonusKill {
  readonly killer: number;
  readonly victim: number;
}

/**
 * What a bonus is told when a ship of an enemy was shot down: plain data, frozen, the same on every machine that asks. A bonus of
 * an extension is evaluated by the host of an online game only; the guests are told what it paid.
 */
export interface BonusContext {
  readonly mode: Mode;
  /** The round, from 1, and how many the match has (0 for an endless one). */
  readonly round: number;
  readonly rounds: number;
  /** The volley of the round this kill is in, from 1, and the seconds since the round began. */
  readonly turn: number;
  readonly seconds: number;
  readonly killer: BonusSeat;
  readonly victim: BonusSeat;
  /** The shot that took the ship. */
  readonly shot: BonusShot;
  /** Whether this is the round's first enemy kill. */
  readonly firstKill: boolean;
  /** The enemy kills of the round so far, in order, this one not in it. */
  readonly kills: readonly BonusKill[];
  /** Everybody's score as the volley went up, by seat. */
  readonly scores: readonly number[];
  /** What the round's points count for: 2 in a jackpot round, else 1. Whatever a bonus returns is multiplied by it. */
  readonly payFactor: number;
  /** The built-in extras this kill pays (`firstBlood`, `bounty`, …), for a bonus that only fits where none does. */
  readonly paid: readonly BonusKind[];
  /** The field, in field units. */
  readonly field: { readonly width: number; readonly height: number };
}

/**
 * What a bonus says: `false` or 0 for nothing, `true` for its `points`, or a number of points. Whole points above zero, held to `MAX_BONUS`;
 * the round's pay factor and a melted shot's share are laid over it, as over the game's own extras.
 */
export type BonusVerdict = boolean | number;

/** What an extension says about a bonus of its own. */
export interface BonusDefinition {
  /** `extension:name`, lower case, digits and hyphens on both sides of the colon. */
  id: ExtraBonus;
  name: BonusText;
  /** What it pays for, in a sentence. */
  hint: BonusText;
  /** `#rrggbb`: the colour of its callout and its line in the results. */
  color: string;
  /** What it pays when `detect` says `true`: whole points, 1 to `MAX_BONUS`. */
  points: number;
  /** Whether a kill earns it, and how much. Called once per kill of an enemy; a throw is named once on the console and counts as no. */
  detect(context: BonusContext): BonusVerdict;
}

/** The most one bonus pays for one kill, before the round's pay factor. */
export const MAX_BONUS = 2000;
/** How many bonuses an extension build may register; the relay's reports and the events hold a round's extras to a limit. */
export const MAX_EXTRA_BONUSES = 32;

const definitions = new Map<string, BonusDefinition>();

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-f]{6}$/i;

/** What is wrong with a bonus, as a sentence each; empty when it is fine. */
export function bonusProblems(definition: BonusDefinition): string[] {
  const problems: string[] = [];
  if (!WELL_FORMED.test(definition.id)) problems.push('the name is not extension:name in lower case letters, digits and hyphens');
  for (const field of ['name', 'hint'] as const) {
    if (!definition[field]?.de?.trim() || !definition[field]?.en?.trim()) problems.push(`${field} needs both languages`);
  }
  if (!COLOR.test(definition.color ?? '')) problems.push('the colour is not #rrggbb');
  if (!Number.isInteger(definition.points) || definition.points < 1 || definition.points > MAX_BONUS) problems.push(`points are whole numbers from 1 to ${MAX_BONUS}`);
  if (typeof definition.detect !== 'function') problems.push('detect is not a function');
  return problems;
}

/** Adds a bonus. False when it is not well formed (`bonusProblems`), its name is taken or the build already has `MAX_EXTRA_BONUSES`. */
export function registerBonus(definition: BonusDefinition): boolean {
  if (bonusProblems(definition).length || definitions.has(definition.id) || definitions.size >= MAX_EXTRA_BONUSES) return false;
  definitions.set(definition.id, { ...definition });
  return true;
}

/** Takes a bonus away again (a test's, mostly). */
export function unregisterBonus(id: string): boolean {
  return definitions.delete(id);
}

/** The registered bonuses, in the order they were added. */
export const registeredBonuses = (): ExtraBonus[] => [...definitions.keys()] as ExtraBonus[];

/** Whether any extension registered a bonus: the match asks nothing of the registry otherwise. */
export const hasExtraBonuses = (): boolean => definitions.size > 0;

const isBuiltIn = (kind: string): kind is BonusKind => (BONUS_KINDS as readonly string[]).includes(kind);

/** The text of an extra in the language the game is in: the game's own by its key, an extension's by its name, any other (one a guest does not have) by its id. */
export const bonusName = (kind: AnyBonus): string => (isBuiltIn(kind) ? t(`bonus.${kind}` as Key) : (definitions.get(kind) ? pick(definitions.get(kind)!.name) : kind));

/** What an extra pays for, in a sentence; empty for one the build does not know. */
export const bonusHint = (kind: AnyBonus): string => (isBuiltIn(kind) ? '' : (definitions.get(kind) ? pick(definitions.get(kind)!.hint) : ''));

/** The colour of an extra's callout: the extension's own, the sodium of the game's for any other. */
export const bonusColor = (kind: AnyBonus, fallback: string): string => (isBuiltIn(kind) ? fallback : definitions.get(kind)?.color ?? fallback);

/** Whether a kind is the game's own extra. */
export const isOwnBonus = isBuiltIn;

/** Whether a text is shaped like an extension's extra (`extension:name`, not too long): all a guest can know of one it does not have. */
export const isExtraBonusName = (kind: string): kind is ExtraBonus => kind.length <= 64 && WELL_FORMED.test(kind);

/** Deep freeze for the small plain records of a context: a bonus that tries to change what it was told throws, and is counted as no. */
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) freeze(inner);
  }
  return value;
}

const named = new Set<string>();

/**
 * The bonuses of extensions a kill earns, in the order they were registered, each at what it says (`BonusVerdict`) times the round's pay
 * factor and the kill's `share`, rounded. `active` names the bonuses this match plays by (an online game: the table's smallest set); without it every registered one is.
 */
export function extensionBonuses(context: BonusContext, share: number, active?: readonly string[]): { kind: ExtraBonus; points: number }[] {
  const paid: { kind: ExtraBonus; points: number }[] = [];
  if (!definitions.size) return paid;
  const told = freeze(context);
  for (const definition of definitions.values()) {
    if (active && !active.includes(definition.id)) continue;
    let verdict: BonusVerdict;
    try {
      verdict = definition.detect(told);
    } catch (error) {
      if (!named.has(definition.id)) {
        named.add(definition.id);
        console.error(`Bonus ${definition.id} failed (counted as no):`, error);
      }
      continue;
    }
    const base = verdict === true ? definition.points : typeof verdict === 'number' && Number.isFinite(verdict) ? Math.floor(verdict) : 0;
    const points = Math.round(Math.min(MAX_BONUS, base) * context.payFactor * share);
    if (points > 0) paid.push({ kind: definition.id, points });
  }
  return paid;
}
