import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The online blocks (`onlineConnectionBlock`, `roomListBlock`, …) look the same wherever a page places them. Their rules are scoped to the class
 * every block root carries (`.lobby-block`), not to the lobby's page: a rule that styles what is inside a block and is written only for
 * `.menu-page--lobby` or `.menu-page--room` leaves a block on another page unstyled. What stays under the page's own class is the page: its
 * header, its body, its pager and the grid that places the blocks.
 */
const src = fileURLToPath(new URL('../../src', import.meta.url));

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return stylesheets(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

interface Rule { file: string; selectors: string[]; body: string }

/** The style rules of a stylesheet, those inside `@media` too: the selectors of each and what it declares. */
function rules(file: string): Rule[] {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const found: Rule[] = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === ';' || ch === '}') start = i + 1;
    if (ch !== '{') continue;
    const prelude = css.slice(start, i).trim();
    start = i + 1;
    if (!prelude || prelude.startsWith('@')) continue;
    const end = css.indexOf('}', i);
    const selectors: string[] = [];
    let depth = 0;
    let current = '';
    for (const c of prelude) {
      if (c === '(' || c === '[') depth++;
      if (c === ')' || c === ']') depth--;
      if (c === ',' && depth === 0) { selectors.push(current.trim()); current = ''; } else current += c;
    }
    selectors.push(current.trim());
    found.push({ file: file.slice(src.length + 1), selectors, body: css.slice(i + 1, end) });
    i = end;
    start = end + 1;
  }
  return found;
}

/** The tournament's own page keeps its own rules under the lobby's page class: it is not made of the blocks. */
const all = stylesheets(src).filter((file) => !file.includes('/ui/tournament/')).flatMap(rules);

/** What a page keeps for itself: the first thing after the page's class in a selector that is the page's, not a block's. */
const PAGE = /^(\.menu-page__(?!actions)|\.online-section-|\.mode-pager|\.lobby(?![\w-])|\.stats-ticker|\.online-view-title|\.room-deck(__layout)?(?![\w-])|\.lobby__card--wide|\.room-mobile-tabs|:not\()/;
/** What the page does while it shows a room (a smaller connection bar, closer buttons) is the page's state, not a look of those blocks. */
const ROOM_PAGE = /^\.(online-identity|online-profile|online-connection|menu-page__actions)/;

const pageScoped = /^(?:\.screen--menu-page\s+)?\.menu-page--(lobby|room)\s+(\S.*)$/;

function insideABlock(selector: string): boolean {
  const match = pageScoped.exec(selector);
  if (!match) return false;
  const first = /^(:is\([^)]*\)|[^\s>+~,]+)/.exec(match[2])![1];
  if (PAGE.test(first)) return false;
  return !(match[1] === 'room' && ROOM_PAGE.test(first));
}

describe('the look of the online blocks', () => {
  it('has the rules to check', () => {
    expect(all.some((rule) => rule.selectors.some((selector) => selector.includes('.lobby-block')))).toBe(true);
    expect(all.some((rule) => rule.selectors.some((selector) => selector.includes('.menu-page--lobby')))).toBe(true);
  });

  it('gives every rule that styles the inside of a block a selector that does not need the lobby\'s page', () => {
    const lacking = all
      .filter((rule) => rule.selectors.some(insideABlock))
      .filter((rule) => !rule.selectors.some((selector) => selector.startsWith('.lobby-block')))
      .map((rule) => `${rule.file}: ${rule.selectors.filter(insideABlock).join(', ')}`);
    expect(lacking).toEqual([]);
  });

  it('keeps the page layout out of a block: a root takes its container\'s flow', () => {
    // A rule that places something in a grid is the page's, so it names the page's wrapper (`.room-deck__layout > …`, `.lobby > …`).
    const roots = /^\.(online-identity|lobby__connect|online-rooms|online-create|online-code|room-info|room-deck__crew|room-deck__briefing)$/;
    const placing = all.filter((rule) => /\bgrid-(column|row)\s*:/.test(rule.body));
    const stray = placing.flatMap((rule) => rule.selectors
      .filter((selector) => {
        const last = selector.split(/\s*[>+~]\s*|\s+/).pop()!.replace(/[:[].*$/, '');
        const compound = last.replace(/^\.lobby-block/, '');
        return roots.test(compound) && !/[>+~]/.test(selector);
      })
      .map((selector) => `${rule.file}: ${selector}`));
    expect(stray).toEqual([]);
  });

  it('checks what it says: a block rule scoped only to the page is found', () => {
    expect(insideABlock('.menu-page--lobby .online-connection')).toBe(true);
    expect(insideABlock('.screen--menu-page .menu-page--lobby .lobby__button')).toBe(true);
    expect(insideABlock('.menu-page--room .room-deck__crew .player-slot')).toBe(true);
    expect(insideABlock('.menu-page--lobby .menu-page__intro')).toBe(false);
    expect(insideABlock('.menu-page--lobby .lobby')).toBe(false);
    expect(insideABlock('.menu-page--room .online-identity')).toBe(false);
  });
});
