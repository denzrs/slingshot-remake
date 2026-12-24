import type { GameEvent } from '../game';
import type { ClassicSnapshot } from '../game/classic';
import type { HorizonSnapshot } from '../game/horizon';
import { NetworkClient, type ClientInput, type LobbyRoom, type NetworkCpuLevel, type RoomInfo, type RoomMode, type RoomRules, type ServerMessage, type TournamentSeedTeam, type TournamentStage, type TournamentView } from './net';
import { applyTournamentPatch } from './tournament-patch';
import { clearTournamentToken, loadTournamentToken, saveTournamentToken } from '../data/tournamentToken';
import { keepsSecrets, type AnyGameMode } from '../sim/modes';
import { DEFAULT_SEATS, SEAT_CEILING, seatLimit } from '../sim/config';
import { ROOM_TOO_BIG, SEATS_HERE } from '../platform/i18n';
import { platform } from '../platform/ports';
import { roomColorCss, type RoomColor, type RoomLook } from '../data/roomLook';
import { withOwnCosmetics } from './cosmetics';
import type { Avatar } from '../data/avatars';
import { onWornBadgeChange, wornBadge } from '../data/badges';
import type { Emblem } from '../data/emblems';
import { Banter } from '../game/banter';
import { setTeamNames } from '../game/match-types';
import { setTeamColors } from '../data/palette';
import { roundReport, turnReport } from '../game/roundReport';
import { SnapshotDecoder, SnapshotEncoder, type StatePatch } from './netsync';
import { onlyShotsOf, shotOwners, type ShotsOfSnapshot } from './shot-view';
import { netMatch, type NetMatch } from './netMatch';
import type { Settings } from '../data/settings';

/** One line of the room's chat. A `system` line is something the relay said back to this client ("you are writing too fast"). */
export interface ChatLine {
  id: number;
  name: string;
  spectator: boolean;
  text: string;
  system?: boolean;
}

/** The most lines the chat keeps. */
const CHAT_KEEP = 100;
/** What the relay answers a chat message that comes too soon after the last. */
const CHAT_TOO_FAST = 'You are writing too fast';

export type { NetMatch };

type GameStart = Extract<ServerMessage, { type: 'game_start' }>;

interface SessionHooks {
  settings(): Settings;
  /** A match began (as host or guest): show the play screen. */
  matchStarted(match: NetMatch): void;
  /** The host started the next game of the room while the result screen was up. */
  matchRestarted(): void;
  /** The match is over for this client (host left, game aborted, connection lost): back to the lobby. */
  matchEnded(): void;
}

interface CreateRoomOptions {
  name: string;
  /** Blank: the server calls the room "<name>'s room". It refuses profane ones. */
  roomName?: string;
  mode: RoomMode;
  gameMode: AnyGameMode;
  rules: RoomRules;
  maxPlayers: number;
  password?: string;
  /** How the room shows up in the lobby; what is left out takes the default. */
  look?: Partial<RoomLook>;
  /** The symbol the player shows in the game. */
  avatar?: Avatar;
}

export const DEFAULT_SERVER: string = String(import.meta.env?.VITE_MULTIPLAYER_SERVER || 'ws://localhost:8080');

/** Whether an address is a secure relay (`wss://`): the hosted one, which the build connects to on its own. */
export function isSecureRelay(address: string): boolean {
  try {
    return new URL(address).protocol === 'wss:';
  } catch {
    return false;
  }
}

/** What the session needs from a connection — the WebSocket client, or a stand-in in tests. */
export type Transport = Pick<NetworkClient, 'address' | 'setAddress' | 'connect' | 'onMessage' | 'send' | 'close'> & Partial<Pick<NetworkClient, 'drop'>>;

/**
 * How long a dropped connection keeps trying to take its seat back: the most the relay holds a guest's seat (`SEAT_GRACE`), or
 * the host's (`HOST_SEAT_GRACE`), plus a sweep. The relay may give a seat up sooner; the first resume that gets through hears so.
 */
const RESUME_WINDOW_MS = 5 * 60_000 + 5_000;
const HOST_RESUME_WINDOW_MS = 30_000 + 5_000;
/** Pauses between tries: quick at first, then sparing, so a relay that is down for minutes is not hammered meanwhile. */
const RESUME_RETRY_MS = [250, 500, 1000, 2000, 3000, 5000, 10_000];
/** A guest that hears nothing from the host for this long treats its connection as dead and connects again. */
const SILENCE_LIMIT = 6;
/** How often a host that draws no frames (hidden tab) still sends its state. */
const HEARTBEAT_MS = 1000;

/** The host sends the match state this often; the guest sends its aim at the same rate. */
const SYNC_INTERVAL = 1 / 30;

/**
 * One online session: the connection, the lobby/room state, and — while a game runs — the sync
 * between the host (who simulates) and the guests (who mirror the host's state and send inputs).
 * It outlives individual matches, so leaving a game puts you back into the lobby, still connected.
 */
