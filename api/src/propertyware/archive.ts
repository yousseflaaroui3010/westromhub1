// Propertyware -> a permanent, read-only copy in this project's private Postgres.
//
// Why: Rentvine replaced Propertyware in November 2026. Owner statements before
// that month can only be explained (and proven) from Propertyware's ledgers, and
// they vanish with the subscription. So every owner- and lease-money record is
// copied once, then refreshed weekly while the key still works.
//
// This project's OWN Propertyware key: three app_secret rows
// ('propertyware_client_id', 'propertyware_client_secret',
// 'propertyware_system_id'), never a variable or git, never borrowed from any
// other app. Every request is a GET. Redirects are refused, so the key headers
// never go to another host. One request every PACE_MS; 429/5xx back off;
// 403 on one list is recorded and the others go on (the key may not read it;
// the list is tried again each run, so granting the permission is enough);
// 401 stops the run.
//
// Stored as Propertyware sent it (one row per record id per list), minus the
// fields a statement never needs: SSNs, bank account and routing numbers, card
// numbers, tax ids, birth dates, vendors' account numbers. When a stored record
// changes, its previous body is kept in pw_record_change (evidence is never
// overwritten). Transaction lists are read one calendar year at a time, so a run
// resumes where it stopped after a deploy or a crash.
import { createHash } from 'node:crypto';
import type { Sql } from '../db';

export const BASE_URL = 'https://api.propertyware.com/pw/api/rest/v1';
export const PAGE_SIZE = 500;
export const PACE_MS = 250;
export const FIRST_YEAR = 2000;
const MAX_PAGES = 400; // per segment: a guard against a list that never ends, not a target
const LOCK_MS = 3 * 3600_000;
export const REFRESH_EVERY_MS = 7 * 24 * 3600_000;

export interface PropertywareCreds { clientId: string; clientSecret: string; systemId: string }
type Obj = Record<string, unknown>;

/** A list to copy. `window` names the date filters of a list read year by year. */
export interface ListSpec { kind: string; path: string; params?: Record<string, string>; window?: [string, string] }

const POST: [string, string] = ['postDateStart', 'postDateEnd'];
export const LISTS: ListSpec[] = [
  { kind: 'portfolio', path: '/portfolios', params: { includeDeactivated: 'true', includeCustomFields: 'true', includeBalances: 'true' } },
  { kind: 'building', path: '/buildings', params: { includeDeactivated: 'true', includeCustomFields: 'true' } },
  { kind: 'lease', path: '/leases', params: { includeCustomFields: 'true', includeOtherBalances: 'true' } },
  { kind: 'gl_account', path: '/accounting/glaccounts', params: { includeDeactivated: 'true' } },
  { kind: 'vendor', path: '/vendors', params: { includeCustomFields: 'true' } },
  { kind: 'work_order', path: '/workorders', params: { includeCustomFields: 'true' } },
  { kind: 'general_ledger', path: '/accounting/generalledger', window: POST },
  { kind: 'owner_contribution', path: '/accounting/ownercontributions', window: POST },
  { kind: 'owner_draw', path: '/accounting/ownerdraws', window: POST },
  { kind: 'bill', path: '/bills', window: ['billDateStart', 'billDateEnd'] },
  { kind: 'bill_payment', path: '/bills/payments', window: ['paymentDateStart', 'paymentDateEnd'] },
  { kind: 'vendor_check', path: '/bills/vendorchecks', window: POST },
  { kind: 'lease_charge', path: '/leases/charges', window: POST },
  { kind: 'lease_payment', path: '/leases/payments', window: POST },
  { kind: 'lease_refund', path: '/leases/refunds', window: POST },
  { kind: 'lease_credit_memo', path: '/leases/creditmemos', window: POST },
  { kind: 'lease_adjustment', path: '/leases/adjustments', window: POST },
  { kind: 'lease_discount', path: '/leases/discounts', window: POST },
  { kind: 'lease_journal_entry', path: '/leases/journalentries', window: POST },
];

