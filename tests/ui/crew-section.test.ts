import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { seatColor, teamColor } from '../../src/data/palette';
import { setLang } from '../../src/platform/i18n';
import { crewSection } from '../../src/ui/screens/crew-section';
import type { App } from '../../src/ui/screens';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const settings = (seats: Seat[], extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, seats, seatTeams: [0, 1, 0, 1, 0, 1], ...extra });
const appWith = (s: Settings, push = vi.fn()): App => ({ settings: s, menu: { push } }) as unknown as App;

describe('the crew section', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(removeFakeDom);

  it('is a panel with the heading, the ships, the line and the slot of its action row', () => {
    const crew = crewSection(appWith(settings(['human', 'medium', 'medium', 'medium', 'off', 'off'])));
    const el = crew.el as unknown as FakeElement;
    expect(el.className).toBe('briefing__crew-section');
    expect(el.all('setup__title')).toHaveLength(1);
    expect(el.all('briefing__crew')).toHaveLength(1);
    expect(el.all('briefing__lineup')).toHaveLength(1);
    expect(el.all('briefing__players')[0].attributes.get('data-section')).toBe('players');
    expect(crew.item).toMatchObject({ kind: 'action', section: 'players' });
  });

  it('shows one ship per seat in the colour of the seat, and says how many are people and how many CPUs', () => {
    const crew = crewSection(appWith(settings(['human', 'medium', 'off', 'medium', 'off', 'off'])));
    crew.update();
    const el = crew.el as unknown as FakeElement;
    const ships = el.all('briefing__ship');
    expect(ships.map((ship) => ship.style.color)).toEqual([seatColor(0), seatColor(1), seatColor(3)]);
    expect(el.all('briefing__lineup')[0].textContent).toBe('1 human · 2 CPUs');
  });

  it('groups the ships under their team when teams are in play, each in a shade of the team colour', () => {
    const crew = crewSection(appWith(settings(['human', 'medium', 'medium', 'medium', 'off', 'off'], { teamMode: 2 })));
    crew.update();
    const el = crew.el as unknown as FakeElement;
    const teams = el.all('briefing__team');
    expect(teams).toHaveLength(2);
    expect(teams.map((team) => team.style['--team-tone'])).toEqual([teamColor(0), teamColor(1)]);
    expect(teams[0].all('briefing__ship').map((ship) => ship.style.color)).toEqual([teamColor(0, 0), teamColor(0, 1)]);
    expect(el.all('briefing__lineup')[0].textContent).toContain('2 teams');
  });

  it('draws the settings as they are now when asked again, with no ship left over', () => {
    const s = settings(['human', 'medium', 'medium', 'off', 'off', 'off']);
    const crew = crewSection(appWith(s));
    const el = crew.el as unknown as FakeElement;
    crew.update();
    expect(el.all('briefing__ship')).toHaveLength(3);
    s.seats[2] = 'off';
    crew.update();
    expect(el.all('briefing__ship')).toHaveLength(2);
    expect(el.all('briefing__lineup')[0].textContent).toBe('1 human · 1 CPU');
  });

  it('opens the players page from its row', () => {
    const push = vi.fn();
    const crew = crewSection(appWith(settings(['human', 'medium', 'off', 'off', 'off', 'off']), push));
    expect(crew.item.kind).toBe('action');
    if (crew.item.kind === 'action') crew.item.run();
    expect(push).toHaveBeenCalledTimes(1);
  });
});
