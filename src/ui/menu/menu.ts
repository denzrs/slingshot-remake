import { rowToRemember } from './menu-focus';
import { headedRows } from './rail-groups';
import type { Sound } from '../../platform/audio';
import { buildControl, type Control } from './controls';

export { h } from '../dom';

export interface Choice<T> {
  value: T;
  label: string;
  /** A sentence about the choice, shown as its tooltip. */
  hint?: string;
}

/** One tile of a `tiles` row. */
export interface Tile {
  value: unknown;
  label: string;
  hint?: string;
  /** The tile's colour while it is on. */
  color: string;
  /** Draws its symbol centred on the origin, about `r` in size, in the colour the tile is drawn with. */
  draw: (ctx: CanvasRenderingContext2D, r: number) => void;
}

interface Placed {
  /** The `[data-section]` of the screen this row goes into; the screen's main list when left out. */
  section?: string;
}

/** What the rows that hold a value can do on top of that. */
interface Live {
  /** The row is out of sight while this holds, e.g. a cap's slider while shot power isn't capped. */
  hidden?: () => boolean;
  /** While the row is hidden and this holds, it still takes up its space (unseen), so the screen doesn't change size. */
  reserve?: () => boolean;
  /** Shown, but dimmed and not changeable while this holds: a slider that has nothing to limit right now. */
  inactive?: () => boolean;
  /** Marked with Mayhem's sign while this holds: the rule is the base the twists lay over, so some rounds play by another value. */
  twisted?: () => boolean;
  /** An edit is over (a slider let go of, a switch flipped): save it, send it on. */
  commit?: () => void;
  /** A sentence about the rule, in a tooltip on its label (the rules of extensions have one). */
  hint?: string;
}

export type MenuItem =
  | (Placed & { kind: 'action'; label: string; run: () => void; primary?: boolean; className?: string; /** A short word after the label of a rail entry, in the accent colour; on a card (an `icon`) a small tag in its corner. */ badge?: string; /** The colour of a card's corner tag, from the game's palette; `'accent'` by default. */ badgeTone?: 'accent' | 'online' | 'muted'; /** The label as it is now: read again on every refresh of the menu (`label` is what it was when the row was built). */ liveLabel?: () => string; /** The badge as it is now ('' for none): read again on every refresh of the menu. */ liveBadge?: () => string; /** Attributes the row's element carries (`data-entry`, `data-kind`: the styling contract of the title screen). */ attrs?: Record<string, string>; /** For the rail: a small heading over the run of rows with this same text that stand next to each other. */ group?: string; /** Small second line under the label. */ hint?: string; /** A status line below the hint, refreshed with the rest of the menu. */ status?: () => string; /** Turn the status badge into a separate reset action. */ statusAction?: () => void; statusActionLabel?: string | (() => string); /** Whether the status counts as edits to the row, which light it up in gold; any status does by default. */ modified?: () => boolean; /** A second action beside the status badge, shown while `statusSecondaryVisible` holds. */ statusSecondary?: () => void; statusSecondaryLabel?: string; statusSecondaryVisible?: () => boolean; /** Makes the button a card: a drawing above its label and hint. */ icon?: () => Node; /** Short category above a card's title. */ tag?: string; /** A red badge on a card while `on` holds, which also turns the card's glow red: an anomaly is in play. */ flag?: { label: string; on: () => boolean }; /** Actions revealed inside a card on hover or keyboard focus. */ choices?: { label: string; run: () => void }[]; /** A persistent selection, independent of keyboard focus. */ selected?: () => boolean; /** Keeps conditional actions out of both sight and keyboard focus. */ hidden?: () => boolean; disabled?: boolean | (() => boolean) })
  | (Placed &
      Live & {
        /** Cycles through its options; the arrows at its sides go back and forth. */
        kind: 'choice';
        label: string;
        options: Choice<unknown>[];
        get: () => unknown;
        set: (v: unknown) => void;
        disabled?: () => boolean;
        /** A colour dot before the label. */
        swatch?: string;
      })
  | (Placed & Live & { kind: 'toggle'; label: string; get: () => boolean; set: (v: boolean) => void })
  | (Placed &
      Live & {
        /** A track with a stop for each of its steps, lowest first. */
        kind: 'slider';
        label: string;
        steps: Choice<unknown>[];
        get: () => unknown;
        set: (v: unknown) => void;
      })
  | (Placed &
      Live & {
        /** A bar with a segment for each option: pick one. */
        kind: 'segmented';
        label: string;
        options: Choice<unknown>[];
        get: () => unknown;
        set: (v: unknown) => void;
      })
  | (Placed &
      Live & {
        /** A row of tiles, each one on or off on its own. */
        kind: 'tiles';
        label: string;
        tiles: Tile[];
        /** Let every tile be switched off, so the group can mean none. */
        allowEmpty?: boolean;
        /** Two buttons beside the label that switch every tile on or off at once (also the A and N keys). */
        quick?: { all: string; none: string };
        /** The values of the tiles that are on. */
        get: () => unknown[];
        set: (v: unknown[]) => void;
      })
  | (Placed &
      Live & {
        /** A ship of the line-up. */
        kind: 'seat';
        label: string;
        /** The ship's colour. */
        swatch: string;
        /** Who can fly it: the first is the human, the others are the CPU levels. */
        fliers: Choice<unknown>[];
        cpuCaption: string;
        /** CPU level last chosen for this seat during the current crew edit. */
        lastCpu?: () => unknown;
        rememberCpu?: (value: unknown) => void;
        get: () => unknown;
        set: (v: unknown) => void;
        /** A button that takes the ship out. */
        remove?: { label: string; disabled: () => boolean; run: () => void };
      });

