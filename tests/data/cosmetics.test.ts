import { afterEach, describe, expect, it, vi } from 'vitest';
import { badgeDefinition } from '../../src/data/badges';
import { AVATAR_PATHS, AVATARS, DEFAULT_AVATAR, avatarFrom, avatarPaths, drawnAvatar, extensionAvatarName, ownAvatar, ownedExtensionAvatars, registerAvatar, resetAvatars } from '../../src/data/avatars';
import { EMBLEM_PATHS, EMBLEMS, DEFAULT_EMBLEM, drawnEmblem, emblemFrom, emblemPaths, ownEmblem, registerEmblem, resetEmblems } from '../../src/data/emblems';
import { hashOf, isExtensionName, pathProblems, placeholderFor } from '../../src/data/cosmetics';
import { DEFAULT_ROOM_LOOK, ROOM_COLORS, ROOM_SYMBOLS, drawnRoomSymbol, extensionRoomSymbolPaths, ownRoomLook, registerRoomColor, registerRoomSymbol, resetRoomLooks, roomColorCss, roomLookFrom } from '../../src/data/roomLook';
import { setLang } from '../../src/platform/i18n';
import { cosmeticProblems, registerExtensionCosmetics } from '../../src/extensions/cosmetics';
import { enabledExtensions } from '../../src/extensions/registry';
import { installedExtensions } from '../../src/extensions/installed';
import type { Extension } from '../../src/extensions/types';

const SHAPE = ['M2 2h20v20H2Z'];
const name = (text: string) => ({ de: `${text} de`, en: `${text} en` });

afterEach(() => {
  resetAvatars();
  resetEmblems();
  resetRoomLooks();
  setLang('de');
  vi.restoreAllMocks();
});

describe('names of cosmetics', () => {
  it('are extension:name, lower case, digits and hyphens', () => {
    expect(isExtensionName('mine:fox')).toBe(true);
    expect(isExtensionName('my-pack:red-fox-2')).toBe(true);
    for (const bad of ['rocket', 'Mine:fox', 'mine:', ':fox', 'a:b:c', 'mine:fox!', 'mine:-fox', 'mine:a--b', 7, null, 'x:'.padEnd(80, 'y')]) expect(isExtensionName(bad), String(bad)).toBe(false);
  });

  it('fall back by a hash that is the same everywhere', () => {
    expect(hashOf('mine:fox')).toBe(hashOf('mine:fox'));
    expect(placeholderFor(['a', 'b', 'c'], 'mine:fox')).toBe(placeholderFor(['a', 'b', 'c'], 'mine:fox'));
    // Pinned: a change to the hash would show a stranger's symbol differently from one version to the next.
    expect(hashOf('mine:fox')).toBe(2998126953);
  });

  it('only take path data on the grid', () => {
    expect(pathProblems(SHAPE)).toEqual([]);
    expect(pathProblems([])).not.toEqual([]);
    expect(pathProblems(['<svg onload=alert(1)>'])).not.toEqual([]);
    expect(pathProblems(['L2 2'])).not.toEqual([]);
    expect(pathProblems(['M0 0h'.repeat(1000)])).not.toEqual([]);
    expect(pathProblems(Array(17).fill('M0 0'))).not.toEqual([]);
  });
});

