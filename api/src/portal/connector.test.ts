import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import type { County, CountyRecord } from './county';
import { tokenHash } from './crypto';

const url = process.env.TEST_DATABASE_URL;
const SITE = 'https://wgcassetguide.com', BACK = 'https://claude.ai/api/mcp/auth_callback';
/* Invented home and owner. */
const REC: CountyRecord = { account: '1', address: '77 JUNIPER BEND', city: 'Keller', owner: 'SAMPLE JUNE', ownerAddress: '9 ELSEWHERE ST', ownerCity: 'DENVER, CO', valueCents: 35_620_000, sqft: 1985, yearBuilt: 2004, pool: true, deed: '2009-05-01', homestead: false, taxYear: '2026' };
/** Runs while the county is being read: what a person does on the desk meanwhile. */
let meanwhile: (() => Promise<unknown>) | null = null;
const county: County = { find: async (q) => {
  await meanwhile?.(); meanwhile = null;
  if (/^77 juniper bend/i.test(q.address)) return [{ ...REC, cityMatches: true }];
  // One home, in another city than the one people type.
  if (/^5 elm st/i.test(q.address)) return [{ ...REC, account: '5', address: '5 ELM ST', city: 'Fort Worth', cityMatches: q.city ? /fort worth/i.test(q.city) : null }];
  return [];
}, byOwner: async () => [], others: async () => ({ count: 0, addresses: [] }) };

/* The desk answers as agreed for leads.ts: one home in another city is 'several', and new leads come from the website. */
const NEW = { id: '6f0d7c1e-0000-4000-8000-000000000001', at: new Date('2026-12-21T15:00:00Z'), name: 'June Sample', email: 'june@example.com', phone: '817-555-0100', zip: '76248', sqft: 1985, beds: 3, estimate: { low: 2391, high: 2453 }, pageId: null };
vi.mock('./leads', async (load) => {
  const real = await load<typeof import('./leads')>();
  const elm = (cityMatches: boolean | null) => ({ account: '5', address: '5 Elm St', city: 'Fort Worth', owner: 'Sample June', sqft: 1985, yearBuilt: 2004, pool: true, cityMatches });
  return { ...real, leadDesk: (d: Parameters<typeof real.leadDesk>[0]) => {
    const desk = real.leadDesk(d);
    return { ...desk,
      look: async (a: unknown) => (/^5 elm/i.test(String(a)) ? { place: { address: '5 Elm St', city: 'Keller', zip: '76248' }, countySays: 'several' as const, homes: [elm(false)] } : desk.look(a)),
      lookOwner: async (owner: unknown, sqft: unknown) => ({ place: null, countySays: 'several' as const, homes: owner === 'June Sample' && sqft === 1985 ? [elm(null)] : [] }),
      fromWebsite: async () => [NEW],
    };
  } };
});