/**
 * Documents: the file list only (names, types, what they belong to); the files
 * themselves are a later step, once their total size is known. Propertyware
 * lists documents one record at a time ("entity ID is not required for DESKTOP
 * and OTHER" only; any other type without an id is HTTP 400), so each copied
 * record of `from` is one segment, listed once that list is copied in full.
 */
export const DOC_SOURCES: { type: string; from?: string }[] = [
  { type: 'OTHER' },
  { type: 'PORTFOLIO', from: 'portfolio' },
  { type: 'BUILDING', from: 'building' },
  { type: 'LEASE', from: 'lease' },
  { type: 'BILL', from: 'bill' },
  { type: 'BILL_PAYMENT', from: 'bill_payment' },
  { type: 'WORK_ORDER', from: 'work_order' },
  { type: 'VENDOR', from: 'vendor' },
];
const docSpec = (type: string): ListSpec => ({ kind: 'doc_' + type.toLowerCase(), path: '/docs', params: { entityType: type } });

export const PW_SCHEMA = `
CREATE TABLE IF NOT EXISTS pw_record (
  kind           text NOT NULL,
  id             text NOT NULL,
  body           jsonb NOT NULL,
  sha256         text NOT NULL,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  changed_at     timestamptz,
  PRIMARY KEY (kind, id)
);
CREATE TABLE IF NOT EXISTS pw_record_change (
  kind         text NOT NULL,
  id           text NOT NULL,
  body         jsonb NOT NULL,
  sha256       text NOT NULL,
  replaced_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pw_record_change_key ON pw_record_change (kind, id);
-- For an owner's months (months.ts): payments by lease, owner draws by portfolio, leases by building.
CREATE INDEX IF NOT EXISTS pw_record_payment_lease ON pw_record ((body->>'leaseID')) WHERE kind = 'lease_payment';
CREATE INDEX IF NOT EXISTS pw_record_owner_portfolio ON pw_record ((body->>'portfolioID')) WHERE kind IN ('owner_draw', 'owner_contribution');
CREATE INDEX IF NOT EXISTS pw_record_lease_building ON pw_record ((body->>'buildingID')) WHERE kind = 'lease';
CREATE TABLE IF NOT EXISTS pw_segment (
  kind         text NOT NULL,
  win          text NOT NULL,
  status       text NOT NULL CHECK (status IN ('done', 'refused', 'error')),
  rows         integer NOT NULL DEFAULT 0,
  pages        integer NOT NULL DEFAULT 0,
  error        text,
  finished_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, win)
);
DELETE FROM pw_segment WHERE kind LIKE 'doc\\_%' AND kind <> 'doc_other' AND win = 'all';
CREATE TABLE IF NOT EXISTS pw_archive_state (
  id                smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  locked_until      timestamptz,
  complete_at       timestamptz,
  last_refresh_at   timestamptz,
  last_run_at       timestamptz,
  last_result       text
);
`;

// Never stored: what a statement does not need and a leak would hurt.
const DROP_KEY = /ssn|socialsecurity|bankaccountnumber|routingnumber|creditcard|taxid|birthdate|driverslicense/i;

/** A copy of `value` without the sensitive keys (any depth). */
export function redact(value: unknown, kind = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => redact(v, kind));
  if (!value || typeof value !== 'object') return value;
  const out: Obj = {};
  for (const [k, v] of Object.entries(value as Obj)) {
    if (DROP_KEY.test(k)) continue;
    if (kind === 'vendor' && k === 'accountNumber') continue;
    out[k] = redact(v, kind);
  }
  return out;
}

