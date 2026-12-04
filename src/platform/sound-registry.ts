/**
 * Named sounds from outside the game's own files: an extension registers a sound by name and plays it by name.
 *
 * This file knows nothing of Web Audio. It keeps the names, checks that a sound is sane and not too big, and hands the sound
 * to a `SoundOutput` (`setSoundOutput`): the game's `Sound` is one, a test's list of calls is another. Wherever the sound is
 * finally played, the player's sound setting is the output's to respect (the game's `Sound` plays these as game sounds, so
 * "Spielsounds" off silences them), and a sound that cannot be played (no audio, not unlocked yet) is silently left out.
 */

/** One note: a tone that glides from `from` to `to` Hz. */
export interface SynthTone {
  /** Hz, 20 to 12000. */
  from: number;
  /** Hz it glides to; `from` when left out. */
  to?: number;
  /** Seconds, up to 3. */
  dur: number;
  /** Loudness, 0 to 1; 0.1 when left out. */
  vol?: number;
  type?: 'sine' | 'square' | 'sawtooth' | 'triangle';
  /** Seconds after the start of the sound; 0 when left out. Up to 2. */
  at?: number;
}

/** A burst of noise through a low-pass filter that sweeps from `from` to `to` Hz. */
export interface SynthHiss {
  dur: number;
  vol?: number;
  from: number;
  to?: number;
  at?: number;
}

/** A sound made of plain tones and noise, as the game's own are: nothing to bundle, nothing to load. */
export interface SynthSound {
  tones?: SynthTone[];
  hiss?: SynthHiss[];
}

/** A recording that ships with the extension (`import url from './boom.ogg'`): fetched and decoded the first time it is wanted. */
export interface SampleSound {
  url: string;
  /** 0 to 1; 1 when left out. */
  volume?: number;
}

export type SoundSpec = SynthSound | SampleSound;

export const isSample = (spec: SoundSpec): spec is SampleSound => typeof (spec as SampleSound).url === 'string';

/** Where a sound is played. The only thing this file asks of the audio code. */
export interface SoundOutput {
  synth(spec: SynthSound, volume: number): void;
  sample(url: string, volume: number): void;
  /** Starts loading a recording ahead of its first use. Optional: without it the recording loads when first played. */
  prepare?(url: string): void;
}

/** The most a sound may hold, so one cannot make the audio thread choke. */
export const SOUND_LIMITS = { tones: 8, hiss: 4, seconds: 3, start: 2, minHz: 20, maxHz: 12000 } as const;

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/** The least time between two plays of one sound (ms): a handler that fires for every shot of a volley is heard once. */
const REPLAY_GAP = 40;

const sounds = new Map<string, SoundSpec>();
const lastPlayed = new Map<string, number>();
let output: SoundOutput | null = null;
let clock: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const inRange = (n: unknown, min: number, max: number): boolean => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;

