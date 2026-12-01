import { platform } from '../../platform/ports';
import { dailyChallenge, dateKey, modifiersOf, type SectorSpec, type ThemeId } from '../../sim/challenge';
import type { Anomaly } from '../../sim/config';
import { loadDay, loadStreak, type RunOutcome } from '../../data/dailyStore';
import type { ChallengeMatch, SectorResult, ShotLog } from '../../game';
import { fmtInt, t, tn, type Key } from '../../platform/i18n';
import { Leaderboard } from '../../net/leaderboard';
import type { ShotOfDay } from '../../net/net';
import { formatDay } from './dayFormat';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { shotOfDayPreview } from './shot';
import { leaderboardAvailable, leaderboardScreen } from './leaderboard';
import { onlineAllowed } from '../../data/online';
import { onlineItem } from '../screens/online';
import type { App } from '../screens';
import { menuPage } from '../menu/menu-page';

const themeName = (theme: ThemeId) => t(`daily.theme.${theme}`);

/** The one-line hint under the title-menu entry. */
export function dailyMenuHint(key: string): string {
  const challenge = dailyChallenge(key);
  const params = { n: challenge.number, theme: themeName(challenge.theme) };
  const day = loadDay(key);
  return day ? t('daily.menuHintBest', { ...params, score: fmtInt(day.best) }) : t('daily.menuHint', params);
}

/** "hh:mm" until the local midnight that rolls the challenge over. */
function untilMidnight(): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const minutes = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

// ————————————————————————————— Briefing —————————————————————————————

/** Dev builds only: `?fakeshot` gives the page a sample shot of the day, so its card can be looked at without a relay or a posted run. */
function sampleShot(): ShotOfDay | null {
  if (!import.meta.env.DEV || !new URLSearchParams(location.search).has('fakeshot')) return null;
  const trail: number[] = [];
  for (let i = 0; i <= 24; i++) trail.push(160 + i * 40, 620 - Math.sin((i / 24) * Math.PI) * 360);
  return { name: 'Matti', points: 1000, sector: 0, down: [], attempt: 1, left: 4, angle: 41, power: 50, trail };
}

/** The shot of the day last fetched. The page is built anew on the way back from its replay, and the focus returns to a Watch row that has to be there by then. */
let fetchedShot: { day: string; shot: ShotOfDay } | null = null;

