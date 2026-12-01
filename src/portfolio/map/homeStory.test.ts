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

describe('a real home in turnover, from Rentvine facts', () => {
  const base = byAddr('2207 Mesquite Trail');
  const files = [
    { label: 'Move-out walk report', kind: 'walk', date: '2026-11-01', href: '/api/portal/portfolios/501/files/960' },
    { label: 'Deposit letter', kind: 'deposit', date: '2026-11-12', href: '/api/portal/portfolios/501/files/961' },
    { label: 'Photo', kind: 'photo', date: '2026-11-13', href: '/api/portal/portfolios/501/files/970' },
    { label: 'Photo', kind: 'photo', date: '2026-11-13', href: '/api/portal/portfolios/501/files/971' },
  ];
  const vacant = (turn: NonNullable<Home['units'][number]['turn']>): Home => ({
    ...base, files, units: [{ label: null, status: 'vacant', rentCents: 187500, lease: null, payments: [], turn }],
  });
  const empty = { notice: null, expectedMoveOut: null, previous: null, next: null, listing: null };

  it('tells the move-out and the listing with their dates, and links the walk report and the deposit letter', () => {
    const h = vacant({ ...empty, notice: null, previous: { start: '2024-08-01', end: '2026-10-31', moveOut: '2026-10-31' }, listing: { advertised: '2026-11-03', available: '2026-11-20', active: true } });
    const s = storyFor(h, today, true);
    expect(s.current).toBe('market');
    expect(s.turnoverStarted).toBe('2026-10-31');
    const step = (t: string) => s.milestones.find((m) => m.title.startsWith(t));
    expect(step('Moved out')).toMatchObject({ state: 'done', date: '2026-10-31' });
    expect(step('Move-out walk')).toMatchObject({ state: 'done', date: '2026-11-01', proof: { label: 'Walk report', href: '/api/portal/portfolios/501/files/960' } });
    expect(step('Deposit letter mailed')?.proof?.href).toMatch(/961$/);
    expect(step('Photos of the home')?.proof?.label).toBe('Photos (2)');
    expect(step('Listed at $1,875')).toMatchObject({ state: 'done', date: '2026-11-03' });
    expect(step('Available to move in')).toMatchObject({ state: 'next', date: '2026-11-20' });
  });

  it('a tenant who gave notice is on "Moving out", with the deposit letter due 30 days after', () => {
    const h: Home = { ...base, files: [], units: [{ label: null, status: 'occupied', rentCents: 187500, payments: [],
      lease: { tenants: ['S. D.'], start: '2024-08-01', end: '2026-12-31', depositCents: 187500 },
      turn: { ...empty, notice: '2026-11-02', expectedMoveOut: '2026-12-31' } }] };
    expect(floorOf(h, today)).toBe('moveout');
    const s = storyFor(h, today, true);
    expect(s.milestones.find((m) => m.title === 'Notice received')).toMatchObject({ state: 'done', date: '2026-11-02' });
    expect(s.milestones.find((m) => m.title.startsWith('Moving out'))?.state).toBe('now');
    expect(s.milestones.find((m) => m.title === 'Deposit letter to the tenant')?.date).toBe('2027-01-30');
    expect(s.milestones.find((m) => m.floor === 'renewal')).toMatchObject({ title: 'Not renewing', date: '2026-11-02' });
  });

  it('a signed next lease puts the home on "Moving in" and dates its return to earning', () => {
    const h = vacant({ ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' }, next: { start: '2026-12-01', moveIn: '2026-11-28' } });
    const s = storyFor(h, today, true);
    expect(s.current).toBe('movein');
    expect(s.backToEarning).toBe('2026-11-28');
    expect(s.milestones.find((m) => m.title === 'Move-in and keys')).toMatchObject({ state: 'now', date: '2026-11-28' });
  });

  it('shows the work requested after the move-out, and not the requests from before it', () => {
    const h = vacant({ ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' } });
    const melds = [
      { ref: 'M-1', title: 'Paint the interior', status: 'COMPLETE', priority: null, opened: '2026-11-02', closed: '2026-11-09', open: false, home: base.address, days: 7 },
      { ref: 'M-2', title: 'Replace carpet', status: 'PENDING_VENDOR', priority: null, opened: '2026-11-10', closed: null, open: true, home: base.address, days: null },
      { ref: 'M-0', title: 'Fence board loose', status: 'COMPLETE', priority: null, opened: '2026-05-20', closed: '2026-05-23', open: false, home: base.address, days: 3 },
      { ref: 'M-9', title: 'Someone else', status: 'COMPLETE', priority: null, opened: '2026-11-05', closed: '2026-11-06', open: false, home: '9 Cedar Hollow Ct', days: 1 },
    ];
    const s = storyFor(h, today, true, { melds });
    expect(s.current).toBe('ready');
    const ready = s.milestones.filter((m) => m.floor === 'ready').map((m) => [m.title, m.state]);
    expect(ready).toEqual([['Paint the interior', 'done'], ['Replace carpet', 'now'], ['Photos of the home', 'done'], ['Walk after the work', 'next']]);
  });
});
