# The platform seam

The game runs in a browser. A host application runs the same TypeScript core in a web view and answers a few things its own way: where files are kept, which features this device may use, where sound comes out, what happens when the app is sent away. Those answers are the **ports** in [`src/platform/ports.ts`](../src/platform/ports.ts): the interfaces, `platform()` and `setPlatform`. The core reads a port through `platform()` and never reaches for the browser global behind it; the web build's adapter (`WEB_PLATFORM`, in [`web-adapter.ts`](../src/platform/web-adapter.ts)) does, and a host replaces what it needs.

```ts
setPlatform({ storage, entitlements, audio, lifecycle });   // before the game starts; what it leaves out stays the web build's
platform().storage.getItem(key);          // in the game, at the moment of use, never kept in a variable
```

`setPlatform` starts from the web build's ports on every call, so two calls do not add up. `resetPlatform()` is for tests.

**Wiring.** `main.ts` needs no line for it: a host's entry file calls `setPlatform` first and imports the game after, and every port is read when it is used. (An ES import runs its module first, so `import './platform'` above `import './main'` does it.) Nothing in the core runs a port at import time except `ui/stats/facts.ts`, which reads tab storage once when it loads: a host must have set its ports by then.

## What is a port now

| Port | Interface | Web adapter | Who uses it |
| --- | --- | --- | --- |
| `storage` | `getItem`, `setItem`, `removeItem`, `clear`: text under a key, the shape of the browser's `Storage` | `localStorage`, looked up at each call | settings, introduction, online choice, browser id, daily records, lobby preferences, custom presets, tournament templates and token, `extensionStore`, the chat's collapsed flag, the install hint, "delete my data" |
| `tabStorage` | the same, lasting as long as the tab | `sessionStorage` | the tournament token of a pretend player (dev), the menu's facts |
| `entitlements` | `isUnlocked(feature)`, `onChange(listener)` | the features named in `VITE_UNLOCKED_FEATURES` (comma list, `*` for all; unset: none) | `Extension.requires`; `main.ts` listens with `onChange` and calls `ExtensionHost.add` |
| `audio` | `createContext()` | `new AudioContext()` | `platform/audio.ts` (`Sound.unlock`), through which the sound registry's sounds play too |
| `lifecycle` | `onSuspend(listener)`, `onResume(listener)`, each returning the unsubscribe | the page's `visibilitychange` (hidden, shown) | `platform/wakelock.ts` (`ScreenWake`, which `main.ts` hands the port to) |
| `sharing` | `copy(text)`, rejecting when it could not | `navigator.clipboard.writeText` | the room code and invite link (`ui/lobby`), the tournament code (`ui/tournament`), the daily result (`ui/daily`) |
| `links` | `open(url)` | `window.open(url, '_blank', 'noopener')` | the privacy page (`ui/screens/online.ts`) |
| `fullscreen` | `toggle()`, `isActive()` | `requestFullscreen`, `fullscreenElement` | the pause menu and the F key (`main.ts`) |
| `relayPass` | `current(relay)` (the pass for the relay at that address, or `null`), `onChange(listener)` returning the unsubscribe | `null`: the web build has no pass | `net/multiplayer.ts`, for a relay that says it takes [passes](multiplayer.md#passes) |

**Storage contract.** Reads are synchronous: a host loads its file or keychain into memory when it starts. A write may be saved later. Any call may throw (blocked, full, missing); every caller already catches that and carries on without the value, so an adapter may throw rather than invent an answer. The adapter looks up the browser's storage at each call, so a blocked `localStorage` fails inside the caller's own `try`, as before. `memoryStorage()` is the in-memory stand-in for a host that is not ready yet and for tests. The size limit stays with the callers that care (`extensionStore` refuses a value over 200 KB); a port has none of its own.

**Relay pass contract.** `current` answers at once: a host fetches a pass in its own time, keeps it, and calls the `onChange` listeners when there is a new one. The address is handed over so that a host does not give its pass to a relay somebody typed in.

```ts
setPlatform({
  relayPass: {
    current: (relay) => (relay === MY_RELAY ? keptPass : null),
    onChange: (listener) => onPassRenewed(listener),   // returns the unsubscribe
  },
});
```

**Entitlements contract.** A feature is a short name that the game or an extension picks. Whoever answers (a build setting, a host's own source) is its own business; the game never learns where the answer comes from, and nothing is reported anywhere. `Extension.requires` keeps an extension out of `enabledExtensions` while its feature is locked. It is asked on top of the enabled rule (`setEnabledRule`), so a rule cannot let a locked extension in. The list is built once when the game starts: a feature granted while playing is picked up through `onChange`: `main.ts` asks `enabledExtensions` again and `ExtensionHost.add` starts the ones that are new. Nothing is turned off that way: a feature that locks again takes effect at the next start.

## Survey: where the core touches the host

Counted in `src/`, outside `debug/`. **Now** is what a host needs first; **next** and **later** are ports to add when a host needs them, each a small interface of its own.

| Host thing | Where | Port | When |
| --- | --- | --- | --- |
| `localStorage` | 9 files in `data/`, `ui/room/chat.ts`, `platform/pwa.ts`, `ui/screens/settings.ts` | `storage` | **done** |
| `sessionStorage` | `data/tournamentToken.ts` (dev), `ui/stats/facts.ts` | `tabStorage` | **done** |
| Which features this device may use | new | `entitlements` | **done** |
| Audio output | `platform/audio.ts`: one `AudioContext`, created on the first sound, a gain per channel (menu, game) | `audio` | **done** |
| Page lifecycle | `visibilitychange` in `platform/wakelock.ts` and `pwa.ts`; `pagehide` in `net/multiplayer.ts` (leave the room when the tab closes) | `lifecycle` | **done** for the wake lock. `pwa.ts` stays on the page: a host registers no `Pwa`. `pagehide` is a tab closing, not a suspend, and stays in `net/` |
| Wake lock | `platform/wakelock.ts` (`ScreenWake`, takes its `navigator` as an argument) | `ScreenWake` already has the seam: a host passes its own | later |
| Haptics | none: nothing vibrates today | `Haptics`: `pulse(kind)` | not added: no feature calls it, and a port nobody uses is a promise nobody keeps |
| Clipboard and share | `navigator.clipboard.writeText` in `ui/lobby/index.ts`, `ui/tournament/index.ts`, `ui/daily/daily.ts` | `sharing` (`copy`) | **done**. A `share` sheet is no port yet: nothing calls one |
| Open a link | `window.open` in `ui/screens/online.ts` (privacy page); the invite and coffee links are anchors | `links` | **done** for the one call; anchors stay anchors |
| Fullscreen | `main.ts` (`requestFullscreen`, `fullscreenElement`) | `fullscreen` | **done** |
| Install and update hints | `platform/pwa.ts`: service worker, `beforeinstallprompt`, iOS hint, `display-mode: standalone` | none: a host does not register `Pwa` | later. Which of the three hints show is decided by plain functions, so a host leaves them out in its entry |
| Input device | `platform/input-device.ts` (last device used), `ui/gamepad/gamepad.ts` (`navigator.getGamepads`, injectable `PadSource`) | `Platform info`: `touch`, `gamepads()` | later; `fromNavigator` is already a parameter |
| Platform info | none | `name`, `touch` | not added: nothing asks a host for its name, and `input-device.ts` and the media queries already read the device |
| Device and viewport | `matchMedia` for `pointer: coarse`, `prefers-reduced-motion` and width breakpoints in `main.ts` and `ui/`; `env(safe-area-inset-*)` in five CSS files | `Platform info`: `name`, `touch`, `safeAreas` | later; CSS keeps working in a web view, so a host needs this only for a frame of its own around the page |
| Time | `performance.now`, `requestAnimationFrame` in `main.ts` and `ui/` | none | not a port: the same in every web view |
| Relay address | `VITE_MULTIPLAYER_SERVER` (build) read in `net/multiplayer.ts`, `ui/lobby`, `ui/tournament`, `ui/daily/leaderboard.ts`; the player can type another in the lobby | `Config`: `relayUrl` | later; a host builds with its own value today |
| Online consent | `data/online.ts`: the player's choice in `storage`, `?nointro` allows it for a visit | none: it stays a core rule, and it is stored through `storage` already | — |
| Language | `navigator.language` through `platform/i18n.ts` (`detectLang`) | none | not a port |

## Adding a port

1. Name it by what the game needs, not by what a platform offers. Keep the interface as small as the callers need.
2. Put the interface in `ports.ts` and add it to `Platform`; put the web adapter in `web-adapter.ts` and into `WEB_PLATFORM`.
3. Move one user onto it, reading `platform().x` at the point of use. Leave the caller's error handling as it was.
4. Test it with a fake adapter (`tests/platform/ports.test.ts`): set it with `setPlatform`, check the game used it and the browser's global did not.

A port never carries tracking, identity or analytics: the game has none in the web build and a port is no way in for one. A host answers `entitlements` from whatever it has, and the game asks only `isUnlocked(feature)`.
