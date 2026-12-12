import { ClassicMatch, defineExtension, type ClassicSnapshot, type MatchOptions } from '../../src/extensions/api';

/** What every client may see: the picks of the last turn, once they have been revealed together. */
export interface PickSnapshot extends ClassicSnapshot {
  /** Absent from a host that has none yet, and from a snapshot of a mode that never reveals. */
  revealed?: { seat: number; pick: number }[];
}

/**
 * A game mode that keeps a number for each seat to itself. Every person at the table picks a number from 1 to 9 in secret during a turn;
 * when the turn's shots have landed, all picks are shown at once. Until then the host alone has them: a guest has its own, and nobody
 * else's, not in a frame, not in memory. Run a match that rewards the closest pick, a hiding place, or a vote by overriding the scoring
 * in `onTurnEnd` the same way; the part that has to be right is where the secret lives.
 */
export class SecretPickMatch extends ClassicMatch {
  /** Host: every seat's pick of this turn, in the order the host took them in. Nobody else is sent a seat's pick before the reveal. */
  private picks = new Map<number, number>();
  /** Everybody: the picks of the turn that has just ended. This is in `snapshot()`, so it is public from the moment it is set. */
  revealed: { seat: number; pick: number }[] = [];
  /** A guest: its own pick, as the host told this seat. */
  private mine: number | null = null;

  constructor(settings: ConstructorParameters<typeof ClassicMatch>[0], options: MatchOptions) {
    super(settings, options);
    // The host decides when the answers are shown: after the turn's shots, never on a clock of its own.
    this.onTurnEnd(() => this.reveal());
  }

  /** The pick this screen's seat made, to draw it: the host's own from `picks`, a guest's from what the host sent it. */
  get ownPick(): number | null {
    if (this.viewer === null) return null;
    return this.picks.get(this.viewer) ?? this.mine;
  }

  /** A seat picks (a button on its screen calls this). False when it was not sent. */
  pick(value: number): boolean {
    return this.sendSecret(value);
  }

  // The public part: what the snapshot carries is what every client, the stands and a recording may see.
  snapshot(): PickSnapshot {
    return { ...super.snapshot(), revealed: this.revealed };
  }

  restoreSnapshot(snapshot: PickSnapshot): void {
    super.restoreSnapshot(snapshot);
    // A host from before the mode, or one that has revealed nothing yet, sends none.
    this.revealed = snapshot.revealed ?? [];
  }

  // The private part: one seat's own pick, in a frame that only that seat's connection is sent.
  seatState(seat: number): unknown {
    const pick = this.picks.get(seat);
    return pick === undefined ? null : { mine: pick };
  }

  restoreSeatState(state: unknown): void {
    const mine = (state as { mine?: unknown } | null)?.mine;
    this.mine = typeof mine === 'number' ? mine : null;
  }

  // The secret input: a seat's answer, taken in by the host in the order it arrives.
  receiveSecret(seat: number, value: unknown): void {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 9) return;
    if (this.players[seat]?.cpu || this.picks.has(seat)) return;
    this.picks.set(seat, value as number);
  }

  /** The turn is over: every pick becomes public at once, and the seats start the next turn with none. */
  private reveal(): void {
    this.revealed = [...this.picks].map(([seat, pick]) => ({ seat, pick }));
    this.picks.clear();
  }
}

export default defineExtension({
  id: 'example-secret',
  title: { de: 'Geheime Zahl', en: 'Secret pick' },
  description: { de: 'Ein Spielmodus: jede Person wählt im Geheimen eine Zahl, die nach dem Zug alle zusammen sehen.', en: 'A game mode: everyone picks a number in secret, and all are shown together after the turn.' },
  gameModes: [{
    id: 'pick',
    title: { de: 'Geheime Zahl', en: 'Secret pick' },
    hint: { de: 'Jede Person wählt eine Zahl, die erst nach dem Zug aufgedeckt wird', en: 'Everyone picks a number that is shown after the turn' },
    family: 'classic',
    // Online, only clients that can keep a seat's part of the state to itself are let into the room, and the host reports each answer with its round, so the game is a replay that gives them to `receiveSecret` again.
    secret: true,
    create: (settings, options) => new SecretPickMatch(settings, options),
  }],
});
