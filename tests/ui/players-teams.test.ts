import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { setLang } from '../../src/platform/i18n';
import type { Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { openPlayers } from '../../src/ui/screens/players';
import { installFakeDom, removeFakeDom } from '../fake-dom';

const settings = (seats: Seat[], extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, seats, seatTeams: [0, 0, 0, 0, 0, 0], ...extra });

/** Opens the crew page on `s` and returns the page the menu was given, with the count of `settingsChanged` calls. */
function open(s: Settings, options?: Parameters<typeof openPlayers>[1]): { screen: Screen; changed: ReturnType<typeof vi.fn> } {
  let factory: (() => Screen) | undefined;
  const changed = vi.fn();
  const app = { settings: s, settingsChanged: changed, menu: { push: (f: () => Screen) => (factory = f) } } as unknown as App;
  openPlayers(app, options);
  if (!factory) throw new Error('no page was pushed');
  return { screen: factory(), changed };
}

const teamChoices = (screen: Screen): number[] => {
  const mode = screen.items.find((item) => item.section === 'mode');
  if (mode?.kind !== 'segmented') throw new Error('the team choice was expected');
  return mode.options.map((option) => option.value as number);
};

const FOUR: Seat[] = ['human', 'medium', 'medium', 'medium', 'off', 'off'];

describe('the crew page with a limit on the team counts', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(removeFakeDom);

  it('offers free for all and both team counts when it is opened without options', () => {
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3]);
  });

  it('offers only free for all and two teams with { teams: [2] }', () => {
    const { screen } = open(settings(FOUR), { teams: [2] });
    expect(teamChoices(screen)).toEqual([0, 2]);
    const mode = screen.items.find((item) => item.section === 'mode');
    if (mode?.kind !== 'segmented') throw new Error('the team choice was expected');
    expect(mode.options.map((option) => option.label)).toEqual(['Free for all', '2 teams']);
  });

  it('deals a game set to three teams to two when the page opens', () => {
    const s = settings(FOUR, { teamMode: 3, seatTeams: [0, 1, 2, 0, 0, 0] });
    const { screen, changed } = open(s, { teams: [2] });
    expect(s.teamMode).toBe(2);
    expect(s.seatTeams.slice(0, 4)).toEqual([0, 1, 0, 1]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(teamChoices(screen)).toEqual([0, 2]);
  });

  it('leaves a count that is offered, and free for all, as they are', () => {
    const two = settings(FOUR, { teamMode: 2, seatTeams: [0, 0, 1, 1, 0, 0] });
    const { changed } = open(two, { teams: [2] });
    expect(two.teamMode).toBe(2);
    expect(two.seatTeams.slice(0, 4)).toEqual([0, 0, 1, 1]);
    const ffa = settings(FOUR);
    open(ffa, { teams: [2] });
    expect(ffa.teamMode).toBe(0);
    expect(changed).not.toHaveBeenCalled();
  });

  it('treats an empty list, or one with no 2 or 3 in it, as not given', () => {
    expect(teamChoices(open(settings(FOUR), { teams: [] }).screen)).toEqual([0, 2, 3]);
    expect(teamChoices(open(settings(FOUR), { teams: [5, 0] as never }).screen)).toEqual([0, 2, 3]);
    expect(teamChoices(open(settings(FOUR), {}).screen)).toEqual([0, 2, 3]);
  });

  it('keeps the limit to the page it was asked for', () => {
    open(settings(FOUR), { teams: [2] });
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3]);
  });

  it('offers three teams alone next to free for all and deals a two-team game to three', () => {
    const s = settings(FOUR, { teamMode: 2, seatTeams: [0, 1, 0, 1, 0, 0] });
    const { screen } = open(s, { teams: [3] });
    expect(teamChoices(screen)).toEqual([0, 3]);
    expect(s.teamMode).toBe(3);
  });
});
