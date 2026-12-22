// An owner's money, month by month, from Rentvine's own transactions (as the
// deposit dashboard's Owner statements reads them: owner_portfolios.ledger and
// statement_reader.month_report). Rentvine keeps saved statements for very few
// owners, so the transactions are the record: rent collected, bills paid,
// Westrom's fee and what was paid to the owner, for the last 12 months.
//
// One sweep of GET /accounting/transactions/search (posted in the last year,
// not voided) covers the whole account; rows are kept per portfolio.

import { cents, day, rows, text, unwrap, yes, type Obj } from './rentvine';

/** Rentvine's transaction types that move an owner's money: +1 in, -1 out (statement_reader.MONEY). */
export const MONEY: Record<number, [1 | -1, Kind]> = {
  2: [1, 'rent'], 4: [-1, 'rent'],
  5: [1, 'owner in'], 6: [-1, 'owner in'],
  12: [1, 'other'], 13: [-1, 'other'],
  8: [-1, 'bill'], 18: [1, 'bill'],
  14: [-1, 'fee'], 9: [-1, 'fee'],
  16: [-1, 'paid'], 17: [1, 'paid'],
  19: [-1, 'deposit'], 20: [-1, 'deposit'], 21: [1, 'deposit'],
};
/**
 * `passed`: a fee the tenant paid with the rent (late, benefit, pet, returned payment), which goes on to Westrom.
 * `carried`: a balance brought over from Propertyware at the switch. It is not new money, so it is shown and never counted.
 */
export type Kind = 'rent' | 'owner in' | 'other' | 'bill' | 'fee' | 'passed' | 'paid' | 'deposit' | 'carried';
/** A bill on the management fee account is Westrom's fee, not a bill (owner, 2026-11-12). */
const MANAGEMENT_FEE = /management\s+fee|mgmt\.?\s+fee/i;
/**
 * Westrom's own fees for a new lease or a renewal, posted as bills ("Lease Fee", "Lease Renewal Fee", "Lease Renewal
 * 12/31/26"). The whole text must match: "Renewal of city rental permit" is the owner's own bill.
 */
const LEASE_FEE = /^(new\s+)?(lease|leasing)\s+fee$/i;
const RENEWAL_FEE = /^lease\s+renewal(\s+fee)?(\s+\d{1,2}\/\d{1,2}\/\d{2,4})?$|^renewal\s+fee$/i;
/**
 * Fees tenants pay that Rentvine's monthly fee run takes for Westrom: "Late Fees for 12/2026". Checked in the ledger
 * on 2026-12-22: each was first paid by the tenant with the rent, to the cent. Only the names known to be tenants'
 * fees: anything else that ends in a month ("HOA dues for 12/2026") stays a bill.
 */
const PASSED = /^(late fees?|resident benefits? (?:fees?|package)|pet (?:assurance )?fees?|nsf fees?|ntv|fines?|renewal admin fees?|tenant lease change fees?)\s+for\s+\d{1,2}\/\d{4}$/i;
/** Rentvine's words for what it opened with on October 13, 2026 ("Balance Forward-Portfolio Balance"). */
const CARRIED = /balance\s*forward/i;
/** A new tenant's first payment is one receipt: the deposit with the first rent. */
const MOVE_IN = /\bdep(?:osit|sot)\b/i;

export interface Tx { date: string; typeId: number; amountCents: number; description: string | null; homeId: string | null; home: string | null; /** Rentvine's transaction id: the proof an owner can ask for. Missing in rows read before 2026-12-01. */ id?: string | null;
  /** The bill a repair or fee line belongs to (its PDF and attached invoices are the proof). Missing in older rows. */ billId?: string | null }

export function parseTx(row: Obj): (Tx & { portfolioId: string }) | null {
  const t = unwrap(row, 'transaction');
  const portfolioId = text((row.portfolio as Obj | undefined)?.portfolioID ?? t.portfolioID);
  const typeId = Number(text(t.transactionTypeID));
  const date = day(t.datePosted);
  if (!portfolioId || !date || yes(t.isVoided) || !(typeId in MONEY)) return null;
  const prop = (row.property ?? {}) as Obj;
  return {
    portfolioId, date, typeId, amountCents: Math.abs(cents(t.amount) ?? 0), id: text(t.transactionID) || null,
    description: text(t.description).slice(0, 160) || null,
    homeId: text(prop.propertyID) || null, home: text(prop.address ?? prop.name).slice(0, 120) || null,
    billId: /^\d{1,12}$/.test(text(t.billID)) ? text(t.billID) : null,
  };
}

export function kindOf(t: Tx): { sign: 1 | -1; kind: Kind } {
  const [sign, kind] = MONEY[t.typeId];
  if (CARRIED.test(t.description ?? '')) return { sign, kind: 'carried' };
  if (kind !== 'bill') return { sign, kind };
  const d = (t.description ?? '').trim();
  return { sign, kind: MANAGEMENT_FEE.test(d) || LEASE_FEE.test(d) || RENEWAL_FEE.test(d) ? 'fee' : PASSED.test(d) ? 'passed' : 'bill' };
}

// Rentvine's generic bill labels say nothing to an owner: shown as "Invoice paid".
export const billLabel = (d: string | null) => (!d || /^(uploaded )?invoice$/i.test(d.trim()) ? 'Invoice paid' : d);

/** One line of a month, in an owner's words, with where it came from. */
export interface Entry { date: string; kind: Kind; sign: 1 | -1; amountCents: number; home: string | null; label: string; source: 'Rentvine' | 'Propertyware'; ref: string | null; billId?: string | null }
/** `partial`: some kinds of lines are not available yet (Propertyware fees and repairs before the key may read them). */
export interface ExplainedMonth { month: string; entries: Entry[]; partial?: boolean }

