// Lead pages: a private page about their home for someone who is not a client yet.
//
// Staff type an address. The county's file and our own rents nearby fill in what
// they can; staff set the two prices and their timing (from Jon's market report)
// and the page gets a link that needs no sign-in. The link is a random 128-bit
// token, it stops after 120 days or when staff close it, and what the page says
// about the owner beyond their home (name on the deed, mailing address, other
// homes) stays on the staff side: `sheet` never leaves with the public answer.
// Neither do the streets of our other clients' homes: only what they rent for.
//
// A page opens only when a person sends the prices of every home on it, for the
// version they looked at: nobody confirms a home someone added meanwhile.
//
// What the lead opens is written down, so the call starts from what they looked
// at. The page tells them so.

import { randomBytes, randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Sql } from '../db';
import { apiError, logFailure } from '../http/errors';
import { askNow, asTyped, isTopic, teamOf, type QuestionSender } from './ask';
import type { County, CountyRecord, FoundHome } from './county';
import { normEmail } from './crypto';
import { mountLeadExtras, type LeadVideo } from './leadExtras';
import { texasDay } from './meld';
import { rentsNear, shownNear, type NearRent } from './nearby';
import { photoOf } from './photos';
import type { Platform, PlatformRent } from './platform';
import type { Estimator, Lists } from './rentvine';
import type { StreetView } from './streetview';

export interface Speed { rentCents: number; days: number }
/** Staff only: what to know before calling. */
export interface Sheet {
  owner: string | null; ownerAddress: string | null; livesThere: boolean | null; homestead: boolean | null;
  deed: string | null; account: string | null; taxYear: string | null; otherCount: number | null; others: string[];
}
export interface LeadHomeRow {
  address: string; city: string; zip: string; county: string | null;
  beds: number | null; baths: number | null; sqft: number | null; yearBuilt: number | null; pool: boolean | null;
  valueCents: number | null; ownedSince: number | null; fast: Speed; wait: Speed; nearby: NearRent[]; sheet: Sheet | null;
}
export interface LeadRow { id: string; token: string; name: string; email: string | null; homes: LeadHomeRow[]; status: 'draft' | 'open' | 'closed'; created_at: Date; expires_at: Date; version: number; submission_ids: string[]; /** Added by staff (leadExtras.ts). The report's file is never in here, only its day. */ video: LeadVideo | null; report_at: Date | null }
export interface LeadEvent { at: Date; kind: string; key: string; label: string }

const OPEN_DAYS = 120;
/** The two timings Jon uses; staff change them for the home. */
export const FAST_DAYS = 20, WAIT_DAYS = 35;

/** "77 Juniper Bend, Keller, TX 76248" → its parts. The ZIP is needed: rents nearby are looked up by it. */
export function parseAddress(line: string): { address: string; city: string; zip: string } | null {
  const text = line.replace(/\s+/g, ' ').trim();
  const zip = text.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1];
  if (!zip) return null;
  const rest = text.replace(/\b\d{5}(?:-\d{4})?\s*$/, '').replace(/[,\s]+$/, '').replace(/[,\s]+(?:TX|Texas)$/i, '').replace(/[,\s]+$/, '');
  const parts = rest.split(',').map((x) => x.trim()).filter(Boolean);
  if (!/^\d+\S*\s+\S/.test(parts[0] ?? '')) return null;
  return { address: parts[0], city: parts.length > 1 ? parts[parts.length - 1] : '', zip };
}

const SMALL = new Set(['of', 'the', 'and']);
/** The county writes in capitals. */
export const titled = (s: string) => s.toLowerCase().split(' ').map((w, i) => (i && SMALL.has(w) ? w : w.replace(/^[a-z]/, (c) => c.toUpperCase()))).join(' ');

const tens = (dollars: number) => Math.round(dollars / 10) * 1000;

const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
export function sheetOf(r: CountyRecord | null, others: { count: number; addresses: string[] } | null): Sheet | null {
  return r && {
    owner: titled(r.owner), ownerAddress: titled([r.ownerAddress, r.ownerCity].filter(Boolean).join(', ')).replace(/, ([A-Z][a-z])$/, (m) => m.toUpperCase()),
    livesThere: r.ownerAddress ? same(r.ownerAddress, r.address) : null, homestead: r.homestead,
    deed: r.deed, account: r.account, taxYear: r.taxYear || null, otherCount: others?.count ?? null, others: (others?.addresses ?? []).map(titled),
  };
}

