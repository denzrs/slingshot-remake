import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { createMatch, type GameEvent, type Match } from '../../src/game';
import ghost from '../../src/extensions/bundled/ghost-shot';
import crosswind from '../../src/extensions/bundled/crosswind';
import { ExtensionFx } from '../../src/extensions/fx';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import type { Extension, PowerUpEffects } from '../../src/extensions/types';
import { playSound, registerSound, setSoundClock, setSoundOutput, SOUND_LIMITS, soundProblems, unregisterSound, type SoundOutput } from '../../src/platform/sound-registry';
import { createFx, FX_BUDGET } from '../../src/render/extension-fx';
import type { Effects } from '../../src/render/effects';
import { unregisterAnomalyLook } from '../../src/render/anomaly-art';
import { unregisterPowerUpLook } from '../../src/render/powerup-art';
import { unregisterMechanic } from '../../src/sim/mechanics';
import { Shot, type ShotRules } from '../../src/sim/physics';
import { registerPowerUp, registeredPowerUps, unregisterPowerUp } from '../../src/sim/powerups';
import { registeredAnomalies, unregisterAnomaly } from '../../src/sim/anomalies';
import { Volley } from '../../src/sim/volley';
import type { App } from '../../src/ui/screens';

const both = (text: string) => ({ de: text, en: text });
const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const newMatch = () => createMatch('classic', { ...DEFAULT_SETTINGS, seats }, { seats, seed: 3 });

/** An `Effects` that only writes down what it is asked to draw. */
function fakeEffects() {
  const calls: string[] = [];
  const log = (name: string) => (...args: unknown[]) => void calls.push(`${name}:${args.join(',')}`);
  const effects = { burst: log('burst'), ring: log('ring'), blast: log('blast'), beam: log('beam'), callout: log('callout'), jolt: log('jolt') } as unknown as Effects;
  return { effects, calls };
}

/** A sound output that only writes down what it is asked to play. */
function fakeOutput(): { output: SoundOutput; played: string[] } {
  const played: string[] = [];
  return { played, output: { synth: (spec, volume) => void played.push(`synth:${spec.tones?.length ?? 0}:${volume}`), sample: (url, volume) => void played.push(`sample:${url}:${volume}`) } };
}

afterEach(() => {
  setSoundOutput(null);
  setSoundClock(null);
  for (const id of ['t:a', 't:b', 't:loud', 'ghost-shot:take', 'ghost-shot:leave', 'ghost-shot:pass', 'ghost-shot:fade', 'crosswind:gust']) unregisterSound(id);
  for (const id of registeredPowerUps()) {
    unregisterPowerUp(id);
    unregisterPowerUpLook(id);
  }
  for (const id of registeredAnomalies()) {
    unregisterAnomaly(id);
    unregisterAnomalyLook(id);
  }
  unregisterMechanic('ghost-shot:ghost');
  vi.restoreAllMocks();
});

