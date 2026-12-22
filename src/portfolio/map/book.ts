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
export type Kind = 'rent' | 'late fee' | 'added' | 'fee' | 'passed' | 'repair' | 'deposit' | 'payout' | 'carried';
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
  rent: 'From your tenants', 'late fee': 'Late fees and charges', added: 'Money you added', fee: "Westrom's fees", passed: 'Tenant fees, passed to Westrom', repair: 'Repairs and bills',
  deposit: 'Tenant deposits', payout: 'Paid to you', carried: 'Carried over',
};

export interface Totals { inCents: number; feeCents: number; passedCents: number; repairCents: number; depositCents: number; paidCents: number; netCents: number }

/** A month's figures. Money that came back (a returned rent, a refunded repair) lowers its own figure. */
export function totals(lines: Line[]): Totals {
  const net = (...kinds: Kind[]) => lines.reduce((sum, l) => (kinds.includes(l.kind) ? sum + l.sign * l.cents : sum), 0);
  const out = (kind: Kind) => 0 - net(kind);
  const t = { inCents: net('rent', 'late fee', 'added'), feeCents: out('fee'), passedCents: out('passed'), repairCents: out('repair'), depositCents: out('deposit'), paidCents: out('payout') };
  return { ...t, netCents: t.inCents - t.feeCents - t.passedCents - t.repairCents - t.depositCents - t.paidCents };
}

/**
 * Opening + everything in − everything out must equal closing, to the cent.
 * 'unknown' when a balance or some lines are missing: the page then never says it adds up.
 */
export function addsUp(m: BookMonth): 'yes' | 'no' | 'unknown' {
  if (m.partial || m.openingCents === null || m.closingCents === null) return 'unknown';
  return m.openingCents + totals(m.lines).netCents === m.closingCents ? 'yes' : 'no';
}

/** What a step did to the payout, in cents (minus: lowered it). */
export interface PayoutStep {
  key: 'tenants' | 'added' | 'fee' | 'repair' | 'deposit' | 'held' | 'switch';
  cents: number;
  /** What stands behind it: a line, or the home whose rent moved. */
  why: string | null;
  /** The step comes from a bill given back (this time or last time), not from a bill paid. */
  refund?: boolean;
}
/** Why one month's payout differs from the month before, in steps that add up exactly. Biggest first. */
export interface PayoutChange {
  before: BookMonth;
  beforeCents: number; nowCents: number; diffCents: number;
  steps: PayoutStep[];
  /** How many paydays each month had: two in one month explain more than any line. */
  paydays: [before: number, now: number];
  /** The month is not over: another payout may still come. */
  running: boolean;
}

/** Rentvine's whole history of an account is in a 12-month book until this month. */
const RENTVINE_COMPLETE_UNTIL = '2027-09';
const STEP_KINDS = { tenants: ['rent', 'late fee', 'passed'], added: ['added'], fee: ['fee'], repair: ['repair'], deposit: ['deposit'] } as const;
type StepKind = keyof typeof STEP_KINDS;

/**
 * What a month's payout was made of: the lines after the last payday before it, up to its own last payday.
 * A bill paid after payday belongs to the next payout, whatever month it is in. Null when we cannot know.
 */
function payoutOf(book: BookMonth[], at: number, today: string | null) {
  const month = book[at];
  // Propertyware's fees and repairs are missing: only Rentvine's own books are whole.
  const lines = book.flatMap((m) => m.lines).filter((l) => l.source === 'Rentvine' || !book.some((m) => m.partial));
  const net = (kinds: readonly Kind[], of: Line[]) => of.reduce((sum, l) => (kinds.includes(l.kind) ? sum + l.sign * l.cents : sum), 0);
  const payouts = lines.filter((l) => l.kind === 'payout');
  const mine = payouts.filter((l) => l.date.startsWith(month.month));
  const paid = 0 - net(['payout'], mine);
  if (paid <= 0 || paid !== totals(month.lines).paidCents) return null;
  const end = mine.map((l) => l.date).sort().at(-1)!;
  const start = payouts.map((l) => l.date).filter((d) => d.slice(0, 7) < month.month).sort().at(-1) ?? null;
  // The first payout we can see: whole only while everything since the change of systems is in the book.
  if (start === null && !(lines.every((l) => l.source === 'Rentvine') && today && today.slice(0, 7) <= RENTVINE_COMPLETE_UNTIL)) return null;
  const within = lines.filter((l) => l.date <= end && (start === null || l.date > start));
  const days = [...new Set(mine.filter((l) => l.sign < 0).map((l) => l.date))].sort();
  return {
    paid, lines: within, first: start === null,
    of: (key: StepKind) => net(STEP_KINDS[key], within),
    rent: (home: string | null) => net(['rent'], within.filter((l) => l.home === home)),
    // Payouts a few days apart (one per owner, or a correction) are one payday.
    paydays: days.filter((d, i) => i === 0 || Date.parse(d) - Date.parse(days[i - 1]) > 4 * 86_400_000).length,
  };
}

