import { relayText, t } from '../../platform/i18n';
import { allGameModes, type AnyGameMode } from '../../sim/modes';
import { h, type MenuItem } from '../menu/menu';
import { modeName } from '../menu/mode-name';
import type { App } from '../screens';
import { createBriefing, type Briefing } from './briefing';
import { createCodeJoin } from './code-join';
import { acquireContext, type LobbyContext } from './context';
import type { RoomFilter } from './lock';
import { createOpenRoom } from './open-room';
import { describeRooms, ensureOnlineSession, watchOnlineRooms, watchOnlineRoomsOutsideRoom, type OnlineRoomListing } from './online-state';
import { createRoomList } from './room-list';
import { createRoomButtons, createRoomHead, createRoomSeats, type RoomPartContext } from './room';

/**
 * The parts of the online lobby as building blocks for pages of an extension. Each is `(app, options?) => { el, items, update, dispose }`, in the
 * shape of `crewSection`: the extension places the element, and the part keeps its logic and talks to the relay through the game's own session.
 * The lobby screen is built from exactly these, so they are always current.
 *
 * - `el` is the part's element, to put where the page wants it.
 * - `items` are the rows the part adds to the page's keyboard and controller navigation: none today (the parts' buttons take the focus as any
 *   button does), and a page spreads them anyway, so a part that gets rows later needs no change on the page.
 * - `update()` draws the part again. A part follows the session by itself; a page calls it only when something the part reads from outside
 *   changed.
 * - `dispose()` stops the part following the session and takes its dialogs away. Call it when the page closes.
 *
 * Parts placed on one page share what they must (the player's name and connection, the game and rules of the room to open, the remembered
 * settings), so they agree with each other and with the lobby. Their dialogs (the name, the look, all the rules) open over whatever page is shown,
 * as the lobby's do. Class names are internal; the `data-part` names and the custom properties listed in docs/extensions.md are kept.
 */
export interface Block {
  el: HTMLElement;
  items: MenuItem[];
  update(): void;
  dispose(): void;
}

/** What every part accepts. */
export interface BlockOptions {
  /** The lobby screen's own context, for the parts it is made of: a page of an extension leaves it out. */
  context?: LobbyContext;
}

/** What the parts for the time before a room accept: the room list, the form to open a room and the field for a code. */
export interface InRoomOptions extends BlockOptions {
  /**
   * Keeps the part shown and working while the player waits in a room (not in a game, not in a tournament's match, where it is hidden as ever): the
   * room list is asked for there and drawn, with the player's own room marked and not offered, and a join or an open from the part asks the player
   * whether to leave the room first. Default `false`: the part is hidden while the player is in a room.
   */
  inRoom?: boolean;
}

function session(): ReturnType<typeof ensureOnlineSession> & object {
  const found = ensureOnlineSession();
  if (!found) throw new Error('The online parts need the game\'s online session: they are for pages of the game, not for a page without one');
  return found;
}

/** Takes a context, puts a part's element and logic on it, and makes the `Block` that ends up in the extension's hands. */
function make<T extends object>(
  app: App,
  options: BlockOptions | undefined,
  build: (context: LobbyContext) => { el: HTMLElement; update(): void; dispose?(): void; extra: T; watch?: () => () => void; /** The part is for the time before a room: on its own page it is hidden while the player is in one, unless `inRoom` keeps it in a waiting room. */ outsideRoom?: boolean; inRoom?: boolean },
): Block & T {
  const { context, release } = acquireContext(app, session(), options?.context);
  const part = build(context);
  // The styles of a part are scoped to this class, not to a page: the part looks the same in any container.
  part.el.classList.add('lobby-block');
  if (part.outsideRoom && !context.managed) {
    const draw = part.update;
    part.update = () => {
      const { session: s } = context;
      part.el.hidden = !!s.room && !(part.inRoom && s.inWaitingRoom);
      draw();
    };
  }
  const unregister = context.register(part);
  // A part that follows the session by itself asks for what it shows; the lobby asks for what it shows in its own way.
  const stopWatching = context.managed ? null : part.watch?.() ?? null;
  part.update();
  let disposed = false;
  return {
    el: part.el,
    items: [],
    update: part.update,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stopWatching?.();
      unregister();
      part.dispose?.();
      release();
    },
    ...part.extra,
  };
}

