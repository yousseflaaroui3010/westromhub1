// Photos of a repair, shown to the owner only after a staff member picked them.
//
// Staff open a repair, see the photos Property Meld holds (the tenant's, the
// vendor's, Westrom's) and choose. Their browser makes a smaller, clean copy:
// phone photos carry where they were taken, and that copy does not. Only that
// copy is kept here, and only it ever reaches the owner; taking a photo back
// deletes it. Property Meld is only read.

import { randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { apiError } from '../http/errors';
import type { Sql } from '../db';
import type { Permission } from './access';
import { imageType } from './image';
import type { MeldFile, MeldFiles } from './meld';
import { TooLarge } from './publicGet';
import type { PortfolioData } from './rentvine';

export type Stage = 'before' | 'after';
export interface ShownPhoto { id: string; stage: Stage | null }
/** More than this on one repair is a folder, not an answer. */
export const MOST_PHOTOS = 12;
const MAX_ORIGINAL = 15 * 1024 * 1024;
/** Pictures read from Property Meld at once, by everyone: each can be 15 MB in memory. */
const AT_ONCE = 3;
const LIST_KEEP_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WHO = { resident: 'the tenant', vendor: 'the vendor', manager: 'Westrom' } as const;

const isPicture = (f: MeldFile) => /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name) || (!!f.thumb && !/\.(pdf|mp4|mov|m4v|avi|docx?|xlsx?)$/i.test(f.name));
const stageOf = (v: unknown): Stage | null | undefined => (v === 'before' || v === 'after' ? v : v === null || v === undefined || v === '' ? null : undefined);

/** Does this JPEG carry where or with what it was taken (EXIF, XMP, IPTC), a comment, or anything after its end? A broken one counts as yes. */
export function carriesData(b: Uint8Array): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return true;
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return true;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda) { // the picture itself: it must end where the file ends
      let end = i + 2;
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] === 0xd9)) end++;
      return end !== b.length - 2;
    }
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) return true;
    const size = (b[i + 2] << 8) | b[i + 3];
    if (size < 2) return true;
    i += 2 + size;
  }
  return true;
}

/** The photos an owner may see, by Property Meld request, oldest choice first. */
export async function shownPhotos(sql: Sql, portfolioId: string): Promise<Map<string, ShownPhoto[]>> {
  const out = new Map<string, ShownPhoto[]>();
  for (const r of await sql<{ id: string; meld_id: string; stage: Stage | null }[]>`
    SELECT id, meld_id, stage FROM portal_repair_photo WHERE portfolio_id = ${portfolioId} ORDER BY approved_at, id`) {
    out.set(r.meld_id, [...(out.get(r.meld_id) ?? []), { id: r.id, stage: r.stage }]);
  }
  return out;
}

