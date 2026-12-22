import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import type { County, CountyRecord } from './county';
import { tokenHash } from './crypto';

const url = process.env.TEST_DATABASE_URL;
const SITE = 'https://wgcassetguide.com', BACK = 'https://claude.ai/api/mcp/auth_callback';
/* Invented home and owner. */
const REC: CountyRecord = { account: '1', address: '77 JUNIPER BEND', city: 'Keller', owner: 'SAMPLE JUNE', ownerAddress: '9 ELSEWHERE ST', ownerCity: 'DENVER, CO', valueCents: 35_620_000, sqft: 1985, yearBuilt: 2004, pool: true, deed: '2009-05-01', homestead: false, taxYear: '2026' };
const county: County = { find: async (q) => (/^77 juniper bend/i.test(q.address) ? [{ ...REC, cityMatches: true }] : []), byOwner: async () => [], others: async () => ({ count: 0, addresses: [] }) };

describe.skipIf(!url)('the Claude connector', () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  let clock = Date.parse('2026-12-22T12:00:00Z');
  const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token';
  const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
  const ASK = { response_type: 'code', client_id: 'claude', redirect_uri: BACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'st&1', scope: 'leads', resource: `${SITE}/api/mcp` };

  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS connector_test CASCADE; CREATE SCHEMA connector_test; SET search_path TO connector_test');
    await migrate(sql);
    await sql`INSERT INTO portal_user (email, name) VALUES ('jon@westromgroup.com', 'Jon Westrom'), ('andrew@example.com', 'Andrew Morgan')`;
    await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash('staff-token')}, 1, '2030-01-01'), (${tokenHash('owner-token')}, 2, '2030-01-01')`;
    app = createApp({ allowedOrigins: [SITE], store: new MemoryStore(), portal: { sql, warm: false, now: () => clock, rentvine: async () => null, estimate: async () => ({ low: 2391, high: 2453 }), sendCode: null, county } });
  });
  afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS connector_test CASCADE'); await sql?.end({ timeout: 5 }); });

  const post = (path: string, body: unknown, cookie = '') => app.request(`/api/portal${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: SITE, ...(cookie ? { cookie } : {}) } });
  const token = async (f: Record<string, string>) => { const r = await app.request('/api/mcp/token', { method: 'POST', body: new URLSearchParams(f).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }); return { status: r.status, body: await r.json() as Record<string, string> }; };
  const rpc = (body: unknown, bearer?: string, headers: Record<string, string> = {}) => app.request('/api/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...headers } });
  const code = async () => new URL((await (await post('/connect', { ...ASK, allow: true }, STAFF)).json() as { to: string }).to).searchParams.get('code')!;
  const exchange = async (c: string, over = {}) => token({ grant_type: 'authorization_code', code: c, code_verifier: verifier, client_id: 'claude', redirect_uri: BACK, resource: `${SITE}/api/mcp`, ...over });
  const tool = async (name: string, args: object, bearer: string) => {
    const r = (await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, bearer)).json() as { result: { isError: boolean; content: { text: string }[] } }).result;
    return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };

  it('tells Claude where to sign in', async () => {
    const r = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp", scope="leads"`);
    expect(await (await app.request('/api/mcp/oauth-protected-resource')).json()).toMatchObject({ resource: `${SITE}/api/mcp`, authorization_servers: [SITE] });
    expect(await (await app.request('/api/mcp/oauth-authorization-server')).json()).toMatchObject({ issuer: SITE, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    expect((await app.request('/api/mcp')).status).toBe(405);
  });

  it('registers Claude and nobody else', async () => {
    const reg = (redirect_uris: unknown) => app.request('/api/mcp/register', { method: 'POST', body: JSON.stringify({ redirect_uris }), headers: { 'content-type': 'application/json' } });
    expect((await reg([BACK])).status).toBe(201);
    for (const bad of [[], ['https://evil.example/cb'], [BACK, 'https://evil.example/cb'], ['https://claude.ai.evil.example/api/mcp/auth_callback'], null]) expect((await reg(bad)).status).toBe(400);
  });

  it('gives a code only to signed-in staff who press Allow, and only back to Claude', async () => {
    expect((await post('/connect', { ...ASK, allow: true })).status).toBe(401);
    expect((await post('/connect', { ...ASK, allow: true }, OWNER)).status).toBe(403);
    for (const bad of [{ redirect_uri: 'https://evil.example/cb' }, { client_id: 'other' }, { code_challenge_method: 'plain' }, { code_challenge: 'short' }, { resource: 'https://other.example/mcp' }, { response_type: 'token' }]) {
      expect((await post('/connect', { ...ASK, ...bad, allow: true }, STAFF)).status).toBe(400);
    }
    const no = new URL((await (await post('/connect', ASK, STAFF)).json() as { to: string }).to);
    expect([no.origin + no.pathname, no.searchParams.get('error'), no.searchParams.get('state'), no.searchParams.get('code')]).toEqual([BACK, 'access_denied', 'st&1', null]);
  });

  it('exchanges a code once, for the right verifier, in time', async () => {
    const c = await code();
    expect((await exchange(c)).status).toBe(200);
    expect((await exchange(c)).body.error).toBe('invalid_grant');
    const wrong = await code();
    expect((await exchange(wrong, { code_verifier: 'x'.repeat(50) })).body.error).toBe('invalid_grant');
    expect((await exchange(wrong)).body.error).toBe('invalid_grant'); // used up
    expect((await exchange(await code(), { redirect_uri: 'https://claude.com/api/mcp/auth_callback' })).body.error).toBe('invalid_grant');
    expect((await exchange(await code(), { resource: 'https://other.example' })).body.error).toBe('invalid_target');
    const late = await code(); clock += 6 * 60_000;
    expect((await exchange(late)).body.error).toBe('invalid_grant');
  });

  it('keeps only hashes, and replaces the refresh token each time', async () => {
    const first = (await exchange(await code())).body;
    expect(JSON.stringify(await sql`SELECT * FROM portal_connector`)).not.toContain(first.access_token);
    const refresh = (t: string) => token({ grant_type: 'refresh_token', refresh_token: t, client_id: 'claude' });
    clock += 61 * 60_000;
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, first.access_token)).status).toBe(401);
    const second = (await refresh(first.refresh_token)).body;
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, second.access_token)).status).toBe(200);
    expect((await refresh(first.refresh_token)).body.error).toBe('invalid_grant'); // a retry right away does no harm
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, second.access_token)).status).toBe(200);
    clock += 2 * 60_000;
    expect((await refresh(first.refresh_token)).body.error).toBe('invalid_grant'); // later it looks stolen: the connection ends
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, second.access_token)).status).toBe(401);
  });

  it('answers the protocol', async () => {
    const t = (await exchange(await code())).body.access_token;
    const init = async (protocolVersion: string) => (await (await rpc({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion } }, t)).json() as { result: { protocolVersion: string } }).result.protocolVersion;
    expect(await init('2025-06-18')).toBe('2025-06-18');
    expect(await init('2099-01-01')).toBe('2025-11-25');
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, t)).status).toBe(202);
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t, { 'mcp-protocol-version': '1999-01-01' })).status).toBe(400);
    expect(await (await rpc({ jsonrpc: '2.0', id: 2, method: 'nope' }, t)).json()).toMatchObject({ id: 2, error: { code: -32601 } });
    expect((await rpc([], t)).status).toBe(400);
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('drafts a page the lead cannot see, and never touches one a person opened', async () => {
    const t = (await exchange(await code())).body.access_token;
    const home = await tool('find_home', { address: '77 Juniper Bend, Keller 76248', bedrooms: 3 }, t);
    expect(home).toMatchObject({ homes: [{ account: '1', owner: 'Sample June', sqft: 1985 }], suggested: { fast: '$2,390 in about 20 days', patient: '$2,450 in about 35 days' } });
    const HOME = { address: '77 Juniper Bend', city: 'Keller', zip: '76248', account: '1', bedrooms: 3 };
    const d = await tool('draft_lead_page', { ...HOME, lead_name: 'June Sample' }, t) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(d).toMatchObject({ homes: [{ fast: '$2,390 in about 20 days' }], check_and_open_it: `${SITE}/portfolio/leads` });
    expect(d.status).toMatch(/^Draft/);
    const [row] = await sql<{ token: string; status: string }[]>`SELECT token, status FROM portal_lead WHERE id = ${d.page_id}`;
    expect(row.status).toBe('draft');
    expect((await app.request(`/api/portal/lead/${row.token}`)).status).toBe(404);
    expect(JSON.stringify(await tool('lead_pages', {}, t))).not.toContain(row.token); // no link to pass on by mistake

    // Correct the rents, then add a second home.
    expect(await tool('draft_lead_page', { ...HOME, page_id: d.page_id, fast_rent: 2300, patient_rent: 2425, patient_days: 40 }, t)).toMatchObject({ homes: [{ fast: '$2,300 in about 20 days', patient: '$2,430 in about 40 days' }] });
    expect((await tool('draft_lead_page', { address: '12 Oak Ln', city: 'Fort Worth', zip: '76179', page_id: d.page_id, fast_rent: 1900, patient_rent: 2000 }, t) as { homes: unknown[] }).homes).toHaveLength(2);
    expect(await tool('draft_lead_page', { ...HOME, lead_name: 'X Y', fast_rent: 2300 }, t)).toEqual({ error: 'Give both rents, or neither.' });
    expect(await tool('draft_lead_page', { address: '12 Oak Ln', city: 'Fort Worth', zip: '76179', lead_name: 'X Y' }, t)).toEqual({ error: expect.stringMatching(/no suggested rent/) });

    expect((await post(`/leads/${d.page_id}`, { status: 'open' }, STAFF)).status).toBe(200);
    expect(await tool('draft_lead_page', { ...HOME, page_id: d.page_id, fast_rent: 1000, patient_rent: 1100 }, t)).toEqual({ error: expect.stringMatching(/already open/) });
    const pages = await tool('lead_pages', { name: 'june juniper' }, t) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(pages.pages[0]).toMatchObject({ link: `${SITE}/portfolio/lead/${row.token}`, homes: [{ before_you_call: { on_the_deed: 'Sample June' }, ask: { length: 3 } }, {}] });
  });

  it('stops when the person disconnects, leaves, or is not staff', async () => {
    const t = (await exchange(await code())).body.access_token;
    const alive = async () => (await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t)).status;
    expect(await (await app.request('/api/portal/connect', { headers: { cookie: STAFF } })).json()).toEqual({ url: `${SITE}/api/mcp`, connected: true });
    await sql`UPDATE portal_user SET email = 'jon@elsewhere.com' WHERE id = 1`; expect(await alive()).toBe(401);
    await sql`UPDATE portal_user SET email = 'jon@westromgroup.com', disabled_at = now() WHERE id = 1`; expect(await alive()).toBe(401);
    await sql`UPDATE portal_user SET disabled_at = NULL WHERE id = 1`; expect(await alive()).toBe(200);
    await post('/connect/off', {}, STAFF); expect(await alive()).toBe(401);
  });
});
