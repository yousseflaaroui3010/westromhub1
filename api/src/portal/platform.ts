// Westrom's staff platform (the repository Westrom_Security_Deposit) answers
// for the tools it already copies: LeadSimple, ClickUp, zInspector and
// RentEngine. Read only, with a key of our own (its docs/adr/0024). It sends
// counts, kinds, stages and days: no codes, no tenants' or staff names.
//
//   GET  /homes/{Rentvine unit id}   one home's progress
//   GET  /leads                      where each owner lead stands
//   POST /rent                       its own estimate for a home
//
// Every part says whether it was read and when. A part that was not read, or
// was read too long ago, is "not known" here, never "nothing there".

import { createHash, createHmac } from 'node:crypto';
import { texasDay } from './meld';
import { plainComment, type Showings } from './showings';

/** One LeadSimple process. `stage` is staff's own word for where it is: never for an owner. */
export interface Step { type: string; stage: string | null; number: number | null; of: number | null; opened: string | null; closed: string | null; done: number; open: number; lastDone: string | null }
export interface Task { list: string | null; status: string | null; done: string | null; subsDone: number; subsOpen: number }
export interface Inspection { kind: string | null; on: string }
/**
 * A home's progress. A part is null when it is not known now. `at`: when we asked; `asOf`: when the platform had read
 * each part itself, which is the age that counts. `unsure`: records that may be this home's.
 */
export interface Progress { at: number; asOf: { steps: number | null; tasks: number | null; inspections: number | null; showings: number | null }; steps: Step[] | null; tasks: Task[] | null; inspections: Inspection[] | null; showings: Showings | null | undefined; unsure: number }
export interface LeadStage { stage: string; state: string | null; lastContact: string | null; link: string | null }
export interface PlatformRent { cents: number; lowCents: number; highCents: number; homes: number }
export interface Platform {
  /** Null: no key yet, the platform's switch is off, or it does not manage that unit. Throws when it does not answer. */
  home(unit: string): Promise<Progress | null>;
  /** Where the lead with this email stands. Undefined: not known now (no key, no answer). Null: no lead there now by that email (one closed over 120 days ago is not told). */
  stages(emails: (string | null)[]): Promise<(LeadStage | null | undefined)[]>;
  rent(q: { address: string; zip: string; beds: number; baths: number | null; sqft: number | null }): Promise<PlatformRent | null>;
}

export const PLATFORM = 'https://westrom-deposit-production.up.railway.app/api/hooks/owner-site/v1';
const HOUR = 3600_000;
/** LeadSimple, ClickUp and zInspector are read all day there: older than this, something stopped. */
const OLD_MS = 36 * HOUR;
/** What is saved here is told until its own reading is this old, however often it was asked for. */
export const TOLD_MS = 48 * HOUR;
export const told = (asOf: number | null | undefined, now: number): boolean => typeof asOf === 'number' && now - asOf < TOLD_MS;
/** "The last 30 days" is said for a day. */
const SHOWINGS_OLD_MS = 24 * HOUR;
const REST_MS = 5 * 60_000;
/** One home that always fails is its own trouble; this many failures in a row are the platform's. */
const IN_A_ROW = 3;
const LEADS_MS = 10 * 60_000;

