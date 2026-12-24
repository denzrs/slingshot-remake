import { DarkView } from './dark-view';
import { DARK_FOUND_SECONDS } from '../game/dark-matter';
import { COLORS, FANS, FIELD, FONTS, NEBULA, PHYSICS, SOLAR, SUDDEN_DEATH, WORMHOLE, type EdgeMode, type FieldSize } from '../sim/config';
import type { Camera, Match, Scene, Trail } from '../game';
import { shotDown } from '../game/match-types';
import { t } from '../platform/i18n';
import { spotlight, SPOTLIGHT_EVERY } from '../game/scorecard';
import { aimDirection, inPowerUpNebula, nextWormholeId, stormCloudAt, type World } from '../sim/physics';
import { anomaliesOf } from '../sim/anomalies';
import { POWER_UP, PREVIEW_POINTS } from '../sim/powerups';
import { renderBackdrop, type View } from './backdrop';
import { applyUpright, fieldToScreen, fieldTransform, hudInsets, plateUnits, portraitLayout, safeArea, touchScale, type FieldPlacement } from './layout';
import { fillTextUpright, isTurned, strokeTextUpright, screenOffset, setTurned, uprightFrame } from './orientation';
import { orbitLimits, orbitOf, solarCenter } from '../sim/world';
import { drawLens } from './blackhole';
import { lighten, rgba } from './color';
import { acrossOf, gatePoint, lensAt, type Lens } from './loop-gate';
import { ContourLayers } from './contour-layers';
import type { Effects } from './effects';
import { Hud } from './hud';
import { flyPodFrame, launchPod, POD, standsSlot, type Pod, type PodGoal } from './pod-flight';
import { oddsLabel, type BetTap } from './bets';
import type { CallKind } from '../game/fans';
import { oddsOf } from '../game/bets';
import type { SkipAnswer } from './skip-vote';
import { getLook, type Look } from '../data/look';
import { seatColor } from '../data/palette';
import { LIGHT, type PlanetSprite } from './planet-common';
import { planetSprite } from './planet-style-art';
import { stormFlare } from './storm';
import { defensePlanet, defenseView } from './defense';
import { classic } from './looks/classic';
import { painterFor, type OverlaidPainter } from './looks';
import { LOCATE_PING, WHITE_JUMP, type FrameInfo } from './looks/painter';
import { portalColor, POWER_UP_COLORS, powerUpColor, powerUpName } from './powerup-art';
import { drawFieldLayers, fieldLayers } from './field-layers';
import { drawWorldObjects } from './world-objects';
import { shipDesignFor } from './ship-designs';

export interface DrawOptions {
  hud: boolean;
  /** Fill the viewport with the animated world while a menu is open. */
  fullScreen: boolean;
  /** Touch device: hint at dragging instead of keys. */
  touch: boolean;
  /** A clip is being recorded right now. */
  recording: boolean;
  /** Show the key caps in the bet's choices. */
  keyHints: boolean;
  /** The aim card steps aside when the aim line would run over it. */
  aimCardDodge: boolean;
  /** A ship's seat number beside it, so it can be told apart without its colour. */
  seatNumbers: boolean;
}

/** The CSS-pixel box the field is fitted into: the window, unless a page draws several fields (see `debug/looks-gallery.ts`). */
export interface Viewport {
  width: number;
  height: number;
  /** Turn the field a quarter round (or not) whatever the device is, instead of leaving it to the phone layout: for a page that draws a fixed picture. */
  rotated?: boolean;
  /** Explicit stage box, e.g. when simulating a phone screen in dev galleries. */
  stage?: { x: number; y: number; w: number; h: number };
}

const windowViewport = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight });

/** Keep one celestial body's artwork screen-upright while its position stays in field coordinates. */
function drawUprightFieldArtwork(ctx: CanvasRenderingContext2D, x: number, y: number, draw: () => void): void {
  ctx.save();
  ctx.translate(x, y);
  uprightFrame(ctx);
  ctx.translate(-x, -y);
  draw();
  ctx.restore();
}

/** The least of some ages, null when there are none. */
const youngest = (ages: readonly number[]): number | null => (ages.length ? Math.min(...ages) : null);

export class Renderer {
  view!: View;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hud: Hud;
  /** The empty plate is on the canvas already; it stays until the canvas is resized or a match is drawn over it. */
  private emptyDrawn = false;
  /** The look the empty plate on the canvas is in. */
  private emptyLook: Look | null = null;
  private backdrop: { canvas: HTMLCanvasElement; edges: EdgeMode; fullScreen: boolean; look: Look } | null = null;
  /** The gravity map, redrawn when what pulls or the pixel scale changes. */
  readonly contours = new ContourLayers();
  /** Planet sprites by seed at `spritePs` device pixels per field unit. */
  private sprites = new Map<number, PlanetSprite>();
  /** The finished trails, drawn once: dashed strokes are costly to rasterise and the trails only change when a shot ends. */
  private trailLayer: { key: string; world: World; canvas: HTMLCanvasElement } | null = null;
  private readonly trailIds = new WeakMap<Trail, number>();
  private spritePs = 0;
  private spriteLook: Look = getLook();
  /** The painter the sprites were made with: the same look with or without an overlay (`setLookOverlay`) is another painter. */
  private spritePainter: unknown = null;
  /** Suns and black holes counter-turn only in the rotated mobile portrait layout. */
  private keepCelestialArtworkUpright = false;
  /** The size of the field on screen: the one of the world drawn last (`setField`). */
  private field: FieldSize = FIELD;
  /** How the chosen look draws each element, read once a frame so a frame is never drawn in two looks. */
  private painter: OverlaidPainter = classic;
  private time = 0;
  /** Where each shot-down player's escape pod set out from, which way, and when: per match, per seat. */
  private pods = new WeakMap<Match, Map<number, Pod>>();
  /** The stands' UFOs, by their place in the stands. */
  private ufos = new WeakMap<Match, Map<number, Pod>>();
  /** The renderer's clock when each match's pods last moved, and when each ship last made its fans cheer. */
  private podClock = new WeakMap<Match, number>();
  private cheers = new WeakMap<Match, Map<number, number>>();
  /** When each power-up pickup was first drawn, for its pop-in. */
  private readonly pickupSeen = new Map<number, number>();
  /** Whether the last frame filled the viewport behind a menu (see `refreshLayer`). */
  private lastFullScreen = true;
  /** Whether the pointer was coarse when the layout was last made: the phone layout depends on it. */
  private coarse = false;
  /** The safe area and touch scale the phone layout was last made with (see `layoutInputs`). */
  private layoutKey = '';
  /** Frames since the field came out from under a menu, while `refreshLayer` still has work to do. */
  private revealedFor = -1;
  /** Fingers (or the mouse) down on the canvas: taking it out of the page would end their drag. */
  private readonly pointersDown = new Set<number>();

