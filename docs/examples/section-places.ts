import { defineExtension, launcherCards } from '../../src/extensions/api';

/**
 * A section with two places: a rail entry whose content area has a switch in its head, "Local" and "Online" here, each place with cards of its own.
 * The cards are the game's own, taken from the title screen with `launcherCards`: the three modes and the quick game and daily challenge on one
 * place, the online cards and the tournament on the other. Q and E (and the arrows, while the focus is on the switch) move between the places.
 */
export default defineExtension({
  id: 'example-places',
  title: { de: 'Spielhalle', en: 'Arcade' },
  description: { de: 'Ein Abschnitt mit zwei Orten auf dem Titelbildschirm.', en: 'A section of the title screen with two places.' },
  section: {
    title: { de: 'Spielhalle', en: 'Arcade' },
    order: 16,
    places: [
      {
        id: 'local',
        title: { de: 'Lokal', en: 'Local' },
        items: (app) => [...launcherCards(app, 'modes'), ...launcherCards(app, 'daily')],
      },
      {
        id: 'online',
        title: { de: 'Online', en: 'Online' },
        items: (app) => [...launcherCards(app, 'online'), ...launcherCards(app, 'tournament')],
      },
    ],
  },
});
