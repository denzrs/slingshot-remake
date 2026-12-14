import { loadCustomPresets } from '../../data/customPresets';
import { pick, t } from '../../platform/i18n';
import { extraValue } from '../../data/extraRules';
import { baseMode, hidesPresets, localGameModes, type AnyGameMode } from '../../sim/modes';
import { rulesOf } from '../../data/roomRules';
import { changedExtraRules, changedRules, presetRules } from '../presets/match-presets';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuPage } from '../menu/menu-page';
import { modeName } from '../menu/mode-name';
import { powerUpSummary } from '../presets/powerup-summary';
import { PresetCards, type PresetCard, type PresetHost, type PresetSelection } from '../presets/preset-cards';
import { extraValueText, ruleHidden, ruleItems, ruleValueText } from '../menu/rules';
import type { App } from './app';
import { enablePagerNavigation, modePagerHeader, positionModeCarousel, type ModeTransition } from './mode-pager';
import { crewSection } from './crew-section';
import { rulesScreen } from './rules-page';
import { presetCarousel } from '../presets/preset-carousel';
import { hintText } from '../../platform/input-device';

const localPresetSelections = new WeakMap<App, Map<AnyGameMode, { current?: PresetSelection }>>();

/** The card chosen on a mode's setup page, kept for as long as the app runs so that rebuilding the page keeps it. */
function localPresetSelectionState(app: App, mode: AnyGameMode): { current?: PresetSelection } {
  let byMode = localPresetSelections.get(app);
  if (!byMode) {
    byMode = new Map();
    localPresetSelections.set(app, byMode);
  }
  let state = byMode.get(mode);
  if (!state) {
    state = {};
    byMode.set(mode, state);
  }
  return state;
}

/** The preset cards of a mode's setup page: the rules they play are the local settings. */
function localPresetCards(app: App, mode: AnyGameMode, showCreator: PresetHost['showCreator'] = () => {}): PresetCards {
  return new PresetCards({
    // A mode of an extension is listed under the presets of the game's mode it is built on.
    mode: () => baseMode(mode),
    rules: () => rulesOf(app.settings),
    apply: (rules) => { Object.assign(app.settings, rules); app.settingsChanged(); app.menu.refresh(); },
    repaint: () => app.menu.refresh(),
    rebuild: () => app.menu.rebuild(),
    showCreator,
    today: () => app.today(),
  }, localPresetSelectionState(app, mode));
}

/** Default once on entry; rebuilding after rule or crew edits keeps the player's subsequent choices. */
export function prepareModeScreen(app: App, mode: AnyGameMode, transition?: ModeTransition): () => Screen {
  Object.assign(app.settings, localPresetCards(app, mode).startRules());
  app.settingsChanged();
  return () => setupScreen(app, mode, transition);
}

function changeLocalMode(app: App, from: AnyGameMode, to: AnyGameMode, transition: ModeTransition): void {
  if (from === to) return;
  app.menu.replace(
    prepareModeScreen(app, to, transition),
    0,
  );
}

/** The modes the local pager cycles through: those local play offers, and the one on screen even when it is online only (a page of an extension may open it), so that the cycle can leave it. */
function localCycle(current: AnyGameMode): AnyGameMode[] {
  const all = localGameModes();
  return all.includes(current) ? all : [current, ...all];
}

/** The mode a Q/E press or a swipe goes to from `current`: the next or the previous of the local cycle, never an online-only mode. */
export function neighbourLocalMode(current: AnyGameMode, direction: 'next' | 'previous'): AnyGameMode {
  const all = localCycle(current);
  return all[(all.indexOf(current) + (direction === 'next' ? 1 : -1) + all.length) % all.length];
}

