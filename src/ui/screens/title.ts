import { getLang, t } from '../../platform/i18n';
import { menuTicker } from '../stats/facts';
import { h, type MenuItem, type Screen } from '../menu/menu';
import type { App } from './app';
import { coffeeButton, creditsBadge } from './credits';
import { coffeeShown } from './footer-branding';
import { languageItem, openSettings } from './settings';
import { pickQuickGame, prepareQuickGame } from '../presets/quick-game';
import { tutorialScreen } from './tutorial';
import { hintText } from '../../platform/input-device';
import { CARDS_PER_ROW, cardSpans, GRID_COLUMNS } from './launcher-layout';
import { entriesOf, launcherItems, statsItem, type LauncherContext, type LauncherSection, type LauncherSlot } from './launcher-entries';
import { firstCards, railPlace, sectionCards, sectionPanels, sectionToOpen } from './launcher-sections';

let launcherSection: LauncherSection = 'local';
/** While a quick game waits for the favourites: across a rebuild of the page, so that a second press is not a second game. */
let quickWaiting = false;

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
  const modesWrap = h('div.items.items--row.launcher__modes', { 'data-section': 'modes', role: 'group', 'aria-label': t('launcher.choose') });
  const dailyWrap = h('div.items.launcher__daily', { 'data-section': 'daily' });
  const onlineWrap = h('div.items.items--row.launcher__online', { 'data-section': 'online', role: 'group', 'aria-label': t('launcher.online') });
  const tournamentWrap = h('div.items.launcher__tournament', { 'data-section': 'tournament' });
  // The sections of the extensions that stand in the rail: their cards are laid out like the mode cards.
  const rail = entriesOf('navigation', app.extraEntries);
  const sections = sectionPanels(rail);
  const panels = sections.map((own) => ({ ...own, wrap: h('div.items.items--row.launcher__modes.launcher__panel', { 'data-section': own.id, role: 'group', 'aria-label': own.panel.title }) }));
  // A section that is gone (an extension off, its entry out of the rail or hidden) is not shown on the next visit.
  launcherSection = sectionToOpen(launcherSection, sections);
  const content = h('div.launcher__content', null,
    h('div.launcher__section-head', null, sectionTitle),
    modesWrap,
    dailyWrap,
    onlineWrap,
    tournamentWrap,
    ...panels.map((p) => p.wrap),
  );
  const showSection = (section: LauncherSection): void => {
    sectionTitle.textContent = section === 'local' ? t('launcher.choose') : section === 'online' ? t('launcher.online') : panels.find((p) => p.id === section)?.panel.title ?? '';
    for (const [wrap, visible] of [
      [modesWrap, section === 'local'],
      [dailyWrap, section === 'local'],
      [onlineWrap, section === 'online'],
      [tournamentWrap, section === 'online'],
      ...panels.map((p) => [p.wrap, section === p.id] as const),
    ] as const) {
      wrap.hidden = !visible;
      for (const item of wrap.children) (item as HTMLElement).hidden = !visible;
    }
  };
  /** The cards fill their rows evenly however many there are; a second row also gets smaller pictures. */
  const layoutCards = (wrap: HTMLElement): boolean => {
    const spans = cardSpans(wrap.children.length);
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
  const update = (): void => {
    const dense = [modesWrap, ...panels.map((p) => p.wrap)].map(layoutCards).some(Boolean);
    modesWrap.closest('.launcher')?.classList.toggle('launcher--tall', dense);
    // Measure every section at the current width and reserve the tallest. This keeps the
    // footer anchored even on short viewports where the content itself cannot fill the shell.
    // Retain fractional pixels so repeated measurements cannot grow the shell.
    content.style.minHeight = '';
    const heights = (['local', 'online', ...panels.map((p) => p.id)] as LauncherSection[]).map((section) => {
      showSection(section);
      return parseFloat(getComputedStyle(content).height);
    });
    showSection(launcherSection);
    content.style.minHeight = `${Math.max(...heights)}px`;
  };
  const chooseSection = (section: LauncherSection): void => {
    if (section !== launcherSection) {
      const direction = railPlace(rail, section) > railPlace(rail, launcherSection) ? 'next' : 'previous';
      content.classList.remove('launcher__content--enter-next', 'launcher__content--enter-previous');
      void content.offsetWidth;
      content.classList.add(`launcher__content--enter-${direction}`);
    }
    launcherSection = section;
    app.menu.refresh();
    app.menu.focusSection(firstCards(section));
  };
  // A resize fires many times per frame while a window is dragged; measuring both sections once per frame is enough.
  let resizeFrame = 0;
  const onResize = (): void => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      update();
    });
  };
  window.addEventListener('resize', onResize);
  prepareQuickGame();
  const quickGame = (): void => {
    if (quickWaiting) return;
    quickWaiting = true;
    app.menu.refresh();
    const page = app.menu.page;
    void pickQuickGame(app.settings)
      .then(({ mode, settings }) => {
        // Not when the player has gone on to another page meanwhile; this one built anew (a language switch) is still this one.
        if (app.menu.page === page) app.start(mode, settings);
      })
      .finally(() => {
        quickWaiting = false;
        app.menu.refresh();
      });
  };
  const context: LauncherContext = { app, section: () => launcherSection, choose: chooseSection, quickGame, quickWaiting: () => quickWaiting };
  const entries = (slot: LauncherSlot): MenuItem[] => launcherItems(slot, context, app.extraEntries);
  const items: MenuItem[] = [
    ...entries('navigation'),
    // The phone's icons, in the order they stand beside the wordmark.
    statsItem(app, 'stats-mobile', 'launcher__stats-button'),
    { kind: 'action', section: 'tutorial-mobile', className: 'launcher__tutorial-button', label: t('common.help'), run: () => app.menu.push(tutorialScreen(app)) },
    { kind: 'action', section: 'settings-mobile', className: 'launcher__settings-button', label: t('common.settings'), run: () => openSettings(app) },
    ...entries('modes'),
    ...entries('daily'),
    ...entries('online'),
    ...entries('tournament'),
    // The cards of each section of an extension; each is shown only while its section is open, and an extension's own `hidden` still applies.
    ...sectionCards(sections, () => launcherSection),
    { ...languageItem(app), section: 'language' },
  ];
  return {
    build: () => h('section.screen.screen--title', { 'aria-labelledby': 'wordmark' },
      h('div.launcher', null,
        h('header.launcher__head', null,
          h('div.launcher__brand', null,
            h('h1.wordmark', { id: 'wordmark' }, 'Slingshot'),
            h('div.launcher__stats-mobile', { 'data-section': 'stats-mobile' }),
            h('div.launcher__tutorial-mobile', { 'data-section': 'tutorial-mobile' }),
            h('div.launcher__settings-mobile', { 'data-section': 'settings-mobile' }),
          ),
          menuTicker(app.settings.statsTicker),
        ),
        h('div.launcher__body', null,
          h('nav.launcher__nav.items', { 'data-section': 'navigation', 'aria-label': t('title.menuLabel') }),
          content,
        ),
        h('footer.launcher__foot', null,
          h('p.keys', null, hintText('launcher.keys')),
          h('div.items.launcher__language', { 'data-section': 'language' }),
          h('div.title-foot', null,
            creditsBadge(),
            // The local dev build shows the dev dashboard link where the coffee button sits in production.
            ...(import.meta.env.DEV
              ? [h('a.launcher__debug', {
                href: `/dev/?lang=${getLang()}`,
                'aria-label': 'Dev Dashboard',
              }, 'Debug')]
              : coffeeShown() ? [coffeeButton()] : []),
          ),
        ),
      ),
    ),
    items,
    // The first card of the open section.
    focusItem: items.findIndex((item) => item.section === firstCards(launcherSection)),
    update,
    dispose: () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(resizeFrame);
    },
    onEscape: () => {
      if (launcherSection !== 'local') chooseSection('local');
    },
  };
}
