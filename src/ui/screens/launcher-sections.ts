import type { MenuItem } from '../menu/menu';
import type { LauncherEntry, LauncherPanel, LauncherSection } from './launcher-entries';

/** A section of an extension on the title screen: the rail entry that chooses it, and what it shows. */
export interface SectionPanel {
  id: LauncherSection;
  panel: LauncherPanel;
}

/** The sections among the entries of the rail, in the order they stand there. */
export const sectionPanels = (rail: readonly LauncherEntry[]): SectionPanel[] =>
  rail.flatMap((entry) => (entry.panel ? [{ id: entry.id as LauncherSection, panel: entry.panel }] : []));

/** The section to open the title screen on: the one the player left it on, unless it is gone or its entry is out of the rail. */
export function sectionToOpen(remembered: LauncherSection, panels: readonly SectionPanel[]): LauncherSection {
  if (remembered === 'local' || remembered === 'online') return remembered;
  const own = panels.find((p) => p.id === remembered);
  return own && !own.panel.hidden?.() ? remembered : 'local';
}

/** Where a section stands in the rail, which decides the side its content enters from. A half the build left out stands where the game puts it. */
export function railPlace(rail: readonly LauncherEntry[], section: LauncherSection): number {
  return rail.find((entry) => entry.id === section)?.order ?? (section === 'online' ? 20 : 10);
}

/** The `[data-section]` that holds the first cards of a section: where the focus goes when it is chosen. */
export const firstCards = (section: LauncherSection): string => (section === 'local' ? 'modes' : section);

/**
 * The cards of every section of an extension, each put into its own area (`section` is set here) and shown only while its section is
 * open; a `hidden` of the card itself still applies.
 */
export const sectionCards = (panels: readonly SectionPanel[], open: () => LauncherSection): MenuItem[] =>
  panels.flatMap(({ id, panel }) => panel.items().map((item): MenuItem => ({ ...item, section: id, hidden: () => open() !== id || (item.hidden?.() ?? false) })));