/** Screens are built from a factory, so a language switch can rebuild them with fresh labels. */
type ScreenFactory = () => Screen;

export interface Screen {
  /** Builds the screen's DOM. Items become keyboard-navigable rows inside `[data-items]`, or inside the `[data-section]` they name. */
  build: () => HTMLElement;
  items: MenuItem[];
  /** The row (an index into `items`) that has the focus when the screen opens; the first by default. */
  focus?: number;
  /** The same by item: the row that has the focus, as an index into `items`. Rows with a badge hold more than one focusable, so this is the one to use after them. */
  focusItem?: number;
  /** A value changed (or something outside changed it): redraw what the rows don't, like a summary line. */
  update?: () => void;
  /** What Esc does when this is the bottom-most screen. */
  /** Return true to consume Escape without popping the screen (e.g. closing a disclosure/dialog). */
  onEscape?: () => boolean | void;
  /** Release subscriptions or transient work before the screen is rebuilt or covered. */
  dispose?: () => void;
}

interface Level {
  screen: ScreenFactory;
  /** The row that had the focus when a screen was opened on top, so going back lands where you left; -1 when none is known (see `rowToRemember`). */
  focus: number;
}

/** The pages of an open menu, set aside. */
export type MenuPages = readonly Level[];

/**
 * DOM menu stack with retro keyboard navigation: ↑/↓ move, ←/→ change a setting,
 * Enter/Space activate, Esc goes back. Mouse and touch work as normal buttons, sliders and switches.
 * The rows that hold a value read their own ←/→; the menu only moves between rows.
 */
export class Menu {
  private stack: Level[] = [];
  /** The screen on display. */
  private current: Screen | null = null;
  /** Every row, in the order ↑/↓ visit them. */
  private focusables: HTMLElement[] = [];
  private controls: Control[] = [];
  private actionRefresh: (() => void)[] = [];
  /**
   * The action rows of each list that has a group heading, from its first grouped row on, in the order they stand: the heading goes on and
   * off with the run it heads, and a row without a group ends a run.
   */
  private groupLists = new Map<HTMLElement, { row: HTMLElement; heading?: HTMLElement; group?: string }[]>();
  /** The last row a finger or the mouse went down on, on the screen on display (an index into `focusables`, or -1). */
  private pressed = -1;

