// Owner portal API (/api/portal/*).
//
// Sign-in: email + a 6-digit code (10 minutes, 5 tries) sent by n8n through
// the same gateway secret the lead form uses. Who may sign in, and to what:
//   - a staff email domain (westromgroup.com): every portfolio;
//   - an email Rentvine lists on a portfolio's owner contact: those portfolios;
//   - an email an owner (or staff) added to a portfolio, e.g. their accountant.
// Anyone else gets the same answer and no email, so the form does not reveal
// who is an owner. Sessions: HttpOnly cookie scoped to /api/portal
// (SameSite=Lax; Secure behind HTTPS); only a SHA-256 of the token is stored.
// POSTs must carry an allowed Origin. Every portfolio read checks the role on
// THAT portfolio and cuts the data down by role (portal/view.ts).

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { timingSafeEqual } from 'node:crypto';
import type { Sql } from '../db';
import { apiError, logFailure } from '../http/errors';
import { getClientIp } from '../security/clientIp';
import type { CounterStore } from '../security/store';
import { permissions, type MemberRole, type Permission, type Role } from './access';
import { codeHash, newToken, normEmail, sixDigitCode, tokenHash } from './crypto';
import { imageType } from './image';
import { LEDGER_PAGE, ledgerPage, parseTx, summarize, type Tx } from './ledger';
import type { MeldFiles, MeldReader } from './meld';
import { mountRepairPhotos, shownPhotos } from './repairPhotos';
import type { Platform } from './platform';
import type { ShowingsReader } from './showings';
import { mountVacant, vacantChoices } from './vacant';
import type { WalksReader } from './walks';
import type { StreetView } from './streetview';
import type { County } from './county';
import { connector } from './connector';
import { mountLeads } from './leads';
import { MAX_REPORT } from './leadExtras';
import { askNow, asTyped, closeQuestion, DEFAULT_TEAM, isTopic, ourMailbox, stateOf, stuckQuestions, teamOf, type QuestionSender, type TeamMember } from './ask';
import { photoOf } from './photos';
import { addProgress, addVacant, buildPortfolio, catalog, fileList, freshenLists, inTurnover, loadLists, LISTS_VERSION, parseFile, recordFiles, RENTVINE_CDN, SNAPSHOT_VERSION, type CatalogEntry, type Estimator, type Lists, type PortfolioData, type RvApi } from './rentvine';

/** Rentvine object type of a bill (its attached invoices are listed under it). */
const BILL_TYPE = '5';
import { billFileLabel, portfolioFileKind, turnFileLabel, viewFor } from './view';
import { propertywareMonths } from '../propertyware/months';
import { joinMonths } from './switchover';

