import { CosmeticRegistry, isExtensionName, pathProblems, placeholderFor, type Cosmetic, type ExtensionName } from './cosmetics';
import { pick } from '../platform/i18n';

/**
 * The symbols a player shows in an online game. Players pick their own, unlike a room's symbol, and the
 * symbol is drawn in the player's colour. The relay refuses anything else (see
 * `server/protocol-contract.json`, which both sides are checked against) but the names an extension adds and
 * its operator named (`EXTRA_AVATARS`).
 */

export const AVATARS = [
  'rocket', 'satellite', 'alien', 'robot', 'astronaut', 'crosshair', 'bolt', 'gem',
  'heart', 'ghost', 'skull', 'cat', 'paw', 'leaf', 'drop', 'clover',
  'dice', 'note', 'eye', 'mushroom', 'fish', 'gamepad', 'pawn', 'smile',
] as const;
export type BuiltinAvatar = (typeof AVATARS)[number];
/** One of the game's own, or an extension's (`extension:name`). */
export type Avatar = BuiltinAvatar | ExtensionName;

export const DEFAULT_AVATAR: BuiltinAvatar = 'rocket';

/**
 * Each symbol's outline on a 24 × 24 grid, as SVG path data (one string per shape). Cut-outs are holes:
 * draw with the even-odd fill rule.
 */