export class MultiplayerSession {
  readonly client: Transport;
  connected = false;
  /** A connection attempt is under way. */
  connecting = false;
  /** The last attempt to connect failed, and nothing has connected or disconnected since. */
  connectFailed = false;
  rooms: LobbyRoom[] = [];
  /** The first lobby update after connecting has arrived. An empty list before this is still loading. */
  roomListLoaded = false;
  /** The most seats the relay lets anybody open a room with: what its list said, or `DEFAULT_SEATS` from a relay that says nothing. */
  private relaySeats = DEFAULT_SEATS;
  /** What the relay answered this connection's pass with; 0 without an answer. */
  private passSeats = 0;
  /** This connection's relay said it takes passes (`lobby_update.passes`). */
  private takesPasses = false;
  /** How many seats a room made here may have: the smaller of this build's limit and what the relay gives, with or without the pass. */
  get seatLimit(): number { return Math.min(seatLimit(), Math.max(this.relaySeats, this.passSeats)); }
  private current: RoomInfo | null = null;
  /** The room you are in. A tournament match's room names its teams, and the game takes those names while you are in it. */
  get room(): RoomInfo | null { return this.current; }
  set room(room: RoomInfo | null) {
    this.current = room;
    // The relay forgets a request for the list with the room it was made in.
    if (this.listing && this.listing.room !== room?.id) this.listing = null;
    setTeamNames(room?.teamNames ?? null);
    setTeamColors(room?.teamColors?.map(roomColorCss) ?? null);
  }
  /** The list was asked for from this room: `asked` is waiting for the answer, `live` is kept current by the relay until `stopRooms`, `once` is all a relay without that gives. */
  private listing: { room: string; state: 'asked' | 'live' | 'once' } | null = null;
  /** The list of open rooms is being asked for from the room the player is in (`requestRooms`). */
  get watchingRooms(): boolean { return !!this.current && this.listing?.room === this.current.id; }
  /** The player is in a waiting room that is not a tournament's match, and not over a game: where the room list can be asked for, and another room entered after leaving this one. */
  get inWaitingRoom(): boolean {
    const room = this.current;
    return !!room && room.status === 'waiting' && !room.tournament && !this.match;
  }
  you: { playerId: number; host: boolean; spectator?: boolean; spectatorId?: number } = { playerId: 0, host: false };
  /** The last thing worth telling the player (server errors, "host left", …). */
  notice: string | null = null;
  /** The notice, when it is the relay refusing the name: it belongs under the name field, not in the general message. */
  private nameError: string | null = null;
  /** A free name close to the one the relay refused as taken, when it found one. */
  private nameOffer: string | null = null;
  /** The notice, when it is the relay refusing the room password: it belongs at the password field. */
  private passwordError: string | null = null;
  match: NetMatch | null = null;
  /** The tournament you are in, as the relay last told it. It lives beside the room: a tournament's match is a room. */
  tournament: TournamentView | null = null;
  /** The last thing the relay said about the tournament (a refusal, or that it is over). */
  tournamentNotice: string | null = null;
  /** What has been said in the room you are in. */
  chat: ChatLine[] = [];
  /** Lines ever added to the chat: unlike `chat.length` it keeps counting once the cap is reached. */
  chatTotal = 0;
  private chatRoom: string | null = null;
  /** The connection dropped and the session is trying to take its seat back; the room and the match are kept meanwhile. */
  reconnecting = false;
  /** What lets a new connection take this player's seat back; only seated players have one. */
  private token: string | null = null;
  private reconnectLoop = false;
  private lostAt = 0;
  /** Seconds since the last state frame from the host. */
  private silence = 0;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastStateAt = 0;

  get nameNotice(): string | null {
    return this.notice !== null && this.notice === this.nameError ? this.notice : null;
  }

  /** A free name the relay offers in place of a taken one: only while the refusal is the notice. */
  get nameSuggestion(): string | null {
    return this.nameNotice !== null ? this.nameOffer : null;
  }

  get passwordNotice(): string | null {
    return this.notice !== null && this.notice === this.passwordError ? this.notice : null;
  }

  private readonly listeners = new Set<() => void>();
  private readonly pendingEvents: GameEvent[] = [];
  private encoder = new SnapshotEncoder();
  private decoder = new SnapshotDecoder();
  /** Host, in a mode that keeps secrets: what each seat was last sent of its own part, as JSON, so only a change goes out again. */
  private readonly seatSent = new Map<number, string>();
  /** Host, in a mode that withholds shots: the encoder of the shots each seat is sent in place of the public ones, for the seats that are. */
  private readonly shotsSent = new Map<number, SnapshotEncoder>();
  /** Host: the seats that were told of shots of their own and not yet told to go back to the public ones (an encoder starting over does not forget it). */
  private readonly shotsTold = new Set<number>();
  /** Guest: the sequence of the last part this seat was given, so an older one is not put back over a newer. */
  private seatSeq = -1;
  /** Guest: the shots this seat was sent in place of the public ones, with the decoder that builds them, and the last public snapshot they go into. */
  private ownShots: ShotsOfSnapshot | null = null;
  private shotsDecoder = new SnapshotDecoder();
  private publicSnapshot: Record<string, unknown> | null = null;
  /** The game's mode keeps part of its state for one seat: the host sends each seat its own part. Off for every mode of the game's own. */
  private secretMode = false;
  private seq = 0;
  private lastSeq = -1;
  private syncElapsed = 0;
  private aimDirty = false;
  /** The seed of the rematch the host has asked the relay for, until it agrees or refuses. */
  private rematchAsked: number | null = null;

