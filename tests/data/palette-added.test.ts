import { afterEach, describe, expect, it } from 'vitest';
import { addedPalettes, choosePalette, PALETTES, registerPalette, seatColor, setPalette, type Palette } from '../../src/data/palette';

const mine: Palette = {
  players: ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'],
  teams: [['#aa0000', '#bb0000', '#cc0000'], ['#00aa00', '#00bb00', '#00cc00'], ['#0000aa', '#0000bb', '#0000cc']],
  danger: '#ff00ff',
};

afterEach(() => {
  choosePalette(null);
  setPalette('standard');
});

describe('a palette from outside the game', () => {
  it('is used for every seat once it is chosen, and the game\'s own comes back with null', () => {
    expect(registerPalette('mine-a', mine)).toEqual([]);
    expect(addedPalettes()).toContain('mine-a');
    expect(choosePalette('mine-a')).toBe(true);
    expect(seatColor(0)).toBe('#111111');
    expect(choosePalette(null)).toBe(true);
    expect(seatColor(0)).toBe(PALETTES.standard.players[0]);
  });

  it('never wins over the colour-blind setting', () => {
    registerPalette('mine-b', mine);
    choosePalette('mine-b');
    setPalette('colorblind');
    expect(seatColor(0)).toBe(PALETTES.colorblind.players[0]);
    setPalette('standard');
    expect(seatColor(0)).toBe('#111111');
  });

  it('is turned away with a reason when it is not well formed or its name is taken', () => {
    expect(registerPalette('few', { ...mine, players: ['#111111'] })[0]).toMatch(/player colours/);
    expect(registerPalette('shades', { ...mine, teams: [['#aa0000'], ['#00aa00'], ['#0000aa']] })[0]).toMatch(/three shades/);
    expect(registerPalette('bad-hex', { ...mine, danger: 'red' })[0]).toMatch(/#rrggbb/);
    expect(registerPalette('standard', mine)[0]).toMatch(/taken/);
    expect(addedPalettes()).not.toContain('few');
  });

  it('cannot be chosen under a name nobody added', () => {
    expect(choosePalette('nobody')).toBe(false);
  });
});
