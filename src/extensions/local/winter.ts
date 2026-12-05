import { choosePalette, defineExtension, type App, extensionStore, getLang, setLookOverlay, type LookOverlay } from '../api';
import './winter.css';

/**
 * Winter: in December every planet wears a coat of ice, frost creeps in from the frame, shots leave sparkling dust, the players wear red, green and gold
 * and the menus turn festive. A strip under the install hint turns it off (and on again). Pixels only: nothing goes to the relay.
 *
 * Spike. `?season=winter` turns it on outside December, `?season=off` keeps it off for a visit.
 */

const ID = 'winter';
const PALETTE = `${ID}:festive`;

const store = extensionStore<{ off: boolean }>(ID, {
  version: 1,
  fallback: () => ({ off: false }),
  check: (value): value is { off: boolean } => typeof value === 'object' && value !== null && typeof (value as { off?: unknown }).off === 'boolean',
});

function inSeason(): boolean {
  const asked = new URLSearchParams(location.search).get('season');
  if (asked === 'winter') return true;
  if (asked === 'off') return false;
  return new Date().getMonth() === 11;
}

// --- Planets: every world under a coat of ice. Painted once per planet into its sprite. ---

function icePlanet(ctx: CanvasRenderingContext2D, planet: { radius: number; seed: number }): void {
  const r = planet.radius;
  let seed = (planet.seed % 2147483646) + 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();

  // A glaze over the whole world, bluer towards the edge.
  const glaze = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
  glaze.addColorStop(0, 'rgba(230, 245, 255, 0.04)');
  glaze.addColorStop(1, 'rgba(150, 200, 245, 0.28)');
  ctx.fillStyle = glaze;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Polar caps with a ragged edge: a big one on top, a smaller one below.
  for (const [side, reach] of [[-1, 0.2 + rnd() * 0.1], [1, 0.12 + rnd() * 0.08]] as const) {
    const edge = r * (1 - reach * 2) * -side;
    const cap = ctx.createLinearGradient(0, side * r, 0, -edge);
    cap.addColorStop(0, 'rgba(250, 253, 255, 0.9)');
    cap.addColorStop(1, 'rgba(215, 235, 255, 0.55)');
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.moveTo(-r * 1.1, side * r * 1.1);
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const x = -r + (2 * r * i) / steps;
      ctx.lineTo(x, -edge + side * -1 * (rnd() - 0.3) * r * 0.16);
    }
    ctx.lineTo(r * 1.1, side * r * 1.1);
    ctx.closePath();
    ctx.fill();
  }

  // Cracks in the ice.
  ctx.strokeStyle = 'rgba(235, 248, 255, 0.4)';
  ctx.lineWidth = r * 0.02;
  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    let x = (rnd() - 0.5) * r * 1.4;
    let y = (rnd() - 0.5) * r * 1.4;
    let a = rnd() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      a += (rnd() - 0.5) * 1.2;
      x += Math.cos(a) * r * 0.18;
      y += Math.sin(a) * r * 0.18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Rime: fine white specks.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (let i = 0; i < 40; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.sqrt(rnd()) * r;
    ctx.fillRect(Math.cos(a) * d, Math.sin(a) * d, r * 0.025, r * 0.025);
  }
  ctx.restore();

  // A cold rim and a glint of light on the ice.
  ctx.strokeStyle = 'rgba(200, 235, 255, 0.7)';
  ctx.lineWidth = r * 0.06;
  ctx.shadowColor = 'rgba(170, 220, 255, 0.9)';
  ctx.shadowBlur = r * 0.25;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  const glint = ctx.createRadialGradient(-r * 0.42, -r * 0.45, 0, -r * 0.42, -r * 0.45, r * 0.35);
  glint.addColorStop(0, 'rgba(255, 255, 255, 0.7)');
  glint.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glint;
  ctx.beginPath();
  ctx.arc(-r * 0.42, -r * 0.45, r * 0.35, 0, Math.PI * 2);
  ctx.fill();
  // A twinkle on the glint: a small four-pointed star.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  const sx = -r * 0.48;
  const sy = -r * 0.52;
  const len = r * 0.22;
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    ctx.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len);
    ctx.lineTo(sx + Math.cos(a + Math.PI / 4) * len * 0.15, sy + Math.sin(a + Math.PI / 4) * len * 0.15);
  }
  ctx.closePath();
  ctx.fill();
}

// --- Frost: a cockpit glass icing over from its frame. Painted once per window size, one drawImage a frame. ---

let frostCache: { w: number; h: number; image: HTMLCanvasElement } | null = null;

