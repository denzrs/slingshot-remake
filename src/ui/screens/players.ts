import { seatLimit } from '../../sim/config';
import { cpuLevelChoices, cpuLevelHint, cpuLevelKnown, cpuLevelName, type CpuLevel } from '../../sim/cpu-levels';
import { seatColor } from '../../data/palette';
import { t, tn } from '../../platform/i18n';
import { activeSeats, addSeat, balanceTeams, cleanTeamName, fitSeats, MIN_SEATS, playableTeamCounts, removeSeat, TEAM_NAME_MAX, type Seat, type TeamCount } from '../../data/settings';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuGroup, menuPage } from '../menu/menu-page';
import { gameTeamName } from '../../game';
import { teamRoster } from '../room/team-roster';
import type { App } from './app';
import { hintText } from '../../platform/input-device';

export type { TeamCount };

/** What a caller may change about the crew page. */
export interface PlayersOptions {
  /**
   * The team counts the page offers next to free for all, which is always there. Left out, an empty list, or a list with
   * no count the seat limit allows: every count the seat limit allows (2 and 3; 4 while it is at least 8, 5 while it is at
   * least 10). A count asked for that it does not allow is left out.
   *
   * `false`: a page for a match without teams. No row for free for all or teams, one roster without team columns, the crew
   * drawn as free for all whatever the game's `teamMode` holds; neither `teamMode` nor `seatTeams` is changed.
   */
  teams?: readonly TeamCount[] | false;
  /**
   * Rows of the caller's own, shown in the roster's heading right after "Ships · 4/10". Asked each time the page is built, so a
   * row can depend on free for all or teams; their own `section` is ignored. A row's `set` may change `seats`, `seatTeams` and
   * `teamMode` and call `app.menu.rebuild()`. A `choice` shows its value between two arrows only; its label is for screen
   * readers. Left out: the rows `setPlayersRows` set, if any. `() => []` means none.
   */
  rows?: PlayersRows;
}

/** What builds the rows beside the ship count. */
type PlayersRows = (app: App) => MenuItem[];

let buildRows: PlayersRows | null = null;
const failedRows = new WeakSet<PlayersRows>();

/** Sets the rows of every players page whose caller gave no `rows` of its own, the game's own included; null takes them away. */
export function setPlayersRows(rows: ((app: App) => MenuItem[]) | null): void {
  buildRows = rows;
}

/** The rows of this page as they are now. A function that throws is named once, and the page does without its rows. */
function rowsNow(app: App, options?: PlayersOptions): MenuItem[] {
  const rows = options?.rows ?? buildRows;
  if (!rows) return [];
  try {
    return rows(app).map((item) => ({ ...item, section: 'crew-rows' }));
  } catch (error) {
    if (!failedRows.has(rows)) console.error(`The rows of the players page failed (${rows.name || 'unnamed function'}):`, error);
    failedRows.add(rows);
    return [];
  }
}

/** How many stops of ↑/↓ these rows make: an entry with a status to reset has a button of its own for that, or two. */
const stopsOf = (rows: MenuItem[]): number =>
  rows.reduce((n, item) => n + (item.kind === 'action' && item.status && item.statusAction ? (item.statusSecondary ? 3 : 2) : 1), 0);

/** The team counts a page offers: the ones asked for that a match can play, in order, or all of them. Empty when the page has no teams. */
function offeredTeams(options?: PlayersOptions): number[] {
  if (options?.teams === false) return [];
  const playable: readonly number[] = playableTeamCounts();
  const asked = playable.filter((n) => (options?.teams as readonly number[] | undefined)?.includes(n));
  return asked.length ? asked : [...playable];
}

