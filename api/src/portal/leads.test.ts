import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import type { QuestionMail } from './ask';
import { countyHomes, tarrantCounty, type CountyRecord } from './county';
import { tokenHash } from './crypto';
import { parseAddress, publicLead, questionsFor, readHome, rentsNear, type LeadHomeRow } from './leads';
import type { Lists } from './rentvine';

/* A county file in miniature: invented people and homes, the real columns. */
const COLS = ['RP', 'Appraisal_Year', 'Account_Num', 'Owner_Name', 'Owner_Address', 'Owner_CityState', 'Situs_Address', 'Exemption_Code', 'State_Use_Code', 'City', 'Deed_Date', 'Total_Value', 'Num_Bathrooms', 'Year_Built', 'Living_Area', 'Swimming_Pool_Ind'];
const row = (o: Record<string, string>) => COLS.map((c) => ({ RP: 'R', Appraisal_Year: '2026', State_Use_Code: 'A', Swimming_Pool_Ind: 'N', ...o })[c] ?? '').join('|');
const TEXT = [
  COLS.join('|'),
  row({ Account_Num: '1', Owner_Name: 'SAMPLE JUNE', Owner_Address: '9 ELSEWHERE ST', Owner_CityState: 'DENVER ,  CO', Situs_Address: '77 JUNIPER BEND', City: '300011', Deed_Date: '2009-05-01', Total_Value: '356200', Year_Built: '2004', Living_Area: '1985.00', Swimming_Pool_Ind: 'Y' }),
  row({ Account_Num: '2', Owner_Name: 'OTHER PERSON', Situs_Address: '77 JUNIPER BEND', City: '300022', Deed_Date: '1900-12-31', Total_Value: '200000', Year_Built: '1980', Living_Area: '1400.00' }),
  row({ Account_Num: '3', Owner_Name: 'SAMPLE JUNE', Situs_Address: '12 OAK LN', City: '300024', Total_Value: '1' }),
  row({ Account_Num: '4', Owner_Name: 'SHOP LLC', Situs_Address: '77 JUNIPER BEND', City: '300011', State_Use_Code: 'F1' }),
  row({ Account_Num: '5', Owner_Name: 'NEAR MISS', Situs_Address: '777 JUNIPER BEND', City: '300011' }), '',
].join('\n');
function zipDir(text = TEXT) {
  const data = deflateRawSync(Buffer.from(text, 'latin1'));
  const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(5, 26);
  const dir = mkdtempSync(join(tmpdir(), 'cty-'));
  writeFileSync(join(dir, 'tarrant-homes.zip'), Buffer.concat([head, Buffer.from('a.txt'), data, Buffer.from('PK\x01\x02 the directory that follows')]));
  return dir;
}

