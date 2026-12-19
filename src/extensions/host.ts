import { registerGameMode, type GameEvent, type Match } from '../game';
import { gameModeInfo } from '../sim/modes';
import { RULE_KEYS } from '../data/roomRules';
import { getLangCode, registerLanguage } from '../platform/i18n';
import { prepareSounds, registerSound } from '../platform/sound-registry';
import type { Effects } from '../render/effects';
import { extraValue, registerRule, sameExtraValue, type ExtraRuleValue } from '../data/extraRules';
import { registerPalette } from '../data/palette';
import { restoreExtraRules } from '../data/settings-store';
import { registerFieldLayer } from '../render/field-layers';
import { registerShipDesign } from '../render/ship-designs';
import { registerMechanic } from '../sim/mechanics';
import { registerAnomalyLook } from '../render/anomaly-art';
import { registerPowerUpLook } from '../render/powerup-art';
import { registerAnomaly, type ExtraAnomaly } from '../sim/anomalies';
import { registerCpuLevel, type ExtraCpuLevel } from '../sim/cpu-levels';
import { registerPowerUp, type ExtraPowerUp } from '../sim/powerups';
import { registerBonus } from '../game/bonuses';
import type { ExtraBonus } from '../sim/config';
import type { MenuItem, Screen } from '../ui/menu/menu';
import { modeArt } from '../ui/menu/mode-icons';
import { modeArtName, modeName } from '../ui/menu/mode-name';
import { prepareModeScreen } from '../ui/screens/setup';
import type { App } from '../ui/screens/app';
import { registerHelpSection, registerKindHelp, type ResolvedBlock } from '../ui/screens/extension-help';
import { EXTENSION_ORDER, type LauncherEntry, type PanelBlock, type PanelBody, type PanelPlace } from '../ui/screens/launcher-entries';
import { HEADER_ORDER, type HeaderBody, type HeaderPart } from '../ui/screens/launcher-header';
import type { SettingsRowEntry } from '../ui/screens/settings-rows';
import { registerExtensionCosmetics } from './cosmetics';
import { registerExtensionWorlds } from './worlds';
import { registerExtensionLooks } from './looks';
import { ExtensionFx } from './fx';
import { localized } from './text';
import { registerExtensionObjects, registerRuleObjects } from './objects';
import { resolveSettingsRows } from './settings-rows';
import { badgeText, elementOf, headerProblems, panelProblem, railTexts, stripProblems, sectionProblems } from './sections';
import { fieldToScreen, type FieldPlacement } from '../render/layout';
import type { Extension, ExtensionBlock, ExtensionPanel, LocalText, MatchView, PlayerInfo, SectionRow } from './types';

export interface HostOptions {
  app: App;
  /** The extensions that are on (`enabledExtensions`). */
  extensions: readonly Extension[];
  lang?: () => string;
  /** A fresh layer over the field for one extension; by default a `div` in the page. */
  layer?: (id: string) => HTMLElement;
  /** The game's effects, which the effect handlers of the extensions draw into (through the narrow `Fx`). Without it they have nothing to draw with and are not called. */
  effects?: Effects;
  /**
   * Where the renderer has the field on the screen right now (`Renderer.placement`), or null where no place stays put. Without it an
   * observer's `fieldPoint` and `fieldScale` answer null.
   */
  field?: () => FieldPlacement | null;
}

function report(extension: Extension, error: unknown): void {
  console.error(`Extension ${extension.id} failed:`, error);
}

/** One layer for each extension, in a container that lets every click through to the game. */
function pageLayer(id: string): HTMLElement {
  let root = document.getElementById('extensions');
  if (!root) {
    root = document.createElement('div');
    root.id = 'extensions';
    document.body.append(root);
  }
  const layer = document.createElement('div');
  layer.className = 'ext-layer';
  layer.dataset.extension = id;
  root.append(layer);
  return layer;
}

const infoOf = (match: Match): PlayerInfo[] =>
  match.players.map((p) => ({ id: p.id, name: p.name, color: p.color, team: p.team, cpu: p.cpu !== null }));

