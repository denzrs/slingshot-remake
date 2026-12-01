import { describe, expect, it } from 'vitest';
import { allLooks, builtInLookOf, FALLBACK_LOOK, getLook, isLook, LOOKS, lookFrom, lookName, resolveLook, setLook } from '../../src/data/look';
import { getLang, setLang } from '../../src/platform/i18n';
import { painterFor, registerLook } from '../../src/render/looks';
import { classic } from '../../src/render/looks/classic';
import { forged } from '../../src/render/looks/forged';
import { defineExtension, problemsWith } from '../../src/extensions/registry';
import { ExtensionHost } from '../../src/extensions/host';
import radar from '../../src/extensions/bundled/radar-look';
import type { App } from '../../src/ui/screens/app';

const title = { de: 'Meine', en: 'Mine' };
const ship = () => undefined;

describe('registering a look', () => {
  it('builds a look on another one: the elements it does not draw are the base look\'s own', () => {
    expect(registerLook({ id: 'ex-a:one', title, extends: 'forged', painter: { ship } })).toEqual([]);
    const painter = painterFor('ex-a:one');
    expect(painter.id).toBe('ex-a:one');
    expect(painter.ship).toBe(ship);
    expect(painter.planet).toBe(forged.planet);
    expect(painter.sky).toBe(forged.sky);
    expect(painter.note).toBe(forged.note);
    expect(Object.keys(painter).sort()).toEqual(Object.keys(classic).sort());
  });

  it('leaves the built-in painters as they were', () => {
    registerLook({ id: 'ex-b:one', title, extends: 'classic', painter: { ship } });
    expect(painterFor('classic')).toBe(classic);
    expect(classic.ship).not.toBe(ship);
    expect(painterFor('forged')).toBe(forged);
  });

  it('may build on a look an extension added before', () => {
    registerLook({ id: 'ex-c:base', title, extends: 'classic', painter: { ship, note: 'A base.' } });
    expect(registerLook({ id: 'ex-c:top', title, extends: 'ex-c:base', painter: {} })).toEqual([]);
    expect(painterFor('ex-c:top').ship).toBe(ship);
    expect(painterFor('ex-c:top').note).toBe('A base.');
  });

  it('may stand alone when it draws every element', () => {
    const { id: _id, ...every } = classic;
    expect(registerLook({ id: 'ex-d:alone', title, painter: { ...every, note: 'Alone.' } })).toEqual([]);
    expect(painterFor('ex-d:alone').note).toBe('Alone.');
    const { sky: _sky, ...fewer } = every;
    expect(registerLook({ id: 'ex-d:partial', title, painter: fewer })[0]).toMatch(/draws every element itself; missing: sky/);
    expect(isLook('ex-d:partial')).toBe(false);
  });

  it('is refused, with a sentence, when it is not well formed', () => {
    expect(registerLook({ id: 'forged', title, extends: 'classic', painter: {} })[0]).toMatch(/not a look name/);
    expect(registerLook({ id: 'Ex:One', title, extends: 'classic', painter: {} })[0]).toMatch(/not a look name/);
    expect(registerLook({ id: 'ex-e:one', title: { de: '', en: 'x' }, extends: 'classic', painter: {} })[0]).toMatch(/both languages/);
    expect(registerLook({ id: 'ex-e:two', title, extends: 'ex-nobody:none', painter: {} })[0]).toMatch(/does not have/);
    expect(registerLook({ id: 'ex-e:three', title, extends: 'classic', painter: { nothing: ship } as never })[0]).toMatch(/not an element/);
    expect(registerLook({ id: 'ex-e:four', title, extends: 'classic', painter: { ship: 3 } as never })[0]).toMatch(/not the kind/);
    expect(isLook('ex-e:one')).toBe(false);
    expect(registerLook({ id: 'ex-e:five', title, extends: 'classic', painter: {} })).toEqual([]);
    expect(registerLook({ id: 'ex-e:five', title, extends: 'classic', painter: {} })[0]).toMatch(/taken/);
  });
});

