import { defineExtension } from '../../src/extensions/api';

/** A power-up: the next shot is lobbed, pushed upward all the way. */
export default defineExtension({
  id: 'example-lob',
  title: { de: 'Lobschuss', en: 'Lob shot' },
  description: { de: 'Ein Power-up: der nächste Schuss wird nach oben gedrückt.', en: 'A power-up: the next shot is pushed upward.' },
  powerUps: [{
    id: 'lob',
    weight: 0.5,
    name: { de: 'Lobschuss', en: 'Lob shot' },
    color: '#ffb36b',
    symbol(ctx, x, y, r) {
      ctx.beginPath();
      ctx.arc(x, y + r * 0.4, r * 0.9, Math.PI, 0);
      ctx.stroke();
    },
    mechanic: {
      force: (_shot, pull) => {
        pull.ay -= 25;
      },
    },
  }],
});
