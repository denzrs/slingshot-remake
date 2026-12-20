import { defineExtension, h, modeArt, openHelp, openStatistics, pick, prepareModeScreen } from '../../src/extensions/api';

let plays = 0;

/**
 * Shapes the title screen: a part in the header beside the wordmark, a section whose cards stand in two blocks under small headings, a tag in the
 * corner of a card, and words that follow something (a count in a card's label and in the rail's badge, read again by `app.menu.refresh()`).
 * A build that wants the statistics, help and settings icons in the header on every width says `setUtilityPlace('header')` once, before the
 * title screen is built; the cards here open those pages with `openStatistics` and `openHelp`. `setTickerPlace('brand')` (also once, before the screen is
 * built) moves the ticker of tips into the wordmark's line; `'foot'` puts it over the foot and `'none'` leaves it out, and `titleTicker(app)` builds one
 * for a page or a part of an extension to place. `setTitleFootPlace('rail')` does the same for the credits and the language switch: it stands them at the bottom of the rail, or with `'none'` leaves the foot out. A part as small as an icon says `phone: 'icons'` in what it returns, to stay in the wordmark's line
 * on a phone.
 *
 * Style it with the names the title screen keeps, for example `[data-entry="example-title-shape"] { --entry-accent: #7fe3cf }`
 * or `[data-part="brand"] { --wordmark-size: 64px }`.
 */
export default defineExtension({
  id: 'example-title-shape',
  title: { de: 'Werkstatt', en: 'Workshop' },
  description: { de: 'Ein Kopfteil, Blöcke mit Überschriften und eine Marke an einer Karte.', en: 'A header part, blocks with headings and a tag on a card.' },
  header: {
    order: 10,
    // Built each time the title screen is built: texts are read here, and `update` draws them again on `app.menu.refresh()`.
    part: (app) => {
      const el = h('span.example-plays', null, '');
      const draw = (): void => {
        el.textContent = pick({ de: `${plays} Flüge`, en: `${plays} flights` });
      };
      draw();
      return {
        el,
        // A button in the header: it stands in the keyboard and controller navigation with the others.
        items: [{ kind: 'action', label: pick({ de: 'Hilfe', en: 'Help' }), run: () => openHelp(app) }],
        update: draw,
      };
    },
  },
  section: {
    title: { de: 'Werkstatt', en: 'Workshop' },
    order: 18,
    // The rail's badge is read again on every refresh too.
    badge: () => ({ de: `${plays}`, en: `${plays}` }),
    blocks: [
      {
        title: { de: 'Modi', en: 'Modes' },
        items: (app) => [
          {
            kind: 'action',
            label: pick({ de: 'Klassisch', en: 'Classic' }),
            hint: pick({ de: 'Der Klassiker', en: 'The classic' }),
            icon: () => modeArt('classic'),
            // A tag in a corner of the card; `badgeTone` is 'accent', 'online' or 'muted'.
            badge: pick({ de: 'neu', en: 'new' }),
            badgeTone: 'online',
            run: () => app.menu.push(prepareModeScreen(app, 'classic')),
          },
          {
            kind: 'action',
            label: pick({ de: 'Ereignishorizont', en: 'Event Horizon' }),
            hint: pick({ de: 'Mit schwarzem Loch', en: 'With a black hole' }),
            icon: () => modeArt('horizon'),
            run: () => app.menu.push(prepareModeScreen(app, 'horizon')),
          },
        ],
      },
      {
        title: { de: 'Mehr', en: 'More' },
        layout: 'strips',
        items: (app) => [
          {
            kind: 'action',
            // A label that follows what it counts.
            label: () => pick({ de: `Flug zählen (${plays})`, en: `Count a flight (${plays})` }),
            hint: pick({ de: 'Erhöht die Zahl im Kopf', en: 'Raises the number in the header' }),
            icon: () => modeArt('quick'),
            run: () => {
              plays++;
              app.menu.refresh();
            },
          },
          { kind: 'action', label: pick({ de: 'Statistik', en: 'Statistics' }), hint: pick({ de: 'Öffnet die Statistik', en: 'Opens the statistics' }), icon: () => modeArt('daily'), run: () => openStatistics(app) },
        ],
      },
    ],
  },
});
