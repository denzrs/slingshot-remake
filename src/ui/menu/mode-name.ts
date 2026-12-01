import { pick, t } from '../../platform/i18n';
import { gameModeInfo, isGameMode, type AnyGameMode } from '../../sim/modes';
import type { ModeArt } from './mode-icons';

/**
 * A game mode's name, with Mayhem behind it when its rounds have twists. A mode of an extension is called what the extension says; one
 * this build does not have (a room that plays it) by the part of its id after the colon.
 */
export const modeName = (mode: AnyGameMode | string, mayhem = false): string => {
  const info = isGameMode(mode) ? undefined : gameModeInfo(mode);
  const name = isGameMode(mode) ? t(`mode.${mode}`) : info ? pick(info.title) : mode.split(':')[1] ?? mode;
  return mayhem ? `${name} · ${t('mode.mayhem')}` : name;
};

/** What stands for a mode on a card: the game's own picture, the one an extension named for its mode, or the extension mark for a mode this build lacks. */
export const modeArtName = (mode: AnyGameMode | string): ModeArt => (isGameMode(mode) ? mode : (gameModeInfo(mode)?.art ?? gameModeInfo(mode)?.family ?? 'extension'));
