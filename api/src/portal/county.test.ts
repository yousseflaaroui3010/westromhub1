import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countyHomes, CountyError, tarrantCounty, type CountyRecord } from './county';

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) };
});
const reads = () => vi.mocked(createReadStream).mock.calls.length;

/* A county file in miniature: invented people and homes, the real columns. */
const COLS = ['RP', 'Appraisal_Year', 'Account_Num', 'Owner_Name', 'Owner_Address', 'Owner_CityState', 'Situs_Address', 'Exemption_Code', 'State_Use_Code', 'City', 'Deed_Date', 'Total_Value', 'Num_Bathrooms', 'Year_Built', 'Living_Area', 'Swimming_Pool_Ind'];
const row = (o: Record<string, string>) => COLS.map((c) => ({ RP: 'R', Appraisal_Year: '2026', State_Use_Code: 'A', Swimming_Pool_Ind: 'N', ...o })[c] ?? '').join('|');
const file = (...rows: Record<string, string>[]) => [COLS.join('|'), ...rows.map(row), ''].join('\n');
const KELLER = '300011', ARLINGTON = '300022', FORT_WORTH = '300024';
const TEXT = file(
  { Account_Num: '1', Owner_Name: 'SAMPLE JUNE', Owner_Address: '9 ELSEWHERE ST', Owner_CityState: 'DENVER ,  CO', Situs_Address: '77 JUNIPER BEND', City: KELLER, Deed_Date: '2009-05-01', Total_Value: '356200', Year_Built: '2004', Living_Area: '1985.00', Swimming_Pool_Ind: 'Y' },
  { Account_Num: '2', Owner_Name: 'OTHER PERSON', Situs_Address: '77 JUNIPER BEND', City: ARLINGTON, Deed_Date: '1900-12-31', Total_Value: '200000', Year_Built: '1980', Living_Area: '1400.00' },
  { Account_Num: '3', Owner_Name: 'SAMPLE JUNE', Situs_Address: '12 OAK LN', City: FORT_WORTH, Total_Value: '1' },
  { Account_Num: '4', Owner_Name: 'SHOP LLC', Situs_Address: '77 JUNIPER BEND', City: KELLER, State_Use_Code: 'F1' },
  { Account_Num: '5', Owner_Name: 'NEAR MISS', Situs_Address: '777 JUNIPER BEND', City: KELLER },
);
function zip(text: string) {
  const data = deflateRawSync(Buffer.from(text, 'latin1'));
  const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(5, 26);
  return Buffer.concat([head, Buffer.from('a.txt'), data, Buffer.from('PK\x01\x02 the directory that follows')]);
}
const ZIP = 'tarrant-homes.zip';
const emptyDir = () => mkdtempSync(join(tmpdir(), 'cty-'));
/** A folder that already holds the county's file, `hours` old. */
function kept(text = TEXT, hours = 0) {
  const dir = emptyDir(), then = new Date(Date.now() - hours * 3600_000);
  writeFileSync(join(dir, ZIP), zip(text));
  utimesSync(join(dir, ZIP), then, then);
  return dir;
}
const sends = (body: Buffer | string) => vi.fn(async () => new Response(new Uint8Array(Buffer.from(body))));
const hangs = () => vi.fn(() => new Promise<Response>(() => {}));
const open = (dir: string, fetchImpl: unknown = async () => { throw new Error('should use the kept file'); }, more: Parameters<typeof tarrantCounty>[0] = {}) =>
  tarrantCounty({ dir, fetchImpl: fetchImpl as typeof fetch, minHomes: 1, ...more });
const accounts = (homes: CountyRecord[]) => homes.map((h) => h.account);
const JUNIPER = { address: '77 Juniper Bend', city: 'Keller' };