/** `today`: the page's own day, YYYY-MM-DD. */
export function payoutChange(book: BookMonth[], at: number, today: string | null = null): PayoutChange | null {
  const month = book[at], before = book[at - 1];
  if (!month || !before || lastMonths(month.month, 2)[0] !== before.month) return null;
  const a = payoutOf(book, at - 1, today), b = payoutOf(book, at, today);
  if (!a || !b) return null;

  const isMoveIn = (l: Line) => l.kind === 'rent' && /^Move-in/.test(l.label);
  /** The home whose rent moved most, in the direction the step moved. */
  const whyRent = (step: number) => {
    const homes = [...new Set([...a.lines, ...b.lines].filter((l) => l.kind === 'rent').map((l) => l.home))].filter((h): h is string => !!h);
    const top = homes.map((h) => ({ h, was: a.rent(h), is: b.rent(h) })).filter((x) => Math.sign(x.is - x.was) === Math.sign(step))
      .sort((x, y) => Math.abs(y.is - y.was) - Math.abs(x.is - x.was))[0];
    if (!top) return null;
    if ((top.is > top.was ? b : a).lines.some((l) => isMoveIn(l) && l.home === top.h)) return `Move-in payment (deposit and first rent) for ${top.h}`;
    return top.is === 0 ? `No rent from ${top.h} by the payout` : top.was === 0 ? `Rent came in for ${top.h}` : top.h;
  };
  /** The largest bill (or refund) one payout had and the other did not. The management fee follows the rent, so it explains nothing. */
  const whyLine = (key: 'fee' | 'repair', step: number): Pick<PayoutStep, 'why' | 'refund'> => {
    const same = (l: Line) => `${l.sign}|${l.label}|${l.home}|${l.cents}`;
    const onlyIn = (x: Line[], y: Line[]) => {
      const left = y.filter((l) => l.kind === key).map(same);
      return x.filter((l) => l.kind === key && !/management fee/i.test(l.label)).filter((l) => { const i = left.indexOf(same(l)); if (i >= 0) left.splice(i, 1); return i < 0; });
    };
    const [now, was] = [onlyIn(b.lines, a.lines), onlyIn(a.lines, b.lines)];
    const top = (step < 0 ? [...now.filter((l) => l.sign < 0), ...was.filter((l) => l.sign > 0)] : [...was.filter((l) => l.sign < 0), ...now.filter((l) => l.sign > 0)]).sort((x, y) => y.cents - x.cents)[0];
    return top ? { why: [top.label, top.home].filter(Boolean).join(', '), ...(top.sign > 0 ? { refund: true } : {}) } : { why: null };
  };

  // A move-in payment holds the deposit, which then leaves again: one step, not two that cancel.
  const fold = [...a.lines, ...b.lines].some(isMoveIn);
  const change = (key: StepKind) => b.of(key) - a.of(key);
  const steps: PayoutStep[] = (Object.keys(STEP_KINDS) as StepKind[]).filter((k) => !(fold && k === 'deposit')).map((key) => {
    const cents = change(key) + (fold && key === 'tenants' ? change('deposit') : 0);
    if (key === 'tenants') return { key, cents, why: whyRent(cents) ?? (net0(b.lines) !== net0(a.lines) ? 'After the tenant fees passed to Westrom' : null) };
    return key === 'fee' || key === 'repair' ? { key, cents, ...whyLine(key, cents) } : { key, cents, why: null };
  });
  // The rest: money kept in the account, or taken from it, at payday. In the first Rentvine payout, also what was carried over.
  const diffCents = b.paid - a.paid;
  steps.push({ key: a.first ? 'switch' : 'held', cents: diffCents - steps.reduce((sum, x) => sum + x.cents, 0), why: null });
  return {
    before, beforeCents: a.paid, nowCents: b.paid, diffCents, paydays: [a.paydays, b.paydays], running: !!today && today.startsWith(month.month),
    steps: steps.filter((x) => x.cents !== 0).sort((x, y) => Math.abs(y.cents) - Math.abs(x.cents)),
  };
}
const net0 = (lines: Line[]) => lines.reduce((sum, l) => (l.kind === 'passed' ? sum + l.sign * l.cents : sum), 0);