/**
 * Runs the extensions of a build: it hands each observer every match that starts, and builds the launcher's cards. An
 * extension that throws is named on the console and left alone; the game goes on.
 */
export class ExtensionHost {
  /** Which mode of an extension each match it started belongs to. */
  private readonly modes = new WeakMap<Match, NonNullable<Extension['mode']>>();

  /** The extensions whose `page.hidden` or `section.hidden` threw: named once, then asked again quietly. */
  private readonly failedHidden = new Set<string>();

  /** The extensions whose `section.items` threw, and those whose section was found not well formed: named once. */
  private readonly failedSections = new Set<string>();

  /** The effect handlers of the extensions (`effectEvent`, `effectFrame`, `effectAlert`); none when the host has no `effects` to draw into. */
  private readonly fx: ExtensionFx | null;

  /** The rows the extensions that are on add to the settings page, in the order the extensions were started. */
  private readonly rows: SettingsRowEntry[] = [];

  /** The extensions that are on now: the ones the host was given, and those `add` brought when a feature was unlocked after the start. */
  private readonly on: Extension[];

  constructor(private readonly options: HostOptions) {
    this.fx = options.effects ? new ExtensionFx(options.effects) : null;
    this.on = [...options.extensions];
  }

  /** Whether an extension with this id is on. */
  has(id: string): boolean {
    return this.on.some((extension) => extension.id === id);
  }

  /**
   * Turns on extensions that were locked when the game started and are not any more (a feature granted while playing, see
   * `Entitlements.onChange`): each is started like the others and from then on watches every match. Those already on are left alone, and
   * none is ever turned off: a feature that is locked again takes effect at the next start. The title screen shows the new cards
   * the next time it is built.
   */
  add(extensions: readonly Extension[]): void {
    const fresh = extensions.filter((extension) => !this.has(extension.id));
    if (!fresh.length) return;
    this.on.push(...fresh);
    this.start(fresh);
  }

  private get lang(): string {
    return (this.options.lang ?? getLangCode)();
  }

