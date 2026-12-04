import { FIELD, isAnomaly } from './config';
import { layoutProblems, type Ammo, type SectorLayout } from './challenge';
import { isPlainData, unknownObjectKinds, type ObjectData, type WorldObject } from './objects';
import { PLANET_TINTS } from './world';
import { isExtraPlanetStyle } from './planet-styles';
import type { PlacedPlanet } from './world';

/**
 * The file a map editor saves and the game loads: one sector laid out by hand (`SectorLayout`), as JSON text. It carries a format
 * name and a version, so a file of another kind or of a newer version is turned down in words instead of misread. Everything in it
 * is plain data, objects of extensions included (`kind`, a place and their data), so a map made with an extension can be saved
 * without that extension being loaded and is reported as one the build cannot play until it is.
 *
 * `serializeSector` never throws and keeps what it is given, a map still being drawn included. `parseSector` never throws either: it says in
 * sentences what is wrong, and reads nothing it does not understand.
 */

export const SECTOR_FILE_FORMAT = 'slingshot-sector';
export const SECTOR_FILE_VERSION = 1;

/** What a file may hold at most; a larger one is turned down before it is read. */
export const SECTOR_FILE_LIMITS = { bytes: 96 * 1024, planets: 40, holes: 4, targets: 24, objects: 200, title: 80, shots: 99 } as const;

/** A map as a file keeps it: the layout, and a name for the editor's list. */
export interface SectorFile {
  layout: SectorLayout;
  title?: string;
}

export interface ParsedSector {
  /** The map; null when the text is not a map file at all (the problems say why). A map that is only wrong to play is returned. */
  layout: SectorLayout | null;
  title?: string;
  /** Everything wrong, as a sentence each: what could not be read, and what makes the layout unplayable (`layoutProblems`). Empty: it can be played. */
  problems: string[];
  /** The kinds of object the file names that this build does not have (an extension that is not on). */
  unknownKinds: string[];
  /** The version the file says it is, when it says. */
  version: number | null;
}

/** The text of a map file: stable key order, two spaces of indent, so two saves of the same map are the same text. */
export function serializeSector(layout: SectorLayout, title?: string): string {
  const file: Record<string, unknown> = { format: SECTOR_FILE_FORMAT, version: SECTOR_FILE_VERSION };
  if (title?.trim()) file.title = title.trim().slice(0, SECTOR_FILE_LIMITS.title);
  if (layout.index) file.index = layout.index;
  file.pilot = place(layout.pilot);
  file.targets = layout.targets.map(place);
  file.shots = layout.shots;
  file.planets = layout.planets.map((p) => ({ x: p.x, y: p.y, radius: p.radius, ...(p.density !== undefined ? { density: p.density } : {}), ...(p.style ? { style: p.style } : {}), ...(p.seed !== undefined ? { seed: p.seed } : {}) }));
  if (layout.holes?.length) file.holes = layout.holes.map((h) => ({ x: h.x, y: h.y, radius: h.radius, mass: h.mass }));
  if (layout.objects?.length) file.objects = layout.objects.map((o) => ({ kind: o.kind, x: o.x, y: o.y, ...(o.data && Object.keys(o.data).length ? { data: o.data } : {}) }));
  if (layout.rules && Object.keys(layout.rules).length) file.rules = layout.rules;
  return JSON.stringify(file, null, 2);
}

const place = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const STYLES: readonly string[] = Object.keys(PLANET_TINTS);

