import { getLang, t } from '../../platform/i18n';
import { menuTicker } from '../stats/facts';
import { h, type MenuItem, type Screen } from '../menu/menu';
import type { App } from './app';
import { coffeeButton, creditsBadge } from './credits';
import { coffeeShown } from './footer-branding';
import { languageItem, openSettings } from './settings';
import { prepareQuickGame } from '../presets/quick-game';
import { tutorialScreen } from './tutorial';
import { cap, hintText } from '../../platform/input-device';
import { CARDS_PER_ROW, cardSpans, compactRail, GRID_COLUMNS, placeSpans, stripSpans } from './launcher-layout';
import { entriesOf, entryAttrs, launcherItems, railKind, statsItem, type LauncherContext, type LauncherSection, type LauncherSlot } from './launcher-entries';
import { orderedParts } from './launcher-header';
import { utilityPlace } from './utilities';
import { titleFootPlace } from './title-foot';
import { tickerPlace, type TickerPlace } from './title-ticker';
import { entryShown, railTabs, type RailTab, type TabEntry } from './launcher-tabs';
import { quickGame, quickWaiting } from './launcher-cards';
import { roomBadge } from './room-badge';
import { keepRoomBadge, keepRoomInMenu } from '../lobby/keep-room';
import { isOnlineSection } from '../lobby/online-screens';
import { blockArea, firstCards, homeSection, placeAfter, placeArea, placeStep, placeSwitch, placeToOpen, railPlace, sectionBlocks, sectionCards, sectionPanels, sectionPath, sectionStrips, sectionToOpen, stripArea } from './launcher-sections';

/** The width up to which the title screen is a phone's: what `launcher.css` calls its phone layout. */
const PHONE_WIDTH = '(max-width: 760px)';
const onPhone = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(PHONE_WIDTH).matches;

let launcherSection: LauncherSection = 'local';
/** The place of each section of an extension that has places, as the player left it: remembered like the section itself. */
const launcherPlaces = new Map<LauncherSection, string>();
/** The tab of a group of pages that is open on a phone (a group with more than one page: its row stays after a page is closed), if any. */
let launcherPageTab: string | null = null;

/**
 * Opens the title screen on the section of an extension the next time it is built (`ext:<extension id>`); one that is gone, or hidden, is left
 * for the screen's usual fallback. For the screens of a build that show the lobby or the room as a page of the title screen.
 */
export function showTitleSection(section: `ext:${string}`): void {
  launcherSection = section;
  launcherPageTab = null;
}

export type TitleScreenFactory = (app: App) => Screen;

let replacement: TitleScreenFactory | null = null;

/**
 * Lets a build that embeds the game show a title screen of its own in place of the game's (`gameTitleScreen` stays
 * available to build on). It reaches the game only through `App`, as the game's own does.
 */
export function setTitleScreen(factory: TitleScreenFactory): void {
  replacement = factory;
}

export function resetTitleScreen(): void {
  replacement = null;
}

/** The screen the game opens on, and returns to: the build's own if it set one, else the game's. */
export function titleScreen(app: App): Screen {
  return replacement ? replacement(app) : gameTitleScreen(app);
}

