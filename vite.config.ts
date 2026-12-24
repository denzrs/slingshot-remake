import { existsSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';
import { perfReports } from './dev/perf-reports';
import { devRoute } from './dev/routes';
import { buildWorker } from './scripts/pwa/worker';

const HEAVY_SIM_TESTS = [
  'tests/golden/matches-*.test.ts',
  'tests/game/replay-*.test.ts',
  'tests/game/match.test.ts',
  'tests/game/mayhem-match.test.ts',
  'tests/game/snapshot-roundtrip.test.ts',
  'tests/game/shot-of-day.test.ts',
  'tests/sim/challenge.test.ts',
  'tests/sim/challenge-sectors-*.test.ts',
  'tests/sim/cpu-levels.test.ts',
];

const NET_TESTS = ['tests/net/**/*.test.ts'];

/**
 * Finds test files (outside `tests/net/`) that call `vi.mock` / `vi.doMock`.
 * Those few files run with module isolation enabled so mocked modules never leak into
 * the shared module graph used by the non-isolated `fast` project.
 */
function findMockedTests(): string[] {
  const root = join(process.cwd(), 'tests');
  if (!existsSync(root)) return [];
  const mocked: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent<string>[]) {
    if (!entry.isFile() || !entry.name.endsWith('.test.ts')) continue;
    const full = join(entry.parentPath, entry.name);
    const rel = relative(process.cwd(), full).split(sep).join('/');
    if (rel.startsWith('tests/net/')) continue;
    const text = readFileSync(full, 'utf8');
    if (/\bvi\.(?:mock|doMock)\s*\(/.test(text)) mocked.push(rel);
  }
  return mocked.sort();
}

const MOCKED_TESTS = findMockedTests();
const BASE_EXCLUDE = [...configDefaults.exclude, '.claude/**'];

/** The dev hub and its tools never resolve through the production SPA fallback. */
function devPagesGate(): Plugin {
  const gate = (development: boolean) => (req: { url?: string }, res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }, next: () => void) => {
    const route = devRoute(req.url ?? '/', development, !!process.env.DEBUG_AIM);
    if (!route) return next();
    res.statusCode = route.status;
    if ('location' in route) res.setHeader('Location', route.location);
    res.end('message' in route ? route.message : undefined);
  };
  return {
    name: 'dev-pages-gate',
    configureServer(server) { server.middlewares.use(gate(true)); },
    configurePreviewServer(server) { server.middlewares.use(gate(false)); },
  };
}

/**
 * `/stats` opens the statistics page and `/privacy` the privacy page (the game reads the path itself). A static host only
 * answers for files that exist, so the build also carries the page as `stats/index.html` and `privacy/index.html` – the same
 * page, its relative links stepping up one level. The dev and preview servers already answer any path with the page.
 */
function statsRoute(): Plugin {
  return {
    name: 'stats-route',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset' || typeof page.source !== 'string') return;
      for (const route of ['stats', 'privacy', 'terms']) this.emitFile({ type: 'asset', fileName: `${route}/index.html`, source: page.source.replaceAll('="./', '="../') });
    },
  };
}

/**
 * The service worker (`scripts/pwa/sw.js`) with the build's file list in it, emitted as `sw.js` at the root so its scope is the
 * whole game, on `/` and on `/stats`. It has to come after `statsRoute`, whose page it lists. The dev server has none.
 */
function pwaWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'pwa-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { publicDir = config.publicDir; },
    generateBundle(_options, bundle) {
      const files: Record<string, string | Uint8Array> = {};
      if (publicDir && existsSync(publicDir)) {
        for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true }) as Dirent<string>[]) {
          if (!entry.isFile()) continue;
          const path = join(entry.parentPath, entry.name);
          files[relative(publicDir, path).split(sep).join('/')] = readFileSync(path);
        }
      }
      for (const [name, file] of Object.entries(bundle)) files[name] = file.type === 'chunk' ? file.code : file.source;
      const template = readFileSync(new URL('./scripts/pwa/sw.js', import.meta.url), 'utf8');
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: buildWorker(template, files).source });
    },
  };
}

// Relative base so the build works under any GitHub Pages sub-path
// (e.g. https://<user>.github.io/<repo>/).
export default defineConfig({
  base: './',
  // `DEBUG_AIM` (which serves /dev/aim.html) also reaches the client, so the in-game seed badge can follow it.
  envPrefix: ['VITE_', 'DEBUG_'],
  plugins: [devPagesGate(), perfReports(), statsRoute(), pwaWorker()],
  optimizeDeps: {
    include: ['msgpackr'],
  },
  test: {
    // Sibling git worktrees live under .claude/; their tests are not this checkout's.
    exclude: BASE_EXCLUDE,
    // Only a ceiling, so a run that passes is not slower for it. Whole simulated games and relay round trips take a few
    // seconds when the workers share a small CI runner, which is longer than the 5 s default.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    projects: [
      {
        test: {
          name: 'fast',
          include: ['tests/**/*.test.ts'],
          exclude: [...BASE_EXCLUDE, ...NET_TESTS, ...HEAVY_SIM_TESTS, ...MOCKED_TESTS],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          pool: 'threads',
          isolate: false,
          setupFiles: ['tests/setup-fast.ts'],
        },
      },
      {
        test: {
          name: 'isolated',
          include: MOCKED_TESTS,
          exclude: BASE_EXCLUDE,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          pool: 'threads',
          isolate: true,
        },
      },
      {
        test: {
          name: 'sim',
          include: HEAVY_SIM_TESTS,
          exclude: BASE_EXCLUDE,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          pool: 'forks',
          isolate: false,
        },
      },
      {
        test: {
          name: 'net',
          include: NET_TESTS,
          exclude: BASE_EXCLUDE,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          pool: 'forks',
          isolate: true,
          globalSetup: ['tests/net/setup-relay.ts'],
        },
      },
    ],
  },
});
