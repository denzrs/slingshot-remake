import type { AnyGameMode } from './modes';

/** A size of the play field, in field units. */
export interface FieldSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The logical play field: physics runs in these units, rendering scales to the window. It is the size of a match unless a build
 * asks for a bigger one (`setFieldSize`); whatever shows or checks a match reads the size from its `world`.
 */
export const FIELD = { width: 1280, height: 800 } as const;
/** The biggest field a build can ask for. */
export const FIELD_MAX = { width: 1920, height: 1200 } as const;
/** A field is 16:10 and grows in these steps of its width, so that both sides stay whole cells of the dark matter (10 units). */
const FIELD_STEP = 80;

/** Whether a match can be played on this size. */
export const isFieldSize = (width: unknown, height: unknown): boolean =>
  typeof width === 'number' && width >= FIELD.width && width <= FIELD_MAX.width && width % FIELD_STEP === 0 && height === (width / 8) * 5;

/**
 * The field size closest to `size` that a match can be played on: the smallest one that holds it, inside `FIELD` to `FIELD_MAX`.
 * `FIELD` for none, and for one that is no number.
 */
export function fitFieldSize(size: FieldSize | null | undefined): FieldSize {
  if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)) return FIELD;
  const needed = Math.max(size.width, (size.height * 8) / 5);
  const width = Math.min(FIELD_MAX.width, Math.max(FIELD.width, Math.ceil(needed / FIELD_STEP) * FIELD_STEP));
  return width === FIELD.width ? FIELD : { width, height: (width / 8) * 5 };
}

/**
 * How much longer the sides of a field are than `FIELD`'s (1 on the usual one). What is laid out as a distance over the field
 * grows by it: a Solar System's orbits, storm and red giant, and Event Horizon's hole with its pull inwards.
 */
export const fieldGrowth = ({ height }: FieldSize): number => height / FIELD.height;

type FieldChoice = (match: { mode: AnyGameMode; ships: number }) => FieldSize | null;
let fieldChoice: FieldChoice | null = null;

/** Sets how big the field of a match is, by its mode and its number of ships: once, before the game starts. `null` takes it back. */
export function setFieldSize(choose: FieldChoice | null): void {
  fieldChoice = choose;
}

/** The field a match of this mode with this many ships is played on in this build (`setFieldSize`). */
export const fieldSizeFor = (mode: AnyGameMode, ships: number): FieldSize => fitFieldSize(fieldChoice?.({ mode, ships }));

/** What the edge of the field does to a shot: lets it fly out and lose itself (void), throws it back (wall), or closes the field into a loop, so it comes out on the opposite side. */
export const EDGE_MODES = ['void', 'wall', 'loop'] as const;
export type EdgeMode = (typeof EDGE_MODES)[number];
export const isEdgeMode = (value: unknown): value is EdgeMode => EDGE_MODES.some((mode) => mode === value);

/**
 * A shot that leaves a loop's field flies on this far (field units) beyond the edge, where it is carried across: it is gone
 * there and comes out the same distance beyond the opposite edge. The strip between edge and that line is empty space: only
 * gravity reaches it.
 */
export const LOOP_MARGIN = 28;

/**
 * Anomalies: rules that each turn one law of the flight round, for the whole match, on top of the mode and its
 * rules. Any of them can be on at once. In this order they are listed, kept and sent over the wire.
 * - `trickShots` (Trick Shots Only): a shot kills only once it is armed, by a bounce, a wormhole, a loop's edge or a swing-by.
 * - `pinball`: planets throw shots back instead of stopping them.
 * - `fuse` (Zeitzünder): every shot goes off where it is when its fuse burns down, and takes the ships close by with it.
 * - `fusion`: two shots that meet melt into one, which both shooters own.
 * - `whiteHole`: black holes return shots through a random edge.
 * - `unstable`: impacts crack planets until they shatter; smaller bodies take fewer hits.
 * - `darkMatter`: the field is dark for everyone, planets and ships included; each shot clears it only for the one who fired it.
 *   Only a picture: the flight plays as ever, so it is the one anomaly that is not part of a flight's rules.
 */
