/**
 * What an extension may import from the game. An extension file (in `local/`, `bundled/`, or the examples of `docs/`)
 * imports from here and from its own folder, nothing else: `tests/layering.test.ts` fails on a deep import such as
 * `../../sim/physics`. A name an extension needs and this file lacks is added here, on purpose, so the surface an
 * extension can lean on stays one list that can be read, kept and, later, versioned.
 *
 * Everything is re-exported as it is: no wrapper, no renamed name. Types are marked `type` so that an extension that
 * only draws on them adds nothing to its bundle.
 */

// What an extension is made of.
export { defineExtension, defineWorldObject } from './registry';
export { localized } from './text';
export type { Extension, ExtensionBlock, ExtensionHeader, ExtensionHeaderPart, ExtensionPanel, LocalText, MatchView, ObserverContext, PlayerInfo, SectionRow, SettingsRow } from './types';
// A row for the settings page (`settingsRows`): the groups it can stand in, and a segmented row that keeps its value in your `extensionStore`.
export { segmentedRow, type SegmentedRowOptions } from './settings-rows';
export type { SettingsGroup } from '../ui/screens/settings-rows';

// Matches to build a game mode on, and what they report.
// `MatchOptions`, `PlayerState` and `RoundTitle` are `game/match-types`'s own, which `../game` re-exports: one name, one type.
export { ChallengeMatch, ClassicMatch, HorizonMatch, MAX_SECRET_BYTES, SolarMatch, type GameEvent, type KillRecord, type Match, type MatchOptions, type PlayerState, type RoundNames, type RoundSummary, type RoundTitle } from '../game';
// Dark Matter: the matter that hides the field from each player but where their own shots flew, and how close a rival's shot must come to a ship to find it.
export { DARK_FOUND_RADIUS, type DarkMatter } from '../game/dark-matter';
export type { ClassicSnapshot } from '../game/classic';

// The flight and the world: shots, planets, things in the world, sectors and the random numbers that lay them out.
// `Shot` is a value, so a CPU can fly its candidates: `new Shot(world, shooter, angle, power, rules)` and `shot.step()` until it ends. The other
// parameters of the constructor are the game's own bookkeeping (see "What `api.ts` gives a mode" in docs/extensions.md); an extension leaves them out.
export { Shot, type ShotRules, type StyleKind, type World } from '../sim/physics';
// `Volley` and `VolleyEvent` are types only: a mode that overrides `ClassicMatch.onVolleyEvent(volley, e, live)` names its parameters with them.
export type { Volley, VolleyEvent, VolleyShot } from '../sim/volley';
// Where a ship may be aimed or teleported to: the spot an aim reaches (`aimedSpot`) and the test of where ship `owner` may land (`teleportLanding`).
export { aimedSpot, teleportLanding, type CpuPowerUpContext } from '../sim/powerups';
export type { CpuCandidate } from '../sim/cpu-levels';
// `AIM` itself also holds the menu's lists of caps and steps, which stay the game's: an extension gets the two ends of a power, `POWER_RANGE`.
export { FIELD, PHYSICS, POWER_RANGE } from '../sim/config';
// How big the field of a match is: `FIELD` unless the build asked for more with `setFieldSize(choose)` before the game started. Read the size of the
// match on screen from its `world`.
export { setFieldSize, type FieldSize } from '../sim/config';
export { createRng, range } from '../sim/rng';
export { PLANET_TINTS } from '../sim/world';
export { clearOfBodies, type ObjectGenerator, type WorldObject } from '../sim/objects';
export { buildSector, dailyChallenge, layoutSector, proveSector, type Challenge, type Sector, type SectorProof } from '../sim/challenge';
export { parseSector, serializeSector } from '../sim/sector-file';

// What the player has set (and which seats and teams that makes), the colours of seats and teams, and the language.
export { activeSeats, seatTeamsFor, type Settings } from '../data/settings';
// How many ships this build sets up: `seatLimit()` is six unless the build that embeds the game raised it with `setSeatLimit(n)` before the game
// started (at most ten). A list of seats you lay out is that long. A room this build opens has the smaller of this and what its relay allows. A room
// somebody else opened may have more, up to ten, and is joined and watched all the same: take a match's number of ships from the match.
export { seatLimit, setSeatLimit } from '../sim/config';
export { choosePalette, seatColor, teamColor } from '../data/palette';
export { extensionStore } from '../data/extension-store';
export { getLang, getLangCode, pick, t, tn, type Lang } from '../platform/i18n';