  /** Adds the colour sets and ship designs of the extensions, then lets each one start. Once, when the game starts. */
  start(extensions: readonly Extension[] = this.on): void {
    const { app } = this.options;
    // Languages first: whatever else an extension starts may already speak the player's saved one.
    for (const extension of extensions) {
      for (const pack of extension.languages ?? []) {
        const report = registerLanguage(pack);
        if (report.problems.length) console.error(`Extension ${extension.id}: the language ${pack?.id ?? '?'} was left out. ${report.problems.join(' ')}`);
        else for (const line of report.warnings) console.error(`Extension ${extension.id}: ${line}`);
      }
    }
    for (const extension of extensions) {
      for (const [name, palette] of Object.entries(extension.palettes ?? {})) {
        const problems = registerPalette(`${extension.id}:${name}`, palette);
        if (problems.length) console.error(`Extension ${extension.id}: the colour set ${name} was left out. ${problems.join(' ')}`);
      }
      for (const design of extension.ships ?? []) {
        if (!registerShipDesign({ ...design, id: `${extension.id}:${design.id}` })) console.error(`Extension ${extension.id}: the ship design ${design.id} was left out: its name is not well formed or is taken.`);
      }
      registerExtensionLooks(extension);
      registerExtensionCosmetics(extension);
      registerExtensionWorlds(extension);
      for (const mechanic of extension.mechanics ?? []) {
        if (!registerMechanic({ ...mechanic, id: `${extension.id}:${mechanic.id}` })) console.error(`Extension ${extension.id}: the mechanic ${mechanic.id} was left out: its name is not well formed or is taken.`);
      }
      for (const mode of extension.gameModes ?? []) {
        const { id: own, hideRules, ...definition } = mode;
        // Keys that are no rule of the game are reported once and left out; the page lists what is left.
        const unknown = (hideRules ?? []).filter((key) => !RULE_KEYS.includes(key));
        if (unknown.length) console.error(`Extension ${extension.id}: the game mode ${own} hides rules the game does not have (${[...new Set(unknown)].join(', ')}): they were ignored.`);
        const hidden = (hideRules ?? []).filter((key) => RULE_KEYS.includes(key));
        if (!registerGameMode({ ...definition, ...(hideRules ? { hideRules: hidden } : {}), id: `${extension.id}:${own}` })) console.error(`Extension ${extension.id}: the game mode ${own} was left out: its name is not well formed or is taken.`);
      }
      for (const anomaly of extension.anomalies ?? []) {
        const id = `${extension.id}:${anomaly.id}` as ExtraAnomaly;
        if (registerAnomaly({ id, mechanic: anomaly.mechanic })) {
          registerAnomalyLook(id, {
            color: anomaly.color,
            symbol: anomaly.symbol,
            name: { ...anomaly.name, de: anomaly.name.de ?? anomaly.name.en },
            hint: { ...anomaly.hint, de: anomaly.hint.de ?? anomaly.hint.en },
          });
          if (anomaly.effects) this.fx?.addAnomaly(extension.id, anomaly.id, anomaly.effects);
          if (anomaly.help) registerKindHelp('anomaly', id, { help: anomaly.help, preview: anomaly.preview });
        } else console.error(`Extension ${extension.id}: the anomaly ${anomaly.id} was left out: its name is not well formed or is taken.`);
      }
      for (const bonus of extension.bonuses ?? []) {
        if (!registerBonus({ ...bonus, id: `${extension.id}:${bonus.id}` as ExtraBonus })) console.error(`Extension ${extension.id}: the bonus ${bonus.id} was left out: it is not well formed, its name is taken or the build has too many.`);
      }
      for (const powerUp of extension.powerUps ?? []) {
        const id = `${extension.id}:${powerUp.id}` as ExtraPowerUp;
        if (registerPowerUp({ id, weight: powerUp.weight, cpuIgnores: powerUp.cpuIgnores, cpu: powerUp.cpu, mechanic: powerUp.mechanic })) {
          registerPowerUpLook(id, { color: powerUp.color, symbol: powerUp.symbol, name: { ...powerUp.name, de: powerUp.name.de ?? powerUp.name.en } });
          if (powerUp.effects) this.fx?.addPowerUp(extension.id, powerUp.id, powerUp.effects);
          if (powerUp.help) registerKindHelp('powerUp', id, { help: powerUp.help, preview: powerUp.preview });
        } else console.error(`Extension ${extension.id}: the power-up ${powerUp.id} was left out: its name is not well formed or is taken, or its weight is not a number above zero.`);
      }
      for (const level of extension.cpuLevels ?? []) {
        if (!registerCpuLevel({ ...level, id: `${extension.id}:${level.id}` as ExtraCpuLevel })) console.error(`Extension ${extension.id}: the CPU level ${level.id} was left out: its name is not well formed or is taken, or its base is not easy, medium or hard.`);
      }
      for (const rule of extension.rules ?? []) {
        const { id: own, mechanic, acts, objects, group, ...definition } = rule;
        const id = `${extension.id}:${own}`;
        if (!registerRule({ ...definition, id, group: group ?? 'twists' })) {
          console.error(`Extension ${extension.id}: the rule ${own} was left out: it is not well formed or its name is taken.`);
          continue;
        }
        if (mechanic || objects) {
          const active = acts ?? ((value: ExtraRuleValue) => (definition.kind === 'flag' ? value === true : definition.kind === 'set' ? (value as readonly string[]).length > 0 : !sameExtraValue(value, definition.default)));
          if (mechanic && !registerMechanic({ ...mechanic, id, applies: (shot) => { const value = extraValue(shot.rules.extraRules, id); return value !== undefined && active(value); } }, 'rule')) console.error(`Extension ${extension.id}: the mechanic of the rule ${own} was left out: its name is taken.`);
          if (objects) registerRuleObjects(id, objects, active);
        }
      }
      // Rules are registered only now, after the settings were read: what was saved for them is put back.
      if (extension.rules?.length && app.settings) restoreExtraRules(app.settings);
      for (const layer of extension.fieldLayers ?? []) {
        if (!registerFieldLayer({ ...layer, id: `${extension.id}:${layer.id}` })) console.error(`Extension ${extension.id}: the field layer ${layer.id} was left out: its name is not well formed or is taken.`);
      }
      registerExtensionObjects(extension);
      const { entries, problems } = resolveSettingsRows(extension);
      for (const problem of problems) console.error(`Extension ${extension.id}: a settings row was left out: ${problem}.`);
      this.rows.push(...entries);
      for (const [name, spec] of Object.entries(extension.sounds ?? {})) {
        const problems = registerSound(`${extension.id}:${name}`, spec);
        if (problems.length) console.error(`Extension ${extension.id}: the sound ${name} was left out. ${problems.join(' ')}`);
      }
      this.registerHelp(extension);
      try {
        extension.start?.(app);
      } catch (error) {
        report(extension, error);
      }
    }
  }