function frostImage(w: number, h: number): HTMLCanvasElement {
  if (frostCache && frostCache.w === w && frostCache.h === h) return frostCache.image;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const s = Math.min(w, h) / 800;
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Breath on the glass: a milky haze in uneven patches.
  ctx.fillStyle = 'rgba(205, 225, 245, 0.1)';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = (40 + rnd() * 120) * s;
    const patch = ctx.createRadialGradient(x, y, 0, x, y, r);
    patch.addColorStop(0, `rgba(235, 245, 255, ${0.04 + rnd() * 0.07})`);
    patch.addColorStop(1, 'rgba(235, 245, 255, 0)');
    ctx.fillStyle = patch;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Grain: tiny six-armed crystals all over, in one path.
  ctx.strokeStyle = 'rgba(245, 250, 255, 0.3)';
  ctx.lineWidth = Math.max(0.6, 0.7 * s);
  ctx.beginPath();
  const grains = Math.min(4000, Math.round((w * h) / (600 * Math.max(1, s * s))));
  for (let i = 0; i < grains; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = (0.8 + rnd() * 2.6) * s;
    const turn = rnd() * Math.PI;
    for (let k = 0; k < 3; k++) {
      const a = turn + (k * Math.PI) / 3;
      ctx.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  }
  ctx.stroke();

  // Ice ferns growing in from the frame: each branch splits at 60°, as ice does on a window.
  ctx.strokeStyle = 'rgba(248, 252, 255, 0.45)';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(200, 230, 255, 0.9)';
  ctx.shadowBlur = 2 * s;
  const edges: { count: number; at: () => [number, number, number] }[] = [
    { count: Math.round(w / (150 * s)), at: () => [rnd() * w, h, -Math.PI / 2] },
    { count: Math.round(w / (240 * s)), at: () => [rnd() * w, 0, Math.PI / 2] },
    { count: Math.round(h / (190 * s)), at: () => [0, rnd() * h, 0] },
    { count: Math.round(h / (190 * s)), at: () => [w, rnd() * h, Math.PI] },
  ];
  for (const edge of edges) {
    for (let i = 0; i < edge.count; i++) {
      const [x, y, inward] = edge.at();
      ctx.lineWidth = (0.8 + rnd() * 0.8) * s;
      fern(ctx, x, y, inward + (rnd() - 0.5) * 1.1, (28 + rnd() * 60) * s, 3, rnd);
    }
  }
  ctx.shadowBlur = 0;

  // The canopy stays clear in the middle, where the pilot looks: the ice keeps to the frame, thickest low down.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.save();
  ctx.translate(w / 2, h * 0.46);
  ctx.scale(w / 2, h / 2);
  const clear = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.45);
  // Stops as a share of the radius 1.45 (a corner lies at about 1.41).
  clear.addColorStop(0, 'rgba(0, 0, 0, 0)');
  clear.addColorStop(0.82 / 1.45, 'rgba(0, 0, 0, 0)');
  clear.addColorStop(0.98 / 1.45, 'rgba(0, 0, 0, 0.25)');
  clear.addColorStop(1.15 / 1.45, 'rgba(0, 0, 0, 0.55)');
  clear.addColorStop(1, 'rgba(0, 0, 0, 0.8)');
  ctx.fillStyle = clear;
  ctx.fillRect(-1.6, -1.6, 3.2, 3.2);
  ctx.restore();
  ctx.globalCompositeOperation = 'source-over';

  frostCache = { w, h, image: canvas };
  return canvas;
}

function fern(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, length: number, depth: number, rnd: () => number): void {
  // A slightly crooked spine in a few steps, with side branches at 60° along it.
  const steps = 4;
  let px = x;
  let py = y;
  let a = angle;
  ctx.beginPath();
  ctx.moveTo(px, py);
  const joints: [number, number, number][] = [];
  for (let i = 0; i < steps; i++) {
    a += (rnd() - 0.5) * 0.25;
    px += Math.cos(a) * (length / steps);
    py += Math.sin(a) * (length / steps);
    ctx.lineTo(px, py);
    joints.push([px, py, a]);
  }
  ctx.stroke();
  if (depth === 0) return;
  const width = ctx.lineWidth;
  ctx.lineWidth = width * 0.7;
  for (let i = 0; i < joints.length - 1; i++) {
    const [jx, jy, ja] = joints[i];
    const rest = 1 - i / steps;
    for (const side of [1, -1]) {
      if (rnd() < 0.2) continue;
      fern(ctx, jx, jy, ja + side * Math.PI / 3, length * 0.42 * rest, depth - 1, rnd);
    }
  }
  ctx.lineWidth = width;
}

/**
 * The frost lies over the field as an element of its own, painted once per window size at one pixel per CSS pixel: the
 * compositor lays it over each frame for nothing, where drawing it into the field cost a full-screen `drawImage` a frame.
 */
