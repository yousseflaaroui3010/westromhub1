import type { Home, MeldItem, Unit } from '../data';
import { DEMO_STORY, FLOORS, type FloorKey, type HomeStory, type Milestone } from '../story';
import { fmtDate, money } from '../ui';

/*
 * Every home's house of floors, from what we know about it. On a real home the
 * facts are Rentvine's (lease dates, the notice, the move-out, the next lease,
 * the listing), PropertyMeld's (the work after the move-out) and the files on
 * the lease and the home (the walk report, photos, the deposit letter,
 * invoices). Only facts are written: a step we cannot date says "to come", and
 * nothing is invented. The demo's turnover home keeps its full sample story.
 */

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(Date.parse(`${d}T12:00:00Z`) + n * DAY);
const long = (d: string) => fmtDate(d, { month: 'long', day: 'numeric', year: 'numeric' });

export const TYPICAL_TURNOVER_DAYS = 33;
/** Texas: the deposit accounting is due 30 days after the tenant surrenders the home. */
const DEPOSIT_DAYS = 30;

const order = (k: FloorKey) => FLOORS.findIndex((f) => f.key === k);

function unitFloor(u: Unit, today: string): FloorKey {
  const t = u.turn;
  if (u.lease) {
    const leaving = t?.notice || (t?.expectedMoveOut && t.expectedMoveOut >= today);
    if (leaving) return 'moveout';
    return u.status === 'renewal' ? 'renewal' : 'lived';
  }
  if (t?.next) return 'movein';
  if (u.listing || t?.listing?.active) return 'market';
  if (u.status === 'vacant' || u.status === 'make-ready') return 'ready';
  return u.status === 'renewal' ? 'renewal' : 'lived';
}

/** The unit that tells the home's story: the one furthest into a turnover. */
function storyUnit(h: Home, today: string): { unit: Unit | undefined; floor: FloorKey } {
  let best: { unit: Unit | undefined; floor: FloorKey } = { unit: h.units[0], floor: 'lived' };
  for (const u of h.units) {
    const f = unitFloor(u, today);
    if (order(f) > order(best.floor) || (best.floor === 'lived' && f !== 'lived')) best = { unit: u, floor: f };
  }
  return best;
}

/** Where the home is today. */
export function floorOf(h: Home, today = new Date()): FloorKey {
  return storyUnit(h, iso(today.getTime())).floor;
}

export const floorName = (k: FloorKey) => FLOORS.find((f) => f.key === k)!.name;

export interface StoryFacts { melds?: MeldItem[] }

