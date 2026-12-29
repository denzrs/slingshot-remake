import { platform } from './platform/ports';
import '@fontsource/big-shoulders-stencil-display/800';
import '@fontsource/b612/400';
import '@fontsource/b612/700';
import '@fontsource/b612-mono/400';
import '@fontsource/b612-mono/700';
import './style.css';
import './ui/menu/launcher.css';
import './ui/menu/menu-page.css';

import { Sound } from './platform/audio';
import { setSoundOutput } from './platform/sound-registry';
import { dailyChallenge, dateKey, isDateKey } from './sim/challenge';
import { canShareClip, type Clip, ClipRecorder, downloadClip, shareClip } from './platform/clip';
import { ScreenWake } from './platform/wakelock';
import { cap, hintText, lastInput, noteInput, padMode } from './platform/input-device';
import { AIM, ANOMALY, COLORS, MAYHEM, FONTS, PHYSICS, SUDDEN_DEATH, setSeatLimit } from './sim/config';
import { createUiPreview, UI_PREVIEWS, type UiPreview } from './debug/devPreview';
import { InfallDemo } from './debug/infallDemo';
import { mountViewSwitch } from './debug/preview-views';
import { PerfRecorder } from './debug/perf-report';
import { SupernovaDemo } from './debug/supernovaDemo';
import { recordRun } from './data/dailyStore';
import { ChallengeMatch, createChallenge, createMatch, createShotReplay, setLocalTeamNames, ShotReplay, type Match } from './game';
import type { AnyGameMode } from './sim/modes';
import { PICK_DRAW } from './game/bets';
import { bonusColor, bonusName } from './game/bonuses';
import type { CallKind } from './game/fans';
import { tryCheer, type BetTap } from './render/bets';
import { readInvite } from './net/invite';
import { MultiplayerSession } from './net/multiplayer';
import { onOutdated, type ClientInput } from './net/net';
import { inPowerUpNebula } from './sim/physics';
import { POWER_UP } from './sim/powerups';
import { Effects } from './render/effects';
import { Pwa } from './platform/pwa';
import { PwaBanner } from './ui/menu/pwa-banner';
import { applyStaticTexts, fmt, fmtInt, isLang, setLang, t, wantedLang, type Key } from './platform/i18n';
import { builtInLookOf, getLook, RECOMMENDED_LOOK, setLook, type Look } from './data/look';
import { setPalette } from './data/palette';
import { allowDetailStepDown, painterFor } from './render/looks';
import { Renderer } from './render/renderer';
import { POWER_UP_COLORS, powerUpColor, powerUpName } from './render/powerup-art';
import { STYLE_MULTIPLIER, styleLabel } from './sim/scoring';
import { cloneSettings, DEFAULT_SETTINGS } from './data/settings';
import { hasSavedSettings, loadSettings, saveSettings } from './data/settings-store';
import { dailyResultScreen, dailyScreen } from './ui/daily/daily';
import { shotReplayScreen } from './ui/daily/shot';
import { eyeIcon } from './ui/dom';
import { ChatPanel } from './ui/room/chat';
import { Menu, h } from './ui/menu/menu';
import { openOnboarding } from './ui/onboarding/onboarding';
import { mountTrainingGuide } from './ui/onboarding/training-guide';
import { firstDuelSettings, Training } from './game/training';
import { finishOnboarding, introSkipped, needsOnboarding } from './data/onboarding';
import { allowOnlineForVisit, keepOnlineForReturningPlayer, onlineAllowed, onlineDecided, onOnlineChange, setOnline } from './data/online';
import { requireOnline } from './ui/screens/online';
import { lobbyExtra, lobbyScreen, type LobbyEntry, type LobbyOptions } from './ui/lobby';
import { bindOnlineRoom, canKeepRoom, onOnlineRoomChange } from './ui/lobby/keep-room';
import { createOnlineRoute } from './ui/lobby/online-route';
import { setOnlineSessionFactory } from './ui/lobby/online-state';
import { badgeKey } from './ui/screens/room-badge';
import { keepTournamentTicker, tournamentMenuHint, tournamentScreen, watchMatchCalls } from './ui/tournament';
import { fromNavigator, Gamepads, pressMenuKey } from './ui/gamepad/gamepad';
import { FAKE_PAD, fakePadOn, mountDevToggles } from './debug/dev-toggles';
import { botAddress, readImpersonation, showImpersonationChip } from './debug/impersonate';
import { keepTournamentTokenInTab, saveTournamentToken } from './data/tournamentToken';
import { experimentsFrom } from './game/experiments';
import { enabledExtensions, ExtensionHost, installedExtensions } from './extensions';
import { onPress } from './ui/touch/touch-controls';
import { TouchPower } from './ui/touch/touch-power';
import { TouchWheel } from './ui/touch/touch-wheel';
import { TouchStick } from './ui/touch/touch-stick';
import { clearFade, fadeOverShips } from './ui/touch/ship-cover';
import { gameOverScreen, pauseScreen, skipVoteScreen, titleScreen, type App, type StartMatchOptions } from './ui/screens';
import { runResultScreen } from './ui/screens/run-result';
import { statsAvailable, statsScreen } from './ui/stats/stats';
import { isPrivacyPath, privacyScreen } from './ui/screens/privacy';
import { isTermsPath, termsScreen } from './ui/screens/terms';
import { reportLocalGame, trackLocalGame } from './net/localStats';
import { netMatch } from './net/netMatch';
import type { MenuPages } from './ui/menu/menu';
import type { ShotOfDay, StatsReplay } from './net/net';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const debugSeedBadge = document.querySelector<HTMLAnchorElement>('#debug-seed')!;
const overlay = document.querySelector<HTMLElement>('#overlay')!;
const pauseButton = document.querySelector<HTMLButtonElement>('#pause-button')!;
const touchFire = document.querySelector<HTMLButtonElement>('#touch-fire')!;
/** How many are watching, for everybody who is not in the stands themselves. */
const standsBadge = document.querySelector<HTMLElement>('#stands-badge')!;
const pauseBanner = document.querySelector<HTMLElement>('#pause-banner')!;
const touchPower = document.querySelector<HTMLButtonElement>('#touch-power')!;
const clipButton = document.querySelector<HTMLButtonElement>('#clip-save')!;
const clipShareButton = document.querySelector<HTMLButtonElement>('#clip-share')!;
const pwaBanner = document.querySelector<HTMLElement>('#pwa-banner')!;

/** Read before anything is saved this session: a device that kept settings belongs to a returning player. */
const returningPlayer = hasSavedSettings();
// Dev builds only: `?seats=10` raises the seat limit for a visit, as a build that embeds the game does with `setSeatLimit`.
if (import.meta.env.DEV) {
  const seats = Number(new URLSearchParams(location.search).get('seats'));
  if (seats) setSeatLimit(seats);
}
const settings = loadSettings();
// Who finished the introduction before it asked about online played with the relay all along: they keep it. A visit that
// leaves the introduction out by its address (automated runs, agents) is online too, unless offline was chosen; it saves nothing.
keepOnlineForReturningPlayer(!needsOnboarding());
if (introSkipped(location.search)) allowOnlineForVisit();
// Dev frames follow the hub's language without writing that preference to storage.
if (import.meta.env.DEV && new URLSearchParams(location.search).get('preview')?.startsWith('onboarding')) {
  const lang = new URLSearchParams(location.search).get('lang');
  if (isLang(lang)) settings.language = lang;
}
let onboarding: ReturnType<typeof openOnboarding> | null = null;
setLook(settings.look);
allowDetailStepDown(settings.stepDownDetail);
setPalette(settings.colorblind ? 'colorblind' : 'standard');
setLang(settings.language);
applyStaticTexts();
const sound = new Sound();
setSoundOutput(sound);
sound.menuEnabled = settings.menuSounds;
sound.gameEnabled = settings.gameSounds;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarsePointer = matchMedia('(pointer: coarse)');
const effects = new Effects(settings.particles, reducedMotion, settings.debris);
const renderer = new Renderer(canvas);
const menu = new Menu(overlay, sound);
const recorder = new ClipRecorder();
const screenWake = new ScreenWake(undefined, undefined, platform().lifecycle);
const pwa = new Pwa();
/** `?preview=pwa-update`, `pwa-android` or `pwa-ios` (dev only): the strip of that hint on the menu, for /dev/pwa.html. */
const pwaPreview = import.meta.env.DEV ? (['update', 'outdated', 'android', 'ios'] as const).find((hint) => new URLSearchParams(location.search).get('preview') === `pwa-${hint}`) ?? null : null;
const banner = new PwaBanner(pwaBanner, pwa, pwaPreview);
// A previewed hint is there at the first paint, not after the fonts and the first frame (the dev page loads many of these at once).
if (pwaPreview) banner.update(false, true);
// The worker sits at the root of the build, one step above the scripts in assets/ (a variable, so the bundler leaves the URL alone).
// This way it works under a sub-path and on /stats alike. The dev server has none.
onOutdated(() => banner.setOutdated(true));
const moduleUrl = import.meta.url;
if (import.meta.env.PROD && !import.meta.env.VITE_BENCH) pwa.register(new URL('../sw.js', moduleUrl).href);

