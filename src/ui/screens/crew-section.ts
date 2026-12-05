import { seatColor, teamColor } from '../../data/palette';
import { t, tn } from '../../platform/i18n';
import { activeSeats, seatTeamsFor, type Settings } from '../../data/settings';
import { h, type MenuItem } from '../menu/menu';
import type { App } from './app';
import { openPlayers } from './players';

/** One ship per seat; when teams are in play the ships group under their team's colour. */
function crewMarkers(s: Settings): HTMLElement[] {
  const seats = activeSeats(s);
  const ship = (color: string) => {
    const marker = h('span.briefing__ship', null, '▲');
    marker.style.color = color;
    return marker;
  };
  const teams = seatTeamsFor(s, seats);
  if (!teams) return seats.map((i) => ship(seatColor(i)));
  return Array.from({ length: s.teamMode }, (_, team) => {
    const members = seats.filter((_, k) => teams[k] === team);
    if (!members.length) return null;
    const group = h('span.briefing__team', null, ...members.map((_, k) => ship(teamColor(team, k))));
    group.style.setProperty('--team-tone', teamColor(team));
    return group;
  }).filter((group): group is HTMLElement => group !== null);
}

/** The line under the ships: "1 Mensch · 3 CPUs", and the number of teams when teams are in play. */
function lineup(s: Settings): string {
  const seats = activeSeats(s).map((i) => s.seats[i]);
  const humans = seats.filter((x) => x === 'human').length;
  const cpus = seats.length - humans;
  const parts = [];
  if (humans) parts.push(`${humans} ${tn('lineup.human', humans)}`);
  if (cpus) parts.push(`${cpus} ${tn('lineup.cpu', cpus)}`);
  if (seatTeamsFor(s, activeSeats(s))) parts.push(t('lineup.teams', { n: s.teamMode }));
  return parts.join(' · ');
}

/** The crew panel of a setup page: what `crewSection` builds. */
export interface CrewSection {
  /** The panel: the heading, one ship per seat (grouped by team), the line of humans and CPUs, and the slot the action row stands in. Put it in the page. */
  readonly el: HTMLElement;
  /** The row that opens the players page ("Mitspieler ändern"). It belongs in the page's `items`, which is what fills the panel's slot (`data-section="players"`). */
  readonly item: MenuItem;
  /** Draws the panel again from `app.settings`: call it from the page's `update`, which runs after every change of the crew. */
  update(): void;
}

/**
 * The crew panel the game's own setup page has: the heading "Spieler", the coloured ships, the line "1 Mensch · 3 CPUs" and the row
 * that changes the crew. It reads `app.settings` only, so it fits the setup page of any mode, and it knows nothing about which mode
 * that is. The row opens the players page (`openPlayers`), whose edits land in `app.settings`; call `update()` when the page is
 * refreshed to show them.
 *
 * ```ts
 * const crew = crewSection(app);
 * return { build: () => menuPage({ title, body: [], aside: [crew.el] }), items: [crew.item, …], update: () => crew.update() };
 * ```
 */
export function crewSection(app: App): CrewSection {
  const ships = h('div.briefing__crew', { 'aria-hidden': 'true' });
  const label = h('p.briefing__lineup', null);
  const el = h('section.briefing__crew-section', null,
    h('h3.setup__title', null, t('briefing.crew')), ships, label,
    h('div.items.briefing__players', { 'data-section': 'players' }));
  const update = (): void => {
    label.textContent = lineup(app.settings);
    ships.replaceChildren(...crewMarkers(app.settings));
  };
  return {
    el,
    item: { kind: 'action', section: 'players', label: t('briefing.editCrew'), run: () => openPlayers(app) },
    update,
  };
}
