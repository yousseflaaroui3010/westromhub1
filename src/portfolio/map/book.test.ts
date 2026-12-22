import { describe, expect, it } from 'vitest';
import { PORTFOLIOS, type Entry } from '../data';
import { TODAY, clock, daysFrom } from '../ui';
import { FEE_RATE, HANDOVER, addsUp, bookFor, demoBook, feeShare, fromExplained, payoutChange, totals, type BookMonth } from './book';

const owners = PORTFOLIOS.filter((p) => p.stage === 'owner');

describe('the money book', () => {
  it.each(owners.map((p) => [p.name, p] as const))('%s: every month adds up to the cent', (_n, p) => {
    const book = demoBook(p);
    expect(book).toHaveLength(12);
    for (const m of book) {
      expect(addsUp(m)).toBe('yes');
      const t = totals(m.lines);
      expect(t.paidCents).toBe(t.inCents - t.feeCents - t.passedCents - t.repairCents);
    }
  });

  it('takes the fee on collected rent only, never on late fees', () => {
    for (const p of owners) for (const m of demoBook(p)) {
      const rent = m.lines.filter((l) => l.kind === 'rent').reduce((a, l) => a + l.cents, 0);
      const fee = m.lines.find((l) => l.kind === 'fee');
      if (rent) expect(fee?.cents).toBe(Math.round(rent * FEE_RATE));
    }
  });

  it('collects no rent from a home between tenants', () => {
    const morgan = demoBook(owners[0]);
    const nov = morgan.find((m) => m.month === '2026-11')!;
    expect(nov.lines.some((l) => l.home === '2207 Mesquite Trail' && l.kind === 'rent')).toBe(false);
  });

  it('reads months before the handover from Propertyware and after from Rentvine, and the balance carries over', () => {
    const book = demoBook(owners[0]);
    const i = book.findIndex((m) => m.month === HANDOVER);
    expect(book.slice(0, i).every((m) => m.sources.join() === 'Propertyware' && m.lines.every((l) => l.source === 'Propertyware'))).toBe(true);
    expect(book.slice(i).every((m) => m.sources.join() === 'Rentvine')).toBe(true);
    expect(book[i - 1].closingCents).toBe(book[i].openingCents);
  });

  it('gives every line an entry number, a trail, and the same number on every visit', () => {
    const a = demoBook(owners[0]);
    const b = demoBook(owners[0]);
    for (const m of a) for (const l of m.lines) {
      expect(l.ref).toBeTruthy();
      expect(l.trail.length).toBeGreaterThan(0);
    }
    expect(a.map((m) => m.lines.map((l) => l.ref))).toEqual(b.map((m) => m.lines.map((l) => l.ref)));
    expect(a[0].lines[0].ref).toMatch(/^PW-\d+$/);
  });

  it('never shows a tenant name, only initials', () => {
    const nov = demoBook(owners[0]).at(-1)!;
    expect(nov.lines.find((l) => l.home === '412 Larkspur Bend' && l.kind === 'rent')?.who).toBe('J.P.');
    const text = JSON.stringify(owners.map((p) => demoBook(p)));
    for (const p of owners) for (const h of p.homes) for (const u of h.units) for (const t of u.lease?.tenants ?? []) {
      for (const part of t.split(' ').filter((w) => w.length > 2)) expect(text).not.toMatch(new RegExp(`\\b${part}\\b`));
    }
  });

  it('maps a real portfolio from its Rentvine entries', () => {
    const real = { ...owners[0], real: true, explained: [{ month: '2026-11', entries: [
      { date: '2026-11-03', kind: 'rent' as const, sign: 1 as const, amountCents: 215000, home: '412 Larkspur Bend', label: 'Rent collected', source: 'Rentvine' as const, ref: '11' },
      { date: '2026-11-15', kind: 'paid' as const, sign: -1 as const, amountCents: 215000, home: null, label: 'Paid to you', source: 'Rentvine' as const, ref: '15' },
    ] }, { month: '2026-10', entries: [] }] };
    const book = bookFor(real);
    expect(book).toHaveLength(1);
    expect(book[0].lines.map((l) => [l.kind, l.ref])).toEqual([['rent', '11'], ['payout', '15']]);
    expect(fromExplained(real)[0].openingCents).toBeNull();
    expect(addsUp(book[0])).toBe('unknown'); // no balance to check against: never "adds up to the cent"
  });

  it('never claims a partial Propertyware month adds up', () => {
    const real = { ...owners[0], real: true, explained: [{ month: '2026-10', partial: true, entries: [
      { date: '2026-10-03', kind: 'rent' as const, sign: 1 as const, amountCents: 187500, home: '2207 Mesquite Trail', label: 'Rent', source: 'Propertyware' as const, ref: 'PW-p1' },
    ] }] };
    const [m] = bookFor(real);
    expect(m.sources).toEqual(['Propertyware']);
    expect(m.partial).toBe(true);
    expect(addsUp(m)).toBe('unknown');
    expect(m.lines[0].trail.map((s) => s.title)).toContain("Copied, unchanged, into Westrom's archive");
  });

  const line = (kind: Entry['kind'], sign: 1 | -1, amountCents: number, source: Entry['source'] = 'Rentvine', label: string = kind): Entry =>
    ({ date: '2026-10-14', kind, sign, amountCents, home: null, label, source, ref: '1' });
  const month = (...entries: Entry[]) => bookFor({ ...owners[0], real: true, explained: [{ month: '2026-10', entries }] })[0];

  it('says when a month does not add up', () => {
    const m = { ...month(line('rent', 1, 100)), openingCents: 0, closingCents: 99 };
    expect(addsUp(m)).toBe('no');
    expect(addsUp({ ...m, closingCents: 100 })).toBe('yes');
  });

  it('counts each kind as what it is', () => {
    const m = month(line('rent', 1, 200000), line('owner in', 1, 5000), line('fee', -1, 20000), line('bill', -1, 30000), line('bill', 1, 10000),
      line('deposit', -1, 7000), line('paid', -1, 90000), line('paid', 1, 90000), line('paid', -1, 80000), line('carried', 1, 35000));
    expect(totals(m.lines)).toEqual({ inCents: 205000, feeCents: 20000, passedCents: 0, repairCents: 20000, depositCents: 7000, paidCents: 80000, netCents: 78000 });
    expect(m.lines.find((l) => l.kind === 'added')).toBeTruthy(); // money the owner added is not rent
  });

  it('gives the fee as a share of rent, and only when the rent line is only rent', () => {
    expect(feeShare(month(line('rent', 1, 200000), line('other', 1, 7500), line('fee', -1, 20000)).lines)).toBe(10);
    expect(feeShare(month(line('rent', 1, 400000, 'Rentvine', 'Move-in payment (deposit and first rent)'), line('fee', -1, 20000)).lines)).toBeNull();
    expect(feeShare(month(line('fee', -1, 20000)).lines)).toBeNull();
  });

  it('names both systems in the month Westrom changed', () => {
    expect(month(line('rent', 1, 100, 'Propertyware'), line('paid', -1, 100)).sources).toEqual(['Propertyware', 'Rentvine']);
  });
});