/** How long a finished clip waits on the touch screen to be shared. */
const CLIP_OFFER_MS = 30_000;
/** The clip a phone can share, held until it is tapped, the match changes or the time is up: the share sheet opens only from a tap. */
let clipOffer: { clip: Clip; match: Match; until: number } | null = null;

/** The title screen plays an Event Horizon match between four CPUs behind the menu. */
const attract = createMatch(
  'horizon',
  { ...DEFAULT_SETTINGS, maxPlanets: 4, contours: settings.contours },
  { attract: true, seats: ['medium', 'medium', 'medium', 'medium', 'off', 'off'] },
);
let match: Match | null = null;
/** What the pages that started a match with `app.startMatch` asked for it, by match. */
const ownMatches = new WeakMap<Match, StartMatchOptions>();
let training: Training | null = null;
let trainingGuide: ReturnType<typeof mountTrainingGuide> | null = null;
let restartTraining: (() => void) | null = null;
/** What ending the tutorial means, run once however it is left: the end, the skip button, or the pause menu. */
let trainingEnded: (() => void) | null = null;
/** The dev build's switches (see `debug/dev-toggles.ts`). */
let devToggles: ReturnType<typeof mountDevToggles> | undefined;
/** The game on screen when it is a replay, to watch it again. */
let lastReplay: StatsReplay | null = null;
/** The shot of the day on screen, to watch it again. */
let lastShot: { day: string; shot: ShotOfDay } | null = null;
/** The menu the shot of the day on screen was started from, to go back to. */
let shotCameFrom: MenuPages | null = null;
let screen: 'title' | 'play' = 'title';
let lastMode: AnyGameMode = 'classic';
/** `?daily=YYYY-MM-DD` flies another day's challenge — handy for testing and for sharing an old one. */
const requestedDay = new URLSearchParams(location.search).get('daily');
const forcedDay = isDateKey(requestedDay) ? requestedDay : null;
const requestedPreview = new URLSearchParams(location.search).get('preview');
const uiPreview: UiPreview | null = import.meta.env.DEV && (UI_PREVIEWS as readonly string[]).includes(requestedPreview ?? '')
  ? requestedPreview as UiPreview
  : null;
/** `?preview=supernova` (dev only): a Solar System's sudden death on a loop, to look at without playing to it. */
const supernovaDemo = import.meta.env.DEV && requestedPreview === 'supernova' ? new SupernovaDemo() : null;
/** `?preview=infall` (dev only): planets and a ship falling into the black hole on a loop. */
const infallDemo = import.meta.env.DEV && requestedPreview === 'infall' ? new InfallDemo() : null;

/** `?perf` (dev only): the frame times round a planet that breaks go to the dev server. */
const perf = import.meta.env.DEV && new URLSearchParams(location.search).has('perf') ? new PerfRecorder() : null;

const active = (): Match => (screen === 'play' && match ? match : attract);

/** The sound of a round's announcement: the anomalies' alarm, then Mayhem's reel if the round has twists too. */
function announce(m: Match): void {
  if (m.anomalyAlert) {
    sound.alarm();
    extensions.effectAlert(m, true);
  }
  if (m.mayhem) sound.reveal(m.mayhem.jackpot);
}

function wire(m: Match): void {
  const audible = m !== attract;
  if (audible) setLocalTeamNames(m.settings.teamNames);
  if (audible) extensions.attach(m);
  const color = (id: number) => m.players[id].color;
  // The first round of a Mayhem match, or of one with anomalies, is announced before anybody is listening for the round event.
  if (audible && m.revealing) announce(m);
  m.onShown((e) => {
    if (active() !== m) return;
    // The effect handlers of extensions: true when one replaces the game's own effect and sound for a pickup.
    if (extensions.effectEvent(m, e, audible)) return;
    switch (e.type) {
      case 'round':
        effects.clear();
        if (audible && m.revealing) announce(m);
        break;
      case 'fire':
        effects.muzzle(e.x, e.y, e.angle, color(e.player));
        if (audible) sound.fire(e.power);
        break;
      case 'impact':
        effects.impact(e.x, e.y, color(e.player), e.vx, e.vy);
        if (audible) sound.impact();
        break;
      case 'pickup':
        effects.pickup(e.x, e.y, powerUpColor(e.kind), m.world.ships[e.player]);
        if (e.dropped) effects.drop(m.world.ships[e.player].x, m.world.ships[e.player].y, powerUpColor(e.dropped));
        if (audible) sound.pickup();
        break;
      case 'pickupSpawn':
        effects.spawn(e.x, e.y, powerUpColor(e.kind));
        if (audible) sound.spawn();
        break;
      case 'pickupFade':
        effects.fade(e.x, e.y, powerUpColor(e.kind));
        if (audible) sound.fade();
        break;
      case 'teleport':
        effects.teleport(e.fromX, e.fromY, e.toX, e.toY, color(e.player));
        if (audible) sound.teleport();
        break;
      case 'blackhole':
        effects.collapse(e.x, e.y);
        if (audible) sound.devour();
        break;
      case 'planetShatter':
        effects.shatter(e.x, e.y, e.color, e.radius);
        perf?.broke(`${getLook()} shatter`);
        if (audible) sound.explode();
        break;
      case 'planetKiller': {
        const ship = m.world.ships[e.player];
        effects.laser(ship.x, ship.y, e.x, e.y, POWER_UP_COLORS.planetkiller, e.radius);
        perf?.broke(`${getLook()} planetkiller`);
        if (audible) sound.explode();
        break;
      }
      case 'wormhole':
        effects.teleport(e.x, e.y, e.toX, e.toY, POWER_UP_COLORS.wormhole);
        if (audible) sound.teleport();
        break;
      case 'nebula':
        effects.spawn(e.x, e.y, POWER_UP_COLORS.nebula);
        if (audible) sound.spawn();
        break;
      case 'defense':
        effects.spawn(e.x, e.y, color(e.player));
        if (audible) sound.spawn();
        break;
      case 'antigravity':
        effects.antigravity(e.x, e.y, e.radius, e.reversed, POWER_UP_COLORS.antigravity);
        if (audible) sound.antigravity(e.reversed);
        break;
      case 'defenseFire':
        effects.defenseFire(e.x, e.y, e.toX, e.toY, POWER_UP_COLORS.defense);
        if (audible) sound.defenseFire();
        break;
      case 'defenseMiss':
        effects.missileLost(e.x, e.y, POWER_UP_COLORS.defense);
        if (audible) sound.fizzle();
        break;
      case 'defenseWrecked':
        effects.explode(e.x, e.y, POWER_UP_COLORS.defense, 0, 0);
        if (audible) sound.explode();
        break;
      case 'shotdown':
        effects.intercepted(e.x, e.y, POWER_UP_COLORS.defense, color(e.player), e.vx, e.vy);
        if (audible) sound.intercepted();
        if (e.points > 0) effects.callout('intercepted', `${t('hud.intercepted')} +${e.points}`, e.x, e.y, POWER_UP_COLORS.defense, true, 14);
        break;
      case 'split':
        effects.split(e.x, e.y, POWER_UP_COLORS.splitter);
        if (audible) sound.split();
        break;
      case 'shield':
        effects.shieldHit(e.x, e.y, POWER_UP_COLORS.shield);
        if (audible) sound.shield();
        break;
      case 'explode':
        effects.explode(e.x, e.y, color(e.ship), e.vx, e.vy);
        if (audible) sound.explode();
        break;
      case 'armed':
        effects.armed(e.x, e.y, color(e.player));
        effects.callout('armed', t('anomaly.armed'), e.x, e.y, color(e.player), false, 14);
        if (audible) sound.split();
        break;
      case 'warning':
        effects.warning(e.x, e.y, color(e.player));
        if (audible) sound.blip();
        break;
      case 'blast':
        effects.detonation(e.x, e.y, ANOMALY.BLAST_RADIUS, color(e.player));
        if (audible) sound.explode();
        break;
      case 'fusion':
        effects.fusion(e.x, e.y, color(e.players[0]), color(e.players[1]));
        if (audible) sound.clash();
        break;
      case 'fizzle':
        if (!e.lost) effects.fizzle(e.x, e.y, color(e.player), e.vx, e.vy);
        if (audible) sound.fizzle();
        break;
      case 'clash':
        effects.clash(e.x, e.y, color(e.players[0]), color(e.players[1]), e.velocities);
        if (audible) sound.clash();
        if (e.points > 0) effects.callout('clash', `${t('hud.highFive')} +${e.points}`, e.x, e.y, COLORS.sodium, true);
        break;
      case 'fall':
        if (audible) sound.devour();
        break;
      case 'devour':
        effects.devour(e.x, e.y, e.toX, e.toY, e.color, e.vx, e.vy);
        if (audible) sound.devour();
        break;
      case 'style':
        effects.callout('style', `${styleLabel(e.kind).toUpperCase()} ×${fmt(STYLE_MULTIPLIER[e.kind], 2).replace(/[.,]?0+$/, '')}`, e.x, e.y, COLORS.sodium);
        if (audible) sound.combo();
        break;
      case 'kill': {
        const r = e.record;
        const ship = m.world.ships[r.victim];
        if (r.friendly) effects.callout('friendlyFire', `${t('title.friendlyFire')} ${r.points}`, ship.x, ship.y, COLORS.danger, true, 10);
        else if (r.killer !== null && !r.self) {
          effects.callout('points', `+${r.points}`, ship.x, ship.y, color(r.killer), true, 10);
          cheer(m, r.killer);
        }
        break;
      }
      case 'multiKill': {
        const name = t(`multiKill.${Math.min(e.kills, 5)}` as Key);
        effects.callout('multiKill', `${name} ×${e.kills}  +${e.points}`, e.x, e.y, COLORS.sodium, true, 46);
        if (audible) sound.combo();
        break;
      }
      case 'bonus':
        // Stacked above the kill's points and a multi-kill's callout.
        e.bonuses.forEach((b, i) => effects.callout('bonus', `${bonusName(b.kind).toUpperCase()} +${b.points}`, e.x, e.y, bonusColor(b.kind, COLORS.sodium), true, 72 + i * 24));
        break;
      case 'collapse':
        effects.collapse(e.x, e.y);
        if (audible) sound.rumble();
        break;
      case 'suddenDeath':
        if (audible) sound.rumble();
        break;
      case 'freeFire':
        if (audible) sound.rumble();
        break;
      case 'supernova':
        effects.supernova(e.x, e.y, e.ships.map((s) => ({ x: s.x, y: s.y, angle: s.angle, color: color(s.ship) })), e.planets);
        if (audible) sound.supernova(e.ships.map((s) => Math.hypot(s.x - e.x, s.y - e.y) / SUDDEN_DEATH.NOVA_SPEED));
        break;
      case 'volley':
        if (audible) sound.volley();
        break;
      case 'lock':
        if (audible) sound.gameBlip();
        break;
      case 'killcam':
        effects.clear();
        if (e.active && e.recording) recorder.start(canvas);
        if (!e.active && e.recording) void finishClip(m);
        break;
      case 'gameOver':
        if (m instanceof ShotReplay) {
          menu.open(() => shotReplayScreen(app, m));
        } else if (m instanceof ChallengeMatch && m.reportsAsDaily) {
          const outcome = recordRun(m.challenge.dateKey, m.total);
          menu.open(() => dailyResultScreen(app, m, outcome));
        } else if (m instanceof ChallengeMatch) {
          // A single-player run that is not the day's: never recorded as the daily, whatever its screen.
          menu.open(() => extensions.endScreen(app, m) ?? runResultScreen(app, m));
        } else {
          menu.open(() => extensions.endScreen(app, m) ?? gameOverScreen(app, m));
        }
        break;
    }
  });
}
wire(attract);