  /** The rows for the settings page, each in a group of the page, in the order the extensions were started. */
  settingsRows(): readonly SettingsRowEntry[] {
    return this.rows;
  }

  /** What the help screen shows of an extension: its pages (with the ids of its power-ups and anomalies qualified) and its mode with a Play button. */
  private registerHelp(extension: Extension): void {
    const { helpPages = [], mode } = extension;
    if (!helpPages.length && !mode && !extension.powerUps?.length && !extension.anomalies?.length) return;
    const qualify = (own: string | undefined): string | undefined => (own === undefined ? undefined : `${extension.id}:${own}`);
    registerHelpSection({
      id: extension.id,
      title: extension.title,
      description: extension.description,
      pages: helpPages.map((page) => ({
        id: page.id,
        title: page.title,
        body: page.body.map((block): ResolvedBlock => (block.kind === 'preview' ? { ...block, powerUp: qualify(block.powerUp), anomaly: qualify(block.anomaly) } : block)),
      })),
      mode: mode ? { hint: mode.hint, play: () => this.playMode(extension.title, mode) } : undefined,
    });
  }

  private playMode(title: LocalText, mode: NonNullable<Extension['mode']>): void {
    // A mode card has no setup page of its own: a new game is the same mode again, from the player's settings. The pause page names the match by the card.
    this.options.app.startMatch(
      (settings) => {
        const match = mode.create(settings, this.options.app);
        this.modes.set(match, mode);
        return match;
      },
      { newGame: () => this.playMode(title, mode), title },
    );
  }

