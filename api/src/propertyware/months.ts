// An owner's months before the move to Rentvine, read from Westrom's copy of
// Propertyware (pw_record, filled by archive.ts). Read only.
//
// A Rentvine home is joined to its Propertyware building by the building number
// Rentvine kept when it imported the home (importSourceKey = idNumber); without
// one, by address, only when exactly one owner's buildings fit (portal/address.ts).
// From those buildings:
//   tenant payments (lease_payment, through the building's leases) -> rent in
//   owner draws (owner_draw, by the buildings' portfolios)        -> paid to you
//   owner contributions (owner_contribution)                       -> you added
// Propertyware keeps payments and contributions as NEGATIVE amounts and draws as
// positive ones, and a payment the bank returned keeps an ordinary status: only
// its comment says "Returned NSF".
//
// Draws and contributions belong to a whole Propertyware portfolio. When that
// portfolio also holds a home of another Rentvine portfolio, they are left out
// (they could be someone else's).
// Fees and repairs live in Propertyware's general ledger and bills. This file
// does not read them yet (the key may not), so every month is partial and the
// page says so. Copying those lists is not enough to lift it: read them here first.

import type { Sql } from 'postgres';
import type { Entry, ExplainedMonth } from '../portal/ledger';
import { samePlace, type Place } from '../portal/address';
import { LAST_PROPERTYWARE_MONTH } from '../portal/switchover';

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const bad = (status: unknown) => /void|revers|nsf|return|bounce/i.test(String(status ?? ''));
const bounced = (comments: unknown) => /\bnsf\b|\breturned\b.*\b(payment|insufficient|r\d\d)\b|\bbounced\b/i.test(String(comments ?? ''));

/** A Rentvine home: `importKey` is its Propertyware building number, `multi` a building with several units. */
export interface PwHome extends Place { importKey?: string | null; multi?: boolean }
export interface PwMonths { months: ExplainedMonth[]; matched: number }

interface Building { id: string; number: string | null; pid: string | null; place: Place }

/** The home's own buildings. By address only when the buildings that fit are all one owner's. */
function buildingsOf(home: PwHome, all: Building[], byNumber: Map<string, Building[]>): Building[] {
  const strong = home.importKey ? byNumber.get(home.importKey) : undefined;
  if (strong?.length) return strong;
  const fit = all.filter((b) => samePlace(home, b.place, home.multi));
  return new Set(fit.map((b) => b.pid)).size === 1 ? fit : [];
}

/**
 * Propertyware's lines for each month in `months` it was in use, for these homes.
 * `others`: the homes of every other Rentvine portfolio.
 */
export async function propertywareMonths(sql: Sql, homes: PwHome[], months: string[], others: PwHome[] = []): Promise<PwMonths> {
  const want = months.filter((m) => m <= LAST_PROPERTYWARE_MONTH).sort();
  const none: PwMonths = { months: [], matched: 0 };
  if (!want.length || !homes.length) return none;

  const all: Building[] = (await sql<{ id: string; number: string | null; street: string | null; more: string | null; city: string | null; zip: string | null; pid: string | null }[]>`
    SELECT id, body->>'idNumber' AS number, body->'address'->>'address' AS street, body->'address'->>'addressCont' AS more,
           body->'address'->>'city' AS city, body->'address'->>'postalCode' AS zip, body->>'portfolioID' AS pid
    FROM pw_record WHERE kind = 'building'`)
    .map((b) => ({ id: b.id, number: b.number, pid: b.pid, place: { address: [b.street, b.more].filter(Boolean).join(' '), city: b.city, zip: b.zip } }));
  const byNumber = new Map<string, Building[]>();
  for (const b of all) if (b.number) byNumber.set(b.number, [...(byNumber.get(b.number) ?? []), b]);

  const homeOfBuilding = new Map<string, string>();
  const buildings = new Map<string, Building>();
  for (const h of homes) for (const b of buildingsOf(h, all, byNumber)) { homeOfBuilding.set(b.id, h.address); buildings.set(b.id, b); }
  if (!buildings.size) return none;

  const mine = [...new Set([...buildings.values()].map((b) => b.pid).filter((p): p is string => !!p))];
  const theirs = new Set(others.flatMap((h) => buildingsOf(h, all, byNumber)).filter((b) => !buildings.has(b.id)).map((b) => b.pid));
  const portfolios = mine.filter((p) => !theirs.has(p));

  const leases = await sql<{ id: string; building: string }[]>`
    SELECT id, body->>'buildingID' AS building FROM pw_record WHERE kind = 'lease' AND body->>'buildingID' = ANY(${[...buildings.keys()]})`;
  const buildingOfLease = new Map(leases.map((l) => [l.id, l.building]));
  const from = `${want[0]}-01`;
  const to = `${LAST_PROPERTYWARE_MONTH}-31`;

  const payments = leases.length ? await sql<{ id: string; body: Record<string, unknown> }[]>`
    SELECT id, body FROM pw_record WHERE kind = 'lease_payment' AND body->>'leaseID' = ANY(${leases.map((l) => l.id)})
      AND body->>'date' >= ${from} AND left(body->>'date', 10) <= ${to}` : [];
  const owner = portfolios.length ? await sql<{ kind: string; id: string; body: Record<string, unknown> }[]>`
    SELECT kind, id, body FROM pw_record WHERE kind IN ('owner_draw', 'owner_contribution') AND body->>'portfolioID' = ANY(${portfolios})
      AND body->>'date' >= ${from} AND left(body->>'date', 10) <= ${to}` : [];

  const byMonth = new Map<string, Entry[]>(want.map((m) => [m, []]));
  const add = (e: Entry) => byMonth.get(e.date.slice(0, 7))?.push(e);
  for (const p of payments) {
    const d = day(p.body.date);
    const amount = -cents(p.body.amount); // money in is negative there
    if (!d || amount === 0 || bad(p.body.status) || bounced(p.body.comments)) continue;
    const building = buildings.get(buildingOfLease.get(String(p.body.leaseID)) ?? '');
    // Rent from before the home changed hands belongs to its earlier owner.
    if (!building || (p.body.portfolioID != null && String(p.body.portfolioID) !== building.pid)) continue;
    // Never the payment's comments: they can carry the tenant's name.
    add({ date: d, kind: 'rent', sign: amount > 0 ? 1 : -1, amountCents: Math.abs(amount), home: homeOfBuilding.get(building.id) ?? null, label: amount > 0 ? 'Rent' : 'Rent returned', source: 'Propertyware', ref: `PW-${p.id}` });
  }
  for (const o of owner) {
    const d = day(o.body.date);
    const raw = cents(o.body.amount);
    if (!d || raw === 0 || bad(o.body.status)) continue;
    const base = { date: d, amountCents: Math.abs(raw), home: null, source: 'Propertyware' as const, ref: `PW-${o.id}` };
    if (o.kind === 'owner_draw') add({ ...base, kind: 'paid', sign: raw > 0 ? -1 : 1, label: raw > 0 ? 'Paid to you' : 'Payment to you reversed' });
    else add({ ...base, kind: 'owner in', sign: raw < 0 ? 1 : -1, label: raw < 0 ? 'Money you added' : 'Money returned to you' });
  }

  return {
    months: want.map((m) => ({ month: m, entries: byMonth.get(m)!.sort((a, b) => a.date.localeCompare(b.date)), partial: true })),
    matched: new Set(homeOfBuilding.values()).size,
  };
}
