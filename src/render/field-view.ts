import { getLook, resolveLook, type Look } from '../data/look';
import { seatColor } from '../data/palette';
import { FIELD } from '../sim/config';
import type { Planet } from '../sim/physics';
import { isExtraPlanetStyle, tintsOf } from '../sim/planet-styles';
import { PLANET_TINTS } from '../sim/world';
import { renderBackdrop } from './backdrop';
import { overlaidPainter, ownPainterFor, type LookOverlay, type OverlaidPainter } from './looks';
import type { FrameInfo, LookPainter } from './looks/painter';
import { isTurned, setTurned } from './orientation';
import type { PlanetSprite } from './planet-common';
import { planetSprite } from './planet-style-art';
import { shipDesignById } from './ship-designs';

/**
 * A small live field of an extension's own: a canvas in which the game's painters draw a scene that is plain data, in a look the
 * view names, with an overlay and seat colours of its own. It is a picture and nothing else. It reads no match, looks where the
 * page tells it to (`setCamera`), draws
 * no HUD, handles no pointer, and never writes what the player has set (the look, the overlay, the palette, the ship chooser): a
 * page can show a choice before it is made.
 */

/** A planet: where it stands and how big it is, and which of the game's pictures it wears. */
export interface FieldPlanet {
  /** Field units: the field is `FIELD.width` by `FIELD.height`. */
  x: number;
  y: number;
  radius: number;
  /** One of the game's styles, or an extension's (`my-ext:glass`). A name this build does not have is drawn as a plain rocky world. Rocky by default. */
  style?: string;
  /** Texture seed: the same seed and style make the same planet in a look. 1 by default. */
  seed?: number;
  /** `#rrggbb`; one of the style's own tints by default. */
  tint?: string;
}

/** A ship, in its own frame turned by `angle`. */
export interface FieldShip {
  x: number;
  y: number;
  /** Radians, as a canvas turns: 0 points along +x (right), a positive angle turns towards +y (down the screen). 0 by default. */
  angle?: number;
  /** Which seat's colour it wears (0-based). 0 by default. */
  seat?: number;
  /** A ship design by its full name (`my-ext:falcon`); the look's own ship when it is left out or no design has the name. */
  design?: string;
  /** 0 (idle) to 1 (aiming): the plume's size. 0 by default. */
  thrust?: number;
}

/** A shot's track. */
export interface FieldShot {
  /** The colour of this seat (0-based). 0 by default. */
  seat?: number;
  /** The track as flat `x, y, x, y, …`, oldest first, in field units. */
  points: readonly number[];
  /** True for a shot still in the air: its track runs live and its head is drawn at the last point. Otherwise a finished trail. */
  live?: boolean;
}

/** What a view draws: plain data, drawn in this order (planets, shots, ships). Every list may be left out. */
export interface FieldScene {
  planets?: readonly FieldPlanet[];
  ships?: readonly FieldShip[];
  shots?: readonly FieldShot[];
}

export interface FieldViewOptions {
  /** The look to draw in: any look this build has, an extension's too. Left out, the view follows the player's own look. */
  look?: Look;
  /** The canvas's width in CSS pixels; its height follows the field's proportions. Left out, the host's own width, or the field's. */
  width?: number;
  /** False leaves the plate's border (ruler, marks) out. True by default. */
  frame?: boolean;
}

/** Where a view looks: the field point in the middle of its canvas, and how close (1 shows the whole field, 3 a third of its width). */
export interface FieldCamera {
  x: number;
  y: number;
  zoom: number;
}

export interface FieldView {
  /** The canvas the view added to its host. */
  readonly canvas: HTMLCanvasElement;
  /** Replaces the scene. A view that is not running draws one frame for it. */
  setScene(scene: FieldScene): void;
  /** The look this view draws in, by name; null follows the player's own look again. The player's setting is not changed. */
  setLook(look: Look | null): void;
  /** An overlay laid over the look for this view only (see `LookOverlay`); null takes it away. The game's own overlay is not drawn here. */
  setOverlay(overlay: LookOverlay | null): void;
  /** The colour of each seat, `#rrggbb`, for this view only; a seat the list does not reach (and null) has the colour the player's palette gives it. */
  setColours(colours: readonly string[] | null): void;
  /** Sets the canvas's CSS width; no argument fits the host's width. */
  setWidth(width?: number): void;
  /** Sets the canvas's CSS size, in proportions of its own: at zoom 1 the whole field fits in it. `setWidth` goes back to the field's proportions. */
  setSize(width: number, height: number): void;
  /** Looks at a place of the field, up close; null (or a camera with a number that is none) shows the whole field again. */
  setCamera(camera: FieldCamera | null): void;
  /** Runs the view's own loop on the game's clock. It pauses while the host is hidden or off the page. */
  start(): void;
  /** Stops the loop and leaves the last frame standing. */
  stop(): void;
  /** Draws one frame now, at the clock as it stands. */
  draw(): void;
  /** Stops, takes the canvas out of the host and lets go of what the view kept. Nothing works after it. */
  dispose(): void;
  /** Where a pointer is on the field, in field units (it may lie outside it), from client coordinates such as `event.clientX`. */
  fieldPoint(clientX: number, clientY: number): { x: number; y: number };
}

