import { describe, expect, it } from 'vitest';
import * as api from '../../src/extensions/api';

/** What a page of an extension builds from, so that it imports nothing from inside the game. */
const FOR_PAGES = ['menuPage', 'menuGroup', 'h', 'crewSection', 'openPlayers', 'activeSeats', 'seatTeamsFor', 'seatColor', 'teamColor', 't', 'tn', 'pick', 'localized'] as const;

describe('the extension api', () => {
  it('offers what a page of its own is made of', () => {
    for (const name of FOR_PAGES) expect(api, name).toHaveProperty(name);
    for (const name of FOR_PAGES) expect(typeof (api as Record<string, unknown>)[name], name).toBe('function');
  });

  it('gives the game\'s own texts, so a page speaks the language in force', () => {
    expect(api.t('briefing.crew')).toBeTruthy();
    expect(api.pick({ de: 'Hallo', en: 'Hello' }, 'en')).toBe('Hello');
    expect(api.tn('lineup.human', 1)).not.toBe(api.tn('lineup.human', 2));
  });

  it('colours seats and teams as the game does', () => {
    expect(api.seatColor(0)).toMatch(/^#[0-9a-f]{6}$/i);
    expect(api.teamColor(0)).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