interface Deps {
  sql: Sql;
  files: MeldFiles | null;
  now: () => number;
  snapshot: (id: string) => Promise<{ data: PortfolioData | null } | undefined>;
  gate: (c: Context, need: Permission) => Promise<{ fail: Response } | { user: { id: string }; id: string }>;
  audit: (c: Context, action: string, userId: string | null, portfolioId?: string | null, detail?: string | null) => Promise<unknown>;
  failed: (c: Context, code: string, err: unknown) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mountRepairPhotos(app: Hono<any>, d: Deps) {
  const { sql } = d;
  const lists = new Map<string, { at: number; files: MeldFile[] }>();
  const asking = new Map<string, Promise<MeldFile[]>>();
  /** `tried`: the list whose links did not work, so a newer one is wanted. Twelve pictures asking at once ask once. */
  function filesOf(meld: string, tried?: MeldFile[]): Promise<MeldFile[]> {
    const hit = lists.get(meld);
    if (hit && hit.files !== tried && d.now() - hit.at < LIST_KEEP_MS) return Promise.resolve(hit.files);
    const ask = asking.get(meld) ?? d.files!.list(meld).then((files) => {
      lists.delete(meld); lists.set(meld, { at: d.now(), files });
      if (lists.size > 50) lists.delete(lists.keys().next().value!);
      return files;
    }).finally(() => asking.delete(meld));
    asking.set(meld, ask);
    return ask;
  }
  let busy = 0;
  const waiting: (() => void)[] = [];
  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go)); else busy++;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
  }
  const onPortfolio = async (portfolioId: string, meld: string) => !!(await d.snapshot(portfolioId))?.data?.homes.some((h) => h.melds?.some((m) => m.id === meld));

  /** Staff, on a repair of one of this portfolio's homes. */
  async function repair(c: Context) {
    const g = await d.gate(c, 'portfolio:any');
    if ('fail' in g) return g;
    const meld = c.req.param('meld') ?? '';
    if (!/^\d{1,15}$/.test(meld) || !(await onPortfolio(g.id, meld))) return { fail: apiError(c, 404, 'not_found', 'That repair is not on this portfolio.') };
    if (!d.files) return { fail: apiError(c, 503, 'unavailable', 'Property Meld is not connected.') };
    return { ...g, meld };
  }

  app.get('/portfolios/:id/repairs/:meld/files', async (c) => {
    const g = await repair(c); if ('fail' in g) return g.fail;
    // Property Meld does not answer: what the owner sees can still be taken back.
    const files = await filesOf(g.meld).catch((err) => { d.failed(c, 'repair_files', err); return null; });
    const shown = new Map((await sql<{ id: string; file_id: string; stage: Stage | null }[]>`
      SELECT id, file_id, stage FROM portal_repair_photo WHERE portfolio_id = ${g.id} AND meld_id = ${g.meld}`).map((r) => [r.file_id, r]));
    const pictures = (files ?? []).filter(isPicture).sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
    return c.json({
      photos: pictures.map((f) => ({ id: f.id, by: WHO[f.role], date: f.created?.slice(0, 10) ?? null, shown: shown.get(f.id)?.id ?? null, stage: shown.get(f.id)?.stage ?? null })),
      // Shown to the owner, but no longer in Property Meld: staff can still take it back.
      gone: [...shown.values()].filter((s) => !pictures.some((f) => f.id === s.file_id)).map((s) => ({ shown: s.id, stage: s.stage })),
      others: (files?.length ?? 0) - pictures.length, most: MOST_PHOTOS, down: !files,
    });
  });

  // Staff only: the picture as Property Meld has it, to choose from.
  app.get('/portfolios/:id/repairs/:meld/files/:file', async (c) => {
    const g = await repair(c); if ('fail' in g) return g.fail;
    const small = c.req.query('size') === 'small';
    const read = async (tried?: MeldFile[]): Promise<{ bytes: Uint8Array; type: string } | null> => {
      const files = await filesOf(g.meld, tried);
      const f = files.find((x) => x.id === c.req.param('file') && isPicture(x));
      if (!f) return null;
      let linkFailed = false;
      // An iPhone's own format cannot be shown by most browsers: Property Meld's small copy can.
      for (const link of small ? [f.thumb, f.url] : [f.url, f.thumb]) {
        if (!link) continue;
        try {
          const bytes = await inTurn(() => d.files!.read(link, MAX_ORIGINAL));
          const type = imageType(bytes);
          if (type) return { bytes, type };
        } catch (err) { if (!(err instanceof TooLarge)) linkFailed = true; }
      }
      // Property Meld's links run out: ask for new ones, once.
      if (linkFailed && !tried) return read(files);
      throw new Error('not a picture that can be shown');
    };
    try {
      const got = await read();
      if (!got) return apiError(c, 404, 'not_found', 'Not found.');
      return c.body(got.bytes as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': got.type, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' });
    } catch (err) {
      d.failed(c, 'repair_file', err);
      return apiError(c, 502, 'photo_failed', 'That photo did not load.');
    }
  });

  // Staff show a photo: the body is the clean copy their browser made of this file.
  app.post('/portfolios/:id/repairs/:meld/photos/:file', async (c) => {
    const g = await repair(c); if ('fail' in g) return g.fail;
    const stage = stageOf(c.req.query('stage'));
    if (stage === undefined) return apiError(c, 400, 'invalid', 'Choose before, after or neither.');
    const file = c.req.param('file') ?? '';
    let known: boolean;
    try { known = (await filesOf(g.meld)).some((f) => f.id === file && isPicture(f)); } catch (err) {
      d.failed(c, 'repair_files', err);
      return apiError(c, 502, 'meld_failed', 'Property Meld did not answer. Please try again in a minute.');
    }
    if (!known) return apiError(c, 404, 'not_found', 'That photo is not on this repair.');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (imageType(bytes) !== 'image/jpeg' || carriesData(bytes)) return apiError(c, 400, 'not_clean', 'That copy could not be used. Please try again.');
    const id = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`repair-photo:${g.id}:${g.meld}`}))`; // two people at once stay under the limit
      const [n] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM portal_repair_photo WHERE portfolio_id = ${g.id} AND meld_id = ${g.meld} AND file_id <> ${file}`;
      if (n.n >= MOST_PHOTOS) return null;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO portal_repair_photo (id, portfolio_id, meld_id, file_id, stage, bytes, approved_by)
        VALUES (${randomUUID()}, ${g.id}, ${g.meld}, ${file}, ${stage}, ${Buffer.from(bytes)}, ${g.user.id})
        ON CONFLICT (portfolio_id, meld_id, file_id) DO UPDATE SET stage = EXCLUDED.stage RETURNING id`;
      return row.id;
    });
    if (!id) return apiError(c, 409, 'too_many', `An owner sees at most ${MOST_PHOTOS} photos of one repair. Take one back first.`);
    await d.audit(c, 'repair_photo_shown', g.user.id, g.id, `${g.meld}/${file}`);
    return c.json({ ok: true, id });
  });

  app.post('/portfolios/:id/repairs/shown/:photo', async (c) => {
    const g = await d.gate(c, 'portfolio:any'); if ('fail' in g) return g.fail;
    const b = await c.req.json().catch(() => null) as { stage?: unknown; remove?: unknown } | null;
    const photo = c.req.param('photo') ?? '', stage = stageOf(b?.stage);
    if (!b || stage === undefined) return apiError(c, 400, 'invalid', 'Choose before, after or neither.');
    if (!UUID.test(photo)) return apiError(c, 404, 'not_found', 'Not found.');
    const [row] = b.remove === true
      ? await sql`DELETE FROM portal_repair_photo WHERE id = ${photo} AND portfolio_id = ${g.id} RETURNING meld_id, file_id`
      : await sql`UPDATE portal_repair_photo SET stage = ${stage} WHERE id = ${photo} AND portfolio_id = ${g.id} RETURNING meld_id, file_id`;
    if (!row) return b.remove === true ? c.json({ ok: true }) : apiError(c, 404, 'not_found', 'Not found.');
    await d.audit(c, b.remove === true ? 'repair_photo_removed' : 'repair_photo_changed', g.user.id, g.id, `${row.meld_id}/${row.file_id}`);
    return c.json({ ok: true });
  });

  // What the owner sees: only a photo staff showed, only on this portfolio.
  app.get('/portfolios/:id/repairs/shown/:photo', async (c) => {
    const g = await d.gate(c, 'feed:view'); if ('fail' in g) return g.fail;
    const photo = c.req.param('photo') ?? '';
    const [row] = UUID.test(photo) ? await sql<{ bytes: Buffer; meld_id: string }[]>`SELECT bytes, meld_id FROM portal_repair_photo WHERE id = ${photo} AND portfolio_id = ${g.id}` : [];
    // A repair no longer on their page takes its photos with it.
    if (!row || !(await onPortfolio(g.id, row.meld_id))) return apiError(c, 404, 'not_found', 'Not found.');
    // Kept nowhere: a photo taken back must leave their browser too.
    return c.body(new Uint8Array(row.bytes), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  });
}
