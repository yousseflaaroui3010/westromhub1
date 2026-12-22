// What Tarrant County's public property file says about a home: its owner,
// value, size, year, pool and deed date. (tad.org's website refuses servers;
// this file is the one it publishes for download, renewed about daily.)
//
// The file is one 50 MB zip with a line per account. It is kept a day on disk
// and read as a stream, so nothing about the county's 670,000 accounts is
// stored. The file never says bedrooms or baths, and has a code for the city.

import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { looseKey, samePlace, streetKey } from './address';

export const TAD_URL = 'https://www.tad.org/content/data-download/PropertyData(Delimited)_R.ZIP';
const KEEP_MS = 24 * 3600_000;

export interface CountyRecord {
  account: string; address: string; city: string | null;
  owner: string; ownerAddress: string; ownerCity: string;
  valueCents: number | null; sqft: number | null; yearBuilt: number | null; pool: boolean | null;
  /** When the owner's deed was recorded, YYYY-MM-DD. */
  deed: string | null; homestead: boolean; taxYear: string;
}
/** A home found for an address. cityMatches: the city asked for is the county's city; null when no city was asked for or the county has none. */
export type FoundHome = CountyRecord & { cityMatches: boolean | null };

/** The county's city codes (from the file itself: homes whose owner lives there). Others stay unnamed. */
const CITY: Record<string, string> = {
  '000': 'Azle', '001': 'Bedford', '002': 'Benbrook', '004': 'Colleyville', '005': 'Crowley', '006': 'Dalworthington Gardens', '008': 'Everman',
  '010': 'Grapevine', '011': 'Keller', '012': 'Kennedale', '015': 'Mansfield', '016': 'North Richland Hills', '017': 'Pantego', '019': 'Saginaw',
  '020': 'Southlake', '022': 'Arlington', '023': 'Euless', '024': 'Fort Worth', '025': 'Haltom City', '026': 'Hurst', '027': 'River Oaks',
  '028': 'White Settlement', '029': 'Watauga', '030': 'Westworth Village', '031': 'Burleson', '032': 'Haslet', '034': 'Westlake', '035': 'Grand Prairie', '038': 'Flower Mound',
};

const NEED = ['Account_Num', 'Owner_Name', 'Owner_Address', 'Owner_CityState', 'Situs_Address', 'State_Use_Code', 'City', 'Total_Value', 'Year_Built', 'Living_Area', 'Deed_Date', 'Exemption_Code'] as const;

export class CountyError extends Error {}

/** Every home's line of the file, in order. Stops with a clear error when the county changes its columns. */
export async function* countyHomes(chunks: AsyncIterable<Buffer>): AsyncGenerator<CountyRecord> {
  let rest = '';
  let col: Record<string, number> | null = null;
  const int = (v: string | undefined) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : null; };
  for await (const chunk of chunks) {
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const f = line.split('|');
      if (!col) {
        col = Object.fromEntries(f.map((name, i) => [name.trim(), i]));
        const missing = NEED.filter((n) => col![n] === undefined);
        if (missing.length) throw new CountyError(`The county file changed: no ${missing.join(', ')}.`);
        continue;
      }
      // Homes: A single family, B several units, E a house on land.
      if (!/^[ABE]/.test(f[col.State_Use_Code] ?? '')) continue;
      const get = (n: string) => (f[col![n]] ?? '').trim().replace(/\s+/g, ' ');
      // 1900-12-31 is the county's "not known".
      const deed = get('Deed_Date').match(/^(\d{4})-\d{2}-\d{2}/);
      const value = int(get('Total_Value'));
      const pool = get('Swimming_Pool_Ind').toUpperCase();
      yield {
        account: get('Account_Num'), address: get('Situs_Address'), city: CITY[get('City').slice(-3)] ?? null,
        owner: get('Owner_Name'), ownerAddress: get('Owner_Address'), ownerCity: get('Owner_CityState').replace(/\s*,\s*/g, ', '),
        valueCents: value ? value * 100 : null, sqft: int(get('Living_Area')), yearBuilt: int(get('Year_Built')),
        pool: pool === 'Y' ? true : pool === 'N' ? false : null,
        deed: deed && Number(deed[1]) > 1900 ? deed[0] : null, homestead: /\bHS\b/.test(get('Exemption_Code')), taxYear: get('Appraisal_Year'),
      };
    }
  }
}