let frostLayer: HTMLElement | null = null;
let frostSize = '';

function paintFrost(): void {
  if (!frostLayer) return;
  // Sharp on a sharp screen, but never more than two device pixels per CSS pixel: it is painted once, held in memory all match.
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = Math.round(innerWidth * dpr);
  const h = Math.round(innerHeight * dpr);
  if (`${w}x${h}` === frostSize) return;
  frostSize = `${w}x${h}`;
  frostCache = null;
  const begun = performance.now();
  frostLayer.replaceChildren(frostImage(w, h));
  performance.measure('winter:frost', { start: begun });
}

// --- Trails: a shot leaves sparkling dust behind it, gold and white, twinkling as it fades. ---

/** Two four-pointed sparkles (gold, white) with a soft glow, drawn once; a frame stamps them. */
let sparkSprites: HTMLCanvasElement[] | null = null;

function sparkles(): HTMLCanvasElement[] {
  if (sparkSprites) return sparkSprites;
  sparkSprites = ['255, 214, 120', '235, 245, 255'].map((rgb) => {
    const size = 48;
    const c = size / 2;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
    glow.addColorStop(0, `rgba(${rgb}, 0.9)`);
    glow.addColorStop(0.25, `rgba(${rgb}, 0.35)`);
    glow.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);
    // The star: four thin points, the cross longer than the diagonal.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    for (const [len, turn] of [[c * 0.95, 0], [c * 0.5, Math.PI / 4]] as const) {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(turn);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.lineTo(Math.cos(a + Math.PI / 4) * len * 0.12, Math.sin(a + Math.PI / 4) * len * 0.12);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    return canvas;
  });
  return sparkSprites;
}

const hash = (k: number): number => {
  const v = Math.sin(k * 91.7 + 13.3) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Sparkles along the path, one every `spacing` field units of flight. They are placed by the distance flown, so a sparkle stays
 * where it is while the track grows; `alphaAt` says how bright one is from how far behind the head it lies.
 */
function dust(ctx: CanvasRenderingContext2D, points: number[], spacing: number, size: number, time: number, reach: number, alphaAt: (behind: number) => number): void {
  if (points.length < 4) return;
  const images = sparkles();
  let total = 0;
  for (let i = 2; i < points.length; i += 2) total += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  let flown = 0;
  let next = spacing;
  for (let i = 2; i < points.length; i += 2) {
    const x0 = points[i - 2];
    const y0 = points[i - 1];
    const dx = points[i] - x0;
    const dy = points[i + 1] - y0;
    const step = Math.hypot(dx, dy);
    // A jump (a wormhole, a loop across the field) is no flight: no dust along it. Nor is the part too far behind the head.
    if (step > 40 || flown + step < total - reach) {
      flown += step;
      // The next sparkle stays on the same grid of distances, so the ones that are drawn do not move as the track grows.
      next = Math.max(next, Math.ceil(flown / spacing) * spacing);
      continue;
    }
    while (next <= flown + step) {
      const t = (next - flown) / step;
      const r = hash(Math.round(next / spacing));
      const base = next < total - reach ? 0 : alphaAt(total - next);
      if (base > 0.02) {
        const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(time * (2 + r * 3) + r * 20));
        const sz = size * (0.55 + r * 0.9) * (0.7 + 0.3 * twinkle);
        // Dust settles a little away from the line, on either side.
        const off = (hash(Math.round(next / spacing) + 7) - 0.5) * size * 1.2;
        const nx = -dy / step;
        const ny = dx / step;
        ctx.globalAlpha = base * twinkle;
        ctx.drawImage(images[r < 0.6 ? 0 : 1], x0 + dx * t + nx * off - sz / 2, y0 + dy * t + ny * off - sz / 2, sz, sz);
      }
      next += spacing;
    }
    flown += step;
  }
  ctx.globalAlpha = 1;
}

const trail: LookOverlay['trail'] = (ctx, points, _wormholes, _color, rank, fade) => {
  if (rank > 0) return;
  // What is left of the last flight: a sparse line of dust at its end that still twinkles.
  dust(ctx, points, 20, 7, performance.now() / 1000, 220, () => 0.45 * fade);
};

const liveTrail: LookOverlay['liveTrail'] = (ctx, points, _wormholes, _color, plasma, time) => {
  if (plasma) return;
  // Bright right behind the shot, dimming over the track behind it; only the last stretch sparkles, so a long flight costs no more.
  dust(ctx, points, 10, 11, time, 200, (behind) => 1 - behind / 210);
};

const OVERLAY: LookOverlay = { trail, liveTrail, planet: icePlanet };

// --- Snow over the menus: one small canvas at one pixel per CSS pixel, 30 frames a second, only while a menu is open. ---

