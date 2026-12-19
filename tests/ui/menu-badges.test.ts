import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Menu, type MenuItem, type Screen } from '../../src/ui/menu/menu';
import type { Sound } from '../../src/platform/audio';
import { FakeElement, installFakeDom, removeFakeDom } from '../fake-dom';

const walk = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap((child) => (typeof child === 'string' ? [] : walk(child)))];

/** A selector of the kind the menu asks: `[data-items]` and `[data-section="x"]`. */
function matchSelector(el: FakeElement, selector: string): boolean {
  const [, name, value] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(selector) ?? [];
  if (!name) return false;
  return el.attributes.has(name) && (value === undefined || el.attributes.get(name) === value);
}

describe('the rows of the menu that carry a tag and words that follow something', () => {
  beforeEach(() => {
    installFakeDom();
    Object.assign(FakeElement.prototype, {
      nodeType: 1,
      focus: () => undefined,
      getAttribute(this: FakeElement, name: string) { return this.attributes.get(name) ?? null; },
      prepend(this: FakeElement, ...nodes: (FakeElement | string)[]) { this.children.unshift(...nodes); for (const node of nodes) if (typeof node !== 'string') node.parent = this; },
      querySelector(this: FakeElement, selector: string) { return walk(this).find((el) => el !== this && matchSelector(el, selector)) ?? null; },
    });
    vi.stubGlobal('HTMLButtonElement', class {});
    vi.stubGlobal('window', {});
  });
  afterEach(removeFakeDom);

  /** Opens a page of the given rows on a menu over a fake root and returns what was drawn. */
  function show(items: MenuItem[]): { menu: Menu; root: FakeElement; drawn: () => FakeElement[] } {
    const root = document.createElement('div') as unknown as FakeElement;
    const sound = { blip: () => undefined, select: () => undefined } as unknown as Sound;
    const menu = new Menu(root as unknown as HTMLElement, sound);
    const list = document.createElement('div') as unknown as FakeElement;
    list.setAttribute('data-items', '');
    const screen: Screen = { build: () => list as unknown as HTMLElement, items };
    menu.open(() => screen);
    return { menu, root, drawn: () => list.children.filter((child): child is FakeElement => typeof child !== 'string') };
  }
  const cardOf = (extra: Partial<Extract<MenuItem, { kind: 'action' }>>): MenuItem => ({ kind: 'action', label: 'Rooms', hint: 'Find one', icon: () => document.createElement('i'), run: () => undefined, ...extra });

  it('draws the badge of a card as a tag in its corner, in the colour of its tone', () => {
    const { drawn } = show([cardOf({ badge: 'new', badgeTone: 'online' })]);
    const [card] = drawn();
    const [tag] = card.all('item__badge--corner');
    expect(tag.textContent).toBe('new');
    expect(tag.dataset.tone).toBe('online');
    expect(tag.hidden).toBe(false);
  });

  it('draws the accent tone when a card gives none, and no tag when it has no badge', () => {
    const { drawn } = show([cardOf({ badge: 'new' }), cardOf({})]);
    const [withBadge, without] = drawn();
    expect(withBadge.all('item__badge--corner')[0].dataset.tone).toBe('accent');
    expect(without.all('item__badge--corner')).toHaveLength(0);
  });

  it('reads a badge and a label again on every refresh', () => {
    let open = 1;
    const { menu, drawn } = show([cardOf({ badge: `${open} open`, liveBadge: () => `${open} open`, label: 'Rooms 1', liveLabel: () => `Rooms ${open}` })]);
    const [card] = drawn();
    const tag = card.all('item__badge--corner')[0];
    const title = card.all('item__title')[0];
    expect(tag.textContent).toBe('1 open');
    expect(title.textContent).toBe('Rooms 1');
    open = 3;
    expect(tag.textContent).toBe('1 open');
    menu.refresh();
    expect(tag.textContent).toBe('3 open');
    expect(title.textContent).toBe('Rooms 3');
  });

  it('hides a tag whose text became empty, and shows it again', () => {
    let word = 'new';
    const { menu, drawn } = show([cardOf({ badge: word, liveBadge: () => word })]);
    const tag = drawn()[0].all('item__badge--corner')[0];
    word = '';
    menu.refresh();
    expect(tag.hidden).toBe(true);
    word = 'hot';
    menu.refresh();
    expect(tag.hidden).toBe(false);
    expect(tag.textContent).toBe('hot');
  });

  it('keeps the badge of a row of the rail after its label, and reads it again', () => {
    let count = '2';
    const { menu, drawn } = show([{ kind: 'action', label: 'Arena', badge: count, liveBadge: () => count, run: () => undefined }]);
    const [row] = drawn();
    const badge = row.all('item__badge')[0];
    expect(row.children[0]).toBe('Arena');
    expect(badge.textContent).toBe('2');
    count = '';
    menu.refresh();
    expect(badge.hidden).toBe(true);
  });

  it('draws a row without a badge exactly as before', () => {
    const { drawn } = show([{ kind: 'action', label: 'Plain', run: () => undefined }]);
    const [row] = drawn();
    expect(row.children).toEqual(['Plain']);
  });

  it('puts the attributes of a row on its element', () => {
    const { drawn } = show([{ kind: 'action', label: 'Arena', attrs: { 'data-entry': 'my-ext', 'data-kind': 'section' }, run: () => undefined }]);
    expect(drawn()[0].attributes.get('data-entry')).toBe('my-ext');
    expect(drawn()[0].attributes.get('data-kind')).toBe('section');
  });
});
