import { SolarMatch } from '../../game';
import { createRng } from '../../sim/rng';
import { defineExtension } from '../registry';

/**
 * Example of planet styles and sun kinds: a Solar System whose planets are often glass-like prisms and whose sun is violet.
 *
 * A style says how a planet looks (`art`: drawn like one of the game's own, in every look, with a picture of your own laid over it),
 * where it turns up (`weight`: the share of planets it takes; 0, the default, never by itself) and what it plays like (`density`,
 * `durability`). A kind of sun is one of the game's (`from`) with the colours it changes. Neither changes a world by itself: a match
 * has to ask for them (`worldStyles`), so the worlds of every other seed stay as they are. This one asks in its mode.
 * Switch it on with `?ext=prism-worlds`. Online a room has them only when the relay's operator named them
 * (`EXTRA_PLANET_STYLES=prism-worlds:prism`, `EXTRA_SUN_KINDS=prism-worlds:violet`) and every client at the table has the extension.
 */

export default defineExtension({
  id: 'prism-worlds',
  title: { de: 'Prismenwelten', en: 'Prism worlds' },
  description: {
    de: 'Ein Sonnensystem mit Glasplaneten und einer violetten Sonne.',
    en: 'A solar system with glassy planets and a violet sun.',
  },
  optIn: true,
  planetStyles: [
    {
      id: 'prism',
      name: { de: 'Prisma', en: 'Prism' },
      hint: { de: 'Kühles Glas, dicht und zäh', en: 'Cool glass, dense and tough' },
      tints: ['#9fd8e6', '#b9b6f0', '#a8e6cf', '#e3b8f0'],
      // Every second planet in a match that asks for it.
      weight: 0.5,
      // The game draws a density from 0.75 to 1.3: a prism is denser, so it pulls harder than a rock of its size, and takes twice the hits when Unstable is on.
      density: { min: 1.1, max: 1.8 },
      durability: 2,
      art: {
        like: 'crystal',
        paint(ctx, { radius: r, seed }) {
          const rng = createRng(seed ^ 0x9e3779b9);
          // Facets: chords across the disc, thin and pale.
          ctx.lineWidth = Math.max(0.5, r * 0.03);
          for (let i = 0; i < 7; i++) {
            const a = rng() * Math.PI * 2;
            const b = a + 1.6 + rng() * 1.8;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            ctx.lineTo(Math.cos(b) * r, Math.sin(b) * r);
            ctx.strokeStyle = `rgba(255,255,255,${0.1 + rng() * 0.2})`;
            ctx.stroke();
          }
          // A band of spectrum across the lower half, as light does in a prism.
          const band = ctx.createLinearGradient(-r, -r * 0.2, r, r * 0.9);
          band.addColorStop(0, 'hsla(190,90%,70%,0)');
          band.addColorStop(0.35, 'hsla(260,90%,75%,0.35)');
          band.addColorStop(0.6, 'hsla(320,90%,75%,0.3)');
          band.addColorStop(1, 'hsla(50,90%,70%,0)');
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = band;
          ctx.fillRect(-r, -r, r * 2, r * 2);
        },
      },
    },
  ],
  sunKinds: [
    {
      id: 'violet',
      name: { de: 'Violett', en: 'Violet' },
      hint: { de: 'Ein heißer Stern in Violett', en: 'A hot star in violet' },
      from: 'blue',
      // Most suns of the mode's Solar System.
      weight: 0.9,
      ramp: [[50, 16, 110], [110, 40, 190], [170, 90, 240], [220, 170, 255], [250, 240, 255]],
      corona: [[230, 200, 255], [110, 50, 200]],
      glows: [['#8a4aff', '#38108a'], ['#b88aff', '#6a3ae8'], ['#f0e4ff', '#b48aff']],
      chromosphere: '#a06aff',
      core: ['#ffffff', '#dcc4ff', '#9a6aff'],
      loops: ['#7a3aff', '#b07aff', '#f2e8ff'],
      wash: '190,150,255',
      holo: '#c49aff',
    },
  ],
  mode: {
    hint: { de: 'Glasplaneten und eine violette Sonne', en: 'Glassy planets and a violet sun' },
    create(settings) {
      const match = new SolarMatch(settings, { worldStyles: { planets: ['prism-worlds:prism'], suns: ['prism-worlds:violet'] } });
      match.newMatch();
      return match;
    },
  },
});
