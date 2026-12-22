import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The kinds the relay reads from a manifest, with the variable each replaces: the table in `server/src/manifest.rs`. */
const KINDS = [...read('server/src/manifest.rs').matchAll(/\("(\w+)", "(EXTRA_\w+)"\),/g)].map(([, kind, variable]) => ({ kind, variable }));

describe('the operator manifest and the files that deploy it', () => {
  it('has the thirteen kinds the extension seams need, and no kind twice', () => {
    expect(KINDS.map(({ kind }) => kind).sort()).toEqual(
      ['anomalies', 'avatars', 'badges', 'bonuses', 'cpuLevels', 'emblems', 'gameModes', 'planetStyles', 'powerUps', 'roomColors', 'roomSymbols', 'rules', 'sunKinds'],
    );
    expect(new Set(KINDS.map(({ variable }) => variable)).size).toBe(KINDS.length);
  });

  it('is shown whole by the example, which the relay\'s own test parses', () => {
    const example = JSON.parse(read('deploy/extensions.example.json')) as Record<string, string[]>;
    expect(Object.keys(example).sort()).toEqual(KINDS.map(({ kind }) => kind).sort());
    for (const list of Object.values(example)) expect(list.length).toBeGreaterThan(0);
  });

  it('is named by every deploy file, with the variable of every kind still there as the fallback', () => {
    const workflow = read('.github/workflows/deploy.yml');
    const setup = read('deploy/ionos/setup-server.sh');
    const readme = read('deploy/ionos/README.md');
    const docs = read('docs/multiplayer.md');
    for (const file of [workflow, setup, readme]) expect(file).toContain('RELAY_EXTENSIONS');
    expect(workflow).toContain('EXTENSIONS_FILE=');
    expect(docs).toContain('EXTENSIONS_FILE');
    for (const { variable, kind } of KINDS) {
      for (const [name, file] of [['deploy.yml', workflow], ['setup-server.sh', setup], ['README', readme]] as const) {
        expect(file, `${name} lacks RELAY_${variable}`).toContain(`RELAY_${variable}`);
      }
      expect(docs, `multiplayer.md lacks ${variable}`).toContain(variable);
      expect(docs, `multiplayer.md lacks the manifest kind ${kind}`).toContain(`\`${kind}\``);
    }
  });

  it('is read by the relay for each kind through the variable that kind has', () => {
    const main = read('server/src/main.rs');
    for (const { variable } of KINDS) {
      // The four cosmetics are read in a loop over `cosmetics::Kind::ALL`, through `kind.env()`.
      const direct = main.includes(`manifest.list("${variable}")`);
      const cosmetic = read('server/src/cosmetics.rs').includes(`"${variable}"`);
      expect(direct || cosmetic, `${variable} is not read through the manifest`).toBe(true);
    }
    expect(main).toContain('manifest.list(kind.env())');
  });
});