/** A frame longer than this is a pause (a hidden tab, a view off the page): the clock does not jump over it. */
const MAX_STEP = 0.1;
/** Planet sprites a view keeps before it starts over (the renderer's own limit). */
const SPRITES = 64;

const hasDocument = (): boolean => typeof document !== 'undefined';

/** A style this build can draw: the game's own planet styles and the extensions' names; anything else is a rocky world. */
function drawnStyle(style: string | undefined): Planet['style'] {
  if (style === undefined) return 'rocky';
  if (isExtraPlanetStyle(style)) return style;
  return style !== 'star' && Object.prototype.hasOwnProperty.call(PLANET_TINTS, style) ? (style as Planet['style']) : 'rocky';
}

class View implements FieldView {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private scene: FieldScene = {};
  private look: Look | null;
  private overlay: LookOverlay | null = null;
  /** The overlay's painters, per base painter; started anew with each overlay. */
  private overlaid = new WeakMap<LookPainter, LookPainter>();
  private colours: readonly string[] | null = null;
  private width: number;
  /** The canvas's CSS height when the page gave it one (`setSize`); null follows the field's proportions. */
  private height: number | null = null;
  private camera: FieldCamera | null = null;
  private readonly frame: boolean;
  private time = 0;
  private last = 0;
  private running = false;
  private shown = true;
  private raf = 0;
  private disposed = false;
  private failed = false;
  /** `placed` says where the border baked into it stands; 'live' for one without, whose border is drawn each frame. */
  private backdrop: { canvas: HTMLCanvasElement; look: Look; dpr: number; placed: string } | null = null;
  private readonly sprites = new Map<string, PlanetSprite>();
  private sprited: { painter: LookPainter; ps: number } | null = null;
  private watcher: IntersectionObserver | null = null;

  constructor(private readonly host: HTMLElement, options: FieldViewOptions) {
    this.look = options.look ?? null;
    this.frame = options.frame ?? true;
    this.width = this.widthFor(options.width);
    this.canvas = document.createElement('canvas');
    this.canvas.style.display = 'block';
    this.canvas.style.maxWidth = '100%';
    this.canvas.style.height = 'auto';
    this.ctx = this.canvas.getContext('2d');
    this.size();
    host.append(this.canvas);
    if (typeof IntersectionObserver !== 'undefined') {
      this.watcher = new IntersectionObserver((entries) => {
        this.shown = entries[entries.length - 1]?.isIntersecting ?? true;
        if (this.running && this.shown) this.schedule();
      });
      this.watcher.observe(host);
    }
    this.invalidate();
  }

  setScene(scene: FieldScene): void {
    this.scene = scene ?? {};
    this.invalidate();
  }

  setLook(look: Look | null): void {
    this.look = look;
    this.invalidate();
  }

  setOverlay(overlay: LookOverlay | null): void {
    this.overlay = overlay;
    this.overlaid = new WeakMap();
    this.sprites.clear();
    this.invalidate();
  }

  setColours(colours: readonly string[] | null): void {
    this.colours = colours;
    this.invalidate();
  }

  setWidth(width?: number): void {
    this.width = this.widthFor(width);
    this.height = null;
    this.size();
    this.invalidate();
  }

  setSize(width: number, height: number): void {
    if (![width, height].every((n) => Number.isFinite(n) && n >= 1)) return;
    // A page may call this on every resize event: a canvas of the same size is left as it is.
    if (width === this.width && height === this.height && this.canvas.width === Math.round(width * this.dpr())) return;
    this.width = width;
    this.height = height;
    this.size();
    this.invalidate();
  }

  setCamera(camera: FieldCamera | null): void {
    const sound = !!camera && [camera.x, camera.y, camera.zoom].every(Number.isFinite) && camera.zoom > 0;
    this.camera = sound ? { x: camera.x, y: camera.y, zoom: camera.zoom } : null;
    this.invalidate();
  }

