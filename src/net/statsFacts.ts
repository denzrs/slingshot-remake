import { fmt, fmtInt, fmtNum, t, type Key } from '../platform/i18n';
import { ANOMALIES, BONUS_KINDS, SCORING } from '../sim/config';
import type { StatsFact } from './net';

/** A length of time as 1:05. */
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** A percentage: whole from ten up, one decimal below (none when it is round), so "0.4" is not "0". */
const percent = (n: number): string => (n >= 10 ? fmt(n, 0) : fmtNum(Math.round(n * 10) / 10));

/** A power-up the relay names by its index in this list (the relay keeps the same one: `server/src/stats/facts.rs`). */
const PLACED_KINDS = ['blackhole', 'wormhole', 'nebula', 'planetkiller', 'teleport', 'defense', 'antigravity'] as const;

/** The formats that turn a value into a name, not a figure. */
const NAMES = new WeakSet<(n: number) => string>();

/** The name at an index: one this client does not know (a newer relay) has no sentence. */
function named(prefix: string, names: readonly string[]): (n: number) => string {
  const format = (n: number): string => {
    const name = names[n];
    if (name === undefined) throw new RangeError(`no ${prefix} ${n}`);
    return t(`${prefix}.${name}` as Key);
  };
  NAMES.add(format);
  return format;
}

/**
 * The facts the relay makes once for every power-up or anomaly of an extension it knows (a fact of the same id comes once per name,
 * `fact.name`), and which of the two the name is.
 */
const NAMED_FACTS: Record<string, 'powerUp' | 'anomaly'> = {
  extRiderShots: 'powerUp',
  extPowerUpRounds: 'powerUp',
  extAnomalyRounds: 'anomaly',
  extAnomalyHits: 'anomaly',
};

/** A name of an extension as the relay lets one in: `extension:name`, lower case, digits and hyphens. Anything else is not shown. */
const EXTENSION_NAME = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * What the names of extensions are called. The page hands in what the registered extensions call their power-ups and anomalies
 * (`powerUpName`, `anomalyName`, which show the id of one this build has no extension for); this module is below the pictures and
 * cannot ask them itself. Without it a name is shown as its id.
 */
export interface FactNames {
  powerUp(id: string): string;
  anomaly(id: string): string;
}

const AS_IDS: FactNames = { powerUp: (id) => id, anomaly: (id) => id };

/** How each fact shows its numbers, in the order the relay sends them. */
const FORMATS: Record<string, ((n: number) => string)[]> = {
  shotsPerKill: [(n) => fmt(n, 1)],
  holeShots: [percent],
  selfHighSolar: [percent, percent],
  previewShots: [percent, percent],
  comeback: [percent],
  topPlacement: [named('powerup', PLACED_KINDS), fmtInt],
  solarShare: [percent],
  extensionShare: [percent],
  todayPlayers: [fmtInt, fmtInt],
  dailyChallenge: [fmtInt, fmtInt],
  leftField: [percent],
  planetCrash: [percent],
  clash: [percent],
  firstTurn: [percent, percent],
  maxPower: [percent, percent],
  defaultPower: [percent],
  selfHighClassic: [percent, percent],
  selfHighHorizon: [percent, percent],
  powerUpShots: [percent, percent],
  repeatMiss: [percent],
  rounds: [clock, clock],
  selfHitRounds: [percent],
  noWinner: [percent],
  horizonShare: [percent],
  teamShare: [percent],
  cpuWins: [percent, percent],
  swingbys: [(n) => fmt(n, 1)],
  bestHit: [fmtInt],
  fastestKill: [(n) => fmt(n, 1)],
  closeCall: [(n) => fmt(n, 1)],
  plasmaShots: [percent, percent],
  piercingShots: [percent, percent],
  splitterShots: [percent, percent],
  lowPower: [percent, percent],
  avgKillTurn: [(n) => fmt(n, 1)],
  longestShot: [fmtInt],
  sniper: [fmtInt],
  multiKill: [percent],
  bigKills: [fmtInt, fmtInt],
  firstShotKill: [percent],
  seatAdvantage: [percent],
  planetsDestroyed: [fmtInt],
  blastShots: [percent, percent],
  fusedShots: [percent],
  anomalyShare: [percent],
  topAnomaly: [named('anomaly', ANOMALIES), fmtInt],
  trickShotHits: [percent, percent],
  anomalyShotsPerKill: [(n) => fmt(n, 1), (n) => fmt(n, 1)],
  pinballSelfHits: [percent, percent],
  anomalyRoundLength: [clock, clock],
  loopShare: [percent],
  wallHits: [percent, percent],
  planetsShattered: [fmtInt, (n) => fmt(n, 1)],
  pinballBumps: [(n) => fmt(n, 1)],
  armedShots: [percent],
  loopCrossings: [(n) => fmt(n, 1)],
  whiteHoleReturns: [fmtInt],
  quickRound: [percent],
  soloVsCpu: [percent],
  spectated: [percent],
  avgHumans: [(n) => fmt(n, 1)],
  planetsEffect: [percent, percent],
  cpuLevels: [percent, percent],
  pickups: [(n) => fmt(n, 1)],
  grazes: [(n) => fmt(n, 2)],
  saves: [fmtInt],
  intercepts: [percent],
  strayKills: [fmtInt],
  firstBlood: [percent],
  bounties: [fmtInt, fmtInt],
  revenges: [percent],
  topBonus: [named('bonus', BONUS_KINDS), fmtInt],
  bonusPoints: [fmtInt, fmtInt],
  dominations: [fmtInt],
  posthumous: [fmtInt],
  shutdowns: [fmtInt],
  lastToFirst: [fmtInt],
  ownGoals: [percent],
  weekTrend: [fmtInt, percent],
  weekend: [percent],
  tipRound: [percent],
  tipShot: [percent],
  tipUnderdog: [percent],
  tipStands: [percent],
  betPaid: [percent],
  betStake: [fmtInt, fmtInt],
  betWin: [fmtInt],
  betLoss: [fmtInt],
  extRiderShots: [percent, percent],
  extPowerUpRounds: [percent],
  extAnomalyRounds: [fmtInt, percent],
  extAnomalyHits: [percent, percent],
};

