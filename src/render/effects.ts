import { COLORS, DEBRIS, FIELD, FONTS, PHYSICS, SUDDEN_DEATH, type Debris } from '../sim/config';
import type { Falling } from '../game';
import type { BlackHole, World } from '../sim/physics';
import { rgba } from './color';
import type { Scar } from './planet-common';
import type { EffectStyle } from './looks/painter';
import { fillTextUpright, strokeTextUpright, uprightFrame } from './orientation';

type SparkTier = 'large' | 'medium' | 'small';

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  drag: number;
  tier: SparkTier;
  /** A number of its own, for a look that gives each spark a shape or a spin. */
  seed: number;
  /** Seconds left before the spark is gone; sparks without one drift on until the round ends. */
  life?: number;
  /** Matter on its way into a hole: only a horizon stops it, so it does not break up on the body it came from. */
  falling?: boolean;
}

interface GravityBody {
  x: number;
  y: number;
  radius: number;
}

const NO_SPARKS: readonly Spark[] = [];
const MAX_SPARKS = 1800;
/** A spark's drag at low debris; the debris setting scales it down from there. */
const SPARK_DRAG = 0.12;
const MAX_MOTES = 240;
/** Debris that drifts this far from the middle of the field is gone for good: nothing pulls it back. */
const DEBRIS_RANGE = 1000;
/** The fastest a power-up's pieces fly on their way to the ship. */
const MOTE_SPEED = 900;

/** A piece of a power-up that burst open, on its way to the ship that took it. */
interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  size: number;
  color: string;
  /** Seconds of free flight before the piece turns towards the ship. */
  burst: number;
  age: number;
  target: { x: number; y: number };
}

interface Ring {
  x: number;
  y: number;
  radius: number;
  life: number;
  max: number;
  color: string;
  /** Contracting instead of expanding. */
  inward: boolean;
}

/** A fireball: a blast of light that grows and dies away where something exploded. */
interface Blast {
  x: number;
  y: number;
  /** Width in field units at its fullest. */
  size: number;
  life: number;
  max: number;
  color: string;
  seed: number;
}

/** A bright line that fades: the streak of a teleport. */
interface Beam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  max: number;
  color: string;
}

/** A plasma beam that burns for a moment: the planet killer's laser, drawn far wider than a teleport streak. */
interface Laser {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  max: number;
  color: string;
  /** Half-width in field units at full strength. */
  width: number;
}

/** A ship the supernova has doomed: it stands on, heating up, until the shockwave gets to it (`at`, seconds into the blast). */
interface Doomed {
  x: number;
  y: number;
  angle: number;
  color: string;
  at: number;
  done: boolean;
}

/** A planet the supernova's shockwave shatters when it gets there (`at`, seconds into the blast). */
interface DoomedPlanet {
  x: number;
  y: number;
  radius: number;
  color: string;
  at: number;
  done: boolean;
}

/** A supernova under way: its core, two shockwaves sweeping the field, and the ships and planets waiting for them. */
export interface Nova {
  x: number;
  y: number;
  age: number;
  doomed: Doomed[];
  planets: DoomedPlanet[];
}

/** Callouts are drawn at least this big on screen, in pixels per field unit: below it the text is scaled up. */
const CALLOUT_MIN_SCALE = 0.8;

/** How long a supernova's light lasts on the field (s). */
export const NOVA_LIFE = 3.2;

/** What a floating text is about, as whoever wrote it says. */
export type CalloutKind = 'points' | 'friendlyFire' | 'multiKill' | 'bonus' | 'clash' | 'intercepted' | 'style' | 'armed' | 'cheer' | 'bet' | 'call' | 'extension';

/** A floating text as a look overlay is handed it, to draw it itself (`LookOverlay.callout`). */
export interface CalloutText {
  text: string;
  kind: CalloutKind;
  color: string;
  big: boolean;
  /** Seconds since it appeared, and how many it stays in all. */
  age: number;
  life: number;
  /** The same for one text on every frame, another for the next. */
  seed: number;
}

/** Draws a floating text in the game's place; true when it did. */
export type DrawCallout = (ctx: CanvasRenderingContext2D, callout: CalloutText) => boolean;

interface Callout {
  kind: CalloutKind;
  seed: number;
  text: string;
  x: number;
  y: number;
  /** How far above the spot (towards the top of the screen, field units) the callout floats. */
  up: number;
  color: string;
  life: number;
  max: number;
  big: boolean;
}

/** How long the mark a shot leaves on a planet takes to heal over (s). */
export const SCAR_LIFE = 45;
const NO_SCARS: readonly Scar[] = [];