/** Today's challenge at a glance: theme, the five sectors and how hard each one is, your best so far. */
export function dailyScreen(app: App): Screen {
  const key = app.today();
  const challenge = dailyChallenge(key);
  const day = loadDay(key);
  const streak = loadStreak(key);

  let selected = 0;
  const detail = h('div.mission-detail', { 'aria-live': 'polite' });
  const update = () => {
    const spec = challenge.sectors[selected];
    detail.replaceChildren(
      h('div', null,
        h('strong', null, t('flow.sectorDetails', { n: selected + 1, difficulty: spec.difficulty })),
        h('span', null, `${tn('daily.targets', spec.targets)} · ${tn('daily.shots', spec.shots)}`),
      ),
      h('span.chips', null, ...modifiersOf(spec).map((m) => h('span.chip', null, t(`daily.mod.${m}`)))),
    );
  };
  const stat = (label: string, value: string) => h('div', null, h('dt', null, label), h('dd', null, value));
  const hasBoard = leaderboardAvailable();
  /** Today's shot of the day. It gives away a way through the sectors, so only a player who has flown them and posted the run gets it. */
  let shot: ShotOfDay | null = sampleShot() ?? (fetchedShot?.day === key ? fetchedShot.shot : null);
  let open = true;
  // The card keeps its action row (the menu puts the Watch button there when it builds the page); only the preview inside it is swapped.
  const shotBody = h('div.daily-shot__body', null);
  const shotCard = h('section.daily-shot', { hidden: 'hidden' }, shotBody, h('div.daily-shot__actions', { 'data-section': 'shot' }));
  const showShot = (next: ShotOfDay) => {
    shotBody.replaceChildren(...shotOfDayPreview(next));
    shotCard.hidden = false;
  };
  if (shot) showShot(shot);
  if (hasBoard && day?.posted && onlineAllowed()) {
    void new Leaderboard().top(key).then((board) => {
      if (!board.shot) return;
      shot = board.shot;
      fetchedShot = { day: key, shot };
      if (!open) return;
      showShot(shot);
      app.menu.refresh();
    }).catch(() => {});
  }
  return {
    build: () => {
      const stats = h('dl.mission-stats', null,
        stat(t('daily.stats.best'), day ? fmtInt(day.best) : '—'),
        stat(t('daily.stats.attempts'), String(day?.attempts ?? 0)),
        stat(t('daily.stats.streak'), streak ? tn('daily.days', streak) : '—'),
      );
      const root = menuPage({
        title: themeName(challenge.theme), eyebrow: t('daily.eyebrow'),
        intro: challenge.theme === 'precision'
          ? undefined
          : t(`daily.theme.${challenge.theme}.text`),
        className: 'menu-page--mission',
        body: [
          h('h3.setup__title', null, t('daily.routeHeading', { n: challenge.number, date: formatDay(key) })),
          h('div.items.items--row.mission-route', { 'data-section': 'route' }), detail,
          h('div.mission-bottom', null, stats, shotCard),
          ...(key === dateKey() ? [h('p.daily-reset', null, t('daily.resets', { time: untilMidnight() }))] : []),
        ],
      });
      return root;
    },
    items: [
      ...challenge.sectors.map((spec): MenuItem => ({
        kind: 'action', section: 'route', label: t('daily.sector', { n: spec.index + 1 }),
        className: `mission-difficulty--${spec.difficulty}`,
        flag: { label: t('anomaly.badge'), on: () => !!spec.anomalies?.length },
        tag: `${'●'.repeat(spec.difficulty)}${'○'.repeat(5 - spec.difficulty)}`,
        hint: `${tn('daily.targets', spec.targets)} · ${tn('daily.shots', spec.shots)}`,
        selected: () => selected === spec.index,
        run: () => { selected = spec.index; app.menu.refresh(); },
      })),
      { kind: 'action', section: 'shot', label: t('daily.shot.watch'), hidden: () => !shot, run: () => { if (shot) app.watchShot(key, shot); } },
      { kind: 'action', label: t('common.back'), run: () => app.menu.back() },
      ...(hasBoard ? [onlineItem(app, { kind: 'action', label: t('daily.board.view'), run: () => app.menu.push(() => leaderboardScreen(app, key, formatDay(key), null)) } satisfies MenuItem)] : []),
      { kind: 'action', label: t('daily.start'), primary: true, run: () => app.startDaily() },
    ],
    focus: challenge.sectors.length + (hasBoard ? 3 : 2),
    update,
    dispose: () => { open = false; },
  };
}

// ————————————————————————————— Result —————————————————————————————

type Glyph = 'trick' | 'hit' | 'miss' | 'self';

const glyphOf = (s: ShotLog): Glyph => (s.kind === 'hit' ? (s.combo.length ? 'trick' : 'hit') : s.kind);
const EMOJI: Record<Glyph, string> = { trick: '🟨', hit: '🟩', miss: '⬛', self: '🟥' };

/** Wordle-style text: score, rank and one row of coloured squares per sector. */
export function shareText(match: ChallengeMatch): string {
  const r = match.result();
  const rows = r.sectors.map((s) => `${s.index + 1} ${s.shots.map((x) => EMOJI[glyphOf(x)]).join('')}${s.cleared ? '' : ' ✕'}`);
  return [
    t('daily.share.header', { n: r.number, date: formatDay(r.dateKey) }),
    themeName(r.theme),
    t('daily.share.score', { score: fmtInt(r.total), rank: t(`daily.rank.${r.rank}` as Key) }),
    ...rows,
  ].join('\n');
}

