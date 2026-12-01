import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPack, placeholders, type LanguagePack } from '../../src/platform/language-pack';
import { checkLanguage, fmt, fmtInt, fmtNum, getLang, getLangCode, hasLanguage, intlLocale, isLangCode, languages, pick, registerLanguage, setLang, t, tn, unregisterLanguage, untranslatedKeys, wantedLang } from '../../src/platform/i18n';
import { localized } from '../../src/extensions/text';

const pack = (extra: Partial<LanguagePack> = {}): LanguagePack => ({ id: 'nl', name: 'Nederlands', locale: 'nl-NL', strings: { 'common.back': 'Terug', 'players.player': 'Speler {n}' }, ...extra });

beforeEach(() => setLang('de'));
afterEach(() => {
  unregisterLanguage('nl');
  unregisterLanguage('pl');
  setLang('de');
});

describe('a language pack', () => {
  it('is offered beside German and English, under its own name', () => {
    expect(languages().map((l) => l.id)).toEqual(['de', 'en']);
    expect(registerLanguage(pack()).problems).toEqual([]);
    expect(languages()).toEqual([{ id: 'de', name: 'Deutsch' }, { id: 'en', name: 'English' }, { id: 'nl', name: 'Nederlands' }]);
    expect(hasLanguage('nl')).toBe(true);
  });

  it('speaks its own texts and falls back to English for the rest, never a raw key', () => {
    registerLanguage(pack());
    setLang('nl');
    expect(getLangCode()).toBe('nl');
    expect(t('common.back')).toBe('Terug');
    expect(t('players.player', { n: 2 })).toBe('Speler 2');
    // 'common.language' is not in the pack: English, and certainly not the key.
    expect(t('common.language')).toBe('Language');
    setLang('en');
    expect(t('common.back')).toBe('Back');
    setLang('de');
    expect(t('common.back')).toBe('Zurück');
  });

  it('stands in for English where the game picks between German and English', () => {
    registerLanguage(pack());
    setLang('nl');
    expect(getLang()).toBe('en');
    setLang('de');
    expect(getLang()).toBe('de');
  });

  it('leaves out a text whose placeholders differ from the English one, and says so', () => {
    const report = registerLanguage(pack({ strings: { 'players.player': 'Speler', 'players.move': 'Verplaats {naam}', 'common.back': 'Terug' } }));
    expect(report.warnings.join(' ')).toContain('players.player');
    expect(report.warnings.join(' ')).toContain('players.move');
    setLang('nl');
    expect(t('players.player', { n: 1 })).toBe('Player 1');
    expect(t('common.back')).toBe('Terug');
  });

  it('names the keys the game does not know as one list, and keeps the rest', () => {
    const report = registerLanguage(pack({ strings: { 'common.back': 'Terug', 'no.such.key': 'x', 'another.one': 'y' } as LanguagePack['strings'] }));
    expect(report.problems).toEqual([]);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toContain('no.such.key, another.one');
    setLang('nl');
    expect(t('common.back')).toBe('Terug');
  });

  it('is refused when it is not well formed', () => {
    expect(registerLanguage(pack({ id: 'de' })).problems[0]).toContain('built in');
    expect(registerLanguage(pack({ id: 'Dutch' })).problems[0]).toContain('short lower case code');
    expect(registerLanguage(pack({ name: ' ' })).problems[0]).toContain('name');
    expect(registerLanguage(pack({ direction: 'rtl' as 'ltr' })).problems[0]).toContain('left to right');
    expect(registerLanguage(pack({ locale: 'not a locale' })).problems[0]).toContain('locale');
    expect(registerLanguage(pack({ fonts: [{ family: 'body', url: '/f.woff2', unicodeRange: 'cyrillic' }] })).problems[0]).toContain('unicodeRange');
    expect(languages()).toHaveLength(2);
  });

  it('is refused when its id is taken', () => {
    expect(registerLanguage(pack()).problems).toEqual([]);
    expect(registerLanguage(pack()).problems[0]).toContain('taken');
    expect(checkLanguage(pack()).problems[0]).toContain('taken');
  });

  it('counts what is still English', () => {
    registerLanguage(pack());
    const missing = untranslatedKeys('nl')!;
    expect(missing).not.toContain('common.back');
    expect(missing).toContain('common.language');
    expect(untranslatedKeys('xx')).toBeNull();
  });
});

describe('the language that was saved', () => {
  it('is kept when this build lacks it, spoken in the browser language, and takes effect when the pack is registered', () => {
    setLang('nl');
    expect(wantedLang()).toBe('nl');
    expect(getLangCode()).not.toBe('nl');
    expect(t('common.back')).toBe(getLangCode() === 'de' ? 'Zurück' : 'Back');
    registerLanguage(pack());
    expect(getLangCode()).toBe('nl');
    expect(t('common.back')).toBe('Terug');
  });

  it('goes back to the browser language when the pack goes', () => {
    registerLanguage(pack());
    setLang('nl');
    unregisterLanguage('nl');
    expect(getLangCode()).not.toBe('nl');
    expect(wantedLang()).toBe('nl');
  });

  it('can be a code a pack may bring later', () => {
    expect(isLangCode('nl')).toBe(true);
    expect(isLangCode('pt-br')).toBe(true);
    expect(isLangCode('Dutch')).toBe(false);
    expect(isLangCode(5)).toBe(false);
  });
});

