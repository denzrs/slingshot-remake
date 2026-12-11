import { describe, expect, it } from 'vitest';
import * as api from '../../src/extensions/api';
import { PHYSICS, POWER_RANGE } from '../../src/sim/config';
import { generateWorld } from '../../src/sim/world';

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

  it('offers what a mode on ClassicMatch is built from', () => {
    for (const name of ['aimedSpot', 'teleportLanding', 'Shot'] as const) expect(typeof (api as Record<string, unknown>)[name], name).toBe('function');
    expect(api.DARK_FOUND_RADIUS).toBeGreaterThan(0);
    expect(api.PHYSICS).toBe(PHYSICS);
    expect(api.POWER_RANGE).toBe(POWER_RANGE);
    expect(api).not.toHaveProperty('AIM');
  });

  it('flies a shot a CPU can plan with, as the game does', () => {
    const world = generateWorld(7, { maxPlanets: 5, players: 2, blackHole: false });
    const shot = new api.Shot(world, 0, 30, 60, { edges: 'void', timeLimit: 10 });
    let end = null;
    for (let i = 0; i < 5000 && !end; i++) end = shot.step();
    expect(end).not.toBeNull();
    const to = api.aimedSpot(world, world.ships[0], 30, api.POWER_RANGE.MAX);
    if (to) expect(api.teleportLanding(world, 0)(to)).toBe(true);
  });
});
