import { platform } from '../../platform/ports';
import { t } from '../../platform/i18n';
import type { ExtraRuleValue } from '../../data/extraRules';
import type { LobbyPrefs } from '../../data/lobbyPrefs';
import type { Invite } from '../../net/invite';
import { DEFAULT_SERVER, isSecureRelay, type MultiplayerSession } from '../../net/multiplayer';
import type { AnyGameMode } from '../../sim/modes';
import { h } from '../menu/menu';
import type { App } from '../screens';
import { createConnection, type Connection } from './connection';
import { lobbyState, type RoomFilter } from './lock';
import { flashCopied } from './widgets';

/**
 * What the parts of the online lobby share: the session, the lobby's remembered preferences, the player's name and connection, the password of
 * the room the player opened, and the place the parts' dialogs go. The lobby screen makes one of its own; a part an extension places makes (and
 * shares) one when it is not handed the lobby's, so that the parts on a page of an extension agree on the name, the game and the rules.
 */
export interface LobbyContext {
  readonly app: App;
  readonly session: MultiplayerSession;
  /** The game and rules of the room to open, the capacity, the look, the symbol and the relay: what the lobby remembers between visits. */
  readonly prefs: LobbyPrefs;
  save(): void;
  /** A filtered lobby's chip was chosen: the lobby plays that mode from now on (see `lobbyState`). */
  pin(mode: AnyGameMode | null): void;
  /** The game mode the lobby is locked to, or none. */
  readonly lock: AnyGameMode | null;
  /** The values of the locked mode's rules a room opened here starts on (`LobbyOptions.extra`, checked); none for a lobby without. */
  readonly extra: Readonly<Record<string, ExtraRuleValue>>;
  /** The build was given a relay to use: there is no address to type. */
  readonly configuredServer: boolean;
  /** The relay is a secure one: the build connects on its own. */
  readonly hosted: boolean;
  /** The invite the page was opened with. */
  readonly invited: Invite | null;
  /** The player's identity and the connection: the name, the card, the bar, the questions. */
  readonly connection: Connection;
  /** Copies a text to the clipboard and says so in the button that asked for it, or says that it could not. */
  copyText(text: string, what: string, target: HTMLElement): Promise<void>;
  /** The password the host set for the room they opened, which they can copy and put in the invite link, until they leave. */
  hostPassword: string;
  /** Where the dialogs go: the lobby puts it in its page, a context of its own puts it on the document. */
  readonly layer: HTMLElement;
  /** The lobby screen draws its parts itself, from its own frame; without it a context follows the session for the parts that were made with it. */
  readonly managed: boolean;
  /** A part that is drawn again whenever the session says something. Returns the way to stop. */
  register(part: { update(): void }): () => void;
  /** What a word from the session does before the parts are drawn: the old message goes, and the name's answer is read. */
  sync(): void;
  /** The connection or a part changed something every part shows: draws the registered parts again. */
  changed(): void;
  dispose(): void;
}

export interface LobbyContextOptions {
  lock?: AnyGameMode | null;
  /** What `lobbyExtra` made of the options: values of the locked mode's rules for the rooms opened here. */
  extra?: Readonly<Record<string, ExtraRuleValue>>;
  /** The chip a filtered lobby starts on. */
  chip?: RoomFilter | null;
  invited?: Invite | null;
  managed?: boolean;
  /** The connection changed something the page shows. */
  render?: () => void;
  /** The player would rather not give a name: where they go. */
  leave?: () => void;
}

export function createLobbyContext(app: App, session: MultiplayerSession, options: LobbyContextOptions = {}): LobbyContext {
  const lock = options.lock ?? null;
  const { prefs, save, pin } = lobbyState(DEFAULT_SERVER, lock, options.chip ?? null);
  const configuredServer = Boolean(import.meta.env.VITE_MULTIPLAYER_SERVER);
  const hosted = configuredServer && isSecureRelay(DEFAULT_SERVER);
  const invited = options.invited ?? null;
  const parts = new Set<{ update(): void }>();
  let stop: (() => void) | null = null;
  const layer = h('div.lobby-layer', { 'data-part': 'dialogs' });

  const changed = (): void => {
    options.render?.();
    if (!options.managed) for (const part of [...parts]) part.update();
  };
  const connection = createConnection({ app, session, prefs, save, configuredServer, hosted, invited, render: changed, leave: () => options.leave?.() });
  layer.append(connection.dialog);

  const sync = (): void => {
    connection.message = null;
    connection.onSessionUpdate();
  };
  const follow = (): void => {
    if (options.managed || stop) return;
    stop = session.subscribe(() => {
      sync();
      for (const part of [...parts]) part.update();
    });
  };

  const context: LobbyContext = {
    app, session, prefs, save, pin, lock, extra: options.extra ?? {}, configuredServer, hosted, invited, connection, layer,
    managed: !!options.managed,
    hostPassword: '',
    copyText: async (text, what, target) => {
      if (!text) return;
      try {
        await platform().sharing.copy(text);
        flashCopied(target, what);
      } catch {
        connection.message = t('multiplayer.copyFailed');
        changed();
      }
    },
    register: (part) => {
      parts.add(part);
      follow();
      return () => void parts.delete(part);
    },
    sync,
    changed,
    dispose: () => {
      stop?.();
      stop = null;
      parts.clear();
      layer.remove();
    },
  };
  return context;
}

// ————————————————————————————— The context of a page of an extension —————————————————————————————

let shared: { context: LobbyContext; session: MultiplayerSession; users: number } | null = null;

/**
 * The context the parts of a page of an extension share: made when the first part is placed, with the page's parts following the session,
 * and dropped when the last one is disposed. The parts that are handed a context (the lobby's) use that one.
 */
export function acquireContext(app: App, session: MultiplayerSession, own?: LobbyContext): { context: LobbyContext; release(): void } {
  if (own) return { context: own, release: () => {} };
  if (shared && shared.session !== session) {
    shared.context.dispose();
    shared = null;
  }
  if (!shared) {
    const context = createLobbyContext(app, session);
    document.body.append(context.layer);
    shared = { context, session, users: 0 };
  }
  const entry = shared;
  entry.users++;
  let released = false;
  return {
    context: entry.context,
    release: () => {
      if (released) return;
      released = true;
      entry.users--;
      if (entry.users > 0) return;
      entry.context.dispose();
      if (shared === entry) shared = null;
    },
  };
}