/** A stretch of a fact's sentence: a number of the data, or the words around it. */
export interface FactPart {
  text: string;
  number: boolean;
  /** A value of the data that is a name (a power-up, an anomaly), not a figure: set apart like a number, but no headline. */
  name?: boolean;
}

// Fences around a number while the sentence is made, so that its place in the translated words survives; the opening one
// carries the value's index, so the part knows which format made it.
const OPEN = '\u0001';
const INDEX = '\u0003';
const CLOSE = '\u0002';

/** The sentence for a fact in parts, numbers apart from words; null for one this client does not know (a newer relay), or one with nothing to say. */
export function factParts(fact: StatsFact, names: FactNames = AS_IDS): FactPart[] | null {
  const numbers = FORMATS[fact.id];
  const key = `fact.${fact.id}` as Key;
  if (!numbers || fact.values.length < numbers.length) return null;
  // A fact about an extension's power-up or anomaly names it: the name is a part of the sentence, set apart like a value that is a name.
  const kind = NAMED_FACTS[fact.id];
  if (kind && !(typeof fact.name === 'string' && EXTENSION_NAME.test(fact.name))) return null;
  const nameFormat = kind ? () => names[kind](fact.name as string).replace(/[\u0001-\u0003]/g, '') : null;
  if (nameFormat) NAMES.add(nameFormat);
  const formats = nameFormat ? [...numbers, nameFormat] : numbers;
  // "0 % of shots hit the shooter" is no finding.
  if (fact.id.startsWith('selfHigh') && !(fact.values[0] > 0)) return null;
  let sentence: string;
  try {
    const [a, b] = numbers.map((format, i) => OPEN + i + INDEX + format(fact.values[i]) + CLOSE);
    const name = nameFormat ? OPEN + numbers.length + INDEX + nameFormat() + CLOSE : '';
    sentence = t(key, { a, b: b ?? '', name, rounds: SCORING.DOMINATION_ROUNDS });
  } catch {
    return null;
  }
  // A percent sign belongs to its number, with or without the space some languages put before it.
  const parts: FactPart[] = [];
  let from = 0;
  for (const match of sentence.matchAll(new RegExp(`${OPEN}(\\d+)${INDEX}(.*?)${CLOSE}( ?%)?`, 'g'))) {
    if (match.index > from) parts.push({ text: sentence.slice(from, match.index), number: false });
    const part: FactPart = { text: match[2] + (match[3] ?? ''), number: true };
    if (NAMES.has(formats[Number(match[1])] as (n: number) => string)) part.name = true;
    parts.push(part);
    from = match.index + match[0].length;
  }
  if (from < sentence.length) parts.push({ text: sentence.slice(from), number: false });
  return parts;
}