function sectorLine(s: SectorResult, spec?: SectorSpec): HTMLElement {
  const squares = s.shots.map((x) => h(`span.shot.shot--${glyphOf(x)}`, null));
  // Unused shots stay as hollow squares, so the budget reads at a glance.
  const unused = Array.from({ length: Math.max(0, s.budget - s.shots.length) }, () => h('span.shot.shot--unused', null));
  const points = s.points < 0 ? `−${fmtInt(-s.points)}` : s.points > 0 ? `+${fmtInt(s.points)}` : '0';
  const anomalies = spec?.anomalies ?? [];
  const mods = spec ? modifiersOf(spec) : [];
  const tags = mods.map((m) => {
    const isAnomaly = anomalies.includes(m as Anomaly);
    return h(`span.sectors__tag${isAnomaly ? '.sectors__tag--anomaly' : ''}`, null, t(`daily.mod.${m}`));
  });
  const titleChildren: (Node | string)[] = [h('span.sectors__n', null, t('daily.sector', { n: s.index + 1 }))];
  if (anomalies.length > 0) titleChildren.push(h('span.sectors__flag', null, t('anomaly.badge')));
  const headChildren: (Node | string)[] = [h('div.sectors__title-row', null, ...titleChildren)];
  if (tags.length > 0) headChildren.push(h('div.sectors__mods', null, ...tags));
  return h(
    'li',
    s.cleared ? null : { class: 'is-failed' },
    h('div.sectors__head', null, ...headChildren),
    h('span.shots', null, ...squares, ...unused),
    h('span.sectors__points', null, s.cleared ? points : `✕ ${points}`),
  );
}

/**
 * The end-of-run card, laid out to be screenshotted: date, score, rank and the five sectors,
 * with the buttons underneath so a crop of the card stays clean.
 */
export function dailyResultScreen(app: App, match: ChallengeMatch, outcome: RunOutcome): Screen {
  const result = match.result();
  let status: HTMLElement | null = null;

  const copy = async () => {
    let message: Key = 'daily.result.copied';
    try {
      await platform().sharing.copy(shareText(match));
    } catch {
      message = 'daily.result.copyFailed';
    }
    if (status) status.textContent = t(message);
  };

  return {
    build: () => {
      const meta = [
        `${t('daily.result.best')} ${fmtInt(outcome.record.best)}`,
        ...(outcome.streak > 1 ? [`${t('daily.result.streak')} ${tn('daily.days', outcome.streak)}`] : []),
        t('daily.result.attempt', { n: outcome.record.attempts }),
      ].join('  ·  ');
      const legend = h(
        'p.legend',
        null,
        ...(['hit', 'trick', 'miss', 'self'] as const).map((g) => h('span.legend__entry', null,
          h(`span.shot.shot--${g}`, { 'aria-hidden': 'true' }),
          t(({ hit: 'daily.result.legend', trick: 'daily.result.legendTrick', miss: 'daily.result.legendMiss', self: 'daily.result.legendSelf' } as const)[g]),
        )),
      );
      status = h('p.daily__status', { role: 'status' }, '');
      return menuPage({
        title: `#${result.number} · ${themeName(result.theme)}`, eyebrow: t('daily.result.eyebrow'), intro: formatDay(result.dateKey), className: 'menu-page--daily-result.menu-page--mission-result',
        body: [
          h('p.daily__score', null, h('span.daily__num', null, fmtInt(result.total)), h('span.daily__unit', null, t('daily.result.points'))),
          h('p.daily__rank', { 'data-rank': String(result.rank) }, t(`daily.rank.${result.rank}` as Key)),
          h('ol.mission-scorecards', null, ...result.sectors.map((s) => sectorLine(s, match.challenge.sectors[s.index]))),
          legend,
          h('p.daily__meta', null, meta, outcome.newBest ? h('strong.daily__new', null, `  ${t('daily.result.newBest')}`) : ''), status,
        ],

      });
    },
    items: [
      // The board is opt-in: the run goes up only if the player asks for it, and then under a name.
      ...(leaderboardAvailable()
        ? [
            onlineItem(app, {
              kind: 'action',
              label: t('daily.board.add'),
              run: () => app.menu.push(() => leaderboardScreen(app, result.dateKey, t('daily.board.yourRun', { score: fmtInt(result.total) }), { score: result.total, shot: match.bestShot })),
            } satisfies MenuItem),
          ]
        : []),
      { kind: 'action', className: 'pause-tool pause-tool--home', label: t('common.mainMenu'), run: () => app.toTitle() },
      { kind: 'action', label: t('daily.result.copy'), run: () => void copy() },
      { kind: 'action', label: t('daily.retry'), primary: true, run: () => app.rematch() },
    ] satisfies MenuItem[],
    focus: leaderboardAvailable() ? 3 : 2,
    onEscape: () => app.toTitle(),
  };
}