  /** The entries for the title screen, in the order of the extensions: a page into the rail, a mode among the mode cards. */
  entries(): LauncherEntry[] {
    const { app } = this.options;
    const extensions = this.on;
    const lang = this.lang;
    const entries: LauncherEntry[] = [];
    for (const extension of extensions) {
      const { page, mode } = extension;
      const label = localized(extension.title, lang);
      if (page) {
        const { group, icon, small } = this.railTextsOf(extension, 'page', page);
        entries.push({
          id: extension.id,
          slot: 'navigation',
          order: page.order ?? EXTENSION_ORDER.navigation,
          rail: 'page',
          ...(small ? { small } : {}),
          ...(group ? { group: localized(group, lang) } : {}),
          ...(icon ? { icon: () => this.iconOf(extension, 'page', icon) } : {}),
          item: () => ({
            kind: 'action', section: 'navigation', className: 'launcher__extension-nav', label,
            ...(page.hidden ? { hidden: () => this.pageHidden(extension, page.hidden!) } : {}),
            run: () => app.menu.push(() => page.open(app)),
          }),
        });
      }
      const section = this.sectionOf(extension);
      if (section) {
        const id = `ext:${extension.id}` as const;
        const title = localized(section.title, lang);
        const hidden = section.hidden ? () => this.guardedHidden(extension, `${extension.id}:section`, section.hidden!) : undefined;
        const { group, description, badge, icon, small } = this.railTextsOf(extension, 'section', section);
        const groupText = group ? localized(group, lang) : undefined;
        entries.push({
          id,
          slot: 'navigation',
          order: section.order ?? EXTENSION_ORDER.section,
          rail: 'section',
          ...(small ? { small } : {}),
          ...(groupText ? { group: groupText } : {}),
          ...(icon ? { icon: () => this.iconOf(extension, 'section', icon) } : {}),
          item: (context) => {
            // Read each time the rail is built, so it may follow state.
            const word = badge ? this.badgeOf(extension, badge, lang) : null;
            return {
              kind: 'action', section: 'navigation', label: title,
              ...(word ? { badge: word } : {}),
              // Read again on every refresh of the menu, so a badge that counts something follows what it counts.
              ...(badge ? { liveBadge: () => this.badgeOf(extension, badge, lang) ?? '' } : {}),
              ...(hidden ? { hidden } : {}),
              selected: () => context.section() === id,
              run: () => context.choose(id),
            };
          },
          panel: {
            title, places: this.sectionPlaces(extension, section, lang), ...(hidden ? { hidden } : {}),
            ...(typeof section.panel === 'function' ? { body: () => this.sectionBody(extension, section.panel!) } : {}),
            ...(groupText ? { group: groupText } : {}),
            ...(description ? { description: localized(description, lang) } : {}),
          },
        });
      }
      for (const own of extension.gameModes ?? []) {
        const id = `${extension.id}:${own.id}` as const;
        const info = gameModeInfo(id);
        // A mode for rooms has no card on the Local overview.
        if (!info || info.online === 'only') continue;
        entries.push({
          id,
          slot: 'modes',
          order: EXTENSION_ORDER.modes,
          item: ({ section }) => ({
            kind: 'action', section: 'modes', label: modeName(id), hint: localized(own.hint, this.lang),
            icon: () => modeArt(modeArtName(id)),
            hidden: () => section() !== 'local',
            run: () => app.menu.push(prepareModeScreen(app, id)),
          }),
        });
      }
      if (mode) {
        entries.push({
          id: page ? `${extension.id}-mode` : extension.id,
          slot: 'modes',
          order: EXTENSION_ORDER.modes,
          item: ({ section }) => ({
            kind: 'action', section: 'modes', label, hint: localized(mode.hint, lang),
            icon: () => modeArt('extension'),
            hidden: () => section() !== 'local',
            run: () => this.playMode(extension.title, mode),
          }),
        });
      }
    }
    return entries;
  }

  /** The `group`, `description` and `badge` of a section or page as far as they are well formed; what is not is left out and named once on the console. */
  private railTextsOf(extension: Extension, owner: 'section' | 'page', value: object): ReturnType<typeof railTexts> {
    const texts = railTexts(owner, value);
    const key = `${extension.id}:${owner}-texts`;
    if (texts.problems.length && !this.failedSections.has(key)) {
      this.failedSections.add(key);
      console.error(`Extension ${extension.id}: ${texts.problems.join('; ')}.`);
    }
    return texts;
  }

  /** The word of a section's badge now; a `badge` that throws or returns anything but a text in both languages shows none (a throw is named once). */
  private badgeOf(extension: Extension, badge: () => unknown, lang: string): string | null {
    try {
      const text = badgeText(badge());
      return text ? localized(text, lang) : null;
    } catch (error) {
      const key = `${extension.id}:section-badge`;
      if (!this.failedSections.has(key)) {
        this.failedSections.add(key);
        report(extension, error);
      }
      return null;
    }
  }

  /** The picture of a section's or page's group now; an `icon` that throws or returns anything but an element shows none (a throw is named once). */
  private iconOf(extension: Extension, owner: 'section' | 'page', icon: () => unknown): Node | null {
    try {
      return elementOf(icon());
    } catch (error) {
      const key = `${extension.id}:${owner}-icon`;
      if (!this.failedSections.has(key)) {
        this.failedSections.add(key);
        report(extension, error);
      }
      return null;
    }
  }

  /** Asks an extension's page whether its entry is out of the rail now; a hook that throws is named once and the entry stays. */
  private pageHidden(extension: Extension, hidden: () => boolean): boolean {
    return this.guardedHidden(extension, extension.id, hidden);
  }

