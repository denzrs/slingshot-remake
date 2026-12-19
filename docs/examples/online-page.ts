import {
  codeJoinBlock, connectOnline, defineExtension, onlineConnectionBlock, onlineRoom, onOnlineRoomChange, openRoomBlock, roomActionsBlock, roomBriefingBlock, roomHeadBlock, roomListBlock,
  roomSeatsBlock, setKeepRoomInMenu, setOnlineScreens, type App, type ExtensionPanel,
} from '../../src/extensions/api';

const ID = 'example-online-page';

/**
 * The whole of online play as one page of the title screen, made of the lobby's parts. The parts follow the session by themselves: the ones for
 * the time before a room (the list, the code, the form to open one) hide while the player is in a room, the room's parts (head, seats, briefing,
 * buttons) show only then, so the page does not have to switch between two screens. Each part is `{ el, items, update, dispose }`.
 */
function onlinePanel(app: App): ExtensionPanel {
  // What the lobby does on opening: connect by itself, quietly, when the player was connected last time.
  void connectOnline(app, { quiet: true });
  const before = [onlineConnectionBlock(app), roomListBlock(app), codeJoinBlock(app), openRoomBlock(app)];
  // The room's parts show themselves while there is a room: head on top, the briefing and the seats side by side, the buttons under them.
  const head = roomHeadBlock(app);
  const briefing = roomBriefingBlock(app);
  const seats = roomSeatsBlock(app);
  const actions = roomActionsBlock(app, { onLeave: () => app.menu.refresh() });
  const parts = [...before, head, briefing, seats, actions];
  const el = document.createElement('div');
  el.dataset.part = 'example-online-page';
  // The parts bring their own look; the page only places them.
  const column = (...nodes: HTMLElement[]): HTMLElement => {
    const box = document.createElement('div');
    box.style.display = 'grid';
    box.style.gap = '16px';
    box.append(...nodes);
    return box;
  };
  const sides = document.createElement('div');
  sides.style.display = 'grid';
  sides.style.gap = '24px';
  sides.style.gridTemplateColumns = 'minmax(0, 3fr) minmax(0, 2fr)';
  sides.append(briefing.el, seats.el);
  el.append(column(...before.map((part) => part.el)), column(head.el, sides, actions.el));
  // The title screen has no part of its own to say that the room changed, so the page asks for the menu's refresh when it does.
  const stop = onOnlineRoomChange(() => app.menu.refresh());
  return {
    el,
    // The parts' rows join the title screen's navigation (none today); their buttons take the focus as any button does.
    items: parts.flatMap((part) => part.items),
    update: () => parts.forEach((part) => part.update()),
    dispose: () => {
      stop();
      parts.forEach((part) => part.dispose());
    },
  };
}

/**
 * A page for online play of the extension's own: a section whose `panel` is made of the lobby's parts, shown for every way into the lobby and
 * into a room (`setOnlineScreens` gives the page for both), with the way back to a kept room in the header of the title screen on every other
 * page. `setOnlineScreens` and `setKeepRoomInMenu` are settings of a build; an extension that is the build's online page makes them in `start`.
 */
export default defineExtension({
  id: ID,
  title: { de: 'Online-Seite', en: 'Online page' },
  description: { de: 'Online spielen als eine Seite des Titelbildschirms, aus den Teilen der Lobby gebaut.', en: 'Online play as one page of the title screen, built from the lobby\'s parts.' },
  start() {
    setKeepRoomInMenu(true, { badge: 'header' });
    // `{ section }` shows the title screen on this extension's section instead of a screen: the page is the lobby and the room both.
    setOnlineScreens({ lobby: () => ({ section: ID }), room: () => ({ section: ID }) });
  },
  section: {
    title: { de: 'Online', en: 'Online' },
    // The page is named by what the player is in: a room, or the search for one.
    badge: () => (onlineRoom() ? { de: 'im Raum', en: 'in a room' } : null),
    panel: onlinePanel,
  },
});
