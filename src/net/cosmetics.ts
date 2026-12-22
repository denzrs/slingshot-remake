import { ownAvatar, ownedExtensionAvatars } from '../data/avatars';
import { ownedExtensionBadges, wornBadge } from '../data/badges';
import { ownedExtensionEmblems, ownEmblem } from '../data/emblems';
import { ownedExtensionRoomColors, ownedExtensionRoomSymbols, ownRoomLook } from '../data/roomLook';

/**
 * What this client has of the cosmetics extensions add, for the address of the connection: `av` (avatars), `em` (emblems),
 * `sy` (room symbols), `co` (room and team colours) and `bd` (seat badges), each a comma separated list of `extension:name`. The relay keeps the
 * names its operator listed and refuses a message that uses one this client did not claim (`docs/multiplayer.md`).
 */
export function cosmeticClaims(): Record<'av' | 'em' | 'sy' | 'co' | 'bd', string[]> {
  return { av: ownedExtensionAvatars(), em: ownedExtensionEmblems(), sy: ownedExtensionRoomSymbols(), co: ownedExtensionRoomColors(), bd: ownedExtensionBadges() };
}

type Message = { type: string; [key: string]: unknown };

/** The messages that carry a cosmetic; every other (a game's state is the busy one) passes untouched and uncopied. */
const CARRIES = new Set(['create_room', 'join_room', 'set_avatar', 'set_badge', 'set_room', 'tournament_create', 'tournament_join', 'tournament_enter', 'tournament_team_look']);

/**
 * A message with the cosmetics in it this client can stand behind: a symbol, emblem or colour of an extension this client does
 * not have (a saved choice from a visit with it) goes out as the game's default. The picker only offers what the client owns, so
 * this is for what was saved. The same message otherwise.
 */
export function withOwnCosmetics<T extends { type: string }>(message: T): T {
  if (!CARRIES.has(message.type)) return message;
  const out = { ...message } as Message;
  if ('avatar' in out && out.avatar !== undefined) out.avatar = ownAvatar(out.avatar);
  // What is worn but no longer offered goes out as none.
  if (out.type === 'set_badge') out.badge = wornBadge();
  if ('emblem' in out && out.emblem !== undefined) out.emblem = ownEmblem(out.emblem);
  if (out.type === 'create_room' || out.type === 'set_room') {
    // A room's look is in the message itself (create) or in `look` (set); the same two fields either way.
    const look = out.type === 'set_room' ? (out.look as Record<string, unknown> | undefined) : out;
    if (look && (look.symbol !== undefined || look.color !== undefined)) {
      const own = ownRoomLook({ visibility: 'public', symbol: look.symbol as never, color: look.color as never });
      const owned = { ...look, ...(look.symbol !== undefined ? { symbol: own.symbol } : {}), ...(look.color !== undefined ? { color: own.color } : {}) };
      if (out.type === 'set_room') out.look = owned;
      else Object.assign(out, owned);
    }
  } else if (out.type === 'tournament_team_look') {
    out.color = ownRoomLook({ visibility: 'public', symbol: 'planet', color: out.color as never }).color;
  }
  return out as T;
}