export const ANOMALIES = ['trickShots', 'pinball', 'fuse', 'fusion', 'whiteHole', 'unstable', 'darkMatter'] as const;
export type Anomaly = (typeof ANOMALIES)[number];
export const isAnomaly = (value: unknown): value is Anomaly => ANOMALIES.some((anomaly) => anomaly === value);

export const ANOMALY = {
  /** Zeitzünder: each round the fuse burns between these shares of the shot time, drawn from the round's seed (so every client knows it). */
  FUSE_MIN: 0.25,
  FUSE_MAX: 0.5,
  /** Zeitzünder: a fuse never burns shorter than this, however short the shot time (s). */
  FUSE_FLOOR: 2,
  /** Zeitzünder: a blast takes every ship whose centre is this close. */
  BLAST_RADIUS: 48,
  /** Pinball: a shot that comes off the same planet more than this many times within BUMP_WINDOW seconds goes off on the spot: it is rattling on the rock (a slow shot can do it a thousand times). */
  BUMP_LIMIT: 5,
  BUMP_WINDOW: 1,
  /** Fusion: a melted shot is this much wider for the ships it hits (added to the ship's radius). */
  FUSED_REACH: 6,
  /** Fusion: the share of a kill (its points and extras) each owner of a melted shot gets. */
  FUSION_SHARE: 0.5,
  /** White Hole: a shot never comes back out of the edge slower than this (px/s), however deep the well it climbed out of. */
  WHITE_EXIT_MIN_SPEED: 160,
} as const;

/** How many ships a match and a room hold unless a build raises it (`setSeatLimit`). */
export const DEFAULT_SEATS = 6;
/** The most ships any build can hold: what the wire's seat lists are checked against. */
export const SEAT_CEILING = 10;

let seats = DEFAULT_SEATS;

/**
 * The most ships this build sets up, in a match of its own or a room it opens: `DEFAULT_SEATS` until a build that embeds the game
 * raises it, never above `SEAT_CEILING`. A relay seats what its operator allows (`MAX_SEATS`); for a new room, the smaller of the
 * two counts. It does not bound a room somebody else opened: every build joins and watches one of up to `SEAT_CEILING` seats.
 */
export const seatLimit = (): number => seats;

/** Sets `seatLimit()`: once, before the game starts. A number outside 2 to `SEAT_CEILING` is brought inside, a fraction rounded down. */
export function setSeatLimit(limit: number): void {
  seats = Number.isFinite(limit) ? Math.min(SEAT_CEILING, Math.max(2, Math.floor(limit))) : DEFAULT_SEATS;
}

export const PHYSICS = {
  /** Gravitational constant tuned so mid-sized planets bend a 50 % shot by roughly 20–40°. */
  G: 70,
  /** Fixed simulation step in seconds. Everything (game, CPU, killcam) uses the same step, so shots are deterministic. */
  DT: 1 / 240,
  /** Launch speed in px/s per power point (power 0–100). */
  SPEED_PER_POWER: 8,
  SHIP_RADIUS: 13,
  /** Distance from ship centre where the projectile spawns. */
  MUZZLE: 20,
  /** How far a shot may leave the field before it counts as lost (without reflecting edges). */
  OUT_MARGIN: 400,
  /** Two projectiles closer than this annihilate each other. */
  CLASH_RADIUS: 7,
} as const;

/** The wormhole power-up: two mouths that carry a shot from one to the other, in both directions. */
export const WORMHOLE = {
  /** A shot whose centre comes this close to a mouth is carried through. */
  RADIUS: 22,
  /** Two portals closer than this overlap, and cannot be placed: centre to centre, the ovals' full height. */
  GAP: 50,
  /** A portal is never set closer than this to another player's ship: centre to centre, as for a black hole. */
  PLAYER_GAP: 100,
  /**
   * The colour of a wormhole's portals: both portals of one wormhole share it, and each wormhole on the field has
   * its own, so which portals belong together can be seen at once. The palette starts over after the last.
   */
  COLORS: ['#4db8ff', '#ff9d3a', '#5cf08a', '#ff5cd0', '#ffe14d', '#a98bff'],
} as const;

