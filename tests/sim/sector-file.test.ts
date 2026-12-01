import { afterEach, describe, expect, it } from 'vitest';
import { layoutSector, type SectorLayout } from '../../src/sim/challenge';
import { createObject, registerObjectKind, unregisterObjectKind } from '../../src/sim/objects';
import { parseSector, SECTOR_FILE_LIMITS, SECTOR_FILE_VERSION, serializeSector } from '../../src/sim/sector-file';

const KIND = 'file:wall';

const layout = (): SectorLayout => ({
  index: 2,
  planets: [{ x: 500, y: 300, radius: 40, density: 1.2, style: 'ice', seed: 77 }, { x: 800, y: 500, radius: 30 }],
  holes: [{ x: 640, y: 400, radius: 12, mass: 9000 }],
  objects: [createObject(KIND, 300, 200, { length: 120, angle: 35, tags: ['a', 'b'] }), { kind: KIND, x: 900, y: 100 }],
  pilot: { x: 100, y: 400 },
  targets: [{ x: 1100, y: 200 }, { x: 1100, y: 600 }],
  shots: 4,
  rules: { bounce: true, gravity: 1.5, ammo: 'plasma', difficulty: 3, anomalies: ['pinball'] },
});

afterEach(() => {
  unregisterObjectKind(KIND);
});

const known = (): void => void registerObjectKind({ id: KIND, defaults: { length: 100, angle: 0 } });

describe('the map file', () => {
  it('round-trips a layout with objects, rules and every optional field, and reads it as playable', () => {
    known();
    const text = serializeSector(layout(), '  Der Spiegelgang ');
    const parsed = parseSector(text);
    expect(parsed.problems).toEqual([]);
    expect(parsed.layout).toEqual(layout());
    expect(parsed.title).toBe('Der Spiegelgang');
    expect(parsed.version).toBe(SECTOR_FILE_VERSION);
    expect(serializeSector(parsed.layout!, parsed.title)).toBe(serializeSector(layout(), 'Der Spiegelgang'));
    expect(() => layoutSector(parsed.layout!)).not.toThrow();
  });

  it('is the same text for the same map and carries a format and a version', () => {
    known();
    const file = JSON.parse(serializeSector(layout()));
    expect(Object.keys(file).slice(0, 2)).toEqual(['format', 'version']);
    expect(file.format).toBe('slingshot-sector');
    expect(serializeSector(layout())).toBe(serializeSector(layout()));
  });

  it('keeps a map with objects of a kind this build lacks, names the kind, and says it cannot be played yet', () => {
    known();
    const text = serializeSector(layout());
    unregisterObjectKind(KIND);
    const parsed = parseSector(text);
    expect(parsed.unknownKinds).toEqual([KIND]);
    expect(parsed.layout?.objects).toHaveLength(2);
    expect(parsed.problems).toEqual([`The object ${KIND} is not known to this build.`]);
    // Saved again without the extension, nothing is lost.
    expect(serializeSector(parsed.layout!)).toBe(text);
  });

  it('says in sentences what is wrong, and reads nothing it does not understand', () => {
    expect(parseSector('{nope').problems).toEqual(['The file is not valid JSON.']);
    expect(parseSector('[]').problems).toEqual(['This is not a Slingshot map file.']);
    expect(parseSector('{"format":"other","version":1}').layout).toBeNull();
    expect(parseSector('{"format":"slingshot-sector"}').problems).toEqual(['The file has no version.']);
    expect(parseSector(`{"format":"slingshot-sector","version":${SECTOR_FILE_VERSION + 1}}`).problems[0]).toMatch(/newer version/);
    const bad = parseSector(JSON.stringify({
      format: 'slingshot-sector', version: 1, pilot: { x: 1 }, targets: [{ x: 5, y: 5 }, 'x'], shots: 0,
      planets: [{ x: 1, y: 1, radius: -3 }, { x: 1, y: 1, radius: 5, style: 'bogus' }],
      objects: [{ x: 1, y: 1 }, { kind: KIND, x: 1, y: 1, data: { f: Number.NaN } }],
      rules: { gravity: -1, fast: true },
    }));
    expect(bad.layout).toBeNull();
    expect(bad.problems).toEqual(expect.arrayContaining([
      'The pilot has no place (x and y are numbers).',
      'Target 2 has no place (x and y are numbers).',
      `The number of shots is a whole number from 1 to ${SECTOR_FILE_LIMITS.shots}.`,
      'Planet 1 has no size (its radius is a number above 0).',
      'Planet 2 has a style that is no kind of world.',
      'Object 1 has no kind.',
      'The rule gravity is a number above 0.',
      'The rule fast is not one a map can set.',
    ]));
  });

  it('turns down a file that is too big or lists too many things', () => {
    expect(parseSector(' '.repeat(SECTOR_FILE_LIMITS.bytes + 1)).problems).toEqual([`The file is larger than ${SECTOR_FILE_LIMITS.bytes / 1024} KB.`]);
    known();
    const many = { ...layout(), objects: Array.from({ length: SECTOR_FILE_LIMITS.objects + 5 }, (_, i) => ({ kind: KIND, x: 10 + (i % 50) * 20, y: 700 })) };
    const parsed = parseSector(serializeSector(many));
    expect(parsed.problems.join(' ')).toContain(`the most it may have is ${SECTOR_FILE_LIMITS.objects}`);
    expect(parsed.layout?.objects).toHaveLength(SECTOR_FILE_LIMITS.objects);
  });

  it('reports a layout that makes no sense the way the editor\'s check does', () => {
    known();
    const parsed = parseSector(serializeSector({ ...layout(), targets: [{ x: 500, y: 300 }] }));
    expect(parsed.layout).not.toBeNull();
    expect(parsed.problems).toEqual(['Target 1 is inside a planet.']);
  });
});