export interface PortalDeps {
  sql: Sql;
  store: CounterStore;
  /** The Rentvine client, or null while no key is stored. */
  rentvine: () => Promise<(RvApi & { download(path: string): Promise<{ bytes: ArrayBuffer; type: string }> }) | null>;
  estimate: Estimator | null;
  /** Sends the sign-in code (n8n). Null: sign-in cannot send codes (logged). */
  sendCode: ((to: { email: string; name: string | null }, code: string) => Promise<void>) | null;
  /** Emails an owner's question to the person who answers it (n8n). Null: questions cannot be sent. */
  sendQuestion?: QuestionSender | null;
  /** Email domains that are Westrom Group staff. Default: westromgroup.com. */
  staffDomains?: string[];
  /** The street picture of an address (Google Street View), for homes Rentvine has no picture of. */
  streetView?: StreetView | null;
  /** Maintenance requests per home (PropertyMeld); null while it is not set up. */
  melds?: MeldReader | null;
  /** The county's public property file, for lead pages (null: facts are typed by hand). */
  county?: County | null;
  /** Showings of a home on the market (RentEngine), and the days an empty one was checked (zInspector). */
  showings?: ShowingsReader | null;
  walks?: WalksReader | null;
  /** The staff platform: progress, inspections, lead stages and its rent (null: not set up). */
  platform?: Platform | null;
  /** A repair's photos in Property Meld, for staff to choose from. */
  meldFiles?: MeldFiles | null;
  /** Our public address, for the Claude connector. */
  site?: string;
  /** Keep Rentvine's lists warm in the background (off in tests). */
  warm?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const COOKIE = 'wg_portal';
const SESSION_DAYS = 14;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;
const LISTS_FRESH_MS = 6 * 3600_000;
const SNAPSHOT_FRESH_MS = 24 * 3600_000;
/** A home changing tenants is read again within the hour. */
const TURN_FRESH_MS = 55 * 60_000;
/** After a read that failed, the saved page serves on; the next try waits this long. */
const AFTER_ERROR_MS = 10 * 60_000;
/** A read that has said 'building' this long, and is not running here, died with its process (a deploy or a crash). */
const BUILD_STUCK_MS = 5 * 60_000;
const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_UPLOAD = 8 * 1024 * 1024;



interface User { id: string; email: string; name: string; staff: boolean }
type Env = { Variables: { user: User | null } };

const PERMS_OF = (role: Role | null) => [...permissions(role)];

export { imageType };

export function portalRoutes(deps: PortalDeps) {
  const { sql, store } = deps;
  // Pictures read through the Rentvine API (not the CDN), kept in memory so a page view costs no extra Rentvine calls.
  const photoCache = new Map<string, { bytes: ArrayBuffer; type: string }>();
  const now = deps.now ?? Date.now;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const staffDomains = (deps.staffDomains ?? ['westromgroup.com']).map((d) => d.toLowerCase());
  const isStaff = (email: string) => staffDomains.some((d) => email.endsWith(`@${d}`));
  const app = new Hono<Env>();

  const audit = (c: Context, action: string, userId: string | null, portfolioId: string | null = null, detail: string | null = null) =>
    sql`INSERT INTO portal_audit (user_id, action, portfolio_id, detail, ip) VALUES (${userId}, ${action}, ${portfolioId}, ${detail?.slice(0, 200) ?? null}, ${getClientIp(c)})`
      .catch(() => {});

  const limited = async (c: Context, name: string, key: string, max: number, windowMs: number) => {
    const { count } = await store.hit(`rl:portal-${name}:${key}`, windowMs);
    return count > max ? apiError(c, 429, 'rate_limited', 'Too many tries. Please wait a few minutes and try again.') : null;
  };

  // A POST from a page must say where it came from; the CORS check already rejected unknown origins.
  app.use('*', async (c, next) => {
    if (c.req.method === 'POST' && !c.req.header('Origin')) return apiError(c, 403, 'origin_required', 'Not allowed.');
    return next();
  });
  // A home's picture, or a repair's (staff), may be up to 8 MB, a lead's sales report 10; everything else is a small form.
  const PHOTO_POST = /^\/api\/portal\/portfolios\/\d{1,12}\/(photo\/\d{1,12}|repairs\/\d{1,15}\/photos\/\d{1,15})$/;
  const small = bodyLimit({ maxSize: 8 * 1024, onError: (c) => apiError(c, 413, 'payload_too_large', 'Request too large.') });
  const photoSized = bodyLimit({ maxSize: MAX_UPLOAD, onError: (c) => apiError(c, 413, 'payload_too_large', 'That picture is too large. Please use one under 8 MB.') });
  const REPORT_POST = /^\/api\/portal\/leads\/[0-9a-f-]{36}\/report$/;
  const reportSized = bodyLimit({ maxSize: MAX_REPORT, onError: (c) => apiError(c, 413, 'payload_too_large', 'That file is too large. A report can be 10 MB at most.') });
  app.use('*', (c, next) => (c.req.method !== 'POST' ? small : PHOTO_POST.test(c.req.path) ? photoSized : REPORT_POST.test(c.req.path) ? reportSized : small)(c, next));

  // Who is signed in (or null).
  app.use('*', async (c, next) => {
    c.set('user', null);
    const token = getCookie(c, COOKIE);
    if (token && token.length <= 100) {
      const rows = await sql<User[]>`
        SELECT u.id::text AS id, u.email, u.name, u.staff FROM portal_session s JOIN portal_user u ON u.id = s.user_id
        WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > ${new Date(now())} AND u.disabled_at IS NULL`;
      // Staff is the email's domain, checked on every request (not a stored flag).
      c.set('user', rows[0] ? { ...rows[0], staff: isStaff(rows[0].email) } : null);
    }
    return next();
  });

  const secure = (c: Context) => c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';

  async function startSession(c: Context, userId: string) {
    const token = newToken();
    await sql`INSERT INTO portal_session (token_hash, user_id, expires_at, ip)
              VALUES (${tokenHash(token)}, ${userId}, ${new Date(now() + SESSION_DAYS * 86_400_000)}, ${getClientIp(c)})`;
    // The same clock that wrote expires_at judges it (a test pins it; production is the real time).
    await sql`DELETE FROM portal_session WHERE expires_at < ${new Date(now())}`;
    setCookie(c, COOKIE, token, { path: '/api/portal', httpOnly: true, sameSite: 'Lax', secure: secure(c), maxAge: SESSION_DAYS * 86_400 });
  }

  async function json(c: Context): Promise<Record<string, unknown> | null> {
    try { const b = await c.req.json(); return b && typeof b === 'object' ? b as Record<string, unknown> : null; } catch { return null; }
  }

  async function roleOn(user: User | null, portfolioId: string): Promise<Role | null> {
    if (!user) return null;
    if (user.staff) return 'staff';
    const rows = await sql<{ role: MemberRole }[]>`SELECT role FROM portal_member WHERE portfolio_id = ${portfolioId} AND user_id = ${user.id}`;
    if (rows[0]) return rows[0].role;
    return (await owners()).byEmail.get(user.email)?.has(portfolioId) ? 'owner' : null;
  }

  // Rentvine's owner contacts by email, from the cached lists (rebuilt when the lists change).
  let ownerIndex: { at: number; byEmail: Map<string, Set<string>>; names: Map<string, string> } | null = null;
  async function owners() {
    const row = (await sql<{ data: Lists; fetched_at: Date }[]>`SELECT data, fetched_at FROM portal_cache WHERE name = 'lists'`)[0];
    if (!row) return { byEmail: new Map<string, Set<string>>(), names: new Map<string, string>() };
    if (ownerIndex && ownerIndex.at === row.fetched_at.getTime()) return ownerIndex;
    const emailOf = new Map(row.data.owners.filter((o) => o.email).map((o) => [o.contactId, o.email as string]));
    const byEmail = new Map<string, Set<string>>();
    const names = new Map<string, string>();
    for (const p of row.data.portfolios) {
      if (!p.active) continue;
      for (const ct of p.contacts) {
        const email = emailOf.get(ct.contactId);
        if (!email) continue;
        if (!byEmail.has(email)) byEmail.set(email, new Set());
        byEmail.get(email)!.add(p.id);
        if (ct.name) names.set(email, ct.name);
      }
    }
    ownerIndex = { at: row.fetched_at.getTime(), byEmail, names };
    return ownerIndex;
  }

  // ── Rentvine reads (one at a time per process) ──────────────────────────
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  /** `turning`: leases and listings from the last hour are wanted, not only the whole lists of the last six. */
  async function lists(api: RvApi, turning = false): Promise<Lists> {
    const cached = (await sql<{ data: Lists; fetched_at: Date }[]>`SELECT data, fetched_at FROM portal_cache WHERE name = 'lists'`)[0];
    if (cached && cached.data.listings && cached.data.v === LISTS_VERSION && now() - cached.fetched_at.getTime() < LISTS_FRESH_MS) {
      const at = cached.data.leasesAt ?? cached.fetched_at.getTime();
      if (!turning || now() - at < TURN_FRESH_MS) return cached.data;
      try {
        // A day earlier than the last read: Rentvine's day is not ours to the hour.
        const newer = { ...await freshenLists(api, cached.data, new Date(at - 86_400_000).toISOString().slice(0, 10)), leasesAt: now() };
        // fetched_at stays: the whole lists are still read again when their six hours are over.
        await sql`UPDATE portal_cache SET data = ${sql.json(newer as never)} WHERE name = 'lists' AND date_trunc('milliseconds', fetched_at) = ${cached.fetched_at}`;
        return newer;
      } catch (err) {
        console.error(`[portal] leases could not be refreshed, the saved ones serve: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`);
        return cached.data;
      }
    }
    const fresh = { ...await loadLists(api), leasesAt: now() };
    await sql`INSERT INTO portal_cache (name, data, fetched_at) VALUES ('lists', ${sql.json(fresh as never)}, now())
              ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
    await sql`INSERT INTO portal_cache (name, data, fetched_at) VALUES ('catalog', ${sql.json(catalog(fresh) as never)}, now())
              ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
    return fresh;
  }

  const building = new Set<string>();
  /** One of the two API copies reads a portfolio again, not both. */
  const claim = async (id: string) => (await sql`
    UPDATE portal_snapshot SET state = 'building', started_at = ${new Date(now())} WHERE portfolio_id = ${id}
      AND (state <> 'building' OR started_at IS NULL OR started_at < ${new Date(now() - BUILD_STUCK_MS)})`).count > 0;
  function rebuild(portfolioId: string, force = false) {
    if (building.has(portfolioId)) return;
    building.add(portfolioId);
    void (async () => {
      try {
        const read = await serial(async () => {
          const api = await deps.rentvine();
          if (!api) throw new Error('No Rentvine key is stored yet.');
          await sql`INSERT INTO portal_snapshot (portfolio_id, state, started_at) VALUES (${portfolioId}, 'building', now())
                    ON CONFLICT (portfolio_id) DO UPDATE SET state = 'building', started_at = now(), error = NULL`;
          if (force) await sql`UPDATE portal_cache SET fetched_at = to_timestamp(0) WHERE name = 'lists'`;
          const last = (await snapshot(portfolioId))?.data ?? null;
          // Staff's "Refresh from Rentvine" reads every home again; an hourly read keeps the quiet ones.
          const before = force ? null : last;
          const all = await lists(api, !!before && inTurnover(before));
          return { all, last, data: await buildPortfolio(api, all, portfolioId, deps.estimate, deps.melds ?? null, { county: deps.county ?? null, before, now: now() }) };
        });
        // Showings and visits come from other tools: nothing of Rentvine's waits for them.
        const vacant = await addVacant(read.data, read.all, { showings: deps.showings ?? null, walks: deps.walks ?? null, before: read.last, now: now() });
        const data = await addProgress(vacant, { platform: deps.platform ?? null, before: read.last, again: force, now: now() });
        await sql`UPDATE portal_snapshot SET state = 'ready', data = ${sql.json(data as never)}, fetched_at = now(), error = NULL WHERE portfolio_id = ${portfolioId}`;
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 200) : 'Rentvine could not be read.';
        console.error(`[portal] portfolio ${portfolioId} read failed: ${msg}`);
        await sql`UPDATE portal_snapshot SET state = 'error', error = ${msg} WHERE portfolio_id = ${portfolioId}`.catch(() => {});
      } finally {
        building.delete(portfolioId);
      }
    })();
  }

