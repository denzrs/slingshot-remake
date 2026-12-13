import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineDecided, setOnline } from '../../src/data/online';
import { defineExtension, onlineAllowed, onlineItem, requireOnline, type MenuItem, type Screen } from '../../src/extensions/api';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import type { App } from '../../src/ui/screens';

const both = (text: string) => ({ de: text, en: text });

/** An extension with a page whose one row opens the lobby, as any extension of the game can have. */
const myExt = defineExtension({
  id: 'my-ext',
  title: both('My extension'),
  description: both('A page that opens the online lobby.'),
  page: {
    hint: both('Duels'),
    open: (app) => ({
      build: () => { throw new Error('the row is under test, not the frame'); },
      items: [onlineItem(app, { kind: 'action', section: 'actions', label: 'Online', run: () => app.openLobby('rooms', { mode: 'my-ext:duel' }) })],
    }),
  },
});

/** An app as far as the page and the consent page touch it: a stack of pages and the lobby, which only notes that it was opened. */
function fakeApp() {
  const stack: Screen[] = [];
  const lobby = vi.fn();
  const app = {
    openLobby: lobby,
    menu: {
      push: (make: () => Screen) => { stack.push(make()); },
      back: () => { stack.pop(); },
    },
  } as unknown as App;
  return { app, stack, lobby };
}

/** The row of the extension's page, as the title screen's entry opens it. */
function pageRow(app: App): Extract<MenuItem, { kind: 'action' }> {
  const row = myExt.page!.open(app).items[0];
  if (row.kind !== 'action') throw new Error('an action row was expected');
  return row;
}

beforeEach(() => setPlatform({ storage: memoryStorage() }));
afterEach(() => resetPlatform());

describe('a page of an extension that opens the online lobby through the consent gate', () => {
  it('is exported with the game\'s own signatures', () => {
    expect(typeof requireOnline).toBe('function');
    expect(typeof onlineItem).toBe('function');
    expect(onlineAllowed()).toBe(false);
  });

  describe('while online is off', () => {
    beforeEach(() => setOnline(false));

    it('greys the row', () => {
      const { app } = fakeApp();
      expect(pageRow(app).className).toContain('item--offline');
    });

    it('asks on selection, leaves the lobby shut, and opens it after a yes', () => {
      const { app, stack, lobby } = fakeApp();
      pageRow(app).run();
      expect(lobby).not.toHaveBeenCalled();
      expect(stack).toHaveLength(1);
      const prompt = stack[0].items;
      expect(prompt.map((item) => item.kind === 'action' && item.primary)).toEqual([undefined, undefined, true]);
      const yes = prompt[2];
      if (yes.kind !== 'action') throw new Error('an action row was expected');
      yes.run();
      expect(onlineAllowed()).toBe(true);
      expect(stack).toHaveLength(0);
      expect(lobby).toHaveBeenCalledExactlyOnceWith('rooms', { mode: 'my-ext:duel' });
    });

    it('leaves online off and the lobby shut when the player keeps it off', () => {
      const { app, stack, lobby } = fakeApp();
      pageRow(app).run();
      const keepOff = stack[0].items[1];
      if (keepOff.kind !== 'action') throw new Error('an action row was expected');
      keepOff.run();
      expect(onlineAllowed()).toBe(false);
      expect(lobby).not.toHaveBeenCalled();
      expect(stack).toHaveLength(0);
    });
  });

  describe('while online is on', () => {
    beforeEach(() => setOnline(true));

    it('leaves the row as it is and runs it directly', () => {
      const { app, stack, lobby } = fakeApp();
      const row = pageRow(app);
      expect(row.className).toBeUndefined();
      row.run();
      expect(stack).toHaveLength(0);
      expect(lobby).toHaveBeenCalledExactlyOnceWith('rooms', { mode: 'my-ext:duel' });
    });
  });

  it('asks a player who has not decided, as it asks one who chose offline', () => {
    const { app, stack, lobby } = fakeApp();
    expect(onlineDecided()).toBe(false);
    pageRow(app).run();
    expect(stack).toHaveLength(1);
    expect(lobby).not.toHaveBeenCalled();
  });

  it('gates a run of its own with requireOnline', () => {
    const { app, stack } = fakeApp();
    const run = vi.fn();
    setOnline(true);
    requireOnline(app, run);
    expect(run).toHaveBeenCalledTimes(1);
    setOnline(false);
    requireOnline(app, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(stack).toHaveLength(1);
  });
});
