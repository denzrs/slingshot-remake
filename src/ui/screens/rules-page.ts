import { t } from '../../platform/i18n';
import { baseMode, type AnyGameMode } from '../../sim/modes';
import { rulesOf } from '../../data/roomRules';
import { resetRules } from '../presets/match-presets';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { twistNote } from '../menu/controls';
import { hideActiveTooltip } from '../menu/tooltip';
import { anomalyPicker } from '../menu/anomaly-picker';
import { menuPage } from '../menu/menu-page';
import { mobileSheet, type SheetSelection } from '../menu/mobile-sheet';
import { modeName } from '../menu/mode-name';
import type { PresetCreator } from '../presets/preset-cards';
import { presetNameField } from '../presets/preset-name';
import { anyTwisted, balanceRuleColumns, groupTitle, orderRulesForMobile, RULE_COLUMNS, ruleItems, type RuleGroup, type RuleSource } from '../menu/rules';
import type { App } from './app';
import { hintText } from '../../platform/input-device';

/**
 * All rules on one page, grouped by subject in two columns. As the preset creator it has a name above it, and leaving it any
 * way but Save puts the rules back; `reset` is what its Reset button does (it goes back to the standard rules by default).
 */
export function rulesScreen(app: App, mode: AnyGameMode, { creator, reset }: { creator?: PresetCreator; reset?: () => void } = {}): Screen {
  // The creator edits the live rules like any rules page.
  const restore = (): void => creator?.cancel();
  const source: RuleSource = {
    get: () => rulesOf(app.settings),
    patch: (values) => {
      Object.assign(app.settings, values);
      app.settingsChanged();
      app.menu.refresh();
    },
  };
  const rules = ruleItems(mode, source);
  const note = twistNote();
  const rawColumns = RULE_COLUMNS.map((groups) => groups.filter((group) => rules.some((r) => r.group === group))).filter((groups) => groups.length);
  // Balance columns on desktop so anomalies sit in the column that has enough room.
  const columns = balanceRuleColumns(rawColumns as RuleGroup[][], rules);
  // The keyboard walks the items in this order: down the left column, then down the right one.
  const order = columns.flat();
  const narrow = typeof matchMedia === 'function' ? matchMedia('(max-width: 760px)') : { matches: false, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList;
  const selection: SheetSelection = {};
  const sheet = mobileSheet(
    columns.map((groups) => groups.map((group) => ({ id: `rules-${group}`, title: groupTitle(group) }))),
    t('briefing.rules'),
    () => app.menu.refresh(),
    selection,
    orderRulesForMobile,
  );
  // A mode of an extension may leave the anomalies off its page (`hideRules`): then there is no group, no picker and no entry for it.
  const anomalyGroup = sheet.el.querySelector<HTMLElement>('.menu-group[id$="-rules-anomalies"]');
  const anomalyRows = anomalyGroup?.querySelector<HTMLElement>('.setup__rows');
  const closePicker = (): void => {
    picker?.setOpen(false);
    hideActiveTooltip();
    app.menu.refresh();
    anomalyGroup?.querySelector<HTMLElement>('.anomaly-menu__trigger')?.focus({ preventScroll: true });
  };
  const picker = anomalyGroup ? anomalyPicker(anomalyGroup, narrow, () => source.get().anomalies, closePicker) : undefined;
  const rows: MenuItem[] = rules
    .filter(({ group }) => order.includes(group))
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
    .map(({ group, item }): MenuItem => sheet.bind({ ...item, section: `rules-${group}` }));
  return {
    build: () => {
      const page = menuPage({
        title: t(creator ? (creator.existing ? 'preset.creator.titleEdit' : 'preset.creator.title') : 'briefing.editRules'), eyebrow: modeName(mode), className: 'menu-page--rules',
        headerAside: creator ? presetNameField(creator.name, creator.defaultName, (name) => { creator.name = name; }) : undefined,
        navigation: sheet.navigation,
        body: [note.el, sheet.el],
        keys: hintText('briefing.keys'),
        footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
      });
      if (picker) {
        picker.setFrame(page.querySelector<HTMLElement>('.menu-page'));
        page.append(picker.layer);
        picker.sync();
      }
      return page;
    },
    items: [
      ...rows,
      ...(picker && anomalyGroup ? [
        {
          kind: 'action', section: 'rules-anomalies-trigger', label: groupTitle('anomalies'),
          className: 'anomaly-menu__trigger', hidden: () => Boolean(narrow.matches || anomalyGroup.hidden),
          run: () => {
            selection.current = 'rules-anomalies';
            picker.setOpen(true);
            app.menu.refresh();
            anomalyRows?.querySelector<HTMLElement>('.item--tiles')?.focus({ preventScroll: true });
          },
        } satisfies MenuItem,
        { kind: 'action', section: 'anomaly-picker-actions', label: t('briefing.done'), primary: true, hidden: () => narrow.matches || !picker.isOpen, run: closePicker } satisfies MenuItem,
      ] : []),
      { kind: 'action', section: 'actions', label: t('setup.reset'), run: reset ?? (() => {
        Object.assign(app.settings, resetRules(rulesOf(app.settings), baseMode(mode)).rules);
        app.settingsChanged(); app.menu.refresh();
      }) },
      ...(creator
        ? [
            // Deleting asks twice; the question outlives the rebuild of this screen in the creator's own state.
            ...(creator.existing ? [{ kind: 'action', section: 'actions', label: t(creator.confirmDelete ? 'preset.creator.deleteConfirm' : 'preset.creator.delete'), className: creator.confirmDelete ? 'item--delete is-confirming' : 'item--delete', run: () => {
              if (!creator.confirmDelete) { creator.confirmDelete = true; app.menu.rebuild(); return; }
              creator.remove();
              app.menu.back();
            } } satisfies MenuItem] : []),
            { kind: 'action', section: 'actions', label: t('preset.creator.cancel'), run: () => app.menu.back() } satisfies MenuItem,
            { kind: 'action', section: 'actions', label: t('preset.creator.save'), primary: true, run: () => {
              if (!creator.save()) return;
              app.menu.back();
            } } satisfies MenuItem,
          ]
        : [{ kind: 'action', section: 'actions', label: t('briefing.done'), primary: true, run: () => app.menu.back() } satisfies MenuItem]),
    ],
    focus: 0,
    update: () => { note.update(anyTwisted(mode, source.get())); picker?.sync(); },
    // Escape closes the picker first; leaving the page restores an unfinished preset.
    onEscape: () => {
      if (picker?.isOpen) { closePicker(); return true; }
      restore();
    },
    dispose: () => {
      picker?.dispose();
      sheet.dispose();
    },
  };
}
