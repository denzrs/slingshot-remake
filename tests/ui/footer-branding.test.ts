import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../src/platform/i18n';
import { creditsBadge } from '../../src/ui/screens/credits';
import { coffeeShown, footerCredit, resetFooterBranding, setFooterBranding } from '../../src/ui/screens/footer-branding';
import { privacyText } from '../../src/ui/screens/privacy-text';
import { FakeElement } from '../fake-dom';

const creditLine = (): FakeElement => (creditsBadge() as unknown as FakeElement).all('credits__line')[0];
const privacyBody = (lang: 'de' | 'en', coffee?: boolean): string => JSON.stringify(privacyText(lang, coffee));

describe('the footer of a build that embeds the game', () => {
  beforeEach(() => {
    // The heart is an SVG element made with `createElementNS`; the privacy and terms links read the page's path.
    vi.stubGlobal('location', { pathname: '/' });
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag), createElementNS: (_ns: string, tag: string) => new FakeElement(tag) });
    setLang('en');
  });
  afterEach(() => {
    resetFooterBranding();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    setLang('de');
  });

  it('keeps the game\'s own credit line when nothing is set', () => {
    expect(footerCredit()).toBeNull();
    expect(creditLine().textContent).toContain('made with');
    expect(creditLine().textContent).toContain('by denzrs & matthias-Q');
    setLang('de');
    expect(creditLine().textContent).toContain('mit');
    expect(creditLine().textContent).toContain('von denzrs & matthias-Q');
  });

  it('shows the credit of the build in place of the whole line, in both languages and after a switch', () => {
    setFooterBranding({ credit: { de: 'Ausgabe von Beispiel', en: 'An edition by Example' } });
    expect(creditLine().textContent).toBe('An edition by Example');
    expect(creditLine().children).toEqual(['An edition by Example']);
    setLang('de');
    expect(creditLine().textContent).toBe('Ausgabe von Beispiel');
    setLang('en');
    expect(creditLine().textContent).toBe('An edition by Example');
  });

  it('keeps the version tag and the privacy and terms links under a credit of its own', () => {
    setFooterBranding({ credit: { de: 'x', en: 'x' } });
    const badge = creditsBadge() as unknown as FakeElement;
    expect(badge.all('credits__tag')).toHaveLength(1);
    expect(badge.all('launcher__privacy')).toHaveLength(2);
  });

  it('goes back to the game\'s own after a reset', () => {
    setFooterBranding({ credit: { de: 'x', en: 'x' }, coffee: false });
    resetFooterBranding();
    expect(footerCredit()).toBeNull();
    expect(creditLine().textContent).toContain('made with');
  });

  describe('the coffee link', () => {
    it('is shown where the build has a URL for it, as before', () => {
      vi.stubEnv('VITE_COFFEE_URL', 'https://example.test/coffee');
      expect(coffeeShown()).toBe(true);
      setFooterBranding({ credit: { de: 'x', en: 'x' } });
      expect(coffeeShown()).toBe(true);
      setFooterBranding({ coffee: true });
      expect(coffeeShown()).toBe(true);
    });

    it('is left out when the build asks, even with a URL set', () => {
      vi.stubEnv('VITE_COFFEE_URL', 'https://example.test/coffee');
      setFooterBranding({ coffee: false });
      expect(coffeeShown()).toBe(false);
    });

    it('is never shown without a URL, whatever is asked', () => {
      vi.stubEnv('VITE_COFFEE_URL', '');
      expect(coffeeShown()).toBe(false);
      setFooterBranding({ coffee: true });
      expect(coffeeShown()).toBe(false);
    });
  });

  describe('the privacy text', () => {
    it('names the coffee link where it is shown, in both languages', () => {
      expect(privacyBody('de', true)).toContain('etwa zu „Buy me a coffee“ oder GitHub, laden nichts nach');
      expect(privacyBody('en', true)).toContain('such as \\"Buy me a coffee\\" or GitHub, load nothing');
    });

    it('leaves it out where it is not, and the rest of the sentence still reads', () => {
      expect(privacyBody('de', false)).not.toContain('coffee');
      expect(privacyBody('en', false)).not.toContain('coffee');
      expect(privacyBody('de', false)).toContain('Links im Menü, etwa zu GitHub, laden nichts nach. Erst wenn du sie anklickst');
      expect(privacyBody('en', false)).toContain('Links in the menu, such as GitHub, load nothing. Only when you click them');
    });

    it('follows the footer of the build when no choice is passed', () => {
      vi.stubEnv('VITE_COFFEE_URL', 'https://example.test/coffee');
      expect(privacyBody('en')).toContain('coffee');
      setFooterBranding({ coffee: false });
      expect(privacyBody('en')).not.toContain('coffee');
      expect(privacyBody('de')).not.toContain('coffee');
    });

    it('differs only in that one sentence', () => {
      const strip = (text: string): string => text.replace(/„Buy me a coffee“ oder /, '').replace(/\\"Buy me a coffee\\" or /, '');
      for (const lang of ['de', 'en'] as const) expect(strip(privacyBody(lang, true))).toBe(privacyBody(lang, false));
    });
  });
});
