import { GALLERY, SEAT_CEILING } from '../../sim/config';
import { relayText, t } from '../../platform/i18n';
import type { LobbyPrefs } from '../../data/lobbyPrefs';
import type { MultiplayerSession } from '../../net/multiplayer';
import type { LobbyRoom } from '../../net/net';
import { eyeIcon } from '../dom';
import { h } from '../menu/menu';
import { modeName } from '../menu/mode-name';
import { isAnyGameMode, type AnyGameMode } from '../../sim/modes';
import { roomIcon } from '../room/roomLook';
import type { App } from '../screens';
import { afterLeaving } from './leave-first';
import { filterChips, roomsOfFilter, roomsOfLock } from './lock';
import { createRoomFilter, type RoomFilterSource } from './room-filter';
import { button, fieldError, lockIcon, matchTypeName, passwordInput, pips, secretField, showFieldError } from './widgets';

/** What the list of open rooms needs of the lobby around it. */
export interface RoomListContext {
  app: App;
  session: MultiplayerSession;
  prefs: LobbyPrefs;
  /** The game mode the lobby is locked to: the list shows the rooms that play it only. */
  lock?: AnyGameMode | null;
  /** A filtered list: the chip that is chosen and what choosing another does. The list shows a row of chips only when this is given. */
  filter?: RoomFilterSource | null;
  /** Runs the action with the player's name, asking for it first when there is none. */
  withName(action: (name: string) => void): void;
  /** The player wants to open a room of their own instead; the list has no such button without this. */
  onOpenCreate?: () => void;
  /** Called for each row once it is built, to add a badge or a line; the join and watch buttons stay. */
  row?: (room: LobbyRoom, el: HTMLElement) => void;
  /** Shown in place of "no open rooms" when the list is loaded and has none. */
  empty?: HTMLElement;
  /** The room the player sits in, while the list is shown in a room: its row says so and offers nothing. A join from another row asks the player to leave first. */
  ownRoom?: () => string | null;
}

export interface RoomList {
  /** The list of open rooms, with its heading and its chips. */
  roomsView: HTMLElement;
  /** Shows the rooms, once the relay has listed them (or failed to). */
  renderRooms(open: LobbyRoom[], loaded: boolean, failed: boolean): void;
  /** The relay has answered something: what it said about the password of a room. */
  onSessionUpdate(): void;
  dispose(): void;
}

