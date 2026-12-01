import type { CpuPowerUpContext } from '../../sim/powerups';
import { defineExtension } from '../registry';

/** The ghost's colour: the pickup, its trail of sparks and the rings. */
const LILAC = '#c9b8ff';

/** Whether a planet stands on the straight line between two ships: a ghost shot flies through it, a plain one has to go round. */
export function planetOnLine(world: CpuPowerUpContext['world'], from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const span = dx * dx + dy * dy;
  return world.planets.some((planet) => {
    const along = span ? Math.max(0, Math.min(1, ((planet.x - from.x) * dx + (planet.y - from.y) * dy) / span)) : 0;
    return Math.hypot(from.x + along * dx - planet.x, from.y + along * dy - planet.y) < planet.radius;
  });
}

/**
 * When a CPU arms the ghost shot: when its plain plan found nothing to hit, or, if it is a good enough pilot to see it, when a planet stands
 * on the straight line to the nearest enemy, so the ghost saves it the detour. Kepler (easy) only thinks of it when it is stuck.
 */
export function ghostWanted({ world, shooter, level, enemies, plain }: CpuPowerUpContext): boolean {
  if (plain.blind) return true;
  if (level === 'easy' || !enemies.length) return false;
  const from = world.ships[shooter];
  const nearest = enemies.map((i) => world.ships[i]).sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0];
  return planetOnLine(world, from, nearest);
}

/**
 * Example of a power-up: the ghost shot. It lies on the field like the game's own, a key arms it, and the next shot flies through
 * planets as if they were not there (ships and black holes still stop it). What it does is a `hit` mechanic that acts only in
 * the shot that carries it; how it looks is a colour and a symbol drawn in the field's own style.
 * A CPU holds it back and arms it when a planet blocks its line (`cpu`). Switch it on with `?ext=ghost-shot`, then choose it among the power-ups in the rules (it is off by default, as every
 * power-up of an extension is). An online room lays it only when the relay has been told about it: `EXTRA_POWER_UPS=ghost-shot:ghost`.
 *
 * It also shows how a power-up gets effects and sounds (`effects`, `sounds`; `docs/extensions.md`): a pickup of its own that replaces
 * the game's burst and chirp, a puff where the shot leaves, a ring where it slips through a planet (the mechanic only leaves a
 * note, `shot.note`, which the display turns into the ring), and a sigh where it fades out.
 */
