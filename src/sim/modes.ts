import type { LocalizedText } from '../platform/i18n';

/** The games a match can be played in, in the order the menus list them. */
export const GAME_MODES = ['classic', 'horizon', 'solar'] as const;
export type GameMode = (typeof GAME_MODES)[number];

export const isGameMode = (value: unknown): value is GameMode => GAME_MODES.some((mode) => mode === value);

/** Classic and the Solar System, which plays Classic's rules; Event Horizon shows its planets and scores trick shots anyway. */
export const CLASSIC_FAMILY: readonly GameMode[] = ['classic', 'solar'];

/**
 * A game that does not come with the game but from an extension: the extension's id, a colon, its own name (`mine:orbit`). Where the
 * game's own are a closed list, these are open: whatever has been registered (`registerGameModeInfo`) is a mode.
 */
export type ExtraGameMode = `${string}:${string}`;

/** Any game a room can play: one of the game's own or one registered from outside. */
export type AnyGameMode = GameMode | ExtraGameMode;

type Titled = LocalizedText;

/**
 * What the menus and the lobby know of a mode of an extension (how a match of it is made is `game/extension-modes.ts`). The rules,
 * presets and pictures of a mode are those of the game's own mode it is built on (`family`): a mode plays Classic's, the Solar
 * System's or Event Horizon's rules, and an extension changes what is scored and how a round ends, not how a shot flies.
 */
export interface GameModeInfo {
  /** `extension:name`, lower case, digits and hyphens on both sides of the colon. */
  id: ExtraGameMode;
  /** The game's own mode this one is built on: its match is a subclass of that mode's. */
  family: GameMode;
  title: Titled;
  hint: Titled;
  /** Whose picture stands for it on the cards and in the pager: the family's by default. */
  art?: GameMode;
  /**
   * The mode keeps part of its state for one seat (`seatState`, `receiveSecret` on the match; see `docs/extensions.md`, "Secret state"). Online
   * only a client that says so is let into such a room, and the host reports what the seats answered with each round, for the replay. Off by default: a mode without it plays,
   * and is sent, as every mode did.
   */
  secret?: boolean;
  /**
   * `'only'`: the mode is for rooms. It stays out of local play (no card on the Local overview, no tab in the local mode pager, skipped
   * by Q/E and swipe) and in the create-room pager and in rooms as any mode. Left out, the mode is played everywhere, as every mode was.
   * Only the local menus read it (`localGameModes`); the relay and the wire do not need it, a room is the same either way.
   */
  online?: 'only';
  /**
   * Rows of the game's own rules (the keys of `RULES`) that the mode does not use: its rules pages (setup and room) leave them out. Only
   * what the page lists changes: the values, the presets, `rules.extra` and the wire stay as they are. A rule that stands for several
   * rows takes them along (`fixedPower` the cap and the fixed level, `powerUpKinds` the amount).
   */
  hideRules?: readonly string[];
  /** The mode's rules pages leave out the preset cards. Presets still start a game's rules; only the cards are not listed. */
  hidePresets?: boolean;
}

const infos = new Map<ExtraGameMode, GameModeInfo>();

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/** Adds a mode. False when the id is not well formed or taken, or the family is not one of the game's own. */
export function registerGameModeInfo(info: GameModeInfo): boolean {
  if (!WELL_FORMED.test(info.id) || infos.has(info.id) || !isGameMode(info.family)) return false;
  infos.set(info.id, { ...info, ...(info.hideRules ? { hideRules: [...info.hideRules] } : {}) });
  return true;
}

/** Takes a mode away again (a test's, mostly). */
export const unregisterGameModeInfo = (id: string): boolean => infos.delete(id as ExtraGameMode);

/** The registered modes of extensions, in the order they were added. */
export const registeredGameModes = (): ExtraGameMode[] => [...infos.keys()];

/** The registered modes that keep secret state: what this client says it can keep for a room (`?s=`). */
export const registeredSecretModes = (): ExtraGameMode[] => [...infos.values()].filter((info) => info.secret === true).map((info) => info.id);

/** Whether a mode keeps part of its state for one seat; the game's own never do. */
export const keepsSecrets = (mode: string): boolean => infos.get(mode as ExtraGameMode)?.secret === true;

/** Every mode this build can play: the game's own first, then the extensions'. */
export const allGameModes = (): AnyGameMode[] => [...GAME_MODES, ...infos.keys()];

/** The modes local play offers (the cards of the Local overview, the local mode pager and its Q/E and swipe cycle): every mode but those that are online only. The lobby keeps `allGameModes`. */
export const localGameModes = (): AnyGameMode[] => allGameModes().filter((mode) => infos.get(mode as ExtraGameMode)?.online !== 'only');

/** Whether the build knows this mode: one of the game's or a registered one. */
export const isAnyGameMode = (value: unknown): value is AnyGameMode =>
  isGameMode(value) || (typeof value === 'string' && infos.has(value as ExtraGameMode));

/** Whether a name is shaped like a mode of an extension (the build may or may not have it: a room can run one this client lacks). */
export const isExtensionModeName = (value: unknown): value is ExtraGameMode => typeof value === 'string' && WELL_FORMED.test(value);

export const gameModeInfo = (mode: string): GameModeInfo | undefined => infos.get(mode as ExtraGameMode);

/**
 * The game's own mode that a mode is built on: the mode itself for one of the game's, the family of an extension's. A mode this build
 * does not have (a room that plays one) is read as Classic, which is only what its rules page and presets are listed under.
 */
export const baseMode = (mode: AnyGameMode): GameMode => (isGameMode(mode) ? mode : (infos.get(mode)?.family ?? 'classic'));

/** The rows of the game's own rules a mode leaves off its rules pages; none for the game's own modes. */
export const hiddenRuleKeys = (mode: AnyGameMode): readonly string[] => infos.get(mode as ExtraGameMode)?.hideRules ?? [];

/** Whether a mode's rules pages leave out the preset cards. */
export const hidesPresets = (mode: AnyGameMode): boolean => infos.get(mode as ExtraGameMode)?.hidePresets === true;
