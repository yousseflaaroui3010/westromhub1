// Reads owner portfolios from Rentvine for the owner portal. Read only.
//
// Endpoints and shapes follow what the staff dashboard (Westrom_Security_Deposit,
// backend/clients/rentvine_client.py and services/owner_portfolios.py) already
// reads: /portfolios, /owners, /properties, /properties/units/export,
// /leases/export (active), /portfolios/{id}/statements, /paths/1/contents (a
// record's Files) and /properties/listings/search (the listing photo on
// cdn.rentvine.com). Every parser is defensive: a missing field becomes null,
// never an exception, and only the fields the page shows are kept.

import { certainHome, type County } from './county';
import { texasDay, type Meld, type MeldReader } from './meld';
import type { Platform, Progress } from './platform';
import { looseKey, streetKey } from './address';
import type { Showings, ShowingsReader } from './showings';
import type { WalksReader } from './walks';
import { currentLeases, isOver, rentsNear, shownNear, type PublicRent } from './nearby';

export type Obj = Record<string, unknown>;

export interface RvApi {
  get(path: string, params?: Record<string, string>): Promise<unknown>;
  pages(path: string, params: Record<string, string>, maxPages: number): Promise<Obj[]>;
}

/** Raise when PortfolioData gains a field, so saved snapshots are read again. */
export const SNAPSHOT_VERSION = 12;
export const LISTS_VERSION = 4;

/** A record's files as a list, whatever wrapper Rentvine answered with. */
export function fileList(answer: unknown): Obj[] {
  return Array.isArray(answer) ? answer as Obj[]
    : ['contents', 'files', 'items', 'data'].map((k) => (answer as Obj | null)?.[k]).find(Array.isArray) as Obj[] | undefined ?? rows(answer);
}

export const RENTVINE_CDN = 'https://cdn.rentvine.com/';
const PORTFOLIO_TYPE = '11';
// Rentvine object types (Rentvine support, as used by the deposit dashboard): a
// single-family home keeps its files on the unit (7), others on the property (6).
const UNIT_TYPE = '7', PROPERTY_TYPE = '6', LEASE_TYPE = '4';
const IMAGE_NAME = /\.(jpe?g|png|webp|gif|avif)$/i;

/** The first picture among a record's files (folders and other records' files left out). */
function firstImage(answer: unknown, objectId: string, objectType: string): string | null {
  const list = Array.isArray(answer) ? answer as Obj[]
    : ['contents', 'files', 'items', 'data'].map((k) => (answer as Obj | null)?.[k]).find(Array.isArray) as Obj[] | undefined ?? rows(answer);
  for (const r of list) {
    const f = parseFile(r, objectId, objectType);
    const inner = (r.file ?? r.attachment ?? r) as Obj;
    const kind = text(inner.type ?? inner.mimeType ?? inner.contentType).toLowerCase();
    if (f && /^\d{1,12}$/.test(f.id) && (kind.startsWith('image/') || IMAGE_NAME.test(f.name))) return f.id;
  }
  return null;
}

/** One record's files: the attachments path first, the paths listing as the fallback (as the deposit dashboard reads them). */
export async function recordFiles(api: RvApi, objectId: string, objectType: string): Promise<unknown> {
  try { return await api.get(`files/attachments/${objectType}/${encodeURIComponent(objectId)}`); }
  catch { return api.get('paths/1/contents', { objectID: objectId, objectTypeID: objectType }); }
}

export const text = (v: unknown): string => (v == null ? '' : String(v).trim());
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
export const cents = (v: unknown): number | null => { const n = num(v); return n == null ? null : Math.round(n * 100); };
export const day = (v: unknown): string | null => text(v).match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
export const yes = (v: unknown) => ['1', 'true', 'True'].includes(text(v));
export const unwrap = (row: Obj, key: string): Obj => (row && typeof row[key] === 'object' && row[key] !== null ? row[key] as Obj : row);
export const rows = (answer: unknown): Obj[] =>
  Array.isArray(answer) ? answer as Obj[] : (answer && Array.isArray((answer as Obj).data) ? (answer as Obj).data as Obj[] : []);

// ── The shared lists (one read serves every portfolio) ─────────────────────

