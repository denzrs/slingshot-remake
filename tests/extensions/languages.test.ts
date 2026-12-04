import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { loadSettings, saveSettings } from '../../src/data/settings-store';
import language from '../../src/extensions/bundled/language-nl';
import { ExtensionHost } from '../../src/extensions/host';
import { enabledExtensions, problemsWith } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';
import { powerUpName, unregisterPowerUpLook } from '../../src/render/powerup-art';
import { FONTS } from '../../src/sim/config';
import { unregisterPowerUp } from '../../src/sim/powerups';
import { getLangCode, languages, setLang, t, unregisterLanguage, untranslatedKeys } from '../../src/platform/i18n';
import type { App } from '../../src/ui/screens';
import type { LauncherContext } from '../../src/ui/screens/launcher-entries';

const both = (text: string) => ({ de: text, en: text });
const withLanguage = (extra: Partial<Extension> = {}): Extension => ({ id: 'dutch', title: both('Dutch'), description: both('Dutch'), languages: [{ id: 'nl', name: 'Nederlands', strings: { 'common.back': 'Terug' } }], ...extra });

afterEach(() => {
  unregisterLanguage('nl');
  setLang('de');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an extension that brings a language', () => {
  it('does something, so it needs nothing else', () => {
    expect(problemsWith(withLanguage())).toEqual([]);
  });

  it('is left out when its language is not well formed', () => {
    const problems = problemsWith(withLanguage({ languages: [{ id: 'NL', name: 'x', strings: {} }] }));
    expect(problems.join(' ')).toContain('short lower case code');
    expect(problemsWith(withLanguage({ languages: [{ id: 'nl', name: 'x', direction: 'rtl' as 'ltr', strings: {} }] })).join(' ')).toContain('left to right');
  });

  it('is still on when a text of its language is wrong: only that text is left out, with a list on the console', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const extension = withLanguage({ languages: [{ id: 'nl', name: 'Nederlands', strings: { 'common.back': 'Terug', 'nope.one': 'a', 'nope.two': 'b', 'players.player': 'Speler' } as never }] });
    expect(enabledExtensions([extension])).toHaveLength(1);
    new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
    const lines = error.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes('nope.one, nope.two'))).toBe(true);
    expect(lines.some((line) => line.includes('players.player'))).toBe(true);
    setLang('nl');
    expect(t('common.back')).toBe('Terug');
    expect(t('players.player', { n: 3 })).toBe('Player 3');
  });

  it('puts its language into the picker when the host starts, and a saved choice of it takes effect', () => {
    setLang('nl');
    expect(getLangCode()).not.toBe('nl');
    new ExtensionHost({ app: {} as App, extensions: [withLanguage()] }).start();
    expect(languages().map((l) => l.id)).toEqual(['de', 'en', 'nl']);
    expect(getLangCode()).toBe('nl');
  });

  it('names its own cards in its language, and every other extension\'s in English when it has none', () => {
    const context = (): LauncherContext => ({ app: {} as App, section: () => 'local', choose: vi.fn(), quickGame: vi.fn(), quickWaiting: () => false });
    const page = { hint: both('h'), open: vi.fn() };
    const extensions: Extension[] = [
      withLanguage({ page }),
      { id: 'own', title: { de: 'Eigen', en: 'Own', nl: 'Eigen (nl)' }, description: both('x'), page },
      { id: 'plain', title: { de: 'Schlicht', en: 'Plain' }, description: both('x'), page },
    ];
    const host = new ExtensionHost({ app: {} as App, extensions });
    host.start();
    const labels = (lang: string) => new ExtensionHost({ app: {} as App, extensions, lang: () => lang }).entries().map((e) => { const item = e.item(context()); return item.kind === 'action' ? item.label : ''; });
    expect(labels('nl')).toEqual(['Dutch', 'Eigen (nl)', 'Plain']);
    expect(labels('de')).toEqual(['Dutch', 'Eigen', 'Schlicht']);
  });

  it('names power-ups in the language of the pack when the extension gave it', () => {
    const extension: Extension = {
      ...withLanguage(),
      powerUps: [{ id: 'ghost', name: { de: 'Geist', en: 'Ghost', nl: 'Spook' }, color: '#aabbcc', symbol: () => {}, weight: 0.5 }],
    };
    new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
    try {
      setLang('nl');
      expect(powerUpName('dutch:ghost')).toBe('Spook');
      setLang('en');
      expect(powerUpName('dutch:ghost')).toBe('Ghost');
    } finally {
      unregisterPowerUp('dutch:ghost');
      unregisterPowerUpLook('dutch:ghost');
    }
  });
});

describe('the settings', () => {
  const storage = (saved?: unknown): Map<string, string> => {
    const values = new Map<string, string>();
    if (saved) values.set('slingshot.settings.v1', JSON.stringify(saved));
    vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) });
    return values;
  };

  it('remember a language of a pack, and keep it while the build lacks the pack', () => {
    storage({ language: 'nl' });
    const settings = loadSettings();
    expect(settings.language).toBe('nl');
    saveSettings(settings);
    expect(loadSettings().language).toBe('nl');
  });

  it('take a saved code that is nonsense for the browser\'s language', () => {
    storage({ language: 'Not A Code!' });
    expect(['de', 'en']).toContain(loadSettings().language);
    storage({ language: 7 });
    expect(['de', 'en']).toContain(loadSettings().language);
    expect(DEFAULT_SETTINGS.language).toBe('de');
  });
});

describe('the example language', () => {
  const [pack] = language.languages!;

  it('is a small, honest translation: some fifty texts, all well formed, the rest English', () => {
    expect(Object.keys(pack.strings).length).toBeGreaterThanOrEqual(40);
    expect(problemsWith(language)).toEqual([]);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    new ExtensionHost({ app: {} as App, extensions: [language] }).start();
    expect(error).not.toHaveBeenCalled();
    expect(untranslatedKeys('nl')!.length).toBeGreaterThan(1000);
    setLang('nl');
    expect(t('common.settings')).toBe('Instellingen');
    expect(t('settings.nRounds', { n: 3 })).toBe('3 rondes');
    // A key the pack lacks: English, not the key.
    expect(t('common.help')).toBe('Flight training');
    expect(t('players.move', { name: 'Ada' })).toBe('Verplaats Ada naar een ander team');
  });

  it('is off until the address asks for it', () => {
    expect(enabledExtensions([language], '')).toEqual([]);
    expect(enabledExtensions([language], '?ext=language-nl')).toHaveLength(1);
  });
});

describe('fonts', () => {
  it('a pack adds to the families the game has, under the names the game\'s CSS and canvas use', async () => {
    const { checkPack } = await import('../../src/platform/language-pack');
    const ok = checkPack({ id: 'ru', name: 'Русский', strings: {}, fonts: [{ family: 'body', url: '/b.woff2', unicodeRange: 'U+0400-04FF, U+0301' }, { family: 'display', url: '/d.woff2', unicodeRange: 'U+0400-04FF' }, { family: 'mono', url: '/m.woff2', unicodeRange: 'U+0400-04FF' }] }, {}, new Set());
    expect(ok.problems).toEqual([]);
    expect(FONTS.body).toContain('"B612"');
    expect(FONTS.mono).toContain('"B612 Mono"');
    expect(FONTS.display).toContain('"Big Shoulders Stencil Display"');
  });
});
