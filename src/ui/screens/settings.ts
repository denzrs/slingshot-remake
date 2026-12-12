import { DEBRIS, type Debris } from '../../sim/config';
import { getLangCode, languages, t } from '../../platform/i18n';
import { allLooks, FALLBACK_LOOK, isLook, lookName, resolveLook } from '../../data/look';
import type { Settings } from '../../data/settings';
import { painterFor } from '../../render/looks';
import { h, type MenuItem, type Screen } from '../menu/menu';
import { menuPage } from '../menu/menu-page';
import { mobileSheet, type SheetSelection } from '../menu/mobile-sheet';
import type { App } from './app';
import { hintText } from '../../platform/input-device';
import { platform } from '../../platform/ports';
import { onlineAllowed, setOnline } from '../../data/online';
import { openPrivacyPage } from './online';
import { groupSection, withExtraRows, type SettingsGroup } from './settings-rows';

interface SettingsSelection extends SheetSelection { confirmClearData?: boolean }

/** Language picker; the names stay in their own language so it is findable from any UI language. */
export function languageItem(app: App): MenuItem {
  return {
    kind: 'choice',
    label: t('common.language'),
    options: languages().map(({ id, name }) => ({ value: id, label: name })),
    // The language in force: the saved one is kept when this build lacks it, and then it is not what the page speaks.
    get: () => getLangCode(),
    set: (v) => {
      app.settings.language = v as string;
      app.settingsChanged();
    },
  };
}

/** The settings that are plain on/off switches. */
type BooleanSetting = { [P in keyof Settings]-?: Settings[P] extends boolean ? P : never }[keyof Settings];

/** A switch for one on/off setting. */
function settingToggle(app: App, label: string, key: BooleanSetting, show: { hidden?: () => boolean; reserve?: () => boolean } = {}): MenuItem {
  return {
    kind: 'toggle',
    label,
    ...show,
    get: () => app.settings[key],
    set: (v) => {
      app.settings[key] = v;
      app.settingsChanged();
    },
  };
}

/** Keep the selected subject through language rebuilds within one settings visit. */
export function openSettings(app: App): void {
  const selection: SettingsSelection = {};
  app.menu.push(() => settingsScreen(app, selection));
}

