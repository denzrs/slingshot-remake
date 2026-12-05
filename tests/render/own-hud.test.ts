import { describe, expect, it, vi } from 'vitest';
import { createMatch } from '../../src/game';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { Hud } from '../../src/render/hud';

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

const view = { cssWidth: 1280, cssHeight: 800, scale: 1, offsetX: 0, offsetY: 0, dpr: 1 };
const opts = { touch: false, fullScreen: false, recording: false, keyHints: true, aimCardDodge: false, seatNumbers: false, hud: true };
const TOP = ['drawRoundLabel', 'drawTwistChips', 'drawScoreboard', 'drawDuelBlock', 'drawKillFeed'] as const;
const STAYS = ['drawNotice', 'drawHint'] as const;

/** Draws one frame of a match and says which of the HUD's parts ran. */
function drawn(seats: readonly ('human' | 'medium')[], ownHud: boolean): Record<string, number> {
  const settings = { ...DEFAULT_SETTINGS, seats: [...seats], menuBackground: false, menuSounds: false, gameSounds: false };
  const match = createMatch('classic', settings, { seats: [...seats], seed: 7 });
  if (ownHud) Object.defineProperty(match, 'ownHud', { get: () => true });
  const hud = new Hud(mockCtx());
  const spies = Object.fromEntries([...TOP, ...STAYS].map((name) => [name, vi.spyOn(hud as never, name)])) as Record<string, ReturnType<typeof vi.spyOn>>;
  hud.draw(match, view, opts, 1, () => ({ x: 100, y: 100 }));
  return Object.fromEntries(Object.entries(spies).map(([name, spy]) => [name, spy.mock.calls.length]));
}

describe('a match that draws its own HUD', () => {
  it('is off by default', () => {
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats: ['human', 'medium', 'medium'], menuBackground: false }, { seats: ['human', 'medium', 'medium'], seed: 7 });
    expect(match.ownHud).toBe(false);
  });

  it('keeps the round label, the chips, the scoreboard and the kill feed by default', () => {
    const calls = drawn(['human', 'medium', 'medium'], false);
    for (const name of ['drawRoundLabel', 'drawTwistChips', 'drawScoreboard', 'drawKillFeed']) expect(calls[name], name).toBe(1);
  });

  it('keeps the two duel blocks by default in a duel', () => {
    const calls = drawn(['human', 'medium'], false);
    expect(calls.drawDuelBlock).toBe(2);
    expect(calls.drawRoundLabel).toBe(1);
  });

  it('leaves out the whole top block, in a duel and in a larger match', () => {
    for (const seats of [['human', 'medium', 'medium'], ['human', 'medium']] as const) {
      const calls = drawn(seats, true);
      for (const name of TOP) expect(calls[name], name).toBe(0);
    }
  });

  it('still draws the rest', () => {
    const calls = drawn(['human', 'medium', 'medium'], true);
    expect(calls.drawHint).toBe(1);
  });
});