export interface PortfolioRow { id: string; name: string; active: boolean; contacts: { contactId: string; name: string; share: number | null }[] }
export interface OwnerRow { contactId: string; name: string; email: string | null }
export interface PropertyRow {
  id: string; portfolioId: string; address: string; city: string; state: string; zip: string; county: string;
  yearBuilt: number | null; since: string | null;
  /** The home's number in Propertyware, which it was imported from (null: added in Rentvine). */
  importKey?: string | null;
}
export interface UnitRow { id: string; propertyId: string; label: string; beds: number | null; baths: number | null; sqft: number | null; rentCents: number | null; depositCents: number | null }
/** `primary`: Rentvine's primary lease status (1 pending, 2 active, 3 closed). The dates drive the home's floors. */
export interface LeaseRow {
  unitId: string; start: string | null; end: string | null; monthToMonth: boolean; rentCents: number | null; depositCents: number | null; tenants: string[];
  /** Only the unit's listing rate was there to read: old, once the lease was renewed. */
  listRate?: boolean;
  id?: string; primary?: number; moveIn?: string | null; moveOut?: string | null; expectedMoveOut?: string | null; notice?: string | null; closed?: string | null;
}
/** One Rentvine listing (active or not): its unit and, when it has one, its main picture on cdn.rentvine.com. */
export interface ListingRow { unitId: string; listingId: string; photo: string | null; advertised?: string | null; available?: string | null; active?: boolean }
export interface Lists {
  portfolios: PortfolioRow[]; owners: OwnerRow[]; properties: PropertyRow[]; units: UnitRow[]; leases: LeaseRow[];
  /** Missing in lists saved before 2026-11-16: those are read again. */
  listings?: ListingRow[];
  /** When leases and listings were last read (ms): homes in turnover read them again within the hour. */
  leasesAt?: number;
  /** Shape version of these lists: 2 adds pending and closed leases and the turnover dates; 3 the homes' Propertyware numbers. */
  v?: number;
}

export function parseListing(row: Obj): ListingRow | null {
  const unitId = text((row.unit as Obj | undefined)?.unitID ?? (row.listing as Obj | undefined)?.unitID);
  if (!unitId) return null;
  const img = (row.image ?? {}) as Obj;
  const url = text(img.large ?? img.medium ?? img.small);
  const l = (row.listing ?? {}) as Obj;
  return {
    unitId, listingId: text(l.propertyListingID), photo: url.startsWith(RENTVINE_CDN) ? url : null,
    advertised: day(l.advertisedDate), available: day(l.availabilityDate), active: l.isActive === undefined ? undefined : yes(l.isActive),
  };
}

export function parsePortfolio(row: Obj): PortfolioRow | null {
  const p = unwrap(row, 'portfolio');
  const id = text(p.portfolioID ?? p.id);
  if (!id) return null;
  const raw = Array.isArray(p.contacts) ? p.contacts : Array.isArray(row.contacts) ? row.contacts : [];
  const contacts = (raw as Obj[]).map((c) => unwrap(c, 'contact')).map((c) => ({
    contactId: text(c.contactID ?? c.id), name: text(c.name), share: num(c.percentOwned),
  })).filter((c) => c.contactId || c.name);
  return { id, name: text(p.name) || `Portfolio ${id}`, active: p.isActive === undefined ? true : yes(p.isActive), contacts };
}

export function parseOwner(row: Obj): OwnerRow | null {
  const c = unwrap(row, 'contact');
  const contactId = text(c.contactID ?? c.id);
  if (!contactId) return null;
  const email = text(c.email).toLowerCase();
  return { contactId, name: text(c.name), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null };
}

export function parseProperty(row: Obj): PropertyRow | null {
  const p = unwrap(row, 'property');
  const id = text(p.propertyID ?? p.id);
  const portfolioId = text(p.portfolioID ?? (row.portfolio as Obj | undefined)?.portfolioID);
  if (!id || !portfolioId || (p.isActive !== undefined && !yes(p.isActive))) return null;
  const year = num(p.yearBuilt);
  return {
    id, portfolioId,
    address: [text(p.address), text(p.address2)].filter(Boolean).join(' ') || text(p.name) || `Home ${id}`,
    city: text(p.city), state: text(p.stateID ?? p.state) || 'TX', zip: text(p.postalCode ?? p.zip).slice(0, 5), county: text(p.county),
    yearBuilt: year && year > 1800 && year < 2100 ? year : null, since: day(p.dateContractBegins),
    importKey: text(p.importSourceKey) || null,
  };
}

export function parseUnit(row: Obj): UnitRow | null {
  const u = unwrap(row, 'unit');
  const id = text(u.unitID ?? u.id);
  const propertyId = text(u.propertyID ?? (row.property as Obj | undefined)?.propertyID);
  if (!id || !propertyId) return null;
  const full = num(u.fullBaths), half = num(u.halfBaths);
  const sqft = num(u.size ?? u.squareFeet ?? u.sqft);
  return {
    id, propertyId, label: text(u.name ?? u.unitNumber),
    beds: num(u.beds), baths: full != null ? full + (half ?? 0) / 2 : null,
    sqft: sqft && sqft >= 200 && sqft <= 20_000 ? Math.round(sqft) : null,
    rentCents: cents(u.rent), depositCents: cents(u.deposit),
  };
}