/** Created on first use; it outlives single matches, so leaving a game lands you back in the lobby. */
let session: MultiplayerSession | null = null;
/** What the online lobby was last opened with: a lobby locked to a game mode is the one a match ends in. */
let lobbyOptions: LobbyOptions | undefined;
/** What an extension's `joinOnlineRoom` needs before the player has used online play: the session, made on first use. */
setOnlineSessionFactory(() => multiplayer());
/** Every way into the lobby and into a room, which a build's own screens (`setOnlineScreens`) can take over. */
const onlineRoute = createOnlineRoute({
  get app() { return app; },
  menu: { open: (screen) => menu.open(screen), push: (screen) => menu.push(screen) },
  session: () => multiplayer(),
  options: () => lobbyOptions,
  lobby: lobbyScreen,
  title: () => titleScreen(app),
  onTitle: () => { screen = 'title'; },
});

function multiplayer(): MultiplayerSession {
  if (session) return session;
  session = new MultiplayerSession({
    settings: () => settings,
    matchStarted(m) {
      if (match !== m) match?.dispose();
      match = m;
      wire(m);
      screen = 'play';
      effects.clear();
      menu.close();
    },
    matchRestarted: () => menu.close(),
    matchEnded() {
      match?.dispose();
      match = null;
      screen = 'title';
      effects.clear();
      // A tournament's match is over: back to its bracket, not to the room list.
      if (session?.tournament) {
        const page = tournamentScreen(app, multiplayer());
        menu.open(() => page);
        return;
      }
      // The room the match came from: the build's own page for it, else the lobby (which shows the room).
      onlineRoute.show(undefined, 'open');
    },
  });
  bindOnlineRoom(session);
  watchMatchCalls(session, menu.sound);
  keepTournamentTicker(session);
  const panel = new ChatPanel(document.querySelector<HTMLElement>('#chat')!, session, () => {
    // The lobby's room page, or a page of an extension that places the room's buttons (their block has the chat's place).
    if (overlay.querySelector('.menu-page--room, [data-part="chat-slot"]')) return { kind: 'lobby' };
    if (screen === 'play' && session?.match && session.match === match && overlay.querySelector('.menu-page--results')) return { kind: 'results' };
    const matchMenu = overlay.querySelector('.menu-page--pause');
    if (screen === 'play' && session?.match && session.match === match && (!menu.isOpen || matchMenu)) return { kind: 'game' };
    return null;
  });
  chat = panel;
  session.subscribe(() => panel.update());
  // Menu pages swapping, or the lobby turning into a room, move the chat: watched here rather than looked up every frame.
  new MutationObserver(() => panel.update()).observe(overlay, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  return session;
}
// The title screen shows the room the player is in (a build that keeps it, `setKeepRoomInMenu`): drawn again when the room changes.
let badgeShown = '';
onOnlineRoomChange(() => {
  const now = badgeKey();
  if (now === badgeShown) return;
  badgeShown = now;
  if (menu.isOpen && overlay.querySelector('.screen--title')) menu.rebuild();
});
// Online switched off: the connection goes, and every page that offers something online shows it greyed.
onOnlineChange((on) => {
  if (!on) session?.disconnect();
  menu.rebuild();
});
/** The chat of the room, once there is a session for it. */
let chat: ChatPanel | null = null;
/** What the chat last saw of the screen, the menu and the match, so the frame loop updates it only on a change. */
let chatSeen: { screen: 'title' | 'play'; menuOpen: boolean; match: Match | null } = { screen, menuOpen: false, match: null };
/** The online match on screen, if any. */
const online = (): MultiplayerSession | null => (session?.match ? session : null);

/** The host's pause over the field: who stopped the game, or the number the countdown is at. Cleared with the pause. */
function paintPauseBanner(m: Match | null, host: boolean): void {
  const pause = m?.pause;
  const key = !pause ? '' : pause.resumeIn === null ? (host ? 'host' : 'guest') : String(Math.ceil(pause.resumeIn));
  if (pauseBanner.dataset.key === key) return;
  pauseBanner.dataset.key = key;
  pauseBanner.hidden = !pause;
  if (!pause) return;
  pauseBanner.replaceChildren(
    ...(pause.resumeIn === null
      ? [h('div.pause-banner__title', null, t('pause.paused')), h('div.pause-banner__hint', null, host ? t('pause.hostHint') : t('pause.guestHint'))]
      : [h('div.pause-banner__title', null, t('pause.resuming')), h('div.pause-banner__count', null, key)]),
  );
}

/** Route a player input: online it goes through the session, offline straight to the match. */
function dispatchInput(input: ClientInput): void {
  // Nobody plays a replay.
  if (match?.replaying) return;
  const net = online();
  if (net) return net.input(input);
  if (!match) return;
  if (training) {
    const player = match.players[0];
    if (input.kind === 'adjust') training.setAim(player.angle + input.dAngle, player.power + input.dPower);
    else if (input.kind === 'aim') training.setAim(input.angle, input.power);
    else if (input.kind === 'fire') training.fire();
    return;
  }
  if (input.kind === 'adjust') match.adjust(input.dAngle, input.dPower);
  else if (input.kind === 'aim') match.setAim(input.angle, input.power);
  else if (input.kind === 'fire') match.commit();
  else if (input.kind === 'power') match.usePowerUp();
  else if (input.kind === 'cancel') match.cancelPlacement();
  // Offline only a dev preview bets and roots for a ship: they are this screen's own, a ship's or a spectator's.
  else if (input.kind === 'bet' && match.bettor !== null) match.placeBet(match.bettor, input.pick, input.stake);
  else if (input.kind === 'fan' && match.bettor !== null) match.follow(match.bettor, input.pick);
  else if (input.kind === 'cheer' && match.bettor !== null) match.cheerOn(match.bettor);
  else if (input.kind === 'call' && match.viewer !== null) match.callShot(match.viewer, input.call);
}

/** Whether a splitter is armed in a shot the person at this screen has in the air. */
const splitterInAir = (m: Match): boolean => m.powerUps && m.phase === 'flying' && m.players.some((p) => (m.viewer === null ? !p.cpu : p.id === m.viewer) && p.armed && p.powerUp === 'splitter');

function advanceMatch(): void {
  if (training) return;
  const net = online();
  if (net) net.advance();
  else match?.advance();
}

/** Whether the local player may aim right now. */
const canAim = (): boolean => training ? training.aiming : !!match?.localCanAim;

/** Offline, skipping a round takes the key twice within this many seconds, so a stray press costs nothing. */
const SKIP_CONFIRM = 3;
let skipAskedAt = -Infinity;

/** The skip key: skip the round (online the host calls a vote, everybody else votes no). */
function skipKey(): void {
  if (training) return;
  if (!match || match.replaying || !match.canSkipRound && !match.skipVote) return;
  const net = online();
  if (net) {
    if (net.isSpectator) return;
    if (match.skipVote) {
      if (match.canAnswerSkip(match.viewer)) dispatchInput({ kind: 'skipVote', yes: false });
    } else if (net.isHost) dispatchInput({ kind: 'skipRound' });
    return;
  }
  if (performance.now() / 1000 - skipAskedAt < SKIP_CONFIRM) {
    skipAskedAt = -Infinity;
    match.requestSkipRound(0);
  } else {
    skipAskedAt = performance.now() / 1000;
    match.notice = { text: hintText('skip.confirm'), color: COLORS.boneDim, at: match.clock };
  }
}

const app: App = {
  menu,
  pwa,
  settings,
  get skipOffer() {
    if (uiPreview || training) return null;
    const m = match;
    if (!m || m.replaying || screen !== 'play') return null;
    const net = online();
    if (!net) return m.canSkipRound ? 'skip' : null;
    if (net.isSpectator) return null;
    if (m.skipVote) return m.canAnswerSkip(m.viewer) ? 'answer' : null;
    return net.isHost && m.canSkipRound ? 'call' : null;
  },
  skipRound() {
    menu.close();
    if (online()) dispatchInput({ kind: 'skipRound' });
    else match?.requestSkipRound(0);
  },
  answerSkip(yes) {
    dispatchInput({ kind: 'skipVote', yes });
  },
  settingsChanged() {
    saveSettings(settings);
    applyWheelSide();
    applyMenuMotion();
    gamepads.enabled = settings.gamepad;
    // Switched off by hand: the hints go back to keys at once.
    if (!settings.gamepad && padMode()) markInput('keyboard');
    sound.menuEnabled = settings.menuSounds;
    sound.gameEnabled = settings.gameSounds;
    effects.particles = settings.particles;
    effects.debrisLevel = settings.debris;
    setLook(settings.look);
    allowDetailStepDown(settings.stepDownDetail);
    setPalette(settings.colorblind ? 'colorblind' : 'standard');
    devToggles?.sync();
    attract.applySettings(settings);
    if (!online()) match?.applySettings(settings);
    if (settings.language !== wantedLang()) {
      setLang(settings.language);
      applyStaticTexts();
      menu.rebuild();
    }
  },
  get mode() {
    return screen === 'play' && match ? match.mode : null;
  },
  get mayhem() {
    return screen === 'play' && !!match && match.settings.mayhem > 0;
  },
  today: () => forcedDay ?? dateKey(),
  start(mode, quick) {
    stopTraining();
    lastMode = mode;
    match?.dispose();
    // Mayhem is a preset of the rules (the level of `mayhem`), not a mode of its own.
    const played = cloneSettings(quick ?? settings);
    // Rule ideas on trial (`?try=`) are a dev build's: a production page never reads the parameter.
    match = createMatch(mode, played, import.meta.env.DEV ? { experiments: experimentsFrom(location.search) } : {});
    // Where there is a relay, a game played here to its end is told to it, for its statistics; a quick game as one, so that
    // the favourites it was dealt from do not count it.
    if (statsAvailable() && onlineAllowed()) trackLocalGame(match, played, (report) => void reportLocalGame(quick ? { ...report, quick: true } : report));
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
  },
  startDaily() {
    stopTraining();
    match?.dispose();
    match = createChallenge(cloneSettings(settings), dailyChallenge(app.today()));
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
  },
  get online() {
    return !!uiPreview || !!online();
  },
  get tournamentMatch() {
    return !!session?.room?.tournament;
  },
  openTournament() {
    const page = tournamentScreen(app, multiplayer());
    // From the title screen it is a page of the menu; from a room it takes the room's place.
    if (menu.depth >= 1 && !multiplayer().room) menu.push(() => page);
    else menu.open(() => page);
  },
  tournamentHint: () => tournamentMenuHint(session),
  openLobby(entry?: LobbyEntry, options?: LobbyOptions) {
    // Whatever opens the lobby next decides again; the lock follows the player to the room list a match ends in.
    // The lobby writes the chip a visit has chosen into its options, so the visit has a copy of its own.
    // The values asked for are checked here, once, so that a rule that is not there is named once and the lobby a match ends in has the same.
    lobbyOptions = options && { ...options, ...(options.extra ? { extra: lobbyExtra(options, (message) => console.error(message)) } : {}) };
    onlineRoute.open(entry, lobbyOptions);
  },
  backToLobby() {
    session?.endGame();
  },
  leaveOnlineRoom() {
    session?.leaveRoom();
    match?.dispose();
    match = null;
    screen = 'title';
    effects.clear();
    if (session?.tournament) {
      const page = tournamentScreen(app, multiplayer());
      menu.open(() => page);
      return;
    }
    onlineRoute.show('rooms', 'open');
  },
  resume() {
    voteMenuOpen = false;
    menu.close();
  },
  rematch() {
    if (restartTraining) return restartTraining();
    if (!match) return app.start(lastMode);
    if (online()) {
      // A tournament's match is decided by its one game.
      if (!match.canAdvance || app.tournamentMatch) return;
      advanceMatch();
      menu.close();
      return;
    }
    effects.clear();
    match.rematch();
    menu.close();
  },
  get replaying() {
    return screen === 'play' && !!match?.replaying;
  },
  watchReplay(data) {
    const replay = netMatch({ ...data, players: data.seats }, settings, { script: { turns: data.turns, field: data.field, skipped: data.skipped, seatChanges: data.seatChanges, secrets: data.secrets } });
    if (!replay) return;
    lastReplay = data;
    match?.dispose();
    match = replay;
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
  },
  watchShot(day, shot) {
    const replay = createShotReplay(cloneSettings(settings), dailyChallenge(day), shot);
    shotCameFrom ??= menu.setAside();
    match?.dispose();
    lastShot = { day, shot };
    match = replay;
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
  },
  watchAgain() {
    if (lastShot) app.watchShot(lastShot.day, lastShot.shot);
    else if (lastReplay) app.watchReplay(lastReplay);
  },
  leaveReplay() {
    match?.dispose();
    match = null;
    screen = 'title';
    effects.clear();
    if (shotCameFrom) {
      menu.restore(shotCameFrom);
      shotCameFrom = null;
      lastShot = null;
      return;
    }
    menu.open(() => titleScreen(app));
    menu.push(() => statsScreen(app));
  },
  get training() {
    return !!training;
  },
  playTutorial() {
    beginTraining();
  },
  toTitle() {
    stopTraining();
    // A build that keeps the room while the player browses the menu (`setKeepRoomInMenu`) leaves a waiting room and its connection alone.
    if (!canKeepRoom(session)) session?.disconnect();
    match?.dispose();
    screen = 'title';
    match = null;
    effects.clear();
    menu.open(() => titleScreen(app));
  },
  toggleFullscreen() {
    platform().fullscreen.toggle();
  },
  isFullscreen: () => platform().fullscreen.isActive(),
  get gamepadConnected() {
    return gamepads.connected;
  },
  get extraEntries() {
    return extensions.entries();
  },
  get headerParts() {
    return extensions.headerParts();
  },
  get extraSettingsRows() {
    return extensions.settingsRows();
  },
  get ownMatch() {
    return screen === 'play' && match ? ownMatches.get(match) ?? null : null;
  },
  startMatch(make, options = {}) {
    stopTraining();
    match?.dispose();
    match = make(cloneSettings(settings));
    // Keyed by the match: a match that is replaced or let go takes its options with it, and a rematch (the same match) keeps them.
    ownMatches.set(match, options);
    // A match of an extension stays on this device, so it may fly under mechanics from outside the game.
    match.extraMechanics = true;
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
  },
};

/** The extensions this build carries, those that are on: they watch every match and put cards on the launcher. */
const extensions = new ExtensionHost({ app, extensions: enabledExtensions(installedExtensions, location.search), effects, field: () => renderer.placement() });
extensions.start();
// A feature unlocked while the game runs (granted by the host the game runs in) turns its extensions on from then on; the rest are left as they are.
platform().entitlements.onChange(() => extensions.add(enabledExtensions(installedExtensions, location.search)));
// A language an extension added may be the one the player saved: the page speaks it from here on.
applyStaticTexts();

/**
 * A clip is done. A phone offers it to the share sheet, which opens only from a tap; everywhere else it is saved as a
 * download straight away.
 */
async function finishClip(m: Match): Promise<void> {
  const clip = await recorder.stop();
  if (!clip) return;
  if (coarsePointer.matches && canShareClip(clip)) clipOffer = { clip, match: m, until: Date.now() + CLIP_OFFER_MS };
  else downloadClip(clip);
}

/** The share button was tapped: open the sheet, and fall back to a download when the browser cannot share it. */
function shareOfferedClip(): void {
  const offer = clipOffer;
  if (!offer) return;
  clipOffer = null;
  clipShareButton.hidden = true;
  void shareClip(offer.clip).then((result) => {
    if (result === 'failed') downloadClip(offer.clip);
  });
}

/** Replay the last killcam while recording the canvas, then save or share the video. */
function saveClip(): void {
  if (!match?.canSaveClip || !ClipRecorder.supported || recorder.recording) return;
  match.replayLastKill(true);
}

/** Enter / Space / the touch button: fire or lock in, continue, or skip the killcam. */
function primaryAction(): void {
  if (!match) return;
  if (training?.step === 'done') return app.start('classic', firstDuelSettings(settings));
  // A replay only goes on past the round's end, the killcams and a held shot.
  if (match.replaying) {
    if (match.skipReveal() || match.skipHold()) return;
    if (match.phase === 'roundOver' || match.phase === 'killcam') advanceMatch();
    return;
  }
  if (online() && match.phase === 'gameOver') app.rematch();
  // The announcement of a Mayhem round: the fire key skips it.
  else if (match.revealing) {
    if (match.canAdvance) dispatchInput({ kind: 'fire' });
  } else if (canAim()) dispatchInput({ kind: 'fire' });
  // While a shot flies, the fire key only matters for a splitter.
  else if (splitterInAir(match)) dispatchInput({ kind: 'fire' });
  else if (match.phase === 'roundOver' || match.phase === 'killcam') advanceMatch();
}

/** Esc / the touch menu button: think again while aiming a placement, otherwise pause. */
function escapeAction(): void {
  if (match?.placing) {
    dispatchInput({ kind: 'cancel' });
    return;
  }
  openPause();
}

function openPause(): void {
  // A clip records whatever is on screen — don't freeze it behind the menu.
  if (!recorder.recording) menu.open(() => pauseScreen(app, match));
}

// ————————————————————————————— Keyboard —————————————————————————————

function stepFor(e: KeyboardEvent): readonly [number, number] {
  // macOS reserves Ctrl+arrows for switching desktops, so Alt+Shift works as "very small" too.
  if (e.ctrlKey || e.metaKey || (e.altKey && e.shiftKey)) return AIM.STEPS.tiny;
  if (e.shiftKey) return AIM.STEPS.large;
  if (e.altKey) return AIM.STEPS.small;
  return AIM.STEPS.normal;
}

/** A focused text field gets every key, so typing a name can't toggle full screen. */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
}