interface Flake { x: number; y: number; r: number; speed: number; sway: number; phase: number }

let snowCanvas: HTMLCanvasElement | null = null;
let snowRunning = false;
const FLAKES: Flake[] = Array.from({ length: 45 }, (_, i) => {
  const h = (n: number) => {
    const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const r = 0.8 + h(1) * 2;
  return { x: h(2), y: h(3), r, speed: 14 + r * 12, sway: 6 + h(4) * 14, phase: h(5) * Math.PI * 2 };
});

function snowing(): boolean {
  return !!snowCanvas && document.body.classList.contains('season-winter') && document.body.classList.contains('winter-in-menu') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function runSnow(): void {
  if (snowRunning || !snowing()) return;
  snowRunning = true;
  let last = 0;
  const frame = (now: number) => {
    if (!snowing() || !snowCanvas) {
      snowRunning = false;
      snowCanvas?.getContext('2d')?.clearRect(0, 0, snowCanvas.width, snowCanvas.height);
      return;
    }
    requestAnimationFrame(frame);
    if (now - last < 32) return;
    last = now;
    const w = innerWidth;
    const h = innerHeight;
    if (snowCanvas.width !== w || snowCanvas.height !== h) {
      snowCanvas.width = w;
      snowCanvas.height = h;
    }
    const ctx = snowCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.beginPath();
    const t = now / 1000;
    for (const f of FLAKES) {
      const y = ((f.y * (h + 20) + t * f.speed) % (h + 20)) - 10;
      const x = (f.x * w + Math.sin(t * 0.7 + f.phase) * f.sway + w) % w;
      ctx.moveTo(x + f.r, y);
      ctx.arc(x, y, f.r, 0, Math.PI * 2);
    }
    ctx.fill();
  };
  requestAnimationFrame(frame);
}

// --- Playing with it: a bauble rings when tapped, snow falls off a card the pointer brushes. ---

let app: App | null = null;
let audio: AudioContext | null = null;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A small bell: a tone and its octave, struck and dying away. Only with the menu's sounds on. */
function chime(freq: number): void {
  if (!app?.settings.menuSounds) return;
  try {
    audio ??= new AudioContext();
    const now = audio.currentTime;
    const out = audio.createGain();
    out.gain.value = 0.12;
    out.connect(audio.destination);
    for (const [mult, level, decay] of [[1, 1, 1.4], [2, 0.35, 0.8], [3.01, 0.12, 0.5]] as const) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * mult;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(level, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(gain).connect(out);
      osc.start(now);
      osc.stop(now + decay + 0.05);
    }
  } catch {
    // No sound on this device: the bauble rings silently.
  }
}

/** Little pieces flying off a point: each a span the compositor moves (transform and opacity only), gone when it lands. */
function burst(host: HTMLElement, x: number, y: number, count: number, cls: string, spread: number, fall: number): HTMLElement[] {
  const pieces: HTMLElement[] = [];
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = cls;
    piece.setAttribute('aria-hidden', 'true');
    const a = (i / count) * Math.PI * 2 + Math.random() * 0.6;
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.setProperty('--dx', `${Math.cos(a) * spread * (0.5 + Math.random() * 0.6)}px`);
    piece.style.setProperty('--dy', `${Math.sin(a) * spread * 0.6 + fall * (0.6 + Math.random() * 0.6)}px`);
    piece.style.setProperty('--spin', `${(Math.random() - 0.5) * 360}deg`);
    piece.style.animationDuration = `${700 + Math.random() * 500}ms`;
    piece.addEventListener('animationend', () => piece.remove());
    host.append(piece);
    pieces.push(piece);
  }
  return pieces;
}

function ringBauble(el: SVGSVGElement): void {
  el.classList.remove('winter-bauble--ring');
  // Read the layout once so the ring starts again from the top when tapped twice.
  void el.getBoundingClientRect();
  el.classList.add('winter-bauble--ring');
  // Back to its gentle sway once the ringing has settled.
  el.addEventListener('animationend', () => el.classList.remove('winter-bauble--ring'), { once: true });
  chime(Number(el.dataset.tone) || 987.8);
  if (calm()) return;
  const mark = el.closest<HTMLElement>('.winter-wrapped');
  if (!mark) return;
  const box = el.getBoundingClientRect();
  const origin = mark.getBoundingClientRect();
  const k = mark.offsetWidth ? origin.width / mark.offsetWidth : 1;
  const x = (box.left + box.width / 2 - origin.left) / k;
  const y = (box.bottom - box.width / 2 - origin.top) / k;
  mark.style.setProperty('--winter-glow', el.dataset.glow ?? '#f2c14e');
  burst(mark, x, y, 14, 'winter-spark', 46, -6);
}

const shaken = new WeakMap<Element, number>();

/** The pointer brushes a card: the snow on it shakes, some of it falls, and it builds up again slowly. */
function shakeCard(card: HTMLElement): void {
  const now = performance.now();
  if (now - (shaken.get(card) ?? 0) < 1200) return;
  shaken.set(card, now);
  card.classList.remove('winter-shaken');
  void card.offsetWidth;
  card.classList.add('winter-shaken');
  window.setTimeout(() => card.classList.remove('winter-shaken'), 1400);
  if (calm()) return;
  const w = card.offsetWidth;
  // Clumps of every size tumble off the edge and fall well down the card; a puff of powder lifts and drifts after them.
  const clumps = Math.max(8, Math.round(w / 14));
  for (let i = 0; i < clumps; i++) {
    const piece = burst(card, 4 + Math.random() * (w - 8), 0, 1, 'winter-clump', 18, 70 + Math.random() * 90)[0];
    piece.style.setProperty('--size', `${4 + Math.random() * 7}px`);
    piece.style.animationDuration = `${900 + Math.random() * 700}ms`;
    piece.style.animationDelay = `${Math.random() * 120}ms`;
  }
  const dust = Math.round(w / 18);
  for (let i = 0; i < dust; i++) {
    const piece = burst(card, 4 + Math.random() * (w - 8), -2, 1, 'winter-clump winter-clump--dust', 30, 25 + Math.random() * 40)[0];
    // The powder rises first, then drifts down: a path of its own instead of the straight flight.
    piece.style.animation = 'none';
    piece.animate([{ transform: 'translate(0, 0)' }, { transform: `translate(${(Math.random() - 0.5) * 40}px, ${-14 - Math.random() * 10}px)`, offset: 0.3 }, { transform: `translate(${(Math.random() - 0.5) * 60}px, ${30 + Math.random() * 40}px)`, opacity: 0 }], { duration: 1500 + Math.random() * 800, easing: 'ease-out', fill: 'both' }).onfinish = () => piece.remove();
  }
}

function watchPlay(overlay: HTMLElement): void {
  overlay.addEventListener('click', (event) => {
    const el = (event.target as Element).closest?.('.winter-bauble');
    if (el && document.body.classList.contains('season-winter')) ringBauble(el as SVGSVGElement);
  });
  overlay.addEventListener('pointerover', (event) => {
    if (!document.body.classList.contains('season-winter') || event.pointerType === 'touch') return;
    const card = (event.target as Element).closest?.<HTMLElement>('.screen--title .item--card');
    if (!card || card.contains(event.relatedTarget as Node)) return;
    shakeCard(card);
  });
}

// --- Switching it on and off. ---

let strip: HTMLElement | null = null;

function apply(on: boolean): void {
  setLookOverlay(on ? OVERLAY : null);
  choosePalette(on ? PALETTE : null);
  document.body.classList.toggle('season-winter', on);
  renderStrip(on);
  // The frost is only needed once a match starts: paint it while the browser is idle, not in the first frames of the menu.
  if (on) (window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 200)))(() => paintFrost());
  runSnow();
}

