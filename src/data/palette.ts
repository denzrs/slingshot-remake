import { COLORS, TEAMS } from '../sim/config';

/**
 * The one place that says what colour a ship, a seat or a team has. Everything that draws or tints a player
 * asks here and never reads `COLORS.players` or `TEAMS` itself (`tests/layering.test.ts` checks it), so a
 * different palette can replace these without touching the rest.
 */

/** The colours a player can be told apart by. */
export interface Palette {
  /** One per seat. */
  players: readonly string[];
  /**
   * One family per team: its colour, then a lighter and a darker shade for the other members. A game plays up to five
   * teams; a palette that holds fewer (an added one needs three) takes the game's own families for the teams after its last.
   */
  teams: readonly (readonly string[])[];
  /** The colour of a target drone, and of whatever stands in for a ship that has none. */
  danger: string;
}

const STANDARD: Palette = { players: COLORS.players, teams: TEAMS, danger: COLORS.danger };

/**
 * For colour-blind players. Chosen and checked by `tests/data/palette.test.ts`: every pair stays apart for normal
 * sight and for each of the three kinds of colour blindness, mostly by lightness and the blue–yellow axis, which
 * all of them keep. The first three teams were chosen first and keep their colours; the fourth and fifth, which a game with eight or
 * ten seats can deal, sit among them as far apart as fifteen shades allow.
 */
const COLORBLIND: Palette = {
  players: ['#e1ac6e', '#9eb5f8', '#eef171', '#7370fa', '#93fef7', '#a86fa3'],
  teams: [
    ['#5496ed', '#81b6fe', '#3577cc'],
    ['#bdd144', '#def088', '#9eb110'],
    ['#cd7288', '#e498a8', '#ac546a'],
    ['#c3e7f4', '#f3fafc', '#90d3eb'],
    ['#fa7a77', '#f9bcbb', '#f83f3c'],
  ],
  danger: '#e54533',
};

export const PALETTES = { standard: STANDARD, colorblind: COLORBLIND } as const;
export type PaletteName = keyof typeof PALETTES;

let current: Palette = STANDARD;
/** Which of the game's two the settings ask for: colour-blind sight always wins over a palette somebody chose. */
let base: PaletteName = 'standard';
/** Palettes added from outside the game (an extension's colour set), by name. */
const added = new Map<string, Palette>();
let chosen: string | null = null;
/** A tournament match's teams' own colours, as families like `Palette.teams`; null outside one. */
let ownTeams: readonly (readonly string[])[] | null = null;

/** Switches every colour of a player at once: ships read theirs from here each time they are drawn. */
export function setPalette(name: PaletteName): void {
  base = name;
  current = resolve();
}

/** The colour-blind palette when the settings ask for it, else the one that was chosen, else the game's own. */
function resolve(): Palette {
  if (base === 'colorblind') return PALETTES.colorblind;
  return (chosen !== null ? added.get(chosen) : undefined) ?? STANDARD;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** The families a palette must bring: the first three teams. A game with more seats plays up to five, and a palette with only three takes the game's own for the fourth and fifth. */
const TEAM_FAMILIES = 3;

/** What is wrong with a palette, in words; empty when the game can use it. */
export function paletteProblems(palette: Palette): string[] {
  const problems: string[] = [];
  const { players, teams, danger } = palette;
  if (players.length !== STANDARD.players.length) problems.push(`It needs ${STANDARD.players.length} player colours, not ${players.length}.`);
  if (teams.length < TEAM_FAMILIES) problems.push(`It needs ${TEAM_FAMILIES} teams.`);
  if (teams.some((family) => family.length < 3)) problems.push('Each team needs three shades.');
  const colours = [...players, ...teams.flat(), danger];
  if (colours.some((colour) => !HEX.test(colour))) problems.push('Every colour is written as #rrggbb.');
  return problems;
}

/**
 * Adds a palette under a name, for `choosePalette`. Returns what is wrong with it, or nothing; it is not added while
 * anything is wrong, or when the name is taken (the game's own two included).
 */
export function registerPalette(name: string, palette: Palette): string[] {
  if (name in PALETTES || added.has(name)) return [`The name ${name} is taken.`];
  const problems = paletteProblems(palette);
  if (!problems.length) added.set(name, palette);
  return problems;
}

/** The names of the palettes that were added, in the order they were. */
export const addedPalettes = (): string[] => [...added.keys()];

/** Uses an added palette for every colour of a player, or the game's own again with null. False for a name nobody added. */
export function choosePalette(name: string | null): boolean {
  if (name !== null && !added.has(name)) return false;
  chosen = name;
  current = resolve();
  return true;
}

/** `hex` moved toward white (amount > 0) or black (amount < 0), by that share. */
function shadeOf(hex: string, amount: number): string {
  const target = amount > 0 ? 255 : 0;
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${channels.map((c) => Math.round(c + (target - c) * Math.abs(amount)).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A tournament match draws its teams in the colours they picked, each member in a shade of the team's: the colour, a lighter
 * and a darker one. Null goes back to the game's. Teams that picked the same colour keep the game's, so they stay apart.
 */
export function setTeamColors(colors: readonly string[] | null): void {
  ownTeams = colors && new Set(colors).size === colors.length ? colors.map((c) => [c, shadeOf(c, 0.3), shadeOf(c, -0.25)]) : null;
}

/**
 * Shade `k` of `colour` for a colour that came round again: the first time round a lighter one, then a darker one, then lighter still.
 * They stay the colour's own hue, so a ship reads as that seat's ship, and apart from the one before.
 */
function round(colour: string, k: number): string {
  const step = Math.ceil(k / 2) * 0.22;
  return shadeOf(colour, k % 2 === 1 ? Math.min(step, 0.7) : -Math.min(step, 0.7));
}

/** The colour of a seat (0-based); past the palette's last seat it starts over in lighter and darker shades of the same colours, so ten ships stay apart. */
export function seatColor(seat: number): string {
  const { players } = current;
  const base = players[seat % players.length];
  return seat < players.length ? base : round(base, Math.floor(seat / players.length));
}

/** The colour of a team (0-based), or one of its other shades: each member of a team has a shade of its own, and a family's three start over lighter or darker. */
export function teamColor(team: number, shade = 0): string {
  // The colour-blind palette is chosen to keep teams apart; a tournament's own colours do not replace it.
  const own = current === STANDARD ? ownTeams?.[team] : undefined;
  const family = own ?? current.teams[team] ?? STANDARD.teams[team];
  const base = family[shade % family.length];
  return shade < family.length ? base : round(base, Math.floor(shade / family.length));
}

/** The colour of a target drone: no player has it. */
export function dangerColor(): string {
  return current.danger;
}