  // The account's transactions of the last 12 months, one sweep for everyone
  // (as the deposit dashboard's Owners read does). Each page waits its turn in
  // the Rentvine queue, so a portfolio being opened slips in between pages.
  let ledgerLoading = false;
  function refreshLedger() {
    if (ledgerLoading) return;
    ledgerLoading = true;
    void (async () => {
      try {
        const api = await deps.rentvine();
        if (!api) return;
        const since = new Date(now() - 366 * 86_400_000).toISOString().slice(0, 10);
        const byPortfolio = new Map<string, Tx[]>();
        const seen = new Set<string>(); // a new transaction shifts the pages: the same row can come twice
        let count = 0;
        for (let page = 1; ; page++) {
          if (page > 2000) throw new Error('more than 200,000 transactions in a year; stopped to be safe');
          const batch = await serial(() => ledgerPage(api, since, page));
          for (const r of batch) {
            const t = parseTx(r);
            if (!t || (t.id && seen.has(t.id))) continue;
            if (t.id) seen.add(t.id);
            const { portfolioId, ...tx } = t;
            byPortfolio.set(portfolioId, [...(byPortfolio.get(portfolioId) ?? []), tx]);
          }
          count += batch.length;
          if (batch.length < LEDGER_PAGE) break;
        }
        // A much shorter answer than last time is a fault, not a year without money: keep what we have.
        const before = Number((await sql<{ n: string | null }[]>`SELECT data->>'transactions' AS n FROM portal_cache WHERE name = 'ledger'`)[0]?.n ?? 0);
        if (count < before / 2) throw new Error(`only ${count} transactions came back (${before} last time); the saved ones are kept`);
        await sql.begin(async (tx) => {
          await tx`DELETE FROM portal_ledger`;
          for (const [id, rows] of byPortfolio) {
            await tx`INSERT INTO portal_ledger (portfolio_id, rows, fetched_at) VALUES (${id}, ${tx.json(rows as never)}, now())`;
          }
          await tx`INSERT INTO portal_cache (name, data, fetched_at) VALUES ('ledger', ${tx.json({ transactions: count, portfolios: byPortfolio.size } as never)}, now())
                   ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
        });
        console.log(`[portal] ledger read: ${count} transactions for ${byPortfolio.size} portfolios`);
      } catch (err) {
        console.error(`[portal] ledger read failed: ${err instanceof Error ? err.message.slice(0, 200) : 'error'}`);
      } finally {
        ledgerLoading = false;
      }
    })();
  }

  let catalogLoading = false;
  function refreshCatalog() {
    if (catalogLoading) return;
    catalogLoading = true;
    void serial(async () => {
      try { const api = await deps.rentvine(); if (api) await lists(api); }
      catch (err) { console.error(`[portal] catalog read failed: ${err instanceof Error ? err.message.slice(0, 200) : 'error'}`); }
      finally { catalogLoading = false; }
    });
  }

  // ── Sign in with an emailed code ───────────────────────────────────────
  const NEUTRAL = { ok: true, message: 'If that email is on file with Westrom Group, a 6-digit code is on its way. It works for 10 minutes.' };

  app.post('/login/start', async (c) => {
    const ipHit = await limited(c, 'code-ip', getClientIp(c), 10, 15 * 60_000); if (ipHit) return ipHit;
    const email = normEmail((await json(c))?.email);
    if (!email) return apiError(c, 400, 'invalid', 'Enter a valid email.');
    const eHit = await limited(c, 'code-email', email, 5, 3600_000); if (eHit) return eHit;
    const idx = await owners();
    const member = (await sql`SELECT 1 FROM portal_member m JOIN portal_user u ON u.id = m.user_id WHERE u.email = ${email} AND u.disabled_at IS NULL LIMIT 1`).length > 0;
    const allowed = isStaff(email) || idx.byEmail.has(email) || member;
    if (!allowed) { await audit(c, 'code_not_on_file', null, null, email); return c.json(NEUTRAL); }
    const disabled = (await sql`SELECT 1 FROM portal_user WHERE email = ${email} AND disabled_at IS NOT NULL`).length > 0;
    if (disabled) { await audit(c, 'code_disabled', null, null, email); return c.json(NEUTRAL); }
    const code = sixDigitCode();
    await sql`INSERT INTO portal_code (email, code_hash, expires_at, attempts) VALUES (${email}, ${codeHash(email, code)}, ${new Date(now() + CODE_MINUTES * 60_000)}, 0)
              ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, created_at = now()`;
    if (!deps.sendCode) { console.error('[portal] no code sender configured (N8N_LEAD_WEBHOOK_BASE / gateway secret)'); return c.json(NEUTRAL); }
    try {
      await deps.sendCode({ email, name: idx.names.get(email) ?? null }, code);
      await audit(c, 'code_sent', null, null, email);
    } catch (err) {
      console.error(`[portal] sending the sign-in code failed: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}`);
      await audit(c, 'code_send_failed', null, null, email);
    }
    return c.json(NEUTRAL);
  });

  app.post('/login/verify', async (c) => {
    const ipHit = await limited(c, 'verify-ip', getClientIp(c), 20, 15 * 60_000); if (ipHit) return ipHit;
    const b = await json(c);
    const email = normEmail(b?.email);
    const code = typeof b?.code === 'string' ? b.code.replace(/\s+/g, '') : '';
    const wrong = () => apiError(c, 401, 'bad_code', 'That code is not right or has expired. Ask for a new one.');
    if (!email || !/^\d{6}$/.test(code)) return wrong();
    const row = (await sql<{ code_hash: string; expires_at: Date; attempts: number }[]>`
      UPDATE portal_code SET attempts = attempts + 1 WHERE email = ${email} RETURNING code_hash, expires_at, attempts`)[0];
    if (!row || row.expires_at.getTime() < now() || row.attempts > CODE_TRIES) { await audit(c, 'code_rejected', null, null, email); return wrong(); }
    const a = Buffer.from(row.code_hash), e = Buffer.from(codeHash(email, code));
    if (a.length !== e.length || !timingSafeEqual(a, e)) { await audit(c, 'code_wrong', null, null, email); return wrong(); }
    await sql`DELETE FROM portal_code WHERE email = ${email}`;
    const name = (await owners()).names.get(email) ?? email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
    const user = (await sql<{ id: string; disabled: boolean }[]>`
      INSERT INTO portal_user (email, name, staff) VALUES (${email}, ${name.slice(0, 80)}, ${isStaff(email)})
      ON CONFLICT (email) DO UPDATE SET staff = EXCLUDED.staff RETURNING id::text, (disabled_at IS NOT NULL) AS disabled`)[0];
    if (user.disabled) return wrong();
    await startSession(c, user.id);
    await audit(c, 'login', user.id);
    return c.json({ ok: true });
  });

  app.post('/logout', async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await sql`DELETE FROM portal_session WHERE token_hash = ${tokenHash(token)}`;
    deleteCookie(c, COOKIE, { path: '/api/portal' });
    return c.json({ ok: true });
  });

  app.get('/me', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ user: null });
    const names = new Map(((await sql<{ data: CatalogEntry[] }[]>`SELECT data FROM portal_cache WHERE name = 'catalog'`)[0]?.data ?? []).map((e) => [e.id, e.name]));
    const mine = new Map<string, MemberRole>();
    if (!user.staff) {
      for (const id of (await owners()).byEmail.get(user.email) ?? []) mine.set(id, 'owner');
      for (const m of await sql<{ portfolio_id: string; role: MemberRole }[]>`SELECT portfolio_id, role FROM portal_member WHERE user_id = ${user.id} ORDER BY created_at`) {
        if (!mine.has(m.portfolio_id)) mine.set(m.portfolio_id, m.role);
      }
    }
    const portfolios = [...mine].map(([id, role]) => ({ id, role, name: names.get(id) ?? null }));
    return c.json({ user: { email: user.email, name: user.name, staff: user.staff }, portfolios });
  });

  // ── Staff: every portfolio in Rentvine ──────────────────────────────────
  app.get('/catalog', async (c) => {
    const user = c.get('user');
    if (!user) return apiError(c, 401, 'signed_out', 'Please sign in.');
    if (!user.staff) return apiError(c, 403, 'forbidden', 'Not allowed.');
    const row = (await sql<{ data: CatalogEntry[]; fetched_at: Date }[]>`SELECT data, fetched_at FROM portal_cache WHERE name = 'catalog'`)[0];
    if (!row || now() - row.fetched_at.getTime() > LISTS_FRESH_MS || (row.data.length > 0 && row.data[0].photos === undefined)) refreshCatalog();
    return c.json({ state: row ? 'ready' : 'loading', fetchedAt: row?.fetched_at ?? null, portfolios: row?.data ?? [] });
  });

  // ── One portfolio ───────────────────────────────────────────────────────
  // Rentvine portfolio ids are numbers.
  const idOk = (id: string) => /^\d{1,12}$/.test(id);

  async function snapshot(id: string) {
    return (await sql<{ state: string; data: PortfolioData | null; error: string | null; started_at: Date | null; fetched_at: Date | null }[]>`
      SELECT state, data, error, started_at, fetched_at FROM portal_snapshot WHERE portfolio_id = ${id}`)[0] ?? null;
  }

  async function gate(c: Context, need: Permission) {
    const user = c.get('user') as User | null;
    const id = c.req.param('id') ?? '';
    if (!user) return { fail: apiError(c, 401, 'signed_out', 'Please sign in.') };
    if (!idOk(id)) return { fail: apiError(c, 404, 'not_found', 'Not found.') };
    const role = await roleOn(user, id);
    if (!role) { await audit(c, 'denied', user.id, id); return { fail: apiError(c, 403, 'not_yours', 'This portfolio is not on your account.') }; }
    if (!permissions(role).has(need)) return { fail: apiError(c, 403, 'forbidden', 'Your access does not include this.') };
    return { user, id, role };
  }

  app.get('/portfolios/:id', async (c) => {
    // Any role on this portfolio may open it (an accountant has no homes:view);
    // what each role sees is cut down by viewFor.
    const user = c.get('user');
    const id = c.req.param('id');
    if (!user) return apiError(c, 401, 'signed_out', 'Please sign in.');
    if (!idOk(id)) return apiError(c, 404, 'not_found', 'Not found.');
    const role = await roleOn(user, id);
    if (!role) { await audit(c, 'denied', user.id, id); return apiError(c, 403, 'not_yours', 'This portfolio is not on your account.'); }
    // Staff can see the page exactly as an owner or accountant would (?as=owner), to show it.
    const as = c.req.query('as');
    const preview = role === 'staff' && (as === 'owner' || as === 'accountant') ? as : null;
    const shown: Role = preview ?? role;
    const snap = await snapshot(id);
    const stuck = snap?.state === 'building' && !building.has(id) && (!snap.started_at || now() - snap.started_at.getTime() > BUILD_STUCK_MS);
    const reading = snap?.state === 'building' && !stuck;
    if (!snap?.data) {
      if (!reading) rebuild(id);
      return c.json({ state: snap?.state === 'error' ? 'error' : 'building', error: snap?.state === 'error' ? snap.error : null, role: shown, permissions: PERMS_OF(shown), preview });
    }
    const old = !!snap.fetched_at && (now() - snap.fetched_at.getTime() > (inTurnover(snap.data) ? TURN_FRESH_MS : SNAPSHOT_FRESH_MS) || snap.data.v !== SNAPSHOT_VERSION);
    const failed = snap.state === 'error' && !!snap.started_at && now() - snap.started_at.getTime() < AFTER_ERROR_MS;
    let refreshing = reading;
    if (stuck || (!reading && !failed && old)) {
      // Not ours to read: the other copy has just started. Fresh facts are on their way either way.
      if (await claim(id)) rebuild(id);
      refreshing = true;
    }
    // The page asks again while it is being read: that is one visit. We check it ourselves, so `again` alone hides nothing.
    const action = preview ? `preview_${preview}` : 'view';
    const same = c.req.query('again') === '1' && (await sql`
      SELECT 1 FROM portal_audit WHERE user_id = ${user.id} AND portfolio_id = ${id} AND action = ${action} AND at > now() - interval '15 minutes' LIMIT 1`).length > 0;
    if (!same) await audit(c, action, user.id, id);
    const ledgerMeta = (await sql<{ fetched_at: Date }[]>`SELECT fetched_at FROM portal_cache WHERE name = 'ledger'`)[0];
    if (!ledgerMeta || now() - ledgerMeta.fetched_at.getTime() > LISTS_FRESH_MS) refreshLedger();
    const txs = (await sql<{ rows: Tx[] }[]>`SELECT rows FROM portal_ledger WHERE portfolio_id = ${id}`)[0]?.rows;
    const ledger = ledgerMeta ? summarize(txs ?? [], now()) : null;
    const added = new Map((await sql<{ home_id: string; at: number }[]>`
      SELECT home_id, extract(epoch FROM uploaded_at)::bigint AS at FROM portal_photo WHERE portfolio_id = ${id}`).map((r) => [r.home_id, Number(r.at)]));
    // Months before the move to Rentvine come from Westrom's copy of Propertyware (money roles only).
    let explained = ledger?.explained;
    if (ledger && PERMS_OF(shown).includes('money:view')) {
      const pw = (h: { address: string; city: string; zip: string; importKey?: string | null }, multi: boolean) => ({ address: h.address, city: h.city, zip: h.zip, importKey: h.importKey, multi });
      try {
        const all = (await sql<{ data: Lists }[]>`SELECT data FROM portal_cache WHERE name = 'lists'`)[0]?.data;
        const unitsOf = new Map<string, number>();
        for (const u of all?.units ?? []) unitsOf.set(u.propertyId, (unitsOf.get(u.propertyId) ?? 0) + 1);
        const others = (all?.properties ?? []).filter((p) => p.portfolioId !== id).map((p) => pw(p, (unitsOf.get(p.id) ?? 0) > 1));
        const older = await propertywareMonths(sql, snap.data.homes.map((h) => pw(h, h.units.length > 1)), ledger.explained.map((m) => m.month), others);
        explained = joinMonths(ledger.explained, older.months);
      } catch (e) {
        console.error('[portal] propertyware months:', e instanceof Error ? e.message.slice(0, 200) : 'error');
        explained = joinMonths(ledger.explained, [], true);
      }
    }
    const street = deps.streetView ? { none: new Set((await sql<{ home_id: string }[]>`SELECT home_id FROM portal_streetview WHERE portfolio_id = ${id}`).map((r) => r.home_id)) } : false as const;
    return c.json({
      state: refreshing ? 'refreshing' : 'ready', role: shown, permissions: PERMS_OF(shown), fetchedAt: snap.fetched_at, preview,
      notes: role === 'staff' && !preview ? snap.data.notes : [], portfolio: viewFor(snap.data, shown, now(), added, street, ledger, explained, await shownPhotos(sql, id), await vacantChoices(sql, id)),
    });
  });

  app.post('/portfolios/:id/refresh', async (c) => {
    const g = await gate(c, 'portfolio:any'); if ('fail' in g) return g.fail;
    rebuild(g.id, true);
    await audit(c, 'refresh', g.user.id, g.id);
    return c.json({ ok: true });
  });

  app.get('/portfolios/:id/photo/:home', async (c) => {
    const g = await gate(c, 'homes:view'); if ('fail' in g) return g.fail;
    const own = (await sql<{ bytes: Buffer; type: string }[]>`
      SELECT bytes, type FROM portal_photo WHERE portfolio_id = ${g.id} AND home_id = ${c.req.param('home')}`)[0];
    if (own) return c.body(new Uint8Array(own.bytes), 200, { 'Content-Type': own.type, 'Cache-Control': 'private, max-age=31536000, immutable' });
    const home = (await snapshot(g.id))?.data?.homes.find((h) => h.id === c.req.param('home'));
    if (!home) return apiError(c, 404, 'not_found', 'No photo.');
    const url = home.photoUrl;
    // Order: the listing's pictures, then the street picture (the outside of the
    // home), then a picture from the Files tab (which can be a repair photo).
    if (!url && home.photoFile?.kind !== 'listing' && deps.streetView) {
      const street = await streetPicture(c, g.id, home);
      if (street) return c.body(new Uint8Array(street.bytes), 200, { 'Content-Type': street.type, 'Cache-Control': 'private, no-store' });
    }
    const file = home.photoFile;
    if (!url && file && /^\d{1,12}$/.test(file.id)) {
      try {
        const key = `${file.kind}:${file.id}`;
        let hit = photoCache.get(key);
        if (!hit) {
          const api = await deps.rentvine();
          if (!api) return apiError(c, 503, 'unavailable', 'Photos are not available right now.');
          const got = await serial(() => api.download(file.kind === 'listing' ? `listings/files/${file.id}/preview` : `files/${file.id}/download`));
          const type = imageType(new Uint8Array(got.bytes));
          if (!type || got.bytes.byteLength > MAX_IMAGE) return apiError(c, 502, 'photo_failed', 'The photo did not load.');
          hit = { bytes: got.bytes, type };
          photoCache.set(key, hit);
          if (photoCache.size > 120) photoCache.delete(photoCache.keys().next().value!);
        }
        return c.body(hit.bytes, 200, { 'Content-Type': hit.type, 'Cache-Control': 'private, max-age=86400' });
      } catch (err) {
        logFailure(c, 'portal_photo', err);
        return apiError(c, 502, 'photo_failed', 'The photo did not load.');
      }
    }
    if (!url || !url.startsWith(RENTVINE_CDN)) return apiError(c, 404, 'not_found', 'No photo.');
    try {
      const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/^image\/(jpeg|png|webp|gif|avif)/.test(type)) return apiError(c, 502, 'photo_failed', 'The photo did not load.');
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength > MAX_IMAGE) return apiError(c, 502, 'photo_failed', 'The photo is too large.');
      return c.body(bytes, 200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
    } catch (err) {
      logFailure(c, 'portal_photo', err);
      return apiError(c, 502, 'photo_failed', 'The photo did not load.');
    }
  });

  // The street picture of a home, straight from Google each time: its terms do not
  // let us keep a copy. Only "Google has none" is remembered (for 30 days).
  async function streetPicture(c: Context, portfolioId: string, home: PortfolioData['homes'][number]): Promise<{ bytes: Uint8Array; type: string } | null> {
    const none = await sql`SELECT 1 FROM portal_streetview WHERE portfolio_id = ${portfolioId} AND home_id = ${home.id} AND checked_at > now() - interval '30 days'`;
    if (none.length) return null;
    const address = [home.address, home.city, [home.state || 'TX', home.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    try {
      const got = await deps.streetView!(address);
      if (got === 'off') return null;
      if (!got) await sql`INSERT INTO portal_streetview (portfolio_id, home_id, checked_at) VALUES (${portfolioId}, ${home.id}, now())
                          ON CONFLICT (portfolio_id, home_id) DO UPDATE SET checked_at = now()`;
      return got;
    } catch (err) {
      logFailure(c, 'portal_streetview', err);
      return null;
    }
  }

  // Staff add the home's real picture (the photo from the listing, Zillow or an
  // inspection) when Rentvine has none. The body is the image itself.
  app.post('/portfolios/:id/photo/:home', async (c) => {
    const g = await gate(c, 'portfolio:any'); if ('fail' in g) return g.fail;
    const homeId = c.req.param('home');
    if (!/^\d{1,12}$/.test(homeId) || !(await snapshot(g.id))?.data?.homes.some((h) => h.id === homeId)) return apiError(c, 404, 'not_found', 'Not found.');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const type = imageType(bytes);
    if (!type) return apiError(c, 400, 'not_an_image', 'Please choose a JPEG, PNG, WebP or GIF picture.');
    await sql`INSERT INTO portal_photo (portfolio_id, home_id, bytes, type, uploaded_by) VALUES (${g.id}, ${homeId}, ${Buffer.from(bytes)}, ${type}, ${g.user.id})
              ON CONFLICT (portfolio_id, home_id) DO UPDATE SET bytes = EXCLUDED.bytes, type = EXCLUDED.type, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`;
    await audit(c, 'photo_added', g.user.id, g.id, homeId);
    return c.json({ ok: true });
  });

  app.post('/portfolios/:id/photo/:home/remove', async (c) => {
    const g = await gate(c, 'portfolio:any'); if ('fail' in g) return g.fail;
    await sql`DELETE FROM portal_photo WHERE portfolio_id = ${g.id} AND home_id = ${c.req.param('home')}`;
    await audit(c, 'photo_removed', g.user.id, g.id, c.req.param('home'));
    return c.json({ ok: true });
  });

  mountVacant(app, { sql, snapshot, gate, audit });
  mountRepairPhotos(app, { sql, files: deps.meldFiles ?? null, now, snapshot, gate, audit, failed: logFailure });

  app.get('/portfolios/:id/files/:file', async (c) => {
    const g = await gate(c, 'documents:view'); if ('fail' in g) return g.fail;
    const data = (await snapshot(g.id))?.data;
    const wanted = c.req.param('file');
    // The portfolio's files, or a turnover file an owner may see (screening and ID files never are).
    const file = data?.files.find((f) => f.id === wanted && portfolioFileKind(f.name))
      ?? data?.homes.flatMap((h) => h.turnFiles ?? []).find((f) => f.id === wanted && turnFileLabel(f.name));
    if (!file || !/^\d{1,12}$/.test(file.id)) return apiError(c, 404, 'not_found', 'Not found.');
    const api = await deps.rentvine();
    if (!api) return apiError(c, 503, 'unavailable', 'Documents are not available right now.');
    try {
      const { bytes, type } = await serial(() => api.download(`files/${file.id}/download`));
      if (bytes.byteLength > 60 * 1024 * 1024) return apiError(c, 502, 'file_failed', 'The file is too large.');
      // A turnover file goes out under its label, never its stored name (it can carry the tenant's name).
      const fromTurn = !data?.files.some((f) => f.id === file.id);
      const ext = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? '';
      const shown = fromTurn ? `${turnFileLabel(file.name)!.label}${file.created ? ` ${file.created}` : ''}${ext}` : file.name;
      await audit(c, 'download', g.user.id, g.id, shown);
      const safe = shown.replace(/[^\w .()-]/g, '_').slice(0, 120) || 'document';
      return c.body(bytes, 200, {
        'Content-Type': /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safe}"`, 'Cache-Control': 'private, no-store',
      });
    } catch (err) {
      logFailure(c, 'portal_file', err);
      return apiError(c, 502, 'file_failed', 'Rentvine did not send the file.');
    }
  });