function renderStrip(on: boolean): void {
  if (!strip) return;
  const de = getLang() === 'de';
  strip.replaceChildren();
  strip.dataset.on = String(on);
  const flake = document.createElement('span');
  flake.className = 'winter-strip__flake';
  flake.setAttribute('aria-hidden', 'true');
  flake.textContent = '❄';
  const text = document.createElement('span');
  text.className = 'winter-strip__text';
  text.textContent = on ? (de ? 'Winterzeit' : 'Winter theme') : (de ? 'Winterzeit ist aus' : 'Winter theme is off');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'winter-strip__action';
  button.textContent = on ? (de ? 'Ausschalten' : 'Turn off') : (de ? 'Einschalten' : 'Turn on');
  button.addEventListener('click', () => {
    store.write({ off: on });
    apply(!on);
  });
  strip.append(flake, text, button);
}

// --- The wordmark, wrapped like a present. ---

let decoIds = 0;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** The satin of the ribbon: a red that is lighter on top, as if lit from above. */
const satin = (id: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#ff7d86"/><stop offset="0.45" stop-color="#e2323f"/><stop offset="1" stop-color="#8f1121"/></linearGradient>`;

/** A bow in its own frame (120 × 120), its knot at (60, 50): two loops with a fold in each, two tails with a cut end. */
const bow = (fill: string) => `
  <g stroke="#f2c14e" stroke-width="1.4" stroke-linejoin="round" fill="${fill}">
    <path d="M53 55 C48 72 41 88 33 108 L41 103 L45 113 C51 92 57 74 62 57 Z"/>
    <path d="M67 55 C72 72 79 88 87 108 L79 103 L75 113 C69 92 63 74 58 57 Z"/>
    <path d="M60 50 C46 20 10 12 8 38 C7 60 38 62 60 50 Z"/>
    <path d="M60 50 C74 20 110 12 112 38 C113 60 82 62 60 50 Z"/>
  </g>
  <g fill="#6e0b18" opacity="0.45">
    <path d="M60 50 C48 32 25 28 23 39 C22 50 42 53 60 50 Z"/>
    <path d="M60 50 C72 32 95 28 97 39 C98 50 78 53 60 50 Z"/>
    <path d="M55 58 C51 72 46 84 41 98 L44 99 C49 86 54 72 58 59 Z"/>
  </g>
  <g fill="none" stroke="#ffc9cd" stroke-linecap="round" opacity="0.65">
    <path d="M14 30 C20 19 34 18 45 26" stroke-width="2.6"/>
    <path d="M75 26 C86 18 100 19 106 30" stroke-width="2.6"/>
  </g>
  <rect x="50" y="40" width="20" height="20" rx="7" fill="${fill}" stroke="#f2c14e" stroke-width="1.4"/>
  <path d="M54 45 C58 43 62 43 66 45" fill="none" stroke="#ffc9cd" stroke-width="1.8" stroke-linecap="round" opacity="0.7"/>`;

/** A holly leaf along +x, 40 long: spiky edges, a vein down the middle. */
const leaf = (id: string) => `
  <path d="M0 0 Q5 -7 9 -4 Q12 -11 17 -7 Q21 -13 26 -8 Q30 -12 34 -6 Q38 -5 40 0 Q38 5 34 6 Q30 12 26 8 Q21 13 17 7 Q12 11 9 4 Q5 7 0 0 Z" fill="url(#${id})" stroke="#0e3d22" stroke-width="0.8"/>
  <path d="M1 0 L37 0" stroke="#7fd49a" stroke-width="1" opacity="0.6"/>`;

const berries = `
  <g stroke="#7a0f1c" stroke-width="0.6">
    <circle cx="-4" cy="-2" r="4.6" fill="#d8283a"/><circle cx="4" cy="-3" r="4.6" fill="#e33446"/><circle cx="0" cy="4" r="4.6" fill="#c81f31"/>
  </g>
  <g fill="#fff" opacity="0.7"><circle cx="-5.5" cy="-3.8" r="1.3"/><circle cx="2.6" cy="-4.8" r="1.3"/><circle cx="-1.4" cy="2.2" r="1.3"/></g>`;

/** A sprig of holly round (0, 0): leaves at the given angles, berries in the middle. */
const holly = (green: string, angles: number[]) => angles.map((a) => `<g transform="rotate(${a})">${leaf(green)}</g>`).join('') + berries;

/** A glass bauble hanging from (0, 0) on a thread `length` long. */
const bauble = (id: string, length: number, r: number) => `
  <line x1="0" y1="0" x2="0" y2="${length}" stroke="#f2c14e" stroke-width="0.9"/>
  <rect x="${-r * 0.32}" y="${length}" width="${r * 0.64}" height="${r * 0.42}" rx="1" fill="#e6b84a" stroke="#9c7623" stroke-width="0.6"/>
  <circle cx="0" cy="${length + r * 0.4 + r}" r="${r}" fill="url(#${id})"/>
  <ellipse cx="${-r * 0.35}" cy="${length + r * 0.4 + r * 0.6}" rx="${r * 0.28}" ry="${r * 0.4}" fill="#fff" opacity="0.55" transform="rotate(-25 ${-r * 0.35} ${length + r * 0.4 + r * 0.6})"/>`;

const ball = (id: string, light: string, mid: string, dark: string) => `<radialGradient id="${id}" cx="0.35" cy="0.3" r="0.75">
  <stop offset="0" stop-color="${light}"/><stop offset="0.5" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></radialGradient>`;

/** A smooth curve through the points (Catmull-Rom as cubic Béziers). */
function smooth(points: [number, number][]): string {
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
  }
  return d;
}