  private guardedHidden(extension: Extension, key: string, hidden: () => boolean): boolean {
    try {
      return hidden();
    } catch (error) {
      if (!this.failedHidden.has(key)) {
        this.failedHidden.add(key);
        report(extension, error);
      }
      return false;
    }
  }

  /** The section of an extension if it is well formed; one that is not is named once on the console and left out, the extension stays. */
  private sectionOf(extension: Extension): NonNullable<Extension['section']> | null {
    if (!extension.section) return null;
    const problems = sectionProblems(extension);
    if (!problems.length) return extension.section;
    const key = `${extension.id}:section-problems`;
    if (!this.failedSections.has(key)) {
      this.failedSections.add(key);
      console.error(`Extension ${extension.id}: the section was left out. ${problems.join('; ')}.`);
    }
    return null;
  }

  /** The places of an extension's section: those it names, or one without a title or id when it has only `items`. */
  private sectionPlaces(extension: Extension, section: NonNullable<Extension['section']>, lang: string): PanelPlace[] {
    this.noteStripProblems(extension, section);
    // A panel stands where the cards would: the one place has none, and the panel's own rows are added by the title screen.
    if (section.panel) return [{ id: '', title: '', items: () => [] }];
    if (section.places) {
      return section.places.map((place) => ({
        id: place.id,
        title: localized(place.title, lang),
        ...(place.blocks
          ? { items: () => [], blocks: this.sectionBlocks(extension, `${extension.id}:${place.id}`, `its place "${place.id}"`, place.blocks, lang) }
          : {
            items: () => this.sectionItems(extension, `${extension.id}:${place.id}`, `its place "${place.id}"`, 'items', place.items!),
            ...(typeof place.strips === 'function' ? { strips: () => this.sectionItems(extension, `${extension.id}:${place.id}:strips`, `its place "${place.id}"`, 'strips', place.strips!) } : {}),
          }),
      }));
    }
    if (section.blocks) return [{ id: '', title: '', items: () => [], blocks: this.sectionBlocks(extension, extension.id, 'its section', section.blocks, lang) }];
    return [{
      id: '', title: '',
      items: () => this.sectionItems(extension, extension.id, 'its section', 'items', section.items!),
      ...(typeof section.strips === 'function' ? { strips: () => this.sectionItems(extension, `${extension.id}:strips`, 'its section', 'strips', section.strips!) } : {}),
    }];
  }

  /** The panel of a section as the title screen draws it; one that throws or returns something that cannot be drawn is named once and leaves an empty area. */
  private sectionBody(extension: Extension, panel: (app: App) => ExtensionPanel): PanelBody {
    const empty = (): PanelBody => ({ el: document.createElement('div'), items: [] });
    try {
      const built: unknown = panel(this.options.app);
      const problem = panelProblem(built);
      if (problem) throw new TypeError(problem);
      const { el, items, update, dispose } = built as ExtensionPanel;
      // A hook of the panel that throws is named once and does not stop the title screen.
      const safe = (name: 'update' | 'dispose', hook?: () => void): (() => void) | undefined => hook && (() => {
        try {
          hook.call(built);
        } catch (error) {
          const key = `${extension.id}:panel-${name}`;
          if (!this.failedSections.has(key)) {
            this.failedSections.add(key);
            report(extension, error);
          }
        }
      });
      return { el, items: items ?? [], ...(update ? { update: safe('update', update) } : {}), ...(dispose ? { dispose: safe('dispose', dispose) } : {}) };
    } catch (error) {
      const key = `${extension.id}:panel`;
      if (!this.failedSections.has(key)) {
        this.failedSections.add(key);
        console.error(`Extension ${extension.id}: the panel of its section could not be built, the area stays empty:`, error);
      }
      return empty();
    }
  }

  /** The blocks of a section or place: the heading in the language now, and the cards built like any other (a block that throws stays empty and is named once). */
  private sectionBlocks(extension: Extension, key: string, where: string, blocks: ExtensionBlock[], lang: string): PanelBlock[] {
    return blocks.map((block, index) => ({
      ...(block.title ? { title: localized(block.title, lang) } : {}),
      layout: block.layout ?? 'cards',
      items: () => this.sectionItems(extension, `${key}:block${index}`, `block ${index + 1} of ${where}`, 'items', block.items),
    }));
  }

