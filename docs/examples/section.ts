import { defineExtension, modeArt, pick, prepareModeScreen } from '../../src/extensions/api';

/**
 * A section of the title screen: an entry in the rail between "Local" and "Online" that keeps the player on the title screen and fills the
 * content area with two cards, the picture and setup page of two of the game's own modes.
 */
export default defineExtension({
  id: 'example-arena',
  title: { de: 'Arena', en: 'Arena' },
  description: { de: 'Ein eigener Abschnitt auf dem Titelbildschirm.', en: 'A section of the title screen of its own.' },
  section: {
    title: { de: 'Arena', en: 'Arena' },
    order: 15,
    // Built each time the title screen is built, so the texts follow the language.
    items: (app) => [
      {
        kind: 'action',
        label: pick({ de: 'Klassisch', en: 'Classic' }),
        hint: pick({ de: 'Der Klassiker, hier eingereiht', en: 'The classic, listed here' }),
        icon: () => modeArt('classic'),
        run: () => app.menu.push(prepareModeScreen(app, 'classic')),
      },
      {
        kind: 'action',
        label: pick({ de: 'Ereignishorizont', en: 'Event Horizon' }),
        hint: pick({ de: 'Mit schwarzem Loch in der Mitte', en: 'With a black hole in the middle' }),
        icon: () => modeArt('horizon'),
        run: () => app.menu.push(prepareModeScreen(app, 'horizon')),
      },
    ],
  },
});
