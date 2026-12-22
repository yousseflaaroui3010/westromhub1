// What RentEngine knows of a home on the market: its price, showings and
// applications of the last 30 days, and what visitors said. Read only.
//
// The shapes follow the staff dashboard's working reader (backend/clients/
// rentengine_client.py): GET /accounts, /reporting/property-performance (one row
// per unit, at most 32 days) and /reporting/leasing-performance/units/{id}
// (each showing's comment). Prospects' names, phones and emails are in some of
// these answers: nothing but the fields below leaves this file. The reports
// about lockboxes are never asked for.

import { createHash } from 'node:crypto';
import { samePlace, type Place } from './address';
import { texasDay } from './meld';

/** `key`: a stable name for a comment, so staff can choose it. */
export interface VisitorComment { key: string; on: string | null; text: string }
export interface Showings {
  /** The advertised price now, and the first one when it was another. */
  priceCents: number | null; firstPriceCents: number | null; priceChanged: string | null;
  /** The last 30 days. */
  done: number; upcoming: number; applications: number;
  days: number | null; since: string | null; comments: VisitorComment[];
}
export type ShowingsReader = (home: Place) => Promise<Showings | null>;

const BASE = 'https://app.rentengine.io/api/public/v1';
export const WINDOW_DAYS = 30;
/** The account's report serves every home for this long: a page is read again within the hour. */
const KEEP_MS = 50 * 60_000;
/** After a failure, every other home of the page does without: no home waits for the same silence. */
const REST_MS = 5 * 60_000;
const PAGE = 1000;

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const count = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
const cents = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };
const day = (v: unknown) => { const at = Date.parse(text(v)); return Number.isFinite(at) ? (/^\d{4}-\d{2}-\d{2}$/.test(text(v)) ? text(v) : texasDay(at)) : null; };
const rowsOf = (v: unknown): Row[] => {
  const list = Array.isArray(v) ? v : (v as { data?: unknown } | null)?.data;
  return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === 'object') : [];
};

/** A phone number or an email someone left in a comment never goes further. */
export function plainComment(v: unknown): string {
  return text(v).replace(/\s+/g, ' ').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '(email)').replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '(phone)').slice(0, 400).trim();
}

export function commentsOf(performance: unknown): VisitorComment[] {
  const seen = new Set<string>();
  return rowsOf((performance as { showing_feedback?: unknown } | null)?.showing_feedback).flatMap((f) => {
    const said = plainComment(f.feedback), on = day(f.created_at);
    if (!said) return [];
    const key = createHash('sha256').update(`${on}|${said}`).digest('hex').slice(0, 24);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, on, text: said }];
  }).sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '')).slice(0, 30);
}

export function rentEngine(key: () => Promise<string | null>, fetchImpl: typeof fetch = fetch, now = () => Date.now()): ShowingsReader {
  let kept: { at: number; key: string; rows: Row[] } | null = null;
  let asking: Promise<Row[]> | null = null, failed = -Infinity, wordless = -Infinity;

  async function get(k: string, path: string, params: Record<string, string> = {}): Promise<unknown> {
    const res = await fetchImpl(`${BASE}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`, {
      headers: { Authorization: `Bearer ${k}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`RentEngine HTTP ${res.status}`);
    return res.json();
  }
  const window = () => ({ start: new Date(now() - WINDOW_DAYS * 86_400_000).toISOString(), end: new Date(now()).toISOString() });

  async function report(k: string): Promise<Row[]> {
    const accounts = rowsOf(await get(k, '/accounts')).map((a) => text(a.account_id)).filter(Boolean);
    if (!accounts.length) throw new Error('the RentEngine key reads no account');
    const rows: Row[] = [];
    for (let page = 0; page < 10; page++) {
      const body = await get(k, '/reporting/property-performance', { account_ids: accounts.join(','), ...window(), limit: String(PAGE), page_number: String(page) });
      rows.push(...rowsOf(body));
      if (!(body as { page?: { has_more?: unknown } } | null)?.page?.has_more) break;
    }
    return rows;
  }

  return async (home) => {
    const k = await key();
    if (!k) return null;
    if (!kept || kept.key !== k || now() - kept.at > KEEP_MS) {
      if (now() - failed < REST_MS) throw new Error('RentEngine did not answer a moment ago');
      asking ??= report(k).then((rows) => { kept = { at: now(), key: k, rows }; return rows; }, (err) => { failed = now(); throw err; }).finally(() => { asking = null; });
      await asking;
    }
    // Only a home RentEngine says is available now, and only one: two would be a doubt.
    const mine = kept!.rows.filter((r) => /^available$/i.test(text(r.unit_status)) && samePlace(home, { address: text(r.address), city: text(r.city) || null, zip: text(r.zip ?? r.zip_code ?? r.postal_code) || null }));
    const id = text(mine[0]?.unit_id);
    if (mine.length !== 1 || !/^\d{1,15}$/.test(id)) return null;
    const r = mine[0];
    // The comments come from a second report; without it the numbers still stand.
    const body = now() - wordless < REST_MS ? null : await get(k, `/reporting/leasing-performance/units/${id}`, window()).catch(() => { wordless = now(); return null; }) as { data?: unknown } | null;
    const performance = (body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : body) as { days_on_market?: unknown } | null;
    const price = cents(r.unit_price), first = cents(r.starting_rent), since = day(r.available_since ?? r.date_marked_available), changed = day(r.last_price_change_date);
    // A change from before this listing was another listing's.
    const moved = price !== null && first !== null && first !== price && changed !== null && (since === null || changed >= since);
    return {
      priceCents: price, firstPriceCents: moved ? first : null, priceChanged: moved ? changed : null,
      done: count(r.showings_completed), upcoming: count(r.upcoming_showings), applications: count(r.applications_received),
      days: performance?.days_on_market == null ? null : count(performance.days_on_market), since,
      comments: commentsOf(performance),
    };
  };
}
