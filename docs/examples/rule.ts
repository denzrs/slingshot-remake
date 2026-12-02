import { defineExtension } from '../../src/extensions/api';

/** A rule: a switch on the rules page that adds a headwind to every shot. */
export default defineExtension({
  id: 'example-headwind',
  title: { de: 'Gegenwind', en: 'Headwind' },
  description: { de: 'Eine Regel: ein Schalter, der jeden Schuss gegen den Wind fliegen lässt.', en: 'A rule: a switch that makes every shot fly against the wind.' },
  rules: [{
    id: 'on',
    kind: 'flag',
    default: false,
    options: [],
    label: { de: 'Gegenwind', en: 'Headwind' },
    hint: { de: 'Ein Wind von rechts bremst jeden Schuss.', en: 'A wind from the right slows every shot.' },
    group: 'shots',
    mechanic: {
      force: (_shot, pull) => {
        pull.ax -= 20;
      },
    },
  }],
});
