// An empty home: showings (RentEngine), visits (zInspector), bids, and who sees what.

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import { tokenHash } from './crypto';
import { addVacant, buildPortfolio, inTurnover, parseLease, SNAPSHOT_VERSION, type Lists, type PortfolioData, type RvApi } from './rentvine';
import { commentsOf, plainComment, rentEngine, type Showings } from './showings';
import { rentsNear } from './nearby';
import { emptySince, priceOf } from './vacant';
import { viewFor } from './view';
import { isVacantWalk, placeOf, zInspector } from './walks';

const NOW = Date.parse('2026-12-22T18:00:00Z');
const HOME = { address: '2 Empty Ct', city: 'Fort Worth', zip: '76179' };

describe('RentEngine', () => {
  const unit = (x = {}) => ({ unit_id: 501, unit_status: 'Available', unit_price: 1895, starting_rent: 1995, address: '2 Empty Court', city: 'Fort Worth', state: 'TX', showings_completed: 3, upcoming_showings: 1,
    applications_received: 1, last_price_change_date: '2026-12-15T09:00:00+00:00', available_since: '2026-12-08T06:00:00+00:00', property_owners: [{ name: 'Never Kept' }], ...x });
  const performance = { unit_id: 501, days_on_market: 14, property_health: 'At-risk', showing_feedback: [
    { prospect_id: 7, prospect_name: 'Prospect Never Kept', created_at: '2026-12-12T15:00:00Z', feedback: 'Loved the yard. Call me at (817) 555-0100 or pat@example.com' },
    { prospect_id: 8, prospect_name: 'Other Never Kept', created_at: '2026-12-19T03:00:00Z', feedback: 'Wants a garage' }, { created_at: '2026-12-19T03:00:00Z', feedback: 'Wants a garage' }, { feedback: ' ' }] };
  const fake = (rows: object[], x: { fail?: () => boolean; performance?: number } = {}) => {
    const calls: { url: string; auth: string }[] = [];
    const impl = (async (u: string, init?: RequestInit) => {
      calls.push({ url: String(u), auth: (init!.headers as Record<string, string>).Authorization });
      if (x.fail?.()) return new Response('no', { status: 500 });
      if (u.endsWith('/accounts')) return new Response(JSON.stringify([{ account_id: 'acc1', name: 'W' }]));
      if (u.includes('/leasing-performance/')) return new Response(JSON.stringify(performance), { status: x.performance ?? 200 });
      const page = Number(new URL(u).searchParams.get('page_number'));
      return new Response(JSON.stringify({ data: page ? rows : [unit({ unit_id: 9, address: '8 Other Ln' })], page: { has_more: !page } }));
    }) as unknown as typeof fetch;
    return { calls, impl };
  };

  it("gives the home's price, showings and comments, and nobody's name, phone or email", async () => {
    const f = fake([unit()]);
    const got = await rentEngine(async () => 'k', f.impl, () => NOW)(HOME);
    expect(got).toMatchObject({ priceCents: 189_500, firstPriceCents: 199_500, priceChanged: '2026-12-15', done: 3, upcoming: 1, applications: 1, days: 14, since: '2026-12-08' });
    expect(got!.comments.map((c) => [c.on, c.text])).toEqual([['2026-12-18', 'Wants a garage'], ['2026-12-12', 'Loved the yard. Call me at (phone) or (email)']]); // the evening before, in Texas
    expect(JSON.stringify(got)).not.toMatch(/Never Kept|At-risk|817|prospect/i);
    expect(f.calls.every((c) => c.auth === 'Bearer k' && c.url.startsWith('https://app.rentengine.io/api/public/v1/'))).toBe(true);
    const q = new URL(f.calls[1].url).searchParams;
    expect((Date.parse(q.get('end')!) - Date.parse(q.get('start')!)) / 86_400_000).toBe(30); // it takes 32 at most
  });

  it('reads the account once for every home, and again within the hour', async () => {
    const f = fake([unit()]);
    let clock = NOW;
    const read = rentEngine(async () => 'k', f.impl, () => clock);
    await Promise.all([read(HOME), read(HOME)]); await read({ ...HOME, address: '77 Not There St' });
    const reports = () => f.calls.filter((c) => c.url.includes('property-performance')).length;
    expect(reports()).toBe(2); // its two pages, once
    clock += 51 * 60_000; await read(HOME);
    expect(reports()).toBe(4);
  });

  it('says nothing for another home, one not available, or two that fit; and nothing without a key', async () => {
    const read = (rows: object[], key: string | null = 'k') => rentEngine(async () => key, fake(rows).impl, () => NOW)(HOME);
    expect(await read([unit({ city: 'Keller' })])).toBeNull();
    expect(await read([unit({ address: '2 Empty Dr' })])).toBeNull();
    expect(await read([unit({ unit_status: 'Leased' })])).toBeNull();
    expect(await read([unit(), unit({ unit_id: 502 })])).toBeNull();
    expect(await read([unit()], null)).toBeNull();
  });

  it('tells a price change only of this listing, and only with a price', async () => {
    const read = (x: object) => rentEngine(async () => 'k', fake([unit(x)]).impl, () => NOW)(HOME);
    for (const x of [{ last_price_change_date: '2026-06-01T09:00:00Z' }, { last_price_change_date: null }, { unit_price: null }, { starting_rent: 1895 }]) expect(await read(x), JSON.stringify(x)).toMatchObject({ firstPriceCents: null, priceChanged: null });
    expect((await read({ unit_price: null }))!.priceCents).toBeNull();
  });

  it('keeps the numbers when the comments are refused, and rests after a failure', async () => {
    const g = fake([unit()], { performance: 403 }), quiet = rentEngine(async () => 'k', g.impl, () => NOW);
    expect(await quiet(HOME)).toMatchObject({ done: 3, days: null, comments: [] });
    await quiet(HOME); // the comments are not asked for again at once
    expect(g.calls.filter((c) => c.url.includes('/leasing-performance/'))).toHaveLength(1);
    let clock = NOW, bad = true;
    const f = fake([unit()], { fail: () => bad });
    const read = rentEngine(async () => 'k', f.impl, () => clock);
    await expect(read(HOME)).rejects.toThrow('500'); await expect(read(HOME)).rejects.toThrow('a moment ago');
    expect(f.calls).toHaveLength(1);
    bad = false; clock += 6 * 60_000;
    expect(await read(HOME)).toMatchObject({ done: 3 });
  });

  it('reads the comments wrapped or not', async () => {
    const f = fake([unit()]);
    const wrapped = (async (u: string, i?: RequestInit) => { const r = await f.impl(u, i); return u.includes('/leasing-performance/') ? new Response(JSON.stringify({ data: await r.json() })) : r; }) as typeof fetch;
    expect((await rentEngine(async () => 'k', wrapped, () => NOW)(HOME))!.comments).toHaveLength(2);
  });

  it('hides a phone or an email inside a comment, and nothing else', () => {
    expect(plainComment('Rent $1,895 is high, 3 beds on 12/14')).toBe('Rent $1,895 is high, 3 beds on 12/14');
    expect(plainComment('+1 817-555-0100')).toBe('(phone)');
    expect(commentsOf(null)).toEqual([]);
  });
});

