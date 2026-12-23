// An empty home, for its owner: showings and visitors' comments (RentEngine),
// the days we checked it (zInspector), and bids (typed in by staff: no tool
// holds them).
//
// What an owner sees is staff's choice where people wrote freely: a comment or
// a bid shows only after staff show it. Showings and visits stay with staff
// until one of them has compared a home with the tools and turns them on for
// every owner (one switch, for all portfolios).

import { randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Sql } from '../db';
import { apiError } from '../http/errors';
import type { Permission } from './access';
import type { PortfolioData, PortfolioHome } from './rentvine';

export interface ShownComment { unit: string; key: string; on: string | null; text: string }
export interface Bid { id: string; work: string; vendor: string; cents: number; shown: boolean; on: string }
export interface VacantChoices { live: boolean; /** Progress is on for every owner. */ progress?: boolean; comments: Map<string, ShownComment[]>; bids: Map<string, Bid[]> }
export const NO_CHOICES: VacantChoices = { live: false, comments: new Map(), bids: new Map() };
/** A bid older than this belongs to another turnover. */
const BID_DAYS = 180;
const MOST_BIDS = 20;
const LIVE = 'vacant_live';
const PROGRESS = 'progress_live';

/** When this unit's turnover began to count: its last tenancy's start (a bid from before it was another turnover's). */
export const turnFrom = (h: { units: PortfolioHome['units'] }): string =>
  h.units.filter((u) => !u.lease || u.turn?.notice || u.turn?.expectedMoveOut).map((u) => u.lease?.start ?? u.turn?.previous?.start ?? '').sort()[0] ?? '';

/** The day the unit became empty; null when no record says. */
export const leftOn = (u: PortfolioHome['units'][number]): string | null => u.turn?.previous?.moveOut ?? u.turn?.previous?.closed ?? null;

/** The day the home became empty, when a record says it; null when it is not known. Undefined: it is not empty. */
export function emptySince(h: { units: PortfolioHome['units'] }): string | null | undefined {
  const empty = h.units.filter((u) => !u.lease);
  if (!empty.length) return undefined;
  return empty.map(leftOn).filter((d): d is string => !!d).sort()[0] ?? null;
}

export async function vacantChoices(sql: Sql, portfolioId: string): Promise<VacantChoices> {
  const group = <T extends { home_id: string }, U>(rows: T[], to: (r: T) => U) => {
    const out = new Map<string, U[]>();
    for (const r of rows) out.set(r.home_id, [...(out.get(r.home_id) ?? []), to(r)]);
    return out;
  };
  const switches = await sql<{ name: string; data: { on?: boolean } }[]>`SELECT name, data FROM portal_cache WHERE name IN (${LIVE}, ${PROGRESS})`;
  const isOn = (name: string) => switches.find((s) => s.name === name)?.data.on === true;
  const comments = await sql<{ home_id: string; unit_id: string; key: string; said_on: string | null; text: string }[]>`
    SELECT home_id, unit_id, key, said_on::text, text FROM portal_visitor_comment WHERE portfolio_id = ${portfolioId} ORDER BY said_on DESC NULLS LAST, key`;
  const bids = await sql<{ home_id: string; id: string; work: string; vendor: string; cents: string; shown: boolean; on: string }[]>`
    SELECT home_id, id, work, vendor, cents, shown, (created_at AT TIME ZONE 'America/Chicago')::date::text AS on FROM portal_bid
    WHERE portfolio_id = ${portfolioId} AND created_at > now() - ${`${BID_DAYS} days`}::interval ORDER BY created_at, id`;
  return {
    live: isOn(LIVE), progress: isOn(PROGRESS), comments: group([...comments], (r) => ({ unit: r.unit_id, key: r.key, on: r.said_on, text: r.text })),
    bids: group([...bids], (r) => ({ id: r.id, work: r.work, vendor: r.vendor, cents: Number(r.cents), shown: r.shown, on: r.on })),
  };
}

interface Deps {
  sql: Sql;
  snapshot: (id: string) => Promise<{ data: PortfolioData | null } | null | undefined>;
  gate: (c: Context, need: Permission) => Promise<{ fail: Response } | { user: { id: string }; id: string }>;
  audit: (c: Context, action: string, userId: string | null, portfolioId?: string | null, detail?: string | null) => Promise<unknown>;
}

