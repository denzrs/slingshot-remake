import { defineExtension } from '../registry';

/**
 * Example of an anomaly: a crosswind. An anomaly is a rule of the whole match, chosen in the anomalies menu beside the game's own
 * (it is never on by itself). What it does is a `force` mechanic that acts in every shot of a match that chose it: here a steady push
 * to the right that every planet's pull has to be added to. The CPUs plan their shots with the same physics, so they allow for it.
 * Switch it on with `?ext=crosswind`. An online room lays it only when the relay has been told about it
 * (`EXTRA_ANOMALIES=crosswind:wind`) and every client at the table has the extension.
 *
 * It also shows an effect on an anomaly's alarm (`effects.alert`): streaks sweep across the field to the right, with a gust of noise.
 */

/** The push on a shot, in the field's own units of acceleration. */
const WIND = 45;

export default defineExtension({
  id: 'crosswind',
  title: { de: 'Seitenwind', en: 'Crosswind' },
  description: {
    de: 'Eine Anomalie: ein steter Wind schiebt jeden Schuss nach rechts.',
    en: 'An anomaly: a steady wind pushes every shot to the right.',
  },
  optIn: true,
  // A page of the help (Hilfe → Erweiterungen) with a scene of the anomaly.
  helpPages: [
    {
      id: 'wind',
      title: { de: 'Seitenwind', en: 'Crosswind' },
      body: [
        { kind: 'paragraph', text: { de: 'Wähle Seitenwind unter den Anomalien der Regeln. Dann weht ein gleichmäßiger Wind von links nach rechts über das ganze Feld.', en: 'Choose Crosswind among the anomalies in the rules. A steady wind then blows from left to right across the whole field.' } },
        { kind: 'list', items: [
          { de: 'Er wirkt auf jeden Schuss, vom Start bis zum Ende des Flugs.', en: 'It acts on every shot, from the start to the end of the flight.' },
          { de: 'Je länger ein Schuss fliegt, desto weiter treibt er ab.', en: 'The longer a shot flies, the further it drifts.' },
          { de: 'Die CPU-Gegner kennen den Wind und zielen mit ein.', en: 'CPU opponents know the wind and aim with it in mind.' },
        ] },
        { kind: 'preview', anomaly: 'wind', caption: { de: 'Mit und ohne Seitenwind', en: 'With and without the crosswind' } },
      ],
    },
  ],
  sounds: {
    gust: { hiss: [{ dur: 1.2, vol: 0.08, from: 700, to: 2600 }, { dur: 0.9, vol: 0.05, from: 2600, to: 500, at: 0.6 }] },
  },
  anomalies: [
    {
      id: 'wind',
      name: { de: 'Seitenwind', en: 'Crosswind' },
      hint: { de: 'Ein steter Wind schiebt jeden Schuss nach rechts.', en: 'A steady wind pushes every shot to the right.' },
      color: '#7fd6c2',
      // For the help (Hilfe → Anomalien): what it does in a few sentences, and a scene of its own: the plain shot hits, the one in the wind drifts past.
      help: {
        de: 'Das gilt für jeden Flug, auch für deine eigenen Schüsse und die der CPU. Plane vor: ziele links vom Ziel, und rechne bei weiten Schüssen mit mehr Abdrift.',
        en: 'It acts in every flight, your own shots and the CPU\'s too. Plan ahead: aim to the left of your target, and allow for more drift on long shots.',
      },
      preview(scene) {
        scene.ships({ x: 130, y: 640 }, { x: 900, y: 320 });
        scene.shot({ angle: 22.6, power: 50, plain: true });
        scene.shot({ angle: 22.6, power: 50 });
      },
      effects: {
        alert(fx, field) {
          for (const row of [0.22, 0.4, 0.58, 0.76]) fx.beam(0, field.height * row, field.width, field.height * row, '#7fd6c2', { life: 1 });
          fx.callout({ de: 'Seitenwind →', en: 'Crosswind →' }, field.width / 2, field.height * 0.18, '#7fd6c2', { big: true });
          fx.sound('gust');
        },
      },
      mechanic: {
        force: (_shot, pull) => {
          pull.ax += WIND;
        },
      },
      symbol(ctx, x, y, r) {
        // Three streaks blowing to the right, each ending in a small curl.
        for (const dy of [-0.55, 0, 0.55]) {
          ctx.beginPath();
          ctx.moveTo(x - r, y + dy * r);
          ctx.lineTo(x + r * 0.5, y + dy * r);
          ctx.arc(x + r * 0.5, y + dy * r - r * 0.2, r * 0.2, Math.PI / 2, -Math.PI, true);
          ctx.stroke();
        }
      },
    },
  ],
});
