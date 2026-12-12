import { getLang, getLangCode, type Lang } from '../../platform/i18n';
import type { PrivacySection } from './privacy-text';

/** One legal page's text in one language: the line under the title, and the sections. Lines and links are as in `PrivacySection`. */
export interface LegalPage {
  updated: string;
  sections: PrivacySection[];
}

/** A page in several languages: German and English always, any other language by its code. A language the text lacks reads in English, then German. */
export interface LegalText {
  de: LegalPage;
  en: LegalPage;
  [lang: string]: LegalPage | undefined;
}

/** Which of the game's legal pages a build replaces. */
export interface LegalPages {
  privacy?: LegalText;
  terms?: LegalText;
}

const none: LegalPages = {};
let pages: LegalPages = none;

/**
 * Lets a build that embeds the game show its own privacy page and terms page in place of the game's: the whole text, not a
 * patch of it. A page that is not given keeps the game's own. The address, the footer link and the layout stay; only the text changes.
 */
export function setLegalPages(next: LegalPages): void {
  pages = next;
}

export function resetLegalPages(): void {
  pages = none;
}

/** The text of a page in the language in force: the build's own if it set one, else the game's. */
export function legalPage(kind: keyof LegalPages, own: Record<Lang, LegalPage>): LegalPage {
  const text = pages[kind];
  if (!text) return own[getLang()];
  const code = getLangCode();
  return (Object.hasOwn(text, code) ? text[code] : undefined) ?? text.en ?? text.de;
}
