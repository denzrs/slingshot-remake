import { describe, expect, it } from 'vitest';
import { installedExtensions } from '../../src/extensions/installed';
import { registerLanguage, t, untranslatedKeys, unregisterLanguage, type Key } from '../../src/platform/i18n';

/**
 * A work list for a translator: `npm run lang:missing` prints, for every language pack in the build, how much of the game it covers
 * and which keys are still English (`LANG_MISSING=nl` names one pack, `LANG_MISSING=nl:english` adds the English text). Without
 * `LANG_MISSING` it only checks that every pack in the build can be registered.
 */
const ask = process.env.LANG_MISSING ?? '';
const [only, extra] = ask.split(':');
const packs = installedExtensions.flatMap((extension) => (extension.languages ?? []).map((pack) => ({ extension: extension.id, pack })));

describe('the language packs of this build', () => {
  it.each(packs.map(({ extension, pack }) => [pack.id, extension, pack] as const))('%s (from %s) registers without a problem', (_id, _extension, pack) => {
    const report = registerLanguage(pack);
    try {
      expect(report.problems).toEqual([]);
      expect(report.warnings).toEqual([]);
      if (ask) {
        const lines = [`${pack.id} (${pack.name}): ${report.translated} of ${report.total} texts translated`];
        if (only === pack.id || only === '1') lines.push(...(untranslatedKeys(pack.id) ?? []).map((key) => (extra === 'english' ? `${key}\t${t(key as Key)}` : key)).slice(0, only === '1' ? 0 : undefined));
        console.log(lines.join('\n'));
      }
    } finally {
      unregisterLanguage(pack.id);
    }
  });
});