  // ── The proof behind a repair or fee line: its bill (PDF) and the files attached to it ──
  // Money roles only, and only for a bill one of this portfolio's own ledger lines points to.
  const billFiles = new Map<string, { at: number; files: { id: string; name: string; created: string | null }[] }>();
  async function billGate(c: Context) {
    const g = await gate(c, 'money:view'); if ('fail' in g) return { fail: g.fail! };
    const bill = c.req.param('bill') ?? '';
    if (!/^\d{1,12}$/.test(bill)) return { fail: apiError(c, 404, 'not_found', 'Not found.') };
    const txs = (await sql<{ rows: Tx[] }[]>`SELECT rows FROM portal_ledger WHERE portfolio_id = ${g.id}`)[0]?.rows ?? [];
    if (!txs.some((t) => t.billId === bill)) return { fail: apiError(c, 404, 'not_found', 'Not found.') };
    const api = await deps.rentvine();
    if (!api) return { fail: apiError(c, 503, 'unavailable', 'Documents are not available right now.') };
    return { ...g, bill, api };
  }
  async function filesOfBill(api: RvApi, bill: string) {
    const hit = billFiles.get(bill);
    if (hit && now() - hit.at < 10 * 60_000) return hit.files;
    const answer = await serial(() => recordFiles(api, bill, BILL_TYPE));
    const files = fileList(answer).map((r) => parseFile(r, bill, BILL_TYPE)).filter((f): f is NonNullable<ReturnType<typeof parseFile>> => !!f && /^\d{1,12}$/.test(f.id) && !!billFileLabel(f.name));
    billFiles.set(bill, { at: now(), files });
    return files;
  }

