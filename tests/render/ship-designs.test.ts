import { afterEach, describe, expect, it } from 'vitest';
import { chooseShipDesigns, registerShipDesign, shipDesignFor, shipDesigns, type ShipDesign } from '../../src/render/ship-designs';

const design = (id: string): ShipDesign => ({ id, ship: () => undefined });

afterEach(() => chooseShipDesigns(null));

describe('ship designs', () => {
  it('leave every ship to the look until a build chooses', () => {
    expect(registerShipDesign(design('wing-a'))).toBe(true);
    expect(shipDesignFor(0)).toBeNull();
  });

  it('go by seat: the design a build names is that seat\'s, the rest keep the look\'s own', () => {
    registerShipDesign(design('wing-b'));
    chooseShipDesigns((seat) => (seat === 1 ? 'wing-b' : null));
    expect(shipDesignFor(1)?.id).toBe('wing-b');
    expect(shipDesignFor(0)).toBeNull();
  });

  it('are ignored when the build names one that does not exist', () => {
    chooseShipDesigns(() => 'nobody');
    expect(shipDesignFor(0)).toBeNull();
  });

  it('are refused with a name that is not well formed or taken, and may carry the extension\'s id in front', () => {
    expect(registerShipDesign(design('Not Well'))).toBe(false);
    expect(registerShipDesign(design('wing-c'))).toBe(true);
    expect(registerShipDesign(design('wing-c'))).toBe(false);
    expect(registerShipDesign(design('mine:wing'))).toBe(true);
    expect(shipDesigns().map((d) => d.id)).toContain('mine:wing');
  });
});
