import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import matchSetup, { PlanetPullMatch, PULLS, makeMatch } from '../../src/extensions/bundled/match-setup';
import { ExtensionHost } from '../../src/extensions/host';
import { setLang } from '../../src/platform/i18n';
import type { MenuItem, Screen } from '../../src/ui/menu/menu';
import type { App, StartMatchOptions } from '../../src/ui/screens';
import type { LauncherContext } from '../../src/ui/screens/launcher-entries';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const settings: Settings = { ...DEFAULT_SETTINGS, seats, maxPlanets: 5 };

/** The app as far as a page reaches it: the menu's stack, the settings, and the match it started. */
function fakeApp() {
  const pushed: (() => Screen)[] = [];
  const started: ((settings: Settings) => unknown)[] = [];
  const startOptions: StartMatchOptions[] = [];
  let back = 0;
  const app = {
    settings,
    menu: { push: (screen: () => Screen) => pushed.push(screen), back: () => back++ },
    startMatch: (make: (settings: Settings) => unknown, options?: StartMatchOptions) => (started.push(make), startOptions.push(options ?? {})),
  } as unknown as App;
  return { app, pushed, started, startOptions, backs: () => back };
}

const action = (item: MenuItem): Extract<MenuItem, { kind: 'action' }> => {
  if (item.kind !== 'action') throw new Error('an action was expected');
  return item;
};

describe('the page that sets up a match of its own', () => {
  beforeEach(() => {
    installFakeDom();
    setLang('en');
  });
  afterEach(() => {
    removeFakeDom();
    vi.restoreAllMocks();
  });

  it('stands in the rail, and the rail opens its page', () => {
    const { app, pushed } = fakeApp();
    const entries = new ExtensionHost({ app, extensions: [matchSetup] }).entries();
    expect(entries.map((entry) => [entry.id, entry.slot])).toEqual([['match-setup', 'navigation']]);
    action(entries[0].item({ app } as LauncherContext)).run();
    expect(pushed).toHaveLength(1);
    expect(pushed[0]().items.length).toBeGreaterThan(0);
  });

  it('builds a page with the rule, the crew panel and the way back and forward', () => {
    const { app } = fakeApp();
    const screen = matchSetup.page!.open(app);
    expect(screen.items.map((item) => `${item.kind}:${item.section}`)).toEqual(['segmented:rules', 'action:players', 'action:actions', 'action:actions']);
    const page = screen.build() as unknown as FakeElement;
    expect(page.all('briefing__crew-section')).toHaveLength(1);
    expect(page.all('menu-group')).toHaveLength(1);
    expect(() => screen.update?.()).not.toThrow();
    expect(page.all('briefing__ship')).toHaveLength(2);
  });

  it('goes back from its Back row', () => {
    const { app, backs } = fakeApp();
    action(matchSetup.page!.open(app).items[2]).run();
    expect(backs()).toBe(1);
  });

  it('starts the match with the rule that was picked, through app.startMatch', () => {
    const { app, started } = fakeApp();
    const screen = matchSetup.page!.open(app);
    const rule = screen.items[0];
    if (rule.kind !== 'segmented') throw new Error('a choice was expected');
    expect(rule.options.map((option) => option.value)).toEqual([...PULLS]);
    rule.set(2);
    action(screen.items[3]).run();
    expect(started).toHaveLength(1);
    const match = started[0](settings) as PlanetPullMatch;
    expect(match).toBeInstanceOf(PlanetPullMatch);
    expect(match.mode).toBe('classic');
    // It is asked again for a new game, and starts a fresh match each time.
    expect(started[0](settings)).not.toBe(match);
  });

  it('names the match it starts, so the pause page does not call it Classic', () => {
    const { app, startOptions } = fakeApp();
    action(matchSetup.page!.open(app).items[3]).run();
    expect(startOptions[0].title).toEqual(matchSetup.title);
  });

  it('plays Classic on a field whose planets pull as many times as hard as the rule says', () => {
    const plain = createMatch('classic', settings, { seats, seed: 11 });
    for (const pull of PULLS) {
      const match = makeMatch(pull, 11)(settings);
      expect(match.world.planets.length).toBe(plain.world.planets.length);
      expect(match.world.planets.length).toBeGreaterThan(0);
      match.world.planets.forEach((planet, i) => expect(planet.mass).toBeCloseTo(plain.world.planets[i].mass * pull));
    }
  });
});
