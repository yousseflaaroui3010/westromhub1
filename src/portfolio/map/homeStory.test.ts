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

  it('shows a lease near its end with its date, and no terms (outcome only)', () => {
    const s = storyFor(byAddr('9 Cedar Hollow Ct'), today, true);
    const renewal = s.milestones.filter((m) => m.floor === 'renewal');
    expect(renewal).toMatchObject([{ state: 'now', title: 'The lease ends soon' }]);
    // The end date is near: nothing says a renewal was offered.
    expect(JSON.stringify(renewal)).not.toMatch(/under way|offer/i);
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
    expect(step('Walk report on file')).toMatchObject({ state: 'done', date: '2026-11-01', proof: { label: 'Walk report', href: '/api/portal/portfolios/501/files/960' } });
    expect(step('Deposit letter on file')?.proof?.href).toMatch(/961$/);
    expect(step('Photos of the home')?.proof?.label).toBe('Photos (2)');
    // The rent on file is not called the advertised price.
    expect(step('Listed')).toMatchObject({ title: 'Listed', state: 'done', date: '2026-11-03', note: 'Rent on file: $1,875 a month.' });
    expect(step('Available to move in')).toMatchObject({ state: 'next', date: '2026-11-20' });
  });

  it('a tenant who gave notice is on "Moving out", with the deposit letter due 30 days after', () => {
    const h: Home = { ...base, files: [], units: [{ label: null, status: 'occupied', rentCents: 187500, payments: [],
      lease: { tenants: ['S. D.'], start: '2024-08-01', end: '2026-12-31', depositCents: 187500 },
      turn: { ...empty, notice: '2026-11-02', expectedMoveOut: '2026-12-31' } }] };
    expect(floorOf(h, today)).toBe('moveout');
    const s = storyFor(h, today, true);
    expect(s.milestones.find((m) => m.title === 'Notice received')).toMatchObject({ state: 'done', date: '2026-11-02' });
    expect(s.milestones.find((m) => m.title === 'Move-out expected December 31, 2026')?.state).toBe('now');
    expect(s.milestones.find((m) => m.title === 'Deposit letter to the tenant')?.date).toBe('2027-01-30');
    expect(s.milestones.find((m) => m.floor === 'renewal')).toMatchObject({ title: 'Lease end date', state: 'next', date: '2026-12-31' });
  });

  it('never says why a tenancy ended, how long turnovers usually take, or that a lease is signed', () => {
    const turns = [
      { ...empty, notice: '2026-10-01', previous: { start: '2024-08-01', end: '2026-10-31', moveOut: '2026-10-31' } },
      { ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' }, next: { start: '2026-12-01', moveIn: null } },
      { ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' }, listing: { advertised: '2026-11-03', available: null, active: true } },
      empty,
    ];
    for (const t of turns) {
      const s = storyFor(vacant(t), today, true);
      expect(JSON.stringify(s.milestones.filter((m) => m.state !== 'next'))).not.toMatch(/chose|typical|signed|mailed|under way/i);
      expect(s.typicalTurnoverDays).toBeUndefined();
    }
    // The next lease is dated by its start, and is not called the signing day.
    const moving = storyFor(vacant(turns[1]), today, true).milestones.filter((m) => m.floor === 'movein');
    expect(moving[0]).toMatchObject({ title: 'New lease on file', note: 'Starts December 1, 2026.' });
    expect(moving[0].date).toBeUndefined();
  });

  it('does not call the day Rentvine closed the lease the day the tenant left', () => {
    const s = storyFor(vacant({ ...empty, previous: { start: '2024-08-01', end: '2026-10-31', moveOut: null, closed: '2026-11-09' } }), today, true);
    expect(s.turnoverStarted).toBeUndefined();
    expect(s.milestones.find((m) => m.title === 'Moved out')).toBeUndefined();
    expect(s.milestones.find((m) => m.title === 'Lease closed')).toMatchObject({ date: '2026-11-09', note: 'No move-out date on record.' });
  });

  it('leaves the earlier floors empty for a home that was never rented', () => {
    const s = storyFor(vacant(empty), today, true);
    expect(s.milestones.filter((m) => ['lived', 'renewal', 'moveout'].includes(m.floor) && m.state === 'done')).toEqual([]);
    expect(s.milestones.find((m) => m.floor === 'ready' && m.state === 'now')).toMatchObject({ title: 'No tenant right now' });
    // Nothing is said about work requests we did not read.
    expect(JSON.stringify(s.milestones)).not.toMatch(/work request/i);
  });

  it('says nothing about a renewal when a tenant leaves early, only the end date on the lease', () => {
    const s = storyFor(vacant({ ...empty, previous: { start: '2026-01-01', end: '2027-04-30', moveOut: '2026-10-31' } }), today, true);
    expect(s.milestones.filter((m) => m.floor === 'renewal')).toEqual([{ floor: 'renewal', state: 'next', title: 'Lease end date', date: '2027-04-30' }]);
    expect(JSON.stringify(s)).not.toMatch(/not renew/i);
  });

  it('promises no step the records do not hold', () => {
    const left = { start: '2024-08-01', end: '2026-10-31', moveOut: '2026-10-31' };
    for (const t of [empty, { ...empty, previous: left }, { ...empty, previous: left, listing: { advertised: '2026-11-03', available: null, active: true } }, { ...empty, previous: left, next: { start: '2026-12-01', moveIn: null } }]) {
      const s = storyFor(vacant(t), today, true, { melds: [] });
      // Only a date on file, or the deposit deadline the law sets, may stand for what is ahead.
      expect(s.milestones.filter((m) => m.state === 'next' && !m.date)).toEqual([]);
      expect(JSON.stringify([s.milestones, s.yourMove])).not.toMatch(/we screen|before we sign|keys|vendor|price set|funds|over your limit/i);
    }
  });

  it('does not take the listing that found the last tenant for this turnover', () => {
    const s = storyFor(vacant({ ...empty, previous: { start: '2024-08-01', end: null, moveOut: '2026-10-31' }, next: { start: '2026-12-01', moveIn: null }, listing: { advertised: '2024-06-10', available: null, active: false } }), today, true);
    expect(s.milestones.filter((m) => m.floor === 'market')).toEqual([]);
  });

  it('with several units, does not call another tenant’s repair part of getting this one ready', () => {
    const one = vacant({ ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' } });
    const two: Home = { ...one, files: [], units: [one.units[0], { label: 'B', status: 'occupied', rentCents: 1, payments: [], lease: { tenants: ['A. B.'], start: '2025-01-01', end: '2027-01-01', depositCents: 1 } }] };
    const melds = [{ ref: 'M-1', title: 'Sink leak', status: 'COMPLETE', priority: null, opened: '2026-11-02', closed: '2026-11-03', open: false, home: base.address, days: 1 }];
    expect(JSON.stringify(storyFor(two, today, true, { melds }).milestones)).not.toMatch(/Sink|work request/);
  });

  it('a next lease puts the home on "Moving in" and dates its return to earning', () => {
    const h = vacant({ ...empty, previous: { start: null, end: null, moveOut: '2026-10-31' }, next: { start: '2026-12-01', moveIn: '2026-11-28' } });
    const s = storyFor(h, today, true);
    expect(s.current).toBe('movein');
    expect(s.backToEarning).toBe('2026-11-28');
    expect(s.milestones.find((m) => m.title === 'Move-in date')).toMatchObject({ state: 'now', date: '2026-11-28' });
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
    expect(ready).toEqual([['Paint the interior', 'done'], ['Replace carpet', 'now'], ['Photos of the home', 'done']]);
  });

  it('tells showings, the price change, chosen comments, bids and visits of an empty home, with their days', () => {
    const h = vacant({ ...empty, previous: { start: '2024-08-01', end: null, moveOut: '2026-10-31' }, listing: { advertised: '2026-11-03', available: null, active: true } });
    h.units[0].listing = { daysOnMarket: 12, showings: 1, applications: 0, upcoming: 2, askingCents: 189_500, firstCents: 199_500, priceChanged: '2026-11-10', recent: true };
    h.units[0].said = [{ on: '2026-11-12', text: 'Loved the yard' }, { on: '2026-11-08', text: 'Wants a garage' }];
    h.bids = [{ work: 'Paint', vendor: 'Star', cents: 245_000, on: '2026-11-04' }, { work: 'Paint', vendor: 'Moon', cents: 260_050, on: '2026-11-05' }];
    h.visits = ['2026-11-14', '2026-11-09', '2026-11-02'];
    const ms = storyFor(h, today, true).milestones, one = (title: string) => ms.find((m) => m.title === title);
    expect(one('Listed at $1,995')?.date).toBe('2026-11-03');
    expect(one('Price changed to $1,895')?.date).toBe('2026-11-10');
    expect(one('1 showing, no applications')?.note).toBe('In the last 30 days. 2 more showings are booked.');
    expect(one('What visitors said')).toMatchObject({ note: '“Loved the yard”', details: [{ label: 'Nov 8', value: '“Wants a garage”' }] });
    expect(one('2 bids received')).toMatchObject({ floor: 'ready', details: [{ value: '$2,450 · Star' }, { value: '$2,600.50 · Moon' }] });
    expect(one('We checked the empty home')).toMatchObject({ floor: 'market', date: '2026-11-14', note: 'Also on Nov 9 and Nov 2.' });
  });

  it("does not date a new listing by Rentvine's old one, nor name a price it does not have", () => {
    const h = vacant({ ...empty, previous: { start: '2025-01-15', end: null, moveOut: '2026-10-31' }, listing: { advertised: '2024-12-01', available: '2024-12-20', active: false } });
    h.units[0].listing = { daysOnMarket: null, showings: 0, applications: 0, askingCents: 0, recent: true };
    const ms = storyFor(h, today, true).milestones.filter((m) => m.floor === 'market');
    expect(ms.map((m) => [m.title, m.date])).toEqual([['Listed', undefined], ['No showings, no applications', undefined]]);
  });

  it('tells our own steps in counts, and never that a closed part went well', () => {
    const h = structuredClone(byAddr('1100 Pecan Grove Ln')); // getting ready
    const step = { floor: 'ready' as const, number: 3, of: 7, tasks: 4, opened: '2026-11-02', closed: null as string | null, lastDone: '2026-11-13' };
    h.units = [h.units.find((u) => !u.lease)!];
    h.progress = [{ label: null, steps: [step], inspections: [{ kind: 'MOVE_OUT', on: '2026-11-01' }] }];
    const of = () => storyFor(h, today, true).milestones;
    expect(of()).toContainEqual({ floor: 'ready', state: 'now', title: '4 tasks done so far', date: '2026-11-13', note: 'Stage 3 of 7.' });
    expect(of()).toContainEqual({ floor: 'moveout', state: 'done', title: 'Move-out inspection done', date: '2026-11-01' });
    h.progress[0].steps = [{ ...step, closed: '2026-11-14', tasks: 1 }];
    expect(of()).toContainEqual({ floor: 'ready', state: 'done', title: '1 task done', date: '2026-11-13', note: undefined });
    h.progress[0].steps = [{ ...step, tasks: 0, number: null, of: null }];
    expect(of().filter((m) => /tasks? done|has started/.test(m.title))).toEqual([]);
    // Work we still do on a floor the home has left: what was done, not "stage 3 of 7".
    h.progress[0].steps = [{ ...step, floor: 'movein' }, { ...step, floor: 'market' }];
    expect(of().filter((m) => /tasks? done/.test(m.title))).toEqual([]); // not reached yet: never a tick up there
    h.progress[0].steps = [{ ...step, floor: 'moveout' }];
    expect(of()).toContainEqual({ floor: 'moveout', state: 'done', title: '4 tasks done', date: '2026-11-13', note: undefined });
  });

  it('shows a lived-in home its inspections, without naming a renewal', () => {
    const h = structuredClone(byAddr('412 Larkspur Bend'));
    h.progress = [{ label: null, steps: [], inspections: [{ kind: 'RENEWAL', on: '2026-10-02' }, { kind: 'MOVE_IN', on: '2025-08-01' }] }];
    const ms = storyFor(h, today, true).milestones.filter((m) => /inspect/i.test(m.title));
    expect(ms.map((m) => [m.floor, m.title, m.date])).toEqual([['lived', 'Move-in inspection done', '2025-08-01'], ['lived', 'We inspected the home', '2026-10-02']]);
  });
});
