import type { CpuCandidate } from '../../sim/cpu-levels';
import { defineExtension } from '../registry';

/** How close (px) a shot may pass home before a careful pilot minds. */
const CAREFUL_MARGIN = 110;

/** The cost a careful pilot adds to a shot for passing its own ship closer than `CAREFUL_MARGIN`: it breaks ties between hits for the safer line and pushes misses away from home. */
export function carefulCost(candidate: Pick<CpuCandidate, 'selfClosest'>): number {
  return candidate.selfClosest < CAREFUL_MARGIN ? (CAREFUL_MARGIN - candidate.selfClosest) * 0.02 : 0;
}

/**
 * Example of CPU levels: two pilots, one who takes chances and one who does not. A level is plain numbers that tune the planner
 * (`plan`) on top of one of the game's three (`base`), and may add two pure hooks and lines to say. Nothing here searches for itself:
 * the planner does, and the level changes what it aims at, how hard it tries and what it counts as a good shot. Switch it on with
 * `?ext=pilots`, then pick the pilots where a seat's strength is chosen. An online room can seat them only when the relay's operator
 * named them: `EXTRA_CPU_LEVELS=pilots:daredevil,pilots:careful`. A client without the extension shows the seat's name and a neutral
 * label, and a host without it plays the seat as Newton.
 */
export default defineExtension({
  id: 'pilots',
  title: { de: 'Piloten', en: 'Pilots' },
  description: {
    de: 'Zwei CPU-Stufen: ein Draufgänger und ein Vorsichtiger.',
    en: 'Two CPU levels: a daredevil and a careful one.',
  },
  optIn: true,
  cpuLevels: [
    {
      id: 'daredevil',
      name: { de: 'Draufgänger', en: 'Daredevil' },
      hint: { de: 'Zielt ungenau, denkt wenig nach und streift die eigene Basis, wenn der Treffer lockt.', en: 'Aims loosely, thinks little and grazes its own base when the hit tempts.' },
      base: 'medium',
      plan: { angle: 6, power: 6, decay: 0.9, selfMargin: 0, optimizeHitPower: false, effort: 0.5, focus: 6 },
      // Goes for whoever is closest.
      chooseTarget: ({ enemies }) => enemies[0]?.id ?? null,
      // Likes a hard shot: among shots that hit, the more powerful one is the better.
      scoreShot: (_context, candidate) => (candidate.hit ? -candidate.aim.power / 200 : 0),
      banter: {
        nearMiss: [
          { de: 'Knapp, {name}! Beim nächsten Mal gehe ich noch dichter ran.', en: 'Close, {name}! Next time I go even closer.' },
          { de: 'Das war nur das Vorspiel, {name}.', en: 'That was only the warm-up, {name}.' },
        ],
        kill: [
          { de: 'Volles Risiko, {name}, volle Punkte.', en: 'Full risk, {name}, full reward.' },
          { de: 'Sag nicht, ich hätte nicht gewarnt, {name}.', en: 'Don’t say I didn’t warn you, {name}.' },
        ],
      },
    },
    {
      id: 'careful',
      name: { de: 'Vorsichtiger', en: 'Careful one' },
      hint: { de: 'Hält Abstand zur eigenen Basis, denkt gründlich nach und wartet auf den sicheren Treffer.', en: 'Keeps clear of its own base, thinks hard and waits for the safe hit.' },
      base: 'hard',
      plan: { angle: 1.5, power: 1.5, selfMargin: 120, powerFrugality: 0.004, lookahead: 8 },
      scoreShot: (_context, candidate) => carefulCost(candidate),
    },
  ],
});