/** JSON with sorted keys, so the same record always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value as Obj).sort().map((k) => JSON.stringify(k) + ':' + canonical((value as Obj)[k])).join(',') + '}';
  }
  return JSON.stringify(value ?? null);
}

export class PropertywareError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'PropertywareError'; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Paced, read-only client: GET only, one request at a time, no redirects. */
export function propertywareClient(creds: PropertywareCreds, fetchImpl: typeof fetch = fetch, pace = PACE_MS) {
  const headers = {
    'x-propertyware-client-id': creds.clientId,
    'x-propertyware-client-secret': creds.clientSecret,
    'x-propertyware-system-id': creds.systemId,
    Accept: 'application/json',
  };
  let last = 0;
  let requests = 0;
  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
      const wait = last + pace - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      requests += 1;
      const res = await fetchImpl(`${BASE_URL}${path}?${new URLSearchParams(params)}`, {
        method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) return res.json();
      if (res.status >= 300 && res.status < 400) throw new PropertywareError(res.status, `Propertyware redirected ${path}; refused`);
      if (res.status === 401) throw new PropertywareError(401, 'Propertyware rejected the key');
      if (res.status === 403) throw new PropertywareError(403, `the key may not read ${path}`);
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 120) * 1000 : pace * 8 * attempt);
        continue;
      }
      throw new PropertywareError(res.status, `Propertyware HTTP ${res.status} on ${path}`);
    }
  }
  return { get, requests: () => requests };
}

export type PropertywareClient = ReturnType<typeof propertywareClient>;

const asRows = (answer: unknown): Obj[] => (Array.isArray(answer) ? (answer as Obj[]) : []);

