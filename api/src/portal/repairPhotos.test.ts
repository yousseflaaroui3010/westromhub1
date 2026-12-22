// Repair photos: only what staff showed reaches the owner, only a clean copy, only on their portfolio.

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import { tokenHash } from './crypto';
import { propertyMeld, type MeldFile, type MeldFiles } from './meld';
import { allowed, isPublic, TooLarge } from './publicGet';
import { SNAPSHOT_VERSION, type PortfolioData } from './rentvine';
import { carriesData, MOST_PHOTOS } from './repairPhotos';

/** A JPEG's outline: the start, the given segments, then the picture. */
const jpeg = (...segments: [marker: number, text: string][]) => new Uint8Array([0xff, 0xd8,
  ...segments.flatMap(([m, t]) => [0xff, m, ((t.length + 2) >> 8) & 255, (t.length + 2) & 255, ...new TextEncoder().encode(t)]), 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
const CLEAN = jpeg([0xe0, 'JFIF']), WITH_GPS = jpeg([0xe0, 'JFIF'], [0xe1, 'Exif GPS 32.7']);

describe('a clean copy', () => {
  it('carries nothing the phone wrote', () => {
    expect(carriesData(CLEAN)).toBe(false);
    expect(carriesData(WITH_GPS)).toBe(true);
    expect(carriesData(jpeg([0xed, 'Photoshop IPTC']))).toBe(true);
    expect(carriesData(jpeg([0xfe, 'a comment']))).toBe(true);
    expect(carriesData(new Uint8Array([...CLEAN, 1, 2]))).toBe(true); // something after the picture's end
    expect(carriesData(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(true); // broken: not trusted
  });
});

describe('where a photo link may go', () => {
  it('goes to public addresses only', () => {
    for (const a of ['8.8.8.8', '52.216.1.1', '2606:4700::1111']) expect(isPublic(a), a).toBe(true);
    for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'nonsense']) expect(isPublic(a), a).toBe(false);
  });
  it('is HTTPS, on the usual port, with no login in it', () => {
    expect(allowed('https://files.example.com/a.jpg').hostname).toBe('files.example.com');
    for (const l of ['http://files.example.com/a.jpg', 'https://files.example.com:8443/a', 'https://me:pw@files.example.com/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://169.254.169.254/latest', 'file:///etc/passwd']) expect(() => allowed(l), l).toThrow();
  });
});

describe("a repair's files", () => {
  const calls: { url: string; auth?: string }[] = [], outside: string[] = [];
  const pm = propertyMeld(async () => ({ clientId: 'i', clientSecret: 's', multitenantId: '7' }), (async (u: string, init?: RequestInit) => {
    calls.push({ url: u, auth: (init?.headers as Record<string, string>)?.Authorization });
    if (u.endsWith('oauth/token/')) return new Response(JSON.stringify({ access_token: 'tok' }));
    if (u.endsWith('/moved')) return new Response(null, { status: 302, headers: { location: 'https://store.example.com/x.jpg?sig=1' } });
    const role = u.match(/file\/(\w+)\//)?.[1];
    return new Response(JSON.stringify({ next: null, results: role === 'vendor' ? [
      { id: 5, filename: 'after.jpg', url: 'https://store.example.com/5.jpg', thumbnail: 'https://store.example.com/5s.jpg', created: '2026-12-01T10:00:00Z', uploader: 'secret-person' },
      { id: 6, filename: 'odd.jpg', url: 'http://plain.example.com/6.jpg' }] : [] }));
  }) as typeof fetch, Date.now, async (link) => { outside.push(link); return CLEAN; });

  it('lists who put each one there, and drops a link that is not HTTPS', async () => {
    expect(await pm.list('77')).toEqual([{ id: '5', role: 'vendor', name: 'after.jpg', url: 'https://store.example.com/5.jpg', thumb: 'https://store.example.com/5s.jpg', created: '2026-12-01T10:00:00Z' }]);
    expect(calls.filter((c) => c.url.includes('/file/')).map((c) => c.url.match(/v2\/(.*)\?/)![1])).toEqual(['meld/77/file/resident/', 'meld/77/file/vendor/', 'meld/77/file/manager/']);
    await expect(pm.list('77/../../x')).rejects.toThrow();
  });
  it('never sends the login outside Property Meld, not even after a redirect', async () => {
    const before = calls.length;
    await pm.read('https://store.example.com/5.jpg', 1000);
    await pm.read('https://api.propertymeld.com.evil.example/5.jpg', 1000);
    expect(calls.length).toBe(before);
    await pm.read('https://api.propertymeld.com/moved', 1000);
    expect(outside.at(-1)).toBe('https://store.example.com/x.jpg?sig=1');
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('repair photos over HTTP', () => {
  let sql: Sql, app: ReturnType<typeof createApp>;
  const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token', CPA = 'wg_portal=cpa-token', OTHER = 'wg_portal=other-token';
  const read: string[] = [];
  let down = false, expired = false, lists = 0;
  const file = (id: string, x: Partial<MeldFile> = {}): MeldFile => ({ id, role: 'vendor', name: `${id}.jpg`, url: `https://s.example.com/${id}`, thumb: `https://s.example.com/${id}-small`, created: `2026-12-0${id.length}T10:00:00Z`, ...x });
  const FILES = [file('1', { role: 'resident' }), file('22'), file('333', { name: 'IMG.HEIC', url: 'https://s.example.com/heic' }), file('4', { name: 'invoice.pdf' }), file('5', { name: 'walk.mp4' })];
  const meldFiles: MeldFiles = {
    list: async (m) => { if (down) throw new Error('down'); expired = false; lists++; return m === '901' ? FILES : [file('999')]; },
    read: async (link) => { read.push(link); if (expired) throw new Error('HTTP 403'); if (link.endsWith('/1')) throw new TooLarge(); return link.endsWith('heic') ? new TextEncoder().encode('ftypheic') : WITH_GPS; },
  };
  const meld = (id: string) => ({ id, ref: `M-${id}`, title: 'Leak under sink', status: 'COMPLETE', priority: null, opened: '2026-12-01', closed: '2026-12-03', open: false, vendor: 'Yes Plumbing', visit: null });
  const portfolio = (id: string, meldId: string): PortfolioData => ({
    id, name: `Owner ${id}`, since: null, contacts: [], statements: [], files: [], notes: [], v: SNAPSHOT_VERSION,
    homes: [{ id: `${id}1`, address: '1 Oak Ln', city: 'Keller', state: 'TX', zip: '76248', county: 'Tarrant', yearBuilt: 1999, photoUrl: null, marketLowCents: null, marketHighCents: null, melds: [meld(meldId)],
      units: [{ id: 'u', label: '', beds: 3, baths: 2, sqft: 1800, rentCents: 200_000, lease: { tenants: ['T'], start: '2026-01-01', end: '2027-12-31', monthToMonth: false, depositCents: null } }] }],
  });

  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS photo_test CASCADE; CREATE SCHEMA photo_test; SET search_path TO photo_test');
    await migrate(sql);
    for (const [i, [who, email]] of [['staff', 'nathan@westromgroup.com'], ['owner', 'andrew@example.com'], ['cpa', 'cpa@example.com'], ['other', 'pat@example.com']].entries()) {
      await sql`INSERT INTO portal_user (email, name) VALUES (${email}, ${who})`;
      await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash(`${who}-token`)}, ${i + 1}, '2030-01-01')`;
    }
    await sql`INSERT INTO portal_member (portfolio_id, user_id, role) VALUES ('501', 2, 'owner'), ('501', 3, 'accountant'), ('502', 4, 'owner')`;
    for (const [id, m] of [['501', '901'], ['502', '902']]) await sql`INSERT INTO portal_snapshot (portfolio_id, state, data, fetched_at) VALUES (${id}, 'ready', ${sql.json(portfolio(id, m) as never)}, now())`;
    app = createApp({ allowedOrigins: ['https://wgcassetguide.com'], store: new MemoryStore(), portal: { sql, warm: false, rentvine: async () => null, estimate: null, sendCode: null, meldFiles } });
  });
  afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS photo_test CASCADE'); await sql?.end({ timeout: 5 }); });

  const get = (path: string, cookie = '') => app.request(`/api/portal/portfolios${path}`, { headers: cookie ? { cookie } : {} });
  const post = (path: string, body: Uint8Array | object, cookie: string) => app.request(`/api/portal/portfolios${path}`, {
    method: 'POST', body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body), headers: { origin: 'https://wgcassetguide.com', cookie } });
  type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const melds = async (cookie: string, q = '') => ((await (await get(`/501${q}`, cookie)).json()) as Any).portfolio.care?.melds as Any[] | undefined;
  let shown = '';

  it('only staff can look through a repair, and only one of this portfolio', async () => {
    for (const p of ['/501/repairs/901/files', '/501/repairs/901/files/1']) {
      expect((await get(p)).status).toBe(401);
      for (const who of [OWNER, CPA]) expect((await get(p, who)).status).toBe(403);
      expect((await get(p, STAFF)).status).toBe(200);
    }
    expect((await post('/501/repairs/901/photos/1', CLEAN, OWNER)).status).toBe(403);
    expect((await get('/501/repairs/902/files', STAFF)).status).toBe(404); // another portfolio's repair
    expect((await post('/501/repairs/902/photos/999', CLEAN, STAFF)).status).toBe(404);
  });

  it('lists the photos by who took them, and counts what cannot be shown', async () => {
    const r = await (await get('/501/repairs/901/files', STAFF)).json() as Any;
    expect(r.photos.map((p: Any) => [p.id, p.by, p.shown])).toEqual([['1', 'the tenant', null], ['22', 'the vendor', null], ['333', 'the vendor', null]]);
    expect(r.others).toBe(2);
    expect(JSON.stringify(r)).not.toContain('s.example.com');
    expect((await get('/501/repairs/901/files/4', STAFF)).status).toBe(404); // a paper is not a photo
  });

  it("falls back to Property Meld's small copy, and asks for new links when they ran out", async () => {
    expect((await get('/501/repairs/901/files/333', STAFF)).headers.get('content-type')).toBe('image/jpeg');
    expect(read.slice(-2)).toEqual(['https://s.example.com/heic', 'https://s.example.com/333-small']);
    expired = true;
    const before = lists;
    const many = await Promise.all(Array.from({ length: 6 }, () => get('/501/repairs/901/files/22?size=small', STAFF)));
    expect(many.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(lists).toBe(before + 1); // six pictures, one new list
    // An original too large to read is shown by its small copy, without asking for new links.
    expect((await get('/501/repairs/901/files/1', STAFF)).status).toBe(200);
    expect(lists).toBe(before + 1);
  });

  it('shows the owner nothing until staff do, and then only the clean copy', async () => {
    expect((await melds(OWNER))![0].photos).toEqual([]);
    expect((await post('/501/repairs/901/photos/22', WITH_GPS, STAFF)).status).toBe(400); // where it was taken is still in it
    expect((await post('/501/repairs/901/photos/22', new TextEncoder().encode('<svg/>'), STAFF)).status).toBe(400);
    expect((await post('/501/repairs/901/photos/22?stage=during', CLEAN, STAFF)).status).toBe(400);
    expect((await post('/501/repairs/901/photos/4', CLEAN, STAFF)).status).toBe(404);
    expect((await melds(OWNER))![0].photos).toEqual([]);

    shown = ((await (await post('/501/repairs/901/photos/22?stage=after', CLEAN, STAFF)).json()) as Any).id;
    const [m] = (await melds(OWNER))!;
    expect(m.photos).toEqual([{ id: shown, stage: 'after', href: `/api/portal/portfolios/501/repairs/shown/${shown}` }]);
    expect(m.id).toBeUndefined(); // Property Meld's number is for staff
    expect((await melds(STAFF))![0].id).toBe('901');
    expect((await melds(STAFF, '?as=owner'))![0].id).toBeUndefined();
    const pic = await get(`/501/repairs/shown/${shown}`, OWNER);
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(CLEAN);
    expect(pic.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps it from everyone else', async () => {
    expect((await get(`/501/repairs/shown/${shown}`)).status).toBe(401);
    expect((await get(`/501/repairs/shown/${shown}`, CPA)).status).toBe(403);
    expect((await get(`/501/repairs/shown/${shown}`, OTHER)).status).toBe(403);
    expect((await get(`/502/repairs/shown/${shown}`, OTHER)).status).toBe(404); // the right owner's id on the wrong portfolio
    expect(await melds(CPA)).toBeUndefined();
    for (const who of [OWNER, OTHER]) expect((await post(`/501/repairs/shown/${shown}`, { remove: true }, who)).status).toBe(403);
    expect((await post(`/502/repairs/shown/${shown}`, { stage: 'before' }, STAFF)).status).toBe(404);
  });

  it('changes and takes back; the copy is deleted, and each step is on record', async () => {
    expect((await post(`/501/repairs/shown/${shown}`, { stage: 'before' }, STAFF)).status).toBe(200);
    expect((await melds(OWNER))![0].photos[0].stage).toBe('before');
    // The same photo twice is one photo.
    expect(((await (await post('/501/repairs/901/photos/22', CLEAN, STAFF)).json()) as Any).id).toBe(shown);
    expect((await post(`/501/repairs/shown/${shown}`, { remove: true }, STAFF)).status).toBe(200);
    expect((await get(`/501/repairs/shown/${shown}`, OWNER)).status).toBe(404);
    expect((await sql`SELECT 1 FROM portal_repair_photo`).length).toBe(0);
    expect((await sql<{ action: string }[]>`SELECT action FROM portal_audit WHERE action LIKE 'repair_photo%' ORDER BY id`).map((r) => r.action))
      .toEqual(['repair_photo_shown', 'repair_photo_changed', 'repair_photo_shown', 'repair_photo_removed']);
  });

  it('stops at the most an owner sees, and says when Property Meld is down', async () => {
    for (let i = 0; i < MOST_PHOTOS; i++) await sql`INSERT INTO portal_repair_photo (id, portfolio_id, meld_id, file_id, bytes) VALUES (gen_random_uuid(), '501', '901', ${`9${i}`}, ${Buffer.from(CLEAN)})`;
    expect((await post('/501/repairs/901/photos/1', CLEAN, STAFF)).status).toBe(409);
    // Photos Property Meld no longer has can still be taken back.
    expect(((await (await get('/501/repairs/901/files', STAFF)).json()) as Any).gone).toHaveLength(MOST_PHOTOS);
    // Property Meld is down: nothing to choose, but what the owner sees can still be taken back.
    down = true;
    await sql`UPDATE portal_snapshot SET data = jsonb_set(data, '{homes,0,melds,0,id}', '"903"') WHERE portfolio_id = '501'`; // not in the list we keep
    await sql`UPDATE portal_repair_photo SET meld_id = '903' WHERE file_id = '90'`;
    const r = await (await get('/501/repairs/903/files', STAFF)).json() as Any;
    expect(r).toMatchObject({ down: true, photos: [], gone: [{ stage: null }] });
    expect((await get(`/501/repairs/shown/${r.gone[0].shown}`, OWNER)).status).toBe(200);
    expect((await post(`/501/repairs/shown/${r.gone[0].shown}`, { remove: true }, STAFF)).status).toBe(200);
    expect((await get(`/501/repairs/shown/${r.gone[0].shown}`, OWNER)).status).toBe(404);
    down = false;
    // A repair no longer on the owner's page takes its photos with it.
    const [left] = await sql<{ id: string }[]>`SELECT id FROM portal_repair_photo WHERE meld_id = '901' LIMIT 1`;
    expect((await get(`/501/repairs/shown/${left.id}`, OWNER)).status).toBe(404);
  });
});