/** Finding a room to join: the list of open rooms, with a button for each. */
export function createRoomList({ app, session, prefs, lock = null, filter = null, withName, onOpenCreate, row, empty, ownRoom }: RoomListContext): RoomList {
  const sound = app.menu.sound;
  /** Join passwords typed so far, per room — the room list is rebuilt whenever it changes. */
  const joinPasswords = new Map<string, string>();
  const openCreate = button(t('multiplayer.openCreate'), true);
  openCreate.dataset.part = 'room-open';
  openCreate.hidden = !onOpenCreate;
  const roomsList = h('ul.lobby__rooms', { 'data-part': 'room-rows' });
  /** Whose password the relay is about to judge: it answers a wrong one with an error, and that goes right there. */
  let passwordTarget: { error: HTMLElement; input: HTMLInputElement } | null = null;
  const roomsCount = h('span.online-rooms__count', { 'data-part': 'room-count' }, '0');
  const chips = createRoomFilter(filter, () => sound.select());
  chips.el.dataset.part = 'room-chips';
  const roomsView = h('section.online-rooms', { 'data-part': 'room-list' }, h('div.lobby__head', null, h('h3.setup__title', null, t('multiplayer.rooms'), roomsCount), openCreate), chips.el, roomsList);
  if (onOpenCreate) openCreate.addEventListener('click', onOpenCreate);

  const roomRow = (room: LobbyRoom) => {
    // A room whose seats are CPUs still has room for a person: the newest CPU gives its seat up.
    const full = room.players >= room.maxPlayers && room.cpus === 0;
    // Laid out for more ships than any build holds (`SEAT_CEILING`): it can neither be joined nor watched. The build's own limit is for the rooms it opens.
    const tooBig = room.maxPlayers > SEAT_CEILING;
    // A game under way has no seat to take, but anybody may watch it from the stands.
    const running = room.status === 'playing';
    // A mode of an extension this build does not have: the room can neither be joined nor watched (the relay would turn the attempt away).
    const lacksMode = !isAnyGameMode(room.gameMode);
    const join = button(full ? t('multiplayer.full') : t('multiplayer.join'), true);
    join.dataset.part = 'room-join';
    join.disabled = full || lacksMode || tooBig;
    const watch = button(t('multiplayer.watch'), running);
    watch.dataset.part = 'room-watch';
    const standsFull = room.spectators >= GALLERY.MAX_SPECTATORS;
    watch.disabled = standsFull || lacksMode || tooBig;
    if (standsFull) watch.title = t('multiplayer.standsFull');
    if (lacksMode) join.title = watch.title = t('multiplayer.modeMissing.hint');
    if (tooBig) join.title = watch.title = t('relay.room.tooBig');
    const pass = passwordInput(t('multiplayer.password'));
    pass.value = joinPasswords.get(room.id) ?? '';
    const passError = fieldError();
    pass.addEventListener('input', () => {
      joinPasswords.set(room.id, pass.value);
      showFieldError(passError, null);
    });
    // Out of a room this is the join at once; in a waiting room the player is asked to leave it first.
    const doJoin = (spectate = false) => {
      afterLeaving(app, session, room.name, () => withName((name) => {
        showFieldError(passError, null);
        passwordTarget = { error: passError, input: pass };
        session.joinRoom(room.id, name, pass.value, prefs.avatar, spectate);
        joinPasswords.delete(room.id);
      }));
    };
    join.addEventListener('click', () => doJoin());
    watch.addEventListener('click', () => doJoin(true));
    pass.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doJoin(running);
    });
    const yours = room.id === ownRoom?.();
    const li = h(
      'li.lobby-room',
      { 'data-part': 'room-row', 'data-room': room.id, ...(yours ? { 'data-yours': '' } : {}) },
      h(
        'div.lobby-room__info',
        null,
        h('strong', null, roomIcon(room.symbol, room.color), ...(room.locked ? [lockIcon()] : []), room.name),
        h('span.lobby-room__host', null, t('multiplayer.hostedBy', { name: room.host })),
        h('span.lobby-room__tags', null, h('span.lobby__tag', null, modeName(room.gameMode, room.mayhem > 0)), ...(lacksMode ? [h('span.lobby__tag.lobby__tag--missing', { title: t('multiplayer.modeMissing.hint') }, t('multiplayer.modeMissing'))] : []), h('span.lobby__tag', null, matchTypeName(room.mode)), pips(room.players, room.maxPlayers), ...(running ? [h('span.lobby__tag.lobby__tag--live', null, t('multiplayer.inProgress'))] : []), ...(room.spectators ? [h('span.lobby__tag.lobby__tag--watchers', null, eyeIcon(), String(room.spectators))] : [])),
      ),
      ...(room.locked && !yours ? [secretField(pass), passError] : []),
      h('div.lobby-room__actions', null, ...(yours ? [h('span.lobby__tag', { 'data-part': 'room-yours' }, t('multiplayer.yourRoom'))] : [...(running ? [] : [join]), watch])),
    );
    row?.(room, li);
    return li;
  };

  /** What the room list showed last: it is only rebuilt when that changes, so a half-typed password survives. */
  let shownRooms = '';
  let roomsWereSearching = false;
  let roomsHaveRendered = false;
  let roomsFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  const retryRooms = button(t('multiplayer.retryRooms'));
  retryRooms.addEventListener('click', () => session.requestRooms());
  const renderRooms = (all: LobbyRoom[], loaded: boolean, failed: boolean) => {
    const open = roomsOfFilter(roomsOfLock(all, lock), filter?.chosen() ?? null);
    const key = `${loaded}:${failed}:${ownRoom?.() ?? ''}:${filter?.chosen() ?? ''}:${filter ? JSON.stringify(filterChips(all).map((chip) => chip.count)) : ''}:${JSON.stringify(open)}`;
    if (key === shownRooms) return;
    shownRooms = key;
    chips.paint(all);
    const wasSearching = roomsWereSearching;
    roomsWereSearching = !loaded && !failed;
    const shouldFlashResult = (loaded || failed) && (wasSearching || !roomsHaveRendered);
    clearTimeout(roomsFeedbackTimer);
    roomsList.classList.remove('is-found');
    roomsCount.textContent = String(open.length);
    roomsCount.hidden = !loaded || failed;
    const radar = () => h('span.lobby__empty-radar', { 'aria-hidden': 'true' });
    if (open.length) {
      roomsList.replaceChildren(...open.map(roomRow));
      if (loaded && !failed && shouldFlashResult) {
        void roomsList.offsetWidth;
        roomsList.classList.add('is-found');
        roomsFeedbackTimer = setTimeout(() => roomsList.classList.remove('is-found'), 1000);
      }
    } else if (loaded && !failed && empty) {
      roomsList.replaceChildren(h('li.lobby__empty', { 'data-part': 'room-empty' }, empty));
    } else {
      const note = failed
        ? h('li.lobby__empty', { 'data-part': 'room-empty' }, radar(), h('strong', null, t('multiplayer.roomsFailed')), retryRooms)
        : !loaded
          ? h('li.lobby__empty.is-searching', { 'data-part': 'room-empty' }, radar(), h('strong', null, t('multiplayer.roomsLoading')))
          : h('li.lobby__empty', { 'data-part': 'room-empty' }, radar(), h('strong', null, t('multiplayer.noRooms')), h('span', null, t('multiplayer.noRoomsHint')));
      if (shouldFlashResult && loaded && !failed) note.classList.add('is-not-found');
      if (shouldFlashResult && failed) note.classList.add('is-error');
      roomsList.replaceChildren(note);
      if (note.classList.contains('is-not-found') || note.classList.contains('is-error')) {
        roomsFeedbackTimer = setTimeout(() => note.classList.remove('is-not-found', 'is-error'), 1000);
      }
    }
    roomsHaveRendered = true;
  };

  return {
    roomsView,
    renderRooms,
    onSessionUpdate: () => {
      if (session.passwordNotice && passwordTarget) {
        const { error, input } = passwordTarget;
        // "Wrong password" is all the relay says for a missing one too; the player is told which it was.
        const wrong = session.passwordNotice === 'Wrong password';
        showFieldError(error, wrong ? t(input.value ? 'multiplayer.passwordWrong' : 'multiplayer.passwordNeeded') : relayText(session.passwordNotice));
        queueMicrotask(() => input.focus());
        passwordTarget = null;
      }
    },
    dispose: () => clearTimeout(roomsFeedbackTimer),
  };
}