  /** Names once on the console the `strips` of a section that were left out for not being well formed; the section and its cards stay. */
  private noteStripProblems(extension: Extension, section: NonNullable<Extension['section']>): void {
    const problems = stripProblems(section);
    const key = `${extension.id}:strip-problems`;
    if (problems.length && !this.failedSections.has(key)) {
      this.failedSections.add(key);
      console.error(`Extension ${extension.id}: ${problems.join('; ')}.`);
    }
  }

  /** The cards (or strips) of an extension's section or place; `items` that throws or returns no list leaves the area empty and is named once. */
  private sectionItems(extension: Extension, key: string, where: string, what: 'items' | 'strips', items: (app: App) => SectionRow[]): MenuItem[] {
    try {
      const rows: unknown = items(this.options.app);
      if (!Array.isArray(rows)) throw new TypeError(`section.${what} did not return a list`);
      return (rows as SectionRow[]).map((row) => this.liveRow(extension, row));
    } catch (error) {
      if (!this.failedSections.has(key)) {
        this.failedSections.add(key);
        console.error(`Extension ${extension.id}: the ${what === 'items' ? 'cards' : 'strips'} of ${where} could not be built, the area stays empty:`, error);
      }
      return [];
    }
  }

  /**
   * A row of a section as the menu takes it: a `label` or `badge` that is a function is read now, and again on every refresh of the menu
   * (`liveLabel`, `liveBadge`), where a function that throws keeps the text it gave last and is named once. A tone that is not one of the three is left out.
   */
  private liveRow(extension: Extension, row: SectionRow): MenuItem {
    if (typeof row !== 'object' || row === null || row.kind !== 'action') return row as MenuItem;
    const { label, badge, badgeTone } = row;
    const reader = (what: string, read: () => unknown, first: string): (() => string) => {
      let last = first;
      return () => {
        try {
          const value = read();
          if (typeof value === 'string') last = value;
          else throw new TypeError(`the ${what} of a card did not return a text`);
        } catch (error) {
          const key = `${extension.id}:card-${what}`;
          if (!this.failedSections.has(key)) {
            this.failedSections.add(key);
            report(extension, error);
          }
        }
        return last;
      };
    };
    const liveLabel = typeof label === 'function' ? reader('label', label, '') : null;
    const liveBadge = typeof badge === 'function' ? reader('badge', badge, '') : null;
    const { label: _label, badge: _badge, badgeTone: _tone, ...rest } = row;
    return {
      ...rest,
      label: liveLabel ? liveLabel() : (label as string),
      ...(liveLabel ? { liveLabel } : {}),
      ...(liveBadge ? { badge: liveBadge(), liveBadge } : typeof badge === 'string' ? { badge } : {}),
      ...(badgeTone === 'accent' || badgeTone === 'online' || badgeTone === 'muted' ? { badgeTone } : {}),
    };
  }

  /** The parts of the header of the title screen the extensions give, in the order of the extensions (the title screen orders them by their `order`). */
  headerParts(): HeaderPart[] {
    const parts: HeaderPart[] = [];
    for (const extension of this.on) {
      if (!extension.header) continue;
      const problems = headerProblems(extension);
      if (problems.length) {
        const key = `${extension.id}:header-problems`;
        if (!this.failedSections.has(key)) {
          this.failedSections.add(key);
          console.error(`Extension ${extension.id}: the header part was left out. ${problems.join('; ')}.`);
        }
        continue;
      }
      const { part, order } = extension.header;
      parts.push({ id: extension.id, order: order ?? HEADER_ORDER, build: () => this.headerBody(extension, part) });
    }
    return parts;
  }

