import type { Home, MeldItem, Unit } from '../data';
import { DEMO_STORY, FLOORS, type FloorKey, type HomeStory, type Milestone } from '../story';
import { fmtDate, listingCounts, money } from '../ui';

/*
 * Every home's house of floors, from what we know about it. On a real home the
 * facts are Rentvine's (lease dates, the notice, the move-out, the next lease,
 * the listing), PropertyMeld's (the work after the move-out) and the files on
 * the lease and the home (the walk report, photos, the deposit letter,
 * invoices). Only facts are written: a floor we know nothing about stays empty,
 * and so does what has not happened. Never guessed, because the records do not
 * say: whether a tenant renews, why or how a tenancy ended, how long turnovers
 * usually take, whether a lease is signed, what the next step will be. The
 * demo's turnover home keeps its full sample story.
 */

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(Date.parse(`${d}T12:00:00Z`) + n * DAY);
const long = (d: string) => fmtDate(d, { month: 'long', day: 'numeric', year: 'numeric' });

/** Texas: the deposit accounting is due 30 days after the tenant surrenders the home. */
const DEPOSIT_DAYS = 30;
const DEPOSIT_NOTE = 'Due 30 days after the move-out.';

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

/** `melds`: the home's work requests; left out when we cannot read them (then nothing is said about them). */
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
  const moveOut = t?.previous?.moveOut ?? null;
  // A lease closed in Rentvine without a move-out date: closed, which is not the day they left.
  const closed = !moveOut ? t?.previous?.closed ?? null : null;
  const ended = !!(t?.previous || moveOut);
  if (lease && current !== 'ready' && current !== 'market' && current !== 'movein') {
    ms.push({ floor: 'lived', state: state('lived'), title: 'Lease started', date: lease.start ?? undefined,
      note: lease.monthToMonth ? 'Now month to month.' : lease.end ? `End date ${long(lease.end)}.` : undefined });
  } else if (t?.previous?.start || moveOut) {
    ms.push({ floor: 'lived', state: 'done', title: 'Last tenancy', date: t?.previous?.start ?? undefined, note: moveOut ? `Until ${long(moveOut)}.` : undefined });
  }
  const counted = u ? u.payments.filter((p) => p !== 'none').length : 0;
  const onTime = u ? u.payments.filter((p) => p === 'paid').length : 0;
  if (counted && current === 'lived') ms.push({ floor: 'lived', state: 'now', title: `Rent on time ${onTime} of the last ${counted} months` });

  // Renewal: the lease's end date and, later, the outcome (owner decision, 2026-12-01).
  // A home is here because that date is near: not proof that a renewal was offered.
  // A tenant who left may have left early, so nothing here says "not renewed".
  if (current === 'renewal' && lease) {
    ms.push({ floor: 'renewal', state: 'now', title: lease.end && lease.end < now ? 'The lease is past its end date' : 'The lease ends soon', date: lease.end ?? undefined, note: 'You will see the outcome here.' });
  } else if (current === 'lived' && lease?.end && !lease.monthToMonth) {
    ms.push({ floor: 'renewal', state: 'next', title: 'Lease end date', date: lease.end });
  } else if (past('renewal')) {
    const end = lease ? (lease.monthToMonth ? null : lease.end) : t?.previous?.end;
    if (end) ms.push({ floor: 'renewal', state: end > now ? 'next' : 'done', title: 'Lease end date', date: end });
  }

  // Moving out: the notice, the move-out day, the walk, the deposit letter.
  if (current === 'moveout' || (past('moveout') && (ended || t?.notice))) {
    if (t?.notice) ms.push({ floor: 'moveout', state: 'done', title: 'Notice received', date: t.notice, proof: proof('notice', 'Notice to vacate', 'Notices') });
    const out = moveOut ?? t?.expectedMoveOut ?? null;
    if (current === 'moveout') {
      ms.push({ floor: 'moveout', state: 'now', title: out ? `Move-out expected ${long(out)}` : 'No move-out date on record yet' });
      if (out && lease?.depositCents) ms.push({ floor: 'moveout', state: 'next', title: 'Deposit letter to the tenant', date: addDays(out, DEPOSIT_DAYS), note: DEPOSIT_NOTE });
    } else {
      if (moveOut) ms.push({ floor: 'moveout', state: 'done', title: 'Moved out', date: moveOut });
      else if (closed) ms.push({ floor: 'moveout', state: 'done', title: 'Lease closed', date: closed, note: 'No move-out date on record.' });
      const walk = proof('walk', 'Walk report', 'Walk reports');
      if (walk) ms.push({ floor: 'moveout', state: 'done', title: 'Walk report on file', date: fileOf('walk')[0]?.date ?? undefined, proof: walk });
      const deposit = proof('deposit', 'Deposit letter', 'Deposit letters');
      if (deposit) ms.push({ floor: 'moveout', state: 'done', title: 'Deposit letter on file', date: fileOf('deposit')[0]?.date ?? undefined, proof: deposit });
      else if (moveOut && addDays(moveOut, DEPOSIT_DAYS) >= now) ms.push({ floor: 'moveout', state: 'next', title: 'Deposit letter to the tenant', date: addDays(moveOut, DEPOSIT_DAYS), note: `If there was a deposit. ${DEPOSIT_NOTE}` });
    }
  }

  // Getting it ready: the work requested after the move-out (PropertyMeld), with photos and invoices.
  if (current === 'ready' || past('ready')) {
    const since = moveOut ?? closed ?? t?.notice ?? null;
    // A request names the address, not the unit: with several units it may be another tenant's.
    const asked = h.units.length === 1 ? facts.melds : undefined;
    const work = since ? (asked ?? []).filter((m) => m.home === h.address && (m.opened ?? '') >= addDays(since, -7)) : [];
    for (const m of [...work].sort((a, b) => (a.opened ?? '').localeCompare(b.opened ?? ''))) {
      ms.push({ floor: 'ready', state: m.open ? 'now' : 'done', title: m.title, date: (m.closed ?? m.opened) ?? undefined,
        note: m.open ? `Requested ${fmtDate(m.opened ?? now, { month: 'short', day: 'numeric' })}${m.ref ? ` · request ${m.ref}` : ''}` : m.ref ? `Request ${m.ref}` : undefined });
    }
    if (h.bids?.length) ms.push({ floor: 'ready', state: 'done', title: h.bids.length === 1 ? '1 bid received' : `${h.bids.length} bids received`, date: h.bids.at(-1)!.on,
      more: 'See the prices', details: h.bids.map((b) => ({ label: b.work, value: `${money(b.cents, { cents: b.cents % 100 !== 0 })} · ${b.vendor}` })) });
    const photos = proof('photo', 'Photo', 'Photos');
    const invoices = proof('invoice', 'Invoice or bid', 'Invoices and bids');
    if (invoices) ms.push({ floor: 'ready', state: 'done', title: 'Bids and invoices', date: fileOf('invoice')[0]?.date ?? undefined, proof: invoices });
    if (photos) ms.push({ floor: 'ready', state: 'done', title: 'Photos of the home', date: fileOf('photo')[0]?.date ?? undefined, proof: photos });
    if (current === 'ready') {
      if (!work.some((m) => m.open)) ms.push({ floor: 'ready', state: 'now', title: ended ? 'Between tenants' : 'No tenant right now', note: !asked || !since ? undefined : work.length ? 'No work request is open right now.' : 'No work request on record yet.' });
    }
  }

  // On the market: the listing.
  const listing = u?.listing;
  // A listing from before the last tenant moved in is how that tenant was found, not this turnover's.
  const thisTime = !!t?.listing && (t.listing.advertised ?? t.listing.available ?? '') > (t.previous?.start ?? '');
  // Rentvine's listing, unless RentEngine's is another one: an old listing's dates are not this one's.
  const listed = thisTime && (t!.listing!.active || !listing) ? t!.listing! : null;
  if (current === 'market' || (past('market') && thisTime)) {
    const advertised = listed?.advertised ?? (listing && listing.daysOnMarket !== null ? addDays(now, -listing.daysOnMarket) : null);
    // The first price, then the change: two facts with their own days.
    const first = listing?.firstCents || listing?.askingCents;
    ms.push({ floor: 'market', state: 'done', title: first ? `Listed at ${money(first)}` : 'Listed', date: advertised ?? undefined,
      // The unit's rent in Rentvine, which is not always the advertised price.
      note: !listing && u?.rentCents ? `Rent on file: ${money(u.rentCents)} a month.` : undefined });
    if (listing?.firstCents) ms.push({ floor: 'market', state: 'done', title: `Price changed to ${money(listing.askingCents)}`, date: listing.priceChanged ?? undefined });
    if (listed?.available) ms.push({ floor: 'market', state: listed.available <= now ? 'done' : 'next', title: 'Available to move in', date: listed.available });
    if (current === 'market') {
      ms.push({ floor: 'market', state: 'now', title: listing ? listingCounts(listing) : 'On the market now',
        note: listing?.recent ? `In the last 30 days.${listing.upcoming ? ` ${listing.upcoming} more ${listing.upcoming === 1 ? 'showing is' : 'showings are'} booked.` : ''}` : listing?.feedback ? `What visitors said: “${listing.feedback}”` : undefined });
      const [last, ...earlier] = u?.said ?? [];
      if (last) ms.push({ floor: 'market', state: 'done', title: 'What visitors said', date: last.on ?? undefined, note: `“${last.text}”`, more: 'More comments',
        details: earlier.length ? earlier.map((x) => ({ label: x.on ? fmtDate(x.on, { month: 'short', day: 'numeric' }) : 'Earlier', value: `“${x.text}”` })) : undefined });
    }
  }

  // Moving in: the next lease. Rentvine says it is pending, not whether it is signed.
  const next = t?.next;
  if (current === 'movein' && next) {
    ms.push({ floor: 'movein', state: 'done', title: 'New lease on file', note: next.start ? `Starts ${long(next.start)}.` : undefined });
    ms.push({ floor: 'movein', state: 'now', title: next.moveIn ? 'Move-in date' : next.start ? 'The lease starts' : 'No move-in date on record yet', date: next.moveIn ?? next.start ?? undefined });
  }

  // Our own steps and the inspections (the staff platform). Counts and days only: how many tasks are still to come is
  // not known, and a part we closed is not always a part that went as planned.
  const mine = h.progress?.find((p) => p.label === (u?.label ?? null)) ?? (h.units.length === 1 ? h.progress?.[0] : undefined);
  for (const s of mine?.steps ?? []) {
    // Work begun for a floor the home has not reached yet: that floor is still to come, and says nothing.
    if (order(s.floor) > at) continue;
    const now = s.floor === current && !s.closed;
    if (!s.tasks && !(now && s.number)) continue;
    // On a floor the home has left, only what was done: "stage 3 of 7" there would say it is still at it.
    ms.push({ floor: s.floor, state: now ? 'now' : 'done', title: s.tasks ? `${s.tasks} ${s.tasks === 1 ? 'task' : 'tasks'} done${now ? ' so far' : ''}` : 'Our work has started',
      date: s.lastDone ?? s.opened ?? undefined, note: now && s.number && s.of ? `Stage ${s.number} of ${s.of}.` : undefined });
  }
  const turning = at >= order('moveout');
  for (const i of [...(mine?.inspections ?? [])].reverse()) {
    if (i.kind === 'MOVE_OUT') { if (turning && !fileOf('walk').length) ms.push({ floor: 'moveout', state: 'done', title: 'Move-out inspection done', date: i.on }); }
    else if (!turning) ms.push({ floor: 'lived', state: 'done', title: i.kind === 'MOVE_IN' ? 'Move-in inspection done' : 'We inspected the home', date: i.on });
  }

  // The home stands empty: the days we checked it, on the floor it is on.
  const [checked, ...before] = h.visits ?? [];
  if (checked && !lease) {
    const days = before.slice(0, 4).map((d) => fmtDate(d, { month: 'short', day: 'numeric' }));
    ms.push({ floor: current, state: 'done', title: 'We checked the empty home', date: checked, note: days.length ? `Also on ${days.length === 1 ? days[0] : `${days.slice(0, -1).join(', ')} and ${days.at(-1)}`}${before.length > 4 ? ', and before' : ''}.` : undefined });
  }

  const turnoverStarted = ['ready', 'market', 'movein'].includes(current) ? moveOut ?? undefined : undefined;
  const badges = [
    counted && onTime === counted ? `${counted} of ${counted} months paid on time` : '',
    lease?.monthToMonth ? 'Month to month' : '',
    files.length ? `${files.length} ${files.length === 1 ? 'document' : 'documents'} on file` : '',
    h.yearBuilt ? `Built ${h.yearBuilt}` : '',
  ].filter(Boolean);

  const yourMove: Record<FloorKey, string> = {
    lived: 'nothing here. When something changes, this page shows it.',
    renewal: 'nothing here. The outcome shows on this page.',
    moveout: 'nothing here. The walk report and the deposit letter show once they are on file.',
    ready: 'nothing here. Work requests, bids and photos show once they are on file.',
    market: 'nothing here. The next lease shows once it is on file.',
    movein: 'nothing here. The home goes back to "Lived in" when the lease starts.',
  };

  return {
    address: h.address,
    current,
    turnoverStarted,
    monthlyRentCents: u?.rentCents ?? 0,
    backToEarning: next?.moveIn ?? next?.start ?? undefined,
    badges,
    milestones: ms,
    yourMove: yourMove[current],
  };
}