// Drawing: colours, the ship's hull, which seat flies which ship design, and the registered kinds of world and sun, for a page that lists them.
export { rgba } from '../render/color';
export { setLookOverlay, type LookOverlay } from '../render/looks';
// The floating texts an overlay's `callout` may draw itself: what one says, and what it is about.
export type { CalloutKind, CalloutText } from '../render/effects';
// A small live field of your own, drawn by the game's painters in any look, with an overlay and seat colours for itself (see "A field of your own" in docs/extensions.md).
// `allLooks()` lists the looks this build has (the game's own, then the extensions') for a page that shows one view in each.
export { createFieldView, type FieldPlanet, type FieldCamera, type FieldScene, type FieldShip, type FieldShot, type FieldView, type FieldViewOptions } from '../render/field-view';
export { allLooks, type Look } from '../data/look';
export type { FrameInfo } from '../render/looks/painter';
export { strokePolyline } from '../render/polyline';
export { hullPath } from '../render/ship';
export { chooseShipDesigns, type ShipDesign } from '../render/ship-designs';
export { registeredPlanetStyleArts } from '../render/planet-style-art';
export { registeredSunKinds } from '../render/sun-kinds';

// A page of the menu: the frame, the rows it is made of, a labelled group of rows, the players page, and the app it runs in
// (`app.settings` is what the player has set, `app.startMatch(make, { newGame, title })` plays a match of your own; see "Pages of your own").
export { h, type MenuItem, type Screen } from '../ui/menu/menu';
export { menuGroup, menuPage } from '../ui/menu/menu-page';
export type { App, StartMatchOptions } from '../ui/screens';
// `app.openLobby(entry, { mode })` opens the online lobby locked to one game mode (see "Online lobby of your own mode" in docs/extensions.md).
export type { LobbyEntry, LobbyOptions } from '../ui/lobby';
export type { AnyGameMode } from '../sim/modes';
// The room the player is in (`onlineRoom()`, read only) and when it changes, and the build's setting that keeps a waiting room while the player browses the title screen
// (see "The room while browsing the menu" in docs/extensions.md).
export { onlineRoom, onOnlineRoomChange, setKeepRoomInMenu } from '../ui/lobby/keep-room';
export type { RoomBadgePlace } from '../ui/lobby/keep-room';
export { setOnlineScreens } from '../ui/lobby/online-screens';
export type { OnlineScreenResult, OnlineScreens } from '../ui/lobby/online-screens';
// The rest of the online state, read only, as plain data: the room with its seats, the list of open rooms, the connection (see "The online state" in docs/extensions.md).
export {
  onlineConnection, onlineRooms, onlineRoomsStatus, onOnlineConnectionChange, onOnlineRoomsChange, watchOnlineRooms,
  type OnlineConnection, type OnlineRoom, type OnlineRoomListing, type OnlineRoomsStatus, type OnlineSeat,
} from '../ui/lobby/online-state';
export type { RoomRules } from '../data/roomRules';
// The value of a room rule an extension adds (`LobbyOptions.extra` takes these).
export type { ExtraRuleValue } from '../data/extraRules';
// The actions of the online lobby as calls: join a room, open one, and what is done inside it (see "Acting on the online state" in docs/extensions.md).
export {
  addOnlineCpu, connectOnline, createOnlineRoom, joinOnlineRoom, leaveOnlineRoom, removeOnlineCpu, setOnlineCpu, setOnlineReady, setOnlineRoomLook, setOnlineRoomMode, setOnlineRoomRules, setOnlineTeam, startOnlineGame,
  type ConnectOnlineOptions, type CreateOnlineRoomOptions, type JoinOnlineRoomOptions, type OnlineFailure, type OnlineResult,
} from '../ui/lobby/online-actions';
export type { OnlineCan } from '../ui/lobby/online-state';
export {
  codeJoinBlock, onlineConnectionBlock, openRoomBlock, roomActionsBlock, roomBriefingBlock, roomHeadBlock, roomListBlock, roomSeatsBlock,
  BLOCK_PARTS as ONLINE_BLOCK_PARTS, BLOCK_PROPERTIES as ONLINE_BLOCK_PROPERTIES,
} from '../ui/lobby/blocks';
export type {
  Block as OnlineBlock, CodeJoinBlock, CodeJoinBlockOptions, ConnectionBlock, OpenRoomBlock, OpenRoomBlockOptions, RoomActionsBlock, RoomActionsBlockOptions, RoomBriefingBlock,
  InRoomOptions as OnlineInRoomOptions, RoomBriefingBlockOptions, RoomHeadBlock, RoomListBlockOptions,
} from '../ui/lobby/blocks';
export type { Avatar } from '../data/avatars';
/** Which of your `badges` this player wears beside the name in online games. */
export { setOnlineBadge } from '../data/badges';
// The host of a waiting room sets its game from a card elsewhere in the menu: the mode's first preset, as the room's pager does (see "Setting the room's game").
export { setOnlineRoomGame } from '../ui/lobby/room-game';
// The name of a rule of the game's own table, for `hideRules` of a game mode (see "Game modes" in docs/extensions.md).
export type { RuleKey } from './types';
export { openPlayers, setPlayersRows, type PlayersOptions, type TeamCount } from '../ui/screens/players';
// The player's choice about the online features, for a page that opens the lobby (see "A lobby for your mode" in docs/extensions.md):
// `onlineItem(app, row)` is a row greyed while online is off that asks on selection and runs after a yes; `requireOnline(app, run)` is the same
// for a `run` of your own; `onlineAllowed()` only reads the choice.
export { onlineAllowed } from '../data/online';
export { onlineItem, requireOnline } from '../ui/screens/online';
// The crew panel of the game's own setup page ("Spieler": the ships, the line of humans and CPUs, the row that changes them).
export { crewSection, type CrewSection } from '../ui/screens/crew-section';
// The footer of the title screen, for a build that embeds the game (`setFooterBranding`: its own credit line, the coffee link left out).
export { setFooterBranding, type FooterBranding } from '../ui/screens/footer-branding';
// The privacy page and the terms page, for a build that embeds the game (`setLegalPages`: its own text in place of the game's).
export { setLegalPages, type LegalPage, type LegalPages, type LegalText } from '../ui/screens/legal-pages';
// The cards of a section of the title screen (`section`, see "A section of the title screen" in docs/extensions.md): the picture of one of the game's
// mode cards (`icon: () => modeArt('classic')`), and the setup page of a game mode (`run: () => app.menu.push(prepareModeScreen(app, 'classic'))`).
export { modeArt, type ModeArt } from '../ui/menu/mode-icons';
export { prepareModeScreen } from '../ui/screens/setup';
// The title screen an extension shapes (see "Shaping the title screen" in docs/extensions.md): the statistics, help and settings pages to open from a page of your own,
// the build's setting that puts those three in the header, and the names a stylesheet may go by.
export { openHelp, openSettings, openStatistics, setUtilityPlace, type UtilityPlace } from '../ui/screens/utilities';
export { setTickerPlace, titleTicker, type TickerPlace, type TitleTicker } from '../ui/screens/title-ticker';
// Each player's avatar on the results page, for a build that embeds the game.
export { setResultAvatars } from '../ui/screens/result-avatars';
export { setTitleFootPlace, type TitleFootPlace } from '../ui/screens/title-foot';
export { TITLE_SCREEN_ATTRIBUTES, TITLE_SCREEN_KINDS, TITLE_SCREEN_PARTS, TITLE_SCREEN_PROPERTIES, type TitleScreenPart } from '../ui/screens/title-parts';
// The game's own cards of the title screen, for a section to show beside its own (`launcherCards(app, 'modes')`; see "A section of the title screen" in docs/extensions.md).
export { launcherCards } from '../ui/screens/launcher-cards';
export type { LauncherCardSlot } from '../ui/screens/launcher-entries';