describe('named sounds', () => {
  it('are played by name through the output, at the volume asked', () => {
    const { output, played } = fakeOutput();
    setSoundOutput(output);
    expect(registerSound('t:a', { tones: [{ from: 440, dur: 0.2 }] })).toEqual([]);
    expect(registerSound('t:b', { url: 'boom.ogg', volume: 0.5 })).toEqual([]);
    expect(playSound('t:a', 0.5)).toBe(true);
    expect(playSound('t:b', 0.5)).toBe(true);
    expect(played).toEqual(['synth:1:0.5', 'sample:boom.ogg:0.25']);
  });

  it('are left alone when there is nowhere to play them, and never throw', () => {
    registerSound('t:a', { tones: [{ from: 440, dur: 0.2 }] });
    expect(playSound('t:a')).toBe(false);
    expect(playSound('t:unknown')).toBe(false);
    setSoundOutput({ synth: () => { throw new Error('no audio'); }, sample: () => { throw new Error('no audio'); } });
    expect(() => playSound('t:a')).not.toThrow();
    expect(playSound('t:a')).toBe(false);
  });

  it('are not played twice within a moment, so a handler for every shot is heard once', () => {
    const { output, played } = fakeOutput();
    setSoundOutput(output);
    let now = 1000;
    setSoundClock(() => now);
    registerSound('t:a', { tones: [{ from: 440, dur: 0.2 }] });
    expect(playSound('t:a')).toBe(true);
    now += 10;
    expect(playSound('t:a')).toBe(false);
    now += 50;
    expect(playSound('t:a')).toBe(true);
    expect(played).toHaveLength(2);
  });

  it('are refused when badly named, taken, or too big', () => {
    expect(registerSound('nocolon', { tones: [{ from: 440, dur: 0.2 }] })).not.toEqual([]);
    expect(registerSound('t:a', { tones: [{ from: 440, dur: 0.2 }] })).toEqual([]);
    // The very same sound again is no problem (a host that starts twice); another one under the name is.
    expect(registerSound('t:a', { tones: [{ from: 440, dur: 0.2 }] })).toEqual([]);
    expect(registerSound('t:a', { tones: [{ from: 330, dur: 0.2 }] })).not.toEqual([]);
    expect(soundProblems({})).not.toEqual([]);
    expect(soundProblems({ tones: Array.from({ length: SOUND_LIMITS.tones + 1 }, () => ({ from: 440, dur: 0.1 })) })).not.toEqual([]);
    expect(soundProblems({ tones: [{ from: 440, dur: 30 }] })).not.toEqual([]);
    expect(soundProblems({ tones: [{ from: 5, dur: 0.1 }] })).not.toEqual([]);
    expect(soundProblems({ hiss: [{ from: 900, dur: 0.1, vol: 4 }] })).not.toEqual([]);
    expect(soundProblems({ url: '' })).not.toEqual([]);
    expect(soundProblems({ tones: [{ from: 440, to: 220, dur: 0.5, vol: 0.2, type: 'sine', at: 1 }], hiss: [{ from: 3000, to: 500, dur: 0.5 }] })).toEqual([]);
  });
});

describe('the Fx an extension draws with', () => {
  it('passes on what it is given, with colours and sizes held to what the field can take', () => {
    const { effects, calls } = fakeEffects();
    const { fx } = createFx(effects, 'x', () => true);
    fx.ring(10, 20, '#123456', { radius: 5000, life: 99 });
    fx.ring(10, 20, 'not a colour');
    fx.callout({ de: 'Hallo', en: 'Hello' }, 1, 2, '#ffffff');
    fx.beam(0, 0, 5, 5, '#ffffff');
    fx.shake(5);
    expect(calls[0]).toBe('ring:10,20,300,2,#123456,false');
    expect(calls[1]).toContain('#ffffff');
    expect(calls[2]).toMatch(/^callout:/);
    expect(calls[4]).toBe('jolt:11');
  });

  it('ignores a place that is not a number', () => {
    const { effects, calls } = fakeEffects();
    const { fx } = createFx(effects, 'x', () => true);
    fx.burst(Number.NaN, 0, '#ffffff');
    fx.ring(0, Infinity, '#ffffff');
    expect(calls).toEqual([]);
  });

  it('spends from a budget a frame, so one handler cannot flood the field, and gets it back with the next frame', () => {
    const { effects, calls } = fakeEffects();
    const { fx, refill } = createFx(effects, 'x', () => true);
    for (let i = 0; i < 100; i++) fx.ring(0, 0, '#ffffff');
    for (let i = 0; i < 100; i++) fx.burst(0, 0, '#ffffff', { count: 60 });
    expect(calls.filter((c) => c.startsWith('ring'))).toHaveLength(FX_BUDGET.rings);
    expect(calls.filter((c) => c.startsWith('burst'))).toHaveLength(Math.floor(FX_BUDGET.sparks / 60));
    refill();
    fx.ring(0, 0, '#ffffff');
    expect(calls.filter((c) => c.startsWith('ring'))).toHaveLength(FX_BUDGET.rings + 1);
  });

  it('plays its own extension\'s sounds, and only for a match somebody listens to', () => {
    const { output, played } = fakeOutput();
    setSoundOutput(output);
    registerSound('t:loud', { tones: [{ from: 440, dur: 0.2 }] });
    const { effects } = fakeEffects();
    let audible = false;
    const { fx } = createFx(effects, 't', () => audible);
    fx.sound('loud');
    expect(played).toEqual([]);
    audible = true;
    fx.sound('loud', { volume: 0.5 });
    fx.sound('nonexistent');
    expect(played).toEqual(['synth:1:0.5']);
  });
});

