import { PHYSICS } from './config';
import { registerMechanic } from './mechanics';

/**
 * The game's own mechanics that hang on the step instead of being written into it. The rest of the step (plasma, clouds,
 * edges, hits) is still written into it: those run in every flight that has them, and measured as hooks they cost about a tenth
 * more where a cloud is on the field, for nothing a mechanic from outside needs. They move over when somebody has to touch them.
 */

/**
 * Sudden death: the enemy ships pull the shot in, a little harder each pass. Not its own ship, not a teammate, not one it
 * is spared from.
 */
registerMechanic({
  id: 'ship-pull',
  applies: (shot) => shot.world.ships.some((s) => s.pull),
  force(shot, pull) {
    const { ships } = shot.world;
    const { G } = PHYSICS;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.pull || !s.alive || i === shot.shooter || (s.team != null && s.team === ships[shot.shooter]?.team) || shot.spare.includes(i)) continue;
      const dx = s.x - shot.x;
      const dy = s.y - shot.y;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const a = (G * s.pull) / d2;
      pull.ax += (a * dx) / d;
      pull.ay += (a * dy) / d;
    }
  },
}, 'game');
