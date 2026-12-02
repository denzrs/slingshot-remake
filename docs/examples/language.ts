import { defineExtension } from '../../src/extensions/api';

/** A language pack: a few menu texts in French; everything else shows in English. */
export default defineExtension({
  id: 'example-fr',
  title: { de: 'Französisch', en: 'French', fr: 'Français' },
  description: { de: 'Eine Sprache: ein Teil des Menüs auf Französisch.', en: 'A language: part of the menu in French.' },
  languages: [{
    id: 'fr',
    name: 'Français',
    locale: 'fr-FR',
    strings: { 'common.on': 'Activé', 'common.off': 'Désactivé', 'common.back': 'Retour', 'common.menu': 'Menu', 'common.settings': 'Réglages' },
  }],
});
