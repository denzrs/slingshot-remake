import { afterEach, describe, expect, it } from 'vitest';
import * as api from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import type { App } from '../../src/ui/screens';
import { shipDesignFor } from '../../src/render/ship-designs';
import { PHYSICS, POWER_RANGE } from '../../src/sim/config';
import { generateWorld } from '../../src/sim/world';

/** What a page of an extension builds from, so that it imports nothing from inside the game. */
const FOR_PAGES = ['menuPage', 'menuGroup', 'h', 'crewSection', 'openPlayers', 'setPlayersRows', 'activeSeats', 'seatTeamsFor', 'seatColor', 'teamColor', 't', 'tn', 'pick', 'localized'] as const;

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

  describe('ship designs', () => {
    afterEach(() => api.chooseShipDesigns(null));

    it('are put on a seat with what api.ts gives, and taken off again', () => {
      const wing: api.ShipDesign = { id: 'wing', ship: () => undefined };
      const extension: api.Extension = { id: 'api-wings', title: { de: 'x', en: 'x' }, description: { de: 'x', en: 'x' }, ships: [wing] };
      new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
      expect(shipDesignFor(1)).toBeNull();

      api.chooseShipDesigns((seat) => (seat === 1 ? 'api-wings:wing' : null));
      expect(shipDesignFor(1)?.id).toBe('api-wings:wing');
      expect(shipDesignFor(0)).toBeNull();

      api.chooseShipDesigns((seat) => (seat === 0 ? 'api-wings:wing' : null));
      expect(shipDesignFor(1)).toBeNull();
      expect(shipDesignFor(0)?.id).toBe('api-wings:wing');

      api.chooseShipDesigns(null);
      expect(shipDesignFor(0)).toBeNull();
    });
  });
});