  constructor(
    private readonly root: HTMLElement,
    readonly sound: Sound,
  ) {
    // A tapped button does not take the focus in Safari: this is how the screen opened on top of this one knows which row was used.
    root.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      const row = target ? this.focusables.findIndex((el) => el.contains(target)) : -1;
      if (row >= 0) this.pressed = row;
    }, true);
  }

  get isOpen(): boolean {
    return this.stack.length > 0;
  }

  get depth(): number {
    return this.stack.length;
  }

  /** The page on top, to tell whether it is still there later: the same while it is only built anew, another once a page opens over it or in its place. */
  get page(): object | undefined {
    return this.stack[this.stack.length - 1];
  }

  /** Replace the whole stack with one screen. */
  open(screen: ScreenFactory): void {
    this.stack = [{ screen, focus: 0 }];
    this.render();
  }

  push(screen: ScreenFactory): void {
    this.rememberFocus();
    this.stack.push({ screen, focus: 0 });
    this.render();
  }

  /** Swap the current page while keeping its parent in the navigation stack. */
  replace(screen: ScreenFactory, focusIndex = 0): void {
    if (!this.stack.length) return;
    this.stack[this.stack.length - 1] = { screen, focus: focusIndex };
    this.render(focusIndex);
  }

  /** Close the menu but keep its pages, for `restore` to put back as they were. */
  setAside(): MenuPages {
    this.rememberFocus();
    const pages = this.stack;
    this.close();
    return pages;
  }

  /** Open the pages `setAside` kept, built anew, on the row each had the focus on. */
  restore(pages: MenuPages): void {
    this.stack = [...pages];
    this.render(this.stack[this.stack.length - 1].focus);
  }

  /** Build the current screen again (e.g. after a language switch or a new row), without the screen's entrance. The focus stays on its row, or goes to row `focus`. */
  rebuild(focus?: number): void {
    if (!this.isOpen) return;
    this.render(focus ?? rowToRemember(this.focusedIndex(), this.pressed), true);
  }

  back(): void {
    if (this.current?.onEscape?.() === true) return;
    if (this.stack.length > 1) {
      this.stack.pop();
      this.render(this.stack[this.stack.length - 1].focus);
    }
  }

  close(): void {
    this.current?.dispose?.();
    this.stack = [];
    this.current = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  /** Re-read every setting row, e.g. after something outside the menu changed a value. */
  refresh(): void {
    for (const control of this.controls) control.refresh();
    for (const refresh of this.actionRefresh) refresh();
    this.updateGroupHeadings();
    this.current?.update?.();
  }

  /** Shows the heading over the first visible row of each run of one group, and no other. */
  private updateGroupHeadings(): void {
    for (const rows of this.groupLists.values()) {
      const heads = headedRows(rows.map(({ row, group }) => ({ group, hidden: !!row.hidden })));
      const first = heads.indexOf(true);
      rows.forEach(({ heading }, index) => {
        if (!heading) return;
        heading.hidden = !heads[index];
        // The first heading on show stands at the top of the list, which a style may line up with something beside it.
        heading.classList.toggle('item-group--first', index === first);
      });
    }
  }

  /** Move from the navigation rail into a screen's choices. */
  focusSection(section: string, options?: FocusOptions): void {
    this.focusables.find((el) => el.parentElement?.dataset.section === section && this.isVisible(el))?.focus(options);
  }

  /** Returns true if the key was consumed. */
  handleKey(e: KeyboardEvent): boolean {
    // Typing into a field (the lobby's name, address, password) is not menu navigation — only Esc still goes back.
    if (e.key !== 'Escape' && (e.target as HTMLElement | null)?.matches?.('input, select, textarea')) return false;
    // A screen without rows of its own (the lobby) leaves its keys alone.
    if (!this.focusables.length && e.key !== 'Escape') return false;
    const focused = document.activeElement as HTMLElement | null;
    const index = this.focusedIndex();
    // Somewhere the menu knows nothing about (a button of the lobby): its own keys apply.
    const elsewhere = index < 0 && !!focused && focused !== document.body && this.root.contains(focused);
    if (elsewhere && e.key !== 'Escape') return false;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (this.isTitleScreen()) return this.handleTitleDirection(focused, e.key);
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        const next = this.visibleFrom(index < 0 ? (dir === 1 ? -1 : 0) : index, dir);
        this.focusables[next]?.focus();
        this.sound.blip();
        return true;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
        if (this.isTitleScreen()) return this.handleTitleDirection(focused, e.key);
        // The rows that hold a value read these themselves; a plain button just hands over to its neighbour.
        this.focusBeside(focused, e.key === 'ArrowRight' ? 1 : -1);
        return true;
      case 'Enter':
      case ' ':
        if (index >= 0) {
          if (!e.repeat && focused instanceof HTMLButtonElement) focused.click();
        } else {
          this.focusables[this.visibleFrom(-1, 1)]?.focus();
        }
        return true;
      case 'Escape':
        this.sound.blip();
        this.back();
        return true;
    }
    return false;
  }

  /** The next row from `index` in direction `dir` that is in sight, wrapping around. */
  private visibleFrom(index: number, dir: 1 | -1): number {
    const n = this.focusables.length;
    for (let step = 1; step <= n; step++) {
      const i = (index + dir * step + n * step) % n;
      if (this.isVisible(this.focusables[i])) return i;
    }
    return Math.max(0, index);
  }

  private focusedIndex(): number {
    const focused = document.activeElement as HTMLElement | null;
    return focused ? this.focusables.indexOf(focused) : -1;
  }

  private rememberFocus(): void {
    const level = this.stack[this.stack.length - 1];
    if (level) level.focus = rowToRemember(this.focusedIndex(), this.pressed);
  }

  /** ←/→ on a button laid out in a row (the choices under a result, say) move to its neighbour. */
  private focusBeside(from: HTMLElement | null, dir: 1 | -1): void {
    if (!from) return;
    const cardShell = from.parentElement?.classList.contains('briefing__preset-shell') ? from.parentElement : null;
    const row = cardShell?.parentElement ?? from.parentElement;
    if (!row?.matches('.items--row')) return;
    if (cardShell) {
      const shells = Array.from(row.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains('briefing__preset-shell'));
      const targetShell = shells[shells.indexOf(cardShell) + dir];
      const target = targetShell?.querySelector<HTMLElement>('.item--card');
      if (target && !target.hidden) {
        target.focus();
        this.sound.blip();
      }
      return;
    }
    const target = this.focusables[this.focusables.indexOf(from) + dir];
    if (target && target.parentElement === row && !target.hidden) {
      target.focus();
      this.sound.blip();
    }
  }

  /** The launcher is a spatial layout, so its arrows follow what is actually beside each row. */
  private isTitleScreen(): boolean {
    return !!this.root.querySelector('.screen--title');
  }

  private handleTitleDirection(from: HTMLElement | null, key: string): true {
    if (!from || !this.focusables.includes(from)) return true;

    const section = from.parentElement?.dataset.section;
    if (section === 'navigation' && key === 'ArrowRight') {
      const navItems = this.focusables.filter((el) => el.parentElement?.dataset.section === 'navigation' && this.isVisible(el));
      const navIndex = navItems.indexOf(from);
      // The halves (Local, Online, a section of an extension) act as tabs, which are the entries that hold a selection: a single right arrow enters the selected panel.
      if (navIndex >= 0 && from.hasAttribute('aria-pressed')) {
        from.click();
        return true;
      }
    }

    if (this.focusInDirection(from, key)) return true;

    if (key === 'ArrowLeft' && (section === 'modes' || section === 'daily' || section === 'online' || section?.startsWith('ext:') || section?.startsWith('strips:'))) {
      const selectedTab = this.focusables.find((el) =>
        el.parentElement?.dataset.section === 'navigation' && el.getAttribute('aria-pressed') === 'true' && this.isVisible(el),
      );
      selectedTab?.focus();
    }
    return true;
  }

  private isVisible(el: HTMLElement): boolean {
    return !el.hidden && !el.closest('[hidden], [inert]') && el.getClientRects().length > 0;
  }

  /** Pick the closest visible row in the requested direction, using the layout's actual geometry. */
  private focusInDirection(from: HTMLElement, key: string): boolean {
    const source = from.getBoundingClientRect();
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    const positive = key === 'ArrowRight' || key === 'ArrowDown';
    const sourcePrimary = horizontal ? (source.left + source.right) / 2 : (source.top + source.bottom) / 2;
    const sourceCrossStart = horizontal ? source.top : source.left;
    const sourceCrossEnd = horizontal ? source.bottom : source.right;
    let best: HTMLElement | undefined;
    let bestScore = Number.POSITIVE_INFINITY;
    // A row beside or over the focused one (it overlaps it on the cross axis) always wins over one that is not: a short card must not hand the
    // focus down to a rail entry that happens to stand a little lower beside it.
    let bestOverlaps = false;

    for (const candidate of this.focusables) {
      if (candidate === from || !this.isVisible(candidate)) continue;
      const rect = candidate.getBoundingClientRect();
      const primary = horizontal ? (rect.left + rect.right) / 2 : (rect.top + rect.bottom) / 2;
      const delta = primary - sourcePrimary;
      if (positive ? delta <= 1 : delta >= -1) continue;

      const crossStart = horizontal ? rect.top : rect.left;
      const crossEnd = horizontal ? rect.bottom : rect.right;
      const crossGap = Math.max(0, sourceCrossStart - crossEnd, crossStart - sourceCrossEnd);
      const primaryGap = Math.abs(delta);
      // Overlapping rows on the cross axis win, then shorter movement wins.
      const score = primaryGap + crossGap * 2;
      const overlaps = crossGap === 0;
      if ((overlaps && !bestOverlaps) || (overlaps === bestOverlaps && score < bestScore)) {
        best = candidate;
        bestScore = score;
        bestOverlaps = overlaps;
      }
    }

    if (!best) return false;
    best.focus();
    this.sound.blip();
    return true;
  }

  private render(focusIndex?: number, quietly = false): void {
    this.current?.dispose?.();
    const screen = this.stack[this.stack.length - 1].screen();
    const el = screen.build();
    if (quietly) el.dataset.rebuild = '';
    const list = el.querySelector<HTMLElement>('[data-items]') ?? el;
    this.current = screen;
    this.focusables = [];
    this.pressed = -1;
    this.controls = [];
    this.actionRefresh = [];
    this.groupLists.clear();
    const env = { sound: this.sound, changed: () => this.refresh() };
    const firstFocusable: number[] = [];

    for (const item of screen.items) {
      firstFocusable.push(this.focusables.length);
      let row: HTMLElement;
      let rowFocusables: HTMLElement[] | null = null;
      if (item.kind === 'action') {
        const choiceCard = !!item.choices?.length;
        const b = document.createElement(choiceCard ? 'div' : 'button');
        if (!choiceCard) (b as HTMLButtonElement).type = 'button';
        b.className = [item.primary ? 'item item--primary' : 'item', item.className].filter(Boolean).join(' ');
        for (const [name, value] of Object.entries(item.attrs ?? {})) b.setAttribute(name, value);
        /** Where the label is written, so a refresh can write it again (`liveLabel`), and the badge, if the row has one. */
        let labelNode: { textContent: string | null } | null = null;
        let badgeNode: HTMLElement | null = null;
        const badgeText = (): string => item.liveBadge?.() ?? item.badge ?? '';
        const hasBadge = !!item.badge || !!item.liveBadge;
        const makeBadge = (corner: boolean): HTMLElement => {
          badgeNode = Object.assign(document.createElement('span'), { className: corner ? 'item__badge item__badge--corner' : 'item__badge', textContent: badgeText() });
          badgeNode.hidden = !badgeNode.textContent;
          if (corner) badgeNode.dataset.tone = item.badgeTone ?? 'accent';
          return badgeNode;
        };
        if (choiceCard) {
          b.classList.add('item--choice-card');
          b.setAttribute('role', 'group');
          b.setAttribute('aria-label', item.tag ?? item.label);
        }
        if (item.icon) {
          b.classList.add('item--card');
          const picture = document.createElement('span');
          picture.className = 'item__icon';
          picture.append(item.icon());
          const label = document.createElement('span');
          label.className = 'item__title';
          label.textContent = item.label;
          labelNode = label;
          b.append(picture, label);
          if (item.hint) {
            const hint = document.createElement('span');
            hint.className = 'item__hint';
            hint.textContent = item.hint;
            b.append(hint);
          }
          // A card says "new" or "online only" in a small tag in its corner.
          if (hasBadge) b.append(makeBadge(true));
        } else if (item.hint) {
          b.classList.add('item--hinted');
          const label = document.createElement('span');
          label.textContent = item.label;
          labelNode = label;
          const hint = document.createElement('span');
          hint.className = 'item__hint';
          hint.textContent = item.hint;
          b.append(label, hint);
          if (hasBadge) b.append(makeBadge(false));
        } else if (item.className?.includes('item--strip')) {
          // A strip is one line that gives way to its badge: the name needs a box of its own to be cut short.
          const title = Object.assign(document.createElement('span'), { className: 'item__title', textContent: item.label });
          labelNode = title;
          b.append(title);
          if (hasBadge) b.append(makeBadge(false));
        } else {
          if (item.liveLabel) {
            // A label that follows something is a box of its own, so a refresh can write it again.
            const text = Object.assign(document.createElement('span'), { className: 'item__label', textContent: item.label });
            labelNode = text;
            b.append(text);
          } else {
            b.textContent = item.label;
          }
          if (hasBadge) b.append(makeBadge(false));
        }
        const isDisabled = (): boolean => typeof item.disabled === 'function' ? item.disabled() : !!item.disabled;
        const refresh = (): void => {
          const disabled = isDisabled();
          b.classList.toggle('is-disabled', disabled);
          b.setAttribute('aria-disabled', String(disabled));
        };
        refresh();
        this.actionRefresh.push(refresh);
        // The words that follow something (a count of open rooms) are read again with every refresh of the menu.
        if (item.liveLabel || item.liveBadge) {
          this.actionRefresh.push(() => {
            if (item.liveLabel && labelNode) labelNode.textContent = item.liveLabel();
            if (badgeNode) {
              const text = badgeText();
              badgeNode.textContent = text;
              badgeNode.hidden = !text;
            }
          });
        }
        if (item.tag) b.prepend(Object.assign(document.createElement('span'), { className: 'item__tag', textContent: item.tag }));
        const flag = item.flag ? Object.assign(document.createElement('span'), { className: 'item__flag', textContent: item.flag.label, hidden: true }) : null;
        if (flag) b.prepend(flag);
        if (choiceCard) {
          const choices = document.createElement('div');
          choices.className = 'slot-card__choices';
          choices.setAttribute('role', 'group');
          choices.setAttribute('aria-label', item.label);
          const buttons = item.choices!.map((choice) => {
            const button = Object.assign(document.createElement('button'), { type: 'button', className: 'slot-card__choice', textContent: choice.label });
            button.addEventListener('click', (event) => {
              event.stopPropagation();
              this.sound.select();
              choice.run();
            });
            return button;
          });
          buttons.forEach((button, index) => button.addEventListener('keydown', (event) => {
            const horizontal: 1 | -1 | 0 = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (horizontal) {
              event.preventDefault();
              event.stopPropagation();
              buttons[(index + horizontal + buttons.length) % buttons.length].focus();
              return;
            }
            const vertical: 1 | -1 | 0 = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (button !== buttons[0] && vertical) {
              event.preventDefault();
              event.stopPropagation();
              const rowIndex = this.focusables.indexOf(buttons[0]);
              this.focusables[this.visibleFrom(rowIndex, vertical)]?.focus();
              this.sound.blip();
            }
          }));
          choices.append(...buttons);
          b.append(choices);
          rowFocusables = [buttons[0]];
        }
        const shell = item.statusAction ? Object.assign(document.createElement('div'), { className: 'briefing__preset-shell' }) : null;
        if (shell) shell.dataset.section = item.section ?? '';
        const statusButton = item.status && item.statusAction ? document.createElement('button') : null;
        const statusCount = statusButton ? Object.assign(document.createElement('span'), { className: 'item__status-count' }) : null;
        const actionLabel = (): string => (typeof item.statusActionLabel === 'function' ? item.statusActionLabel() : item.statusActionLabel ?? '');
        const statusAction = statusButton ? Object.assign(document.createElement('span'), { className: 'item__status-action', textContent: actionLabel() }) : null;
        const secondaryButton = statusButton && item.statusSecondary ? Object.assign(document.createElement('button'), { type: 'button', className: 'item__status item__status-save', hidden: true, title: item.statusSecondaryLabel ?? '', textContent: item.statusSecondaryLabel ?? '' }) : null;
        if (statusButton && shell && statusCount && statusAction) {
          statusButton.type = 'button';
          statusButton.className = 'item__status item__status-reset';
          statusButton.hidden = true;
          statusButton.append(statusCount, statusAction);
          shell.append(b, statusButton);
          statusButton.addEventListener('click', (event) => {
            event.stopPropagation();
            if (statusButton.hidden || !item.statusAction) return;
            this.sound.select();
            item.statusAction();
            b.focus({ preventScroll: true });
          });
          if (secondaryButton) {
            shell.append(secondaryButton);
            secondaryButton.addEventListener('click', (event) => {
              event.stopPropagation();
              if (secondaryButton.hidden) return;
              this.sound.select();
              item.statusSecondary?.();
              b.focus({ preventScroll: true });
            });
          }
          row = shell;
          rowFocusables = [b, statusButton, ...(secondaryButton ? [secondaryButton] : [])];
        } else {
          row = b;
        }
        const status = item.status && !item.statusAction ? Object.assign(document.createElement('span'), { className: 'item__status' }) : null;
        if (status) b.append(status);
        if (item.selected || item.status || item.hidden || item.flag) {
          const marker = document.createElement('span');
          marker.className = 'item__selection';
          marker.textContent = '✓';
          marker.setAttribute('aria-hidden', 'true');
          if (item.selected && item.icon) b.append(marker);
          this.controls.push({ el: b, refresh: () => {
            b.hidden = item.hidden?.() ?? false;
            if (item.flag && flag) {
              const on = item.flag.on();
              flag.hidden = !on;
              b.classList.toggle('is-anomaly', on);
              shell?.classList.toggle('is-anomaly', on);
            }
            if (item.selected) {
              const selected = item.selected();
              b.classList.toggle('is-selected', selected);
              b.setAttribute('aria-pressed', String(selected));
              if (item.icon) marker.hidden = !selected;
            }
            const text = item.status?.() ?? '';
            if (statusButton) {
              const label = actionLabel();
              statusCount!.textContent = text;
              statusAction!.textContent = label;
              statusButton.hidden = !text;
              statusButton.setAttribute('aria-label', text && label ? `${text}. ${label}` : text);
              statusButton.title = label;
              if (secondaryButton) secondaryButton.hidden = !text || !(item.statusSecondaryVisible?.() ?? true);
              const modified = item.modified?.() ?? !!text;
              shell?.classList.toggle('is-modified', modified);
              b.classList.toggle('is-modified', modified);
            } else if (status) {
              status.textContent = text;
              status.hidden = !text;
              b.classList.toggle('is-modified', !!text);
            }
          } });
        }
        if (!choiceCard) b.addEventListener('click', () => {
          if (isDisabled()) return;
          this.sound.select();
          item.run();
        });
      } else {
        const control = buildControl(item, env);
        this.controls.push(control);
        row = control.el;
      }
      const home = item.section ? el.querySelector<HTMLElement>(`[data-section="${item.section}"]`) : null;
      const container = home ?? list;
      if (item.kind === 'action' && (item.group || this.groupLists.has(container))) {
        const heading = item.group ? Object.assign(document.createElement('p'), { className: 'item-group', textContent: item.group, hidden: true }) : undefined;
        if (heading) container.append(heading);
        this.groupLists.set(container, [...(this.groupLists.get(container) ?? []), { row, heading, group: item.group }]);
      }
      container.append(row);
      this.focusables.push(...(rowFocusables ?? [row]));
    }

    this.root.replaceChildren(el);
    this.root.hidden = false;
    this.refresh();
    // -1: no row is known to have been in use (coming back by touch): none is picked out.
    const wanted = focusIndex ?? (screen.focusItem !== undefined ? firstFocusable[screen.focusItem] : screen.focus) ?? 0;
    if (wanted >= 0) this.focusables[wanted]?.focus({ preventScroll: true });
  }
}
