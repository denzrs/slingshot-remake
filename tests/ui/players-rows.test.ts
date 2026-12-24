import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeSeats, DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { setLang } from '../../src/platform/i18n';
import { DEFAULT_SEATS, setSeatLimit } from '../../src/sim/config';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { openPlayers, setPlayersRows, type PlayersOptions } from '../../src/ui/screens/players';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const settings = (seats: Seat[]): Settings => ({ ...DEFAULT_SETTINGS, seats: [...seats], seatTeams: seats.map(() => 0), teamMode: 0 });
const FOUR: Seat[] = ['human', 'medium', 'medium', 'medium', 'off', 'off', 'off', 'off', 'off', 'off'];

/** Opens the page with a menu that builds it anew on `rebuild`, as the real one does. */
function open(s: Settings, options?: PlayersOptions) {
  let factory!: () => Screen;
  let screen!: Screen;
  const build = (): FakeElement => {
    screen = factory();
    const el = screen.build() as unknown as FakeElement;
    screen.update?.();
    return el;
  };
  let el!: FakeElement;
  const rebuild = vi.fn((_focus?: number) => void (el = build()));
  const app = { settings: s, settingsChanged: vi.fn(), menu: { push: (f: () => Screen) => (factory = f), rebuild, refresh: vi.fn(), back: vi.fn() } } as unknown as App;
  openPlayers(app, options);
  el = build();
  return { app, rebuild, page: () => screen, text: () => el.textContent };
}

const labels = (screen: Screen): string[] => screen.items.filter((item) => item.section === 'crew-rows').map((item) => (item as { label: string }).label);
const row = (label: string): MenuItem => ({ kind: 'action', label, run: () => {} });

describe('rows beside the ship count on the players page', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
    setSeatLimit(10);
  });
  afterEach(() => {
    setPlayersRows(null);
    removeFakeDom();
    setSeatLimit(DEFAULT_SEATS);
  });

  it('leaves the page as it was without rows', () => {
    const sections = open(settings(FOUR)).page().items.map((item) => item.section);
    expect(sections).toEqual(['mode', ...Array.from({ length: 10 }, (_, i) => `seat-${i}`), 'actions']);
  });

  it('shows the rows of the call, or of the build when the call gave none', () => {
    setPlayersRows(() => [row('build')]);
    expect(labels(open(settings(FOUR)).page())).toEqual(['build']);
    expect(labels(open(settings(FOUR), { teams: [2] }).page())).toEqual(['build']);
    expect(labels(open(settings(FOUR), { rows: () => [{ ...row('call'), section: 'mode' }] }).page())).toEqual(['call']);
    expect(labels(open(settings(FOUR), { rows: () => [] }).page())).toEqual([]);
    setPlayersRows(null);
    expect(labels(open(settings(FOUR)).page())).toEqual([]);
  });

  it('shows the crew a row seated', () => {
    const page = open(settings(FOUR), {
      rows: (app) => [{
        kind: 'choice', label: 'Size', options: [{ value: 5, label: '5v5' }], get: () => 5,
        set: () => {
          app.settings.seats = Array.from({ length: 10 }, () => 'medium' as Seat);
          app.menu.rebuild();
        },
      }],
    });
    expect(page.text()).toContain('4/10');
    const size = page.page().items.find((item) => item.section === 'crew-rows');
    if (size?.kind !== 'choice') throw new Error('the row was expected');
    size.set(5);
    expect(page.text()).toContain('10/10');
    expect(page.page().items.filter((item) => item.kind === 'seat')).toHaveLength(10);
  });

  it('still focuses the ship that is added or removed by hand', () => {
    // The rows count with the crew: one of them until there is a fifth ship, two from then on.
    const page = open(settings(FOUR), { rows: (app) => (activeSeats(app.settings).length > 4 ? [row('a'), row('b')] : [row('a')]) });
    const seat = (i: number) => page.page().items.find((item) => item.section === `seat-${i}`)!;
    const add = seat(4);
    if (add.kind !== 'action') throw new Error('an empty slot was expected');
    add.run();
    // The team choice, two rows, then the ships.
    expect(page.rebuild).toHaveBeenLastCalledWith(3 + 4);
    const added = seat(4);
    if (added.kind !== 'seat') throw new Error('a ship was expected');
    added.remove!.run();
    expect(page.rebuild).toHaveBeenLastCalledWith(2 + 4);
  });

  it('opens without the rows of a function that throws, and names it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    function brokenRows(): MenuItem[] {
      throw new Error('broken');
    }
    setPlayersRows(brokenRows);
    const page = open(settings(FOUR));
    open(settings(FOUR));
    expect(labels(page.page())).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain('brokenRows');
    error.mockRestore();
  });
});
