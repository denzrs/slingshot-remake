import { describe, expect, it } from 'vitest';
import { createMatch, ClassicMatch, type RoundSummary } from '../../src/game';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { Hud } from '../../src/render/hud';
import { setLang, t } from '../../src/platform/i18n';

const seats: Seat[] = ['human', 'easy', 'easy', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats, menuBackground: false };
const view = { cssWidth: 1280, cssHeight: 800, scale: 1, offsetX: 0, offsetY: 0, dpr: 1 };

/** What the banner writes for a summary: every text it fills, in order. */
function bannerTexts(match: ClassicMatch, summary: RoundSummary): string[] {
  const texts: string[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_, prop) => {
      if (prop === 'measureText') return (text: string) => ({ width: (text?.length ?? 1) * 8 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      if (prop === 'fillText') return (text: string) => texts.push(text);
      return () => {};
    },
    set: () => true,
  });
  Object.defineProperty(match, 'summary', { get: () => summary });
  Object.defineProperty(match, 'phaseTime', { get: () => 5 });
  const hud = new Hud(ctx);
  // The frame's own setup, then the banner (what `draw` does at the end of a round).
  (hud as unknown as { k: number; field: object }).k = 1;
  (hud as unknown as { field: object }).field = { x: 0, y: 0, w: view.cssWidth, h: view.cssHeight };
  (hud as unknown as { drawBanner(m: ClassicMatch, duel: boolean): void }).drawBanner(match, false);
  return texts;
}

const nobody: RoundSummary = { title: 'noneLeft', survivor: null, team: null, bonus: 0, lastKill: null };
const make = (Match: new (...args: ConstructorParameters<typeof ClassicMatch>) => ClassicMatch): ClassicMatch => {
  const match = new Match(settings, { seats, seed: 4 });
  match.newMatch();
  return match;
};

describe('the text of the round banner', () => {
  it('is the game\'s own when the match says nothing: the title, who won (or that nobody did) and the last kill', () => {
    setLang('en');
    const match = createMatch('classic', settings, { seats, seed: 4 }) as ClassicMatch;
    expect(match.roundText(nobody)).toEqual({});
    expect(bannerTexts(match, nobody)).toEqual([t('title.noneLeft'), t('hud.noSurvivor'), '']);
  });

  it('can be replaced part by part by a match with other rules, and the rest stays the game\'s', () => {
    setLang('en');
    class Elimination extends ClassicMatch {
      roundText(summary: RoundSummary) {
        return summary.survivor === null ? { line: 'The sky is clear: every ship is gone.' } : {};
      }
    }
    const texts = bannerTexts(make(Elimination), nobody);
    expect(texts).toEqual([t('title.noneLeft'), 'The sky is clear: every ship is gone.', '']);
  });

  it('can replace the title and the small line as well', () => {
    setLang('en');
    class Own extends ClassicMatch {
      roundText() {
        return { title: 'Stalemate', line: 'Nobody scores.', detail: 'Next round in a moment' };
      }
    }
    expect(bannerTexts(make(Own), nobody)).toEqual(['Stalemate', 'Nobody scores.', 'Next round in a moment']);
  });
});