describe('zInspector', () => {
  const doc = (Title: string, Date_: string, PropertyAddress = '2 Empty Ct, Fort Worth, TX 76179', x = {}) => ({ id: 1, Title, Date: Date_, PropertyAddress, shareable_report_url: 'https://dashboard.zinspector.com/report/share/SECRET', CreatorEmail: 'never@kept.example', ...x });
  const reader = (pages: object[][], calls: { url: string; headers: Record<string, string> }[] = [], key = 'id:secret') => zInspector(async () => key, 'https://site.example', (async (u: string, init?: RequestInit) => {
    calls.push({ url: String(u), headers: init!.headers as Record<string, string> });
    const page = Number(new URL(u).searchParams.get('page'));
    return new Response(JSON.stringify({ count: 9, results: pages[page - 1] ?? [], next: page < pages.length ? 'https://evil.example/steal' : null }));
  }) as unknown as typeof fetch, () => NOW);

  it('gives the days an empty home was checked, newest first, and nothing else', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const days = await reader([[doc('Vacant Walk', '2026-12-14T20:00:00Z'), doc('Move Out', '2026-11-02T15:00:00Z'), doc('Vacant Walk', '2026-12-30T15:00:00Z')],
      [doc('Vacant Walk', '2026-12-04T02:00:00Z'), doc('Vacant Walk', '2026-12-14T21:00:00Z'), doc('Vacant Walk', '2026-12-01', '2 Empty Ct, Keller, TX 76248')]], calls)(HOME, true);
    expect(days).toEqual(['2026-12-14', '2026-12-03']); // two reports of one day are one visit; the future is not a visit
    expect(calls.map((c) => new URL(c.url).origin)).toEqual(['https://portfolio.zinspector.com', 'https://portfolio.zinspector.com']);
    expect(calls[0].headers).toMatchObject({ 'x-api-key': Buffer.from('id:secret').toString('base64'), Origin: 'https://site.example' });
  });

  it('takes a report without a city only when no other home of ours has that street line', async () => {
    const pages = [[doc('Vacant Walk', '2026-12-14T20:00:00Z', '2 Empty Ct')]];
    expect(await reader(pages)(HOME, true)).toEqual(['2026-12-14']);
    expect(await reader(pages)(HOME, false)).toEqual([]);
  });

  it('knows a vacant walk by its name, and reads an address', () => {
    expect(isVacantWalk({ Title: 'Vacant Walk' })).toBe(true);
    expect(isVacantWalk({ Title: 'Move Out', Activity: 'Vacant' })).toBe(false);
    expect(isVacantWalk({ Title: 'Walk', DisplayTitle: 'Vacant property walk' })).toBe(true);
    expect(isVacantWalk({ Title: 'Renewal Inspection' })).toBe(false);
    expect(placeOf('9 Elm St, Unit B, Fort Worth, TX 76179')).toEqual({ address: '9 Elm St, Unit B', city: 'Fort Worth', zip: '76179' });
    expect(placeOf('9 Elm St')).toEqual({ address: '9 Elm St', city: null, zip: null });
    expect(placeOf('9 Elm St, Apt 4')).toEqual({ address: '9 Elm St, Apt 4', city: null, zip: null }); // a door is not a city
    expect(placeOf('9 Elm St, Apt 4, Keller')).toEqual({ address: '9 Elm St, Apt 4', city: 'Keller', zip: null });
  });

  it("does not take one door's report for the whole building, and reads an address without commas", async () => {
    const days = (line: string) => reader([[doc('Vacant Walk', '2026-12-14T20:00:00Z', line)]])(HOME, true);
    expect(await days('2 Empty Ct, Apt 4')).toEqual([]);
    expect(await days('2 Empty Ct Fort Worth TX 76179')).toEqual(['2026-12-14']);
    expect(await days('2 Empty Ct Keller TX 76248')).toEqual([]);
    expect(await days('2 Empty Ct Unit B Fort Worth TX 76179')).toEqual([]);
  });
});