/**
 * A line's label. Rent and other tenant money never carry Rentvine's own text:
 * it can name the tenant, and the portal shows owners initials only.
 */
function entryLabel(t: Tx, kind: Kind, sign: 1 | -1): string {
  if (kind === 'carried') return 'Balance carried over from Propertyware';
  if (kind === 'rent') return sign < 0 ? 'Rent returned' : MOVE_IN.test(t.description ?? '') ? 'Move-in payment (deposit and first rent)' : 'Paid by your tenant';
  if (kind === 'other') return sign > 0 ? 'Other tenant charges collected' : 'Other charges returned';
  if (kind === 'owner in') return sign > 0 ? 'Money you added' : 'Money returned to you';
  if (kind === 'fee') {
    const d = (t.description ?? '').trim();
    return t.typeId === 9 ? 'Bank fee' : LEASE_FEE.test(d) ? "Westrom's fee for the new lease" : RENEWAL_FEE.test(d) ? "Westrom's lease renewal fee" : "Westrom's management fee";
  }
  // "NTV": notice to vacate, the fee for the notice a late tenant gets.
  if (kind === 'passed') return ((t.description ?? '').trim().match(PASSED)?.[1] ?? 'Tenant fee').replace(/^NTV$/i, 'Notice fee');
  if (kind === 'paid') return sign < 0 ? 'Paid to you' : 'Payment to you reversed';
  if (kind === 'deposit') return 'Tenant deposit';
  return billLabel(t.description);
}

export interface MoneyMonth { month: string; rentCents: number; otherInCents: number; ownerInCents: number; billsCents: number; feesCents: number; paidCents: number }
export interface LedgerSummary {
  months: MoneyMonth[];
  totals: Omit<MoneyMonth, 'month'>;
  /** Every line of each month, for the statement explainer (same 12 months). */
  explained: ExplainedMonth[];
  /** Bills paid for the homes (repairs, services), newest first. */
  bills: { date: string; home: string | null; homeId: string | null; description: string | null; amountCents: number; billId?: string | null; /** Given back. */ refund?: boolean }[];
  lastPaid: string | null;
}

/** A month's figures, from its lines. Money back (a returned payment, a refunded bill) lowers its own figure. */
export function monthFigures(m: ExplainedMonth): MoneyMonth {
  const net = (kind: Kind) => m.entries.filter((e) => e.kind === kind).reduce((s, e) => s + e.sign * e.amountCents, 0);
  const cost = (kind: Kind) => { const n = -net(kind); return n === 0 ? 0 : n; };
  return { month: m.month, rentCents: net('rent'), otherInCents: net('other'), ownerInCents: net('owner in'), billsCents: cost('bill'), feesCents: cost('fee') + cost('passed'), paidCents: cost('paid') };
}
export function totalFigures(months: MoneyMonth[]): Omit<MoneyMonth, 'month'> {
  return months.reduce((s, m) => ({
    rentCents: s.rentCents + m.rentCents, otherInCents: s.otherInCents + m.otherInCents, ownerInCents: s.ownerInCents + m.ownerInCents,
    billsCents: s.billsCents + m.billsCents, feesCents: s.feesCents + m.feesCents, paidCents: s.paidCents + m.paidCents,
  }), { rentCents: 0, otherInCents: 0, ownerInCents: 0, billsCents: 0, feesCents: 0, paidCents: 0 });
}

const monthsBack = (now: number, n: number) => {
  const d = new Date(now); const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
};

/** The last 12 months (oldest first, this month last), the year's totals and the bills. */
export function summarize(txs: Tx[], now = Date.now()): LedgerSummary {
  const keys = monthsBack(now, 12);
  const bills: LedgerSummary['bills'] = [];
  const lines = new Map<string, Entry[]>(keys.map((k) => [k, []]));
  for (const t of txs) {
    const month = lines.get(t.date.slice(0, 7));
    if (!month) continue;
    const { sign, kind } = kindOf(t);
    month.push({ date: t.date, kind, sign, amountCents: t.amountCents, home: t.home, label: entryLabel(t, kind, sign), source: 'Rentvine', ref: t.id ?? null, billId: t.billId ?? null });
    if (kind === 'bill') bills.push({ date: t.date, home: t.home, homeId: t.homeId, description: t.description, amountCents: t.amountCents, billId: t.billId ?? null, ...(sign > 0 ? { refund: true } : {}) });
  }
  const explained = keys.map((k) => ({ month: k, entries: lines.get(k)!.sort((a, b) => a.date.localeCompare(b.date)) }));
  const months = explained.map(monthFigures);
  bills.sort((a, b) => b.date.localeCompare(a.date));
  return { months, totals: totalFigures(months), explained, bills: bills.slice(0, 40), lastPaid: lastPaid(explained) };
}

/** The day of the newest payment to the owner. */
export const lastPaid = (months: ExplainedMonth[]): string | null =>
  months.flatMap((m) => m.entries).filter((e) => e.kind === 'paid' && e.sign < 0).map((e) => e.date).sort().at(-1) ?? null;

export const LEDGER_PAGE = 100;
/** One page of the account's transactions posted since `since` (YYYY-MM-DD). */
export async function ledgerPage(api: { get(path: string, params?: Record<string, string>): Promise<unknown> }, since: string, page: number) {
  return rows(await api.get('accounting/transactions/search', { datePostedMin: since, isVoided: 'false', page: String(page), pageSize: String(LEDGER_PAGE) }));
}
