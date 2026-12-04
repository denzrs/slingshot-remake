import { platform } from './ports';
import type { SoundOutput, SynthSound } from './sound-registry';

/** Tiny synthesized sound set — no audio files needed. */
export class Sound implements SoundOutput {
  menuEnabled = true;
  gameEnabled = true;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  /** Browsers only allow audio after a user gesture; call this from input handlers. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = platform().audio.createContext();
    } catch {
      return;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1.5;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  fire(power: number): void {
    const a = this.begin();
    if (!a) return;
    this.tone(55 + power * 0.8, 38, 0.18, 0.5, 'sine', a.t);
    this.hiss(a.t, 0.22, 0.28, 2400, 500);
  }

  impact(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(110, 40, 0.3, 0.45, 'sine', a.t);
    this.hiss(a.t, 0.3, 0.35, 900, 120);
  }

  explode(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(70, 24, 0.9, 0.8, 'sine', a.t);
    this.hiss(a.t, 1.3, 0.7, 3000, 80);
    this.tone(180, 60, 0.25, 0.2, 'sawtooth', a.t);
  }

  fizzle(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(520, 180, 0.35, 0.08, 'triangle', a.t);
  }

  blip(): void {
    const a = this.begin('menu');
    if (!a) return;
    this.tone(880, 880, 0.05, 0.05, 'square', a.t);
  }

  /** A gameplay cue that uses the same short tone as a menu blip. */
  gameBlip(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(880, 880, 0.05, 0.05, 'square', a.t);
  }

  /** Two projectiles annihilating: bright zap. */
  clash(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(1800, 200, 0.25, 0.12, 'sawtooth', a.t);
    this.hiss(a.t, 0.25, 0.3, 6000, 800);
  }

  /** Something falls into the black hole: a falling, filtered whoosh. */
  devour(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(300, 30, 0.7, 0.18, 'sine', a.t);
    this.hiss(a.t, 0.7, 0.2, 1200, 60);
  }

  /** Trick-shot callout: a quick rising chirp. */
  combo(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(700, 1400, 0.12, 0.06, 'triangle', a.t);
  }

  /** A power-up taken: a bright two-note rise. */
  pickup(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(520, 1040, 0.12, 0.07, 'triangle', a.t);
    this.tone(780, 1560, 0.18, 0.06, 'sine', a.t + 0.06);
  }

  /** A power-up appearing on the field: a soft blip. */
  spawn(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(900, 1200, 0.08, 0.035, 'sine', a.t);
  }

  /** A planet's gravity turned round: a sweep that falls as the push starts, and rises when it is turned back. */
  antigravity(reversed: boolean): void {
    const a = this.begin();
    if (!a) return;
    this.tone(reversed ? 700 : 260, reversed ? 240 : 720, 0.22, 0.05, 'triangle', a.t);
  }

  /** A power-up running out: a short falling blip. */
  fade(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(520, 240, 0.14, 0.04, 'triangle', a.t);
  }

  /** A shield taking a hit: a ringing clang. */
  shield(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(1200, 600, 0.22, 0.09, 'triangle', a.t);
    this.tone(1800, 900, 0.18, 0.05, 'sine', a.t + 0.02);
    this.hiss(a.t, 0.12, 0.15, 6000, 1500);
  }

  /** A planetary defense launching an interceptor: a quick rising zap. */
  defenseFire(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(500, 1500, 0.1, 0.06, 'sawtooth', a.t);
    this.hiss(a.t, 0.06, 0.08, 7000, 2000);
  }

  /** The interceptor hitting its shot: a sharp crack with a ring after it. */
  intercepted(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(1500, 300, 0.2, 0.09, 'triangle', a.t);
    this.hiss(a.t, 0.14, 0.2, 5000, 800);
    this.tone(2200, 1100, 0.14, 0.04, 'sine', a.t + 0.03);
  }

  /** The ship vanishes and arrives somewhere else: a sweep down, then a flash up. */
  teleport(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(1300, 160, 0.22, 0.09, 'sine', a.t);
    this.hiss(a.t, 0.2, 0.12, 4000, 400);
    this.tone(260, 1700, 0.2, 0.08, 'triangle', a.t + 0.14);
  }

  /** A shot forking into three: a sharp zap with a crackle. */
  split(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(900, 1900, 0.1, 0.08, 'sawtooth', a.t);
    this.tone(1300, 2600, 0.14, 0.06, 'square', a.t + 0.04);
    this.hiss(a.t, 0.14, 0.18, 7000, 1200);
  }

  /** A supernova: a long, deep blast with a roar of noise, and a ship blowing up after each of `delays` (s). */
  supernova(delays: readonly number[] = []): void {
    const a = this.begin();
    if (!a) return;
    this.tone(90, 18, 3.2, 1, 'sine', a.t);
    this.tone(40, 22, 3.6, 0.7, 'sine', a.t + 0.05);
    this.tone(220, 40, 0.9, 0.3, 'sawtooth', a.t);
    // The noise lasts a second and a half: two of them, the second deeper, make the roar die away slowly.
    this.hiss(a.t, 1.5, 0.9, 6000, 500);
    this.hiss(a.t + 1.1, 1.5, 0.55, 1200, 60);
    for (const delay of delays) {
      this.tone(70, 24, 0.9, 0.7, 'sine', a.t + delay);
      this.hiss(a.t + delay, 1, 0.5, 3000, 80);
    }
  }

