// The county's value, nearby rents and the light refresh: what an owner's page adds to each home.

import { describe, expect, it } from 'vitest';
import { certainHome, type County, type FoundHome } from './county';
import { currentLeases, rentsNear, shownNear } from './nearby';
import { buildPortfolio, freshenLists, inTurnover, type Lists, type PortfolioData, type RvApi } from './rentvine';
import { viewFor } from './view';

const rec = (x: Partial<FoundHome>): FoundHome => ({
  account: '1', address: '12 ELM ST', city: 'KELLER', owner: 'SOMEONE', ownerAddress: '', ownerCity: '', valueCents: 30_000_000, sqft: 1800, yearBuilt: 1999,
  pool: null, deed: null, homestead: false, taxYear: '2026', cityMatches: true, ...x,
});

describe('certainHome', () => {
  const home = { sqft: 1800, yearBuilt: 1999 };
  it('takes the one home in the city', () => expect(certainHome([rec({})], home)?.account).toBe('1'));
  it('says nothing when the city is not sure and the home differs', () => {
    expect(certainHome([rec({ cityMatches: null, sqft: 2400 })], home)).toBeNull();
    expect(certainHome([rec({ cityMatches: false, yearBuilt: 1980 })], home)).toBeNull();
    expect(certainHome([], home)).toBeNull();
  });
  it('does not take one that contradicts our record, or one in a county nobody named', () => {
    expect(certainHome([rec({ sqft: 900, yearBuilt: 1950 })], { sqft: 2400, yearBuilt: 2015 })).toBeNull();
    expect(certainHome([rec({ sqft: 1950 })], home)?.account).toBe('1'); // measured a little differently
    expect(certainHome([rec({ sqft: 1950 })], home, false)).toBeNull();
    expect(certainHome([rec({})], home, false)?.account).toBe('1');
  });
  it('tells two homes on one street line apart by year and size, or not at all', () => {
    const two = [rec({ account: '1', yearBuilt: 1970 }), rec({ account: '2', sqft: 1810 })];
    expect(certainHome(two, home)?.account).toBe('2');
    expect(certainHome([rec({ account: '1' }), rec({ account: '2' })], home)).toBeNull();
    expect(certainHome(two, { sqft: null, yearBuilt: null })).toBeNull();
  });
});

// Home a is the viewer's, empty. b, c and d belong to three other clients; e to the viewer.
const OWNER: Record<string, string> = { a: '1', b: '2', c: '3', d: '4', e: '1' };
const lists = (): Lists => ({
  portfolios: ['1', '2', '3', '4'].map((id) => ({ id, name: id, active: true, contacts: [] })), owners: [],
  properties: ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, portfolioId: OWNER[id], address: `${i + 1} Oak Ln`, city: 'Keller', state: 'TX', zip: '76248', county: 'Tarrant', yearBuilt: 1999, since: null })),
  units: ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id: `u${id}`, propertyId: id, label: '', beds: 3, baths: 2, sqft: 1800 + i * 13, rentCents: 190_000, depositCents: null })),
  leases: ['b', 'c', 'd', 'e'].map((id, i) => ({ id: `l${id}`, unitId: `u${id}`, start: '2026-01-01', end: '2026-12-31', monthToMonth: false, rentCents: 200_000 + i * 5000, depositCents: null, tenants: ['T'], primary: 2 })),
  listings: [], v: 3,
});
const api = (pages: Record<string, Record<string, unknown>[]> = {}): RvApi & { asked: string[] } => {
  const asked: string[] = [];
  return { asked, get: async () => [], pages: async (path, params) => { asked.push(path); return pages[`${path}#${params['primaryLeaseStatusIDs[]'] ?? ''}`] ?? []; } };
};
const county = (find: County['find']): County => ({ find, byOwner: async () => [], others: async () => ({ count: 0, addresses: [] }) });

