// What Jon adds to one lead's page himself: his sales report (a PDF) and a video.
//
// The report's file is in its own table, so no list of pages, and nothing the
// assistant connector reads, ever carries it. It leaves by one route: the
// lead's link, with the rules of the page itself. A video is a link to Loom,
// YouTube or Vimeo: we keep its number and write the address ourselves, never
// the text that was pasted.

import type { Context, Hono } from 'hono';
import type { Sql } from '../db';
import { apiError } from '../http/errors';
import { CHANGED, type LeadRow, type Refused, refused } from './leads';

export type VideoSite = 'loom' | 'youtube' | 'vimeo';
/** `hash`: the second part of an unlisted Vimeo link; without it the video does not play. */
export interface Video { site: VideoSite; id: string; hash: string | null }
export type LeadVideo = Video & { /** When it was added. */ at: string };

export const MAX_REPORT = 10 * 1024 * 1024;
export const isPdf = (b: Uint8Array) => String.fromCharCode(...b.slice(0, 5)) === '%PDF-';

/** A pasted link, as the video it names. Null: not one of the three sites, or not one video. */
export function readVideo(link: unknown): Video | null {
  if (typeof link !== 'string' || link.length > 500) return null;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`); } catch { return null; }
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.replace(/^(?:www|m)\./, ''), path = u.pathname.replace(/\/+$/, '');
  const as = (site: VideoSite, id: string | null | undefined, hash: string | null = null): Video | null => (id ? { site, id, hash } : null);
  if (host === 'loom.com') return as('loom', path.match(/^\/(?:share|embed)\/(?:[\w-]*-)?([0-9a-f]{32})$/)?.[1]);
  if (host === 'youtu.be') return as('youtube', path.match(/^\/([\w-]{11})$/)?.[1]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    return as('youtube', path === '/watch' ? u.searchParams.get('v')?.match(/^[\w-]{11}$/)?.[0] : path.match(/^\/(?:embed|shorts|live)\/([\w-]{11})$/)?.[1]);
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = path.match(host === 'vimeo.com' ? /^\/(?:manage\/videos\/)?(\d{5,12})(?:\/([0-9a-f]{6,20}))?$/ : /^\/video\/(\d{5,12})$/);
    return as('vimeo', m?.[1], m?.[2] ?? u.searchParams.get('h')?.match(/^[0-9a-f]{6,20}$/)?.[0] ?? null);
  }
  return null;
}

interface Deps {
  sql: Sql;
  now: () => number;
  row: (id: unknown) => Promise<LeadRow | null>;
  staff: (c: Context) => { user: { id: string } } | { fail: Response };
  byToken: (c: Context) => Promise<{ lead: LeadRow; staff: boolean } | { fail: Response }>;
  no: (c: Context, r: Refused) => Response;
  json: (c: Context) => Promise<Record<string, unknown> | null>;
  limited: (c: Context, name: string, key: string, max: number, windowMs: number) => Promise<Response | null>;
  audit: (c: Context, action: string, userId: string | null, portfolioId?: string | null, detail?: string | null) => Promise<unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mountLeadExtras(app: Hono<any>, d: Deps) {
  const { sql } = d;

  /** Staff, on a page at the version they saw. */
  async function page(c: Context, version: unknown) {
    const s = d.staff(c); if ('fail' in s) return s;
    const hit = await d.limited(c, 'lead-extra', s.user.id, 60, 3600_000); if (hit) return { fail: hit };
    const lead = await d.row(c.req.param('id'));
    if (!lead) return { fail: apiError(c, 404, 'not_found', 'Not found.') };
    if (!Number.isInteger(version)) return { fail: apiError(c, 400, 'invalid', 'Load the page again, then make your change.') };
    return version === lead.version ? { user: s.user, lead } : { fail: d.no(c, CHANGED) };
  }

  /** The change and the page's next version are one step: of two people at once, the second changes nothing. */
  const write = (lead: LeadRow, change: (tx: Sql) => Promise<unknown>) => sql.begin(async (tx) => {
    const [next] = await tx<{ version: number }[]>`UPDATE portal_lead SET version = version + 1, updated_at = now() WHERE id = ${lead.id} AND version = ${lead.version} RETURNING version`;
    if (!next) return CHANGED;
    await change(tx as unknown as Sql);
    return { version: next.version };
  });

  async function done(c: Context, lead: LeadRow, userId: string, what: 'report' | 'video', did: 'added' | 'replaced' | 'removed', change: (tx: Sql) => Promise<unknown>) {
    const r = await write(lead, change);
    if (refused(r)) return d.no(c, r as Refused);
    await d.audit(c, `lead_${what}_${did}`, userId, null, lead.id);
    return c.json({ ok: true, version: r.version });
  }

  // The body is the PDF itself, so the version is in the address.
  app.post('/leads/:id/report', async (c) => {
    const g = await page(c, Number(c.req.query('version') || NaN)); if ('fail' in g) return g.fail;
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!isPdf(bytes)) return apiError(c, 400, 'not_pdf', 'That file is not a PDF. Save the report as a PDF, then add it.');
    return done(c, g.lead, g.user.id, 'report', g.lead.report_at ? 'replaced' : 'added', (tx) => tx`
      INSERT INTO portal_lead_report (lead_id, bytes, added_by, added_at) VALUES (${g.lead.id}, ${Buffer.from(bytes)}, ${g.user.id}, ${new Date(d.now())})
      ON CONFLICT (lead_id) DO UPDATE SET bytes = EXCLUDED.bytes, added_by = EXCLUDED.added_by, added_at = EXCLUDED.added_at`);
  });

  app.post('/leads/:id/report/remove', async (c) => {
    const g = await page(c, (await d.json(c))?.version); if ('fail' in g) return g.fail;
    return done(c, g.lead, g.user.id, 'report', 'removed', (tx) => tx`DELETE FROM portal_lead_report WHERE lead_id = ${g.lead.id}`);
  });

  /** `link` null takes the video off. */
  app.post('/leads/:id/video', async (c) => {
    const b = await d.json(c);
    const g = await page(c, b?.version); if ('fail' in g) return g.fail;
    const video = b?.link === null ? null : readVideo(b?.link);
    if (!video && b?.link !== null) return apiError(c, 400, 'not_video', 'Paste the link of one Loom, YouTube or Vimeo video.');
    const kept: LeadVideo | null = video && { ...video, at: new Date(d.now()).toISOString() };
    return done(c, g.lead, g.user.id, 'video', !kept ? 'removed' : g.lead.video ? 'replaced' : 'added', (tx) => tx`UPDATE portal_lead SET video = ${kept && tx.json(kept as never)} WHERE id = ${g.lead.id}`);
  });

  // The lead's own report, by their link: the rules are the page's.
  app.get('/lead/:token/report', async (c) => {
    const g = await d.byToken(c); if ('fail' in g) return g.fail;
    // Up to 10 MB each time, and the link is public.
    const hit = await d.limited(c, 'lead-report', g.lead.id, 200, 24 * 3600_000); if (hit) return hit;
    const [r] = await sql<{ bytes: Buffer }[]>`SELECT bytes FROM portal_lead_report WHERE lead_id = ${g.lead.id}`;
    if (!r) return apiError(c, 404, 'not_found', 'There is no sales report on this page.');
    return c.body(new Uint8Array(r.bytes), 200, {
      'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="sales-report.pdf"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    });
  });
}