describe('avatars of extensions', () => {
  it('are registered once, by name, with a name in both languages', () => {
    expect(registerAvatar({ id: 'mine:fox', name: name('Fuchs'), paths: SHAPE })).toEqual([]);
    expect(registerAvatar({ id: 'mine:fox', name: name('Fuchs'), paths: SHAPE })).toEqual(['"mine:fox" is taken']);
    expect(registerAvatar({ id: 'fox' as 'a:b', name: name('x'), paths: SHAPE })).not.toEqual([]);
    expect(registerAvatar({ id: 'mine:cat', name: { de: '', en: 'Cat' }, paths: SHAPE })).not.toEqual([]);
    expect(registerAvatar({ id: 'mine:bad', name: name('x'), paths: [] })).not.toEqual([]);
    expect(ownedExtensionAvatars()).toEqual(['mine:fox']);
  });

  it('are drawn as themselves where the extension is, and as a neutral avatar of the game where it is not', () => {
    expect(avatarPaths('gem')).toBe(AVATAR_PATHS.gem);
    const stranger = drawnAvatar('mine:fox');
    expect((AVATARS as readonly string[]).includes(stranger)).toBe(true);
    expect(avatarPaths('mine:fox')).toBe(AVATAR_PATHS[stranger as keyof typeof AVATAR_PATHS]);
    // The same stand-in every time, and never one of the loaded symbols.
    expect(drawnAvatar('mine:fox')).toBe(stranger);
    for (let i = 0; i < 200; i++) expect(['skull', 'heart', 'ghost', 'bolt']).not.toContain(drawnAvatar(`ext${i}:thing`));
    registerAvatar({ id: 'mine:fox', name: name('Fuchs'), paths: SHAPE });
    expect(drawnAvatar('mine:fox')).toBe('mine:fox');
    expect(avatarPaths('mine:fox')).toBe(SHAPE);
    expect(avatarPaths('other:thing').length).toBeGreaterThan(0);
  });

  it('keep a saved choice that is not here, and offer others only what the client has', () => {
    expect(avatarFrom('mine:fox')).toBe('mine:fox');
    expect(avatarFrom('planet')).toBe(DEFAULT_AVATAR);
    expect(avatarFrom('<b>')).toBe(DEFAULT_AVATAR);
    expect(ownAvatar('mine:fox')).toBe(DEFAULT_AVATAR);
    expect(ownAvatar('gem')).toBe('gem');
    registerAvatar({ id: 'mine:fox', name: name('Fuchs'), paths: SHAPE });
    expect(ownAvatar('mine:fox')).toBe('mine:fox');
  });

  it('are named in the language of the player', () => {
    registerAvatar({ id: 'mine:fox', name: { de: 'Fuchs', en: 'Fox' }, paths: SHAPE });
    expect(extensionAvatarName('mine:fox')).toBe('Fuchs');
    setLang('en');
    expect(extensionAvatarName('mine:fox')).toBe('Fox');
    expect(extensionAvatarName('gem')).toBeNull();
  });
});

describe('emblems of extensions', () => {
  it('fall back the same way', () => {
    expect(emblemPaths('crown')).toBe(EMBLEM_PATHS.crown);
    expect((EMBLEMS as readonly string[]).includes(drawnEmblem('mine:eagle'))).toBe(true);
    expect(emblemFrom('mine:eagle')).toBe('mine:eagle');
    expect(emblemFrom('rocket')).toBe(DEFAULT_EMBLEM);
    expect(ownEmblem('mine:eagle')).toBe(DEFAULT_EMBLEM);
    expect(registerEmblem({ id: 'mine:eagle', name: name('Adler'), paths: SHAPE })).toEqual([]);
    expect(emblemPaths('mine:eagle')).toBe(SHAPE);
    expect(ownEmblem('mine:eagle')).toBe('mine:eagle');
  });
});

describe('room symbols and colours of extensions', () => {
  it('are drawn as themselves or by a stand-in, and a colour is always something CSS can paint', () => {
    expect(registerRoomSymbol({ id: 'mine:spark', name: name('Funke'), paths: SHAPE })).toEqual([]);
    expect(registerRoomColor({ id: 'mine:sunset', name: name('Abendrot'), color: '#ff7a45' })).toEqual([]);
    expect(registerRoomColor({ id: 'mine:bad', name: name('x'), color: 'red' })).not.toEqual([]);
    expect(extensionRoomSymbolPaths('mine:spark')).toBe(SHAPE);
    expect(drawnRoomSymbol('mine:spark')).toBe('mine:spark');
    expect(roomColorCss('mine:sunset')).toBe('#ff7a45');
    resetRoomLooks();
    expect((ROOM_SYMBOLS as readonly string[]).includes(drawnRoomSymbol('mine:spark'))).toBe(true);
    expect((ROOM_COLORS as readonly string[]).includes(roomColorCss('mine:sunset'))).toBe(true);
    // A colour that already is one passes through, so the conversion can be applied twice.
    expect(roomColorCss('#123456')).toBe('#123456');
    expect(roomColorCss(ROOM_COLORS[3])).toBe(ROOM_COLORS[3]);
  });

  it('are kept in a saved look, and sent only when the client has them', () => {
    const saved = { visibility: 'private', symbol: 'mine:spark', color: 'mine:sunset' };
    expect(roomLookFrom(saved)).toEqual(saved);
    expect(roomLookFrom({ symbol: 'dragon', color: 'red' })).toEqual(DEFAULT_ROOM_LOOK);
    expect(ownRoomLook(roomLookFrom(saved))).toEqual({ visibility: 'private', symbol: DEFAULT_ROOM_LOOK.symbol, color: DEFAULT_ROOM_LOOK.color });
    registerRoomSymbol({ id: 'mine:spark', name: name('Funke'), paths: SHAPE });
    expect(ownRoomLook(roomLookFrom(saved)).symbol).toBe('mine:spark');
  });
});