/**
 * The planetary defense, in the manner of the Iron Dome: it covers a wide area round its turret, split into
 * three zones, and fires a missile at every enemy shot that flies into the area. The missile homes in on the
 * shot; where it catches it decides whether it hits: surely near the turret, by chance further out.
 */
export const DEFENSE = {
  /**
   * The zones, nearest the turret first. A zone reaches `reach` of the whole radius, and a missile that catches
   * its shot inside it hits with probability `chance`.
   */
  ZONES: [
    { reach: 0.4, chance: 1 },
    { reach: 0.65, chance: 0.5 },
    { reach: 1, chance: 0.25 },
  ],
  /**
   * The missile flies this many times as fast as the shot it chases (but never slower than `MISSILE_MIN_SPEED`, px/s),
   * so a hard shot cannot simply outrun it. It turns at most `MISSILE_TURN` rad/s when flying at `MISSILE_SPEED`
   * (px/s) and in proportion to its speed otherwise, so its turning circle is the same whatever it chases.
   */
  MISSILE_SPEED_RATIO: 2.5,
  MISSILE_MIN_SPEED: 300,
  MISSILE_SPEED: 1000,
  MISSILE_TURN: 9,
  /** The cannon plans as if a shot were this much further out than it is, so it aims well inside a zone rather than on its line. */
  PLAN_MARGIN: 1.15,
  /** It has caught the shot when it comes this close. */
  HIT_RADIUS: 9,
  /** It gives up after this long (s), or once it has strayed a good way past the area. */
  MISSILE_LIFE: 1.4,
  /**
   * The cannon's icon, which an armor-piercing shot wrecks by touching it, whoever's it is: a circle of radius
   * `CANNON_REACH` (px) round the turret's head, which sits `CANNON_HEAD` out from the surface. It covers the base plate and the barrel's root.
   */
  CANNON_HEAD: 8,
  CANNON_REACH: 15,
} as const;

/** Physics constants that only the nebula power-up uses. */
export const NEBULA = {
  /** Half a field across at most: a cloud big enough to fly through, small enough to miss. */
  RADIUS: 150,
  /** Velocity kept per physics step inside a cloud (compounding drag), so a shot slows hard without stopping. */
  DRAG: 0.995,
  /**
   * The slowest a shot may go inside a cloud (px/s). The drag may not take it below this, so a cloud can
   * never trap a shot: it always crawls out (or ends on something) instead of hanging there until it times out.
   */
  MIN_SPEED: 60,
  /** Gravity felt inside a cloud is this many times stronger, so shots bend into it. */
  GRAVITY: 1.7,
} as const;

export const PLASMA = {
  /** Share of every pull (planets and black holes) a plasma shot feels: it is hard to bend. A cloud neither deepens nor drags it. */
  GRAVITY: 0.4,
} as const;

export const AIM = {
  MIN_POWER: 0,
  MAX_POWER: 100,
  DEFAULT_POWER: 50,
  FIXED_POWER: 55,
  /** The choices for capping a shot's power, lowest first (the highest is no cap). */
  CAP_OPTIONS: [10, 20, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100] as readonly number[],
  /** The choices for the power every shot has when it is fixed: finer than the cap, so the classic 55 is one of them. */
  FIXED_OPTIONS: Array.from({ length: 19 }, (_, i) => 10 + i * 5) as readonly number[],
  /** [angle step in degrees, power step] per modifier. */
  STEPS: {
    normal: [1, 1],
    large: [10, 10],
    small: [0.1, 0.1],
    tiny: [0.01, 0.01],
  },
} as const;

/** The ends of a shot's power: what an aim is clamped to, apart from any cap the rules set. */
export const POWER_RANGE = { MIN: AIM.MIN_POWER, MAX: AIM.MAX_POWER } as const;

