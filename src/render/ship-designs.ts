/**
 * Ship designs: the picture of a ship, in place of the look's own. A design draws the ship in its own frame (centred,
 * the nose along +x) exactly as a look's own `ship` does, and works in every look; which seat flies which design is the
 * choice the build makes (`chooseShipDesigns`). Without one, every ship is drawn by the look as ever.
 */

export interface ShipDesign {
  /** A name of its own: lower case, digits and hyphens, with the extension's id in front (`mine:wing`) when it comes from one. */
  id: string;
  /** `thrust` is 0 (idle) to 1 (aiming); `phase` keeps ships from flickering in step. */
  ship(ctx: CanvasRenderingContext2D, color: string, time: number, thrust: number, phase: number): void;
}

const designs = new Map<string, ShipDesign>();
let choice: ((seat: number) => string | null) | null = null;

/** Adds a design. False when its id is not well formed or already taken. */
export function registerShipDesign(design: ShipDesign): boolean {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*(:[a-z0-9]+(-[a-z0-9]+)*)?$/.test(design.id) || designs.has(design.id)) return false;
  designs.set(design.id, design);
  return true;
}

/** The designs that were added, in the order they were. */
export const shipDesigns = (): ShipDesign[] => [...designs.values()];

/** Says which design each seat (0-based) flies, by id; null for the look's own ship. Null here for every seat. */
export function chooseShipDesigns(next: ((seat: number) => string | null) | null): void {
  choice = next;
}

/** The design of a seat, or null when its ship is the look's own. */
export function shipDesignFor(seat: number): ShipDesign | null {
  if (!choice) return null;
  const id = choice(seat);
  return id === null ? null : designs.get(id) ?? null;
}

/** A design by its full name, whatever `chooseShipDesigns` says: for a picture that names the ship it shows (a field view); null when no design has the name. */
export const shipDesignById = (id: string): ShipDesign | null => designs.get(id) ?? null;