/** The tabs of the local mode pager, the active mode first and the next two peeking in. */
export function modePagerItems(app: App, current: AnyGameMode): MenuItem[] {
  const all = localCycle(current);
  const currentIndex = all.indexOf(current);
  // Rotate the cycle so the active mode stays first and the next two always peek in from the right.
  const modes = all.map((_, distance) => all[(currentIndex + distance) % all.length]);
  return modes.map((mode, distance): MenuItem => ({
    kind: 'action', section: 'mode-pager',
    label: modeName(mode),
    className: `mode-pager__item mode-pager__item--${mode} mode-pager__item--${distance === 0 ? 'active' : distance === 1 ? 'near' : 'far'}`,
    selected: () => mode === current,
    run: () => changeLocalMode(app, current, mode, 'next'),
  }));
}

function enableModeSwipe(root: HTMLElement, app: App, current: AnyGameMode): () => void {
  return enablePagerNavigation(root, (direction) => {
    changeLocalMode(app, current, neighbourLocalMode(current, direction), direction);
  }, '.briefing__cards, .preset-carousel__nav, .briefing__quick, .briefing__players, .briefing__edit');
}

/** A concise briefing; rule and crew subpages preserve edits made after entering the mode. */
function setupScreen(app: App, mode: AnyGameMode, transition?: ModeTransition): Screen {
  const s = app.settings;
  const base = baseMode(mode);
  const customs = loadCustomPresets(base);
  const presets: PresetCards = localPresetCards(app, mode, (creator) => app.menu.push(() => rulesScreen(app, mode, { creator })));
  if (!presets.selection()) presets.detect();
  const summary = h('dl.briefing__facts', { 'aria-live': 'polite' });
  const rulesLabel = h('p.briefing__rules-label', { 'aria-live': 'polite' });
  const rulesHeading = h('h3.setup__title', null, t('briefing.rules'));
  // The rounds, the shot clock and the power-ups sit in the page itself: the summary lists what else differs from the standard.
  const shownInPage: readonly string[] = ['rounds', 'shotTime', 'powerUpKinds', 'powerUpAmount'];
  const standard = presetRules('standard', base);
  const crew = crewSection(app);
  const quickKeys = ['rounds', 'shotTime'] as const;
  const powerups = powerUpSummary(() => s, {
    mode: base,
    patch: (values) => {
      Object.assign(s, values);
      app.settingsChanged();
      update();
      app.menu.refresh();
    },
  });
  // A mode of an extension may leave rows and the preset cards off its page (`hideRules`, `hidePresets`): what the page lists, nothing else.
  const noPresets = hidesPresets(mode);
  const rules = ruleItems(mode, {
    get: () => rulesOf(s),
    patch: (values) => { Object.assign(s, values); app.settingsChanged(); app.menu.refresh(); },
  });
  const quick = rules.filter(({ key }) => quickKeys.some((quickKey) => quickKey === key));
  // The strength of Mayhem shows up under the sliders while Mayhem is on.
  const mayhem = rules.find(({ key }) => key === 'mayhem');
  const update = (): void => {
    crew.update();
    const rules = rulesOf(s);
    const changes = changedRules(rules, standard, base).filter(({ key }) => !shownInPage.includes(key) && !ruleHidden(key, mode));
    // The rules of extensions that differ, after the game's own.
    const extraChanges = changedExtraRules(rules, standard, mode);
    const total = changes.length + extraChanges.length;
    rulesHeading.textContent = t(total ? 'briefing.rulesChanged' : 'briefing.rules');
    rulesLabel.textContent = total === 1 ? t('preset.modified.one') : total > 1 ? t('preset.modified.many', { n: total }) : t('briefing.rulesStandard');
    summary.replaceChildren(...(total
      ? [
        ...changes.map((row) => h(row.key === 'anomalies' ? 'div.is-anomaly' : 'div', null,
          h('dt', null, row.key === 'anomalies' ? t('setup.group.anomalies') : row.label),
          h('dd', null, row.key === 'anomalies' ? `+${rules.anomalies.length}` : ruleValueText(row, rules)),
        )),
        ...extraChanges.map((rule) => h('div', null,
          h('dt', null, pick(rule.label)),
          h('dd', null, extraValueText(rule, extraValue(rules.extra, rule.id) ?? rule.default)),
        )),
      ]
      : [h('div', null, h('dt', null, t('briefing.rulesStandard')))]));
    powerups.update();
  };
  let disposeModeCarousel = (): void => {};
  const items: MenuItem[] = [
    ...modePagerItems(app, mode),
    ...(noPresets ? [] : presets.cards().map(presetItem)),
    ...quick.map(({ item }): MenuItem => ({ ...item, section: 'quick' })),
    ...(mayhem ? [{ ...mayhem.item, section: 'quick-mayhem' } satisfies MenuItem] : []),
    crew.item,
    { kind: 'action', section: 'edit', label: t('briefing.editRules'), run: () => app.menu.push(() => rulesScreen(app, mode, { reset: () => presets.resetToStandard() })) },
    { kind: 'action', section: 'actions', label: t('common.back'), run: () => app.menu.back() },
    { kind: 'action', section: 'actions', label: t('setup.start'), primary: true, run: () => app.start(mode) },
  ];
  return {
    build: () => {
      const cards = h('div.items.items--row.briefing__cards', { 'data-section': 'presets', role: 'group', 'aria-label': t('preset.choose') },
        h('div.briefing__own', { 'data-section': 'presets-own', 'data-own': String(customs.length) }));
      const carousel = presetCarousel(cards);
      if (noPresets) cards.hidden = carousel.navigation.hidden = true;
      const page = menuPage({
        title: modeName(mode), eyebrow: t('launcher.prepare'),
        headerTitle: modePagerHeader(mode, transition),
        className: `menu-page--briefing menu-page--mode-pager${transition ? ` menu-page--mode-enter-${transition}` : ''}`,
        body: [
          h('section.briefing__presets', null,
            cards, carousel.navigation,
            h('div.briefing__quick', null,
              h('div.briefing__quick-controls', { 'data-section': 'quick' }),
              h('div.briefing__mayhem', { 'data-section': 'quick-mayhem' }),
              ...(ruleHidden('powerUpKinds', mode) ? [] : [powerups.el]),
            ),
          ),
        ],
        aside: [
          crew.el,
          h('section.briefing__rules-section', null,
            rulesHeading, rulesLabel, summary,
            h('div.items.briefing__edit', { 'data-section': 'edit' })),
        ],
        keys: hintText('briefing.keys'),
        footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
      });
      const stopCarousel = positionModeCarousel(page);
      const stopNavigation = enableModeSwipe(page, app, mode);
      disposeModeCarousel = () => { stopNavigation(); stopCarousel(); carousel.dispose(); };
      return page;
    },
    dispose: () => disposeModeCarousel(),
    items,
    // Enter keeps the quick route into the game; the presets remain a click or arrow away.
    focusItem: items.length - 1,
    update,
  };
}

