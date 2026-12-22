import { describe, expect, it } from 'vitest';
import { PORTFOLIOS, type Entry } from '../data';
import { TODAY, clock, daysFrom } from '../ui';
import { FEE_RATE, HANDOVER, addsUp, bookFor, demoBook, feeShare, fromExplained, totals } from './book';

const owners = PORTFOLIOS.filter((p) => p.stage === 'owner');

describe('the money book', () => {
  it.each(owners.map((p) => [p.name, p] as const))('%s: every month adds up to the cent', (_n, p) => {
    const book = demoBook(p);
    expect(book).toHaveLength(12);
    for (const m of book) {
      expect(addsUp(m)).toBe('yes');
      const t = totals(m.lines);
      expect(t.paidCents).toBe(t.inCents - t.feeCents - t.repairCents);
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
    expect(totals(m.lines)).toEqual({ inCents: 205000, feeCents: 20000, repairCents: 20000, depositCents: 7000, paidCents: 80000, netCents: 78000 });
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
