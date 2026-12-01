import { installedExtensions } from './installed';
import { registerExtensionLooks } from './looks';
import { registerExtensionWorlds } from './worlds';
import { enabledExtensions } from './registry';

/**
 * For the dev pages that draw every look (`/dev/looks.html`): adds the looks of the extensions the address asks for
 * (`?ext=name`), as the game does when it starts, so they stand beside the built-in ones. Loaded before the page's own script.
 */
for (const extension of enabledExtensions(installedExtensions, location.search)) {
  registerExtensionLooks(extension);
  registerExtensionWorlds(extension);
}
