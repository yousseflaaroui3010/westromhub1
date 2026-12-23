import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import { tokenHash } from './crypto';
import { MAX_REPORT, isPdf, readVideo } from './leadExtras';

const LOOM = '0123456789abcdef0123456789abcdef';

describe('a pasted video link', () => {
  it.each([
    [`https://www.loom.com/share/${LOOM}`, 'loom', LOOM, null], [`https://www.loom.com/share/${LOOM}?sid=1-2&t=9`, 'loom', LOOM, null], [`loom.com/embed/${LOOM}/`, 'loom', LOOM, null],
    [`https://www.loom.com/share/Your-home-${LOOM}`, 'loom', LOOM, null],
    ['https://www.youtube.com/watch?v=a-b_C1d2E3f&list=x', 'youtube', 'a-b_C1d2E3f', null], ['https://youtu.be/a-b_C1d2E3f?si=abc', 'youtube', 'a-b_C1d2E3f', null], ['https://m.youtube.com/shorts/a-b_C1d2E3f', 'youtube', 'a-b_C1d2E3f', null],
    ['https://www.youtube-nocookie.com/embed/a-b_C1d2E3f', 'youtube', 'a-b_C1d2E3f', null],
    ['https://vimeo.com/123456789', 'vimeo', '123456789', null], ['https://vimeo.com/123456789/ab12cd34ef', 'vimeo', '123456789', 'ab12cd34ef'], ['https://player.vimeo.com/video/123456789?h=ab12cd34ef&x=1', 'vimeo', '123456789', 'ab12cd34ef'],
    ['  https://vimeo.com/manage/videos/123456789 ', 'vimeo', '123456789', null],
  ])('%s', (link, site, id, hash) => expect(readVideo(link)).toEqual({ site, id, hash }));

  it.each([
    'https://evil.example/share/' + LOOM, `https://loom.com.evil.example/share/${LOOM}`, `https://www.loom.com@evil.example/share/${LOOM}`, `https://user:pw@www.loom.com/share/${LOOM}`, `https://www.loom.com:8443/share/${LOOM}`,
    'javascript:alert(1)//loom.com/share/' + LOOM, `data:text/html,https://www.loom.com/share/${LOOM}`, `https://www.loom.com/share/${LOOM}"><script>`, `https://www.loom.com/share/${LOOM}00`, 'https://www.loom.com/looms/videos',
    'https://www.youtube.com/@westrom', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/playlist?list=PL123', 'https://www.youtube.com/watch?v=a-b_C1d2E3f"onload=', 'https://vimeo.com/westrom', 'https://vimeo.com/123456789/../x',
    '', ' ', 'my video', null, 7, {}, 'https://vimeo.com/' + '1'.repeat(600),
  ])('refuses %s', (link) => expect(readVideo(link)).toBeNull());
});

it('knows a PDF by its first bytes, not its name', () => {
  const b = (s: string) => new TextEncoder().encode(s);
  expect(isPdf(b('%PDF-1.7\n'))).toBe(true);
  for (const bad of ['', '%PDF', '<html>%PDF-', 'PK\u0003\u0004', ' %PDF-1.7']) expect(isPdf(b(bad))).toBe(false);
});