export const SCORING = {
  BASE: 1000,
  /** A defense's stray missile hitting an enemy: what its owner gets, in place of the base score. */
  COLLATERAL: 500,
  /** A defense shooting a shot down pays its owner this divided by the odds its missile had: 50 at a sure hit, 100 at one in two, 200 at one in four. */
  INTERCEPT: 50,
  /** Penalty for destroying your own ship. */
  SELF_HIT: 300,
  /** Classic: bonus for the last ship standing. */
  SURVIVOR: 250,
  /** Event Horizon: bonus per volley survived, and for the last ship in orbit. */
  VOLLEY_SURVIVED: 50,
  LAST_IN_ORBIT: 500,
  /** High-five: two shots meet in mid-air. Both shooters get the points — a teammate's missile pays more. Like the trick shots it only pays where they do. */
  HIGH_FIVE_ENEMY: 50,
  HIGH_FIVE_TEAMMATE: 100,
  /**
   * The kill chain: one shot that takes more than one ship in a volley (a splitter's forks, an armor-piercing
   * round going through hulls) pays a bonus for every enemy after the first. Indexed by the kill it pays for.
   */
  MULTI_KILL: [0, 0, 250, 500, 750, 1000] as readonly number[],
  /** The first enemy ship taken in a round. */
  FIRST_BLOOD: 100,
  /**
   * Shooting down the leader, alone in front when the volley went up, pays a share of the lead they had over the shooter,
   * nothing for a lead under the least. There is no cap: the further behind the shooter, the bigger the bounty.
   */
  BOUNTY_SHARE: 0.25,
  BOUNTY_MIN_LEAD: 100,
  /** Revenge: taking the enemy who shot your ship down in the round before — twice that on one who dominated you. */
  REVENGE: 200,
  /** Shutdown: taking a ship on a spree (two enemies or more this round) pays this for every enemy it has taken. */
  SHUTDOWN_PER_KILL: 100,
  /** Underdog: the ship alone in last place as the volley went up takes one above it — a share of the gap, as the bounty is of the lead. */
  UNDERDOG_SHARE: 0.2,
  UNDERDOG_MIN_GAP: 100,
  UNDERDOG_MAX: 500,
  /** Avenger (teams): taking the enemy who shot a teammate down earlier in the round. */
  AVENGER: 150,
  /** Posthumous: a kill landing after the shooter's own ship is gone. */
  POSTHUMOUS: 200,
  /** Domination: the same enemy shot down this many rounds running, this one included; it pays again every round the run goes on. */
  DOMINATION: 300,
  DOMINATION_ROUNDS: 3,
  /** Opener: a kill with the shooter's first shot of the round. */
  OPENER: 100,
  /** Taking the ship alone in last place as the volley went up pays only this share of the hit. */
  LAST_PLACE_HIT: 0.75,
  /** At the end of a round: winning it from alone in last place at its start. */
  COMEBACK: 300,
  /** Combo multipliers can't run away completely. */
  MAX_COMBO: 12,
} as const;

/** Fading trails: the choices for how long a finished shot's path lasts in seconds (0 = it stays), and the share of that time it stays fully visible before fading. */
export const TRAIL_FADE = { OPTIONS: [0, 1, 2, 4], HOLD: 0.4 };
/** Debris: how far the sparks of explosions and wreckage coast before their drag stops them — what each level multiplies the drag by. */
export const DEBRIS = { low: 1, medium: 0.5, high: 0.25 } as const;
export type Debris = keyof typeof DEBRIS;
/** How many finished trails each player keeps on screen: older ones are barely visible anyway, and every one is redrawn each frame. */
export const MAX_TRAILS_PER_PLAYER = 12;

/** "Sonnensystem" — a sun in the middle, planets and ships on orbits round it that turn on after every shot. */
export const SOLAR = {
  SUN_RADIUS: 44,
  SUN_MASS: 200_000,
  /** Where the system turns: the field's middle, a little low so the scoreboard along the top stays clear. */
  CENTER_Y_SHIFT: 25,
  /** The innermost and outermost orbit a body may take (distance from the sun's centre). */
  INNER_ORBIT: 84,
  OUTER_ORBIT: 335,
  /** The orbits are ellipses, this much wider than tall (the field is): an orbit's "radius" is its half-height. */
  STRETCH: 1.6,
  /** What was dropped off its orbit (a teleported ship, a pickup) is kept this far inside the field's edge, pushed along it where its orbit runs further out. */
  FREE_EDGE: 24,
  /** Free space between two neighbouring orbits' bodies. */
  ORBIT_GAP: 12,
  /** How far a ship's orbit band reaches either side of its centre line. */
  SHIP_BAND: 10,
  /** A planet sharing a ship's orbit starts at least this far from the ship's centre beyond its own radius. */
  SHIP_CLEARANCE: 40,
  /** Planets of this mode are smaller than on an open field, so several fit between the orbits. */
  MIN_PLANET: 13,
  MAX_PLANET: 52,
  /** Planets here weigh this much more than their size alone gives (the sun is set apart). */
  PLANET_HEAVY: 1.2,
  /**
   * The orbits fall into three sectors, an equal share of the way from the innermost to the outermost orbit each,
   * and a body goes once round the sun in this many steps (a step is a pass: every ship has shot): inner, middle, outer.
   */
  SECTOR_STEPS: [12, 8, 4],
  /** Seconds the system takes to turn on. */
  TURN_TIME: 1.8,
} as const;

