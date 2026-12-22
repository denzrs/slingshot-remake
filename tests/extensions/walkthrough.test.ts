import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exampleExtensions } from '../../docs/examples';
import { registeredRules } from '../../src/data/extraRules';
import { allLooks } from '../../src/data/look';
import { registeredBonuses } from '../../src/game/bonuses';
import { enabledExtensions, ExtensionHost, installedExtensions, problemsWith } from '../../src/extensions';
import { installExtension } from '../../src/extensions/installed';
import { hasLanguage } from '../../src/platform/i18n';
import { allAnomalies } from '../../src/sim/anomalies';
import { registeredCpuLevels } from '../../src/sim/cpu-levels';
import { allGameModes, registeredSecretModes } from '../../src/sim/modes';
import { registeredPlanetStyles } from '../../src/sim/planet-styles';
import { allPowerUps } from '../../src/sim/powerups';
import { helpSections } from '../../src/ui/screens/extension-help';
import type { App } from '../../src/ui/screens';

/** The extensions of `docs/extending.md`: what the guide shows has to compile, start and match the relay's list. */
describe('the examples of the guide', () => {
  it('are well formed, and joining the build from outside its folders is one call each', () => {
    expect(exampleExtensions).toHaveLength(19);
    for (const extension of exampleExtensions) {
      expect(problemsWith(extension), extension.id).toEqual([]);
      expect(installExtension(extension)).toBe(true);
      expect(installedExtensions).toContain(extension);
    }
  });

  it('register something in each registry of the game when the host starts them', () => {
    const on = enabledExtensions(installedExtensions).filter((extension) => extension.id.startsWith('example-'));
    expect(on).toHaveLength(19);
    const host = new ExtensionHost({ app: {} as App, extensions: on });
    host.start();
    expect(allPowerUps()).toContain('example-lob:lob');
    expect(allAnomalies()).toContain('example-updraft:updraft');
    expect(registeredRules().map((rule) => rule.id)).toContain('example-headwind:on');
    expect(registeredBonuses()).toContain('example-bonus:close');
    expect(allGameModes()).toContain('example-triple:triple');
    expect(registeredSecretModes()).toEqual(['example-secret:pick']);
    expect(allLooks()).toContain('example-looks:ember');
    expect(registeredPlanetStyles()).toContain('example-worlds:ember');
    expect(registeredCpuLevels()).toContain('example-pilots:ace');
    expect(hasLanguage('fr')).toBe(true);
    expect(helpSections().map((section) => section.id)).toContain('example-help');
    expect(host.entries().map((entry) => entry.id)).toContain('ext:example-arena');
    expect(host.settingsRows().map((row) => `${row.id}@${row.group}`)).toEqual(['example-counter:show@display']);
  });

  it('come with a relay manifest that lists exactly what a room can share, in the shape the relay reads', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../docs/examples/relay-manifest.json', import.meta.url), 'utf8')) as Record<string, string[]>;
    const named = (list: { id: string }[] | undefined, owner: string): string[] => (list ?? []).map((item) => `${owner}:${item.id}`);
    const expected: Record<string, string[]> = {};
    const add = (kind: string, names: string[]): void => {
      if (names.length) expected[kind] = [...(expected[kind] ?? []), ...names];
    };
    for (const e of exampleExtensions) {
      add('powerUps', named(e.powerUps, e.id));
      add('anomalies', named(e.anomalies, e.id));
      add('rules', (e.rules ?? []).map((rule) => `${e.id}:${rule.id}=${rule.kind === 'flag' ? 'flag' : `${rule.kind}:${rule.options.join('|')}`}`));
      add('gameModes', named(e.gameModes, e.id));
      add('cpuLevels', named(e.cpuLevels, e.id));
      add('avatars', named(e.avatars, e.id));
      add('emblems', named(e.emblems, e.id));
      add('roomSymbols', named(e.roomSymbols, e.id));
      add('roomColors', named(e.roomColors, e.id));
      add('badges', named(e.badges, e.id));
      add('planetStyles', named(e.planetStyles, e.id));
      add('sunKinds', named(e.sunKinds, e.id));
      add('bonuses', named(e.bonuses, e.id));
    }
    expect(manifest).toEqual(expected);
  });
});
