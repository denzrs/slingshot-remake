/** Whether the results page shows each player's avatar before the name. */
let shown = false;

/** A setting of a build that embeds the game, called before the results page is built. False is the default. */
export function setResultAvatars(on: boolean): void {
  shown = on === true;
}

export const resultAvatars = (): boolean => shown;
