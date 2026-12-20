/**
 * What a stylesheet of an extension may go by on the title screen. The class names of the screen are internal and may change; these names are kept
 * (`tests/ui/title-shape.test.ts` lists them against the screen, and `docs/extensions.md` describes each).
 */

/** The values of `data-part`, each on the element named in the comment. */
export const TITLE_SCREEN_PARTS = {
  /** The whole title screen's frame (the header, the body and the foot). */
  launcher: 'the frame',
  /** The header: the wordmark, the parts of the extensions, the phone's icons, the room and (by default) the ticker. */
  header: 'the header',
  /** The line of the wordmark, the parts of the extensions and the icons. */
  brand: 'the brand line',
  /** The wordmark; `--wordmark-size` sets its type size. */
  wordmark: 'the wordmark',
  /** The ticker of tips and facts, wherever it stands (`setTickerPlace`), and the one `titleTicker` builds. */
  ticker: 'the ticker',
  /** The box that holds the parts of the extensions (only when there is one). */
  'header-parts': 'the parts of the extensions in the header',
  /** One part of an extension, which also carries `data-entry` (the extension's id). */
  'header-part': 'one part',
  /** The rail on the left. */
  rail: 'the rail',
  /** The area to the right of the rail: the head, then the cards. */
  content: 'the content area',
  /** The small line, the title and the switch of places over the cards. */
  'content-head': 'the head of the content area',
  /** The box of the blocks of a place (only for a place that gives `blocks`). */
  blocks: 'the blocks of a place',
  /** One block: its heading and its cards; `data-layout` is `cards` or `strips`. */
  block: 'a block',
  /** The heading of a block. */
  'block-title': 'the heading of a block',
  /** A row of cards: a place's cards, or the cards of a block with the layout `cards`. */
  cards: 'a row of cards',
  /** A row of strips: a place's strips, or the cards of a block with the layout `strips`. */
  strips: 'a row of strips',
  /** The box that holds the element of a section's `panel`; `data-panel` is the section's id. */
  panel: 'the panel of a section',
  /** The line of the header that holds the way back to a kept room (`setKeepRoomInMenu`). */
  'room-badge': 'the room line',
  /** The foot: the keys, the language, the credits. */
  foot: 'the foot',
  /** The block at the bottom of the rail with the credits and the language switch (`setTitleFootPlace('rail')`); only there, and not on a phone's width. */
  'rail-foot': 'the foot of the rail',
} as const;

export type TitleScreenPart = keyof typeof TITLE_SCREEN_PARTS;

/**
 * The attributes of a row of the rail, a tab of a phone and a card. `data-entry` is the id of the extension (a section's cards and its rail entry
 * carry the same) or of the game's own entry (`local`, `online`, `stats`, `help`, `settings`, a mode); `data-kind` is the kind of the rail entry it
 * stands for (`half`, `section`, `page`, `utility`); `data-size="small"` is set on an entry whose extension asked for `size: 'small'`.
 */
export const TITLE_SCREEN_ATTRIBUTES = ['data-part', 'data-entry', 'data-kind', 'data-size', 'data-layout'] as const;

/** The values of `data-kind`. */
export const TITLE_SCREEN_KINDS = ['half', 'section', 'page', 'utility'] as const;

/** The custom properties that may be set on any element of the title screen, such as `[data-entry="my-ext"] { --entry-accent: #7fe3cf }`. */
export const TITLE_SCREEN_PROPERTIES = {
  '--entry-accent': 'the accent colour of an entry: its selected row in the rail, its badge, the selected card',
  '--rail-size': 'the type size of the rows of the rail',
  '--rail-row-height': 'the least height of a row of the rail',
  '--card-radius': 'the radius of the corners of a card',
  '--wordmark-size': 'the type size of the wordmark; unset, the game\'s own size for the window',
} as const;
