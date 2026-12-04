import { pick, type LocalizedText } from '../../platform/i18n';

/**
 * What an extension tells the help pages about what it adds: a text for each power-up and anomaly (with a scene that shows it), pages of
 * its own, and its mode. The extensions' host puts it here when the game starts; the help screen (`tutorial.ts`) reads it. With no
 * extension this is empty and the help is as the game made it.
 */

/** A text in both languages the game speaks. */
export type HelpText = LocalizedText;

/** The limits of what an extension may put on a help page, checked when the game starts (`helpProblems`). */
export const HELP_LIMITS = {
  /** The explanation of one power-up or anomaly, per language. */
  kindText: 420,
  /** One paragraph of a help page. */
  paragraph: 600,
  /** One item of a list. */
  item: 160,
  items: 8,
  blocks: 12,
  pages: 6,
  title: 48,
  caption: 120,
} as const;

/** Where a shot of a preview scene starts: in field units (1280 × 800). */
export interface ScenePoint {
  x: number;
  y: number;
}

/** What a shot of a preview scene is told: who fires it, where to, and whether it flies with or without what the scene shows. */
export interface SceneShot {
  /** The ship that fires it, by its place in `ships(...)` (the first by default). */
  from?: number;
  /** Degrees: 0 aims to the right, positive up. */
  angle: number;
  /** 0 to 100, as in the game. */
  power: number;
  /** A shot flown without the power-up or the anomaly, drawn dashed and grey, to compare with. */
  plain?: boolean;
  /** Seconds into the scene when it leaves; a shot with the effect leaves a third of a second after the plain one by default. */
  at?: number;
}

/**
 * The small API an extension scripts a preview scene with: a field, ships, planets, shots. The scene flies each shot in the game's own
 * physics (the shots that are not `plain` with the power-up carried or the anomaly on), so what the page shows is what a match does.
 * Nothing is drawn by hand; limits (four ships, six planets, six shots, everything inside the field) keep a scene a miniature.
 */
export interface PreviewScene {
  readonly width: number;
  readonly height: number;
  /** Puts the ships (two to four) where you say; seats 0, 1, 2, 3 in the colours of the seats. */
  ships(...at: ScenePoint[]): void;
  planet(x: number, y: number, radius: number, style?: 'rocky' | 'gas' | 'ice'): void;
  shot(shot: SceneShot): void;
}

/** Sets a preview scene up. Called when the page is shown; one that throws is named on the console, and the generic scene shows instead. */
export type PreviewHook = (scene: PreviewScene) => void;

/** One block of a help page of an extension. */
export type HelpBlock =
  | { kind: 'paragraph'; text: HelpText }
  | { kind: 'list'; items: HelpText[] }
  /** A picture the extension brings (a path of its own bundle or a `data:image/` address, never one from the web), with its description. */
  | { kind: 'image'; url: string; alt: HelpText }
  /**
   * A scene beside the text, at most one to a page: a power-up or an anomaly of the extension (its own `id`, shown as its page shows it),
   * or a `scene` of your own on the plain field.
   */
  | { kind: 'preview'; powerUp?: string; anomaly?: string; scene?: PreviewHook; caption?: HelpText };

/** A page of the help an extension brings: it is a chapter of the help screen of its own. */
export interface HelpPage {
  /** Lower case, digits and hyphens; unique within the extension. */
  id: string;
  title: HelpText;
  body: HelpBlock[];
}

/** What the help screen knows about one power-up or anomaly of an extension. */
export interface KindHelp {
  help: HelpText;
  preview?: PreviewHook;
}

/** A preview block with the ids already qualified by the extension's id (`mine:ghost`). */
export type ResolvedBlock = Exclude<HelpBlock, { kind: 'preview' }> | { kind: 'preview'; powerUp?: string; anomaly?: string; scene?: PreviewHook; caption?: HelpText };

/** What one extension has on the help screen: its pages, and its mode with a way to play it. */
export interface HelpSection {
  /** The extension's id. */
  id: string;
  title: HelpText;
  description: HelpText;
  pages: readonly { id: string; title: HelpText; body: readonly ResolvedBlock[] }[];
  /** The extension's mode, if it has one: what the card says and how the help's Play button starts it. */
  mode?: { hint: HelpText; play(): void };
}

const kinds = { powerUp: new Map<string, KindHelp>(), anomaly: new Map<string, KindHelp>() };
const sections = new Map<string, HelpSection>();

export function registerKindHelp(type: 'powerUp' | 'anomaly', id: string, help: KindHelp): void {
  kinds[type].set(id, help);
}

/** The explanation and scene of a power-up or anomaly of an extension, or undefined for the game's own. */
export const kindHelp = (type: 'powerUp' | 'anomaly', id: string): KindHelp | undefined => kinds[type].get(id);

export function registerHelpSection(section: HelpSection): void {
  sections.set(section.id, section);
}

/** The extensions that have something on the help screen: pages or a mode, in the order they were added. */
export const helpSections = (): HelpSection[] => [...sections.values()].filter((section) => section.pages.length || section.mode);