/** The card of a preset as a menu row: the player's own are slim strips in the column after the cards, the first empty slot a card of its own. */
function presetItem(card: PresetCard): MenuItem {
  const own = card.kind === 'custom' || card.kind === 'new';
  const common = { kind: 'action', section: own ? 'presets-own' : 'presets', label: card.label, run: card.open ?? card.choose } satisfies MenuItem;
  if (card.kind === 'new') {
    return card.art
      ? { ...common, className: 'item--custom-empty', hint: card.hint, icon: card.art }
      : { ...common, className: 'item--strip item--strip-empty' };
  }
  return {
    ...common,
    selected: card.selected,
    ...(card.kind === 'custom' ? { className: 'item--strip' } : card.kind === 'pick' ? { className: 'item--pick', tag: t('preset.pick.today') } : {}),
    ...(card.hint ? { hint: card.hint } : {}),
    ...(card.art ? { icon: card.art } : {}),
    status: card.status,
    modified: card.modified,
    flag: { label: t('anomaly.badge'), on: card.anomalous },
    statusActionLabel: card.actionLabel,
    statusAction: card.action,
    ...(card.secondary ? { statusSecondaryLabel: t('preset.custom.save'), statusSecondaryVisible: card.secondary.visible, statusSecondary: card.secondary.run } : {}),
  };
}
