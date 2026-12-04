import type { Extension } from './types';

/**
 * Every extension in this build: the files in `local/` (yours), each of which exports an `Extension` as its default, and, in a
 * development build only, the examples in `bundled/`. A production build carries no example: the glob for them sits in a branch
 * that `import.meta.env.DEV` removes, so their code is not in the bundle. A build picks the files up when it starts; there is no
 * list to keep. A build that carries extensions in a place this glob does not reach (a second repository, a host) adds them with
 * `installExtension` before the game starts.
 */
type Found = Record<string, { default?: Extension }>;
const own: Found = import.meta.glob<{ default?: Extension }>('./local/*.ts', { eager: true });
const examples: Found = {};
if (import.meta.env.DEV) {
  const files = import.meta.glob<{ default?: Extension }>('./bundled/*.ts');
  for (const [path, load] of Object.entries(files)) examples[path] = await load();
}
const modules: Found = { ...examples, ...own };

const installed: Extension[] = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([, module]) => (module.default ? [module.default] : []));

/** The extensions of this build, in the order they were found and added. Read it where it is used: `installExtension` adds to it. */
export const installedExtensions: readonly Extension[] = installed;

/**
 * Adds an extension to the build from outside the files the glob reads: the entry file of a host or of another repository imports
 * this, installs its extensions and only then imports the game (`main.ts` reads the list when it starts, as it reads the platform's
 * ports; an ES import runs its module first, so the order of the imports is the order of the calls). False, and nothing added, for an
 * extension whose id is already installed; a broken one is left out later by `enabledExtensions`, with a message, as any other.
 */
export function installExtension(extension: Extension): boolean {
  if (installed.some((other) => other.id === extension.id)) return false;
  installed.push(extension);
  return true;
}
