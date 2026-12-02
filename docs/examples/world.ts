import { defineExtension } from '../../src/extensions/api';

/** A kind of planet: dense and tough, drawn like a rocky world in every look. */
export default defineExtension({
  id: 'example-worlds',
  title: { de: 'Glutwelten', en: 'Ember worlds' },
  description: { de: 'Ein Planetenstil: dicht und zäh.', en: 'A planet style: dense and tough.' },
  planetStyles: [{
    id: 'ember',
    name: { de: 'Glut', en: 'Ember' },
    hint: { de: 'Dichte, zähe Felsen', en: 'Dense, tough rock' },
    tints: ['#e07a4a', '#c65a3a'],
    weight: 0.3,
    density: { min: 1.1, max: 1.6 },
    durability: 2,
    art: { like: 'rocky' },
  }],
});
