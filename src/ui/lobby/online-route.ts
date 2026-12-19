import { loadLobbyPrefs } from '../../data/lobbyPrefs';
import { DEFAULT_SERVER, type MultiplayerSession } from '../../net/multiplayer';
import { readInvite, shouldAutoConnectInvite, withoutInvite } from '../../net/invite';
import type { Screen } from '../menu/menu';
import type { App } from '../screens/app';
import { showTitleSection } from '../screens/title';
import type { LobbyEntry } from './index';
import { joinOnlineRoom } from './online-actions';
import { onlineScreens, ownLobbyScreen, ownRoomScreen, reconnectQuietly, type OnlineScreenResult } from './online-screens';
import type { LobbyOptions } from './lock';

/** What the way into online play needs from the page that owns the menu and the session. */
type ScreenFactory = () => Screen;

export interface OnlineRouteDeps {
  app: App;
  menu: { open(screen: ScreenFactory): void; push(screen: ScreenFactory): void };
  session(): MultiplayerSession;
  /** What `openLobby` was last given (a lock, a filter), which every page of the visit keeps. */
  options(): LobbyOptions | undefined;
  /** The game's own lobby. */
  lobby(app: App, session: MultiplayerSession, entry: LobbyEntry | undefined, options: LobbyOptions | undefined): Screen;
  /** The title screen, which shows a section of an extension when the build's screens are `{ section }`. */
  title(): Screen;
  /** The page is the title screen now (the match is over, the menu shows it). */
  onTitle(): void;
}

export interface OnlineRoute {
  /**
   * Shows online play: the screens a build gave (`setOnlineScreens`) in place of the game's own, else the game's lobby. A room the player is in (a
   * tournament's excepted) has the room screen; anywhere else the lobby screen opens on the page asked for. `'push'` keeps the page below it for
   * Back, `'open'` replaces the menu's pages.
   */
  show(entry: LobbyEntry | undefined, how: 'open' | 'push'): void;
  /**
   * An invite link in the address, for a build with a lobby of its own: the lobby opens on the code page and the room is joined from here (the
   * game's lobby does this itself). The link leaves the address at once, with the password in it. A relay other than the player's own is not
   * joined unasked. True when there was an invite.
   */
  takeInvite(how: 'open' | 'push'): boolean;
  /** Opens the lobby for `openLobby`: the invite first for a build with a lobby of its own, then the screen. */
  open(entry: LobbyEntry | undefined, options: LobbyOptions | undefined): void;
}

export function createOnlineRoute(deps: OnlineRouteDeps): OnlineRoute {
  const present = (own: OnlineScreenResult, how: 'open' | 'push'): void => {
    if ('section' in own) {
      showTitleSection(`ext:${own.section}`);
      deps.onTitle();
      deps.menu.open(() => deps.title());
      return;
    }
    if (how === 'push') deps.menu.push(() => own);
    else deps.menu.open(() => own);
  };

  const show: OnlineRoute['show'] = (entry, how) => {
    const online = deps.session();
    const inRoom = !!online.room && !online.tournament;
    const own = inRoom ? ownRoomScreen(deps.app) : ownLobbyScreen(deps.app, entry ?? 'rooms', deps.options());
    if (!own) {
      const lobby = deps.lobby(deps.app, online, entry, deps.options());
      if (how === 'push') deps.menu.push(() => lobby);
      else deps.menu.open(() => lobby);
      return;
    }
    // The game's lobby connects by itself to the relay the player used; a lobby of the build's own gets the same.
    if (!inRoom) reconnectQuietly(online);
    present(own, how);
  };

  const takeInvite: OnlineRoute['takeInvite'] = (how) => {
    const invited = readInvite(location.search, location.hash);
    if (!invited) return false;
    history.replaceState(null, '', withoutInvite(location.href));
    show('code', how);
    if (!shouldAutoConnectInvite(invited, loadLobbyPrefs(DEFAULT_SERVER).server)) return true;
    void joinOnlineRoom(deps.app, { room: invited.roomId, ...(invited.password ? { password: invited.password } : {}) }).then((result) => {
      if (result.ok) show(undefined, 'open');
    });
    return true;
  };

  return {
    show,
    takeInvite,
    open(entry, options) {
      // A locked or filtered lobby belongs to the page that opened it, so Back comes back there.
      const how = entry || options?.mode || options?.filter ? 'push' : 'open';
      // A build with a lobby of its own takes the invite itself: the room is joined here, and the screen it shows is the room.
      if (!deps.session().room && onlineScreens().lobby && takeInvite(how)) return;
      show(entry, how);
    },
  };
}
