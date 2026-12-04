import { defineExtension } from '../../src/extensions/api';

/** An extra for the scoring: a hit from close by pays on top. */
export default defineExtension({
  id: 'example-bonus',
  title: { de: 'Nahschuss', en: 'Point blank' },
  description: { de: 'Ein Extra für die Wertung: ein Treffer aus nächster Nähe.', en: 'An extra for the scoring: a hit from close by.' },
  bonuses: [{
    id: 'close',
    name: { de: 'Nahschuss', en: 'Point blank' },
    hint: { de: 'Ein Treffer aus weniger als einem Fünftel der Feldbreite.', en: 'A hit from less than a fifth of the field width.' },
    color: '#ff8f8f',
    points: 50,
    detect: ({ shot }) => !shot.stray && shot.distance < 256,
  }],
});
