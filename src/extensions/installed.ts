import type { Extension } from './types';

/**
 * Every extension in this build: the files in `bundled/` (the examples) and in `local/` (yours), each of which exports an
 * `Extension` as its default. A build picks them up when it starts; there is no list to keep.
 */
const modules = import.meta.glob<{ default?: Extension }>('./{bundled,local}/*.ts', { eager: true });

export const installedExtensions: readonly Extension[] = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([, module]) => (module.default ? [module.default] : []));