function playersScreen(app: App, lastCpuBySeat: Map<number, Seat>, teams: number[], options?: PlayersOptions): Screen {
  const s = fitSeats(app.settings);
  // A page without teams (`teams: false`) draws the crew as free for all and never reads or writes the player's team setup.
  const teamed = teams.length > 0;
  const mode = (): number => (teamed ? s.teamMode : 0);
  const rows = rowsNow(app, options);
  /** Where the seats start among the page's rows: after the team choice, when there is one, and the caller's rows. Those are asked again, as the change may have altered them. */
  const first = (): number => (teamed ? 1 : 0) + stopsOf(rowsNow(app, options));
  const seats = activeSeats(s);
  // The game's levels, those of the extensions that are on, and any level a seat holds that this build lacks (a saved game's: it stays until the player picks another).
  const held = s.seats.filter((seat): seat is CpuLevel => seat !== 'human' && seat !== 'off' && !cpuLevelKnown(seat));
  const fliers = [
    { value: 'human', label: t('seat.human') },
    ...[...cpuLevelChoices(), ...new Set(held)].map((level) => ({ value: level, label: cpuLevelName(level), hint: cpuLevelHint(level) })),
  ];
  const board = teamRoster(t('briefing.crew'), {
    name: (team) => s.teamNames[team] || gameTeamName(team),
    rename: (team, typed) => {
      const name = cleanTeamName(typed);
      while (s.teamNames.length <= team) s.teamNames.push('');
      // The game's own name typed in is no name of the player's: it still changes with the language.
      s.teamNames[team] = name === gameTeamName(team) ? '' : name;
      app.settingsChanged();
    },
    maxLength: TEAM_NAME_MAX,
  });
  const slots = Array.from({ length: seatLimit() }, (_, i) => h('div.crew-slot', { 'data-section': `seat-${i}` }));

  const modeRow: MenuItem = {
    kind: 'segmented',
    section: 'mode',
    label: t('players.mode'),
    options: [
      { value: 0, label: t('players.ffa') },
      ...teams.map((n) => ({ value: n, label: t('players.teams', { n }) })),
    ],
    get: () => s.teamMode,
    set: (v) => {
      s.teamMode = v as number;
      if (s.teamMode) balanceTeams(s);
      app.settingsChanged();
      // The roster gains one column per team.
      app.menu.rebuild();
    },
  };
  const seat = (i: number): MenuItem => ({
    kind: 'seat',
    section: `seat-${i}`,
    label: t('players.player', { n: i + 1 }),
    swatch: seatColor(i),
    fliers,
    cpuCaption: t('players.cpu'),
    lastCpu: () => lastCpuBySeat.get(i),
    rememberCpu: (value) => lastCpuBySeat.set(i, value as Seat),
    get: () => s.seats[i],
    set: (v) => {
      s.seats[i] = v as Seat;
      app.settingsChanged();
    },
    remove: {
      label: t('players.remove', { n: i + 1 }),
      disabled: () => activeSeats(s).length <= MIN_SEATS,
      run: () => {
        if (!removeSeat(s, i)) return;
        app.settingsChanged();
        // The removed ship becomes an empty slot in the same position.
        app.menu.rebuild(first() + i);
      },
    },
  });

  const add = (i: number): MenuItem => ({
    kind: 'action', section: `seat-${i}`, className: 'slot-card slot-card--empty',
    tag: t('players.player', { n: i + 1 }),
    icon: () => h('span.slot-card__plus', { 'aria-hidden': 'true' }, '+'),
    hint: t('slots.free'), label: t('flow.addPilot'),
    choices: [
      { label: t('seat.human'), run: () => addAs(i, 'human') },
      { label: t('players.cpu'), run: () => addAs(i, 'cpu') },
    ],
    run: () => {
      addAs(i, 'human');
    },
  });
  const addAs = (i: number, flier: 'human' | 'cpu'): void => {
    const team = board.teamOf(String(i));
    const remembered = lastCpuBySeat.get(i);
    const cpu = remembered && remembered !== 'human' && remembered !== 'off' ? remembered : 'medium';
    // Without teams the seat takes no team: `addSeat` would deal it to the smallest one.
    const kept = s.teamMode;
    if (!teamed) s.teamMode = 0;
    const added = addSeat(s, flier === 'human' ? 'human' : cpu, i);
    s.teamMode = kept;
    if (added === null) return;
    if (flier !== 'human') lastCpuBySeat.set(i, cpu);
    if (mode() && team !== null) s.seatTeams[i] = team;
    app.settingsChanged();
    app.menu.rebuild(first() + i);
  };

  const crewActions = h('div.items.items--row.crew-actions', { 'data-section': 'crew-actions' });
  const count = h('h3.setup__title', null, t('players.group.crew', { n: seats.length, max: seatLimit() }));
  const crewStatus = h('p.crew-roster__status', { 'aria-live': 'polite' });
  // Without rows the count stands in the heading by itself.
  const title = rows.length ? h('div.crew-roster__title', null, count, h('div.items.items--row.crew-rows', { 'data-section': 'crew-rows' })) : count;
  const roster = h('section.crew-roster', null,
    h('div.crew-roster__heading', null, title, h('div.crew-roster__aside', null, crewStatus, crewActions)),
    board.el,
  );
  const update = (): void => {
    const active = activeSeats(s);
    const humans = active.filter((i) => s.seats[i] === 'human').length;
    crewStatus.textContent = [
      ...(humans ? [`${humans} ${tn('lineup.human', humans)}`] : []),
      ...(active.length > humans ? [`${active.length - humans} ${tn('lineup.cpu', active.length - humans)}`] : []),
    ].join(' · ');
    board.show(slots.map((el, i) => ({
      key: String(i), el, label: t('players.player', { n: i + 1 }),
      team: s.seats[i] === 'off' ? null : s.seatTeams[i] % Math.max(1, mode()),
      ...(s.seats[i] !== 'off' && mode() ? { move: (team: number) => {
        s.seatTeams[i] = team;
        app.settingsChanged();
        app.menu.refresh();
      } } : {}),
    })), mode());
  };

  return {
    build: () => {
      board.show(slots.map((el, i) => ({ key: String(i), el, label: t('players.player', { n: i + 1 }), team: s.seats[i] === 'off' ? null : s.seatTeams[i] % Math.max(1, mode()) })), mode());
      return menuPage({
        title: t('flow.crewTitle'), className: 'menu-page--crew',
        ...(teamed ? { headerAside: h('div.crew-config', null, menuGroup(t('players.group.mode'), 'mode')) } : {}),
        body: [roster],
        keys: hintText('flow.tabKeys'),
        footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
      });
    },
    items: [
      ...(teamed ? [modeRow] : []),
      ...rows,
      ...Array.from({ length: seatLimit() }, (_, i) => s.seats[i] === 'off' ? add(i) : seat(i)),
      ...(mode()
        ? [
            {
              kind: 'action',
              section: 'crew-actions',
              label: t('players.balance'),
              run: () => {
                balanceTeams(s);
                app.settingsChanged();
                app.menu.refresh();
              },
            } satisfies MenuItem,
          ]
        : []),
      { kind: 'action', section: 'actions', label: t('players.done'), primary: true, run: () => app.menu.back() },
    ],
    update,
  };
}

/**
 * Opens the crew page. Its options belong to this page only; nothing is stored or sent. A game set to a team count the
 * page does not offer is dealt to the largest count it does, so the page never shows a state it cannot produce; a page
 * without teams (`teams: false`) leaves the game's team setup as it is.
 * Keeps each crew edit's remembered CPU choices across the screen's language/team rebuilds.
 */
export function openPlayers(app: App, options?: PlayersOptions): void {
  const teams = offeredTeams(options);
  const s = app.settings;
  if (teams.length && s.teamMode && !teams.includes(s.teamMode)) {
    s.teamMode = teams[teams.length - 1];
    balanceTeams(s);
    app.settingsChanged();
  }
  const lastCpuBySeat = new Map<number, Seat>();
  app.menu.push(() => playersScreen(app, lastCpuBySeat, teams, options));
}