/** Reads a map file. A text that is not one, or is too big, gives `layout: null`; anything else gives the map and what is wrong with it. */
export function parseSector(text: string): ParsedSector {
  const fail = (problem: string, version: number | null = null): ParsedSector => ({ layout: null, problems: [problem], unknownKinds: [], version });
  if (typeof text !== 'string') return fail('The file is not text.');
  if (new TextEncoder().encode(text).length > SECTOR_FILE_LIMITS.bytes) return fail(`The file is larger than ${SECTOR_FILE_LIMITS.bytes / 1024} KB.`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('The file is not valid JSON.');
  }
  if (!isRecord(raw) || raw.format !== SECTOR_FILE_FORMAT) return fail('This is not a Slingshot map file.');
  const version = isNumber(raw.version) ? raw.version : null;
  if (version === null || !Number.isInteger(version) || version < 1) return fail('The file has no version.');
  if (version > SECTOR_FILE_VERSION) return fail(`The file was made with a newer version of the game (map format ${version}; this one reads up to ${SECTOR_FILE_VERSION}).`, version);

  const problems: string[] = [];
  const point = (value: unknown, name: string): { x: number; y: number } | null => {
    if (isRecord(value) && isNumber(value.x) && isNumber(value.y)) return { x: value.x, y: value.y };
    problems.push(`${name} has no place (x and y are numbers).`);
    return null;
  };
  const list = (value: unknown, name: string, max: number): unknown[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      problems.push(`${name} is not a list.`);
      return [];
    }
    if (value.length > max) {
      problems.push(`The file has ${value.length} ${name.toLowerCase()}; the most it may have is ${max}.`);
      return value.slice(0, max);
    }
    return value;
  };

  const pilot = point(raw.pilot, 'The pilot');
  const targets = list(raw.targets, 'Targets', SECTOR_FILE_LIMITS.targets).map((t, i) => point(t, `Target ${i + 1}`));
  const shots = raw.shots;
  if (!isNumber(shots) || !Number.isInteger(shots) || shots < 1 || shots > SECTOR_FILE_LIMITS.shots) problems.push(`The number of shots is a whole number from 1 to ${SECTOR_FILE_LIMITS.shots}.`);

  const planets: PlacedPlanet[] = [];
  list(raw.planets, 'Planets', SECTOR_FILE_LIMITS.planets).forEach((p, i) => {
    const at = point(p, `Planet ${i + 1}`);
    if (!at || !isRecord(p)) return;
    if (!isNumber(p.radius) || p.radius <= 0 || p.radius > FIELD.height) return void problems.push(`Planet ${i + 1} has no size (its radius is a number above 0).`);
    const planet: PlacedPlanet = { ...at, radius: p.radius };
    if (p.density !== undefined) {
      if (!isNumber(p.density) || p.density <= 0 || p.density > 100) problems.push(`Planet ${i + 1} has a density that is not a number above 0.`);
      else planet.density = p.density;
    }
    if (p.style !== undefined) {
      if (typeof p.style !== 'string' || !(STYLES.includes(p.style) || isExtraPlanetStyle(p.style))) problems.push(`Planet ${i + 1} has a style that is no kind of world.`);
      else planet.style = p.style as PlacedPlanet['style'];
    }
    if (p.seed !== undefined) {
      if (!isNumber(p.seed) || !Number.isInteger(p.seed)) problems.push(`Planet ${i + 1} has a seed that is not a whole number.`);
      else planet.seed = p.seed;
    }
    planets.push(planet);
  });

  const holes: { x: number; y: number; radius: number; mass: number }[] = [];
  list(raw.holes, 'Black holes', SECTOR_FILE_LIMITS.holes).forEach((h, i) => {
    const at = point(h, `Black hole ${i + 1}`);
    if (!at || !isRecord(h)) return;
    if (!isNumber(h.radius) || h.radius <= 0 || !isNumber(h.mass) || h.mass <= 0) return void problems.push(`Black hole ${i + 1} needs a radius and a mass above 0.`);
    holes.push({ ...at, radius: h.radius, mass: h.mass });
  });

  const objects: WorldObject[] = [];
  list(raw.objects, 'Objects', SECTOR_FILE_LIMITS.objects).forEach((o, i) => {
    if (!isRecord(o) || typeof o.kind !== 'string' || !o.kind) return void problems.push(`Object ${i + 1} has no kind.`);
    const at = point(o, `Object ${i + 1}`);
    if (!at) return;
    if (o.data !== undefined && !(isRecord(o.data) && isPlainData(o.data))) return void problems.push(`Object ${i + 1} (${o.kind}) carries data that is not plain JSON.`);
    objects.push({ kind: o.kind, ...at, ...(o.data !== undefined ? { data: o.data as ObjectData } : {}) });
  });

  const rules = readRules(raw.rules, problems);
  const index = raw.index === undefined ? undefined : isNumber(raw.index) && Number.isInteger(raw.index) && raw.index >= 0 ? raw.index : (problems.push('The sector number is a whole number from 0.'), undefined);
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, SECTOR_FILE_LIMITS.title) : undefined;

  // A file that says too little to be a layout is read no further: the problems above are all there is to tell.
  if (!pilot || targets.some((t) => t === null) || !isNumber(shots)) return { layout: null, problems: [...new Set(problems)], unknownKinds: unknownObjectKinds(objects), version };

  const layout: SectorLayout = {
    ...(index ? { index } : {}),
    planets,
    ...(holes.length ? { holes } : {}),
    ...(objects.length ? { objects } : {}),
    pilot,
    targets: targets as { x: number; y: number }[],
    shots,
    ...(rules ? { rules } : {}),
  };
  // `layoutProblems` names an object this build does not have ("The object mine:x is not known to this build.").
  problems.push(...layoutProblems(layout));
  return { layout, ...(title ? { title } : {}), problems: [...new Set(problems)], unknownKinds: unknownObjectKinds(objects), version };
}

const BOOLEAN_RULES = ['bounce', 'loop', 'invisible', 'fixedPower'] as const;

function readRules(value: unknown, problems: string[]): SectorLayout['rules'] | null {
  if (value === undefined) return null;
  if (!isRecord(value)) {
    problems.push('The rules are not a record.');
    return null;
  }
  const rules: NonNullable<SectorLayout['rules']> = {};
  const set = rules as Record<string, unknown>;
  for (const [key, given] of Object.entries(value)) {
    if ((BOOLEAN_RULES as readonly string[]).includes(key)) {
      if (typeof given === 'boolean') set[key] = given;
      else problems.push(`The rule ${key} is true or false.`);
    } else if (key === 'gravity' || key === 'flightTime') {
      if (isNumber(given) && given > 0 && given <= 100) set[key] = given;
      else problems.push(`The rule ${key} is a number above 0.`);
    } else if (key === 'difficulty') {
      if (isNumber(given) && Number.isInteger(given) && given >= 1 && given <= 5) set[key] = given;
      else problems.push('The rule difficulty is a whole number from 1 to 5.');
    } else if (key === 'ammo') {
      if (given === null || given === 'plasma') set[key] = given as Ammo | null;
      else problems.push('The rule ammo is plasma or null.');
    } else if (key === 'anomalies') {
      if (Array.isArray(given) && given.every(isAnomaly)) set[key] = given;
      else problems.push('The rule anomalies is a list of the game\'s own anomalies.');
    } else problems.push(`The rule ${key} is not one a map can set.`);
  }
  return Object.keys(rules).length ? rules : null;
}