/** Where each letter of the wordmark stands, relative to the wordmark's box. */
function letterBoxes(mark: HTMLElement): DOMRect[] {
  const text = [...mark.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
  if (!text) return [];
  const origin = mark.getBoundingClientRect();
  // Measured on the screen, so a transform on the wordmark (an animation, a zoom) is taken out again.
  const k = mark.offsetWidth ? origin.width / mark.offsetWidth : 1;
  const range = document.createRange();
  const boxes: DOMRect[] = [];
  for (let i = 0; i < (text.textContent ?? '').length; i++) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getBoundingClientRect();
    if (r.width > 0) boxes.push(new DOMRect((r.left - origin.left) / k, (r.top - origin.top) / k, r.width / k, r.height / k));
  }
  return boxes;
}

/**
 * Draws the ribbon, the bow and the greenery for the wordmark as it is laid out now. The ribbon runs behind every letter and
 * again in front of every second one, clipped to that letter: so it goes in front of one letter and behind the next, and the
 * change falls on a letter's edge. Both layers lie over the wordmark's box and take no room of their own.
 */
function decorate(mark: HTMLElement, back: SVGSVGElement, front: SVGSVGElement): void {
  const letters = letterBoxes(mark);
  if (letters.length < 3) return;
  const fs = parseFloat(getComputedStyle(mark).fontSize);
  const W = mark.offsetWidth;
  const H = mark.offsetHeight;
  const top = Math.min(...letters.map((l) => l.top));
  const bottom = Math.max(...letters.map((l) => l.bottom));
  const cap = bottom - top;
  const high = top + cap * 0.36;
  const low = top + cap * 0.7;
  const last = letters[letters.length - 1];
  // The knot sits on the top right corner of the last letter.
  const kx = last.right - fs * 0.08;
  const ky = top + fs * 0.02;

  const points: [number, number][] = [[letters[0].left - fs * 0.22, low + fs * 0.04]];
  letters.forEach((l, i) => {
    if (i % 2 === 1 && i < letters.length - 1) points.push([l.left + l.width / 2, i % 4 === 1 ? high : low]);
  });
  points.push([kx, ky]);
  const d = smooth(points);

  const ids = { satin: `winter-satin-${decoIds}`, green: `winter-green-${decoIds}`, gold: `winter-gold-${decoIds}`, pine: `winter-pine-${decoIds}`, clip: `winter-clip-${decoIds}` };
  decoIds++;
  const band = `
    <path d="${d}" fill="none" stroke="#000" stroke-opacity="0.3" stroke-width="${fs * 0.13}" transform="translate(0 ${fs * 0.025})"/>
    <path d="${d}" fill="none" stroke="#f2c14e" stroke-width="${fs * 0.125}"/>
    <path d="${d}" fill="none" stroke="url(#${ids.satin})" stroke-width="${fs * 0.1}"/>
    <path d="${d}" fill="none" stroke="#ffc9cd" stroke-width="${fs * 0.016}" opacity="0.7" transform="translate(0 ${-fs * 0.022})"/>`;
  const view = `0 0 ${W} ${H}`;
  for (const svg of [back, front]) {
    svg.setAttribute('viewBox', view);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
  }
  // The satin's gradient runs across the whole wordmark: lit on top, darker below.
  const defs = `<defs>
    <linearGradient id="${ids.satin}" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${bottom}">
      <stop offset="0" stop-color="#ff7d86"/><stop offset="0.5" stop-color="#e2323f"/><stop offset="1" stop-color="#a5172a"/></linearGradient>
    ${satin(`${ids.satin}-bow`)}
    <linearGradient id="${ids.green}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4cc27a"/><stop offset="1" stop-color="#1a6b3c"/></linearGradient>
    ${ball(ids.gold, '#fff4c2', '#f2c14e', '#8a5f12')}
    ${ball(ids.pine, '#b8f5cf', '#2fa862', '#0f4d2a')}
    <clipPath id="${ids.clip}">${letters.filter((_, i) => i % 2 === 1 && i < letters.length - 1).map((l) => `<rect x="${l.left}" y="${-fs}" width="${l.width}" height="${H + fs * 2}"/>`).join('')}</clipPath>
  </defs>`;
  back.innerHTML = `${defs}${band}`;

  const bowScale = (fs * 0.95) / 120;
  const sprig = fs * 0.013;
  const first = letters[0];
  front.innerHTML = `${defs.replaceAll('id="winter-', 'id="winter-f-').replaceAll('url(#winter-', 'url(#winter-f-')}
    <g clip-path="url(#winter-f-${ids.clip.slice(7)})">${band.replaceAll('url(#winter-', 'url(#winter-f-')}</g>
    <g transform="translate(${kx} ${ky}) scale(${sprig})">${holly(`winter-f-${ids.green.slice(7)}`, [150, 200, 330, 20])}</g>
    <g transform="translate(${kx} ${ky}) rotate(8) scale(${bowScale}) translate(-60 -50)">${bow(`url(#winter-f-${ids.satin.slice(7)}-bow)`)}</g>
    <g transform="translate(${kx + fs * 0.005} ${ky - fs * 0.07}) scale(${sprig * 0.55})">${berries}</g>
    <g transform="translate(${first.left + fs * 0.04} ${bottom - fs * 0.08}) scale(${sprig * 0.8})">${holly(`winter-f-${ids.green.slice(7)}`, [190, 250, 300])}</g>`;
  hangBaubles(mark, kx, ky, fs);
}

/**
 * The baubles hang in elements of their own, so their swing is a transform the compositor turns: the wordmark's ribbon and bow
 * are painted once and never again while they sway.
 */
function hangBaubles(mark: HTMLElement, kx: number, ky: number, fs: number): void {
  mark.querySelectorAll('.winter-bauble').forEach((b) => b.remove());
  const hang = (dx: number, dy: number, length: number, r: number, colors: [string, string, string], late: boolean) => {
    const id = `winter-ball-${decoIds++}`;
    const w = r * 2 + 4;
    const h = length + r * 2.5 + 4;
    const el = document.createElementNS(SVG_NS, 'svg');
    el.setAttribute('class', `winter-deco winter-bauble${late ? ' winter-bauble--late' : ''}`);
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('viewBox', `${-w / 2} 0 ${w} ${h}`);
    el.setAttribute('width', String(w));
    el.setAttribute('height', String(h));
    el.style.left = `${kx + dx - w / 2}px`;
    el.style.top = `${ky + dy}px`;
    el.innerHTML = `<defs>${ball(id, ...colors)}</defs>${bauble(id, length, r)}`;
    el.dataset.tone = late ? '1318.5' : '987.8';
    el.dataset.glow = colors[1];
    mark.append(el);
  };
  hang(fs * 0.16, fs * 0.1, fs * 0.42, fs * 0.11, ['#fff4c2', '#f2c14e', '#8a5f12'], false);
  hang(fs * 0.34, fs * 0.02, fs * 0.24, fs * 0.085, ['#b8f5cf', '#2fa862', '#0f4d2a'], true);
}

/** Wraps the wordmark like a present; it is drawn again whenever the wordmark changes size (the window, the font arriving). */
function wrap(mark: HTMLElement): void {
  mark.classList.add('winter-wrapped');
  const layer = (cls: string) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', `winter-deco ${cls}`);
    svg.setAttribute('aria-hidden', 'true');
    return svg;
  };
  const back = layer('winter-deco--back');
  const front = layer('winter-deco--front');
  mark.prepend(back);
  mark.append(front);
  const draw = () => decorate(mark, back, front);
  new ResizeObserver(draw).observe(mark);
  void document.fonts?.ready.then(draw);
  draw();
}

/** The strip and the menu's snow show on the menus only, never over a match. */
function watchMenus(): void {
  const overlay = document.getElementById('overlay');
  if (!overlay) return;
  const update = () => {
    for (const mark of overlay.querySelectorAll<HTMLElement>('.wordmark:not(.winter-wrapped)')) wrap(mark);
    const onTitle = !!overlay.querySelector('.screen--title') && !overlay.hidden;
    document.body.classList.toggle('winter-on-title', onTitle);
    document.body.classList.toggle('winter-in-menu', !overlay.hidden);
    if (overlay.hidden && document.body.classList.contains('season-winter')) paintFrost();
    runSnow();
  };
  new MutationObserver(update).observe(overlay, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  watchPlay(overlay);
  update();
}

export default defineExtension({
  id: ID,
  title: { de: 'Winterzeit', en: 'Winter theme' },
  description: { de: 'Im Dezember: vereiste Planeten, Frost am Rand, funkelnde Schüsse, festliche Farben.', en: 'In December: icy planets, frost at the edges, sparkling shots, festive colours.' },
  palettes: {
    festive: {
      players: ['#e8414f', '#3fbf74', '#f2c14e', '#8fd3ff', '#f1ece2', '#c77dff'],
      teams: [
        ['#e8414f', '#ff7a85', '#b82334'],
        ['#3fbf74', '#7fe0a5', '#22894c'],
        ['#8fd3ff', '#c4e9ff', '#5aa6d9'],
      ],
      danger: '#ff9f40',
    },
  },
  start(game) {
    if (!inSeason()) return;
    app = game;
    snowCanvas = document.createElement('canvas');
    snowCanvas.className = 'winter-snow';
    snowCanvas.setAttribute('aria-hidden', 'true');
    frostLayer = document.createElement('div');
    frostLayer.className = 'winter-frost';
    frostLayer.setAttribute('aria-hidden', 'true');
    strip = document.createElement('div');
    strip.className = 'winter-strip';
    document.body.append(frostLayer, snowCanvas, strip);
    let resizing = 0;
    addEventListener('resize', () => {
      clearTimeout(resizing);
      resizing = window.setTimeout(() => {
        if (document.body.classList.contains('season-winter')) paintFrost();
      }, 250);
    });
    watchMenus();
    apply(!store.read().off);
  },
});