/** Only what concerns this device; the rules of a game live on the setup screen. */
function settingsScreen(app: App, selection: SettingsSelection): Screen {
  const touch = matchMedia('(pointer: coarse)').matches;
  const sheet = mobileSheet([
    [
      { id: 'prefs-display', title: t('shell.display') },
      { id: 'prefs-language', title: t('common.language') },
    ],
    [
      { id: 'prefs-device', title: t('shell.soundDevice') },
      { id: 'prefs-online', title: t('online.title') },
      { id: 'prefs-access', title: t('shell.accessibility') },
      ...(touch ? [{ id: 'prefs-touch', title: t('shell.touch') }] : []),
    ],
  ], t('common.settings'), () => app.menu.refresh(), selection);
  const inGroup = (item: MenuItem, group: SettingsGroup): MenuItem => ({ ...item, section: groupSection(group) } as MenuItem);
  return {
    build: () => menuPage({
      title: t('common.settings'), className: 'menu-page--settings',
      navigation: sheet.navigation,
      body: [sheet.el],
      keys: hintText('briefing.keys'),
      footer: h('div.items.items--row.menu-page__actions', { 'data-section': 'actions' }),
    }),
    items: withExtraRows([
      inGroup({
        kind: 'segmented',
        label: t('settings.look'),
        options: allLooks().map((look) => ({ value: look, label: lookName(look) })),
        // A saved look this build does not have is drawn as the fallback, and the picker shows that.
        get: () => resolveLook(app.settings.look),
        set: (v: unknown) => {
          app.settings.look = isLook(v) ? v : FALLBACK_LOOK;
          app.settingsChanged();
        },
      }, 'display'),
      inGroup(settingToggle(app, t('settings.contours'), 'contours'), 'display'),
      // Only for a look that steps down; its space stays, so the rows below don't jump as the look changes.
      inGroup(settingToggle(app, t('settings.stepDownDetail'), 'stepDownDetail', { hidden: () => !painterFor(app.settings.look).stepsDownDetail, reserve: () => true }), 'display'),
      inGroup(settingToggle(app, t('settings.particles'), 'particles'), 'display'),
      inGroup(settingToggle(app, t('settings.aimCardDodge'), 'aimCardDodge'), 'display'),
      inGroup({
        kind: 'segmented',
        label: t('settings.debris'),
        options: (Object.keys(DEBRIS) as Debris[]).map((value) => ({ value, label: t(`settings.debris.${value}`) })),
        hidden: () => !app.settings.particles,
        get: () => app.settings.debris,
        set: (v) => {
          app.settings.debris = v as Debris;
          app.settingsChanged();
        },
      }, 'display'),
      inGroup(settingToggle(app, t('settings.statsTicker'), 'statsTicker'), 'display'),
      inGroup(languageItem(app), 'language'),
      inGroup(settingToggle(app, t('settings.menuSounds'), 'menuSounds'), 'device'),
      inGroup(settingToggle(app, t('settings.gameSounds'), 'gameSounds'), 'device'),
      // Not on a touch device: a phone's browser has no fullscreen to offer a page (and the F key is a keyboard's).
      ...(touch
        ? []
        : [inGroup({
            kind: 'toggle',
            label: t('settings.fullscreen'),
            get: () => app.isFullscreen(),
            set: () => app.toggleFullscreen(),
          }, 'device')]),
      // Not while an online game is on: switching off would end it from under the player.
      inGroup({
        kind: 'toggle',
        label: t('settings.online'),
        hidden: () => app.online,
        get: () => onlineAllowed(),
        set: (v) => setOnline(v),
      }, 'online'),
      inGroup({ kind: 'action', className: 'item--link', label: t('online.privacy'), run: openPrivacyPage }, 'online'),
      inGroup(settingToggle(app, t('settings.colorblind'), 'colorblind'), 'access'),
      inGroup(settingToggle(app, t('settings.lessMenuMotion'), 'lessMenuMotion'), 'access'),
      inGroup(settingToggle(app, t('settings.menuBackground'), 'menuBackground'), 'access'),
      // Always listed: until a button is pressed, the browser does not say whether a pad is there.
      inGroup(settingToggle(app, t('settings.gamepad'), 'gamepad'), 'access'),
      ...(touch
        ? [inGroup({
            kind: 'segmented',
            label: t('settings.touchControls'),
            options: [
              { value: 'wheel', label: t('settings.touchControls.wheel') },
              { value: 'stick', label: t('settings.touchControls.stick') },
            ],
            get: () => app.settings.touchControls,
            set: (v: unknown) => {
              app.settings.touchControls = v === 'stick' ? 'stick' : 'wheel';
              app.settingsChanged();
            },
          }, 'touch'), inGroup({
            kind: 'segmented',
            label: t('settings.wheelSide'),
            options: [
              { value: 'left', label: t('settings.wheelLeft') },
              { value: 'right', label: t('settings.wheelRight') },
            ],
            get: () => app.settings.wheelSide,
            set: (v: unknown) => {
              app.settings.wheelSide = v === 'left' ? 'left' : 'right';
              app.settingsChanged();
            },
          }, 'touch')]
        : []),
      { kind: 'action', section: 'actions', label: t(selection.confirmClearData ? 'preset.creator.deleteConfirm' : 'settings.clearData'), className: selection.confirmClearData ? 'item--delete is-confirming' : 'item--delete', run: () => {
        if (!selection.confirmClearData) {
          selection.confirmClearData = true;
          app.menu.rebuild();
          return;
        }
        try {
          platform().storage.clear();
        } catch {
          // Blocked storage holds nothing of the game's to delete.
        }
        window.location.reload();
      } },
      { kind: 'action', section: 'actions', label: t('briefing.done'), primary: true, run: () => app.menu.back() },
    ] satisfies MenuItem[], app.extraSettingsRows, app, (group) => group !== 'touch' || touch).map(sheet.bind),
    dispose: sheet.dispose,
  };
}
