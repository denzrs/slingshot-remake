import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineExtension, enabledExtensions, extensionsAsked, problemsWith, resetEnabledRule, setEnabledRule } from '../../src/extensions/registry';
import { installedExtensions } from '../../src/extensions/installed';
import type { Extension } from '../../src/extensions/types';

const both = (text: string) => ({ de: text, en: text });
const observer = (id: string, extra: Partial<Extension> = {}): Extension => ({ id, title: both(id), description: both(id), observe: () => {}, ...extra });

afterEach(() => {
  resetEnabledRule();
  vi.restoreAllMocks();
});

describe('which extensions are on', () => {
  it('turns on every extension that is not opt-in, and an opt-in one only when the address names it', () => {
    const list = [observer('plain'), observer('asked-for', { optIn: true }), observer('left-off', { optIn: true })];
    expect(enabledExtensions(list, '').map((e) => e.id)).toEqual(['plain']);
    expect(enabledExtensions(list, '?ext=asked-for').map((e) => e.id)).toEqual(['plain', 'asked-for']);
    expect(enabledExtensions(list, '?ext=asked-for,left-off').map((e) => e.id)).toEqual(['plain', 'asked-for', 'left-off']);
  });

  it('reads several names and ignores the blanks', () => {
    expect([...extensionsAsked('?ext=a, b,,c')]).toEqual(['a', 'b', 'c']);
    expect(extensionsAsked('').size).toBe(0);
  });

  it('lets a build replace the rule', () => {
    setEnabledRule((extension) => extension.id === 'only-this');
    expect(enabledExtensions([observer('only-this'), observer('other')]).map((e) => e.id)).toEqual(['only-this']);
  });
});

describe('what makes an extension broken', () => {
  it('needs an id of lower case letters, digits and hyphens', () => {
    expect(problemsWith(observer('Not Valid'))).toHaveLength(1);
    expect(problemsWith(observer('fine-1'))).toEqual([]);
  });

  it('needs both languages in every text', () => {
    expect(problemsWith(observer('a', { title: { de: 'x', en: '' } }))).toHaveLength(1);
    expect(problemsWith(observer('a', { page: { hint: { de: 'x', en: '' }, open: () => { throw new Error('unused'); } } }))).toHaveLength(1);
  });

  it('needs the order and the condition of a page to be a number and a function', () => {
    const page = (extra: object) => observer('a', { page: { hint: { de: 'x', en: 'x' }, open: () => { throw new Error('unused'); }, ...extra } as Extension['page'] });
    expect(problemsWith(page({ order: 5, hidden: () => false }))).toEqual([]);
    expect(problemsWith(page({ order: Number.NaN }))).toEqual(['page.order must be a finite number']);
    expect(problemsWith(page({ order: Infinity }))).toEqual(['page.order must be a finite number']);
    expect(problemsWith(page({ hidden: true }))).toEqual(['page.hidden must be a function']);
  });

  it('needs a bonus to be well formed: both languages, a colour, whole points and a detect', () => {
    const bonus = { id: 'far', name: both('x'), hint: both('x'), color: '#aabbcc', points: 50, detect: () => true };
    expect(problemsWith(observer('a', { bonuses: [bonus] }))).toEqual([]);
    expect(problemsWith(observer('a', { bonuses: [{ ...bonus, name: { de: 'x', en: '' } }] }))).toHaveLength(1);
    expect(problemsWith(observer('a', { bonuses: [{ ...bonus, color: 'blue' }] }))).toHaveLength(1);
    expect(problemsWith(observer('a', { bonuses: [{ ...bonus, points: 1.5 }] }))).toHaveLength(1);
    expect(problemsWith(observer('a', { bonuses: [{ ...bonus, id: 'Far Hit' }] }))).toHaveLength(1);
    // A bonus is something to do on its own.
    expect(problemsWith({ id: 'only-bonus', title: both('x'), description: both('x'), bonuses: [bonus] })).toEqual([]);
  });

  it('needs to do something', () => {
    expect(problemsWith({ id: 'idle', title: both('x'), description: both('x') })).toHaveLength(1);
  });

  it('is left out, with the console naming it, and so is a second one with the same id', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const list = [observer('good'), observer('Bad Id'), observer('good')];
    expect(enabledExtensions(list).map((e) => e.id)).toEqual(['good']);
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('the extensions in this build', () => {
  it('are all sound, and every id is its own', () => {
    for (const extension of installedExtensions) expect(problemsWith(extension), extension.id).toEqual([]);
    const ids = installedExtensions.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('include the examples, which stay off until asked for', () => {
    const ids = installedExtensions.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(['kill-ticker', 'heavy-planets', 'planet-lexicon']));
    // Without `?ext` only the build's own extensions (`local/`, on for everybody) are on, never an example.
    const on = enabledExtensions(installedExtensions, '').map((e) => e.id);
    expect(on).toEqual(['winter']);
  });
});

describe('an extension that is only help pages', () => {
  it('is an extension: a chapter of the help is something to add', () => {
    const text = { de: 'x', en: 'x' };
    const help: Extension = { id: 'only-help', title: text, description: text, helpPages: [{ id: 'p', title: text, body: [{ kind: 'paragraph', text }] }] };
    expect(problemsWith(help)).toEqual([]);
    expect(problemsWith({ id: 'empty', title: text, description: text })).not.toEqual([]);
  });
});

describe('an extension added from outside the files the build reads', () => {
  it('is installed once by id, and is then among the ones that are on', async () => {
    const { installExtension, installedExtensions } = await import('../../src/extensions/installed');
    const outside: Extension = defineExtension({ id: 'from-elsewhere', title: { de: 'x', en: 'x' }, description: { de: 'x', en: 'x' }, observe: () => {} });
    expect(installExtension(outside)).toBe(true);
    expect(installExtension(outside)).toBe(false);
    expect(installedExtensions.filter((e) => e.id === 'from-elsewhere')).toHaveLength(1);
    expect(enabledExtensions(installedExtensions).map((e) => e.id)).toContain('from-elsewhere');
  });
});
