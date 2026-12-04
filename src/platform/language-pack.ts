import type { Key } from './i18n';

/**
 * A language beyond German and English, brought by an extension (`registerLanguage` in `i18n.ts`). The built-in tables stay as
 * they are, typed by `Key`; a pack is partial: what it lacks is English, never a raw key. This file is the pure part (what a pack
 * is, what is wrong with one, which fonts it brings); `i18n.ts` holds the registry and `t()`.
 */

/** The forms a language can need for a count. German and English use `one` and `other`, the keys the tables have. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/** The keys that come as `.one` / `.other` pairs; a pack may add the other forms of its language (`.few`, `.many`, …). */
export type PluralBase = 'gallery.presets.count' | 'lineup.human' | 'lineup.cpu' | 'over.after' | 'daily.targets' | 'daily.shots' | 'daily.days' | 'stats.rounds' | 'stats.players' | 'stats.points';
export type ExtraPluralKey = `${PluralBase}.${Exclude<PluralCategory, 'one' | 'other'>}`;

/**
 * A font file a language brings for characters the game's own fonts lack. It is declared under the family it adds to (`body` is
 * B612, `display` Big Shoulders Stencil Display, `mono` B612 Mono) with a `unicodeRange`, so it is used only for the characters
 * in that range and never replaces a glyph the game's font has. It is fetched when the language is chosen.
 */
export interface LanguageFont {
  family: 'body' | 'display' | 'mono';
  /** The font file (woff2): `import url from './font.woff2'`. */
  url: string;
  /** Characters it covers, as in CSS: `'U+0400-04FF'`. Required, so a pack cannot cover the game's own letters. */
  unicodeRange: string;
  weight?: number | string;
  style?: 'normal' | 'italic';
}

export interface LanguagePack {
  /** A short lower case code (`nl`, `tr`, `pt-br`): what the language is saved as, and the `lang` of the page. Not `de` or `en`. */
  id: string;
  /** What the language is called in itself (`Nederlands`): the picker shows it so it can be found from any language. */
  name: string;
  /** Only left to right is supported. Right to left (Arabic, Hebrew) would need a mirrored layout, which the game has not. */
  direction?: 'ltr';
  /** The locale for dates and numbers (`nl-NL`); by default the id. */
  locale?: string;
  /** The texts, by the game's own keys; any key it lacks is English. A key the game does not know is left out and named on the console. */
  strings: Partial<Record<Key | ExtraPluralKey, string>>;
  /** The form a count takes (`'one'`, `'few'`, …); by default the locale's own rules (`Intl.PluralRules`). */
  plural?(n: number): PluralCategory;
  /** Numbers: the decimal separator and whole numbers with their thousands; by default the locale's. */
  format?: { decimal?: string; integer?(n: number): string };
  /** Fonts for the characters the game's own lack (Cyrillic, Greek, a few Latin letters). */
  fonts?: LanguageFont[];
}

/** The id of a language: lower case letters, then hyphen-separated lower case parts. */
export const LANGUAGE_ID = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;

const PLACEHOLDER = /\{(\w+)\}/g;
const EXTRA_PLURAL = /^(.+)\.(zero|two|few|many)$/;
const FAMILIES: Record<LanguageFont['family'], string> = { body: 'B612', display: 'Big Shoulders Stencil Display', mono: 'B612 Mono' };

/** The names of the `{placeholders}` in a text, each once, in order. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, i) => name === b[i]);

/** What a pack is made of once it was checked against the English table. */
export interface CheckedPack {
  /** What is wrong with the pack itself (empty when it can be registered). */
  problems: string[];
  /** The strings that are kept, by key. */
  strings: Record<string, string>;
  /** The extra plural forms (`lineup.human.few`), kept apart: the table has no such keys. */
  extra: Record<string, string>;
  /** Keys the game does not know. */
  unknownKeys: string[];
  /** Keys whose `{placeholders}` differ from the English text: the string is left out, so English shows. */
  badPlaceholders: string[];
  /** Keys given as something else than a text, or an empty one. */
  empty: string[];
}

