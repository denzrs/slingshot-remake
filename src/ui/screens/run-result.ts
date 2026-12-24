import { ChallengeMatch } from '../../game';
import { fmtInt, t } from '../../platform/i18n';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuPage } from '../menu/menu-page';
import type { App } from './app';

/**
 * The end of a single-player run that is not the daily challenge: its title, what it scored and how many sectors it
 * cleared, with a way to fly it again. A run that wants its own card brings one (`mode.end` of an extension).
 */
export function runResultScreen(app: App, match: ChallengeMatch): Screen {
  const cleared = match.results.filter((sector) => sector.cleared).length;
  return {
    build: () => menuPage({
      title: match.heading().title,
      eyebrow: t('run.result.eyebrow'),
      intro: match.heading().subtitle,
      className: 'menu-page--daily-result',
      body: [
        h('p.daily__score', null, h('span.daily__num', null, fmtInt(match.total)), h('span.daily__unit', null, t('daily.result.points'))),
        h('p.daily__meta', null, match.roundNames().count?.(cleared) ?? t('run.result.cleared', { n: cleared })),
      ],
    }),
    items: [
      { kind: 'action', className: 'pause-tool pause-tool--home', label: t('common.mainMenu'), run: () => app.toTitle() },
      { kind: 'action', label: t('daily.retry'), primary: true, run: () => app.rematch() },
    ] satisfies MenuItem[],
    focus: 1,
    onEscape: () => app.toTitle(),
  };
}