/** Three questions for the call, in Jon's own way of asking: where they are now, what they tried, what it would free up. */
export function questionsFor(h: LeadHomeRow, today: Date): string[] {
  const s = h.sheet;
  const years = s?.deed ? (today.getTime() - Date.parse(s.deed)) / (365.25 * 86_400_000) : null;
  const now = years !== null && years < 1 ? 'You have not had the house long. Was renting it always the plan?'
    : s?.homestead || s?.livesThere ? 'You are living there now? What made you start thinking about renting it?'
    : (s?.otherCount ?? 0) >= 2 ? 'You have a few homes. How is looking after them yourself going?'
    : 'What is going on with the house right now?';
  return [now, 'What have you tried so far with it, and how has that been going for you?', 'If it were rented and looked after well a year from now, what would that free you up to do?'];
}

const num = (v: unknown, lo: number, hi: number): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** "june@example.com" → "j•••@example.com": enough for its owner to know it, not for someone else to use it. */
const masked = (email: string | null) => email && `${email[0]}•••${email.slice(email.lastIndexOf('@'))}`;
const word = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/\p{Surrogate}/gu, '') : '');

function speed(v: unknown): Speed | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const rent = num(o.rentCents, 30_000, 2_000_000), days = num(o.days, 1, 365);
  // Whole tens of dollars, so the 10% fee on the page is whole dollars too.
  return rent !== null && days !== null ? { rentCents: Math.round(rent / 1000) * 1000, days: Math.round(days) } : null;
}

/** What staff send for one home. The words are checked here; the county's part is looked up again, never taken from the browser. */
export function readHome(v: unknown): { home: Omit<LeadHomeRow, 'nearby' | 'sheet' | 'county' | 'valueCents' | 'ownedSince'>; account: string | null } | string {
  const o = (v ?? {}) as Record<string, unknown>;
  const address = word(o.address, 120), city = word(o.city, 60), zip = word(o.zip, 5);
  if (!/^\d+\S*\s+\S/.test(address) || !city || !/^\d{5}$/.test(zip)) return 'Check the address: it needs a number, a street, a city and a ZIP.';
  const fast = speed(o.fast), wait = speed(o.wait);
  if (!fast || !wait) return 'Set both prices and how many days each takes.';
  if (wait.rentCents <= fast.rentCents || wait.days <= fast.days) return 'The patient price must be higher and take longer than the fast one.';
  return {
    home: {
      address, city, zip, beds: num(o.beds, 0, 20), baths: num(o.baths, 0, 20), sqft: num(o.sqft, 200, 20_000), yearBuilt: num(o.yearBuilt, 1800, 2100),
      pool: typeof o.pool === 'boolean' ? o.pool : null, fast, wait,
    },
    account: /^\d{1,12}$/.test(word(o.account, 12)) ? word(o.account, 12) : null,
  };
}

/** What the lead's own browser gets. Pages made earlier hold streets too, so what leaves is picked here, field by field. */
export function publicLead(l: LeadRow) {
  return {
    name: l.name, first: l.name.split(' ')[0], status: l.status, emailHint: masked(l.email),
    report: l.report_at ? { added: texasDay(l.report_at.getTime()) } : null, video: l.video ? { site: l.video.site, id: l.video.id, hash: l.video.hash } : null,
    homes: l.homes.map((h) => ({
      address: h.address, city: h.city, zip: h.zip, county: h.county, beds: h.beds, baths: h.baths, sqft: h.sqft, yearBuilt: h.yearBuilt, pool: h.pool,
      valueCents: h.valueCents, ownedSince: h.ownedSince, fast: h.fast, wait: h.wait, nearby: shownNear(h.nearby),
    })),
  };
}

interface User { id: string; email: string; name: string; staff: boolean }
export interface LeadDeps {
  sql: Sql;
  /** The staff platform: where a lead stands in LeadSimple, and its own rent. */
  platform?: Platform | null;
  county: County | null;
  estimate: Estimator | null;
  streetView: StreetView | null;
  sendQuestion: QuestionSender | null;
  now: () => number;
  limited: (c: Context, name: string, key: string, max: number, windowMs: number) => Promise<Response | null>;
  audit: (c: Context, action: string, userId: string | null, portfolioId?: string | null, detail?: string | null) => Promise<unknown>;
  json: (c: Context) => Promise<Record<string, unknown> | null>;
  ip: (c: Context) => string;
}

