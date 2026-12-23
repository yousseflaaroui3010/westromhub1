import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import type { QuestionMail } from './ask';
import type { County, CountyRecord } from './county';
import { tokenHash } from './crypto';
import { leadDesk, parseAddress, publicLead, questionsFor, readHome, type LeadHomeRow } from './leads';
import { rentsNear } from './nearby';
import type { Lists } from './rentvine';

/* The county in miniature: invented people and homes. */
const rec = (o: Partial<CountyRecord>): CountyRecord => ({ account: '0', address: '', city: null, owner: '', ownerAddress: '', ownerCity: '', valueCents: null, sqft: null, yearBuilt: null, pool: null, deed: null, homestead: false, taxYear: '2026', ...o });
const COUNTY: CountyRecord[] = [
  rec({ account: '1', address: '77 JUNIPER BEND', city: 'Keller', owner: 'SAMPLE JUNE', ownerAddress: '9 ELSEWHERE ST', ownerCity: 'DENVER, CO', deed: '2009-05-01', valueCents: 35_620_000, yearBuilt: 2004, sqft: 1985, pool: true }),
  rec({ account: '2', address: '77 JUNIPER BEND', city: 'Arlington', owner: 'OTHER PERSON', valueCents: 20_000_000, yearBuilt: 1980, sqft: 1400 }),
  rec({ account: '3', address: '12 OAK LN', city: 'Fort Worth', owner: 'SAMPLE JUNE' }),
];
let countyDown = false;
/** Runs before each answer, so a test can hold two calls at the same point. */
let countyHold: () => Promise<unknown> = async () => {};
const says = async <T>(v: T): Promise<T> => { await countyHold(); if (countyDown) throw new Error('no file'); return v; };
const county: County = {
  find: ({ address, city }) => {
    // Like the real one: every home with that street line, the city asked for first.
    const at = COUNTY.filter((r) => r.address === address.toUpperCase()).map((r) => ({ ...r, cityMatches: city ? r.city === city : null }));
    return says(at.sort((a, b) => Number(b.cityMatches) - Number(a.cityMatches)));
  },
  byOwner: (name) => says(COUNTY.filter((r) => name.toUpperCase().split(' ').every((w) => r.owner.split(' ').includes(w))).map((r) => ({ ...r, cityMatches: null }))),
  others: (owner, account) => { const o = COUNTY.filter((r) => r.owner === owner && r.account !== account); return says({ count: o.length, addresses: o.map((r) => `${r.address}, ${r.city}`) }); },
};

