// Turns a stored snapshot into what ONE role may see. Runs on the server, so
// anything a role lacks never reaches that person's browser.
// The output matches the page's Portfolio type (src/portfolio/data.ts).

import { permissions, tenantLabel, type Role } from './access';
import { billLabel, lastPaid, monthFigures, totalFigures, type ExplainedMonth, type LedgerSummary } from './ledger';
import { texasDay } from './meld';
import { ownerSteps, told } from './platform';
import { emptySince, leftOn, NO_CHOICES, turnFrom, type VacantChoices } from './vacant';
import type { PortfolioData, PortfolioHome } from './rentvine';
import type { ShownPhoto } from './repairPhotos';

type Style = 'ranch' | 'twostory' | 'cottage' | 'modern' | 'duplex';

const hash = (s: string) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };

function styleOf(h: PortfolioHome): Style {
  const u = h.units[0];
  if (h.units.length > 1) return 'duplex';
  if ((u?.sqft ?? 0) >= 2300) return 'twostory';
  if (h.yearBuilt && h.yearBuilt < 1980) return 'cottage';
  if (h.yearBuilt && h.yearBuilt >= 2016) return 'modern';
  return 'ranch';
}

/** "Morgan Family Trust" -> "Morgan"; "13 Kegs LLC" -> "13 Kegs"; a Texas series LLC -> its parent. */
export function shortName(name: string): string {
  const parent = name.match(/\bseries of (.+)$/i)?.[1] ?? name;
  const cleaned = parent
    .replace(/[,.]/g, ' ')
    .replace(/\b(llc|inc|ltd|lp|llp|co|corp|company|trust|family|propert\w*|holdings|investments?|group|real estate|rentals?|revocable|living|the|and|&)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  const words = (cleaned || parent).split(' ').filter(Boolean);
  let out = words[0] ?? name;
  for (const w of words.slice(1)) { if ((out + ' ' + w).length > 14) break; out += ' ' + w; }
  return out.slice(0, 16);
}

// Files are shown only when their name says what they are, and never when it says
// they are private. An unknown name ("SS card.jpg", "scan0012.pdf") stays hidden:
// staff can rename it, but a page cannot take back what an owner downloaded.
const words = (name: string) => ` ${name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const PRIVATE = new RegExp([
  'applica', 'screening', 'credit (?:report|check|score)', 'background', 'criminal', 'evict', 'driver', 'licen[cs]e', 'passport', 'visa', 'birth',
  'social', ' ssn? ', 'ss card', ' ids? ', ' dl ', 'identification', 'green card', ' ead ', 'itin',
  'pay ?stub', 'pay ?slip', 'pay ?check', 'income', 'employ', 'salary', 'offer letter', 'reference', ' w ?[249] ', 'tax return', '1040',
  ' banks? ', 'void(?:ed)? check', ' checks? ', 'cashier', 'money order', 'routing', ' ach ', 'direct deposit', ' cards? ',
  'medical', 'doctor', 'disab', ' esa ', 'service animal', 'police', 'court (?:order|filing|notice)', 'attorney', 'military', ' pcs ',
].join('|'));
const isPrivate = (name: string) => PRIVATE.test(words(name).replace(/check ?(?:list|in|out)\b/g, 'walk'));
const IMAGE = /\.(jpe?g|png|heic|webp|gif)$/i;
const PROPERTY_PICTURE = /photo|picture| pics? |before|after|kitchen|bath|bed ?room|living|dining|garage|yard|exterior|interior|front|roof|fence|floor|carpet|paint|wall|ceiling|window|door|hvac|\bac\b|furnace|water heater|plumb|leak|damage|repair|appliance|fridge|refrigerator|stove|oven|dishwasher|washer|dryer|foundation|driveway|pool|deck|patio/;

/** A turnover file in an owner's words, never its file name (which can carry a tenant's name). Null: not for owners. */
export function turnFileLabel(name: string): { label: string; kind: string } | null {
  if (isPrivate(name)) return null;
  const n = words(name);
  // Only a file that says so is a move-out walk.
  if (/(move ?out|walk|inspection|zinspector|condition)/.test(n)) return { label: /move ?out/.test(n) ? 'Move-out walk report' : 'Inspection report', kind: 'walk' };
  if (/(deposit|disposition|itemi[sz])/.test(n)) return { label: 'Deposit letter', kind: 'deposit' };
  if (/(notice| ntv |vacate)/.test(n)) return { label: 'Notice to vacate', kind: 'notice' };
  if (/(invoice|receipt| bids? |estimate|quote|proposal)/.test(n)) return { label: 'Invoice or bid', kind: 'invoice' };
  if (IMAGE.test(name) && PROPERTY_PICTURE.test(n)) return { label: 'Photo', kind: 'photo' };
  if (/ lease /.test(n)) return { label: 'Lease', kind: 'lease' };
  return null;
}

/**
 * A file attached to a bill. It was filed as that bill's paper, so a PDF with a
 * plain name is its invoice; private names, and pictures that do not say what
 * they show, stay hidden.
 */
export function billFileLabel(name: string): { label: string; kind: string } | null {
  if (isPrivate(name)) return null;
  if (IMAGE.test(name)) return PROPERTY_PICTURE.test(words(name)) ? { label: 'Photo', kind: 'photo' } : /invoice|receipt/.test(words(name)) ? { label: 'Invoice', kind: 'invoice' } : null;
  return { label: 'Invoice', kind: 'invoice' };
}

/** What a file on the owner's own portfolio is, or null when its name does not say (it is then not shown). */
export function portfolioFileKind(name: string): string | null {
  if (isPrivate(name)) return null;
  const n = words(name);
  if (/(management agreement| pma | txr ?2201 )/.test(n)) return 'agreement';
  if (/(addend|flood| hoa |lead based|lead paint|multiple property| access )/.test(n)) return 'addendum';
  if (/ lease /.test(n)) return 'lease';
  if (/(inspection|move ?out|move ?in|zinspector)/.test(n)) return 'inspection';
  if (/( 1099 |tax)/.test(n)) return 'tax';
  if (/statement/.test(n)) return 'statement';
  if (/agreement/.test(n)) return 'agreement';
  return null;
}

const DAY = 86_400_000;
const daysUntil = (iso: string, now: number) => Math.round((Date.parse(`${iso}T12:00:00Z`) - now) / DAY);

function nextProtestDeadline(now: number): string {
  // May 15; on a weekend, the Monday after (Texas Tax Code 41.44 and 1.06).
  const last = (y: number) => { const w = new Date(Date.UTC(y, 4, 15)).getUTCDay(); return `${y}-05-${w === 6 ? 17 : w === 0 ? 16 : 15}`; };
  const today = texasDay(now), y = Number(today.slice(0, 4));
  return today <= last(y) ? last(y) : last(y + 1);
}

export const WESTROM_CONTACT = { name: 'Westrom Group', title: 'Your property management team', phone: '(817) 445-1108', email: 'info@westromgroup.com' };

/**
 * The home's progress from the staff platform. An owner reads steps by their number and their own kind of words, of this
 * turnover only, and the inspections; staff read what the tools say, to compare before they turn it on.
 */
function progressOf(h: PortfolioData['homes'][number], o: { staff: boolean; live: boolean; may: boolean; now: number }) {
  const known = h.units.filter((u) => u.progress);
  if (!known.length || !o.may) return {};
  const back = (d: string, days: number) => new Date(Date.parse(`${d}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const units = known.map((u) => {
    const p = u.progress!, t = u.turn, label = h.units.length > 1 ? u.label || null : null;
    const began = [t?.notice, t?.expectedMoveOut, !u.lease ? leftOn(u) : null].filter((d): d is string => !!d).sort()[0];
    const turn = began ? back(began, 45) : null, lived = u.lease ? u.lease.moveIn ?? u.lease.start : null;
    // Of the people who live there now, or of this turnover: an earlier one is another story.
    const from = turn ?? (lived && back(lived, 14));
    // A saved page can be days old when it is opened: what is too old is not told as today's.
    return { label, steps: told(p.asOf.steps, o.now) ? ownerSteps(p, turn) : [], inspections: (told(p.asOf.inspections, o.now) ? p.inspections ?? [] : []).filter((i) => i.kind && i.kind !== 'VACANT_WALK' && from && i.on >= from).slice(0, 6) };
  });
  return {
    progress: o.staff || o.live ? units.filter((u) => u.steps.length || u.inspections.length) : undefined,
    tools: o.staff ? { live: o.live, units: known.map((u) => { const { steps, tasks, inspections, unsure, asOf } = u.progress!; return { label: h.units.length > 1 ? u.label || null : null, asOf, steps, tasks, inspections: inspections && inspections.slice(0, 12), unsure }; }) } : undefined,
  };
}

