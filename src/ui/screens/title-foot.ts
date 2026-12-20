/**
 * Where the foot of the title screen stands: with its keys line, language switch, credits and legal links in the row under the content (`'foot'`),
 * with the credits and the language switch in a block at the bottom of the rail and the rest in the foot (`'rail'`), or with no foot at all
 * (`'none'`).
 */
export type TitleFootPlace = 'foot' | 'rail' | 'none';

const PLACES: readonly TitleFootPlace[] = ['foot', 'rail', 'none'];

let place: TitleFootPlace = 'foot';

/**
 * A setting of a build that embeds the game, called before the title screen is built. `'foot'` is the default. A value that is none of the places
 * leaves the setting as it was.
 *
 * `'rail'`: the credits block (credit line, version tag, privacy and terms links) and the language switch stand in a block under the rail's last
 * entry, in the rail's width (`data-part="rail-foot"`); the foot keeps the keys line and the coffee or dev link. A phone has no rail beside the
 * content: both stay in the foot there.
 *
 * `'none'`: the game builds no foot, so no credits block, no legal links, no language switch, no keys line and no link. The language stays in the
 * settings. Showing the credit and the privacy and terms links is then the duty of whoever sets this: a build that leaves them out leaves players without them.
 */
export function setTitleFootPlace(next: TitleFootPlace): void {
  if (PLACES.includes(next)) place = next;
  else console.error(`setTitleFootPlace: "${String(next)}" is not a place; use ${PLACES.map((name) => `'${name}'`).join(', ')}.`);
}

export const titleFootPlace = (): TitleFootPlace => place;

export function resetTitleFootPlace(): void {
  place = 'foot';
}
