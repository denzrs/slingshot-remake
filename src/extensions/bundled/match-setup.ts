import { ClassicMatch, crewSection, defineExtension, h, localized, menuGroup, menuPage, type App, type MenuItem, type Screen, type Settings } from '../api';

/**
 * Example of a page that sets up a match of its own: an entry in the menu's left rail whose page picks a rule, shows the crew
 * panel of the game's own setup page (`crewSection`) and starts a match of a subclass of `ClassicMatch` with `app.startMatch`.
 * The match plays by the player's own seats, and stays on this device like every match started this way. Switch it on with
 * `?ext=match-setup`.
 */

/** How hard the planets pull, from the page's choice. */
export const PULLS = [0.5, 1, 2] as const;
export type Pull = (typeof PULLS)[number];

/** Classic's duel on a field whose planets all pull `pull` times as hard. */
export class PlanetPullMatch extends ClassicMatch {
  constructor(settings: Settings, private readonly pull: number, seed?: number) {
    super(settings, { seed });
  }

  startRound(): void {
    super.startRound();
    for (const planet of this.world.planets) planet.mass *= this.pull;
  }
}

/** The match this page plays: built from the settings the app hands over (a copy of the player's own), and started like any other. */
export function makeMatch(pull: number, seed?: number): (settings: Settings) => PlanetPullMatch {
  return (settings) => {
    const match = new PlanetPullMatch(settings, pull, seed);
    match.newMatch();
    return match;
  };
}

const TITLE = { de: 'Eigenes Match', en: 'Custom match' };
const label = (de: string, en: string) => localized({ de, en });

function setupPage(app: App): Screen {
  let pull: Pull = 1;
  const crew = crewSection(app);
  const items: MenuItem[] = [
    {
      kind: 'segmented', section: 'rules', label: label('Anziehung der Planeten', 'Pull of the planets'),
      options: PULLS.map((value) => ({ value, label: `${value}×` })),
      get: () => pull, set: (value) => { pull = value as Pull; },
    },
    crew.item,
    { kind: 'action', section: 'actions', label: label('Zurück', 'Back'), run: () => app.menu.back() },
    {
      kind: 'action', section: 'actions', primary: true, label: label('Starten', 'Start'),
      run: () => app.startMatch(makeMatch(pull), { newGame: () => app.menu.push(() => setupPage(app)), title: TITLE }),
    },
  ];
  return {
    build: () => menuPage({
      title: localized(TITLE),
      intro: label('Wähle eine Regel, prüfe die Mannschaft und leg los.', 'Pick a rule, check the crew and start.'),
      body: [menuGroup(label('Regel', 'Rule'), 'rules')],
      aside: [crew.el],
      footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
    }),
    items,
    focusItem: items.length - 1,
    update: () => crew.update(),
  };
}

export default defineExtension({
  id: 'match-setup',
  title: { de: 'Eigenes Match', en: 'Custom match' },
  description: {
    de: 'Eine Seite, die eine Regel wählt, die Mannschaft zeigt und ein eigenes Match startet.',
    en: 'A page that picks a rule, shows the crew and starts a match of its own.',
  },
  optIn: true,
  page: {
    hint: { de: 'Ein Match mit einer Regel deiner Wahl', en: 'A match with a rule of your choice' },
    open: setupPage,
  },
});
