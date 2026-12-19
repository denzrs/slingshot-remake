import { menuTicker } from '../stats/facts';
import type { App } from './app';

/**
 * Where the ticker of tips and facts stands on the title screen: in a line of its own under the wordmark's (`'header'`), in the wordmark's line
 * between the wordmark and the parts and icons (`'brand'`), over the foot (`'foot'`), or not at all (`'none'`).
 */
export type TickerPlace = 'header' | 'brand' | 'foot' | 'none';

const PLACES: readonly TickerPlace[] = ['header', 'brand', 'foot', 'none'];

let place: TickerPlace = 'header';

/**
 * A setting of a build that embeds the game, called before the title screen is built. `'header'` is the default. A value that is none of the
 * places leaves the setting as it was. `'brand'` has no room on a phone: the ticker stands in the `'header'` line there.
 */
export function setTickerPlace(next: TickerPlace): void {
  if (PLACES.includes(next)) place = next;
  else console.error(`setTickerPlace: "${String(next)}" is not a place; use ${PLACES.map((name) => `'${name}'`).join(', ')}.`);
}

export const tickerPlace = (): TickerPlace => place;

export function resetTickerPlace(): void {
  place = 'header';
}

/** A ticker for a page or a header part of an extension to place: the same banner as the title screen's, which stops its timers on `dispose`. */
export interface TitleTicker {
  el: HTMLElement;
  dispose(): void;
}

/**
 * Builds the ticker of the title screen for an extension to put where it likes: tips, or the relay's facts where there is a relay that keeps
 * statistics (and the player has them on), with its label, its arrows and its keyboard. `dispose` stops its timers; call it where the page or
 * the part is disposed.
 */
export function titleTicker(app: App): TitleTicker {
  const stop = new AbortController();
  return { el: menuTicker(app.settings.statsTicker, undefined, stop.signal), dispose: () => stop.abort() };
}
