import { rgba } from '../../render/color';
import { hullPath } from '../../render/ship';
import { defineExtension } from '../registry';

/**
 * Example of a look: a radar screen. It extends the engraved look (`extends: 'classic'`), so every planet, hole and effect is
 * drawn as there, and draws only three elements itself: the backdrop (a grid and range rings, painted once when the plate is
 * built, so a frame pays nothing for it), the ships (an outline, as a radar paints a contact) and the shot (a small cross).
 * Choose it in Settings → Graphics, or look at it beside the others on `/dev/looks.html?ext=radar-look`.
 * Switch it on with `?ext=radar-look`. It is a choice of one device: it changes pixels only, and no other player sees it.
 */

/** The green of the grid and the range rings: a radar's own, whatever colours the players have. */
const GRID = '#6fe3c8';

export default defineExtension({
  id: 'radar-look',
  title: { de: 'Radarschirm', en: 'Radar screen' },
  description: {
    de: 'Eine Grafik: das Feld als Radarschirm, mit Gitter, Entfernungsringen und Schiffen als Umriss.',
    en: 'A look: the field as a radar screen, with a grid, range rings and ships drawn as outlines.',
  },
  optIn: true,
  looks: [
    {
      id: 'scope',
      title: { de: 'Radar', en: 'Radar' },
      extends: 'classic',
      painter: {
        note: 'Radar screen: the engraved plan with a grid and range rings, ships as outlines and shots as crosses.',
        backdropArt: (ctx, w, h) => {
          ctx.save();
          ctx.strokeStyle = rgba(GRID, 0.07);
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 48) {
            ctx.moveTo(x + 0.5, 0);
            ctx.lineTo(x + 0.5, h);
          }
          for (let y = 0; y <= h; y += 48) {
            ctx.moveTo(0, y + 0.5);
            ctx.lineTo(w, y + 0.5);
          }
          ctx.stroke();
          ctx.strokeStyle = rgba(GRID, 0.12);
          ctx.beginPath();
          for (let r = Math.min(w, h) / 6; r < Math.hypot(w, h) / 2; r += Math.min(w, h) / 6) {
            ctx.moveTo(w / 2 + r, h / 2);
            ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
          }
          ctx.stroke();
          ctx.restore();
        },
        ship: (ctx, color, time, thrust) => {
          hullPath(ctx);
          ctx.fillStyle = rgba(color, 0.18);
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          if (thrust > 0) {
            const flicker = 0.7 + 0.3 * Math.sin(time * 29);
            ctx.beginPath();
            ctx.moveTo(-12, 0);
            ctx.lineTo(-13 - 7 * thrust * flicker, 0);
            ctx.stroke();
          }
        },
        shot: (ctx, x, y, color) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x - 4, y);
          ctx.lineTo(x + 4, y);
          ctx.moveTo(x, y - 4);
          ctx.lineTo(x, y + 4);
          ctx.stroke();
        },
      },
    },
  ],
});
