import { createOnlineRoom, defineExtension, joinOnlineRoom, onlineConnection, onlineRoom, onlineRooms, onlineRoomsStatus, onOnlineConnectionChange, onOnlineRoomChange, onOnlineRoomsChange, pick, watchOnlineRooms, type App } from '../../src/extensions/api';

/** Stops asking for the room list: it is asked for while the section is on screen, and the next build of the title screen asks again. */
let stopWatching = (): void => {};

/** What the last join or open said when it did not work, in the player's language; shown on top of the list until the next try. */
let problem = '';

/** Joins or opens a room, and shows the room (the game's own lobby) once the player is in it. */
async function enter(app: App, make: () => ReturnType<typeof joinOnlineRoom>): Promise<void> {
  problem = '';
  const result = await make();
  if (result.ok) app.openLobby();
  else if (result.reason !== 'declined') problem = result.message;
  app.menu.rebuild();
}

/**
 * A section that lists the rooms that are open online, joins one and opens one. `onlineRooms()` is the list the game's own lobby shows,
 * `watchOnlineRooms()` asks the relay for it while a page shows it, and the three `onOnline…Change` calls say when to draw again. `joinOnlineRoom`
 * and `createOnlineRoom` do what the lobby's buttons do (they turn online on, connect, ask for a name or a password when they must) and say how they
 * ended: a result with `ok`, or a `reason` and a `message` already in the player's language.
 */
export default defineExtension({
  id: 'example-rooms',
  title: { de: 'Offene Räume', en: 'Open rooms' },
  description: { de: 'Ein Abschnitt, der die offenen Online-Räume auflistet.', en: 'A section that lists the open online rooms.' },
  start(app) {
    // The title screen draws what these say again whenever they change.
    onOnlineRoomsChange(() => app.menu.rebuild());
    onOnlineConnectionChange(() => app.menu.rebuild());
    onOnlineRoomChange(() => app.menu.rebuild());
  },
  section: {
    title: { de: 'Offene Räume', en: 'Open rooms' },
    order: 17,
    items: (app) => {
      stopWatching();
      stopWatching = watchOnlineRooms();
      const note = (label: string, hint: string) => [{ kind: 'action' as const, label, hint, run: () => {} }];
      // Opening a room is one call, the room form's defaults for the rest; it also connects and turns online on, so it is offered whatever the connection is.
      const open = { kind: 'action' as const, label: pick({ de: 'Raum öffnen', en: 'Open a room' }), hint: problem, primary: true, run: () => void enter(app, () => createOnlineRoom(app)) };
      const { state, name } = onlineConnection();
      if (state !== 'connected') return [open, ...note(pick({ de: 'Nicht verbunden', en: 'Not connected' }), pick({ de: 'Öffne einen Raum, um dich zu verbinden.', en: 'Open a room to connect.' }))];
      const status = onlineRoomsStatus();
      if (status === 'failed') return [open, ...note(pick({ de: 'Die Liste kam nicht an', en: 'The list did not arrive' }), '')];
      const rooms = onlineRooms();
      if (!rooms.length) return [open, ...note(pick({ de: status === 'loading' ? 'Suche Räume …' : 'Keine offenen Räume', en: status === 'loading' ? 'Looking for rooms …' : 'No open rooms' }), name)];
      // One card for each room: its name, its game and how full it is. A room the player is in is marked, with its seats.
      const here = onlineRoom();
      return [open, ...rooms.map((room) => ({
        kind: 'action' as const,
        label: room.name,
        hint: `${room.players}/${room.maxPlayers} · ${room.status === 'playing' ? pick({ de: 'läuft', en: 'playing' }) : pick({ de: 'wartet', en: 'waiting' })}`,
        ...(here?.id === room.id ? { badge: here.seats.filter((seat) => seat.ready).length + '/' + here.seats.length } : {}),
        // A running game is watched from the stands; a room that is full cannot be joined (the button would say so).
        disabled: here?.id === room.id || (!room.joinable && !room.watchable),
        run: () => void enter(app, () => joinOnlineRoom(app, { room: room.id, spectate: room.status === 'playing' })),
      }))];
    },
  },
});