/** Cosmetic particles, shockwaves, floating callouts and screen shake. Lives in field coordinates. */
export class Effects {
  private sparks: Spark[] = [];
  /** Scratch for `updateSparks`: the pieces sparks broke into this frame, and the bodies read flat. */
  private readonly fragments: Spark[] = [];
  private bodies = { x: new Float64Array(8), y: new Float64Array(8), gm: new Float64Array(8), r2: new Float64Array(8) };
  private rings: Ring[] = [];
  private blasts: Blast[] = [];
  private callouts: Callout[] = [];
  /** How many callouts have been written: each takes the count as its seed. */
  private written = 0;
  private motes: Mote[] = [];
  private beams: Beam[] = [];
  private lasers: Laser[] = [];
  private novas: Nova[] = [];
  /** What has crossed the horizon in the fall going on now. */
  private fallen = new Set<string>();
  /** Impacts not yet matched to the planet they struck, and the marks shots left on each planet (by its seed). */
  private struck: { x: number; y: number }[] = [];
  private scars = new Map<number, Scar[]>();
  /** The light running round the horizon after a swallow: what is left of it (1 → 0), its colour and where it set off. */
  holeFeed = 0;
  holeFeedColor: string = COLORS.sodium;
  holeFeedAngle = 0;
  shake = 0;
  flash = 0;
    /** A supernova's white-out over the whole screen (0 → 1). */
  whiteout = 0;
  /** Seconds the supernova's quake still keeps the field shaking. */
  private quake = 0;

  constructor(
    public particles: boolean,
    private readonly reducedMotion: boolean,
    public debrisLevel: Debris,
  ) {}

  /** The drag a new spark gets: sparks already flying keep theirs when the setting changes. */
  private get sparkDrag(): number {
    return SPARK_DRAG * DEBRIS[this.debrisLevel];
  }

  clear(): void {
    this.sparks = [];
    this.rings = [];
    this.blasts = [];
    this.callouts = [];
    this.motes = [];
    this.beams = [];
    this.lasers = [];
    this.novas = [];
    this.fallen.clear();
    this.struck = [];
    this.scars.clear();
    this.holeFeed = 0;
    this.shake = 0;
    this.flash = 0;
    this.whiteout = 0;
    this.quake = 0;
  }

  explode(x: number, y: number, color: string, vx = 0, vy = 0): void {
    this.ring(x, y, 90, 0.7, color);
    this.ring(x, y, 150, 1.1, COLORS.sodium);
    this.blast(x, y, 150, 0.95, color);
    this.burst(x, y, 110, 40, 360, color, 'large', vx, vy);
    this.burst(x, y, 70, 20, 220, COLORS.sodium, 'medium', vx, vy);
    this.burst(x, y, 30, 10, 90, COLORS.bone, 'small', vx, vy);
    if (!this.reducedMotion) this.shake = 11;
    this.flash = 1;
  }

  /** An escape pod going up with the ship it circled: a small blast of its own, no shake (the ship's gave that). */
  podBurst(x: number, y: number, color: string): void {
    this.ring(x, y, 30, 0.45, COLORS.sodium);
    this.blast(x, y, 46, 0.55, color);
    this.burst(x, y, 30, 30, 160, color, 'medium');
    this.burst(x, y, 12, 10, 70, COLORS.bone, 'small');
  }

  /** A spectator's UFO going up with the ship it circled: a pop, smaller than a pod's, since six of them may go at once. */
  ufoBurst(x: number, y: number, color: string): void {
    this.ring(x, y, 22, 0.4, color);
    this.burst(x, y, 12, 20, 120, color, 'small');
    this.burst(x, y, 5, 10, 60, COLORS.bone, 'small');
  }

