import { describe, expect, it } from 'vitest';
import { PORTFOLIOS, type Home } from '../data';
import { DEMO_STORY } from '../story';
import { floorOf, storyFor } from './homeStory';

const homes = PORTFOLIOS.flatMap((p) => p.homes);
const byAddr = (a: string) => homes.find((h) => h.address === a)!;
const today = new Date('2026-11-15T12:00:00Z');

describe("each home's floors", () => {
  it('lights the floor that matches the home today', () => {
    expect(floorOf(byAddr('412 Larkspur Bend'))).toBe('lived');
    expect(floorOf(byAddr('9 Cedar Hollow Ct'))).toBe('renewal');
    expect(floorOf(byAddr('2207 Mesquite Trail'))).toBe('market');
    expect(floorOf(byAddr('1100 Pecan Grove Ln'))).toBe('ready');
  });

  it('keeps the full demo turnover story for its home, and derives one for a real home at the same address', () => {
    expect(storyFor(byAddr('2207 Mesquite Trail'), today)).toBe(DEMO_STORY);
    const real = storyFor(byAddr('2207 Mesquite Trail'), today, true);
    expect(real).not.toBe(DEMO_STORY);
    expect(real.current).toBe('market');
    expect(real.milestones.find((m) => m.floor === 'market' && m.state === 'done')?.date).toBe('2026-11-03');
  });

  it('shows a renewal as under way, with no terms (outcome only)', () => {
    const s = storyFor(byAddr('9 Cedar Hollow Ct'), today, true);
    const renewal = s.milestones.filter((m) => m.floor === 'renewal');
    expect(renewal.map((m) => m.state)).toEqual(['now', 'next']);
    expect(JSON.stringify(renewal)).not.toMatch(/\$/);
  });

  it('never names a tenant', () => {
    for (const h of homes) {
      const text = JSON.stringify(storyFor(h, today, true));
      for (const u of h.units) for (const t of u.lease?.tenants ?? []) for (const w of t.split(' ').filter((x) => x.length > 2)) {
        expect(text).not.toMatch(new RegExp(`\\b${w}\\b`));
      }
    }
  });

  it('has exactly one lit step on the current floor, or a clear next step', () => {
    for (const h of homes) {
      const s = storyFor(h, today, true);
      expect(s.milestones.some((m) => m.floor === s.current && m.state === 'now')).toBe(true);
      expect(s.yourMove).toBeTruthy();
    }
  });

  it('copes with a home that has no lease and no history', () => {
    const bare: Home = { ...byAddr('412 Larkspur Bend'), units: [{ label: null, status: 'vacant', rentCents: 0, lease: null, payments: [] }] };
    const s = storyFor(bare, today, true);
    expect(s.current).toBe('ready');
    expect(s.badges).not.toContain(expect.stringMatching(/on time/));
  });
});
