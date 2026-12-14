import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** The fields of `interface Extension`, read from the source: a new field shows up here without anyone remembering to list it. */
function extensionFields(): string[] {
  const source = read('src/extensions/types.ts');
  const start = source.indexOf('export interface Extension {');
  const body = source.slice(start, source.indexOf('\n}\n', start));
  return [...body.matchAll(/^ {2}(\w+)\??[(:]/gm)].map(([, name]) => name);
}

/** What every extension has, and what is no seam. */
const IDENTITY = ['id', 'title', 'description', 'optIn', 'requires'];

/** The fields a room can share, which the relay's manifest lists (`server/src/manifest.rs`). */
const ONLINE = ['powerUps', 'anomalies', 'rules', 'gameModes', 'cpuLevels', 'avatars', 'emblems', 'roomSymbols', 'roomColors', 'planetStyles', 'sunKinds', 'bonuses'];

/** The fields that stay on the device, or reach a room through another field. A new field has to be put in one of the two lists, on purpose. */
const LOCAL = ['observe', 'page', 'palettes', 'ships', 'looks', 'settingsRows', 'mechanics', 'fieldLayers', 'worldObjects', 'sounds', 'languages', 'start', 'helpPages', 'mode', 'section'];

describe('the seams of an extension', () => {
  const fields = extensionFields().filter((field) => !IDENTITY.includes(field));

  it('are each classified as online or local, so a new one cannot be added without deciding', () => {
    expect(fields.length).toBeGreaterThan(20);
    const unclassified = fields.filter((field) => !ONLINE.includes(field) && !LOCAL.includes(field));
    expect(unclassified, `new field(s) of Extension: say in tests/extensions/seams.test.ts whether a room can share them, and add them to the relay manifest if so`).toEqual([]);
    const gone = [...ONLINE, ...LOCAL].filter((field) => !fields.includes(field));
    expect(gone, 'listed here but no longer a field of Extension').toEqual([]);
  });

  it('that a room shares are the kinds of the relay manifest, one to one', () => {
    const kinds = [...read('server/src/manifest.rs').matchAll(/\("(\w+)", "EXTRA_\w+"\),/g)].map(([, kind]) => kind);
    expect([...kinds].sort()).toEqual([...ONLINE].sort());
  });

  it('are each started by the host or checked by the registry: a field nobody reads is a hook forgotten', () => {
    const code = readdirSync(new URL('../../src/extensions/', import.meta.url))
      .filter((name) => name.endsWith('.ts') && name !== 'types.ts' && name !== 'installed.ts')
      .map((name) => read(`src/extensions/${name}`))
      .join('\n');
    const unread = fields.filter((field) => !new RegExp(`\\.${field}\\b|\\b${field}\\b\\s*[,}:]`).test(code));
    expect(unread, 'no file in src/extensions/ reads these fields').toEqual([]);
  });

  it('are each in the guide and in the reference', () => {
    const guide = read('docs/extending.md');
    const reference = read('docs/extensions.md');
    const mentions = (text: string, field: string): boolean => new RegExp(`\`${field}[\`:(\\[ ]`).test(text);
    for (const field of fields) {
      expect(mentions(guide, field), `docs/extending.md does not mention \`${field}\``).toBe(true);
      expect(mentions(reference, field), `docs/extensions.md does not mention \`${field}\``).toBe(true);
    }
  });

  it('that a room shares come with an example that the guide installs, or a bundled one', () => {
    const examples = readdirSync(new URL('../../docs/examples/', import.meta.url)).map((name) => read(`docs/examples/${name}`)).join('\n');
    const bundled = readdirSync(new URL('../../src/extensions/bundled/', import.meta.url)).map((name) => read(`src/extensions/bundled/${name}`)).join('\n');
    for (const field of ONLINE) expect(examples + bundled, `no example uses \`${field}\``).toMatch(new RegExp(`^ {2}${field}: `, 'm'));
  });
});

/**
 * `online: 'only'` of a game mode travels in the registered mode info, but it is a seam of the local menus only: a mode for rooms is the same
 * room either way, so the relay's manifest names it like any mode, and the wire carries its name and nothing about where it is offered.
 * So the net layer and the relay read nothing of it: only the local screens ask `localGameModes`.
 */
describe('the flag of a game mode that keeps it out of local play', () => {
  const sources = (dir: string): string[] =>
    readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && /\.(ts|rs)$/.test(entry.name))
      .map((entry) => readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8'));

  it('is read by the host and the local screens, and not by the net layer or the relay', () => {
    expect(read('src/extensions/host.ts')).toMatch(/online === 'only'/);
    expect(read('src/ui/screens/setup.ts')).toMatch(/localGameModes\(\)/);
    const wire = [...sources('src/net'), ...sources('server/src')].join('\n');
    expect(wire).not.toMatch(/localGameModes|online === 'only'|online: 'only'/);
  });
});