  /** The horizon swells: deep sub rumble. */
  rumble(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(48, 28, 1.4, 0.6, 'sine', a.t);
    this.hiss(a.t, 1.4, 0.18, 300, 40);
  }

  /** "SALVE!": all guns at once. */
  volley(): void {
    const a = this.begin();
    if (!a) return;
    this.tone(90, 35, 0.35, 0.7, 'sine', a.t);
    this.hiss(a.t, 0.4, 0.4, 3500, 300);
  }

  /** A Mayhem round being announced: the reel ratchets down, lands with a thud, and a jackpot rings on top. */
  reveal(jackpot: boolean): void {
    const a = this.begin();
    if (!a) return;
    // The ticks slow down the way the reel does, then the names land together.
    let at = 0;
    for (let i = 0; i < 16; i++) {
      this.tone(520 + i * 28, 500 + i * 28, 0.04, 0.05, 'square', a.t + at);
      at += 0.035 + i * i * 0.0005;
    }
    this.tone(150, 45, 0.45, 0.6, 'sine', a.t + at);
    this.hiss(a.t + at, 0.3, 0.3, 2800, 300);
    if (jackpot) for (const [i, hz] of [660, 880, 1320].entries()) this.tone(hz, hz, 0.5, 0.07, 'triangle', a.t + at + 0.1 + i * 0.09);
  }

  /** Anomalies: the alarm that opens the match. A klaxon wails three times over a low rumble, and static crackles under it. */
  alarm(): void {
    const a = this.begin();
    if (!a) return;
    for (let i = 0; i < 3; i++) {
      const at = a.t + i * 0.46;
      this.tone(640, 430, 0.36, 0.06, 'sawtooth', at);
      this.tone(321, 214, 0.36, 0.05, 'square', at);
    }
    this.tone(52, 30, 1.6, 0.5, 'sine', a.t);
    this.hiss(a.t, 0.5, 0.22, 4200, 900);
  }

  select(): void {
    const a = this.begin('menu');
    if (!a) return;
    this.tone(660, 990, 0.09, 0.07, 'square', a.t);
  }

  /** A slider's detent: the pitch climbs with the position (0 = lowest, 1 = highest). */
  tick(position: number): void {
    const a = this.begin('menu');
    if (!a) return;
    const hz = 380 + Math.min(1, Math.max(0, position)) * 640;
    this.tone(hz, hz * 1.04, 0.045, 0.05, 'square', a.t);
  }

  /** A switch snapping on (up) or off (down). */
  toggle(on: boolean): void {
    const a = this.begin('menu');
    if (!a) return;
    if (on) this.tone(520, 900, 0.08, 0.06, 'square', a.t);
    else this.tone(820, 420, 0.08, 0.06, 'square', a.t);
  }

  /** A sound from outside the game (`SoundOutput` in `sound-registry.ts`), made of tones and noise: a game sound like the rest. */
  synth(spec: SynthSound, volume = 1): void {
    const a = this.begin();
    if (!a) return;
    for (const tone of spec.tones ?? []) this.tone(tone.from, tone.to ?? tone.from, tone.dur, (tone.vol ?? 0.1) * volume, tone.type ?? 'sine', a.t + (tone.at ?? 0));
    for (const noise of spec.hiss ?? []) this.hiss(a.t + (noise.at ?? 0), noise.dur, (noise.vol ?? 0.1) * volume, noise.from, noise.to ?? noise.from);
  }

  private readonly samples = new Map<string, AudioBuffer | Promise<AudioBuffer | null> | null>();

  /** Starts fetching and decoding a recording, so it can play at once when it is wanted. Needs the audio unlocked; a failure is remembered. */
  prepare(url: string): void {
    if (!this.ctx || this.samples.has(url)) return;
    const ctx = this.ctx;
    const loading = fetch(url)
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
      .then((bytes) => ctx.decodeAudioData(bytes))
      .then((buffer) => {
        this.samples.set(url, buffer);
        return buffer;
      })
      .catch(() => {
        this.samples.set(url, null);
        return null;
      });
    this.samples.set(url, loading);
  }

  /** A recording from outside the game, as a game sound. Not yet loaded, it plays when it is, if that is within a second. */
  sample(url: string, volume = 1): void {
    const a = this.begin();
    if (!a) return;
    this.prepare(url);
    const have = this.samples.get(url);
    if (!have) return;
    const play = (buffer: AudioBuffer | null) => {
      if (!buffer || !this.master || !this.begin()) return;
      const src = a.ctx.createBufferSource();
      const g = a.ctx.createGain();
      src.buffer = buffer;
      g.gain.value = volume;
      src.connect(g).connect(this.master);
      src.start();
    };
    if (have instanceof Promise) {
      const asked = Date.now();
      void have.then((buffer) => {
        if (Date.now() - asked < 1000) play(buffer);
      });
    } else play(have);
  }

  private begin(channel: 'menu' | 'game' = 'game'): { ctx: AudioContext; t: number } | null {
    if (!(channel === 'menu' ? this.menuEnabled : this.gameEnabled) || !this.ctx || !this.master || this.ctx.state !== 'running') return null;
    return { ctx: this.ctx, t: this.ctx.currentTime };
  }

  private tone(from: number, to: number, dur: number, vol: number, type: OscillatorType, t: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private hiss(t: number, dur: number, vol: number, fromHz: number, toHz: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(fromHz, t);
    f.frequency.exponentialRampToValueAtTime(toHz, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }
}
