import type { MenuItem } from '../menu/menu';
import { entryAttrs, type LauncherEntry, type LauncherPanel, type LauncherSection, type PanelBlock, type PanelBody, type PanelPlace } from './launcher-entries';

/** A section of an extension on the title screen: the rail entry that chooses it, and what it shows. */
export interface SectionPanel {
  id: LauncherSection;
  panel: LauncherPanel;
  /** The part of its own the section shows in place of cards, built for this build of the title screen; its rows stand in the one place the section has. */
  body?: PanelBody;
}

/** The sections among the entries of the rail, in the order they stand there. */
export const sectionPanels = (rail: readonly LauncherEntry[]): SectionPanel[] =>
  rail.flatMap((entry): SectionPanel[] => {
    const { panel } = entry;
    if (!panel) return [];
    const body = panel.body?.();
    // The rows of a panel stand in the section's one place, where the cards of another section stand.
    return [{ id: entry.id as LauncherSection, panel: body ? { ...panel, places: [{ id: '', title: '', items: () => body.items }] } : panel, ...(body ? { body } : {}) }];
  });

/** The halves and sections that stand in the rail now, in the order they stand there: what the title screen can be opened on. */
export const openableSections = (rail: readonly LauncherEntry[]): LauncherSection[] =>
  rail.filter((entry) => entry.id === 'local' || entry.id === 'online' || (entry.panel && !entry.panel.hidden?.())).map((entry) => entry.id as LauncherSection);

/**
 * The section the title screen falls back to (when it opens on one that is gone, and for Escape on the cards): "Local" while it stands in
 * the rail, else the first half or section that does, else "Local" all the same.
 */
export function homeSection(rail: readonly LauncherEntry[]): LauncherSection {
  const open = openableSections(rail);
  return open.includes('local') ? 'local' : open[0] ?? 'local';
}

/** The section to open the title screen on: the one the player left it on, unless it is gone or its entry is out of the rail. */
export function sectionToOpen(remembered: LauncherSection, rail: readonly LauncherEntry[]): LauncherSection {
  return openableSections(rail).includes(remembered) ? remembered : homeSection(rail);
}

/** Where a section stands in the rail, which decides the side its content enters from. A half the build left out stands where the game puts it. */
export function railPlace(rail: readonly LauncherEntry[], section: LauncherSection): number {
  return rail.find((entry) => entry.id === section)?.order ?? (section === 'online' ? 20 : 10);
}

/** The `[data-section]` that holds the cards of a place of a section; a section of one place (id `''`) is named by the section alone. */
export const placeArea = (section: LauncherSection, place: string): string => (place ? `${section}/${place}` : section);

/**
 * The `[data-section]` that holds the strips of a place: a row of its own under the cards. It starts with `strips:`, which no area of cards does
 * (those start with `local`, `online` or `ext:`), so a place with any id cannot take another's.
 */
export const stripArea = (section: LauncherSection, place: string): string => `strips:${placeArea(section, place)}`;

/**
 * The `[data-section]` that holds the cards of a block of a place: the first block has the area of the place (it is where the focus goes when the
 * place opens), the others add `#` and their number, which no id of a place has.
 */
export const blockArea = (section: LauncherSection, place: string, index: number): string => (index ? `${placeArea(section, place)}#${index}` : placeArea(section, place));

/** The `[data-section]` that holds the first cards of a section: where the focus goes when it is chosen. */
export const firstCards = (section: LauncherSection, place = ''): string => (section === 'local' ? 'modes' : placeArea(section, place));

/** The place to show: the one the player left, unless the section has no such place now, else the first. */
export const placeToOpen = (remembered: string | undefined, places: readonly PanelPlace[]): string =>
  places.find((place) => place.id === remembered)?.id ?? places[0]?.id ?? '';

/** The place a step from `current` lands on; past the last one it goes round to the first. */
export function placeAfter(places: readonly PanelPlace[], current: string, direction: 'next' | 'previous'): string {
  const index = Math.max(0, places.findIndex((place) => place.id === current));
  return places[(index + (direction === 'next' ? 1 : -1) + places.length) % places.length]?.id ?? current;
}

/**
 * Which way a key steps along the places of a section, if it does: Q and E anywhere on the title screen, the left and right arrow while the
 * focus is on the switch (they are the pager's keys of the online lobby). Not while a field takes the text, and not with a modifier.
 */
