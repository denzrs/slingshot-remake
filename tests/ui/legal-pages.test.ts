import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../src/platform/i18n';
import { legalPage, resetLegalPages, setLegalPages, type LegalPage } from '../../src/ui/screens/legal-pages';
import { PRIVACY_TEXT } from '../../src/ui/screens/privacy-text';
import { TERMS_TEXT } from '../../src/ui/screens/terms-text';
import { privacyScreen } from '../../src/ui/screens/privacy';
import { termsScreen } from '../../src/ui/screens/terms';
import type { App } from '../../src/ui/screens';
import { FakeElement } from '../fake-dom';

const page = (title: string): LegalPage => ({ updated: `updated ${title}`, sections: [{ title, body: [`body of ${title}`] }] });
const own = { de: page('de'), en: page('en') };

describe('the legal pages of a build that embeds the game', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => {
    resetLegalPages();
    vi.unstubAllGlobals();
    setLang('de');
  });

  it('are the game\'s own text when nothing is set', () => {
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(PRIVACY_TEXT.en);
    expect(legalPage('terms', TERMS_TEXT)).toBe(TERMS_TEXT.en);
    setLang('de');
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(PRIVACY_TEXT.de);
  });

  it('are the build\'s text in place of the whole page, in both languages and after a switch', () => {
    const mine = { de: page('meine'), en: page('mine') };
    setLegalPages({ privacy: mine });
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(mine.en);
    setLang('de');
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(mine.de);
  });

  it('replace one page and leave the other as the game has it', () => {
    setLegalPages({ privacy: own });
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(own.en);
    expect(legalPage('terms', TERMS_TEXT)).toBe(TERMS_TEXT.en);
    setLegalPages({ terms: own });
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(PRIVACY_TEXT.en);
    expect(legalPage('terms', TERMS_TEXT)).toBe(own.en);
  });

  it('read English where the language in force is not one the text has', () => {
    vi.stubGlobal('document', { documentElement: { lang: '' }, querySelector: () => null, querySelectorAll: () => [] });
    // No French pack is registered, so the language in force stays English: the text falls to its `en`.
    setLegalPages({ privacy: { ...own, fr: page('fr') } });
    setLang('fr');
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(own.en);
  });

  it('are the game\'s own again after a reset', () => {
    setLegalPages({ privacy: own, terms: own });
    resetLegalPages();
    expect(legalPage('privacy', PRIVACY_TEXT)).toBe(PRIVACY_TEXT.en);
    expect(legalPage('terms', TERMS_TEXT)).toBe(TERMS_TEXT.en);
  });

  describe('on their pages', () => {
    beforeEach(() => {
      vi.stubGlobal('location', { pathname: '/privacy/', assign: () => undefined });
      vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag), createElementNS: (_ns: string, tag: string) => new FakeElement(tag) });
    });
    const articleOf = (build: () => HTMLElement): string => (build() as unknown as FakeElement).textContent;

    it('show the build\'s text, and only that', () => {
      setLegalPages({ privacy: own, terms: { de: page('Bedingungen'), en: page('Terms') } });
      const privacy = articleOf(privacyScreen({} as App).build);
      expect(privacy).toContain('body of en');
      expect(privacy).not.toContain('GitHub');
      expect(articleOf(termsScreen({} as App).build)).toContain('body of Terms');
    });
  });
});