/** The keys that call the next shot of the ship you root for. */
const CALL_FROM_KEY: Record<string, CallKind> = { KeyT: 'hit', KeyD: 'miss', KeyX: 'hitBy' };

/** The keys that put a quarter, half (H) or all (A) of the points on the side picked for the round's bet. */
const STAKE_KEYS: Record<string, number> = { KeyQ: 0.25, KeyH: 0.5, KeyA: 1 };

/**
 * What a key does while a shot-down player (or somebody in the stands) may bet or root for a ship: 1–5 (0 for a
 * draw) pick a side, Q / H / A put a quarter, half or all of the points on it, G cheers on the ship you root for,
 * and T / D / X call its next shot: it hits, misses (daneben), or is hit (N, Y and J stay the skip vote's, C the clip's).
 */
function betKey(e: KeyboardEvent): BetTap | null {
  if (!match || !(match.ghost || match.rooting) || match.bettor === null || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.code === 'KeyG') return match.rooting && match.fanBook.of(match.bettor) ? { pick: -1, cheer: true } : null;
  const call = CALL_FROM_KEY[e.code];
  if (call) return match.canCall(match.bettor) ? { pick: -1, call } : null;
  const book = match.betBook;
  const q = book.question;
  const betting = !!q && match.ghost && match.canBet(match.bettor);
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  if (digit) {
    const n = Number(digit[1]);
    if (!betting) {
      // No bet to make: the digits root for a ship.
      const pick = n > 0 ? match.fanChoices[n - 1] : undefined;
      return pick === undefined || !match.rooting ? null : { pick, select: true };
    }
    const pick = n === 0 ? (q.draw ? PICK_DRAW : null) : match.roundChoices[n - 1] ?? null;
    return pick === null ? null : { pick, select: true };
  }
  if (!betting) return null;
  const share = STAKE_KEYS[e.code];
  const pending = book.pending && book.pending.id === q.id ? book.pending.pick : null;
  if (share === undefined || pending === null) return null;
  const option = match.stakeChoices(match.bettor).find((s) => s.share === share);
  return option ? { pick: pending, stake: option.amount } : null;
}