type Row = Record<string, unknown>;
const word = (v: unknown, most = 80) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : typeof v === 'number' ? String(v) : '') || null;
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const some = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export function staffPlatform(key: () => Promise<string | null>, fetchImpl: typeof fetch = fetch, now = () => Date.now()): Platform {
  // Homes, leads and rents rest apart: a slow answer at Jon's desk is not the homes' silence.
  const trouble = new Map<string, { row: number; until: number }>();
  let kept: { at: number; key: string; byMark: Map<string, LeadStage>; whole: boolean } | null = null;
  let asking: Promise<void> | null = null;

  /** Null: it answered, and has nothing for us (404: the switch there is off, or not a home it manages). */
  async function ask(k: string, path: string, body?: object, ms = 15_000): Promise<Row | null> {
    const kind = path.split('/')[1], t = trouble.get(kind) ?? { row: 0, until: 0 };
    trouble.set(kind, t);
    if (now() < t.until) throw new Error('The staff platform did not answer a moment ago');
    try {
      const res = await fetchImpl(`${PLATFORM}${path}`, {
        method: body ? 'POST' : 'GET', headers: { 'X-Site-Key': k, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(ms) });
      if (res.status === 429) t.row = IN_A_ROW;
      const answer = res.ok || res.status === 404 ? await res.json() as Row : null;
      // Its own "not found" says why; the hosting's, while the platform is down, is no answer.
      if (!answer || (res.status === 404 && typeof answer.detail !== 'string')) throw new Error(`The staff platform answered ${res.status}`);
      t.row = 0;
      return res.status === 404 ? null : answer;
    } catch (err) {
      t.row++;
      if (t.row >= IN_A_ROW) { t.row = 0; t.until = now() + REST_MS; }
      throw err;
    }
  }

  /** A part's items, or null when it was not read, or too long ago. */
  function items(v: unknown, old = OLD_MS): { rows: Row[]; unsure: number; asOf: number } | null {
    const p = v as Row | null | undefined, at = typeof p?.asOf === 'string' ? Date.parse(p.asOf) : NaN;
    if (!p || p.read !== true || !Array.isArray(p.items) || !(now() - at < old)) return null;
    return { rows: p.items.filter((x): x is Row => !!x && typeof x === 'object'), unsure: count(p.unsure), asOf: at };
  }

  function showingsOf(v: unknown): Showings | null | undefined {
    const p = items(v, SHOWINGS_OLD_MS);
    if (!p) return undefined;
    const r = p.rows[0];
    if (!r && p.unsure) return undefined; // a listing that may be this home's: not "none"
    if (!r || !/^available$/i.test(word(r.status) ?? '')) return null;
    const price = some(r.priceCents), first = some(r.firstPriceCents), since = day(r.since), changed = day(r.priceChanged);
    // A change from before this listing was another listing's.
    const moved = price !== null && first !== null && first !== price && changed !== null && (since === null || changed >= since);
    const seen = new Set<string>();
    return {
      priceCents: price, firstPriceCents: moved ? first : null, priceChanged: moved ? changed : null,
      done: count(r.done), upcoming: count(r.upcoming), applications: count(r.applications), days: typeof r.days === 'number' ? count(r.days) : null, since,
      comments: (Array.isArray(r.comments) ? r.comments as Row[] : []).flatMap((c) => {
        const text = plainComment(c?.text), on = day(c?.on);
        const id = createHash('sha256').update(`${on}|${text}`).digest('hex').slice(0, 24);
        if (!text || seen.has(id)) return [];
        seen.add(id);
        return [{ key: id, on, text }];
      }).slice(0, 30),
    };
  }

  async function leads(k: string): Promise<void> {
    // Somebody waits at a desk for this one.
    const r0 = (await ask(k, '/leads', undefined, 6000)) ?? {}, p = items(r0);
    if (!p) { kept = null; return; }
    const byMark = new Map<string, LeadStage>();
    // Open leads come first there: for someone in LeadSimple twice, the one still open stands.
    for (const r of p.rows) for (const m of Array.isArray(r.emailMarks) ? r.emailMarks : []) {
      if (typeof m === 'string' && !byMark.has(m)) byMark.set(m, {
        stage: word(r.stage) ?? 'No stage yet', state: word(r.state, 20), lastContact: typeof r.lastContact === 'string' && Date.parse(r.lastContact) ? texasDay(Date.parse(r.lastContact)) : null,
        link: typeof r.link === 'string' && /^https:\/\/app\.leadsimple\.com\//.test(r.link) ? r.link : null });
    }
    kept = { at: now(), key: k, byMark, whole: !count((r0 as Row).more) };
  }

  return {
    async home(unit) {
      const k = await key();
      if (!k || !/^\d{1,12}$/.test(unit)) return null;
      const r = await ask(k, `/homes/${unit}`);
      if (!r) return null;
      const steps = items(r.processes), tasks = items(r.tasks), seen = items(r.inspections);
      return {
        at: now(),
        asOf: { steps: steps?.asOf ?? null, tasks: tasks?.asOf ?? null, inspections: seen?.asOf ?? null, showings: items(r.showings, SHOWINGS_OLD_MS)?.asOf ?? null },
        steps: steps && steps.rows.flatMap((s) => { const type = word(s.type); return type ? [{ type, stage: word(s.stage), number: some(s.stageNumber), of: some(s.stages), opened: day(s.opened), closed: day(s.closed), done: count(s.tasksDone), open: count(s.tasksOpen), lastDone: day(s.lastDone) }] : []; }),
        tasks: tasks && tasks.rows.map((t) => ({ list: word(t.list), status: word(t.status), done: day(t.done), subsDone: count(t.subtasksDone), subsOpen: count(t.subtasksOpen) })),
        inspections: seen && seen.rows.flatMap((i) => { const on = day(i.on); return on ? [{ kind: word(i.kind, 20), on }] : []; }).sort((a, b) => b.on.localeCompare(a.on)),
        showings: showingsOf(r.showings),
        unsure: (steps?.unsure ?? 0) + (tasks?.unsure ?? 0) + (seen?.unsure ?? 0),
      };
    },

    async stages(emails) {
      const k = await key();
      if (!k || !emails.some(Boolean)) return emails.map(() => undefined);
      if (!kept || kept.key !== k || now() - kept.at > LEADS_MS) {
        asking ??= leads(k).finally(() => { asking = null; });
        // The desk opens without it: a stage is extra.
        await asking.catch((err) => { if (kept && now() - kept.at > HOUR) kept = null; console.warn(`[platform] leads: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`); });
      }
      return emails.map((e) => (!kept || !e ? undefined : kept.byMark.get(createHmac('sha256', k).update(e.trim().toLowerCase()).digest('hex')) ?? (kept.whole ? null : undefined)));
    },

    async rent(q) {
      const k = await key();
      if (!k) return null;
      const r = await ask(k, '/rent', { address: q.address, zip: q.zip, beds: q.beds, baths: q.baths, sqft: q.sqft }, 8000);
      const cents = some(r?.cents), lowCents = some(r?.lowCents), highCents = some(r?.highCents);
      return cents && lowCents && highCents ? { cents, lowCents, highCents, homes: count(r!.homes) } : null;
    },
  };
}

/* ---------------- What an owner may read of it ---------------- */

export type Floor = 'moveout' | 'ready' | 'market' | 'movein';
export interface OwnerStep { floor: Floor; number: number | null; of: number | null; tasks: number; opened: string | null; closed: string | null; lastDone: string | null }

// Only these four: an owner's home in a legal, renewal or office process is told by a person, not by this page
// (renewals: the outcome only, the owner's decision of 2026-12-01).
const FLOOR_OF: [RegExp, Floor][] = [[/^move[\s-]*outs?$/i, 'moveout'], [/^make[\s-]*readys?$|^turn(?:over)?s?$/i, 'ready'], [/^(?:marketing|leasing|listing)s?$/i, 'market'], [/^move[\s-]*ins?$/i, 'movein']];
export const floorOfStep = (type: string): Floor | null => FLOOR_OF.find(([r]) => r.test(type.trim()))?.[1] ?? null;

/** This turnover's steps, one for each floor, without staff's own words. `from`: the first day that counts. */
export function ownerSteps(p: Progress | undefined, from: string | null): OwnerStep[] {
  if (!p?.steps || !from) return [];
  const out = new Map<Floor, Step>();
  for (const s of p.steps) {
    const floor = floorOfStep(s.type), had = floor && out.get(floor);
    if (!floor || !s.opened || s.opened < from) continue;
    if (!had || (!s.closed && had.closed) || (!s.closed === !had.closed && s.opened > had.opened!)) out.set(floor, s);
  }
  return [...out].map(([floor, s]) => ({ floor, number: s.number, of: s.of, tasks: s.done, opened: s.opened, closed: s.closed, lastDone: s.lastDone }));
}