const roomPart = (context: LobbyContext): RoomPartContext => ({
  app: context.app,
  session: context.session,
  configuredServer: context.configuredServer,
  copyText: context.copyText,
  hostPassword: () => context.hostPassword,
});

// ————————————————————————————— The connection —————————————————————————————

export interface ConnectionBlock extends Block {
  /** What the relay or the connection said last that belongs under the parts, empty when nothing. */
  message(): string;
}

/** The connection card before there is a connection (a relay to connect to, the player's name), and the bar after it (name, symbol, relay, a way to disconnect). */
export function onlineConnectionBlock(app: App, options?: BlockOptions): ConnectionBlock {
  return make(app, options, (context) => {
    const { connection } = context;
    const status = h('p.lobby__status', { role: 'status', 'aria-live': 'polite', 'data-part': 'connection-status' });
    // The lobby draws its own status line, with the invite's notes; a part of its own says what the connection and the relay say.
    // The lobby takes the bar and the card out of this element and places them itself: they carry the class of their own, and the status here too.
    status.classList.add('lobby-block');
    const el = h('div.lobby-block', { 'data-part': 'connection' }, connection.bar, connection.slot, ...(context.managed ? [] : [status]));
    const text = (): string => {
      const { session: s } = context;
      const notice = s.notice !== null && !s.passwordNotice ? relayText(s.notice) : '';
      return connection.message || notice || (s.connecting && !context.hosted ? t('multiplayer.connecting') : '');
    };
    const update = (): void => {
      if (context.managed) return;
      const { session: s } = context;
      const { connected, connecting, room } = s;
      connection.paint(connected, el, el);
      const retry = context.hosted && !connected && !connecting && (connection.failed || s.notice !== null);
      connection.card.hidden = connected || (context.hosted && !retry) || connection.quiet;
      connection.slot.hidden = connected || !!room || connection.quiet;
      connection.bar.hidden = !!room && !!s.you.spectator;
      connection.paintCard(connecting);
      const message = text();
      status.textContent = message;
      status.classList.toggle('is-busy', connecting);
      status.hidden = !message || !connection.card.hidden;
    };
    return { el, update, extra: { message: text } };
  });
}

// ————————————————————————————— Finding a room —————————————————————————————

export interface RoomListBlockOptions extends InRoomOptions {
  /** Shows the chips ("All" and one per game mode, each with its number of rooms) with this one chosen. */
  filter?: RoomFilter;
  /** The player chose another chip. */
  onFilter?: (value: RoomFilter) => void;
  /** Whether the chips are shown: on when `filter` is given, as the lobby's filtered list has them. */
  chips?: boolean;
  /** Called for each row once it is built, to add a badge or a line. It cannot take the join button away. */
  row?: (listing: OnlineRoomListing, el: HTMLElement) => void;
  /** Shown in place of "no open rooms" while the list is loaded and empty. */
  empty?: HTMLElement;
  /** The list's "open a room" button, shown when this is given. */
  onOpen?: () => void;
}

