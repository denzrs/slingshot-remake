/**
 * The scoreboard of a game of more than six ships on a screen too narrow for its cards: how the teams stand (or what each ship has),
 * and one small mark for each ship that says whether it is still flying and still aiming. No names of ships, no power-ups.
 */
import { COLORS, FONTS } from '../sim/config';
import { teamColor } from '../data/palette';
import { teamName, type Match, type PlayerState } from '../game';
import { rgba } from './color';
import type { Box } from './layout';
import { fitText } from './text';

/** Up to this many ships the board keeps its cards, however narrow. */
const MOST_CARDS = 6;
/** Cards narrower than this (HUD units) cannot be read. */
const NARROWEST_CARD = 90;

/** All in HUD units. A line of the board, and the mark of a ship with the room it takes. */
const LINE = 17;
const MARK = 4.6;
const PITCH = 14;
/** A ship's mark and score where nobody is on a team. */
const CELL = 56;
/** The room for a team's total: fixed, so that the lines are the same for the whole round. */
const TOTAL = 34;
const NAME_MOST = 96;
const PAD = 6;
const GAP = 6;

export const needsCompactBoard = (ships: number, cardWidth: number, k: number): boolean => ships > MOST_CARDS && cardWidth < NARROWEST_CARD * k;

/** What a card says of its ship, in the order in which one outranks the other. */
export type ShipState = 'left' | 'away' | 'down' | 'aiming' | 'ready' | 'flying';

export function shipState(match: Match, p: PlayerState): ShipState {
  const planning = match.phase === 'aiming';
  if (p.left) return 'left';
  if (p.away) return 'away';
  if (!p.alive) return 'down';
  // Everybody still aiming counts as active when all aim at once.
  if (planning && (match.simultaneous ? match.canAim(p.id) : match.current === p.id)) return 'aiming';
  return planning && p.locked ? 'ready' : 'flying';
}

interface TeamBlock {
  team: number;
  score: number;
  members: PlayerState[];
  name: string;
  x: number;
  w: number;
  line: number;
}

interface ShipCell {
  p: PlayerState;
  x: number;
  w: number;
  line: number;
}

export interface CompactLayout {
  teams: TeamBlock[];
  ships: ShipCell[];
  lines: number;
}

/** The height of the board, in HUD units. */
export const compactHeight = (layout: CompactLayout): number => layout.lines * LINE;

const nameFont = (k: number): string => `800 ${12 * k}px ${FONTS.display}`;

/** Where everything stands. It depends on the ships and the field only, never on the scores or on who is still flying. */
export function compactLayout(ctx: CanvasRenderingContext2D, match: Match, k: number, field: Box): CompactLayout {
  const room = field.w - 16 * k;
  const centre = field.x + field.w / 2;
  if (!match.teamMode) {
    const n = match.players.length;
    const lines = n * CELL * k <= room ? 1 : 2;
    const perLine = Math.ceil(n / lines);
    const w = Math.min(CELL * k, room / perLine);
    const ships = match.players.map((p, i) => {
      const line = Math.floor(i / perLine);
      const inLine = Math.min(perLine, n - line * perLine);
      return { p, line, w, x: centre - (inLine * w) / 2 + (i % perLine) * w };
    });
    return { teams: [], ships, lines };
  }

  ctx.font = nameFont(k);
  const blocks = match
    .teamRanking()
    .sort((a, b) => a.team - b.team)
    .map(({ team, score, members }) => {
      const name = teamName(team).toUpperCase();
      // A unit to spare, or rounding would cut a name that has exactly its width.
      const nameRoom = Math.min(ctx.measureText(name).width + k, NAME_MOST * k);
      const rest = (PAD * 2 + GAP + TOTAL + members.length * PITCH) * k;
      return { team, score, members: [...members].sort((a, b) => a.seat - b.seat), name, nameRoom, rest };
    });
  const widthOf = (list: typeof blocks): number => list.reduce((sum, b) => sum + b.nameRoom + b.rest + GAP * k, -GAP * k);

  // As many side by side as fit, then a second line; two teams always stand side by side.
  let rows: (typeof blocks)[] = [[]];
  for (const block of blocks) {
    const row = rows[rows.length - 1];
    if (blocks.length > 2 && row.length && widthOf([...row, block]) > room) rows.push([block]);
    else row.push(block);
  }
  if (rows.length > 2) {
    const half = Math.ceil(blocks.length / 2);
    rows = [blocks.slice(0, half), blocks.slice(half)];
  }

  const teams = rows.flatMap((row, line) => {
    // Where a line is too wide, the names give way.
    const cut = Math.max(0, widthOf(row) - room) / row.length;
    let x = centre - Math.min(widthOf(row), room) / 2;
    return row.map(({ nameRoom, rest, ...block }) => {
      const w = Math.max(0, nameRoom - cut) + rest;
      const placed = { ...block, line, x, w };
      x += w + GAP * k;
      return placed;
    });
  });
  return { teams, ships: [], lines: rows.length };
}

