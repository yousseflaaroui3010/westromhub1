import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connect, migrate, type Sql } from '../db';
import { propertywareMonths } from './months';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("an owner's Propertyware months (real Postgres)", () => {
  let sql: Sql;
  const put = (kind: string, id: string, body: Record<string, unknown>) =>
    sql`INSERT INTO pw_record (kind, id, body, sha256) VALUES (${kind}, ${id}, ${sql.json(body as never)}, ${'x' + id})`;

  beforeAll(async () => { sql = connect(url as string, 2); await migrate(sql); });
  afterAll(async () => { await sql.end(); });
  beforeEach(async () => {
    await sql`TRUNCATE pw_record, pw_record_change, pw_segment, pw_archive_state`;
    // The shapes and signs Propertyware really sends (checked on its records, 2026-12-22): payments and
    // contributions are negative, draws positive, a bounced payment stays 'Active' and says so in its comment.
    await put('building', 'b1', { idNumber: 1000001, portfolioID: 77, address: { address: '2207 Mesquite Trl', city: 'Fort Worth', postalCode: '76179-5510' } });
    await put('building', 'b2', { idNumber: 222, portfolioID: 88, address: { address: '500 Other St', city: 'Keller', postalCode: '76248' } });
    await put('building', 'b3', { idNumber: 333, portfolioID: 99, address: { address: '2207 Mesquite Trail', city: 'Keller', postalCode: '76248' } });
    await put('lease', 'l1', { buildingID: 'b1' });
    await put('lease', 'l2', { buildingID: 'b2' });
    await put('lease', 'l3', { buildingID: 'b3' });
    const pay = (id: string, leaseID: string, date: string, amount: number, more: Record<string, unknown> = {}) => put('lease_payment', id, { leaseID, date, amount, status: 'Active', ...more });
    await pay('p1', 'l1', '2026-10-03', -1875, { portfolioID: 77, comments: 'RentMoney - Jordan Price' });
    await pay('p2', 'l1', '2026-10-04', -1875, { status: 'Voided' });
    await pay('p3', 'l2', '2026-10-03', -999);
    await pay('p4', 'l1', '2026-11-03', -1875);
    await pay('p5', 'l1', '2026-10-05', -1300, { comments: 'Returned NSF - R01 Insufficient Funds' });
    await pay('p6', 'l3', '2026-10-03', -4444);
    await pay('p7', 'l1', '2026-09-02', -1600, { portfolioID: 55 }); // the home's earlier owner
    await put('owner_draw', 'd1', { portfolioID: '77', date: '2026-10-10', amount: 1500.5 });
    await put('owner_draw', 'd2', { portfolioID: '88', date: '2026-10-10', amount: 800 });
    await put('owner_contribution', 'c1', { portfolioID: '77', date: '2026-09-20', amount: -250 });
  });

  const HOME = { address: '2207 Mesquite Trail', city: 'Fort Worth', zip: '76179' };
  const refs = (r: Awaited<ReturnType<typeof propertywareMonths>>) => r.months.flatMap((m) => m.entries.map((e) => e.ref));

  it("finds this owner's rent and payouts, and nothing of anyone else's", async () => {
    const r = await propertywareMonths(sql, [HOME], ['2026-09', '2026-10', '2026-11']);
    expect(r.matched).toBe(1);
    expect(r.months.map((m) => m.month)).toEqual(['2026-09', '2026-10']); // November is Rentvine's
    expect(r.months[1].entries.map((e) => [e.kind, e.sign, e.amountCents, e.ref])).toEqual([['rent', 1, 187500, 'PW-p1'], ['paid', -1, 150050, 'PW-d1']]);
    expect(r.months[1].entries[0].home).toBe('2207 Mesquite Trail');
    expect(r.months[0].entries.map((e) => [e.kind, e.sign, e.amountCents])).toEqual([['owner in', 1, 25000]]);
  });

  it('never takes the same street address in another city', async () => {
    expect(refs(await propertywareMonths(sql, [HOME], ['2026-10']))).not.toContain('PW-p6');
    expect(refs(await propertywareMonths(sql, [{ ...HOME, city: 'Keller', zip: '76248' }], ['2026-10']))).toEqual(['PW-p6']);
    expect((await propertywareMonths(sql, [{ address: HOME.address }], ['2026-10'])).matched).toBe(0); // nothing to tell them apart
  });

  it('trusts the building number Rentvine kept over the address', async () => {
    expect(refs(await propertywareMonths(sql, [{ address: 'Renamed Rd', importKey: '1000001' }], ['2026-10']))).toEqual(['PW-p1', 'PW-d1']);
    expect(refs(await propertywareMonths(sql, [{ ...HOME, importKey: '333' }], ['2026-10']))).toEqual(['PW-p6']);
  });

  it("takes neither of two owners' buildings that fit one address", async () => {
    await put('building', 'b4', { idNumber: 444, portfolioID: 66, address: { address: '2207 Mesquite Trl', city: 'Fort Worth', postalCode: '76179' } });
    expect((await propertywareMonths(sql, [HOME], ['2026-10'])).matched).toBe(0);
  });

  it("leaves payouts out when the Propertyware portfolio also holds another owner's home", async () => {
    await put('building', 'b5', { idNumber: 555, portfolioID: 77, address: { address: '9 Shared Ln', city: 'Fort Worth', postalCode: '76179' } });
    const other = [{ address: '9 Shared Ln', city: 'Fort Worth', zip: '76179' }];
    expect(refs(await propertywareMonths(sql, [HOME], ['2026-10'], other))).toEqual(['PW-p1']);
    expect(refs(await propertywareMonths(sql, [HOME, ...other], ['2026-10']))).toEqual(['PW-p1', 'PW-d1']);
  });

  it('never carries a payment comment (it can name the tenant)', async () => {
    expect(JSON.stringify(await propertywareMonths(sql, [HOME], ['2026-10']))).not.toMatch(/Jordan|Price/);
  });

  it('says the months are partial: this page does not read fees and repairs from Propertyware yet', async () => {
    await sql`INSERT INTO pw_segment (kind, win, status) VALUES ('general_ledger', '2026', 'done'), ('bill', '2026', 'done')`;
    expect((await propertywareMonths(sql, [HOME], ['2026-10'])).months[0].partial).toBe(true);
  });

  it('returns nothing for a home Propertyware never had', async () => {
    expect(await propertywareMonths(sql, [{ address: '1 Nowhere Ln', city: 'Keller', zip: '76248' }], ['2026-10'])).toEqual({ months: [], matched: 0 });
  });
});