/** The sun's storm: once in a round it bursts, and throws a few clouds of plasma over the field that scramble shots. */
export const SOLAR_STORM = {
  /** It breaks out as the system turns after this many passes of the round (picked at random, both ends included); a round decided sooner has none. */
  FIRST_PASS: 1,
  LAST_PASS: 4,
  /** How many clouds. */
  MIN_CLOUDS: 2,
  MAX_CLOUDS: 3,
  MIN_RADIUS: 56,
  MAX_RADIUS: 86,
  /** A cloud entry gives a shot one short electronic kick. */
  KICK_TURN_DEGREES: 26,
  KICK_MIN_SPEED: 0.84,
  KICK_MAX_SPEED: 1.18,
  /** How far from the sun a cloud lands (the orbit radius it would lie on), and how much the clouds may overlap one another. */
  MIN_DIST: 130,
  MAX_DIST: 330,
  OVERLAP: 0.6,
  /** The clouds last this many passes after the one that broke the storm; then they thin away while the system turns. */
  LIFETIME: 3,
} as const;

/** Solar: the red giant's radius after each of the turns it grows through; at the pass after the last it goes supernova. */
const GIANT_RADII: readonly number[] = [80, 125, 170];

/** What takes a ship when no player does: the Event Horizon's hole, or a Solar System's sun in sudden death. */
export const KILL_SOURCES = ['horizon', 'sun'] as const;
export type KillSource = (typeof KILL_SOURCES)[number];
/**
 * The extras on top of the points (see `SCORING`): those a kill of an enemy can pay, then those the end of a round pays.
 * The relay keeps the same list for the facts that name one (`server/src/report.rs`), so a new kind goes at the end of both.
 */
export const BONUS_KINDS = ['firstBlood', 'bounty', 'revenge', 'shutdown', 'underdog', 'avenger', 'posthumous', 'domination', 'opener', 'comeback'] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];
/** An extra that does not come with the game but from an extension: the extension's id, a colon, its own name (`mine:far-shot`). */
export type ExtraBonus = `${string}:${string}`;
/** Any extra a kill can pay: one of the game's or one an extension registered (`game/bonuses.ts`). */
export type AnyBonus = BonusKind | ExtraBonus;

/** The ways sudden death pushes a round to its end: enemy ships pull shots in (Classic), or the sun turns red giant (Solar System). */
export const SUDDEN_DEATH_KINDS = ['gravity', 'redGiant'] as const;
export type SuddenDeathKind = (typeof SUDDEN_DEATH_KINDS)[number];

/**
 * Sudden death (Classic and Solar System, a rule of its own): a round that has gone on this long is pushed to an end.
 * In Classic every ship starts to pull its enemies' shots in; in a Solar System the sun swells to a red giant that
 * swallows what it reaches, and then goes supernova, which ends the round with nobody left.
 */