/** Write one page: keep the old body of every record that changed, then upsert. */
export async function savePage(sql: Sql, kind: string, rows: Obj[]): Promise<number> {
  // One id once per page: Propertyware can list the same record twice in a page
  // (seen 2026-12-01 on lease charges), and one upsert may not touch a row twice.
  const byId = new Map<string, { id: string; body: Obj; sha256: string }>();
  for (const r of rows) {
    if (!r || r.id == null) continue;
    const body = redact(r, kind) as Obj;
    byId.set(String(r.id), { id: String(r.id), body, sha256: createHash('sha256').update(canonical(body)).digest('hex') });
  }
  const items = [...byId.values()];
  if (!items.length) return 0;
  const payload = sql.json(items as never);
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO pw_record_change (kind, id, body, sha256)
      SELECT r.kind, r.id, r.body, r.sha256
      FROM pw_record r JOIN jsonb_to_recordset(${payload}::jsonb) AS x(id text, sha256 text)
        ON r.kind = ${kind} AND r.id = x.id
      WHERE r.sha256 <> x.sha256`;
    await tx`
      INSERT INTO pw_record (kind, id, body, sha256)
      SELECT ${kind}, x.id, x.body, x.sha256 FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text, body jsonb, sha256 text)
      ON CONFLICT (kind, id) DO UPDATE SET
        body = EXCLUDED.body, sha256 = EXCLUDED.sha256, last_seen_at = now(),
        changed_at = CASE WHEN pw_record.sha256 <> EXCLUDED.sha256 THEN now() ELSE pw_record.changed_at END`;
  });
  return items.length;
}

/** Every page of one list with these filters. Throws past MAX_PAGES rather than stopping quietly. */
async function copyList(sql: Sql, pw: PropertywareClient, spec: ListSpec, filters: Record<string, string>) {
  let rows = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = asRows(await pw.get(spec.path, {
      ...(spec.params ?? {}), ...filters, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
    }));
    rows += await savePage(sql, spec.kind, batch);
    if (batch.length < PAGE_SIZE) return { rows, pages: page + 1 };
  }
  throw new Error(`${spec.path} listed more than ${MAX_PAGES} pages; stopped so nothing is cut silently`);
}

/** The segments of a full copy: one per list, or one per year for a dated list. */
export function segments(year: number): { spec: ListSpec; win: string; filters: Record<string, string> }[] {
  const out: { spec: ListSpec; win: string; filters: Record<string, string> }[] = [];
  for (const spec of LISTS) {
    if (!spec.window) { out.push({ spec, win: 'all', filters: {} }); continue; }
    for (let y = FIRST_YEAR; y <= year; y++) {
      out.push({ spec, win: String(y), filters: { [spec.window[0]]: `${y}-01-01`, [spec.window[1]]: `${y}-12-31` } });
    }
  }
  return out;
}

type Segment = { spec: ListSpec; win: string; filters: Record<string, string> };

/** The document segments: OTHER once, then one per copied record of each list copied in full. */
async function docSegments(sql: Sql, full: Set<string>): Promise<Segment[]> {
  const out: Segment[] = [];
  for (const src of DOC_SOURCES) {
    const spec = docSpec(src.type);
    if (!src.from) { out.push({ spec, win: 'all', filters: {} }); continue; }
    if (!full.has(src.from)) continue;
    const ids = await sql<{ id: string }[]>`SELECT id FROM pw_record WHERE kind = ${src.from} ORDER BY id`;
    for (const { id } of ids) out.push({ spec, win: id, filters: { entityId: id } });
  }
  return out;
}

export interface RunResult { mode: 'full' | 'refresh' | 'idle'; rows: number; requests: number; refused: string[]; errors: string[]; complete: boolean }

/**
 * One archive run. The first runs copy everything, resuming segment by segment;
 * once every segment is done, a run every REFRESH_EVERY_MS re-reads what
 * Propertyware changed since the last one (lastModifiedDateTimeStart).
 */
export async function archiveOnce(sql: Sql, creds: () => Promise<PropertywareCreds | null>, opts: {
  fetchImpl?: typeof fetch; pace?: number; now?: Date; log?: Pick<Console, 'log' | 'warn' | 'error'>;
} = {}): Promise<RunResult> {
  const log = opts.log ?? console;
  const now = opts.now ?? new Date();
  const idle: RunResult = { mode: 'idle', rows: 0, requests: 0, refused: [], errors: [], complete: false };
  const key = await creds();
  if (!key) return idle;
  await sql`INSERT INTO pw_archive_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
  const [state] = await sql<{ complete_at: Date | null; last_refresh_at: Date | null }[]>`
    UPDATE pw_archive_state SET locked_until = now() + ${LOCK_MS / 1000} * interval '1 second'
    WHERE id = 1 AND (locked_until IS NULL OR locked_until < now())
    RETURNING complete_at, last_refresh_at`;
  if (!state) return idle; // another worker holds the run
  const pw = propertywareClient(key, opts.fetchImpl, opts.pace);
  const result: RunResult = { mode: 'idle', rows: 0, requests: 0, refused: [], errors: [], complete: !!state.complete_at };
  try {
    // 1. Copy every segment not yet done. A list the key may not read is tried
    //    again each run (one request), so granting the permission later is enough.
    const done = await doneSegments(sql);
    const lists = segments(now.getUTCFullYear()).filter((seg) => !done.has(`${seg.spec.kind}|${seg.win}`));
    // Documents come after the lists, so the ids they are listed by are known.
    const docs = async () => (await docSegments(sql, fullyCopied(await doneSegments(sql), now)))
      .filter((seg) => !done.has(`${seg.spec.kind}|${seg.win}`));
    const pending = lists.length ? null : await docs();
    if (lists.length || pending?.length) {
      result.mode = 'full';
      const refusedNow = new Set<string>();
      const todo = async function* () {
        yield* lists;
        yield* (pending ?? await docs());
      };
      for await (const seg of todo()) {
        if (refusedNow.has(seg.spec.kind)) continue;
        try {
          const got = await copyList(sql, pw, seg.spec, seg.filters);
          result.rows += got.rows;
          await mark(sql, seg.spec.kind, seg.win, 'done', got.rows, got.pages, null);
        } catch (err) {
          if (err instanceof PropertywareError && err.status === 401) throw err;
          const refused = err instanceof PropertywareError && err.status === 403;
          if (refused) { refusedNow.add(seg.spec.kind); result.refused.push(seg.spec.kind); }
          else result.errors.push(`${seg.spec.kind} ${seg.win}: ${err instanceof Error ? err.message : 'error'}`);
          await mark(sql, seg.spec.kind, seg.win, refused ? 'refused' : 'error', 0, 0, err instanceof Error ? err.message : 'error');
        }
      }
      result.complete = await isComplete(sql, now);
      if (result.complete && !state.complete_at) await sql`UPDATE pw_archive_state SET complete_at = ${now} WHERE id = 1`;
      // The first pass that ends with nothing but refusals left starts the weekly refresh clock.
      if (!result.errors.length && !state.last_refresh_at) await sql`UPDATE pw_archive_state SET last_refresh_at = ${now} WHERE id = 1`;
    }
    // 2. Weekly: re-read what Propertyware changed, for every list copied in full.
    //    complete_at and last_refresh_at are written with `now` and compared with it: one clock.
    if (state.last_refresh_at && now.getTime() - state.last_refresh_at.getTime() >= REFRESH_EVERY_MS) {
      if (result.mode === 'idle') result.mode = 'refresh';
      const since = new Date(state.last_refresh_at.getTime() - 24 * 3600_000).toISOString().slice(0, 19);
      const full = fullyCopied(await doneSegments(sql), now);
      const before = result.errors.length;
      for (const spec of LISTS) {
        if (!full.has(spec.kind)) continue;
        try {
          result.rows += (await copyList(sql, pw, spec, { lastModifiedDateTimeStart: since })).rows;
        } catch (err) {
          if (err instanceof PropertywareError && err.status === 401) throw err;
          result.errors.push(`${spec.kind} refresh: ${err instanceof Error ? err.message : 'error'}`);
        }
      }
      if (result.errors.length === before) await sql`UPDATE pw_archive_state SET last_refresh_at = ${now} WHERE id = 1`;
    }
  } catch (err) {
    result.errors.push(err instanceof Error ? err.message : 'error');
  } finally {
    result.requests = pw.requests();
    const summary = `${result.mode}: ${result.rows} records, ${result.requests} requests` +
      (result.refused.length ? `, refused: ${result.refused.join(' ')}` : '') +
      (result.errors.length ? `, ${result.errors.length} error(s)` : '') + (result.complete ? ', complete' : '');
    await sql`UPDATE pw_archive_state SET locked_until = NULL, last_run_at = now(), last_result = ${summary.slice(0, 500)} WHERE id = 1`;
    if (result.mode !== 'idle') (result.errors.length ? log.error : log.log)(`[propertyware] archive ${summary}`);
    for (const e of result.errors.slice(0, 5)) log.warn(`[propertyware] ${e.slice(0, 200)}`);
  }
  return result;
}