/** What is wrong with a sound, as a sentence each; empty when it is fine. */
export function soundProblems(spec: SoundSpec): string[] {
  const problems: string[] = [];
  if (!spec || typeof spec !== 'object') return ['it is not an object'];
  if (isSample(spec)) {
    if (!spec.url.trim()) problems.push('the url is empty');
    if (spec.volume !== undefined && !inRange(spec.volume, 0, 1)) problems.push('volume is not between 0 and 1');
    return problems;
  }
  const { tones = [], hiss = [] } = spec;
  if (!Array.isArray(tones) || !Array.isArray(hiss)) return ['tones and hiss are lists'];
  if (!tones.length && !hiss.length) problems.push('it has no tone and no hiss');
  if (tones.length > SOUND_LIMITS.tones) problems.push(`more than ${SOUND_LIMITS.tones} tones`);
  if (hiss.length > SOUND_LIMITS.hiss) problems.push(`more than ${SOUND_LIMITS.hiss} hisses`);
  for (const tone of tones) {
    if (!tone || !inRange(tone.from, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz) || (tone.to !== undefined && !inRange(tone.to, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz))) problems.push(`a tone's pitch is not between ${SOUND_LIMITS.minHz} and ${SOUND_LIMITS.maxHz} Hz`);
    else if (!inRange(tone.dur, 0.01, SOUND_LIMITS.seconds) || (tone.at !== undefined && !inRange(tone.at, 0, SOUND_LIMITS.start))) problems.push(`a tone's length is not between 0.01 and ${SOUND_LIMITS.seconds} s, or it starts after ${SOUND_LIMITS.start} s`);
    else if (tone.vol !== undefined && !inRange(tone.vol, 0, 1)) problems.push("a tone's vol is not between 0 and 1");
    else if (tone.type !== undefined && !['sine', 'square', 'sawtooth', 'triangle'].includes(tone.type)) problems.push("a tone's type is not sine, square, sawtooth or triangle");
  }
  for (const noise of hiss) {
    if (!noise || !inRange(noise.from, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz) || (noise.to !== undefined && !inRange(noise.to, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz))) problems.push(`a hiss's filter is not between ${SOUND_LIMITS.minHz} and ${SOUND_LIMITS.maxHz} Hz`);
    else if (!inRange(noise.dur, 0.01, SOUND_LIMITS.seconds) || (noise.at !== undefined && !inRange(noise.at, 0, SOUND_LIMITS.start))) problems.push(`a hiss's length is not between 0.01 and ${SOUND_LIMITS.seconds} s, or it starts after ${SOUND_LIMITS.start} s`);
    else if (noise.vol !== undefined && !inRange(noise.vol, 0, 1)) problems.push("a hiss's vol is not between 0 and 1");
  }
  return problems;
}

/**
 * Adds a sound under `<extension id>:<name>`. The problems with it, as sentences; empty when it was added. Adding the very same
 * sound again is not a problem (a host that starts twice in one page, as tests do, adds each sound twice); another sound under a
 * taken name is.
 */
export function registerSound(id: string, spec: SoundSpec): string[] {
  if (!NAME.test(id)) return [`the name "${id}" is not lower case letters, digits and hyphens on both sides of a colon`];
  if (sounds.has(id)) return JSON.stringify(sounds.get(id)) === JSON.stringify(spec) ? [] : [`the name "${id}" is taken`];
  const problems = soundProblems(spec);
  if (problems.length) return problems;
  sounds.set(id, structuredClone(spec));
  return [];
}

/** Takes a sound away again (a test's, mostly). */
export function unregisterSound(id: string): boolean {
  lastPlayed.delete(id);
  return sounds.delete(id);
}

export const hasSound = (id: string): boolean => sounds.has(id);

/** Says where sounds are played; null for nowhere (then `playSound` does nothing). Returns the one it replaced. */
export function setSoundOutput(next: SoundOutput | null): SoundOutput | null {
  const before = output;
  output = next;
  return before;
}

/** For a test: the clock the replay gap is measured with (ms). */
export function setSoundClock(next: (() => number) | null): void {
  clock = next ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
}

/**
 * Plays a registered sound at `volume` (0 to 1) of its own. False when nothing was handed to the output: the name is unknown, there is
 * no output, the same sound was played a moment ago, or the output threw. Never throws: a sound is never worth a crash.
 */
export function playSound(id: string, volume = 1): boolean {
  const spec = sounds.get(id);
  if (!spec || !output) return false;
  const now = clock();
  const before = lastPlayed.get(id);
  if (before !== undefined && now - before < REPLAY_GAP) return false;
  lastPlayed.set(id, now);
  const level = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
  try {
    if (isSample(spec)) output.sample(spec.url, level * (spec.volume ?? 1));
    else output.synth(spec, level);
    return true;
  } catch {
    return false;
  }
}

/** Has the output start loading every recording, so the first play is not late. Called when a match starts, which is after a gesture. */
export function prepareSounds(): void {
  if (!output?.prepare) return;
  for (const spec of sounds.values()) {
    if (!isSample(spec)) continue;
    try {
      output.prepare(spec.url);
    } catch {
      // A recording that does not load is a sound that stays quiet.
    }
  }
}
