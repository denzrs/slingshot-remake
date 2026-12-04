import { afterEach, describe, expect, it } from 'vitest';
import type { Screen } from '../../src/ui/menu/menu';
import { resetTitleScreen, setTitleScreen, titleScreen, type App } from '../../src/ui/screens';

const app = {} as App;
const custom: Screen = { build: () => document.createElement('div'), items: [] };

describe('the title screen of a build', () => {
  afterEach(resetTitleScreen);

  it('is the one the build sets, and reaches the game through the App it is given', () => {
    let given: App | null = null;
    setTitleScreen((a) => {
      given = a;
      return custom;
    });
    expect(titleScreen(app)).toBe(custom);
    expect(given).toBe(app);
  });

  it('is the game\'s own again after a reset', () => {
    let calls = 0;
    setTitleScreen(() => {
      calls++;
      return custom;
    });
    resetTitleScreen();
    // The game's own screen needs a page to build in; this test has none, so all it checks is that the build's is not asked.
    try {
      titleScreen(app);
    } catch {
      // expected without a document
    }
    expect(calls).toBe(0);
  });
});
