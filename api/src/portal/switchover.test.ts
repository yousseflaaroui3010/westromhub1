import { describe, expect, it } from 'vitest';
import type { Entry } from './ledger';
import { parseTx, summarize } from './ledger';
import { joinEntries, joinMonths } from './switchover';

const line = (source: Entry['source'], date: string, kind: Entry['kind'], amountCents: number, ref: string): Entry =>
  ({ date, kind, sign: kind === 'paid' ? -1 : 1, amountCents, home: null, label: kind, source, ref });
const pw = (date: string, kind: Entry['kind'], cents: number, ref: string) => line('Propertyware', date, kind, cents, ref);
const rv = (date: string, kind: Entry['kind'], cents: number, ref: string) => line('Rentvine', date, kind, cents, ref);
const refs = (es: Entry[]) => es.map((e) => e.ref);

describe('October 2026, kept in both systems', () => {
  it('shows what each system alone holds, in date order', () => {
    expect(refs(joinEntries([pw('2026-10-03', 'rent', 187500, 'PW-1')], [rv('2026-10-20', 'paid', 150000, '9')]))).toEqual(['PW-1', '9']);
  });

  it('counts money recorded in both systems once', () => {
    // "Rentmoney via PW ...": it reached Propertyware and was recorded again in Rentvine.
    expect(refs(joinEntries([pw('2026-10-30', 'rent', 170000, 'PW-2')], [rv('2026-10-31', 'rent', 170000, '10')]))).toEqual(['10']);
  });

  it('keeps two equal rents that are two payments', () => {
    const both = joinEntries([pw('2026-10-14', 'rent', 200000, 'PW-3'), pw('2026-10-15', 'rent', 200000, 'PW-4')], [rv('2026-10-15', 'rent', 200000, '11')]);
    expect(both).toHaveLength(2);
    expect(refs(joinEntries([pw('2026-10-03', 'rent', 200000, 'PW-5')], [rv('2026-10-20', 'rent', 200000, '12')]))).toHaveLength(2);
  });

  it('leaves November to Rentvine, and marks the older months partial when Propertyware cannot be read', () => {
    const nov = { month: '2026-11', entries: [rv('2026-11-03', 'rent', 1, '1')] };
    const oct = { month: '2026-10', entries: [] };
    expect(joinMonths([oct, nov], [{ month: '2026-11', entries: [pw('2026-11-03', 'rent', 1, 'PW-9')] }])).toEqual([oct, nov]);
    // Rentvine opened with a carried balance: October had a Propertyware half that is not here.
    const opened = { month: '2026-10', entries: [rv('2026-10-13', 'carried', 35000, '3')] };
    expect(joinMonths([opened, nov], [])).toEqual([{ ...opened, partial: true }, nov]);
    expect(joinMonths([oct, nov], [], true)).toEqual([{ ...oct, partial: true }, nov]);
  });

  it('never counts the balances Rentvine opened with as new money', () => {
    const tx = (id: number, type: number, amount: string, date: string, description: string) =>
      parseTx({ transaction: { transactionID: id, transactionTypeID: type, amount, datePosted: date, description, portfolioID: 501 } })!;
    const sum = summarize([
      tx(33, 5, '350.00', '2026-10-13', 'Balance Forward-Portfolio Balance'),
      tx(34, 5, '500.00', '2026-10-12', 'Balance Forward Uncleared-PAT EXAMPLE A1B2C3'),
      tx(35, 5, '80.00', '2026-10-15', 'Owner Contribution'),
    ], Date.parse('2026-11-15T12:00:00Z'));
    expect(sum.months.find((m) => m.month === '2026-10')?.ownerInCents).toBe(8000);
    expect(JSON.stringify(sum.explained)).not.toMatch(/EXAMPLE/); // Rentvine's own words can name people
  });
});