/** The one ship a kill pays the most for, and the colour of what pays it. */
export interface Standout {
  id: number;
  color: string;
}

export function drawCompactBoard(ctx: CanvasRenderingContext2D, match: Match, k: number, layout: CompactLayout, y: number, own: number | null, standout: Standout | null): void {
  const h = (LINE - 1) * k;
  ctx.save();
  ctx.textBaseline = 'middle';

  const plate = (x: number, top: number, w: number): void => {
    ctx.fillStyle = rgba(COLORS.plate, 0.62);
    ctx.fillRect(x, top, w, h);
  };
  const ship = (p: PlayerState, cx: number, cy: number): void => {
    drawShipMark(ctx, shipState(match, p), p.color, cx, cy, MARK * k, k);
    // Your own ship has a bar under its mark.
    if (p.id === own) {
      ctx.fillStyle = COLORS.bone;
      ctx.fillRect(cx - MARK * k, cy + 6 * k, MARK * 2 * k, 1.6 * k);
    }
  };
  const outline = (x: number, top: number, w: number, color: string): void => {
    ctx.strokeStyle = rgba(color, 0.85);
    ctx.lineWidth = 1.2 * k;
    ctx.strokeRect(x + 0.6 * k, top + 0.6 * k, w - 1.2 * k, h - 1.2 * k);
  };

  for (const block of layout.teams) {
    const top = y + block.line * LINE * k;
    const cy = top + h / 2;
    plate(block.x, top, block.w);
    ctx.fillStyle = teamColor(block.team);
    ctx.fillRect(block.x, top, 2 * k, h);
    const marks = block.x + block.w - (PAD + block.members.length * PITCH) * k;
    const total = marks - 2 * k;
    ctx.textAlign = 'left';
    ctx.font = nameFont(k);
    ctx.fillText(fitText(ctx, block.name, total - TOTAL * k - GAP * k - block.x - PAD * k + 2 * k), block.x + PAD * k, cy + 0.5 * k);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.bone;
    ctx.font = `700 ${11 * k}px ${FONTS.mono}`;
    ctx.fillText(String(block.score), total, cy + 0.5 * k);
    block.members.forEach((p, i) => {
      const x = marks + i * PITCH * k;
      ship(p, x + (PITCH / 2) * k, cy);
      if (p.id === standout?.id) outline(x, top, PITCH * k, standout.color);
    });
  }

  for (const cell of layout.ships) {
    const top = y + cell.line * LINE * k;
    const cy = top + h / 2;
    const x = cell.x + k;
    const w = cell.w - 2 * k;
    plate(x, top, w);
    ship(cell.p, x + 9 * k, cy);
    ctx.textAlign = 'left';
    ctx.fillStyle = cell.p.alive && !cell.p.away ? COLORS.bone : COLORS.boneDim;
    ctx.font = `700 ${11 * k}px ${FONTS.mono}`;
    ctx.fillText(String(cell.p.score), x + 18 * k, cy + 0.5 * k);
    if (cell.p.id === standout?.id) outline(x, top, w, standout.color);
  }
  ctx.restore();
}

/**
 * A ship's state by the shape of its mark, not by its colour, which ten ships share a few shades of: a disc while it flies, a ring while
 * it aims, a ticked disc when ready, a cross when shot down, a broken ring while away, a dash once it has left.
 */
function drawShipMark(ctx: CanvasRenderingContext2D, state: ShipState, color: string, x: number, y: number, r: number, k: number): void {
  ctx.save();
  if (state === 'down' || state === 'away' || state === 'left') ctx.globalAlpha *= 0.55;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.8 * k;
  ctx.beginPath();
  if (state === 'down') {
    const a = r * 0.85;
    ctx.moveTo(x - a, y - a);
    ctx.lineTo(x + a, y + a);
    ctx.moveTo(x + a, y - a);
    ctx.lineTo(x - a, y + a);
    ctx.stroke();
  } else if (state === 'left') {
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.stroke();
  } else if (state === 'away') {
    ctx.setLineDash([2.2 * k, 2.6 * k]);
    ctx.arc(x, y, r - 0.5 * k, 0, Math.PI * 2);
    ctx.stroke();
  } else if (state === 'aiming') {
    ctx.arc(x, y, r - 0.5 * k, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.arc(x, y, state === 'ready' ? r + 0.6 * k : r, 0, Math.PI * 2);
    ctx.fill();
    if (state === 'ready') {
      ctx.strokeStyle = COLORS.plate;
      ctx.lineWidth = 1.5 * k;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.55, y);
      ctx.lineTo(x - r * 0.1, y + r * 0.45);
      ctx.lineTo(x + r * 0.6, y - r * 0.45);
      ctx.stroke();
    }
  }
  ctx.restore();
}