export const helpSection = (id: string): HelpSection | undefined => sections.get(id);

/** Whether any extension added help of any kind: false in the game as it ships. */
export const hasExtensionHelp = (): boolean => helpSections().length > 0;

/** Takes everything away again (a test's). */
export function resetExtensionHelp(): void {
  kinds.powerUp.clear();
  kinds.anomaly.clear();
  sections.clear();
}

/** A text in the language the game is in (English where one is missing). */
export const helpText = (text: HelpText): string => pick(text);

const bothLanguages = (text: HelpText | undefined): text is HelpText => typeof text?.de === 'string' && typeof text?.en === 'string' && !!text.de.trim() && !!text.en.trim();

/** Help text is plain: no tags, no code ticks, no emphasis or links. */
const MARKUP = /<\/?[a-z][^>]*>|`|\*\*|__|\]\(/i;

function textProblems(owner: string, text: HelpText | undefined, max: number): string[] {
  if (!bothLanguages(text)) return [`${owner} needs both languages`];
  const problems: string[] = [];
  for (const lang of ['de', 'en'] as const) {
    if (text[lang].length > max) problems.push(`${owner} is longer than ${max} characters in ${lang}`);
    if (MARKUP.test(text[lang])) problems.push(`${owner} is plain text: no markup (${lang})`);
  }
  return problems;
}

/** An image address an extension may bring: a path of its own bundle or an embedded picture, never an address on the web. */
export function imageAllowed(url: unknown): boolean {
  if (typeof url !== 'string' || !url || url.length > 200_000) return false;
  if (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml)[;,]/i.test(url)) return true;
  return !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

/** What is wrong with the help of a power-up or anomaly (`owner` names it), as a sentence each. */
export function kindHelpProblems(owner: string, help: HelpText | undefined, preview: unknown): string[] {
  const problems = help === undefined ? [] : textProblems(`${owner} help`, help, HELP_LIMITS.kindText);
  if (preview !== undefined && typeof preview !== 'function') problems.push(`${owner} preview is not a function`);
  return problems;
}

/** What is wrong with the help pages of an extension, as a sentence each; empty when they are fine. */
export function helpPageProblems(pages: readonly HelpPage[] | undefined, own: { powerUps: readonly string[]; anomalies: readonly string[] }): string[] {
  if (pages === undefined) return [];
  if (!Array.isArray(pages)) return ['helpPages is not a list'];
  const problems: string[] = [];
  if (pages.length > HELP_LIMITS.pages) problems.push(`helpPages has more than ${HELP_LIMITS.pages} pages`);
  const seen = new Set<string>();
  for (const page of pages) {
    const where = `help page ${page?.id}`;
    if (!/^[a-z][a-z0-9-]*$/.test(page?.id ?? '')) problems.push(`${where}: the id is not lower case letters, digits and hyphens`);
    if (seen.has(page?.id)) problems.push(`${where}: the id is taken by another page`);
    seen.add(page?.id);
    problems.push(...textProblems(`${where} title`, page?.title, HELP_LIMITS.title));
    const body = page?.body;
    if (!Array.isArray(body) || !body.length) { problems.push(`${where} needs a body`); continue; }
    if (body.length > HELP_LIMITS.blocks) problems.push(`${where} has more than ${HELP_LIMITS.blocks} blocks`);
    if (body.filter((block) => block?.kind === 'preview').length > 1) problems.push(`${where} has more than one preview`);
    for (const block of body) {
      switch (block?.kind) {
        case 'paragraph':
          problems.push(...textProblems(`${where} paragraph`, block.text, HELP_LIMITS.paragraph));
          break;
        case 'list':
          if (!Array.isArray(block.items) || !block.items.length || block.items.length > HELP_LIMITS.items) problems.push(`${where}: a list has one to ${HELP_LIMITS.items} items`);
          else for (const item of block.items) problems.push(...textProblems(`${where} list item`, item, HELP_LIMITS.item));
          break;
        case 'image':
          if (!imageAllowed(block.url)) problems.push(`${where}: an image is a path of the extension's own bundle or a data: address, not an address on the web`);
          problems.push(...textProblems(`${where} image description`, block.alt, HELP_LIMITS.caption));
          break;
        case 'preview':
          if (block.powerUp !== undefined && !own.powerUps.includes(block.powerUp)) problems.push(`${where}: the preview names the power-up "${block.powerUp}", which this extension does not have`);
          if (block.anomaly !== undefined && !own.anomalies.includes(block.anomaly)) problems.push(`${where}: the preview names the anomaly "${block.anomaly}", which this extension does not have`);
          if (block.powerUp !== undefined && block.anomaly !== undefined) problems.push(`${where}: a preview shows a power-up or an anomaly, not both`);
          if (block.scene !== undefined && typeof block.scene !== 'function') problems.push(`${where}: the preview's scene is not a function`);
          if (block.caption !== undefined) problems.push(...textProblems(`${where} preview caption`, block.caption, HELP_LIMITS.caption));
          break;
        default:
          problems.push(`${where}: a block is a paragraph, a list, an image or a preview`);
      }
    }
  }
  return problems;
}
