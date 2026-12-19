import type { Match, Mode } from '../../game';
import type { AnyGameMode } from '../../sim/modes';
import type { ShotOfDay, StatsReplay } from '../../net/net';
import type { Settings } from '../../data/settings';
import type { LocalizedText } from '../../platform/i18n';
import type { LobbyEntry, LobbyOptions } from '../lobby';
import type { Menu } from '../menu/menu';
import type { Pwa } from '../../platform/pwa';
import type { LauncherEntry } from './launcher-entries';
import type { HeaderPart } from './launcher-header';
import type { SettingsRowEntry } from './settings-rows';

/** What a page tells the game about a match it starts with `App.startMatch`. */
export interface StartMatchOptions {
  /** Runs when the player chooses "Neues Spiel" in the pause menu; left out, that choice is not offered. */
  newGame?: () => void;
  /**
   * What the pause page calls the match, in place of the name of the mode it is built on (a subclass of `ClassicMatch` would say "Klassisch").
   * A text in both languages or a plain string; read each time the page is built, so a language change is followed. Left out, the pause page
   * names the mode family as before.
   */
  title?: LocalizedText | string;
}

export interface App {
  menu: Menu;
  /** The entries the extensions in this build add to the title screen, beside the game's own (`LAUNCHER_ENTRIES`). */
  readonly extraEntries: readonly LauncherEntry[];
  /** The parts the extensions in this build add to the header of the title screen (`Extension.header`); a build without extensions may leave it out. */
  readonly headerParts?: readonly HeaderPart[];
  /** The rows the extensions in this build add to the settings page, each in a group of its own (`withExtraRows`). */
  readonly extraSettingsRows: readonly SettingsRowEntry[];
  /** The installed-app side of the game: the browser's install offer and a waiting new version. */
  readonly pwa: Pwa;
  settings: Settings;
  settingsChanged(): void;
  /** The mode being played right now, null on the title screen. */
  readonly mode: Mode | null;
  /** Whether the game on screen is a Mayhem game. */
  readonly mayhem: boolean;
  /** Today's date key — the real one, unless the URL asks for another day. */
  today(): string;
  /** Play a mode by the settings, or as a quick game by settings of its own, which leave the player's setup as it is. */
  start(mode: AnyGameMode, quick?: Settings): void;
  /**
   * Play a match the caller builds from the player's settings (an extension's own). A rematch asks `make` again; nothing is reported to the statistics.
   * `options.newGame` is what the pause menu's "Neues Spiel" runs for this match (push your own setup page, or start it again); without it the
   * pause menu offers none, since the setup of a mode the match does not play is never the right one. `options.title` names the match on the pause page.
   */
  startMatch(make: (settings: Settings) => Match, options?: StartMatchOptions): void;
  /** Set while the match on screen was started with `startMatch`: what it asked for. The pause menu reads it; null for the game's own matches. */
  readonly ownMatch: StartMatchOptions | null;
  startDaily(): void;
  /** True while an online match is on screen. */
  readonly online: boolean;
  /** True while the online match on screen is a tournament's: it ends back at the bracket, with no rematch. */
  readonly tournamentMatch: boolean;
  /** True while a recorded game is being flown again. */
  readonly replaying: boolean;
  watchReplay(data: StatsReplay): void;
  /** Fly a day's shot of the day on the full field, from the daily challenge's page; `leaveReplay` comes back to it. */
  watchShot(day: string, shot: ShotOfDay): void;
  /** Fly the replay on screen again from the start. */
  watchAgain(): void;
  /** Back to where the replay was started from: the statistics, or the daily challenge for a shot of the day. */
  leaveReplay(): void;
  /**
   * The online lobby, on the page `entry` names (the room list by default). `options.mode` locks it to one game mode, an extension's own for
   * one: the pager offers that mode only, the list shows its rooms only, a room opened there plays it, and the page is named after it. A
   * locked lobby is a page on top of the one that opened it, so Back returns there; the player's own pick of a mode is left as it was.
   */
  openLobby(entry?: LobbyEntry, options?: LobbyOptions): void;
  /** The online tournament: make one, join one with its code, or come back to yours. */
  openTournament(): void;
  /** The tournament card's line on the title screen. */
  tournamentHint(): string;
  /** Host only: end the online game and bring the whole room back to its lobby. */
  backToLobby(): void;
  /** Leave the online game and its room for the room list, still connected. */
  leaveOnlineRoom(): void;
  resume(): void;
  rematch(): void;
  /** What the pause menu offers about skipping the round: nothing, to skip it, to call a vote, or to answer the open one. */
  readonly skipOffer: 'skip' | 'call' | 'answer' | null;
  /** Skips the round (offline) or calls the vote (online host). */
  skipRound(): void;
  /** Answers the open vote to skip the round. */
  answerSkip(yes: boolean): void;
  toTitle(): void;
  /** True while the interactive tutorial is on screen. */
  readonly training: boolean;
  /** Play the interactive tutorial again, from the help. */
  playTutorial(): void;
  /** Whether a game controller is connected (the browser shows one only after its first button press). */
  readonly gamepadConnected: boolean;
  toggleFullscreen(): void;
  isFullscreen(): boolean;
}
