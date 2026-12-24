import { pick, type LocalizedText } from '../platform/i18n';
import { playSound } from '../platform/sound-registry';
import type { Effects } from './effects';

/**
 * What an extension's effect handlers get to draw with, in place of the whole `Effects`: a few pieces in field units and a colour,
 * each within a budget. Everything here is cosmetic and display-side: it never touches the match, so it cannot put an online game
 * out of step, and it costs nothing in a frame in which no handler runs.
 */
export interface Fx {
  /** Sparks thrown out from (x, y). `count` up to 60, `speed` the fastest a spark flies (field units a second, up to 600). Drawn only with particles on. */
  burst(x: number, y: number, color: string, options?: { count?: number; speed?: number; size?: 'small' | 'medium' | 'large'; life?: number }): void;
  /** A ring that grows from (x, y) to `radius` (up to 300) in `life` seconds (up to 2), or closes in on it with `inward`. */
  ring(x: number, y: number, color: string, options?: { radius?: number; life?: number; inward?: boolean }): void;
  /** A blast of light that grows and dies away: `size` across (up to 300). Drawn only with particles on. */
  flash(x: number, y: number, color: string, options?: { size?: number; life?: number }): void;
  /** A bright line from one point to another that fades. */
  beam(fromX: number, fromY: number, toX: number, toY: number, color: string, options?: { life?: number }): void;
  /** Floating text; `up` lifts it towards the top of the screen (negative: below). A text in both languages is shown in the game's. */
  callout(text: string | LocalizedText, x: number, y: number, color: string, options?: { big?: boolean; up?: number }): void;
  /** Shakes the field, 0 to 1 (the game's own blasts are 0.2 to 1); left out when the player wants less motion. */
  shake(amount: number): void;
  /** Plays a sound registered by this extension (`sounds` in the extension) by its name, without the extension's id; at `volume` 0 to 1 of its own. */
  sound(name: string, options?: { volume?: number }): void;
}

/** What one frame of one kind of effect may add: a handler that fires for every one of forty shots cannot flood the field. */
export const FX_BUDGET = { sparks: 240, rings: 24, flashes: 12, beams: 12, callouts: 6 } as const;

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (n: unknown, min: number, max: number, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
const point = (x: unknown, y: unknown): boolean => typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y);
const colorOf = (color: unknown): string => (typeof color === 'string' && HEX.test(color) ? color : '#ffffff');

/** An `Fx` for one extension, spending from `budget`, which `refill` fills again (once a frame). Sounds are named under `extensionId`. */
export function createFx(effects: Effects, extensionId: string, audible: () => boolean): { fx: Fx; refill(): void } {
  const spent = { sparks: 0, rings: 0, flashes: 0, beams: 0, callouts: 0 };
  const fx: Fx = {
    burst(x, y, color, options = {}) {
      if (!point(x, y)) return;
      const count = Math.floor(clamp(options.count, 1, 60, 16));
      if (spent.sparks + count > FX_BUDGET.sparks) return;
      spent.sparks += count;
      const speed = clamp(options.speed, 10, 600, 200);
      effects.burst(x, y, count, speed * 0.25, speed, colorOf(color), options.size === 'small' || options.size === 'large' ? options.size : 'medium', 0, 0, options.life === undefined ? undefined : clamp(options.life, 0.1, 3, 0.8));
    },
    ring(x, y, color, options = {}) {
      if (!point(x, y) || spent.rings >= FX_BUDGET.rings) return;
      spent.rings++;
      effects.ring(x, y, clamp(options.radius, 4, 300, 60), clamp(options.life, 0.1, 2, 0.5), colorOf(color), options.inward === true);
    },
    flash(x, y, color, options = {}) {
      if (!point(x, y) || spent.flashes >= FX_BUDGET.flashes) return;
      spent.flashes++;
      effects.blast(x, y, clamp(options.size, 8, 300, 80), clamp(options.life, 0.1, 2, 0.6), colorOf(color));
    },
    beam(fromX, fromY, toX, toY, color, options = {}) {
      if (!point(fromX, fromY) || !point(toX, toY) || spent.beams >= FX_BUDGET.beams) return;
      spent.beams++;
      effects.beam(fromX, fromY, toX, toY, colorOf(color), clamp(options.life, 0.1, 2, 0.4));
    },
    callout(text, x, y, color, options = {}) {
      if (!point(x, y) || spent.callouts >= FX_BUDGET.callouts) return;
      const line = typeof text === 'string' ? text : (text ? pick(text) : undefined);
      if (typeof line !== 'string' || !line) return;
      spent.callouts++;
      effects.callout('extension', line.slice(0, 40), x, y, colorOf(color), options.big === true, clamp(options.up, -200, 200, 0));
    },
    shake(amount) {
      effects.jolt(clamp(amount, 0, 1, 0) * 11);
    },
    sound(name, options = {}) {
      if (audible()) playSound(`${extensionId}:${name}`, options.volume);
    },
  };
  return { fx, refill: () => { spent.sparks = spent.rings = spent.flashes = spent.beams = spent.callouts = 0; } };
}