beforeEach(() => { vi.mocked(createReadStream).mockClear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('reading the county file', () => {
  it('says so when the county changes its columns, and reads lines split across chunks', async () => {
    const all = async (chunks: string[]) => { const out: string[] = []; for await (const r of countyHomes((async function* () { for (const x of chunks) yield Buffer.from(x, 'latin1'); })())) out.push(r.account); return out; };
    const cut = TEXT.length / 2 | 0;
    expect(await all([TEXT.slice(0, 7), TEXT.slice(7, cut), TEXT.slice(cut)])).toEqual(['1', '2', '3', '5']);
    await expect(all([TEXT.replace('Total_Value', 'Worth')])).rejects.toThrow(/no Total_Value/);
  });

  it("finds the owner's other homes", async () => {
    expect(await open(kept()).others('SAMPLE JUNE', '1')).toEqual({ count: 1, addresses: ['12 OAK LN, Fort Worth'] });
  });
});

describe('finding a home by its address', () => {
  it('reads the last home of a file that ends without a line break', async () => {
    expect(await open(kept(TEXT.trimEnd())).find({ address: '777 Juniper Bend' })).toMatchObject([{ account: '5' }]);
  });

  it('gives the home in the city asked for, and says it matches', async () => {
    const [one, ...rest] = await open(kept()).find(JUNIPER);
    // The same street line in another city is shown too, never as the match: a person chooses.
    expect(rest.map((r) => [r.account, r.cityMatches])).toEqual([['2', false]]);
    expect(one).toEqual({
      account: '1', address: '77 JUNIPER BEND', city: 'Keller', owner: 'SAMPLE JUNE', ownerAddress: '9 ELSEWHERE ST', ownerCity: 'DENVER, CO',
      valueCents: 35_620_000, sqft: 1985, yearBuilt: 2004, pool: true, deed: '2009-05-01', homestead: false, taxYear: '2026', cityMatches: true,
    });
  });

  it('never passes a home in another city off as the one asked for', async () => {
    const homes = await open(kept()).find({ address: '12 Oak Ln', city: 'Dallas' });
    expect(homes).toMatchObject([{ account: '3', city: 'Fort Worth', cityMatches: false }]);
  });

  it('offers every home with that street line when no city is given, and claims nothing', async () => {
    const both = await open(kept()).find({ address: '77 Juniper Bend' });
    expect(both.map((r) => [r.account, r.cityMatches])).toEqual([['1', null], ['2', null]]); // homes only: not the shop, not number 777
    expect(both[1].deed).toBeNull(); // 1900-12-31 is "not known"
    expect(await open(kept()).find({ address: '1 Nowhere Rd' })).toEqual([]);
  });

  it('reads the ways people write a city', async () => {
    const county = open(kept());
    for (const city of ['Ft. Worth', 'FT WORTH', 'Fort Worth, TX', ' fort  worth ']) expect(await county.find({ address: '12 Oak Ln', city }), city).toMatchObject([{ cityMatches: true }]);
  });

  it('believes the city the owner gets mail in at that very home, not the city of an owner who lives elsewhere', async () => {
    const county = open(kept(file(
      { Account_Num: '1', Owner_Name: 'SAMPLE JUNE', Owner_Address: '5 FERN HOLLOW DR', Owner_CityState: 'KELLER, TX', Situs_Address: '5 FERN HOLLOW DR', City: FORT_WORTH },
      { Account_Num: '2', Owner_Name: 'SAMPLE BO', Owner_Address: '1 AWAY RD', Owner_CityState: 'KELLER, TX', Situs_Address: '6 FERN HOLLOW DR', City: FORT_WORTH },
    )));
    expect(await county.find({ address: '5 Fern Hollow Dr', city: 'Keller' })).toMatchObject([{ city: 'Fort Worth', cityMatches: true }]);
    expect(await county.find({ address: '6 Fern Hollow Dr', city: 'Keller' })).toMatchObject([{ city: 'Fort Worth', cityMatches: false }]);
  });

  it('a home the county has in no city is offered beside the match, never as it', async () => {
    const county = open(kept(file(
      { Account_Num: '1', Owner_Name: 'SAMPLE JUNE', Situs_Address: '8 PLUM CT', City: '' },
      { Account_Num: '2', Owner_Name: 'SAMPLE BO', Situs_Address: '8 PLUM CT', City: FORT_WORTH },
      { Account_Num: '3', Owner_Name: 'SAMPLE KIT', Situs_Address: '8 PLUM CT', City: ARLINGTON },
    )));
    const ask = async (city: string) => (await county.find({ address: '8 Plum Ct', city })).map((r) => [r.account, r.cityMatches]);
    expect(await ask('Fort Worth')).toEqual([['2', true], ['1', null], ['3', false]]);
    expect(await ask('Dallas')).toEqual([['1', null], ['2', false], ['3', false]]);
  });
});

describe("finding homes by a lead's name", () => {
  const county = () => open(kept(file(
    { Account_Num: '1', Owner_Name: 'SAMPLE JUNE A', Situs_Address: '1 A ST', Living_Area: '1500' },
    { Account_Num: '2', Owner_Name: 'SAMPLE BO & JUNE', Situs_Address: '2 A ST', Living_Area: '2000' },
    { Account_Num: '3', Owner_Name: 'SAMPLETON JUNE', Situs_Address: '3 A ST', Living_Area: '2000' },
    { Account_Num: '4', Owner_Name: 'SAMPLE KIT', Situs_Address: '4 A ST', Living_Area: '2000' },
    { Account_Num: '5', Owner_Name: 'SAMPLE JUNE and KIT etal', Situs_Address: '5 A ST' },
    { Account_Num: '6', Owner_Name: "O'TESTER MAY-BELLE", Situs_Address: '6 A ST' },
    { Account_Num: '7', Owner_Name: 'O TESTER MAY', Situs_Address: '7 A ST' },
  )));

  it('needs every word of the name, whole, in any order, and leaves out initials and suffixes', async () => {
    const c = county();
    for (const name of ['June Sample', 'SAMPLE, JUNE', 'June Q. Sample Jr.', 'Mrs. june  sample']) {
      const homes = await c.byOwner(name);
      expect(accounts(homes), name).toEqual(['1', '2', '5']);
      expect(homes.every((h) => h.cityMatches === null)).toBe(true);
    }
    expect(accounts(await c.byOwner('June and Bo Sample'))).toEqual(['2']);
    expect(accounts(await c.byOwner("May O'Tester"))).toEqual(['6', '7']);
    expect(await c.byOwner('June Example')).toEqual([]);
  });

  it('never goes by one word alone', async () => {
    const c = county();
    for (const name of ['Sample', 'J. Sample', 'Sample Jr', 'Sample Sample', 'Mr. Sample', '', ' & ']) expect(await c.byOwner(name), name).toEqual([]);
    expect(reads()).toBe(0);
  });

  it('puts the nearest in size first, unknown sizes last, and stops at twelve', async () => {
    const c = county();
    expect(accounts(await c.byOwner('June Sample', 1900))).toEqual(['2', '1', '5']);
    expect(accounts(await c.byOwner('June Sample', 1400))).toEqual(['1', '2', '5']);
    const many = open(kept(file(...Array.from({ length: 30 }, (_, i) => ({ Account_Num: String(i), Owner_Name: 'SAMPLE JUNE', Situs_Address: `${i + 1} A ST`, Living_Area: String(1000 + i) })))));
    expect(accounts(await many.byOwner('June Sample', 1029))).toEqual(Array.from({ length: 12 }, (_, i) => String(29 - i)));
  });
});

describe('keeping the file', () => {
  const NEWER = TEXT.replace('OTHER PERSON', 'NEW OWNER');
  const parts = (dir: string) => readdirSync(dir).filter((f) => f !== ZIP);

  it('answers from the file it has while a new one is fetched, once at a time', async () => {
    const fetchImpl = hangs();
    const county = open(kept(TEXT, 30), fetchImpl);
    expect(accounts(await county.find(JUNIPER))).toEqual(['1', '2']);
    expect(accounts(await county.find({ address: '12 Oak Ln' }))).toEqual(['3']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('uses the new file as soon as it is in', async () => {
    const dir = kept(TEXT, 30), county = open(dir, sends(zip(NEWER)));
    const owner = async () => (await county.find({ address: '77 Juniper Bend', city: 'Arlington' }))[0].owner;
    await owner();
    await vi.waitFor(async () => expect(await owner()).toBe('NEW OWNER'));
    expect(parts(dir)).toEqual([]);
  });

  it('waits a while after a failed download before it asks again', async () => {
    let time = Date.now();
    const fetchImpl = vi.fn(async () => { throw new Error('down'); });
    const county = open(kept(TEXT, 30), fetchImpl, { now: () => time });
    const lookup = async (n: number) => { await county.find({ address: `${n} Oak Ln` }); await new Promise((r) => setTimeout(r, 20)); };
    await lookup(1); await lookup(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    time += 11 * 60_000;
    await lookup(3);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('with no file at all, gives up well before a browser would', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let error: unknown, seconds = 0;
    void open(emptyDir(), hangs()).find(JUNIPER).catch((e) => { error = e; });
    // The clock runs once the lookup has seen that there is no file.
    while (!vi.getTimerCount()) await new Promise((r) => setImmediate(r));
    while (!error && seconds < 45) { seconds++; await vi.advanceTimersByTimeAsync(1000); }
    expect(error).toBeInstanceOf(CountyError);
    expect(seconds).toBeLessThanOrEqual(30);
  });

  it('a first download that comes in late is there for the next lookup', async () => {
    let arrive: (r: Response) => void = () => {};
    const county = open(emptyDir(), () => new Promise<Response>((r) => { arrive = r; }), { waitMs: 30 });
    await expect(county.find(JUNIPER)).rejects.toThrow(CountyError);
    arrive(new Response(new Uint8Array(zip(TEXT))));
    await vi.waitFor(async () => expect(accounts(await county.find(JUNIPER))).toEqual(['1', '2']));
  });

  const half = zip(TEXT.repeat(200)).subarray(0, 400);
  it.each([
    ['a web page', '<html>Down for maintenance</html>'], ['half a zip', half], ['other columns', zip(TEXT.replace('Total_Value', 'Worth'))],
    ['far too few homes', zip(file({ Account_Num: '9', Owner_Name: 'SAMPLE JUNE', Situs_Address: '1 A ST' }))],
  ])('never lets %s take the place of the good file', async (_, body) => {
    const dir = kept(TEXT, 30), good = readFileSync(join(dir, ZIP)), fetchImpl = sends(body);
    const county = open(dir, fetchImpl, { minHomes: 3 });
    await county.find(JUNIPER);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(readFileSync(join(dir, ZIP)).equals(good)).toBe(true);
    expect(parts(dir)).toEqual([]);
    expect(accounts(await county.find({ address: '12 Oak Ln' }))).toEqual(['3']);
    // With no good file, it says so, keeps nothing, and does not ask again at once.
    const none = emptyDir(), first = open(none, fetchImpl, { minHomes: 3 });
    await expect(first.find(JUNIPER)).rejects.toThrow(CountyError);
    await expect(first.find(JUNIPER)).rejects.toThrow(CountyError);
    expect(readdirSync(none)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('expects half a million homes unless told otherwise', async () => {
    await expect(open(emptyDir(), sends(zip(TEXT)), { minHomes: undefined }).find(JUNIPER)).rejects.toThrow(/only 4 homes/);
  });

  it('gets a new file when the one it has cannot be read', async () => {
    const dir = kept();
    writeFileSync(join(dir, ZIP), half);
    const county = open(dir, sends(zip(TEXT)));
    await expect(county.find(JUNIPER)).rejects.toThrow();
    expect(accounts(await county.find(JUNIPER))).toEqual(['1', '2']);
  });

  it('clears what a dead process left behind, not what another one is writing', async () => {
    const dir = kept(TEXT, 30), old = new Date(Date.now() - 3600_000);
    for (const f of [`${ZIP}.4242.part`, `${ZIP}.4343.part`, 'someone-else.part']) writeFileSync(join(dir, f), 'x');
    for (const f of [`${ZIP}.4242.part`, 'someone-else.part']) utimesSync(join(dir, f), old, old);
    await open(dir, sends(zip(TEXT))).find(JUNIPER);
    await vi.waitFor(() => expect(existsSync(join(dir, `${ZIP}.4242.part`))).toBe(false));
    await vi.waitFor(() => expect(parts(dir).sort()).toEqual(['someone-else.part', `${ZIP}.4343.part`]));
  });
});

describe('reading no more than needed', () => {
  it('looking at a home and then making its page reads the file twice, not five times', async () => {
    const county = open(kept());
    const [home] = await county.find(JUNIPER);
    await county.find({ address: '77 Juniper Bend', city: null });
    expect((await county.others(home.owner, home.account)).count).toBe(1);
    await county.find({ address: home.address, city: null });
    await county.others(home.owner, home.account);
    expect(reads()).toBe(2);
  });

  it('forgets after half an hour', async () => {
    let time = Date.now();
    const county = open(kept(), undefined, { now: () => time });
    await county.byOwner('June Sample');
    await county.byOwner('Sample, June', 1500);
    expect(reads()).toBe(1);
    time += 31 * 60_000;
    await county.byOwner('June Sample');
    expect(reads()).toBe(2);
  });

  it('answers everyone who is waiting in one read', async () => {
    const county = open(kept());
    const all = await Promise.all([...Array.from({ length: 20 }, (_, i) => county.byOwner(`June Sample ${'ABCDEFGHIJKLMNOPQRST'[i]}${i}`)), county.byOwner('June Sample'), county.byOwner('Near Miss')]);
    expect(all.slice(-2).map(accounts)).toEqual([['1', '3'], ['5']]);
    expect(reads()).toBeLessThanOrEqual(2);
  });
});
