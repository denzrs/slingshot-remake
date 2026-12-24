/**
 * A small stand-in for the document, for tests of code that builds elements with `h()` and reads them back. The project has no
 * jsdom: a page that needs real layout is checked in a browser, and what a test needs is the tree, the classes, the attributes and
 * the text. Install it with `installFakeDom()` and take it down again with `removeFakeDom()`.
 */
import { vi } from 'vitest';

export class FakeElement {
  tagName: string;
  className = '';
  hidden = false;
  parent: FakeElement | null = null;
  children: (FakeElement | string)[] = [];
  attributes = new Map<string, string>();
  /** Inline style: properties set directly (`style.color`) and custom properties (`setProperty`). */
  style: Record<string, string> & { setProperty(name: string, value: string): void } = Object.assign({} as Record<string, string>, {
    setProperty(this: Record<string, string>, name: string, value: string) { this[name] = value; },
  });

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) if (typeof node !== 'string') { node.remove(); node.parent = this; }
    this.children.push(...nodes);
  }

  prepend(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) if (typeof node !== 'string') { node.remove(); node.parent = this; }
    this.children.unshift(...nodes);
  }

  /** Takes the element out of its parent, as in a browser (an element has one parent: appending it elsewhere moves it). */
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  /** Puts the nodes right behind this element, in its parent. */
  after(...nodes: FakeElement[]): void {
    const parent = this.parent;
    if (!parent) return;
    for (const node of nodes) node.remove();
    parent.children.splice(parent.children.indexOf(this) + 1, 0, ...nodes);
    for (const node of nodes) node.parent = parent;
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    this.children = [];
    this.append(...nodes);
  }

  /** Events never fire here: a test that needs one calls the handler itself. */
  addEventListener(): void {}

  removeEventListener(): void {}

  matches(): boolean {
    return false;
  }

  /** `data-*` as a code that sets `dataset.name` writes it; a test reads it back here. */
  dataset: Record<string, string> = {};

  /** The classes in `className`, which is where a test reads them. */
  classList = {
    contains: (name: string): boolean => this.className.split(' ').includes(name),
    add: (...names: string[]): void => {
      for (const name of names) if (!this.classList.contains(name)) this.className = `${this.className} ${name}`.trim();
    },
    remove: (...names: string[]): void => {
      this.className = this.className.split(' ').filter((name) => name && !names.includes(name)).join(' ');
    },
    toggle: (name: string, force?: boolean): boolean => {
      const on = force ?? !this.classList.contains(name);
      if (on) this.classList.add(name); else this.classList.remove(name);
      return on;
    },
  };

  /** A canvas with no drawing context, which the code that draws icons already allows for. */
  getContext(): null {
    return null;
  }

    setAttribute(name: string, value: string): void {
    // `hidden=""` is the attribute for the property, as in a browser.
    if (name === 'hidden') this.hidden = true;
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    if (name === 'hidden') this.hidden = false;
    this.attributes.delete(name);
  }

  get textContent(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }

  set textContent(text: string) {
    this.children = [text];
  }

  /** The descendants, depth first, that have the class. */
  all(className: string): FakeElement[] {
    return this.children.flatMap((child) => (typeof child === 'string' ? [] : [...(child.className.split(' ').includes(className) ? [child] : []), ...child.all(className)]));
  }
}

export function installFakeDom(): void {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
}

export function removeFakeDom(): void {
  vi.unstubAllGlobals();
}