/** The list of open rooms with its chips, the password field of a locked room and a button to join or watch each. It asks the relay for the list while it is placed. */
export function roomListBlock(app: App, options: RoomListBlockOptions = {}): Block {
  return make(app, options, (context) => {
    const { session: s } = context;
    let chip: RoomFilter = options.filter ?? 'all';
    const chips = options.chips ?? options.filter !== undefined;
    const list = createRoomList({
      app, session: s, prefs: context.prefs, lock: context.lock,
      filter: chips ? { chosen: () => chip, choose: (value) => { chip = value; options.onFilter?.(value); update(); } } : null,
      withName: context.connection.withName,
      onOpenCreate: options.onOpen,
      row: options.row ? (room, el) => { const listing = describeRooms(s).find((candidate) => candidate.id === room.id); if (listing) options.row!(listing, el); } : undefined,
      empty: options.empty,
      ownRoom: () => s.room?.id ?? null,
    });
    const update = (): void => {
      list.onSessionUpdate();
      // In a room the list is shown only where the part was asked to (`inRoom`) and the room waits; a notice is then the room's, not the list's.
      if (!s.room) list.renderRooms(s.rooms, s.roomListLoaded, !s.roomListLoaded && !!s.notice);
      else if (options.inRoom && s.inWaitingRoom) list.renderRooms(s.rooms, s.roomListLoaded, false);
    };
    // Out of a room the list is asked for as ever; in one only a part that shows it there asks.
    return { el: list.roomsView, update, dispose: list.dispose, extra: {}, watch: options.inRoom ? watchOnlineRooms : watchOnlineRoomsOutsideRoom, outsideRoom: true, inRoom: options.inRoom };
  });
}

export interface OpenRoomBlockOptions extends InRoomOptions {
  /** The game the room plays, in place of the player's remembered pick; the room starts on that game's first preset. */
  gameMode?: AnyGameMode;
  /** The relay has put the player in the room they opened. */
  onCreated?: () => void;
}

export interface OpenRoomBlock extends Block {
  /** The button that opens the room. It is inside `el`; a page may move it, as the lobby moves it to its footer. */
  create: HTMLButtonElement;
  /** The dialog for the room's symbol and colour is open. */
  dialogOpen(): boolean;
  closeDialog(): void;
}

/** The form to open a room: its symbol and name, who may come in, the password and how many seats. */
export function openRoomBlock(app: App, options: OpenRoomBlockOptions = {}): OpenRoomBlock {
  return make(app, options, (context) => {
    const { session: s, connection } = context;
    let waitingFor: (() => void) | null = null;
    const form = createOpenRoom({
      app, session: s, prefs: context.prefs, save: context.save, copyText: context.copyText,
      playerName: connection.playerName, withName: connection.withName, gameMode: options.gameMode,
      onCreated: (password) => {
        context.hostPassword = password;
        if (!options.onCreated) return;
        // The room stands once the relay says so, not when the request goes out.
        const done = options.onCreated;
        const stop = s.subscribe(() => {
          if (!s.room) return;
          stop();
          waitingFor = null;
          done();
        });
        waitingFor = stop;
      },
    });
    const el = form.el;
    el.append(form.createButton);
    return { el, update: form.refresh, dispose: () => waitingFor?.(), extra: { create: form.createButton, dialogOpen: () => form.dialog.isOpen(), closeDialog: () => form.dialog.close() }, outsideRoom: true, inRoom: options.inRoom };
  });
}

export interface CodeJoinBlock extends Block {
  /** The button that joins with the code. It is inside `el`; a page may move it. */
  join: HTMLButtonElement;
  /** The relay notice that went under the code already, so a general message does not say it again. */
  notice(): string | null;
}

export interface CodeJoinBlockOptions extends InRoomOptions {
  /** Draws the picture beside the field (the `code-art` part). Off, the field stands alone, for a narrow box. Default on. */
  art?: boolean;
}

/** The field for a room's code, the choice between sitting down and watching, and the password the room asks for. */
export function codeJoinBlock(app: App, options?: CodeJoinBlockOptions): CodeJoinBlock {
  return make(app, options, (context) => {
    const code = createCodeJoin({ app, session: context.session, prefs: context.prefs, invited: context.invited, withName: context.connection.withName, art: options?.art });
    const el = code.codeView;
    el.append(code.codeJoin);
    return { el, update: code.onSessionUpdate, extra: { join: code.codeJoin, notice: () => code.codeNotice }, outsideRoom: true, inRoom: options?.inRoom };
  });
}