/** Westrom's fee as a share of the rent, or null when the month's rent line cannot tell (a move-in payment holds a deposit too). */
export function feeShare(lines: Line[]): number | null {
  const rent = lines.filter((l) => l.kind === 'rent');
  if (rent.some((l) => l.sign < 0 || /^Move-in/.test(l.label))) return null;
  const rentCents = rent.reduce((sum, l) => sum + l.cents, 0);
  // A tenant's payment holds the late and benefit fees too: they are not rent.
  const { passedCents } = totals(lines);
  const fees = lines.filter((l) => l.kind === 'fee');
  if (fees.some((l) => /new lease|renewal|bank/i.test(l.label))) return null; // a lease fee is not a share of the month's rent
  const feeCents = fees.reduce((sum, l) => sum - l.sign * l.cents, 0);
  return rentCents > passedCents && feeCents > 0 ? Math.round((feeCents / (rentCents - passedCents)) * 100) : null;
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

/** The demo pays on the 15th: work finished later is billed on the 2nd of the next month, so it lowers the next payout. */
const billedOn = (done: string) => (Number(done.slice(8)) < 15 ? done : `${plusDays(`${done.slice(0, 7)}-28`, 5).slice(0, 7)}-02`);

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
      if (st === 'late') {
        add({
          date: `${month}-09`, kind: 'late fee', sign: 1, cents: LATE_FEE_CENTS, home: where, label: 'Late fee', who,
          docs: [lease],
          trail: [
            { date: `${month}-06`, title: 'Rent not in by the 5th', detail: 'The lease allows a late fee from the 6th', doc: lease },
            { date: `${month}-09`, title: 'Paid with the rent', detail: who ? `${who}` : undefined },
          ],
        });
        add({
          date: `${month}-10`, kind: 'passed', sign: -1, cents: LATE_FEE_CENTS, home: where, label: 'Late fees',
          docs: [],
          trail: [{ date: `${month}-09`, title: 'Paid by the tenant' }, { date: `${month}-10`, title: 'Passed to Westrom', detail: 'It never came out of your rent' }],
        });
      }
    }));

    if (rentIn > 0) {
      const fee = Math.round(rentIn * FEE_RATE);
      add({
        date: `${month}-10`, kind: 'fee', sign: -1, cents: fee, home: null, label: "Westrom's management fee",
        docs: [agreement],
        trail: [
          { date: null, title: `Rent collected this month: ${(rentIn / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}` },
          { date: null, title: `${Math.round(FEE_RATE * 100)}% of collected rent`, detail: 'Your management agreement, section 4', doc: agreement },
          { date: `${month}-10`, title: 'Fee taken', detail: 'On rent only, never on late fees' },
        ],
      });
    }

    fixes.filter((r) => billedOn(r.date).startsWith(month)).forEach((r, i) => {
      const vendor = VENDORS[(r.title.length + i) % VENDORS.length];
      const invoice: DocRef = { id: `${month}-inv-${i}`, name: `Invoice, ${vendor}`, kind: 'invoice' };
      const photos: DocRef = { id: `${month}-ph-${i}`, name: 'Before and after photos', kind: 'photos' };
      add({
        date: billedOn(r.date), kind: 'repair', sign: -1, cents: r.cents, home: r.home, label: r.title,
        docs: [invoice, photos],
        trail: [
          { date: plusDays(r.date, -2), title: 'Repair requested', detail: r.meld ? `Request ${r.meld}` : 'By the tenant' },
          { date: plusDays(r.date, -1), title: 'Vendor sent', detail: vendor },
          { date: r.date, title: 'Done and invoiced', detail: 'Invoice and photos attached', doc: invoice },
          { date: billedOn(r.date), title: 'Paid from your account' },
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
  rent: 'rent', other: 'late fee', 'owner in': 'added', bill: 'repair', deposit: 'deposit', fee: 'fee', passed: 'passed', paid: 'payout', carried: 'carried',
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