describe('an extension that brings cosmetics', () => {
  const extension = (extra: Partial<Extension>): Extension => ({ id: 'mine', title: name('m'), description: name('m'), ...extra });

  it('is checked for names, both languages, shapes and colours', () => {
    expect(cosmeticProblems(extension({ avatars: [{ id: 'fox', name: name('Fuchs'), paths: SHAPE }] }))).toEqual([]);
    expect(cosmeticProblems(extension({ avatars: [{ id: 'Fox', name: name('x'), paths: SHAPE }] })).join()).toContain('lower case');
    expect(cosmeticProblems(extension({ emblems: [{ id: 'a', name: { de: 'A', en: '' }, paths: SHAPE }] })).join()).toContain('both languages');
    expect(cosmeticProblems(extension({ roomSymbols: [{ id: 'a', name: name('A'), paths: ['no'] }] })).join()).toContain('path');
    expect(cosmeticProblems(extension({ roomColors: [{ id: 'a', name: name('A'), color: 'blue' }] })).join()).toContain('#rrggbb');
    expect(cosmeticProblems(extension({ avatars: [{ id: 'a', name: name('A'), paths: SHAPE }, { id: 'a', name: name('A'), paths: SHAPE }] })).join()).toContain('twice');
  });

  it('is left out as a whole when a cosmetic is broken, and counts as doing something without anything else', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = extension({ avatars: [{ id: 'fox', name: name('Fuchs'), paths: SHAPE }] });
    const bad = extension({ id: 'broken', avatars: [{ id: 'fox', name: name('Fuchs'), paths: [] }] });
    expect(enabledExtensions([good, bad]).map((e) => e.id)).toEqual(['mine']);
    expect(error).toHaveBeenCalled();
  });

  it('registers its cosmetics under its own name and names one it has to leave out', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerExtensionCosmetics(extension({
      avatars: [{ id: 'fox', name: name('Fuchs'), paths: SHAPE }],
      emblems: [{ id: 'star', name: name('Stern'), paths: SHAPE }],
      roomSymbols: [{ id: 'spark', name: name('Funke'), paths: SHAPE }],
      roomColors: [{ id: 'sunset', name: name('Abendrot'), color: '#ff7a45' }],
    }));
    expect(ownedExtensionAvatars()).toEqual(['mine:fox']);
    expect(roomColorCss('mine:sunset')).toBe('#ff7a45');
    expect(error).not.toHaveBeenCalled();
    // Registered again (a second extension with the same id cannot get here, but the registry is the last word).
    registerExtensionCosmetics(extension({ avatars: [{ id: 'fox', name: name('Fuchs'), paths: SHAPE }] }));
    expect(error).toHaveBeenCalledOnce();
  });

  it('is in the build as an example, opt-in, and makes the four things it names', () => {
    const example = installedExtensions.find((e) => e.id === 'badge-pack');
    expect(example?.optIn).toBe(true);
    expect(cosmeticProblems(example!)).toEqual([]);
    expect(example!.avatars).toHaveLength(1);
    expect(example!.emblems).toHaveLength(1);
  });
});

describe('a badge', () => {
  const withBadges = (extra: Partial<Extension>): Extension => ({ id: 'mine', title: name('m'), description: name('m'), ...extra });
  const badge = (over: object) => cosmeticProblems(withBadges({ badges: [{ id: 'gold', name: name('Gold'), paths: ['M1 1h2v2Z'], ...over }] })).join();

  it('may leave its colour out, and is held to #rrggbb when it has one', () => {
    expect(badge({})).toBe('');
    expect(badge({ color: '#ffd27a' })).toBe('');
    expect(badge({ color: 'gold' })).toContain('#rrggbb');
    expect(badge({ paths: [] })).toContain('paths');
  });

  it('a client does not have has no stand-in', () => {
    expect(badgeDefinition('nobody:gold')).toBeNull();
    expect(badgeDefinition(null)).toBeNull();
  });
});
