import { baseMode, isAnyGameMode, type AnyGameMode } from '../../sim/modes';
import { startingRules } from '../presets/preset-cards';
import { boundSession } from './keep-room';
import { setOnlineRoomRules } from './online-actions';
import { roomCan } from './room-actions';

/**
 * The host of a waiting room sets its game from outside the lobby: does what picking the mode in the room's pager does. The room starts on
 * the mode's first preset (its rules go to the relay with the mode, and everybody in the room sees them), and the lobby's remembered pick
 * is updated as the pager updates it. A room that already plays the mode is left as it is.
 *
 * Returns true when the room plays the mode afterwards (sent, or already so), and false, sending nothing, when there is no room, the player
 * is not its host (or is in the stands), the room is not waiting, it is a tournament's, or the mode is not one this build has. It does not
 * ask the others to agree; the relay refuses the change, as for the pager, when somebody in the room lacks the mode.
 */
export function setOnlineRoomGame(mode: AnyGameMode): boolean {
  const session = boundSession();
  const room = session?.room;
  if (!session || !room || !isAnyGameMode(mode)) return false;
  if (!roomCan(session).rules) return false;
  if (room.gameMode === mode) return true;
  const { rules } = startingRules(baseMode(mode), room.rules);
  return setOnlineRoomRules(rules, mode);
}