const line = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** "$1,250.50" or 1250.5 → cents. Null: not a price between $1 and $250,000. */
export function priceOf(v: unknown): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(/^\$\s*/, '') : '';
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s.replace(/,/g, '')) * 100);
  return cents >= 100 && cents <= 25_000_000 ? cents : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mountVacant(app: Hono<any>, d: Deps) {
  const { sql } = d;
  const read = async (c: Context) => await c.req.json().catch(() => null) as Record<string, unknown> | null;
  async function homeOf(c: Context) {
    const g = await d.gate(c, 'portfolio:any');
    if ('fail' in g) return g;
    const home = (await d.snapshot(g.id))?.data?.homes.find((h) => h.id === c.req.param('home'));
    return home ? { ...g, home } : { fail: apiError(c, 404, 'not_found', 'That home is not on this portfolio.') };
  }

  app.post('/portfolios/:id/homes/:home/comments', async (c) => {
    const g = await homeOf(c); if ('fail' in g) return g.fail;
    const b = await read(c), key = line(b?.key, 24), unit = g.home.units.find((u) => u.id === b?.unit);
    if (typeof b?.show !== 'boolean' || !/^[0-9a-f]{24}$/.test(key) || !unit) return apiError(c, 400, 'invalid', 'Choose a comment.');
    if (b.show) {
      // The words are RentEngine's, never the browser's.
      const said = (unit.showings?.comments ?? []).find((x) => x.key === key);
      if (!said) return apiError(c, 404, 'not_found', 'That comment is no longer in RentEngine. Please refresh.');
      await sql`INSERT INTO portal_visitor_comment (portfolio_id, home_id, unit_id, key, said_on, text, shown_by)
                VALUES (${g.id}, ${g.home.id}, ${unit.id}, ${key}, ${said.on}, ${said.text}, ${g.user.id}) ON CONFLICT DO NOTHING`;
    } else await sql`DELETE FROM portal_visitor_comment WHERE portfolio_id = ${g.id} AND home_id = ${g.home.id} AND unit_id = ${unit.id} AND key = ${key}`;
    await d.audit(c, b.show ? 'comment_shown' : 'comment_hidden', g.user.id, g.id, `${g.home.id}/${key}`);
    return c.json({ ok: true });
  });

  app.post('/portfolios/:id/homes/:home/bids', async (c) => {
    const g = await homeOf(c); if ('fail' in g) return g.fail;
    const b = await read(c), work = line(b?.work, 80), vendor = line(b?.vendor, 80), cents = priceOf(b?.amount);
    if (!work || !vendor) return apiError(c, 400, 'invalid', 'Write what the bid is for, and the vendor.');
    if (cents === null) return apiError(c, 400, 'invalid_amount', 'Write the price in dollars, for example 1,250.');
    const [n] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM portal_bid WHERE portfolio_id = ${g.id} AND home_id = ${g.home.id} AND created_at > now() - ${`${BID_DAYS} days`}::interval`;
    if (n.n >= MOST_BIDS) return apiError(c, 409, 'too_many', `A home keeps at most ${MOST_BIDS} bids. Remove one first.`);
    const id = randomUUID();
    await sql`INSERT INTO portal_bid (id, portfolio_id, home_id, work, vendor, cents, created_by) VALUES (${id}, ${g.id}, ${g.home.id}, ${work}, ${vendor}, ${cents}, ${g.user.id})`;
    await d.audit(c, 'bid_added', g.user.id, g.id, `${g.home.id}/${id}`);
    return c.json({ ok: true, id });
  });

  app.post('/portfolios/:id/bids/:bid', async (c) => {
    const g = await d.gate(c, 'portfolio:any'); if ('fail' in g) return g.fail;
    const b = await read(c), bid = c.req.param('bid') ?? '';
    if (!UUID.test(bid)) return apiError(c, 404, 'not_found', 'Not found.');
    if (b?.remove !== true && typeof b?.show !== 'boolean') return apiError(c, 400, 'invalid', 'Choose show, hide or remove.');
    const [row] = b.remove === true
      ? await sql`DELETE FROM portal_bid WHERE id = ${bid} AND portfolio_id = ${g.id} RETURNING id`
      : await sql`UPDATE portal_bid SET shown = ${b.show as boolean} WHERE id = ${bid} AND portfolio_id = ${g.id} RETURNING id`;
    if (!row) return b.remove === true ? c.json({ ok: true }) : apiError(c, 404, 'not_found', 'That bid was removed. Please refresh.');
    await d.audit(c, b.remove === true ? 'bid_removed' : b.show ? 'bid_shown' : 'bid_hidden', g.user.id, g.id, bid);
    return c.json({ ok: true });
  });

  // Two switches for every owner: staff turn each on once a home was compared with the tools.
  for (const [path, name] of [['/vacant/live', LIVE], ['/progress/live', PROGRESS]] as const) app.post(path, async (c) => {
    const user = c.get('user') as { id: string; staff: boolean } | null;
    if (!user) return apiError(c, 401, 'signed_out', 'Please sign in.');
    if (!user.staff) return apiError(c, 403, 'forbidden', 'Only Westrom staff can change this.');
    const b = await read(c);
    if (typeof b?.on !== 'boolean') return apiError(c, 400, 'invalid', 'Choose on or off.');
    await sql`INSERT INTO portal_cache (name, data, fetched_at) VALUES (${name}, ${sql.json({ on: b.on })}, now())
              ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
    await d.audit(c, `${name}_${b.on ? 'on' : 'off'}`, user.id);
    return c.json({ ok: true });
  });
}
