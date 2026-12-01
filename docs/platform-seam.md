# The platform seam

The game runs in a browser. A host application runs the same TypeScript core in a web view and answers a few things differently: where files are kept, which features this device may use. Those answers are the **ports** in [`src/platform/ports.ts`](../src/platform/ports.ts). The core reads a port through `platform()` and never reaches for the browser global behind it; the web build's adapter (`WEB_PLATFORM`) does, and a shell replaces what it needs.

```ts
setPlatform({ storage, entitlements });   // before the game starts; what it leaves out stays the web build's
platform().storage.getItem(key);          // in the game, at the moment of use, never kept in a variable
```

`setPlatform` starts from the web build's ports on every call, so two calls do not add up. `resetPlatform()` is for tests.

**Wiring.** `main.ts` needs no line for it: a shell's entry file calls `setPlatform` first and imports the game after, and every port is read when it is used. (An ES import runs its module first, so `import './shell'` above `import './main'` does it.) Nothing in the core runs a port at import time except `ui/stats/facts.ts`, which reads tab storage once when it loads: a shell must have set its ports by then.

## What is a port now

| Port | Interface | Web adapter | Who uses it |
| --- | --- | --- | --- |
| `storage` | `getItem`, `setItem`, `removeItem`, `clear`: text under a key, the shape of the browser's `Storage` | `localStorage`, looked up at each call | settings, introduction, online choice, browser id, daily records, lobby preferences, custom presets, tournament templates and token, `extensionStore`, the chat's collapsed flag, the install hint, "delete my data" |
| `tabStorage` | the same, lasting as long as the tab | `sessionStorage` | the tournament token of a pretend player (dev), the menu's facts |
| `entitlements` | `isUnlocked(feature)`, `onChange(listener)` | the features named in `VITE_UNLOCKED_FEATURES` (comma list, `*` for all; unset: none) | `Extension.requires` |

**Storage contract.** Reads are synchronous: a shell loads its file or keychain into memory when it starts. A write may be saved later. Any call may throw (blocked, full, missing); every caller already catches that and carries on without the value, so an adapter may throw rather than invent an answer. The adapter looks up the browser's storage at each call, so a blocked `localStorage` fails inside the caller's own `try`, as before. `memoryStorage()` is the in-memory stand-in for a shell that is not ready yet and for tests. The size limit stays with the callers that care (`extensionStore` refuses a value over 200 KB); a port has none of its own.

**Entitlements contract.** A feature is a short name that the game or an extension picks. Whoever answers (a build setting, a host's own source) is its own business; the game never learns where the answer comes from, and nothing is reported anywhere. `Extension.requires` keeps an extension out of `enabledExtensions` while its feature is locked. It is asked on top of the enabled rule (`setEnabledRule`), so a rule cannot let a locked extension in. The list is built once when the game starts: a grant made while playing takes effect at the next start, until something re-reads it (`onChange` is there for that, nothing listens yet).

## Survey: where the core touches the host

Counted in `src/`, outside `debug/`. **Now** is what a shell needs first; **next** and **later** are ports to add when a shell needs them, each a small interface of its own.

| Host thing | Where | Port | When |
| --- | --- | --- | --- |
| `localStorage` | 9 files in `data/`, `ui/room/chat.ts`, `platform/pwa.ts`, `ui/screens/settings.ts` | `storage` | **done** |
| `sessionStorage` | `data/tournamentToken.ts` (dev), `ui/stats/facts.ts` | `tabStorage` | **done** |
| Which features this device may use | new | `entitlements` | **done** |
| Audio output | `platform/audio.ts`: one `AudioContext`, created on the first sound, a gain per channel (menu, game) | `Audio`: `createContext()` and nothing more; a shell that wants native output hands back a context-like object | next. Another session is changing the sound registry in that file; the port goes in at the one place the context is created |
| Page lifecycle | `visibilitychange` in `platform/wakelock.ts` and `pwa.ts`; `pagehide` in `net/multiplayer.ts` (leave the room when the tab closes) | `Lifecycle`: `onSuspend`, `onResume`, `onBackButton` | next. A shell pauses the match and leaves the room on suspend; `net/` is off limits for now |
| Wake lock | `platform/wakelock.ts` (`ScreenWake`, takes its `navigator` as an argument) | `ScreenWake` already has the seam: a shell passes its own | later |
| Haptics | none: nothing vibrates today | `Haptics`: `pulse(kind)` | later, when a feature wants it |
| Clipboard and share | `navigator.clipboard.writeText` in `ui/lobby/index.ts`, `ui/tournament/index.ts`, `ui/daily/daily.ts` | `Share`: `copy(text)`, `share({ text, url })` | next; three call sites, each with its own "copied" feedback |
| Open a link | `window.open` in `ui/screens/online.ts` (privacy page); the invite and coffee links are anchors | `openUrl(url)` | later |
| Fullscreen | `main.ts` (`requestFullscreen`, `fullscreenElement`) | `Window`: `toggleFullscreen`, `isFullscreen` | later; a shell is fullscreen already |
| Install and update hints | `platform/pwa.ts`: service worker, `beforeinstallprompt`, iOS hint, `display-mode: standalone` | none: a shell does not register `Pwa` | later. Which of the three hints show is decided by plain functions, so a shell leaves them out in its entry |
| Input device | `platform/input-device.ts` (last device used), `ui/gamepad/gamepad.ts` (`navigator.getGamepads`, injectable `PadSource`) | `Platform info`: `touch`, `gamepads()` | later; `fromNavigator` is already a parameter |
| Device and viewport | `matchMedia` for `pointer: coarse`, `prefers-reduced-motion` and width breakpoints in `main.ts` and `ui/`; `env(safe-area-inset-*)` in five CSS files | `Platform info`: `name`, `touch`, `safeAreas` | later; CSS keeps working in a web view, so a shell needs this only for a native frame around the page |
| Time | `performance.now`, `requestAnimationFrame` in `main.ts` and `ui/` | none | not a port: the same in every web view |
| Relay address | `VITE_MULTIPLAYER_SERVER` (build) read in `net/multiplayer.ts`, `ui/lobby`, `ui/tournament`, `ui/daily/leaderboard.ts`; the player can type another in the lobby | `Config`: `relayUrl` | later; a shell builds with its own value today |
| Online consent | `data/online.ts`: the player's choice in `storage`, `?nointro` allows it for a visit | none: it stays a core rule, and it is stored through `storage` already | — |
| Language | `navigator.language` through `platform/i18n.ts` (`detectLang`) | none | not a port |

## Adding a port

1. Name it by what the game needs, not by what a platform offers. Keep the interface as small as the callers need.
2. Put the type and the web adapter in `ports.ts`; add it to `Platform`.
3. Move one user onto it, reading `platform().x` at the point of use. Leave the caller's error handling as it was.
4. Test it with a fake adapter (`tests/platform/ports.test.ts`): set it with `setPlatform`, check the game used it and the browser's global did not.

A port never carries tracking, identity or analytics: the game has none in the web build and a port is no way in for one. A shell answers `entitlements` from whatever it has, and the game asks only `isUnlocked(feature)`.