export const AVATAR_PATHS: Record<BuiltinAvatar, string[]> = {
  rocket: [
    'M12 2c2.6 2.6 3.6 6 3.6 9.6V16h-7.2v-4.4C8.4 8 9.4 4.6 12 2Z',
    'M8.4 12.6 5 16.6V19.4l3.4-1.6Z',
    'M15.6 12.6 19 16.6V19.4l-3.4-1.6Z',
    'M10 16h4l-2 5.4Z',
    'M12 9.6a1.4 1.4 0 1 0 0.01 0Z',
  ],
  satellite: [
    'M9.5 9.5h5v5h-5Z',
    'M2.5 7.5h5.5v5H2.5Z',
    'M16 7.5h5.5v5H16Z',
    'M8 9.5h1.5v5H8Z',
    'M14.5 9.5H16v5h-1.5Z',
    'M11.3 5.5h1.4v4h-1.4Z',
    'M9 2.5h6c0 1.7-1.3 3-3 3s-3-1.3-3-3Z',
  ],
  alien: [
    'M12 2.6c4.5 0 7.6 3.9 7.6 8.6 0 4.8-3.3 8.8-7.6 8.8s-7.6-4-7.6-8.8c0-4.7 3.1-8.6 7.6-8.6Z',
    'M6.6 10.4a2 2.6 0 1 0 4 0a2 2.6 0 1 0 -4 0Z',
    'M13.4 10.4a2 2.6 0 1 0 4 0a2 2.6 0 1 0 -4 0Z',
  ],
  robot: [
    'M6 7.4h12a2.2 2.2 0 0 1 2.2 2.2v8.8a2.2 2.2 0 0 1-2.2 2.2H6a2.2 2.2 0 0 1-2.2-2.2V9.6A2.2 2.2 0 0 1 6 7.4Z',
    'M7.6 11h3v3h-3Z',
    'M13.4 11h3v3h-3Z',
    'M9 16.6h6v1H9Z',
    'M11.2 3.6h1.6v3.8h-1.6Z',
    'M10.8 2.2a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z',
  ],
  astronaut: [
    'M2.4 12a9.6 9.6 0 1 0 19.2 0a9.6 9.6 0 1 0 -19.2 0Z',
    'M6.6 10.4h10.8a1.2 1.2 0 0 1 1.2 1.2v1.6a4.4 4.4 0 0 1-4.4 4.4h-4.4a4.4 4.4 0 0 1-4.4-4.4v-1.6a1.2 1.2 0 0 1 1.2-1.2Z',
  ],
  crosshair: [
    'M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z',
    'M6.4 12a5.6 5.6 0 1 0 11.2 0a5.6 5.6 0 1 0 -11.2 0Z',
    'M10.2 12a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z',
    'M11 1.2h2v2.6h-2Z',
    'M11 20.2h2v2.6h-2Z',
    'M1.2 11h2.6v2H1.2Z',
    'M20.2 11h2.6v2h-2.6Z',
  ],
  bolt: ['M13.6 1.8 4.8 13.4h5.6L9 22.2l9.4-12.2h-5.6Z'],
  gem: ['M7.2 3.6h9.6l4.6 5.8L12 21.4 2.6 9.4Z'],
  heart: ['M12 21 3.6 12.6A5.3 5.3 0 0 1 12 6.4a5.3 5.3 0 0 1 8.4 6.2Z'],
  ghost: [
    'M5 21V10a7 7 0 0 1 14 0v11l-2.4-2-2.3 2-2.3-2-2.3 2-2.3-2Z',
    'M8.6 10.5a1.5 1.8 0 1 0 3 0a1.5 1.8 0 1 0 -3 0Z',
    'M12.4 10.5a1.5 1.8 0 1 0 3 0a1.5 1.8 0 1 0 -3 0Z',
  ],
  skull: [
    'M12 2.5c4.7 0 8 3.3 8 7.6 0 2.6-1.2 4.4-3 5.4V19a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19v-3.5c-1.8-1-3-2.8-3-5.4 0-4.3 3.3-7.6 8-7.6Z',
    'M7.4 10.6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z',
    'M12.6 10.6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z',
    'M12 13.4l1 2h-2Z',
    'M10.2 17.4h1v3.1h-1Z',
    'M12.8 17.4h1v3.1h-1Z',
  ],
  cat: [
    'M4 3.6l4.2 3.4a9 9 0 0 1 7.6 0L20 3.6v9.8c0 4.2-3.6 7.4-8 7.4s-8-3.2-8-7.4Z',
    'M8 12.2a1.4 1.6 0 1 0 2.8 0a1.4 1.6 0 1 0 -2.8 0Z',
    'M13.2 12.2a1.4 1.6 0 1 0 2.8 0a1.4 1.6 0 1 0 -2.8 0Z',
    'M11 15.4h2l-1 1.2Z',
  ],
  paw: [
    'M12 12.4c3 0 5.6 2.8 5.6 5.4 0 1.8-1.4 2.6-3 2.6-1 0-1.8-.5-2.6-.5s-1.6.5-2.6.5c-1.6 0-3-.8-3-2.6 0-2.6 2.6-5.4 5.6-5.4Z',
    'M3.4 10.6a1.9 2.4 0 1 0 3.8 0a1.9 2.4 0 1 0 -3.8 0Z',
    'M7.6 6a2 2.6 0 1 0 4 0a2 2.6 0 1 0 -4 0Z',
    'M12.4 6a2 2.6 0 1 0 4 0a2 2.6 0 1 0 -4 0Z',
    'M16.8 10.6a1.9 2.4 0 1 0 3.8 0a1.9 2.4 0 1 0 -3.8 0Z',
  ],
  leaf: ['M20.4 3.4C10 3.4 3.8 8.6 3.8 15.2c0 2 .5 3.6 1.4 5C6.6 14.4 10.4 10.4 15 8.2c-3.8 2.6-6.8 6.4-8.2 12.4 1.4.6 2.8.8 4.2.8 6.6 0 9.4-6.4 9.4-18Z'],
  drop: [
    'M12 2.4c3.6 4.6 6.6 8.4 6.6 12a6.6 6.6 0 0 1-13.2 0c0-3.6 3-7.4 6.6-12Z',
    'M8.4 14.6a3.6 3.6 0 0 0 3 3.6l.3-1.6a2 2 0 0 1-1.7-2Z',
  ],
  clover: [
    'M8.8 7.4a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z',
    'M13.4 12a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z',
    'M8.8 16.6a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z',
    'M4.2 12a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z',
    'M11.4 19.8h1.2v2.6h-1.2Z',
  ],
  dice: [
    'M5.4 3h13.2A2.4 2.4 0 0 1 21 5.4v13.2a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 18.6V5.4A2.4 2.4 0 0 1 5.4 3Z',
    'M6.5 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z',
    'M14.5 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z',
    'M10.5 12a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z',
    'M6.5 16a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z',
    'M14.5 16a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z',
  ],
  note: ['M11.4 3h1.6c.4 2.6 2.6 3.4 5 4.2V10c-2-.4-3.8-1.2-5-2.4v10c0 1.9-1.9 3.4-4.2 3.4s-4.2-1.5-4.2-3.4 1.9-3.4 4.2-3.4c1 0 1.9.3 2.6.7Z'],
  eye: [
    'M1.8 12C4.4 7.4 8 5.2 12 5.2s7.6 2.2 10.2 6.8C19.6 16.6 16 18.8 12 18.8S4.4 16.6 1.8 12Z',
    'M8.4 12a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0 -7.2 0Z',
    'M10.4 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z',
  ],
  mushroom: [
    'M2.6 12.4C2.6 6.8 6.8 3 12 3s9.4 3.8 9.4 9.4Z',
    'M8.8 13.6h6.4l.6 5.6a1.8 1.8 0 0 1-1.8 2H10a1.8 1.8 0 0 1-1.8-2Z',
    'M6.4 9a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z',
    'M13.6 6.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z',
  ],
  fish: [
    'M2.6 12c2.6-4 6-6 9.6-6 3.4 0 6.2 2 7.8 4.4L22 8v8l-2-2.4C18.4 16 15.6 18 12.2 18c-3.6 0-7-2-9.6-6Z',
    'M6.4 11a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z',
  ],
  gamepad: [
    'M7 7h10a5 5 0 0 1 4.9 4l.9 5.4a2.6 2.6 0 0 1-4.5 2.2L15.6 16H8.4l-2.7 2.6a2.6 2.6 0 0 1-4.5-2.2L2.1 11A5 5 0 0 1 7 7Z',
    'M6.3 10.2h1.4v1.4h1.4V13H7.7v1.4H6.3V13H4.9v-1.4h1.4Z',
    'M15.4 11.2a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z',
    'M17.4 13.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z',
  ],
  pawn: [
    'M12 2.8a3.2 3.2 0 0 1 2 5.7c1.3.8 2 2 2 3.3H8c0-1.3.7-2.5 2-3.3a3.2 3.2 0 0 1 2-5.7Z',
    'M9.4 13h5.2l1.2 4.6H8.2Z',
    'M5.6 18.6h12.8v2.6H5.6Z',
  ],
  smile: [
    'M2.4 12a9.6 9.6 0 1 0 19.2 0a9.6 9.6 0 1 0 -19.2 0Z',
    'M7.6 9.4a1.4 1.6 0 1 0 2.8 0a1.4 1.6 0 1 0 -2.8 0Z',
    'M13.6 9.4a1.4 1.6 0 1 0 2.8 0a1.4 1.6 0 1 0 -2.8 0Z',
    'M7 13.4h10a5 5 0 0 1-10 0Z',
  ],
};

