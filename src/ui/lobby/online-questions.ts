import './name-prompt.css';
import { onlineAllowed } from '../../data/online';
import { t } from '../../platform/i18n';
import { h } from '../menu/menu';
import type { App } from '../screens';
import { onlinePromptScreen } from '../screens/online';
import { namePrompt, type NameQuestion } from './name-prompt';
import { button, field, passwordInput, secretField } from './widgets';

/**
 * What the intents of an extension ask the player, when the call needs an answer first: whether online may be turned on, their name, a room's
 * password. Each opens over whatever page is shown, as the lobby's own dialogs do, and answers when the player does. A test replaces them
 * with `setOnlineQuestions`.
 */
export interface OnlineQuestions {
  /** Online is off: asks to turn it on. True once it is on, false when the player turned it down. */
  consent(app: App): Promise<boolean>;
  /** The player's name (a first one, or another because the first is taken): the name, or null when the player turned the question down. */
  name(question: NameQuestion): Promise<string | null>;
  /** A locked room's password: the password, or null when the player turned the question down. `wrong` is set when one was tried and refused. */
  password(ask: { wrong: boolean }): Promise<string | null>;
  /** The player is in a waiting room and asks to join or open another: whether to leave this one first. `other` is the room to join, or null for a room to open. True when they agree. */
  leave(app: App, ask: { room: string; other: string | null }): Promise<boolean>;
}

/** Puts a dialog over the page, answers Escape for it, and takes it away again. */
function over<T>(el: HTMLElement, open: (answer: (value: T | null) => void) => void): Promise<T | null> {
  return new Promise((resolve) => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      el.dispatchEvent(new CustomEvent('dismiss'));
    };
    const finish = (value: T | null) => {
      document.removeEventListener('keydown', escape, true);
      el.remove();
      resolve(value);
    };
    document.body.append(el);
    document.addEventListener('keydown', escape, true);
    open(finish);
  });
}

/** The password question: the name prompt's card, with a password field. */
function passwordPrompt(): { el: HTMLElement; ask(wrong: boolean, done: (password: string) => void, cancel: () => void): void; dismiss(): void } {
  const title = h('h3.name-prompt__title', null, t('multiplayer.passwordPrompt.title'));
  const text = h('p.name-prompt__text', null);
  const input = passwordInput(t('multiplayer.password'));
  input.setAttribute('aria-label', t('multiplayer.password'));
  const back = button(t('common.back'));
  const go = button(t('multiplayer.join'), true);
  const panel = h('section.name-prompt', { role: 'dialog', 'aria-modal': 'true' }, title, text, field(t('multiplayer.password'), secretField(input)), h('footer.name-prompt__foot', null, back, go));
  const el = h('div.name-prompt-backdrop', null, panel);
  let onDone: ((password: string) => void) | null = null;
  let onCancel: (() => void) | null = null;
  const dismiss = () => {
    const cancel = onCancel;
    onDone = onCancel = null;
    cancel?.();
  };
  const submit = () => {
    if (!input.value) { input.focus(); return; }
    const done = onDone;
    onDone = onCancel = null;
    done?.(input.value);
  };
  go.addEventListener('click', submit);
  back.addEventListener('click', dismiss);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
  el.addEventListener('pointerdown', (event) => { if (event.target === el) dismiss(); });
  el.addEventListener('dismiss', dismiss);
  return {
    el,
    dismiss,
    ask: (wrong, done, cancel) => {
      onDone = done;
      onCancel = cancel;
      text.textContent = wrong ? t('multiplayer.passwordWrong') : t('multiplayer.passwordPrompt.text');
      text.classList.toggle('lobby__field-error', wrong);
      input.value = '';
      queueMicrotask(() => input.focus());
    },
  };
}

/** The question to leave a room first: the password card, with the answers "Stay" and "Leave room". Escape and a click beside it stay. */
function leavePrompt(room: string, other: string | null): { el: HTMLElement; stay(): void; onAnswer(done: (leave: boolean) => void): void } {
  const title = h('h3.name-prompt__title', null, t('multiplayer.leaveFor.title'));
  const text = h('p.name-prompt__text', null, other === null ? t('multiplayer.leaveFor.open', { room }) : t('multiplayer.leaveFor.join', { room, other }));
  const stay = button(t('multiplayer.leaveFor.stay'));
  const go = button(t('multiplayer.leave'), true);
  const panel = h('section.name-prompt', { role: 'alertdialog', 'aria-modal': 'true' }, title, text, h('footer.name-prompt__foot', null, stay, go));
  const el = h('div.name-prompt-backdrop', null, panel);
  let done: ((leave: boolean) => void) | null = null;
  const answer = (leave: boolean) => {
    const finish = done;
    done = null;
    finish?.(leave);
  };
  go.addEventListener('click', () => answer(true));
  stay.addEventListener('click', () => answer(false));
  el.addEventListener('pointerdown', (event) => { if (event.target === el) answer(false); });
  el.addEventListener('dismiss', () => answer(false));
  // The safe answer has the focus.
  queueMicrotask(() => stay.focus());
  return { el, stay: () => answer(false), onAnswer: (callback) => { done = callback; } };
}

export const defaultQuestions: OnlineQuestions = {
  consent: (app) => new Promise((resolve) => {
    // Escape and "keep it off" both go back through the menu, whose `back` asks the page first: online is on by then only if the player said yes.
    const page = () => ({ ...onlinePromptScreen(app, () => resolve(true)), onEscape: () => { resolve(onlineAllowed()); return false; } });
    app.menu.push(page);
  }),
  name: (question) => {
    const prompt = namePrompt();
    return over<string>(prompt.el, (finish) => {
      prompt.el.addEventListener('dismiss', () => prompt.dismiss());
      prompt.ask(question, (name) => finish(name), () => finish(null));
    });
  },
  password: ({ wrong }) => {
    const prompt = passwordPrompt();
    return over<string>(prompt.el, (finish) => prompt.ask(wrong, (password) => finish(password), () => finish(null)));
  },
  leave: async (_app, { room, other }) => {
    const prompt = leavePrompt(room, other);
    return (await over<boolean>(prompt.el, (finish) => prompt.onAnswer((leave) => finish(leave)))) === true;
  },
};

let current: OnlineQuestions = defaultQuestions;

/** Replaces what the intents ask the player (for tests, and for a host that has dialogs of its own); `null` puts the game's own back. */
export function setOnlineQuestions(own: Partial<OnlineQuestions> | null): void {
  current = { ...defaultQuestions, ...own };
}

/** What the intents and the online parts ask the player now. */
export const onlineQuestions = (): OnlineQuestions => current;
