import { GALLERY } from '../../sim/config';
import { cpuLevelHint, cpuLevelName } from '../../sim/cpu-levels';
import { seatColor, teamColor } from '../../data/palette';
import { t } from '../../platform/i18n';
import { canCopyInvite, inviteLink } from '../../net/invite';
import type { MultiplayerSession } from '../../net/multiplayer';
import type { RoomMode } from '../../net/net';
import type { RoomVisibility } from '../../data/roomLook';
import { optionSelector, segmentedControl, type Control } from '../menu/controls';
import { playerIcon } from '../room/avatars';
import { badgeIcon } from '../room/badges';
import { h } from '../menu/menu';
import { lookDialog, roomIcon, type LookDialog } from '../room/roomLook';
import type { App } from '../screens';
import { teamRoster, type RosterCard } from '../room/team-roster';
import { leaveRoomForMenu, canKeepRoom } from './keep-room';
import { roomActions, startHints } from './room-actions';
import { button, levelChoices, ICON_CLOSE, ICON_COPY, ICON_KEY, ICON_LINK, iconButton, lockIcon, lookOf, matchTypeName } from './widgets';

/** What the pieces of the room need of the lobby around them. */
export interface RoomPartContext {
  app: App;
  session: MultiplayerSession;
  /** The relay address is not the player's to share: the build was given one. */
  configuredServer: boolean;
  copyText(text: string, what: string, target: HTMLElement): Promise<void>;
  /** The password the host set for the room they opened, to put in the invite link. */
  hostPassword(): string;
}

/** A piece of the room's page: drawn from the session's room, and hidden while there is none. */
interface RoomPart {
  el: HTMLElement;
  /** Draws the piece for the room the session has now. */
  update(): void;
  dispose(): void;
}

/** The invite link of the room the session is in: one link that opens the client and puts the guest straight into it. */
function inviteOf(context: RoomPartContext): string {
  const { session } = context;
  return inviteLink(`${location.origin}${location.pathname}`, session.room?.id ?? '', context.configuredServer ? undefined : session.client.address, context.hostPassword());
}

// ————————————————————————————— The room's head —————————————————————————————

export interface RoomHead extends RoomPart {
  dialogOpen(): boolean;
  closeDialog(): void;
  /** Out of the room: the dialog for the room's look is gone. */
  leaveRoom(): void;
}

