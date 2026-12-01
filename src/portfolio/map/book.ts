import type { Entry, Home, Portfolio } from '../data';

/*
 * The owner's money book: every month as lines, each with the system it is
 * recorded in, its entry number, and its paper trail (what happened, when,
 * and the document that proves it).
 *
 * Statements before November 2026 were kept in Propertyware, from November in
 * Rentvine (HANDOVER). The demo book is derived from the demo homes (their
 * rents, payment history and repairs), so every figure agrees with the rest of
 * the page. Real portfolios map Rentvine's entries (and later the Propertyware
 * archive) onto the same shape.
 */

export type Kind = 'rent' | 'late fee' | 'fee' | 'repair' | 'payout';
export type Source = 'Rentvine' | 'Propertyware' | 'Sample';
/** `href`: a real document to open; without it the demo shows a sample rendering. */
export interface DocRef { id: string; name: string; kind: 'invoice' | 'lease' | 'agreement' | 'statement' | 'photos'; href?: string }
export interface TrailStep { date: string | null; title: string; detail?: string; doc?: DocRef }
export interface Line {
  id: string;
  date: string;
  kind: Kind;
  sign: 1 | -1;
  cents: number;
  home: string | null;
  label: string;
  source: Source;
  ref: string | null;
  /** Tenant initials only, never names. */
  who?: string;
  /** Rentvine's bill (real repair and fee lines): the page fetches its PDF and attachments. */
  billId?: string | null;
  trail: TrailStep[];
  docs: DocRef[];
}
export interface BookMonth {
  month: string;
  source: Source;
  /** Balance held for the owner when the month opened and closed (reserve). Null when unknown. */
  openingCents: number | null;
  closingCents: number | null;
  lines: Line[];
  /** Fees and repairs are not copied yet: the month cannot be checked to the cent. */
  partial?: boolean;
}

export const HANDOVER = '2026-11';
export const RESERVE_CENTS = 35_000;
export const FEE_RATE = 0.1;
export const LATE_FEE_CENTS = 7_500;

export const KIND_LABEL: Record<Kind, string> = {
  rent: 'Rent', 'late fee': 'Late fees', fee: 'Management fee', repair: 'Repairs', payout: 'Paid to you',
};

export interface Totals { inCents: number; feeCents: number; repairCents: number; paidCents: number; netCents: number }

export function totals(lines: Line[]): Totals {
  const t = { inCents: 0, feeCents: 0, repairCents: 0, paidCents: 0, netCents: 0 };
  for (const l of lines) {
    const v = l.sign * l.cents;
    t.netCents += v;
    if (l.sign > 0) t.inCents += l.cents;
    else if (l.kind === 'fee') t.feeCents += l.cents;
    else if (l.kind === 'payout') t.paidCents += l.cents;
    else t.repairCents += l.cents;
  }
  return t;
}

/** Opening + everything in − everything out must equal closing, to the cent. */
export function addsUp(m: BookMonth): boolean {
  if (m.partial) return false;
  if (m.openingCents === null || m.closingCents === null) return true;
  return m.openingCents + totals(m.lines).netCents === m.closingCents;
}

/** First and last initial ("Jordan Alexander Price" → "J.P."). */
const initials = (name: string) => {
  const w = name.split(/\s+/).filter(Boolean);
  return w.length ? [w[0], w.length > 1 ? w[w.length - 1] : null].filter(Boolean).map((x) => `${x![0].toUpperCase()}.`).join('') : '';
};
const pad = (n: number) => String(n).padStart(2, '0');
const lastMonths = (end: string, n: number) => {
  const [y, m] = end.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  });
};
const plusDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** A stable pseudo entry number, so the demo's references never change between visits. */
function refFor(source: Source, seed: string): string {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const n = (h >>> 0) % 900_000 + 100_000;
  return source === 'Propertyware' ? `PW-${n}` : `${n}`;
}

const VENDORS = ['Lone Star Appliance Co.', 'Northside Plumbing', 'Trinity HVAC', 'Haslet Handyman Services', 'Prairie Paint & Floor'];