const EVENT_KINDS = new Set(['page', 'paper', 'price', 'question', 'person', 'fact']);

/** A refusal in plain words, for the person (or for Claude, who passes it on). */
export type Refused = { error: string; code?: 'changed' | 'prices' | 'made'; /** With 'made': the page that is already there. */ pageId?: string };
export const refused = (v: unknown): v is { error: string } => !!v && typeof v === 'object' && 'error' in v;
export const CHANGED: Refused = { error: 'Someone changed this page just now. Load it again and check it.', code: 'changed' };

/** What staff can do with lead pages, for the desk (HTTP) and for the Claude connector (connector.ts). */
export function leadDesk(d: Pick<LeadDeps, 'sql' | 'county' | 'estimate' | 'now' | 'platform'>) {
  const { sql } = d;
  const lists = async () => (await sql<{ data: Lists }[]>`SELECT data FROM portal_cache WHERE name = 'lists'`)[0]?.data ?? null;
  /** A page as LeadRow: everything but the report's file. */
  const page = sql`l.*, (SELECT added_at FROM portal_lead_report WHERE lead_id = l.id) AS report_at FROM portal_lead l`;
  const row = async (id: unknown) => (typeof id === 'string' && UUID.test(id) ? (await sql<LeadRow[]>`SELECT ${page} WHERE id = ${id}`)[0] ?? null : null);
  const byLink = async (token: string) => (await sql<LeadRow[]>`SELECT ${page} WHERE token = ${token}`)[0] ?? null;

  const over = (l: LeadRow) => l.expires_at.getTime() < d.now();
  const countyFailed = (err: unknown) => console.error(`[leads] county read failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`);
  const shown = (r: FoundHome) => ({ account: r.account, address: titled(r.address), city: r.city, owner: titled(r.owner), sqft: r.sqft, yearBuilt: r.yearBuilt, pool: r.pool, cityMatches: r.cityMatches });

  /** What the county says about an address. */
  async function look(address: unknown) {
    const place = parseAddress(word(address, 200));
    if (!place) return { error: 'Type the whole address with its ZIP, like 77 Juniper Bend, Keller 76248.' };
    const found = d.county ? await d.county.find(place).catch((err) => { countyFailed(err); return null; }) : null;
    return {
      // The city they typed stays (their postal city is often not the county's).
      place: { ...place, city: place.city || (found?.length === 1 ? found[0].city ?? '' : '') },
      // The same street line exists in several cities: unless the city agrees too, a person says which home it is.
      countySays: !found ? 'off' as const : found.length === 1 && found[0].cityMatches === true ? 'found' as const : found.length ? 'several' as const : 'none' as const,
      homes: (found ?? []).map(shown),
    };
  }

  /** The homes under a lead's name, when all we have is the name. Names repeat, so a person always picks. */
  async function lookOwner(owner: unknown, size: unknown) {
    const name = word(owner, 80);
    if (name.length < 3) return { error: 'Type the owner’s first and last name.' };
    const found = d.county ? await d.county.byOwner(name, num(size, 200, 20_000)).catch((err) => { countyFailed(err); return null; }) : null;
    return { place: null, countySays: !found ? 'off' as const : found.length ? 'several' as const : 'none' as const, homes: (found ?? []).map(shown) };
  }

  /** Prices to start from: the site's own estimator for this size, and the homes nearby it can be checked against. */
  async function prices(q: { zip: unknown; sqft: unknown; beds: unknown }): Promise<Refused | { nearby: NearRent[]; fast: Speed | null; wait: Speed | null }> {
    const zip = word(q.zip, 5), sqft = num(q.sqft, 200, 20_000), beds = num(q.beds, 0, 20);
    if (!/^\d{5}$/.test(zip)) return { error: 'The ZIP is missing.' };
    const e = d.estimate && sqft ? await d.estimate({ zip, sqft, beds: beds === null ? null : beds >= 5 ? '5+' : String(beds) }).catch(() => null) : null;
    return {
      nearby: rentsNear(await lists(), { zip, sqft, beds }),
      fast: e ? { rentCents: tens(e.low), days: FAST_DAYS } : null, wait: e ? { rentCents: Math.max(tens(e.high), tens(e.low) + 1000), days: WAIT_DAYS } : null,
    };
  }

  /** The staff platform's one price for a home, for a person to weigh beside ours. Null: it has none, or did not answer. */
  async function platformRent(q: Record<string, unknown> | null): Promise<PlatformRent | null> {
    const address = word(q?.address, 120), city = word(q?.city, 60), zip = word(q?.zip, 5), beds = num(q?.beds, 0, 20);
    if (!d.platform || !/^\d+\s+\S+/.test(address) || !city || !/^\d{5}$/.test(zip) || beds === null) return null;
    return d.platform.rent({ address: `${address}, ${city}, TX ${zip}`, zip, beds, baths: num(q?.baths, 0, 20), sqft: num(q?.sqft, 200, 20_000) }).catch(() => null);
  }

  const sameHome = (a: { address: string; zip: string }, b: { address: string; zip: string }) => a.address.toLowerCase() === b.address.toLowerCase() && a.zip === b.zip;

  async function build(v: unknown, before: LeadHomeRow[] = []): Promise<LeadHomeRow | Refused> {
    const r = readHome(v);
    if (typeof r === 'string') return { error: r };
    const h = r.home;
    let rec: CountyRecord | null = null;
    let others: { count: number; addresses: string[] } | null = null;
    if (r.account && d.county) {
      try {
        // The same question the person was shown the answer to; then any city (a postal city is not always the county's).
        for (const city of [h.city, null]) rec ??= (await d.county.find({ address: h.address, city })).find((x) => x.account === r.account) ?? null;
        if (rec) others = await d.county.others(rec.owner, rec.account);
      } catch (err) { countyFailed(err); }
    }
    // The county did not answer while someone corrected this home: what it said before still holds.
    const kept = rec ? undefined : before.find((x) => sameHome(x, h) && r.account !== null && x.sheet?.account === r.account);
    const sqft = h.sqft ?? rec?.sqft ?? kept?.sqft ?? null;
    return {
      ...h, sqft, yearBuilt: h.yearBuilt ?? rec?.yearBuilt ?? kept?.yearBuilt ?? null, pool: h.pool ?? rec?.pool ?? kept?.pool ?? null,
      county: rec ? 'Tarrant' : kept?.county ?? null, valueCents: rec?.valueCents ?? kept?.valueCents ?? null, ownedSince: rec?.deed ? Number(rec.deed.slice(0, 4)) : kept?.ownedSince ?? null,
      nearby: rentsNear(await lists(), { ...h, sqft }), sheet: sheetOf(rec, others) ?? kept?.sheet ?? null,
    };
  }

  /** A new page. Prices nobody has confirmed (a draft) are never open to the lead. */
  async function make(b: Record<string, unknown> | null, status: 'draft' | 'open', userId: string): Promise<Refused | { id: string; token: string; status: 'draft' | 'open' }> {
    const name = word(b?.name, 80), email = word(b?.email, 254) ? normEmail(b?.email) : null;
    if (name.length < 2) return { error: 'Type the lead’s name.' };
    if (word(b?.email, 254) && !email) return { error: 'That email does not look right.' };
    const from = await website(b?.submissionId);
    if (refused(from)) return from;
    const home = await build(b?.home);
    if (refused(home)) return home;
    const id = randomUUID(), token = randomBytes(16).toString('base64url');
    // One website lead, one page: two people pressing at once get the same one.
    const there = await sql.begin(async (tx) => {
      if (from.length) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${from[0]}))`;
        const [page] = await tx<{ id: string }[]>`SELECT id FROM portal_lead WHERE ${from[0]} = ANY(submission_ids) AND status <> 'closed' LIMIT 1`;
        if (page) return page.id;
      }
      await tx`INSERT INTO portal_lead (id, token, name, email, homes, status, created_by, expires_at, submission_ids)
               VALUES (${id}, ${token}, ${name}, ${email}, ${tx.json([home] as never)}, ${status}, ${userId}, ${new Date(d.now() + OPEN_DAYS * 86_400_000)}, ${from}::uuid[])`;
      return null;
    });
    return there ? { error: 'This lead already has a page.', code: 'made', pageId: there } : { id, token, status };
  }

  /** The website lead a page is made for, as a list of one or none. */
  async function website(id: unknown): Promise<Refused | string[]> {
    if (id === undefined || id === null) return [];
    const known = typeof id === 'string' && UUID.test(id) && (await sql`SELECT 1 FROM lead WHERE submission_id = ${id}`).length > 0;
    return known ? [id as string] : { error: 'That website lead is not in our records.' };
  }

  /**
   * Add a home (or correct the one already there), take one off, change prices, open, close, or set the email.
   * Written only over the version it was read at: of two changes at once, the second is refused, not lost.
   */
  async function change(lead: LeadRow, b: Record<string, unknown> | null): Promise<Refused | { status: LeadRow['status']; version: number }> {
    if (b?.version !== undefined && b.version !== lead.version) return CHANGED;
    if (b?.status !== undefined && b.status !== 'open' && b.status !== 'closed') return { error: 'A page can be opened or closed.' };
    const status = b?.status ?? lead.status;
    const opening = b?.status === 'open' && (lead.status !== 'open' || over(lead));
    let homes = lead.homes;
    if (b?.home !== undefined) {
      const home = await build(b.home, homes);
      if (refused(home)) return home;
      // replace: this home was written down wrong (its ZIP, its street): the right one takes its place.
      const old = b.replace === undefined ? homes.findIndex((h) => sameHome(h, home)) : num(b.replace, 0, homes.length - 1);
      if (old === null || !Number.isInteger(old)) return { error: 'That home is not on this page.' };
      if (homes.some((h, n) => n !== old && sameHome(h, home))) return { error: 'That home is on this page already.' };
      homes = old >= 0 ? homes.map((h, n) => (n === old ? home : h)) : [...homes, home];
      if (homes.length > 6) return { error: 'Six homes is the most one page holds.' };
    }
    if (b?.removeHome !== undefined) {
      const i = num(b.removeHome, 0, homes.length - 1);
      if (b.home !== undefined || b.prices !== undefined || i === null || !Number.isInteger(i)) return { error: 'That home is not on this page.' };
      if (homes.length < 2) return { error: 'A page needs a home. Close the page instead.' };
      homes = homes.filter((_, n) => n !== i);
    }
    const from = await website(b?.submissionId);
    if (refused(from)) return from;
    const priced = new Set<number>();
    for (const p of Array.isArray(b?.prices) ? b.prices as Record<string, unknown>[] : []) {
      const i = num(p?.index, 0, homes.length - 1), fast = speed(p?.fast), wait = speed(p?.wait);
      if (i === null || !Number.isInteger(i)) return { error: 'That home is not on this page.' };
      if (!fast || !wait || wait.rentCents <= fast.rentCents || wait.days <= fast.days) return { error: 'The patient price must be higher and take longer than the fast one.' };
      homes = homes.map((h, n) => (n === i ? { ...h, fast, wait } : h));
      priced.add(i);
    }
    if (opening && priced.size < homes.length) return { error: 'Check the prices of every home on this page, then open it.', code: 'prices' };
    const email = b?.email === undefined ? lead.email : word(b.email, 254) ? normEmail(b.email) : null;
    if (word(b?.email, 254) && !email) return { error: 'That email does not look right.' };
    const until = opening ? new Date(d.now() + OPEN_DAYS * 86_400_000) : lead.expires_at;
    const done = await sql<{ status: LeadRow['status']; version: number }[]>`
      UPDATE portal_lead SET homes = ${sql.json(homes as never)}, status = ${status}, email = ${email}, expires_at = ${until}, updated_at = now(), version = version + 1,
        submission_ids = submission_ids || ${from.filter((id) => !lead.submission_ids.includes(id))}::uuid[]
      WHERE id = ${lead.id} AND version = ${lead.version} AND status = ${lead.status} RETURNING status, version`;
    return done.length ? { status: done[0].status, version: done[0].version } : CHANGED;
  }

  /** The pages, with what was opened and the call sheet: the newest 100 in use, or the 50 closed last. `more` is how many are not shown. */
  async function pages(closed = false) {
    const rows = await sql<(LeadRow & { total: number })[]>`
      SELECT (count(*) OVER ())::int AS total, ${page} WHERE ${closed ? sql`status = 'closed' ORDER BY updated_at DESC, id LIMIT 50` : sql`status <> 'closed' ORDER BY created_at DESC, id LIMIT 100`}`;
    // Questions and emails have their own forty, so a lot of clicking never pushes them out.
    const events = rows.length ? await sql<(LeadEvent & { lead_id: string })[]>`
      SELECT lead_id, at, kind, key, label FROM (
        SELECT *, row_number() OVER (PARTITION BY lead_id, (kind, key) IN (('question', 'person'), ('fact', 'email')) ORDER BY at DESC, id DESC) AS n
        FROM portal_lead_event WHERE lead_id IN ${sql(rows.map((r) => r.id))}) e WHERE n <= 40 ORDER BY at, id` : [];
    const today = new Date(d.now()), stages = await stagesOf(rows.map((r) => r.email));
    const leads = rows.map((r, i) => ({
      stage: stages[i], id: r.id, token: r.token, name: r.name, email: r.email, version: r.version, status: r.status !== 'closed' && over(r) ? 'expired' as const : r.status, made: r.created_at, until: r.expires_at,
      report: r.report_at && { added: texasDay(r.report_at.getTime()) }, video: r.video && { site: r.video.site, id: r.video.id, added: texasDay(Date.parse(r.video.at)) },
      homes: r.homes.map((h) => ({ address: h.address, city: h.city, zip: h.zip, beds: h.beds, baths: h.baths, sqft: h.sqft, yearBuilt: h.yearBuilt, pool: h.pool, valueCents: h.valueCents, fast: h.fast, wait: h.wait, nearby: h.nearby.length, sheet: h.sheet, questions: questionsFor(h, today) })),
      opened: events.filter((e) => e.lead_id === r.id).map((e) => ({ t: e.at.getTime(), kind: e.kind, key: e.key, label: e.label })),
    }));
    return { leads, more: (rows[0]?.total ?? 0) - rows.length };
  }
  const list = async () => (await pages()).leads;
  const stagesOf = async (emails: (string | null)[]) => (d.platform ? await d.platform.stages(emails).catch(() => []) : []);

  /**
   * People who left their name, email or phone on the website in the last 30 days, to start a page from.
   * Left out: tenants and vendors, an estimate with nobody's name on it, and what is or was held as a possible flood (leads/store.ts).
   */
  async function fromWebsite() {
    const rows = await sql<{ id: string; at: Date; p: Record<string, unknown>; e: { low?: unknown; high?: unknown } | null; page: string | null }[]>`
      SELECT submission_id AS id, received_at AS at, payload AS p, coalesce(estimate, reply -> 'estimate') AS e,
             (SELECT id FROM portal_lead WHERE l.submission_id = ANY(submission_ids) ORDER BY status = 'closed', created_at DESC LIMIT 1) AS page
      FROM lead l
      WHERE received_at > ${new Date(d.now() - 30 * 86_400_000)} AND coalesce(payload ->> 'lead_type', '') NOT IN ('tenant', 'vendor')
        AND concat(payload ->> 'name', payload ->> 'email', payload ->> 'phone') <> '' AND status <> 'held' AND NOT (status = 'dead' AND attempts = 0)
      ORDER BY received_at DESC LIMIT 30`;
    const stages = await stagesOf(rows.map(({ p }) => normEmail(p.email)));
    return rows.map(({ id, at, p, e, page }, i) => ({
      stage: stages[i], id, at, name: word(p.name, 80) || null, email: normEmail(p.email), phone: word(p.phone, 40) || null, zip: word(p.zip, 5) || null,
      sqft: num(p.sqft, 1, 100_000), beds: num(word(p.bedrooms, 2).replace('+', ''), 0, 20),
      estimate: typeof e?.low === 'number' && typeof e.high === 'number' ? { low: e.low, high: e.high } : null, pageId: page,
    }));
  }

  return { row, byLink, look, lookOwner, prices, platformRent, make, change, pages, list, fromWebsite };
}

export function mountLeads<E extends { Variables: { user: User | null } }>(app: Hono<E>, d: LeadDeps) {
  const { sql } = d;
  const desk = leadDesk(d);

  function staff(c: Context): { user: User } | { fail: Response } {
    const user = c.get('user') as User | null;
    if (!user) return { fail: apiError(c, 401, 'signed_out', 'Please sign in.') };
    return user.staff ? { user } : { fail: apiError(c, 403, 'forbidden', 'Not allowed.') };
  }
  const no = (c: Context, r: Refused) => (r.code === 'made' ? c.json({ error: r.error, code: r.code, pageId: r.pageId }, 409) : apiError(c, r.code === 'changed' ? 409 : 400, r.code ?? 'invalid', r.error));

  // ── Staff ──────────────────────────────────────────────────────────────

  app.post('/leads/look', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const hit = await d.limited(c, 'lead-look', s.user.id, 60, 3600_000); if (hit) return hit;
    const b = await d.json(c);
    const r = b?.address === undefined && b?.owner !== undefined ? await desk.lookOwner(b.owner, b.sqft) : await desk.look(b?.address);
    return refused(r) ? no(c, r) : c.json(r);
  });

  app.post('/leads/prices', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const b = await d.json(c);
    const r = await desk.prices({ zip: b?.zip, sqft: b?.sqft, beds: b?.beds });
    return refused(r) ? no(c, r) : c.json(r);
  });

  app.post('/leads/rent', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const hit = await d.limited(c, 'lead-rent', s.user.id, 120, 3600_000); if (hit) return hit;
    return c.json({ rent: await desk.platformRent(await d.json(c)) });
  });

  app.post('/leads', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const hit = await d.limited(c, 'lead-make', s.user.id, 60, 3600_000); if (hit) return hit;
    const b = await d.json(c);
    const r = await desk.make(b, b?.draft === true ? 'draft' : 'open', s.user.id);
    if (refused(r)) return no(c, r);
    await d.audit(c, 'lead_made', s.user.id, null, r.id);
    return c.json({ ok: true, ...r });
  });

  app.post('/leads/:id', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const lead = await desk.row(c.req.param('id'));
    if (!lead) return apiError(c, 404, 'not_found', 'Not found.');
    const b = await d.json(c);
    // A person changes what they see: which version that was has to be said.
    if (!Number.isInteger(b?.version)) return apiError(c, 400, 'invalid', 'Load the page again, then make your change.');
    const r = await desk.change(lead, b);
    if (refused(r)) return no(c, r);
    await d.audit(c, b?.status === undefined ? 'lead_changed' : `lead_${r.status}`, s.user.id, null, lead.id);
    return c.json({ ok: true, status: r.status, version: r.version });
  });

  app.get('/leads', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    return c.json(await desk.pages(c.req.query('closed') === '1'));
  });

  app.get('/leads/new', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    return c.json({ leads: await desk.fromWebsite() });
  });

  // ── The lead, by their link ────────────────────────────────────────────

  async function byToken(c: Context): Promise<{ lead: LeadRow; staff: boolean } | { fail: Response }> {
    c.header('Cache-Control', 'private, no-store');
    const gone = () => apiError(c, 404, 'not_found', 'This page is not open. Call us at (817) 445-1108 and we will send you a new link.');
    const token = c.req.param('token') ?? '';
    const isStaff = !!(c.get('user') as User | null)?.staff;
    const hit = await d.limited(c, 'lead-page', d.ip(c), 600, 15 * 60_000); if (hit) return { fail: hit };
    if (!/^[\w-]{22}$/.test(token)) return { fail: gone() };
    const lead = await desk.byLink(token);
    // A draft is for staff to check; a closed or old page is for nobody.
    if (!lead || lead.status === 'closed' || lead.expires_at.getTime() < d.now() || (lead.status === 'draft' && !isStaff)) return { fail: gone() };
    return { lead, staff: isStaff };
  }

  mountLeadExtras(app, { ...d, row: desk.row, staff, byToken, no });

  app.get('/lead/:token', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const team = (await teamOf(sql)).map((m) => ({ topic: m.topic, name: m.name, title: m.title, phone: m.phone, photo: photoOf(m.email) }));
    return c.json({ ...publicLead(g.lead), staff: g.staff, team, picture: !!d.streetView, canSend: !!d.sendQuestion });
  });

  // The street picture, straight from Google each time (its terms do not let us keep it).
  app.get('/lead/:token/photo/:n', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const h = g.lead.homes[Number(c.req.param('n'))];
    if (!h || !d.streetView) return apiError(c, 404, 'not_found', 'No photo.');
    // Google bills each picture, and the link is public: a page has its own share, and all pages one together. Over it, the drawing shows.
    if (await d.limited(c, 'lead-photo', g.lead.id, 60, 24 * 3600_000) || await d.limited(c, 'lead-photo-all', 'all', 1500, 24 * 3600_000)) return apiError(c, 404, 'not_found', 'No photo.');
    try {
      const got = await d.streetView(`${h.address}, ${h.city}, TX ${h.zip}`);
      if (!got || got === 'off') return apiError(c, 404, 'not_found', 'No photo.');
      return c.body(new Uint8Array(got.bytes), 200, { 'Content-Type': got.type, 'Cache-Control': 'private, no-store' });
    } catch (err) { logFailure(c, 'portal_lead_photo', err); return apiError(c, 502, 'photo_failed', 'The photo did not load.'); }
  });

  /** Write down one thing they did. The same thing again within a minute is one thing. */
  const note = async (leadId: string, kind: string, key: string, label: string) => (await sql`
    INSERT INTO portal_lead_event (lead_id, kind, key, label) SELECT ${leadId}::uuid, ${kind}, ${key}, ${label}
    WHERE NOT EXISTS (SELECT 1 FROM portal_lead_event WHERE lead_id = ${leadId} AND kind = ${kind} AND key = ${key} AND label = ${label} AND at > now() - interval '1 minute')
    RETURNING id`).length > 0;

  /** What they opened. Staff looking at the page leave no trace on it. */
  app.post('/lead/:token/opened', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    if (g.staff) return c.json({ ok: true, kept: false });
    const b = await d.json(c);
    const kind = word(b?.kind, 20), key = word(b?.key, 60), label = word(b?.label, 160);
    if (!EVENT_KINDS.has(kind) || !key || !label) return apiError(c, 400, 'invalid', 'Not kept.');
    const hit = await d.limited(c, 'lead-opened', g.lead.id, 400, 24 * 3600_000); if (hit) return hit;
    return c.json({ ok: true, kept: await note(g.lead.id, kind, key, label) });
  });

  app.post('/lead/:token/ask', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const b = await d.json(c);
    const text = asTyped(b?.text);
    if (!isTopic(b?.topic) || text.length < 2 || text.length > 2000) return apiError(c, 400, 'invalid', 'Write your question first.');
    const me = g.staff ? c.get('user') as User | null : null;
    // An email they type is for this question only. The link may have been passed on, so it is never kept as the lead's.
    const typed = word(b?.email, 300) ? normEmail(b?.email) : undefined;
    const email = me ? me.email : typed === undefined ? g.lead.email : typed;
    if (!email) return apiError(c, 400, 'email', typed === null ? 'That email does not look right. Please check it.' : 'Add your email, so we can answer.');
    if (!d.sendQuestion) return apiError(c, 503, 'unavailable', 'Questions cannot be sent from here right now. Please call us.');
    const hit = await d.limited(c, 'lead-ask', g.lead.id, 8, 3600_000); if (hit) return hit;
    const m = (await teamOf(sql)).find((x) => x.topic === b.topic)!;
    // The home on their screen; not said, all of them, never a guess.
    const about = typeof b?.home === 'number' ? g.lead.homes[b.home] : undefined;
    const state = await askNow(sql, {
      portfolioId: `lead:${g.lead.id}`, userId: me?.id ?? null, topic: m.topic,
      mail: {
        to: me ? { name: me.name, email: me.email } : { name: m.name, email: m.email }, cc: me ? null : m.cc, topic: m.topic === 'jon' ? 'New lead' : `New lead, ${m.label.toLowerCase()}`,
        from: { name: g.lead.name, email }, portfolio: 'Not a client yet', portfolioId: '', home: (about ? [about] : g.lead.homes).map((h) => `${h.address}, ${h.city}`).join('; ') || null, text, test: !!me,
        who: 'lead', link: '/portfolio/leads',
      },
    }, d.sendQuestion);
    if (!me) {
      if (typed && typed !== g.lead.email) await note(g.lead.id, 'fact', 'email', `Gave this email: ${typed}`);
      await note(g.lead.id, 'question', 'person', word(text, 160));
    }
    return c.json({ ok: true, state, to: me ? me.name : m.name, test: !!me, emailHint: masked(email) });
  });
}