/** The room's symbol, its code and ways to share it, and who may find it: the host's selectors, read-only for everybody else. */
export function createRoomHead(context: RoomPartContext): RoomHead {
  const { app, session } = context;
  const sound = app.menu.sound;
  const acts = roomActions(session);
  /** The room's symbol in its colour; for the host it opens the dialog that changes it. */
  const roomSymbol = h('button.room-info__symbol', { type: 'button', 'data-part': 'room-symbol' }) as HTMLButtonElement;
  roomSymbol.addEventListener('click', () => roomDialog?.open(roomSymbol));
  /** Who may find the room: the host's selector, read-only for everybody else. */
  const roomSwitches = h('span.room-info__switches', { 'data-part': 'room-visibility' });
  let roomSwitchesKey = '';
  let roomSwitchControl: Control | null = null;
  const shown = { visibility: 'public' as RoomVisibility };
  /** The code others join the room with; a private room can only be found this way. */
  const roomCode = h('span.lobby__code-value', { 'data-part': 'room-code' });
  /** Whether the room takes a password. */
  const lockTag = h('span.lobby__tag', { 'data-part': 'room-lock' }, lockIcon(), t('multiplayer.passwordProtected'));
  const copyInvite = iconButton(t('multiplayer.copyInvite'), ICON_LINK);
  copyInvite.dataset.part = 'room-copy-invite';
  copyInvite.addEventListener('click', () => void context.copyText(inviteOf(context), t('multiplayer.inviteCopied'), copyInvite));
  const copyCode = iconButton(t('multiplayer.copyCode'), ICON_COPY);
  copyCode.dataset.part = 'room-copy-code';
  copyCode.addEventListener('click', () => void context.copyText(session.room?.id ?? '', t('multiplayer.codeCopied'), copyCode));
  const copyPassword = iconButton(t('multiplayer.copyPassword'), ICON_KEY);
  copyPassword.dataset.part = 'room-copy-password';
  copyPassword.addEventListener('click', () => void context.copyText(context.hostPassword(), t('multiplayer.passwordCopied'), copyPassword));
  const el = h('div.lobby__code.room-info', { 'data-part': 'room-head' }, roomSymbol,
    h('div.room-info__share', null,
      h('span.room-info__code', null, h('span.lobby__code-label', null, t('multiplayer.code')), roomCode),
      copyCode, copyInvite, lockTag, copyPassword),
    roomSwitches);
  let roomDialog: LookDialog | null = null;
  let roomLookKey = '';

  const closeLook = (): void => {
    roomLookKey = '';
    roomDialog?.close();
    roomDialog = null;
  };
  const update = (): void => {
    const room = session.room;
    el.hidden = !room;
    if (!room) return closeLook();
    const { you } = session;
    // A tournament's match plays the setup its tournament gave it: the host starts it and changes nothing.
    const edits = you.host && !room.tournament;
    roomSymbol.replaceChildren(roomIcon(room.symbol, room.color));
    roomCode.textContent = room.id;
    shown.visibility = room.visibility;
    const key = `${room.id}|${edits}`;
    if (key !== roomSwitchesKey) {
      roomSwitchesKey = key;
      roomSwitchControl = segmentedControl({
        kind: 'segmented', label: t('multiplayer.visibility'),
        options: [{ value: 'public', label: t('multiplayer.public') }, { value: 'private', label: t('multiplayer.private') }],
        get: () => shown.visibility,
        set: (v) => { shown.visibility = v as RoomVisibility; acts.setLook({ visibility: shown.visibility }); },
      }, { sound, changed: () => {}, readonly: !edits });
      roomSwitches.replaceChildren(roomSwitchControl.el);
    }
    roomSwitchControl?.refresh();
    lockTag.hidden = !room.locked;
    copyInvite.hidden = !canCopyInvite(room.locked, edits);
    copyPassword.hidden = !(edits && room.locked && !!context.hostPassword());
    // The look is rebuilt only when the room or the host changes, so an open dialog keeps its state between updates.
    const lookId = `${room.id}|${edits}`;
    if (lookId !== roomLookKey) {
      roomLookKey = lookId;
      roomDialog?.close();
      roomDialog = edits ? lookDialog(lookOf(room), (patch) => void acts.setLook(patch), { sound }) : null;
    }
    roomSymbol.disabled = !edits;
    roomSymbol.title = edits ? t('multiplayer.lookTitle') : '';
    roomDialog?.refresh(lookOf(room));
  };
  update();

  return {
    el,
    update,
    dialogOpen: () => !!roomDialog?.isOpen(),
    closeDialog: () => roomDialog?.close(),
    leaveRoom: closeLook,
    dispose: () => roomDialog?.close(),
  };
}

// ————————————————————————————— The seats —————————————————————————————

export type RoomSeats = RoomPart;

