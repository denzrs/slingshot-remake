import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { ClassicMatch, createMatch, type GameEvent } from '../../src/game';
import { ExtensionHost } from '../../src/extensions/host';
import type { Extension } from '../../src/extensions/types';
import type { App } from '../../src/ui/screens';

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats };

/** A match that keeps one kind of event from the screen. */
class Withholding extends ClassicMatch {
  mayShow(event: GameEvent): boolean {
    return event.type !== 'round';
  }
}

const make = <T extends ClassicMatch>(Match: new (...args: ConstructorParameters<typeof ClassicMatch>) => T): T => {
  const match = new Match(settings, { seats, seed: 5 });
  match.newMatch();
  return match;
};

describe('what a match may show', () => {
  it('is everything by default, so a match that does not say otherwise is shown in full', () => {
    const match = createMatch('classic', settings, { seats, seed: 5 });
    expect(match.mayShow({ type: 'round' })).toBe(true);
    expect(match.mayShow({ type: 'gameOver' })).toBe(true);
    const shown: string[] = [];
    const heard: string[] = [];
    match.onShown((event) => shown.push(event.type));
    match.on((event) => heard.push(event.type));
    match.applyRemoteEvent({ type: 'round' });
    match.applyRemoteEvent({ type: 'volley' });
    expect(shown).toEqual(['round', 'volley']);
    expect(heard).toEqual(shown);
  });

  it('is asked on the display side only: the listeners that report and keep the game still hear everything', () => {
    const match = make(Withholding);
    const shown: string[] = [];
    const heard: string[] = [];
    match.onShown((event) => shown.push(event.type));
    match.on((event) => heard.push(event.type));
    match.applyRemoteEvent({ type: 'round' });
    match.applyRemoteEvent({ type: 'volley' });
    expect(heard).toEqual(['round', 'volley']);
    expect(shown).toEqual(['volley']);
  });

  it('holds events back from an observer\'s view as well, and not from the real match it asks for', () => {
    const viewed: string[] = [];
    const raw: string[] = [];
    const extension: Extension = {
      id: 'watch', title: { de: 'x', en: 'x' }, description: { de: 'x', en: 'x' },
      observe: ({ match, raw: real }) => {
        match.on((event) => viewed.push(event.type));
        real.on((event) => raw.push(event.type));
      },
    };
    const host = new ExtensionHost({ app: {} as App, extensions: [extension], layer: () => ({ remove: () => {} }) as unknown as HTMLElement });
    const match = make(Withholding);
    host.attach(match);
    match.applyRemoteEvent({ type: 'round' });
    match.applyRemoteEvent({ type: 'volley' });
    expect(viewed).toEqual(['volley']);
    expect(raw).toEqual(['round', 'volley']);
  });

  it('is named once when it throws, and the event is shown', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Broken extends ClassicMatch {
      mayShow(): boolean {
        throw new Error('no');
      }
    }
    const match = make(Broken);
    const shown: string[] = [];
    match.onShown((event) => shown.push(event.type));
    match.applyRemoteEvent({ type: 'round' });
    match.applyRemoteEvent({ type: 'volley' });
    expect(shown).toEqual(['round', 'volley']);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