/**
 * The bet choice under a pointer: a chip on the card, or a ship still in the round — picked as the side to bet on,
 * or rooted for; the ship you already root for is cheered on instead.
 */
function betTap(clientX: number, clientY: number): BetTap | null {
  if (!match || !(match.ghost || match.rooting) || match.bettor === null) return null;
  const chip = renderer.betHit(clientX, clientY);
  if (chip) return chip;
  const betting = !!match.betBook.question && match.ghost && match.canBet(match.bettor);
  const choices = betting ? match.roundChoices : match.rooting ? match.fanChoices : [];
  const at = renderer.toField(clientX, clientY);
  const ship = choices.find((id) => Math.hypot(match!.world.ships[id].x - at.x, match!.world.ships[id].y - at.y) < 30);
  if (ship === undefined) return null;
  if (match.rooting && match.fanBook.of(match.bettor)?.pick === ship && !betting) return { pick: ship, cheer: true };
  return { pick: ship, select: true };
}

/** Whether a bet was last chosen with the pointer: then the choices lose their key caps, which only add noise. */
let betPointer = false;

/**
 * Acts on a bet choice: a side picked roots for it (the pod flies over) and waits on this screen for a stake; a
 * stake and a cheer go to wherever the match is judged.
 */
function placeTip(tip: BetTap): void {
  if (!match) return;
  const book = match.betBook;
  if (tip.cancel) {
    book.pending = null;
    return;
  }
  if (tip.cheer) {
    // Not more often than the host takes one; the card's cheer chip shows when it can go again.
    if (!tryCheer()) return;
    // A cheer is seen, not heard: the pod hops and the chip flashes.
    dispatchInput({ kind: 'cheer' });
    return;
  }
  if (tip.call) {
    dispatchInput({ kind: 'call', call: tip.call });
    sound.blip();
    return;
  }
  if (tip.select) {
    if (book.question && match.ghost) book.pending = { id: book.question.id, pick: tip.pick };
    if (tip.pick >= 0 && match.rooting) dispatchInput({ kind: 'fan', pick: tip.pick });
    return;
  }
  if (tip.stake) dispatchInput({ kind: 'bet', pick: tip.pick, stake: tip.stake });
}

