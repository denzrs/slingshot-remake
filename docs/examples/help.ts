import { defineExtension } from '../../src/extensions/api';

/** A help page: a chapter of the help screen, with a paragraph and a list. */
export default defineExtension({
  id: 'example-help',
  title: { de: 'Beispiel-Hilfe', en: 'Example help' },
  description: { de: 'Eine Hilfeseite zu den Beispiel-Erweiterungen.', en: 'A help page about the example extensions.' },
  helpPages: [{
    id: 'about',
    title: { de: 'Beispiele', en: 'Examples' },
    body: [
      { kind: 'paragraph', text: { de: 'Diese Seite kommt von einer Erweiterung, die nur eine Hilfeseite mitbringt.', en: 'This page comes from an extension that brings nothing but a help page.' } },
      { kind: 'list', items: [
        { de: 'Lobschuss: ein Power-up.', en: 'Lob shot: a power-up.' },
        { de: 'Aufwind: eine Anomalie.', en: 'Updraft: an anomaly.' },
      ] },
    ],
  }],
});