interface RepairFact { date: string; home: string; title: string; cents: number; meld?: string }

function repairsOf(p: Portfolio): RepairFact[] {
  const out = new Map<string, RepairFact>();
  for (const h of p.homes) for (const w of h.workOrders) {
    if (w.state === 'done' && w.costCents > 0) out.set(`${w.date}|${h.address}`, { date: w.date, home: h.address, title: w.title, cents: w.costCents });
  }
  for (const r of p.care?.repairs ?? []) {
    if (!r.home || !p.homes.some((h) => h.address === r.home)) continue;
    const key = `${r.date}|${r.home}`;
    if (!out.has(key)) out.set(key, { date: r.date, home: r.home, title: r.description ?? 'Repair', cents: r.amountCents });
  }
  for (const m of p.care?.melds ?? []) {
    const hit = [...out.values()].find((r) => r.home === m.home && m.closed && Math.abs(Date.parse(r.date) - Date.parse(m.closed)) < 3 * 86_400_000);
    if (hit && m.ref) hit.meld = m.ref;
  }
  return [...out.values()];
}

/** Payment status of a unit in a month: the demo keeps the last six; earlier months were paid. */
function statusIn(unit: Home['units'][number], month: string, months: string[]): 'paid' | 'late' | 'none' {
  const idx = months.indexOf(month) - (months.length - unit.payments.length);
  if (unit.payments.length === 0) return 'none';
  return idx >= 0 ? unit.payments[idx] : 'paid';
}

