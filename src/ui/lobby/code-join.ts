import { relayText, t } from '../../platform/i18n';
import type { Invite } from '../../net/invite';
import type { LobbyPrefs } from '../../data/lobbyPrefs';
import type { MultiplayerSession } from '../../net/multiplayer';
import { segmentedControl } from '../menu/controls';
import { h } from '../menu/menu';
import { modeArt } from '../menu/mode-icons';
import type { App } from '../screens';
import { afterLeaving, roomNamed } from './leave-first';
import { button, field, fieldError, passwordInput, secretField, showFieldError, textInput } from './widgets';

/** What joining with a code needs of the lobby around it. */
export interface CodeJoinContext {
  app: App;
  session: MultiplayerSession;
  prefs: LobbyPrefs;
  /** The invite the page was opened with: its code and password start in the fields. */
  invited: Invite | null;
  /** Runs the action with the player's name, asking for it first when there is none. */
  withName(action: (name: string) => void): void;
  /** Draws the picture beside the field (the `code-art` part). Default on. */
  art?: boolean;
}

export interface CodeJoin {
  /** The page to join with a code: the field, the choice between sitting down and watching, the password. */
  codeView: HTMLElement;
  /** The button that joins; the lobby puts it in its footer. */
  codeJoin: HTMLButtonElement;
  /** The relay notice that went under the code already, so the general message does not say it again. */
  readonly codeNotice: string | null;
  /** The relay has answered something: what it said about the code and the password. */
  onSessionUpdate(): void;
}

/** A private room is not listed: its code gets you in — or the invite link, which carries it. */
export function createCodeJoin({ app, session, prefs, invited, withName, art = true }: CodeJoinContext): CodeJoin {
  const sound = app.menu.sound;
  const codeInput = textInput(invited?.roomId ?? '', { maxLength: 16, autocomplete: 'off', spellcheck: false, placeholder: t('multiplayer.codePlaceholder') });
  codeInput.dataset.part = 'code-input';
  const codePassword = passwordInput(t('multiplayer.password'));
  const codeError = fieldError();
  // Its line is kept free, so a refusal fills it instead of pushing the form down.
  codeError.classList.add('online-code__error');
  const codePasswordError = fieldError();
  codePasswordError.classList.add('online-code__error');
  /** A join by code is waiting for the relay's answer; if that is a refusal, it goes under the code. */
  let codeJoinPending = false;
  /** The relay notice that went under the code already, so the general message does not say it again. */
  let codeNotice: string | null = null;
  /** Whose password the relay is about to judge: it answers a wrong one with an error, and that goes right there. */
  let passwordTarget: { error: HTMLElement; input: HTMLInputElement; reveal: HTMLElement } | null = null;
  // A link made by somebody in a locked room carries its password, so the guest needs no second paste.
  codePassword.value = invited?.password ?? '';
  const codeJoin = button(t('multiplayer.join'), true);
  codeJoin.dataset.part = 'code-join-button';
  /** Whoever has a code may sit down or watch from the stands; the choice is made before the one button. */
  let joinAsSpectator = false;
  const joinAs = segmentedControl(
    {
      kind: 'segmented',
      label: t('multiplayer.joinAs'),
      options: [{ value: 'player', label: t('multiplayer.asPlayer') }, { value: 'spectator', label: t('multiplayer.asSpectator') }],
      get: () => (joinAsSpectator ? 'spectator' : 'player'),
      set: (v) => { joinAsSpectator = v === 'spectator'; },
    },
    { sound, changed: () => {} },
  );
  const joinByCode = () => {
    const spectate = joinAsSpectator;
    const roomId = codeInput.value.trim();
    if (!roomId) {
      showFieldError(codeError, t('multiplayer.codeRequired'));
      codeInput.focus();
      return;
    }
    // Out of a room this is the join at once; in a waiting room the player is asked to leave it first.
    afterLeaving(app, session, roomNamed(session, roomId), () => withName((name) => {
      showFieldError(codePasswordError, null);
      codeJoinPending = true;
      codeNotice = null;
      passwordTarget = { error: codePasswordError, input: codePassword, reveal: codePasswordBox };
      session.joinRoom(roomId, name, codePassword.value, prefs.avatar, spectate);
    }));
  };
  codeJoin.addEventListener('click', () => joinByCode());
  for (const input of [codeInput, codePassword]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinByCode();
    });
  }
  codeInput.addEventListener('input', () => showFieldError(codeError, null));
  codePassword.addEventListener('input', () => showFieldError(codePasswordError, null));
  codeInput.setAttribute('aria-label', t('multiplayer.code'));
  // Most rooms have no password: its field comes up only when the relay says this one does.
  const codePasswordBox = h('div.online-code__password', { 'data-part': 'code-password' }, field(t('multiplayer.password'), secretField(codePassword)), codePasswordError);
  codePasswordBox.hidden = true;
  const codeView = h('section.online-code', { 'data-part': 'code-join' },
    ...(art ? [h('div.online-code__art', { 'data-part': 'code-art' }, modeArt('code'))] : []),
    h('div.online-code__form', null,
      // The placeholder names the field, so it has no label of its own: the box stays as tall as the one for opening a room.
      h('div.online-code__code', null, h('div.lobby__field', null, codeInput), codeError),
      joinAs.el,
      codePasswordBox,
    ),
  );

  return {
    codeView,
    codeJoin,
    get codeNotice() { return codeNotice; },
    onSessionUpdate: () => {
      if (codeJoinPending && session.room) codeJoinPending = false;
      else if (codeJoinPending && session.notice && !session.passwordNotice) {
        showFieldError(codeError, relayText(session.notice));
        codeNotice = session.notice;
        codeJoinPending = false;
      }
      if (session.passwordNotice && passwordTarget) {
        const { error, input, reveal } = passwordTarget;
        // "Wrong password" is all the relay says for a missing one too; the player is told which it was.
        const wrong = session.passwordNotice === 'Wrong password';
        showFieldError(error, wrong ? t(input.value ? 'multiplayer.passwordWrong' : 'multiplayer.passwordNeeded') : relayText(session.passwordNotice));
        reveal.hidden = false;
        queueMicrotask(() => input.focus());
        passwordTarget = null;
      }
    },
  };
}
