import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const serverDir = join(root, 'server');
const binary = join(serverDir, 'target', 'debug', process.platform === 'win32' ? 'slingshot-server.exe' : 'slingshot-server');

function newestMtime(path: string): number {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = newestMtime(join(path, entry.name));
    if (child > newest) newest = child;
  }
  return newest;
}

/**
 * Ensures the debug relay binary is up to date before the `net` Vitest project runs.
 * When the binary already exists and is newer than `server/` sources (e.g. cached in CI or
 * unchanged locally), this finishes in ~2 ms without invoking Cargo.
 */
export default function setupRelay(): void {
  if (process.env.SKIP_RELAY_BUILD === '1' && existsSync(binary)) return;
  if (existsSync(binary)) {
    const binTime = statSync(binary).mtimeMs;
    const latestSource = Math.max(
      newestMtime(join(serverDir, 'src')),
      newestMtime(join(serverDir, 'Cargo.toml')),
      newestMtime(join(serverDir, 'Cargo.lock')),
      newestMtime(join(serverDir, 'protocol-contract.json')),
    );
    if (binTime >= latestSource) return;
  }
  execFileSync('cargo', ['build', '--locked', '--manifest-path', 'server/Cargo.toml'], {
    cwd: root,
    stdio: 'inherit',
  });
}
