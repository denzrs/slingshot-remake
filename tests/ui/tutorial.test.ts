import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANOMALIES } from '../../src/sim/config';
import { getLang, setLang, t } from '../../src/platform/i18n';
import { mountTutorialPreview } from '../../src/ui/screens/tutorial-preview';
import { TUTORIAL } from '../../src/ui/screens/tutorial';

describe('flight training tutorial', () => {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    quadraticCurveTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 40 })),
    setLineDash: vi.fn(),
    createImageData: vi.fn((w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })),
    putImageData: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    clearRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    createPattern: vi.fn(() => ({})),
  } as unknown as CanvasRenderingContext2D;

  beforeEach(() => {
    globalThis.document = {
      createElement: vi.fn(() => ({
        getContext: vi.fn(() => ctx),
        width: 0,
        height: 0,
        className: '',
        setAttribute: vi.fn(),
        append: vi.fn(),
        children: [],
      })),
    } as unknown as Document;
  });

  it('has German and English translations for anomalies tutorial and preview legends', () => {
    const originalLang = getLang();
    for (const lang of ['de', 'en'] as const) {
      setLang(lang);
      expect(t('tutorial.anomalies.title')).toBeTruthy();
      expect(t('tutorial.anomalies.1')).toBeTruthy();
      expect(t('tutorial.anomalies.choose')).toBeTruthy();
      expect(t('tutorial.preview.unarmed')).toBeTruthy();
      expect(t('tutorial.preview.armedShot')).toBeTruthy();
      expect(t('tutorial.preview.normalShot')).toBeTruthy();
      expect(t('tutorial.preview.bouncedShot')).toBeTruthy();
      expect(t('tutorial.preview.shot1')).toBeTruthy();
      expect(t('tutorial.preview.shot2')).toBeTruthy();
      expect(t('tutorial.preview.fused')).toBeTruthy();

      for (const anomaly of ANOMALIES) {
        expect(t(`anomaly.${anomaly}`)).toBeTruthy();
        expect(t(`anomaly.${anomaly}.hint`)).toBeTruthy();
      }
    }
    setLang(originalLang);
  });

  it('builds miniature preview scenes for every anomaly without errors', () => {
    // Dark Matter traces the edge of its dark as paths.
    globalThis.Path2D ??= class { moveTo(): void {} lineTo(): void {} rect(): void {} arc(): void {} } as unknown as typeof Path2D;
    // Mock minimal canvas and 2D context
    const canvas = {
      getContext: vi.fn(() => ctx),
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 360 })),
      width: 640,
      height: 360,
    } as unknown as HTMLCanvasElement;

    // Polyfill ResizeObserver & matchMedia if needed in node
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalMatchMedia = globalThis.matchMedia;
    const originalRAF = globalThis.requestAnimationFrame;
    const originalCAF = globalThis.cancelAnimationFrame;

    class MockResizeObserver {
      observe = vi.fn();
      disconnect = vi.fn();
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    globalThis.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof matchMedia;
    globalThis.requestAnimationFrame = vi.fn(() => 1);
    globalThis.cancelAnimationFrame = vi.fn();

    try {
      for (const anomaly of ANOMALIES) {
        const onProgress = vi.fn();
        const controller = mountTutorialPreview(canvas, 'anomalies', onProgress, undefined, undefined, anomaly);

        expect(controller).toBeDefined();
        controller.seek(0.5);
        expect(onProgress).toHaveBeenCalledWith(0.5);

        controller.replay();
        controller.dispose();
      }
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
      globalThis.matchMedia = originalMatchMedia;
      globalThis.requestAnimationFrame = originalRAF;
      globalThis.cancelAnimationFrame = originalCAF;
    }
  });

  it('removes Eine Runde Spielen and adds Anomalies as the last lesson', () => {
    const lessons = TUTORIAL.map((lesson) => lesson(false, false));
    const titles = lessons.map((l) => l.title);

    // Verify "Eine Runde spielen" / "Play a round" is not present
    expect(titles).not.toContain('Eine Runde spielen');
    expect(titles).not.toContain('Play a round');
    expect(titles).not.toContain(t('tutorial.round.title'));

    // Verify Anomalies is the last lesson
    const lastLesson = lessons[lessons.length - 1];
    expect(lastLesson.title).toBe(t('tutorial.anomalies.title'));
    expect(lastLesson.demo).toBe('anomalies');
    expect(lastLesson.anomalies).toEqual(ANOMALIES);
  });

  it('hangs the keys and tips under the aiming page and gives betting its own lesson before the anomalies', () => {
    const titles = TUTORIAL.map((lesson) => lesson(false, false).title);
    expect(titles).not.toContain(t('tutorial.keys.title'));
    expect(titles[1]).toBe(t('tutorial.aim.title'));
    expect(titles[titles.length - 2]).toBe(t('tutorial.bets.title'));
    expect(titles[titles.length - 1]).toBe(t('tutorial.anomalies.title'));
  });

  it('has German and English translations for the betting lesson', () => {
    const originalLang = getLang();
    for (const lang of ['de', 'en'] as const) {
      setLang(lang);
      for (const key of [
        'tutorial.bets.title', 'tutorial.bets.1', 'tutorial.bets.term.stake', 'tutorial.bets.stake',
        'tutorial.bets.term.pays', 'tutorial.bets.pays', 'tutorial.bets.term.lost', 'tutorial.bets.lost',
        'tutorial.bets.term.once', 'tutorial.bets.once', 'tutorial.bets.example', 'tutorial.bets.fans.title',
        'tutorial.bets.fans.1', 'tutorial.bets.fans.2', 'tutorial.bets.stands.title', 'tutorial.bets.stands.1',
        'tutorial.bets.tip',
      ] as const) {
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
    }
    setLang(originalLang);
  });

  it('folds Sonnensystem and Ereignishorizont into the Modi page next to Klassisch', () => {
    const lessons = TUTORIAL.map((lesson) => lesson(false, false));
    const titles = lessons.map((lesson) => lesson.title);
    expect(titles).toHaveLength(11);
    const index = titles.indexOf(t('tutorial.modes.title'));
    expect(titles[index - 1]).toBe(t('tutorial.marks.title'));
    expect(lessons[index].modes).toEqual(['classic', 'solar', 'horizon']);
    // The page has no scene of its own: each mode brings its own.
    expect(lessons[index].demo).toBeNull();
    for (const name of [t('mode.classic'), t('mode.solar'), t('mode.horizon')]) expect(titles).not.toContain(name);
  });

  it('has German and English translations for the Modi page', () => {
    const originalLang = getLang();
    for (const lang of ['de', 'en'] as const) {
      setLang(lang);
      for (const key of [
        'tutorial.modes.title', 'tutorial.modes.1', 'tutorial.modes.choose',
        'tutorial.modes.classic.1', 'tutorial.solar.1', 'tutorial.horizon.1', 'tutorial.horizon.4',
        'mode.classic', 'mode.solar', 'mode.horizon',
      ] as const) {
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
    }
    setLang(originalLang);
  });

  it('explains the controller on the aiming page only while one is connected', () => {
    const aim = TUTORIAL[1];
    expect(aim(false, false).body).toHaveLength(aim(false, false, false).body.length);
    for (const touch of [false, true]) {
      const without = aim(touch, false, false).body.length;
      const withPad = aim(touch, false, true).body;
      // The intro and the table of buttons come on top, and nothing else on the page changes.
      expect(withPad.length).toBe(without + 2);
    }
    for (const [i, lesson] of TUTORIAL.entries()) {
      if (i !== 1) expect(lesson(false, false, true).body.length).toBe(lesson(false, false, false).body.length);
    }
  });
});