export function parseLease(row: Obj): LeaseRow | null {
  const l = unwrap(row, 'lease');
  const unit = (row.unit ?? {}) as Obj;
  const unitId = text(l.unitID ?? unit.unitID);
  if (!unitId) return null;
  const rawTenants = Array.isArray(l.tenants) ? l.tenants : Array.isArray(row.tenants) ? row.tenants : [];
  return {
    unitId, start: day(l.startDate), end: day(l.endDate), monthToMonth: yes(l.isMonthToMonth),
    // The unit's rent is the rate it was last listed at: a renewal never changes it. So the lease's own rent first.
    rentCents: cents(l.rent) || cents(l.rentAmount) || cents(unit.rent), listRate: !cents(l.rent) && !cents(l.rentAmount) || undefined, depositCents: cents(unit.deposit ?? l.deposit),
    tenants: (rawTenants as Obj[]).map((t) => text(unwrap(t, 'contact').name ?? t.name)).filter(Boolean).slice(0, 6),
    id: text(l.leaseID ?? l.id) || undefined, primary: num(l.primaryLeaseStatusID) ?? undefined,
    moveIn: day(l.moveInDate), moveOut: day(l.moveOutDate), expectedMoveOut: day(l.expectedMoveOutDate),
    notice: day(l.noticeDate ?? l.noticeGivenDate), closed: day(l.closedDate),
  };
}

/** What the tenant is charged for rent each month now (GET leases/{id}/recurring-charges); null when no rent charge runs. */
export function rentCharged(answer: unknown, today: string): number | null {
  let sum = 0;
  for (const r of rows(answer)) {
    const c = unwrap(r, 'recurringCharge'), account = (r.account ?? {}) as Obj;
    const what = `${text(account.name)} ${text(c.description)}`, amount = cents(c.amount), every = num(c.frequency);
    if (!amount || amount < 0 || (every !== null && every !== 1) || (day(c.startDate) ?? '') > today || (day(c.endDate) ?? '9999') < today) continue;
    // Pets, the residents' package, late fees and balances brought over are not rent, whatever account they are on.
    if (/\b(?:pets?|late|rbp|4205|4208)\b|benefit|package|balance\s*forward/i.test(what)) continue;
    if (yes(account.isRent) || /\brent\b/i.test(what)) sum += amount;
  }
  return sum || null;
}

export async function loadLists(api: RvApi): Promise<Lists> {
  const keep = <T>(arr: Obj[], fn: (r: Obj) => T | null) => arr.map(fn).filter((x): x is T => x !== null);
  const portfolios = keep(await api.pages('portfolios', {}, 60), parsePortfolio);
  const owners = keep(await api.pages('owners', {}, 80), parseOwner);
  const properties = keep(await api.pages('properties', {}, 100), parseProperty);
  const units = keep(await api.pages('properties/units/export', {}, 120), parseUnit);
  const leases = keep(await api.pages('leases/export', { 'primaryLeaseStatusIDs[]': '2' }, 120), parseLease).map((l) => ({ ...l, primary: l.primary ?? 2 }));
  // For the homes' floors: leases signed but not started (the next tenant), and
  // leases closed in the last 13 months (the move-out a turnover starts from).
  // Optional: a refusal leaves the floors to what the active leases say.
  try {
    leases.push(...keep(await api.pages('leases/export', { 'primaryLeaseStatusIDs[]': '1' }, 20), parseLease).map((l) => ({ ...l, primary: l.primary ?? 1 })));
    const since = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    leases.push(...keep(await api.pages('leases/export', { 'primaryLeaseStatusIDs[]': '3', dateTimeModifiedMin: since }, 60), parseLease).map((l) => ({ ...l, primary: l.primary ?? 3 })));
  } catch { /* active leases only */ }
  // Every listing, active or not, with its main picture (as the deposit dashboard's Homes to market reads them).
  const listings = keep(await api.pages('properties/listings/search', {}, 60), parseListing);
  return { portfolios, owners, properties, units, leases, listings, v: LISTS_VERSION };
}

/**
 * The same lists with every lease changed since `since` (a day) and all listings
 * read again: a handful of requests, for homes in turnover. A lease that moved to
 * another status takes its own place.
 */
export async function freshenLists(api: RvApi, lists: Lists, since: string): Promise<Lists> {
  const changed: LeaseRow[] = [];
  for (const status of [2, 1, 3]) {
    for (const row of await api.pages('leases/export', { 'primaryLeaseStatusIDs[]': String(status), dateTimeModifiedMin: since }, 20)) {
      const l = parseLease(row);
      if (!l) continue;
      if (!l.id) throw new Error('a lease came without its number');
      changed.push({ ...l, primary: l.primary ?? status });
    }
  }
  const last = new Map(changed.map((l) => [l.id, l])); // changed status while we were reading: the last answer holds
  const listings = (await api.pages('properties/listings/search', {}, 60)).map(parseListing).filter((x): x is ListingRow => x !== null);
  // Far fewer listings than before is a fault, not the truth.
  return { ...lists, leases: [...lists.leases.filter((l) => !l.id || !last.has(l.id)), ...last.values()], listings: listings.length * 2 < (lists.listings?.length ?? 0) ? lists.listings : listings };
}