async function doneSegments(sql: Sql): Promise<Set<string>> {
  const rows = await sql<{ kind: string; win: string }[]>`SELECT kind, win FROM pw_segment WHERE status = 'done'`;
  return new Set(rows.map((r) => `${r.kind}|${r.win}`));
}

/** The lists whose every segment is done. */
function fullyCopied(done: Set<string>, now: Date): Set<string> {
  const out = new Set(LISTS.map((l) => l.kind));
  for (const seg of segments(now.getUTCFullYear())) if (!done.has(`${seg.spec.kind}|${seg.win}`)) out.delete(seg.spec.kind);
  return out;
}

/**
 * Complete = every segment of every list is done, and the documents of every
 * copied record are listed. A list the key may not read keeps it incomplete.
 */
async function isComplete(sql: Sql, now: Date): Promise<boolean> {
  const done = await doneSegments(sql);
  const full = fullyCopied(done, now);
  if (full.size !== LISTS.length) return false;
  return (await docSegments(sql, full)).every((seg) => done.has(`${seg.spec.kind}|${seg.win}`));
}

async function mark(sql: Sql, kind: string, win: string, status: 'done' | 'refused' | 'error', rows: number, pages: number, error: string | null) {
  await sql`
    INSERT INTO pw_segment (kind, win, status, rows, pages, error) VALUES (${kind}, ${win}, ${status}, ${rows}, ${pages}, ${error})
    ON CONFLICT (kind, win) DO UPDATE SET status = EXCLUDED.status, rows = EXCLUDED.rows, pages = EXCLUDED.pages,
      error = EXCLUDED.error, finished_at = now()`;
}
