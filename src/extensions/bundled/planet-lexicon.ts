import { getLangCode } from '../../platform/i18n';
import { registeredPlanetStyleArts } from '../../render/planet-style-art';
import { registeredSunKinds } from '../../render/sun-kinds';
import { PLANET_TINTS } from '../../sim/world';
import { h, type Screen } from '../../ui/menu/menu';
import { menuPage } from '../../ui/menu/menu-page';
import { defineExtension } from '../registry';
import { localized } from '../text';
import './planet-lexicon.css';

/**
 * Example of a page: a card on the launcher that opens a page of the menu. This one lists the kinds of planet the game
 * draws, each with the colours it may be tinted. A page is a `Screen` like the game's own: the frame is `menuPage`, and
 * the actions at the foot are menu items. Switch it on with `?ext=planet-lexicon`. The kinds of world and sun that other extensions
 * added (`planetStyles`, `sunKinds`) are listed after the game's own, each with its hint.
 */

const KINDS = (Object.keys(PLANET_TINTS) as (keyof typeof PLANET_TINTS)[]).filter((kind) => kind !== 'star');

/** The kinds of world and sun that extensions added, with what each says of itself: nothing when no extension did. */
function extras(lang: string): HTMLElement[] {
  const styles = registeredPlanetStyleArts();
  const suns = registeredSunKinds();
  if (!styles.length && !suns.length) return [];
  const item = (name: string, hint: string, tints: readonly string[]) => h('li.lexicon__kind', { title: hint },
    h('span.lexicon__name', null, name),
    h('span.lexicon__tints', null, ...tints.map((tint) => h('span.lexicon__tint', { style: `background:${tint}`, title: tint }))),
  );
  return [
    h('h3.lexicon__heading', null, localized({ de: 'Von Erweiterungen', en: 'From extensions' }, lang)),
    h('ul.lexicon', null,
      ...styles.map((art) => item(localized(art.name, lang), localized(art.hint, lang), art.tints)),
      ...suns.map(({ kind, name, hint }) => item(`${localized(name, lang)} (${localized({ de: 'Sonne', en: 'sun' }, lang)})`, localized(hint, lang), kind.glows.map((glow) => glow[0]))),
    ),
  ];
}

export default defineExtension({
  id: 'planet-lexicon',
  title: { de: 'Planeten-Lexikon', en: 'Planet lexicon' },
  description: {
    de: 'Eine Seite mit allen Planetenarten und ihren Farben.',
    en: 'A page with every kind of planet and its colours.',
  },
  optIn: true,
  page: {
    hint: { de: 'Alle Planetenarten und ihre Farben', en: 'Every kind of planet and its colours' },
    open(app): Screen {
      const lang = getLangCode();
      return {
        build: () => menuPage({
          title: localized({ de: 'Planeten-Lexikon', en: 'Planet lexicon' }, lang),
          intro: localized({ de: 'So viele Arten von Planeten gibt es auf dem Spielfeld.', en: 'The kinds of planet that can turn up on the field.' }, lang),
          body: [
            h('ul.lexicon', null, ...KINDS.map((kind) => h('li.lexicon__kind', null,
              h('span.lexicon__name', null, kind),
              h('span.lexicon__tints', null, ...PLANET_TINTS[kind].map((tint) => h('span.lexicon__tint', { style: `background:${tint}`, title: tint }))),
            ))),
            ...extras(lang),
          ],
          footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
        }),
        items: [{ kind: 'action', section: 'actions', label: localized({ de: 'Zurück', en: 'Back' }, lang), primary: true, run: () => app.menu.back() }],
      };
    },
  },
});
