import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connect, migrate, type Sql } from '../db';
import { propertywareMonths, streetKey } from './months';

describe('street addresses', () => {
  it('match however each system spells them', () => {
    expect(streetKey('2207 Mesquite Trail, Fort Worth, TX 76179')).toBe(streetKey('2207 Mesquite Trl.'));
    expect(streetKey('9 Cedar Hollow Court')).toBe('9 cedar hollow ct');
    expect(streetKey('412 Larkspur Bend')).not.toBe(streetKey('414 Larkspur Bend'));
    expect(streetKey('PO Box 12')).toBeNull();
    expect(streetKey('')).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("an owner's Propertyware months (real Postgres)", () => {
  let sql: Sql;
  const put = (kind: string, id: string, body: Record<string, unknown>) =>
    sql`INSERT INTO pw_record (kind, id, body, sha256) VALUES (${kind}, ${id}, ${sql.json(body as never)}, ${'x' + id})`;

  beforeAll(async () => { sql = connect(url as string, 2); await migrate(sql); });
  afterAll(async () => { await sql.end(); });
  beforeEach(async () => {
    await sql`TRUNCATE pw_record, pw_record_change, pw_segment, pw_archive_state`;
    await put('building', 'b1', { id: 1, portfolioID: 77, address: { address: '2207 Mesquite Trl', city: 'Fort Worth' } });
    await put('building', 'b2', { id: 2, portfolioID: 88, address: { address: '500 Other St', city: 'Keller' } });
    await put('lease', 'l1', { id: 10, buildingID: 'b1' });
    await put('lease', 'l2', { id: 20, buildingID: 'b2' });
    await put('lease_payment', 'p1', { leaseID: 'l1', date: '2026-10-03', amount: 1875, comments: 'Jordan Price rent', status: 'Deposited' });
    await put('lease_payment', 'p2', { leaseID: 'l1', date: '2026-10-04', amount: 1875, status: 'Voided' });
    await put('lease_payment', 'p3', { leaseID: 'l2', date: '2026-10-03', amount: 999 });
    await put('lease_payment', 'p4', { leaseID: 'l1', date: '2026-11-03', amount: 1875 });
    await put('owner_draw', 'd1', { portfolioID: '77', date: '2026-10-15', amount: 1500.5 });
    await put('owner_draw', 'd2', { portfolioID: '88', date: '2026-10-15', amount: 800 });
    await put('owner_contribution', 'c1', { portfolioID: '77', date: '2026-09-20', amount: 250 });
  });

  it("finds this owner's rent and payouts by address, and nothing of anyone else's", async () => {
    const r = await propertywareMonths(sql, [{ address: '2207 Mesquite Trail' }], ['2026-09', '2026-10', '2026-11']);
    expect(r.matched).toBe(1);
    expect(r.months.map((m) => m.month)).toEqual(['2026-09', '2026-10']); // November is Rentvine's
    const oct = r.months[1].entries;
    expect(oct.map((e) => [e.kind, e.amountCents, e.ref])).toEqual([['rent', 187500, 'PW-p1'], ['paid', 150050, 'PW-d1']]);
    expect(oct[0].home).toBe('2207 Mesquite Trail');
    expect(r.months[0].entries.map((e) => [e.kind, e.sign])).toEqual([['owner in', 1]]);
  });

  it('never carries a payment comment (it can name the tenant)', async () => {
    const r = await propertywareMonths(sql, [{ address: '2207 Mesquite Trail' }], ['2026-10']);
    expect(JSON.stringify(r)).not.toMatch(/Jordan|Price/);
  });

  it('marks the months partial until the general ledger and the bills are copied', async () => {
    expect((await propertywareMonths(sql, [{ address: '2207 Mesquite Trail' }], ['2026-10'])).partial).toBe(true);
    await sql`INSERT INTO pw_segment (kind, win, status) VALUES ('general_ledger', '2026', 'done'), ('bill', '2026', 'done')`;
    const r = await propertywareMonths(sql, [{ address: '2207 Mesquite Trail' }], ['2026-10']);
    expect(r.partial).toBe(false);
    expect(r.months[0].partial).toBe(false);
  });

  it('returns nothing for a home Propertyware never had', async () => {
    const r = await propertywareMonths(sql, [{ address: '1 Nowhere Ln' }], ['2026-10']);
    expect(r).toEqual({ months: [], partial: true, matched: 0 });
  });
});