describe.skipIf(!url)('the connector', () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  let clock = Date.parse('2026-12-22T12:00:00Z');
  let sent = 0;
  const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token';
  const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
  const ASK = { response_type: 'code', client_id: 'claude', redirect_uri: BACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'st&1', scope: 'leads', resource: `${SITE}/api/mcp` };

  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS connector_test CASCADE; CREATE SCHEMA connector_test; SET search_path TO connector_test');
    await migrate(sql);
    await sql`INSERT INTO portal_user (email, name) VALUES ('jon@westromgroup.com', 'Jon Westrom'), ('andrew@example.com', 'Andrew Morgan')`;
    await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash('staff-token')}, 1, '2030-01-01'), (${tokenHash('owner-token')}, 2, '2030-01-01')`;
    app = createApp({ allowedOrigins: [SITE], store: new MemoryStore(), portal: { sql, warm: false, now: () => clock, rentvine: async () => null, estimate: async () => ({ low: 2391, high: 2453 }), sendCode: null, county, sendQuestion: async () => { sent++; } } });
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

  const GROK = 'https://grok.com/connectors-oauth-exchange-code/';
  it('registers Claude and Grok, and nobody else', async () => {
    const reg = (redirect_uris: unknown) => app.request('/api/mcp/register', { method: 'POST', body: JSON.stringify({ redirect_uris }), headers: { 'content-type': 'application/json' } });
    expect((await reg([BACK])).status).toBe(201);
    // Grok's published list has a computer's own address too: those are left out, never used.
    const grok = await reg([GROK, 'https://console.x.ai/connectors-oauth-exchange-code/', 'http://localhost:8787/callback', 'http://127.0.0.1:8787/callback']);
    expect([grok.status, await grok.json()]).toEqual([201, expect.objectContaining({ client_id: 'grok', client_name: 'Grok', redirect_uris: [GROK, 'https://console.x.ai/connectors-oauth-exchange-code/'] })]);
    // Only what the companies publish today, to the letter.
    for (const bad of [['http://localhost:8787/callback'], [BACK, GROK], ['https://grok.com/connectors-oauth-exchange-code'], ['https://grok.com/other/'], ['https://claude.com/api/mcp/auth_callback'], ['https://www.cursor.com/agents/mcp/oauth/callback']]) expect((await reg(bad)).status).toBe(400);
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

  it('says who is asking and where they go back to, before anyone presses Allow', async () => {
    const ask = async (over: object, cookie = STAFF) => app.request(`/api/portal/connect?${new URLSearchParams({ ...ASK, ...over })}`, { headers: { cookie } });
    expect(await (await ask({})).json()).toMatchObject({ asking: { name: 'Claude', host: 'claude.ai' } });
    expect(await (await ask({ client_id: 'grok', redirect_uri: GROK })).json()).toMatchObject({ asking: { name: 'Grok', host: 'grok.com' } });
    // One assistant's name with the other's address is nobody.
    for (const bad of [{ redirect_uri: 'https://evil.example/cb' }, { redirect_uri: GROK }, { client_id: 'grok' }, { code_challenge: '' }]) {
      expect(await (await ask(bad)).json()).toMatchObject({ asking: null });
      expect((await post('/connect', { ...ASK, ...bad, allow: true }, STAFF)).status).toBe(400);
    }
    expect((await ask({}, OWNER)).status).toBe(403);
  });

  it('connects Grok apart from Claude: their codes and tokens do not mix, and each can be stopped alone', async () => {
    const grokCode = async () => { const to = new URL((await (await post('/connect', { ...ASK, client_id: 'grok', redirect_uri: GROK, allow: true }, STAFF)).json() as { to: string }).to); expect(to.origin + to.pathname).toBe(GROK); return to.searchParams.get('code')!; };
    const asGrok = { client_id: 'grok', redirect_uri: GROK };
    expect((await exchange(await grokCode(), { redirect_uri: GROK })).body.error).toBe('invalid_grant'); // Claude with Grok's code
    const g = (await exchange(await grokCode(), asGrok)).body, c = (await exchange(await code())).body;
    expect((await token({ grant_type: 'refresh_token', refresh_token: g.refresh_token, client_id: 'claude' })).body.error).toBe('invalid_grant');
    const alive = async (t: string) => (await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t)).status;
    const connected = async () => (await (await app.request('/api/portal/connect', { headers: { cookie: STAFF } })).json() as { connected: string[] }).connected;
    expect([await alive(g.access_token), await alive(c.access_token), await connected()]).toEqual([200, 200, ['claude', 'grok']]);
    await tool('draft_lead_page', { address: '1 Oak Ln', city: 'Fort Worth', zip: '76179', lead_name: 'Gro Sample', fast_rent: 1900, patient_rent: 2000 }, g.access_token);
    expect(await sql`SELECT action FROM portal_audit WHERE action LIKE 'lead_drafted%' ORDER BY id DESC LIMIT 1`).toEqual([{ action: 'lead_drafted_by_grok' }]);
    await post('/connect/off', { client: 'grok' }, STAFF);
    expect([await alive(g.access_token), await alive(c.access_token), await connected()]).toEqual([401, 200, ['claude']]);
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
    // The answer got lost: asking again right away gives tokens that work, and does no harm to the ones that did arrive.
    clock += 50_000;
    const again = await refresh(first.refresh_token);
    expect(again.status).toBe(200);
    expect(again.body.expires_in).toBe(3550);
    for (const t of [again.body.access_token, second.access_token]) expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t)).status).toBe(200);
    const third = await refresh(again.body.refresh_token);
    expect(third.status).toBe(200);
    // Later it looks stolen: the connection ends, whoever has it.
    clock += 61_000;
    expect((await refresh(again.body.refresh_token)).body.error).toBe('invalid_grant');
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, third.body.access_token)).status).toBe(401);
    expect((await refresh(third.body.refresh_token)).body.error).toBe('invalid_grant');
  });

  it('gives two refreshes at the same moment tokens that both work', async () => {
    const pool = postgres(url as string, { max: 4, onnotice: () => {}, connection: { search_path: 'connector_test' } });
    const two = createApp({ allowedOrigins: [SITE], store: new MemoryStore(), portal: { sql: pool, warm: false, now: () => clock, rentvine: async () => null, estimate: null, sendCode: null, county } });
    const first = (await exchange(await code())).body;
    const ask = () => two.request('/api/mcp/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: 'claude' }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    const got = await Promise.all([ask(), ask(), ask()]);
    await pool.end({ timeout: 5 });
    expect(got.map((r) => r.status)).toEqual([200, 200, 200]);
    const all = await Promise.all(got.map((r) => r.json() as Promise<Record<string, string>>));
    for (const t of all) expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t.access_token)).status).toBe(200);
    for (const t of all) expect((await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'claude' })).status).toBe(200);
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

  /** What a person does on the desk. */
  const open = async (id: string) => {
    const { leads } = await (await app.request('/api/portal/leads', { headers: { cookie: STAFF } })).json() as { leads: { id: string; version?: number; homes: { fast: object; wait: object }[] }[] };
    const l = leads.find((x) => x.id === id)!;
    expect((await post(`/leads/${id}`, { status: 'open', version: l.version, prices: l.homes.map((h, index) => ({ index, fast: h.fast, wait: h.wait })) }, STAFF)).status).toBe(200);
  };

  it('never takes a house in another city for the one that was asked for', async () => {
    const t = (await exchange(await code())).body.access_token;
    const found = await tool('find_home', { address: '5 Elm St, Keller 76248', bedrooms: 3 }, t);
    expect(found).toMatchObject({ homes: [{ account: '5', city: 'Fort Worth', city_matches: false }], note: expect.stringMatching(/^Not certain.*city.*even when there is only one/) });
    expect(found).not.toHaveProperty('suggested');
    const HOME = { address: '5 Elm St', city: 'Keller', zip: '76248', account: '5', lead_name: 'June Sample', fast_rent: 2300, patient_rent: 2400 };
    const before = (await sql`SELECT id FROM portal_lead`).length;
    expect(await tool('draft_lead_page', HOME, t)).toEqual({ error: expect.stringMatching(/Nothing was drafted.*Fort Worth, not in Keller.*Ask the person.*person_confirmed/) });
    expect(await tool('draft_lead_page', { ...HOME, person_confirmed: 'yes' }, t)).toEqual({ error: expect.stringMatching(/Ask the person/) });
    expect(await tool('draft_lead_page', { ...HOME, account: '999', person_confirmed: true }, t)).toEqual({ error: expect.stringMatching(/not a home at this address/) });
    expect((await sql`SELECT id FROM portal_lead`).length).toBe(before);
    const d = await tool('draft_lead_page', { ...HOME, person_confirmed: true }, t) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(d.status).toMatch(/^Draft/);
    // Settled for this page: correcting the rents does not ask again. The right city never asks.
    expect(await tool('draft_lead_page', { ...HOME, page_id: d.page_id, fast_rent: 2200 }, t)).toMatchObject({ page_id: d.page_id });
    expect(await tool('draft_lead_page', { ...HOME, city: 'Fort Worth' }, t)).toHaveProperty('page_id');
  });

  it('shows new website leads, and finds a home by its owner as a question, not an answer', async () => {
    const t = (await exchange(await code())).body.access_token;
    expect(await tool('new_leads', {}, t)).toMatchObject({ leads: [{ website_lead: NEW.id, name: 'June Sample', phone: '817-555-0100', estimate_they_saw: '$2,391 to $2,453 a month', page_id: null }] });
    expect(await tool('find_home', { owner: 'June Sample', sqft: 1985 }, t)).toMatchObject({ homes: [{ account: '5', city: 'Fort Worth', city_matches: null }], note: expect.stringMatching(/^Not certain/) });
  });

  it('can only look and draft: no words sent to it open a page, change an open one or send anything', async () => {
    const t = (await exchange(await code())).body.access_token;
    const list = (await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, t)).json() as { result: { tools: { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { properties: object } }[] } }).result.tools;
    expect(list.map((x) => [x.name, x.annotations.readOnlyHint])).toEqual([['find_home', true], ['draft_lead_page', false], ['lead_pages', true], ['new_leads', true]]);
    expect(Object.keys(list[1].inputSchema.properties)).not.toEqual(expect.arrayContaining([expect.stringMatching(/status|open|send|publish/)]));

    const HOME = { address: '77 Juniper Bend', city: 'Keller', zip: '76248', account: '1', bedrooms: 3 };
    const FORCE = { status: 'open', open: true, draft: false, version: 1, expires_at: '2030-01-01', prices: [{ index: 0, fast: { rentCents: 239_000, days: 20 }, wait: { rentCents: 245_000, days: 35 } }] };
    const { page_id } = await tool('draft_lead_page', { ...HOME, ...FORCE, lead_name: 'Force Sample', lead_email: 'force@example.com' }, t) as Record<string, string>;
    await tool('draft_lead_page', { ...HOME, ...FORCE, page_id }, t);
    const row = async () => (await sql<{ status: string; homes: unknown }[]>`SELECT status, homes FROM portal_lead WHERE id = ${page_id}`)[0];
    expect((await row()).status).toBe('draft');
    // Neither do the desk's own addresses open with its token.
    const desk = await app.request(`/api/portal/leads/${page_id}`, { method: 'POST', body: JSON.stringify(FORCE), headers: { 'content-type': 'application/json', origin: SITE, authorization: `Bearer ${t}` } });
    expect(desk.status).toBe(401);

    // A person opens it while Claude is still looking up the second home: the open page stays as the person saw it.
    let opened: unknown;
    meanwhile = async () => { await open(page_id); opened = (await row()).homes; };
    expect(await tool('draft_lead_page', { ...HOME, address: '5 Elm St', city: 'Fort Worth', account: '5', page_id, fast_rent: 1000, patient_rent: 1100 }, t)).toEqual({ error: expect.stringMatching(/Nothing was changed.*already open to the lead.*Only a person/) });
    expect(await row()).toEqual({ status: 'open', homes: opened });
    await sql`UPDATE portal_lead SET status = 'closed' WHERE id = ${page_id}`;
    expect(await tool('draft_lead_page', { ...HOME, page_id }, t)).toEqual({ error: expect.stringMatching(/page is closed/) });
    expect(sent).toBe(0);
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

    // Bedrooms only: the rents the person gave stay.
    expect(await tool('draft_lead_page', { address: HOME.address, city: 'Keller', zip: '76248', page_id: d.page_id, bedrooms: 4 }, t)).toMatchObject({ rents_came_from: 'Not changed.', homes: [{ fast: '$2,300 in about 20 days', patient: '$2,430 in about 40 days' }, {}] });
    const [kept] = await sql<{ h: { beds: number; sheet: { account: string } | null } }[]>`SELECT homes -> 0 AS h FROM portal_lead WHERE id = ${d.page_id}`;
    expect([kept.h.beds, kept.h.sheet?.account]).toEqual([4, '1']);

    await open(d.page_id);
    expect(await tool('draft_lead_page', { ...HOME, page_id: d.page_id, fast_rent: 1000, patient_rent: 1100 }, t)).toEqual({ error: expect.stringMatching(/already open/) });
    const pages = await tool('lead_pages', { name: 'june juniper' }, t) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(pages.pages[0]).toMatchObject({ link: `${SITE}/portfolio/lead/${row.token}`, homes: [{ before_you_call: { on_the_deed: 'Sample June' }, ask: { length: 3 } }, {}] });
  });

  it('stops when the person disconnects, leaves, or is not staff', async () => {
    const t = (await exchange(await code())).body.access_token;
    const alive = async () => (await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, t)).status;
    expect(await (await app.request('/api/portal/connect', { headers: { cookie: STAFF } })).json()).toEqual({ url: `${SITE}/api/mcp`, connected: ['claude'], asking: null });
    await sql`UPDATE portal_user SET email = 'jon@elsewhere.com' WHERE id = 1`; expect(await alive()).toBe(401);
    await sql`UPDATE portal_user SET email = 'jon@westromgroup.com', disabled_at = now() WHERE id = 1`; expect(await alive()).toBe(401);
    await sql`UPDATE portal_user SET disabled_at = NULL WHERE id = 1`; expect(await alive()).toBe(200);
    await post('/connect/off', {}, STAFF); expect(await alive()).toBe(401);
  });
});
