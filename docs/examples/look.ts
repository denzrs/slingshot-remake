import { defineExtension } from '../../src/extensions/api';

/** A look: the engraved plan with a warm wash over the sky. */
export default defineExtension({
  id: 'example-looks',
  title: { de: 'Warme Looks', en: 'Warm looks' },
  description: { de: 'Ein Look: der gravierte Plan mit warmem Himmel.', en: 'A look: the engraved plan with a warm sky.' },
  looks: [{
    id: 'ember',
    title: { de: 'Glut', en: 'Ember' },
    extends: 'classic',
    painter: {
      note: 'The engraved plan with a warm wash over the sky.',
      backdropArt: (ctx, w, h) => {
        ctx.save();
        ctx.fillStyle = 'rgba(255, 120, 60, 0.08)';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      },
    },
  }],
});
