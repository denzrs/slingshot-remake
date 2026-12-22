/**
 * The examples of `docs/extending.md`, one small extension for each point where the game can be extended, collected in one list. They are not
 * part of the build (the game reads `src/extensions/bundled/` and `src/extensions/local/`); `tests/extensions/walkthrough.test.ts` installs
 * them, so what the guide shows keeps compiling and keeps working. `installExtension` is how an extension from outside the game's folders
 * joins a build.
 */
import anomaly from './anomaly';
import badge from './badge';
import bonus from './bonus';
import cosmetics from './cosmetics';
import cpuLevel from './cpu-level';
import gameMode from './game-mode';
import help from './help';
import language from './language';
import look from './look';
import onlinePage from './online-page';
import onlineRooms from './online-rooms';
import powerUp from './power-up';
import rule from './rule';
import secretPick from './secret-pick';
import section from './section';
import sectionPlaces from './section-places';
import settingsRow from './settings-row';
import titleShape from './title-shape';
import world from './world';

export const exampleExtensions = [powerUp, anomaly, rule, bonus, gameMode, look, cosmetics, badge, world, cpuLevel, language, help, secretPick, settingsRow, section, sectionPlaces, onlineRooms, onlinePage, titleShape];
