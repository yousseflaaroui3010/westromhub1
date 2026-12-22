// Lead pages: a private page about their home for someone who is not a client yet.
//
// Staff type an address. The county's file and our own rents nearby fill in what
// they can; staff set the two prices and their timing (from Jon's market report)
// and the page gets a link that needs no sign-in. The link is a random 128-bit
// token, it stops after 120 days or when staff close it, and what the page says
// about the owner beyond their home (name on the deed, mailing address, other
// homes) stays on the staff side: `sheet` never leaves with the public answer.
//
// What the lead opens is written down, so the call starts from what they looked
// at. The page tells them so.

import { randomBytes, randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Sql } from '../db';
import { apiError, logFailure } from '../http/errors';
import { askNow, isTopic, teamOf, type QuestionSender } from './ask';
import type { County, CountyRecord } from './county';
import { normEmail } from './crypto';
import type { Estimator, Lists } from './rentvine';
import type { StreetView } from './streetview';

export interface Speed { rentCents: number; days: number }
/** A home of ours nearby: its street (never the number), size and what it rents for. */
export interface NearRent { street: string; rentCents: number; sqft: number | null; beds: number | null }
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
export interface LeadRow { id: string; token: string; name: string; email: string | null; homes: LeadHomeRow[]; status: 'draft' | 'open' | 'closed'; created_at: Date; expires_at: Date }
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
const streetName = (address: string) => address.split(',')[0].replace(/^\d+\S*\s+/, '').replace(/\s*(?:#|\b(?:apt|unit|ste)\b).*$/i, '').trim();

/** Our own homes nearby and what they rent for today: same ZIP, about the same size. Their real rents; no guess about how fast they rented. */
export function rentsNear(lists: Lists | null, q: { zip: string; sqft: number | null; beds: number | null }): NearRent[] {
  if (!lists) return [];
  const homes = new Map(lists.properties.filter((p) => p.zip === q.zip).map((p) => [p.id, p]));
  const lease = new Map(lists.leases.filter((l) => (l.primary ?? 2) === 2).map((l) => [l.unitId, l]));
  const all = lists.units.flatMap((u) => {
    const p = homes.get(u.propertyId), rent = lease.get(u.id)?.rentCents;
    if (!p || !rent || rent < 30_000 || rent > 2_000_000) return [];
    if (q.sqft && u.sqft && Math.abs(u.sqft - q.sqft) > q.sqft * 0.25) return [];
    if (q.sqft && !u.sqft) return [];
    if (q.beds && u.beds && Math.abs(u.beds - q.beds) > 1) return [];
    return [{ street: streetName(p.address), rentCents: rent, sqft: u.sqft, beds: u.beds }];
  });
  const off = (n: NearRent) => (q.sqft && n.sqft ? Math.abs(n.sqft - q.sqft) : 0);
  return all.sort((a, b) => off(a) - off(b) || a.rentCents - b.rentCents).slice(0, 10);
}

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
const word = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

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

/** What the lead's own browser gets. */
export function publicLead(l: LeadRow) {
  return {
    name: l.name, first: l.name.split(' ')[0], status: l.status, hasEmail: !!l.email,
    homes: l.homes.map((h) => ({
      address: h.address, city: h.city, zip: h.zip, county: h.county, beds: h.beds, baths: h.baths, sqft: h.sqft, yearBuilt: h.yearBuilt, pool: h.pool,
      valueCents: h.valueCents, ownedSince: h.ownedSince, fast: h.fast, wait: h.wait, nearby: h.nearby,
    })),
  };
}

interface User { id: string; email: string; name: string; staff: boolean }
export interface LeadDeps {
  sql: Sql;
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
export type Refused = { error: string };
export const refused = (v: unknown): v is Refused => !!v && typeof v === 'object' && 'error' in v;

/** What staff can do with lead pages, for the desk (HTTP) and for the Claude connector (connector.ts). */
export function leadDesk(d: Pick<LeadDeps, 'sql' | 'county' | 'estimate' | 'now'>) {
  const { sql } = d;
  const lists = async () => (await sql<{ data: Lists }[]>`SELECT data FROM portal_cache WHERE name = 'lists'`)[0]?.data ?? null;
  const row = async (id: unknown) => (typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) ? (await sql<LeadRow[]>`SELECT * FROM portal_lead WHERE id = ${id}`)[0] ?? null : null);

  /** What the county says about an address. */
  async function look(address: unknown) {
    const place = parseAddress(word(address, 200));
    if (!place) return { error: 'Type the whole address with its ZIP, like 77 Juniper Bend, Keller 76248.' };
    let found: CountyRecord[] | null = null;
    if (d.county) {
      try { found = await d.county.find(place); }
      catch (err) { console.error(`[leads] county read failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`); }
    }
    return {
      place: { ...place, city: place.city || (found?.length === 1 ? found[0].city ?? '' : '') },
      countySays: !found ? 'off' as const : found.length === 1 ? 'found' as const : found.length ? 'several' as const : 'none' as const,
      homes: (found ?? []).map((r) => ({ account: r.account, address: titled(r.address), city: r.city, owner: titled(r.owner), sqft: r.sqft, yearBuilt: r.yearBuilt, pool: r.pool })),
    };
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

  async function build(v: unknown): Promise<LeadHomeRow | Refused> {
    const r = readHome(v);
    if (typeof r === 'string') return { error: r };
    const h = r.home;
    let rec: CountyRecord | null = null;
    let others: { count: number; addresses: string[] } | null = null;
    if (r.account && d.county) {
      try {
        rec = (await d.county.find({ address: h.address, city: null })).find((x) => x.account === r.account) ?? null;
        if (rec) others = await d.county.others(rec.owner, rec.account);
      } catch (err) { console.error(`[leads] county read failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`); }
    }
    return {
      ...h, sqft: h.sqft ?? rec?.sqft ?? null, yearBuilt: h.yearBuilt ?? rec?.yearBuilt ?? null, pool: h.pool ?? rec?.pool ?? null,
      county: rec ? 'Tarrant' : null, valueCents: rec?.valueCents ?? null, ownedSince: rec?.deed ? Number(rec.deed.slice(0, 4)) : null,
      nearby: rentsNear(await lists(), h), sheet: sheetOf(rec, others),
    };
  }

  /** A new page. Prices nobody has confirmed (a draft) are never open to the lead. */
  async function make(b: Record<string, unknown> | null, status: 'draft' | 'open', userId: string) {
    const name = word(b?.name, 80), email = word(b?.email, 254) ? normEmail(b?.email) : null;
    if (name.length < 2) return { error: 'Type the lead’s name.' };
    if (word(b?.email, 254) && !email) return { error: 'That email does not look right.' };
    const home = await build(b?.home);
    if (refused(home)) return home;
    const id = randomUUID(), token = randomBytes(16).toString('base64url');
    await sql`INSERT INTO portal_lead (id, token, name, email, homes, status, created_by, expires_at)
              VALUES (${id}, ${token}, ${name}, ${email}, ${sql.json([home] as never)}, ${status}, ${userId}, ${new Date(d.now() + OPEN_DAYS * 86_400_000)})`;
    return { id, token, status };
  }

  /** Add a home (or correct the one already there), change prices, open, close, or set the email. */
  async function change(lead: LeadRow, b: Record<string, unknown> | null) {
    let homes = lead.homes;
    if (b?.home !== undefined) {
      const home = await build(b.home);
      if (refused(home)) return home;
      const same = (h: LeadHomeRow) => h.address.toLowerCase() === home.address.toLowerCase() && h.zip === home.zip;
      homes = homes.some(same) ? homes.map((h) => (same(h) ? home : h)) : [...homes, home];
      if (homes.length > 6) return { error: 'Six homes is the most one page holds.' };
    }
    for (const p of Array.isArray(b?.prices) ? b.prices as Record<string, unknown>[] : []) {
      const i = num(p?.index, 0, homes.length - 1), fast = speed(p?.fast), wait = speed(p?.wait);
      if (i === null || !fast || !wait || wait.rentCents <= fast.rentCents || wait.days <= fast.days) return { error: 'The patient price must be higher and take longer than the fast one.' };
      homes = homes.map((h, n) => (n === i ? { ...h, fast, wait } : h));
    }
    const status = b?.status === 'open' || b?.status === 'closed' ? b.status : lead.status;
    const email = b?.email === undefined ? lead.email : word(b.email, 254) ? normEmail(b.email) : null;
    if (word(b?.email, 254) && !email) return { error: 'That email does not look right.' };
    const until = status === 'open' && lead.status !== 'open' ? new Date(d.now() + OPEN_DAYS * 86_400_000) : lead.expires_at;
    // Only if nobody changed it meanwhile: a draft Claude edits must not be one a person just opened.
    const done = await sql`UPDATE portal_lead SET homes = ${sql.json(homes as never)}, status = ${status}, email = ${email}, expires_at = ${until}, updated_at = now()
                           WHERE id = ${lead.id} AND status = ${lead.status} RETURNING id`;
    return done.length ? { status } : { error: 'Someone changed this page just now. Load it again.' };
  }

  /** Every page that is not closed, with what was opened and the call sheet. */
  async function list() {
    const rows = await sql<LeadRow[]>`SELECT * FROM portal_lead WHERE status <> 'closed' ORDER BY created_at DESC LIMIT 100`;
    const events = rows.length ? await sql<(LeadEvent & { lead_id: string })[]>`
      SELECT lead_id, at, kind, key, label FROM (SELECT *, row_number() OVER (PARTITION BY lead_id ORDER BY at DESC, id DESC) AS n FROM portal_lead_event WHERE lead_id IN ${sql(rows.map((r) => r.id))}) e WHERE n <= 40 ORDER BY at, id` : [];
    const today = new Date(d.now());
    return rows.map((r) => ({
      id: r.id, token: r.token, name: r.name, email: r.email, status: r.expires_at.getTime() < d.now() ? 'expired' as const : r.status, made: r.created_at, until: r.expires_at,
      homes: r.homes.map((h) => ({ address: h.address, city: h.city, zip: h.zip, beds: h.beds, sqft: h.sqft, yearBuilt: h.yearBuilt, valueCents: h.valueCents, fast: h.fast, wait: h.wait, nearby: h.nearby.length, sheet: h.sheet, questions: questionsFor(h, today) })),
      opened: events.filter((e) => e.lead_id === r.id).map((e) => ({ t: e.at.getTime(), kind: e.kind, key: e.key, label: e.label })),
    }));
  }

  return { row, look, prices, make, change, list };
}

export function mountLeads<E extends { Variables: { user: User | null } }>(app: Hono<E>, d: LeadDeps) {
  const { sql } = d;
  const desk = leadDesk(d);

  function staff(c: Context): { user: User } | { fail: Response } {
    const user = c.get('user') as User | null;
    if (!user) return { fail: apiError(c, 401, 'signed_out', 'Please sign in.') };
    return user.staff ? { user } : { fail: apiError(c, 403, 'forbidden', 'Not allowed.') };
  }
  const no = (c: Context, r: Refused) => apiError(c, 400, 'invalid', r.error);

  // ── Staff ──────────────────────────────────────────────────────────────

  app.post('/leads/look', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const hit = await d.limited(c, 'lead-look', s.user.id, 60, 3600_000); if (hit) return hit;
    const r = await desk.look((await d.json(c))?.address);
    return refused(r) ? no(c, r) : c.json(r);
  });

  app.post('/leads/prices', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    const b = await d.json(c);
    const r = await desk.prices({ zip: b?.zip, sqft: b?.sqft, beds: b?.beds });
    return refused(r) ? no(c, r) : c.json(r);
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
    const r = await desk.change(lead, await d.json(c));
    if (refused(r)) return no(c, r);
    await d.audit(c, r.status === lead.status ? 'lead_changed' : `lead_${r.status}`, s.user.id, null, lead.id);
    return c.json({ ok: true, status: r.status });
  });

  app.get('/leads', async (c) => {
    const s = staff(c); if ('fail' in s) return s.fail;
    return c.json({ leads: await desk.list() });
  });

  // ── The lead, by their link ────────────────────────────────────────────

  async function byToken(c: Context): Promise<{ lead: LeadRow; staff: boolean } | { fail: Response }> {
    c.header('Cache-Control', 'private, no-store');
    const gone = () => apiError(c, 404, 'not_found', 'This page is not open. Call us at (817) 445-1108 and we will send you a new link.');
    const token = c.req.param('token') ?? '';
    const isStaff = !!(c.get('user') as User | null)?.staff;
    const hit = await d.limited(c, 'lead-page', d.ip(c), 600, 15 * 60_000); if (hit) return { fail: hit };
    if (!/^[\w-]{22}$/.test(token)) return { fail: gone() };
    const lead = (await sql<LeadRow[]>`SELECT * FROM portal_lead WHERE token = ${token}`)[0];
    // A draft is for staff to check; a closed or old page is for nobody.
    if (!lead || lead.status === 'closed' || lead.expires_at.getTime() < d.now() || (lead.status === 'draft' && !isStaff)) return { fail: gone() };
    return { lead, staff: isStaff };
  }

  app.get('/lead/:token', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const team = (await teamOf(sql)).map((m) => ({ topic: m.topic, name: m.name, title: m.title, phone: m.phone }));
    return c.json({ ...publicLead(g.lead), staff: g.staff, team, picture: !!d.streetView, canSend: !!d.sendQuestion });
  });

  // The street picture, straight from Google each time (its terms do not let us keep it).
  app.get('/lead/:token/photo/:n', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const h = g.lead.homes[Number(c.req.param('n'))];
    if (!h || !d.streetView) return apiError(c, 404, 'not_found', 'No photo.');
    try {
      const got = await d.streetView(`${h.address}, ${h.city}, TX ${h.zip}`);
      if (!got || got === 'off') return apiError(c, 404, 'not_found', 'No photo.');
      return c.body(new Uint8Array(got.bytes), 200, { 'Content-Type': got.type, 'Cache-Control': 'private, no-store' });
    } catch (err) { logFailure(c, 'portal_lead_photo', err); return apiError(c, 502, 'photo_failed', 'The photo did not load.'); }
  });

  /** What they opened. Staff looking at the page leave no trace on it. */
  app.post('/lead/:token/opened', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    if (g.staff) return c.json({ ok: true, kept: false });
    const b = await d.json(c);
    const kind = word(b?.kind, 20), key = word(b?.key, 60), label = word(b?.label, 160);
    if (!EVENT_KINDS.has(kind) || !key || !label) return apiError(c, 400, 'invalid', 'Not kept.');
    const hit = await d.limited(c, 'lead-opened', g.lead.id, 400, 24 * 3600_000); if (hit) return hit;
    await sql`INSERT INTO portal_lead_event (lead_id, kind, key, label) VALUES (${g.lead.id}, ${kind}, ${key}, ${label})`;
    return c.json({ ok: true, kept: true });
  });

  app.post('/lead/:token/ask', async (c) => {
    const g = await byToken(c); if ('fail' in g) return g.fail;
    const b = await d.json(c);
    const text = typeof b?.text === 'string' ? b.text.replace(/\r\n?/g, '\n').trim() : '';
    if (!isTopic(b?.topic) || text.length < 2 || text.length > 2000) return apiError(c, 400, 'invalid', 'Write your question first.');
    const email = g.lead.email ?? normEmail(b?.email);
    if (!email) return apiError(c, 400, 'email', 'Add your email, so we can answer.');
    if (!d.sendQuestion) return apiError(c, 503, 'unavailable', 'Questions cannot be sent from here right now. Please call us.');
    const hit = await d.limited(c, 'lead-ask', g.lead.id, 8, 3600_000); if (hit) return hit;
    const m = (await teamOf(sql)).find((x) => x.topic === b.topic)!;
    const me = c.get('user') as User | null;
    const state = await askNow(sql, {
      portfolioId: `lead:${g.lead.id}`, userId: g.staff ? me!.id : null, topic: m.topic,
      mail: {
        to: g.staff ? { name: me!.name, email: me!.email } : { name: m.name, email: m.email }, cc: g.staff ? null : m.cc, topic: m.topic === 'jon' ? 'New lead' : `New lead, ${m.label.toLowerCase()}`,
        from: { name: g.lead.name, email: g.staff ? me!.email : email }, portfolio: 'Not a client yet', portfolioId: '', home: g.lead.homes.map((h) => `${h.address}, ${h.city}`)[0] ?? null, text, test: g.staff,
      },
    }, d.sendQuestion);
    if (!g.staff) {
      await sql`INSERT INTO portal_lead_event (lead_id, kind, key, label) VALUES (${g.lead.id}, 'question', 'person', ${word(text, 160)})`;
      if (!g.lead.email) await sql`UPDATE portal_lead SET email = ${email}, updated_at = now() WHERE id = ${g.lead.id} AND email IS NULL`;
    }
    return c.json({ ok: true, state, to: g.staff ? me!.name : m.name, test: g.staff });
  });
}
