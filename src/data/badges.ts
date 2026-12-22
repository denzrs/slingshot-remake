import { CosmeticRegistry, isExtensionName, pathProblems, type Cosmetic, type ExtensionName } from './cosmetics';

/**
 * The badge a player's seat shows beside the name, in addition to the avatar. The game has none of its own: every badge is an
 * extension's (`extension:name`), and the relay knows the names its operator listed (`EXTRA_BADGES`). A badge is the client's own
 * claim and only decorates: no rule, score, order or matchmaking reads it. A client that does not have the extension draws nothing;
 * unlike an avatar there is no stand-in (see `docs/multiplayer.md`).
 */
export interface BadgeDefinition extends Cosmetic {
  /** The outline on a 24 × 24 grid, as SVG path data (one string per shape). Cut-outs are holes: they are drawn with the even-odd fill rule. */
  paths: string[];
  /** `#rrggbb`; without it the badge takes the player's colour. */
  color?: string;
}

const registry = new CosmeticRegistry<BadgeDefinition>((definition) => [
  ...pathProblems(definition.paths),
  ...(definition.color === undefined || /^#[0-9a-f]{6}$/i.test(definition.color) ? [] : ['its colour is not #rrggbb']),
]);

/** Adds a badge of an extension; what is wrong with it when it was left out, nothing when it was added. */
export const registerBadge = (definition: BadgeDefinition): string[] => registry.register(definition);
/** The badges of extensions this client offers now (`available`): what it announces to the relay. */
export const ownedExtensionBadges = (): ExtensionName[] => registry.ids();

/** The badge to draw for a seat; null for none, and for a name this client does not have. */
export const badgeDefinition = (badge: string | null | undefined): BadgeDefinition | null => registry.get(badge) ?? null;

/** A badge from the relay: the name when it is well formed (kept though this client may not have it), else none. */
export const badgeFrom = (value: unknown): ExtensionName | null => (isExtensionName(value) ? value : null);

let worn: string | null = null;
const listeners = new Set<() => void>();

/** The badge this player wears as far as this client may send it: one it has and offers now, else none. */
export const wornBadge = (): ExtensionName | null => (registry.owns(worn) ? (worn as ExtensionName) : null);

/**
 * Says which badge this player wears in online games, or `null` for none. Kept while the page is open (not saved): call it from the
 * extension's `start`. It may be called before joining a room and while in one.
 */
export function setOnlineBadge(badge: string | null): void {
  if (badge === worn) return;
  worn = badge;
  for (const listener of [...listeners]) listener();
}

export function onWornBadgeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For tests. */
export function resetBadges(): void {
  registry.clear();
  listeners.clear();
  worn = null;
}
