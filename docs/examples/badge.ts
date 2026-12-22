import { defineExtension, setOnlineBadge } from '../../src/extensions/api';

/** A badge beside the player's name, which everybody in the room sees. */
export default defineExtension({
  id: 'example-badge',
  title: { de: 'Beispiel-Plakette', en: 'Example badge' },
  description: { de: 'Eine Plakette neben deinem Namen, die alle im Raum sehen.', en: 'A badge beside your name that everybody in the room sees.' },
  badges: [{ id: 'gold', name: { de: 'Gold', en: 'Gold' }, color: '#ffd27a', paths: ['M12 2 15 9h7l-5.5 4.5 2 7.5-6.500-4.5L5.500 21l2-7.500L2 9h7Z'] }],
  // Which one this player wears; `null` takes it off again.
  start: () => setOnlineBadge('example-badge:gold'),
});
