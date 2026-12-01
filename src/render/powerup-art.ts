import { WORMHOLE } from '../sim/config';
import { pick, t, type Key, type LocalizedText } from '../platform/i18n';
import type { AnyPowerUp, ExtraPowerUp, PowerUpKind } from '../sim/powerups';

/**
 * Each power-up has a colour and a symbol of its own, so it reads at a glance on the field and in the HUD.
 * Gold is the splitter: the one that changes a shot in flight.
 */
export const POWER_UP_COLORS: Record<PowerUpKind, string> = {
  preview: '#3ff0ff',
  teleport: '#ff4fd8',
  splitter: '#ffd21f',
  antigravity: '#ff7a1a',
  shield: '#4dffb0',
  blackhole: '#b99cff',
  planetkiller: '#ff5c5c',
  nebula: '#9be7ff',
  piercing: '#dfe7f5',
  wormhole: '#4db8ff',
  defense: '#b4ff3c',
  plasma: '#22e4ff',
};

/** How a power-up of an extension looks and what it is called. */
export interface PowerUpLook {
  color: string;
  /** Draws the symbol centred on (x, y), about `r` in size, in the current stroke and fill style; the path is the symbol's to begin. */
  symbol(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void;
  name: LocalizedText;
}

const extraLooks = new Map<string, PowerUpLook>();

export function registerPowerUpLook(id: ExtraPowerUp, look: PowerUpLook): void {
  extraLooks.set(id, look);
}

export function unregisterPowerUpLook(id: string): void {
  extraLooks.delete(id);
}

/** The colour of a power-up, the game's own or an extension's (white for one that has no look). */
export const powerUpColor = (kind: AnyPowerUp): string => (kind in POWER_UP_COLORS ? POWER_UP_COLORS[kind as PowerUpKind] : extraLooks.get(kind)?.color ?? '#ffffff');

/** What a power-up is called in the language the game is in. */
export const powerUpName = (kind: AnyPowerUp): string => (kind in POWER_UP_COLORS ? t(`powerup.${kind}` as Key) : (extraLooks.get(kind) ? pick(extraLooks.get(kind)!.name) : kind));

/** The colour of the portals of the wormhole with this id (the palette starts over after the last colour). */
export const portalColor = (id: number): string => WORMHOLE.COLORS[id % WORMHOLE.COLORS.length];

/** Draws a power-up's symbol centred on (x, y), about `r` in size, in the current stroke and fill style. */
export function drawPowerUpSymbol(ctx: CanvasRenderingContext2D, kind: AnyPowerUp, x: number, y: number, r: number): void {
  const extra = extraLooks.get(kind);
  if (extra) {
    extra.symbol(ctx, x, y, r);
    return;
  }
  ctx.beginPath();
  if (kind === 'preview') {
    // An eye: the path of a shot, watched.
    ctx.moveTo(x - r, y);
    ctx.quadraticCurveTo(x, y - r * 0.95, x + r, y);
    ctx.quadraticCurveTo(x, y + r * 0.95, x - r, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'antigravity') {
    // A planet with its pull reversed: a small disc, and four arrows pushing outward.
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    for (const angle of [0.25, 0.75, 1.25, 1.75]) {
      const dx = Math.cos(angle * Math.PI);
      const dy = Math.sin(angle * Math.PI);
      ctx.moveTo(x + dx * r * 0.52, y + dy * r * 0.52);
      ctx.lineTo(x + dx * r, y + dy * r);
      // The arrowhead: two short strokes folded back from the tip.
      for (const wing of [-0.6, 0.6]) {
        ctx.moveTo(x + dx * r, y + dy * r);
        ctx.lineTo(x + dx * r * 0.72 - dy * wing * r * 0.28, y + dy * r * 0.72 + dx * wing * r * 0.28);
      }
    }
    ctx.stroke();
  } else if (kind === 'shield') {
    // A shield that turns shots away: flat top, sides curving to a point, a faint plate behind and a chevron on it.
    const shield = (): void => {
      ctx.moveTo(x - r * 0.8, y - r * 0.8);
      ctx.lineTo(x + r * 0.8, y - r * 0.8);
      ctx.quadraticCurveTo(x + r * 0.85, y + r * 0.3, x, y + r);
      ctx.quadraticCurveTo(x - r * 0.85, y + r * 0.3, x - r * 0.8, y - r * 0.8);
    };
    const alpha = ctx.globalAlpha;
    shield();
    ctx.globalAlpha = alpha * 0.28;
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    shield();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.42, y + r * 0.12);
    ctx.lineTo(x, y - r * 0.32);
    ctx.lineTo(x + r * 0.42, y + r * 0.12);
    ctx.stroke();
  } else if (kind === 'teleport') {
    // A portal: a ring with a bright core.
    ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'blackhole') {
    // A black hole: a solid core and three arms of matter winding in, each one closer and fainter than the last.
    const alpha = ctx.globalAlpha;
    ctx.arc(x, y, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    for (const [radius, from, fade] of [[0.52, 0.1, 1], [0.76, 0.85, 0.8], [1, 1.6, 0.6]] as const) {
      ctx.globalAlpha = alpha * fade;
      ctx.beginPath();
      ctx.arc(x, y, r * radius, Math.PI * from, Math.PI * (from + 1.25));
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
  } else if (kind === 'planetkiller') {
    // A planet broken in two: the halves drawn apart along a jagged crack, with debris in the gap.
    const rock = r * 0.85;
    const crack: Array<[number, number]> = [
      [0.25, -0.8],
      [-0.05, -0.3],
      [0.2, 0.05],
      [-0.1, 0.4],
      [-0.25, 0.8],
    ];
    const top = Math.atan2(-0.8, 0.25);
    const bottom = Math.atan2(0.8, -0.25);
    for (const side of [-1, 1]) {
      const dx = side * r * 0.14;
      ctx.beginPath();
      if (side < 0) ctx.arc(x + dx, y, rock, bottom, top + Math.PI * 2);
      else ctx.arc(x + dx, y, rock, top, bottom);
      const points = side < 0 ? crack : [...crack].reverse();
      for (const [px, py] of points) ctx.lineTo(x + dx + px * r, y + py * r);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.beginPath();
    for (const [px, py] of [[0.02, -0.55], [-0.04, 0.08], [0.03, 0.62]]) {
      ctx.moveTo(x + px * r + r * 0.09, y + py * r);
      ctx.arc(x + px * r, y + py * r, r * 0.09, 0, Math.PI * 2);
    }
    ctx.fill();
  } else if (kind === 'nebula') {
    // A cloud: one scalloped outline, filled faintly, with points of light inside it.
    const alpha = ctx.globalAlpha;
    const cloud = (): void => {
      ctx.moveTo(x - r * 0.72, y + r * 0.5);
      ctx.bezierCurveTo(x - r * 1.08, y + r * 0.5, x - r * 1.08, y - r * 0.12, x - r * 0.62, y - r * 0.1);
      ctx.bezierCurveTo(x - r * 0.68, y - r * 0.68, x + r * 0.16, y - r * 0.82, x + r * 0.3, y - r * 0.34);
      ctx.bezierCurveTo(x + r * 0.58, y - r * 0.62, x + r * 1.08, y - r * 0.3, x + r * 0.86, y + r * 0.12);
      ctx.bezierCurveTo(x + r * 1.12, y + r * 0.26, x + r * 1.02, y + r * 0.5, x + r * 0.74, y + r * 0.5);
      ctx.closePath();
    };
    cloud();
    ctx.globalAlpha = alpha * 0.25;
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    cloud();
    ctx.stroke();
    ctx.beginPath();
    for (const [px, py] of [[-0.12, -0.18], [0.4, 0.05], [-0.42, 0.22], [0.1, 0.28]]) {
      ctx.moveTo(x + px * r + r * 0.07, y + py * r);
      ctx.arc(x + px * r, y + py * r, r * 0.07, 0, Math.PI * 2);
    }
    ctx.fill();
  } else if (kind === 'wormhole') {
    // Two portals, alike, set diagonally and tilted to face each other: each a doorway ring with a second ring
    // inside it, like looking down a tunnel.
    ctx.save();
    for (const [dx, dy] of [[-0.52, 0.4], [0.52, -0.4]] as const) {
      const cx = x + dx * r;
      const cy = y + dy * r;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.36, r * 0.78, -0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha *= 0.55;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.16, r * 0.42, -0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha /= 0.55;
    }
    ctx.restore();
  } else if (kind === 'piercing') {
    // A round through armor plate: the plate broken where it went, splinters flying, the head out the far side.
    ctx.beginPath();
    ctx.moveTo(x, y - r * 0.95);
    ctx.lineTo(x, y - r * 0.34);
    ctx.moveTo(x, y + r * 0.34);
    ctx.lineTo(x, y + r * 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r * 0.45, y);
    ctx.moveTo(x + r * 0.3, y - r * 0.5);
    ctx.lineTo(x + r * 0.55, y - r * 0.75);
    ctx.moveTo(x + r * 0.3, y + r * 0.5);
    ctx.lineTo(x + r * 0.55, y + r * 0.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.35, y - r * 0.28);
    ctx.lineTo(x + r * 1.02, y);
    ctx.lineTo(x + r * 0.35, y + r * 0.28);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'defense') {
    // Three zones round a turret, the nearer ones bolder, and a missile climbing out through them. Everything
    // stays within a radius r of the middle, so the tile and the pickup ring never clip it.
    const alpha = ctx.globalAlpha;
    const lineWidth = ctx.lineWidth;
    const base = y + r * 0.62;
    ctx.lineWidth = lineWidth * 0.75;
    for (const [reach, fade] of [[0.9, 0.4], [0.62, 0.65], [0.34, 1]] as const) {
      ctx.globalAlpha = alpha * fade;
      ctx.beginPath();
      ctx.arc(x - r * 0.12, base, r * reach, Math.PI, 0);
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    // The turret on the ground, and the ground.
    ctx.beginPath();
    ctx.arc(x - r * 0.12, base, r * 0.14, Math.PI, 0);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.95, base);
    ctx.lineTo(x + r * 0.75, base);
    ctx.stroke();
    // The missile: a dart climbing away to the upper right.
    ctx.beginPath();
    ctx.moveTo(x + r * 0.62, y - r * 0.5);
    ctx.lineTo(x + r * 0.26, y - r * 0.4);
    ctx.lineTo(x + r * 0.4, y - r * 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.34, y - r * 0.28);
    ctx.lineTo(x - r * 0.04, y + r * 0.2);
    ctx.stroke();
  } else if (kind === 'plasma') {
    // A plasma blob: a lumpy cyan globule with a bright core and a spark off its rim.
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const rr = r * (0.62 + 0.12 * Math.sin(a * 3 + 0.8) + 0.06 * Math.sin(a * 5));
      if (i === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.8, y - r * 0.8);
    ctx.lineTo(x + r * 0.98, y - r * 0.98);
    ctx.stroke();
  } else if (kind === 'splitter') {
    ctx.moveTo(x, y + r);
    ctx.lineTo(x, y);
    ctx.moveTo(x, y);
    ctx.lineTo(x - r * 0.85, y - r);
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - r);
    ctx.moveTo(x, y);
    ctx.lineTo(x + r * 0.85, y - r);
    ctx.stroke();
  }
}
