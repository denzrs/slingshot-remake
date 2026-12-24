import { COLORS, type AnyBonus } from '../../sim/config';
import { playerIcon } from '../room/avatars';
import { badgeIcon } from '../room/badges';
import { resultAvatars } from './result-avatars';
import { teamColor } from '../../data/palette';
import { teamTitle, type Match } from '../../game';
import { fmtInt, t, tn } from '../../platform/i18n';
import { roundTitle } from '../../game/mayhem';
import { awardLabel, awardValue, awardWho, matchMoments } from '../../game/scorecard';
import { awards } from '../../data/stats';
import { bonusColor, bonusName, isOwnBonus } from '../../game/bonuses';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuPage } from '../menu/menu-page';
import type { App } from './app';
import { matchMomentReel, matchShotTrail } from './match-moments';
import { enablePagerNavigation, pagePagerHeader, positionModeCarousel, type ModeTransition } from './mode-pager';
import { hintText } from '../../platform/input-device';

type ResultPage = 'result' | 'stats';

/**
 * The footer's buttons ignore presses this long after the result first shows: on a phone held upright Rematch sits
 * where the last round's Next was, and a second tap on Next would skip the result unseen.
 */
const SETTLE_MS = 900;
/** When each match's result first showed; switching pages or languages builds the screen again but does not restart the wait. */
const shownAt = new WeakMap<Match, number>();

