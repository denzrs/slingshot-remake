/**
 * How a multiplayer room presents itself in the lobby: whether it is listed, and the symbol and colour
 * it wears. The choices are fixed — the relay refuses anything else (see `server/protocol-contract.json`,
 * which both sides are checked against). Rooms have no names of their own: they are numbered.
 */

import { CosmeticRegistry, isExtensionName, pathProblems, placeholderFor, type Cosmetic, type ExtensionName } from './cosmetics';
import { pick } from '../platform/i18n';

export const ROOM_VISIBILITIES = ['public', 'private'] as const;
export type RoomVisibility = (typeof ROOM_VISIBILITIES)[number];

export const ROOM_SYMBOLS = ['planet', 'moon', 'star', 'sun', 'comet', 'blackhole', 'ufo', 'asteroid'] as const;
export type BuiltinRoomSymbol = (typeof ROOM_SYMBOLS)[number];
/** One of the game's own, or an extension's (`extension:name`). */
export type RoomSymbol = BuiltinRoomSymbol | ExtensionName;

export const ROOM_COLORS = [
  '#ff8660', '#ffd27a', '#c6e86a', '#6fe3c8', '#62b6ff', '#b99cff', '#ff6f9f', '#e8e4d8',
  '#ff5a5a', '#ffa94d', '#4fd98a', '#36c2d6', '#5b7cff', '#e46cff', '#d4915c', '#9aa8bd',
] as const;
export type BuiltinRoomColor = (typeof ROOM_COLORS)[number];
/** One of the game's own (a colour as `#rrggbb`), or an extension's (`extension:name`, see `roomColorCss`). */
export type RoomColor = BuiltinRoomColor | ExtensionName;

export interface RoomLook {
  visibility: RoomVisibility;
  symbol: RoomSymbol;
  color: RoomColor;
}

export const DEFAULT_ROOM_LOOK: RoomLook = { visibility: 'public', symbol: 'planet', color: ROOM_COLORS[0] };

/** A room symbol an extension adds: one shape like the avatars', drawn in the room's colour. */
export interface RoomSymbolDefinition extends Cosmetic {
  /** The outline on a 24 × 24 grid, as SVG path data (one string per shape). Cut-outs are holes: they are drawn with the even-odd fill rule. */
  paths: string[];
}

/** A colour an extension adds for a room and a tournament team. */
export interface RoomColorDefinition extends Cosmetic {
  /** `#rrggbb`. */
  color: string;
}

const symbols = new CosmeticRegistry<RoomSymbolDefinition>((definition) => pathProblems(definition.paths));
const colors = new CosmeticRegistry<RoomColorDefinition>((definition) => (/^#[0-9a-f]{6}$/i.test(definition.color ?? '') ? [] : ['it needs a colour as #rrggbb']));

/** Adds a room symbol / a room colour of an extension; what is wrong with it when it was left out, nothing when it was added. */
export const registerRoomSymbol = (definition: RoomSymbolDefinition): string[] => symbols.register(definition);
export const registerRoomColor = (definition: RoomColorDefinition): string[] => colors.register(definition);
export const registeredRoomSymbols = (): RoomSymbolDefinition[] => symbols.all();
export const registeredRoomColors = (): RoomColorDefinition[] => colors.all();
/** What this client offers now (`available`) of each, as it announces it to the relay and lists it in its pickers. */
export const ownedExtensionRoomSymbols = (): ExtensionName[] => symbols.ids();
export const ownedExtensionRoomColors = (): ExtensionName[] => colors.ids();
export const resetRoomLooks = (): void => { symbols.clear(); colors.clear(); };

const isOwn = (options: readonly string[], registry: { has(name: unknown): boolean }, name: unknown): boolean => (options as readonly unknown[]).includes(name) || registry.has(name);
/** Whether this client may offer it to others: the game's own, or an extension's it has and offers now. Drawing asks `isOwn`, which ignores `available`. */
const isOffered = (options: readonly string[], registry: { owns(name: unknown): boolean }, name: unknown): boolean => (options as readonly unknown[]).includes(name) || registry.owns(name);

/** The room symbol to draw: itself when it is the game's own or this client has it, otherwise one chosen by the name's hash. */
export function drawnRoomSymbol(symbol: RoomSymbol): RoomSymbol {
  return isOwn(ROOM_SYMBOLS, symbols, symbol) ? symbol : placeholderFor(ROOM_SYMBOLS, symbol);
}

/** The outline of an extension's room symbol this client has; undefined for the game's own (their drawings are in the lobby's code). */
export const extensionRoomSymbolPaths = (symbol: RoomSymbol): string[] | undefined => symbols.get(symbol)?.paths;

/** An extension room symbol's / colour's name in the player's language; null for the game's own (their names are in the translations). */
export const extensionRoomSymbolName = (symbol: RoomSymbol): string | null => { const d = symbols.get(symbol); return d ? pick(d.name) : null; };
export const extensionRoomColorName = (color: RoomColor): string | null => { const d = colors.get(color); return d ? pick(d.name) : null; };

/** The CSS colour to paint a room colour with: its own value for the game's, the extension's colour when this client has it, otherwise one of the game's by the name's hash. */
export function roomColorCss(color: RoomColor | string): string {
  // A colour that is already a colour (the game's own, or one that went through here before) is itself.
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  return colors.get(color)?.color ?? placeholderFor(ROOM_COLORS, color);
}

const choice = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => (options as readonly unknown[]).includes(value) ? (value as T) : fallback;
/** A choice of the game's, or a name well formed as an extension's (kept, so a saved choice survives a visit without the extension). */
const choiceOrExtension = <T extends string>(options: readonly T[], value: unknown, fallback: T): T | ExtensionName => isExtensionName(value) ? value : choice(options, value, fallback);

/** A room look from storage: whatever is not a known choice falls back to the default for that field. */
export function roomLookFrom(saved: unknown): RoomLook {
  const fields = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  return {
    visibility: choice(ROOM_VISIBILITIES, fields.visibility, DEFAULT_ROOM_LOOK.visibility),
    symbol: choiceOrExtension(ROOM_SYMBOLS, fields.symbol, DEFAULT_ROOM_LOOK.symbol as BuiltinRoomSymbol),
    color: choiceOrExtension(ROOM_COLORS, fields.color, DEFAULT_ROOM_LOOK.color as BuiltinRoomColor),
  };
}

/** A room look this client can offer to others: a symbol or colour of an extension it does not have, or does not offer now, is the default. */
export function ownRoomLook(look: RoomLook): RoomLook {
  return {
    ...look,
    symbol: isOffered(ROOM_SYMBOLS, symbols, look.symbol) ? look.symbol : DEFAULT_ROOM_LOOK.symbol,
    color: isOffered(ROOM_COLORS, colors, look.color) ? look.color : DEFAULT_ROOM_LOOK.color,
  };
}