  start(): void {
    if (this.disposed || this.running) return;
    this.running = true;
    this.last = 0;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.cancel();
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.watcher?.disconnect();
    this.watcher = null;
    this.canvas.remove();
    this.sprites.clear();
    this.backdrop = null;
    this.scene = {};
  }

  fieldPoint(clientX: number, clientY: number): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height) return { x: 0, y: 0 };
    const across = (clientX - box.left) / box.width;
    const down = (clientY - box.top) / box.height;
    if (!this.camera && this.height === null) return { x: across * FIELD.width, y: down * FIELD.height };
    const { scale, offsetX, offsetY } = this.placement();
    return { x: (across * this.width - offsetX) / scale, y: (down * this.cssHeight() - offsetY) / scale };
  }

  draw(): void {
    if (this.disposed || !this.ctx || this.canvas.width === 0 || this.canvas.height === 0) return;
    // A view is always drawn straight, whatever turn the game's own field is in (a phone held upright); the game's turn is put back.
    const turned = isTurned();
    setTurned(false);
    try {
      this.paint(this.ctx);
      this.failed = false;
    } catch (error) {
      if (!this.failed) console.error('A field view could not draw its frame:', error);
      this.failed = true;
    } finally {
      setTurned(turned);
    }
  }

  private widthFor(width: number | undefined): number {
    const wanted = width ?? (this.host.clientWidth || FIELD.width);
    return Number.isFinite(wanted) && wanted >= 1 ? wanted : FIELD.width;
  }

  private dpr(): number {
    return (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  }

  private cssHeight(): number {
    return this.height ?? Math.max(1, Math.round((this.width * FIELD.height) / FIELD.width));
  }

  /** CSS pixels per field unit, and where the field's top-left stands on the canvas (CSS pixels). */
  private placement(): { scale: number; offsetX: number; offsetY: number } {
    const fit = this.height === null ? this.width / FIELD.width : Math.min(this.width / FIELD.width, this.height / FIELD.height);
    const camera = this.camera;
    if (camera) {
      const scale = fit * camera.zoom;
      return { scale, offsetX: this.width / 2 - camera.x * scale, offsetY: this.cssHeight() / 2 - camera.y * scale };
    }
    if (this.height === null) return { scale: fit, offsetX: 0, offsetY: 0 };
    return { scale: fit, offsetX: (this.width - FIELD.width * fit) / 2, offsetY: (this.height - FIELD.height * fit) / 2 };
  }

  /** Sizes the canvas: its bitmap in device pixels, its box in CSS pixels. */
  private size(): void {
    const height = this.cssHeight();
    const dpr = this.dpr();
    this.canvas.width = Math.max(1, Math.round(this.width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.canvas.style.width = `${this.width}px`;
    this.backdrop = null;
  }

  /** A view that is not running draws one frame after a change; one that is running draws the next one anyway. */
  private invalidate(): void {
    if (this.disposed || this.running || this.raf || typeof requestAnimationFrame !== 'function') return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private schedule(): void {
    if (this.disposed || this.raf || typeof requestAnimationFrame !== 'function') return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      if (!this.running || this.disposed) return;
      // Off the page or hidden: no frame, no loop; the watcher starts it again when the host is back.
      if (!this.shown) return;
      if (this.host.isConnected === false) return this.schedule();
      const step = this.last ? Math.min(MAX_STEP, Math.max(0, (now - this.last) / 1000)) : 0;
      this.last = now;
      this.time += step;
      this.draw();
      this.schedule();
    });
  }

  private cancel(): void {
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private colourOf(seat: number | undefined): string {
    const n = Math.max(0, Math.floor(seat ?? 0));
    return this.colours?.[n] ?? seatColor(n);
  }

  /** The painter this frame draws with: the look's own, with the view's overlay over it. */
  private painterOf(look: Look): OverlaidPainter {
    const base = ownPainterFor(look);
    return this.overlay ? overlaidPainter(base, this.overlay, this.overlaid, () => this.setOverlay(null)) : base;
  }

  private planetOf(p: FieldPlanet): Planet {
    const style = drawnStyle(p.style);
    const seed = p.seed ?? 1;
    const tints = tintsOf(style, PLANET_TINTS);
    return { x: p.x, y: p.y, radius: p.radius, mass: p.radius ** 3, seed, style, tint: p.tint ?? tints[Math.abs(Math.floor(seed)) % tints.length] };
  }

  private spriteOf(painter: LookPainter, planet: Planet, ps: number): PlanetSprite {
    const known = this.sprited;
    if (!known || known.painter !== painter || known.ps !== ps || this.sprites.size >= SPRITES) {
      this.sprites.clear();
      this.sprited = { painter, ps };
    }
    const key = `${planet.seed}|${planet.style}|${planet.radius}|${planet.tint}`;
    let sprite = this.sprites.get(key);
    if (!sprite) this.sprites.set(key, (sprite = planetSprite(painter, planet, ps)));
    return sprite;
  }

  private paint(ctx: CanvasRenderingContext2D): void {
    const look = resolveLook(this.look ?? getLook());
    const painter = this.painterOf(look);
    const dpr = this.dpr();
    const { scale, offsetX, offsetY } = this.placement();
    const base = dpr * scale;
    const left = dpr * offsetX;
    const top = dpr * offsetY;
    const time = this.time;
    const planets = (this.scene.planets ?? []).map((p) => this.planetOf(p));

    const view = { cssWidth: this.canvas.width / dpr, cssHeight: this.canvas.height / dpr, dpr, scale, offsetX, offsetY };
    // Under a camera that may move every frame, the backdrop is kept without the border, which is drawn over it where it stands now.
    const placed = this.camera ? 'live' : `${scale}|${offsetX}|${offsetY}`;
    if (!this.backdrop || this.backdrop.look !== look || this.backdrop.dpr !== dpr || this.backdrop.placed !== placed) {
      this.backdrop = { canvas: renderBackdrop(view, 'void', ownPainterFor(look), this.frame && !this.camera), look, dpr, placed };
    }

    const info: FrameInfo = {
      time,
      dpr,
      width: this.canvas.width,
      height: this.canvas.height,
      plate: { x: left, y: top, w: FIELD.width * base, h: FIELD.height * base },
      field: new DOMMatrix([base, 0, 0, base, left, top]),
      camera: null,
      shake: { x: 0, y: 0 },
      suns: [],
      planets: planets.map((p) => ({ x: p.x, y: p.y, radius: p.radius, tint: p.tint })),
      flash: 0,
      whiteout: 0,
      remnant: null,
    };
    painter.begin(info);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(this.backdrop.canvas, 0, 0);
    // The border stands on the field's edges: with all of them well off the canvas there is nothing of it to draw.
    const margin = 16;
    const edgeInView = offsetX > -margin || offsetY > -margin || offsetX + FIELD.width * scale < view.cssWidth + margin || offsetY + FIELD.height * scale < view.cssHeight + margin;
    if (this.camera && this.frame && edgeInView) {
      ctx.save();
      ctx.scale(dpr, dpr);
      ownPainterFor(look).border(ctx, { scale, offsetX, offsetY, plate: { w: FIELD.width, h: FIELD.height }, cssWidth: view.cssWidth, cssHeight: view.cssHeight }, 'void');
      ctx.restore();
    }
    painter.sky(ctx, info);

    ctx.save();
    ctx.setTransform(base, 0, 0, base, left, top);
    for (const p of planets) {
      this.spriteOf(painter, p, base).draw(ctx, p.x, p.y, base, time, p);
      painter.planetInstability(ctx, p, time);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Finished trails go under the shots in the air, and the ships stand over both, as in a match.
    const shots = (this.scene.shots ?? []).filter((s) => s.points.length >= 4);
    for (const shot of shots) if (!shot.live) painter.trail(ctx, shot.points as number[], [], this.colourOf(shot.seat), 0, 1);
    for (const shot of shots) {
      if (!shot.live) continue;
      const color = this.colourOf(shot.seat);
      const points = shot.points as number[];
      painter.liveTrail(ctx, points, [], color, false, time, false);
      painter.shot(ctx, points[points.length - 2], points[points.length - 1], color, points, time);
    }
    (this.scene.ships ?? []).forEach((ship, i) => {
      ctx.save();
      ctx.translate(ship.x, ship.y);
      ctx.rotate(ship.angle ?? 0);
      const thrust = Math.min(1, Math.max(0, ship.thrust ?? 0));
      ((ship.design ? shipDesignById(ship.design) : null) ?? painter).ship(ctx, this.colourOf(ship.seat), time, thrust, i * 1.7);
      ctx.restore();
    });
    painter.overEffects?.(ctx, info);
    ctx.restore();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    painter.post(ctx, info);
  }
}

/**
 * Adds a canvas to `host` and draws the scene it is given in a look, with the game's own painters. The view keeps its own sprites, so
 * two views in two looks do not evict each other, and it writes nothing global. `start()` runs its loop; without it, each change
 * draws one frame. Call `dispose()` when the page that owns it goes.
 */
export function createFieldView(host: HTMLElement, options: FieldViewOptions = {}): FieldView {
  if (!hasDocument()) throw new Error('A field view needs a document to put its canvas in.');
  return new View(host, options);
}