const showings: Showings = { priceCents: 189_500, firstPriceCents: null, priceChanged: null, done: 3, upcoming: 1, applications: 1, days: 14, since: '2026-12-08',
  comments: [{ key: 'a'.repeat(24), on: '2026-12-12', text: 'Loved the yard' }, { key: 'b'.repeat(24), on: '2026-12-10', text: 'My name is Pat Example' }] };

describe('a portfolio with an empty home', () => {
  const lease = (id: string, unitId: string, x = {}) => ({ id, unitId, start: '2025-12-01', end: '2026-11-30', monthToMonth: false, rentCents: 200_000, depositCents: null, tenants: ['Sam Doe'], primary: 2, ...x });
  const lists = (leases = [lease('1', 'u1')]): Lists => ({ portfolios: [{ id: '501', name: 'A', active: true, contacts: [] }], owners: [], listings: [], leases, v: 3,
    properties: [{ id: 'p1', portfolioId: '501', address: '2 Empty Ct', city: 'Fort Worth', state: 'TX', zip: '76179', county: 'Tarrant', yearBuilt: 1999, since: null }],
    units: [{ id: 'u1', propertyId: 'p1', label: '', beds: 3, baths: 2, sqft: 1500, rentCents: 189_500, depositCents: null }] });
  const api: RvApi = { get: async () => [], pages: async () => [] };
  const build = async (l: Lists, more: Parameters<typeof addVacant>[2] = {}) => addVacant(await buildPortfolio(api, l, '501', null, null, { now: NOW }), l, { now: NOW, ...more });

  it('is empty once the move-out date has passed, though Rentvine still calls the lease active', async () => {
    const left = await build(lists([lease('1', 'u1', { notice: '2026-10-30', moveOut: '2026-11-30' })]));
    expect(left.homes[0].units[0].lease).toBeNull();
    expect(left.homes[0].units[0].turn?.previous).toMatchObject({ start: '2025-12-01', moveOut: '2026-11-30', leaseId: '1' });
    expect([inTurnover(left), emptySince(left.homes[0])]).toEqual([true, '2026-11-30']);
    // Not yet, today, or a date left from before this lease: someone lives there.
    for (const moveOut of ['2026-12-31', '2026-12-22', '2025-11-30', null]) expect((await build(lists([lease('1', 'u1', { moveOut })]))).homes[0].units[0].lease, String(moveOut)).not.toBeNull();
  });

  it('looks at every active lease of a unit before it calls the home empty', async () => {
    const gone = lease('1', 'u1', { moveOut: '2026-11-30' }), here = lease('2', 'u1', { start: '2025-12-01', tenants: ['Here Now'] });
    for (const order of [[gone, here], [here, gone]]) expect((await build(lists(order))).homes[0].units[0].lease?.tenants).toEqual(['Here Now']);
    // The next tenant's lease is already "active": the home is empty until it begins, and it is the next one.
    const u = (await build(lists([gone, lease('3', 'u1', { start: '2027-01-05', moveIn: '2027-01-05' })]))).homes[0].units[0];
    expect(u.lease).toBeNull(); expect(u.turn).toMatchObject({ next: { moveIn: '2027-01-05' }, previous: { moveOut: '2026-11-30' } });
    // The evening of the move-out day in Texas (the 1st, by UTC): still that day.
    const evening = Date.parse('2026-12-01T03:00:00Z');
    expect((await buildPortfolio(api, lists([gone]), '501', null, null, { now: evening })).homes[0].units[0].lease).not.toBeNull();
  });

  it('knows a tenant who renewed early from a next tenant', async () => {
    const start = '2027-02-01', unit = async (l: Lists) => (await build(l)).homes[0].units[0];
    expect((await unit(lists([lease('1', 'u1', { start, moveIn: '2025-01-18' })]))).lease).not.toBeNull();
    expect((await unit(lists([lease('1', 'u1', { start })]))).lease).not.toBeNull(); // no move-in date, and nobody left
    expect((await unit(lists([lease('1', 'u1', { start }), lease('2', 'u1', { primary: 3, moveOut: '2026-11-30' })]))).lease).toBeNull();
    // Renewed, then left before the new term began.
    expect((await unit(lists([lease('1', 'u1', { start, moveIn: '2025-01-18', moveOut: '2026-12-05' })]))).lease).toBeNull();
  });

  it('shows the rent the tenant is charged, not the rate the home was once listed at', async () => {
    const l = lists([lease('1', 'u1', { start: '2026-07-01', moveIn: '2020-07-01', rentCents: 150_000, listRate: true })]);
    const row = (amount: string, name: string, x = {}, isRent: unknown = 0) => ({ recurringCharge: { amount, description: name, frequency: 1, startDate: '2026-11-01', endDate: null, ...x }, account: { name, isRent } });
    const answer = [row('2250.00', 'Rent/Lease Income', {}, 1), row('50.00', 'Pet Rent', {}, 1), row('45.95', 'Resident Benefit Package'), row('1500.00', 'Rent', { endDate: '2026-10-31' }), row('2400.00', 'Rent', { startDate: '2027-07-01' }), row('90.00', 'Rent', { frequency: 12 })];
    let asked = 0, down = false;
    const charged: RvApi = { ...api, get: async (path) => { if (path !== 'leases/1/recurring-charges') return []; asked++; if (down) throw new Error('429'); return answer; } };
    const read = (before: Awaited<ReturnType<typeof buildPortfolio>> | null, now: number) => buildPortfolio(charged, l, '501', null, null, { now, before });
    const first = await read(null, NOW), rent = (d: typeof first) => d.homes[0].units[0].rentCents;
    expect(rent(first)).toBe(225_000);
    expect([rent(await read(first, NOW + 3600_000)), asked]).toEqual([225_000, 1]); // kept with the home, not asked again within the day
    down = true;
    expect(rent(await read(first, NOW + 25 * 3600_000))).toBe(225_000);
    // Another tenant's rent is never carried over.
    l.leases = [lease('2', 'u1', { start: '2026-12-10', moveIn: '2026-12-10', rentCents: 199_000 })];
    expect(rent(await read(first, NOW + 25 * 3600_000))).toBe(199_000);
  });

  it("reads the lease's own rent before the unit's, and leaves an old rate out of the rents nearby", () => {
    const row = (rent?: string) => parseLease({ lease: { leaseID: 1, unitID: 'u1', startDate: '2026-07-01', moveInDate: '2020-07-01', rent }, unit: { rent: '1495.00' } })!;
    expect([row('2250.00').rentCents, row().rentCents, row().listRate, row('2250.00').listRate]).toEqual([225_000, 149_500, true, undefined]);
    const near = (l: ReturnType<typeof row>) => rentsNear(lists([{ ...l, primary: 2 }] as never), { zip: '76179', sqft: 1500, beds: 3 }).map((n) => n.rentCents);
    expect([near(row('2250.00')), near(row()), near({ ...row(), moveIn: '2026-07-01' })]).toEqual([[225_000], [], [149_500]]);
  });

  it('keeps the notice after the tenant left, and does not count their rent as one nearby', async () => {
    const l = lists([lease('1', 'u1', { notice: '2026-10-30', moveOut: '2026-11-30' })]);
    expect((await build(l)).homes[0].units[0].turn?.notice).toBe('2026-10-30');
    expect(rentsNear({ ...l, leases: [lease('1', 'u1', { moveOut: '2020-01-01', start: '2019-01-01' })] }, { zip: '76179', sqft: 1500, beds: 3 })).toEqual([]);
  });

  it('forgets showings a day after the tool went silent, and never waits long for a slow one', async () => {
    const first = await build(lists([]), { showings: async () => showings }), down = async () => { throw new Error('down'); };
    expect((await build(lists([]), { showings: down, before: first, now: NOW + 25 * 3600_000 })).homes[0].units[0].showings).toBeUndefined();
    const began = Date.now();
    const slow = await build(lists([]), { showings: () => new Promise(() => {}), walks: () => new Promise(() => {}), before: first, most: 60 });
    expect(Date.now() - began).toBeLessThan(1500);
    expect(slow.homes[0].units[0].showings?.done).toBe(3);
  });

  it('asks for a unit by its door, however Rentvine names it', async () => {
    const l = lists([]); l.units = ['Unit B', '#4', 'C'].map((label, i) => ({ ...l.units[0], id: `u${i}`, label }));
    const asked: string[] = [];
    await build(l, { showings: async (p) => { asked.push(p.address); return null; } });
    expect(asked).toEqual(['2 Empty Ct #B', '2 Empty Ct #4', '2 Empty Ct #C']);
  });

  it("shows this turnover's comments and bids only, each under its own unit", async () => {
    const l = lists([lease('1', 'u1', { start: '2026-08-01', moveOut: '2026-11-30' })]);
    l.units.push({ ...l.units[0], id: 'u2', label: 'B' }); l.leases.push(lease('9', 'u2', { end: '2027-11-30' }));
    const data = await build(l, { showings: async () => showings });
    const said = (unit: string, key: string, on: string) => ({ unit, key, on, text: `${unit} ${key}` });
    const bid = (on: string) => ({ id: on, work: 'Paint', vendor: 'Star', cents: 100_00, shown: true, on });
    const vacant = { live: true, comments: new Map([['p1', [said('u1', 'now', '2026-12-05'), said('u1', 'before', '2026-11-10'), said('u2', 'other', '2026-12-05')]]]), bids: new Map([['p1', [bid('2026-07-01'), bid('2026-12-03')]]]) };
    const view = (role: 'owner' | 'staff') => viewFor(data, role, NOW, new Map(), false, null, [], new Map(), vacant).homes[0];
    expect(view('owner').units.map((u) => ('said' in u ? u.said : undefined))).toEqual([[{ on: '2026-12-05', text: 'u1 now' }], undefined]);
    expect(view('owner').bids).toMatchObject([{ on: '2026-12-03' }]);
    // Staff see a tick only for what the owner gets.
    expect(view('staff').desk!.comments.filter((c) => c.shown).map((c) => c.text)).toEqual(['u1 now']);
    expect(view('staff').desk!.bids).toHaveLength(1);
  });

  it('gives no price rather than another one', async () => {
    const data = await build(lists([]), { showings: async () => ({ ...showings, priceCents: null }) });
    const l = viewFor(data, 'staff', NOW).homes[0].units[0] as { listing?: { askingCents: number } };
    expect(l.listing?.askingCents).toBe(0);
  });

  it('asks about empty homes only, and keeps what it had when a tool does not answer', async () => {
    let asked = 0;
    const ask = { showings: async () => { asked++; return showings; }, walks: async (_: object, alone: boolean) => { asked++; return alone ? ['2026-12-14'] : []; } };
    expect((await build(lists(), ask)).homes[0].walks).toBeUndefined();
    expect(asked).toBe(0);
    const first = await build(lists([]), ask);
    expect(first.homes[0]).toMatchObject({ walks: ['2026-12-14'], units: [{ showings: { done: 3, at: NOW } }] });
    const down = async () => { throw new Error('down'); };
    const later = await build(lists([]), { showings: down, walks: down, before: first });
    expect(later.homes[0]).toMatchObject({ walks: ['2026-12-14'], units: [{ showings: { done: 3 } }] });
    expect(later.notes.filter((n) => n.includes('did not answer'))).toHaveLength(2);
    // Rented since: nothing of the empty months stays.
    const rented = await build(lists(), { ...ask, before: first });
    expect(rented.homes[0].walks).toBeUndefined(); expect(rented.homes[0].units[0].showings).toBeUndefined();
  });
});

