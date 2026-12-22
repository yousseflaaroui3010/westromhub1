import { describe, it, expect } from 'vitest';
import { parseTx, summarize } from './ledger';

const NOW = Date.parse('2026-11-15T12:00:00Z');
const row = (id: number, type: number, amount: string, date: string, description: string, address = '2207 Mesquite Trail') => ({
  transaction: { transactionID: id, transactionTypeID: type, amount, datePosted: date, description, isVoided: 0, portfolioID: 501 },
  portfolio: { portfolioID: 501 },
  property: { propertyID: 9, address },
});

describe('statement explainer lines', () => {
  const txs = [
    row(11, 2, '2150.00', '2026-11-03', 'Rent - Jordan Alexander Price'),
    row(12, 8, '215.00', '2026-11-04', 'Management Fee Expense'),
    row(13, 8, '310.00', '2026-11-06', 'Leaking kitchen faucet'),
    row(14, 8, '95.00', '2026-11-07', 'Uploaded Invoice'),
    row(15, 16, '1530.00', '2026-11-15', 'Owner draw ACH'),
    row(16, 2, '999.00', '2026-11-02', 'voided rent'),
  ].map((r, i) => (i === 5 ? { ...r, transaction: { ...r.transaction, isVoided: 1 } } : r))
    .map(parseTx).filter((t) => t !== null);

  const nov = summarize(txs, NOW).explained.find((m) => m.month === '2026-11')!;

  it('keeps every line with its Rentvine entry, in date order, voided ones out', () => {
    expect(nov.entries.map((e) => e.ref)).toEqual(['11', '12', '13', '14', '15']);
    expect(nov.entries.every((e) => e.source === 'Rentvine')).toBe(true);
  });

  it("speaks the owner's words and never shows the tenant's name", () => {
    expect(nov.entries.map((e) => e.label)).toEqual([
      'Paid by your tenant', "Westrom's management fee", 'Leaking kitchen faucet', 'Invoice paid', 'Paid to you',
    ]);
    expect(JSON.stringify(nov)).not.toMatch(/Jordan|Price/);
  });

  it('signs each line the way the money moved, and the month adds up', () => {
    const net = nov.entries.reduce((s, e) => s + e.sign * e.amountCents, 0);
    expect(net).toBe(215000 - 21500 - 31000 - 9500 - 153000); // what stayed with Westrom this month
    expect(nov.entries.find((e) => e.kind === 'fee')?.sign).toBe(-1);
  });

  it('has a place for all 12 months, empty ones included', () => {
    const all = summarize(txs, NOW).explained;
    expect(all).toHaveLength(12);
    expect(all.at(-1)!.month).toBe('2026-11');
    expect(all[0].entries).toEqual([]);
  });

  it('keeps every line of a busy month', () => {
    const many = Array.from({ length: 400 }, (_, i) => parseTx(row(1000 + i, 2, '1.00', '2026-11-05', 'Rent'))!);
    const m = summarize(many, NOW);
    expect(m.explained.at(-1)!.entries).toHaveLength(400);
    expect(m.months.at(-1)!.rentCents).toBe(40000);
  });

  it('nets a reversed payout and calls a move-in payment what it is', () => {
    const back = [row(1, 16, '900.00', '2026-11-10', 'ACH'), row(2, 17, '900.00', '2026-11-12', 'ACH returned'), row(3, 2, '4200.00', '2026-11-02', 'Initial Deposit')].map((r) => parseTx(r)!);
    const m = summarize(back, NOW);
    expect(m.months.at(-1)!.paidCents).toBe(0);
    expect(m.explained.at(-1)!.entries[0].label).toBe('Move-in payment (deposit and first rent)');
  });
});