/** An avatar an extension adds: shapes like the game's own, drawn in the player's colour. */
export interface AvatarDefinition extends Cosmetic {
  /** The outline on a 24 × 24 grid, as SVG path data (one string per shape). Cut-outs are holes: they are drawn with the even-odd fill rule. */
  paths: string[];
}

const registry = new CosmeticRegistry<AvatarDefinition>((definition) => pathProblems(definition.paths));

/** Adds an avatar of an extension; what is wrong with it when it was left out, nothing when it was added. */
export const registerAvatar = (definition: AvatarDefinition): string[] => registry.register(definition);
export const registeredAvatars = (): AvatarDefinition[] => registry.all();
/** The avatars of extensions this client offers now (`available`): what it announces to the relay, and what its picker offers beside the game's own. */
export const ownedExtensionAvatars = (): ExtensionName[] => registry.ids();
export const resetAvatars = (): void => registry.clear();

/** Built-in avatars a name this client does not have is shown as: calm ones, so a stranger's symbol is never a skull or a heart by accident. */
const NEUTRAL: readonly BuiltinAvatar[] = ['rocket', 'satellite', 'astronaut', 'robot', 'alien', 'crosshair', 'pawn', 'smile'];

/** The avatar to draw for `avatar`: itself when it is the game's own or this client has it, otherwise a neutral one from the name's hash. */
export function drawnAvatar(avatar: Avatar): Avatar {
  return (AVATARS as readonly unknown[]).includes(avatar) || registry.has(avatar) ? avatar : placeholderFor(NEUTRAL, avatar);
}

/** The outline to draw for an avatar from anywhere (a seat of an online game, a profile): never fails on a name this client does not have. */
export function avatarPaths(avatar: Avatar): string[] {
  const drawn = drawnAvatar(avatar);
  return registry.get(drawn)?.paths ?? AVATAR_PATHS[drawn as BuiltinAvatar];
}

/** An extension avatar's name in the player's language; null for the game's own (their names are in the translations). */
export function extensionAvatarName(avatar: Avatar): string | null {
  const definition = registry.get(avatar);
  return definition ? pick(definition.name) : null;
}

/**
 * A symbol from storage or from the relay: the game's own, or one that is well formed as an extension's (kept as it is, so a
 * choice survives a visit without the extension); anything else is the default. Whether this client may *send* it is `ownAvatar`.
 */
export function avatarFrom(value: unknown): Avatar {
  return (AVATARS as readonly unknown[]).includes(value) || isExtensionName(value) ? (value as Avatar) : DEFAULT_AVATAR;
}

/** An avatar this client can offer to others: the game's own and the extension's it has and offers now; the default for any other. */
export function ownAvatar(value: unknown): Avatar {
  return (AVATARS as readonly unknown[]).includes(value) || registry.owns(value) ? (value as Avatar) : DEFAULT_AVATAR;
}
