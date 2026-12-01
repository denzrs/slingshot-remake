import { defineExtension } from '../registry';

/**
 * Example of an extra for the Wertung: a hit from far away pays a bonus. A bonus (`bonuses`) is a pure function of a plain record of
 * the kill (`BonusContext`: who hit whom, the round and the turn, the shot's facts, the kills so far, the scores) that says whether the
 * kill earns it. It is paid beside the game's own extras (first blood, bounty, revenge …), shown in its own name and colour, and counted
 * in the round's report; the game's own points stay as they are. This one asks how far the shot's ship was from the victim's.
 *
 * Switch it on with `?ext=long-range`. An online game pays it only when the relay has been told about it
 * (`EXTRA_BONUSES=long-range:far-hit`) and every client at the table has the extension; otherwise the table plays without it.
 */

/** From this far on (field units, the field is 1280 wide) a hit counts as a long one. */
export const FAR = 700;

export default defineExtension({
  id: 'long-range',
  title: { de: 'Fernschuss', en: 'Long range' },
  description: {
    de: 'Ein Extra für die Wertung: Wer ein Schiff aus großer Entfernung trifft, bekommt Punkte obendrauf.',
    en: 'An extra for the scoring: hitting a ship from far away pays points on top.',
  },
  optIn: true,
  bonuses: [
    {
      id: 'far-hit',
      name: { de: 'Fernschuss', en: 'Long range' },
      hint: { de: 'Ein Treffer aus über der halben Feldbreite.', en: 'A hit from more than half the width of the field.' },
      color: '#7fd1ff',
      points: 150,
      // A shot that was not fired, but flew on from a defense, has no range of its own to praise.
      detect: ({ shot }) => !shot.stray && shot.distance >= FAR,
    },
  ],
});