describe('making a page', () => {
  it('reads an address the way people type it, and needs the ZIP', () => {
    expect(parseAddress('77 Juniper Bend, Keller, TX 76248')).toEqual({ address: '77 Juniper Bend', city: 'Keller', zip: '76248' });
    expect(parseAddress(' 77 Juniper Bend 76248-1234 ')).toEqual({ address: '77 Juniper Bend', city: '', zip: '76248' });
    expect(parseAddress('77 Juniper Bend, Keller')).toBeNull();
    expect(parseAddress('Juniper Bend, Keller 76248')).toBeNull();
  });

  const lists = {
    properties: [['p1', '12 Cedar Elm Dr', '76248'], ['p2', '40 Red Bud Trl', '76248'], ['p3', '5 Far Away St', '75001'], ['p4', '8 Big House Ct', '76248']].map(([id, address, zip]) => ({ id, address, zip })),
    units: [['u1', 'p1', 1900], ['u2', 'p2', 2100], ['u3', 'p3', 1950], ['u4', 'p4', 4000]].map(([id, propertyId, sqft]) => ({ id, propertyId, sqft, beds: 3 })),
    leases: [['u1', 231_000, 2], ['u2', 245_500, 2], ['u3', 300_000, 2], ['u4', 500_000, 2], ['u2', 100_000, 3]].map(([unitId, rentCents, primary]) => ({ unitId, rentCents, primary })),
  } as unknown as Lists;

  it('lists our rents nearby: same ZIP, about the same size, today’s lease, the street without its number', () => {
    expect(rentsNear(lists, { zip: '76248', sqft: 1985, beds: 3 })).toEqual([
      { street: 'Cedar Elm Dr', rentCents: 231_000, sqft: 1900, beds: 3 }, { street: 'Red Bud Trl', rentCents: 245_500, sqft: 2100, beds: 3 },
    ]);
    expect(rentsNear(null, { zip: '76248', sqft: null, beds: null })).toEqual([]);
  });

  const HOME = { address: '77 Juniper Bend', city: 'Keller', zip: '76248', beds: 3, baths: 2, fast: { rentCents: 239_400, days: 20 }, wait: { rentCents: 245_000, days: 35 } };
  it('takes whole tens of dollars, and refuses a patient price that is not higher and slower', () => {
    expect(readHome(HOME)).toMatchObject({ home: { fast: { rentCents: 239_000, days: 20 } }, account: null });
    for (const bad of [{ ...HOME, wait: HOME.fast }, { ...HOME, wait: { rentCents: 260_000, days: 10 } }, { ...HOME, fast: null }, { ...HOME, zip: '7624' }, { ...HOME, city: '' }]) expect(typeof readHome(bad)).toBe('string');
  });

  it('asks the first question from what the county says', () => {
    const h = (sheet: object) => ({ sheet: { deed: null, homestead: false, livesThere: false, otherCount: 0, ...sheet } }) as unknown as LeadHomeRow;
    const first = (s: object) => questionsFor(h(s), new Date('2026-12-22'))[0];
    expect(first({ deed: '2026-06-01' })).toMatch(/not had the house long/);
    expect(first({ homestead: true, deed: '2010-01-01' })).toMatch(/living there/);
    expect(first({ otherCount: 18 })).toMatch(/a few homes/);
    expect(first({})).toBe('What is going on with the house right now?');
    expect(questionsFor(h({}), new Date())).toHaveLength(3);
  });

  it('never sends the staff sheet to the lead', () => {
    const lead = { id: 'x', token: 't', name: 'June Sample', email: 'june@example.com', status: 'open', homes: [{ ...HOME, nearby: ['Cedar Elm Dr', 'Red Bud Trl', 'Pecan St'].map((street, i) => ({ street, rentCents: 231_000 + i, sqft: 1912, beds: 3, of: `p${i}` })), sheet: { owner: 'Sample June', ownerAddress: '9 Elsewhere St', others: ['12 Oak Ln'] } }] } as never;
    const out = JSON.stringify(publicLead(lead));
    expect(out).not.toMatch(/Elsewhere|Oak|sheet|june@|Sample June|Cedar|street|1912|"of"/);
    expect(JSON.parse(out)).toMatchObject({ first: 'June', emailHint: 'j•••@example.com', homes: [{ nearby: [{ rentCents: 231_000, sqft: 1900, beds: 3 }, { rentCents: 231_001 }, { rentCents: 231_002 }] }] });
    expect(JSON.parse(out)).not.toHaveProperty('hasEmail');
  });

  const url = process.env.TEST_DATABASE_URL;
  describe.skipIf(!url)('over HTTP', () => {
    let sql: Sql;
    let app: ReturnType<typeof createApp>;
    const mails: QuestionMail[] = [];
    const rentAsked: object[] = [];
    let clock = Date.parse('2026-12-22T12:00:00Z');
    const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token';
    beforeAll(async () => {
      sql = postgres(url as string, { max: 1, onnotice: () => {} });
      await sql.unsafe('DROP SCHEMA IF EXISTS lead_test CASCADE; CREATE SCHEMA lead_test; SET search_path TO lead_test');
      await migrate(sql);
      await sql`INSERT INTO portal_user (email, name) VALUES ('jon@westromgroup.com', 'Jon Westrom'), ('andrew@example.com', 'Andrew Morgan')`;
      await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash('staff-token')}, 1, '2030-01-01'), (${tokenHash('owner-token')}, 2, '2030-01-01')`;
      await sql`INSERT INTO portal_cache (name, data, fetched_at) VALUES ('lists', ${sql.json({ ...lists, portfolios: [], owners: [] } as never)}, now())`;
      app = createApp({
        allowedOrigins: ['https://wgcassetguide.com'], store: new MemoryStore(),
        portal: {
          sql, warm: false, now: () => clock, rentvine: async () => null, estimate: async () => ({ low: 2391, high: 2453 }), sendCode: null,
          county, sendQuestion: async (m) => { mails.push(m); },
          platform: { home: async () => null, rent: async (q) => { rentAsked.push(q); return { cents: 202_500, lowCents: 195_000, highCents: 235_000, homes: 4 }; },
            stages: async (emails) => emails.map((e) => (e === 'stage@example.com' ? { stage: 'Working', state: 'active', lastContact: '2026-12-20', link: null } : e ? null : undefined)) },
        },
      });
    });
    afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS lead_test CASCADE'); await sql?.end({ timeout: 5 }); });
    const post = (path: string, body: unknown, cookie = '') => app.request(`/api/portal${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'https://wgcassetguide.com', ...(cookie ? { cookie } : {}) } });
    const get = (path: string, cookie = '') => app.request(`/api/portal${path}`, { headers: cookie ? { cookie } : {} });
    type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const json = async (r: Response | Promise<Response>) => await (await r).json() as Any;
    const onDesk = async (lead: string, q = '') => ((await json(get(`/leads${q}`, STAFF))).leads as Any[]).find((l) => l.id === lead)!;
    /** What the desk does: read the page, then change it. */
    const change = async (lead: string, body: object, q = '') => post(`/leads/${lead}`, { version: (await onDesk(lead, q)).version, ...body }, STAFF);
    const make = (o: object = {}) => json(post('/leads', { name: 'Pat Example', home: HOME, ...o }, STAFF));
    it("tells staff where the lead stands in LeadSimple, and nobody else", async () => {
      const { id } = await make({ email: 'stage@example.com' });
      const row = await onDesk(id);
      expect(row.stage).toEqual({ stage: 'Working', state: 'active', lastContact: '2026-12-20', link: null });
      expect(await (await get(`/lead/${row.token}`, STAFF)).text()).not.toMatch(/Working|stage/);
      await change(id, { status: 'closed' });
    });

    it("asks the staff platform's rent for a whole address only, for staff only", async () => {
      const home = { address: '9 Sample Rd', city: 'Fort Worth', zip: '76137', beds: '3', baths: '2', sqft: '1500' };
      expect((await post('/leads/rent', home)).status).toBe(401);
      expect((await post('/leads/rent', home, OWNER)).status).toBe(403);
      expect(await json(post('/leads/rent', home, STAFF))).toEqual({ rent: { cents: 202_500, lowCents: 195_000, highCents: 235_000, homes: 4 } });
      expect(rentAsked).toEqual([{ address: '9 Sample Rd, Fort Worth, TX 76137', zip: '76137', beds: 3, baths: 2, sqft: 1500 }]);
      for (const x of [{ address: 'Sample Rd' }, { city: '' }, { zip: '761' }, { beds: '' }]) expect(await json(post('/leads/rent', { ...home, ...x }, STAFF)), JSON.stringify(x)).toEqual({ rent: null });
      expect(rentAsked).toHaveLength(1);
    });

    const price = (index: number, fast = 230_000, wait = 240_000) => ({ index, fast: { rentCents: fast, days: 18 }, wait: { rentCents: wait, days: 30 } });
    const OAK = { ...HOME, address: '12 Oak Ln', city: 'Fort Worth', zip: '76179' };
    let token = '';

    it('is for staff only', async () => {
      for (const p of ['/leads/look', '/leads/prices', '/leads']) { expect((await post(p, {})).status).toBe(401); expect((await post(p, {}, OWNER)).status).toBe(403); }
      for (const p of ['/leads', '/leads?closed=1', '/leads/new']) { expect((await get(p)).status).toBe(401); expect((await get(p, OWNER)).status).toBe(403); }
    });

    it('looks the address up and suggests prices to start from', async () => {
      expect(await json(post('/leads/look', { address: '12 Oak Ln, Fort Worth 76179' }, STAFF))).toMatchObject({ countySays: 'found', homes: [{ account: '3', cityMatches: true }] });
      // The same street line in another city too: a person says which.
      const look = await (await post('/leads/look', { address: '77 Juniper Bend, Keller 76248' }, STAFF)).json();
      expect(look).toMatchObject({ countySays: 'several', place: { city: 'Keller', zip: '76248' }, homes: [{ account: '1', address: '77 Juniper Bend', owner: 'Sample June', sqft: 1985, cityMatches: true }, { account: '2', city: 'Arlington', cityMatches: false }] });
      expect(await (await post('/leads/look', { address: '77 Juniper Bend 76248' }, STAFF)).json()).toMatchObject({ countySays: 'several' });
      // One home, but in another city than they said (or they said none): it may be the wrong house, so a person picks.
      expect(await json(post('/leads/look', { address: '12 Oak Ln, Haslet 76052' }, STAFF))).toMatchObject({ countySays: 'several', place: { city: 'Haslet' }, homes: [{ account: '3', city: 'Fort Worth', cityMatches: false }] });
      expect(await json(post('/leads/look', { address: '12 Oak Ln 76179' }, STAFF))).toMatchObject({ countySays: 'several', place: { city: 'Fort Worth' }, homes: [{ cityMatches: null }] });
      expect(await json(post('/leads/look', { address: '1 Nowhere Rd, Keller 76248' }, STAFF))).toMatchObject({ countySays: 'none', homes: [] });
      const p = await (await post('/leads/prices', { zip: '76248', sqft: 1985, beds: 3 }, STAFF)).json();
      expect(p).toMatchObject({ fast: { rentCents: 239_000, days: 20 }, wait: { rentCents: 245_000, days: 35 } });
      expect((p as { nearby: unknown[] }).nearby).toHaveLength(2);
    });

    it('finds homes by the owner’s name, for a person to pick from', async () => {
      const r = await json(post('/leads/look', { owner: 'June Sample', sqft: 1985 }, STAFF));
      expect(r).toMatchObject({ place: null, countySays: 'several' });
      expect(r.homes.map((h: Any) => h.account)).toEqual(['1', '3']);
      expect(await json(post('/leads/look', { owner: 'Other Person' }, STAFF))).toMatchObject({ countySays: 'several', homes: [{ account: '2' }] });
      expect(await json(post('/leads/look', { owner: 'Nobody Here' }, STAFF))).toMatchObject({ countySays: 'none', homes: [] });
      expect((await post('/leads/look', { owner: ' ' }, STAFF)).status).toBe(400);
      countyDown = true;
      expect(await json(post('/leads/look', { owner: 'June Sample' }, STAFF))).toMatchObject({ place: null, countySays: 'off', homes: [] });
      countyDown = false;
    });

    it('makes a page that opens by its link, with the county facts and none of the staff notes', async () => {
      const made = await (await post('/leads', { name: 'June Sample', home: { ...HOME, account: '1' } }, STAFF)).json() as { id: string; token: string; status: string };
      ({ token } = made);
      expect(token).toMatch(/^[\w-]{22}$/);
      const res = await get(`/lead/${token}`);
      expect(res.headers.get('cache-control')).toMatch(/no-store/);
      const page = await res.json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(page).toMatchObject({ first: 'June', staff: false, homes: [{ county: 'Tarrant', valueCents: 35_620_000, ownedSince: 2009, sqft: 1985, pool: true }] });
      expect(page.team.map((t: { name: string }) => t.name)).toContain('Nathan');
      expect(JSON.stringify(page)).not.toMatch(/Denver|Elsewhere|Oak Ln|"sheet"|"account"/i);
      // Our other clients: only two homes nearby, so their rents are not shown at all. Staff see them, with the streets.
      expect(page.homes[0].nearby).toEqual([]);
      expect(JSON.stringify(page)).not.toMatch(/Cedar|Red Bud|street/i);
      expect((await get('/lead/AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
      expect((await get('/lead/1')).status).toBe(404);
    });

    it('writes down what the lead opens, not what staff open, and gives staff the call sheet', async () => {
      await post(`/lead/${token}/opened`, { kind: 'paper', key: 'agreement', label: 'Management agreement' });
      expect(await (await post(`/lead/${token}/opened`, { kind: 'page', key: 'rent', label: 'Your rent' }, STAFF)).json()).toMatchObject({ kept: false });
      expect((await post(`/lead/${token}/opened`, { kind: 'nonsense', key: 'x', label: 'x' })).status).toBe(400);
      const { leads } = await (await get('/leads', STAFF)).json() as { leads: Record<string, any>[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(leads[0].opened.map((o: { label: string }) => o.label)).toEqual(['Management agreement']);
      expect(leads[0].homes[0].sheet).toMatchObject({ owner: 'Sample June', ownerAddress: '9 Elsewhere St, Denver, CO', livesThere: false, otherCount: 1, others: ['12 Oak Ln, Fort Worth'] });
      expect(leads[0].homes[0].questions).toHaveLength(3);
    });

    it('shows the photo of the person who answers now, and nobody’s email', async () => {
      const team = async () => (await json(get(`/lead/${token}`))).team as Any[];
      expect((await team()).map((t) => t.photo)).toEqual(['nathan', 'raeann', 'marifer', 'heather', 'andrea', 'jon'].map((n) => `/team/${n}.webp`));
      await sql`INSERT INTO portal_team (topic, name, title, email, phone) VALUES ('repairs', 'Robin', 'Repairs', 'robin@westromgroup.com', '(817) 555-0100')`;
      expect((await team())[0]).toEqual({ topic: 'repairs', name: 'Robin', title: 'Repairs', phone: '(817) 555-0100', photo: null });
      expect(await (await get(`/lead/${token}`)).text()).not.toContain('@');
      await sql`DELETE FROM portal_team`;
    });

    it('keeps the city they typed when the county has the home in another one', async () => {
      const p = await make({ home: { ...OAK, city: 'Haslet', account: '3' } });
      expect((await json(get(`/lead/${p.token}`))).homes[0]).toMatchObject({ city: 'Haslet', county: 'Tarrant' });
    });

    it('takes the first screen too, and the same thing again within a minute is one thing', async () => {
      const p = await make();
      const map = { kind: 'page', key: 'map', label: 'Opened the page' };
      expect(await json(post(`/lead/${p.token}/opened`, map))).toMatchObject({ kept: true });
      for (let i = 0; i < 5; i++) expect(await json(post(`/lead/${p.token}/opened`, map))).toMatchObject({ ok: true, kept: false });
      await post(`/lead/${p.token}/opened`, { ...map, key: 'rent', label: 'Your rent' });
      expect((await onDesk(p.id)).opened.map((o: Any) => o.key)).toEqual(['map', 'rent']);
      await sql`UPDATE portal_lead_event SET at = at - interval '2 minutes' WHERE lead_id = ${p.id}`;
      expect(await json(post(`/lead/${p.token}/opened`, map))).toMatchObject({ kept: true });
    });

    it('sends a question as a new lead’s, to the right person, and asks for an email when none is known', async () => {
      expect(await json(post(`/lead/${token}/ask`, { topic: 'jon', text: 'Can we talk?' }))).toMatchObject({ code: 'email' });
      expect(await json(post(`/lead/${token}/ask`, { topic: 'leasing', text: 'Do you allow dogs?', email: 'June@example.com' }))).toMatchObject({ state: 'sent', to: 'Marifer', emailHint: 'j•••@example.com' });
      expect(mails.at(-1)).toMatchObject({ to: { email: 'marifer@westromgroup.com' }, from: { name: 'June Sample', email: 'june@example.com' }, home: '77 Juniper Bend, Keller', topic: 'New lead, leasing', who: 'lead', link: '/portfolio/leads' });
    });

    it('uses an email typed with a question once: a wrong one is not kept, and staff see it', async () => {
      const p = await make();
      const send = (o: object) => json(post(`/lead/${p.token}/ask`, { topic: 'jon', text: 'Can we talk?', ...o }));
      const hint = async () => (await json(get(`/lead/${p.token}`))).emailHint;
      expect(await send({ email: 'typo@exmaple.com' })).toMatchObject({ ok: true });
      expect(await hint()).toBeNull();
      expect(await send({})).toMatchObject({ code: 'email' }); // the next visitor is not answered at someone else's
      expect((await onDesk(p.id)).email).toBeNull();
      expect((await onDesk(p.id)).opened).toMatchObject([{ kind: 'fact', key: 'email', label: 'Gave this email: typo@exmaple.com' }, { kind: 'question', label: 'Can we talk?' }]);

      await change(p.id, { email: 'Pat@example.com' });
      expect(await hint()).toBe('p•••@example.com');
      expect(await send({ text: 'Hello?' })).toMatchObject({ emailHint: 'p•••@example.com' });
      expect(mails.at(-1)!.from.email).toBe('pat@example.com');
      expect(await send({ text: 'From my work email', email: 'work@example.com' })).toMatchObject({ emailHint: 'w•••@example.com' });
      expect(mails.at(-1)!.from.email).toBe('work@example.com');
      expect(await send({ text: 'Oops', email: 'not an email' })).toMatchObject({ code: 'email' }); // not quietly answered elsewhere
      expect((await onDesk(p.id)).email).toBe('pat@example.com');
      expect((await change(p.id, { email: 'nonsense' })).status).toBe(400);
      expect((await change(p.id, { email: '' })).status).toBe(200);
      expect(await hint()).toBeNull();
    });

    it('sends a staff member’s test to themselves, and leaves no trace', async () => {
      const p = await make({ email: 'pat@example.com' });
      expect(await json(post(`/lead/${p.token}/ask`, { topic: 'jon', text: 'A test', email: 'other@example.com' }, STAFF))).toMatchObject({ to: 'Jon Westrom', test: true, emailHint: 'j•••@westromgroup.com' });
      expect(mails.at(-1)).toMatchObject({ to: { email: 'jon@westromgroup.com' }, cc: null, from: { email: 'jon@westromgroup.com' }, test: true });
      expect((await onDesk(p.id)).opened).toEqual([]);
    });

    it('a lot of clicking does not push a question off the desk', async () => {
      const p = await make({ email: 'pat@example.com' });
      await post(`/lead/${p.token}/ask`, { topic: 'jon', text: 'Please call me' });
      await sql`INSERT INTO portal_lead_event (lead_id, at, kind, key, label) SELECT ${p.id}::uuid, now() + n * interval '1 second', 'page', 'p' || n, 'x' FROM generate_series(1, 60) n`;
      const { opened } = await onDesk(p.id);
      expect(opened).toHaveLength(41);
      expect(opened[0].label).toBe('Please call me');
    });

    it('opens a page only with the prices of every home, for the page as the person saw it', async () => {
      const p = await make({ draft: true });
      expect((await get(`/lead/${p.token}`)).status).toBe(404);
      expect((await get(`/lead/${p.token}`, STAFF)).status).toBe(200);
      const seen = (await onDesk(p.id)).version;
      // Meanwhile Claude adds a home to the draft.
      const desk = leadDesk({ sql, county, estimate: null, now: () => clock });
      expect(await desk.change((await desk.row(p.id))!, { home: OAK })).toMatchObject({ status: 'draft', version: seen + 1 });

      const stale = await post(`/leads/${p.id}`, { version: seen, prices: [price(0)], status: 'open' }, STAFF);
      expect([stale.status, (await json(stale)).code]).toEqual([409, 'changed']);
      for (const body of [{ status: 'open' }, { status: 'open', prices: [price(0)] }, { status: 'open', prices: [price(0), price(0)] }]) {
        const r = await change(p.id, body);
        expect([r.status, (await json(r)).code]).toEqual([400, 'prices']);
      }
      for (const index of [0.5, 2, -1, 'x']) expect((await change(p.id, { status: 'open', prices: [price(0), { ...price(1), index }] })).status).toBe(400);
      expect((await post(`/leads/${p.id}`, { status: 'closed' }, STAFF)).status).toBe(400); // the desk says which version it saw
      expect((await change(p.id, { status: 'draft' })).status).toBe(400);
      expect(await onDesk(p.id)).toMatchObject({ status: 'draft', version: seen + 1, homes: [{ fast: { rentCents: 239_000 } }, { address: '12 Oak Ln' }] }); // nothing written
      expect((await get(`/lead/${p.token}`)).status).toBe(404);

      expect(await json(change(p.id, { status: 'open', prices: [price(0), price(1, 180_000, 190_000)] }))).toEqual({ ok: true, status: 'open', version: seen + 2 });
      expect((await json(get(`/lead/${p.token}`))).homes).toMatchObject([{ fast: { rentCents: 230_000, days: 18 }, county: null, valueCents: null }, { fast: { rentCents: 180_000 } }]);
      // Open already: a price needs no second opening.
      expect((await change(p.id, { prices: [price(0, 220_000)] })).status).toBe(200);
      expect(await desk.change((await desk.row(p.id))!, { version: 1, email: 'x@example.com' })).toMatchObject({ code: 'changed' });
    });

    it('reopens a draft, a page or a closed page whose time is over, in one call, with prices, for 120 days', async () => {
      const DAY = 86_400_000;
      const draft = await make({ draft: true }), open = await make(), closed = await make();
      await change(closed.id, { status: 'closed' });
      expect((await get(`/lead/${closed.token}`)).status).toBe(404);
      const start = clock;
      clock += 121 * DAY;
      for (const p of [draft, open, closed]) {
        const q = p === closed ? '?closed=1' : '';
        expect((await get(`/lead/${p.token}`)).status).toBe(404);
        expect((await onDesk(p.id, q)).status).toBe(p === closed ? 'closed' : 'expired');
        expect(await json(change(p.id, { status: 'open' }, q))).toMatchObject({ code: 'prices' });
        expect(await json(change(p.id, { status: 'open', prices: [price(0)] }, q))).toMatchObject({ ok: true, status: 'open' });
        expect(await onDesk(p.id)).toMatchObject({ status: 'open', until: new Date(clock + 120 * DAY).toISOString() });
        expect((await json(get(`/lead/${p.token}`))).homes[0].fast.rentCents).toBe(230_000);
      }
      clock = start;
    });

    it('never loses a home when two are added at once: the second is told to look again', async () => {
      const p = await make();
      const { version } = await onDesk(p.id);
      let arrived = 0, go = () => {};
      const both = new Promise<void>((r) => { go = r; });
      countyHold = async () => { if (++arrived === 2) go(); await both; }; // both have read the page before either writes
      const add = (address: string) => post(`/leads/${p.id}`, { version, home: { ...HOME, address, account: '9' } }, STAFF);
      const answers = await Promise.all([add('1 First St'), add('2 Second St')]);
      countyHold = async () => {};
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const won = answers[0].status === 200 ? '1 First St' : '2 Second St', lost = won === '1 First St' ? '2 Second St' : '1 First St';
      expect((await onDesk(p.id)).homes.map((h: Any) => h.address)).toEqual(['77 Juniper Bend', won]);
      await change(p.id, { home: { ...HOME, address: lost } });
      expect((await json(get(`/lead/${p.token}`))).homes.map((h: Any) => h.address)).toEqual(['77 Juniper Bend', won, lost]);
    });

    it('keeps what the county said when a home is corrected while the county does not answer', async () => {
      const p = await make({ home: { ...HOME, account: '1' } });
      countyDown = true;
      await change(p.id, { home: { ...HOME, beds: 4, account: '1' } });
      expect((await onDesk(p.id)).homes).toMatchObject([{ beds: 4, valueCents: 35_620_000, sheet: { owner: 'Sample June' } }]);
      // Another house at the same street line: never the first one's facts under its name.
      await change(p.id, { home: { ...HOME, account: '2' } });
      expect((await onDesk(p.id)).homes).toMatchObject([{ valueCents: null, sheet: null }]);
      await change(p.id, { home: HOME }); // "not that house": its facts go
      countyDown = false;
      expect((await onDesk(p.id)).homes).toMatchObject([{ valueCents: null, sheet: null }]);
    });

    it('starts from the people who wrote on the website', async () => {
      const at = new Date(clock - 86_400_000);
      const lead = async (n: number, payload: object, o: Any = {}) => {
        const sid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        await sql`INSERT INTO lead (submission_id, received_at, status, attempts, payload, estimate, reply) VALUES (${sid}, ${new Date((o.at ?? at).getTime() - n * 1000)}, ${o.status ?? 'delivered'}, ${o.attempts ?? 1},
          ${sql.json({ name: '', email: '', phone: '', lead_type: null, zip: '76248', sqft: 1985, bedrooms: null, ...payload } as never)}, ${o.estimate ? sql.json(o.estimate) : null}, ${o.reply ? sql.json(o.reply) : null})`;
        return sid;
      };
      const a = await lead(1, { name: 'Ann Owner', email: 'Ann@example.com', phone: '+18175550100', lead_type: 'owner', bedrooms: '5+' }, { estimate: { low: 2391, high: 2453, comps: [{ rent: 1 }] } });
      const b = await lead(2, { email: 'who@example.com' }, { reply: { ok: true, estimate: { low: 1800, high: 1950 } } });
      const c = await lead(3, { name: 'Undelivered Person', phone: '+18175550101' }, { status: 'dead', attempts: 30 });
      await lead(4, { name: 'A Tenant', lead_type: 'tenant' });
      await lead(5, { name: 'A Vendor', lead_type: 'vendor' });
      await lead(6, {}); // an estimate, nobody's name
      await lead(7, { name: 'Flood' }, { status: 'held' });
      await lead(8, { name: 'Closed flood' }, { status: 'dead', attempts: 0 });
      await lead(9, { name: 'Long Ago' }, { at: new Date(clock - 31 * 86_400_000) });
      const list = async () => (await json(get('/leads/new', STAFF))).leads as Any[];
      expect(await list()).toEqual([
        { id: a, at: new Date(at.getTime() - 1000).toISOString(), name: 'Ann Owner', email: 'ann@example.com', phone: '+18175550100', zip: '76248', sqft: 1985, beds: 5, estimate: { low: 2391, high: 2453 }, pageId: null, stage: null },
        { id: b, at: new Date(at.getTime() - 2000).toISOString(), name: null, email: 'who@example.com', phone: null, zip: '76248', sqft: 1985, beds: null, estimate: { low: 1800, high: 1950 }, pageId: null, stage: null },
        expect.objectContaining({ id: c, name: 'Undelivered Person' }),
      ]);

      for (const bad of ['00000000-0000-4000-8000-999999999999', '-'.repeat(36), 7]) expect((await post('/leads', { name: 'Ann Owner', submissionId: bad, home: HOME }, STAFF)).status).toBe(400);
      const first = await make({ name: 'Ann Owner', submissionId: a });
      expect((await list())[0].pageId).toBe(first.id);
      // One person, one page: a second is not made, and the answer says where the first is.
      const again = await post('/leads', { name: 'Ann Owner', submissionId: a, home: HOME }, STAFF);
      expect([again.status, await again.json()]).toEqual([409, { error: 'This lead already has a page.', code: 'made', pageId: first.id }]);
      await change(first.id, { status: 'closed' });
      const next = await make({ name: 'Ann Owner', submissionId: a });
      expect((await list())[0].pageId).toBe(next.id); // the one in use
      await change(next.id, { status: 'closed' });
      await change(first.id, { status: 'open', prices: [price(0)] }, '?closed=1');

      // A second website lead for a page that is already there is no longer new either.
      const other = (await list()).find((l) => l.id !== a && !l.pageId)!;
      expect((await change(first.id, { submissionId: other.id })).status).toBe(200);
      expect((await list()).filter((l) => l.pageId === first.id)).toHaveLength(2);
      expect((await change(first.id, { submissionId: '00000000-0000-4000-8000-999999999999' })).status).toBe(400);

      for (let n = 20; n < 55; n++) await lead(n, { name: `Person ${n}` });
      expect(await list()).toHaveLength(30);
      expect((await list())[0].id).toBe(a);
    });

    it('corrects a home written down wrong, in its place', async () => {
      const p = await make();
      await change(p.id, { home: OAK });
      expect((await change(p.id, { home: { ...HOME, zip: '76052', beds: 5 }, replace: 0 })).status).toBe(200);
      expect((await onDesk(p.id)).homes).toMatchObject([{ zip: '76052', beds: 5, baths: 2, pool: null }, { address: '12 Oak Ln' }]);
      expect((await change(p.id, { home: OAK, replace: 0 })).status).toBe(400); // it is there already
      expect((await change(p.id, { home: HOME, replace: 7 })).status).toBe(400);
    });

    it('says which home a question is about', async () => {
      const p = await make();
      await change(p.id, { home: OAK });
      await change(p.id, { status: 'open', prices: [price(0), price(1)] });
      const ask = async (n: number, home?: number) => { await post(`/lead/${p.token}/ask`, { topic: 'repairs', text: `Is the roof a problem? ${n}`, email: 'june@example.com', home }); return mails.at(-1)!.home; };
      expect(await ask(1, 1)).toBe('12 Oak Ln, Fort Worth');
      expect(await ask(2)).toBe('77 Juniper Bend, Keller; 12 Oak Ln, Fort Worth');
      expect(await ask(3, 9)).toBe('77 Juniper Bend, Keller; 12 Oak Ln, Fort Worth');
    });

    it('takes a wrong home off a page, never the last one', async () => {
      const p = await make();
      await change(p.id, { home: { ...HOME, address: '12 Oak Ln', city: 'Fort Worth', zip: '76179' } });
      expect((await change(p.id, { removeHome: 5 })).status).toBe(400);
      expect((await change(p.id, { removeHome: 0, prices: [] })).status).toBe(400);
      expect((await change(p.id, { removeHome: 0 })).status).toBe(200);
      expect((await onDesk(p.id))!.homes.map((h: { address: string }) => h.address)).toEqual(['12 Oak Ln']);
      expect((await change(p.id, { removeHome: 0 })).status).toBe(400);
    });

    it('says how many pages are not shown, and keeps closed ones within reach', async () => {
      const before = await json(get('/leads', STAFF));
      expect(before.more).toBe(0);
      const p = await make();
      await change(p.id, { status: 'closed' });
      expect(await onDesk(p.id)).toBeUndefined();
      const closed = await json(get('/leads?closed=1', STAFF));
      expect(closed.leads[0]).toMatchObject({ id: p.id, status: 'closed', homes: [{ address: '77 Juniper Bend' }] });
      const fill = (status: string, n: number) => sql`INSERT INTO portal_lead (id, token, name, homes, status, expires_at, created_at)
        SELECT gen_random_uuid(), ${status} || i, 'Filler', '[]', ${status}, '2030-01-01', '2020-01-01' FROM generate_series(1, ${n}::int) i`;
      await fill('draft', 100); await fill('closed', 50);
      const all = await json(get('/leads', STAFF));
      expect([all.leads.length, all.more]).toEqual([100, before.leads.length]);
      const old = await json(get('/leads?closed=1', STAFF));
      expect([old.leads.length, old.more]).toEqual([50, closed.leads.length]);
    });

    it('answers "not found" for an id that is not one', async () => {
      expect((await post(`/leads/${'-'.repeat(36)}`, { version: 1 }, STAFF)).status).toBe(404);
    });
  });
});
