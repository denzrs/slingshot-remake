import { ClassicMatch } from '../../src/game';
import type { VolleyShot } from '../../src/sim/volley';
import { defineExtension } from '../../src/extensions';

/** A game mode: Classic where a hit pays three times. It changes the scoring and nothing about a flight. */
export class TripleMatch extends ClassicMatch {
  protected killPoints(vs: VolleyShot): ReturnType<ClassicMatch['killPoints']> {
    const hit = super.killPoints(vs);
    return { ...hit, points: hit.points * 3 };
  }
}

export default defineExtension({
  id: 'example-triple',
  title: { de: 'Dreifache Beute', en: 'Triple stakes' },
  description: { de: 'Ein Spielmodus: jeder Treffer zählt dreifach.', en: 'A game mode: every hit pays three times.' },
  gameModes: [{
    id: 'triple',
    title: { de: 'Dreifache Beute', en: 'Triple stakes' },
    hint: { de: 'Jeder Treffer zählt dreifach', en: 'Every hit pays three times' },
    family: 'classic',
    create: (settings, options) => new TripleMatch(settings, options),
  }],
});