describe('the county file', () => {
  const county = tarrantCounty({ dir: zipDir(), fetchImpl: (async () => { throw new Error('should use the kept file'); }) as unknown as typeof fetch });

  it('finds the home in its city, and offers both when the city is not said', async () => {
    const [one, ...rest] = await county.find({ address: '77 Juniper Bend', city: 'Keller' });
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ account: '1', city: 'Keller', valueCents: 35_620_000, sqft: 1985, yearBuilt: 2004, pool: true, deed: '2009-05-01', homestead: false } satisfies Partial<CountyRecord>);
    const both = await county.find({ address: '77 Juniper Bend' });
    expect(both.map((r) => r.account)).toEqual(['1', '2']); // homes only: not the shop, not number 777
    expect(both[1].deed).toBeNull(); // 1900-12-31 is "not known"
    expect(await county.find({ address: '1 Nowhere Rd' })).toEqual([]);
  });

  it("finds the owner's other homes", async () => {
    expect(await county.others('SAMPLE JUNE', '1')).toEqual({ count: 1, addresses: ['12 OAK LN, Fort Worth'] });
  });

  it('says so when the county changes its columns, and reads lines split across chunks', async () => {
    const all = async (chunks: string[]) => { const out: string[] = []; for await (const r of countyHomes((async function* () { for (const x of chunks) yield Buffer.from(x, 'latin1'); })())) out.push(r.account); return out; };
    const cut = TEXT.length / 2 | 0;
    expect(await all([TEXT.slice(0, 7), TEXT.slice(7, cut), TEXT.slice(cut)])).toEqual(['1', '2', '3', '5']);
    await expect(all([TEXT.replace('Total_Value', 'Worth')])).rejects.toThrow(/no Total_Value/);
  });
});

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
    const lead = { id: 'x', token: 't', name: 'June Sample', email: 'june@example.com', status: 'open', homes: [{ ...HOME, sheet: { owner: 'Sample June', ownerAddress: '9 Elsewhere St', others: ['12 Oak Ln'] } }] } as never;
    const out = JSON.stringify(publicLead(lead));
    expect(out).not.toMatch(/Elsewhere|Oak|sheet|june@|Sample June/);
    expect(JSON.parse(out)).toMatchObject({ first: 'June', hasEmail: true });
  });

  const url = process.env.TEST_DATABASE_URL;
  describe.skipIf(!url)('over HTTP', () => {
    let sql: Sql;
    let app: ReturnType<typeof createApp>;
    const mails: QuestionMail[] = [];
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
          county: tarrantCounty({ dir: zipDir() }), sendQuestion: async (m) => { mails.push(m); },
        },
      });
    });
    afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS lead_test CASCADE'); await sql?.end({ timeout: 5 }); });
    const post = (path: string, body: unknown, cookie = '') => app.request(`/api/portal${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'https://wgcassetguide.com', ...(cookie ? { cookie } : {}) } });
    const get = (path: string, cookie = '') => app.request(`/api/portal${path}`, { headers: cookie ? { cookie } : {} });
    let id = '', token = '';

    it('is for staff only', async () => {
      for (const p of ['/leads/look', '/leads/prices', '/leads']) { expect((await post(p, {})).status).toBe(401); expect((await post(p, {}, OWNER)).status).toBe(403); }
      expect((await get('/leads')).status).toBe(401);
      expect((await get('/leads', OWNER)).status).toBe(403);
    });

    it('looks the address up and suggests prices to start from', async () => {
      const look = await (await post('/leads/look', { address: '77 Juniper Bend, Keller 76248' }, STAFF)).json();
      expect(look).toMatchObject({ countySays: 'found', place: { city: 'Keller', zip: '76248' }, homes: [{ account: '1', address: '77 Juniper Bend', owner: 'Sample June', sqft: 1985 }] });
      expect(await (await post('/leads/look', { address: '77 Juniper Bend 76248' }, STAFF)).json()).toMatchObject({ countySays: 'several' });
      const p = await (await post('/leads/prices', { zip: '76248', sqft: 1985, beds: 3 }, STAFF)).json();
      expect(p).toMatchObject({ fast: { rentCents: 239_000, days: 20 }, wait: { rentCents: 245_000, days: 35 } });
      expect((p as { nearby: unknown[] }).nearby).toHaveLength(2);
    });

    it('makes a page that opens by its link, with the county facts and none of the staff notes', async () => {
      const made = await (await post('/leads', { name: 'June Sample', home: { ...HOME, account: '1' } }, STAFF)).json() as { id: string; token: string; status: string };
      ({ id, token } = made);
      expect(token).toMatch(/^[\w-]{22}$/);
      const res = await get(`/lead/${token}`);
      expect(res.headers.get('cache-control')).toMatch(/no-store/);
      const page = await res.json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(page).toMatchObject({ first: 'June', staff: false, homes: [{ county: 'Tarrant', valueCents: 35_620_000, ownedSince: 2009, sqft: 1985, pool: true }] });
      expect(page.team.map((t: { name: string }) => t.name)).toContain('Nathan');
      expect(JSON.stringify(page)).not.toMatch(/Denver|Elsewhere|Oak Ln|"sheet"|"account"/i);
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

    it('sends a question to the right person, asking for an email only when none is known', async () => {
      expect((await post(`/lead/${token}/ask`, { topic: 'jon', text: 'Can we talk?' })).status).toBe(400);
      expect(await (await post(`/lead/${token}/ask`, { topic: 'leasing', text: 'Do you allow dogs?', email: 'June@example.com' })).json()).toMatchObject({ state: 'sent', to: 'Marifer' });
      expect(mails.at(-1)).toMatchObject({ to: { email: 'marifer@westromgroup.com' }, from: { name: 'June Sample', email: 'june@example.com' }, home: '77 Juniper Bend, Keller' });
      expect(await (await post(`/lead/${token}/ask`, { topic: 'jon', text: 'Can we talk?' })).json()).toMatchObject({ to: 'Jon' }); // remembered
      expect(mails.at(-1)!.topic).toBe('New lead');
    });

    it('a draft is for staff until someone opens it; closing or 120 days ends the link', async () => {
      const d = await (await post('/leads', { name: 'Draft Person', draft: true, home: HOME }, STAFF)).json() as { id: string; token: string };
      expect((await get(`/lead/${d.token}`)).status).toBe(404);
      expect((await get(`/lead/${d.token}`, STAFF)).status).toBe(200);
      await post(`/leads/${d.id}`, { prices: [{ index: 0, fast: { rentCents: 230_000, days: 18 }, wait: { rentCents: 240_000, days: 30 } }], status: 'open' }, STAFF);
      expect((await (await get(`/lead/${d.token}`)).json() as { homes: unknown[] }).homes[0]).toMatchObject({ fast: { rentCents: 230_000, days: 18 }, county: null, valueCents: null });
      await post(`/leads/${d.id}`, { status: 'closed' }, STAFF);
      expect((await get(`/lead/${d.token}`)).status).toBe(404);
      clock += 121 * 86_400_000;
      expect((await get(`/lead/${token}`)).status).toBe(404);
      await post(`/leads/${id}`, { status: 'closed' }, STAFF); await post(`/leads/${id}`, { status: 'open' }, STAFF);
      expect((await get(`/lead/${token}`)).status).toBe(200);
      clock -= 121 * 86_400_000;
    });

    it('holds a second home', async () => {
      expect((await post(`/leads/${id}`, { home: { ...HOME, address: '12 Oak Ln', city: 'Fort Worth', zip: '76179' } }, STAFF)).status).toBe(200);
      expect((await (await get(`/lead/${token}`)).json() as { homes: { address: string }[] }).homes.map((h) => h.address)).toEqual(['77 Juniper Bend', '12 Oak Ln']);
    });
  });
});
