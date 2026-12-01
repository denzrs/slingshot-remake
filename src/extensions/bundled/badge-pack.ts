import { defineExtension } from '../registry';

/**
 * Example of cosmetics: an avatar, a tournament emblem, a room symbol and a room colour of your own. Each is SVG path data on a 24 × 24
 * grid (cut-outs are holes), tinted in the colour of whoever wears it, and a name in both languages. The pickers offer them beside the
 * game's own. Switch it on with `?ext=badge-pack`.
 *
 * Online, the relay's operator lists them (`EXTRA_AVATARS=badge-pack:fox`, `EXTRA_EMBLEMS=badge-pack:star`,
 * `EXTRA_ROOM_SYMBOLS=badge-pack:spark`, `EXTRA_ROOM_COLORS=badge-pack:sunset`) and other players see them: a client that does not
 * have the extension draws a neutral avatar of the game's in place of the fox (and is never turned away for it).
 */
export default defineExtension({
  id: 'badge-pack',
  title: { de: 'Abzeichen-Set', en: 'Badge pack' },
  description: {
    de: 'Ein Avatar, ein Turnier-Emblem, ein Raumsymbol und eine Raumfarbe, die andere Spieler online sehen.',
    en: 'An avatar, a tournament emblem, a room symbol and a room colour that other players see online.',
  },
  optIn: true,
  avatars: [
    {
      id: 'fox',
      name: { de: 'Fuchs', en: 'Fox' },
      paths: [
        'M2.5 3 8 7.2c1.2-.5 2.6-.7 4-.7s2.8.2 4 .7L21.5 3c.8 4 .6 8-1.4 11.4L12 21.5 3.9 14.4C1.9 11 1.7 7 2.5 3Z',
        'M7.2 11.8a1.3 1.5 0 1 0 2.6 0a1.3 1.5 0 1 0 -2.6 0Z',
        'M14.2 11.8a1.3 1.5 0 1 0 2.6 0a1.3 1.5 0 1 0 -2.6 0Z',
        'M10.6 17h2.8L12 18.6Z',
      ],
    },
  ],
  emblems: [
    {
      id: 'star',
      name: { de: 'Stern', en: 'Star' },
      paths: ['M12 2.5l2.6 5.7 6.2.7-4.6 4.2 1.3 6.1L12 16.1l-5.5 3.1 1.3-6.1-4.6-4.2 6.2-.7Z', 'M12 8.4l1 2.2 2.4.3-1.8 1.6.5 2.4-2.1-1.2-2.1 1.2.5-2.4-1.8-1.6 2.4-.3Z'],
    },
  ],
  roomSymbols: [
    {
      id: 'spark',
      name: { de: 'Funke', en: 'Spark' },
      paths: ['M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z'],
    },
  ],
  roomColors: [{ id: 'sunset', name: { de: 'Abendrot', en: 'Sunset' }, color: '#ff7a45' }],
});