export const SUDDEN_DEATH = {
  /** It sets in as this many passes of the round are over. */
  START_PASS: 10,
  /** The round label counts down to it over the last this many passes. */
  WARNING: 3,
  /** Its kind is drawn for each round from the round's seed, mixed with this. */
  SALT: 0x5dead,
  /** Its finale (if its kind has one) plays once this many of its passes are over: the pass after the red giant's last turn. */
  FINALE_STEP: GIANT_RADII.length + 1,
  /**
   * Classic: how heavy each ship is to its enemies' shots per pass of sudden death… A shot flying by keeps its swing, so
   * only a deep well catches it: at the limit (about two and a half suns) a shot that misses by a few ship lengths hits.
   */
  PULL_STEP: 80_000,
  /** …and after this many passes the pull grows no more. */
  PULL_STEPS: 6,
  GIANT_RADII,
  /** Solar: the red giant's mass grows by this factor with every turn it grows. */
  GIANT_MASS: 1.15,
  /** Solar: what the supernova leaves: a neutron star this small. */
  NEUTRON_RADIUS: 7,
  /** Solar: the supernova's shockwave sweeps out this fast (px/s), blowing each ship up as it gets there… */
  NOVA_SPEED: 520,
  /** …and the round is over this many seconds after the blast, so it can be watched to the end. */
  NOVA_HOLD: 2.6,
} as const;

/** "Ereignishorizont" — the gravity royale mode. */
export const HORIZON = {
  START_RADIUS: 16,
  START_MASS: 220_000,
  /** Horizon growth per collapse: base + per-volley acceleration. */
  GROWTH: 6,
  GROWTH_ACCEL: 0.9,
  MASS_PER_VOLLEY: 45_000,
  /** Share of a devoured planet's mass the hole keeps. */
  FEED: 0.6,
  /** Orbital decay: drift = DRIFT · mass / distance², clamped. */
  DRIFT: 7.5,
  MIN_DRIFT: 8,
  MAX_DRIFT: 70,
  SHOT_CLOCK: 12,
  /** Online, everybody aims at once, so the shared clock is a little longer than one hot-seat turn. */
  SIMULTANEOUS_CLOCK: 15,
  SHOT_TIME: 10,
  COLLAPSE_TIME: 2,
  /** How far (radians) what the hole eats turns round it on the way in, the way the disk turns. */
  INFALL_TURN: 3.6,
} as const;

/** Killcams pause on the finished flight before cutting to the replay. */
export const KILLCAM = { DELAY: 1 } as const;

/** Mayhem: every round plays by its own twists, drawn from a deck. */
export const MAYHEM = {
  /** The chaos strength a room can pick (0 = off): mild, wild, insane. */
  LEVELS: [0, 1, 2, 3] as readonly number[],
  /** Mild only: the share of rounds (from the second on) that play by the plain rules, as a breather between the twists. */
  QUIET_CHANCE: 0.2,
  /** Wild and insane: the share of rounds that carry one twist more than their level calls for. */
  EXTRA_CHANCE: 0.25,
  /** The jackpot round pays every point, and costs every point, this many times over. */
  JACKPOT_FACTOR: 2,
  /** The share of rounds (from the second on) that are a jackpot, and of the finale. */
  JACKPOT_CHANCE: 0.18,
  FINALE_JACKPOT_CHANCE: 0.35,
  /** Seconds the announcement of a round holds the ships back, so the twists can be read. */
  REVEAL_TIME: 2.4,
  /** Seconds into the announcement when the twists have landed and a tap may dismiss it. */
  LANDED: 1.2,
  /** The longest a held announcement waits for its host, so an absent one cannot freeze the room. */
  HELD_MAX: 60,
} as const;

/**
 * Bets: once somebody is out, a shot-down player (or somebody in the stands) may bet on who wins the round. A room
 * switches them on or off (`betting`).
 */
export const BETS = {
  /** Seconds a settled bet stays on the card. */
  RESULT_SECONDS: 3,
  /** A bet is a quarter, half or all of the bettor's points, in steps of `STAKE_STEP`, at least `STAKE_MIN`. */
  STAKE_SHARES: [0.25, 0.5, 1],
  STAKE_STEP: 10,
  STAKE_MIN: 10,
  /** A bet on a ship pays as many times the stake as there are sides in when it is placed; a bet on a draw pays this. */
  DRAW_MULTIPLIER: 5,
  /** Seconds the bets stay open before a shot or salvo may fly, so the shot-down have time to bet. */
  MIN_BET_TIME: 3,
} as const;