/** The seats of the room: who sits where, ready or not, teams and CPUs, with the host's controls; and the people in the stands. */
export function createRoomSeats(context: RoomPartContext): RoomSeats {
  const { app, session } = context;
  const sound = app.menu.sound;
  const acts = roomActions(session);
  /** Free for all or teams: it belongs to the players, so it sits above them. */
  const roomModeSlot = h('span.room-deck__mode', { 'data-part': 'room-mode' });
  let modeKey = '';
  let modeControl: Control | null = null;
  const shownMode = { mode: 'ffa' as RoomMode };
  const roomCount = h('p.lobby__note', { 'data-part': 'room-count' });
  /** Host only, in team rooms: deal everybody back out to the teams. */
  const resetTeams = button(t('multiplayer.resetTeams'));
  resetTeams.dataset.part = 'room-reset-teams';
  resetTeams.addEventListener('click', () => acts.resetTeams());
  const roster = teamRoster(t('multiplayer.players'));
  const players = roster.el;
  players.classList.add('lobby__players');
  players.dataset.part = 'room-seats-list';
  /** The people in the stands, under the players. */
  const stands = h('p.lobby__note.lobby__stands', { 'data-part': 'room-stands' });
  /** Said to a spectator in place of the buttons they do not have. */
  const watchNote = h('p.lobby__rules-note', { 'data-part': 'room-watch-note' }, t('multiplayer.watchNote'));
  const el = h('div.room-deck__crew', { 'data-part': 'room-seats' },
    h('div.lobby__head.room-deck__roster-head', null, roomCount, roomModeSlot, resetTeams),
    players,
    stands,
    watchNote,
  );

  const update = (): void => {
    const room = session.room;
    el.hidden = !room;
    if (!room) return;
    const { you } = session;
    const watching = !!you.spectator;
    const edits = you.host && !room.tournament;
    // Its host may still fill free seats with CPUs: a team's person who comes takes the seat back.
    const cpuEdits = you.host && room.status === 'waiting';
    const teamGame = room.mode === 'team';
    shownMode.mode = room.mode;
    const key = `${room.id}|${edits}`;
    if (key !== modeKey) {
      modeKey = key;
      modeControl = segmentedControl({
        kind: 'segmented', label: t('multiplayer.matchType'),
        options: [{ value: 'ffa', label: matchTypeName('ffa') }, { value: 'team', label: matchTypeName('team') }],
        get: () => shownMode.mode,
        set: (v) => { shownMode.mode = v as RoomMode; acts.setMode(shownMode.mode); },
      }, { sound, changed: () => {}, readonly: !edits });
      roomModeSlot.replaceChildren(modeControl.el);
    }
    modeControl?.refresh();
    const crowd = room.spectators ?? [];
    stands.hidden = !crowd.length;
    stands.textContent = crowd.length ? t('multiplayer.standsList', { n: crowd.length, max: GALLERY.MAX_SPECTATORS, names: crowd.map((s) => s.name).join(', ') }) : '';
    watchNote.hidden = !watching;
    roomCount.textContent = `${room.players.length}/${room.maxPlayers} ${t('multiplayer.players')}`;
    resetTeams.hidden = !(teamGame && edits);

    // Restore the actual control after relay updates rebuild the cards.
    const focused = document.activeElement as HTMLElement | null;
    const focusKey = players.contains(focused) ? focused?.dataset.slotFocus : undefined;
    const copyInviteLink = (target: HTMLElement) => void context.copyText(inviteOf(context), t('multiplayer.inviteCopied'), target);
    const cards: RosterCard[] = [
      ...room.players.map((player): RosterCard => {
        const mine = player.id === you.playerId;
        const cpu = player.cpu;
        // A CPU seat is the host's to change; the others only see what it is.
        const cpuTag = cpu === null ? [] : [h('span.lobby__tag', null, t('multiplayer.cpuTag'))];
        const levelPick = cpu === null ? [] : cpuEdits
          ? [optionSelector(`${player.name} · ${t('multiplayer.cpuLevel')}`, levelChoices(cpu).map((level) => ({ value: level, label: cpuLevelName(level), hint: cpuLevelHint(level) })), () => cpu, (level) => acts.setCpu(player.id, { level })).el]
          : [h('span.lobby__tag', null, cpuLevelName(cpu))];
        const removeButton = cpu === null || !cpuEdits ? null : iconButton(t('multiplayer.removeCpu'), ICON_CLOSE);
        removeButton?.addEventListener('click', () => acts.removeCpu(player.id));
        if (removeButton) removeButton.dataset.part = 'seat-remove';
        const nameEl = h('span.lobby__player-name', { title: player.name, 'data-part': 'seat-name' }, player.name);
        const badge = badgeIcon(player.badge, seatColor(player.id));
        const card = h('li.slot-card.player-slot', { 'aria-label': t('players.player', { n: player.id + 1 }), 'data-part': 'seat', 'data-seat': String(player.id) },
          h('div.slot-card__head', null,
            h('span.slot-card__number', null, `P${player.id + 1}`),
            h('span.slot-card__kind', null, t(cpu !== null ? 'players.cpu' : mine ? 'slots.local' : 'slots.online')),
            ...(removeButton ? [removeButton] : []),
          ),
          h('div.slot-card__portrait', { 'aria-hidden': 'true' }, playerIcon(player.avatar, seatColor(player.id))),
          h('div.player-slot__identity', null,
            badge ? h('span.player-slot__name', null, nameEl, badge) : nameEl,
            ...(mine ? [h('span.lobby__tag', null, t('multiplayer.you'))] : []),
            ...(player.id === 0 ? [h('span.lobby__tag.lobby__tag--host', null, t('multiplayer.host'))] : []),
            ...cpuTag,
          ),
          h('div.player-slot__controls', { 'data-part': 'seat-cpu-level' }, ...levelPick),
          h(player.ready ? 'span.lobby__ready.lobby__ready--on' : 'span.lobby__ready', { 'data-part': 'seat-ready' },
            player.id === 0 ? t('multiplayer.host') : player.ready ? `✓ ${t('multiplayer.ready')}` : t('multiplayer.notReady')),
        );
        card.style.setProperty('--slot-tone', teamGame ? teamColor(player.team) : seatColor(player.id));
        card.classList.toggle('is-self', mine);
        card.classList.toggle('is-cpu', cpu !== null);
        card.classList.toggle('has-remove', !!removeButton);
        card.classList.toggle('is-ready', player.ready);
        card.querySelectorAll<HTMLElement>('button').forEach((control, i) => {
          control.dataset.slotFocus = `${player.id}-${i}`;
        });
        return {
          key: String(player.id), el: card, label: player.name, team: player.team,
          ...(teamGame && room.status === 'waiting' && ((mine && acts.can().team) || (cpu !== null && cpuEdits)) ? { move: (team: number) => {
            sound.blip();
            if (cpu !== null) acts.setCpu(player.id, { team: team as 0 | 1 });
            else acts.setTeam(team as 0 | 1);
          } } : {}),
        };
      }),
      ...Array.from({ length: room.maxPlayers - room.players.length }, (_, i) => {
        const slot = room.players.length + i;
        const invite = button(t('slots.invite'));
        invite.className = 'slot-card__join';
        invite.dataset.part = 'seat-invite';
        invite.append(h('span.slot-card__plus', { 'aria-hidden': 'true' }, '+'));
        invite.disabled = !canCopyInvite(room.locked, edits);
        invite.dataset.slotFocus = `invite-${slot}`;
        invite.addEventListener('click', () => copyInviteLink(invite));
        const addCpu = button(t('multiplayer.addCpu'));
        addCpu.className = 'slot-card__add-cpu';
        addCpu.dataset.part = 'seat-add-cpu';
        addCpu.dataset.slotFocus = `cpu-${slot}`;
        addCpu.addEventListener('click', () => {
          const team = roster.teamOf(`free-${slot}`);
          acts.addCpu('medium', teamGame && team !== null ? team as 0 | 1 : undefined);
        });
        addCpu.hidden = !cpuEdits;
        const card = h('article.slot-card.slot-card--empty', { 'data-part': 'seat-empty' },
          h('div.slot-card__head', null, h('span.slot-card__number', null, `P${slot + 1}`), h('span.slot-card__kind', null, t('slots.free'))),
          invite, h('span.slot-card__waiting', null, t('slots.waiting')), addCpu,
        );
        return { key: `free-${slot}`, label: t('slots.free'), el: card, team: null };
      }),
    ];
    roster.show(cards, teamGame ? 2 : 0, room.maxPlayers);
    if (focusKey) players.querySelector<HTMLElement>(`[data-slot-focus="${focusKey}"]`)?.focus({ preventScroll: true });
  };
  update();

  return { el, update, dispose: () => {} };
}

