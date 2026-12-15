import { pickQuickGame, prepareQuickGame } from '../presets/quick-game';
import type { MenuItem } from '../menu/menu';
import type { App } from './app';
import { launcherItems, type LauncherCardSlot, type LauncherContext } from './launcher-entries';

/** While a quick game waits for the favourites: across a rebuild of the page, so that a second press is not a second game. */
let waiting = false;

export const quickWaiting = (): boolean => waiting;

/** Picks a quick game and starts it, unless one is being picked already or the player has gone on to another page meanwhile. */
export function quickGame(app: App): void {
  if (waiting) return;
  waiting = true;
  app.menu.refresh();
  const page = app.menu.page;
  void pickQuickGame(app.settings)
    .then(({ mode, settings }) => {
      // Not when the player has gone on to another page meanwhile; this one built anew (a language switch) is still this one.
      if (app.menu.page === page) app.start(mode, settings);
    })
    .finally(() => {
      waiting = false;
      app.menu.refresh();
    });
}

/**
 * The game's own cards of one place on the title screen, built for a section of an extension to show: the same entries the title screen
 * builds, left out where the build's entry filter (`setEntryFilter`) leaves them out, and showing as long as the section that holds them is open.
 * `'modes'` and `'daily'` are the cards of "Local" (the game's modes; the quick game and the daily challenge), `'online'` and `'tournament'` those of "Online".
 * With `ids`, only the entries of that place whose id is listed (`'quick'`, `'daily'`, `'find'`, `'create'`, `'code'`, `'tournament'`, the mode
 * ids), in the order the place has them, not the order of `ids`; an id the place does not have is ignored, and so is one that a build's
 * entry filter leaves out.
 */
export function launcherCards(app: App, slot: LauncherCardSlot, ids?: readonly string[]): MenuItem[] {
  if (slot === 'daily') prepareQuickGame();
  // The cards hide themselves while their half is not the open one: this context keeps their own half open, and the section that shows them decides.
  const home = slot === 'modes' || slot === 'daily' ? 'local' : 'online';
  const context: LauncherContext = { app, section: () => home, choose: () => undefined, quickGame: () => quickGame(app), quickWaiting };
  return launcherItems(slot, context, [], ids);
}
