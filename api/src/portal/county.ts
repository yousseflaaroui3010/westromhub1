// What Tarrant County's public property file says about a home: its owner,
// value, size, year, pool and deed date. (tad.org's website refuses servers;
// this file is the one it publishes for download, renewed about daily.)
//
// The file is one 50 MB zip with a line per account. It is kept on disk and read
// as a stream, so the county's 670,000 accounts are never all in memory. Once it
// is a day old a new one is fetched behind the scenes, checked, and only then
// takes its place: a lookup is answered from the file we have, and only the very
// first one ever waits. The file never says bedrooms or baths, and has a code for
// the city that taxes the home, which is not always the city its mail goes to.

import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readdir, rename, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, pipeline as pipe } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { looseKey, samePlace, streetKey, unitKey } from './address';

export const TAD_URL = 'https://www.tad.org/content/data-download/PropertyData(Delimited)_R.ZIP';
const KEEP_MS = 24 * 3600_000;
const DOWNLOAD_MS = 120_000;
/** How long the first lookup ever waits for the file before it gives up. The download goes on without it. */
const WAIT_MS = 25_000;
/** After a failed download: with a file to answer from there is no hurry, without one try again soon. */
const PAUSE_MS = 10 * 60_000, PAUSE_EMPTY_MS = 60_000;
/** The county lists about 610,000 homes; far fewer means half a file. */
const MIN_HOMES = 500_000;
/** Answers kept for a while: looking at a home, then making its page, asks the same things again. */
const REMEMBER = 60, REMEMBER_MS = 30 * 60_000;
const MOST = 12;

export interface CountyRecord {
  account: string; address: string; city: string | null;
  owner: string; ownerAddress: string; ownerCity: string;
  valueCents: number | null; sqft: number | null; yearBuilt: number | null; pool: boolean | null;
  /** When the owner's deed was recorded, YYYY-MM-DD. */
  deed: string | null; homestead: boolean; taxYear: string;
}
/**
 * A home found for an address. cityMatches: the city asked for is the county's city, or the city the owner's mail goes to at this
 * very home (many a Keller address is taxed by Fort Worth); null when no city was asked for or the county has none.
 */
export type FoundHome = CountyRecord & { cityMatches: boolean | null };

/** The county's city codes (from the file itself: homes whose owner lives there). Others, and homes outside any city, stay unnamed. */
const CITY: Record<string, string> = {
  '000': 'Azle', '001': 'Bedford', '002': 'Benbrook', '003': 'Blue Mound', '004': 'Colleyville', '005': 'Crowley', '006': 'Dalworthington Gardens', '007': 'Edgecliff Village', '008': 'Everman',
  '009': 'Forest Hill', '010': 'Grapevine', '011': 'Keller', '012': 'Kennedale', '013': 'Lakeside', '014': 'Lake Worth', '015': 'Mansfield', '016': 'North Richland Hills', '017': 'Pantego', '018': 'Richland Hills', '019': 'Saginaw',
  '020': 'Southlake', '021': 'Westover Hills', '022': 'Arlington', '023': 'Euless', '024': 'Fort Worth', '025': 'Haltom City', '026': 'Hurst', '027': 'River Oaks',
  '028': 'White Settlement', '029': 'Watauga', '030': 'Westworth Village', '031': 'Burleson', '032': 'Haslet', '033': 'Pelican Bay', '034': 'Westlake', '035': 'Grand Prairie', '036': 'Sansom Park', '038': 'Flower Mound', '040': 'Trophy Club',
};

const NEED = ['Account_Num', 'Owner_Name', 'Owner_Address', 'Owner_CityState', 'Situs_Address', 'State_Use_Code', 'City', 'Total_Value', 'Year_Built', 'Living_Area', 'Deed_Date', 'Exemption_Code'] as const;

export class CountyError extends Error {}

/** Every home's line of the file, in order. Stops with a clear error when the county changes its columns. `want` skips lines before the work of reading them. */
export async function* countyHomes(chunks: AsyncIterable<Buffer>, want?: (line: string) => boolean): AsyncGenerator<CountyRecord> {
  let rest = '';
  let col: Record<string, number> | null = null;
  const int = (v: string | undefined) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : null; };
  // The file may end without a line break: the last home counts too.
  const ended = async function* () { yield* chunks; yield Buffer.from('\n'); };
  for await (const chunk of ended()) {
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (col && want && !want(line)) continue;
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
  // Closes the file too when the reader stops early; the reader itself sees any error.
  return pipe(createReadStream(path, { start }), createInflateRaw({ chunkSize: 256 * 1024 }), () => {});
}