describe('which look is drawn', () => {
  it('lists the built-in looks first, then the added ones in the order they came', () => {
    registerLook({ id: 'ex-f:first', title, extends: 'classic', painter: {} });
    registerLook({ id: 'ex-f:second', title, extends: 'classic', painter: {} });
    const all = allLooks();
    expect(all.slice(0, 3)).toEqual([...LOOKS]);
    expect(all.indexOf('ex-f:first')).toBeLessThan(all.indexOf('ex-f:second'));
  });

  it('plays a look this build does not have as the fallback, and takes it up when its extension registers', () => {
    setLook('ex-g:later');
    expect(getLook()).toBe(FALLBACK_LOOK);
    expect(painterFor('ex-g:later')).toBe(classic);
    registerLook({ id: 'ex-g:later', title, extends: 'holo', painter: {} });
    expect(getLook()).toBe('ex-g:later');
    setLook('forged');
    expect(getLook()).toBe('forged');
    setLook('classic');
  });

  it('keeps a saved extension look even when it is not here, and sets right what is nonsense', () => {
    expect(lookFrom('ex-h:away')).toBe('ex-h:away');
    expect(isLook('ex-h:away')).toBe(false);
    expect(resolveLook('ex-h:away')).toBe(FALLBACK_LOOK);
    expect(builtInLookOf('ex-h:away')).toBe(FALLBACK_LOOK);
    expect(lookFrom('refined')).toBe('forged');
    for (const bad of ['', 'nonsense', 'Ex:One', 'a:b:c', 3, null, undefined, 'constructor', '__proto__:x']) expect(lookFrom(bad)).toBeUndefined();
    expect(painterFor('constructor' as never)).toBe(classic);
  });

  it('names an added look in the player\'s language', () => {
    registerLook({ id: 'ex-i:named', title: { de: 'Benannt', en: 'Named' }, extends: 'classic', painter: {} });
    const lang = getLang();
    setLang('de');
    expect(lookName('ex-i:named')).toBe('Benannt');
    setLang('en');
    expect(lookName('ex-i:named')).toBe('Named');
    expect(lookName('classic')).toBe('Simple');
    setLang(lang);
  });
});

describe('looks of an extension', () => {
  const extension = (id: string, looks: NonNullable<Parameters<typeof defineExtension>[0]['looks']>) => defineExtension({ id, title, description: title, looks });

  it('needs a name, a title in both languages and a painter', () => {
    expect(problemsWith(extension('ex-j', [{ id: 'fine', title, painter: {} }]))).toEqual([]);
    expect(problemsWith(extension('ex-j', [{ id: 'Not Fine', title, painter: {} }]))).toHaveLength(1);
    expect(problemsWith(extension('ex-j', [{ id: 'fine', title: { de: 'x', en: ' ' }, painter: {} }]))).toHaveLength(1);
    expect(problemsWith(extension('ex-j', [{ id: 'fine', title, painter: undefined as never }]))).toHaveLength(1);
  });

  it('is registered when the game starts, under the extension\'s id', () => {
    const host = new ExtensionHost({ app: {} as App, extensions: [extension('ex-k', [{ id: 'look', title, extends: 'holo', painter: {} }])] });
    host.start();
    expect(isLook('ex-k:look')).toBe(true);
    expect(painterFor('ex-k:look').planet).toBe(painterFor('holo').planet);
  });

  it('names a look that cannot be added on the console and goes on', () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      new ExtensionHost({ app: {} as App, extensions: [extension('ex-l', [{ id: 'bad', title, extends: 'ex-nobody:none', painter: {} }])] }).start();
    } finally {
      console.error = original;
    }
    expect(errors.join('')).toMatch(/ex-l: the look bad was left out/);
    expect(isLook('ex-l:bad')).toBe(false);
  });

  it('has an example that is a complete look beside the built-in ones', () => {
    expect(problemsWith(radar)).toEqual([]);
    new ExtensionHost({ app: {} as App, extensions: [radar] }).start();
    const look = painterFor('radar-look:scope');
    expect(look.ship).not.toBe(classic.ship);
    expect(look.planet).toBe(classic.planet);
    expect(Object.keys(look).sort()).toEqual(Object.keys(classic).sort());
  });
});
