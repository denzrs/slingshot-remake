import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineExtension } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import { setLang } from '../../src/platform/i18n';
import { allGameModes, GAME_MODES, localGameModes, registeredGameModes } from '../../src/sim/modes';
import type { MenuItem } from '../../src/ui/menu/menu';
import type { App } from '../../src/ui/screens';
import { modePagerItems, neighbourLocalMode } from '../../src/ui/screens/setup';

const DUEL = 'my-ext:duel';
const COOP = 'my-ext:coop';

const mode = (id: string, extra: object = {}) => ({
  id,
  title: { de: `Titel ${id}`, en: `Title ${id}` },
  hint: { de: 'Ein Spiel', en: 'A game' },
  family: 'classic' as const,
  create: (settings: never, options: never) => new ClassicMatch(settings, options),
  ...extra,
});

/** An extension with two room games: `duel` is for rooms only, `coop` is played everywhere. */
const myExt = defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: 'Spiele für Räume.', en: 'Games for rooms.' },
  gameModes: [mode('duel', { online: 'only' }), mode('coop')],
});

const labels = (items: MenuItem[]): string[] => items.map((item) => ('label' in item && typeof item.label === 'string' ? item.label : ''));

let host: ExtensionHost;
beforeEach(() => {
  setLang('en');
  host = new ExtensionHost({ app: {} as App, extensions: [myExt] });
  host.start();
});
afterEach(() => {
  for (const id of registeredGameModes()) unregisterGameMode(id);
});

describe('a game mode that is online only', () => {
  it('is registered, and is still a mode a room can play and the create-room pager lists', () => {
    expect(registeredGameModes()).toEqual([DUEL, COOP]);
    // The lobby's pager reads `allGameModes`.
    expect(allGameModes()).toEqual([...GAME_MODES, DUEL, COOP]);
  });

  it('has no card on the Local overview, where the mode played everywhere has one', () => {
    const ids = host.entries().filter((entry) => entry.slot === 'modes').map((entry) => entry.id);
    expect(ids).not.toContain(DUEL);
    expect(ids).toContain(COOP);
  });

  it('is left out of the local modes, and so of the local pager', () => {
    expect(localGameModes()).toEqual([...GAME_MODES, COOP]);
    const tabs = labels(modePagerItems({} as App, 'classic'));
    expect(tabs).toHaveLength(GAME_MODES.length + 1);
    expect(tabs).not.toContain('Title duel');
    expect(tabs).toContain('Title coop');
  });

  it('is skipped by Q/E and swipe, in both directions', () => {
    expect(neighbourLocalMode('solar', 'next')).toBe(COOP);
    expect(neighbourLocalMode(COOP, 'next')).toBe('classic');
    expect(neighbourLocalMode('classic', 'previous')).toBe(COOP);
    expect(neighbourLocalMode(COOP, 'previous')).toBe('solar');
  });

  it('can be left again when a page of the extension opened its setup anyway', () => {
    expect(neighbourLocalMode(DUEL, 'next')).toBe('classic');
    expect(neighbourLocalMode(DUEL, 'previous')).toBe(COOP);
    expect(labels(modePagerItems({} as App, DUEL))[0]).toBe('Title duel');
  });

  it('changes nothing for a mode that does not say so', () => {
    for (const id of registeredGameModes()) unregisterGameMode(id);
    new ExtensionHost({ app: {} as App, extensions: [defineExtension({ ...myExt, gameModes: [mode('duel')] })] }).start();
    expect(localGameModes()).toEqual(allGameModes());
  });

  it('is checked by the registry: only "only" is a value', () => {
    expect(problemsWith(myExt)).toEqual([]);
    expect(problemsWith(defineExtension({ ...myExt, gameModes: [mode('duel', { online: 'never' })] }))).toHaveLength(1);
  });
});
