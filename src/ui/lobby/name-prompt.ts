import './name-prompt.css';
import { t } from '../../platform/i18n';
import { h } from '../menu/menu';
import { button, textInput } from './widgets';

/** What the dialog asks: the player's name for the first time, or another one because the first is taken here. */
export type NameQuestion = { kind: 'first' } | { kind: 'taken'; taken: string; suggested: string };

export interface NamePrompt {
  el: HTMLElement;
  isOpen(): boolean;
  /** Which question is on, or null while the dialog is shut. */
  open(): NameQuestion['kind'] | null;
  /** Asks; `done` gets the name, trimmed and not empty. `cancel` runs when the player turns away (the back button, Escape, a click beside the card). */
  ask(question: NameQuestion, done: (name: string) => void, cancel: () => void): void;
  /** Turns the question down as the player would: for Escape. False when nothing was asked. */
  dismiss(): boolean;
}

/** The player's name in the game's own look: asked once before anything online, and again when the relay says the name is taken, with a free one filled in. */
export function namePrompt(): NamePrompt {
  const title = h('h3.name-prompt__title', null);
  const text = h('p.name-prompt__text', null);
  const input = textInput('', { maxLength: 24, spellcheck: false });
  input.setAttribute('autocomplete', 'nickname');
  input.setAttribute('aria-label', t('multiplayer.name'));
  const back = button(t('common.back'));
  const go = button(t('multiplayer.namePrompt.go'), true);
  const panel = h('section.name-prompt', { role: 'dialog', 'aria-modal': 'true' },
    title, text, h('div.lobby__field', null, input), h('footer.name-prompt__foot', null, back, go));
  const el = h('div.name-prompt-backdrop', { hidden: 'hidden' }, panel);
  let current: NameQuestion['kind'] | null = null;
  let onDone: ((name: string) => void) | null = null;
  let onCancel: (() => void) | null = null;

  const shut = () => { el.hidden = true; current = null; onDone = null; onCancel = null; };
  const dismiss = () => {
    if (!current) return false;
    const cancel = onCancel;
    shut();
    cancel?.();
    return true;
  };
  const submit = () => {
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    const done = onDone;
    shut();
    done?.(name);
  };
  const sync = () => { go.disabled = !input.value.trim(); };
  input.addEventListener('input', sync);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
  go.addEventListener('click', submit);
  back.addEventListener('click', dismiss);
  el.addEventListener('pointerdown', (event) => { if (event.target === el) dismiss(); });

  return {
    el,
    isOpen: () => current !== null,
    open: () => current,
    ask: (question, done, cancel) => {
      current = question.kind;
      onDone = done;
      onCancel = cancel;
      if (question.kind === 'taken') {
        title.textContent = t('multiplayer.nameTaken.title', { name: question.taken });
        text.textContent = t('multiplayer.nameTaken.text');
        input.value = question.suggested;
      } else {
        title.textContent = t('multiplayer.namePrompt.title');
        text.textContent = t('multiplayer.namePrompt.text');
        input.value = '';
      }
      sync();
      el.hidden = false;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
    dismiss,
  };
}
