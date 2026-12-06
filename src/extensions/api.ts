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
export type { Extension, LocalText, MatchView, ObserverContext, PlayerInfo } from './types';

// Matches to build a game mode on, and what they report.
export { ChallengeMatch, ClassicMatch, HorizonMatch, SolarMatch, type GameEvent, type KillRecord, type Match, type RoundSummary } from '../game';

// The flight and the world: shots, planets, things in the world, sectors and the random numbers that lay them out.
export type { Shot, World } from '../sim/physics';
export type { VolleyShot } from '../sim/volley';
export type { CpuPowerUpContext } from '../sim/powerups';
export type { CpuCandidate } from '../sim/cpu-levels';
export { FIELD } from '../sim/config';
export { createRng, range } from '../sim/rng';
export { PLANET_TINTS } from '../sim/world';
export { clearOfBodies, type ObjectGenerator, type WorldObject } from '../sim/objects';
export { buildSector, dailyChallenge, layoutSector, proveSector, type Challenge, type Sector, type SectorProof } from '../sim/challenge';
export { parseSector, serializeSector } from '../sim/sector-file';

// What the player has set (and which seats and teams that makes), the colours of seats and teams, and the language.
export { activeSeats, seatTeamsFor, type Settings } from '../data/settings';
export { choosePalette, seatColor, teamColor } from '../data/palette';
export { extensionStore } from '../data/extension-store';
export { getLang, getLangCode, pick, t, tn, type Lang } from '../platform/i18n';

// Drawing: colours, the ship's hull, and the registered kinds of world and sun, for a page that lists them.
export { rgba } from '../render/color';
export { setLookOverlay, type LookOverlay } from '../render/looks';
export type { FrameInfo } from '../render/looks/painter';
export { strokePolyline } from '../render/polyline';
export { hullPath } from '../render/ship';
export { registeredPlanetStyleArts } from '../render/planet-style-art';
export { registeredSunKinds } from '../render/sun-kinds';

// A page of the menu: the frame, the rows it is made of, a labelled group of rows, the players page, and the app it runs in
// (`app.settings` is what the player has set, `app.startMatch(make, { newGame, title })` plays a match of your own; see "Pages of your own").
export { h, type MenuItem, type Screen } from '../ui/menu/menu';
export { menuGroup, menuPage } from '../ui/menu/menu-page';
export type { App, StartMatchOptions } from '../ui/screens';
export { openPlayers } from '../ui/screens/players';
// The crew panel of the game's own setup page ("Spieler": the ships, the line of humans and CPUs, the row that changes them).
export { crewSection, type CrewSection } from '../ui/screens/crew-section';
