import { defineExtension } from '../../src/extensions/api';

/** An anomaly: a steady updraft on every shot of the match. */
export default defineExtension({
  id: 'example-updraft',
  title: { de: 'Aufwind', en: 'Updraft' },
  description: { de: 'Eine Anomalie: ein steter Aufwind trägt jeden Schuss.', en: 'An anomaly: a steady updraft carries every shot.' },
  anomalies: [{
    id: 'updraft',
    name: { de: 'Aufwind', en: 'Updraft' },
    hint: { de: 'Ein steter Wind schiebt jeden Schuss nach oben.', en: 'A steady wind pushes every shot upward.' },
    color: '#9be3ff',
    symbol(ctx, x, y, r) {
      ctx.beginPath();
      ctx.moveTo(x, y + r);
      ctx.lineTo(x, y - r);
      ctx.moveTo(x - r * 0.5, y - r * 0.4);
      ctx.lineTo(x, y - r);
      ctx.lineTo(x + r * 0.5, y - r * 0.4);
      ctx.stroke();
    },
    mechanic: {
      force: (_shot, pull) => {
        pull.ay -= 30;
      },
    },
  }],
});