export function placeStep(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, target: { inField: boolean; onSwitch: boolean }): 'next' | 'previous' | null {
  if (event.altKey || event.ctrlKey || event.metaKey || target.inField) return null;
  const key = event.key.toLowerCase();
  if (key === 'e' || (key === 'arrowright' && target.onSwitch)) return 'next';
  if (key === 'q' || (key === 'arrowleft' && target.onSwitch)) return 'previous';
  return null;
}

/** The place the player has left each section on, if any. */
export type PlaceOf = (section: LauncherSection) => string | undefined;

/** The names a stylesheet can go by on a card of a section of an extension: the extension and the kind `section`. */
const cardAttrs = (id: LauncherSection, item: MenuItem): Record<string, string> | undefined =>
  item.kind === 'action' ? { ...entryAttrs(id, 'section'), ...item.attrs } : undefined;

/**
 * The cards of every section of an extension, each put into its own area (`section` is set here) and shown only while its section, and its
 * place, is open; a `hidden` of the card itself still applies.
 */
export const sectionCards = (panels: readonly SectionPanel[], open: () => LauncherSection, placeOf: PlaceOf = () => undefined): MenuItem[] =>
  panels.flatMap(({ id, panel }) =>
    panel.places.flatMap((place) =>
      place.items().map((item): MenuItem => ({
        ...item,
        ...(item.kind === 'action' ? { attrs: cardAttrs(id, item) } : {}),
        section: placeArea(id, place.id),
        hidden: () => open() !== id || placeToOpen(placeOf(id), panel.places) !== place.id || (item.hidden?.() ?? false),
      }))));

/** The cards of the blocks of every place that has blocks, each block in the area of its own, shown only while its place is open. */
export const sectionBlocks = (panels: readonly SectionPanel[], open: () => LauncherSection, placeOf: PlaceOf = () => undefined): MenuItem[] =>
  panels.flatMap(({ id, panel }) =>
    panel.places.flatMap((place) =>
      (place.blocks ?? []).flatMap((block: PanelBlock, index) =>
        block.items().map((item): MenuItem => ({
          ...item,
          ...(item.kind === 'action' ? { attrs: cardAttrs(id, item) } : {}),
          section: blockArea(id, place.id, index),
          hidden: () => open() !== id || placeToOpen(placeOf(id), panel.places) !== place.id || (item.hidden?.() ?? false),
        })))));

/** The strips of every place of every section, each put into the area of its place (`section` is set here) and shown only while its place is open, as the cards are. */
export const sectionStrips = (panels: readonly SectionPanel[], open: () => LauncherSection, placeOf: PlaceOf = () => undefined): MenuItem[] =>
  panels.flatMap(({ id, panel }) =>
    panel.places.flatMap((place) =>
      (place.strips?.() ?? []).map((item): MenuItem => ({
        ...item,
        ...(item.kind === 'action' ? { attrs: cardAttrs(id, item) } : {}),
        section: stripArea(id, place.id),
        hidden: () => open() !== id || placeToOpen(placeOf(id), panel.places) !== place.id || (item.hidden?.() ?? false),
      }))));

/** The switch between the places of the sections that have more than one: a row of buttons in the head of the content area, shown while its section is open. */
export const placeSwitch = (panels: readonly SectionPanel[], open: () => LauncherSection, placeOf: PlaceOf, choose: (section: LauncherSection, place: string) => void): MenuItem[] =>
  panels.flatMap(({ id, panel }) =>
    panel.places.length < 2 ? [] : panel.places.map((place): MenuItem => ({
      kind: 'action', section: 'places', label: place.title,
      selected: () => open() === id && placeToOpen(placeOf(id), panel.places) === place.id,
      hidden: () => open() !== id,
      run: () => choose(id, place.id),
    })));

/**
 * The line over the heading of a section: its group, then the title of the open place (a section of one place has none), joined with
 * " / " as the setup pages' "Local / Solo" is. Empty when the section has neither.
 */
export const sectionPath = (panel: LauncherPanel, place: string): string =>
  [panel.group, panel.places.length > 1 ? panel.places.find((p) => p.id === place)?.title : undefined].filter(Boolean).join(' / ');