window.addEventListener('keydown', (e) => {
  if (onboarding) return;
  if (training && e.target instanceof HTMLButtonElement && e.target.closest('.training-guide')) return;
  sound.unlock();
  // The keys the pad presses for the menus are not the keyboard's: the hints keep speaking of the pad.
  if (e.isTrusted) markInput('keyboard');
  // Typing in the chat is typing: no aiming, no menu keys, no fullscreen. Escape gives the keyboard back to the game.
  if (chat?.owns(e.target)) {
    if (e.code === 'Escape') (e.target as HTMLElement).blur();
    return;
  }
  if (e.code === 'KeyF' && !e.metaKey && !e.ctrlKey && !isTyping(e.target)) {
    app.toggleFullscreen();
    return;
  }
  if (menu.isOpen) {
    if (menu.handleKey(e)) e.preventDefault();
    return;
  }
  if (screen !== 'play' || !match) return;

  const tip = betKey(e);
  if (tip) {
    if (!e.repeat) {
      betPointer = false;
      placeTip(tip);
    }
    e.preventDefault();
    return;
  }

  // Y (or J) agrees to the vote to skip the round; N, handled below, declines it.
  if ((e.code === 'KeyY' || e.code === 'KeyJ') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && match.canAnswerSkip(match.viewer) && online()) {
    dispatchInput({ kind: 'skipVote', yes: true });
    e.preventDefault();
    return;
  }

  const [dAngle, dPower] = stepFor(e);
  let handled = true;
  switch (e.code) {
    case 'ArrowLeft':
      dispatchInput({ kind: 'adjust', dAngle, dPower: 0 });
      break;
    case 'ArrowRight':
      dispatchInput({ kind: 'adjust', dAngle: -dAngle, dPower: 0 });
      break;
    case 'ArrowUp':
      dispatchInput({ kind: 'adjust', dAngle: 0, dPower });
      break;
    case 'ArrowDown':
      dispatchInput({ kind: 'adjust', dAngle: 0, dPower: -dPower });
      break;
    case 'Enter':
    case 'NumpadEnter':
    case 'Space':
      if (!e.repeat) primaryAction();
      break;
    case 'KeyC':
      saveClip();
      break;
    case 'KeyN':
      if (!e.repeat) skipKey();
      break;
    case 'KeyP':
      if (match?.powerUps && !e.repeat) dispatchInput({ kind: 'power' });
      break;
    case 'Escape':
      escapeAction();
      break;
    default:
      handled = false;
  }
  if (handled) e.preventDefault();
});

// A mouse or a finger was used last: the hints speak of keys again (the pad's own words are for after it was touched).
window.addEventListener('pointerdown', () => markInput('pointer'), true);

/**
 * Notes what was used last. When that turns the hints on screen from keys to buttons (or back), the open menu is built
 * again to say so — but not on a pointer press, which would swap the button out from under the finger, nor while typing.
 */
function markInput(device: 'keyboard' | 'pointer' | 'pad'): void {
  // The dev build's pretend pad keeps the hints on its buttons whatever is pressed.
  if (devPadHints && device !== 'pad') return;
  if (noteInput(device) && device !== 'pointer' && menu.isOpen && !isTyping(document.activeElement)) menu.rebuild();
}

// ————————————————————————————— Gamepad —————————————————————————————

/** Dev build: the pretend pad is on, so the hints speak of the controller until it is switched off. */
let devPadHints = false;

/**
 * A pad with the standard layout, looked at once per frame. It only ever aims for whoever is aiming (`canAim`), so at a
 * hot seat it steers the current player and nobody else. The menus take it as key presses on the focused row.
 */
const gamepads = new Gamepads({
  // The chat has the keyboard while it is being typed in; the pad leaves it alone.
  context: () => (onboarding || chat?.owns(document.activeElement) ? null : screen === 'play' && match && !menu.isOpen ? 'game' : 'menu'),
  adjust(dAngle, dPower) {
    if (canAim()) dispatchInput({ kind: 'adjust', dAngle, dPower });
  },
  primary: () => primaryAction(),
  escape: () => escapeAction(),
  power() {
    if (match?.powerUps) dispatchInput({ kind: 'power' });
  },
  skip: () => skipKey(),
  clip: () => saveClip(),
  key: (key, repeat) => pressMenuKey(key, repeat),
  touched() {
    sound.unlock();
    markInput('pad');
  },
  connection(event) {
    // The settings list a pad only while there is one: a menu that is open is built again to show it.
    if (event === 'connected') {
      if (menu.isOpen && !isTyping(document.activeElement)) menu.rebuild();
    // A pad unplugged (or out of battery) in the middle of a game that was played with it stops the game; a keyboard player's is none of its business.
    } else if (settings.gamepad && lastInput() === 'pad' && screen === 'play' && match && !menu.isOpen) openPause();
  },
}, import.meta.env.DEV ? () => (fakePadOn() ? [...Array.from(fromNavigator()), FAKE_PAD] : fromNavigator()) : undefined);
gamepads.enabled = settings.gamepad;

// ————————————————————————————— Pointer aiming —————————————————————————————

let dragging = false;

function aimAt(clientX: number, clientY: number): void {
  if (!match || !canAim()) return;
  const f = renderer.toField(clientX, clientY);
  const ship = match.world.ships[match.viewer ?? match.current];
  const dx = f.x - ship.x;
  const dy = f.y - ship.y;
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI;
  const distance = Math.hypot(dx, dy);
  // A teleport puts its spot under the pointer; a shot's arrow tip follows the pointer.
  const reach = match.placing ? distance / POWER_UP.TELEPORT_RANGE : (distance - (PHYSICS.MUZZLE + 26)) / 110;
  dispatchInput({ kind: 'aim', angle, power: Math.round(reach * AIM.MAX_POWER * 100) / 100 });
}

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  if (screen !== 'play' || !match || menu.isOpen) return;
  const answer = renderer.skipVoteHit(e.clientX, e.clientY);
  if (answer && match.canAnswerSkip(match.viewer) && online()) return dispatchInput({ kind: 'skipVote', yes: answer === 'yes' });
  const tip = betTap(e.clientX, e.clientY);
  if (tip) {
    betPointer = true;
    return placeTip(tip);
  }
  // A tap dismisses the announcement only once its twists have landed, so a double tap at the round change can't skip it unread.
  if (match.revealing) return match.revealAge >= MAYHEM.LANDED ? primaryAction() : undefined;
  if (match.skipHold()) return;
  if (match.phase === 'roundOver' || match.phase === 'killcam') return advanceMatch();
  if (!canAim()) return;
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
  aimAt(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => dragging && aimAt(e.clientX, e.clientY));
const endDrag = () => (dragging = false);
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

/** Aiming is dragging on the field, turning the wheel for the angle or sliding the bar for the power. */
const touchAimHandlers = {
  aim(change: { angle?: number; power?: number }) {
    if (!match || !canAim()) return;
    const p = match.players[match.viewer ?? match.current];
    dispatchInput({ kind: 'aim', angle: change.angle ?? p.angle, power: change.power ?? p.power });
  },
  touched: () => sound.unlock(),
};
const touchBar = document.querySelector<HTMLElement>('#touch-bar')!;
const powerBar = new TouchPower(touchAimHandlers);
const touchWheel = new TouchWheel(touchAimHandlers);
const touchStick = new TouchStick(touchAimHandlers);
touchBar.prepend(powerBar.el);
document.body.append(touchWheel.el, touchStick.el);
/** The wheel sits in the right corner of the screen, or — a setting on a touch screen — in the left one, and the power bar and the fire button follow. */
function applyWheelSide(): void {
  document.documentElement.classList.toggle('wheel-left', settings.wheelSide === 'left');
  document.documentElement.classList.toggle('touch-stick-mode', settings.touchControls === 'stick');
  touchWheel.setSide(settings.wheelSide);
}
applyWheelSide();
function applyMenuMotion(): void {
  document.documentElement.classList.toggle('menu-motion-less', settings.lessMenuMotion);
}
applyMenuMotion();

onPress(pauseButton, () => {
  sound.unlock();
  if (screen === 'play' && !menu.isOpen) escapeAction();
});
onPress(touchFire, () => {
  sound.unlock();
  // The button hides a frame after a menu opens over the field (the result after the last round): a tap meant for it then must not act.
  if (!menu.isOpen) primaryAction();
});
onPress(touchPower, () => {
  sound.unlock();
  if (match?.powerUps) dispatchInput({ kind: 'power' });
});
onPress(clipButton, () => {
  sound.unlock();
  saveClip();
});
// A plain click: the share sheet needs the browser's own user activation.
clipShareButton.addEventListener('click', shareOfferedClip);

// ————————————————————————————— Loop —————————————————————————————

document.addEventListener('fullscreenchange', () => menu.refresh());

/** When the controls were last checked against the ships. */
let coverAt = 0;

