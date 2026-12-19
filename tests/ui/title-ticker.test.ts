import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { setLang } from '../../src/platform/i18n';
import type { App } from '../../src/ui/screens';
import { resetTickerPlace, setTickerPlace, tickerPlace, titleTicker } from '../../src/ui/screens/title-ticker';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const app = { settings: { ...DEFAULT_SETTINGS } } as unknown as App;

describe('titleTicker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeDom();
    setLang('en');
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
  });
  afterEach(() => {
    vi.useRealTimers();
    removeFakeDom();
  });

  it('builds the ticker of the title screen, named as a part', () => {
    const { el, dispose } = titleTicker(app);
    expect((el as unknown as FakeElement).attributes.get('data-part')).toBe('ticker');
    expect(el.className).toContain('stats-ticker');
    dispose();
  });

  it('turns its line on a timer, and stops the timer when it is disposed', () => {
    const ticker = titleTicker(app);
    // Without a relay it is tips alone, which rotate: one timer runs.
    expect(vi.getTimerCount()).toBe(1);
    ticker.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can be disposed twice, and builds nothing running after it was disposed in the same tick', () => {
    const ticker = titleTicker(app);
    ticker.dispose();
    expect(() => ticker.dispose()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('setTickerPlace', () => {
  afterEach(resetTickerPlace);

  it('starts under the wordmark\'s line, takes the four places, and resets', () => {
    expect(tickerPlace()).toBe('header');
    for (const place of ['brand', 'foot', 'none', 'header'] as const) {
      setTickerPlace(place);
      expect(tickerPlace()).toBe(place);
    }
    setTickerPlace('foot');
    resetTickerPlace();
    expect(tickerPlace()).toBe('header');
  });
});
