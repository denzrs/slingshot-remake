import type { App } from './app';
import { openSettings } from './settings';
import { statsAvailable, statsScreen } from '../stats/stats';
import { tutorialScreen } from './tutorial';

/** Where statistics, help and settings stand on the title screen: at the foot of the rail, or as the icons beside the wordmark. */
export type UtilityPlace = 'rail' | 'header';

let place: UtilityPlace = 'rail';

/**
 * A setting of a build that embeds the game: with `'header'` statistics, help and settings are the icons beside the wordmark on every width
 * (as they are on a phone) and leave the rail. `'rail'` is the default. A value that is neither leaves the setting as it was.
 */
export function setUtilityPlace(next: UtilityPlace): void {
  if (next === 'rail' || next === 'header') place = next;
  else console.error(`setUtilityPlace: "${String(next)}" is not a place; use 'rail' or 'header'.`);
}

export const utilityPlace = (): UtilityPlace => place;

export function resetUtilityPlace(): void {
  place = 'rail';
}

/** The ids of the game's own entries that are utilities: they leave the rail when the utilities stand in the header. */
export const UTILITY_ENTRIES: readonly string[] = ['stats', 'help', 'settings'];

/** Opens the statistics page, as the entry of the rail does; a build without a relay has no statistics, and nothing opens. */
export function openStatistics(app: App): void {
  if (statsAvailable()) app.menu.push(() => statsScreen(app));
}

/** Opens the help (the tutorial page), as the entry of the rail does. */
export function openHelp(app: App): void {
  app.menu.push(tutorialScreen(app));
}

export { openSettings };