  impact(x: number, y: number, color: string, vx = 0, vy = 0): void {
    this.struck.push({ x, y });
    this.ring(x, y, 26, 0.45, COLORS.bone);
    this.blast(x, y, 44, 0.5, color);
    this.burst(x, y, 26, 20, 140, color, 'large', vx, vy);
    this.burst(x, y, 12, 10, 70, COLORS.boneDim, 'medium', vx, vy);
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 2.5);
  }

  muzzle(x: number, y: number, angleDeg: number, color: string): void {
    const a = (angleDeg * Math.PI) / 180;
    this.ring(x, y, 14, 0.3, color);
    this.cone(x, y, a, 12, color);
  }

  fizzle(x: number, y: number, color: string, vx = 0, vy = 0): void {
    this.burst(x, y, 10, 10, 60, color, 'medium', vx, vy);
  }

  /** Two projectiles annihilating each other. */
  clash(x: number, y: number, a: string, b: string, velocities: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 0, y: 0 }, { x: 0, y: 0 }]): void {
    this.ring(x, y, 46, 0.5, COLORS.bone);
    this.blast(x, y, 80, 0.65, COLORS.bone);
    this.burst(x, y, 30, 40, 260, a, 'large', velocities[0].x, velocities[0].y);
    this.burst(x, y, 30, 40, 260, b, 'large', velocities[1].x, velocities[1].y);
    this.flash = Math.max(this.flash, 0.45);
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 4);
  }

  /**
   * A power-up taken from the field: it bursts open, and its pieces stream to the ship that took it.
   * The burst is always shown; the pieces only with particles on.
   */
  pickup(x: number, y: number, color: string, target: { x: number; y: number }): void {
    this.ring(x, y, 70, 0.5, color);
    this.burst(x, y, 26, 60, 240, color, 'large', 0, 0, 0.9);
    this.burst(x, y, 10, 40, 140, COLORS.bone, 'small', 0, 0, 0.7);
    if (!this.particles) return;
    for (let i = 0; i < 44 && this.motes.length < MAX_MOTES; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 90 + Math.random() * 180;
      this.motes.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        speed: 0,
        size: 1.8 + Math.random() * 2.2,
        color: Math.random() < 0.25 ? COLORS.bone : color,
        burst: 0.16 + Math.random() * 0.16,
        age: 0,
        target,
      });
    }
  }

  /** A power-up appearing on the field: a ring closes in on it, with a few sparks. */
  spawn(x: number, y: number, color: string): void {
    this.rings.push({ x, y, radius: 40, life: 0.4, max: 0.4, color, inward: true });
    this.burst(x, y, 8, 20, 90, color, 'small', 0, 0, 0.6);
  }

  /** A power-up that ran out before anybody took it: it pops into dim sparks. */
  fade(x: number, y: number, color: string): void {
    this.ring(x, y, 26, 0.35, color);
    this.burst(x, y, 14, 20, 110, color, 'medium', 0, 0, 0.7);
  }

  /** The power-up a ship lost by taking another one: it bursts away from the ship. */
  drop(x: number, y: number, color: string): void {
    this.ring(x, y, 24, 0.3, color);
    this.burst(x, y, 12, 50, 170, color, 'medium', 0, 0, 0.8);
  }

  /** A ship leaving one spot and arriving at another: it collapses where it was, a streak joins the two, and it bursts out. */
  teleport(fromX: number, fromY: number, toX: number, toY: number, color: string): void {
    this.rings.push({ x: fromX, y: fromY, radius: 46, life: 0.4, max: 0.4, color, inward: true });
    this.burst(fromX, fromY, 16, 30, 140, color, 'medium', 0, 0, 0.7);
    this.beams.push({ x1: fromX, y1: fromY, x2: toX, y2: toY, life: 0.4, max: 0.4, color });
    this.ring(toX, toY, 70, 0.5, color);
    this.ring(toX, toY, 36, 0.35, COLORS.bone);
    this.burst(toX, toY, 36, 40, 260, color, 'large', 0, 0, 0.9);
    this.burst(toX, toY, 14, 20, 120, COLORS.bone, 'small', 0, 0, 0.7);
    this.flash = Math.max(this.flash, 0.3);
  }

  /** A shield soaking up a hit: a bright ring where the shot arrived, and sparks scattering off it. */
  shieldHit(x: number, y: number, color: string): void {
    this.ring(x, y, 44, 0.45, color);
    this.ring(x, y, 24, 0.3, COLORS.bone);
    this.blast(x, y, 50, 0.5, color);
    this.burst(x, y, 24, 50, 220, color, 'large', 0, 0, 0.8);
    this.burst(x, y, 10, 30, 120, COLORS.bone, 'small', 0, 0, 0.6);
    this.flash = Math.max(this.flash, 0.25);
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 3);
  }

  /** A planet's gravity turned round: rings pushed outward from the rock, or drawn back in when it is turned back. */
  antigravity(x: number, y: number, radius: number, reversed: boolean, color: string): void {
    for (let i = 0; i < 3; i++) {
      const ring = { x, y, radius: radius * (1.8 + i * 0.9), life: 0.7 + i * 0.12, max: 0.7 + i * 0.12, color, inward: !reversed };
      this.rings.push(ring);
    }
    this.burst(x, y, 18, 40, 160, color, 'large', 0, 0, 0.7);
    this.flash = Math.max(this.flash, 0.15);
  }

  /** A planetary defense firing: a flash at the turret, thrown towards the shot it has locked on to. */
  defenseFire(fromX: number, fromY: number, toX: number, toY: number, color: string): void {
    const angle = Math.atan2(toY - fromY, toX - fromX);
    this.ring(fromX, fromY, 18, 0.28, color);
    this.cone(fromX, fromY, angle, 16, color);
    this.burst(fromX, fromY, 6, 20, 90, COLORS.bone, 'small', Math.cos(angle) * 80, Math.sin(angle) * 80, 0.4);
  }

  /** The missile catching its shot: a ring in the defense's colour, a white one inside it, and sparks of both colours. */
  intercepted(x: number, y: number, defenseColor: string, shotColor: string, vx = 0, vy = 0): void {
    this.ring(x, y, 40, 0.42, defenseColor);
    this.ring(x, y, 20, 0.28, COLORS.bone);
    this.blast(x, y, 60, 0.55, defenseColor);
    this.burst(x, y, 22, 40, 200, defenseColor, 'large', 0, 0, 0.75);
    this.burst(x, y, 14, 30, 130, shotColor, 'medium', vx * 0.2, vy * 0.2, 0.7);
    this.burst(x, y, 8, 20, 90, COLORS.bone, 'small', 0, 0, 0.5);
    this.flash = Math.max(this.flash, 0.2);
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 2);
  }

  /** A missile that lost its shot: a small burst where it gave up. */
  missileLost(x: number, y: number, color: string): void {
    this.ring(x, y, 12, 0.25, color);
    this.burst(x, y, 8, 20, 80, color, 'small', 0, 0, 0.45);
  }

  /** A shot forking into three: a ring and a spray of sparks at the fork. */
  split(x: number, y: number, color: string): void {
    this.ring(x, y, 34, 0.35, color);
    this.ring(x, y, 18, 0.25, COLORS.bone);
    this.burst(x, y, 22, 60, 220, color, 'large', 0, 0, 0.8);
    this.flash = Math.max(this.flash, 0.2);
  }

  /** Trick Shots Only: a shot armed, the moment it turns lethal: a sharp double ring and a spray of sparks. */
  armed(x: number, y: number, color: string): void {
    this.ring(x, y, 30, 0.35, COLORS.bone);
    this.ring(x, y, 18, 0.25, color);
    this.burst(x, y, 14, 60, 200, color, 'medium', 0, 0, 0.6);
    this.flash = Math.max(this.flash, 0.12);
  }

  /** Trick Shots Only: an unarmed shot flew through a ship. A ring closes on the hull, and no harm is done. */
  warning(x: number, y: number, color: string): void {
    this.rings.push({ x, y, radius: 34, life: 0.45, max: 0.45, color, inward: true });
    this.burst(x, y, 8, 20, 80, COLORS.boneDim, 'small', 0, 0, 0.5);
  }

  /** Zeitzünder: a shot going off, a fireball as wide as the blast reaches. */
  detonation(x: number, y: number, radius: number, color: string): void {
    this.ring(x, y, radius, 0.55, color);
    this.ring(x, y, radius * 1.6, 0.8, COLORS.sodium);
    this.blast(x, y, radius * 1.8, 0.75, color);
    this.burst(x, y, 60, 40, 300, color, 'large');
    this.burst(x, y, 30, 20, 180, COLORS.sodium, 'medium');
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 7);
    this.flash = Math.max(this.flash, 0.6);
  }

  /** Fusion: two shots melting into one. Rings drawn in, in both colours, and sparks of both. */
  fusion(x: number, y: number, a: string, b: string): void {
    this.rings.push({ x, y, radius: 50, life: 0.45, max: 0.45, color: a, inward: true });
    this.rings.push({ x, y, radius: 36, life: 0.4, max: 0.4, color: b, inward: true });
    this.burst(x, y, 16, 30, 160, a, 'medium', 0, 0, 0.6);
    this.burst(x, y, 16, 30, 160, b, 'medium', 0, 0, 0.6);
    this.flash = Math.max(this.flash, 0.3);
  }

  /** Matter spiralling into the black hole. */
  devour(x: number, y: number, toX: number, toY: number, color: string, vx = 0, vy = 0): void {
    if (!this.particles) return;
    const d = Math.hypot(toX - x, toY - y) || 1;
    const nx = (toX - x) / d;
    const ny = (toY - y) / d;
    for (let i = 0; i < 36 && this.sparks.length < MAX_SPARKS; i++) {
      const sp = 120 + Math.random() * 260;
      const swirl = (Math.random() - 0.3) * 160;
      const ox = (Math.random() - 0.5) * 30;
      const oy = (Math.random() - 0.5) * 30;
      this.sparks.push({
        x: x + ox,
        y: y + oy,
        vx: nx * sp - ny * swirl + vx,
        vy: ny * sp + nx * swirl + vy,
        size: 1.2 + Math.random() * 2,
        color: Math.random() < 0.3 ? COLORS.sodium : color,
        drag: 2 * this.sparkDrag,
        tier: 'medium',
        seed: Math.random(),
        life: 0.9 + Math.random() * 0.9,
        falling: true,
      });
    }
  }

  /** One frame of what is falling into `hole`: each sheds a little dust, and the hole answers as each crosses its horizon. */
  infall(falling: readonly Falling[], hole: BlackHole | undefined, dt: number, dust = true): void {
    if (!falling.length || !hole) {
      this.fallen.clear();
      return;
    }
    for (const f of falling) {
      if (dust) this.shed(f, hole, dt);
      if (this.fallen.has(f.key) || Math.hypot(f.x - hole.x, f.y - hole.y) > hole.radius) continue;
      this.fallen.add(f.key);
      // A light runs round the horizon from where it went in; a planet makes the field tremble.
      this.holeFeed = 1;
      this.holeFeedColor = f.color;
      this.holeFeedAngle = Math.atan2(f.y - hole.y, f.x - hole.x);
      if (!this.reducedMotion) this.shake = Math.max(this.shake, 3 * Math.min(1, f.radius / 45));
    }
  }

  /** Dust off a falling body, in its own colour, once the pull has begun to tear at it. */
  private shed(f: Falling, hole: BlackHole, dt: number): void {
    if (!this.particles || f.t < 0.25) return;
    const dx = hole.x - f.x;
    const dy = hole.y - f.y;
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d;
    const ny = dy / d;
    // Round the hole the way the disk turns.
    const tx = ny;
    const ty = -nx;
    const want = dt * 45 * f.t * Math.min(1.4, f.radius / 30);
    const count = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const across = (Math.random() - 0.5) * f.radius * (1.4 - f.t);
      const spark = this.spark(f.x + nx * across, f.y + ny * across, tx * (40 + Math.random() * 70), ty * (40 + Math.random() * 70), f.color, 'small');
      spark.life = 0.35 + Math.random() * 0.4;
      spark.falling = true;
      this.sparks.push(spark);
    }
  }

  /**
   * The red giant blows apart. The screen goes white, the field quakes, a blinding core swells, and two shockwaves —
   * white-hot, then a slower one of red plasma — sweep out over the whole field, throwing a storm of debris. Each
   * doomed ship glows hotter as the wave comes, and blows up as it gets there.
   */
  supernova(x: number, y: number, doomed: { x: number; y: number; angle: number; color: string }[], planets: { x: number; y: number; radius: number; color: string }[] = []): void {
    const at = (o: { x: number; y: number }): number => Math.hypot(o.x - x, o.y - y) / SUDDEN_DEATH.NOVA_SPEED;
    this.novas.push({
      x,
      y,
      age: 0,
      doomed: doomed.map((d) => ({ ...d, at: at(d), done: false })),
      planets: planets.map((p) => ({ ...p, at: at(p), done: false })),
    });
    // With reduced motion there is no full-screen flash, and the field stays still.
    if (!this.reducedMotion) {
      this.whiteout = 1;
      this.flash = 1;
      this.quake = 1.8;
      this.shake = 30;
    }
    this.blast(x, y, 520, 2.4, COLORS.sodium);
    this.ring(x, y, 1500, 2.6, COLORS.sodium);
    this.ring(x, y, 1100, 2.1, COLORS.danger);
    this.ring(x, y, 600, 1.4, COLORS.bone);
    this.ring(x, y, 260, 0.8, COLORS.bone);
    this.burst(x, y, 260, 120, 1100, COLORS.sodium, 'large');
    this.burst(x, y, 180, 80, 800, COLORS.danger, 'large');
    this.burst(x, y, 120, 40, 500, COLORS.bone, 'medium');
    this.burst(x, y, 80, 20, 260, '#ffe9a8', 'small');
  }

  /** The horizon swelling: a ring that contracts onto the hole. */
  collapse(x: number, y: number): void {
    this.rings.push({ x, y, radius: 220, life: 1.2, max: 1.2, color: COLORS.danger, inward: true });
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 3);
  }

  /**
   * The planet killer's shot: a plasma laser from the ship to the rock, then the rock blows apart. The planet
   * is already off the field by the time this plays, so the beam and the blast are what is left of it.
   */
  laser(fromX: number, fromY: number, toX: number, toY: number, color: string, radius = 30): void {
    this.lasers.push({ x1: fromX, y1: fromY, x2: toX, y2: toY, life: 0.6, max: 0.6, color, width: 9 });
    const dx = toX - fromX;
    const dy = toY - fromY;
    const d = Math.hypot(dx, dy) || 1;
    this.burst(fromX, fromY, 16, 60, 260, color, 'medium', (dx / d) * 90, (dy / d) * 90, 0.45);
    this.shatter(toX, toY, color, radius);
  }

  /** A planet blowing apart: a wide shockwave, a bright core, and debris thrown in every direction. */
  shatter(toX: number, toY: number, color: string, radius = 30): void {
    this.ring(toX, toY, radius * 3.2, 0.75, color);
    this.ring(toX, toY, radius * 1.6, 0.5, COLORS.bone);
    this.blast(toX, toY, radius * 6, 1.1, color);
    this.burst(toX, toY, 70, 90, radius * 12, COLORS.sodium, 'large', 0, 0, 1);
    this.burst(toX, toY, 44, 60, radius * 9, color, 'large', 0, 0, 0.9);
    this.burst(toX, toY, 22, 30, radius * 5, COLORS.bone, 'small', 0, 0, 0.7);
    // The rock itself comes apart: a second, wider shockwave, and a great spray of ordinary sparks born across
    // the whole disc and thrown outwards. They have no lifetime, so like any other spark they stay on the field,
    // fall into the gravity of what is left, circle the planets and the holes and break up on the rocks they hit.
    this.ring(toX, toY, radius * 6, 1.1, COLORS.sodium);
    const scale = Math.max(0.6, Math.min(1.5, radius / 30));
    this.debris(toX, toY, radius, Math.round(220 * scale), 40, radius * 10, color, 'large');
    this.debris(toX, toY, radius, Math.round(260 * scale), 60, radius * 14, COLORS.sodium, 'medium');
    this.debris(toX, toY, radius, Math.round(180 * scale), 30, radius * 18, COLORS.boneDim, 'medium');
    this.debris(toX, toY, radius, Math.round(220 * scale), 80, radius * 22, COLORS.bone, 'small');
    this.flash = Math.max(this.flash, 1);
    if (!this.reducedMotion) this.shake = Math.max(this.shake, 14);
  }

  /**
   * A shot flying through a nebula: the gas it drags against. Wisps are shed from it and hang where they were
   * left while the shot goes on, so a slowed shot trails a cloud of its own and the drag can be seen.
   */
  nebulaDrag(x: number, y: number, vx: number, vy: number, dt: number, color: string): void {
    if (!this.particles) return;
    const want = dt * 55;
    const count = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const spark = this.spark(
        x + (Math.random() - 0.5) * 5,
        y + (Math.random() - 0.5) * 5,
        vx * 0.1 + (Math.random() - 0.5) * 36,
        vy * 0.1 + (Math.random() - 0.5) * 36,
        Math.random() < 0.3 ? COLORS.bone : color,
        'medium',
      );
      // Strong drag so the wisp is left behind almost where the shot shed it, and gone within a second.
      spark.drag = 2.4;
      spark.life = 0.55 + Math.random() * 0.5;
      this.sparks.push(spark);
    }
  }

  /** A bright line between two points that fades in `life` seconds (an extension's streak). */
  beam(x1: number, y1: number, x2: number, y2: number, color: string, life = 0.4): void {
    this.beams.push({ x1, y1, x2, y2, life, max: life, color });
  }

  /** Shakes the field by `amount` (the game's own run from 2.5 to 11), unless the player asked for less motion. */
  jolt(amount: number): void {
    if (!this.reducedMotion) this.shake = Math.max(this.shake, amount);
  }

  /** Floating text, e.g. "SWING-BY ×1,5" or "+820". `up` lifts it towards the top of the screen (negative: below), whichever way the field is turned. */
  callout(kind: CalloutKind, text: string, x: number, y: number, color: string, big = false, up = 0): void {
    this.callouts.push({ kind, seed: ++this.written, text, x, y, up, color, life: big ? 1.8 : 1.4, max: big ? 1.8 : 1.4, big });
  }

  /** The marks shots have left on the planet of `seed`, the newest last. */
  scarsOn(seed: number): readonly Scar[] {
    return this.scars.get(seed) ?? NO_SCARS;
  }

  /** Ages the planets' scars, and gives each impact since the last frame to the planet it struck, if it struck one. */
  private updateScars(dt: number, world: World): void {
    for (const [seed, list] of this.scars) {
      for (const s of list) s.age += dt;
      const kept = list.filter((s) => s.age < SCAR_LIFE);
      if (kept.length) this.scars.set(seed, kept);
      else this.scars.delete(seed);
    }
    for (const hit of this.struck) {
      const planet = world.planets.find((p) => !p.sun && Math.hypot(hit.x - p.x, hit.y - p.y) <= p.radius + 6);
      if (!planet) continue;
      const list = this.scars.get(planet.seed) ?? [];
      list.push({ angle: Math.atan2(hit.y - planet.y, hit.x - planet.x), age: 0 });
      this.scars.set(planet.seed, list.slice(-12));
    }
    this.struck = [];
  }

  update(dt: number, world: World): void {
    this.updateScars(dt, world);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.whiteout = Math.max(0, this.whiteout - dt * 0.9);
    if (this.quake > 0) {
      this.quake = Math.max(0, this.quake - dt);
      // A rumble that dies down slowly, under the sharper jolts of the ships blowing up.
      this.shake = Math.max(this.shake, 4 + 10 * this.quake);
    }
    this.updateNovas(dt);
    this.holeFeed = Math.max(0, this.holeFeed - dt / 0.9);
    this.updateSparks(dt, world);
    for (const r of this.rings) r.life -= dt;
    this.rings = this.rings.filter((r) => r.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);
    for (const c of this.callouts) c.life -= dt;
    this.callouts = this.callouts.filter((c) => c.life > 0);
    for (const b of this.beams) b.life -= dt;
    this.beams = this.beams.filter((b) => b.life > 0);
    for (const l of this.lasers) l.life -= dt;
    this.lasers = this.lasers.filter((l) => l.life > 0);
    this.updateMotes(dt);
  }

  /** The shockwaves move on, and blow up each doomed ship they get to. */
  private updateNovas(dt: number): void {
    for (const nova of this.novas) {
      nova.age += dt;
      for (const d of nova.doomed) {
        if (d.done || nova.age < d.at) continue;
        d.done = true;
        const away = Math.atan2(d.y - nova.y, d.x - nova.x);
        this.explode(d.x, d.y, d.color, Math.cos(away) * 260, Math.sin(away) * 260);
        this.ring(d.x, d.y, 220, 1, COLORS.bone);
        this.burst(d.x, d.y, 60, 60, 420, COLORS.sodium, 'medium', Math.cos(away) * 300, Math.sin(away) * 300);
      }
      for (const p of nova.planets) {
        if (p.done || nova.age < p.at) continue;
        p.done = true;
        this.shatter(p.x, p.y, p.color, p.radius);
      }
    }
    this.novas = this.novas.filter((nova) => nova.age < NOVA_LIFE || nova.doomed.some((d) => !d.done) || nova.planets.some((p) => !p.done));
  }

  /** Pieces drift out for a moment, then steer at their ship and pulse on arrival. */
  private updateMotes(dt: number): void {
    const arrived: Mote[] = [];
    this.motes = this.motes.filter((m) => {
      m.age += dt;
      if (m.age < m.burst) {
        const drag = Math.exp(-5 * dt);
        m.vx *= drag;
        m.vy *= drag;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        return true;
      }
      const dx = m.target.x - m.x;
      const dy = m.target.y - m.y;
      const d = Math.hypot(dx, dy);
      if (d < 12) {
        arrived.push(m);
        return false;
      }
      m.speed = Math.min(MOTE_SPEED, m.speed + 2400 * dt);
      const blend = Math.min(1, 8 * dt);
      m.vx += ((dx / d) * m.speed - m.vx) * blend;
      m.vy += ((dy / d) * m.speed - m.vy) * blend;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      return true;
    });
    for (const m of arrived) this.ring(m.target.x, m.target.y, 16, 0.28, m.color);
  }

  /** `beforeCallouts` draws over the pieces and under the text (a look overlay's `effects`); `drawCallout` may write a text in the game's place. */
  draw(ctx: CanvasRenderingContext2D, style: EffectStyle, scale = 1, beforeCallouts?: () => void, drawCallout?: DrawCallout): void {
    for (const nova of this.novas) style.nova(ctx, nova);
    for (const r of this.rings) {
      const t = 1 - r.life / r.max;
      const radius = r.inward ? r.radius * (1 - easeOut(t)) : r.radius * easeOut(t);
      style.ring(ctx, r, radius, 1.5 + 2 * (1 - t), t);
    }
    if (style.blast) for (const b of this.blasts) style.blast(ctx, b, 1 - b.life / b.max);
    for (const b of this.beams) style.beam(ctx, b, 1 - b.life / b.max);
    ctx.globalCompositeOperation = 'lighter';
    for (const l of this.lasers) {
      const t = 1 - l.life / l.max;
      // It snaps on, holds, then thins and fades out.
      const on = Math.min(1, t / 0.1);
      const fade = 1 - Math.max(0, (t - 0.5) / 0.5);
      const a = on * fade;
      const w = l.width * (0.4 + 0.6 * on) * (0.45 + 0.55 * fade);
      ctx.lineCap = 'round';
      const line = (width: number, style: string): void => {
        ctx.beginPath();
        ctx.moveTo(l.x1, l.y1);
        ctx.lineTo(l.x2, l.y2);
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        ctx.stroke();
      };
      line(w * 2.6, rgba(l.color, 0.28 * a));
      line(w, rgba(l.color, 0.85 * a));
      line(Math.max(1, w * 0.34), rgba(COLORS.bone, 0.95 * a));
    }
    if (style.streak) ctx.lineCap = 'round';
    style.sparks?.(ctx, this.sparks);
    ctx.globalCompositeOperation = 'lighter';
    for (const s of style.sparks ? NO_SPARKS : this.sparks) {
      ctx.globalAlpha = s.life !== undefined ? Math.min(1, s.life / 0.35) : 1;
      const speed = style.streak ? Math.hypot(s.vx, s.vy) : 0;
      const streak = speed > 8 ? style.streak?.(speed, s.size) : null;
      if (streak) {
        // A streak along the spark's flight, longer the faster it goes.
        ctx.strokeStyle = s.color;
        ctx.lineWidth = streak.width;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - (s.vx / speed) * streak.length, s.y - (s.vy / speed) * streak.length);
        ctx.stroke();
      } else {
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
      }
    }
    ctx.globalAlpha = 1;
    for (const m of this.motes) {
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    beforeCallouts?.();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // On a small screen the field is shrunk, and text sized in field units shrinks with it: grow text and spacing back.
    const k = Math.max(1, CALLOUT_MIN_SCALE / scale);
    for (const c of this.callouts) {
      const t = 1 - c.life / c.max;
      const pop = t < 0.12 ? 1.35 - (t / 0.12) * 0.35 : 1;
      const alpha = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
      const size = (c.big ? 22 : 15) * pop * k;
      ctx.font = `800 ${size}px ${FONTS.display}`;
      // Screen-up is not field-up when the field is turned: lift by screen offset.
      const oy = -(18 + c.up) * k - t * 26 * k;
      if (drawCallout) {
        ctx.save();
        ctx.translate(c.x, c.y);
        uprightFrame(ctx);
        ctx.translate(0, oy);
        ctx.scale(k * pop, k * pop);
        ctx.globalAlpha = alpha;
        const drawn = drawCallout(ctx, { text: c.text, kind: c.kind, color: c.color, big: c.big, age: c.max - c.life, life: c.max, seed: c.seed });
        ctx.restore();
        if (drawn) continue;
      }
      ctx.lineWidth = 3 * k;
      ctx.strokeStyle = rgba(COLORS.plate, 0.85 * alpha);
      strokeTextUpright(ctx, c.text, c.x, c.y, 0, oy);
      ctx.fillStyle = rgba(c.color, alpha);
      fillTextUpright(ctx, c.text, c.x, c.y, 0, oy);
    }
  }

  /** A fireball, with particles on: like the sparks it is only cosmetic. (This, `burst` and `ring` are also what `extension-fx.ts` hands to an extension, within its budget.) */
  blast(x: number, y: number, size: number, life: number, color: string): void {
    if (!this.particles) return;
    this.blasts.push({ x, y, size, life, max: life, color, seed: Math.random() });
  }

  burst(x: number, y: number, count: number, minSpeed: number, maxSpeed: number, color: string, tier: SparkTier = 'medium', inheritedVx = 0, inheritedVy = 0, life?: number): void {
    if (!this.particles) return;
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const spark = this.spark(x, y, Math.cos(a) * sp + inheritedVx, Math.sin(a) * sp + inheritedVy, color, tier);
      if (life !== undefined) spark.life = life * (0.7 + Math.random() * 0.3);
      this.sparks.push(spark);
    }
  }

  /** Sparks born at random places across a disc of `radius` and thrown straight out from its centre. They live on until the round ends. */
  private debris(x: number, y: number, radius: number, count: number, minSpeed: number, maxSpeed: number, color: string, tier: SparkTier): void {
    if (!this.particles) return;
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      const sp = minSpeed + Math.random() * (maxSpeed - minSpeed);
      this.sparks.push(this.spark(x + Math.cos(a) * r, y + Math.sin(a) * r, Math.cos(a) * sp, Math.sin(a) * sp, color, tier));
    }
  }

  private cone(x: number, y: number, angle: number, count: number, color: string): void {
    if (!this.particles) return;
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const a = angle + (Math.random() - 0.5) * 0.7;
      const sp = 60 + Math.random() * 160;
      this.sparks.push(this.spark(x, y, Math.cos(a) * sp, -Math.sin(a) * sp, color, 'small'));
    }
  }

  private spark(x: number, y: number, vx: number, vy: number, color: string, tier: SparkTier): Spark {
    const size = tier === 'large' ? 2.4 + Math.random() * 2 : tier === 'medium' ? 1.6 + Math.random() * 1.5 : 0.8 + Math.random() * 1.2;
    return { x, y, vx, vy, size, color, drag: this.sparkDrag, tier, seed: Math.random() };
  }

  private fragment(spark: Spark, into: Spark[], body: GravityBody): void {
    if (!this.particles || spark.tier === 'small' || into.length >= MAX_SPARKS) return;
    let nx = spark.x - body.x;
    let ny = spark.y - body.y;
    const distance = Math.hypot(nx, ny);
    if (distance < 1e-6) {
      nx = -spark.vx;
      ny = -spark.vy;
    }
    const normalLength = Math.hypot(nx, ny) || 1;
    nx /= normalLength;
    ny /= normalLength;
    const count = 1 + (Math.random() < 0.35 ? 1 : 0);
    for (let i = 0; i < count && into.length < MAX_SPARKS; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (30 + Math.random() * 70) * 1.5;
      const tier: SparkTier = spark.tier === 'large' && Math.random() < 0.65 ? 'medium' : 'small';
      const child = this.spark(
        body.x + nx * (body.radius + 3 + spark.size),
        body.y + ny * (body.radius + 3 + spark.size),
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        spark.color,
        tier,
      );
      into.push(child);
    }
  }

  /**
   * Every spark falls through the pull of the planets and holes, step by step at the sim's rate. A horizon takes it whole,
   * a rock breaks it up, and one that drifts out of range is gone. Up to two thousand sparks a frame: the bodies are read
   * into flat arrays once and the list is compacted in place, so a frame of debris makes no garbage.
   */
  private updateSparks(dt: number, world: World): void {
    const steps = Math.max(1, Math.ceil(dt / PHYSICS.DT));
    const step = dt / steps;
    const { planets, holes } = world;
    const np = planets.length;
    const nb = np + holes.length;
    if (this.bodies.x.length < nb) this.bodies = { x: new Float64Array(nb), y: new Float64Array(nb), gm: new Float64Array(nb), r2: new Float64Array(nb) };
    const { x: bx, y: by, gm, r2 } = this.bodies;
    for (let b = 0; b < np; b++) {
      const p = planets[b];
      bx[b] = p.x;
      by[b] = p.y;
      gm[b] = (p.reversed ? -PHYSICS.G : PHYSICS.G) * p.mass;
      r2[b] = p.radius * p.radius;
    }
    for (let b = np; b < nb; b++) {
      const h = holes[b - np];
      bx[b] = h.x;
      by[b] = h.y;
      gm[b] = PHYSICS.G * h.mass;
      r2[b] = h.radius * h.radius;
    }
    const cx = FIELD.width / 2;
    const cy = FIELD.height / 2;
    const fragments = this.fragments;
    const sparks = this.sparks;
    let kept = 0;
    for (let k = 0; k < sparks.length; k++) {
      const s = sparks[k];
      if (s.life !== undefined && (s.life -= dt) <= 0) continue;
      let { x, y, vx, vy } = s;
      const drag = Math.exp(-s.drag * step);
      let collided = false;
      for (let i = 0; i < steps; i++) {
        let ax = 0;
        let ay = 0;
        for (let b = 0; b < nb; b++) {
          const dx = bx[b] - x;
          const dy = by[b] - y;
          const d2 = Math.max(64, dx * dx + dy * dy);
          const a = gm[b] / (d2 * Math.sqrt(d2));
          ax += a * dx;
          ay += a * dy;
        }
        vx = (vx + ax * step) * drag;
        vy = (vy + ay * step) * drag;
        x += vx * step;
        y += vy * step;
        // A horizon takes a spark whole; only a rock breaks it up.
        let hole = false;
        for (let b = np; b < nb && !hole; b++) hole = (bx[b] - x) ** 2 + (by[b] - y) ** 2 <= r2[b];
        if (hole) {
          collided = true;
          break;
        }
        if (s.falling) continue;
        let rock = -1;
        for (let b = 0; b < np && rock < 0; b++) if ((bx[b] - x) ** 2 + (by[b] - y) ** 2 <= r2[b]) rock = b;
        if (rock >= 0) {
          s.x = x;
          s.y = y;
          s.vx = vx;
          s.vy = vy;
          this.fragment(s, fragments, planets[rock]);
          collided = true;
          break;
        }
      }
      s.x = x;
      s.y = y;
      s.vx = vx;
      s.vy = vy;
      if (!collided && (x - cx) ** 2 + (y - cy) ** 2 < DEBRIS_RANGE * DEBRIS_RANGE) sparks[kept++] = s;
    }
    sparks.length = kept;
    for (let k = 0; k < fragments.length && sparks.length < MAX_SPARKS; k++) sparks.push(fragments[k]);
    fragments.length = 0;
  }

  ring(x: number, y: number, radius: number, life: number, color: string, inward = false): void {
    this.rings.push({ x, y, radius, life, max: life, color, inward });
  }
}

export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
