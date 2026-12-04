import { defineExtension } from '../../src/extensions/api';

/** A CPU level: a sharp, patient pilot built on Hard. */
export default defineExtension({
  id: 'example-pilots',
  title: { de: 'Beispiel-Piloten', en: 'Example pilots' },
  description: { de: 'Eine CPU-Stufe: scharf und geduldig.', en: 'A CPU level: sharp and patient.' },
  cpuLevels: [{
    id: 'ace',
    name: { de: 'Ass', en: 'Ace' },
    hint: { de: 'Zielt genau und wartet auf den sicheren Treffer.', en: 'Aims closely and waits for the safe hit.' },
    base: 'hard',
    plan: { angle: 1, power: 1, selfMargin: 100, lookahead: 8 },
    banter: { kill: [{ de: 'Sauber, {name}.', en: 'Clean, {name}.' }] },
  }],
});