/** The modes live on the title screen: choose here, prepare the match next. */
export function gameTitleScreen(app: App): Screen {
  const sectionTitle = h('h2', null);
  /** The line over the title of a section of an extension (its group, then the open place) and the sentence under it. */
  const sectionPathLine = h('p.launcher__section-path', null);
  const sectionDescription = h('p.launcher__section-description', null);
  const modesWrap = h('div.items.items--row.launcher__modes', { 'data-section': 'modes', role: 'group', 'aria-label': t('launcher.choose') });
  const dailyWrap = h('div.items.launcher__daily', { 'data-section': 'daily' });
  const onlineWrap = h('div.items.items--row.launcher__online', { 'data-section': 'online', role: 'group', 'aria-label': t('launcher.online') });
  const tournamentWrap = h('div.items.launcher__tournament', { 'data-section': 'tournament' });
  // The sections of the extensions that stand in the rail: their cards are laid out like the mode cards.
  const rail = entriesOf('navigation', app.extraEntries);
  const sections = sectionPanels(rail);
  // Each place of a section has an area of its own, so that the cards of a place fill their rows by themselves.
  const panels = sections.map((own) => ({
    ...own,
    // A section with a part of its own (`section.panel`) shows its element above the one area its rows stand in.
    bodyHost: own.body ? h('div.launcher__panel-body', { 'data-part': 'panel', 'data-panel': own.id }, own.body.el) : null,
    wraps: own.panel.places.map((place) => {
      // A place of blocks is one box of block sections, each with a heading of its own and the cards of the block under it.
      const blocks = (place.blocks ?? []).map((block, index) => {
        const area = blockArea(own.id, place.id, index);
        const cards = block.layout === 'strips'
          ? h('div.items.launcher__daily.launcher__strips', { 'data-section': area, 'data-part': 'strips' })
          : h('div.items.items--row.launcher__modes.launcher__panel', { 'data-section': area, role: 'group', 'aria-label': block.title ?? own.panel.title, 'data-part': 'cards' });
        const section = h('section.launcher__block', { 'data-part': 'block', 'data-layout': block.layout, ...(block.title ? { 'aria-label': block.title } : {}) },
          ...(block.title ? [h('h3.launcher__block-title', { 'data-part': 'block-title' }, block.title)] : []),
          cards,
        );
        return { block, section, cards };
      });
      return {
        place,
        blocks,
        wrap: place.blocks
          ? h('div.launcher__blocks', { 'data-part': 'blocks' }, ...blocks.map((b) => b.section))
          : h('div.items.items--row.launcher__modes.launcher__panel', { 'data-section': placeArea(own.id, place.id), role: 'group', 'aria-label': own.panel.title, 'data-part': 'cards' }),
        // The strips of a place stand in a row of their own under its cards, drawn as the quick game and the daily challenge are.
        strips: place.blocks ? null : h('div.items.launcher__daily.launcher__strips', { 'data-section': stripArea(own.id, place.id), 'data-part': 'strips' }),
      };
    }),
  }));
  // The parts extensions put in the header, built once for this build of the screen, in their order; one that could not be built is left out.
  const headerBodies = orderedParts(app.headerParts ?? []).flatMap((part) => {
    const body = part.build();
    return body ? [Object.assign(body, { id: part.id })] : [];
  });
  // A section that is gone (an extension off, its entry out of the rail or hidden) is not shown on the next visit; the title screen opens on the
  // first half or section of the rail then ("Local" while it stands there).
  launcherSection = sectionToOpen(launcherSection, rail);
  const home = homeSection(rail);
  /** The switch between the places of a section: shown in the head of the content area while the open section has more than one. */
  const placesWrap = h('div.items.items--row.launcher__places-tabs', { 'data-section': 'places', role: 'group', 'aria-label': t('launcher.places') });
  const placesBar = h('div.launcher__places', null,
    h('span.launcher__places-key', { 'aria-hidden': 'true' }, `‹ (${cap('Q')})`),
    placesWrap,
    h('span.launcher__places-key', { 'aria-hidden': 'true' }, `(${cap('E')}) ›`),
  );
  placesBar.hidden = true;
  const content = h('div.launcher__content', { 'data-part': 'content' },
    h('div.launcher__section-head', { 'data-part': 'content-head' },
      sectionPathLine,
      h('div.launcher__section-line', null, sectionTitle, placesBar),
      sectionDescription,
    ),
    modesWrap,
    dailyWrap,
    onlineWrap,
    tournamentWrap,
    ...panels.flatMap((p) => [...(p.bodyHost ? [p.bodyHost] : []), ...p.wraps.flatMap((w) => (w.strips ? [w.wrap, w.strips] : [w.wrap]))]),
  );
  /** The place of a section that is open (or would be): the one the player left it on, else its first. */
  const placeOf = (section: LauncherSection): string => placeToOpen(launcherPlaces.get(section), panels.find((p) => p.id === section)?.panel.places ?? []);
  /** Shows a section, and in it the place `place` (the open one by default). */
  const showSection = (section: LauncherSection, place = placeOf(section)): void => {
    const own = panels.find((p) => p.id === section);
    sectionTitle.textContent = section === 'local' ? t('launcher.choose') : section === 'online' ? t('launcher.online') : own?.panel.title ?? '';
    placesBar.hidden = !own || own.panel.places.length < 2;
    sectionPathLine.textContent = own ? sectionPath(own.panel, place) : '';
    sectionPathLine.hidden = !sectionPathLine.textContent;
    sectionDescription.textContent = own?.panel.description ?? '';
    sectionDescription.hidden = !sectionDescription.textContent;
    const areas: (readonly [HTMLElement, boolean])[] = [
      [modesWrap, section === 'local'],
      [dailyWrap, section === 'local'],
      [onlineWrap, section === 'online'],
      [tournamentWrap, section === 'online'],
      ...panels.flatMap((p) => p.wraps.flatMap((w) => {
        const open = section === p.id && w.place.id === place;
        // A row of strips with no strip in it is not shown, so that it leaves no gap under the cards.
        return [
          [w.wrap, open] as const,
          ...(w.strips ? [[w.strips, open && w.strips.children.length > 0] as const] : []),
          ...w.blocks.map((b) => [b.cards, open] as const),
        ];
      })),
    ];
    for (const [wrap, visible] of areas) {
      wrap.hidden = !visible;
      for (const item of wrap.children) (item as HTMLElement).hidden = !visible;
    }
    // The element of a panel is the extension's own: only its host is shown or hidden, what is inside is left as the extension has it.
    for (const p of panels) if (p.bodyHost) p.bodyHost.hidden = section !== p.id;
    // A block with no card in it is not shown either, with its heading.
    for (const p of panels) for (const w of p.wraps) for (const b of w.blocks) b.section.hidden = !(section === p.id && w.place.id === place && b.cards.children.length > 0);
  };
  /** The cards fill their rows evenly however many there are; a second row also gets smaller pictures. */
  const layoutCards = (wrap: HTMLElement, spansOf: (count: number) => number[] = cardSpans): boolean => {
    const spans = spansOf(wrap.children.length);
    spans.forEach((span, i) => {
      const card = wrap.children[i] as HTMLElement;
      card.style.setProperty('--span', String(span));
      // A card wider than the usual third lies down: the picture on the left, the words beside it.
      card.classList.toggle('item--wide', span > GRID_COLUMNS / CARDS_PER_ROW);
    });
    const dense = spans.length > CARDS_PER_ROW;
    wrap.classList.toggle('launcher__modes--dense', dense);
    return dense;
  };
  /** The strips fill their row: one the whole width, two half each. */
  const layoutStrips = (wrap: HTMLElement): void => {
    stripSpans(wrap.children.length).forEach((span, i) => (wrap.children[i] as HTMLElement).style.setProperty('--span', String(span)));
  };
  const update = (): void => {
    for (const p of panels) p.body?.update?.();
    for (const p of panels) for (const w of p.wraps) {
      if (w.strips) layoutStrips(w.strips);
      for (const b of w.blocks) if (b.block.layout === 'strips') layoutStrips(b.cards);
    }
    // The places of a section lay one or two cards half a row wide each; the game's own halves keep a third.
    const dense = [
      layoutCards(modesWrap),
      ...panels.flatMap((p) => p.wraps.flatMap((w) => (w.place.blocks ? w.blocks.filter((b) => b.block.layout === 'cards').map((b) => layoutCards(b.cards, placeSpans)) : [layoutCards(w.wrap, placeSpans)]))),
    ].some(Boolean);
    for (const body of headerBodies) body.update?.();
    modesWrap.closest('.launcher')?.classList.toggle('launcher--tall', dense);
    // Measure every section at the current width and reserve the tallest. This keeps the
    // footer anchored even on short viewports where the content itself cannot fill the shell.
    // Retain fractional pixels so repeated measurements cannot grow the shell.
    content.style.minHeight = '';
    const heights = [
      ...(['local', 'online'] as LauncherSection[]).map((section) => [section, ''] as const),
      ...panels.flatMap((p) => p.panel.places.map((place) => [p.id, place.id] as const)),
    ].map(([section, place]) => {
      showSection(section, place);
      return parseFloat(getComputedStyle(content).height);
    });
    showSection(launcherSection);
    content.style.minHeight = `${Math.max(...heights)}px`;
  };
  /** The content comes in from the side the new section or place stands on. */
  const enter = (direction: 'next' | 'previous'): void => {
    content.classList.remove('launcher__content--enter-next', 'launcher__content--enter-previous');
    void content.offsetWidth;
    content.classList.add(`launcher__content--enter-${direction}`);
  };
  const chooseSection = (section: LauncherSection, focusCards = true): void => {
    if (section !== launcherSection) enter(railPlace(rail, section) > railPlace(rail, launcherSection) ? 'next' : 'previous');
    launcherSection = section;
    launcherPageTab = null;
    app.menu.refresh();
    // Without scrolling: the screen stays where it is, so the wordmark does not leave the window on every choice.
    if (focusCards) {
      app.menu.focusSection(firstCards(section, placeOf(section)), { preventScroll: true });
      // A panel without rows of the menu's own: the focus goes to the first button of its element.
      const own = panels.find((p) => p.id === section);
      if (own?.bodyHost && !own.body?.items.length) own.bodyHost.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), select, [tabindex="0"]')?.focus({ preventScroll: true });
    }
  };
  /** Moves a section to one of its places; the focus goes to that place's button in the switch, so the keys go on working from there. */
  const choosePlace = (section: LauncherSection, place: string, direction?: 'next' | 'previous'): void => {
    const own = panels.find((p) => p.id === section);
    if (!own || section !== launcherSection || place === placeOf(section)) return;
    const ids = own.panel.places.map((p) => p.id);
    enter(direction ?? (ids.indexOf(place) > ids.indexOf(placeOf(section)) ? 'next' : 'previous'));
    launcherPlaces.set(section, place);
    app.menu.refresh();
    placesWrap.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  // Q and E step along the places of the open section from anywhere on the title screen, the arrows while the focus is on the switch.
  const onPlaceKey = (event: KeyboardEvent): void => {
    const own = panels.find((p) => p.id === launcherSection);
    const target = event.target;
    if (!own || own.panel.places.length < 2 || !content.isConnected || !(target instanceof Element)) return;
    const direction = placeStep(event, { inField: !!target.closest('input, select, textarea, [contenteditable="true"]'), onSwitch: placesWrap.contains(target) });
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    choosePlace(own.id, placeAfter(own.panel.places, placeOf(own.id), direction), direction);
  };
  document.addEventListener('keydown', onPlaceKey, true);
  // A resize fires many times per frame while a window is dragged; measuring both sections once per frame is enough.
  let resizeFrame = 0;
  let phone = onPhone();
  // The ticker of this build of the screen, and the two elements it moves between when a window crosses into or out of the phone's width.
  let tickerStop: AbortController | null = null;
  let ticker: HTMLElement | null = null;
  let headEl: HTMLElement | null = null;
  let wordmarkEl: HTMLElement | null = null;
  /** `'brand'` has no room on a phone: the ticker stands in the header's own line there, and goes back when the window is wide again. */
  const tickerLine = (): TickerPlace => (tickerPlace() === 'brand' && onPhone() ? 'header' : tickerPlace());
  const placeTicker = (): void => {
    if (!ticker || !headEl || !wordmarkEl || tickerPlace() !== 'brand') return;
    if (tickerLine() === 'brand') wordmarkEl.after(ticker);
    else headEl.append(ticker);
  };
  // Where the foot stands, read once for this build of the screen: the language switch is a row of the menu only where there is a place for it.
  const footPlace = titleFootPlace();
  // With `'rail'` the credits and the language switch stand in a block at the bottom of the rail; on a phone, with no rail beside the content, they
  // go back to the foot and come out again when the window is wide.
  let footKeys: HTMLElement | null = null;
  let footLanguage: HTMLElement | null = null;
  let footLine: HTMLElement | null = null;
  let credits: HTMLElement | null = null;
  let railFoot: HTMLElement | null = null;
  let footInRail = false;
  const placeFoot = (): void => {
    if (footPlace !== 'rail' || !footKeys || !footLanguage || !footLine || !credits || !railFoot) return;
    const wanted = !onPhone();
    if (wanted === footInRail) return;
    footInRail = wanted;
    if (wanted) railFoot.append(footLanguage, credits);
    else {
      footKeys.after(footLanguage);
      footLine.replaceChildren(credits, ...Array.from(footLine.children).filter((child) => child !== credits));
    }
  };
  const onResize = (): void => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      // Crossing into or out of the phone layout changes which entries of the rail stand in sight, which the rows decide.
      if (phone !== onPhone()) {
        phone = onPhone();
        placeTicker();
        placeFoot();
        app.menu.refresh();
      } else update();
    });
  };
  window.addEventListener('resize', onResize);
  prepareQuickGame();
  const context: LauncherContext = { app, section: () => launcherSection, choose: chooseSection, quickGame: () => quickGame(app), quickWaiting };
  const entries = (slot: LauncherSlot): MenuItem[] => launcherItems(slot, context, app.extraEntries);
  const railRows = entries('navigation');
  // On a phone a rail with groups is a bar of tabs, one for each group, and the row of entries of the open group (see `launcher-tabs.ts`).
  const tabEntries: TabEntry[] = rail.map((entry, index) => {
    const row = railRows[index];
    return { id: entry.id, kind: railKind(entry), ...(entry.group ? { group: entry.group } : {}), label: row.kind === 'action' ? row.label : '', hidden: !!row.hidden?.(), ...(entry.icon ? { icon: entry.icon } : {}) };
  });
  const tabs = railTabs(tabEntries);
  // A group of pages that is no tab now (the extension is off, its pages are hidden) is not open on this visit.
  if (!tabs.some((tab) => tab.pages && tab.id === launcherPageTab)) launcherPageTab = null;
  const grouped = (): boolean => tabs.length > 0 && onPhone();
  /** The open tab of a group of pages, while one is (its first page stands for it among the entries of the rail). */
  const pageTab = (): RailTab | undefined => tabs.find((tab) => tab.pages && tab.id === launcherPageTab);
  const openEntry = (): string => pageTab()?.target ?? launcherSection;
  const compact = compactRail(rail.map((entry) => ({ group: entry.group, utility: railKind(entry) === 'utility' })));
  const railItems = railRows.map((row, index): MenuItem =>
    row.kind !== 'action' || !tabs.length ? row : { ...row, hidden: () => (row.hidden?.() ?? false) || (grouped() && !entryShown(tabs, tabEntries[index], openEntry())) });
  const tabItems = tabs.map((tab): MenuItem => {
    const picture = tab.icon?.() ?? null;
    return {
      kind: 'action', section: 'tabs', className: 'launcher__tab', label: tab.title,
      attrs: entryAttrs(tab.target, tabEntries.find((entry) => entry.id === tab.target)?.kind ?? 'section'),
      ...(picture ? { icon: () => picture } : {}),
      selected: () => tab.entries.includes(openEntry()),
      hidden: () => !grouped(),
      run: () => {
        if (tab.pages) {
          // A group of pages opens its first page; with more than one the row of its pages stays when the page is closed, to open the others.
          const row = railRows[rail.findIndex((entry) => entry.id === tab.target)];
          launcherPageTab = tab.entries.length > 1 ? tab.id : null;
          if (row?.kind === 'action') row.run();
          return;
        }
        const section = tab.entries.includes(launcherSection) ? launcherSection : (tab.target as LauncherSection);
        if (section !== launcherSection || launcherPageTab) chooseSection(section, false);
      },
    };
  });
  // The page of a build's own that shows the room has no badge to come back to it (`setKeepRoomInMenu(true, { badge: 'header' })`).
  const badge = roomBadge(app, () => launcherSection.startsWith('ext:') && isOnlineSection(launcherSection.slice(4)));
  const roomInHeader = keepRoomInMenu() && keepRoomBadge() === 'header';
  const items: MenuItem[] = [
    ...tabItems,
    ...railItems,
    // The phone's icons, in the order they stand beside the wordmark.
    statsItem(app, 'stats-mobile', 'launcher__stats-button'),
    { kind: 'action', section: 'tutorial-mobile', className: 'launcher__tutorial-button', label: t('common.help'), run: () => app.menu.push(tutorialScreen(app)) },
    { kind: 'action', section: 'settings-mobile', className: 'launcher__settings-button', label: t('common.settings'), run: () => openSettings(app) },
    // The room a build keeps while the player browses (`setKeepRoomInMenu`): the way back to it.
    ...(badge ? [badge] : []),
    // The rows of the parts in the header, after the room, so the focus reaches them with the other buttons of the header.
    ...headerBodies.flatMap((body) => body.items.map((item): MenuItem => ({ ...item, section: `header:${body.id}` }))),
    ...entries('modes'),
    ...entries('daily'),
    ...entries('online'),
    ...entries('tournament'),
    // The cards of each section of an extension; each is shown only while its section is open, and an extension's own `hidden` still applies.
    ...sectionCards(sections, () => launcherSection, (section) => launcherPlaces.get(section)),
    // The cards of the blocks, each block in the area of its own.
    ...sectionBlocks(sections, () => launcherSection, (section) => launcherPlaces.get(section)),
    // The strips under them, in a row of their own for each place.
    ...sectionStrips(sections, () => launcherSection, (section) => launcherPlaces.get(section)),
    // The switch between the places of a section, in the head of the content area.
    ...placeSwitch(sections, () => launcherSection, (section) => launcherPlaces.get(section), (section, place) => choosePlace(section, place)),
    ...(footPlace === 'none' ? [] : [{ ...languageItem(app), section: 'language' }]),
  ];
  return {
    build: () => {
      tickerStop?.abort();
      tickerStop = new AbortController();
      const line = tickerLine();
      ticker = tickerPlace() === 'none' ? null : menuTicker(app.settings.statsTicker, undefined, tickerStop.signal);
      ticker?.setAttribute('data-part', 'ticker');
      // A part that asked to stay in the wordmark's line on a phone: how many, and the first of them, which takes the free room before it.
      const firstIconPart = headerBodies.find((body) => body.phone === 'icons');
      const iconParts = headerBodies.filter((body) => body.phone === 'icons').length;
      const tickerIn = (where: TickerPlace): HTMLElement[] => (ticker && line === where ? [ticker] : []);
      const wordmark = h('h1.wordmark', { id: 'wordmark', 'data-part': 'wordmark' }, 'Slingshot');
      wordmarkEl = wordmark;
      // The foot: the keys line, the language switch, the credits and the coffee or dev link. With `'rail'` the credits and the language switch move to
      // the block at the bottom of the rail (`placeFoot`); with `'none'` there is no foot, and no language row either (the settings have it).
      footKeys = footLanguage = footLine = credits = railFoot = null;
      footInRail = false;
      const foot: HTMLElement[] = [];
      if (footPlace !== 'none') {
        footKeys = h('p.keys', null, hintText('launcher.keys'));
        footLanguage = h('div.items.launcher__language', { 'data-section': 'language' });
        credits = creditsBadge();
        footLine = h('div.title-foot', null,
          credits,
          // The local dev build shows the dev dashboard link where the coffee button sits in production.
          ...(import.meta.env.DEV
            ? [h('a.launcher__debug', {
              href: `/dev/?lang=${getLang()}`,
              'aria-label': 'Dev Dashboard',
            }, 'Debug')]
            : coffeeShown() ? [coffeeButton()] : []),
        );
        foot.push(h('footer.launcher__foot', { 'data-part': 'foot' }, footKeys, footLanguage, footLine));
        if (footPlace === 'rail') {
          railFoot = h('div.launcher__rail-foot', { 'data-part': 'rail-foot' });
          placeFoot();
        }
      }
      return h('section.screen.screen--title', { 'aria-labelledby': 'wordmark' },
        // The tab bar of a phone: shown at the foot of the screen, and first among the rows so that it takes the focus before the entries and the cards.
        ...(tabs.length ? [h('div.items.launcher__tabs', { 'data-section': 'tabs', role: 'group', 'aria-label': t('launcher.tabs') })] : []),
        h(`div.launcher${tabs.length ? '.launcher--grouped' : ''}${pageTab() ? '.launcher--pages' : ''}${compact ? '.launcher--compact' : ''}${roomInHeader ? '.launcher--room-header' : ''}${utilityPlace() === 'header' ? '.launcher--utility-header' : ''}${footPlace === 'rail' ? '.launcher--foot-rail' : ''}`, { 'data-part': 'launcher' },
          (headEl = h('header.launcher__head', { 'data-part': 'header' },
            h('div.launcher__brand', { 'data-part': 'brand', ...(iconParts ? { style: `--header-icons: ${iconParts}` } : {}) },
              wordmark,
              ...tickerIn('brand'),
              ...(headerBodies.length ? [h(`div.launcher__header-parts${iconParts ? '.launcher__header-parts--icons' : ''}`, { 'data-part': 'header-parts' },
                ...headerBodies.map((body) => h(`div.launcher__header-part${body.phone === 'icons' ? '.launcher__header-part--icons' : ''}${body === firstIconPart ? '.launcher__header-part--first-icon' : ''}`, { 'data-part': 'header-part', 'data-entry': body.id },
                  body.el,
                  ...(body.items.length ? [h('div.items.launcher__header-items', { 'data-section': `header:${body.id}` })] : []),
                )),
              )] : []),
              h('div.launcher__stats-mobile', { 'data-section': 'stats-mobile' }),
              h('div.launcher__tutorial-mobile', { 'data-section': 'tutorial-mobile' }),
              h('div.launcher__settings-mobile', { 'data-section': 'settings-mobile' }),
            ),
            h('div.items.launcher__room', { 'data-section': 'room', 'data-part': 'room-badge' }),
            ...tickerIn('header'),
          )),
          h('div.launcher__body', null,
            h('nav.launcher__nav.items', { 'data-section': 'navigation', 'data-part': 'rail', 'aria-label': t('title.menuLabel') }),
            content,
            ...(railFoot ? [railFoot] : []),
          ),
          ...tickerIn('foot'),
          ...foot,
        ),
      );
    },
    items,
    // The first card of the open section.
    focusItem: items.findIndex((item) => item.section === firstCards(launcherSection, placeOf(launcherSection))),
    update,
    dispose: () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onPlaceKey, true);
      tickerStop?.abort();
      for (const body of headerBodies) body.dispose?.();
      cancelAnimationFrame(resizeFrame);
      for (const p of panels) p.body?.dispose?.();
    },
    onEscape: () => {
      if (launcherSection !== home || pageTab()) chooseSection(home);
    },
  };
}
