import { DEFAULT_SEATS } from '../../sim/config';
import { baseMode, type AnyGameMode } from '../../sim/modes';
import { startingRules } from '../presets/preset-cards';
import { t } from '../../platform/i18n';
import type { LobbyPrefs } from '../../data/lobbyPrefs';
import type { MultiplayerSession } from '../../net/multiplayer';
import type { RoomLook } from '../../data/roomLook';
import { sliderControl, type Env } from '../menu/controls';
import { h } from '../menu/menu';
import { lookDialog, roomIcon, visibilityControl, type LookDialog } from '../room/roomLook';
import type { App } from '../screens';
import { afterLeaving } from './leave-first';
import { button, field, iconButton, passwordInput, secretField, textInput } from './widgets';

/** What opening a room needs of the lobby around it. */
export interface OpenRoomContext {
  app: App;
  session: MultiplayerSession;
  prefs: LobbyPrefs;
  save(): void;
  /** The player's name, which names the room when the field is left empty. */
  playerName: HTMLInputElement;
  /** Runs the action with the player's name, asking for it first when there is none. */
  withName(action: (name: string) => void): void;
  copyText(text: string, what: string, target: HTMLElement): Promise<void>;
  /** The room was asked for with this password, which the host will want to share. */
  onCreated(password: string): void;
  /** The game the room plays, in place of the lobby's remembered pick: it then starts on that game's first preset, as a game picked in the pager does. */
  gameMode?: AnyGameMode;
}

export interface OpenRoom {
  /** The form: the room's symbol and name, who may come in, how many. */
  el: HTMLElement;
  /** Sends the request; it sits in the footer. */
  createButton: HTMLButtonElement;
  /** The dialog for the room's symbol and colour. */
  dialog: LookDialog;
  /** The relay's room list may have changed how many seats it allows: draws the slider again if so. */
  refresh(): void;
}

/** What opening a room asks of the relay: the game and rules of the lobby's preferences (a locked lobby's mode, not the player's own pick). */
export function createRoomOptions(prefs: LobbyPrefs, name: string, roomName: string, password: string, limit = DEFAULT_SEATS): Parameters<MultiplayerSession['createRoom']>[0] {
  return { name, roomName, mode: 'ffa', gameMode: prefs.gameMode, rules: prefs.rules, maxPlayers: Math.min(prefs.capacity, limit), password, look: prefs.look, avatar: prefs.avatar };
}

/** The form to open a room with: a name and a symbol, who may come in, and how many. The game is the host's to pick once the room stands. */
export function createOpenRoom({ app, session, prefs, save, playerName, withName, copyText, onCreated, gameMode }: OpenRoomContext): OpenRoom {
  const sound = app.menu.sound;
  const password = passwordInput();
  const roomName = textInput('', { maxLength: 40, autocomplete: 'off', placeholder: t('multiplayer.roomNamePlaceholder', { name: playerName.value.trim() || t('multiplayer.host') }) });
  playerName.addEventListener('input', () => (roomName.placeholder = t('multiplayer.roomNamePlaceholder', { name: playerName.value.trim() || t('multiplayer.host') })));
  const env: Env = { sound, changed: () => {} };
  /** The slider for how many seats, as long as this build and the relay allow; the relay says so with its room list, so it is drawn again when that changes. */
  const capacity = h('div.online-create__capacity', { 'data-part': 'open-capacity' });
  let offered = 0;
  const drawCapacity = (): void => {
    const limit = session.seatLimit;
    if (limit === offered) return;
    offered = limit;
    capacity.replaceChildren(sliderControl(
      {
        kind: 'slider',
        label: t('multiplayer.capacity'),
        steps: Array.from({ length: limit - 1 }, (_, i) => ({ value: i + 2, label: String(i + 2) })),
        // A remembered number the relay does not seat shows as the most it does.
        get: () => Math.min(prefs.capacity, limit),
        set: (v) => (prefs.capacity = v as number),
        commit: save,
      },
      env,
    ).el);
  };
  drawCapacity();

  /** The listing, symbol and colour of the room to come; remembered, and sent when the room is made. */
  const lookSave = (patch: Partial<RoomLook>) => {
    prefs.look = { ...prefs.look, ...patch };
    save();
    paintLookButton();
    dialog.refresh(prefs.look);
  };
  const visibility = visibilityControl(prefs.look, lookSave, { sound });
  const dialog = lookDialog(prefs.look, lookSave, { sound });
  /** The room's symbol in its colour, beside its name: a click opens the dialog to change both. */
  const lookButton = iconButton(t('multiplayer.lookTitle'), '');
  lookButton.classList.add('online-create__look');
  const paintLookButton = () => lookButton.replaceChildren(roomIcon(prefs.look.symbol, prefs.look.color));
  lookButton.addEventListener('click', () => dialog.open(lookButton));
  paintLookButton();
  const createButton = button(t('multiplayer.create'), true);
  createButton.dataset.part = 'open-create';
  roomName.setAttribute('aria-label', t('multiplayer.roomName'));
  const el = h('section.online-create', { 'data-part': 'open-room' },
    h('div.lobby__field', null, h('span', null, t('multiplayer.roomSymbolName')), h('div.online-create__name', null, lookButton, roomName)),
    visibility.el,
    field(t('multiplayer.passwordOptional'), secretField(password, (copy) => void copyText(password.value, t('multiplayer.passwordCopied'), copy))),
    capacity,
  );

  createButton.addEventListener('click', () => {
    // Out of a room this opens the room at once; in a waiting room the player is asked to leave it first.
    afterLeaving(app, session, null, () => withName((name) => {
      // An empty field names the room as its placeholder promised, in the player's language — not the relay's English default.
      const form = gameMode && gameMode !== prefs.gameMode ? { ...prefs, gameMode, rules: startingRules(baseMode(gameMode), prefs.rules).rules } : prefs;
      session.createRoom(createRoomOptions(form, name, roomName.value.trim() || roomName.placeholder, password.value, session.seatLimit));
      onCreated(password.value);
      password.value = '';
    }));
  });

  return { el, createButton, dialog, refresh: drawCapacity };
}
