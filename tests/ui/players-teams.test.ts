import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { setLang } from '../../src/platform/i18n';
import { DEFAULT_SEATS, setSeatLimit } from '../../src/sim/config';
import type { Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { openPlayers } from '../../src/ui/screens/players';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const settings = (seats: Seat[], extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, seats, seatTeams: [0, 0, 0, 0, 0, 0], ...extra });

/** Opens the crew page on `s` and returns the page the menu was given, with the count of `settingsChanged` calls. */
function open(s: Settings, options?: Parameters<typeof openPlayers>[1]): { screen: Screen; changed: ReturnType<typeof vi.fn> } {
  let factory: (() => Screen) | undefined;
  const changed = vi.fn();
  const app = { settings: s, settingsChanged: changed, menu: { push: (f: () => Screen) => (factory = f), rebuild: vi.fn(), refresh: vi.fn(), back: vi.fn() } } as unknown as App;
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
  afterEach(() => {
    removeFakeDom();
    setSeatLimit(DEFAULT_SEATS);
  });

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

  it('treats a list the seat limit allows none of as not given', () => {
    expect(teamChoices(open(settings(FOUR), { teams: [4, 5] }).screen)).toEqual([0, 2, 3]);
  });

  it('offers three teams alone next to free for all and deals a two-team game to three', () => {
    const s = settings(FOUR, { teamMode: 2, seatTeams: [0, 1, 0, 1, 0, 0] });
    const { screen } = open(s, { teams: [3] });
    expect(teamChoices(screen)).toEqual([0, 3]);
    expect(s.teamMode).toBe(3);
  });
});

describe('the crew page with a seat limit above six', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(() => {
    removeFakeDom();
    setSeatLimit(DEFAULT_SEATS);
  });

  it('offers four teams from eight seats and five from ten, two ships a team at the least', () => {
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3]);
    setSeatLimit(7);
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3]);
    setSeatLimit(8);
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3, 4]);
    setSeatLimit(9);
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3, 4]);
    setSeatLimit(10);
    expect(teamChoices(open(settings(FOUR)).screen)).toEqual([0, 2, 3, 4, 5]);
  });

  it('names the counts, limits them with a list, and leaves out one the seats do not hold', () => {
    setSeatLimit(10);
    const mode = open(settings(FOUR)).screen.items.find((item) => item.section === 'mode');
    if (mode?.kind !== 'segmented') throw new Error('the team choice was expected');
    expect(mode.options.map((option) => option.label)).toEqual(['Free for all', '2 teams', '3 teams', '4 teams', '5 teams']);
    expect(teamChoices(open(settings(FOUR), { teams: [2, 5] }).screen)).toEqual([0, 2, 5]);
    setSeatLimit(DEFAULT_SEATS);
    expect(teamChoices(open(settings(FOUR), { teams: [2, 5] }).screen)).toEqual([0, 2]);
    expect(teamChoices(open(settings(FOUR), { teams: [5] }).screen)).toEqual([0, 2, 3]);
  });

  it('deals ten ships into five teams of two, and shows five columns', () => {
    setSeatLimit(10);
    const seats: Seat[] = ['human', ...Array.from({ length: 9 }, () => 'easy' as const)];
    const s = settings(seats, { seatTeams: Array.from({ length: 10 }, () => 0) });
    const { screen } = open(s);
    const mode = screen.items.find((item) => item.section === 'mode');
    if (mode?.kind !== 'segmented') throw new Error('the team choice was expected');
    mode.set(5);
    expect(s.teamMode).toBe(5);
    expect(s.seatTeams).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
    expect((screen.build() as unknown as FakeElement).all('team-column')).toHaveLength(5);
  });

  it('deals a game set to a count the page does not offer to the largest one it does', () => {
    setSeatLimit(10);
    const s = settings(FOUR, { teamMode: 5, seatTeams: [0, 1, 2, 3, 4, 0, 0, 0, 0, 0] });
    open(s, { teams: [2, 3] });
    expect(s.teamMode).toBe(3);
  });
});

describe('the crew page without teams', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(removeFakeDom);

  const TWO_TEAMS = (): Settings => settings(FOUR, { teamMode: 2, seatTeams: [0, 1, 1, 0, 0, 0] });

  it('has no row for free for all or teams, and one roster without team columns', () => {
    const { screen } = open(TWO_TEAMS(), { teams: false });
    expect(screen.items.some((item) => item.section === 'mode')).toBe(false);
    expect(screen.items.some((item) => item.section === 'crew-actions')).toBe(false);
    const page = screen.build() as unknown as FakeElement;
    expect(page.all('crew-config')).toHaveLength(0);
    expect(page.all('team-column')).toHaveLength(0);
    expect(page.all('team-roster')).toHaveLength(1);
    expect(page.all('team-roster__grid')).toHaveLength(1);
  });

  it('keeps teamMode and seatTeams as they are when the page opens, and offers the same page with the mode row otherwise', () => {
    const s = TWO_TEAMS();
    const { changed } = open(s, { teams: false });
    expect(s.teamMode).toBe(2);
    expect(s.seatTeams.slice(0, 4)).toEqual([0, 1, 1, 0]);
    expect(changed).not.toHaveBeenCalled();
    expect(teamChoices(open(TWO_TEAMS()).screen)).toEqual([0, 2, 3]);
  });

  it('leaves teamMode and seatTeams alone when a seat is changed, added or removed and the page is left', () => {
    const s = TWO_TEAMS();
    const before = { teamMode: s.teamMode, seatTeams: [...s.seatTeams] };
    const { screen, changed } = open(s, { teams: false });
    screen.build();
    const seat = (i: number) => screen.items.find((item) => item.section === `seat-${i}`);
    const first = seat(1);
    if (first?.kind !== 'seat') throw new Error('a seat was expected');
    first.set('hard');
    expect(s.seats[1]).toBe('hard');
    const free = seat(4);
    if (free?.kind !== 'action' || !free.choices) throw new Error('an empty slot was expected');
    free.choices[1].run();
    expect(s.seats[4]).toBe('medium');
    if (first.remove?.run) first.remove.run();
    expect(s.seats[1]).toBe('off');
    const done = screen.items.find((item) => item.section === 'actions');
    expect(done?.kind).toBe('action');
    expect(changed).toHaveBeenCalled();
    expect({ teamMode: s.teamMode, seatTeams: s.seatTeams }).toEqual(before);
  });

  it('draws the crew as free for all in every roster card, whatever teamMode holds', () => {
    const s = TWO_TEAMS();
    const { screen } = open(s, { teams: false });
    const page = screen.build() as unknown as FakeElement;
    expect(page.all('team-roster')[0].className).not.toContain('has-teams');
  });

  it('does not change what the page is for the next call without the option', () => {
    open(TWO_TEAMS(), { teams: false });
    const { screen } = open(TWO_TEAMS());
    expect(teamChoices(screen)).toEqual([0, 2, 3]);
  });
});
