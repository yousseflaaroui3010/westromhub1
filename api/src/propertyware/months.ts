// An owner's months before the move to Rentvine, read from Westrom's copy of
// Propertyware (pw_record, filled by archive.ts). Read only.
//
// The homes are matched by street address: a Rentvine home and a Propertyware
// building at the same street address are the same house. From those buildings:
//   tenant payments (lease_payment, through the building's leases) -> rent in
//   owner draws (owner_draw, by the buildings' portfolios)        -> paid to you
//   owner contributions (owner_contribution)                       -> you added
// Fees and repairs live in Propertyware's general ledger and bills, which the
// archive copies only once the key may read them; until then a month is
// marked partial and the page says so instead of pretending it adds up.

import type { Sql } from 'postgres';
import type { Entry, ExplainedMonth } from '../portal/ledger';

/** Statements from this month on are Rentvine's. */
export const HANDOVER = '2026-11';

const SUFFIX: Record<string, string> = {
  street: 'st', drive: 'dr', lane: 'ln', court: 'ct', road: 'rd', avenue: 'ave', boulevard: 'blvd', trail: 'trl',
  circle: 'cir', place: 'pl', parkway: 'pkwy', terrace: 'ter', highway: 'hwy', north: 'n', south: 's', east: 'e', west: 'w',
};

/** "2207 Mesquite Trail, Fort Worth" and "2207 Mesquite Trl." are the same street address. */
export function streetKey(address: string | null | undefined): string | null {
  const street = (address ?? '').split(',')[0].toLowerCase().replace(/[.#]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = street.split(' ').filter(Boolean).map((w) => SUFFIX[w] ?? w);
  if (words.length < 2 || !/^\d+[a-z]?$/.test(words[0])) return null;
  return words.join(' ');
}

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const bad = (status: unknown) => /void|revers|nsf|return|bounce/i.test(String(status ?? ''));

export interface PwMonths { months: ExplainedMonth[]; partial: boolean; matched: number }

/** Lines for each month in `months` that is before HANDOVER, for the homes at these addresses. */
export async function propertywareMonths(sql: Sql, homes: { address: string }[], months: string[]): Promise<PwMonths> {
  const want = months.filter((m) => m < HANDOVER);
  const keys = new Map<string, string>();
  for (const h of homes) { const k = streetKey(h.address); if (k) keys.set(k, h.address); }
  if (!want.length || !keys.size) return { months: [], partial: true, matched: 0 };

  const buildings = (await sql<{ id: string; street: string | null; pid: string | null }[]>`
    SELECT id, body->'address'->>'address' AS street, body->>'portfolioID' AS pid FROM pw_record WHERE kind = 'building'`)
    .map((b) => ({ ...b, home: keys.get(streetKey(b.street) ?? '') ?? null }))
    .filter((b) => b.home);
  if (!buildings.length) return { months: [], partial: true, matched: 0 };

  const homeOfBuilding = new Map(buildings.map((b) => [b.id, b.home!]));
  const portfolios = [...new Set(buildings.map((b) => b.pid).filter(Boolean) as string[])];
  const leases = await sql<{ id: string; building: string }[]>`
    SELECT id, body->>'buildingID' AS building FROM pw_record WHERE kind = 'lease' AND body->>'buildingID' = ANY(${buildings.map((b) => b.id)})`;
  const homeOfLease = new Map(leases.map((l) => [l.id, homeOfBuilding.get(l.building) ?? null]));
  const from = `${want[0]}-01`;
  const to = `${HANDOVER}-01`;

  const payments = leases.length ? await sql<{ id: string; body: Record<string, unknown> }[]>`
    SELECT id, body FROM pw_record WHERE kind = 'lease_payment' AND body->>'leaseID' = ANY(${leases.map((l) => l.id)})
      AND body->>'date' >= ${from} AND body->>'date' < ${to}` : [];
  const owner = portfolios.length ? await sql<{ kind: string; id: string; body: Record<string, unknown> }[]>`
    SELECT kind, id, body FROM pw_record WHERE kind IN ('owner_draw', 'owner_contribution') AND body->>'portfolioID' = ANY(${portfolios})
      AND body->>'date' >= ${from} AND body->>'date' < ${to}` : [];

  const byMonth = new Map<string, Entry[]>(want.map((m) => [m, []]));
  const add = (e: Entry) => byMonth.get(e.date.slice(0, 7))?.push(e);
  for (const p of payments) {
    const d = day(p.body.date);
    const amount = cents(p.body.amount);
    if (!d || amount <= 0 || bad(p.body.status)) continue;
    // Never the payment's comments: they can carry the tenant's name.
    add({ date: d, kind: 'rent', sign: 1, amountCents: amount, home: homeOfLease.get(String(p.body.leaseID)) ?? null, label: 'Rent', source: 'Propertyware', ref: `PW-${p.id}` });
  }
  for (const o of owner) {
    const d = day(o.body.date);
    const amount = cents(o.body.amount);
    if (!d || amount <= 0 || bad(o.body.status)) continue;
    if (o.kind === 'owner_draw') add({ date: d, kind: 'paid', sign: -1, amountCents: amount, home: null, label: 'Paid to you', source: 'Propertyware', ref: `PW-${o.id}` });
    else add({ date: d, kind: 'owner in', sign: 1, amountCents: amount, home: null, label: 'You added to your account', source: 'Propertyware', ref: `PW-${o.id}` });
  }

  // Fees and repairs are complete only once the general ledger and the bills are copied.
  const done = await sql<{ kind: string }[]>`
    SELECT DISTINCT kind FROM pw_segment WHERE kind IN ('general_ledger', 'bill') AND status = 'done'`;
  const partial = done.length < 2;

  return {
    months: want.map((m) => ({ month: m, entries: byMonth.get(m)!.sort((a, b) => a.date.localeCompare(b.date)), partial })),
    partial,
    matched: new Set(buildings.map((b) => b.home)).size,
  };
}