  app.get('/portfolios/:id/bills/:bill', async (c) => {
    const g = await billGate(c); if ('fail' in g) return g.fail;
    try {
      const files = await filesOfBill(g.api, g.bill);
      return c.json({
        pdf: `/api/portal/portfolios/${g.id}/bills/${g.bill}/pdf`,
        files: files.map((f) => ({ ...billFileLabel(f.name)!, date: f.created, href: `/api/portal/portfolios/${g.id}/bills/${g.bill}/files/${f.id}` })),
      });
    } catch (err) {
      logFailure(c, 'portal_bill', err);
      return c.json({ pdf: `/api/portal/portfolios/${g.id}/bills/${g.bill}/pdf`, files: [] });
    }
  });

  app.get('/portfolios/:id/bills/:bill/pdf', async (c) => {
    const g = await billGate(c); if ('fail' in g) return g.fail;
    try {
      const { bytes } = await serial(() => g.api.download(`accounting/bills/${g.bill}/print`));
      if (bytes.byteLength > 30 * 1024 * 1024) return apiError(c, 502, 'file_failed', 'The bill is too large.');
      await audit(c, 'bill', g.user.id, g.id, g.bill);
      return c.body(bytes, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="bill-${g.bill}.pdf"`, 'Cache-Control': 'private, no-store' });
    } catch (err) {
      logFailure(c, 'portal_bill_pdf', err);
      return apiError(c, 502, 'file_failed', 'Rentvine did not send the bill.');
    }
  });

  app.get('/portfolios/:id/bills/:bill/files/:file', async (c) => {
    const g = await billGate(c); if ('fail' in g) return g.fail;
    try {
      const file = (await filesOfBill(g.api, g.bill)).find((f) => f.id === c.req.param('file'));
      if (!file) return apiError(c, 404, 'not_found', 'Not found.');
      const { bytes, type } = await serial(() => g.api.download(`files/${file.id}/download`));
      if (bytes.byteLength > 60 * 1024 * 1024) return apiError(c, 502, 'file_failed', 'The file is too large.');
      const ext = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? '';
      const shown = `${billFileLabel(file.name)!.label}${file.created ? ` ${file.created}` : ''}${ext}`.replace(/[^\w .()-]/g, '_');
      await audit(c, 'download', g.user.id, g.id, shown);
      return c.body(bytes, 200, {
        'Content-Type': /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${shown}"`, 'Cache-Control': 'private, no-store',
      });
    } catch (err) {
      logFailure(c, 'portal_bill_file', err);
      return apiError(c, 502, 'file_failed', 'Rentvine did not send the file.');
    }
  });

  app.get('/portfolios/:id/statements/:statement', async (c) => {
    const g = await gate(c, 'statements:download'); if ('fail' in g) return g.fail;
    const st = (await snapshot(g.id))?.data?.statements.find((s) => s.id === c.req.param('statement'));
    if (!st || !/^\d{1,12}$/.test(st.id)) return apiError(c, 404, 'not_found', 'Not found.');
    const api = await deps.rentvine();
    if (!api) return apiError(c, 503, 'unavailable', 'Statements are not available right now.');
    try {
      const { bytes } = await serial(() => api.download(`portfolios/statements/${st.id}/download`));
      if (bytes.byteLength > 60 * 1024 * 1024) return apiError(c, 502, 'file_failed', 'The statement is too large.');
      await audit(c, 'statement', g.user.id, g.id, st.to);
      return c.body(bytes, 200, {
        'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="owner-statement-${(st.to ?? st.id).slice(0, 7)}.zip"`,
        'Cache-Control': 'private, no-store',
      });
    } catch (err) {
      logFailure(c, 'portal_statement', err);
      return apiError(c, 502, 'file_failed', 'Rentvine did not send the statement.');
    }
  });

  // `usual`: who answers when nobody covers for them.
  const forStaff = (m: TeamMember) => { const d = DEFAULT_TEAM.find((x) => x.topic === m.topic)!; return { ...m, photo: photoOf(m.email), ccPhoto: photoOf(m.cc), usual: d.email === m.email ? null : d.name }; };

  // ── Who to ask, and asking them ─────────────────────────────────────────
  app.get('/portfolios/:id/team', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    if (!user) return apiError(c, 401, 'signed_out', 'Please sign in.');
    if (!idOk(id) || !(await roleOn(user, id))) return apiError(c, 403, 'not_yours', 'This portfolio is not on your account.');
    const team = await teamOf(sql);
    const mine = await sql<{ topic: string; at: Date; text: string; to: string; status: string; sent_at: Date | null }[]>`
      SELECT topic, created_at AS at, mail->>'text' AS text, mail->'to'->>'name' AS "to", status, sent_at FROM portal_question
      WHERE portfolio_id = ${id} AND user_id = ${user.id} ORDER BY created_at DESC LIMIT 5`;
    return c.json({
      // Who else gets a copy is for staff, who can change it.
      team: team.map((m) => (user.staff ? forStaff(m) : { topic: m.topic, label: m.label, about: m.about, name: m.name, title: m.title, email: m.email, phone: m.phone, photo: photoOf(m.email) })),
      sent: mine.map((q) => ({ topic: q.topic, at: q.at, text: q.text, to: q.to, state: stateOf(q) })),
      canSend: !!deps.sendQuestion,
    });
  });

  app.post('/portfolios/:id/ask', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    if (!user) return apiError(c, 401, 'signed_out', 'Please sign in.');
    const role = idOk(id) ? await roleOn(user, id) : null;
    if (!role) return apiError(c, 403, 'not_yours', 'This portfolio is not on your account.');
    const b = await json(c);
    const text = asTyped(b?.text);
    if (!isTopic(b?.topic)) return apiError(c, 400, 'invalid', 'Choose who to ask.');
    if (text.length < 2 || text.length > 2000) return apiError(c, 400, 'invalid', text.length > 2000 ? 'Please keep it under 2,000 letters.' : 'Write your question first.');
    if (!deps.sendQuestion) return apiError(c, 503, 'unavailable', 'Questions cannot be sent from here right now. Please call us.');
    const hit = await limited(c, 'ask', user.id, 10, 3600_000); if (hit) return hit;
    const member = (await teamOf(sql)).find((m) => m.topic === b.topic)!;
    const data = (await snapshot(id))?.data;
    // Only a home of this portfolio, and only for a role that sees homes.
    const home = permissions(role).has('homes:view') ? data?.homes.find((h) => h.id === b.home) : undefined;
    if (b.home && !home) return apiError(c, 400, 'invalid', 'Choose one of your homes.');
    // Staff trying it out never write to a colleague as if they were the owner: it comes to them.
    const test = role === 'staff';
    const state = await askNow(sql, {
      portfolioId: id, userId: user.id, topic: member.topic,
      mail: {
        to: test ? { name: user.name, email: user.email } : { name: member.name, email: member.email }, cc: test ? null : member.cc,
        topic: member.label, from: { name: user.name, email: user.email }, portfolio: data?.name ?? `Portfolio ${id}`, portfolioId: id,
        home: home ? [home.address, home.city].filter(Boolean).join(', ') : null, text, test,
      },
    }, deps.sendQuestion);
    await audit(c, test ? 'ask_test' : 'ask', user.id, id, member.topic);
    return c.json({ ok: true, state, to: test ? user.name : member.name, test });
  });

  // Staff only, for every owner and lead at once: who answers what, and the questions nobody got.
  const staffOnly = (c: Context<Env>) => { const u = c.get('user'); return !u ? apiError(c, 401, 'signed_out', 'Please sign in.') : u.staff ? null : apiError(c, 403, 'forbidden', 'Not allowed.'); };
  app.get('/team', async (c) => {
    const no = staffOnly(c); if (no) return no;
    const [team, stuck] = await Promise.all([teamOf(sql), stuckQuestions(sql)]);
    return c.json({ team: team.map(forStaff), stuck });
  });

  // A person called them: the question stops waiting.
  app.post('/team/called', async (c) => {
    const no = staffOnly(c); if (no) return no;
    const id = (await json(c))?.id;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || !(await closeQuestion(sql, id))) return apiError(c, 404, 'not_found', 'It is not waiting any more.');
    await audit(c, 'question_called', c.get('user')!.id, null, id);
    return c.json({ ok: true });
  });

  // Staff change who answers a topic (someone is on leave), or give it back. Only Westrom addresses: questions never leave.
  app.post('/team', async (c) => {
    const no = staffOnly(c); if (no) return no;
    const user = c.get('user')!;
    const b = await json(c);
    if (isTopic(b?.topic) && b.usual === true) {
      await sql`DELETE FROM portal_team WHERE topic = ${b.topic}`;
      await audit(c, 'team_changed', user.id, null, `${b.topic}: usual`);
      return c.json({ ok: true });
    }
    const word = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
    const email = normEmail(b?.email);
    const cc = word(b?.cc, 254) ? normEmail(b?.cc) : null;
    const name = word(b?.name, 60), title = word(b?.title, 80), phone = word(b?.phone, 30);
    if (!isTopic(b?.topic) || !name || !title || !/^[\d ()+.x-]{7,30}$/i.test(phone)) return apiError(c, 400, 'invalid', 'Fill in the name, the title and the phone.');
    if (!ourMailbox(email) || (word(b?.cc, 254) && !ourMailbox(cc))) return apiError(c, 400, 'invalid', 'Use a Westrom Group email.');
    await sql`INSERT INTO portal_team (topic, name, title, email, cc, phone, updated_by, updated_at) VALUES (${b.topic}, ${name}, ${title}, ${email}, ${cc}, ${phone}, ${user.id}, now())
              ON CONFLICT (topic) DO UPDATE SET name = EXCLUDED.name, title = EXCLUDED.title, email = EXCLUDED.email, cc = EXCLUDED.cc, phone = EXCLUDED.phone, updated_by = EXCLUDED.updated_by, updated_at = now()`;
    await audit(c, 'team_changed', user.id, null, `${b.topic}: ${email}`);
    return c.json({ ok: true });
  });

  // ── Lead pages ──────────────────────────────────────────────────────────
  mountLeads(app, { sql, platform: deps.platform ?? null, county: deps.county ?? null, estimate: deps.estimate, streetView: deps.streetView ?? null, sendQuestion: deps.sendQuestion ?? null, now, limited, audit, json, ip: getClientIp });
  const claude = connector({ sql, county: deps.county ?? null, estimate: deps.estimate, now, limited, audit, json, ip: getClientIp, isStaff, site: deps.site ?? 'https://wgcassetguide.com' });
  claude.mountConsent(app);

  // ── People on a portfolio ───────────────────────────────────────────────
  // Owners come from Rentvine (they sign in with the email Rentvine has).
  // Others (an accountant, a second owner Rentvine does not list) are added here.
  app.get('/portfolios/:id/members', async (c) => {
    const g = await gate(c, 'members:view'); if ('fail' in g) return g.fail;
    const data = (await snapshot(g.id))?.data;
    const owners = (data?.contacts ?? []).map((o) => ({
      name: o.name, share: o.share, onFile: !!o.email,
      email: g.role === 'staff' ? o.email : null, // owners' emails only for staff
    }));
    const members = await sql<{ email: string; name: string; role: string }[]>`
      SELECT u.email, u.name, m.role FROM portal_member m JOIN portal_user u ON u.id = m.user_id
      WHERE m.portfolio_id = ${g.id} AND u.disabled_at IS NULL ORDER BY m.created_at`;
    return c.json({ owners, members });
  });

  app.post('/portfolios/:id/members/add', async (c) => {
    const g = await gate(c, 'members:manage'); if ('fail' in g) return g.fail;
    const hit = await limited(c, 'member-add', g.user.id, 30, 3600_000); if (hit) return hit;
    const b = await json(c);
    const email = normEmail(b?.email);
    // A lead is never added to a real portfolio: a lead gets a page of their own.
    const role: MemberRole | null = b?.role === 'accountant' || b?.role === 'owner' ? b.role : null;
    if (!email || !role) return apiError(c, 400, 'invalid', 'Enter an email and choose the access.');
    if (isStaff(email)) return apiError(c, 400, 'invalid', 'Westrom Group staff already see every portfolio.');
    const name = email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()).slice(0, 80);
    const user = (await sql<{ id: string }[]>`INSERT INTO portal_user (email, name) VALUES (${email}, ${name})
      ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id::text`)[0];
    await sql`INSERT INTO portal_member (portfolio_id, user_id, role) VALUES (${g.id}, ${user.id}, ${role})
              ON CONFLICT (portfolio_id, user_id) DO UPDATE SET role = EXCLUDED.role`;
    await audit(c, 'member_added', g.user.id, g.id, `${email} as ${role}`);
    return c.json({ ok: true });
  });

  app.post('/portfolios/:id/members/remove', async (c) => {
    const g = await gate(c, 'members:manage'); if ('fail' in g) return g.fail;
    const email = normEmail((await json(c))?.email);
    if (!email) return apiError(c, 400, 'invalid', 'Enter a valid email.');
    await sql`DELETE FROM portal_member m USING portal_user u WHERE m.user_id = u.id AND u.email = ${email} AND m.portfolio_id = ${g.id}`;
    await audit(c, 'member_removed', g.user.id, g.id, email);
    return c.json({ ok: true });
  });

  if (deps.warm !== false) {
    // Owners sign in against Rentvine's lists, so keep them loaded.
    refreshCatalog();
    setInterval(refreshCatalog, LISTS_FRESH_MS).unref();
    refreshLedger();
    setInterval(refreshLedger, LISTS_FRESH_MS).unref();
  }

  app.onError((err, c) => { logFailure(c, 'portal', err); return apiError(c, 500, 'internal_error', 'Something went wrong. Please try again.'); });
  return { app, mcp: claude.mcp };
}
