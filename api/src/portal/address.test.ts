import { describe, expect, it } from 'vitest';
import { samePlace, streetKey, unitKey } from './address';

const home = { address: '100 Oak St', city: 'Fort Worth', zip: '76102' };

describe('is it the same house?', () => {
  it('reads one street however each system spells it', () => {
    expect(streetKey('2207 Mesquite Trail, Fort Worth, TX 76179')).toBe(streetKey('2207 Mesquite Trl.'));
    expect(streetKey('412 Larkspur Bend Drive, Unit B')).toBe(streetKey('412 LARKSPUR BEND DR'));
    expect(streetKey('412 Larkspur Bend')).not.toBe(streetKey('414 Larkspur Bend'));
    expect(streetKey('PO Box 12')).toBeNull();
    expect(streetKey('')).toBeNull();
    expect(unitKey('9 Elm St #B')).toBe('b');
    expect(unitKey('9 Elm St Apt 12')).toBe('12');
    expect(unitKey('9 United Way')).toBeNull();
  });

  it('never joins the same street in another city', () => {
    expect(samePlace(home, { address: '100 Oak Street', city: 'Keller', zip: '76248' })).toBe(false);
    expect(samePlace(home, { address: '100 Oak Street', city: 'Keller' })).toBe(false);
    expect(samePlace({ ...home, zip: '' }, { address: '100 Oak Street', city: 'Keller' })).toBe(false);
  });

  it('joins on the ZIP when the two systems name the city differently, and on the city when a ZIP is missing', () => {
    expect(samePlace(home, { address: '100 Oak Street', city: 'Tarrant County', zip: '76102-1234' })).toBe(true);
    expect(samePlace(home, { address: '100 Oak St.', city: 'Ft. Worth' })).toBe(true);
  });

  it('says no when there is nothing to tell two cities apart', () => {
    expect(samePlace(home, { address: '100 Oak St' })).toBe(false);
  });

  it('keeps Oak St and Oak Ct apart, and accepts a street type left out', () => {
    expect(samePlace(home, { address: '100 Oak Ct', zip: '76102' })).toBe(false);
    expect(samePlace(home, { address: '100 Oak', zip: '76102' })).toBe(true);
  });

  it("never gives one condo another unit's records; a duplex gets its own units'", () => {
    expect(samePlace({ ...home, address: '100 Oak St #4' }, { address: '100 Oak St #5', zip: '76102' })).toBe(false);
    expect(samePlace({ ...home, address: '100 Oak St #4' }, { address: '100 Oak St', zip: '76102' })).toBe(false);
    expect(samePlace(home, { address: '100 Oak St #5', zip: '76102' })).toBe(false);
    expect(samePlace(home, { address: '100 Oak St Unit B', zip: '76102' }, true)).toBe(true);
  });
});
