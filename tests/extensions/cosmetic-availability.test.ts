import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { avatarPaths, DEFAULT_AVATAR, drawnAvatar, ownAvatar, resetAvatars } from '../../src/data/avatars';
import { DEFAULT_EMBLEM, emblemPaths, ownedExtensionEmblems, ownEmblem, resetEmblems } from '../../src/data/emblems';
import { DEFAULT_ROOM_LOOK, drawnRoomSymbol, ownedExtensionRoomColors, ownedExtensionRoomSymbols, ownRoomLook, resetRoomLooks, roomColorCss } from '../../src/data/roomLook';
import { ExtensionHost } from '../../src/extensions';
import { cosmeticProblems } from '../../src/extensions/cosmetics';
import type { Extension } from '../../src/extensions/types';
import { cosmeticClaims, withOwnCosmetics } from '../../src/net/cosmetics';
import { withProtocol } from '../../src/net/net';
import { avatarOptions } from '../../src/ui/lobby/widgets';
import type { App } from '../../src/ui/screens';

// The avatar picker draws into the DOM, which this suite does not have; what it lists is what is under test. The emblem, symbol and
// colour pickers list `ownedExtension*` after the game's own, so those lists stand for them.
vi.mock('../../src/ui/room/avatars', () => ({ avatarLabel: (avatar: string) => avatar, avatarSvg: () => null }));

const COMET = ['M3 21 12 12', 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z'];
const text = (name: string) => ({ de: `${name} de`, en: `${name} en` });

let level = 1;
const extension = (): Extension => ({
  id: 'my-ext',
  title: text('Example'),
  description: text('Example'),
  avatars: [
    { id: 'comet', name: text('Comet'), paths: COMET, available: () => level >= 5 },
    { id: 'plain', name: text('Plain'), paths: COMET },
  ],
  emblems: [{ id: 'star', name: text('Star'), paths: COMET, available: () => level >= 5 }],
  roomSymbols: [{ id: 'spark', name: text('Spark'), paths: COMET, available: () => level >= 5 }],
  roomColors: [{ id: 'ember', name: text('Ember'), color: '#ff7a3c', available: () => level >= 5 }],
});

const values = (choices: { value: string }[]): string[] => choices.map((choice) => choice.value).filter((value) => value.startsWith('my-ext:'));
const announced = (key: string): string[] => (new URL(withProtocol('ws://relay.example:8080')).searchParams.get(key) ?? '').split(',').filter(Boolean);

beforeEach(() => {
  level = 1;
  new ExtensionHost({ app: {} as App, extensions: [extension()] }).start();
});

afterEach(() => {
  resetAvatars();
  resetEmblems();
  resetRoomLooks();
  vi.restoreAllMocks();
});

describe('a cosmetic an extension offers only when `available` says so', () => {
  it('is out of the pickers and the announcement while it is unavailable, in them once it is, and drawn either way', () => {
    // Unavailable: the plain avatar is there, the other is not, in every picker and in the address.
    expect(values(avatarOptions())).toEqual(['my-ext:plain']);
    expect(ownedExtensionEmblems()).toEqual([]);
    expect(ownedExtensionRoomSymbols()).toEqual([]);
    expect(ownedExtensionRoomColors()).toEqual([]);
    expect(cosmeticClaims()).toEqual({ av: ['my-ext:plain'], em: [], sy: [], co: [], bd: [] });
    expect(announced('av')).toEqual(['my-ext:plain']);
    expect(announced('em')).toEqual([]);
    // It is still drawn for another player who wears it.
    expect(avatarPaths('my-ext:comet')).toEqual(COMET);
    expect(drawnAvatar('my-ext:comet')).toBe('my-ext:comet');
    expect(emblemPaths('my-ext:star')).toEqual(COMET);
    expect(drawnRoomSymbol('my-ext:spark')).toBe('my-ext:spark');
    expect(roomColorCss('my-ext:ember')).toBe('#ff7a3c');

    // Earned while playing: the next list has it, without a restart.
    level = 5;
    expect(values(avatarOptions())).toEqual(['my-ext:comet', 'my-ext:plain']);
    expect(ownedExtensionEmblems()).toEqual(['my-ext:star']);
    expect(ownedExtensionRoomSymbols()).toEqual(['my-ext:spark']);
    expect(ownedExtensionRoomColors()).toEqual(['my-ext:ember']);
    expect(announced('av')).toEqual(['my-ext:comet', 'my-ext:plain']);
    expect(announced('em')).toEqual(['my-ext:star']);
    expect(announced('sy')).toEqual(['my-ext:spark']);
    expect(announced('co')).toEqual(['my-ext:ember']);
    expect(avatarPaths('my-ext:comet')).toEqual(COMET);
  });

  it('goes out as the game default when a saved choice is unavailable, and as itself when it is back', () => {
    const send = (): Record<string, unknown> => withOwnCosmetics({ type: 'create_room', avatar: 'my-ext:comet', emblem: 'my-ext:star', symbol: 'my-ext:spark', color: 'my-ext:ember' }) as Record<string, unknown>;
    expect(send()).toMatchObject({ avatar: DEFAULT_AVATAR, emblem: DEFAULT_EMBLEM, symbol: DEFAULT_ROOM_LOOK.symbol, color: DEFAULT_ROOM_LOOK.color });
    expect(ownAvatar('my-ext:comet')).toBe(DEFAULT_AVATAR);
    expect(ownEmblem('my-ext:star')).toBe(DEFAULT_EMBLEM);
    expect(ownRoomLook({ ...DEFAULT_ROOM_LOOK, symbol: 'my-ext:spark', color: 'my-ext:ember' })).toMatchObject({ symbol: DEFAULT_ROOM_LOOK.symbol, color: DEFAULT_ROOM_LOOK.color });
    expect(withOwnCosmetics({ type: 'set_avatar', avatar: 'my-ext:plain' })).toMatchObject({ avatar: 'my-ext:plain' });

    level = 5;
    expect(send()).toMatchObject({ avatar: 'my-ext:comet', emblem: 'my-ext:star', symbol: 'my-ext:spark', color: 'my-ext:ember' });

    // Lost again (a progression that was reset): back to the default, the saved name itself untouched.
    level = 1;
    expect(send()).toMatchObject({ avatar: DEFAULT_AVATAR });
  });

  it('counts a throw as unavailable and names it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    resetAvatars();
    new ExtensionHost({ app: {} as App, extensions: [{ ...extension(), id: 'broken', avatars: [{ id: 'bad', name: text('Bad'), paths: COMET, available: () => { throw new Error('no store'); } }] }] }).start();
    expect(values(avatarOptions())).toEqual([]);
    expect(cosmeticClaims().av).toEqual([]);
    expect(ownAvatar('broken:bad')).toBe(DEFAULT_AVATAR);
    expect(error).toHaveBeenCalledOnce();
  });

  it('is checked: available must be a function', () => {
    expect(cosmeticProblems(extension())).toEqual([]);
    const bad = { ...extension(), avatars: [{ id: 'comet', name: text('Comet'), paths: COMET, available: true as unknown as () => boolean }] };
    expect(cosmeticProblems(bad).join()).toContain('available must be a function');
  });
});