export function checkPack(pack: LanguagePack, english: Readonly<Record<string, string>>, taken: ReadonlySet<string>): CheckedPack {
  const out: CheckedPack = { problems: [], strings: {}, extra: {}, unknownKeys: [], badPlaceholders: [], empty: [] };
  const id = typeof pack?.id === 'string' ? pack.id : '?';
  if (typeof pack?.id !== 'string' || !LANGUAGE_ID.test(pack.id)) out.problems.push(`language id "${id}" is not a short lower case code like nl or pt-br`);
  else if (pack.id === 'de' || pack.id === 'en') out.problems.push(`language ${id} is built in`);
  else if (taken.has(pack.id)) out.problems.push(`language ${id} is taken by another pack`);
  if (typeof pack?.name !== 'string' || !pack.name.trim()) out.problems.push(`language ${id} needs a name in itself`);
  if (pack?.direction !== undefined && pack.direction !== 'ltr') out.problems.push(`language ${id}: only left to right is supported`);
  if (pack?.locale !== undefined) {
    try {
      Intl.getCanonicalLocales(pack.locale);
    } catch {
      out.problems.push(`language ${id}: "${pack.locale}" is not a locale`);
    }
  }
  if (!pack?.strings || typeof pack.strings !== 'object') {
    out.problems.push(`language ${id} needs its strings`);
    return out;
  }
  if (pack.plural !== undefined && typeof pack.plural !== 'function') out.problems.push(`language ${id}: plural is not a function`);
  for (const font of pack.fonts ?? []) {
    if (!(font?.family in FAMILIES)) out.problems.push(`language ${id}: a font needs a family of body, display or mono`);
    else if (typeof font.url !== 'string' || !font.url) out.problems.push(`language ${id}: a ${font.family} font needs its url`);
    else if (typeof font.unicodeRange !== 'string' || !/^U\+[0-9A-Fa-f?]+(-[0-9A-Fa-f]+)?(\s*,\s*U\+[0-9A-Fa-f?]+(-[0-9A-Fa-f]+)?)*$/.test(font.unicodeRange.trim())) {
      out.problems.push(`language ${id}: a ${font.family} font needs a unicodeRange like U+0400-04FF`);
    }
  }
  for (const [key, text] of Object.entries(pack.strings)) {
    if (typeof text !== 'string' || !text.trim()) {
      out.empty.push(key);
      continue;
    }
    const base = Object.hasOwn(english, key) ? key : EXTRA_PLURAL.test(key) ? `${key.replace(EXTRA_PLURAL, '$1')}.other` : null;
    const reference = base !== null && Object.hasOwn(english, base) ? english[base] : null;
    if (reference === null) {
      out.unknownKeys.push(key);
      continue;
    }
    if (!same(placeholders(text), placeholders(reference))) {
      out.badPlaceholders.push(key);
      continue;
    }
    if (base === key) out.strings[key] = text;
    else out.extra[key] = text;
  }
  return out;
}

/** The keys of the English table a pack has no text for (or only one that was left out): what a translator still has to do. */
export function missingKeys(checked: Pick<CheckedPack, 'strings'>, english: Readonly<Record<string, string>>): string[] {
  return Object.keys(english).filter((key) => !Object.hasOwn(checked.strings, key));
}

/** One sentence per thing worth telling the console about a pack, empty when there is nothing. */
export function packReport(id: string, checked: CheckedPack): string[] {
  const lines: string[] = [];
  if (checked.unknownKeys.length) lines.push(`Language ${id}: ${checked.unknownKeys.length} keys the game does not know were left out: ${checked.unknownKeys.join(', ')}`);
  if (checked.badPlaceholders.length) lines.push(`Language ${id}: ${checked.badPlaceholders.length} texts have other {placeholders} than the English one and were left out: ${checked.badPlaceholders.join(', ')}`);
  if (checked.empty.length) lines.push(`Language ${id}: ${checked.empty.length} texts are empty and were left out: ${checked.empty.join(', ')}`);
  return lines;
}

/** The faces a language has added to the page, so they can be taken away when the language is left. */
const faces = new Map<string, FontFace[]>();

/** Adds the fonts of a language to the page (they load as the characters are needed) and takes the previous language's away. */
export function useLanguageFonts(id: string | null, fonts: readonly LanguageFont[] = []): void {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  for (const [other, list] of faces) {
    if (other === id) continue;
    for (const face of list) document.fonts.delete(face);
    faces.delete(other);
  }
  if (id === null || faces.has(id) || !fonts.length) return;
  const added = fonts.map((font) => {
    const face = new FontFace(FAMILIES[font.family], `url(${JSON.stringify(font.url)})`, {
      unicodeRange: font.unicodeRange,
      weight: String(font.weight ?? 400),
      style: font.style ?? 'normal',
      display: 'swap',
    });
    document.fonts.add(face);
    // Loaded now, not on first use: the field's text is drawn on a canvas, which does not ask for a font by itself.
    face.load().catch((error) => console.error(`Language ${id}: the font ${font.url} did not load`, error));
    return face;
  });
  faces.set(id, added);
}
