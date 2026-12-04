import type { GameEvent, Match } from '../game';
import { createFx, type Fx } from '../render/extension-fx';
import type { Effects } from '../render/effects';
import { FIELD } from '../sim/config';
import type { Shot, ShotEnd, ShotNote } from '../sim/physics';
import type { AnomalyEffects, FxShot, PowerUpEffects } from './types';

/** The handlers of one shot's three kinds, whoever they belong to. */
type FlightHandlers = Pick<PowerUpEffects, 'fire' | 'end' | 'note'>;

interface Registered<E> {
  extension: string;
  effects: E;
}

/** What is known of one shot of the flight in the air: its handlers, and which of fire, notes and end have been passed on. */
interface Followed {
  handlers: Registered<FlightHandlers>[];
  fired: boolean;
  ended: boolean;
  /** The shot time of the newest note passed on: a guest that carries a flight on from a fresh snapshot flies some steps twice. */
  noteTime: number;
}

/**
 * Turns what a match shows into the effect handlers of extensions, on the display side only. Three sources, none of them on the wire
 * beyond what already is:
 *
 * - the match's events about pickups (`pickupSpawn`, `pickup`, `pickupFade`), which carry the power-up's name;
 * - the flight in the air, looked at once a frame: a shot that carries a power-up of an extension (`Shot.rider`) or flies in a match that
 *   chose an anomaly of one has its `fire` and `end` passed on, and what its mechanics noted (`Shot.note`). A guest has the same
 *   volley, because the host's snapshots carry the riders, and carries the flight on itself, so it derives the same calls;
 * - the round's alarm, for the anomalies the match chose.
 *
 * With no handler registered `active` is false and the three entry points return at once: the match, the frame and the events pay nothing.
 */
export class ExtensionFx {
  private readonly powerUps = new Map<string, Registered<PowerUpEffects>>();
  private readonly anomalies = new Map<string, Registered<AnomalyEffects>>();
  private readonly toolbox = new Map<string, { fx: Fx; refill(): void }>();
  private readonly reported = new Set<string>();
  private audible = false;
  private followed = new Map<number, Followed>();
  private volleyId: number | null = null;
  private alerts: { match: Match; audible: boolean }[] = [];
  private matchSeen: Match | null = null;

  constructor(private readonly effects: Effects) {}

  /** Whether any handler is registered at all. */
  get active(): boolean {
    return this.powerUps.size > 0 || this.anomalies.size > 0;
  }

  addPowerUp(extension: string, id: string, effects: PowerUpEffects): void {
    this.powerUps.set(`${extension}:${id}`, { extension, effects });
  }

  addAnomaly(extension: string, id: string, effects: AnomalyEffects): void {
    this.anomalies.set(`${extension}:${id}`, { extension, effects });
  }

  private fxOf(extension: string): Fx {
    let box = this.toolbox.get(extension);
    if (!box) this.toolbox.set(extension, (box = createFx(this.effects, extension, () => this.audible)));
    return box.fx;
  }

  /** Calls a handler; one that throws is named once and the game goes on. */
  private call(extension: string, name: string, run: (fx: Fx) => unknown): unknown {
    try {
      return run(this.fxOf(extension));
    } catch (error) {
      const key = `${extension}/${name}`;
      if (!this.reported.has(key)) {
        this.reported.add(key);
        console.error(`Extension ${extension}: the effect handler ${name} failed:`, error);
      }
      return undefined;
    }
  }

  /**
   * Called for every event of a match on the screen. True when a handler asked to replace the game's own effect and sound for it
   * (`'replace'`, on `spawn`, `fade` and `pickup`).
   */
  event(match: Match, event: GameEvent, audible: boolean): boolean {
    if (!this.active) return false;
    this.audible = audible;
    switch (event.type) {
      case 'pickupSpawn': {
        const handler = this.powerUps.get(event.kind);
        return !!handler?.effects.spawn && this.call(handler.extension, `${event.kind} spawn`, (fx) => handler.effects.spawn!(fx, { x: event.x, y: event.y })) === 'replace';
      }
      case 'pickupFade': {
        const handler = this.powerUps.get(event.kind);
        return !!handler?.effects.fade && this.call(handler.extension, `${event.kind} fade`, (fx) => handler.effects.fade!(fx, { x: event.x, y: event.y })) === 'replace';
      }
      case 'pickup': {
        const handler = this.powerUps.get(event.kind);
        const ship = match.world.ships[event.player];
        if (!handler?.effects.pickup || !ship) return false;
        const taken = { x: event.x, y: event.y, player: event.player, color: match.players[event.player]?.color ?? '#ffffff', ship: { x: ship.x, y: ship.y } };
        return this.call(handler.extension, `${event.kind} pickup`, (fx) => handler.effects.pickup!(fx, taken)) === 'replace';
      }
      case 'fire':
        // The volley exists now and has not taken a step: the first notes are not missed.
        this.track(match, audible);
        return false;
      default:
        return false;
    }
  }

