import { describe, expect, it } from 'vitest';
import { inProtestSeason, taxPhase } from './resources';

const d = (iso: string) => new Date(`${iso}T12:00:00`);

describe('taxPhase', () => {
  it('follows the Texas tax year', () => {
    expect(taxPhase(d('2027-01-20'))).toBe('due');
    expect(taxPhase(d('2027-02-10'))).toBe('value');
    expect(taxPhase(d('2027-04-20'))).toBe('notice');
    expect(taxPhase(d('2027-05-15'))).toBe('deadline'); // a Saturday: due Monday the 17th
    expect(taxPhase(d('2027-05-17'))).toBe('deadline');
    expect(inProtestSeason(d('2027-05-17'))).toBe(true);
    expect(inProtestSeason(d('2028-05-16'))).toBe(false);
    expect(taxPhase(d('2027-07-01'))).toBe('hearings');
    expect(taxPhase(d('2026-12-02'))).toBe('bills');
  });
});

describe('inProtestSeason', () => {
  it('runs from January 1 to May 15', () => {
    expect(inProtestSeason(d('2027-01-01'))).toBe(true);
    expect(inProtestSeason(d('2027-05-15'))).toBe(true);
    expect(inProtestSeason(d('2027-05-18'))).toBe(false);
    expect(inProtestSeason(d('2026-12-02'))).toBe(false);
  });
});
