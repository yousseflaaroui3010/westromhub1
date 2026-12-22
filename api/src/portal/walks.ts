// The days Westrom checked an empty home: zInspector's vacant-walk reports,
// read only. Only the day leaves this file: a report can show a lockbox or its
// code, so neither its link, its words nor its photos do.
//
// The shapes follow the staff dashboard's working reader (backend/clients/
// zinspector_client.py): GET /api/documents/ with the key in x-api-key, Base64
// of "id:secret", and an Origin on the key's list of allowed sites.

import { samePlace, streetKey, unitKey, type Place } from './address';
import { texasDay } from './meld';

/** `alone`: no other home we manage has this street line, so a report that names no city can only be about it. */
export type WalksReader = (home: Place, alone: boolean) => Promise<string[] | null>;

const BASE = 'https://portfolio.zinspector.com';
const KEEP_MS = 50 * 60_000;
/** After a failure, every other home of the page does without: no home waits for the same silence. */
const REST_MS = 5 * 60_000;
/** How far back a home's visits are asked for. */
export const BACK_DAYS = 120;
const PAGE = 100, MOST_PAGES = 30;

type Doc = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The first of the report's names that says what it is: a move-out that mentions a vacant home is a move-out. */
export function isVacantWalk(d: Doc): boolean {
  for (const t of [d.Title, d.DisplayTitle, d.Activity].map(text)) {
    if (/move[\s_-]*(out|in(?![a-z]))|renewal/i.test(t)) return false;
    if (/vacant/i.test(t)) return true;
  }
  return false;
}

/** "100 Example Ln, Fort Worth, TX 76179" → its parts. */
export function placeOf(line: string): Place {
  const parts = line.split(',').map((p) => p.trim());
  const zip = line.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? null;
  const city = parts.length >= 3 ? parts[parts.length - 2] : parts.length === 2 && !/\d/.test(parts[1]) && !/^[A-Z]{2}$/i.test(parts[1]) ? parts[1] : null;
  // "9 Elm St, Apt 4": the second part is the door, not the city.
  const door = parts.length > 1 && /^(?:#|(?:apt|apartment|unit|suite|ste)\b)/i.test(parts[1]);
  return { address: door || parts.length > 3 ? parts.slice(0, door ? 2 : -2).join(', ') : parts[0], city: door && parts.length < 4 ? (parts.length === 3 && !/\d/.test(parts[2]) && !/^[A-Z]{2}$/i.test(parts[2]) ? parts[2] : null) : city, zip };
}

/** "9 Elm St Fort Worth TX 76179", written without commas: this home when it starts with its street and has its ZIP. */
function runsOn(home: Place, line: string): boolean {
  const mine = streetKey(home.address), theirs = line.includes(',') ? null : streetKey(line), zip = placeOf(line).zip;
  if (!mine || unitKey(home.address) || unitKey(line) || !theirs?.startsWith(`${mine} `) || !zip || zip !== home.zip?.slice(0, 5)) return false;
  return /^[a-z]{3,}$/.test(theirs.slice(mine.length + 1).split(' ')[0]);
}

export function zInspector(key: () => Promise<string | null>, origin: string, fetchImpl: typeof fetch = fetch, now = () => Date.now()): WalksReader {
  let kept: { at: number; key: string; walks: { line: string; day: string }[] } | null = null;
  let asking: Promise<void> | null = null, failed = -Infinity;

  async function report(k: string) {
    const headers = { 'x-api-key': k.includes(':') ? Buffer.from(k).toString('base64') : k, Origin: origin, Accept: 'application/json' };
    const today = texasDay(now()), walks: { line: string; day: string }[] = [];
    const from = new Date(now() - BACK_DAYS * 86_400_000).toISOString();
    for (let page = 1; ; page++) {
      if (page > MOST_PAGES) throw new Error('zInspector has more reports than expected');
      // Numbered pages: its "next" link is never followed.
      const url = `${BASE}/api/documents/?${new URLSearchParams({ completed: 'true', from_date: from, ordering: '-Date', page_size: String(PAGE), page: String(page) })}`;
      const res: Response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`zInspector HTTP ${res.status}`);
      const body = await res.json() as { results?: Doc[]; next?: string | null };
      if (!Array.isArray(body.results)) throw new Error('zInspector answered in another shape');
      for (const d of body.results) {
        const at = Date.parse(text(d.Date)), day = /^\d{4}-\d{2}-\d{2}$/.test(text(d.Date)) ? text(d.Date) : Number.isFinite(at) ? texasDay(at) : null;
        const line = [d.PropertyAddress, d.PropertyName].map(text).find((x) => streetKey(x));
        if (day && day <= today && line && isVacantWalk(d)) walks.push({ line, day });
      }
      if (!body.next || !body.results.length) break;
    }
    kept = { at: now(), key: k, walks };
  }

  return async (home, alone) => {
    const k = await key();
    if (!k) return null;
    if (!kept || kept.key !== k || now() - kept.at > KEEP_MS) {
      if (now() - failed < REST_MS) throw new Error('zInspector did not answer a moment ago');
      await (asking ??= report(k).catch((err) => { failed = now(); throw err; }).finally(() => { asking = null; }));
    }
    const mine = kept!.walks.filter(({ line }) => {
      const place = placeOf(line);
      return runsOn(home, line) || samePlace(home, alone && !place.zip && !place.city ? { ...place, city: home.city, zip: home.zip } : place);
    });
    return [...new Set(mine.map((w) => w.day))].sort().reverse();
  };
}