it('lets the web server take a report of the size the API takes, on that path only', () => {
  const conf = readFileSync(join(__dirname, '../../../nginx.conf.template'), 'utf8');
  const [, path, size] = conf.match(/location ~ (\S*leads\S*report\S*) \{[^}]*client_max_body_size (\d+)m;/)!;
  expect(Number(size) * 1024 * 1024).toBeGreaterThan(MAX_REPORT);
  const at = new RegExp(path);
  expect(at.test('/api/portal/leads/6f9619ff-8b86-4011-b42d-00c04fc964ff/report')).toBe(true);
  for (const other of ['/api/portal/leads', '/api/portal/leads/6f9619ff-8b86-4011-b42d-00c04fc964ff', '/api/portal/leads/6f9619ff-8b86-4011-b42d-00c04fc964ff/report/remove', '/api/portal/lead/AAAAAAAAAAAAAAAAAAAAAA/report']) expect(at.test(other)).toBe(false);
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a sales report and a video on one page', () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  let clock = Date.parse('2026-12-23T03:00:00Z'); // still December 22 in Texas
  const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token', ORIGIN = 'https://wgcassetguide.com';
  const HOME = { address: '77 Juniper Bend', city: 'Keller', zip: '76248', beds: 3, baths: 2, sqft: 1985, fast: { rentCents: 239_000, days: 20 }, wait: { rentCents: 245_000, days: 35 } };
  type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const pdf = (words: string) => new TextEncoder().encode(`%PDF-1.7\n${words}`);

  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS lead_extra_test CASCADE; CREATE SCHEMA lead_extra_test; SET search_path TO lead_extra_test');
    await migrate(sql);
    await sql`INSERT INTO portal_user (email, name) VALUES ('jon@westromgroup.com', 'Jon Westrom'), ('andrew@example.com', 'Andrew Morgan')`;
    await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash('staff-token')}, 1, '2030-01-01'), (${tokenHash('owner-token')}, 2, '2030-01-01')`;
    app = createApp({ allowedOrigins: [ORIGIN], store: new MemoryStore(), portal: { sql, warm: false, now: () => clock, rentvine: async () => null, estimate: null, sendCode: null } });
  });
  afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS lead_extra_test CASCADE'); await sql?.end({ timeout: 5 }); });

  const head = (cookie: string) => ({ origin: ORIGIN, ...(cookie ? { cookie } : {}) });
  const post = (path: string, body: unknown, cookie = STAFF) => app.request(`/api/portal${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...head(cookie) } });
  const upload = (id: string, version: unknown, body: Uint8Array, cookie = STAFF) => app.request(`/api/portal/leads/${id}/report?version=${version}`, { method: 'POST', body: body as Uint8Array<ArrayBuffer>, headers: { 'content-type': 'application/pdf', ...head(cookie) } });
  const get = (path: string, cookie = '') => app.request(`/api/portal${path}`, { headers: cookie ? { cookie } : {} });
  const json = async (r: Response | Promise<Response>) => await (await r).json() as Any;
  const make = (o: object = {}) => json(post('/leads', { name: 'Pat Example', home: HOME, ...o }));
  const onDesk = async (id: string, q = '') => ((await json(get(`/leads${q}`, STAFF))).leads as Any[]).find((l) => l.id === id)!;
  const audit = async (id: string) => (await sql<{ action: string; user_id: string }[]>`SELECT action, user_id::text FROM portal_audit WHERE detail = ${id} AND action ~ 'report|video' ORDER BY id`).map((r) => `${r.action} by ${r.user_id}`);
  const files = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM portal_lead_report`)[0].n;

  it('shows the report only once staff add it, replaces it, and deletes it when it is taken off', async () => {
    const p = await make();
    expect(await json(get(`/lead/${p.token}`))).toMatchObject({ report: null, video: null });
    expect((await get(`/lead/${p.token}/report`)).status).toBe(404);

    expect(await json(upload(p.id, 1, pdf('first')))).toEqual({ ok: true, version: 2 });
    expect(await json(get(`/lead/${p.token}`))).toMatchObject({ report: { added: '2026-12-22' } });
    const res = await get(`/lead/${p.token}/report`);
    expect([res.status, await res.text()]).toEqual([200, '%PDF-1.7\nfirst']);
    expect(Object.fromEntries(['content-type', 'x-content-type-options', 'cache-control', 'content-disposition'].map((h) => [h, res.headers.get(h)]))).toEqual({
      'content-type': 'application/pdf', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store', 'content-disposition': 'inline; filename="sales-report.pdf"',
    });

    clock += 86_400_000;
    expect((await upload(p.id, 2, pdf('second'))).status).toBe(200);
    expect(await (await get(`/lead/${p.token}/report`)).text()).toContain('second');
    expect(await onDesk(p.id)).toMatchObject({ version: 3, report: { added: '2026-12-23' } });
    expect(await files()).toBe(1);

    expect((await post(`/leads/${p.id}/report/remove`, { version: 3 })).status).toBe(200);
    expect((await get(`/lead/${p.token}/report`)).status).toBe(404);
    expect((await json(get(`/lead/${p.token}`))).report).toBeNull();
    expect(await files()).toBe(0);
    expect(await audit(p.id)).toEqual(['lead_report_added by 1', 'lead_report_replaced by 1', 'lead_report_removed by 1']);
  });

  it('is for staff only, and only a PDF of 10 MB at most', async () => {
    const p = await make();
    const all = (cookie: string) => Promise.all([upload(p.id, 1, pdf('x'), cookie), post(`/leads/${p.id}/report/remove`, { version: 1 }, cookie), post(`/leads/${p.id}/video`, { version: 1, link: `https://www.loom.com/share/${LOOM}` }, cookie)]);
    expect((await all('')).map((r) => r.status)).toEqual([401, 401, 401]);
    expect((await all(OWNER)).map((r) => r.status)).toEqual([403, 403, 403]);
    expect(await json(upload(p.id, 1, new TextEncoder().encode('<html>')))).toMatchObject({ code: 'not_pdf' });
    const big = new Uint8Array(MAX_REPORT + 1); big.set(pdf(''));
    expect((await upload(p.id, 1, big)).status).toBe(413);
    expect((await upload(p.id, 1, big.slice(0, MAX_REPORT))).status).toBe(200);
    expect((await upload('6f9619ff-8b86-4011-b42d-00c04fc964ff', 1, pdf('x'))).status).toBe(404);
    // Everything else stays a small form.
    expect((await post(`/leads/${p.id}/video`, { version: 2, link: 'x'.repeat(9000) })).status).toBe(413);
  });

  it('never lets two people overwrite each other', async () => {
    const p = await make();
    for (const v of ['', 'x', '1.5']) expect((await upload(p.id, v, pdf('x'))).status).toBe(400);
    const both = await Promise.all([upload(p.id, 1, pdf('one')), upload(p.id, 1, pdf('two'))]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await (await get(`/lead/${p.token}/report`)).text()).toContain(both[0].status === 200 ? 'one' : 'two');
    for (const r of [await upload(p.id, 1, pdf('old')), await post(`/leads/${p.id}/report/remove`, { version: 1 }), await post(`/leads/${p.id}/video`, { version: 1, link: null })]) expect([r.status, (await json(r)).code]).toEqual([409, 'changed']);
    // And a change of prices from before the report was added is refused too.
    expect((await post(`/leads/${p.id}`, { version: 1, email: 'pat@example.com' })).status).toBe(409);
    expect(await files()).toBeGreaterThan(0);
  });

  it('gives strangers nothing from a draft, a closed page or an old one; staff see a draft', async () => {
    const p = await make({ draft: true });
    await upload(p.id, 1, pdf('draft'));
    expect((await get(`/lead/${p.token}/report`)).status).toBe(404);
    expect((await get(`/lead/${p.token}/report`, OWNER)).status).toBe(404);
    expect(await (await get(`/lead/${p.token}/report`, STAFF)).text()).toContain('draft');
    const open = await make();
    await upload(open.id, 1, pdf('open'));
    clock += 121 * 86_400_000;
    expect((await get(`/lead/${open.token}/report`)).status).toBe(404);
    clock -= 121 * 86_400_000;
    expect((await get(`/lead/${open.token}/report`)).status).toBe(200);
    await post(`/leads/${open.id}`, { version: 2, status: 'closed' });
    for (const who of ['', OWNER]) expect((await get(`/lead/${open.token}/report`, who)).status).toBe(404);
    expect((await get('/lead/AAAAAAAAAAAAAAAAAAAAAA/report')).status).toBe(404);
    // Closed, it can still be deleted.
    expect(await onDesk(open.id, '?closed=1')).toMatchObject({ report: { added: '2026-12-23' } });
    expect((await post(`/leads/${open.id}/report/remove`, { version: 3 })).status).toBe(200);
  });

  it('keeps one lead’s report from every other lead, and its file from every list', async () => {
    const [a, b] = [await make({ name: 'June Sample' }), await make({ name: 'Other Person' })];
    await upload(a.id, 1, pdf('SECRET-REPORT'));
    expect((await get(`/lead/${b.token}/report`)).status).toBe(404);
    expect((await json(get(`/lead/${b.token}`))).report).toBeNull();
    for (const path of ['/leads', `/lead/${a.token}`]) expect(await (await get(path, STAFF)).text()).not.toMatch(/SECRET-REPORT|%PDF|bytes/);
  });

  it('keeps a video as its number, never the pasted text', async () => {
    const p = await make();
    expect((await post(`/leads/${p.id}/video`, { version: 1, link: 'https://evil.example/v' })).status).toBe(400);
    expect((await post(`/leads/${p.id}/video`, { version: 1 })).status).toBe(400);
    expect((await post(`/leads/${p.id}/video`, { version: 1, link: `https://www.loom.com/share/Pasted-title-${LOOM}?sid=pasted` })).status).toBe(200);
    expect((await json(get(`/lead/${p.token}`))).video).toEqual({ site: 'loom', id: LOOM, hash: null });
    expect(JSON.stringify(await sql`SELECT * FROM portal_lead WHERE id = ${p.id}`)).not.toMatch(/pasted|loom\.com/i);
    await post(`/leads/${p.id}/video`, { version: 2, link: 'https://vimeo.com/123456789/ab12cd34ef' });
    expect(await onDesk(p.id)).toMatchObject({ version: 3, video: { site: 'vimeo', id: '123456789', added: '2026-12-23' } });
    await post(`/leads/${p.id}/video`, { version: 3, link: null });
    expect(await json(get(`/lead/${p.token}`))).toMatchObject({ video: null });
    expect(await audit(p.id)).toEqual(['lead_video_added by 1', 'lead_video_replaced by 1', 'lead_video_removed by 1']);
  });

  it('writes down that the lead opened them, not that staff did', async () => {
    const p = await make();
    await upload(p.id, 1, pdf('x'));
    const o = { kind: 'paper', key: 'report', label: 'Sales report for your home' };
    expect(await json(post(`/lead/${p.token}/opened`, o, STAFF))).toMatchObject({ kept: false });
    expect(await json(post(`/lead/${p.token}/opened`, o, ''))).toMatchObject({ kept: true });
    expect((await onDesk(p.id)).opened).toMatchObject([{ kind: 'paper', label: 'Sales report for your home' }]);
  });

  it('gives an assistant neither the report nor the video', async () => {
    const p = await make({ name: 'Assistant Check' });
    await upload(p.id, 1, pdf('SECRET-REPORT'));
    await post(`/leads/${p.id}/video`, { version: 2, link: 'https://youtu.be/a-b_C1d2E3f' });
    await sql`INSERT INTO portal_connector (id, user_id, challenge, redirect_uri, access_hash, access_expires, expires_at) VALUES (gen_random_uuid(), 1, 'x', 'https://claude.ai/api/mcp/auth_callback', ${tokenHash('an-assistant-access-token')}, '2030-01-01', '2030-01-01')`;
    const ask = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'lead_pages', arguments: { name: 'Assistant' } } };
    const said = await (await app.request('/api/mcp', { method: 'POST', body: JSON.stringify(ask), headers: { 'content-type': 'application/json', origin: ORIGIN, authorization: 'Bearer an-assistant-access-token' } })).text();
    expect(said).toContain('Assistant Check');
    expect(said).not.toMatch(/report|video|a-b_C1d2E3f|SECRET|%PDF/i);
  });
});