describe('numbers and counts', () => {
  it('follow the pack\'s locale', () => {
    registerLanguage(pack());
    setLang('nl');
    expect(fmt(12.5, 2)).toBe('12,50');
    expect(fmtNum(1.25)).toBe('1,25');
    expect(fmtInt(7420)).toBe(new Intl.NumberFormat('nl-NL').format(7420));
    expect(intlLocale()).toBe('nl-NL');
    setLang('en');
    expect(fmt(12.5, 2)).toBe('12.50');
    expect(intlLocale()).toBe('en-US');
    setLang('de');
    expect(fmt(12.5, 2)).toBe('12,50');
    expect(fmtInt(7420)).toBe('7.420');
  });

  it('takes the pack\'s own decimal separator and whole-number format when it gives them', () => {
    registerLanguage(pack({ format: { decimal: '·', integer: (n) => `#${n}` } }));
    setLang('nl');
    expect(fmt(1.5, 1)).toBe('1·5');
    expect(fmtInt(3)).toBe('#3');
  });

  it('pick the form of a count by the pack\'s rules, with forms of its own for languages that have more than two', () => {
    registerLanguage({
      id: 'pl', name: 'Polski', locale: 'pl-PL',
      strings: { 'lineup.human.one': 'człowiek', 'lineup.human.other': 'ludzi', 'lineup.human.few': 'ludzi (few)', 'lineup.human.many': 'ludzi (many)' },
    });
    setLang('pl');
    expect(tn('lineup.human', 1)).toBe('człowiek');
    expect(tn('lineup.human', 3)).toBe('ludzi (few)');
    expect(tn('lineup.human', 5)).toBe('ludzi (many)');
    // No `.few` for this key: its `.other`, which is English here.
    expect(tn('lineup.cpu', 3)).toBe('CPUs');
    setLang('de');
    expect(tn('lineup.human', 3)).toBe('Menschen');
  });

  it('use a count rule the pack gives', () => {
    registerLanguage(pack({ strings: { 'lineup.human.one': 'mens', 'lineup.human.other': 'mensen' }, plural: () => 'one' }));
    setLang('nl');
    expect(tn('lineup.human', 7)).toBe('mens');
  });
});

describe('texts in several languages', () => {
  it('are read in the language in force, then English, then German', () => {
    registerLanguage(pack());
    const text = { de: 'Schuss', en: 'Shot', nl: 'Schot' };
    setLang('nl');
    expect(pick(text)).toBe('Schot');
    expect(localized(text)).toBe('Schot');
    expect(localized({ de: 'Schuss', en: 'Shot' })).toBe('Shot');
    setLang('de');
    expect(localized(text)).toBe('Schuss');
    expect(localized(text, 'nl')).toBe('Schot');
    expect(localized(text, 'tr')).toBe('Shot');
    expect(pick({ de: 'nur de', en: '' })).toBe('nur de');
    expect(localized(text, 'constructor')).toBe('Shot');
  });
});

describe('what a pack is checked against', () => {
  it('reads placeholders as the lookup does', () => {
    expect(placeholders('{yes} / {needed} JA {yes}')).toEqual(['needed', 'yes']);
    expect(placeholders('none')).toEqual([]);
  });

  it('compares a plural form beyond one and other with the .other text', () => {
    const english = { 'lineup.human.other': '{n} humans', 'lineup.human.one': '{n} human' };
    const checked = checkPack({ id: 'pl', name: 'Polski', strings: { 'lineup.human.few': '{n} ludzi', 'lineup.human.many': 'ludzi' } as LanguagePack['strings'] }, english, new Set());
    expect(checked.extra).toEqual({ 'lineup.human.few': '{n} ludzi' });
    expect(checked.badPlaceholders).toEqual(['lineup.human.many']);
  });

  it('reports empty texts', () => {
    const checked = checkPack({ id: 'nl', name: 'N', strings: { 'common.back': ' ' } }, { 'common.back': 'Back' }, new Set());
    expect(checked.empty).toEqual(['common.back']);
  });
});

describe('the page', () => {
  beforeEach(() => vi.stubGlobal('document', { documentElement: {}, querySelector: () => null, querySelectorAll: () => [] }));
  afterEach(() => vi.unstubAllGlobals());

  it('says its language in the lang attribute', async () => {
    const { applyStaticTexts } = await import('../../src/platform/i18n');
    registerLanguage(pack());
    setLang('nl');
    applyStaticTexts();
    expect((document.documentElement as { lang?: string }).lang).toBe('nl');
  });
});