/** Is any of these homes empty, or changing tenants? Its page is then read again within the hour. */
export const inTurnover = (data: PortfolioData): boolean => data.homes.some(homeTurning);
const homeTurning = (h: { units: PortfolioUnit[] }): boolean => h.units.some((u) => !u.lease || !!u.turn?.notice || !!u.turn?.expectedMoveOut || !!u.turn?.next);
/** What a home's picture, estimate and requests may be old, when nothing is changing there. */
const HOME_KEEP_MS = 24 * 3600_000;

/** `photos`: homes with a picture on their Rentvine listing. */
export interface CatalogEntry { id: string; name: string; homes: number; cities: string[]; photos: number }

/** Active portfolios that own at least one active home, for the staff picker. */
export function catalog(lists: Lists): CatalogEntry[] {
  const homes = new Map<string, PropertyRow[]>();
  for (const p of lists.properties) homes.set(p.portfolioId, [...(homes.get(p.portfolioId) ?? []), p]);
  const unitsOf = new Map<string, string[]>();
  for (const u of lists.units) unitsOf.set(u.propertyId, [...(unitsOf.get(u.propertyId) ?? []), u.id]);
  const pictured = new Set((lists.listings ?? []).filter((l) => l.photo).map((l) => l.unitId));
  return lists.portfolios
    .filter((p) => p.active && homes.has(p.id))
    .map((p) => ({
      id: p.id, name: p.name, homes: homes.get(p.id)!.length,
      cities: [...new Set(homes.get(p.id)!.map((h) => h.city).filter(Boolean))].slice(0, 4),
      photos: homes.get(p.id)!.filter((h) => (unitsOf.get(h.id) ?? []).some((u) => pictured.has(u))).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── One portfolio ───────────────────────────────────────────────────────────

/** A unit's turnover facts, all dates (no names): the notice and move-out, the last tenancy, the next lease, the listing. */
export interface UnitTurn {
  notice: string | null; expectedMoveOut: string | null;
  /** `closed`: the day Rentvine closed the lease, which is not the day the tenant left. */
  previous: { start: string | null; end: string | null; moveOut: string | null; closed: string | null; leaseId: string | null } | null;
  /** A pending lease (Rentvine does not say whether it is signed). */
  next: { start: string | null; moveIn: string | null } | null;
  listing: { advertised: string | null; available: string | null; active: boolean } | null;
}
export interface PortfolioUnit {
  id: string; label: string; beds: number | null; baths: number | null; sqft: number | null; rentCents: number | null;
  lease: { tenants: string[]; start: string | null; end: string | null; monthToMonth: boolean; depositCents: number | null; moveIn?: string | null } | null;
  turn?: UnitTurn;
  /** The rent this lease is charged each month, when Rentvine said so. */
  charged?: { leaseId: string; cents: number };
  /** An empty unit on the market, as RentEngine has it (undefined: not connected, or not listed there). `at`: when it said so (ms). */
  showings?: Showings & { at: number };
  /** What the staff platform knows of it: LeadSimple's and ClickUp's progress, inspections (undefined: not connected). */
  progress?: Progress;
}
export interface PortfolioHome {
  id: string; address: string; city: string; state: string; zip: string; county: string; yearBuilt: number | null;
  importKey?: string | null;
  units: PortfolioUnit[]; photoUrl: string | null;
  /** When the listing has no primary picture: a picture from the listing's photos or the home's Files tab. */
  photoFile?: { kind: 'listing' | 'file'; id: string } | null; marketLowCents: number | null; marketHighCents: number | null;
  /** PropertyMeld requests of the last 12 months (undefined: PropertyMeld is not set up). */
  melds?: Meld[];
  /** Files on the leases and units of a home in turnover (move-out walk, photos, deposit letter, invoices). */
  turnFiles?: { id: string; name: string; created: string | null }[];
  /** The county's value (Tarrant so far), when its file has this very home. `at`: when we read it (ms). */
  tax?: { valueCents: number; year: string; account: string; at: number } | null;
  /** An empty home: what other clients' homes nearby rent for, never which; with the empty unit's own size and rent. */
  near?: { homes: PublicRent[]; sqft: number; rentCents: number | null };
  /** An empty home: the days it was checked, newest first (undefined: zInspector is not connected). */
  walks?: string[];
  /** When its picture, estimate and requests were read (ms): an hourly read keeps them for a home that is not changing tenants. */
  at?: number;
}
export interface PortfolioData {
  id: string; name: string; since: string | null;
  contacts: { name: string; email: string | null; share: number | null }[];
  homes: PortfolioHome[];
  statements: { id: string; from: string | null; to: string | null; incomeCents: number; expenseCents: number; paidCents: number; reserveCents: number | null }[];
  files: { id: string; name: string; created: string | null }[];
  notes: string[];
  /** Shape version: an older snapshot is rebuilt on its next view. */
  v?: number;
}

export type Estimator = (q: { zip: string; sqft: number; beds: string | null }) => Promise<{ low: number; high: number } | null>;

function parseStatement(row: Obj) {
  const s = unwrap(row, 'statement');
  const id = text(s.statementID ?? s.id);
  if (!id) return null;
  return {
    id, from: day(s.startDate), to: day(s.endDate),
    incomeCents: cents(s.totalIncomeAmount) ?? 0, expenseCents: cents(s.totalExpenseAmount) ?? 0,
    paidCents: cents(s.totalDistributionAmount) ?? 0, reserveCents: cents(s.reserveAmount),
  };
}

export function parseFile(row: Obj, objectId: string, objectType: string) {
  const f = (row.file ?? row.attachment ?? row) as Obj;
  const id = text(f.fileID ?? f.id);
  const name = text(f.name ?? f.fileName ?? f.originalName ?? f.filename);
  if (!id || !name || yes(f.isFolder) || yes(row.isFolder)) return null;
  const oid = text(f.objectID ?? row.objectID), otype = text(f.objectTypeID ?? row.objectTypeID);
  if (oid && otype && (oid !== objectId || otype !== objectType)) return null; // another record's file
  return { id, name: name.slice(0, 160), created: day(f.dateTimeCreated ?? f.dateCreated ?? f.created ?? row.dateTimeCreated) };
}

const street = (address: string) => address.replace(/\s+(apt|unit|#|suite|ste)\b.*$/i, '').trim();

/** One portfolio, unredacted. Optional parts (statements, files, photos, market) fail soft into notes. */
export async function buildPortfolio(api: RvApi, lists: Lists, portfolioId: string, estimate: Estimator | null, melds: MeldReader | null = null, more: { county?: County | null; before?: PortfolioData | null; now?: number } = {}): Promise<PortfolioData> {
  const pf = lists.portfolios.find((p) => p.id === portfolioId);
  if (!pf) throw new Error('That portfolio is not in Rentvine.');
  const notes: string[] = [];
  const emailOf = new Map(lists.owners.map((o) => [o.contactId, o.email]));
  const now = more.now ?? Date.now();
  const today = texasDay(now);
  const leaseOf = currentLeases(lists.leases, today);
  const latest = <T,>(rows: T[], key: (l: T) => string | null | undefined): T | undefined => [...rows].sort((a, b) => (key(b) ?? '').localeCompare(key(a) ?? ''))[0];
  const props = lists.properties.filter((p) => p.portfolioId === portfolioId);

  const homes: PortfolioHome[] = [];
  for (const p of props) {
    const units: PortfolioUnit[] = lists.units.filter((u) => u.propertyId === p.id).map((u) => {
      const held = leaseOf.get(u.id);
      const left = latest(lists.leases.filter((x) => x.unitId === u.id && (x.primary ?? 2) === 2 && isOver(x, today)), (x) => x.moveOut);
      const gone = latest(lists.leases.filter((x) => x.unitId === u.id && x.primary === 3), (x) => x.moveOut ?? x.closed ?? x.end);
      // Active, but nobody lives there on it yet: it is the next one. A tenant who renewed early has a start date ahead
      // too, but moved in long ago; with no move-in date, it is a next tenant's only if someone left.
      const ahead = held && (held.start ?? '') > today && (held.moveIn ? held.moveIn > today : left || gone) ? held : null;
      const l = ahead ? undefined : held;
      const closed = (l ? undefined : left) ?? gone;
      const pending = ahead ?? latest(lists.leases.filter((x) => x.unitId === u.id && x.primary === 1), (x) => x.start);
      const listing = latest((lists.listings ?? []).filter((x) => x.unitId === u.id), (x) => x.advertised ?? x.available);
      const turn: UnitTurn = {
        notice: (l ?? (ahead ? undefined : left))?.notice ?? null, expectedMoveOut: l?.expectedMoveOut ?? null,
        previous: closed ? { start: closed.moveIn ?? closed.start, end: closed.end, moveOut: closed.moveOut ?? null, closed: closed.closed ?? null, leaseId: closed.id ?? null } : null,
        next: pending ? { start: pending.start, moveIn: pending.moveIn ?? null } : null,
        listing: listing && (listing.advertised || listing.available) ? { advertised: listing.advertised ?? null, available: listing.available ?? null, active: listing.active !== false } : null,
      };
      return {
        id: u.id, label: u.label, beds: u.beds, baths: u.baths, sqft: u.sqft, rentCents: l?.rentCents ?? pending?.rentCents ?? u.rentCents ?? left?.rentCents ?? null,
        lease: l ? { tenants: l.tenants, start: l.start, end: l.end, monthToMonth: l.monthToMonth, depositCents: l.depositCents ?? u.depositCents, moveIn: l.moveIn ?? null } : null,
        turn,
      };
    });
    // An hourly read is for the homes changing tenants: the others keep what today's full read found.
    const had = more.before?.v === SNAPSHOT_VERSION && !homeTurning({ units }) ? more.before.homes.find((h) => h.id === p.id && h.address === p.address) : undefined;
    const charge = (u: PortfolioUnit, c: PortfolioUnit['charged']) => { if (c) { u.charged = c; u.rentCents = c.cents; } };
    const last = more.before?.homes.find((h) => h.id === p.id);
    const known = (u: PortfolioUnit) => { const c = last?.units.find((x) => x.id === u.id)?.charged; return c && c.leaseId === leaseOf.get(u.id)?.id ? c : undefined; };
    if (had?.at && now - had.at < HOME_KEEP_MS) {
      units.forEach((u) => charge(u, u.lease ? known(u) : undefined));
      homes.push({ ...had, city: p.city, state: p.state, zip: p.zip, county: p.county, yearBuilt: p.yearBuilt, importKey: p.importKey ?? null, units, turnFiles: undefined, near: undefined });
      continue;
    }
    // The rent now is what the tenant is charged, not what the home was listed at.
    for (const u of units) {
      const leaseId = u.lease && leaseOf.get(u.id)?.id;
      if (!leaseId || !/^\d{1,12}$/.test(leaseId)) continue;
      try {
        const cents = rentCharged(await api.get(`leases/${leaseId}/recurring-charges`), today);
        charge(u, cents ? { leaseId, cents } : undefined);
      } catch { charge(u, known(u)); }
    }
    // The home's picture, in the order the deposit dashboard looks: the listing's
    // main picture, the listing's photos, then the unit's and property's Files.
    let photoUrl: string | null = null;
    let photoFile: PortfolioHome['photoFile'] = null;
    let listingId = '';
    const ids = new Set(units.map((u) => u.id));
    const indexed = (lists.listings ?? []).filter((l) => ids.has(l.unitId));
    const withPhoto = indexed.find((l) => l.photo);
    if (withPhoto) { photoUrl = withPhoto.photo; listingId = withPhoto.listingId; }
    else if (indexed[0]) listingId = indexed[0].listingId;
    else if (!lists.listings) {
      try {
        const hit = rows(await api.get('properties/listings/search', { search: street(p.address), pageSize: '25' })).map(parseListing).find((l) => l && ids.has(l.unitId));
        if (hit) { photoUrl = hit.photo; listingId = hit.listingId; }
      } catch { /* try the files below */ }
    }
    if (!photoUrl && /^\d{1,12}$/.test(listingId)) {
      try {
        const id = firstImage(await api.get(`listings/${listingId}/files`), '', '');
        if (id) photoFile = { kind: 'listing', id };
      } catch { /* next */ }
    }
    for (const [oid, otype] of [...units.map((u) => [u.id, UNIT_TYPE]), [p.id, PROPERTY_TYPE]]) {
      if (photoUrl || photoFile) break;
      try {
        const id = firstImage(await recordFiles(api, oid, otype), oid, otype);
        if (id) photoFile = { kind: 'file', id };
      } catch { /* next */ }
    }
    if (!photoUrl && !photoFile) notes.push(`No picture in Rentvine for ${p.address}.`);
    let marketLowCents: number | null = null, marketHighCents: number | null = null;
    const first = units[0];
    if (estimate && first?.sqft && p.zip) {
      try {
        const e = await estimate({ zip: p.zip, sqft: first.sqft, beds: first.beds != null ? String(first.beds) : null });
        if (e) { marketLowCents = Math.round(e.low * 100); marketHighCents = Math.round(e.high * 100); }
      } catch { /* no estimate */ }
    }
    let homeMelds: Meld[] | undefined;
    if (melds) {
      try { homeMelds = (await melds({ address: p.address, city: p.city, zip: p.zip }, units.length > 1)) ?? undefined; }
      catch (err) { notes.push(`PropertyMeld could not be read for ${p.address} (${err instanceof Error ? err.message.slice(0, 80) : 'error'}).`); }
    }
    // A home in turnover: the files on the lease that ended (or is ending) and on the unit, since a little before the notice.
    let turnFiles: PortfolioHome['turnFiles'];
    for (const u of units) {
      const t = u.turn;
      const inTurn = t && (!u.lease || t.notice || t.expectedMoveOut || t.next);
      if (!inTurn) continue;
      const from = [t.notice, t.previous?.moveOut ?? t.previous?.closed, t.expectedMoveOut].filter(Boolean).sort()[0];
      const after = from ? new Date(Date.parse(`${from}T12:00:00Z`) - 45 * 86_400_000).toISOString().slice(0, 10) : null;
      const records: [string, string][] = [];
      const leaseId = u.lease ? leaseOf.get(u.id)?.id : t.previous?.leaseId;
      if (leaseId && /^\d{1,12}$/.test(leaseId)) records.push([leaseId, LEASE_TYPE]);
      records.push([u.id, UNIT_TYPE]);
      for (const [oid, otype] of records) {
        try {
          const answer = await recordFiles(api, oid, otype);
          const list = Array.isArray(answer) ? answer as Obj[]
            : ['contents', 'files', 'items', 'data'].map((k) => (answer as Obj | null)?.[k]).find(Array.isArray) as Obj[] | undefined ?? rows(answer);
          for (const r of list) {
            const f = parseFile(r, oid, otype);
            if (f && /^\d{1,12}$/.test(f.id) && (!after || (f.created ?? '') >= after)) (turnFiles ??= []).push(f);
          }
        } catch { /* no files for this record */ }
      }
    }
    if (turnFiles) turnFiles = [...new Map(turnFiles.map((f) => [f.id, f])).values()].sort((a, b) => (b.created ?? '').localeCompare(a.created ?? '')).slice(0, 30);
    homes.push({ id: p.id, address: p.address, city: p.city, state: p.state, zip: p.zip, county: p.county, yearBuilt: p.yearBuilt, importKey: p.importKey ?? null, units, photoUrl, photoFile, marketLowCents, marketHighCents, melds: homeMelds, turnFiles, at: now });
  }

  let statements: PortfolioData['statements'] = [];
  try {
    statements = rows(await api.get(`portfolios/${encodeURIComponent(portfolioId)}/statements`, { page: '1', pageSize: '50' }))
      .map(parseStatement).filter((s): s is NonNullable<ReturnType<typeof parseStatement>> => s !== null)
      .sort((a, b) => (b.to ?? '').localeCompare(a.to ?? '')).slice(0, 12);
  } catch { notes.push('Statements did not come from Rentvine.'); }

  let files: PortfolioData['files'] = [];
  try {
    files = rows(await api.get('paths/1/contents', { objectID: portfolioId, objectTypeID: PORTFOLIO_TYPE }))
      .map((r) => parseFile(r, portfolioId, PORTFOLIO_TYPE)).filter((f): f is NonNullable<ReturnType<typeof parseFile>> => f !== null)
      .sort((a, b) => (b.created ?? '').localeCompare(a.created ?? '')).slice(0, 40);
  } catch { notes.push('The portfolio’s Files did not come from Rentvine.'); }

  await addTax(homes, more);
  for (const h of homes) {
    const empty = h.units.find((u) => !u.lease);
    // Without a size, "homes like yours" would be any home in the ZIP.
    const near = empty?.sqft && h.zip ? shownNear(rentsNear(lists, { zip: h.zip, sqft: empty.sqft, beds: empty.beds, not: portfolioId })) : [];
    if (empty?.sqft && near.length) h.near = { homes: near, sqft: empty.sqft, rentCents: empty.rentCents };
  }

  const since = props.map((p) => p.since).filter((d): d is string => !!d).sort()[0] ?? null;
  return {
    id: pf.id, name: pf.name, since,
    contacts: pf.contacts.map((c) => ({ name: c.name, email: emailOf.get(c.contactId) ?? null, share: c.share })),
    homes, statements, files, notes, v: SNAPSHOT_VERSION,
  };
}

const TAX_KEEP_MS = 7 * 86_400_000;
/** The county's value of each home it covers. Read once a week; a county that does not answer leaves what we had. */
async function addTax(homes: PortfolioHome[], { county, before, now = Date.now() }: { county?: County | null; before?: PortfolioData | null; now?: number }) {
  if (!county) return;
  await Promise.all(homes.map(async (h) => {
    const had = before?.homes.find((x) => x.id === h.id && x.address === h.address)?.tax;
    if (had && now - had.at < TAX_KEEP_MS) { h.tax = had; return; }
    if (h.county && !/tarrant/i.test(h.county)) return; // no county on our record: the size and year must both match
    try {
      const r = certainHome(await county.find({ address: h.address, city: h.city }), { sqft: h.units.length === 1 ? h.units[0].sqft : null, yearBuilt: h.yearBuilt }, !!h.county);
      h.tax = r?.valueCents ? { valueCents: r.valueCents, year: r.taxYear, account: r.account, at: now } : null;
    } catch { h.tax = had ?? null; }
  }));
}

/** Two tools may take this long together; the rest of the page never waits longer. */
const VACANT_MS = 45_000;
/** A home's progress is asked for again after this long: one changing tenants with every read, a quiet one daily. */
const PROGRESS_TURNING_MS = 50 * 60_000;
const PROGRESS_QUIET_MS = 20 * 3600_000;
/** The platform does not answer: what it said last is kept this long; how much of it is still told, its own age says. */
const PROGRESS_KEEP_MS = 48 * 3600_000;
/** Runs work until `ms` from now, all of it together; what is too slow, or comes too late, fails. */
function within(ms: number) {
  const until = Date.now() + ms;
  return <T>(work: () => Promise<T>): Promise<T> => {
    const left = until - Date.now();
    if (left <= 0) return Promise.reject(new Error('no time left'));
    let timer: NodeJS.Timeout;
    return Promise.race([work(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('too slow')), left); })]).finally(() => clearTimeout(timer));
  };
}
/** What RentEngine said is "the last 30 days" for this long; older, it is not said. */
const SHOWINGS_KEEP_MS = 24 * 3600_000;

/**
 * Showings and visits, for empty units only. Not part of buildPortfolio: that runs in the Rentvine queue, which
 * pictures and papers wait on. A tool that does not answer leaves what we had, for a day.
 */
export async function addVacant(data: PortfolioData, lists: Lists, more: { showings?: ShowingsReader | null; walks?: WalksReader | null; before?: PortfolioData | null; now?: number; most?: number }): Promise<PortfolioData> {
  const { showings, walks, before, now = Date.now() } = more;
  const inTime = within(more.most ?? VACANT_MS);
  const line = (address: string) => { const k = streetKey(address); return k && looseKey(k); };
  const lines = new Map<string, number>();
  if (walks) for (const p of lists.properties) { const k = line(p.address); if (k) lines.set(k, (lines.get(k) ?? 0) + 1); }
  const missing = new Set<string>();
  for (const h of data.homes) {
    const had = before?.homes.find((x) => x.id === h.id && x.address === h.address);
    const empty = h.units.filter((u) => !u.lease);
    delete h.walks; // a home kept from the last read may have been empty then
    if (!empty.length) continue;
    const place = { address: h.address, city: h.city, zip: h.zip };
    if (showings) for (const u of empty) {
      const label = u.label.replace(/^\s*(?:unit|apt|apartment|suite|ste|#)\.?\s*#?\s*/i, '');
      try {
        const got = await inTime(() => showings(h.units.length > 1 ? { ...place, address: `${h.address} #${label}` } : place));
        if (got) u.showings = { ...got, at: now };
      } catch {
        missing.add('RentEngine');
        const last = had?.units.find((x) => x.id === u.id)?.showings;
        if (last && now - last.at < SHOWINGS_KEEP_MS) u.showings = last;
      }
    }
    if (walks) {
      try { h.walks = (await inTime(() => walks(place, lines.get(line(h.address) ?? '') === 1))) ?? undefined; }
      catch { missing.add('zInspector'); h.walks = had?.walks; }
    }
  }
  for (const m of missing) data.notes.push(`${m} did not answer in time. What it said last is shown for a day.`);
  return data;
}

/**
 * Every unit's progress, from the staff platform. Where it tells an empty unit's showings and visits, those stand: it is
 * the one place both of our apps read them from. Where it has none to tell, what our own readers found stays.
 */
export async function addProgress(data: PortfolioData, more: { platform?: Platform | null; before?: PortfolioData | null; /** Staff asked for a fresh read. */ again?: boolean; now?: number; most?: number }): Promise<PortfolioData> {
  const { platform, before, now = Date.now() } = more;
  if (!platform) return data;
  const inTime = within(more.most ?? VACANT_MS);
  let silent = false;
  const todo = data.homes.flatMap((h) => h.units.map((u) => {
    const last = before?.homes.find((x) => x.id === h.id)?.units.find((x) => x.id === u.id)?.progress;
    return { h, u, last: last && now - last.at < PROGRESS_KEEP_MS ? last : undefined, fresh: more.again ? 0 : homeTurning(h) ? PROGRESS_TURNING_MS : PROGRESS_QUIET_MS };
  })).sort((a, b) => Number(homeTurning(b.h)) - Number(homeTurning(a.h)) || (a.last?.at ?? 0) - (b.last?.at ?? 0)); // changing tenants first, then the longest unread
  const next = async () => {
    for (let t = todo.shift(); t; t = todo.shift()) {
      const { u, last, fresh } = t;
      u.progress = last;
      if (last && now - last.at < fresh) continue;
      try {
        const got = await inTime(() => platform.home(u.id));
        if (got) u.progress = { ...got, at: now }; else delete u.progress;
      } catch { silent = true; }
    }
  };
  await Promise.all([next(), next(), next()]);
  for (const h of data.homes) {
    const empty = h.units.filter((u) => !u.lease);
    for (const u of empty) {
      const p = u.progress;
      if (p?.showings && p.asOf.showings && now - p.asOf.showings < SHOWINGS_KEEP_MS) u.showings = { ...p.showings, at: p.asOf.showings };
    }
    const seen = empty.filter((u) => u.progress?.inspections);
    const visits = [...new Set(seen.flatMap((u) => u.progress!.inspections!.filter((i) => i.kind === 'VACANT_WALK').map((i) => i.on)))].sort().reverse();
    if (visits.length || (seen.length && !h.walks)) h.walks = visits;
  }
  if (silent) data.notes.push('The staff platform did not answer for every home. What it said last is shown for two days.');
  return data;
}