export function demoBook(p: Portfolio, end = '2026-11', count = 12): BookMonth[] {
  const months = lastMonths(end, count);
  const fixes = repairsOf(p);
  const agreement: DocRef = { id: `${p.id}-pma`, name: 'Management agreement', kind: 'agreement' };

  return months.map((month) => {
    const source: Source = month >= HANDOVER ? 'Rentvine' : 'Propertyware';
    const lines: Line[] = [];
    const add = (l: Omit<Line, 'id' | 'source' | 'ref'>) => {
      const id = `${month}-${lines.length}`;
      lines.push({ ...l, id, source, ref: refFor(source, `${p.id}|${id}|${l.label}|${l.cents}`) });
    };

    let rentIn = 0;
    p.homes.forEach((h, hi) => h.units.forEach((u, ui) => {
      const st = statusIn(u, month, months);
      if (st === 'none' || u.rentCents <= 0) return;
      const who = u.lease ? initials(u.lease.tenants[0] ?? '') : undefined;
      const paidOn = st === 'late' ? `${month}-09` : `${month}-${pad(1 + ((hi + ui) % 4))}`;
      const where = u.label ? `${h.address}, ${u.label}` : h.address;
      const lease: DocRef = { id: `${h.id}-${ui}-lease`, name: 'Lease', kind: 'lease' };
      rentIn += u.rentCents;
      add({
        date: paidOn, kind: 'rent', sign: 1, cents: u.rentCents, home: where, label: 'Rent', who,
        docs: [lease],
        trail: [
          { date: `${month}-01`, title: 'Rent charged', detail: 'As set in the lease', doc: lease },
          { date: paidOn, title: st === 'late' ? 'Paid late by the tenant' : 'Paid by the tenant', detail: who ? `${who} · online payment` : 'Online payment' },
          { date: plusDays(paidOn, 2), title: 'Cleared', detail: 'Deposited to the trust account' },
          { date: `${month}-15`, title: 'On your statement' },
        ],
      });
      if (st === 'late') add({
        date: `${month}-06`, kind: 'late fee', sign: 1, cents: LATE_FEE_CENTS, home: where, label: 'Late fee', who,
        docs: [lease],
        trail: [
          { date: `${month}-06`, title: 'Rent not in by the 5th', detail: 'The lease allows a late fee from the 6th', doc: lease },
          { date: `${month}-09`, title: 'Paid with the rent', detail: who ? `${who}` : undefined },
        ],
      });
    }));

    if (rentIn > 0) {
      const fee = Math.round(rentIn * FEE_RATE);
      add({
        date: `${month}-10`, kind: 'fee', sign: -1, cents: fee, home: null, label: "Westrom's management fee",
        docs: [agreement],
        trail: [
          { date: null, title: `Rent collected this month: ${(rentIn / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}` },
          { date: null, title: `${Math.round(FEE_RATE * 100)}% of collected rent`, detail: 'Your management agreement, section 4', doc: agreement },
          { date: `${month}-10`, title: 'Fee taken', detail: 'Late fees are yours; no fee is taken on them' },
        ],
      });
    }

    fixes.filter((r) => r.date.startsWith(month)).forEach((r, i) => {
      const vendor = VENDORS[(r.title.length + i) % VENDORS.length];
      const invoice: DocRef = { id: `${month}-inv-${i}`, name: `Invoice, ${vendor}`, kind: 'invoice' };
      const photos: DocRef = { id: `${month}-ph-${i}`, name: 'Before and after photos', kind: 'photos' };
      add({
        date: r.date, kind: 'repair', sign: -1, cents: r.cents, home: r.home, label: r.title,
        docs: [invoice, photos],
        trail: [
          { date: plusDays(r.date, -2), title: 'Repair requested', detail: r.meld ? `Request ${r.meld}` : 'By the tenant' },
          { date: plusDays(r.date, -1), title: 'Vendor sent', detail: vendor },
          { date: r.date, title: 'Done and invoiced', detail: 'Invoice and photos attached', doc: invoice },
          { date: r.date, title: 'Paid from your account' },
        ],
      });
    });

    const t = totals(lines);
    if (t.netCents > 0) add({
      date: `${month}-15`, kind: 'payout', sign: -1, cents: t.netCents, home: null, label: 'Paid to you',
      docs: [{ id: `${month}-stmt`, name: `Statement, ${month}`, kind: 'statement' }],
      trail: [
        { date: `${month}-15`, title: 'Statement closed', detail: `Your ${(RESERVE_CENTS / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })} reserve stays for repairs` },
        { date: `${month}-15`, title: 'Bank transfer sent', detail: 'To your account ending ••42' },
        { date: plusDays(`${month}-15`, 2), title: 'In your bank', detail: 'Usually 1 to 2 business days' },
      ],
    });

    lines.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return { month, source, openingCents: RESERVE_CENTS, closingCents: RESERVE_CENTS, lines };
  });
}

const KIND_OF: Record<Entry['kind'], Kind> = {
  rent: 'rent', other: 'late fee', 'owner in': 'rent', bill: 'repair', deposit: 'repair', fee: 'fee', paid: 'payout',
};

/** Real portfolios: Rentvine's explained months, with what proof the entry itself carries. */
export function fromExplained(p: Portfolio): BookMonth[] {
  return (p.explained ?? []).map((m) => ({
    month: m.month,
    source: m.month >= HANDOVER ? 'Rentvine' : 'Propertyware',
    openingCents: null,
    closingCents: null,
    partial: m.partial,
    lines: m.entries.map((e, i) => ({
      id: `${m.month}-${i}`,
      date: e.date,
      kind: KIND_OF[e.kind],
      sign: e.sign,
      cents: e.amountCents,
      home: e.home,
      label: e.label,
      source: e.source,
      ref: e.ref,
      billId: e.billId ?? null,
      docs: [],
      trail: e.source === 'Propertyware'
        ? [{ date: e.date, title: 'Posted in Propertyware', detail: e.ref ? `Entry ${e.ref}` : undefined }, { date: null, title: "Copied, unchanged, into Westrom's archive" }]
        : [{ date: e.date, title: 'Posted in Rentvine', detail: e.ref ? `Entry #${e.ref}` : undefined }],
    })),
  }));
}

export function bookFor(p: Portfolio): BookMonth[] {
  return (p.real ? fromExplained(p) : demoBook(p)).filter((m) => m.lines.length > 0);
}