export default defineExtension({
  id: 'ghost-shot',
  title: { de: 'Geisterschuss', en: 'Ghost shot' },
  description: {
    de: 'Ein Power-up: der nächste Schuss fliegt durch Planeten.',
    en: 'A power-up: the next shot flies through planets.',
  },
  optIn: true,
  // A page of the help (Hilfe → Erweiterungen) with a scene of the power-up.
  helpPages: [
    {
      id: 'ghost',
      title: { de: 'Geisterschuss', en: 'Ghost shot' },
      body: [
        { kind: 'paragraph', text: { de: 'Der Geisterschuss liegt wie die anderen Power-ups auf dem Feld. Du sammelst ihn mit einem nahen Schuss ein und hältst ihn bereit.', en: 'The ghost shot lies on the field like the other power-ups. You collect it with a shot that passes close and hold it ready.' } },
        { kind: 'list', items: [
          { de: 'Aktiviere ihn vor dem Schuss, dann trägt ihn der nächste Schuss.', en: 'Activate it before you fire; the next shot carries it.' },
          { de: 'Planeten lenken diesen Schuss nicht ab und stoppen ihn nicht.', en: 'Planets neither bend nor stop this shot.' },
          { de: 'Ein Schiff oder ein schwarzes Loch beendet den Flug wie sonst.', en: 'A ship or a black hole ends the flight as usual.' },
        ] },
        { kind: 'preview', powerUp: 'ghost', caption: { de: 'Mit und ohne Geisterschuss', en: 'With and without the ghost shot' } },
      ],
    },
  ],
  sounds: {
    // Tones and noise, as the game's own sounds are made: nothing to bundle.
    take: { tones: [{ from: 420, to: 840, dur: 0.22, vol: 0.06, type: 'sine' }, { from: 630, to: 1260, dur: 0.3, vol: 0.05, type: 'triangle', at: 0.08 }], hiss: [{ dur: 0.25, vol: 0.05, from: 5000, to: 900 }] },
    leave: { tones: [{ from: 300, to: 180, dur: 0.25, vol: 0.05, type: 'sine' }], hiss: [{ dur: 0.3, vol: 0.06, from: 3000, to: 400 }] },
    pass: { tones: [{ from: 700, to: 350, dur: 0.16, vol: 0.04, type: 'triangle' }] },
    fade: { tones: [{ from: 520, to: 200, dur: 0.4, vol: 0.04, type: 'sine' }] },
  },
  powerUps: [
    {
      id: 'ghost',
      weight: 0.5,
      name: { de: 'Geisterschuss', en: 'Ghost shot' },
      color: LILAC,
      // A CPU keeps it back until a planet is in the way (see `ghostWanted`), then plans its shot again flying through planets.
      cpu: { wantsToArm: ghostWanted },
      // For the help (Hilfe → Power-ups aus Erweiterungen): what it does in a few sentences, and a scene of its own: a planet right on the line
      // between the ships, which the plain shot runs into and the ghost shot slips through.
      help: {
        de: 'Der nächste Schuss fliegt durch Planeten, als wären sie nicht da. Schiffe und schwarze Löcher stoppen ihn weiterhin. Gut, wenn ein Planet direkt zwischen dir und dem Gegner steht.',
        en: 'Your next shot flies through planets as if they were not there. Ships and black holes still stop it. Good when a planet stands right between you and your opponent.',
      },
      preview(scene) {
        scene.ships({ x: 130, y: 400 }, { x: 1150, y: 400 });
        scene.planet(640, 400, 70, 'rocky');
        scene.shot({ angle: 0, power: 50, plain: true });
        scene.shot({ angle: 0, power: 50 });
      },
      mechanic: {
        hit: (shot, contact) => {
          if (contact.kind !== 'planet') return false;
          // `hit` is asked on every step the shot is inside: it notes the way in once (a plain record the display may use, never read here).
          const inside = shot.memory('ghost-shot', () => ({ planet: -1, at: -1 }));
          if (inside.planet !== contact.index || shot.time - inside.at > 0.1) shot.note('through');
          inside.planet = contact.index;
          inside.at = shot.time;
          return true;
        },
      },
      effects: {
        spawn: (fx, at) => fx.ring(at.x, at.y, LILAC, { radius: 40, life: 0.4, inward: true }),
        pickup(fx, taken) {
          // Replaces the game's own burst and chirp: a streak from the pickup to the ship, and a ring round the ship.
          fx.beam(taken.x, taken.y, taken.ship.x, taken.ship.y, LILAC, { life: 0.35 });
          fx.ring(taken.ship.x, taken.ship.y, LILAC, { radius: 60, life: 0.5 });
          fx.ring(taken.x, taken.y, taken.color, { radius: 36, life: 0.35, inward: true });
          fx.burst(taken.x, taken.y, LILAC, { count: 24, speed: 220, life: 0.8 });
          fx.callout({ de: 'Geisterschuss', en: 'Ghost shot' }, taken.ship.x, taken.ship.y, LILAC, { up: 30 });
          fx.sound('take');
          return 'replace';
        },
        fade(fx, at) {
          fx.burst(at.x, at.y, LILAC, { count: 10, speed: 90, size: 'small' });
          fx.sound('fade', { volume: 0.7 });
        },
        fire(fx, shot) {
          fx.ring(shot.x, shot.y, LILAC, { radius: 28, life: 0.3 });
          fx.burst(shot.x, shot.y, LILAC, { count: 8, speed: 120, size: 'small' });
          fx.sound('leave');
        },
        note(fx, note) {
          if (note.kind !== 'through') return;
          fx.ring(note.x, note.y, LILAC, { radius: 22, life: 0.35 });
          fx.burst(note.x, note.y, LILAC, { count: 6, speed: 80, size: 'small' });
          fx.sound('pass');
        },
        end(fx, shot) {
          fx.burst(shot.x, shot.y, LILAC, { count: 10, speed: 100, size: 'small', life: 0.6 });
        },
      },
      symbol(ctx, x, y, r) {
        // A sheet with a round head and a wavy hem, and two eyes.
        ctx.beginPath();
        ctx.moveTo(x - r * 0.8, y + r * 0.8);
        ctx.lineTo(x - r * 0.8, y - r * 0.1);
        ctx.arc(x, y - r * 0.1, r * 0.8, Math.PI, 0);
        ctx.lineTo(x + r * 0.8, y + r * 0.8);
        ctx.lineTo(x + r * 0.4, y + r * 0.5);
        ctx.lineTo(x, y + r * 0.8);
        ctx.lineTo(x - r * 0.4, y + r * 0.5);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x - r * 0.3, y - r * 0.2, r * 0.14, 0, Math.PI * 2);
        ctx.arc(x + r * 0.3, y - r * 0.2, r * 0.14, 0, Math.PI * 2);
        ctx.fill();
      },
    },
  ],
});
