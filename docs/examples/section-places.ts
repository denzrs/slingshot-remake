import { defineExtension, launcherCards } from '../../src/extensions/api';

/** The picture of the section's group on the tab bar of a phone: an SVG on a 24 × 24 grid, drawn in the colour of the text. */
function groupIcon(): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = '<path d="M4 18l8-12 8 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>';
  return svg;
}

/**
 * A section with two places: a rail entry whose content area has a switch in its head, "Local" and "Online" here, each place with cards of its own.
 * The cards are the game's own, taken from the title screen with `launcherCards`: the three modes with the quick game as a strip under them on one
 * place, the online cards with the tournament as a strip under them on the other. Q and E (and the arrows, while the focus is on the switch) move between the places.
 *
 * It also shows what a rail with several sections can say: a `group` (a small heading over the entries that share it), a `badge` (a short word
 * after the label), an `icon` (the picture of its group on a phone's tab bar), and a `description` (a sentence under the title, with the line "Group / Place" over it that follows the open place).
 */
export default defineExtension({
  id: 'example-places',
  title: { de: 'Spielhalle', en: 'Arcade' },
  description: { de: 'Ein Abschnitt mit zwei Orten auf dem Titelbildschirm.', en: 'A section of the title screen with two places.' },
  section: {
    title: { de: 'Spielhalle', en: 'Arcade' },
    order: 16,
    group: { de: 'Gegeneinander', en: 'Versus' },
    icon: groupIcon,
    badge: () => ({ de: 'neu', en: 'new' }),
    description: { de: 'Wer zuletzt fliegt, gewinnt.', en: 'The last ship flying wins.' },
    places: [
      {
        id: 'local',
        title: { de: 'Lokal', en: 'Local' },
        // Three cards in a row, and under them the quick game as one long strip: `strips` is drawn as the game's own "Local" half draws its second row.
        items: (app) => launcherCards(app, 'modes'),
        strips: (app) => launcherCards(app, 'daily', ['quick']),
      },
      {
        id: 'online',
        title: { de: 'Online', en: 'Online' },
        items: (app) => launcherCards(app, 'online'),
        // One strip, the whole width, as the tournament stands under the game's own online cards.
        strips: (app) => launcherCards(app, 'tournament'),
      },
    ],
  },
});
