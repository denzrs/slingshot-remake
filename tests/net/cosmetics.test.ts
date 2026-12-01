import { afterEach, describe, expect, it } from 'vitest';
import { registerAvatar, resetAvatars } from '../../src/platform/avatars';
import { registerEmblem, resetEmblems } from '../../src/platform/emblems';
import { registerRoomColor, registerRoomSymbol, resetRoomLooks } from '../../src/data/roomLook';
import { cosmeticClaims, withOwnCosmetics } from '../../src/net/cosmetics';
import { withProtocol } from '../../src/net/net';

const text = { de: 'x', en: 'x' };
const SHAPE = ['M2 2h20v20H2Z'];

afterEach(() => {
  resetAvatars();
  resetEmblems();
  resetRoomLooks();
});

function ownEverything(): void {
  registerAvatar({ id: 'mine:fox', name: text, paths: SHAPE });
  registerEmblem({ id: 'mine:star', name: text, paths: SHAPE });
  registerRoomSymbol({ id: 'mine:spark', name: text, paths: SHAPE });
  registerRoomColor({ id: 'mine:sunset', name: text, color: '#ff7a45' });
}

describe('what a client announces in its address', () => {
  it('is nothing when the build has no cosmetics', () => {
    const address = new URL(withProtocol('ws://relay.example:8080'));
    for (const key of ['av', 'em', 'sy', 'co']) expect(address.searchParams.has(key), key).toBe(false);
    expect(cosmeticClaims()).toEqual({ av: [], em: [], sy: [], co: [] });
  });

  it('names the avatars, emblems, room symbols and colours it has, each in a parameter of its own', () => {
    ownEverything();
    registerAvatar({ id: 'mine:wolf', name: text, paths: SHAPE });
    const address = new URL(withProtocol('ws://relay.example:8080'));
    expect(address.searchParams.get('av')).toBe('mine:fox,mine:wolf');
    expect(address.searchParams.get('em')).toBe('mine:star');
    expect(address.searchParams.get('sy')).toBe('mine:spark');
    expect(address.searchParams.get('co')).toBe('mine:sunset');
    expect(address.searchParams.get('v')).not.toBeNull();
  });
});

describe('what a client sends', () => {
  it('is what it has: a cosmetic it does not have goes out as the default', () => {
    expect(withOwnCosmetics({ type: 'set_avatar', avatar: 'mine:fox' })).toEqual({ type: 'set_avatar', avatar: 'rocket' });
    expect(withOwnCosmetics({ type: 'join_room', roomId: 'a', name: 'n', avatar: 'mine:fox' })).toMatchObject({ avatar: 'rocket' });
    expect(withOwnCosmetics({ type: 'create_room', name: 'n', symbol: 'mine:spark', color: 'mine:sunset', avatar: 'gem' })).toMatchObject({ symbol: 'planet', color: '#ff8660', avatar: 'gem' });
    expect(withOwnCosmetics({ type: 'set_room', look: { visibility: 'private', symbol: 'mine:spark', color: '#c6e86a' } })).toEqual({ type: 'set_room', look: { visibility: 'private', symbol: 'planet', color: '#c6e86a' } });
    expect(withOwnCosmetics({ type: 'tournament_team_look', team: 1, emblem: 'mine:star', color: 'mine:sunset' })).toEqual({ type: 'tournament_team_look', team: 1, emblem: 'shield', color: '#ff8660' });
  });

  it('is left as it is when the client has them', () => {
    ownEverything();
    const messages = [
      { type: 'set_avatar', avatar: 'mine:fox' },
      { type: 'create_room', name: 'n', symbol: 'mine:spark', color: 'mine:sunset' },
      { type: 'set_room', look: { visibility: 'public', symbol: 'mine:spark', color: 'mine:sunset' } },
      { type: 'tournament_team_look', team: 1, emblem: 'mine:star', color: 'mine:sunset' },
    ];
    for (const message of messages) expect(withOwnCosmetics(message)).toEqual(message);
  });

  it('never copies a message that carries nothing of the kind (a game sends its state many times a second)', () => {
    const state = { type: 'state', seq: 1, patch: {}, events: [] };
    expect(withOwnCosmetics(state)).toBe(state);
    const plain = { type: 'join_room', roomId: 'a', name: 'n' };
    expect(withOwnCosmetics(plain)).toEqual(plain);
  });
});
