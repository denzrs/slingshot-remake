import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { ExtensionHost } from '../../src/extensions/host';
import { defineExtension, openPlayers, setSeatLimit, type App, type MenuItem, type PlayersOptions, type Screen } from '../../src/extensions/api';
import { setLang } from '../../src/platform/i18n';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const SEATS: Seat[] = ['human', 'easy', 'easy', 'easy', 'off', 'off'];

/** A neutral extension with two setup pages: one for a match without teams, one for a team game. */
const myExt = (teams: PlayersOptions['teams']) => {
  let app: App | undefined;
  const ext = defineExtension({
    id: 'my-ext',
    title: { de: 'Mein Modul', en: 'My extension' },
    description: { de: 'Eine Seite mit eigener Teamwahl.', en: 'A page with a team choice of its own.' },
    page: {
      hint: { de: 'Die Mannschaft wählen', en: 'Pick the crew' },
      open: (a): Screen => {
        app = a;
        return { build: () => document.createElement('div'), items: [{ kind: 'action', label: 'Crew', run: () => openPlayers(a, teams === undefined ? undefined : { teams }) }] };
      },
    },
  });
  return { ext, app: () => app };
};

/** The app as far as the players page reaches it, with the screen it pushed. */
function fakeApp(s: Settings) {
  const pushed: (() => Screen)[] = [];
  const app = { settings: s, settingsChanged: vi.fn(), menu: { push: (f: () => Screen) => pushed.push(f), back: vi.fn(), rebuild: vi.fn(), refresh: vi.fn() } } as unknown as App;
  return { app, pushed };
}

function playersPageOf(teams: PlayersOptions['teams'], s: Settings): Screen {
  const { app, pushed } = fakeApp(s);
  const { ext } = myExt(teams);
  const entry = new ExtensionHost({ app, extensions: [ext] }).entries()[0];
  const open = entry.item({ app } as never) as Extract<MenuItem, { kind: 'action' }>;
  open.run();
  // The entry pushed the extension's page; its row opens the players page.
  const row = pushed.at(-1)!().items[0];
  if (row.kind !== 'action') throw new Error('an action was expected');
  row.run();
  return pushed.at(-1)!();
}

const counts = (screen: Screen): number[] => {
  const mode = screen.items.find((item) => item.section === 'mode');
  if (mode?.kind !== 'segmented') throw new Error('the team choice was expected');
  return mode.options.map((option) => option.value as number);
};

describe('the players page, opened by an extension', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(() => {
    removeFakeDom();
    setSeatLimit(6);
  });

  const settings = (extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, seats: [...SEATS], seatTeams: [0, 1, 1, 0, 0, 0], ...extra });

  it('with { teams: false } on a game set to two teams shows no mode row and one roster, and leaves the team setup alone', () => {
    const s = settings({ teamMode: 2 });
    const screen = playersPageOf(false, s);
    expect(screen.items.some((item) => item.section === 'mode')).toBe(false);
    const page = screen.build() as unknown as FakeElement;
    expect(page.all('team-roster')).toHaveLength(1);
    expect(page.all('team-column')).toHaveLength(0);
    const seat = screen.items.find((item) => item.section === 'seat-1');
    if (seat?.kind !== 'seat') throw new Error('a seat was expected');
    seat.set('hard');
    // Leaving the page: its Done row.
    const done = screen.items.find((item) => item.section === 'actions');
    if (done?.kind !== 'action') throw new Error('the Done row was expected');
    done.run();
    expect(s.seats[1]).toBe('hard');
    expect(s.teamMode).toBe(2);
    expect(s.seatTeams).toEqual([0, 1, 1, 0, 0, 0]);
  });

  it('offers 2 and 3 teams with six seats, and 2, 3, 4 and 5 with ten', () => {
    expect(counts(playersPageOf(undefined, settings()))).toEqual([0, 2, 3]);
    setSeatLimit(10);
    expect(counts(playersPageOf(undefined, settings()))).toEqual([0, 2, 3, 4, 5]);
  });

  it('leaves out a count the seat limit does not allow: { teams: [2, 5] } offers 2 with six seats and 2 and 5 with ten', () => {
    expect(counts(playersPageOf([2, 5], settings()))).toEqual([0, 2]);
    setSeatLimit(10);
    expect(counts(playersPageOf([2, 5], settings()))).toEqual([0, 2, 5]);
  });
});
