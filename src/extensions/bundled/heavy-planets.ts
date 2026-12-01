import { ClassicMatch } from '../../game';
import { defineExtension } from '../registry';

/**
 * Example of a mode: Classic's duel on a field whose planets all pull twice as hard. A mode extension builds a match of its
 * own, here a subclass of `ClassicMatch` (the Solar System is one too), and the launcher gets a card that plays it with the
 * player's own seats and rules. The CPUs plan with the world as it is, so they take the heavier planets into account.
 * Switch it on with `?ext=heavy-planets`.
 */

/** How many times as heavy every planet is. */
const HEAVY = 2;

export class HeavyPlanetsMatch extends ClassicMatch {
  startRound(): void {
    super.startRound();
    for (const planet of this.world.planets) planet.mass *= HEAVY;
  }
}

export default defineExtension({
  id: 'heavy-planets',
  title: { de: 'Schwere Planeten', en: 'Heavy planets' },
  description: {
    de: 'Ein Duell, in dem alle Planeten doppelt so stark ziehen.',
    en: 'A duel in which every planet pulls twice as hard.',
  },
  optIn: true,
  mode: {
    hint: { de: 'Alle Planeten ziehen doppelt so stark', en: 'Every planet pulls twice as hard' },
    create(settings) {
      const match = new HeavyPlanetsMatch(settings, {});
      match.newMatch();
      return match;
    },
  },
});