/** Fans: online, the shot-down root for a ship from their escape pods and cheer it on (`FanClub`). */
export const FANS = {
  /** Seconds between two cheers of one fan. */
  CHEER_GAP: 0.8,
  /**
   * Calls on the next shot of the ship a fan roots for (`CallKind`). With a bet on it, a right "hits" adds `HIT` to
   * the bet's multiplier and a right "misses" `MISS`; a wrong call takes `WRONG` off it, never below `MIN_ODDS`. A
   * right "is hit" insures the bet instead: should it be lost, only `INSURED` of the stake goes. Without a bet a
   * right call pays a few points of the match (`CALL_POINTS`, against a kill's 1000), and a wrong one costs nothing.
   */
  CALL_POINTS: { hit: 50, miss: 10, hitBy: 30 },
  /** A fan's cheer grows more epic with every call they got right this match, up to this many (`Match.cheerLevel`). */
  EPIC_MAX: 5,
  CALL_HIT: 1,
  CALL_MISS: 0.25,
  CALL_WRONG: -0.25,
  MIN_ODDS: 1.5,
  INSURED: 0.5,
  /** Seconds a settled call shows over its pod. */
  CALL_SHOWN: 2.5,
} as const;

/**
 * The stands: people who watch an online room without a seat. They bet on the round like the shot-down players
 * do — but with a bankroll of their own, which never touches a player's score. The most a room takes is shared
 * with the relay (`protocol-contract.json`).
 */
export const GALLERY = {
  MAX_SPECTATORS: 20,
  /** What everybody in the stands starts a match with. */
  BANKROLL: 500,
  /** Somebody who is nearly broke starts the next round with at least this much. */
  RELIEF: 100,
} as const;

/** Daily challenge: a fixed run of sectors against stationary targets, the same for everyone on a given day. */
export const CHALLENGE = {
  SECTORS: 5,
  /** The most points of its path a shot takes to the leaderboard (`daily.shotTrail` in `server/protocol-contract.json`). */
  SHOT_TRAIL: 240,
  /** Seconds the shot of the day's replay stays on the field after its hit (after the flight, on a miss) before its end card comes up. */
  SHOT_LINGER: 2,
  /** Seconds a shot may fly before it fizzles out. */
  FLIGHT_TIME: 15,
  /** Bonus for clearing every target of a sector. */
  CLEAR_BONUS: 250,
  /** Challenge #1 — the calendar day the daily challenge launched. */
  EPOCH: '2026-10-02',
  /** Rank ladder: share of the flawless baseline (one first-try hit per target, plus clear bonuses) needed for each rank. */
  RANKS: [0, 0.3, 0.55, 0.8, 1.05, 1.35],
} as const;

/** Palette — "astrographic plate": deep prussian ink, bone-white graphite, six signal colours. */
export const COLORS = {
  plate: '#0b1a33',
  plateLift: '#12284d',
  line: '#5b7db3',
  bone: '#e8e4d8',
  boneDim: '#9aa6bd',
  sodium: '#ffd27a',
  danger: '#ff5a6e',
  players: ['#ff8660', '#6fe3c8', '#b99cff', '#62b6ff', '#ff6f9f', '#c6e86a'] as const,
} as const;

/**
 * Team mode: every team has a family of shades, so friend and foe read at a glance
 * while each ship's trail stays distinguishable. Names live in i18n (`team.0` …).
 */
export const TEAMS = [
  ['#ff8660', '#ffb98f', '#e0573a'],
  ['#6fe3c8', '#aef3e1', '#33b896'],
  ['#b99cff', '#dccdff', '#8a67ee'],
  ['#ffd166', '#ffe7a3', '#e0a82e'],
  ['#62b6ff', '#a5d6ff', '#2f8ae0'],
] as const;

export const FONTS = {
  display: '"Big Shoulders Stencil Display", "Arial Narrow", sans-serif',
  body: '"B612", system-ui, sans-serif',
  mono: '"B612 Mono", ui-monospace, monospace',
} as const;

/** Neighbour grace period: in a big game, nobody may snipe their nearest enemy while the round is young. */
export const GRACE = {
  /** Fewer ships than this and the nearest enemy is no real shortcut, so nothing is spared. */
  MIN_SHIPS: 4,
  /** The choices for how many of its first shots of a round each ship's pass through its nearest enemy (0 = off). */
  OPTIONS: [0, 1, 2] as readonly number[],
} as const;