// ————————————————————————————— The buttons —————————————————————————————

export interface RoomButtons extends RoomPart {
  /** Why the game cannot start yet, beside the buttons. */
  startHint: HTMLElement;
  ready: HTMLButtonElement;
  start: HTMLButtonElement;
  leave: HTMLButtonElement;
  /** "Menü": to the title screen with the room kept; shown only while the build keeps rooms in the menu. */
  toMenu: HTMLButtonElement;
}

/** Ready, start, leave and the way to the menu, with the line that says why the game cannot start; and the place the chat's button comes to. */
export function createRoomButtons(context: RoomPartContext, onLeave: () => void = () => {}): RoomButtons {
  const { app, session } = context;
  const acts = roomActions(session);
  const startHint = h('p.lobby__start-hint', { role: 'status', 'data-part': 'start-hint' }, '');
  const ready = button(t('multiplayer.ready'), true);
  ready.dataset.part = 'ready';
  const start = button(t('multiplayer.start'), true);
  start.dataset.part = 'start';
  const leave = button(t('multiplayer.leave'));
  leave.dataset.part = 'leave';
  /** With the build's setting on: to the title screen, keeping the room (see `keep-room.ts`). */
  const toMenu = button(t('multiplayer.toMenu'));
  toMenu.classList.add('lobby__button--menu');
  toMenu.dataset.part = 'to-menu';
  toMenu.hidden = true;
  toMenu.addEventListener('click', () => leaveRoomForMenu(session, app));
  let selfReady = false;
  ready.addEventListener('click', () => acts.ready(!selfReady));
  start.addEventListener('click', () => acts.start());
  leave.addEventListener('click', () => {
    onLeave();
    acts.leave();
  });
  // The chat's button comes to this place while the room is shown (`ChatPanel` looks for it).
  const el = h('div.items.items--row.menu-page__actions.lobby__actions', { 'data-part': 'room-actions' },
    h('div.lobby__chat-slot', { 'data-part': 'chat-slot' }), startHint, ready, start, toMenu, leave);

  const update = (): void => {
    const room = session.room;
    leave.hidden = !room;
    toMenu.hidden = !(room && canKeepRoom(session));
    if (!room) {
      selfReady = false;
      ready.hidden = true;
      start.hidden = true;
      startHint.hidden = true;
      return;
    }
    const { you } = session;
    const self = you.spectator ? undefined : room.players.find((p) => p.id === you.playerId);
    const watching = !!you.spectator;
    selfReady = !!self?.ready;
    ready.hidden = watching || you.host;
    ready.textContent = self?.ready ? t('multiplayer.unready') : t('multiplayer.ready');
    ready.classList.toggle('lobby__button--primary', !you.host && !watching && !self?.ready);
    start.hidden = !you.host;
    // Everybody but the host must be ready; the host's click is its own "ready". CPUs are always ready, but a game needs a second person.
    const people = room.players.filter((p) => p.cpu === null).length;
    const guestsReady = room.players.every((p) => p.id === 0 || p.ready);
    const inTeam = (k: number) => room.players.filter((p) => p.team === k && (!room.tournament || p.cpu === null)).length;
    const teamsReady = room.mode !== 'team' || (inTeam(0) > 0 && inTeam(1) > 0);
    start.disabled = people < 2 || !guestsReady || !teamsReady;
    // Why the game cannot start, beside the start button: CPUs alone play offline, and a team game needs somebody in each team.
    const hints = startHints(session);
    startHint.textContent = hints.join('\n');
    startHint.hidden = !hints.length;
    start.classList.toggle('lobby__button--primary', you.host);
  };
  update();

  return { el, update, dispose: () => {}, startHint, ready, start, leave, toMenu };
}