function syncButtons(): void {
  const playing = screen === 'play' && !menu.isOpen && !!match;
  const m = match;
  // The way into the pause menu: a button for a thumb, and for a mouse too, where Esc does the same.
  if (pauseButton.hidden === playing) pauseButton.hidden = !playing;
  const pauseTitle = coarsePointer.matches ? '' : `${t('pause.title')} (${cap('Esc')})`;
  if (playing && (pauseButton.ariaLabel !== t('pause.title') || pauseButton.title !== pauseTitle)) {
    pauseButton.ariaLabel = t('pause.title');
    pauseButton.title = pauseTitle;
  }
  let touchLabel: string | null = null;
  if (playing && coarsePointer.matches && m) {
    // The announcement of a Mayhem round waits for a tap (online only the host's).
    if (m.revealing) touchLabel = m.canAdvance ? t('common.next') : null;
    else if (canAim()) touchLabel = m.placing ? t('powerup.jump') : m.salvo ? t('common.ready') : t('common.fire');
    // A splitter in the air: the fire button splits the shot.
    else if (splitterInAir(m)) touchLabel = t('powerup.splitNow');
    else if (m.phase === 'roundOver') touchLabel = t('common.next');
    else if (m.phase === 'killcam' && !recorder.recording) touchLabel = t('common.skip');
  }
  if (training?.step === 'done') touchLabel = null;
  touchFire.disabled = !!training && (training.step === 'angle' || training.step === 'power');
  if (touchFire.hidden !== !touchLabel) touchFire.hidden = !touchLabel;
  if (touchLabel && touchFire.textContent !== touchLabel) touchFire.textContent = touchLabel;

  // Power-ups on touch: a placement or a preview has a button of its own while its ship is aiming.
  const holder = playing && coarsePointer.matches && m?.powerUps && canAim() ? m.players[m.viewer ?? m.current] : null;
  const power = holder && holder.powerUp && holder.powerUp !== 'splitter' && holder.powerUp !== 'shield' ? holder : null;
  if (touchPower.hidden !== !power) touchPower.hidden = !power;
  if (power) {
    const kind = power.powerUp!;
    const label = `${power.armed || m!.placing ? '● ' : ''}${powerUpName(kind).toUpperCase()}`;
    if (touchPower.textContent !== label) touchPower.textContent = label;
    touchPower.style.setProperty('--power', powerUpColor(kind));
  }

  // The wheel and the bar aim for whoever is aiming; a placement is aimed on the field itself.
  const aiming = playing && coarsePointer.matches && canAim() && !m!.placing ? m!.players[m!.viewer ?? m!.current] : null;
  const aim = aiming && { angle: aiming.angle, power: aiming.power, maxPower: m!.settings.maxPower, fixedPower: m!.settings.fixedPower };
  const stick = settings.touchControls === 'stick';
  powerBar.update(stick ? null : aim);
  touchWheel.update(stick ? null : aim);
  touchStick.update(stick ? aim : null);

  // A control over a ship fades, so the ship shows through (a few times a second is plenty: ships and controls hardly move).
  const now = performance.now();
  if (now - coverAt > 100) {
    coverAt = now;
    const controls = [pauseButton, touchFire, touchPower, powerBar.el, touchWheel.el, touchStick.el];
    if (playing && coarsePointer.matches && m && m.phase !== 'killcam') {
      const points = m.world.ships.flatMap((ship) => (ship.alive ? [renderer.project(ship.x, ship.y, null, false)] : []));
      fadeOverShips(controls, points, innerWidth);
    } else {
      clearFade(controls);
    }
  }

  if (clipOffer && (clipOffer.match !== m || Date.now() > clipOffer.until)) clipOffer = null;
  const canShare = playing && !!clipOffer;
  if (clipShareButton.hidden === canShare) clipShareButton.hidden = !canShare;
  const canClip = playing && !canShare && m?.canSaveClip && ClipRecorder.supported && !recorder.recording;
  if (clipButton.hidden === canClip) clipButton.hidden = !canClip;
  banner.update(screen === 'play', !!overlay.querySelector('.screen--title'));
}

/** The vote to skip the round (by when it lapses) that the touch menu has already been put up for. */
let askedVote = -1;
let askedVoteMatch: Match | null = null;
let voteMenuOpen = false;

/**
 * A ship that has pods circling it hits an enemy: its fans cheer — the pods hop and flash, and the cheer is called out
 * over the ship, bigger the more pods there are, to those who see the pods (`Renderer.drawPods`). It makes no sound of
 * its own: the hit has one.
 */
function cheer(m: Match, killer: number): void {
  const fans = m.fansOf(m.sideOf(killer));
  if (!fans) return;
  renderer.cheer(m, killer);
  const ship = m.world.ships[killer];
  if (m.rooting) effects.callout('cheer', t('bets.cheer', { n: fans }), ship.x, ship.y, COLORS.sodium, fans >= 3, -46);
}

/** The newest settled bet per match, so each one is announced on the field once. */
const announced = new WeakMap<Match, number>();

/** What your bet came to, floating over the side you bet on, once the killcam is out of the way. */
function announceBets(m: Match): void {
  const book = m.betBook;
  if (!announced.has(m)) announced.set(m, book.settled.reduce((id, bet) => Math.max(id, bet.id), 0));
  if (m.phase === 'killcam') return;
  let seen = announced.get(m)!;
  for (const bet of book.settled) {
    if (bet.id <= seen) continue;
    seen = bet.id;
    if (bet.player !== m.bettor || m.bettor === null) continue;
    const at = bet.pick === PICK_DRAW ? { x: m.world.width / 2, y: m.world.height / 2 } : m.world.ships[bet.pick];
    effects.callout('bet', `${bet.delta > 0 ? '+' : '−'}${fmtInt(Math.abs(bet.delta))}`, at.x, at.y, bet.won ? COLORS.sodium : COLORS.boneDim, bet.won, -48);
    if (bet.won) sound.combo();
  }
  announced.set(m, seen);
}

