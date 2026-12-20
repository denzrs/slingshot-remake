import type { MultiplayerSession } from '../../net/multiplayer';
import type { App } from '../screens';
import { onlineQuestions } from './online-questions';

/** How the question to leave the room one is in went: `ok` (no room, or it was left), `declined` (the player stays), `refused` (a game or a tournament's match: nothing was asked). */
export type LeaveAnswer = 'ok' | 'declined' | 'refused';

/**
 * The player is about to join or open another room. Out of a room there is nothing to do. In a waiting room they are asked (in the game's own
 * dialog) whether to leave it, and it is left when they agree. In a game or a tournament's match nothing is asked and nothing is left: the relay
 * would turn the other room away, and a game is not given up by a click on a list. `other` is the room to join, or null when a room is to be opened.
 */
export async function leaveForAnother(app: App, session: MultiplayerSession, other: string | null): Promise<LeaveAnswer> {
  const room = session.room;
  if (!room) return 'ok';
  if (!session.inWaitingRoom) return 'refused';
  const agreed = await onlineQuestions().leave(app, { room: room.name, other });
  if (!agreed) return 'declined';
  // The answer can take a while: the room may have started a game, or the player left it some other way.
  if (!session.room) return 'ok';
  if (session.room.id !== room.id || !session.inWaitingRoom) return 'refused';
  session.leaveRoom();
  return 'ok';
}

/** Runs `go` (join or open) now when the player is in no room, or after they have been asked and have left the room they are in. */
export function afterLeaving(app: App, session: MultiplayerSession, other: string | null, go: () => void): void {
  if (!session.room) {
    go();
    return;
  }
  void leaveForAnother(app, session, other).then((answer) => {
    if (answer === 'ok') go();
  });
}

/** The name the room list gives a room, or its id when this list does not know it: what the question calls the room to join. */
export const roomNamed = (session: MultiplayerSession, target: string): string => session.rooms.find((room) => room.id === target)?.name ?? target;
