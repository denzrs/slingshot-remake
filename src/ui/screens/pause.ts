import { COLORS } from '../../sim/config';
import { badgeIcon } from '../room/badges';
import { teamColor } from '../../data/palette';
import { ChallengeMatch, ShotReplay, teamTitle, type Match } from '../../game';
import { oddsOf, PICK_DRAW } from '../../game/bets';
import { oddsLabel } from '../../render/bets';
import { fmtInt, pick, t, tn } from '../../platform/i18n';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuPage } from '../menu/menu-page';
import { modeName } from '../menu/mode-name';
import type { App } from './app';
import { scoreChart } from './game-over';
import { marksLegend } from './mark-help';
import { rulesBadges } from './rules-badges';
import { openSettings } from './settings';
import { prepareModeScreen } from './setup';

/** Points won or lost, with their sign: +1.800, −900, ±0. */
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${fmtInt(Math.abs(n))}`;

const skipAnswerItems = (app: App, section?: string): MenuItem[] => [
  { kind: 'action', ...(section ? { section } : {}), label: t('skip.yes'), primary: true, run: () => (app.answerSkip(true), app.resume()) },
  { kind: 'action', ...(section ? { section } : {}), label: t('skip.no'), run: () => (app.answerSkip(false), app.resume()) },
];

/** What a touch screen shows when the host has called a vote to skip the round: the answer, without hunting for a key. */
export function skipVoteScreen(app: App): Screen {
  return {
    build: () => menuPage({ title: t('skip.banner'), eyebrow: t('pause.title'), body: [] }),
    items: skipAnswerItems(app),
    onEscape: () => app.resume(),
  };
}

export function pauseScreen(app: App, match: Match | null): Screen {
  if (app.replaying) {
    const items: MenuItem[] = [
      { kind: 'action', section: 'actions', label: t(match instanceof ShotReplay ? 'daily.shot.back' : 'replay.back'), run: () => app.leaveReplay() },
      { kind: 'action', section: 'actions', className: 'pause-tool pause-tool--settings', label: t('common.settings'), run: () => openSettings(app) },
      { kind: 'action', section: 'actions', label: t('replay.again'), run: () => app.watchAgain() },
      { kind: 'action', section: 'actions', label: t('pause.resume'), primary: true, run: () => app.resume() },
    ];
    return {
      build: () => menuPage({
        title: t(match instanceof ShotReplay ? 'daily.shot.title' : 'replay.title'), eyebrow: t('pause.title'), className: 'menu-page--pause', body: [],
        footer: h('nav.items.items--row.pause-actions.menu-page__actions', { 'data-section': 'actions', 'aria-label': t('pause.title') }),
      }),
      items,
      focus: items.length - 1,
      onEscape: () => app.resume(),
    };
  }
  // The tutorial is no game of a mode: no standings, no new game, only its own ways on.
  if (app.training) {
    const items: MenuItem[] = [
      { kind: 'action', section: 'actions', className: 'pause-tool pause-tool--settings', label: t('common.settings'), run: () => openSettings(app) },
      { kind: 'action', section: 'actions', label: t('onboarding.restart'), run: () => app.rematch() },
      { kind: 'action', section: 'actions', label: t('onboarding.leave'), run: () => app.toTitle() },
      { kind: 'action', section: 'actions', label: t('pause.resume'), primary: true, run: () => app.resume() },
    ];
    return {
      build: () => menuPage({
        title: t('pause.title'), eyebrow: t('onboarding.training'), className: 'menu-page--pause', body: [],
        footer: h('nav.items.items--row.pause-actions.menu-page__actions', { 'data-section': 'actions', 'aria-label': t('pause.title') }),
      }),
      items,
      focus: items.length - 1,
      onEscape: () => app.resume(),
    };
  }
  // Online the host can stop the game for everybody; offline, opening the menu already does.
  const hostPause = app.online && !!match?.canAdvance;
  const daily = app.mode === 'challenge';
  const mode = app.mode === 'classic' || app.mode === 'solar' || app.mode === 'horizon' ? app.mode : null;
  // A match a page started has no setup of the game's modes: its own page says what a new game is, or there is none.
  const own = app.ownMatch;
  const newGame: (() => void) | null = app.online ? null : own ? own.newGame ?? null : mode ? () => app.menu.push(prepareModeScreen(app, mode)) : null;
  // The way on is the last button, at the right edge, where the eye ends up.
  const items: MenuItem[] = [
    // Online, the room decides: no restarts from the pause menu. The daily challenge has no setup, only a retry.
    ...(newGame ? [{ kind: 'action', section: 'actions', label: t('pause.newGame'), run: newGame } satisfies MenuItem] : []),
    ...(daily ? [{ kind: 'action', section: 'actions', label: t('daily.retry'), run: () => app.rematch() } satisfies MenuItem] : []),
    ...(app.skipOffer === 'skip' || app.skipOffer === 'call'
      ? [{ kind: 'action', section: 'actions', label: t(app.skipOffer === 'skip' ? 'skip.action' : 'skip.call'), run: () => app.skipRound() } satisfies MenuItem]
      : []),
    ...(app.skipOffer === 'answer' ? skipAnswerItems(app, 'actions') : []),
    { kind: 'action', section: 'actions', className: 'pause-tool pause-tool--settings', label: t('common.settings'), run: () => openSettings(app) },
    // A tournament's match has no room lobby to go back to, only its bracket.
    ...(app.online && match?.canAdvance && !app.tournamentMatch ? [{ kind: 'action', section: 'actions', label: t('over.backToLobby'), run: () => app.backToLobby() } satisfies MenuItem] : []),
    app.online
      ? { kind: 'action', section: 'actions', label: t(app.tournamentMatch ? 'over.backToTournament' : 'multiplayer.leave'), run: () => app.leaveOnlineRoom() }
      : { kind: 'action', section: 'actions', className: 'pause-tool pause-tool--home', label: t('common.mainMenu'), run: () => app.toTitle() },
    ...(hostPause && !match!.pause ? [{ kind: 'action', section: 'actions', label: t('pause.pause'), run: () => (match!.pauseGame(), app.resume()) } satisfies MenuItem] : []),
    hostPause && match!.pause?.resumeIn === null
      ? { kind: 'action', section: 'actions', label: t('pause.resumeGame'), primary: true, run: () => (match!.resumeGame(), app.resume()) }
      : { kind: 'action', section: 'actions', label: t('pause.resume'), primary: true, run: () => app.resume() },
  ];
  // What the page says it is above "Pause": the name a page gave its match, else the mode family's. Read at each build, for a language change.
  const eyebrow = (): string => {
    const named = own?.title === undefined ? null : typeof own.title === 'string' ? own.title : pick(own.title);
    if (daily) return named ?? (match instanceof ChallengeMatch && !match.reportsAsDaily ? match.heading().title : t('mode.daily'));
    return `${named ?? modeName(app.mode === 'horizon' || app.mode === 'solar' ? app.mode : 'classic')}${app.mayhem ? ` · ${t('mode.mayhem')}` : ''}`;
  };
  return {
    build: () => menuPage({
      title: t('pause.title'), eyebrow: eyebrow(),
      className: 'menu-page--pause',
      // Over the standings, in the room they leave free, what bends the rules right now; beside them, what the symbols on the cards mean.
      body: match ? pauseBody(match, app.online) : [],
      footer: h('nav.items.items--row.pause-actions.menu-page__actions', { 'data-section': 'actions', 'aria-label': t('pause.title') }),
    }),
    items,
    focus: items.length - 1,
    onEscape: () => app.resume(),
  };
}

/** The standings with the legend of the card symbols beside them; the anomalies and twists in play hang over them without taking any room. */
function pauseBody(match: Match, online: boolean): HTMLElement[] {
  return [rulesBadges(match), h('div.pause-standing', null, ...pauseStanding(match, online)), marksLegend(match)].filter((block): block is HTMLElement => block !== null);
}

/** The pause menu's middle: where the match stands right now. */
function pauseStanding(match: Match, online: boolean): Node[] {
  const row = (place: number, name: string, color: string, score: number | string, player?: number) => {
    const label = h('span.ranking__name', null, name);
    label.style.color = color;
    const badge = player === undefined ? null : badgeIcon(match.players[player]?.badge, color);
    if (badge) label.append(badge);
    return h('li', null, h('span.ranking__place', null, `${place}.`), label, h('span.ranking__score', null, String(score)));
  };
  if (match instanceof ChallengeMatch) {
    return [
      h('p.ranking-label', null, t('pause.standings')),
      h('p.pause-standing__round', null, match.roundNames().label?.(match.spec.index + 1) ?? t('daily.sector', { n: match.spec.index + 1 })),
      h('p.pause-standing__score', null, fmtInt(match.total)),
      h('p.pause-standing__meta', null, tn('daily.shots', match.shotsLeft)),
    ];
  }
  const nodes: Node[] = [h('p.ranking-label', null, t('pause.standings'))];
  nodes.push(h('p.pause-standing__round', null, match.totalRounds ? `${t('hud.round')} ${match.round} / ${match.totalRounds}` : `${t('hud.round')} ${match.round}`));
  if (match.teamMode) {
    nodes.push(h('ol.ranking', null, ...match.teamRanking().map((r, i) => row(i + 1, teamTitle(r.team), teamColor(r.team), r.score))));
    nodes.push(h('p.ranking-label', null, t('over.players')));
    nodes.push(h('ol.ranking.ranking--small', null, ...match.ranking().map((p, i) => row(i + 1, p.name, p.color, p.score, p.id))));
  } else {
    nodes.push(h('ol.ranking', null, ...match.ranking().map((p, i) => row(i + 1, p.name, p.color, p.score, p.id))));
  }
  if (online && match.bettingOn && match.canSeeBets) {
    const book = match.betBook;
    const ranking = book.ranking().slice(0, 3);
    nodes.push(h('p.ranking-label', null, t('pause.betsTitle')));
    if (ranking.length) {
      nodes.push(h('ol.ranking.ranking--small.pause-bets-ranking', null, ...ranking.map(({ player, score }, i) => {
        const person = match.tipster(player);
        return row(i + 1, person?.name ?? '?', person?.color ?? COLORS.bone, `${signed(score.net)} · ${score.won}/${score.bets}`);
      })));
    } else {
      nodes.push(h('p.pause-standing__meta', null, t('pause.betsEmpty')));
    }
    // Your own bet on this round, while it is open.
    const mine = match.bettor === null ? undefined : book.placed.get(match.bettor);
    if (mine) {
      const name = mine.pick === PICK_DRAW ? t('bets.draw') : match.players[mine.pick]?.name ?? '?';
      nodes.push(h('p.pause-standing__meta.pause-bets-open', null, t('pause.betsOpen', { stake: fmtInt(mine.stake), name, times: oddsLabel(oddsOf(mine)) })));
    }
  }
  const chart = scoreChart(match);
  if (chart) nodes.push(h('p.ranking-label', null, t('scorecard.history')), chart);
  return nodes;
}