export function storyFor(h: Home, today: Date, real = false, facts: StoryFacts = {}): HomeStory {
  if (!real && h.address === DEMO_STORY.address) return DEMO_STORY;
  const now = iso(today.getTime());
  const { unit: u, floor: current } = storyUnit(h, now);
  const t = u?.turn;
  const lease = u?.lease ?? null;
  const at = order(current);
  const past = (k: FloorKey) => order(k) < at;
  const state = (k: FloorKey): Milestone['state'] => (past(k) ? 'done' : k === current ? 'now' : 'next');
  const files = h.files ?? [];
  const fileOf = (kind: string) => files.filter((f) => f.kind === kind);
  const proof = (kind: string, one: string, many: string) => {
    const fs = fileOf(kind);
    return fs.length ? { label: fs.length === 1 ? one : `${many} (${fs.length})`, href: fs[0].href } : undefined;
  };
  const ms: Milestone[] = [];

  // Lived in: the tenancy that is running, or the one that just ended.
  const moveOut = t?.previous?.moveOut ?? (current === 'moveout' ? null : t?.expectedMoveOut && t.expectedMoveOut < now ? t.expectedMoveOut : null);
  if (lease && current !== 'ready' && current !== 'market' && current !== 'movein') {
    ms.push({ floor: 'lived', state: state('lived'), title: 'Lease started', date: lease.start ?? undefined,
      note: lease.monthToMonth ? 'Now month to month.' : lease.end ? `Runs until ${long(lease.end)}.` : undefined });
  } else if (t?.previous?.start || moveOut) {
    ms.push({ floor: 'lived', state: 'done', title: 'Last tenancy', date: t?.previous?.start ?? undefined, note: moveOut ? `Until ${long(moveOut)}.` : undefined });
  } else {
    ms.push({ floor: 'lived', state: 'done', title: 'Last tenancy ended' });
  }
  const counted = u ? u.payments.filter((p) => p !== 'none').length : 0;
  const onTime = u ? u.payments.filter((p) => p === 'paid').length : 0;
  if (counted && current === 'lived') ms.push({ floor: 'lived', state: 'now', title: `Rent on time ${onTime} of the last ${counted} months` });

  // Renewal: the outcome only (owner decision, 2026-12-01).
  if (current === 'renewal' && lease) {
    ms.push({ floor: 'renewal', state: 'now', title: 'Renewal under way', note: 'You will see the outcome here.' });
    if (lease.end) ms.push({ floor: 'renewal', state: 'next', title: 'Lease ends', date: lease.end });
  } else if (current === 'lived' && lease?.end && !lease.monthToMonth) {
    ms.push({ floor: 'renewal', state: 'next', title: 'Renewal talks start', date: addDays(lease.end, -75) });
  } else if (past('renewal')) {
    ms.push({ floor: 'renewal', state: 'done', title: 'Not renewing', date: t?.notice ?? undefined, note: 'The tenant chose to move out.' });
  }

  // Moving out: the notice, the move-out day, the walk, the deposit letter.
  if (current === 'moveout' || past('moveout')) {
    if (t?.notice) ms.push({ floor: 'moveout', state: 'done', title: 'Notice received', date: t.notice, proof: proof('notice', 'Notice to vacate', 'Notices') });
    const out = moveOut ?? t?.expectedMoveOut ?? null;
    if (current === 'moveout') {
      ms.push({ floor: 'moveout', state: 'now', title: out ? `Moving out ${fmtDate(out, { month: 'long', day: 'numeric' })}` : 'Move-out date being set' });
      ms.push({ floor: 'moveout', state: 'next', title: 'Move-out walk', date: out ?? undefined, note: 'Keys back, every room photographed.' });
      if (out) ms.push({ floor: 'moveout', state: 'next', title: 'Deposit letter to the tenant', date: addDays(out, DEPOSIT_DAYS) });
    } else {
      ms.push({ floor: 'moveout', state: 'done', title: 'Moved out', date: out ?? undefined });
      const walk = proof('walk', 'Walk report', 'Walk reports');
      if (walk || out) ms.push({ floor: 'moveout', state: walk ? 'done' : 'next', title: 'Move-out walk', date: fileOf('walk')[0]?.date ?? out ?? undefined, proof: walk });
      const deposit = proof('deposit', 'Deposit letter', 'Deposit letters');
      if (deposit) ms.push({ floor: 'moveout', state: 'done', title: 'Deposit letter mailed to the tenant', date: fileOf('deposit')[0]?.date ?? undefined, proof: deposit });
      else if (out && addDays(out, DEPOSIT_DAYS) >= now) ms.push({ floor: 'moveout', state: 'next', title: 'Deposit letter to the tenant', date: addDays(out, DEPOSIT_DAYS) });
    }
  }

  // Getting it ready: the work requested after the move-out (PropertyMeld), with photos and invoices.
  if (current === 'ready' || past('ready')) {
    const since = moveOut ?? t?.notice ?? null;
    const work = since ? (facts.melds ?? []).filter((m) => m.home === h.address && (m.opened ?? '') >= addDays(since, -7)) : [];
    for (const m of [...work].sort((a, b) => (a.opened ?? '').localeCompare(b.opened ?? ''))) {
      ms.push({ floor: 'ready', state: m.open ? 'now' : 'done', title: m.title, date: (m.closed ?? m.opened) ?? undefined,
        note: m.open ? `Requested ${fmtDate(m.opened ?? now, { month: 'short', day: 'numeric' })}${m.ref ? ` · request ${m.ref}` : ''}` : m.ref ? `Request ${m.ref}` : undefined });
    }
    const photos = proof('photo', 'Photo', 'Photos');
    const invoices = proof('invoice', 'Invoice or bid', 'Invoices and bids');
    if (invoices) ms.push({ floor: 'ready', state: 'done', title: 'Bids and invoices', date: fileOf('invoice')[0]?.date ?? undefined, proof: invoices });
    if (photos) ms.push({ floor: 'ready', state: 'done', title: 'Photos of the home', date: fileOf('photo')[0]?.date ?? undefined, proof: photos });
    if (current === 'ready') {
      if (!work.some((m) => m.open)) ms.push({ floor: 'ready', state: 'now', title: 'Work under way', note: 'Paint, repairs and cleaning before photos.' });
      ms.push({ floor: 'ready', state: 'next', title: 'Walk after the work', note: 'Anything missed goes back to the vendor.' });
    } else {
      ms.push({ floor: 'ready', state: 'done', title: 'Ready to show', date: t?.listing?.advertised ?? undefined });
    }
  }

  // On the market: the listing.
  const listing = u?.listing;
  if (current === 'market' || past('market')) {
    const advertised = t?.listing?.advertised ?? (listing ? addDays(now, -listing.daysOnMarket) : null);
    ms.push({ floor: 'market', state: 'done', title: listing ? `Listed at ${money(listing.askingCents)}` : u?.rentCents ? `Listed at ${money(u.rentCents)}` : 'Listed', date: advertised ?? undefined });
    if (t?.listing?.available) ms.push({ floor: 'market', state: t.listing.available <= now ? 'done' : 'next', title: 'Available to move in', date: t.listing.available });
    if (current === 'market') {
      ms.push({ floor: 'market', state: 'now', title: listing ? `${listing.showings} ${listing.showings === 1 ? 'showing' : 'showings'}, ${listing.applications} ${listing.applications === 1 ? 'application' : 'applications'}` : 'Showings and applications',
        note: listing?.feedback ? `What visitors said: “${listing.feedback}”` : 'We screen every application and call you before we sign.' });
    } else {
      ms.push({ floor: 'market', state: 'done', title: 'Tenant approved' });
    }
  } else if (current === 'ready') {
    ms.push({ floor: 'market', state: 'next', title: 'Price set with you, then listed' });
  }

  // Moving in: the next lease.
  const next = t?.next;
  if (current === 'movein' && next) {
    ms.push({ floor: 'movein', state: 'done', title: 'Lease signed', date: next.start ?? undefined });
    const day = next.moveIn ?? next.start;
    ms.push({ floor: 'movein', state: day && day <= now ? 'done' : 'now', title: 'Move-in and keys', date: day ?? undefined });
  } else if (order('movein') > at && current !== 'lived' && current !== 'renewal') {
    ms.push({ floor: 'movein', state: 'next', title: 'Lease signed and funds in' });
    ms.push({ floor: 'movein', state: 'next', title: 'Move-in and keys' });
  }

  const turnoverStarted = ['ready', 'market', 'movein'].includes(current) ? moveOut ?? undefined : undefined;
  const badges = [
    counted && onTime === counted ? `${counted} of ${counted} months paid on time` : '',
    lease?.monthToMonth ? 'Month to month' : '',
    files.length ? `${files.length} ${files.length === 1 ? 'document' : 'documents'} on file` : '',
    h.yearBuilt ? `Built ${h.yearBuilt}` : '',
  ].filter(Boolean);

  const yourMove: Record<FloorKey, string> = {
    lived: 'nothing. Rent comes in and we handle repairs; anything over your limit, we call you first.',
    renewal: 'nothing. We will tell you the outcome here.',
    moveout: 'nothing. We will add the move-out walk and the deposit letter here.',
    ready: 'nothing right now. We will call or email you when the home is ready to price.',
    market: 'nothing. We screen applications and call you before we sign.',
    movein: 'nothing. You will see the signed lease in Papers.',
  };

  return {
    address: h.address,
    current,
    turnoverStarted,
    typicalTurnoverDays: TYPICAL_TURNOVER_DAYS,
    monthlyRentCents: u?.rentCents ?? 0,
    backToEarning: next?.moveIn ?? next?.start ?? undefined,
    badges,
    milestones: ms,
    yourMove: yourMove[current],
  };
}
