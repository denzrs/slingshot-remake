import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { createMatch, type Match, type Mode } from '../../src/game';
import { setLang, t } from '../../src/platform/i18n';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App, StartMatchOptions } from '../../src/ui/screens';
import { pauseScreen } from '../../src/ui/screens/pause';

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const settings: Settings = { ...DEFAULT_SETTINGS, seats, maxPlanets: 5 };

/** The app as far as the pause page reads it: the mode on screen, whether it is online, the options of a match a page started, and the menu. */
function fakeApp(mode: Mode, extra: { ownMatch?: StartMatchOptions | null; online?: boolean } = {}) {
  const push = vi.fn();
  const app = {
    mode, mayhem: false, online: extra.online ?? false, replaying: false, training: false, tournamentMatch: false, skipOffer: null,
    ownMatch: extra.ownMatch ?? null,
    settings, settingsChanged: vi.fn(), menu: { push },
  } as unknown as App;
  return { app, push };
}

const newGameRows = (app: App, match: Match): Extract<MenuItem, { kind: 'action' }>[] =>
  pauseScreen(app, match).items.filter((item): item is Extract<MenuItem, { kind: 'action' }> => item.kind === 'action' && item.label === t('pause.newGame'));

describe('"Neues Spiel" in the pause menu', () => {
  beforeEach(() => setLang('en'));

  it.each<'classic' | 'solar' | 'horizon'>(['classic', 'solar', 'horizon'])('opens the setup of the mode for a match the game started itself (%s)', (mode) => {
    const { app, push } = fakeApp(mode);
    const rows = newGameRows(app, createMatch(mode, settings));
    expect(rows).toHaveLength(1);
    rows[0].run();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('is not offered for a match a page started without saying what a new game is', () => {
    const { app } = fakeApp('classic', { ownMatch: {} });
    expect(newGameRows(app, createMatch('classic', settings))).toHaveLength(0);
    const solar = fakeApp('solar', { ownMatch: {} });
    expect(newGameRows(solar.app, createMatch('solar', settings))).toHaveLength(0);
  });

  it('runs what the page asked for, and not the setup of the mode', () => {
    const newGame = vi.fn();
    const { app, push } = fakeApp('classic', { ownMatch: { newGame } });
    const rows = newGameRows(app, createMatch('classic', settings));
    expect(rows).toHaveLength(1);
    rows[0].run();
    expect(newGame).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it('is not offered online, whatever the match is', () => {
    expect(newGameRows(fakeApp('classic', { online: true }).app, createMatch('classic', settings))).toHaveLength(0);
    expect(newGameRows(fakeApp('classic', { online: true, ownMatch: { newGame: vi.fn() } }).app, createMatch('classic', settings))).toHaveLength(0);
  });
});