  constructor(private readonly canvas: HTMLCanvasElement, private readonly viewport: () => Viewport = windowViewport) {
    this.ctx = canvas.getContext('2d')!;
    this.hud = new Hud(this.ctx);
    this.resize();
    // A stand-in canvas in a test may not take listeners.
    canvas.addEventListener?.('pointerdown', (e) => this.pointersDown.add(e.pointerId));
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener?.(end, (e) => this.pointersDown.delete(e.pointerId));
    }
  }

  /** Lays the screen out anew when the field to draw has another size than the last one. */
  private setField({ width, height }: FieldSize): void {
    if (width === this.field.width && height === this.field.height) return;
    this.field = { width, height };
    this.resize();
  }

  resize(): void {
    const vp = this.viewport();
    const { width: cssWidth, height: cssHeight, rotated: forced } = vp;
    const dpr = window.devicePixelRatio || 1;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.coarse = coarse;
    this.layoutKey = this.layoutInputs(coarse, forced);
    // Held upright a phone gets its own layout: HUD on top, the field, the thumbs' controls underneath.
    const portrait = forced === undefined && coarse && cssHeight > cssWidth ? portraitLayout(cssWidth, cssHeight, safeArea(), touchScale(), this.field) : null;
    this.keepCelestialArtworkUpright = forced === undefined && coarse && !!portrait?.rotated;
    if (forced === undefined) applyUpright(portrait);
    // On a touch screen the field is height-limited and small: give it every pixel.
    const margin = coarse ? 4 : Math.min(28, cssWidth * 0.03);
    const rotated = forced ?? !!portrait?.rotated;
    const plate = plateUnits(rotated, this.field);
    const scale = portrait?.scale ?? Math.min((cssWidth - margin * 2) / plate.w, (cssHeight - margin * 2) / plate.h);
    this.view = {
      cssWidth,
      cssHeight,
      dpr,
      scale,
      offsetX: portrait?.offsetX ?? (cssWidth - plate.w * scale) / 2,
      offsetY: portrait?.offsetY ?? (cssHeight - plate.h * scale) / 2,
      stage: vp.stage ?? portrait?.stage,
      rotated,
      field: this.field,
    };
    setTurned(rotated);
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(cssHeight * dpr);
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.backdrop = null;
    this.emptyDrawn = false;
    this.contours.clear();
    this.trailLayer = null;
  }

  /** The bet choice under a pointer position (client px), if it is over one. */
  betHit(clientX: number, clientY: number): BetTap | null {
    const rect = this.canvas.getBoundingClientRect();
    return this.hud.betHit(clientX - rect.left, clientY - rect.top);
  }

  /** The answer to the vote to skip the round under a pointer position (client px), if it is over one. */
  skipVoteHit(clientX: number, clientY: number): SkipAnswer | null {
    const rect = this.canvas.getBoundingClientRect();
    return this.hud.skipVoteHit(clientX - rect.left, clientY - rect.top);
  }

  /** Convert a pointer position (client px) into field coordinates. */
  toField(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const v = this.view;
    const sx = (clientX - rect.left - v.offsetX) / v.scale;
    const sy = (clientY - rect.top - v.offsetY) / v.scale;
    // Turned, the field's y runs to the right on the screen and its x up.
    return v.rotated ? { x: this.field.width - sy, y: sx } : { x: sx, y: sy };
  }

  /** Where a field point lands on the canvas (CSS px) when `draw` is told to look at `camera`, the way it fills the viewport (`fullScreen`) or fits the plate in it. */
  project(x: number, y: number, camera: Camera | null, fullScreen: boolean): { x: number; y: number } {
    const view = fullScreen ? this.fullScreenView() : this.view;
    const [a, b, c, d, e, f] = fieldTransform(view, camera ?? undefined);
    return { x: (a * x + c * y + e) / view.dpr, y: (b * x + d * y + f) / view.dpr };
  }

  /** Where a field point is on the screen (CSS px on the canvas). */
  private screenOf(x: number, y: number): { x: number; y: number } {
    return fieldToScreen(this.view, x, y);
  }

  /** Whether the last frame drew the field as it fits the plate: not stretched over the window behind a menu, not through a camera. */
  private plateShown = false;

  /**
   * Where the field stands on the screen as the last frame drew it, for something placed over the canvas (an overlay of an extension:
   * `fieldToScreen` with this), or null while the field is not drawn as it fits the plate (nothing drawn yet, a menu open over it, the
   * killcam's camera), when no field point has a place that stays put.
   */
  placement(): FieldPlacement | null {
    if (!this.plateShown) return null;
    const { scale, offsetX, offsetY, rotated, field } = this.view;
    return { scale, offsetX, offsetY, rotated, field };
  }

  /**
   * What the phone layout reads from the page besides the window's size: the notch and home bar, and the touch scale. iOS
   * settles these a moment after the window has its new size when a phone is turned (in the home-screen app the window is
   * first as tall as the screen with the inset at the status bar, then shorter with the inset still there, then the inset
   * drops to 0 with the size unchanged), so a layout made on the resize alone keeps a stale top. Empty where the layout does
   * not use them: off a touch screen, and for a viewport whose turn is fixed by whoever made it.
   */
  private layoutInputs(coarse: boolean, forced: boolean | undefined): string {
    if (!coarse || forced !== undefined) return '';
    const { top, bottom } = safeArea();
    return `${top}|${bottom}|${touchScale()}`;
  }

  /**
   * The page never scrolls (`html` and `body` are `overflow: hidden`), yet turning an iPhone in the home-screen app can leave it
   * scrolled by the landscape status-bar inset, 62 px, with nothing to scroll: the picture is where it should be but the layout
   * viewport is 62 px off it, so everything fixed to the screen (the pause button, the controls) has its hit box 62 px above
   * where it is drawn and the top of the screen stops taking taps. Put it back whenever it is found off. Only for the window
   * itself: a page that draws into a box of its own scrolls by design.
   */
  private unshiftPage(): void {
    if (this.viewport !== windowViewport) return;
    if (window.scrollX || window.scrollY || window.visualViewport?.offsetTop) window.scrollTo(0, 0);
  }

  /** Catches window resizes, zoom, moving to a screen with another pixel ratio, a change of pointer and a safe area that settled late. */
  private resizeIfNeeded(): void {
    this.unshiftPage();
    const v = this.view;
    const { width, height, rotated } = this.viewport();
    // The pointer type can change with no resize (an emulator turning touch on, a keyboard or mouse joining a tablet), and the layout follows it.
    if (v.cssWidth !== width || v.cssHeight !== height || v.dpr !== (window.devicePixelRatio || 1) || this.coarse !== window.matchMedia('(pointer: coarse)').matches || this.layoutKey !== this.layoutInputs(this.coarse, rotated)) {
      this.resize();
    }
  }

  /** Just the empty plate, for menus that show no game behind them. */
  drawEmpty(): void {
    this.resizeIfNeeded();
    if (this.noArea()) return;
    this.setField(FIELD);
    this.plateShown = false;
    this.painter = painterFor(getLook());
    if (this.emptyDrawn && this.emptyLook === this.painter.id) return;
    this.emptyDrawn = true;
    this.emptyLook = this.painter.id;
    if (!this.backdrop || this.backdrop.edges !== 'void' || this.backdrop.fullScreen || this.backdrop.look !== this.painter.id) {
      this.backdrop = { canvas: renderBackdrop(this.view, 'void', this.painter), edges: 'void', fullScreen: false, look: this.painter.id };
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.backdrop.canvas, 0, 0);
  }

  /**
   * Safari on the iPhone sometimes shows the canvas at a pixel ratio of 1 once a menu closes over it: the bitmap has the full
   * size, yet the field is blurry until the phone is turned. Taking the canvas out of the page and putting it back has
   * Safari build its layer anew, sharp; a new bitmap or a change of its size does not. So it is done when the field comes
   * out from under a menu: a few frames later, and once more half a second on, in case Safari settled on the layer late.
   * Never under a finger, though, since a canvas taken out of the page drops the drag on it.
   */
  private refreshLayer(fullScreen: boolean): void {
    if (this.lastFullScreen && !fullScreen) this.revealedFor = 0;
    this.lastFullScreen = fullScreen;
    // A drag on the canvas waits it out: the refresh comes once the finger is lifted.
    if (this.revealedFor < 0 || fullScreen || this.pointersDown.size) return;
    this.revealedFor++;
    if (this.revealedFor === 3 || this.revealedFor === 30) {
      const parent = this.canvas.parentNode;
      const next = this.canvas.nextSibling;
      if (parent) {
        this.canvas.remove();
        parent.insertBefore(this.canvas, next);
      }
    }
    if (this.revealedFor >= 30) this.revealedFor = -1;
  }

  /** Whether the canvas has no pixels (a window or a gallery box of size 0, such as a page in a hidden pane): there is nothing to draw on, and `drawImage` of a 0-size backdrop throws. */
  private noArea(): boolean {
    return this.canvas.width === 0 || this.canvas.height === 0;
  }

  draw(match: Match, effects: Effects, opts: DrawOptions, dt: number): void {
    this.resizeIfNeeded();
    if (this.noArea()) return;
    this.setField(match.world);
    // Each frame, not only on a resize: another renderer (the look previews of the first start) may have drawn a
    // straight field in between, and the upright text and the touch stick read this.
    setTurned(!!this.view.rotated);
    this.refreshLayer(opts.fullScreen);
    this.emptyDrawn = false;
    this.time += dt;
    this.painter = painterFor(getLook());
    const { ctx } = this;
    const view = this.view;
    const fieldView = opts.fullScreen ? this.fullScreenView() : view;
    const { dpr, scale, offsetX, offsetY } = fieldView;
    const scene = match.scene();
    this.plateShown = !opts.fullScreen && !scene.camera;
    const edges = match.rules.edges;

    if (!this.backdrop || this.backdrop.edges !== edges || this.backdrop.fullScreen !== opts.fullScreen || this.backdrop.look !== this.painter.id) {
      this.backdrop = { canvas: renderBackdrop(fieldView, edges, this.painter, !opts.fullScreen), edges, fullScreen: opts.fullScreen, look: this.painter.id };
    }

    const base = dpr * scale;
    const cam = scene.camera;
    const P = base * (cam?.zoom ?? 1);
    const plate = plateUnits(!!fieldView.rotated, fieldView.field);
    const [a, b, c, d, e, f] = fieldTransform(fieldView, cam ?? undefined);
    const shakeX = effects.shake ? (Math.random() - 0.5) * 2 * effects.shake : 0;
    const shakeY = effects.shake ? (Math.random() - 0.5) * 2 * effects.shake : 0;
    const frame: FrameInfo = {
      time: this.time,
      dpr,
      width: this.canvas.width,
      height: this.canvas.height,
      plate: { x: dpr * offsetX, y: dpr * offsetY, w: plate.w * base, h: plate.h * base },
      field: new DOMMatrix([a, b, c, d, e + shakeX * P, f + shakeY * P]),
      camera: cam ? { ...cam } : null,
      shake: { x: shakeX * P, y: shakeY * P },
      suns: scene.world.planets.filter((p) => p.sun),
      planets: match.planetsVisible ? scene.world.planets.filter((p) => !p.sun) : [],
      flash: effects.flash,
      whiteout: effects.whiteout,
      remnant: youngest(scene.world.planets.filter((p) => p.neutron).map((p) => this.remnantAge(p.seed))),
    };
    this.painter.begin(frame);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop.canvas, 0, 0);
    this.painter.sky(ctx, frame);

    ctx.save();
    if (cam) {
      // Keep the zoomed killcam inside the plate.
      ctx.beginPath();
      ctx.rect(dpr * offsetX, dpr * offsetY, plate.w * base, plate.h * base);
      ctx.clip();
    }
    ctx.setTransform(a, b, c, d, e + shakeX * P, f + shakeY * P);
    this.drawWorld(match, scene, base, effects);
    this.drawTrails(match, scene, base);
    if (scene.world.objects?.length) drawWorldObjects(ctx, scene.world, scene.volley, this.time, this.painter.id);
    if (match.extraMechanics && fieldLayers().length) drawFieldLayers(ctx, { world: scene.world, time: this.time });
    this.drawSpotlight(match, scene);
    this.drawShips(match, scene, opts.seatNumbers);
    this.drawPowerUps(match, scene);
    const { painter } = this;
    effects.draw(ctx, painter.effects, scale * (cam?.zoom ?? 1), painter.overEffects && (() => painter.overEffects!(ctx, frame)), painter.overCallout);
    // The shot-down's escape pods, online: over the blasts, so one is seen flung out of its wreck's fireball; under the dark.
    if (!scene.camera && match.fansOn) this.drawPods(match, scene, effects);
    this.drawDarkMatter(match, scene);
    ctx.restore();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.painter.post(ctx, frame);

    if (effects.flash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = rgba(COLORS.sodium, effects.flash * 0.1);
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    if (effects.whiteout > 0) {
      // A plain fill: a full-screen 'lighter' blend stalled the first frames of the blast for most of a second.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = rgba('#fff8ec', effects.whiteout ** 1.4);
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    if (opts.hud) {
      this.publishHudInsets(view, opts.touch);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.hud.draw(match, view, opts, this.time, (i) => this.screenOf(match.world.ships[i].x, match.world.ships[i].y));
    }
  }

  /** The margins the HUD uses (`hudInsets`), as the page's `--hud-inset-top` and `--hud-inset-right`; written when they change, not every frame. */
  private publishedInsets = '';

  private publishHudInsets(view: View, touch: boolean): void {
    const { top, right } = hudInsets(view, touch);
    const key = `${top}px ${right}px`;
    if (key === this.publishedInsets || typeof document === 'undefined') return;
    this.publishedInsets = key;
    const style = document.documentElement?.style;
    style?.setProperty('--hud-inset-top', `${top}px`);
    style?.setProperty('--hud-inset-right', `${right}px`);
  }

  private fullScreenView(): View {
    const view = this.view;
    const plate = plateUnits(!!view.rotated, view.field);
    const scale = Math.max(view.cssWidth / plate.w, view.cssHeight / plate.h);
    return {
      ...view,
      scale,
      offsetX: (view.cssWidth - plate.w * scale) / 2,
      offsetY: (view.cssHeight - plate.h * scale) / 2,
    };
  }

  /** Anomaly Dark Matter: the masks of the field on screen. */
  private readonly darkView = new DarkView();

  /** When the player whose field is shown was shot down (renderer time), for the matter to lift. */
  private darkDeadSince: number | null = null;

  /**
   * The ship whose aim Dark Matter leaves a clearing for and draws over the matter, or -1. Online that is only ever
   * your own ship: while you aim, and in a salvo once your aim is locked in, never whoever the turn has passed to.
   */
  private darkAimer(match: Match, scene: Scene): number {
    if (!match.dark || scene.camera || match.spectatorId !== null || match.phase !== 'aiming') return -1;
    const own = match.viewer;
    const aimer = own === null ? match.focus : match.focus === own || (match.salvo && match.players[own]?.locked) ? own : -1;
    return aimer >= 0 && scene.world.ships[aimer]?.alive ? aimer : -1;
  }

  private drawDarkMatter(match: Match, scene: Scene): void {
    const dark = match.dark;
    // A seat in the stands watches the whole field.
    if (!dark || scene.camera || match.spectatorId !== null) return;
    // Whose eyes: the one aiming (or the local seat), else the first person at the screen.
    const who = match.viewer ?? (match.focus >= 0 ? match.focus : Math.max(0, match.players.findIndex((p) => !p.cpu)));
    // The matter thins away when the round is over, so the whole field shows who stood where.
    const over = match.phase === 'roundOver' || match.phase === 'gameOver';
    let fade = over ? Math.max(0, 1 - match.phaseTime / 0.8) : 1;
    // Whoever is shot down sees everything: the matter lifts from their screen.
    if (scene.world.ships[who]?.alive) this.darkDeadSince = null;
    else {
      this.darkDeadSince ??= this.time;
      fade = Math.min(fade, Math.max(0, 1 - (this.time - this.darkDeadSince) / 1.2));
    }
    if (fade <= 0) return;
    // The ship that is aiming keeps a small clearing, or its aim would be lost in the dark.
    const aimer = this.darkAimer(match, scene);
    const aiming = aimer >= 0 ? scene.world.ships[aimer] : null;
    const clearing = aiming ? { x: aiming.x, y: aiming.y } : null;
    this.darkView.draw(this.ctx, this.painter, dark, { who, fade, clearing, color: match.players[who]?.color ?? '#ffffff', time: this.time });
    // Your own aim shows through the dark: it is drawn over it (and not under it by drawShips, or it would show twice in the clearing).
    if (clearing) this.drawAimMarks(match, aimer, clearing.x, clearing.y, match.focus === aimer);
    // Found: somebody's shot came close to your ship.
    const at = dark.found[who];
    const mineShip = scene.world.ships[who];
    if (at !== null && mineShip?.alive && !over) {
      const age = match.clock - at;
      if (age >= 0 && age < DARK_FOUND_SECONDS) this.painter.darkAlert(this.ctx, mineShip.x, mineShip.y, age);
    }
  }

  private drawOrbits(world: World): void {
    const { ctx } = this;
    const centre = solarCenter(world);
    const radii: number[] = [];
    for (const o of [...world.planets.filter((p) => !p.sun), ...world.ships.filter((sh) => sh.alive)]) {
      const r = orbitOf(o.x, o.y, world).r;
      if (!radii.some((known) => Math.abs(known - r) < 0.5)) radii.push(r);
    }
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = 'rgba(111, 227, 200, 0.45)';
    for (const r of radii) {
      ctx.beginPath();
      ctx.ellipse(centre.x, centre.y, r * SOLAR.STRETCH, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 90, 110, 0.35)';
    for (const r of Object.values(orbitLimits(world))) {
      ctx.beginPath();
      ctx.ellipse(centre.x, centre.y, r * SOLAR.STRETCH, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** When this screen first saw each storm cloud, in renderer time: the burst plays from there, the same for every cloud of one storm. */
  private readonly stormSeen = new Map<number, number>();

  /** When this screen first saw each neutron star a supernova left, by its seed, in renderer time, so its nebula grows from there. */
  private readonly remnantSeen = new Map<number, number>();

  private remnantAge(seed: number): number {
    if (!this.remnantSeen.has(seed)) {
      // One a round at most: the old ones are long gone.
      if (this.remnantSeen.size > 16) this.remnantSeen.clear();
      this.remnantSeen.set(seed, this.time);
    }
    return this.time - this.remnantSeen.get(seed)!;
  }

  /** When this screen first saw each storm cloud thinning away, in renderer time. */
  private readonly stormFading = new Map<number, number>();

  /** How far a storm cloud has thinned away (0 → 1): its last turn of the system lasts about this long. */
  private stormDissolve(cloud: { seed: number; fading?: boolean }): number {
    if (!cloud.fading) {
      this.stormFading.delete(cloud.seed);
      return 0;
    }
    if (!this.stormFading.has(cloud.seed)) this.stormFading.set(cloud.seed, this.time);
    return Math.min(1, (this.time - this.stormFading.get(cloud.seed)!) / 1.7);
  }

  /** Seconds since the storm broke out (of the cloud with `seed`, or the newest one), or -1 when the world has none. */
  private stormAge(world: World, seed?: number): number {
    const clouds = world.nebulae.filter((n) => n.storm);
    if (!clouds.length) {
      this.stormSeen.clear();
      return -1;
    }
    for (const n of clouds) if (!this.stormSeen.has(n.seed)) this.stormSeen.set(n.seed, this.time);
    for (const key of this.stormSeen.keys()) if (!clouds.some((n) => n.seed === key)) this.stormSeen.delete(key);
    const first = seed === undefined ? Math.max(...this.stormSeen.values()) : this.stormSeen.get(seed)!;
    return this.time - first;
  }

  private drawWorld(match: Match, scene: Scene, ps: number, effects: Effects): void {
    const { ctx } = this;
    const world = scene.world;
    const primary = world.holes[0];
    if (primary) drawLens(ctx, primary, this.backdrop!.canvas);

    // Hidden planets (and the contours of their gravity, which would give them away) fade in once the round is over.
    const showPlanets = match.planetsVisible;
    const alpha = match.hiddenPlanets ? Math.min(1, match.phaseTime / 0.8) : 1;

    // The killcam's camera pans and zooms the field, and the contours would slide across the still background: no map in a replay.
    if (showPlanets && match.settings.contours && !scene.camera) {
      const moving = match.phase === 'collapse' || match.phase === 'orbit';
      const map = this.contours.get(world, ps, moving);
      // While the hole collapses everything moves, so the stale map fades back.
      ctx.globalAlpha = alpha * (moving ? 0.25 : 1);
      ctx.drawImage(map, 0, 0, world.width, world.height);
    }

    // Debug aid: the orbit every body of a Solar System rides, and the limits the orbits are laid out between.
    if (import.meta.env.DEBUG_AIM && match.mode === 'solar') this.drawOrbits(world);

    // Nebula clouds sit behind the planets and the ships, so nothing hides inside them.
    if (world.nebulae.length) {
      ctx.globalAlpha = 1;
      const sun = world.planets.find((p) => p.sun);
      for (const n of world.nebulae) {
        if (n.storm && sun) this.painter.stormCloud(ctx, n, sun, this.stormAge(world, n.seed), this.time, this.stormDissolve(n));
        else this.painter.nebula(ctx, n, POWER_UP_COLORS.nebula, this.time);
      }
      if (sun) this.painter.stormBurst(ctx, sun, this.stormAge(world));
      ctx.globalAlpha = 1;
    }

    if (this.spritePs !== ps || this.spriteLook !== this.painter.id || this.spritePainter !== this.painter || this.sprites.size > 64) {
      this.sprites.clear();
      this.spritePs = ps;
      this.spriteLook = this.painter.id;
      this.spritePainter = this.painter;
    }
    const falling = new Map(scene.camera && match.replaying ? [] : match.falling().map((f) => [f.key, f]));
    const sun = match.mode === 'solar' ? world.planets.find((q) => q.sun) : undefined;
    for (const p of showPlanets ? world.planets : []) {
      if (p.sun) continue;
      let sprite = this.sprites.get(p.seed);
      if (!sprite) {
        sprite = planetSprite(this.painter, p, ps);
        this.sprites.set(p.seed, sprite);
      }
      const fall = falling.get(`planet${p.seed}`);
      const scars = effects.scarsOn(p.seed);
      // How far uprightFrame turns the frame from the field, so a sprite can put a hit where it struck.
      const upright = isTurned() ? Math.PI / 2 : 0;
      ctx.globalAlpha = alpha;
      if (fall) {
        this.painter.falling(ctx, fall, p.radius * 2.6, ps, (c) => {
          // The light stays where it was painted: upright on the screen.
          uprightFrame(c);
          sprite.draw(c, 0, 0, ps, this.time, p, undefined, upright);
          this.painter.planetInstability(c, { ...p, x: 0, y: 0 }, this.time);
        });
      } else if (sun && this.painter.planetsTurnToSun) {
        // A classic sprite is painted lit from one side; turn it so that side faces the sun it orbits.
        const turn = Math.atan2(sun.y - p.y, sun.x - p.x) - SPRITE_LIGHT_ANGLE;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(turn);
        if (this.keepCelestialArtworkUpright) uprightFrame(ctx);
        sprite.draw(ctx, 0, 0, ps, this.time, p, scars, turn + (this.keepCelestialArtworkUpright ? upright : 0));
        ctx.restore();
      } else if (isTurned()) {
        // The light stays where it was painted: upright on the screen.
        ctx.save();
        ctx.translate(p.x, p.y);
        uprightFrame(ctx);
        sprite.draw(ctx, 0, 0, ps, this.time, p, scars, upright);
        ctx.restore();
      } else {
        sprite.draw(ctx, p.x, p.y, ps, this.time, p, scars);
      }
      if (!fall) this.painter.planetInstability(ctx, p, this.time);
    }
    ctx.globalAlpha = 1;
    // Falling ships go under the hole too, which takes them bit by bit.
    for (const f of falling.values()) {
      if (f.ship === undefined || !match.shipVisible(f.ship)) continue;
      const { ship: id, color } = f;
      this.painter.falling(ctx, f, PHYSICS.SHIP_RADIUS * 2.6, ps, (c) => {
        c.rotate((-match.players[id].angle * Math.PI) / 180);
        (shipDesignFor(match.players[id].seat) ?? this.painter).ship(c, color, this.time, 0, id * 1.7);
      });
    }

    world.defenses.forEach((d, i) => d.wrecked || this.painter.defense(ctx, d, defensePlanet(world.planets, d), match.players[d.owner]?.color ?? POWER_UP_COLORS.defense, this.time, 1, defenseView(scene.volley?.shots ?? [], d, i), false, !showPlanets));
    for (const p of world.planets) {
      if (!p.sun) continue;
      const draw = (): void => {
        if (p.neutron) this.painter.neutronStar(ctx, p, this.time, this.remnantAge(p.seed), alpha);
        else this.painter.sun(ctx, p, this.time, alpha, stormFlare(this.stormAge(world)));
      };
      if (this.keepCelestialArtworkUpright) drawUprightFieldArtwork(ctx, p.x, p.y, draw);
      else draw();
    }
    for (const hole of world.holes) {
      // The white core sits in the hole's own picture, so it turns with it.
      const draw = (): void => {
        this.painter.blackHole(ctx, hole, this.time);
        if (match.rules.whiteHole) this.painter.whiteCore(ctx, hole, this.time);
      };
      if (this.keepCelestialArtworkUpright) drawUprightFieldArtwork(ctx, hole.x, hole.y, draw);
      else draw();
    }
    if (primary && effects.holeFeed > 0 && !scene.camera) this.painter.holeFlare(ctx, primary, effects.holeFeed, effects.holeFeedColor, effects.holeFeedAngle);
    // Each wormhole has a colour of its own, shared by its two portals.
    for (const w of world.wormholes) this.painter.wormhole(ctx, w.ax, w.ay, w.bx, w.by, w.radius, this.time, w.id, scene.camera ? 0 : match.devourWormhole(w.id));
    const next = match.nextHoleRadius;
    if (next && primary && !scene.camera) this.painter.dangerRing(ctx, primary, next, this.time);
  }

  /** Round over: the shot behind the scorecard's current award is drawn in bright, from muzzle to where it counted. */
  private drawSpotlight(match: Match, scene: Scene): void {
    if (scene.camera || match.phase !== 'roundOver' || match.mode === 'challenge') return;
    const lit = spotlight(match);
    if (!lit || !lit.award.trail) return;
    const { ctx } = this;
    const color = match.players[lit.award.players[0]].color;
    // The path draws itself in, then its marker pulses.
    const drawn = Math.min(1, lit.age / 0.9);
    const count = lit.award.trail.length / 2;
    const part = lit.award.trail.slice(0, Math.max(2, Math.ceil(count * drawn)) * 2);
    const fade = Math.min(1, (SPOTLIGHT_EVERY - lit.age) / 0.4);
    ctx.save();
    ctx.globalAlpha = Math.max(0, fade);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    this.painter.spotlightPath(ctx, part, color);
    const at = lit.award.at;
    if (at && drawn >= 1) this.painter.spotlightMark(ctx, at.x, at.y, color, (lit.age * 1.6) % 1);
    ctx.restore();
  }

  /** The finished trails on a canvas the size of the field plus a margin, rebuilt when a trail comes, goes or changes rank. */
  private trailLayerFor(match: Match, drawn: { trail: Trail; rank: number }[], ps: number): HTMLCanvasElement {
    const ids = drawn.map((d) => {
      let id = this.trailIds.get(d.trail);
      if (id === undefined) this.trailIds.set(d.trail, (id = nextTrailId++));
      return `${id}:${Math.min(d.rank, 2)}`;
    });
    const key = `${ps}|${this.painter.id}|${ids.join(',')}`;
    const cached = this.trailLayer;
    if (cached && cached.key === key && cached.world === match.world) return cached.canvas;
    const canvas = cached?.canvas ?? document.createElement('canvas');
    canvas.width = Math.ceil((match.world.width + 2 * TRAIL_MARGIN) * ps);
    canvas.height = Math.ceil((match.world.height + 2 * TRAIL_MARGIN) * ps);
    const c = canvas.getContext('2d')!;
    c.setTransform(ps, 0, 0, ps, TRAIL_MARGIN * ps, TRAIL_MARGIN * ps);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    this.strokeTrails(c, match, drawn as { trail: Trail; rank: number; fade: number }[]);
    this.trailLayer = { key, world: match.world, canvas };
    return canvas;
  }

  /** Strokes finished trails, each in its owner's colour. */
  private strokeTrails(ctx: CanvasRenderingContext2D, match: Match, drawn: readonly { trail: Trail; rank: number; fade: number }[]): void {
    for (const { trail, rank, fade } of drawn) this.painter.trail(ctx, trail.points, match.world.wormholes, match.players[trail.owner].color, rank, fade);
    ctx.setLineDash([]);
  }

  private drawTrails(match: Match, scene: Scene, ps: number): void {
    const { ctx } = this;
    const rank = new Map<number, number>();
    // In salvo modes and while aiming, previous trails step back as dashed lines so the next or live shots read clearly. A match that plays by anomalies does so in flight too: its shots draw more lines of their own.
    const inFlight = (match.phase === 'flying' || scene.volley !== null) && anomaliesOf(match.rules).length > 0;
    const firstRank = match.salvo || match.phase === 'aiming' || inFlight ? 1 : 0;
    const lastFan = new Map<number, number | undefined>();
    const drawn: { trail: Trail; rank: number; fade: number }[] = [];
    // The shots of one splitter fan count as one flight: they share a rank.
    for (let i = scene.trails.length - 1; i >= 0; i--) {
      const t = scene.trails[i];
      const fade = match.trailAlpha(t);
      if (fade <= 0) continue;
      let r = rank.get(t.owner) ?? firstRank;
      if (t.fan !== undefined && lastFan.get(t.owner) === t.fan) r -= 1;
      else rank.set(t.owner, r + 1);
      lastFan.set(t.owner, t.fan);
      drawn.push({ trail: t, rank: r, fade });
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const still = !scene.camera && drawn.length > 1 && drawn.every((d) => d.fade === 1);
    if (still) {
      const layer = this.trailLayerFor(match, drawn, ps);
      ctx.drawImage(layer, -TRAIL_MARGIN, -TRAIL_MARGIN, scene.world.width + 2 * TRAIL_MARGIN, scene.world.height + 2 * TRAIL_MARGIN);
    } else {
      this.strokeTrails(ctx, match, drawn);
    }

    for (const vs of scene.volley?.shots ?? []) {
      const color = match.players[vs.owner].color;
      const shot = vs.shot;
      // A shot that has ended keeps its track but not its hot head, which would stay behind while the rest still fly.
      this.painter.liveTrail(ctx, vs.trail, match.world.wormholes, color, !!vs.plasma, this.time, !!shot.end);
      if (!shot.end && shot.whiteExit && shot.time - shot.whiteExit.at < WHITE_JUMP.LIFE) {
        const exit = shot.whiteExit;
        const hole = match.world.holes[exit.hole] ?? null;
        this.painter.whiteJump(ctx, { hole, x: exit.x, y: exit.y, out: exit.out, shotX: shot.x, shotY: shot.y, color, age: shot.time - exit.at, time: this.time });
      }
      if (shot.end) continue;
      // In a loop a shot flies on beyond the edge and fades out towards the line where it is carried across, and a gate opens there: the opposite one gives it back.
      const loop = match.rules.edges === 'loop';
      const lens = loop ? lensAt(shot.x, shot.y, match.world.width, match.world.height) : null;
      const depth = lens?.depth ?? 0;
      if (shot.inField || loop) {
        ctx.save();
        ctx.globalAlpha = 1 - depth;
        const owner = match.players[vs.owner];
        // A shot that can still be split carries a gold ring.
        if (match.powerUps && owner.armed && owner.powerUp === 'splitter') this.painter.splitterRing(ctx, shot.x, shot.y, this.time);
        // A shot in a nebula pushes against the gas: a ring spreads from it (the wisps it sheds are the Effects').
        if (!vs.plasma && inPowerUpNebula(match.world.nebulae, shot.x, shot.y)) {
          ctx.save();
          ctx.strokeStyle = POWER_UP_COLORS.nebula;
          const ripple = (this.time * 1.6) % 1;
          ctx.globalAlpha = 0.5 * (1 - ripple);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(shot.x, shot.y, 6 + ripple * 18, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        // Trick Shots Only: a shot that cannot kill yet flies dimmed, and lights up once something has armed it.
        const harmless = match.rules.trickShots && !shot.armed;
        if (harmless) ctx.globalAlpha *= 0.45;
        this.painter.shot(ctx, shot.x, shot.y, color, vs.trail, this.time);
        if (harmless) ctx.globalAlpha /= 0.45;
        this.drawAnomalyMarks(ctx, match, vs, color);
        const storm = !vs.plasma ? stormCloudAt(match.world.nebulae, shot.x, shot.y) : undefined;
        if (storm || shot.time < shot.stormUntil) this.painter.stormSparks(ctx, shot.x, shot.y, this.time, storm?.seed ?? shot.seed);
        // A plasma shot is a pulsing cyan blob: a wide soft halo, a wobbling body and a bright core.
        if (vs.plasma) this.painter.plasmaShot(ctx, shot.x, shot.y, this.time);
        // An armor-piercing round is an arrowhead pointing where it flies, glowing like the plain shot.
        if (vs.pierce) this.painter.piercer(ctx, shot.x, shot.y, Math.atan2(shot.vy, shot.vx), color);
        ctx.restore();
        if (lens) this.drawLoopGates(ctx, lens, color, match.world.width, match.world.height);
      } else {
        this.drawOffscreenMarker(shot.x, shot.y, color);
      }
    }
    // What the planetary defenses do to the shots they track: the lock-on and the interceptor, over the shots.
    match.world.defenses.forEach((d, i) => d.wrecked || this.painter.interception(ctx, match.players[d.owner]?.color ?? POWER_UP_COLORS.defense, defenseView(scene.volley?.shots ?? [], d, i), this.time, match.planetsVisible ? scene.world.planets : []));
  }

  /**
   * What an anomaly shows on a shot in flight, the same in every look: an armed shot's warning ring (The Long Way
   * Home), the fuse burning down round it (Zeitzünder) and the second owner's ring on a melted one (Fusion).
   */
  private drawAnomalyMarks(ctx: CanvasRenderingContext2D, match: Match, vs: NonNullable<Scene['volley']>['shots'][number], color: string): void {
    const { shot } = vs;
    const rules = match.rules;
    ctx.save();
    const ambient = ctx.globalAlpha;
    ctx.lineWidth = 1.5;
    if (vs.fused) {
      const partner = vs.partner !== undefined ? match.players[vs.partner]?.color ?? color : color;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(shot.x, shot.y, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = partner;
      ctx.beginPath();
      ctx.arc(shot.x, shot.y, 12.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (rules.trickShots && shot.armed) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 12);
      ctx.strokeStyle = COLORS.danger;
      ctx.globalAlpha = ambient * (0.45 + 0.4 * pulse);
      ctx.beginPath();
      ctx.arc(shot.x, shot.y, 6 + pulse * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = ambient;
    }
    if (rules.fuse) {
      // What is left of the fuse runs round the shot as an arc, and turns hot in its last second.
      const left = Math.max(0, rules.fuse - shot.time);
      const share = Math.min(1, left / rules.fuse);
      ctx.strokeStyle = left < 1 ? COLORS.danger : COLORS.sodium;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(shot.x, shot.y, 16, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Power-ups: the pickups on the field, the path of an armed preview, and the symbol each ship holds. */
  private drawPowerUps(match: Match, scene: Scene): void {
    const { ctx } = this;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    this.drawRepelWaves(match, scene);
    const present = new Set<number>();
    for (const pick of scene.pickups ?? []) {
      present.add(pick.id);
      let born = this.pickupSeen.get(pick.id);
      if (born === undefined) {
        born = this.time;
        this.pickupSeen.set(pick.id, born);
      }
      // Pops in with a little overshoot; blinks in its last pass before it fades.
      const age = this.time - born;
      const pop = age < 0.4 ? easeOutBack(age / 0.4) : 1;
      const expiring = (scene.pass ?? 0) - pick.born >= POWER_UP.LIFETIME_PASSES - 1;
      const alpha = Math.min(1, age / 0.15) * (expiring ? (Math.sin(this.time * 9) > 0 ? 1 : 0.35) : 1);
      const color = powerUpColor(pick.kind);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pick.x, pick.y);
      uprightFrame(ctx);
      ctx.scale(pop, pop);
      this.painter.pickup(ctx, pick.kind, color, this.time, pulse);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = alpha * Math.min(1, pop);
      ctx.font = `700 11px ${FONTS.mono}`;
      ctx.fillStyle = color;
      fillTextUpright(ctx, powerUpName(pick.kind).toUpperCase(), pick.x, pick.y, 0, 20);
      ctx.restore();
    }
    for (const id of this.pickupSeen.keys()) if (!present.has(id)) this.pickupSeen.delete(id);
    if (scene.preview && scene.preview.length >= 4) {
      // Faded by its place in the preview window, not by how far the path happened to get: a shot
      // that hits something ends its path early, and a fade measured against that end would give
      // the impact away before it happens.
      const span = POWER_UP.PREVIEW_FADE_AT * (PREVIEW_POINTS - 1);
      const last = Math.min(scene.preview.length / 2 - 1, Math.ceil(span));
      this.painter.previewPath(ctx, scene.preview, last, span, POWER_UP_COLORS.preview);
    }
    // A ship aiming a placement: a marker at the spot — a teleport door, or where a black hole, nebula or planet killer would land — with a line from the ship.
    if (scene.placement?.kind === 'planetkiller' || scene.placement?.kind === 'antigravity') {
      // Only the angle aims a planet killer or a antigravity, and the power plays no part. So the whole ray is drawn: out to the
      // planet it will take (or turn) when there is one — locked on with brackets round it — or dimly to the edge when there is not.
      const { owner, target, kind } = scene.placement;
      const from = match.world.ships[owner];
      const dir = aimDirection(match.players[owner].angle);
      const color = POWER_UP_COLORS[kind];
      const planet = target ? match.world.planets.find((p) => p.x === target.x && p.y === target.y) : undefined;
      const length = planet ? Math.hypot(planet.x - from.x, planet.y - from.y) - planet.radius : Math.hypot(match.world.width, match.world.height);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      this.painter.aimRay(ctx, from.x + dir.x * 22, from.y + dir.y * 22, from.x + dir.x * length, from.y + dir.y * length, !!planet, this.time);
      if (planet) {
        const r = planet.radius + 9 + 3 * pulse;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.12 + 0.1 * pulse;
        ctx.beginPath();
        ctx.arc(planet.x, planet.y, planet.radius, 0, Math.PI * 2);
        ctx.fill();
        // Four brackets turning slowly round the planet: it is locked.
        ctx.globalAlpha = 0.95;
        this.painter.lockBrackets(ctx, planet.x, planet.y, r, this.time);
        if (kind === 'antigravity') {
          // Rays pushing out, or pulling in when the planet is turned already: what the planet will do to shots.
          const back = !!planet.reversed;
          ctx.lineWidth = 2;
          ctx.globalAlpha = 0.85;
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4 + Math.PI / 8;
            const [inner, outer] = back ? [planet.radius + 30, planet.radius + 14] : [planet.radius + 14, planet.radius + 30];
            ctx.beginPath();
            ctx.moveTo(planet.x + Math.cos(a) * inner, planet.y + Math.sin(a) * inner);
            ctx.lineTo(planet.x + Math.cos(a) * outer, planet.y + Math.sin(a) * outer);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          ctx.font = `700 11px ${FONTS.mono}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = color;
          fillTextUpright(ctx, t(back ? 'powerup.antigravityBack' : 'powerup.antigravityTurn').toUpperCase(), planet.x, planet.y, 0, -planet.radius - 38);
        } else {
          // The crack that will split it.
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(planet.x - planet.radius * 0.45, planet.y - planet.radius * 0.5);
          ctx.lineTo(planet.x - planet.radius * 0.1, planet.y - planet.radius * 0.05);
          ctx.lineTo(planet.x + planet.radius * 0.18, planet.y + planet.radius * 0.12);
          ctx.lineTo(planet.x + planet.radius * 0.45, planet.y + planet.radius * 0.5);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    if (scene.placement?.target && scene.placement.kind !== 'planetkiller' && scene.placement.kind !== 'antigravity') {
      const { owner, kind, target } = scene.placement;
      const from = match.world.ships[owner];
      const nextWormhole = nextWormholeId(match.world);
      const color = kind === 'teleport' || kind === 'defense' ? match.players[owner].color : kind === 'wormhole' ? portalColor(nextWormhole) : POWER_UP_COLORS[kind];
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.85 + 0.15 * pulse;
      ctx.lineWidth = 2;
      if (kind === 'defense') {
        // In the colour of whoever is aiming it, like the ring that will stay on the field.
        ctx.strokeStyle = color;
        // The turret as it would stand, with its three zones and the chance of a hit in each. A planet has only
        // one defense, so one already there is marked: this one will replace it.
        const planet = defensePlanet(match.world.planets, target);
        if (planet) {
          this.painter.defense(ctx, { x: target.x, y: target.y, radius: planet.radius * POWER_UP.DEFENSE_RADIUS_SHARE }, planet, color, this.time, 1, undefined, true, false);
          const standing = match.world.defenses.find((o) => o.planet === planet.seed && !o.wrecked);
          if (standing) {
            ctx.globalAlpha = 1;
            ctx.font = `700 11px ${FONTS.mono}`;
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ff5c5c';
            // Above or below the planet as it appears on the screen.
            const below = isTurned() ? standing.x < planet.x : standing.y > planet.y;
            fillTextUpright(ctx, t('powerup.defenseReplaces').toUpperCase(), standing.x, standing.y, 0, below ? 22 : -16);
          }
        }
        ctx.beginPath();
        ctx.arc(target.x, target.y, 7 + 2 * pulse, 0, Math.PI * 2);
        ctx.stroke();
      } else if (kind === 'blackhole') {
        // The would-be horizon: a dark core inside a bright accretion ring.
        // Too close to another ship, the click would do nothing: the ring turns red, those ships show their keep-out circle, and it says so.
        const r = POWER_UP.BLACKHOLE_RADIUS;
        const blocked = !!scene.placement.blocked;
        if (blocked) {
          ctx.strokeStyle = '#ff5c5c';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 5]);
          match.world.ships.forEach((s, i) => {
            if (i === owner || !s.alive) return;
            ctx.beginPath();
            ctx.arc(s.x, s.y, POWER_UP.BLACKHOLE_PLAYER_GAP, 0, Math.PI * 2);
            ctx.stroke();
          });
          ctx.setLineDash([]);
          ctx.lineWidth = 2;
        }
        this.painter.blackHoleGhost(ctx, target.x, target.y, r, pulse, this.time);
        if (blocked) {
          ctx.globalAlpha = 1;
          ctx.font = `700 11px ${FONTS.mono}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ff5c5c';
          ctx.fillText(t('powerup.blackholeClose').toUpperCase(), target.x, target.y + (target.y > 60 ? -r - 14 : r + 22));
          ctx.globalAlpha = 0.85 + 0.15 * pulse;
        }
        ctx.fillStyle = COLORS.plate;
        ctx.beginPath();
        ctx.arc(target.x, target.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 'wormhole') {
        // The portal being set is a ghost of itself. Once the first is set it stays on the field, solid, with a
        // thread to the second being aimed, in the colour the pair will have. A portal cannot overlap another:
        // the ghost then turns red and says so, because the click would do nothing.
        const first = scene.placement.first;
        const facing = first ? Math.atan2(target.y - first.y, target.x - first.x) : Math.atan2(target.y - from.y, target.x - from.x);
        const blocked = !!scene.placement.blocked;
        // Too close to another ship is a reason of its own: those ships show their keep-out circle.
        const nearShip = blocked && match.world.ships.some((s, i) => i !== owner && s.alive && Math.hypot(target.x - s.x, target.y - s.y) < WORMHOLE.PLAYER_GAP);
        if (nearShip) {
          ctx.save();
          ctx.strokeStyle = '#ff5c5c';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 5]);
          match.world.ships.forEach((s, i) => {
            if (i === owner || !s.alive) return;
            ctx.beginPath();
            ctx.arc(s.x, s.y, WORMHOLE.PLAYER_GAP, 0, Math.PI * 2);
            ctx.stroke();
          });
          ctx.restore();
        }
        if (first) {
          ctx.save();
          ctx.globalAlpha = blocked ? 0.5 : 0.25;
          ctx.strokeStyle = blocked ? '#ff5c5c' : color;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 6]);
          ctx.beginPath();
          ctx.moveTo(first.x, first.y);
          ctx.lineTo(target.x, target.y);
          ctx.stroke();
          ctx.restore();
          this.painter.portal(ctx, first.x, first.y, facing, WORMHOLE.RADIUS, color, this.time, 1, 0, 1);
        }
        this.painter.portal(ctx, target.x, target.y, first ? facing + Math.PI : facing, WORMHOLE.RADIUS, color, this.time, blocked ? 0.3 : 0.7, 1, 1);
        ctx.globalAlpha = 1;
        ctx.font = `700 11px ${FONTS.mono}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = blocked ? '#ff5c5c' : color;
        // The labels sit on the far side of each portal from the other, so two close ones do not overprint.
        const side = first && (isTurned() ? target.x <= first.x : target.y >= first.y) ? 1 : -1;
        const reach = WORMHOLE.RADIUS * 1.12 + 10;
        fillTextUpright(ctx, t(nearShip ? 'powerup.blackholeClose' : blocked ? 'powerup.wormholeClose' : first ? 'powerup.wormholeSecond' : 'powerup.wormholeFirst').toUpperCase(), target.x, target.y, 0, side * reach);
        if (first) {
          ctx.fillStyle = color;
          fillTextUpright(ctx, t('powerup.wormholeFirst').toUpperCase(), first.x, first.y, 0, -side * reach);
        }
      } else if (kind === 'nebula') {
        // The reach of the cloud as a plain ring: it must not wobble while the aim moves. The cloud that
        // lands gets its own random outline (its seed is drawn when it is laid).
        this.painter.nebulaReach(ctx, target.x, target.y, NEBULA.RADIUS);
        ctx.setLineDash([]);
        ctx.globalAlpha *= 0.45;
        ctx.beginPath();
        ctx.arc(target.x, target.y, NEBULA.RADIUS * 0.55, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // The door: a ring with a solid core and a crosshair.
        this.painter.teleportGhost(ctx, target.x, target.y, color, pulse, this.time);
      }
      ctx.restore();
    }
    // The symbol of what each ship holds, small above the ship. Activation is shown in the HUD strip.
    for (const p of match.players) {
      if (!p.powerUp || !p.alive) continue;
      const ship = match.world.ships[p.id];
      this.painter.heldSymbol(ctx, p.powerUp, powerUpColor(p.powerUp), ship.x, ship.y);
      // A shield is a bubble round the ship.
      if (p.powerUp === 'shield') this.painter.shield(ctx, ship.x, ship.y, pulse, this.time);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'start';
  }

  /** A planet whose gravity is turned round sends out rings that spread away from it, for as long as it pushes. */
  private drawRepelWaves(match: Match, scene: Scene): void {
    if (!match.powerUps) return;
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = POWER_UP_COLORS.antigravity;
    ctx.lineWidth = 1.6;
    for (const planet of scene.world.planets) {
      if (!planet.reversed) continue;
      // A faint rim in the antigravity colour marks the planet that pushes.
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.arc(planet.x, planet.y, planet.radius + 2, 0, Math.PI * 2);
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        const phase = (this.time * 0.7 + k / 3) % 1;
        ctx.globalAlpha = 0.6 * (1 - phase);
        this.painter.repelRing(ctx, planet.x, planet.y, planet.radius + 6 + phase * 80, phase);
      }
    }
    ctx.restore();
  }

  /**
   * Chevron on the field edge pointing at a shot that has left the plate, with how far outside the field it is (0 at the edge,
   * counting up until it counts as lost). The chevron turns white in the last stretch.
   */
  /**
   * The gate a shot flies at in a loop: where it is carried across, a doorway opens in the look's own wormhole style, in the
   * shooter's colour, and the shot fades into it. Across the field the gate it will come out of opens too, a little less.
   */
  private drawLoopGates(ctx: CanvasRenderingContext2D, lens: Lens, color: string, width: number, height: number): void {
    const open = (x: number, y: number, out: number, strength: number): void => this.painter.loopGate(ctx, { x, y, out, color, strength, time: this.time });
    open(lens.x, lens.y, lens.out, lens.strength);
    const out = acrossOf(lens.out);
    const across = gatePoint(out, lens.at, width, height);
    open(across.x, across.y, out, lens.strength * 0.7);
  }

  private drawOffscreenMarker(x: number, y: number, color: string): void {
    const { ctx } = this;
    const inset = 18;
    const { width, height } = this.field;
    const cx = Math.min(width - inset, Math.max(inset, x));
    const cy = Math.min(height - inset, Math.max(inset, y));
    const a = Math.atan2(y - cy, x - cx);
    const beyond = Math.max(-x, x - width, -y, y - height, 0);
    const left = Math.max(0, 1 - beyond / PHYSICS.OUT_MARGIN);
    const danger = left < 0.25;
    ctx.save();
    ctx.translate(cx, cy);
    this.painter.offscreenArrow(ctx, color, danger, a);
    ctx.font = `600 15px ${FONTS.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = rgba(danger ? COLORS.bone : color, 0.9);
    const [ox, oy] = screenOffset(-Math.cos(a) * 30, -Math.sin(a) * 30);
    fillTextUpright(ctx, String(Math.round(beyond)), 0, 0, ox, oy);
    ctx.restore();
  }

  /** Whether this ship is the one the person at the screen aims, in the first seconds of its first turn of the round. */
  private isPinged(match: Match, id: number): boolean {
    const player = match.players[id];
    if (match.attract || match.spectating || player.cpu || player.shots > 0 || match.phaseTime >= LOCATE_PING.DURATION) return false;
    return id === (match.viewer ?? match.focus);
  }

  /** The number of a ship's seat, upright above it, in a light shade of its colour and edged dark so it reads on any ground. */
  private seatNumber(n: number, x: number, y: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.font = `700 15px ${FONTS.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = rgba(COLORS.plate, 0.9);
    strokeTextUpright(ctx, String(n), x, y, 0, -34);
    // Lighter than the ship, so the dimmer colours still read against the dark ground.
    ctx.fillStyle = lighten(color, 0.45);
    fillTextUpright(ctx, String(n), x, y, 0, -34);
    ctx.restore();
  }

  /** A ship's aim while aiming: the arrow (as far as it may be shown) and, in a salvo, the ring of an aim locked in. */
  private drawAimMarks(match: Match, i: number, x: number, y: number, current: boolean): void {
    const { ctx } = this;
    const player = match.players[i];
    if (match.aimVisible(i)) {
      const aim = current ? 'full' : match.salvo && player.locked ? 'ghost' : match.salvo && player.cpu ? 'thin' : null;
      if (aim) this.painter.aimVector(ctx, x, y, player.angle, player.power, player.color, aim, this.time);
    }
    if (match.salvo && player.locked) {
      ctx.save();
      ctx.strokeStyle = rgba(player.color, 0.55);
      ctx.lineWidth = 1.2;
      this.painter.lockedRing(ctx, x, y);
      ctx.restore();
    }
  }

  private drawShips(match: Match, scene: Scene, seatNumbers: boolean): void {
    const { ctx } = this;
    const live = !scene.camera;
    const planning = live && match.phase === 'aiming';
    // Dark Matter draws this ship's aim over itself.
    const darkAimer = this.darkAimer(match, scene);

    scene.world.ships.forEach((ship, i) => {
      if (!ship.alive || !match.shipVisible(i)) return;
      const player = match.players[i];
      const color = player.color;
      if (player.target) return this.painter.target(ctx, ship.x, ship.y, color, this.time);
      const current = planning && match.focus === i;
      if (ship.pull) {
        const strength = Math.min(1, ship.pull / (SUDDEN_DEATH.PULL_STEP * SUDDEN_DEATH.PULL_STEPS));
        this.painter.pull(ctx, ship.x, ship.y, color, this.time, strength, 40 + 60 * strength);
      }

      if (current) {
        ctx.save();
        ctx.translate(ship.x, ship.y);
        this.painter.selection(ctx, color, this.time);
        ctx.restore();
        // Shot clock: an arc around the ship that runs down.
        if (match.shotClock !== null) this.painter.shotClock(ctx, ship.x, ship.y, color, match.shotClock);
      }

      if (planning && this.isPinged(match, i)) this.painter.locatePing(ctx, ship.x, ship.y, color, match.phaseTime);

      const aimShown = match.aimVisible(i);
      if (planning && i !== darkAimer) this.drawAimMarks(match, i, ship.x, ship.y, current);

      // Neighbour grace period: the ship that the aiming player's shot flies through gets a shield.
      if (planning && match.focus >= 0 && match.sparedFor(match.focus).includes(i)) this.painter.sparedRing(ctx, ship.x, ship.y, this.time);

      // A falling ship is drawn with the world, under the hole.
      if (live && match.swallowProgress(i) > 0) return;
      ctx.save();
      ctx.translate(ship.x, ship.y);
      // Hidden aim: a ship that is aiming must not give its heading away — it keeps pointing at the middle.
      const hideHeading = planning && !aimShown;
      const heading = hideHeading ? (Math.atan2(ship.y - scene.world.height / 2, scene.world.width / 2 - ship.x) * 180) / Math.PI : player.angle;
      ctx.rotate((-heading * Math.PI) / 180);
      (shipDesignFor(player.seat) ?? this.painter).ship(ctx, color, this.time, current && aimShown ? 1 : 0, i * 1.7);
      ctx.restore();
      if (seatNumbers) this.seatNumber(player.seat + 1, ship.x, ship.y, color);
    });
  }

  /**
   * A ship with pods round it has hit an enemy: its fans cheer — a hop out of their orbit and a burst of light each,
   * the bigger the more of them there are.
   */
  cheer(match: Match, ship: number): void {
    let cheers = this.cheers.get(match);
    if (!cheers) this.cheers.set(match, (cheers = new Map()));
    cheers.set(ship, this.time);
  }

  /** What a call came to, as the callout over its pod says it: right or wrong, and with a bet on the ship the odds it has now (or that it is insured). */
  private callResult(match: Match, player: number, call: { kind: CallKind; state: 'open' | 'right' | 'wrong' }): string {
    // A bet settled in the same flight (its side fell) took the call with it: then only right or wrong.
    const bet = match.bets.betOf(player);
    const open = bet && !('won' in bet) ? bet : null;
    const right = call.state === 'right';
    if (right && call.kind === 'hitBy' && bet) return t('fans.insured');
    const head = t(right ? 'fans.callRight' : 'fans.callWrong');
    if (open) return `${head} · ×${oddsLabel(oddsOf(open))}`;
    return right && !bet ? `${head} +${FANS.CALL_POINTS[call.kind]}` : head;
  }

  /**
   * The escape pods, online: every person shot down this round drifts in one, ejected from where their ship blew up.
   * Once they root for a ship (or bet on it), their pod flies over and circles it with the other fans, and hops with
   * a flash whenever they cheer it on. When that ship goes down with nobody of its side left, its fans' pods go up
   * too, one after another; a bet lost any other way puts the pod's light out, and it drifts off on its own.
   * Only a screen that is out of the round sees them (shot down, or in the stands): ringed by pods and UFOs, a player
   * still in would be put off. They fly on unseen there, so they are in place once that player is out too.
   */
  private drawPods(match: Match, scene: Scene, effects: Effects): void {
    // Nobody shot down and nobody in the stands rooting (most of the time): nothing to fly, nothing to work out.
    if (!match.players.some(shotDown) && !match.standsFans.all.size) {
      this.pods.get(match)?.clear();
      this.ufos.get(match)?.clear();
      return;
    }
    const { ctx } = this;
    let pods = this.pods.get(match);
    if (!pods) this.pods.set(match, (pods = new Map()));
    const { width, height } = scene.world;
    const dt = Math.min(0.1, Math.max(0, this.time - (this.podClock.get(match) ?? this.time)));
    this.podClock.set(match, this.time);
    const cheers = this.cheers.get(match);
    const shown = match.rooting;

    // Who circles which ship: the fans of a side gather round its ship (a living teammate, once the one named is gone).
    const fans = new Map<number, number[]>();
    for (const [player, fan] of match.fans.all) {
      const side = match.sideOf(fan.pick);
      const host = scene.world.ships[fan.pick]?.alive ? fan.pick : match.players.find((p) => p.alive && match.sideOf(p.id) === side)?.id;
      if (host === undefined) continue;
      const list = fans.get(host);
      if (list) list.push(player);
      else fans.set(host, [player]);
    }
    const orbitOf = new Map<number, { host: number; slot: number; of: number }>();
    for (const [host, list] of fans) list.forEach((player, slot) => orbitOf.set(player, { host, slot, of: list.length }));

    for (const player of match.players) {
      const ship = scene.world.ships[player.id];
      if (!ship || !shotDown(player)) {
        pods.delete(player.id);
        continue;
      }
      let pod = pods.get(player.id);
      if (!pod || pod.round !== match.round) {
        // Off away from the middle of the field, turned a little by the seat so two pods never fly the same way.
        const away = Math.atan2(ship.y - height / 2, ship.x - width / 2) + Math.sin(player.id * 2.3) * 0.7;
        // Flung nose first out of the blast, fast at first.
        pod = launchPod(ship.x, ship.y, away, this.time, match.round);
        pod.cheers = match.fans.of(player.id)?.cheers ?? 0;
        pods.set(player.id, pod);
      }
      if (pod.gone) continue;
      const fan = match.fans.of(player.id);
      if (fan && fan.cheers > pod.cheers) {
        pod.cheers = fan.cheers;
        pod.cheeredAt = this.time;
      }
      const age = this.time - pod.since;
      const orbit = orbitOf.get(player.id);
      // The more calls its fan got right this match, the more epic its cheers: bigger, longer, a higher hop.
      const epic = match.cheerLevel(player.id);
      const own = ownCheer(epic);
      if (orbit) {
        pod.host = orbit.host;
        pod.slot = orbit.slot;
      } else if (pod.host !== undefined && pod.boomAt === undefined && !scene.world.ships[pod.host]?.alive) {
        // The ship it circled went down with nobody of its side left to fly on to: the pod goes up after it.
        pod.boomAt = this.time + POD.BOOM_DELAY + pod.slot * POD.BOOM_STAGGER;
      }
      // Where it is headed: coasting out of its wreck at first, engines off; then round the ship it roots for, matching
      // the orbit's own speed, or cruising slowly on. Caught in a blast, it stops.
      const launching = age < POD.LAUNCH_SECONDS && pod.boomAt === undefined;
      let goal: PodGoal | null = null;
      if (launching) goal = null;
      else if (pod.boomAt !== undefined) goal = { x: pod.x, y: pod.y, vx: 0, vy: 0 };
      else if (orbit) {
        // Round the backed ship, the fans spread evenly; a cheer throws them out a little and back, the ship's hit all of them, a fan's own just theirs.
        const host = scene.world.ships[orbit.host];
        const cheerAge = this.time - (cheers?.get(orbit.host) ?? -99);
        const ownAge = this.time - pod.cheeredAt;
        const hop =
          (cheerAge < POD.CHEER_SECONDS ? Math.sin((Math.PI * cheerAge) / POD.CHEER_SECONDS) * (10 + 3 * orbit.of) : 0) +
          (ownAge < own.seconds ? Math.sin((Math.PI * ownAge) / own.seconds) * own.hop : 0);
        const angle = this.time * POD.ORBIT_SPEED + (orbit.slot / orbit.of) * Math.PI * 2;
        const r = POD.ORBIT + hop;
        goal = { x: host.x + Math.cos(angle) * r, y: host.y + Math.sin(angle) * r, vx: -Math.sin(angle) * r * POD.ORBIT_SPEED, vy: Math.cos(angle) * r * POD.ORBIT_SPEED };
      } else {
        // Adrift: on the way it was flung, wandering a little, and kept off the field's edge (and the bars over it).
        const way = Math.atan2(pod.dy, pod.dx) + Math.sin(this.time * 0.3 + player.id * 1.7) * 0.5;
        const inward = (near: number) => Math.max(0, POD.EDGE - near) * POD.EDGE_PUSH;
        goal = {
          vx: Math.cos(way) * POD.DRIFT + inward(pod.x) - inward(width - pod.x),
          vy: Math.sin(way) * POD.DRIFT + inward(pod.y) - inward(height - pod.y),
        };
      }
      const speed = flyPodFrame(pod, dt, goal, launching, width, height);
      // Shaking in the blast that is about to take it.
      const shake = pod.boomAt !== undefined ? 1.5 * Math.min(1, (this.time - pod.boomAt + POD.BOOM_DELAY) / POD.BOOM_DELAY) : 0;
      const x = pod.x + Math.sin(this.time * 70 + player.id) * shake;
      const y = pod.y + Math.cos(this.time * 63 + player.id) * shake;
      if (pod.boomAt !== undefined && this.time >= pod.boomAt) {
        if (shown) effects.podBurst(x, y, player.color);
        pod.gone = true;
        continue;
      }
      if (!shown) continue;

      const bet = match.bets.betOf(player.id);
      const lost = !!bet && 'won' in bet && !bet.won;
      const cheerAge = orbit ? this.time - (cheers?.get(orbit.host) ?? -99) : 99;
      if (cheerAge < POD.CHEER_SECONDS) this.painter.podCheer(ctx, x, y, player.color, cheerAge / POD.CHEER_SECONDS, orbit!.of, epic);
      // The fan's own cheer: a smaller burst, from this pod alone.
      const ownAge = this.time - pod.cheeredAt;
      if (ownAge < own.seconds) this.painter.podCheer(ctx, x, y, player.color, ownAge / own.seconds, 0, epic);
      // The streak it leaves while it is flung, fading behind it.
      if (launching || pod.path.length) {
        if (launching && speed > POD.STREAK_SPEED) pod.path.push({ x, y, at: this.time, fade: 1 });
        while (pod.path.length && this.time - pod.path[0].at > POD.STREAK_SECONDS) pod.path.shift();
        for (const p of pod.path) p.fade = 1 - (this.time - p.at) / POD.STREAK_SECONDS;
        if (pod.path.length > 1) this.painter.podLaunch(ctx, pod.path, player.color);
      }
      if (player.id === match.viewer && !match.spectating) this.pingOwn(pod, orbit?.host, x, y, player.color);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(POD.SCALE, POD.SCALE);
      this.painter.escapePod(ctx, player.color, this.time, { heading: pod.heading, thrust: lost ? 0 : pod.thrust, push: pod.push, phase: player.id * 0.37, beacon: !lost });
      ctx.restore();
      // The fan's call on the next shot: a badge over the pod while it is aimed, then right or wrong for a moment.
      const call = fan?.call;
      if (call) {
        const shown = call.state === 'open' ? 0 : (match.clock - call.at) / FANS.CALL_SHOWN;
        if (shown < 1) this.painter.podCall(ctx, x, y, t(`fans.call.${call.kind}`), call.state, shown, player.color);
        // Once, as it comes out: what it did to the bet, called out over the pod.
        const seen = `${call.kind}:${call.state}:${call.at}`;
        if (call.state !== 'open' && pod.callSeen !== seen) {
          pod.callSeen = seen;
          if (shown < 1) effects.callout('call', this.callResult(match, player.id, call), x, y, call.state === 'right' ? COLORS.sodium : COLORS.boneDim, false, -POD.CALLOUT_RISE);
        }
      }
    }
    this.drawUfos(match, scene, effects, dt, cheers, shown);
  }

  /**
   * The stands' UFOs, online: a spectator who roots for a ship (or bets on it) sends one in from the field's edge to
   * circle it on a ring of their own, outside the shot-down players' pods, the other way round. Only a few to a ship
   * are shown, the rest are counted beside the ring. A spectator's cheer makes theirs hop; when the ship goes down with
   * nobody of its side left, they go up with it, as the pods do.
   */
  /**
   * Your own pod or UFO, and only on your screen: it pings as a ship does at the start of a round, so you find it among
   * the others — as it comes out, whenever it flies to another ship, and every `POD.OWN_PING_EVERY` seconds.
   */
  private pingOwn(pod: Pod, host: number | undefined, x: number, y: number, color: string): void {
    if (pod.boomAt !== undefined) return;
    if (pod.pingAt === undefined || host !== pod.pingHost || this.time - pod.pingAt >= POD.OWN_PING_EVERY) {
      pod.pingAt = this.time;
      pod.pingHost = host;
    }
    const age = this.time - pod.pingAt;
    if (age < LOCATE_PING.DURATION) this.painter.locatePing(this.ctx, x, y, color, age, POD.OWN_PING_SCALE);
  }

  private drawUfos(match: Match, scene: Scene, effects: Effects, dt: number, cheers: Map<number, number> | undefined, shown: boolean): void {
    const { ctx } = this;
    let ufos = this.ufos.get(match);
    if (!ufos) this.ufos.set(match, (ufos = new Map()));
    const { width, height } = scene.world;
    // Who circles which ship, in the order they came; a UFO whose spectator stopped rooting (or left) is gone.
    const byHost = new Map<number, number[]>();
    for (const [seat, fan] of match.standsFans.all) {
      if (!match.crowd.seat(seat)?.present) continue;
      const side = match.sideOf(fan.pick);
      const host = scene.world.ships[fan.pick]?.alive ? fan.pick : match.players.find((p) => p.alive && match.sideOf(p.id) === side)?.id;
      if (host === undefined) continue;
      const list = byHost.get(host);
      if (list) list.push(seat);
      else byHost.set(host, [seat]);
    }
    for (const [seat, ufo] of ufos) if (!match.standsFans.of(seat) || ufo.round !== match.round) ufos.delete(seat);
    // Every one of them is shown: the inner ring first, then rings further out, each a little roomier.
    const orbits = new Map<number, { host: number; index: number; ring: number; slot: number; of: number }>();
    for (const [host, seats] of byHost) seats.forEach((seat, index) => orbits.set(seat, { host, index, ...standsSlot(index, seats.length) }));
    for (const [seat, orbit] of orbits) {
      if (ufos.has(seat)) continue;
      // In from the edge of the field, a different place for every seat, headed for the ship.
      const a = seat * 2.4 + 0.7;
      const reach = Math.min((width / 2 - POD.MARGIN * 2) / Math.max(1e-6, Math.abs(Math.cos(a))), (height / 2 - POD.MARGIN * 2) / Math.max(1e-6, Math.abs(Math.sin(a))));
      const x = width / 2 + Math.cos(a) * reach;
      const y = height / 2 + Math.sin(a) * reach;
      const host = scene.world.ships[orbit.host];
      const ufo = launchPod(x, y, Math.atan2(host.y - y, host.x - x), this.time - POD.LAUNCH_SECONDS, match.round);
      ufo.vx = 0;
      ufo.vy = 0;
      ufo.cheers = match.standsFans.of(seat)?.cheers ?? 0;
      ufos.set(seat, ufo);
    }
    // The stands make no calls, so their cheers stay plain.
    const own = ownCheer(0);
    for (const [seat, ufo] of ufos) {
      if (ufo.gone) continue;
      const orbit = orbits.get(seat);
      const fan = match.standsFans.of(seat);
      if (fan && fan.cheers > ufo.cheers) {
        ufo.cheers = fan.cheers;
        ufo.cheeredAt = this.time;
      }
      if (orbit) {
        ufo.host = orbit.host;
        ufo.slot = orbit.index;
      } else if (ufo.host !== undefined && ufo.boomAt === undefined && !scene.world.ships[ufo.host]?.alive) {
        ufo.boomAt = this.time + POD.BOOM_DELAY + ufo.slot * POD.STANDS_STAGGER;
      }
      let goal: PodGoal | null;
      if (ufo.boomAt !== undefined) goal = { x: ufo.x, y: ufo.y, vx: 0, vy: 0 };
      else if (orbit) {
        const host = scene.world.ships[orbit.host];
        const cheerAge = this.time - (cheers?.get(orbit.host) ?? -99);
        const ownAge = this.time - ufo.cheeredAt;
        const hop =
          (cheerAge < POD.CHEER_SECONDS ? Math.sin((Math.PI * cheerAge) / POD.CHEER_SECONDS) * 8 : 0) +
          (ownAge < own.seconds ? Math.sin((Math.PI * ownAge) / own.seconds) * own.hop : 0);
        // The rings turn against each other, the outer ones a little slower, so a crowd does not wheel round as one.
        const speed = (orbit.ring % 2 ? 1 : -1) * POD.STANDS_ORBIT_SPEED / (1 + orbit.ring * 0.3);
        const angle = this.time * speed + ((orbit.slot + orbit.ring * 0.5) / orbit.of) * Math.PI * 2;
        const r = POD.STANDS_ORBIT + orbit.ring * POD.STANDS_RING_GAP + hop;
        goal = { x: host.x + Math.cos(angle) * r, y: host.y + Math.sin(angle) * r, vx: -Math.sin(angle) * r * speed, vy: Math.cos(angle) * r * speed };
      } else continue;
      flyPodFrame(ufo, dt, goal, false, width, height);
      const shake = ufo.boomAt !== undefined ? 1.5 * Math.min(1, (this.time - ufo.boomAt + POD.BOOM_DELAY) / POD.BOOM_DELAY) : 0;
      const x = ufo.x + Math.sin(this.time * 70 + seat) * shake;
      const y = ufo.y + Math.cos(this.time * 63 + seat) * shake;
      const color = seatColor(seat);
      if (ufo.boomAt !== undefined && this.time >= ufo.boomAt) {
        if (shown) effects.ufoBurst(x, y, color);
        ufo.gone = true;
        continue;
      }
      if (!shown) continue;
      const bet = match.stands.betOf(seat);
      const lost = !!bet && 'won' in bet && !bet.won;
      const ownAge = this.time - ufo.cheeredAt;
      if (ownAge < own.seconds) this.painter.podCheer(ctx, x, y, color, ownAge / own.seconds, 0);
      if (match.spectating && seat === match.spectatorId) this.pingOwn(ufo, orbit?.host, x, y, color);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(POD.SCALE, POD.SCALE);
      this.painter.spectatorPod(ctx, color, this.time, { heading: ufo.heading, thrust: lost ? 0 : ufo.thrust, push: ufo.push, phase: seat * 0.53 + 0.2, beacon: !lost });
      ctx.restore();
    }
  }
}

/** A fan's own cheer at `epic` (their right calls this match): how long it lasts and how high their pod hops. */
function ownCheer(epic: number): { seconds: number; hop: number } {
  return { seconds: POD.OWN_CHEER_SECONDS * (1 + 0.15 * epic), hop: POD.OWN_HOP * (1 + 0.3 * epic) };
}

/** Ease that overshoots a little before settling, 0 → 1. */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

let nextTrailId = 0;
/** How far past the field's edge a cached trail is still kept, in field units: shots that fly off do so on the screen's margin. */
const TRAIL_MARGIN = 200;

/** Which way, in the field plane, a classic planet sprite is lit from. */
const SPRITE_LIGHT_ANGLE = Math.atan2(LIGHT[1], LIGHT[0]);
