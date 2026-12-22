import type { Entry, Home, Portfolio } from '../data';

/*
 * The owner's money book: every month as lines, each with the system it is
 * recorded in, its entry number, and its paper trail (what happened, when,
 * and the document that proves it).
 *
 * Westrom moved from Propertyware to Rentvine on October 13, 2026, so a real
 * October holds lines from both (`sources`). The demo book, derived from the
 * demo homes so every figure agrees with the rest of the page, changes system
 * on the first of a month instead (HANDOVER).
 */

/** `carried`: a balance brought over at the switch. Shown, never counted as new money. */
export type Kind = 'rent' | 'late fee' | 'added' | 'fee' | 'repair' | 'deposit' | 'payout' | 'carried';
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
  /** Where the month's lines are recorded: two systems in October 2026. */
  sources: Source[];
  /** Balance held for the owner when the month opened and closed (reserve). Null when unknown. */
  openingCents: number | null;
  closingCents: number | null;
  lines: Line[];
  /** Propertyware's fees and repairs are missing: the month cannot be checked to the cent. */
  partial?: boolean;
}

/** The demo's first Rentvine month. */
export const HANDOVER = '2026-11';
export const RESERVE_CENTS = 35_000;
export const FEE_RATE = 0.1;
export const LATE_FEE_CENTS = 7_500;

export const KIND_LABEL: Record<Kind, string> = {
  rent: 'Rent', 'late fee': 'Late fees and charges', added: 'Money you added', fee: 'Management fee', repair: 'Repairs',
  deposit: 'Tenant deposits', payout: 'Paid to you', carried: 'Carried over',
};

export interface Totals { inCents: number; feeCents: number; repairCents: number; depositCents: number; paidCents: number; netCents: number }

/** A month's figures. Money that came back (a returned rent, a refunded repair) lowers its own figure. */
export function totals(lines: Line[]): Totals {
  const net = (...kinds: Kind[]) => lines.reduce((sum, l) => (kinds.includes(l.kind) ? sum + l.sign * l.cents : sum), 0);
  const out = (kind: Kind) => 0 - net(kind);
  const t = { inCents: net('rent', 'late fee', 'added'), feeCents: out('fee'), repairCents: out('repair'), depositCents: out('deposit'), paidCents: out('payout') };
  return { ...t, netCents: t.inCents - t.feeCents - t.repairCents - t.depositCents - t.paidCents };
}

/**
 * Opening + everything in − everything out must equal closing, to the cent.
 * 'unknown' when a balance or some lines are missing: the page then never says it adds up.
 */
export function addsUp(m: BookMonth): 'yes' | 'no' | 'unknown' {
  if (m.partial || m.openingCents === null || m.closingCents === null) return 'unknown';
  return m.openingCents + totals(m.lines).netCents === m.closingCents ? 'yes' : 'no';
}

/** Westrom's fee as a share of the rent, or null when the month's rent line cannot tell (a move-in payment holds a deposit too). */
export function feeShare(lines: Line[]): number | null {
  const rent = lines.filter((l) => l.kind === 'rent');
  if (rent.some((l) => l.sign < 0 || /^Move-in/.test(l.label))) return null;
  const rentCents = rent.reduce((sum, l) => sum + l.cents, 0);
  const { feeCents } = totals(lines);
  return rentCents > 0 && feeCents > 0 ? Math.round((feeCents / rentCents) * 100) : null;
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

export function demoBook(p: Portfolio, sample = false, end = '2026-11', count = 12): BookMonth[] {
  const months = lastMonths(end, count);
  const fixes = repairsOf(p);
  const agreement: DocRef = { id: `${p.id}-pma`, name: 'Management agreement', kind: 'agreement' };

  return months.map((month) => {
    const source: Source = sample ? 'Sample' : month >= HANDOVER ? 'Rentvine' : 'Propertyware';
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
    return { month, sources: [source], openingCents: RESERVE_CENTS, closingCents: RESERVE_CENTS, lines };
  });
}

const KIND_OF: Record<Entry['kind'], Kind> = {
  rent: 'rent', other: 'late fee', 'owner in': 'added', bill: 'repair', deposit: 'deposit', fee: 'fee', paid: 'payout', carried: 'carried',
};

/** Real portfolios: Rentvine's explained months, with what proof the entry itself carries. */
export function fromExplained(p: Portfolio): BookMonth[] {
  return (p.explained ?? []).map((m) => ({
    month: m.month,
    sources: (['Propertyware', 'Rentvine', 'Sample'] as const).filter((x) => m.entries.some((e) => e.source === x)),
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

/** `sample`: the demo shown to a possible client, whose months name no system of ours. */
export function bookFor(p: Portfolio, sample = false): BookMonth[] {
  return (p.real ? fromExplained(p) : demoBook(p, sample)).filter((m) => m.lines.length > 0);
}