  constructor(
    private readonly hooks: SessionHooks,
    client: Transport = new NetworkClient(DEFAULT_SERVER),
  ) {
    this.client = client;
    this.client.onMessage((message) => this.receive(message));
    // Said at once, in a room or not; a connection that is not up says it when it is (`sendWornBadge`).
    onWornBadgeChange(() => {
      if (this.connected && !this.reconnecting) this.send({ type: 'set_badge', badge: wornBadge() });
    });
    platform().relayPass.onChange(() => {
      if (!this.takesPasses) return;
      // A pass taken away is not sent, and its answer no longer counted on.
      if (!this.showPass() && this.passSeats) {
        this.passSeats = 0;
        this.emit();
      }
    });
    // Closing the tab on purpose is leaving: say so, or the others wait out the held seat. (A page that only
    // goes into the back/forward cache, `persisted`, may come back and keeps its seat.)
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', (event) => {
        if (!event.persisted && this.room) this.send({ type: 'leave_room' });
      });
    }
  }

  /** Sends the pass this build has for the relay it is connected to; false when it has none. */
  private showPass(): boolean {
    const pass = platform().relayPass.current(this.client.address);
    if (pass) this.send({ type: 'pass', pass });
    return !!pass;
  }

  /** A new connection has shown no pass and has no answer. */
  private forgetPass(): void {
    this.takesPasses = false;
    this.passSeats = 0;
  }

  /** Whether you may write in this room's chat: everybody may, unless the host limited it to the players. */
  get canChat(): boolean {
    return !!this.room && !(this.isSpectator && this.room.rules.chatPlayersOnly);
  }

  get isHost(): boolean {
    return this.you.host;
  }

  /** In the stands: watching the room without a seat. */
  get isSpectator(): boolean {
    return !!this.you.spectator;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ————————————————————————————— Lobby —————————————————————————————

  async connect(address: string): Promise<void> {
    this.connecting = true;
    this.connectFailed = false;
    this.keptTournamentToken = null;
    this.roomListLoaded = false;
    this.relaySeats = DEFAULT_SEATS;
    this.forgetPass();
    this.rooms = [];
    this.emit();
    try {
      this.client.setAddress(address);
      await this.client.connect();
    } catch (error) {
      this.connectFailed = true;
      this.connecting = false;
      this.emit();
      throw error;
    } finally {
      this.connecting = false;
    }
    this.connected = true;
    this.notice = null;
    this.sendWornBadge();
    this.send({ type: 'lobby' });
    this.resumeTournament();
    this.emit();
  }

  /** A new connection says its badge; one that wears none says nothing. */
  private sendWornBadge(): void {
    const badge = wornBadge();
    if (badge) this.send({ type: 'set_badge', badge });
  }

  // ————————————————————————————— Tournament —————————————————————————————

  /** The token last written down, so that a tournament's updates do not read the browser's storage each time. */
  private keptTournamentToken: string | null = null;

  private keepTournamentToken(token: string): void {
    if (this.keptTournamentToken === token) return;
    const saved = loadTournamentToken();
    if (saved?.token !== token || saved.server !== this.client.address) {
      saveTournamentToken({ token, server: this.client.address, at: Date.now() });
    }
    this.keptTournamentToken = token;
  }

  /** Ask for the person this browser was in its tournament, if it kept a token for this relay. */
  private resumeTournament(): void {
    const saved = loadTournamentToken();
    if (!saved || saved.server !== this.client.address || this.tournament) return;
    this.send({ type: 'tournament_resume', token: saved.token });
  }

  /** Take a seat over with its token, as a dropped connection does: the dev build's view through a pretend player. */
  takeSeat(token: string): void {
    this.token = token;
    this.send({ type: 'resume', token });
  }

  /** Whether this browser kept a tournament to come back to on the relay at `address`. */
  hasTournamentToken(address: string): boolean {
    return loadTournamentToken()?.server === address;
  }

  createTournament(options: { name: string; avatar: Avatar; teamSize: number; maxTeams: number; stages: TournamentStage[]; teams?: TournamentSeedTeam[] }): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_create', ...options });
  }

  joinTournament(code: string, name: string, avatar: Avatar): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_join', code: code.trim(), name, avatar });
  }

  /** Leave the tournament for good. */
  leaveTournament(): void {
    if (this.tournament) this.send({ type: 'tournament_leave' });
    clearTournamentToken();
    this.keptTournamentToken = null;
    this.tournament = null;
    this.tournamentNotice = null;
    this.emit();
  }

  createTeam(name: string, closed: boolean, slot?: number): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_create_team', name, closed, slot });
  }

  joinTeam(team: number, code?: string): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_join_team', team, ...(code ? { code: code.trim() } : {}) });
  }

  /** What a team shows: its symbol and colour. */
  setTeamLook(team: number, emblem: Emblem, color: RoomColor): void {
    this.send({ type: 'tournament_team_look', team, emblem, color });
  }

  leaveTeam(): void {
    this.send({ type: 'tournament_leave_team' });
  }

  promote(person: number): void {
    this.send({ type: 'tournament_promote', person });
  }

  removeTeam(team: number): void {
    this.send({ type: 'tournament_remove_team', team });
  }

  /** Organizers only: what a level of the bracket plays (0 is the final). */
  setStage(stage: number, game: TournamentStage): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_set_stage', stage, ...game });
  }

  startTournament(): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_start' });
  }

  skipMatch(level: number, index: number, team?: number): void {
    this.send({ type: 'tournament_skip', level, index, ...(team === undefined ? {} : { team }) });
  }

  /** Take a seat in your team's match; its room comes as a room update. */
  enterMatch(avatar: Avatar): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_enter', avatar });
  }

  watchMatch(level: number, index: number): void {
    this.tournamentNotice = null;
    this.send({ type: 'tournament_watch', level, index });
  }

  createRoom(options: CreateRoomOptions): void {
    const { look = {}, ...room } = options;
    this.nameError = null;
    this.send({ type: 'create_room', ...room, ...look, password: options.password || undefined, roomName: options.roomName?.trim() || undefined });
  }

  /** Host only: how the waiting room shows up in the lobby. Nobody has to confirm again. */
  setRoomLook(look: RoomLook): void {
    this.send({ type: 'set_room', look });
  }

  joinRoom(roomId: string, name: string, password?: string, avatar?: Avatar, spectate = false): void {
    this.nameError = null;
    this.send({ type: 'join_room', roomId, name, password: password || undefined, avatar, ...(spectate ? { spectate } : {}) });
  }

  /** Your symbol in the game, while the room waits. Nobody has to confirm again. */
  setAvatar(avatar: Avatar): void {
    this.send({ type: 'set_avatar', avatar });
  }

  /** Your name in the room, while it waits. The relay answers a refused one with an error notice. */
  setName(name: string): void {
    this.nameError = null;
    this.send({ type: 'set_name', name });
  }

  setReady(ready: boolean): void {
    this.send({ type: 'ready', ready });
  }

  /** Host only: change the rules of the waiting room, and with them the game if one is given. */
  setRules(rules: RoomRules, gameMode?: AnyGameMode): void {
    this.send({ type: 'set_rules', rules, ...(gameMode ? { gameMode } : {}) });
  }

  /** Host only: turn the waiting room into a team room or back into a free for all. */
  setRoomMode(mode: RoomMode): void {
    this.send({ type: 'set_mode', mode });
  }

  /** Pick your own team while the team room waits. */
  setTeam(team: 0 | 1): void {
    this.send({ type: 'set_team', team });
  }

  /** Host only: deal everybody back out to the two teams. */
  resetTeams(): void {
    this.send({ type: 'reset_teams' });
  }

  /** Host only, while the room waits: seat a CPU. Everybody confirms again. */
  addCpu(level: NetworkCpuLevel, team?: 0 | 1): void {
    this.send({ type: 'add_cpu', level, team });
  }

  /** Host only, while the room waits: change a CPU seat's level or team. */
  setCpu(playerId: number, change: { level?: NetworkCpuLevel; team?: 0 | 1 }): void {
    this.send({ type: 'set_cpu', playerId, ...change });
  }

  /** Host only, while the room waits: take a CPU seat away. */
  removeCpu(playerId: number): void {
    this.send({ type: 'remove_cpu', playerId });
  }

  startGame(): void {
    this.send({ type: 'start_game' });
  }

  /** Says something to the room. */
  sendChat(text: string): void {
    const trimmed = text.trim();
    if (trimmed && this.canChat) this.send({ type: 'chat', text: trimmed });
  }

  /** Host only: end the game and bring everybody back to the room's lobby. The room's reply ends the match on every screen, ours included. */
  endGame(): void {
    if (this.isHost && this.match) this.send({ type: 'end_game' });
  }

  /** Leave the room (and any running game) but stay connected to the lobby. */
  leaveRoom(): void {
    if (this.room) this.send({ type: 'leave_room' });
    this.forgetSeat();
    this.room = null;
    this.clearChat();
    this.rooms = [];
    this.roomListLoaded = false;
    this.notice = null;
    this.dropMatch();
    this.emit();
  }

  disconnect(): void {
    // Say so: otherwise the relay holds the seat of a running game for a while, in case we come back.
    if (this.room) this.send({ type: 'leave_room' });
    this.forgetSeat();
    this.client.close();
    this.forgetPass();
    this.connected = false;
    this.connectFailed = false;
    // The token stays: the tournament goes on without this browser, which can come back to it.
    this.tournament = null;
    this.room = null;
    this.clearChat();
    this.rooms = [];
    this.roomListLoaded = false;
    this.notice = null;
    this.dropMatch();
    this.emit();
  }

  /**
   * Ask the relay for a fresh room list after a recoverable list error. From a waiting room it asks for the list there: the relay then sends every
   * change of it until `stopRooms`, until the room starts a game or until the player leaves; the list that was shown stays until the answer.
   * Anywhere else in a room it asks for nothing.
   */
  requestRooms(): void {
    if (!this.connected) return;
    const room = this.current;
    if (room) {
      if (!this.inWaitingRoom) return;
      if (this.listing?.state !== 'live') this.listing = { room: room.id, state: 'asked' };
      this.send({ type: 'lobby' });
      this.emit();
      return;
    }
    this.notice = null;
    this.roomListLoaded = false;
    this.send({ type: 'lobby' });
    this.emit();
  }

  /** The player has no use for the room list in this room any more: the relay stops sending it. Nothing happens when it was not asked for. */
  stopRooms(): void {
    if (this.dropListing()) this.emit();
  }

  /** Forgets the request for the list from the room, and tells the relay unless it answered that it keeps no list there. True when there was one. */
  private dropListing(): boolean {
    const listing = this.listing;
    this.listing = null;
    if (!listing || listing.room !== this.current?.id) return false;
    if (listing.state !== 'once' && this.connected) this.send({ type: 'lobby_stop' });
    return true;
  }

  // ————————————————————————————— Playing —————————————————————————————

  /** A local aim/fire input. The host applies it directly; a guest applies it optimistically and tells the host. */
  input(input: ClientInput): void {
    const match = this.match;
    if (!match) return;
    // The stands may bet, root for a ship and cheer it on, and nothing else, as the shot-down do. Remember a bet on
    // this screen at once (the host settles it from its own copy); the host's state brings the UFO and the cheer.
    if (this.isSpectator) {
      if (input.kind === 'bet' && match.placeBet(this.you.spectatorId ?? -1, input.pick, input.stake ?? 0, true)) this.send({ type: 'input', input });
      else if (input.kind === 'fan' || input.kind === 'cheer') this.send({ type: 'input', input });
      return;
    }
    if (match.pause) return;
    const id = this.you.playerId;
    if (this.isHost) {
      this.applyInput(match, id, input);
      return;
    }
    if (input.kind === 'adjust' || input.kind === 'aim') {
      // Move our own aim at once instead of waiting for the host's round trip; it is sent in the next sync tick.
      if (!match.canAim(id)) return;
      this.applyInput(match, id, input);
      this.aimDirty = true;
      return;
    }
    if (input.kind === 'bet') {
      // Remember the bet on this screen at once; the host settles it from its own copy.
      if (!match.placeBet(id, input.pick, input.stake ?? 0)) return;
    } else if (input.kind === 'fan' || input.kind === 'cheer' || input.kind === 'call') {
      // The fans are the host's: its state brings the pod over and the cheer back, a moment later.
    } else {
      this.flushAim();
    }
    this.send({ type: 'input', input });
  }

  /** Next round or rematch: the host's call alone, everybody else follows its state. The killcam is put to a vote. */
  advance(): void {
    if (!this.match || this.isSpectator) return;
    if (this.match.phase === 'killcam') this.input({ kind: 'skip' });
    else if (this.isHost) this.match.advance();
  }

  /** Call every frame while an online match is on screen. */
  update(dt: number): void {
    const match = this.match;
    if (!match) return;
    if (!this.isHost) match.extrapolate(dt);
    // A guest hears the host about 30 times a second. Hearing nothing for long, while the host is still
    // there, means this connection died quietly: connect again instead of waiting for the browser to notice.
    // The stands have no seat to take back, so they are not asked to; a closed socket still ends their visit.
    if (!this.isHost && !this.isSpectator && !this.reconnecting && this.room?.players[0]?.connected !== false) {
      this.silence += dt;
      if (this.silence > SILENCE_LIMIT) {
        this.silence = 0;
        this.client.drop?.();
      }
    }
    this.syncElapsed += dt;
    if (this.syncElapsed < SYNC_INTERVAL) return;
    this.syncElapsed %= SYNC_INTERVAL;
    if (this.isHost) this.sendState(match);
    else this.flushAim();
  }

  /** The host's patch of the game since the last one, with the events in between. */
  private sendState(match: NetMatch): void {
    this.lastStateAt = Date.now();
    const events = this.pendingEvents.splice(0);
    const seq = this.seq + 1;
    try {
      const snapshot = match.snapshot();
      // A mode that keeps shots from some seat: the public frame holds the shots every seat may have, the others are sent to each seat that may.
      const shots = this.secretMode ? this.shotViews(match, snapshot) : null;
      this.send({ type: 'state', seq, patch: this.encoder.encode(shots ? { ...snapshot, ...shots.public } : snapshot), events });
      this.seq = seq;
      if (this.secretMode) this.sendSeatStates(match, seq, shots);
    } catch (error) {
      // A failed patch may have advanced the encoder's deltas; restart from a full snapshot.
      this.resetEncoder();
      this.pendingEvents.unshift(...events);
      console.error('Could not encode game state', error);
    }
  }

  /** The people at the table that are sent a frame of their own: not the host, who has the match, a CPU or a seat that has left. */
  private seatsAtTable(match: NetMatch): number[] {
    return (this.room?.players ?? []).filter((seat) => seat.id !== 0 && !seat.cpu && !seat.left && match.players[seat.id]).map((seat) => seat.id);
  }

  /**
   * The shots of this frame as each seat may have them (`Match.mayHaveShot`), or null when every seat may have every one, which is all a mode
   * that does not say gets. `public` holds the shots that every seat may have, and is what the stands and every seat are sent in the public
   * frame; a seat that may have more than that is given the shots it may have in a frame of its own (`seats`). Nothing here changes the match.
   */
  private shotViews(match: NetMatch, snapshot: ShotsOfSnapshot): { public: ShotsOfSnapshot; seats: Map<number, ShotsOfSnapshot> } | null {
    const owners = shotOwners(snapshot);
    const seats = this.seatsAtTable(match);
    if (!owners.size || !seats.length) return null;
    const may = new Map<number, Set<number>>();
    for (const seat of seats) {
      const own = new Set<number>();
      for (const owner of owners) {
        try {
          if (match.mayHaveShot(seat, owner)) own.add(owner);
        } catch (error) {
          console.error('Match.mayHaveShot failed:', error);
        }
      }
      may.set(seat, own);
    }
    const everyone = new Set([...owners].filter((owner) => seats.every((seat) => may.get(seat)!.has(owner))));
    if (everyone.size === owners.size) return null;
    const views = new Map<number, ShotsOfSnapshot>();
    for (const seat of seats) {
      const own = may.get(seat)!;
      // A seat that may have no more than the stands do needs no frame of its own.
      if ([...own].some((owner) => !everyone.has(owner))) views.set(seat, onlyShotsOf(snapshot, own));
    }
    return { public: onlyShotsOf(snapshot, everyone), seats: views };
  }

  /**
   * The host gives every person at the table the part of the state that is theirs alone, in a frame of its own that the relay hands to
   * that seat's connection and nobody else's (`seat_state`). It follows the public frame of the same sequence, and only what changed is sent:
   * a seat whose part was made public, or taken away, is sent `null` once. The host's own seat has the whole match and is sent nothing.
   * The same frame carries the change in the shots the seat is sent in place of the public ones, when the mode withholds shots (`shots`).
   */
  private sendSeatStates(match: NetMatch, seq: number, shots: { seats: Map<number, ShotsOfSnapshot> } | null): void {
    for (const seat of this.room?.players ?? []) {
      if (seat.id === 0 || seat.cpu || seat.left || !match.players[seat.id]) continue;
      const frame: { type: 'seat_state'; seq: number; seat: number; state?: unknown; shots?: StatePatch | null } = { type: 'seat_state', seq, seat: seat.id };
      let state: unknown = null;
      try {
        state = match.seatState(seat.id) ?? null;
      } catch (error) {
        console.error('Match.seatState failed:', error);
      }
      const json = JSON.stringify(state) ?? 'null';
      if ((this.seatSent.get(seat.id) ?? 'null') !== json) {
        frame.state = state;
        this.seatSent.set(seat.id, json);
      }
      const own = shots?.seats.get(seat.id);
      if (own) {
        const encoder = this.shotsSent.get(seat.id) ?? new SnapshotEncoder();
        this.shotsSent.set(seat.id, encoder);
        const patch = encoder.encode(own);
        if (Object.keys(patch).length) frame.shots = patch;
        this.shotsTold.add(seat.id);
      } else if (this.shotsTold.delete(seat.id)) {
        this.shotsSent.delete(seat.id);
        frame.shots = null;
      }
      if ('state' in frame || 'shots' in frame) this.send(frame);
    }
  }

  /** The next frame is a complete one: the public state again from nothing, and every seat's own part with it. */
  private resetEncoder(): void {
    this.encoder = new SnapshotEncoder();
    this.seatSent.clear();
    this.shotsSent.clear();
  }

  /**
   * A hidden tab stops drawing frames, so a host in the background would fall silent and every guest would
   * take that for a dead connection. Timers still tick there (about once a second): keep the guests posted.
   */
  private startHeartbeat(match: NetMatch): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      if (this.match === match && Date.now() - this.lastStateAt >= HEARTBEAT_MS) this.sendState(match);
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  // ————————————————————————————— Messages —————————————————————————————

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'lobby_update':
        this.rooms = message.rooms;
        this.relaySeats = Number.isInteger(message.maxSeats) ? Math.min(SEAT_CEILING, Math.max(2, message.maxSeats!)) : DEFAULT_SEATS;
        this.roomListLoaded = true;
        if (message.passes && !this.takesPasses) {
          this.takesPasses = true;
          this.showPass();
        }
        // The answer to a request from a room says whether the relay goes on sending: one that does not has no `live`, and needs no `lobby_stop`.
        if (this.listing?.state === 'asked' && this.listing.room === this.current?.id) this.listing.state = message.live ? 'live' : 'once';
        break;
      case 'pass':
        this.passSeats = Number.isInteger(message.maxSeats) ? Math.min(SEAT_CEILING, Math.max(2, message.maxSeats)) : 0;
        break;
      // Nothing the player has to read: the form offers fewer seats.
      case 'pass_refused':
        this.passSeats = 0;
        console.warn(`The relay did not take the pass (${message.reason})`);
        break;
      case 'room_update':
        // Any room up to the ceiling is shown and played here, whatever this build's own limit (`seatLimit` is for the rooms it opens). One past it cannot be: the lobby does not offer it, a code or an invite can still lead to it.
        if (message.room.maxPlayers > SEAT_CEILING) {
          this.leaveRoom();
          this.notice = ROOM_TOO_BIG;
          this.emit();
          break;
        }
        if (message.room.id !== this.chatRoom) {
          // A different room: its talk starts from nothing.
          this.chat = [];
          this.chatTotal = 0;
          this.chatRoom = message.room.id;
        }
        this.room = message.room;
        // A game or a tournament's match is no place for the list: the relay stops sending it there, and the player asks again when the room waits.
        if (this.listing && (message.room.status !== 'waiting' || message.room.tournament)) this.dropListing();
        this.you = message.you;
        this.notice = message.notice ?? null;
        if (message.you.token) this.token = message.you.token;
        if (this.reconnecting) this.resumed();
        // In a game nobody reads the notice ("Anna lost the connection", "Anna is back"): the chat says it.
        if (this.match && message.notice) this.say(message.notice);
        // The room went back to waiting under a running game (somebody left): the game is over.
        if (this.match && message.room.status === 'waiting') this.endMatch();
        else if (this.match && this.isHost) {
          // The others play on without whoever left (the ship goes) or dropped out (the ship stays, the turns pass it by);
          // the host's game says so on every screen.
          for (const p of message.room.players) {
            if (p.left) this.match.removePlayer(p.id);
            else this.match.setAway(p.id, p.connected === false);
          }
          // The host keeps the stands' accounts: people come and go, the points stay.
          this.match.crowdChanged(message.room.spectators ?? []);
        }
        break;
      case 'game_start':
        this.startMatch(message);
        break;
      case 'rematch':
        if (this.rematchAsked !== message.seed) break;
        this.rematchAsked = null;
        this.match?.rematch(message.seed);
        break;
      case 'input':
        if (!this.match || !this.isHost) break;
        if (message.spectator) {
          if (message.input.kind === 'bet') this.match.placeBet(message.from, message.input.pick, message.input.stake ?? 0, true);
          else if (message.input.kind === 'fan') this.match.follow(message.from, message.input.pick, true);
          else if (message.input.kind === 'cheer') this.match.cheerOn(message.from, true);
        } else this.applyInput(this.match, message.from, message.input);
        break;
      case 'keyframe':
        // Somebody came in mid-game and has nothing to apply our patches to: start over with a full one.
        if (this.isHost) this.resetEncoder();
        break;
      case 'state':
        this.silence = 0;
        this.applyState(message);
        break;
      case 'seat_state':
        this.applySeatState(message);
        break;
      case 'secret':
        this.takeSecret(message);
        break;
      case 'chat':
        this.chat = [...this.chat, { id: message.id, name: message.name, spectator: message.spectator, text: message.text }].slice(-CHAT_KEEP);
        this.chatTotal++;
        break;
      case 'room_closed':
        this.forgetSeat();
        this.room = null;
        this.clearChat();
        this.notice = message.message;
        if (this.match) this.endMatch();
        break;
      case 'tournament': {
        const { type: _type, ...view } = message;
        this.tournament = view;
        this.tournamentNotice = null;
        this.keepTournamentToken(view.you.token);
        break;
      }
      case 'tournament_patch': {
        const { type: _type, ...patch } = message;
        const view = applyTournamentPatch(this.tournament, patch);
        if (!view) break;
        this.tournament = view;
        this.tournamentNotice = null;
        if (patch.you) this.keepTournamentToken(view.you.token);
        break;
      }
      case 'tournament_resume_failed':
        clearTournamentToken();
    this.keptTournamentToken = null;
        this.tournament = null;
        break;
      case 'tournament_left':
        this.tournament = null;
        break;
      case 'tournament_closed':
        clearTournamentToken();
    this.keptTournamentToken = null;
        this.tournament = null;
        this.tournamentNotice = message.message;
        break;
      case 'badge_refused':
        // A decoration: nothing the player has to read.
        console.warn('The relay did not take this badge (is it in EXTRA_BADGES?)');
        break;
      case 'resume_failed':
        // The seat was given up while we were away: the game is over for us, as it would have been.
        this.forgetSeat();
        this.room = null;
        this.clearChat();
        this.rooms = [];
        this.notice = message.message;
        if (this.match) this.endMatch();
        this.send({ type: 'lobby' });
        break;
      case 'error': {
        // A refused rematch can be asked for again.
        this.rematchAsked = null;
        // The pass ran out since the relay answered it: offer no more than the relay just said.
        if (SEATS_HERE.test(message.message)) this.passSeats = 0;
        // Said in the chat, not in the lobby's status line: "you are writing too fast" is about the chat, and nobody reads the notice in a game.
        const aboutChat = message.message === CHAT_TOO_FAST;
        if (aboutChat || this.match) this.say(message.message);
        if (!(aboutChat && this.room)) this.notice = message.message;
        if (this.tournament && !this.room) this.tournamentNotice = message.message;
        this.nameError = message.field === 'name' ? message.message : null;
        this.nameOffer = message.field === 'name' && message.suggestion ? message.suggestion : null;
        this.passwordError = message.field === 'password' ? message.message : null;
        break;
      }
      case 'closed':
        this.connected = false;
        this.forgetPass();
        this.tournament = null;
        // A seated player in a room keeps the room and the match and tries to come back to the seat.
        if (this.token && this.room && !this.isSpectator && this.client.address) {
          if (!this.reconnecting) this.lostAt = Date.now();
          this.reconnecting = true;
          this.silence = 0;
          this.notice = 'Connection lost – reconnecting…';
          void this.reconnect();
          break;
        }
        this.room = null;
        this.clearChat();
        this.rooms = [];
        this.roomListLoaded = false;
        this.notice = message.message;
        if (this.match) this.endMatch();
        break;
    }
    this.emit();
  }

  private startMatch(message: GameStart): void {
    const match = netMatch({ ...message, players: message.players.map((p) => ({ cpu: p.cpu, team: p.team, name: p.name, avatar: p.avatar, badge: p.badge })) }, this.hooks.settings(), { online: true, follower: !this.isHost });
    if (!match) return;
    // In the stands there is no ship to be: the match is seen from nowhere in particular.
    match.viewer = this.isSpectator ? null : this.you.playerId;
    match.spectatorId = this.isSpectator ? (this.you.spectatorId ?? null) : null;
    match.canAdvance = this.isHost;
    if (this.isHost) match.crowd.sync(this.room?.spectators ?? []);

    this.resetSync();
    this.secretMode = keepsSecrets(message.gameMode);
    // A seat's secret goes to the host through the relay; the host's own goes straight to its match, and no relay is asked.
    match.secretOut = (value) => {
      if (this.match !== match) return;
      if (this.isHost) this.takeSecret({ type: 'secret', from: this.you.playerId, value });
      else this.send({ type: 'secret', value });
    };
    this.rematchAsked = null;
    this.match?.dispose();
    this.match = match;
    if (this.isHost) {
      match.on((event) => {
        this.pendingEvents.push(event);
        if (event.type === 'roundEnd') {
          // A game that keeps secrets also tells what its seats answered, now that the round has shown what the mode means to show.
          const secrets = this.secretMode ? match.takeSecrets(match.round) : undefined;
          this.send({ type: 'round_stats', ...roundReport(match), ...(secrets ? { secrets } : {}) });
        }
        // A tournament's match is decided by its game: the team ahead wins (on a tie, the ranking's first).
        if (event.type === 'gameOver' && this.room?.tournament) {
          const team = match.teamRanking()[0]?.team;
          if (team === 0 || team === 1) this.send({ type: 'match_result', team });
        }
      });
      match.onTurnEnd(() => this.send({ type: 'turn_stats', ...turnReport(match) }));
      // The relay writes a rematch down as a game of its own: it has to agree before the first report (a tournament's match has none).
      match.askRematch = (seed) => {
        if (this.rematchAsked !== null || this.room?.tournament) return;
        this.rematchAsked = seed;
        this.send({ type: 'rematch', seed });
      };
      match.onSeatChange((change) => this.send({ type: 'seat_stats', ...change }));
      this.speakForCpus(match);
      this.startHeartbeat(match);
    }
    this.hooks.matchStarted(match);
  }

  /** The host's CPUs talk back: a taunt for a near miss, a kill, a death, said in the host's language as that seat's chat line. */
  private speakForCpus(match: NetMatch): void {
    const banter = new Banter();
    match.onBanter((cue) => {
      const speaker = match.players[cue.player];
      if (!speaker?.cpu) return;
      const other = cue.other === null ? undefined : match.players[cue.other];
      const text = banter.line(speaker.cpu, cue, other?.name ?? '', Date.now());
      if (!text) return;
      // A beat after the shot, as if it had to think of something.
      setTimeout(() => {
        if (this.match === match && this.isHost) this.send({ type: 'cpu_chat', playerId: cue.player, text });
      }, 600 + Math.random() * 900);
    });
  }

  private applyInput(match: NetMatch, id: number, input: ClientInput): void {
    // The host's pause holds everything: an input that was on its way when it began is dropped.
    if (match.pause) return;
    if (input.kind === 'adjust') match.adjustPlayer(id, input.dAngle, input.dPower);
    else if (input.kind === 'aim') match.setPlayerAim(id, input.angle, input.power);
    // The announcement of a Mayhem round is the host's to dismiss; a guest's fire key does nothing until the ships are free.
    else if (input.kind === 'fire') {
      if (!match.revealing || id === this.you.playerId) match.commitPlayer(id);
    }
    else if (input.kind === 'power') match.usePowerUp(id);
    else if (input.kind === 'cancel') match.cancelPlacement(id);
    else if (input.kind === 'bet') match.placeBet(id, input.pick, input.stake ?? 0);
    else if (input.kind === 'fan') match.follow(id, input.pick);
    else if (input.kind === 'cheer') match.cheerOn(id);
    else if (input.kind === 'call') match.callShot(id, input.call);
    else if (input.kind === 'skipRound') match.requestSkipRound(id);
    else if (input.kind === 'skipVote') match.voteSkipRound(id, input.yes);
    else match.voteSkip(id);
  }

  /**
   * Guest: this seat's own part of the state. The relay hands it to this connection alone, so it is ours by the way it came; a frame that names
   * another seat is dropped all the same. The match keeps it in a field of its own: the public snapshot is applied without it, and may be
   * applied before it or after. The shots this seat is sent in place of the public ones come the same way, and are put into the snapshot.
   */
  private applySeatState(message: Extract<ServerMessage, { type: 'seat_state' }>): void {
    const match = this.match;
    if (!match || this.isHost || this.isSpectator || message.seat !== this.you.playerId || message.seq < this.seatSeq) return;
    this.seatSeq = message.seq;
    if ('state' in message) {
      try {
        match.restoreSeatState(message.state ?? null);
      } catch (error) {
        console.error('Match.restoreSeatState failed:', error);
      }
    }
    if ('shots' in message) this.applySeatShots(match, message.shots ?? null);
  }

  /**
   * Guest: the change in the shots this seat is sent, or `null` for the public ones again. The frame comes after the public one it belongs to, so
   * the snapshot that was just restored is restored again with the shots in it.
   */
  private applySeatShots(match: NetMatch, patch: StatePatch | null): void {
    if (patch === null) {
      this.shotsDecoder = new SnapshotDecoder();
      this.ownShots = null;
    } else {
      this.ownShots = this.shotsDecoder.merge(patch) as unknown as ShotsOfSnapshot;
    }
    if (this.publicSnapshot) this.restoreFrom(match, this.withOwnShots(this.publicSnapshot));
  }

  /** The public snapshot with this seat's own shots in the place of the public ones. A volley of another flight is not put in (the frame is a moment late). */
  private withOwnShots(snapshot: Record<string, unknown>): Record<string, unknown> {
    const own = this.ownShots;
    if (!own) return snapshot;
    const volley = snapshot.volley as ShotsOfSnapshot['volley'] | undefined;
    return { ...snapshot, trails: own.trails ?? snapshot.trails, volley: own.volley && volley && own.volley.id === volley.id ? own.volley : snapshot.volley };
  }

  /** Host: a seat's secret answer, for the mode to take in. The relay told nobody else it was sent. */
  private takeSecret(message: Extract<ServerMessage, { type: 'secret' }>): void {
    const match = this.match;
    if (!match || !this.isHost || !Number.isInteger(message.from) || !match.players[message.from]) return;
    try {
      match.hearSecret(message.from, message.value);
    } catch (error) {
      console.error('Match.receiveSecret failed:', error);
    }
  }

  private applyState(message: Extract<ServerMessage, { type: 'state' }>): void {
    const match = this.match;
    if (!match || this.isHost || message.seq <= this.lastSeq) return;
    this.lastSeq = message.seq;
    const snapshot = this.decoder.apply(message.patch);
    if (!snapshot) return;

    const previousPhase = match.phase;
    this.publicSnapshot = snapshot;
    this.restoreFrom(match, this.withOwnShots(snapshot));
    for (const event of message.events) {
      if (!isEventForMatch(event, match.players.length)) continue;
      try {
        match.applyRemoteEvent(event);
      } catch {
        // A malformed remote event must not break the client's render/update loop.
      }
    }
    if (previousPhase === 'gameOver' && match.phase !== 'gameOver') this.hooks.matchRestarted();
  }

  /** Guest: the host's snapshot is the match's now. */
  private restoreFrom(match: NetMatch, snapshot: Record<string, unknown>): void {
    // Our own aim is ahead of the host's copy; don't let a snapshot drag the crosshair back.
    const id = this.you.playerId;
    const own = match.canAim(id) ? { angle: match.players[id].angle, power: match.players[id].power } : null;
    match.restoreSnapshot(snapshot as unknown as ClassicSnapshot & HorizonSnapshot);
    if (own && match.canAim(id)) Object.assign(match.players[id], own);
  }

  private flushAim(): void {
    const match = this.match;
    if (!match || !this.aimDirty) return;
    this.aimDirty = false;
    const player = match.players[this.you.playerId];
    this.send({ type: 'input', input: { kind: 'aim', angle: player.angle, power: player.power } });
  }

  // ————————————————————————————— Plumbing —————————————————————————————

  private say(text: string): void {
    this.chat = [...this.chat, { id: -1, name: '', spectator: false, text, system: true }].slice(-CHAT_KEEP);
    this.chatTotal++;
  }

  private forgetSeat(): void {
    this.token = null;
    this.reconnecting = false;
  }

  /** Connects again with growing pauses until the seat is ours or the relay would have given it up. */
  private async reconnect(): Promise<void> {
    if (this.reconnectLoop) return;
    this.reconnectLoop = true;
    try {
      const resumeWindowMs = this.isHost ? HOST_RESUME_WINDOW_MS : RESUME_WINDOW_MS;
      for (let attempt = 0; this.reconnecting && Date.now() - this.lostAt < resumeWindowMs; attempt++) {
        try {
          await this.client.connect();
        } catch {
          await new Promise((resolve) => setTimeout(resolve, RESUME_RETRY_MS[Math.min(attempt, RESUME_RETRY_MS.length - 1)]));
          continue;
        }
        if (!this.reconnecting || !this.token) return;
        this.connected = true;
        // The answer is a room update (the seat is back) or `resume_failed`; `reconnecting` stays on until then.
        // Before the resume, so that the seat comes back with the badge worn now.
        this.sendWornBadge();
        this.send({ type: 'resume', token: this.token });
        this.resumeTournament();
        return;
      }
      if (this.reconnecting) this.giveUp();
    } finally {
      this.reconnectLoop = false;
    }
  }

  /** Back in the seat: the host starts its sync over with a complete frame, a guest gets one asked for. */
  private resumed(): void {
    this.reconnecting = false;
    // The relay's request for the list belonged to the connection that dropped.
    this.listing = null;
    this.silence = 0;
    if (this.isHost) this.resetEncoder();
    this.emit();
  }

  /** The relay could not be reached in time: what a lost connection used to mean at once. */
  private giveUp(): void {
    this.forgetSeat();
    this.connected = false;
    this.room = null;
    this.clearChat();
    this.rooms = [];
    this.notice = `Connection to ${this.client.address} was lost.`;
    if (this.match) this.endMatch();
    this.emit();
  }

  private clearChat(): void {
    this.chat = [];
    this.chatTotal = 0;
    this.chatRoom = null;
  }

  private endMatch(): void {
    this.dropMatch();
    this.hooks.matchEnded();
  }

  private dropMatch(): void {
    this.stopHeartbeat();
    this.match?.dispose();
    this.match = null;
    this.resetSync();
  }

  private resetSync(): void {
    this.resetEncoder();
    this.seatSeq = -1;
    this.shotsTold.clear();
    this.ownShots = null;
    this.shotsDecoder = new SnapshotDecoder();
    this.publicSnapshot = null;
    this.secretMode = false;
    this.decoder = new SnapshotDecoder();
    this.pendingEvents.length = 0;
    this.seq = 0;
    this.lastSeq = -1;
    this.syncElapsed = 0;
    this.aimDirty = false;
  }

  private send(message: Parameters<Transport['send']>[0]): void {
    try {
      this.client.send(withOwnCosmetics(message));
    } catch {
      // The transport reports a dead connection with a 'closed' message.
    }
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

function isEventForMatch(event: import('../game').GameEvent, playerCount: number): boolean {
  const inRange = (id: number) => Number.isSafeInteger(id) && id >= 0 && id < playerCount;
  switch (event.type) {
    case 'turn': case 'lock': case 'fire': case 'impact': case 'fizzle': case 'style': case 'pickup': case 'teleport': case 'blackhole': case 'planetKiller': case 'nebula': case 'wormhole': case 'defense': case 'antigravity': case 'defenseFire': case 'defenseMiss': case 'defenseWrecked': case 'shotdown': case 'multiKill': case 'bonus': case 'split': case 'armed': case 'blast':
      return inRange(event.player);
    case 'warning':
      return inRange(event.player) && inRange(event.ship);
    case 'explode': case 'shield':
      return inRange(event.ship);
    case 'clash': case 'fusion':
      return event.players.every(inRange);
    case 'supernova':
      return event.ships.length <= playerCount && event.ships.every((s) => inRange(s.ship));
    case 'kill':
      return inRange(event.record.victim) && (event.record.killer === null || inRange(event.record.killer));
    default:
      return true;
  }
}