  /** One part of the header, built; one that throws, or returns no element, leaves the header without it (named once). The hooks of what is built are guarded like those of a panel. */
  private headerBody(extension: Extension, part: NonNullable<Extension['header']>['part']): HeaderBody | null {
    const key = `${extension.id}:header-part`;
    const fail = (error: unknown): null => {
      if (!this.failedSections.has(key)) {
        this.failedSections.add(key);
        report(extension, error);
      }
      return null;
    };
    try {
      const built: unknown = part(this.options.app);
      const { el, items, update, dispose, phone } = (typeof built === 'object' && built !== null ? built : {}) as { el?: unknown; items?: unknown; update?: unknown; dispose?: unknown; phone?: unknown };
      if (!elementOf(el)) return fail(new TypeError('header.part did not return { el } with an element'));
      const hook = (fn: unknown) => (typeof fn === 'function' ? () => { try { (fn as () => void).call(built); } catch (error) { fail(error); } } : undefined);
      const run = hook(update);
      const stop = hook(dispose);
      // A value that is neither stands on its own line, as when it is left out (named once).
      if (phone !== undefined && phone !== 'line' && phone !== 'icons') {
        const phoneKey = `${extension.id}:header-phone`;
        if (!this.failedSections.has(phoneKey)) {
          this.failedSections.add(phoneKey);
          console.error(`Extension ${extension.id}: header part phone must be 'line' or 'icons'; it stands on a line of its own.`);
        }
      }
      return { el: el as HTMLElement, phone: phone === 'icons' ? 'icons' : 'line', items: Array.isArray(items) ? (items as MenuItem[]) : [], ...(run ? { update: run } : {}), ...(stop ? { dispose: stop } : {}) };
    } catch (error) {
      return fail(error);
    }
  }

  /** The screen an extension's mode ends its game with, or null when the match is not one of an extension's or the mode has none. */
  endScreen(app: App, match: Match): Screen | null {
    return this.modes.get(match)?.end?.(app, match) ?? null;
  }

  /**
   * An event of a match on the screen, for the effect handlers of the extensions. True when one asked to leave out the game's own effect
   * and sound for it. Costs a check and nothing more while no extension has a handler.
   */
  effectEvent(match: Match, event: GameEvent, audible: boolean): boolean {
    return this.fx?.event(match, event, audible) ?? false;
  }

  /** Once a frame, after the match moved on: the effect handlers hear what the flight in the air did. */
  effectFrame(match: Match, audible: boolean): void {
    this.fx?.frame(match, audible);
  }

  /** The round's alarm went off: the anomalies of extensions that chose it get their `alert`. */
  effectAlert(match: Match, audible: boolean): void {
    this.fx?.alert(match, audible);
  }

  /** Hands a match that was just started to the observers; what they set up is taken down with the match. */
  attach(match: Match): void {
    // A match starts after a gesture, so the audio is unlocked: the recordings the extensions bring can load now.
    prepareSounds();
    const observers = this.on.filter((extension) => extension.observe);
    if (!observers.length) return;
    const makeLayer = this.options.layer ?? pageLayer;
    const teardown: (() => void)[] = [];
    for (const extension of observers) {
      const overlay = makeLayer(extension.id);
      teardown.push(() => overlay.remove());
      const view: MatchView = {
        mode: match.mode,
        players: () => infoOf(match),
        on: (listener) => match.onShown((event) => {
          try {
            listener(event);
          } catch (error) {
            report(extension, error);
          }
        }),
      };
      try {
        const done = extension.observe?.({
          match: view,
          overlay,
          fieldPoint: (x, y) => {
            const placement = this.options.field?.();
            return placement ? fieldToScreen(placement, x, y) : null;
          },
          fieldScale: () => this.options.field?.()?.scale ?? null,
          raw: match,
          matchOf: <T extends Match>(type: abstract new (...args: never[]) => T): T | undefined => (match instanceof type ? match : undefined),
        });
        if (typeof done === 'function') {
          teardown.push(() => {
            try {
              done();
            } catch (error) {
              report(extension, error);
            }
          });
        }
      } catch (error) {
        report(extension, error);
      }
    }
    match.onDispose(() => {
      for (const undo of teardown.reverse()) undo();
    });
  }
}
