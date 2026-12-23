// What our own homes nearby rent for: for a lead's page, and for an owner's empty home.

import { texasDay } from './meld';
import type { LeaseRow, Lists } from './rentvine';

/** A home of ours nearby: its street (never the number), size and what it rents for. */
export interface NearRent { street: string; rentCents: number; sqft: number | null; beds: number | null; /** Whose it is (portfolio id). Staff's side only. */ of?: string }
export interface PublicRent { rentCents: number; sqft: number | null; beds: number | null }

const streetName = (address: string) => address.split(',')[0].replace(/^\d+\S*\s+/, '').replace(/\s*(?:#|\b(?:apt|unit|ste)\b).*$/i, '').trim();

/**
 * Over, though Rentvine still calls it active (it does for weeks: the deposit, the last bills): its move-out date has
 * passed. A date from before these tenants moved in is an earlier tenancy's (a renewal moves the start, not the move-in).
 */
export const isOver = (l: LeaseRow, today: string): boolean => !!l.moveOut && l.moveOut < today && l.moveOut > (l.moveIn && l.moveIn < (l.start ?? '') ? l.moveIn : l.start ?? '');

/** Renewed, and all we have is the rate the home was once listed at: not what it rents for today. */
const oldRate = (l: LeaseRow): boolean => !!l.listRate && !!l.moveIn && !!l.start && Date.parse(l.start) - Date.parse(l.moveIn) > 60 * 86_400_000;

/**
 * Each unit's lease in force: of several active ones (a renewal signed early), the last that has begun, or else the
 * first to begin. Never whichever the list happens to end with.
 */
export function currentLeases(leases: LeaseRow[], today = texasDay(Date.now())): Map<string, LeaseRow> {
  const out = new Map<string, LeaseRow>();
  for (const l of leases) {
    if ((l.primary ?? 2) !== 2 || isOver(l, today)) continue;
    const had = out.get(l.unitId);
    const [a, b] = [had?.start ?? '', l.start ?? ''], begun = (d: string) => d <= today;
    if (!had || (begun(b) ? !begun(a) || b >= a : !begun(a) && b < a)) out.set(l.unitId, l);
  }
  return out;
}

/**
 * What may leave for someone outside Westrom: nothing unless the homes are at least three different clients', and sizes
 * to the nearest 100, because the county publishes exact ones by address.
 */
export function shownNear(near: NearRent[]): PublicRent[] {
  if (new Set(near.map((n) => n.of ?? n.street)).size < 3) return [];
  return near.map((n) => ({ rentCents: n.rentCents, sqft: n.sqft === null ? null : Math.round(n.sqft / 100) * 100, beds: n.beds }));
}

/** Our own homes nearby and what they rent for today: same ZIP, about the same size. Their real rents; no guess about how fast they rented. */
export function rentsNear(lists: Lists | null, q: { zip: string; sqft: number | null; beds: number | null; /** The owner looking: their own homes are not their neighbours. */ not?: string }): NearRent[] {
  if (!lists) return [];
  const homes = new Map(lists.properties.filter((p) => p.zip === q.zip && (!q.not || p.portfolioId !== q.not)).map((p) => [p.id, p]));
  const lease = currentLeases(lists.leases);
  const all = lists.units.flatMap((u) => {
    const p = homes.get(u.propertyId), l = lease.get(u.id), rent = l?.rentCents;
    if (!p || !l || oldRate(l) || !rent || rent < 30_000 || rent > 2_000_000) return [];
    if (q.sqft && u.sqft && Math.abs(u.sqft - q.sqft) > q.sqft * 0.25) return [];
    if (q.sqft && !u.sqft) return [];
    if (q.beds && u.beds && Math.abs(u.beds - q.beds) > 1) return [];
    return [{ street: streetName(p.address), rentCents: rent, sqft: u.sqft, beds: u.beds, of: p.portfolioId }];
  });
  const off = (n: NearRent) => (q.sqft && n.sqft ? Math.abs(n.sqft - q.sqft) : 0);
  return all.sort((a, b) => off(a) - off(b) || a.rentCents - b.rentCents).slice(0, 10);
}
