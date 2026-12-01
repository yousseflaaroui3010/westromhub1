import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connect, migrate, type Sql } from '../db';
import {
  archiveOnce, canonical, LISTS, PAGE_SIZE, propertywareClient, PropertywareError, redact, segments, FIRST_YEAR,
  type PropertywareCreds,
} from './archive';

const KEY: PropertywareCreds = { clientId: 'cid', clientSecret: 'csecret', systemId: 'sys' };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('what is stored', () => {
  it('drops SSNs, bank and card numbers, tax ids and birth dates at any depth', () => {
    const out = redact({
      id: 1, name: 'Owner', bankAccountNumber: '123', bankRoutingNumber: '456', bankAccountHolderSSN: '999',
      defaultBankAccountNumberAndDescription: 'xxx1234 Operating', taxID: '12-3', birthDate: '1980-01-01',
      contacts: [{ creditCardNumber: '4111', email: 'a@b.c' }], accountNumber: '4000',
    }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/123|456|999|xxx1234|12-3|1980|4111/);
    expect(out.name).toBe('Owner');
    expect((out.contacts as Record<string, unknown>[])[0].email).toBe('a@b.c');
    expect(out.accountNumber).toBe('4000'); // a GL account number ("4000 Rent Income") is kept...
    expect(redact({ accountNumber: 'V-77' }, 'vendor')).toEqual({}); // ...a vendor's is not
  });

  it('hashes the same record the same way whatever its key order', () => {
    expect(canonical({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe(canonical({ a: { c: null, d: [2, { e: 0, f: 1 }] }, b: 1 }));
  });

  it('reads money lists one year at a time, reference lists whole', () => {
    const plan = segments(FIRST_YEAR + 1);
    const ledger = plan.filter((s) => s.spec.kind === 'general_ledger');
    expect(ledger.map((s) => s.win)).toEqual([String(FIRST_YEAR), String(FIRST_YEAR + 1)]);
    expect(ledger[0].filters).toEqual({ postDateStart: `${FIRST_YEAR}-01-01`, postDateEnd: `${FIRST_YEAR}-12-31` });
    expect(plan.filter((s) => s.spec.kind === 'bill')[0].filters).toHaveProperty('billDateStart');
    expect(plan.filter((s) => s.spec.kind === 'portfolio')).toEqual([expect.objectContaining({ win: 'all', filters: {} })]);
  });
});

describe('the client', () => {
  it('sends only GETs with the three key headers, and never follows a redirect', async () => {
    const seen: RequestInit[] = [];
    const pw = propertywareClient(KEY, (async (_u: string, init: RequestInit) => { seen.push(init); return json([]); }) as never, 0);
    await pw.get('/portfolios', {});
    expect(seen[0].method).toBe('GET');
    expect(seen[0].redirect).toBe('manual');
    expect(seen[0].headers).toMatchObject({
      'x-propertyware-client-id': 'cid', 'x-propertyware-client-secret': 'csecret', 'x-propertyware-system-id': 'sys',
    });
    const moved = propertywareClient(KEY, (async () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } })) as never, 0);
    await expect(moved.get('/leases', {})).rejects.toThrow(/redirected/);
  });

  it('waits out a 429, then stops on 401 and names a 403', async () => {
    let n = 0;
    const pw = propertywareClient(KEY, (async () => (++n === 1 ? json({}, 429, { 'retry-after': '0' }) : json([{ id: 1 }]))) as never, 0);
    expect(await pw.get('/bills', {})).toEqual([{ id: 1 }]);
    expect(n).toBe(2);
    await expect(propertywareClient(KEY, (async () => json({}, 401)) as never, 0).get('/bills', {}))
      .rejects.toMatchObject({ status: 401 });
    await expect(propertywareClient(KEY, (async () => json({}, 403)) as never, 0).get('/bills', {}))
      .rejects.toBeInstanceOf(PropertywareError);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('the archive (real Postgres, fake Propertyware)', () => {
  let sql: Sql;
  const NOW = new Date(`${FIRST_YEAR + 1}-06-01T12:00:00Z`);
  const silent = { log: () => {}, warn: () => {}, error: () => {} };
  const creds = async () => KEY;

  /** A fake Propertyware: `data[path]` rows, filtered by year for dated lists. */
  function fakePw(data: Record<string, Record<string, unknown>[]>, opts: { refuse?: string[]; failing?: string } = {}) {
    const calls: URL[] = [];
    const impl = async (raw: string) => {
      const u = new URL(raw);
      calls.push(u);
      const path = u.pathname.replace('/pw/api/rest/v1', '');
      if (opts.refuse?.includes(path)) return json({ message: 'no' }, 403);
      // Fails every time, so the client's own retries give up and the segment is left for the next run.
      if (opts.failing && path === opts.failing) return json({}, 500);
      const start = [...u.searchParams.entries()].find(([k]) => k.endsWith('DateStart') && !k.startsWith('lastModified'))?.[1];
      let rows = data[path] ?? [];
      if (path === '/docs') {
        const type = u.searchParams.get('entityType');
        // As live (2026-12-01): only DESKTOP and OTHER may be listed without an entity id.
        if (type !== 'OTHER' && type !== 'DESKTOP' && !u.searchParams.get('entityId')) return json({ message: 'entityId required' }, 400);
        rows = rows.filter((r) => r.entityType === type && (!u.searchParams.get('entityId') || String(r.entityId) === u.searchParams.get('entityId')));
      }
      if (start) rows = rows.filter((r) => String(r.date ?? '').startsWith(start.slice(0, 4)));
      const offset = Number(u.searchParams.get('offset'));
      return json(rows.slice(offset, offset + PAGE_SIZE));
    };
    return { impl: impl as unknown as typeof fetch, calls };
  }

  beforeAll(async () => { sql = connect(url as string, 2); await migrate(sql); });
  afterAll(async () => { await sql.end({ timeout: 5 }); });
  beforeEach(async () => {
    await sql`TRUNCATE pw_record, pw_record_change, pw_segment, pw_archive_state`;
  });

  const ledger = (n: number, year = FIRST_YEAR) =>
    Array.from({ length: n }, (_, i) => ({ id: 1000 + i, date: `${year}-03-0${(i % 9) + 1}`, glentries: [{ amount: i }] }));

  it('copies every page of every list, marks it complete, and keeps no bank numbers', async () => {
    const pw = fakePw({
      '/portfolios': [{ id: 7, name: 'Smith Family', bankAccountNumber: '123456' }],
      '/accounting/generalledger': [...ledger(PAGE_SIZE + 3), ...ledger(2, FIRST_YEAR + 1).map((r) => ({ ...r, id: r.id + 5000 }))],
      '/leases': [{ id: 5 }, { id: 6 }],
      '/docs': [{ id: 9, entityType: 'LEASE', entityId: 5, fileName: 'lease.pdf' }, { id: 10, entityType: 'OTHER', fileName: 'policy.pdf' }],
    });
    const r = await archiveOnce(sql, creds, { fetchImpl: pw.impl, pace: 0, now: NOW, log: silent });
    expect(r).toMatchObject({ mode: 'full', complete: true, errors: [], refused: [] });
    const counts = Object.fromEntries((await sql<{ kind: string; n: number }[]>`
      SELECT kind, count(*)::int AS n FROM pw_record GROUP BY kind`).map((x) => [x.kind, x.n]));
    expect(counts).toEqual({ portfolio: 1, lease: 2, general_ledger: PAGE_SIZE + 5, doc_lease: 1, doc_other: 1 });
    // Documents are listed per record: every /docs call but OTHER names its entity.
    const docCalls = pw.calls.filter((u) => u.pathname.endsWith('/docs'));
    expect(docCalls.filter((u) => u.searchParams.get('entityType') !== 'OTHER').map((u) => u.searchParams.get('entityId')).sort())
      .toEqual(['1', '5', '6', '7'].filter((id) => id !== '1')); // portfolio 7, leases 5 and 6
    const [p] = await sql<{ body: Record<string, unknown> }[]>`SELECT body FROM pw_record WHERE kind = 'portfolio'`;
    expect(p.body).toEqual({ id: 7, name: 'Smith Family' });
    expect(pw.calls.every((u) => u.hostname === 'api.propertyware.com')).toBe(true);
    const [state] = await sql<{ complete_at: Date | null; locked_until: Date | null }[]>`SELECT complete_at, locked_until FROM pw_archive_state`;
    expect(state.complete_at).not.toBeNull();
    expect(state.locked_until).toBeNull();
  });

  it('resumes after an error without re-reading finished segments', async () => {
    const data = { '/accounting/generalledger': ledger(3), '/portfolios': [{ id: 1 }] };
    const first = fakePw(data, { failing: '/portfolios' });
    const a = await archiveOnce(sql, creds, { fetchImpl: first.impl, pace: 0, now: NOW, log: silent });
    expect(a.complete).toBe(false);
    expect(a.errors.join()).toMatch(/portfolio/);
    const second = fakePw(data);
    const b = await archiveOnce(sql, creds, { fetchImpl: second.impl, pace: 0, now: NOW, log: silent });
    expect(b.complete).toBe(true);
    // Only what was missing: the portfolios, then that portfolio's documents.
    expect(second.calls.map((u) => `${u.pathname.replace('/pw/api/rest/v1', '')} ${u.searchParams.get('entityId') ?? ''}`.trim()))
      .toEqual(['/portfolios', '/docs 1']);
  });

  it('asks once per run for a list the key may not read, and copies it once the permission is granted', async () => {
    const data = { '/accounting/generalledger': ledger(2), '/bills': [{ id: 31, date: `${FIRST_YEAR}-05-01`, amount: 120 }] };
    const denied = fakePw(data, { refuse: ['/bills'] });
    const a = await archiveOnce(sql, creds, { fetchImpl: denied.impl, pace: 0, now: NOW, log: silent });
    expect(a.refused).toEqual(['bill']);
    expect(a.complete).toBe(false); // a list we could not read is not archived
    expect(denied.calls.filter((u) => u.pathname.endsWith('/bills')).length).toBe(1); // not once per year
    const granted = fakePw(data);
    const b = await archiveOnce(sql, creds, { fetchImpl: granted.impl, pace: 0, now: NOW, log: silent });
    expect(b.complete).toBe(true);
    expect(granted.calls.map((u) => u.pathname.replace('/pw/api/rest/v1', ''))).toEqual(['/bills', '/bills', '/docs']); // both years of bills, then bill 31's documents
    const [bill] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pw_record WHERE kind = 'bill'`;
    expect(bill.n).toBe(1);
  });

  it('saves a page that lists the same record twice (seen live on lease charges)', async () => {
    const twice = [{ id: 77, date: `${FIRST_YEAR}-02-01`, amount: 1 }, { id: 77, date: `${FIRST_YEAR}-02-01`, amount: 1 }];
    const r = await archiveOnce(sql, creds, { fetchImpl: fakePw({ '/leases/charges': twice }).impl, pace: 0, now: NOW, log: silent });
    expect(r.errors).toEqual([]);
    expect(r.complete).toBe(true);
    const [n] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pw_record WHERE kind = 'lease_charge'`;
    expect(n.n).toBe(1);
  });

  it('never overwrites evidence: a changed record keeps its old version', async () => {
    await archiveOnce(sql, creds, { fetchImpl: fakePw({ '/accounting/generalledger': ledger(1) }).impl, pace: 0, now: NOW, log: silent });
    await sql`UPDATE pw_archive_state SET last_refresh_at = ${new Date(NOW.getTime() - 8 * 86_400_000)}`;
    const edited = [{ ...ledger(1)[0], glentries: [{ amount: 999 }] }];
    const r = await archiveOnce(sql, creds, { fetchImpl: fakePw({ '/accounting/generalledger': edited }).impl, pace: 0, now: NOW, log: silent });
    expect(r.mode).toBe('refresh');
    const [cur] = await sql<{ body: { glentries: { amount: number }[] }; changed_at: Date | null }[]>`
      SELECT body, changed_at FROM pw_record WHERE kind = 'general_ledger'`;
    expect(cur.body.glentries[0].amount).toBe(999);
    expect(cur.changed_at).not.toBeNull();
    const old = await sql<{ body: { glentries: { amount: number }[] } }[]>`SELECT body FROM pw_record_change`;
    expect(old.map((o) => o.body.glentries[0].amount)).toEqual([0]);
  });

  it('refreshes by modification date once a week, and idles in between', async () => {
    await archiveOnce(sql, creds, { fetchImpl: fakePw({}).impl, pace: 0, now: NOW, log: silent });
    const soon = fakePw({});
    expect((await archiveOnce(sql, creds, { fetchImpl: soon.impl, pace: 0, now: NOW, log: silent })).mode).toBe('idle');
    expect(soon.calls).toHaveLength(0);
    await sql`UPDATE pw_archive_state SET last_refresh_at = ${new Date(NOW.getTime() - 8 * 86_400_000)}`;
    const later = fakePw({});
    expect((await archiveOnce(sql, creds, { fetchImpl: later.impl, pace: 0, now: NOW, log: silent })).mode).toBe('refresh');
    expect(later.calls).toHaveLength(LISTS.length);
    expect(later.calls.every((u) => u.searchParams.has('lastModifiedDateTimeStart'))).toBe(true);
  });

  it('does nothing without a key, and never runs twice at once', async () => {
    expect((await archiveOnce(sql, async () => null, { log: silent })).mode).toBe('idle');
    await sql`INSERT INTO pw_archive_state (id, locked_until) VALUES (1, now() + interval '1 hour')`;
    const pw = fakePw({});
    expect((await archiveOnce(sql, creds, { fetchImpl: pw.impl, pace: 0, now: NOW, log: silent })).mode).toBe('idle');
    expect(pw.calls).toHaveLength(0);
  });

  it('stops the whole run when the key is rejected', async () => {
    const impl = (async () => json({}, 401)) as unknown as typeof fetch;
    const r = await archiveOnce(sql, creds, { fetchImpl: impl, pace: 0, now: NOW, log: silent });
    expect(r.complete).toBe(false);
    expect(r.requests).toBe(1);
    expect(r.errors.join()).toMatch(/rejected the key/);
  });
});