let last = performance.now();
/** The attract match behind the menu runs at 30 fps: nobody plays it, and every frame repaints the whole canvas. */
const ATTRACT_FRAME_MS = 1000 / 30;
function frame(now: number): void {
  if (onboarding) {
    last = now;
    requestAnimationFrame(frame);
    return;
  }
  gamepads.poll(now);
  // A few ms of slack, so a 60 Hz display draws every second frame rather than every third.
  if (screen !== 'play' && now - last < ATTRACT_FRAME_MS - 4) {
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (training && !menu.isOpen) {
    const previous = training.match;
    training.update(dt);
    if (previous !== training.match) {
      match = training.match;
      wire(match);
      effects.clear();
    }
  }
  const began = perf ? performance.now() : 0;
  const m = active();
  // Nobody should watch the screen dim in the middle of a match; the title screen and the results let it.
  screenWake.set(screen === 'play' && m.phase !== 'gameOver');
  // The seed badge (a shortcut into /dev/aim.html) follows the same switch that serves the page.
  debugSeedBadge.hidden = !import.meta.env.DEBUG_AIM || screen !== 'play' || !match;
  if (!debugSeedBadge.hidden) {
    const current = match!;
    const shooterId = current.current >= 0 ? current.current : Math.max(0, current.viewer ?? 0);
    const shooter = current.players[shooterId];
    const activeGrace = shooter && shooter.shots < current.settings.neighborGrace ? current.settings.neighborGrace : 0;
    const teams = current.teamMode ? ` · TEAMS ${current.teamMode} [${current.players.map((p) => p.team).join(',')}]` : ' · FFA';
    debugSeedBadge.textContent = `SEED ${current.worldSeed} · ${current.mode.toUpperCase()} · ${current.players.length} SHIPS · ${current.settings.maxPlanets} MAX PLANETS${teams}`;
    const query = new URLSearchParams({
      seed: String(current.worldSeed),
      mode: current.mode,
      ships: String(current.players.length),
      planets: String(current.settings.maxPlanets),
      teams: String(current.teamMode),
      teamIds: current.players.map((p) => p.team ?? 0).join(','),
      shooter: String(shooterId),
      angle: String(shooter?.angle ?? 0),
      power: String(shooter?.power ?? 50),
      aimPower: String(shooter?.power ?? 50),
      edges: current.rules.edges,
      shotTime: String(current.rules.timeLimit),
      grace: String(activeGrace),
      style: String(current.settings.styleBonuses),
      fixed: String(current.settings.fixedPower),
      fixedPower: String(current.settings.fixedPowerLevel),
      maxPower: String(current.settings.maxPower),
    });
    debugSeedBadge.href = `/dev/aim.html?${query}`;
  }
  const net = online();
  // Online the others keep playing, so a menu on top doesn't stop the world.
  const paused = screen === 'play' && !net && (menu.isOpen || (!!uiPreview && uiPreview.endsWith('card')));
  const empty = screen !== 'play' && !settings.menuBackground;
  if (!paused && !empty) {
    if (!training && (!net || net.isHost)) m.update(dt);
    if (supernovaDemo && m === supernovaDemo.match) supernovaDemo.tick(dt);
    effects.update(dt, m.world);
    extensions.effectFrame(m, m !== attract);
    effects.infall(m.falling(), m.world.holes[0], dt, painterFor(getLook()).fallDust);
    if (infallDemo && m === infallDemo.match) infallDemo.tick(dt);
    // A shot flying through a nebula sheds wisps of gas, so its slowing down shows.
    if (m.world.nebulae.length) {
      for (const vs of m.scene().volley?.shots ?? []) {
        const s = vs.shot;
        if (!s.end && s.inField && inPowerUpNebula(m.world.nebulae, s.x, s.y)) effects.nebulaDrag(s.x, s.y, s.vx, s.vy, dt, POWER_UP_COLORS.nebula);
      }
    }
  }
  net?.update(dt);
  // On a touch screen there is no key to answer a vote to skip the round with: the answer comes up as a menu.
  if (voteMenuOpen && !menu.isOpen) voteMenuOpen = false;
  if (voteMenuOpen && (!m.skipVote || m.skipVote.until !== askedVote || !m.canAnswerSkip(m.viewer))) {
    voteMenuOpen = false;
    menu.close();
  }
  if (screen === 'play' && net && (coarsePointer.matches || lastInput() === 'pad') && !menu.isOpen && m.canAnswerSkip(m.viewer) && (m !== askedVoteMatch || m.skipVote!.until !== askedVote)) {
    askedVote = m.skipVote!.until;
    askedVoteMatch = m;
    voteMenuOpen = true;
    menu.open(() => skipVoteScreen(app));
  }
  paintPauseBanner(screen === 'play' && net ? m : null, !!net?.isHost);
  const crowd = screen === 'play' && net && !net.isSpectator ? m.crowd.seats.filter((seat) => seat.present).length : 0;
  standsBadge.hidden = crowd === 0;
  if (crowd) {
    const text = t('stands.badge', { n: crowd });
    if (standsBadge.dataset.text !== text) {
      standsBadge.dataset.text = text;
      standsBadge.replaceChildren(eyeIcon(), text);
    }
  }
  const updated = perf ? performance.now() : 0;
  if (empty) renderer.drawEmpty();
  else {
    renderer.draw(
      m,
      effects,
      { hud: screen === 'play', fullScreen: screen !== 'play' || menu.isOpen, touch: coarsePointer.matches, recording: recorder.recording, keyHints: !betPointer && lastInput() !== 'pad', aimCardDodge: settings.aimCardDodge, seatNumbers: settings.colorblind },
      paused ? 0 : dt,
    );
  }
  perf?.frame(now, updated - began, performance.now() - updated);
  if (screen === 'play' && m === match) announceBets(m);
  document.body.classList.toggle('is-playing', screen === 'play');
  syncButtons();
  if (training) trainingGuide?.update(training, renderer, menu.isOpen);
  // The overlay is watched; what else decides where the chat goes is cheap to compare each frame.
  if (chat && (screen !== chatSeen.screen || menu.isOpen !== chatSeen.menuOpen || match !== chatSeen.match)) {
    chatSeen = { screen, menuOpen: menu.isOpen, match };
    chat.update();
  }
  requestAnimationFrame(frame);
}

if (import.meta.env.DEV || import.meta.env.VITE_BENCH) {
  // Handle for poking at the running game from the dev console, and for the browser benchmark (a build made with VITE_BENCH set).
  Object.assign(window, { slingshot: { app, attract, settings, renderer, get match() { return match; } } });
}

if (import.meta.env.DEV) {
  // Switches for the accessibility modes in the dev build; a change made in the settings shows in them too (see `settingsChanged`).
  devToggles = mountDevToggles({
    colorblind: {
      get: () => settings.colorblind,
      set(on) {
        settings.colorblind = on;
        app.settingsChanged();
        if (menu.isOpen && !isTyping(document.activeElement)) menu.rebuild();
      },
    },
    pad: {
      set(on) {
        devPadHints = false;
        markInput(on ? 'pad' : 'keyboard');
        devPadHints = on;
      },
    },
    experiments: () => (screen === 'play' && match ? match.experiments : []),
    online: () => (session ? { relay: session.client.address, room: session.room, tournament: session.tournament } : null),
    startTournament: () => session?.startTournament(),
  });
}

function stopTraining(): void {
  trainingGuide?.dispose();
  trainingGuide = null;
  training?.dispose();
  training = null;
  restartTraining = null;
  const ended = trainingEnded;
  trainingEnded = null;
  ended?.();
  setLook(settings.look);
}

/**
 * A tutorial is a local match on #stage, with the very same HUD, controls and event effects. However it is left
 * (to the first game, to the menu, or from the pause menu) it goes through `stopTraining`, which runs `ended`.
 */
function beginTraining(options: { look?: Look; progress?: string; ended?: () => void } = {}): void {
  stopTraining();
  session?.disconnect();
  setLook(options.look ?? settings.look);
  trainingEnded = options.ended ?? null;
  restartTraining = () => {
    match?.dispose();
    training = new Training(settings);
    match = training.match;
    wire(match);
    screen = 'play';
    effects.clear();
    menu.close();
    canvas.focus();
  };
  restartTraining();
  trainingGuide = mountTrainingGuide({
    settings,
    progress: options.progress,
    skip: () => app.toTitle(),
    toMenu: () => app.toTitle(),
    firstGame: () => app.start('classic', firstDuelSettings(settings)),
    restart: () => restartTraining?.(),
    assist: () => training?.assist(),
    togglePreview: () => training?.togglePreview(),
  });
}

async function boot(): Promise<void> {
  // Canvas text needs the web fonts loaded before the first draw.
  const fonts = [`800 32px ${FONTS.display}`, `400 16px ${FONTS.body}`, `700 16px ${FONTS.body}`, `400 16px ${FONTS.mono}`, `700 16px ${FONTS.mono}`];
  await Promise.race([Promise.all(fonts.map((f) => document.fonts.load(f))), new Promise((r) => setTimeout(r, 1500))]);
  if (supernovaDemo || infallDemo) {
    match = (supernovaDemo ?? infallDemo)!.match;
    screen = 'play';
    wire(match);
    effects.clear();
    requestAnimationFrame(frame);
    return;
  }
  if (uiPreview) {
    match = createUiPreview(uiPreview);
    screen = 'play';
    wire(match);
    effects.clear();
    if (uiPreview.endsWith('pause')) menu.open(() => pauseScreen(app, match));
    if (uiPreview.endsWith('-live')) mountViewSwitch(match);
    requestAnimationFrame(frame);
    return;
  }
  // The dev build's view through a pretend player: this tab takes its seat and its tournament person over.
  const impersonating = import.meta.env.DEV ? readImpersonation(location.search) : null;
  if (impersonating) {
    allowOnlineForVisit();
    keepTournamentTokenInTab();
    const address = botAddress(impersonating.relay, impersonating.level);
    if (impersonating.tournament) saveTournamentToken({ token: impersonating.tournament, server: address, at: Date.now() });
    showImpersonationChip(impersonating);
    app.toTitle();
    const online = multiplayer();
    void online.connect(address).then(() => {
      if (impersonating.seat) {
        online.takeSeat(impersonating.seat);
        app.openLobby();
      } else app.openTournament();
    });
  }
  // An invite link opens the lobby by itself and joins the named room after connecting; offline, it asks first.
  else if (readInvite(location.search, location.hash)) {
    if (onlineAllowed()) app.openLobby();
    else {
      app.toTitle();
      requireOnline(app, () => app.openLobby());
    }
  }
  else {
    app.toTitle();
    // The statistics page has no menu entry: it is at /stats.
    if (isPrivacyPath(location.pathname)) menu.push(() => privacyScreen(app));
    else if (isTermsPath(location.pathname)) menu.push(() => termsScreen(app));
    else if (statsAvailable() && /\/stats\/?$/.test(location.pathname)) requireOnline(app, () => menu.push(() => statsScreen(app)));
    else if (forcedDay) {
      if (new URLSearchParams(location.search).has('start')) {
        app.startDaily();
      } else {
        menu.push(() => dailyScreen(app));
      }
    }
  }
  const onboardingPreview = import.meta.env.DEV && (requestedPreview === 'onboarding' || requestedPreview === 'onboarding-training');
  const ordinaryStart = !requestedPreview && !forcedDay && !readInvite(location.search, location.hash) && !/\/stats\/?$/.test(location.pathname) && !isPrivacyPath(location.pathname) && !isTermsPath(location.pathname);
  if (onboardingPreview || (ordinaryStart && needsOnboarding() && !introSkipped(location.search))) {
    // The look is the player's from the moment it is chosen, so the settings (even opened from the tutorial's pause menu)
    // show and keep it. The preview in the dev build changes nothing that is saved.
    const choose = (look: Look): void => {
      if (onboardingPreview) return;
      settings.look = look;
      app.settingsChanged();
    };
    const finish = (): void => {
      if (!onboardingPreview) finishOnboarding();
    };
    const progress = t('onboarding.progress', { n: 3 });
    if (requestedPreview === 'onboarding-training') beginTraining({ progress, ended: finish });
    else onboarding = openOnboarding({
      settings,
      sound,
      initialLook: returningPlayer ? builtInLookOf(settings.look) : RECOMMENDED_LOOK,
      online: !onboardingPreview && onlineDecided() ? onlineAllowed() : null,
      skip: (look) => {
        onboarding = null;
        choose(look);
        // Skipped before answering: offline, and said so, so a later visit does not take it for a player from before the question.
        if (!onboardingPreview && !onlineDecided()) setOnline(false);
        finish();
        app.toTitle();
      },
      chooseOnline: (on) => {
        if (!onboardingPreview) setOnline(on);
      },
      startTraining: (look) => {
        onboarding = null;
        choose(look);
        beginTraining({ look, progress, ended: finish });
      },
    });
  }
  requestAnimationFrame(frame);
}
void boot();
