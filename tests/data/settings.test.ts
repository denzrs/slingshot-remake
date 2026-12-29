import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CpuLevel } from '../../src/sim/ai';
import { AIM } from '../../src/sim/config';
import { POWER_UP, POWER_UP_KINDS } from '../../src/sim/powerups';
import { rulesOf } from '../../src/data/roomRules';
import { activeSeats, addSeat, cloneSettings, DEFAULT_SETTINGS, startPower, TEAM_NAME_MAX } from '../../src/data/settings';
import { loadSettings, saveSettings } from '../../src/data/settings-store';

const CPU_LEVELS: CpuLevel[] = ['easy', 'medium', 'hard', 'hawking'];

function storage(initial?: Record<string, unknown>): void {
  const values = new Map<string, string>();
  if (initial) values.set('slingshot.settings.v1', JSON.stringify(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('team names', () => {
  it('are kept over a reload, and a copy without them has none', () => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.teamNames = ['', 'Blau'];
    saveSettings(settings);
    expect(loadSettings().teamNames).toEqual(['', 'Blau']);
    storage({ teamMode: 2 });
    expect(loadSettings().teamNames).toEqual([]);
  });

  it('are cleaned when they are read: text only, trimmed, no longer than allowed, one per team', () => {
    storage({ teamNames: ['  Rote   Raketen ', 7, 'x'.repeat(40), null, 'E', 'one too many'] });
    expect(loadSettings().teamNames).toEqual(['Rote Raketen', '', 'x'.repeat(TEAM_NAME_MAX), '', 'E']);
    storage({ teamNames: 'Blau' });
    expect(loadSettings().teamNames).toEqual([]);
  });

  it('are copied for a match, so a later rename leaves it alone', () => {
    const settings = { ...cloneSettings(DEFAULT_SETTINGS), teamNames: ['A'] };
    const copy = cloneSettings(settings);
    settings.teamNames[0] = 'B';
    expect(copy.teamNames).toEqual(['A']);
  });
});

describe('CPU settings', () => {
  it.each(CPU_LEVELS)('keeps the %s CPU selection after saving and reloading', (level) => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.seats = ['human', level, 'off', 'off', 'off', 'off'];
    saveSettings(settings);
    expect(loadSettings().seats).toEqual(settings.seats);
  });

  it.each(CPU_LEVELS)('adds %s to the last free seat without exceeding six ships', (level) => {
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.seats = ['human', 'easy', 'medium', 'hard', 'hawking', 'off'];
    expect(addSeat(settings, level)).toBe(5);
    expect(settings.seats[5]).toBe(level);
    expect(addSeat(settings, level)).toBeNull();
    expect(activeSeats(settings)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('the default line-up', () => {
  const twoHumans = ['human', 'human', 'off', 'off', 'off', 'off'];

  it('is you against three medium CPUs for a player with nothing saved', () => {
    storage();
    expect(loadSettings().seats).toEqual(['human', 'medium', 'medium', 'medium', 'off', 'off']);
  });

  it('replaces a saved copy of the old default (two humans) once', () => {
    storage({ seats: twoHumans });
    expect(loadSettings().seats).toEqual(['human', 'medium', 'medium', 'medium', 'off', 'off']);
  });

  it('keeps a line-up the player chose, also two humans, once the new default has been through', () => {
    storage({ seats: twoHumans, crewDefault: 2 });
    expect(loadSettings().seats).toEqual(twoHumans);
    storage({ seats: ['human', 'easy', 'off', 'off', 'off', 'off'] });
    expect(loadSettings().seats).toEqual(['human', 'easy', 'off', 'off', 'off', 'off']);
  });
});

describe('Mayhem settings', () => {
  it('start off', () => {
    storage();
    expect(loadSettings()).toMatchObject({ mayhem: 0 });
  });

  it('keep the chaos strength', () => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.mayhem = 3;
    saveSettings(settings);
    expect(loadSettings()).toMatchObject({ mayhem: 3 });
  });

  it('drop values nobody offers', () => {
    storage({ mayhem: 7 });
    expect(loadSettings()).toMatchObject({ mayhem: 0 });
  });
});

describe('debris', () => {
  it.each(['low', 'medium', 'high'] as const)('keeps %s after saving and reloading', (debris) => {
    storage();
    saveSettings({ ...cloneSettings(DEFAULT_SETTINGS), debris });
    expect(loadSettings().debris).toBe(debris);
  });

  it.each([undefined, 'endless', 'toString'])('replaces %s with medium', (debris) => {
    storage({ debris });
    expect(loadSettings().debris).toBe('medium');
  });
});

describe('power settings', () => {
  it.each([10, 100])('keeps the supported cap boundary %s after saving and reloading', (maxPower) => {
    storage();
    const settings = cloneSettings({ ...DEFAULT_SETTINGS, maxPower });
    saveSettings(settings);
    expect(loadSettings().maxPower).toBe(maxPower);
  });

  it.each([0, 9, 11, 99, 101])('replaces unsupported cap %s with the default', (maxPower) => {
    storage({ maxPower });
    expect(loadSettings().maxPower).toBe(AIM.MAX_POWER);
  });

  it('keeps old settings without a cap playable at the default power', () => {
    storage({ seats: ['human', 'hard'], fixedPower: false });
    const settings = loadSettings();
    expect(settings.maxPower).toBe(AIM.MAX_POWER);
    expect(startPower(settings)).toBe(AIM.DEFAULT_POWER);
  });

  it.each([
    { fixedPower: false, fixedPowerLevel: 90, maxPower: 10, expected: 10 },
    { fixedPower: false, fixedPowerLevel: 90, maxPower: 50, expected: 50 },
    { fixedPower: false, fixedPowerLevel: 90, maxPower: 100, expected: 50 },
    { fixedPower: true, fixedPowerLevel: 90, maxPower: 10, expected: 10 },
    { fixedPower: true, fixedPowerLevel: 90, maxPower: 90, expected: 90 },
    { fixedPower: true, fixedPowerLevel: 10, maxPower: 100, expected: 10 },
  ])('starts shots at $expected with fixed=$fixedPower, level=$fixedPowerLevel and cap=$maxPower', ({ expected, ...settings }) => {
    expect(startPower(settings)).toBe(expected);
  });
});

describe('power-up choices', () => {
  it('start with every kind and the usual amount, also for settings saved before they existed', () => {
    storage();
    const loaded = loadSettings();
    expect(loaded.powerUpKinds).toEqual(POWER_UP_KINDS);
    expect(loaded.powerUpAmount).toBe(POWER_UP.DEFAULT_AMOUNT);
  });

  it('keep the kinds and the amount after saving and reloading', () => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.powerUpKinds = ['splitter', 'shield'];
    settings.powerUpAmount = 4;
    saveSettings(settings);
    const loaded = loadSettings();
    expect(loaded.powerUpKinds).toEqual(['splitter', 'shield']);
    expect(loaded.powerUpAmount).toBe(4);
  });

  it('drop unknown kinds, keep the usual order, and never end up with none', () => {
    storage({ powerUpKinds: ['shield', 'warp', 'preview'], powerUpAmount: 9 });
    const loaded = loadSettings();
    expect(loaded.powerUpKinds).toEqual(['preview', 'shield']);
    expect(loaded.powerUpAmount).toBe(POWER_UP.DEFAULT_AMOUNT);
    storage({ powerUpKinds: [] });
    expect(loadSettings().powerUpKinds).toEqual(POWER_UP_KINDS);
    storage({ powerUpKinds: 'preview' });
    expect(loadSettings().powerUpKinds).toEqual(POWER_UP_KINDS);
  });

  it('are copied with the settings, so a running match keeps its own', () => {
    const copy = cloneSettings(DEFAULT_SETTINGS);
    copy.powerUpKinds.pop();
    expect(DEFAULT_SETTINGS.powerUpKinds).toEqual(POWER_UP_KINDS);
  });
});

describe('display settings', () => {
  it('keeps the menu background match on by default and through a save', () => {
    storage();
    expect(loadSettings().menuBackground).toBe(true);
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.menuBackground = false;
    saveSettings(settings);
    expect(loadSettings().menuBackground).toBe(false);
  });

  it('puts the angle wheel on the right unless the left was chosen, and remembers the choice', () => {
    storage();
    expect(loadSettings().wheelSide).toBe('right');
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.wheelSide = 'left';
    saveSettings(settings);
    expect(loadSettings().wheelSide).toBe('left');
    storage({ wheelSide: 'top' });
    expect(loadSettings().wheelSide).toBe('right');
  });

  it('defaults to wheel controls and remembers an optional aiming stick', () => {
    storage();
    expect(loadSettings().touchControls).toBe('wheel');
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.touchControls = 'stick';
    saveSettings(settings);
    expect(loadSettings().touchControls).toBe('stick');
    storage({ touchControls: 'unknown' });
    expect(loadSettings().touchControls).toBe('wheel');
    storage({ wheelSide: 'left' });
    expect(loadSettings()).toMatchObject({ touchControls: 'wheel', wheelSide: 'left' });
  });

  it('has the controller on by default, remembers it off, and mistrusts anything that is not a boolean', () => {
    storage();
    expect(loadSettings().gamepad).toBe(true);
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.gamepad = false;
    saveSettings(settings);
    expect(loadSettings().gamepad).toBe(false);
    storage({ gamepad: 'no' });
    expect(loadSettings().gamepad).toBe(true);
  });

  it('keeps the controller out of a room\'s rules: it is a matter of this device', () => {
    expect(rulesOf(DEFAULT_SETTINGS)).not.toHaveProperty('gamepad');
  });

  it('ignores stored display flags that are not booleans', () => {
    storage({ menuBackground: 'false', particles: 0, contours: null, stepDownDetail: 'no' });
    const s = loadSettings();
    expect(s.menuBackground).toBe(true);
    expect(s.particles).toBe(true);
    expect(s.contours).toBe(true);
    expect(s.stepDownDetail).toBe(true);
  });

  it('lets a slow machine step the detail down unless the player keeps it full, and remembers that', () => {
    expect(DEFAULT_SETTINGS.stepDownDetail).toBe(true);
    storage({ stepDownDetail: false });
    expect(loadSettings().stepDownDetail).toBe(false);
  });
});

describe('sound settings', () => {
  it('migrates the old single switch to menu and game sounds', () => {
    storage({ sound: false });
    expect(loadSettings()).toMatchObject({ menuSounds: false, gameSounds: false });
  });

  it('lets saved menu and game choices override the old single switch', () => {
    storage({ sound: false, menuSounds: true });
    expect(loadSettings()).toMatchObject({ menuSounds: true, gameSounds: false });
  });
});

describe('Graphics look', () => {
  it('is the classic look unless the player picked another', () => {
    storage();
    expect(loadSettings().look).toBe('classic');
  });

  it('keeps the forged look after saving and reloading', () => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.look = 'forged';
    saveSettings(settings);
    expect(loadSettings().look).toBe('forged');
  });

  it('keeps the holo look after saving and reloading', () => {
    storage();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.look = 'holo';
    saveSettings(settings);
    expect(loadSettings().look).toBe('holo');
  });

  it('carries the luminous look, taken out, and its old name over to forged', () => {
    storage({ look: 'luminous' });
    expect(loadSettings().look).toBe('forged');
    storage({ look: 'refined' });
    expect(loadSettings().look).toBe('forged');
  });

  it('falls back to the classic look for a value it does not know', () => {
    storage({ look: 'sepia' });
    expect(loadSettings().look).toBe('classic');
  });

  it('keeps the name of an extension\'s look that this build does not have, so a visit without the extension does not wipe the choice', () => {
    storage({ look: 'away-ext:scope' });
    expect(loadSettings().look).toBe('away-ext:scope');
    storage({ look: 'Away Ext:scope' });
    expect(loadSettings().look).toBe('classic');
  });
});

describe('killcam settings', () => {
  it('defaults old and fresh settings to automatic salvos', () => {
    storage();
    expect(loadSettings().killcam).toBe('auto');
    storage({ simultaneousShots: false });
    expect(loadSettings().killcam).toBe('auto');
  });

  it.each(['auto', 'off', 'every', 'round'] as const)('remembers %s after saving and reloading', (killcam) => {
    storage();
    saveSettings({ ...cloneSettings(DEFAULT_SETTINGS), killcam });
    expect(loadSettings().killcam).toBe(killcam);
  });

  it.each([null, 1, true, 'all'])('rejects invalid persisted value %s', (killcam) => {
    storage({ killcam });
    expect(loadSettings().killcam).toBe('auto');
  });
});

describe('the colour-blind setting', () => {
  it('is off until it is switched on, and is kept', () => {
    storage();
    expect(loadSettings().colorblind).toBe(false);
    saveSettings({ ...cloneSettings(DEFAULT_SETTINGS), colorblind: true });
    expect(loadSettings().colorblind).toBe(true);
  });

  it('falls back to off when what is stored is not a switch', () => {
    storage({ colorblind: 'yes' });
    expect(loadSettings().colorblind).toBe(false);
  });
});