const cityKey = (c: string | null | undefined) => (c ?? '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/ (tx|texas)$/, '').replace(/\bft\b/, 'fort').replace(/^n /, 'north ');
function cityMatches(r: CountyRecord, asked: string): boolean | null {
  if (!asked) return null;
  const mailHere = streetKey(r.ownerAddress) !== null && streetKey(r.ownerAddress) === streetKey(r.address);
  if (cityKey(r.city) === asked || (mailHere && cityKey(r.ownerCity) === asked)) return true;
  return r.city ? false : null;
}

const NOT_A_NAME = new Set(['AND', 'JR', 'SR', 'II', 'III', 'IV', 'MR', 'MRS', 'MS', 'DR']);
/** The words of a name that say who it is: "June A. O'Sample, Jr" → JUNE, OSAMPLE. (The county also writes "O SAMPLE JUNE".) */
const nameWords = (name: string) => [...new Set(name.normalize('NFD').replace(/[\u0300-\u036f'’‘`]/g, '').toUpperCase().replace(/^O (?=[A-Z]{2})/, 'O').split(/[^A-Z0-9]+/))].filter((w) => w.length > 1 && !NOT_A_NAME.has(w));

/**
 * The county's record of a home we already know, only when there is no doubt: the
 * one home with that street line in its city whose size and year do not contradict
 * ours, or the one built the same year with the same size (within 2%). `sure`: our
 * record names the county; without it only the second will do. Null: say nothing rather than another home's value.
 */
export function certainHome(found: FoundHome[], home: { sqft: number | null; yearBuilt: number | null }, sure = true): FoundHome | null {
  const fits = (r: FoundHome) => (!r.sqft || !home.sqft || Math.abs(r.sqft - home.sqft) <= home.sqft * 0.15) && (!r.yearBuilt || !home.yearBuilt || Math.abs(r.yearBuilt - home.yearBuilt) <= 5);
  if (sure && found.length === 1 && found[0].cityMatches) return fits(found[0]) ? found[0] : null;
  const same = found.filter((r) => r.yearBuilt !== null && r.yearBuilt === home.yearBuilt && r.sqft !== null && home.sqft !== null && Math.abs(r.sqft - home.sqft) <= home.sqft * 0.02);
  return same.length === 1 ? same[0] : null;
}

export interface County {
  /**
   * Homes at this address, at most 12. With a city: the homes in it, and any the county has in no city, which nobody can rule out;
   * when none is in it, every home with this street line, so a person can say which.
   */
  find(place: { address: string; city?: string | null }): Promise<FoundHome[]>;
  /** Homes whose owner name has every word of this name (a lead's), nearest in size first when a size is given. At most 12. */
  byOwner(name: string, sqft?: number | null): Promise<FoundHome[]>;
  /** Other homes in the county under exactly the same owner name. */
  others(owner: string, account: string): Promise<{ count: number; addresses: string[] }>;
}

export function tarrantCounty(opts: { url?: string; dir?: string; fetchImpl?: typeof fetch; now?: () => number; waitMs?: number; minHomes?: number } = {}): County {
  const dir = opts.dir ?? tmpdir(), name = 'tarrant-homes.zip', path = join(dir, name);
  const now = opts.now ?? Date.now;

  /* The file. */
  let getting: Promise<void> | null = null;
  let failedAt = -Infinity;
  /** The kept file that turned out unreadable, by its time: as good as no file. */
  let broken: number | null = null;

  async function download() {
    // Parts a dead process left behind. A part being written now is never this old.
    for (const f of await readdir(dir)) {
      if (!f.startsWith(`${name}.`) || !f.endsWith('.part')) continue;
      const old = await stat(join(dir, f)).then((s) => now() - s.mtimeMs > 5 * DOWNLOAD_MS, () => false);
      if (old) await unlink(join(dir, f)).catch(() => {});
    }
    // Two processes may share the folder (and, in containers, a process number).
    const part = `${path}.${randomUUID()}.part`;
    try {
      const res = await (opts.fetchImpl ?? fetch)(opts.url ?? TAD_URL, { headers: { 'User-Agent': 'property-records-reader/1.0' }, signal: AbortSignal.timeout(DOWNLOAD_MS) });
      if (!res.ok || !res.body) throw new CountyError(`The county did not send its file (HTTP ${res.status}).`);
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part));
      let homes = 0;
      for await (const r of countyHomes(await unzip(part))) if (r.address && r.owner) homes++;
      if (homes < (opts.minHomes ?? MIN_HOMES)) throw new CountyError(`The county sent only ${homes} homes.`);
      await rename(part, path);
      remembered.clear();
    } catch (e) { await unlink(part).catch(() => {}); throw e; }
  }
  /** One download at a time, whoever asks. */
  const refresh = () => getting ??= download().catch((e) => {
    failedAt = now();
    const why = e instanceof Error ? e.message.slice(0, 160) : 'error';
    console.error(`[county] new file not taken: ${why}`);
    throw e instanceof CountyError ? e : new CountyError(`The county did not send its file (${why}).`);
  }).finally(() => { getting = null; });

  /** Returns once there is a file to read. */
  async function ready() {
    const time = await stat(path).then((s) => s.mtimeMs, () => null);
    const kept = time !== null && time !== broken;
    if (kept && now() - time < KEEP_MS) return;
    const paused = !getting && now() - failedAt < (kept ? PAUSE_MS : PAUSE_EMPTY_MS);
    // Yesterday's file is better than none, and better than waiting.
    if (kept) { if (!paused) refresh().catch(() => {}); return; }
    if (paused) throw new CountyError('The county did not send its file. Try again in a minute.');
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new CountyError('The county is slow to send its file. Try again in a minute.')), opts.waitMs ?? WAIT_MS); });
    try { await Promise.race([refresh(), late]); } finally { clearTimeout(timer); }
  }

  /* Reading it. One read at a time, and each answers every question waiting: nobody waits for more than the read going on and their own. */
  interface Question { want: (line: string) => boolean; take: (r: CountyRecord) => void; done: () => void; fail: (e: unknown) => void }
  let waiting: Question[] = [];
  let reading = false;
  async function read() {
    if (reading) return;
    reading = true;
    while (waiting.length) {
      const time = await stat(path).then((s) => s.mtimeMs, () => null);
      const asked = waiting; waiting = [];
      try {
        for await (const r of countyHomes(await unzip(path), (line) => asked.some((q) => q.want(line)))) for (const q of asked) q.take(r);
        for (const q of asked) q.done();
      } catch (e) {
        // The file itself is bad (not, say, too many open files): the next lookup gets a new one.
        if (e instanceof CountyError || String((e as NodeJS.ErrnoException)?.code).startsWith('Z_')) broken = time;
        for (const q of asked) q.fail(e);
      }
    }
    reading = false;
  }
  /** Goes through every home. `words` are all somewhere in the line of any home `take` cares about: a quick no for the rest. */
  async function each(words: string[], take: (r: CountyRecord) => void) {
    await ready();
    await new Promise<void>((done, fail) => { waiting.push({ want: (line) => words.every((w) => line.includes(w)), take, done, fail }); void read(); });
  }

  const remembered = new Map<string, { at: number; answer: Promise<unknown> }>();
  function remember<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const had = remembered.get(key);
    if (had && now() - had.at < REMEMBER_MS) return had.answer as Promise<T>;
    const answer = ask();
    remembered.delete(key);
    remembered.set(key, { at: now(), answer });
    if (remembered.size > REMEMBER) remembered.delete(remembered.keys().next().value!);
    answer.catch(() => { if (remembered.get(key)?.answer === answer) remembered.delete(key); });
    return answer;
  }

  /** Every home with this street line, whatever its city. */
  const at = (address: string) => {
    const key = streetKey(address);
    if (!key) return Promise.resolve([]);
    const loose = looseKey(key), number = `${loose.split(' ')[0].toUpperCase()} `;
    return remember(`at|${key}|${unitKey(address)}`, async () => {
      const out: CountyRecord[] = [];
      await each([number], (r) => {
        // Same rules as every other address match, city by city; a home with an unknown city is offered, not assumed.
        if (r.address.startsWith(number) && samePlace({ address, city: 'x' }, { address: r.address, city: 'x' })) out.push(r);
      });
      return out;
    });
  };
  const others = (owner: string, account: string) => {
    const who = owner.trim();
    if (who.length < 5) return Promise.resolve({ count: 0, addresses: [] });
    return remember(`others|${account}|${who}`, async () => {
      const addresses: string[] = [];
      let count = 0;
      await each(who.split(' '), (r) => {
        if (r.owner !== who || r.account === account) return;
        count++;
        if (addresses.length < MOST) addresses.push([r.address, r.city].filter(Boolean).join(', '));
      });
      return { count, addresses };
    });
  };

  return {
    others,
    async find(place) {
      const asked = cityKey(place.city);
      const all = (await at(place.address)).map((r) => ({ ...r, cityMatches: cityMatches(r, asked) }));
      // What the page needs next, read while the person looks at the answer.
      if (all.length <= 3) for (const r of all) void others(r.owner, r.account);
      // The same street line elsewhere may be the one: a postal city is not always the county's. The likely ones first; a person chooses.
      const rank = (r: FoundHome) => (r.cityMatches ? 0 : r.cityMatches === null ? 1 : 2);
      return [...all].sort((a, b) => rank(a) - rank(b)).slice(0, MOST);
    },
    async byOwner(lead, sqft) {
      const words = nameWords(lead);
      // One word alone ("Smith") is half the county.
      if (words.length < 2) return [];
      const all = await remember(`owner|${[...words].sort().join(' ')}`, async () => {
        const out: CountyRecord[] = [];
        // Without their first letter, so that O'SAMPLE and O SAMPLE are not passed over for OSAMPLE. ("Family Trust" is thousands: not all kept.)
        await each(words.map((w) => w.slice(1)), (r) => { const has = nameWords(r.owner); if (out.length < 2000 && words.every((w) => has.includes(w))) out.push(r); });
        return out;
      });
      const off = (r: CountyRecord) => (r.sqft ? Math.abs(r.sqft - sqft!) : Infinity);
      return (sqft ? [...all].sort((a, b) => (off(a) === off(b) ? 0 : off(a) - off(b))) : all).slice(0, MOST).map((r) => ({ ...r, cityMatches: null }));
    },
  };
}
