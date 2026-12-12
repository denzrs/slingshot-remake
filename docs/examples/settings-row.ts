import { defineExtension, extensionStore, segmentedRow } from '../../src/extensions/api';

/** What the player chose, kept on this device under the extension's own key. */
type Show = 'always' | 'end';
const store = extensionStore<{ show: Show }>('example-counter', {
  version: 1,
  fallback: () => ({ show: 'always' }),
  check: (value): value is { show: Show } => !!value && typeof value === 'object' && ['always', 'end'].includes((value as { show: string }).show),
});

/** A row on the settings page: "Show counter in the game: Always / At the end only", under Display. */
export default defineExtension({
  id: 'example-counter',
  title: { de: 'Zähler', en: 'Counter' },
  description: { de: 'Eine Einstellung für die Einstellungsseite.', en: 'A setting for the settings page.' },
  settingsRows: [{
    id: 'show',
    group: 'display',
    // Built each time the page is built, so the texts follow the language and the value is the one in the store.
    item: () => segmentedRow({
      store,
      label: { de: 'Zähler im Spiel zeigen', en: 'Show counter in the game' },
      options: [
        { value: 'always', label: { de: 'Immer', en: 'Always' } },
        { value: 'end', label: { de: 'Nur am Ende', en: 'At the end only' } },
      ],
      read: (stored) => stored.show,
      write: (stored, show: Show) => ({ ...stored, show }),
    }),
  }],
});
