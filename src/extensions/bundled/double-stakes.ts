import { ClassicMatch } from '../../game';
import type { VolleyShot } from '../../sim/volley';
import { defineExtension } from '../registry';

/**
 * Example of a game mode that plays in rooms: Classic's duel in which every hit pays double. A game mode is the identity of a room,
 * so it is offered in the setup and create-room pagers beside Classic, Event Horizon and the Solar System, and a room plays it online:
 * the host runs this match and the guests follow its state. It changes what is scored, never how a shot flies, and it keeps no state of
 * its own, so the snapshot the match already sends says everything a guest needs. Switch it on with `?ext=double-stakes`; a relay lays
 * a room of it only when its operator named `double-stakes:stakes` in `EXTRA_GAME_MODES`.
 */
export class DoubleStakesMatch extends ClassicMatch {
  protected killPoints(vs: VolleyShot): ReturnType<ClassicMatch['killPoints']> {
    const hit = super.killPoints(vs);
    return { ...hit, points: hit.points * 2 };
  }
}

export default defineExtension({
  id: 'double-stakes',
  title: { de: 'Doppelte Beute', en: 'Double stakes' },
  description: {
    de: 'Ein Spielmodus für Räume, in dem jeder Treffer doppelt zählt.',
    en: 'A game mode for rooms in which every hit pays double.',
  },
  optIn: true,
  gameModes: [{
    id: 'stakes',
    title: { de: 'Doppelte Beute', en: 'Double stakes' },
    hint: { de: 'Jeder Treffer zählt doppelt', en: 'Every hit pays double' },
    family: 'classic',
    create: (settings, options) => new DoubleStakesMatch(settings, options),
  }],
});