// ————————————————————————————— In the room —————————————————————————————

export interface RoomHeadBlock extends Block {
  /** The dialog for the room's look is open. */
  dialogOpen(): boolean;
  closeDialog(): void;
}

/** The room's symbol (for the host, a button that opens the dialog for its look), its code, the buttons that copy the code and the invite link, and who may find it. */
export function roomHeadBlock(app: App, options?: BlockOptions): RoomHeadBlock {
  return make(app, options, (context) => {
    const head = createRoomHead(roomPart(context));
    return { el: head.el, update: head.update, dispose: head.dispose, extra: { dialogOpen: head.dialogOpen, closeDialog: head.closeDialog } };
  });
}

/** The seats: who sits where, ready or not, teams and CPUs with the host's controls, free seats that invite, and the people in the stands. */
export function roomSeatsBlock(app: App, options?: BlockOptions): Block {
  return make(app, options, (context) => {
    const seats = createRoomSeats(roomPart(context));
    return { el: seats.el, update: seats.update, dispose: seats.dispose, extra: {} };
  });
}

export interface RoomBriefingBlockOptions extends BlockOptions {
  /** The games the host can pick from, above the briefing; one alone shows no choice. Default: every game this build has. */
  gameModes?: AnyGameMode[];
  /** Whether the host gets the choice of the game at all. The lobby has its own, in the pager above the page. Default on. */
  picker?: boolean;
}

export interface RoomBriefingBlock extends Block {
  /** Starts on the first preset of the game, as a new lobby does. */
  begin(): void;
  /** The game changed: starts on that game's first preset. */
  startGame(): void;
  /** The page with all the rules is open. */
  dialogOpen(): boolean;
  closeDialog(): void;
}

/**
 * The game of the room: its preset cards and quick controls, the page with all the rules, and the note about what the people at the table cannot play. The host
 * of a waiting room sets the game up here (and picks it, from `gameModes`); everybody else sees the same page locked, following the host.
 */
export function roomBriefingBlock(app: App, options: RoomBriefingBlockOptions = {}): RoomBriefingBlock {
  return make(app, options, (context) => {
    const { session: s, prefs } = context;
    const briefing: Briefing = createBriefing({ app, session: s, prefs, save: context.save, ...(context.lock && Object.keys(context.extra).length ? { startWith: { mode: context.lock, extra: context.extra } } : {}) });
    const modes = options.gameModes ?? allGameModes();
    const picker = h('div.briefing__games', { role: 'group', 'aria-label': t('multiplayer.game'), 'data-part': 'game-picker' });
    const el = h('div.room-deck__briefing', { 'data-part': 'room-briefing' }, picker, briefing.el);
    let pickerKey = '';
    const paintPicker = (): void => {
      const room = s.room;
      const shown = options.picker !== false && modes.length > 1 && !!room && s.you.host && !s.you.spectator && room.status === 'waiting' && !room.tournament;
      picker.hidden = !shown;
      const key = shown ? `${room!.gameMode}|${room!.rules.mayhem > 0}|${modes.join()}` : '';
      if (key === pickerKey) return;
      pickerKey = key;
      picker.replaceChildren(...(shown ? modes.map((mode) => {
        const chip = h('button.lobby__chip', { type: 'button', 'aria-pressed': String(mode === room!.gameMode), 'data-mode': mode }, modeName(mode));
        chip.addEventListener('click', () => {
          if (mode === prefs.gameMode) return;
          prefs.gameMode = mode;
          app.menu.sound.select();
          briefing.startGame();
        });
        return chip;
      }) : []));
    };
    const update = (): void => {
      const room = s.room;
      el.hidden = !room;
      if (!room) {
        // Out of the room the next one starts from scratch, with the rules one had before.
        briefing.leaveRoom();
        pickerKey = '';
        return;
      }
      const edits = s.you.host && !room.tournament;
      // The host edits the game and its rules here; everybody else sees the same page, locked, and it follows the host.
      if (!edits) briefing.follow(room);
      briefing.showTable(room.table);
      briefing.setRulesLabel(t(edits ? 'briefing.editRules' : 'shell.roomRules'));
      paintPicker();
    };
    // A new lobby starts on the game's first preset, as the local setup does.
    briefing.begin();
    return {
      el, update, dispose: briefing.dispose,
      extra: { begin: briefing.begin, startGame: briefing.startGame, dialogOpen: briefing.dialogOpen, closeDialog: briefing.closeDialog },
    };
  });
}

