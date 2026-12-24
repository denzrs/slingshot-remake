import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setResultAvatars } from '../../src/extensions/api';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import type { App } from '../../src/ui/screens';
import { gameOverScreen } from '../../src/ui/screens/game-over';
import { FakeElement } from '../fake-dom';

// The pager and the reel measure a real page.
vi.mock('../../src/ui/screens/mode-pager', async (original) => ({
  ...(await original<typeof import('../../src/ui/screens/mode-pager')>()),
  positionModeCarousel: () => () => {},
  enablePagerNavigation: () => () => {},
}));

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];

/** The standings' rows, with an avatar for the first player only. */
function rows(): FakeElement[] {
  const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, menuBackground: false }, { seats, seed: 3 });
  match.newMatch();
  match.players[0].avatar = 'rocket';
  const app = { online: false, tournamentMatch: false, settings: DEFAULT_SETTINGS } as unknown as App;
  const page = gameOverScreen(app, match).build() as unknown as FakeElement;
  const list = page.all('ranking')[0];
  return list.children as FakeElement[];
}

const icons = (row: FakeElement) => row.all('player-icon').length;

describe('avatars on the results page', () => {
  beforeEach(() => {
    const element = (tag: string) => new FakeElement(tag);
    vi.stubGlobal('document', { createElement: element, createElementNS: (_ns: string, tag: string) => element(tag) });
  });
  afterEach(() => {
    setResultAvatars(false);
    vi.unstubAllGlobals();
  });

  it('are left out unless the build asks for them', () => {
    expect(rows().map(icons)).toEqual([0, 0]);
    expect(rows().some((row) => row.classList.contains('has-avatar'))).toBe(false);
  });

  it('stand before the name of a player who has one, and nowhere else', () => {
    setResultAvatars(true);
    const all = rows();
    expect(all.map(icons).sort()).toEqual([0, 1]);
    const row = all.find((r) => icons(r) === 1)!;
    expect(row.classList.contains('has-avatar')).toBe(true);
    const name = row.all('ranking__name')[0];
    expect((name.children[0] as FakeElement).className).toBe('player-icon');
  });
});