describe('what extensions say about their effects is checked', () => {
  const base = { id: 'fx-test', title: both('x'), description: both('x') };
  const powerUp = { id: 'p', weight: 1, name: both('p'), color: '#aabbcc', symbol: () => {} };

  it('leaves out an extension whose handler is not a function, or whose sound is not well formed', () => {
    expect(problemsWith({ ...base, powerUps: [{ ...powerUp, effects: { fire: 'nope' as unknown as () => void } }] }).join()).toContain('effect handler fire');
    expect(problemsWith({ ...base, sounds: { 'Bad Name': { tones: [{ from: 440, dur: 0.1 }] } } }).join()).toContain('Bad Name');
    expect(problemsWith({ ...base, sounds: { boom: { tones: [] } } }).join()).toContain('boom');
    expect(problemsWith({ ...base, powerUps: [{ ...powerUp, effects: { fire() {} } }], sounds: { boom: { tones: [{ from: 440, dur: 0.1 }] } } })).toEqual([]);
  });

  it('is what the examples bring: they are well formed', () => {
    expect(problemsWith(ghost)).toEqual([]);
    expect(problemsWith(crosswind)).toEqual([]);
  });
});

describe('the host', () => {
  it('registers the sounds of an extension under its id, and names one that is not well formed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { output, played } = fakeOutput();
    setSoundOutput(output);
    const extension: Extension = {
      ...{ id: 't', title: both('x'), description: both('x') },
      sounds: { a: { tones: [{ from: 440, dur: 0.1 }] }, b: { tones: [{ from: 1, dur: 0.1 }] } },
      start: () => {},
    };
    new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
    expect(error).toHaveBeenCalledTimes(1);
    expect(playSound('t:a')).toBe(true);
    expect(playSound('t:b')).toBe(false);
    expect(played).toHaveLength(1);
  });

  it('has the effect handlers hear a pickup of its power-up, and lets one replace the game\'s own', () => {
    const { effects, calls } = fakeEffects();
    const spawn = vi.fn();
    const extension: Extension = {
      id: 't', title: both('x'), description: both('x'),
      powerUps: [{ id: 'a', weight: 1, name: both('a'), color: '#aabbcc', symbol: () => {}, effects: { spawn, pickup: (fx, taken) => { fx.ring(taken.x, taken.y, '#aabbcc'); return 'replace'; } } }],
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], effects });
    host.start();
    const match = newMatch();
    expect(host.effectEvent(match, { type: 'pickupSpawn', kind: 't:a', x: 5, y: 6 }, true)).toBe(false);
    expect(spawn).toHaveBeenCalledWith(expect.anything(), { x: 5, y: 6 });
    expect(host.effectEvent(match, { type: 'pickup', player: 0, kind: 't:a', x: 7, y: 8, dropped: null }, true)).toBe(true);
    expect(calls[0]).toMatch(/^ring:7,8/);
    // The game's own power-ups are none of an extension's business.
    expect(host.effectEvent(match, { type: 'pickup', player: 0, kind: 'teleport', x: 7, y: 8, dropped: null }, true)).toBe(false);
  });

  it('costs nothing while no extension has a handler: the match is never looked at', () => {
    const { effects } = fakeEffects();
    const host = new ExtensionHost({ app: {} as App, extensions: [{ id: 't', title: both('x'), description: both('x'), start: () => {} }], effects });
    host.start();
    const untouchable = new Proxy({}, { get: () => { throw new Error('looked at the match'); } }) as unknown as Match;
    expect(host.effectEvent(untouchable, { type: 'fire', player: 0, x: 0, y: 0, angle: 0, power: 1 }, true)).toBe(false);
    expect(() => host.effectFrame(untouchable, true)).not.toThrow();
    expect(() => host.effectAlert(untouchable, true)).not.toThrow();
  });

  it('names a handler that throws once, and goes on', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { effects } = fakeEffects();
    const extension: Extension = {
      id: 't', title: both('x'), description: both('x'),
      powerUps: [{ id: 'a', weight: 1, name: both('a'), color: '#aabbcc', symbol: () => {}, effects: { spawn: () => { throw new Error('boom'); } } }],
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], effects });
    host.start();
    const spawn: GameEvent = { type: 'pickupSpawn', kind: 't:a', x: 1, y: 1 };
    expect(host.effectEvent(newMatch(), spawn, true)).toBe(false);
    expect(host.effectEvent(newMatch(), spawn, true)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('gives the alert to the anomalies the match chose, and to no other', () => {
    const { effects } = fakeEffects();
    const alert = vi.fn();
    const other = vi.fn();
    const extension: Extension = {
      id: 't', title: both('x'), description: both('x'),
      anomalies: [
        { id: 'wind', name: both('w'), hint: both('w'), color: '#aabbcc', symbol: () => {}, effects: { alert } },
        { id: 'calm', name: both('c'), hint: both('c'), color: '#aabbcc', symbol: () => {}, effects: { alert: other } },
      ],
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], effects });
    host.start();
    const match = newMatch();
    match.settings = { ...match.settings, anomalies: ['t:wind'] };
    host.effectAlert(match, true);
    // Not at once: the game clears the field of effects as a match starts. With the next frame.
    expect(alert).not.toHaveBeenCalled();
    host.effectFrame(match, true);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1]).toEqual({ width: 1280, height: 800 });
    expect(other).not.toHaveBeenCalled();
  });
});

