import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMatch } from '../../src/game';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { seatLimit, setSeatLimit } from '../../src/sim/config';
import type { View } from '../../src/render/backdrop';
import { compactHeight, compactLayout } from '../../src/render/compact-board';
import { Hud } from '../../src/render/hud';
import { portraitLayout } from '../../src/render/layout';

const before = seatLimit();
beforeAll(() => setSeatLimit(10));
afterAll(() => setSeatLimit(before));

function mockCtx(): CanvasRenderingContext2D {
  return new Proxy({} as CanvasRenderingContext2D, {
    get: (_, prop) => {
      if (prop === 'measureText') return (text: string) => ({ width: (text?.length ?? 1) * 8 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      return () => {};
    },
    set: () => true,
  });
}

const desktop: View = { cssWidth: 1280, cssHeight: 800, scale: 1, offsetX: 0, offsetY: 0, dpr: 1 };
const upright: View = { cssWidth: 390, cssHeight: 844, dpr: 1, ...portraitLayout(390, 844, { top: 0, bottom: 0 }, 1)! };
const landscape: View = { cssWidth: 844, cssHeight: 390, scale: 390 / 800, offsetX: (844 - 1280 * (390 / 800)) / 2, offsetY: 0, dpr: 1 };

function match(ships: number, teams = 0, powerUps = false) {
  const seats = Array.from({ length: 10 }, (_, i): Seat => (i < ships ? 'human' : 'off'));
  return createMatch('classic', { ...DEFAULT_SETTINGS, seats, teamMode: teams, seatTeams: seats.map((_, i) => i % Math.max(1, teams)), powerUps, menuBackground: false, menuSounds: false, gameSounds: false }, { seats: seats.slice(0, ships), seed: 7 });
}

/** Which form of the board a frame draws. */
function form(ships: number, view: View, teams = 0): 'cards' | 'compact' {
  const hud = new Hud(mockCtx());
  const cards = vi.spyOn(hud as never, 'drawScoreboard') as ReturnType<typeof vi.spyOn>;
  const compact = vi.spyOn(hud as never, 'drawCompact') as ReturnType<typeof vi.spyOn>;
  hud.draw(match(ships, teams), view, { touch: view !== desktop, fullScreen: false, recording: false, keyHints: true, aimCardDodge: false, seatNumbers: false, hud: true }, 1, () => ({ x: 100, y: 100 }));
  expect(cards.mock.calls.length + compact.mock.calls.length).toBe(1);
  return compact.mock.calls.length ? 'compact' : 'cards';
}

describe('the compact scoreboard', () => {
  it('never takes the place of the cards of six ships or fewer', () => {
    for (let ships = 3; ships <= 6; ships++) for (const view of [desktop, upright, landscape]) expect(form(ships, view), `${ships} on ${view.cssWidth}`).toBe('cards');
  });

  it('leaves the cards on a desktop, with ten ships too', () => {
    expect(form(10, desktop)).toBe('cards');
    expect(form(10, desktop, 2)).toBe('cards');
  });

  it('is drawn for eight and ten ships on a phone, held either way', () => {
    for (const ships of [8, 10]) for (const view of [upright, landscape]) for (const teams of [0, 2]) expect(form(ships, view, teams), `${ships}/${teams} on ${view.cssWidth}`).toBe('compact');
  });

  const layout = (ships: number, teams: number, width: number) => compactLayout(mockCtx(), match(ships, teams), 0.95, { x: 0, y: 0, w: width, h: 700 });

  it('is two lines high at most, and one in landscape without teams', () => {
    for (const ships of [7, 8, 9, 10]) {
      for (const teams of [0, 2, 3, 4, 5]) {
        if (teams * 2 > ships) continue;
        for (const width of [390, 624]) expect(compactHeight(layout(ships, teams, width)), `${ships}/${teams} at ${width}`).toBeLessThanOrEqual(34);
      }
    }
    expect(layout(10, 0, 624).lines).toBe(1);
    expect(layout(10, 0, 390).lines).toBe(2);
    expect(layout(10, 2, 390).lines).toBe(1);
  });

  it('keeps every block and every ship on the field', () => {
    for (const teams of [0, 2, 5]) {
      const { teams: blocks, ships } = layout(10, teams, 390);
      for (const item of [...blocks, ...ships]) {
        expect(item.x).toBeGreaterThanOrEqual(0);
        expect(item.x + item.w).toBeLessThanOrEqual(390);
      }
      expect(teams ? blocks.flatMap((b) => b.members) : ships).toHaveLength(10);
    }
  });

  it('is left out by a match that draws its own HUD', () => {
    const own = match(10);
    Object.defineProperty(own, 'ownHud', { get: () => true });
    const hud = new Hud(mockCtx());
    const compact = vi.spyOn(hud as never, 'drawCompact');
    hud.draw(own, upright, { touch: true, fullScreen: false, recording: false, keyHints: false, aimCardDodge: false, seatNumbers: false, hud: true }, 1, () => ({ x: 100, y: 100 }));
    expect(compact).not.toHaveBeenCalled();
  });

  it('draws with power-ups on', () => {
    const hud = new Hud(mockCtx());
    const slot = vi.spyOn(hud as never, 'drawPowerUpSlot');
    const m = match(10, 2, true);
    Object.defineProperty(m, 'markViewer', { get: () => 0 });
    hud.draw(m, upright, { touch: true, fullScreen: false, recording: false, keyHints: false, aimCardDodge: false, seatNumbers: false, hud: true }, 1, () => ({ x: 100, y: 100 }));
    expect(slot).toHaveBeenCalledTimes(1);
  });
});