  /**
   * The round's alarm went off. The anomalies the match chose that have an `alert` hear it with the next `frame`, not at once: a match
   * is announced as it is set up, and the game clears the field of effects when it starts, which would sweep the alert away.
   */
  alert(match: Match, audible: boolean): void {
    if (!this.active || !this.anomalies.size) return;
    this.alerts.push({ match, audible });
  }

  private flushAlerts(): void {
    const alerts = this.alerts.splice(0);
    for (const { match, audible } of alerts) {
      this.audible = audible;
      for (const id of match.settings.anomalies) {
        const handler = this.anomalies.get(id);
        if (handler?.effects.alert) this.call(handler.extension, `${id} alert`, (fx) => handler.effects.alert!(fx, { width: FIELD.width, height: FIELD.height }));
      }
    }
  }

  /** Once a frame, after the match has moved on: passes on what the flight in the air did since the last frame. */
  frame(match: Match, audible: boolean): void {
    if (!this.active) return;
    this.refill();
    if (this.alerts.length) this.flushAlerts();
    this.track(match, audible);
  }

  private track(match: Match, audible: boolean): void {
    if (match !== this.matchSeen) {
      this.matchSeen = match;
      this.forget();
    }
    const volley = match.volley;
    if (!volley) {
      if (this.volleyId !== null) this.forget();
      return;
    }
    if (volley.id !== this.volleyId) {
      this.forget();
      this.volleyId = volley.id;
    }
    this.audible = audible;
    for (let i = 0; i < volley.shots.length; i++) {
      const vs = volley.shots[i];
      const shot = vs.shot;
      let known = this.followed.get(i);
      if (!known) {
        known = { handlers: this.handlersFor(shot), fired: false, ended: false, noteTime: -1 };
        this.followed.set(i, known);
        if (known.handlers.some((h) => h.effects.note)) shot.noting = true;
      }
      if (!known.handlers.length) continue;
      const color = match.players[vs.owner]?.color ?? '#ffffff';
      const info = (): FxShot => ({ player: vs.owner, color, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy });
      if (!known.fired) {
        known.fired = true;
        const at = { ...info(), x: vs.trail[0] ?? shot.x, y: vs.trail[1] ?? shot.y };
        for (const h of known.handlers) if (h.effects.fire) this.call(h.extension, 'fire', (fx) => h.effects.fire!(fx, at));
      }
      if (shot.noting) this.passNotes(shot, known, info);
      if (shot.end && !known.ended) {
        known.ended = true;
        const kind: ShotEnd['kind'] = shot.end.kind;
        for (const h of known.handlers) if (h.effects.end) this.call(h.extension, 'end', (fx) => h.effects.end!(fx, info(), kind));
      }
    }
  }

  private passNotes(shot: Shot, known: Followed, info: () => FxShot): void {
    const notes = shot.takeNotes();
    if (!notes) return;
    let newest = known.noteTime;
    for (const note of notes) {
      if (note.time <= known.noteTime) continue;
      newest = Math.max(newest, note.time);
      for (const h of known.handlers) if (h.effects.note) this.call(h.extension, `note ${note.kind}`, (fx) => h.effects.note!(fx, note as ShotNote, info()));
    }
    known.noteTime = newest;
  }

  /** The handlers that care about a shot: those of the power-up it carries and of the anomalies its match chose. */
  private handlersFor(shot: Shot): Registered<FlightHandlers>[] {
    const found: Registered<FlightHandlers>[] = [];
    const rider = shot.rider ? this.powerUps.get(shot.rider) : undefined;
    if (rider) found.push(rider);
    for (const id of shot.rules.extraAnomalies ?? []) {
      const anomaly = this.anomalies.get(id);
      if (anomaly) found.push(anomaly);
    }
    return found.filter((h) => h.effects.fire || h.effects.end || h.effects.note);
  }

  /** A frame's budget of sparks, rings and the like (`FX_BUDGET`) is spent afresh. */
  private refill(): void {
    for (const box of this.toolbox.values()) box.refill();
  }

  /** A flight is over, or another match is on: what was being followed is let go. */
  private forget(): void {
    this.followed.clear();
    this.volleyId = null;
  }
}