describe('the flight in the air', () => {
  const rules: ShotRules = { edges: 'void', timeLimit: 12, extra: true };

  /** A match that is only what the display looks at: its volley, its players and its settings. */
  function matchWith(volley: Volley | null, base: Match): Match {
    return { volley, players: base.players, world: base.world, settings: base.settings } as unknown as Match;
  }

  /** A ghost that notes the way into every planet, and an angle at which it has one to go through. */
  function ghostFlight(base: Match) {
    registerPowerUp({
      id: 't:ghost', weight: 1,
      mechanic: { hit: (shot, contact) => { if (contact.kind === 'planet') shot.note('through', contact.index); return contact.kind === 'planet'; } },
    });
    const world = base.world;
    for (let angle = 0; angle < 360; angle += 3) {
      const probe = new Shot(world, 0, angle, 70, rules, false, [], false, false, 't:ghost');
      probe.noting = true;
      let end = probe.step();
      for (let i = 0; i < 4000 && !end; i++) end = probe.step();
      if (probe.takeNotes()) return { world, angle };
    }
    throw new Error('no angle takes the ghost through a planet');
  }

  const record = () => {
    const seen: string[] = [];
    const effects: PowerUpEffects = {
      fire: (_fx, shot) => void seen.push(`fire:${shot.player}`),
      note: (_fx, note) => void seen.push(`note:${note.kind}`),
      end: (_fx, _shot, end) => void seen.push(`end:${end}`),
    };
    return { seen, effects };
  };

  it('has a note only when the display listens, and flies the same either way', () => {
    const base = newMatch();
    const { world, angle } = ghostFlight(base);
    const fly = (noting: boolean) => {
      const shot = new Shot(world, 0, angle, 70, rules, false, [], false, false, 't:ghost');
      shot.noting = noting;
      let end = shot.step();
      for (let i = 0; i < 4000 && !end; i++) end = shot.step();
      return { x: shot.x, y: shot.y, time: shot.time, end, notes: shot.takeNotes() };
    };
    const quiet = fly(false);
    const heard = fly(true);
    expect(quiet.notes).toBeNull();
    expect(heard.notes?.length).toBeGreaterThan(0);
    expect(heard.notes!.length).toBeLessThanOrEqual(16);
    expect({ ...heard, notes: null }).toEqual({ ...quiet, notes: null });
  });

  it('is told to the handlers of the power-up a shot carries: its launch once, its notes, its end once', () => {
    const base = newMatch();
    const { world, angle } = ghostFlight(base);
    const { effects: drawing } = fakeEffects();
    const fx = new ExtensionFx(drawing);
    const { seen, effects } = record();
    fx.addPowerUp('t', 'ghost', effects);
    const volley = new Volley(world, [{ player: 0, angle, power: 70, rider: 't:ghost' }], rules, false);
    const match = matchWith(volley, base);
    fx.event(match, { type: 'fire', player: 0, x: 0, y: 0, angle, power: 70 }, true);
    for (let frame = 0; frame < 2000 && !volley.done; frame++) {
      for (let i = 0; i < 4; i++) volley.step();
      fx.frame(match, true);
    }
    fx.frame(match, true);
    fx.frame(match, true);
    expect(seen[0]).toBe('fire:0');
    expect(seen.filter((s) => s.startsWith('fire'))).toHaveLength(1);
    expect(seen.filter((s) => s === 'note:through').length).toBeGreaterThan(0);
    expect(seen.filter((s) => s.startsWith('end'))).toHaveLength(1);
    expect(seen.at(-1)).toMatch(/^end:/);
  });

  it('does not hear a shot that carries no power-up of the extension', () => {
    const base = newMatch();
    const { world, angle } = ghostFlight(base);
    const { effects: drawing } = fakeEffects();
    const fx = new ExtensionFx(drawing);
    const { seen, effects } = record();
    fx.addPowerUp('t', 'ghost', effects);
    const volley = new Volley(world, [{ player: 0, angle, power: 70 }], rules, false);
    const match = matchWith(volley, base);
    for (let frame = 0; frame < 2000 && !volley.done; frame++) {
      for (let i = 0; i < 4; i++) volley.step();
      fx.frame(match, true);
    }
    expect(seen).toEqual([]);
  });

  it('does not tell a note twice when a guest carries the flight on from a fresh snapshot', () => {
    const base = newMatch();
    const { world, angle } = ghostFlight(base);
    const { effects: drawing } = fakeEffects();
    const fx = new ExtensionFx(drawing);
    const { seen, effects } = record();
    fx.addPowerUp('t', 'ghost', effects);
    const volley = new Volley(world, [{ player: 0, angle, power: 70, rider: 't:ghost' }], rules, false);
    const match = matchWith(volley, base);
    fx.frame(match, true);
    const snapshots: ReturnType<Volley['snapshot']>[] = [];
    for (let frame = 0; frame < 2000 && !volley.done; frame++) {
      for (let i = 0; i < 4; i++) volley.step();
      if (frame % 10 === 0) snapshots.push(structuredClone(volley.snapshot()));
      fx.frame(match, true);
    }
    const once = seen.filter((s) => s.startsWith('note')).length;
    expect(once).toBeGreaterThan(0);
    // The guest is rewound to an older state by every snapshot and flies the same steps again.
    for (const snapshot of snapshots) {
      volley.restore(snapshot);
      for (let i = 0; i < 400; i++) volley.step();
      fx.frame(match, true);
    }
    expect(seen.filter((s) => s.startsWith('note'))).toHaveLength(once);
  });

  it('is told to the anomalies of a match that chose one: every shot of it', () => {
    const base = newMatch();
    const { world, angle } = ghostFlight(base);
    const { effects: drawing } = fakeEffects();
    const fx = new ExtensionFx(drawing);
    const seen: string[] = [];
    fx.addAnomaly('t', 'wind', { fire: (_fx, shot) => void seen.push(`fire:${shot.player}`), end: () => void seen.push('end') });
    const volley = new Volley(world, [{ player: 0, angle, power: 70 }, { player: 1, angle: angle + 90, power: 60 }], { ...rules, extraAnomalies: ['t:wind'] }, false);
    const match = matchWith(volley, base);
    for (let frame = 0; frame < 2000 && !volley.done; frame++) {
      for (let i = 0; i < 4; i++) volley.step();
      fx.frame(match, true);
    }
    expect(seen.filter((s) => s.startsWith('fire')).sort()).toEqual(['fire:0', 'fire:1']);
    expect(seen.filter((s) => s === 'end')).toHaveLength(2);
  });
});