describe('days', () => {
  it('counts from the real day on real pages, whatever the hour, and from the fixed day in the demo', () => {
    for (const h of [0, 9, 23]) expect(daysFrom('2026-12-31', new Date(2026, 11, 22, h, 30))).toBe(9);
    expect(daysFrom('2026-12-21', new Date(2026, 11, 22, 23, 59))).toBe(-1);
    expect(clock({ real: true }).getTime()).toBeGreaterThan(Date.now() - 5000);
    expect(clock({})).toBe(TODAY);
  });
});

describe('the sample a possible client sees', () => {
  it('has the same numbers and names no system of ours', () => {
    const [plain, sample] = [bookFor(owners[0]), bookFor(owners[0], true)];
    expect(sample.map((m) => totals(m.lines).paidCents)).toEqual(plain.map((m) => totals(m.lines).paidCents));
    expect(sample.every((m) => m.sources.join() === 'Sample')).toBe(true);
    expect(JSON.stringify(sample)).not.toMatch(/propertyware|rentvine|PW-/i);
  });
});

describe('why the payout changed', () => {
  type L = BookMonth['lines'][number];
  const line = (date: string, kind: L['kind'], cents: number, x: Partial<L> = {}): L =>
    ({ id: `${date}${kind}${cents}${x.home ?? ''}`, date, kind, sign: ['rent', 'late fee', 'added'].includes(kind) ? 1 : -1, cents, home: null, label: kind, source: 'Rentvine', ref: '1', docs: [], trail: [], ...x });
  const bookOf = (lines: L[], partial: string[] = []): BookMonth[] => [...new Set(lines.map((l) => l.date.slice(0, 7)))].sort()
    .map((m) => ({ month: m, sources: ['Rentvine'], openingCents: null, closingCents: null, lines: lines.filter((l) => l.date.startsWith(m)), partial: partial.includes(m) || undefined }));
  const rent = (date: string, c = 200_000, home = 'A St') => line(date, 'rent', c, { home });
  const fee = (date: string, c = 20_000) => line(date, 'fee', c, { label: "Westrom's management fee" });
  const pay = (date: string, c: number) => line(date, 'payout', c);
  /** Three quiet months, each: rent on the 3rd, fee and payout on the 10th. */
  const quiet = (...months: string[]) => months.flatMap((m) => [rent(`${m}-03`), fee(`${m}-10`), pay(`${m}-10`, 180_000)]);
  const TODAY_ = '2027-02-05';
  const sums = (c: NonNullable<ReturnType<typeof payoutChange>>) => expect(c.beforeCents + c.steps.reduce((a, s) => a + s.cents, 0)).toBe(c.nowCents);

  it('every step adds up to the difference, to the cent, in every month of the demo', () => {
    let told = 0;
    for (const p of owners) {
      const book = demoBook(p);
      book.forEach((_, i) => { const c = payoutChange(book, i); if (c) { told++; sums(c); expect(c.steps.some((s) => s.key === 'held')).toBe(false); } }); // the demo keeps nothing back
    }
    expect(told).toBeGreaterThan(18);
  });

  it('a bill paid after payday explains the next payout, not the one before it', () => {
    const lines = [...quiet('2026-10', '2026-11'), line('2026-11-20', 'repair', 50_000, { label: 'Plumber', home: 'A St' }), rent('2026-12-03'), fee('2026-12-10'), pay('2026-12-10', 130_000)];
    const c = payoutChange(bookOf(lines), 2, TODAY_)!;
    expect(c.steps).toEqual([{ key: 'repair', cents: -50_000, why: 'Plumber, A St' }]);
    // And one that came after December's payday does not explain December.
    const late = payoutChange(bookOf([...quiet('2026-10', '2026-11'), rent('2026-12-03', 195_000), fee('2026-12-10'), pay('2026-12-10', 175_000), line('2026-12-18', 'repair', 50_000, { label: 'Plumber' })]), 2, '2026-12-22')!;
    expect(late.steps).toEqual([{ key: 'tenants', cents: -5_000, why: 'A St' }]);
    expect(late.running).toBe(true);
  });

  it('names the bill that is new, not the one paid every month; and a refund as a refund', () => {
    const lawn = (m: string) => line(`${m}-05`, 'repair', 15_000, { label: 'Lawn care', home: 'A St' });
    const base = [...quiet('2026-10'), rent('2026-11-03'), fee('2026-11-10'), lawn('2026-11'), pay('2026-11-10', 165_000)];
    const c = payoutChange(bookOf([...base, rent('2026-12-03'), fee('2026-12-10'), lawn('2026-12'), line('2026-12-06', 'repair', 10_000, { label: 'Plumber' }), pay('2026-12-10', 155_000)]), 2, TODAY_)!;
    expect(c.steps).toEqual([{ key: 'repair', cents: -10_000, why: 'Plumber' }]);
    const refund = [...quiet('2026-10'), rent('2026-11-03'), fee('2026-11-10'), line('2026-11-06', 'repair', 50_000, { sign: 1, label: 'Water heater' }), pay('2026-11-10', 230_000), ...quiet('2026-12')];
    expect(payoutChange(bookOf(refund), 2, TODAY_)!.steps).toEqual([{ key: 'repair', cents: -50_000, why: 'Water heater', refund: true }]);
  });

  it('counts the paydays: two in one month', () => {
    const lines = [...quiet('2026-10', '2026-11'), rent('2026-12-01'), fee('2026-12-01'), pay('2026-12-01', 180_000), rent('2026-12-28'), fee('2026-12-30'), pay('2026-12-30', 180_000), rent('2027-01-03'), fee('2027-01-30'), pay('2027-01-30', 180_000)];
    const c = payoutChange(bookOf(lines), 3, TODAY_)!;
    expect([c.diffCents, c.paydays]).toEqual([-180_000, [2, 1]]);
    // Two owners paid on the same days are one payday.
    const split = quiet('2026-10', '2026-11', '2026-12').flatMap((l) => (l.kind === 'payout' ? [{ ...l, cents: 90_000 }, { ...l, id: `${l.id}b`, cents: 90_000, date: l.date.replace('-10', '-12') }] : [l]));
    expect(payoutChange(bookOf(split), 2, TODAY_)!.paydays).toEqual([1, 1]);
  });

  it('says a lease fee is a lease fee, and takes the share on rent alone', () => {
    const tenant = [rent('2026-12-03', 207_535), fee('2026-12-10', 18_000), line('2026-12-10', 'passed', 22_940, { label: 'Late Fees' }), line('2026-12-10', 'passed', 4_595, { label: 'Resident Benefit Fees' })];
    expect(feeShare(tenant)).toBe(10); // 180.00 of 1,800.00 rent, not of the 2,075.35 the tenant paid
    const c = payoutChange(bookOf([...quiet('2026-10', '2026-11'), rent('2026-12-03'), fee('2026-12-10'), line('2026-12-10', 'fee', 135_000, { label: "Westrom's fee for the new lease", home: 'A St' }), pay('2026-12-10', 45_000)]), 2, TODAY_)!;
    expect(c.steps).toEqual([{ key: 'fee', cents: -135_000, why: "Westrom's fee for the new lease, A St" }]);
  });

  it('names the home without rent, and a move-in without its deposit twice', () => {
    const two = (m: string) => [rent(`${m}-03`), rent(`${m}-03`, 150_000, 'B St'), pay(`${m}-10`, 350_000)];
    const c = payoutChange(bookOf([...two('2026-10'), ...two('2026-11'), rent('2026-12-03'), pay('2026-12-10', 200_000)]), 2, TODAY_)!;
    expect(c.steps).toEqual([{ key: 'tenants', cents: -150_000, why: 'No rent from B St by the payout' }]);
    const moveIn = line('2026-11-04', 'rent', 400_000, { home: 'A St', label: 'Move-in payment (deposit and first rent)' });
    const d = payoutChange(bookOf([...quiet('2026-10'), moveIn, line('2026-11-05', 'deposit', 200_000), fee('2026-11-10'), pay('2026-11-10', 180_000), rent('2026-12-03', 190_000), fee('2026-12-10'), pay('2026-12-10', 170_000)]), 2, TODAY_)!;
    expect(d.steps.map((s) => [s.key, s.cents])).toEqual([['tenants', -10_000]]);
  });

  it('after the change of systems, compares Rentvine payouts only, and says what the first one also held', () => {
    const pw = [{ ...rent('2026-10-02'), source: 'Propertyware' as const }, { ...pay('2026-10-10', 170_000), source: 'Propertyware' as const }];
    const rv = [line('2026-10-13', 'carried', 35_000, { sign: 1 }), rent('2026-11-03'), fee('2026-11-10'), pay('2026-11-10', 200_000), rent('2026-12-03'), fee('2026-12-10'), pay('2026-12-10', 180_000)];
    const book = bookOf([...pw, ...rv], ['2026-10']);
    const c = payoutChange(book, 2, '2026-12-22')!;
    expect(c.steps).toEqual([{ key: 'switch', cents: -20_000, why: null }]);
    expect(payoutChange(book, 1, '2026-12-22')).toBeNull(); // October's fees are missing
    expect(payoutChange(book, 2, '2027-11-22')).toBeNull(); // the first payout's beginning has left the 12 months
  });

  it('says nothing when it cannot know: a gap, or no payout yet', () => {
    expect(payoutChange(bookOf([...quiet('2026-10', '2026-11'), rent('2026-12-03')]), 2, TODAY_)).toBeNull();
    expect(payoutChange(bookOf(quiet('2026-09', '2026-11')), 1, TODAY_)).toBeNull();
    expect(payoutChange(bookOf(quiet('2026-10')), 0, TODAY_)).toBeNull();
    expect(payoutChange(bookOf(quiet('2026-10', '2026-11')), 1, null)).toBeNull(); // the first payout's beginning is not known
  });
});