export interface RoomActionsBlockOptions extends BlockOptions {
  /** The player leaves the room with the button (not by anything else). */
  onLeave?: () => void;
}

export interface RoomActionsBlock extends Block {
  readonly startHint: HTMLElement;
  readonly ready: HTMLButtonElement;
  readonly start: HTMLButtonElement;
  readonly leave: HTMLButtonElement;
  /** "Menü": to the title screen with the room kept; shown only while the build keeps rooms in the menu. */
  readonly toMenu: HTMLButtonElement;
}

/** Ready, start, leave, the way to the menu (while the build keeps rooms there), the line that says why the game cannot start yet, and the place the chat's button comes to. */
export function roomActionsBlock(app: App, options: RoomActionsBlockOptions = {}): RoomActionsBlock {
  return make(app, options, (context) => {
    const buttons = createRoomButtons(roomPart(context), options.onLeave);
    return {
      el: buttons.el, update: buttons.update, dispose: buttons.dispose,
      extra: { startHint: buttons.startHint, ready: buttons.ready, start: buttons.start, leave: buttons.leave, toMenu: buttons.toMenu },
    };
  });
}

/** The `data-part` names the parts keep across releases. A test lists them, and docs/extensions.md describes where each is. */
export const BLOCK_PARTS = {
  connection: ['connection', 'connection-bar', 'connection-state', 'connection-status', 'connect-card', 'connect', 'disconnect'],
  roomList: ['room-list', 'room-chips', 'room-count', 'room-open', 'room-rows', 'room-row', 'room-join', 'room-watch', 'room-empty'],
  openRoom: ['open-room', 'open-capacity', 'open-create'],
  codeJoin: ['code-join', 'code-art', 'code-input', 'code-password', 'code-join-button'],
  roomHead: ['room-head', 'room-symbol', 'room-code', 'room-copy-code', 'room-copy-invite', 'room-copy-password', 'room-lock', 'room-visibility'],
  roomSeats: ['room-seats', 'room-seats-list', 'room-count', 'room-mode', 'room-reset-teams', 'room-stands', 'room-watch-note', 'seat', 'seat-name', 'seat-ready', 'seat-cpu-level', 'seat-remove', 'seat-empty', 'seat-invite', 'seat-add-cpu'],
  roomBriefing: ['room-briefing', 'game-picker', 'briefing', 'preset-cards', 'quick-controls', 'rules-link'],
  roomActions: ['room-actions', 'chat-slot', 'start-hint', 'ready', 'start', 'leave', 'to-menu'],
  dialogs: ['dialogs'],
} as const;

/** The custom properties the parts read, with what they stand for; a page sets them on the part or above it. The defaults are the lobby's own look. */
export const BLOCK_PROPERTIES = {
  '--lobby-gap': 'the space between the pieces inside a part (rows of a list, seats, the briefing\'s controls)',
  '--lobby-radius': 'the corner radius of the cards of a part (a room row, a seat)',
  '--lobby-ready-color': 'the colour of "ready" on a seat',
  '--lobby-code-color': 'the colour of the room\'s code',
  '--lobby-hint-color': 'the colour of the line that says why the game cannot start',
} as const;