describe('an owner\'s home', () => {
  it('has the county value, read once a week, and keeps it when the county does not answer', async () => {
    let asks = 0;
    const c = county(async () => { asks++; return [rec({})]; });
    const day = 86_400_000;
    const first = await buildPortfolio(api(), lists(), '1', null, null, { county: c, now: 0 });
    expect(first.homes[0].tax).toMatchObject({ valueCents: 30_000_000, year: '2026', account: '1' });
    const next = await buildPortfolio(api(), lists(), '1', null, null, { county: c, before: first, now: day });
    expect([asks, next.homes[0].tax?.at]).toEqual([2, 0]); // once for each of the two homes
    const down = county(async () => { throw new Error('down'); });
    const later = await buildPortfolio(api(), lists(), '1', null, null, { county: down, before: first, now: 9 * day });
    expect(later.homes[0].tax?.valueCents).toBe(30_000_000);
  });

  it('never shows the county a home of another county, nor its owner\'s name to the page', async () => {
    const l = lists(); l.properties[0].county = 'Denton';
    const c = county(async () => { throw new Error('should not be asked'); });
    expect((await buildPortfolio(api(), l, '1', null, null, { county: c })).homes[0].tax).toBeUndefined();
    const own = await buildPortfolio(api(), lists(), '1', null, null, { county: county(async () => [rec({ owner: 'PRIVATE PERSON' })]) });
    expect(JSON.stringify(viewFor(own, 'owner'))).not.toContain('PRIVATE PERSON');
  });

  it('shows an empty home what other clients\' homes nearby rent for, never which homes', async () => {
    const page = viewFor(await buildPortfolio(api(), lists(), '1', null), 'owner');
    expect(page.homes[0].near).toEqual({ sqft: 1800, rentCents: 190_000, homes: [
      { rentCents: 200_000, sqft: 1800, beds: 3 }, { rentCents: 205_000, sqft: 1800, beds: 3 }, { rentCents: 210_000, sqft: 1800, beds: 3 }] }); // sizes to the 100, not their own home e
    expect(page.homes[1].near).toBeUndefined(); // a rented home
    // Three homes of two clients would point at the other one.
    const two = lists(); two.properties.find((p) => p.id === 'c')!.portfolioId = '2';
    expect((await buildPortfolio(api(), two, '1', null)).homes[0].near).toBeUndefined();
    const noSize = lists(); noSize.units[0].sqft = null;
    expect((await buildPortfolio(api(), noSize, '1', null)).homes[0].near).toBeUndefined();
    expect(shownNear(rentsNear(lists(), { zip: '76248', sqft: 1800, beds: 3 }))).toHaveLength(4); // a lead owns none of them
    expect(viewFor(await buildPortfolio(api(), lists(), '1', null), 'prospect').homes[0].near).toBeUndefined(); // it would say the home is empty
  });

  it('takes the lease in force, whatever order they come in', () => {
    const l = (id: string, start: string) => ({ ...lists().leases[0], id, start });
    const [old, renewal] = [l('old', '2025-01-01'), l('new', '2026-06-01')];
    for (const order of [[old, renewal], [renewal, old]]) {
      expect(currentLeases(order, '2026-12-22').get('ub')?.id).toBe('new');
      expect(currentLeases(order, '2026-05-01').get('ub')?.id).toBe('old'); // the renewal has not begun
    }
  });

  it('an hourly read asks again only about the home changing tenants', async () => {
    const asked = async (before: PortfolioData | null, now: number) => { let n = 0; await buildPortfolio(api(), lists(), '1', async () => { n++; return null; }, null, { before, now }); return n; };
    const now = Date.parse('2026-12-22T12:00:00Z');
    const first = await buildPortfolio(api(), lists(), '1', async () => null, null, { now });
    expect(await asked(null, now)).toBe(2);
    expect(await asked(first, now + 3600_000)).toBe(1);
    expect(await asked(first, now + 25 * 3600_000)).toBe(2); // once a day, everything
  });
});

describe('the light refresh', () => {
  const lease = (id: string, unit: string, x = {}) => ({ lease: { leaseID: id, unitID: unit, ...x }, unit: { unitID: unit } });
  it('puts a changed lease in its new place and keeps the others', async () => {
    const a = api({ 'leases/export#3': [lease('lb', 'ub', { moveOutDate: '2026-12-20' })], 'leases/export#1': [lease('n1', 'ua', { startDate: '2027-01-05' })] });
    const l = await freshenLists(a, lists(), '2026-12-20');
    expect(l.leases.filter((x) => x.id === 'lb')).toEqual([expect.objectContaining({ primary: 3, moveOut: '2026-12-20' })]);
    expect(l.leases.map((x) => x.id).sort()).toEqual(['lb', 'lc', 'ld', 'le', 'n1']);
    expect(a.asked).toEqual(['leases/export', 'leases/export', 'leases/export', 'properties/listings/search']);
  });
  it('keeps a lease once when it changes status while we read', async () => {
    const l = await freshenLists(api({ 'leases/export#2': [lease('lb', 'ub')], 'leases/export#3': [lease('lb', 'ub', { moveOutDate: '2026-12-20' })] }), lists(), '2026-12-20');
    expect(l.leases.filter((x) => x.id === 'lb')).toEqual([expect.objectContaining({ primary: 3 })]);
  });
  it('does not believe an answer with far fewer listings', async () => {
    const l = { ...lists(), listings: Array.from({ length: 10 }, (_, i) => ({ unitId: `x${i}`, listingId: `${i}`, photo: null })) };
    expect((await freshenLists(api(), l, '2026-12-20')).listings).toHaveLength(10);
  });
  it('knows which portfolios are changing tenants', async () => {
    const empty = await buildPortfolio(api(), lists(), '1', null), rented = await buildPortfolio(api(), lists(), '2', null);
    expect(rented.homes).toHaveLength(1);
    expect([inTurnover(empty), inTurnover(rented)]).toEqual([true, false]);
    const leaving: PortfolioData = structuredClone(rented);
    leaving.homes[0].units[0].turn!.notice = '2026-12-01';
    expect(inTurnover(leaving)).toBe(true);
  });
});