/** The sentence for a fact as plain text. */
export function factText(fact: StatsFact, names?: FactNames): string | null {
  return factParts(fact, names)?.map((part) => part.text).join('') ?? null;
}

function shuffled<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** The sentences of the facts, in a random order (the same fact is not shown twice in a row across a cycle). */
export function factTexts(facts: readonly StatsFact[], random: () => number = Math.random, names?: FactNames): string[] {
  return shuffled(facts.map((fact) => factText(fact, names)).filter((text): text is string => text !== null), random);
}

/** Every fact this client can word, in parts, in the order the relay sends them (grouped by what they are about). */
export function factLinesInOrder(facts: readonly StatsFact[], names?: FactNames): FactPart[][] {
  return facts.map((fact) => factParts(fact, names)).filter((parts): parts is FactPart[] => parts !== null);
}

/** The same as `factTexts`, in parts, for a line that sets its numbers apart. */
export function factLines(facts: readonly StatsFact[], random: () => number = Math.random, names?: FactNames): FactPart[][] {
  return shuffled(factLinesInOrder(facts, names), random);
}

/** What a fact is about: the facts page shows them under these headings, in this order. */
export const FACT_GROUPS = ['aim', 'shots', 'field', 'rounds', 'extras', 'bets'] as const;
export type FactGroup = (typeof FACT_GROUPS)[number];

const GROUP_OF: Record<FactGroup, readonly string[]> = {
  aim: ['shotsPerKill', 'leftField', 'planetCrash', 'holeShots', 'clash', 'firstTurn', 'maxPower', 'defaultPower', 'lowPower', 'selfHighClassic', 'selfHighHorizon', 'selfHighSolar', 'repeatMiss', 'swingbys', 'closeCall'],
  shots: ['powerUpShots', 'plasmaShots', 'piercingShots', 'previewShots', 'splitterShots', 'avgKillTurn', 'longestShot', 'sniper', 'fastestKill', 'bestHit', 'multiKill', 'bigKills', 'firstShotKill', 'seatAdvantage', 'comeback', 'extRiderShots'],
  field: ['topPlacement', 'planetsDestroyed', 'pickups', 'saves', 'intercepts', 'strayKills', 'anomalyShare', 'topAnomaly', 'blastShots', 'fusedShots', 'trickShotHits', 'armedShots', 'anomalyShotsPerKill', 'pinballSelfHits', 'pinballBumps', 'anomalyRoundLength', 'loopShare', 'loopCrossings', 'wallHits', 'planetsShattered', 'whiteHoleReturns', 'extPowerUpRounds', 'extAnomalyRounds', 'extAnomalyHits'],
  rounds: ['todayPlayers', 'dailyChallenge', 'weekTrend', 'weekend', 'rounds', 'quickRound', 'selfHitRounds', 'noWinner', 'horizonShare', 'solarShare', 'extensionShare', 'teamShare', 'avgHumans', 'soloVsCpu', 'spectated', 'cpuWins', 'cpuLevels', 'planetsEffect', 'grazes'],
  extras: ['firstBlood', 'bounties', 'revenges', 'topBonus', 'bonusPoints', 'dominations', 'posthumous', 'shutdowns', 'lastToFirst', 'ownGoals'],
  bets: ['tipRound', 'tipShot', 'tipUnderdog', 'tipStands', 'betPaid', 'betStake', 'betWin', 'betLoss'],
};

const GROUP_BY_ID = new Map(FACT_GROUPS.flatMap((group) => GROUP_OF[group].map((id) => [id, group] as const)));
const ORDER_BY_ID = new Map(FACT_GROUPS.flatMap((group) => GROUP_OF[group].map((id, i) => [id, i] as const)));

/** Every fact this client can word, under its heading: the headings in `FACT_GROUPS` order, none left empty. */
export function factsByGroup(facts: readonly StatsFact[], names?: FactNames): { group: FactGroup; lines: FactPart[][] }[] {
  const worded = facts.flatMap((fact) => {
    const parts = factParts(fact, names);
    return parts ? [{ fact, parts }] : [];
  });
  return FACT_GROUPS.map((group) => ({
    group,
    lines: worded
      // A fact the list does not know yet (a newer relay) goes with the rounds, after the known ones.
      .filter(({ fact }) => (GROUP_BY_ID.get(fact.id) ?? 'rounds') === group)
      .sort((a, b) => (ORDER_BY_ID.get(a.fact.id) ?? 99) - (ORDER_BY_ID.get(b.fact.id) ?? 99))
      .map(({ parts }) => parts),
  })).filter(({ lines }) => lines.length > 0);
}
