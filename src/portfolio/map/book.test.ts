import { describe, expect, it } from 'vitest';
import { PORTFOLIOS } from '../data';
import { FEE_RATE, HANDOVER, addsUp, bookFor, demoBook, fromExplained, totals } from './book';

const owners = PORTFOLIOS.filter((p) => p.stage === 'owner');

describe('the money book', () => {
  it.each(owners.map((p) => [p.name, p] as const))('%s: every month adds up to the cent', (_n, p) => {
    const book = demoBook(p);
    expect(book).toHaveLength(12);
    for (const m of book) {
      expect(addsUp(m)).toBe(true);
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
    expect(book.slice(0, i).every((m) => m.source === 'Propertyware' && m.lines.every((l) => l.source === 'Propertyware'))).toBe(true);
    expect(book.slice(i).every((m) => m.source === 'Rentvine')).toBe(true);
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
    expect(addsUp(book[0])).toBe(true);
  });

  it('never claims a partial Propertyware month adds up', () => {
    const real = { ...owners[0], real: true, explained: [{ month: '2026-10', partial: true, entries: [
      { date: '2026-10-03', kind: 'rent' as const, sign: 1 as const, amountCents: 187500, home: '2207 Mesquite Trail', label: 'Rent', source: 'Propertyware' as const, ref: 'PW-p1' },
    ] }] };
    const [m] = bookFor(real);
    expect(m.source).toBe('Propertyware');
    expect(m.partial).toBe(true);
    expect(addsUp(m)).toBe(false);
    expect(m.lines[0].trail.map((s) => s.title)).toContain("Copied, unchanged, into Westrom's archive");
  });
});