export function gameOverScreen(app: App, match: Match, view: ResultPage = 'result', transition?: ModeTransition): Screen {
  if (!shownAt.has(match)) shownAt.set(match, performance.now());
  const settled = (run: () => void) => () => {
    if (performance.now() - shownAt.get(match)! >= SETTLE_MS) run();
  };
  const winner = match.winner();
  const headline = !winner ? t('over.draw') : match.teamMode ? t('over.teamWins', { team: winner.name }) : t('over.wins', { name: winner.name });
  const records = awards(match.matchStats);
  // The highlights the card flips through; a match with no shot to show still gets its first record as a number.
  const moments = matchMoments(records);
  const featured = moments.length ? moments : records.slice(0, 1);
  const entry = (place: number, name: string, color: string, score: number | string, player?: number, withAvatar = false) => {
    const label = h('span.ranking__name', null, name);
    label.style.color = color;
    const row = h('li', null, h('span.ranking__place', null, `${place}.`), label, h('span.ranking__score', null, typeof score === 'number' ? fmtInt(score) : score));
    row.style.setProperty('--player', color);
    const badge = player === undefined ? null : badgeIcon(match.players[player]?.badge, color);
    if (badge) label.append(badge);
    const avatar = withAvatar && player !== undefined && resultAvatars() ? match.players[player]?.avatar : null;
    if (avatar) {
      label.prepend(playerIcon(avatar, color));
      row.classList.add('has-avatar');
    }
    if (player !== undefined && match.viewer === player) label.append(h('span.result-standing__you', null, t('over.you')));
    return row;
  };
  const playerRanking = () => h('ol.ranking', null, ...match.ranking().map((p, i) => entry(i + 1, p.name, p.color, p.score, p.id, true)));
  const teamRanking = () => h('ol.ranking', null, ...match.teamRanking().map((r, i) => entry(i + 1, teamTitle(r.team), teamColor(r.team), r.score)));
  const section = (title: string, ...content: Node[]) => h('section.report-section', null, h('h3.ranking-label', null, title), ...content);
  let page: HTMLElement;
  let disposeCarousel = (): void => {};
  let disposeReel = (): void => {};
  const other: ResultPage = view === 'result' ? 'stats' : 'result';
  const pageLabel = (which: ResultPage) => t(which === 'result' ? 'over.result' : 'over.stats');
  const changePage = (next: ResultPage, direction: ModeTransition): void => {
    if (next === view) return;
    // A page shortcut keeps the footer action the player was about to use in focus.
    const actions = [...page.querySelectorAll('.menu-page__actions > button')];
    const action = actions.findIndex((button) => button === document.activeElement);
    app.menu.replace(() => gameOverScreen(app, match, next, direction), action < 0 ? 0 : action + 2);
  };
  return {
    build: () => {
      const lists: Element[] = [];
      // Team totals are on Result; keep the individual breakdown here for team matches.
      if (match.teamMode) lists.push(section(t('over.players'), playerRanking()));
      const chart = scoreChart(match);
      if (chart) lists.push(section(t('scorecard.history'), chart));
      // Mayhem: what every round was about and who took it.
      if (match.mayhemHistory.length) lists.push(section(t('mayhem.recap'), h('ul.highlights', null, ...roundRecap(match))));
      // The match's records, e.g. the longest shot of all rounds.
      const highlights = records.map((award) => {
        const who = awardWho(match, award);
        const name = h('span.highlights__who', null, who.name);
        name.style.color = who.color;
        const row = h('li.match-highlight', null, h('span.highlights__label', null, awardLabel(award.kind)), name, h('span.highlights__value', null, awardValue(award)));
        if (award.trail && award.trail.length >= 4) row.append(matchShotTrail(award, who.color, `${awardLabel(award.kind)} · ${who.name}`));
        return row;
      });
      // What the bets came to: the stands' bankrolls, and the shot-down players' points of the match.
      const net = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${fmtInt(Math.abs(n))}`;
      const seers = match.stands.ranking();
      if (seers.length) {
        const rows = seers.slice(0, 10).map(({ player, score }, i) => entry(i + 1, match.crowd.seat(player)?.name ?? '?', COLORS.bone, `${net(score.net)}  ·  ${score.won}/${score.bets}`));
        lists.push(section(t('stands.standings'), h('ol.ranking.ranking--small', null, ...rows)));
      }
      const bettors = match.bets.ranking();
      if (bettors.length) {
        const rows = bettors.map(({ player, score }, i) => entry(i + 1, match.players[player].name, match.players[player].color, `${net(score.net)}  ·  ${score.won}/${score.bets}`));
        lists.push(section(t('bets.match'), h('ol.ranking.ranking--small', null, ...rows)));
      }
      // What the extras of extensions paid over the match, by extra and player: the game's own are in the round's callouts only.
      const paid = new Map<string, { kind: AnyBonus; player: number; n: number; points: number }>();
      for (const b of match.matchStats.bonuses) {
        if (isOwnBonus(b.kind)) continue;
        const key = `${b.kind}|${b.player}`;
        const row = paid.get(key) ?? { kind: b.kind, player: b.player, n: 0, points: 0 };
        row.n++;
        row.points += b.points;
        paid.set(key, row);
      }
      if (paid.size) {
        const rows = [...paid.values()].map(({ kind, player, n, points }) => {
          const who = match.players[player];
          const label = h('span.highlights__label', null, bonusName(kind));
          label.style.color = bonusColor(kind, COLORS.sodium);
          const name = h('span.highlights__who', null, who?.name ?? '?');
          if (who) name.style.color = who.color;
          return h('li.match-highlight', null, label, name, h('span.highlights__value', null, `${n}× · +${fmtInt(points)}`));
        });
        lists.push(section(t('bonus.extras'), h('ul.highlights', null, ...rows)));
      }
      const standings = h(`section.result-standing${winner ? '.result-standing--decided' : ''}`, null,
        h('h3.result-standing__winner', null, headline),
        h('p.ranking-label', null, t(match.teamMode ? 'over.teams' : 'over.standings')),
        match.teamMode ? teamRanking() : playerRanking(),
      );
      const reel = view === 'result' && featured.length ? matchMomentReel(match, featured) : null;
      disposeReel = reel?.dispose ?? (() => {});
      page = menuPage({
        title: `${pageLabel(view)} · ${headline}`, eyebrow: t('over.label'), intro: tn('over.after', match.round),
        headerTitle: pagePagerHeader(pageLabel(view), t('over.switchPage'), transition),
        className: `menu-page--results menu-page--mode-pager${transition ? ` menu-page--mode-enter-${transition}` : ''}`,
        body: view === 'result'
          ? [h(`div.result-overview${featured.length ? '' : '.result-overview--quiet'}`, null, standings, ...(reel ? [reel.element] : []))]
          : [h('div.match-report', null,
              ...(highlights.length ? [section(t('scorecard.match'), h('ul.highlights.match-records', null, ...highlights))] : []),
              ...(lists.length ? [h('div.match-report__details', null, ...lists)] : []),
              ...(!highlights.length && !lists.length ? [h('p.note', null, t('over.noStats'))] : []),
            )],
        footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
        keys: hintText('over.keys'),
      });
      if (winner) page.style.setProperty('--winner', winner.color);
      const stopCarousel = positionModeCarousel(page);
      const stopNavigation = enablePagerNavigation(page, (direction) => changePage(other, direction), featured.length > 1 ? '.result-spotlight' : undefined);
      disposeCarousel = () => { stopNavigation(); stopCarousel(); disposeReel(); };
      return page;
    },
    dispose: () => disposeCarousel(),
    update: () => {
      page.querySelectorAll('.mode-pager button').forEach((button) => {
        if (button.classList.contains('is-selected')) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      });
    },
    items: [
      ...[view, other].map((which, i): MenuItem => ({
        kind: 'action', section: 'mode-pager', label: pageLabel(which),
        className: `mode-pager__item mode-pager__item--${i === 0 ? 'active' : 'near'}`,
        selected: () => which === view,
        run: () => changePage(which, which === 'stats' ? 'next' : 'previous'),
      })),
      ...(match.replaying
      ? [
          { kind: 'action', section: 'actions', label: t('replay.back'), run: settled(() => app.leaveReplay()) },
          { kind: 'action', section: 'actions', label: t('replay.again'), primary: true, run: settled(() => app.watchAgain()) },
        ] satisfies MenuItem[]
      : app.tournamentMatch
      // A tournament's match is decided: no rematch and no room to go back to, only the bracket.
      ? [{ kind: 'action', section: 'actions', label: t('over.backToTournament'), primary: true, run: settled(() => app.leaveOnlineRoom()) }] satisfies MenuItem[]
      : [
          ...(app.online && match.canAdvance ? [{ kind: 'action', section: 'actions', label: t('over.backToLobby'), run: settled(() => app.backToLobby()) } satisfies MenuItem] : []),
          app.online
            ? { kind: 'action', section: 'actions', className: 'result-leave', label: t('multiplayer.leave'), run: settled(() => app.leaveOnlineRoom()) }
            : { kind: 'action', section: 'actions', label: t('common.mainMenu'), run: settled(() => app.toTitle()) },
          match.canAdvance
            ? { kind: 'action', section: 'actions', label: t('over.rematch'), primary: true, run: settled(() => app.rematch()) }
            : { kind: 'action', section: 'actions', label: t('over.rematch'), hint: t('over.hostRematch'), disabled: true, run: () => {} },
        ] satisfies MenuItem[]),
    ],
    // The way on is the last button: one more sits before it when the host can send the room back to the lobby.
    focus: !match.replaying && app.tournamentMatch ? 2 : !match.replaying && app.online && match.canAdvance ? 4 : 3,
    onEscape: () => (match.replaying ? app.leaveReplay() : app.online ? app.leaveOnlineRoom() : app.toTitle()),
  };
}

/** One line per round of a Mayhem match: its twists, and whoever scored most in it. */
function roundRecap(match: Match): Element[] {
  return match.mayhemHistory.map((round, i) => {
    const before = match.scoreHistory[i] ?? [];
    const after = match.scoreHistory[i + 1] ?? [];
    let best = -1;
    let gain = 0;
    match.players.forEach((_p, id) => {
      const delta = (after[id] ?? 0) - (before[id] ?? 0);
      if (delta > gain) {
        best = id;
        gain = delta;
      }
    });
    const winner = best >= 0 ? match.players[best] : null;
    const who = h('span.highlights__who', null, winner?.name ?? '');
    if (winner) who.style.color = winner.color;
    return h('li', null, h('span.highlights__label', null, `${i + 1}. ${roundTitle(round)}`), who, h('span.highlights__value', null, winner ? `+${fmtInt(gain)}` : ''));
  });
}

/** Everybody's score after every round as lines, so you can see who caught up when. Needs at least two rounds. */
export function scoreChart(match: Match): SVGElement | null {
  const history = match.scoreHistory;
  if (history.length < 3) return null;
  const W = 340;
  const H = 96;
  const pad = 8;
  const scores = history.flat();
  const lo = Math.min(0, ...scores);
  const hi = Math.max(0, ...scores);
  const x = (round: number) => pad + (round / (history.length - 1)) * (W - 2 * pad);
  const y = (score: number) => H - pad - ((score - lo) / (hi - lo || 1)) * (H - 2 * pad);
  const el = (tag: string, attrs: Record<string, string>): SVGElement => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node as SVGElement;
  };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'score-chart', role: 'img', 'aria-label': t('scorecard.history') });
  svg.append(el('line', { x1: String(pad), x2: String(W - pad), y1: String(y(0)), y2: String(y(0)), class: 'score-chart__zero' }));
  // Leaders last, so their lines are on top.
  for (const p of [...match.players].sort((a, b) => a.score - b.score)) {
    const points = history.map((row, round) => `${x(round).toFixed(1)},${y(row[p.id] ?? 0).toFixed(1)}`);
    svg.append(
      el('polyline', { points: points.join(' '), fill: 'none', stroke: p.color, 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      el('circle', { cx: String(x(history.length - 1)), cy: String(y(history[history.length - 1][p.id] ?? 0)), r: '3', fill: p.color }),
    );
  }
  return svg;
}
