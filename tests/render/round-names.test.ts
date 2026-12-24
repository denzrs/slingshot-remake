import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChallengeMatch, createChallenge, type RoundNames } from '../../src/game';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { setLang, t, tn } from '../../src/platform/i18n';
import { Hud } from '../../src/render/hud';
import { dailyChallenge } from '../../src/sim/challenge';
import type { App } from '../../src/ui/screens';
import { pauseScreen } from '../../src/ui/screens/pause';
import { runResultScreen } from '../../src/ui/screens/run-result';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

// The legend of the card symbols draws on canvases, which the page's tree does not need here.
vi.mock('../../src/ui/screens/mark-help', () => ({ marksLegend: () => null }));

const settings = { ...DEFAULT_SETTINGS, menuBackground: false };

const WAVES: RoundNames = {
  label: (n) => `Wave ${n}`,
  cleared: 'WAVE CLEARED',
  bonus: (n) => `wave bonus +${n}`,
  next: 'Next wave',
  count: (n) => `Waves cleared: ${n}`,
};

/** A run that has just cleared its first round, with the names it gives (none: the daily as it is). */
function run(names?: RoundNames): ChallengeMatch {
  const challenge = dailyChallenge('2026-11-08');
  class Named extends ChallengeMatch {
    roundNames(): RoundNames {
      return names!;
    }
  }
  const match = names ? new Named(settings, challenge) : createChallenge(settings, challenge);
  match.newMatch();
  match.results.push({ index: 0, targets: 1, budget: 4, cleared: true, shots: [], points: 500, bonus: 200 });
  Object.defineProperty(match, 'summary', { get: () => ({ title: 'cleared', survivor: null, team: null, bonus: 200, lastKill: null }) });
  Object.defineProperty(match, 'phaseTime', { get: () => 5 });
  Object.defineProperty(match, 'phase', { get: () => 'roundOver' });
  Object.defineProperty(match, 'canAdvance', { get: () => true });
  Object.defineProperty(match, 'isLastRound', { get: () => false });
  return match;
}

/** Every text the run's banner, its top block and the key hint write. */
function hudTexts(match: ChallengeMatch): string {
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
  const hud = new Hud(ctx) as unknown as { k: number; field: object; drawChallengeBanner(m: ChallengeMatch): void; drawChallengeTop(m: ChallengeMatch): void; drawHint(m: ChallengeMatch, touch: boolean): void };
  hud.k = 1;
  hud.field = { x: 0, y: 0, w: 1280, h: 800 };
  hud.drawChallengeTop(match);
  hud.drawChallengeBanner(match);
  hud.drawHint(match, false);
  return texts.join('\n');
}

const app = { mode: 'challenge', online: false, replaying: false, training: false, tournamentMatch: false, skipOffer: null, ownMatch: null, mayhem: false, settings } as unknown as App;
const textOf = (element: unknown): string => (element as FakeElement).textContent;

describe('the names of a run\'s rounds', () => {
  beforeEach(() => {
    setLang('en');
    installFakeDom();
  });
  afterEach(removeFakeDom);

  it('replace the top block, the banner, the key hint, the result card and the pause page', () => {
    const match = run(WAVES);
    const hud = hudTexts(match);
    for (const text of ['Wave 1 / ', 'WAVE CLEARED', 'wave bonus +200', 'Next wave']) expect(hud).toContain(text);
    expect(textOf(runResultScreen(app, match).build())).toContain('Waves cleared: 1');
    expect(textOf(pauseScreen(app, match).build())).toContain('Wave 1');
  });

  it('leave the game\'s own where a run says nothing, and in the daily challenge', () => {
    for (const match of [run(), run({ next: 'Next wave' })]) {
      const hud = hudTexts(match);
      for (const text of [`${t('daily.hud.sector')} 1`, t('title.cleared'), t('daily.hud.clearBonus', { n: 200 })]) expect(hud).toContain(text);
      expect(textOf(runResultScreen(app, match).build())).toContain(t('run.result.cleared', { n: 1 }));
      expect(textOf(pauseScreen(app, match).build())).toContain(t('daily.sector', { n: 1 }));
      expect(textOf(pauseScreen(app, match).build())).toContain(tn('daily.shots', match.shotsLeft));
    }
    expect(hudTexts(run())).toContain(t('daily.hud.nextSector'));
  });

  it('keep the game\'s title for a round that was not cleared', () => {
    const match = run(WAVES);
    match.results[0].cleared = false;
    expect(hudTexts(match)).not.toContain('WAVE CLEARED');
  });
});