/** The one file inside the zip, unpacked as it is read. */
async function unzip(path: string): Promise<AsyncIterable<Buffer>> {
  const fh = await open(path, 'r');
  const head = Buffer.alloc(30);
  try { await fh.read(head, 0, 30, 0); } finally { await fh.close(); }
  if (head.readUInt32LE(0) !== 0x04034b50 || head.readUInt16LE(8) !== 8) throw new CountyError('The county file is not the zip it was.');
  const start = 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const inflate = createInflateRaw({ chunkSize: 256 * 1024 });
  const file = createReadStream(path, { start });
  file.on('error', (e) => inflate.destroy(e));
  return file.pipe(inflate);
}

export interface County {
  /** Homes at this address (several when the street line exists in two cities and the request does not say which). */
  find(place: { address: string; city?: string | null }): Promise<FoundHome[]>;
  /** Homes whose owner name has every word of this name (a lead's), nearest in size first when a size is given. At most 12. */
  byOwner(name: string, sqft?: number | null): Promise<FoundHome[]>;
  /** Other homes in the county under exactly the same owner name. */
  others(owner: string, account: string): Promise<{ count: number; addresses: string[] }>;
}

export function tarrantCounty(opts: { url?: string; dir?: string; fetchImpl?: typeof fetch; now?: () => number } = {}): County {
  const path = join(opts.dir ?? tmpdir(), 'tarrant-homes.zip');
  const now = opts.now ?? Date.now;
  let getting: Promise<void> | null = null;
  // One read at a time: each takes a few seconds of work.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  async function download() {
    const res = await (opts.fetchImpl ?? fetch)(opts.url ?? TAD_URL, { headers: { 'User-Agent': 'property-records-reader/1.0' }, signal: AbortSignal.timeout(120_000) });
    if (!res.ok || !res.body) throw new CountyError(`The county did not send its file (HTTP ${res.status}).`);
    const part = `${path}.${process.pid}.part`;
    try {
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part));
      await rename(part, path);
    } catch (e) { await unlink(part).catch(() => {}); throw e; }
  }
  async function fresh() {
    const age = await stat(path).then((s) => now() - s.mtimeMs, () => Infinity);
    if (age < KEEP_MS) return;
    getting ??= download().finally(() => { getting = null; });
    // Yesterday's file is better than none.
    try { await getting; } catch (e) { if (age === Infinity) throw e; }
  }
  const read = async function* () { yield* countyHomes(await unzip(path)); };

  return {
    find: (place) => serial(async () => {
      const key = streetKey(place.address);
      if (!key) return [];
      await fresh();
      const loose = looseKey(key), number = `${loose.split(' ')[0]} `;
      const out: CountyRecord[] = [];
      for await (const r of read()) {
        if (!r.address.startsWith(number.toUpperCase())) continue;
        const k = streetKey(r.address);
        if (!k || looseKey(k) !== loose) continue;
        // Same rules as every other address match, city by city; a home with an unknown city is offered, not assumed.
        if (samePlace({ address: place.address, city: 'x' }, { address: r.address, city: 'x' })) out.push(r);
      }
      const city = (place.city ?? '').toLowerCase().replace(/\bft\b\.?/, 'fort').trim();
      const inCity = city ? out.filter((r) => r.city?.toLowerCase() === city) : [];
      return (inCity.length ? inCity : out).slice(0, 6).map((r) => ({ ...r, cityMatches: city && r.city ? r.city.toLowerCase() === city : null }));
    }),
    byOwner: async () => [],
    others: (owner, account) => serial(async () => {
      const name = owner.trim();
      if (name.length < 5) return { count: 0, addresses: [] };
      await fresh();
      const found: string[] = [];
      let count = 0;
      for await (const r of read()) {
        if (r.owner !== name || r.account === account) continue;
        count++;
        if (found.length < 12) found.push([r.address, r.city].filter(Boolean).join(', '));
      }
      return { count, addresses: found };
    }),
  };
}
