import { defineExtension, onlineConnection, onlineRoom, onlineRooms, onlineRoomsStatus, onOnlineConnectionChange, onOnlineRoomChange, onOnlineRoomsChange, pick, watchOnlineRooms } from '../../src/extensions/api';

/** Stops asking for the room list: it is asked for while the section is on screen, and the next build of the title screen asks again. */
let stopWatching = (): void => {};

/**
 * A section that lists the rooms that are open online. It only reads: `onlineRooms()` is the list the game's own lobby shows, `watchOnlineRooms()`
 * asks the relay for it while a page shows it, and the three `onOnline…Change` calls say when to draw again. Joining one of them is the next step
 * (`joinOnlineRoom`, see "Online" in docs/extensions.md).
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
    items: () => {
      stopWatching();
      stopWatching = watchOnlineRooms();
      const note = (label: string, hint: string) => [{ kind: 'action' as const, label, hint, run: () => {} }];
      const { state, name } = onlineConnection();
      if (state !== 'connected') return note(pick({ de: 'Nicht verbunden', en: 'Not connected' }), pick({ de: 'Öffne Online im Menü.', en: 'Open Online in the menu.' }));
      const status = onlineRoomsStatus();
      if (status === 'failed') return note(pick({ de: 'Die Liste kam nicht an', en: 'The list did not arrive' }), '');
      const rooms = onlineRooms();
      if (!rooms.length) return note(pick({ de: status === 'loading' ? 'Suche Räume …' : 'Keine offenen Räume', en: status === 'loading' ? 'Looking for rooms …' : 'No open rooms' }), name);
      // One card for each room: its name, its game and how full it is. A room the player is in is marked, with its seats.
      const here = onlineRoom();
      return rooms.map((room) => ({
        kind: 'action' as const,
        label: room.name,
        hint: `${room.players}/${room.maxPlayers} · ${room.status === 'playing' ? pick({ de: 'läuft', en: 'playing' }) : pick({ de: 'wartet', en: 'waiting' })}`,
        ...(here?.id === room.id ? { badge: here.seats.filter((seat) => seat.ready).length + '/' + here.seats.length } : {}),
        run: () => {},
      }));
    },
  },
});
