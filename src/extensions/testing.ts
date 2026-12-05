/**
 * Test helpers for the author of a match of their own (a subclass of one of the game's matches): a match with no browser that is
 * led through its rounds by commands (aim, fire, a key press, play the round out). Import it from a test, never from the game: nothing
 * in `src/` imports this file and `api.ts` does not export it, so it is not part of any bundle. `docs/extensions.md` ("Testing a match of
 * your own") shows it at work; `tests/extensions/testing.test.ts` is its own test.
 *
 * It uses what the game itself uses, nothing of its own: `Match.update`, `adjust`, `commit`, `advance`, and for a key the same
 * mapping that the page's keyboard handler applies offline (arrows aim, Enter or Space fires or goes on, P arms a power-up, Escape
 * takes back a placement). A match under test therefore goes through the game's own code paths.
 */
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../data/settings';
import { AIM } from '../sim/config';
import type { GameEvent, Match } from '../game';

/** The step of a frame the session advances by: the game runs at 30 steps a second in tests as it does in its own. */
export const FRAME = 1 / 30;

/** A match under test and the commands that lead it. */
export interface MatchSession<M extends Match> {
  /** The match itself, for whatever the test wants to look at. */
  readonly match: M;
  /** Every event the match told, in order. */
  readonly events: readonly GameEvent[];
  /** Runs `seconds` of the match, frame by frame (the game's own `update`). */
  run(seconds: number): void;
  /** Runs frames until `done(match)` holds; false if `limit` seconds passed first. */
  until(done: (match: M) => boolean, limit?: number): boolean;
  /** Sets the aim of the player on turn (the game's `setAim`: only a human's turn takes it). */
  aim(angle: number, power: number): void;
  /** Fires the shot of the player on turn with the aim set (the game's `commit`). */
  fire(): void;
  /** Aims, fires and runs until the shot's flight is over. False if it was not a human's turn to aim. */
  shoot(angle: number, power: number): boolean;
  /**
   * A key press, as the page's keyboard handler offline applies it, by `KeyboardEvent.code`: ArrowLeft and ArrowRight turn the aim,
   * ArrowUp and ArrowDown change the power (`shift`: large steps), Enter and Space fire when the human can aim, skip the round's
   * announcement, or go on from a round's end or a killcam; KeyP arms a power-up; Escape takes a placement back. Another key does
   * nothing. Returns whether the key did something.
   */
  press(code: string, modifiers?: { shift?: boolean }): boolean;
  /** Lets the round play to its end: the CPUs shoot by themselves, a human on turn fires with the aim as it stands, a killcam is skipped. */
  playRound(limit?: number): boolean;
  /** From a round's end to the next round, or to the end screen after the last (the game's `advance`, once its pause is over). */
  nextRound(): boolean;
  /** Plays rounds until the game is over, or false when `limit` seconds of the whole game pass. */
  finish(limit?: number): boolean;
}

/**
 * The game's settings with what a test does not want switched off: no sounds, no animated menu, two seats (a human and a CPU), three rounds.
 * `patch` is laid over them; `seats` replaces the seat list.
 */
export function testSettings(patch: Partial<Settings> = {}): Settings {
  const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
  return { ...DEFAULT_SETTINGS, seats, rounds: 3, menuBackground: false, menuSounds: false, gameSounds: false, ...patch };
}

/**
 * Starts the match `make` builds from `settings` (`testSettings(patch)` by default) and returns a session to lead it. `make` gets the settings and
 * returns the match, as `app.startMatch` asks a page's `make` for one; the match is started with `newMatch()` if it has not been.
 *
 * ```ts
 * const session = startSession((settings) => new MyMatch(settings, { seed: 7 }));
 * session.shoot(30, 55);
 * expect(session.match.players[0].score).toBe(…);
 * ```
 */
export function startSession<M extends Match>(make: (settings: Settings) => M, settings: Settings = testSettings()): MatchSession<M> {
  const match = make(settings);
  // A match from `make` may have been started by whoever made it; `players` is empty before the first `newMatch`.
  if (!match.players.length) match.newMatch();
  const events: GameEvent[] = [];
  match.on((event) => events.push(event));

  const step = (): void => {
    match.update(FRAME);
  };
  const until = (done: (m: M) => boolean, limit = 120): boolean => {
    for (let t = 0; t < limit; t += FRAME) {
      if (done(match)) return true;
      step();
    }
    return done(match);
  };
  const humanOnTurn = (): boolean => match.isHumanTurn;
  /** A killcam or a round's end that waits for a key: it needs its pause to be over (`advance` ignores it before): true when it went on. */
  const goOn = (): boolean => {
    if (match.phase !== 'roundOver' && match.phase !== 'killcam') return false;
    const { phase, round } = match;
    match.advance();
    return match.phase !== phase || match.round !== round;
  };

  const session: MatchSession<M> = {
    match,
    events,
    run: (seconds) => {
      for (let t = 0; t < seconds; t += FRAME) step();
    },
    until,
    aim: (angle, power) => match.setAim(angle, power),
    fire: () => match.commit(),
    shoot: (angle, power) => {
      if (!humanOnTurn()) return false;
      match.setAim(angle, power);
      match.commit();
      return until((m) => m.phase !== 'flying');
    },
    press: (code, { shift = false } = {}) => {
      const steps = shift ? AIM.STEPS.large : AIM.STEPS.normal;
      const [dAngle, dPower] = steps;
      switch (code) {
        case 'ArrowLeft': match.adjust(dAngle, 0); return true;
        case 'ArrowRight': match.adjust(-dAngle, 0); return true;
        case 'ArrowUp': match.adjust(0, dPower); return true;
        case 'ArrowDown': match.adjust(0, -dPower); return true;
        case 'Enter':
        case 'NumpadEnter':
        case 'Space':
          if (match.revealing) {
            if (!match.canAdvance) return false;
            match.commit();
            return true;
          }
          if (match.localCanAim) {
            match.commit();
            return true;
          }
          return goOn();
        case 'KeyP':
          if (!match.powerUps) return false;
          match.usePowerUp();
          return true;
        case 'Escape':
          if (!match.placing) return false;
          match.cancelPlacement();
          return true;
        default:
          return false;
      }
    },
    playRound: (limit = 600) => {
      for (let t = 0; t < limit; t += FRAME) {
        if (match.phase === 'roundOver' || match.phase === 'gameOver') return true;
        if (match.phase === 'killcam') match.advance();
        else if (match.revealing) match.skipReveal();
        else if (humanOnTurn()) match.commit();
        step();
      }
      return false;
    },
    nextRound: () => {
      if (match.phase !== 'roundOver') return false;
      // `advance` waits out its own pause, which is time the match has to run.
      until((m) => m.phaseTime >= 0.6, 5);
      return goOn();
    },
    finish: (limit = 3600) => {
      const rounds = Math.max(1, match.totalRounds || 1) + 1;
      let left = limit;
      for (let i = 0; i < rounds && match.phase !== 'gameOver'; i++) {
        const before = match.clock;
        if (!session.playRound(left)) return false;
        left -= match.clock - before;
        if (match.phase === 'roundOver') session.nextRound();
      }
      return match.phase === 'gameOver';
    },
  };
  return session;
}
