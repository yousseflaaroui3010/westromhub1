import type { Home } from '../data';
import { DEMO_STORY, FLOORS, type FloorKey, type HomeStory, type Milestone } from '../story';
import { fmtDate, money } from '../ui';

/*
 * Every home's house of floors, from what we know about it: the lease, the
 * last six months of rent, the listing. Only facts are written; a step we
 * cannot date says "to come". The demo's turnover home keeps its full story.
 */

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(Date.parse(`${d}T12:00:00Z`) + n * DAY);

export const TYPICAL_TURNOVER_DAYS = 33;

/** Where the home is today, from its unit statuses. */
export function floorOf(h: Home): FloorKey {
  const u = h.units.find((x) => x.status !== 'occupied') ?? h.units[0];
  if (!u) return 'lived';
  if (u.status === 'renewal') return 'renewal';
  if (u.status === 'make-ready') return 'ready';
  if (u.status === 'vacant') return u.listing ? 'market' : 'ready';
  return 'lived';
}

export const floorName = (k: FloorKey) => FLOORS.find((f) => f.key === k)!.name;

export function storyFor(h: Home, today: Date, real = false): HomeStory {
  if (!real && h.address === DEMO_STORY.address) return DEMO_STORY;
  const now = iso(today.getTime());
  const current = floorOf(h);
  const u = h.units.find((x) => x.status !== 'occupied') ?? h.units[0];
  const lease = u?.lease ?? h.units.find((x) => x.lease)?.lease ?? null;
  const onTime = u ? u.payments.filter((p) => p === 'paid').length : 0;
  const counted = u ? u.payments.filter((p) => p !== 'none').length : 0;
  const ms: Milestone[] = [];
  const order = FLOORS.findIndex((f) => f.key === current);
  const past = (k: FloorKey) => FLOORS.findIndex((f) => f.key === k) < order;

  if (lease) {
    ms.push({ floor: 'lived', state: current === 'lived' ? 'now' : 'done', title: 'Lease started', date: lease.start,
      note: lease.monthToMonth ? 'Now month to month.' : `Runs until ${fmtDate(lease.end, { month: 'long', day: 'numeric', year: 'numeric' })}.` });
    if (counted) ms.push({ floor: 'lived', state: current === 'lived' ? 'now' : 'done', title: `Rent on time ${onTime} of the last ${counted} months` });
  } else {
    ms.push({ floor: 'lived', state: 'done', title: 'Last lease ended' });
  }

  if (current === 'renewal' && lease) {
    ms.push({ floor: 'renewal', state: 'now', title: 'Renewal under way', note: 'You will see the outcome here.' });
    ms.push({ floor: 'renewal', state: 'next', title: 'Lease ends', date: lease.end });
  } else if (current === 'lived' && lease && !lease.monthToMonth) {
    ms.push({ floor: 'renewal', state: 'next', title: 'Renewal talks start', date: addDays(lease.end, -75) });
  } else if (past('renewal')) {
    ms.push({ floor: 'renewal', state: 'done', title: 'Not renewed' });
  }

  if (past('moveout')) ms.push({ floor: 'moveout', state: 'done', title: 'Tenant moved out', note: 'The move-out walk and deposit letter are in Papers.' });

  if (current === 'ready') {
    ms.push({ floor: 'ready', state: 'now', title: 'Work under way', note: 'Paint, repairs and cleaning before photos.' });
    ms.push({ floor: 'ready', state: 'next', title: 'Walk after the work' });
  } else if (past('ready')) {
    ms.push({ floor: 'ready', state: 'done', title: 'Ready to show' });
  }

  if (current === 'market' && u?.listing) {
    const l = u.listing;
    const listed = addDays(now, -l.daysOnMarket);
    ms.push({ floor: 'market', state: 'done', title: `Listed at ${money(l.askingCents)}`, date: listed });
    ms.push({ floor: 'market', state: 'now', title: `${l.showings} ${l.showings === 1 ? 'showing' : 'showings'}, ${l.applications} ${l.applications === 1 ? 'application' : 'applications'}`, note: l.feedback ? `What visitors said: “${l.feedback}”` : undefined });
    ms.push({ floor: 'movein', state: 'next', title: 'Lease signed and funds in' });
    ms.push({ floor: 'movein', state: 'next', title: 'Move-in and keys' });
  } else if (current === 'ready') {
    ms.push({ floor: 'market', state: 'next', title: 'Price set with you, then listed' });
    ms.push({ floor: 'movein', state: 'next', title: 'Move-in and keys' });
  }

  const badges = [
    counted && onTime === counted ? `${counted} of ${counted} months paid on time` : '',
    lease?.monthToMonth ? 'Month to month' : '',
    h.yearBuilt ? `Built ${h.yearBuilt}` : '',
  ].filter(Boolean);

  const yourMove: Record<FloorKey, string> = {
    lived: 'nothing. Rent comes in and we handle repairs; anything over your limit, we call you first.',
    renewal: 'nothing. We will tell you the outcome here.',
    moveout: 'nothing. We will send you the move-out walk and the deposit letter.',
    ready: 'nothing right now. We will call or email you when the home is ready to price.',
    market: 'nothing. We screen applications and call you before we sign.',
    movein: 'nothing. You will see the signed lease in Papers.',
  };

  return {
    address: h.address,
    current,
    typicalTurnoverDays: TYPICAL_TURNOVER_DAYS,
    monthlyRentCents: u?.rentCents ?? 0,
    badges,
    milestones: ms,
    yourMove: yourMove[current],
  };
}