it('reads a price as people write it', () => {
  expect(['2,450', '$1,250.50', '900', 1250.5].map(priceOf)).toEqual([245_000, 125_050, 90_000, 125_050]);
  for (const v of ['', 'abc', '-5', '0', '12,50', '1.234,00', '999999999', null, {}]) expect(priceOf(v), String(v)).toBeNull();
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('an empty home over HTTP', () => {
  let sql: Sql, app: ReturnType<typeof createApp>;
  const STAFF = 'wg_portal=staff-token', OWNER = 'wg_portal=owner-token', CPA = 'wg_portal=cpa-token';
  type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const data: PortfolioData = { id: '501', name: 'Owner', since: null, contacts: [], statements: [], files: [], notes: [], v: SNAPSHOT_VERSION,
    homes: [{ id: '11', address: '2 Empty Ct', city: 'Fort Worth', state: 'TX', zip: '76179', county: 'Tarrant', yearBuilt: 1999, photoUrl: null, marketLowCents: null, marketHighCents: null, walks: ['2026-12-14', '2026-12-03', '2026-10-01'],
      units: [{ id: 'u1', label: '', beds: 3, baths: 2, sqft: 1500, rentCents: 189_500, lease: null, showings: { ...showings, at: NOW }, turn: { notice: null, expectedMoveOut: null, previous: { start: '2024-01-01', end: null, moveOut: '2026-11-30', closed: null, leaseId: '1' }, next: null, listing: null } }] }] };
  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS vacant_test CASCADE; CREATE SCHEMA vacant_test; SET search_path TO vacant_test');
    await migrate(sql);
    for (const [i, [who, email]] of [['staff', 'tina@westromgroup.com'], ['owner', 'andrew@example.com'], ['cpa', 'cpa@example.com']].entries()) {
      await sql`INSERT INTO portal_user (email, name) VALUES (${email}, ${who})`;
      await sql`INSERT INTO portal_session (token_hash, user_id, expires_at) VALUES (${tokenHash(`${who}-token`)}, ${i + 1}, '2030-01-01')`;
    }
    await sql`INSERT INTO portal_member (portfolio_id, user_id, role) VALUES ('501', 2, 'owner'), ('501', 3, 'accountant')`;
    await sql`INSERT INTO portal_snapshot (portfolio_id, state, data, fetched_at) VALUES ('501', 'ready', ${sql.json(data as never)}, ${new Date(NOW)})`;
    app = createApp({ allowedOrigins: ['https://wgcassetguide.com'], store: new MemoryStore(), portal: { sql, warm: false, now: () => NOW, rentvine: async () => null, estimate: null, sendCode: null } });
  });
  afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS vacant_test CASCADE'); await sql?.end({ timeout: 5 }); });
  const home = async (cookie: string, q = '') => ((await (await app.request(`/api/portal/portfolios/501${q}`, { headers: { cookie } })).json()) as Any).portfolio.homes[0] as Any;
  const post = (path: string, body: object, cookie = STAFF) => app.request(`/api/portal${path}`, { method: 'POST', body: JSON.stringify(body), headers: { origin: 'https://wgcassetguide.com', 'content-type': 'application/json', cookie } });
  const A = 'a'.repeat(24);

  it('shows staff everything and the owner nothing, until staff turn it on', async () => {
    const [s, o] = [await home(STAFF), await home(OWNER)];
    expect(s.units[0].listing).toMatchObject({ showings: 3, applications: 1, askingCents: 189_500, daysOnMarket: 14 });
    expect(s.visits).toEqual(['2026-12-14', '2026-12-03']); // the one before the move-out was another turnover's
    expect(s.desk).toMatchObject({ live: false, showings: true, visits: true, comments: [{ key: A, shown: false }, { shown: false }] });
    // Progress has its own switch: only staff press it, and showings do not turn on with it.
    expect((await post('/progress/live', { on: true }, OWNER)).status).toBe(403);
    expect((await post('/progress/live', { on: 'yes' })).status).toBe(400);
    expect((await post('/progress/live', { on: true })).status).toBe(200);
    expect((await home(OWNER)).visits).toBeUndefined();
    expect((await sql`SELECT count(*)::int AS n FROM portal_audit WHERE action = 'progress_live_on'`)[0].n).toBe(1);
    expect(o.units[0].listing).toBeUndefined();
    expect([o.visits, o.units[0].said, o.bids, o.desk]).toEqual([undefined, undefined, undefined, undefined]);
    expect(JSON.stringify(o)).not.toMatch(/Loved the yard|Pat Example|showings/);
    expect((await home(STAFF, '?as=owner')).desk).toBeUndefined();
    expect((await post('/vacant/live', { on: true }, OWNER)).status).toBe(403);
    expect((await post('/vacant/live', { on: true })).status).toBe(200);
    const on = await home(OWNER);
    expect(on.units[0].listing.showings).toBe(3); expect(on.visits).toHaveLength(2); expect(on.units[0].said).toEqual([]); expect(on.desk).toBeUndefined();
  });

  it('shows the owner only the comments staff chose', async () => {
    const at = '/portfolios/501/homes/11/comments';
    expect((await post(at, { unit: 'u1', key: A, show: true }, OWNER)).status).toBe(403);
    expect((await post(at, { unit: 'u1', key: 'f'.repeat(24), show: true })).status).toBe(404); // words RentEngine does not have
    expect((await post('/portfolios/501/homes/99/comments', { unit: 'u1', key: A, show: true })).status).toBe(404);
    expect((await post(at, { unit: 'u9', key: A, show: true })).status).toBe(400);
    expect((await post(at, { unit: 'u1', key: A, show: true, text: 'made up' })).status).toBe(200);
    const o = await home(OWNER);
    expect(o.units[0].said).toEqual([{ on: '2026-12-12', text: 'Loved the yard' }]);
    expect(JSON.stringify(o)).not.toContain('Pat Example');
    await post(at, { unit: 'u1', key: A, show: false });
    expect((await home(OWNER)).units[0].said).toEqual([]);
  });

  it('keeps a bid hidden until staff show it, and never shows an accountant a home', async () => {
    const at = '/portfolios/501/homes/11/bids';
    expect((await post(at, { work: 'Paint', vendor: 'Star', amount: '2,450' }, OWNER)).status).toBe(403);
    expect((await post(at, { work: 'Paint', vendor: 'Star', amount: 'a lot' })).status).toBe(400);
    const { id } = await (await post(at, { work: 'Paint', vendor: 'Star', amount: '2,450' })).json() as Any;
    expect((await home(OWNER)).bids).toBeUndefined();
    expect((await home(STAFF)).desk.bids).toMatchObject([{ id, cents: 245_000, shown: false }]);
    expect((await post(`/portfolios/501/bids/${id}`, { show: true }, OWNER)).status).toBe(403);
    expect((await post(`/portfolios/502/bids/${id}`, { show: true })).status).toBe(404);
    await post(`/portfolios/501/bids/${id}`, { show: true });
    expect((await home(OWNER)).bids).toMatchObject([{ work: 'Paint', vendor: 'Star', cents: 245_000 }]);
    expect((await home(OWNER)).bids[0].id).toBeUndefined();
    expect(await home(CPA)).toBeUndefined();
    await post(`/portfolios/501/bids/${id}`, { remove: true });
    expect((await home(OWNER)).bids).toBeUndefined();
    expect((await sql<{ action: string }[]>`SELECT action FROM portal_audit WHERE action LIKE 'bid_%' ORDER BY id`).map((r) => r.action)).toEqual(['bid_added', 'bid_shown', 'bid_removed']);
  });
});
