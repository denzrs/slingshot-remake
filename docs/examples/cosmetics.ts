import { defineExtension } from '../../src/extensions/api';

/** Cosmetics other players see online: an avatar and a room colour. */
export default defineExtension({
  id: 'example-cosmetics',
  title: { de: 'Beispiel-Abzeichen', en: 'Example badges' },
  description: { de: 'Ein Avatar und eine Raumfarbe, die andere Spieler online sehen.', en: 'An avatar and a room colour that other players see online.' },
  avatars: [{
    id: 'comet',
    name: { de: 'Komet', en: 'Comet' },
    paths: ['M3 21 12 12', 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z'],
  }],
  roomColors: [{ id: 'ember', name: { de: 'Glut', en: 'Ember' }, color: '#ff7a3c' }],
});