/** `added`: home id → when staff added its picture (a newer picture gets a new address, so browsers fetch it). */
/** `street`: a street picture can be asked for any home (Street View is set up); a miss falls back to the drawing in the browser. */
/** `ledger`: the portfolio's last 12 months from Rentvine's transactions (null until the first sweep). */
/** `vacant`: what staff chose to show of empty homes, and whether showings and visits are on for owners. */
/** `photos`: repair photos staff chose to show, by Property Meld request. */
/** `explained`: the same 12 months with Propertyware's lines joined in (switchover.ts); the ledger's own when left out. */
export function viewFor(data: PortfolioData, role: Role, now = Date.now(), added: Map<string, number> = new Map(), street: false | { none: Set<string> } = false, ledger: LedgerSummary | null = null, explained: ExplainedMonth[] = ledger?.explained ?? [], photos: Map<string, ShownPhoto[]> = new Map(), vacant: VacantChoices = NO_CHOICES) {
  const perms = permissions(role);
  const photo = (homeId: string) => `/api/portal/portfolios/${encodeURIComponent(data.id)}/photo/${encodeURIComponent(homeId)}`;

  const homes = !perms.has('homes:view') ? [] : data.homes.map((h) => {
    const first = h.units[0];
    const h32 = hash(h.id);
    const staff = perms.has('portfolio:any'), since = perms.has('tenancy:view') ? emptySince(h) : undefined;
    const seeing = since !== undefined && (vacant.live || staff);
    const leaving = h.units.some((u) => u.turn?.notice || u.turn?.expectedMoveOut);
    const from = turnFrom(h), bids = (vacant.bids.get(h.id) ?? []).filter((b) => b.on >= from), shownWords = vacant.comments.get(h.id) ?? [];
    // Of this turnover only: a visitor who came before the tenant left saw another home.
    const ours = (u: (typeof h.units)[number], x: { on: string | null }) => { const out = leftOn(u); return !x.on || !out || x.on >= out; };
    return {
      id: h.id, address: h.address, city: h.city, zip: h.zip, county: h.county,
      style: styleOf(h), palette: h32 % 5, ...(!added.has(h.id) && !h.photoUrl && h.photoFile?.kind !== 'listing' && street && !street.none.has(h.id) ? { photoFrom: 'Google Street View' } : {}),
      photo: added.has(h.id) ? `${photo(h.id)}?v=${added.get(h.id)}` : h.photoUrl || h.photoFile || street ? photo(h.id) : undefined,
      beds: first?.beds ?? null, baths: first?.baths ?? null, sqft: first?.sqft ?? null, yearBuilt: h.yearBuilt,
      hoa: null,
      // Public record: the county's own value.
      tax: h.tax ? { valueCents: h.tax.valueCents, year: h.tax.year, account: h.tax.account } : null,
      near: perms.has('market:view') && perms.has('tenancy:view') ? h.near : undefined,
      marketLowCents: perms.has('market:view') ? h.marketLowCents : null,
      marketHighCents: perms.has('market:view') ? h.marketHighCents : null,
      units: h.units.map((u) => {
        if (!perms.has('tenancy:view')) return { label: h.units.length > 1 ? u.label || null : null, status: 'occupied', rentCents: 0, lease: null, payments: [] };
        const l = u.lease;
        const endingSoon = l?.end && !l.monthToMonth && daysUntil(l.end, now) <= 60;
        return {
          label: h.units.length > 1 ? (u.label || `Unit ${u.id}`) : null,
          status: !l ? 'vacant' : endingSoon ? 'renewal' : 'occupied',
          rentCents: u.rentCents ?? 0,
          lease: l ? { tenants: l.tenants.map((t) => tenantLabel(t, perms)), start: l.start, end: l.end, monthToMonth: l.monthToMonth, depositCents: l.depositCents ?? 0 } : null,
          payments: [],
          listing: seeing && !l && told(u.showings?.at, now) && u.showings && perms.has('showings:view') ? {
            daysOnMarket: u.showings.days ?? (u.showings.since ? Math.max(0, -daysUntil(u.showings.since, now)) : null), showings: u.showings.done, upcoming: u.showings.upcoming, applications: u.showings.applications,
            askingCents: u.showings.priceCents ?? 0, firstCents: u.showings.firstPriceCents, priceChanged: u.showings.priceChanged, recent: true,
          } : undefined,
          said: seeing && !l && perms.has('showings:view') ? shownWords.filter((x) => x.unit === u.id && ours(u, x)).map(({ on, text }) => ({ on, text })) : undefined,
          // Turnover dates only (no names), for the home's floors.
          turn: u.turn ? { ...u.turn, previous: u.turn.previous ? { start: u.turn.previous.start, end: u.turn.previous.end, moveOut: u.turn.previous.moveOut, closed: u.turn.previous.closed } : null } : undefined,
        };
      }),
      workOrders: [],
      ...progressOf(h, { staff, live: !!vacant.progress, may: perms.has('tenancy:view') && perms.has('feed:view'), now }),
      visits: seeing && perms.has('feed:view') ? h.walks?.filter((d) => since === null || d >= since!) : undefined,
      bids: (since !== undefined || leaving) && perms.has('money:view') && bids.some((b) => b.shown) ? bids.filter((b) => b.shown).map(({ work, vendor, cents, on }) => ({ work, vendor, cents, on })) : undefined,
      // Staff's side: what there is to choose from.
      desk: staff && (since !== undefined || leaving) ? {
        live: vacant.live, showings: h.units.some((u) => !u.lease && u.showings), visits: h.walks !== undefined, bids,
        comments: h.units.flatMap((u) => {
          if (u.lease) return [];
          const shown = shownWords.filter((x) => x.unit === u.id), all = [...(u.showings?.comments ?? []), ...shown.filter((x) => !u.showings?.comments.some((y) => y.key === x.key))];
          return all.filter((x) => ours(u, x)).map((x) => ({ key: x.key, on: x.on, text: x.text, unit: u.id, label: h.units.length > 1 ? u.label || null : null, shown: shown.some((y) => y.key === x.key) }));
        }),
      } : undefined,
      // The turnover's files (documents:view), labelled by kind.
      files: !perms.has('documents:view') ? undefined : (h.turnFiles ?? []).flatMap((f) => {
        const t = turnFileLabel(f.name);
        return t ? [{ ...t, date: f.created, href: `/api/portal/portfolios/${encodeURIComponent(data.id)}/files/${encodeURIComponent(f.id)}` }] : [];
      }),
    };
  });

  const money = perms.has('money:view');
  const chronological = [...data.statements].sort((a, b) => (a.to ?? '').localeCompare(b.to ?? ''));
  // Month by month from Rentvine's transactions when the sweep has them; Rentvine's
  // saved statements otherwise (few owners have any).
  const moved = explained.some((m) => m.entries.some((e) => e.kind !== 'carried'));
  const figures = moved ? explained.map(monthFigures) : [];
  const paidOn = lastPaid(explained);
  const months = !money ? [] : moved
    ? figures.map((m) => ({ month: m.month, rentCents: m.rentCents + m.otherInCents, feesCents: m.feesCents, repairsCents: m.billsCents, paidCents: m.paidCents }))
    : chronological.filter((s) => s.to).map((s) => ({
      month: s.to!.slice(0, 7), rentCents: s.incomeCents, feesCents: s.expenseCents, repairsCents: 0, paidCents: s.paidCents, expensesCents: s.expenseCents,
    }));
  const year = money && moved ? { ...totalFigures(figures), lastPaid: paidOn, months: figures.length } : undefined;

  // Care: the repairs and services paid for the homes (Rentvine), and the
  // maintenance requests and how fast they were closed (PropertyMeld).
  const meldsSetUp = perms.has('feed:view') && data.homes.some((h) => h.melds !== undefined);
  const melds = !perms.has('homes:view') || !perms.has('feed:view') ? [] : data.homes.flatMap((h) => (h.melds ?? []).map((m) => ({
    ...m, id: perms.has('portfolio:any') ? m.id : undefined,
    photos: (m.id ? photos.get(m.id) ?? [] : []).map((x) => ({ ...x, href: `/api/portal/portfolios/${encodeURIComponent(data.id)}/repairs/shown/${x.id}` })),
    visit: m.visit && m.visit >= texasDay(now) ? m.visit : null, home: h.address, days: m.opened && m.closed ? Math.max(0, Math.round((Date.parse(m.closed) - Date.parse(m.opened)) / 86_400_000)) : null,
  }))).sort((a, b) => (b.opened ?? '').localeCompare(a.opened ?? ''));
  const repairs = !money || !ledger ? [] : ledger.bills.map((b) => ({ date: b.date, home: b.home, description: billLabel(b.description), amountCents: b.amountCents, refund: b.refund,
    href: b.billId ? `/api/portal/portfolios/${encodeURIComponent(data.id)}/bills/${encodeURIComponent(b.billId)}/pdf` : undefined }));
  const care = (repairs.length || melds.length || meldsSetUp) ? { repairs, melds, meldsSetUp } : undefined;

  // What happened lately, newest first: payments to the owner, requests closed, leases signed.
  const feed: { date: string; kind: string; title: string; body: string; isNew?: boolean }[] = [];
  if (money && moved && perms.has('feed:view')) {
    for (const m of [...figures].reverse().slice(0, 3)) {
      if (m.paidCents <= 0) continue;
      const part = explained.find((e) => e.month === m.month)?.partial;
      const came = `${dollars(m.rentCents + m.otherInCents)} came in from ${data.homes.length === 1 ? 'your tenant' : 'your tenants'} in ${monthName(m.month)}`;
      const went = `${dollars(m.paidCents)} went to your account`;
      feed.push({
        date: paidOn?.startsWith(m.month) ? paidOn : `${m.month}-28`, kind: 'payment', title: `${dollars(m.paidCents)} paid to you`,
        // A month whose fees and repairs are still being copied never says there were none.
        body: part ? `${came}; ${went}.` : `${came}; after ${dollars(m.feesCents)} of fees and ${m.billsCents > 0 ? `${dollars(m.billsCents)} of bills` : 'no bills'}, ${went}.`,
      });
    }
  }
  for (const m of melds.slice(0, 12)) {
    if (m.closed) {
      const took = m.days == null ? '' : `: ${m.days === 0 ? 'the same day' : `${m.days} day${m.days === 1 ? '' : 's'}`}`;
      feed.push({ date: m.closed, kind: 'repair', title: `Done: ${m.title}`, body: `${m.home}. Opened ${shortDay(m.opened)}, closed ${shortDay(m.closed)}${took}.${m.photos.length ? ' See the photos under Repairs.' : ''}` });
    } else if (m.open && m.opened) {
      feed.push({ date: m.opened, kind: 'repair', title: `In progress: ${m.title}`, body: `${m.home}. Opened ${shortDay(m.opened)}; we are on it.` });
    }
  }
  if (perms.has('tenancy:view') && perms.has('feed:view')) {
    for (const h of data.homes) for (const u of h.units) {
      const start = u.lease?.start;
      if (start && daysUntil(start, now) > -120 && daysUntil(start, now) <= 0) {
        feed.push({ date: start, kind: 'renewal', title: `Lease started at ${h.address}`, body: `Leased at ${dollars(u.rentCents ?? 0)} a month${u.lease!.end ? ` until ${monthName(u.lease!.end.slice(0, 7))}` : ''}.` });
      }
    }
  }
  feed.sort((a, b) => b.date.localeCompare(a.date));
  feed.splice(6);
  if (feed[0] && daysUntil(feed[0].date, now) >= -10) feed[0].isNew = true;
  const statements = !money ? [] : data.statements.filter((s) => s.to).map((s) => ({
    id: s.id, period: s.to!.slice(0, 7), from: s.from, to: s.to, incomeCents: s.incomeCents, expenseCents: s.expenseCents, paidCents: s.paidCents, reserveCents: s.reserveCents ?? 0,
    href: perms.has('statements:download') ? `/api/portal/portfolios/${encodeURIComponent(data.id)}/statements/${encodeURIComponent(s.id)}` : undefined,
  }));

  const keyDates: { date: string; title: string; detail: string; kind: string; href?: string }[] = [];
  if (perms.has('alerts:view')) {
    if (perms.has('tenancy:view')) {
      for (const h of data.homes) for (const u of h.units) {
        const end = u.lease?.end;
        if (end && !u.lease!.monthToMonth) { const d = daysUntil(end, now); if (d >= 0 && d <= 150) keyDates.push({ date: end, title: 'Lease ends', detail: h.address, kind: 'lease' }); }
      }
    }
    keyDates.sort((a, b) => a.date.localeCompare(b.date));
    keyDates.splice(3);
    keyDates.push({ date: nextProtestDeadline(now), title: 'Property tax protest deadline', detail: `Or 30 days after the county sends your notice, if that is later. Check it for ${data.homes.length === 1 ? 'your home' : `all ${data.homes.length} homes`}.`, kind: 'tax', href: '/taxes' });
  }

  const documents = !perms.has('documents:view') ? [] : data.files.flatMap((f) => {
    const kind = portfolioFileKind(f.name);
    return kind ? [{
      name: f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), kind, date: f.created ?? '', fileId: f.id,
      href: `/api/portal/portfolios/${encodeURIComponent(data.id)}/files/${encodeURIComponent(f.id)}`,
    }] : [];
  });

  return {
    id: data.id,
    name: data.name,
    shortName: shortName(data.name),
    stage: role === 'prospect' ? 'prospect' : 'owner',
    since: data.since ? data.since.slice(0, 4) : '',
    homes, ledger: months, statements, feed, keyDates, documents, year, care,
    // Every line of each month with its Rentvine entry, for "your statement, explained".
    explained: money && moved ? explained : undefined,
    manager: WESTROM_CONTACT,
    real: true,
    // Owner names and emails only for staff, who send the invites.
    contacts: role === 'staff' ? data.contacts : undefined,
  };
}

const dollars = (c: number) => `$${Math.round(c / 100).toLocaleString('en-US')}`;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1] ?? ''} ${ym.slice(0, 4)}`;
const shortDay = (d: string | null) => (d ? `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]?.slice(0, 3) ?? ''} ${Number(d.slice(8, 10))}` : '');
