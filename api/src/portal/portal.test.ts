// Owner portal: pure parts always run; the HTTP flow runs against a real
// Postgres when TEST_DATABASE_URL is set (CI provides one).

import type { QuestionMail } from './ask';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createApp } from '../app';
import { imageType } from './routes';
import { migrate, type Sql } from '../db';
import { MemoryStore } from '../security/store';
import { codeHash, sixDigitCode } from './crypto';
import { SNAPSHOT_VERSION, buildPortfolio, catalog, loadLists, parseFile, type RvApi } from './rentvine';
import { billFileLabel, portfolioFileKind, shortName, turnFileLabel, viewFor } from './view';
import { parseTx, summarize } from './ledger';
import { slimMeld } from './meld';

// ── A fake Rentvine with the shapes the staff dashboard reads ──────────────
const FIX: Record<string, unknown[]> = {
  portfolios: [
    { portfolio: { portfolioID: 501, name: 'Morgan Family Trust', isActive: 1, contacts: [{ contactID: 9, name: 'Andrew Morgan', percentOwned: '100' }] } },
    { portfolio: { portfolioID: 502, name: '13 Kegs LLC', isActive: 1, contacts: [] } },
  ],
  owners: [{ contact: { contactID: 9, name: 'Andrew Morgan', email: 'Andrew@Example.com' } }],
  properties: [
    { property: { propertyID: 11, portfolioID: 501, address: '412 Larkspur Bend', city: 'Haslet', postalCode: '76052', county: 'Tarrant', yearBuilt: '2004', isActive: 1, dateContractBegins: '2019-03-01' } },
    { property: { propertyID: 12, portfolioID: 501, address: '2207 Mesquite Trail', city: 'Fort Worth', postalCode: '76179', county: 'Tarrant', yearBuilt: '1972', isActive: 1 } },
    { property: { propertyID: 13, portfolioID: 502, address: '7244 Retriever Ln', city: 'Fort Worth', postalCode: '76137', isActive: 1 } },
  ],
  'properties/units/export': [
    { unit: { unitID: 111, propertyID: 11, beds: 3, fullBaths: 2, halfBaths: 0, size: 1840, rent: '2150.00', deposit: '2150.00' } },
    { unit: { unitID: 121, propertyID: 12, beds: 3, fullBaths: 2, size: 1520, rent: '1875.00' } },
    { unit: { unitID: 131, propertyID: 13, beds: 4, fullBaths: 2, size: 2100, rent: '1850.00' } },
  ],
  // Every listing, as the deposit dashboard's Homes to market reads them: 412 Larkspur's has a picture, 7244 Retriever's none.
  'properties/listings/search': [
    { listing: { propertyListingID: 61, unitID: 111 }, unit: { unitID: 111 }, image: { large: 'https://cdn.rentvine.com/photos/412.jpg' } },
    { listing: { propertyListingID: 63, unitID: 131 }, unit: { unitID: 131 }, image: {} },
    // 2207 Mesquite Trail is between tenants: listed Nov 3, available Nov 20.
    { listing: { propertyListingID: 62, unitID: 121, advertisedDate: '2026-11-03', availabilityDate: '2026-11-20', isActive: 1 }, unit: { unitID: 121 }, image: {} },
  ],
  // Its last tenancy closed: notice Sep 28, moved out Oct 31.
  'leases/export#3': [
    { lease: { leaseID: 2, unitID: 121, primaryLeaseStatusID: 3, startDate: '2024-08-01', endDate: '2026-10-31', moveInDate: '2024-08-01', moveOutDate: '2026-10-31', noticeDate: '2026-09-28', closedDate: '2026-11-14', tenants: [{ name: 'Sam Doe' }] }, unit: { unitID: 121 } },
  ],
  'leases/export#2': [
    { lease: { leaseID: 1, unitID: 111, startDate: '2026-08-01', endDate: '2027-07-31', isMonthToMonth: 0, tenants: [{ name: 'Jordan Alexander Price' }] }, unit: { unitID: 111, rent: '2150.00', deposit: '2150.00' } },
  ],
};
const calls: string[] = [];
const streetAsks: string[] = [];
let streetNone = false;
let streetOff = false;
const STREET_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 7, 7]);
const fakeRentvine: RvApi & { download(path: string): Promise<{ bytes: ArrayBuffer; type: string }> } = {
  async get(path, params = {}) {
    calls.push(`get ${path}`);
    if (path === 'portfolios/501/statements') {
      return [{ statement: { statementID: 77, startDate: '2026-10-01', endDate: '2026-10-31', totalIncomeAmount: '4025.00', totalExpenseAmount: '402.50', totalDistributionAmount: '3622.50', reserveAmount: '350' } }];
    }
    if (path === 'paths/1/contents') return [{ file: { fileID: 900, name: 'Management Agreement 2026.pdf', objectID: params.objectID, objectTypeID: 11, dateTimeCreated: '2026-10-21 10:00:00' } }];
    if (path === 'properties/listings/search') {
      return params.search === '412 Larkspur Bend' ? [{ unit: { unitID: 111 }, image: { large: 'https://cdn.rentvine.com/photos/412.jpg' } }] : [];
    }
    // A year of the account's transactions (one page): rent, Westrom's fee (once as a bill on the fee account), a repair, a payout.
    if (path === 'accounting/transactions/search') {
      const tx = (id: number, typeId: number, amount: string, date: string, description: string, pf = 501, prop = 11) =>
        ({ transaction: { transactionID: id, transactionTypeID: typeId, amount, datePosted: `${date} 10:00:00`, description, isVoided: 0, billID: id === 3 ? 300 : id === 7 ? 700 : null }, portfolio: { portfolioID: pf }, property: { propertyID: prop, address: prop === 11 ? '412 Larkspur Bend' : '2207 Mesquite Trail' } });
      return [
        tx(1, 2, '2150.00', '2026-10-03', 'Rent'), tx(2, 14, '215.00', '2026-10-05', 'Management fee'),
        tx(3, 8, '185.00', '2026-10-12', 'Garbage disposal replaced'), tx(4, 16, '1750.00', '2026-10-20', 'Owner payment'),
        tx(5, 2, '2150.00', '2026-11-02', 'Rent'), tx(6, 8, '215.00', '2026-11-04', 'Management Fee Expense'),
        tx(7, 2, '1850.00', '2026-11-02', 'Rent', 502, 13),
        { transaction: { transactionID: 8, transactionTypeID: 2, amount: '999.00', datePosted: '2026-11-02', isVoided: 1 }, portfolio: { portfolioID: 501 } },
      ];
    }
    // 2207 Mesquite Trail has no listing picture, only a photo on the unit's Files tab.
    // The repair's bill (object type 5): its invoice, and a stray screening file that must never go out.
    if (path === 'files/attachments/5/300') return [
      { file: { fileID: 980, name: 'Lone Star Appliance INV-4411.pdf', objectID: 300, objectTypeID: 5, dateTimeCreated: '2026-10-12 09:00:00' } },
      { file: { fileID: 981, name: 'Screening report.pdf', objectID: 300, objectTypeID: 5 } },
    ];
    // The closed lease's files: the walk report, the deposit letter, and the application (never shown to owners).
    if (path === 'files/attachments/4/2') return [
      { file: { fileID: 960, name: 'Move Out Inspection - Sam Doe.pdf', objectID: 2, objectTypeID: 4, dateTimeCreated: '2026-11-01 09:00:00' } },
      { file: { fileID: 961, name: 'Deposit Disposition Sam Doe.pdf', objectID: 2, objectTypeID: 4, dateTimeCreated: '2026-11-12 09:00:00' } },
      { file: { fileID: 962, name: 'Rental Application - Sam Doe.pdf', objectID: 2, objectTypeID: 4, dateTimeCreated: '2026-10-30 09:00:00' } },
      { file: { fileID: 963, name: 'Old addendum.pdf', objectID: 2, objectTypeID: 4, dateTimeCreated: '2024-07-20 09:00:00' } },
    ];
    if (path === 'files/attachments/7/121') return [{ file: { fileID: 950, name: 'Front of house.JPG', objectID: 121, objectTypeID: 7 } }, { file: { fileID: 951, name: 'Lease.pdf', objectID: 121, objectTypeID: 7 } }];
    return [];
  },
  async pages(path, params = {}) {
    calls.push(path);
    const key = path === 'leases/export' ? `${path}#${params['primaryLeaseStatusIDs[]']}` : path;
    return (FIX[key] ?? []) as Record<string, unknown>[];
  },
  async download(path) {
    calls.push(path);
    if (path === 'files/950/download') return { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]).buffer as ArrayBuffer, type: 'application/octet-stream' };
    return { bytes: new TextEncoder().encode('%PDF-1.7').buffer as ArrayBuffer, type: 'application/pdf' };
  },
};

describe('portal pure parts', () => {
  it('makes 6-digit codes and binds their hash to the email', () => {
    for (let i = 0; i < 50; i++) expect(sixDigitCode()).toMatch(/^\d{6}$/);
    expect(codeHash('a@x.com', '123456')).not.toBe(codeHash('b@x.com', '123456'));
    expect(codeHash('a@x.com', '123456')).toBe(codeHash('a@x.com', '123456'));
  });

  it('shortens portfolio names for the hero', () => {
    expect(shortName('Morgan Family Trust')).toBe('Morgan');
    expect(shortName('13 Kegs LLC')).toBe('13 Kegs');
    expect(shortName('5619 A Protected Series Of Southern Five Propertie')).toBe('Southern Five');
    expect(shortName('Ramirez Holdings LLC')).toBe('Ramirez');
  });

  it('sums a year of transactions the way the deposit dashboard does', () => {
    const rows = [
      { transaction: { transactionTypeID: 2, amount: '2150.00', datePosted: '2026-10-03', description: 'Rent' }, portfolio: { portfolioID: 501 }, property: { propertyID: 11, address: '412 Larkspur Bend' } },
      { transaction: { transactionTypeID: 8, amount: '215.00', datePosted: '2026-10-04', description: 'Management Fee Expense' }, portfolio: { portfolioID: 501 } },
      { transaction: { transactionTypeID: 8, amount: '185.00', datePosted: '2026-10-12', description: 'Disposal' }, portfolio: { portfolioID: 501 }, property: { propertyID: 11, address: '412 Larkspur Bend' } },
      { transaction: { transactionTypeID: 16, amount: '1750.00', datePosted: '2026-10-20', description: 'Owner payment' }, portfolio: { portfolioID: 501 } },
      { transaction: { transactionTypeID: 2, amount: '5.00', datePosted: '2025-01-01' }, portfolio: { portfolioID: 501 } },
      { transaction: { transactionTypeID: 3, amount: '2150.00', datePosted: '2026-10-01' }, portfolio: { portfolioID: 501 } },
    ].map(parseTx).filter((t) => t !== null);
    expect(rows).toHaveLength(5); // type 3 (a charge) moves no money
    const sum = summarize(rows, Date.parse('2026-11-15T12:00:00Z'));
    expect(sum.months).toHaveLength(12);
    expect(sum.months.at(-1)!.month).toBe('2026-11');
    expect(sum.months.at(-2)).toMatchObject({ month: '2026-10', rentCents: 215000, feesCents: 21500, billsCents: 18500, paidCents: 175000 });
    expect(sum.totals.rentCents).toBe(215000); // the 2025 payment is older than 12 months
    expect(sum.bills).toEqual([{ date: '2026-10-12', home: '412 Larkspur Bend', homeId: '11', description: 'Disposal', amountCents: 18500, billId: null }]);
    expect(sum.lastPaid).toBe('2026-10-20');
  });

  it("never calls Westrom's fees, or fees the tenant paid, a repair", () => {
    const tx = (description: string | null, typeId = 8) => ({ date: '2026-12-10', typeId, amountCents: 100, description, homeId: null, home: null });
    const said = (d: string | null, typeId?: number) => { const e = summarize([tx(d, typeId)], Date.parse('2026-12-22T12:00:00Z')).explained.at(-1)!.entries[0]; return [e.kind, e.label]; };
    // As Rentvine words them (read on 2026-12-22).
    expect(said('Management Fee Expense for 12/2026')).toEqual(['fee', "Westrom's management fee"]);
    expect(said('Lease Fee')).toEqual(['fee', "Westrom's fee for the new lease"]);
    expect(said('Lease Renewal Fee')).toEqual(['fee', "Westrom's lease renewal fee"]);
    expect(said('Lease Renewal 12/31/26')).toEqual(['fee', "Westrom's lease renewal fee"]);
    expect(said('Late Fees for 12/2026')).toEqual(['passed', 'Late Fees']);
    expect(said('Resident Benefit Fees for 12/2026')).toEqual(['passed', 'Resident Benefit Fees']);
    expect(said('Renewal Admin Fee for 11/2026')).toEqual(['passed', 'Renewal Admin Fee']);
    expect(said('Tenant Lease Change Fee for 11/2026')).toEqual(['passed', 'Tenant Lease Change Fee']);
    expect(said('NTV for 12/2026')).toEqual(['passed', 'Notice fee']);
    expect(said('Late Fees for 12/2026', 18)[0]).toBe('passed'); // given back: the same kind, the other way
    // The owner's own bills, whatever they start or end with.
    for (const d of ['HOA dues for 12/2026', 'Lawn care for 12/2026', 'Renewal of city rental permit', 'Renewal inspection, rekey locks', 'Lease fee - ABC Realty commission']) expect(said(d)).toEqual(['bill', d]);
    expect(said('Deep cleaning')).toEqual(['bill', 'Deep cleaning']);
    expect(said('Uploaded Invoice')).toEqual(['bill', 'Invoice paid']);
    expect(said(null)).toEqual(['bill', 'Invoice paid']);
    expect(summarize([tx('Late Fees for 12/2026'), tx('Lease Fee')], Date.parse('2026-12-22T12:00:00Z')).bills).toEqual([]);
    expect(summarize([tx('Disposal', 18)], Date.parse('2026-12-22T12:00:00Z')).bills).toMatchObject([{ description: 'Disposal', refund: true }]);
  });

  it('keeps only what an owner needs from a meld', () => {
    expect(slimMeld({ id: 1, reference_id: 'M-12', brief_description: 'AC not cooling', status: 'COMPLETE', priority: 'HIGH', created: '2026-07-01T10:00:00Z', marked_complete: '2026-07-03T09:00:00Z', tenant_name: 'Jordan Price', description: 'Call Jordan at 817-555-0100' }))
      .toEqual({ id: '1', ref: 'M-12', title: 'AC not cooling', status: 'COMPLETE', priority: 'HIGH', opened: '2026-07-01', closed: '2026-07-03', open: false, vendor: null, visit: null });
    // The vendor who accepted, and the next visit as a Texas day (02:00 UTC is the evening before).
    const asked = (name: string, x: object) => ({ vendor: { name, phone: '817' }, ...x });
    const visit = (dtstart: string) => ({ availability_segment: { event: { dtstart } } });
    const open = { brief_description: 'Leak', status: 'PENDING_COMPLETION', created: '2026-12-01T10:00:00Z', vendorappointment: [visit('2026-12-10T15:00:00Z'), visit('2026-12-24T02:00:00Z'), visit('2026-12-29T15:00:00Z')],
      vendor_assignment_requests: [asked('Said No Plumbing', { rejected: '2026-12-02' }), asked('Yes Plumbing', { accepted: '2026-12-03' })] };
    const now = Date.parse('2026-12-22T18:00:00Z');
    expect(slimMeld(open, now)).toMatchObject({ open: true, vendor: 'Yes Plumbing', visit: '2026-12-23' });
    expect(slimMeld({ ...open, vendorappointment: [visit('2026-12-24')] }, now)?.visit).toBe('2026-12-24'); // a day without an hour stays that day
    expect(JSON.stringify(slimMeld(open, now))).not.toMatch(/Said No|817/);
    expect(slimMeld({ ...open, vendor_assignment_requests: [asked('A', { accepted: 'x' }), asked('B', { accepted: 'x' })], vendorappointment: null }, now)).toMatchObject({ vendor: null, visit: null });
    expect(slimMeld({ brief_description: 'x', status: 'TENANT_CANCELED' })).toBeNull();
  });

  it("labels a turnover's files by kind and keeps screening files from owners", () => {
    expect(turnFileLabel('Move Out Inspection - Sam Doe.pdf')).toEqual({ label: 'Move-out walk report', kind: 'walk' });
    expect(turnFileLabel('zInspector move-out report.pdf')?.kind).toBe('walk');
    expect(turnFileLabel('Security Deposit Disposition.pdf')?.kind).toBe('deposit');
    expect(turnFileLabel('Notice to Vacate.pdf')?.kind).toBe('notice');
    expect(turnFileLabel('Lone Star Painting invoice 4411.pdf')?.kind).toBe('invoice');
    expect(turnFileLabel('Kitchen before.JPG')?.kind).toBe('photo');
    expect(turnFileLabel('Move-Out Checklist.pdf')?.kind).toBe('walk');
    for (const n of ['Rental Application - Sam.pdf', 'Screening report.pdf', 'Driver License.jpg', 'Pay stubs.pdf', 'Bank statement.pdf']) expect(turnFileLabel(n)).toBeNull();
  });

  it('hides any file whose name does not say what it is, or says it is private', () => {
    // An owner once could have downloaded the first of these as a "Photo".
    for (const n of ['SS card.jpg', 'SSN.png', 'ID.jpg', 'Sam_ID_front.jpg', 'DL photo.png', 'IMG_2231.JPG', 'scan0012.pdf', 'Document (3).pdf', 'W-2 2025.pdf', 'w2.jpg', 'Voided check.jpg',
      'Income photo.png', 'Employment letter.pdf', 'Visa.jpg', 'Birth certificate.pdf', 'Rental reference.pdf', 'EmploymentVerification.pdf', 'Paystub_photo.jpg', 'Deposit cashiers check.jpg']) expect([n, turnFileLabel(n)]).toEqual([n, null]);
    // On a bill a plain PDF is its invoice; pictures still have to say what they show.
    expect(billFileLabel('Lone Star Appliance INV-4411.pdf')).toEqual({ label: 'Invoice', kind: 'invoice' });
    expect(billFileLabel('water heater after.jpg')?.kind).toBe('photo');
    for (const n of ['IMG_1.jpg', 'W-9 Lone Star.pdf', 'Screening report.pdf', 'SS card.jpg']) expect([n, billFileLabel(n)]).toEqual([n, null]);
    // The owner's own Files: known papers only.
    expect(portfolioFileKind('PMA - Morgan.pdf')).toBe('agreement');
    expect(portfolioFileKind('1099 2025.pdf')).toBe('tax');
    for (const n of ['W-9 Andrew.pdf', 'Driver License Andrew.jpg', 'notes about owner.docx', 'Voided check.pdf']) expect([n, portfolioFileKind(n)]).toEqual([n, null]);
  });

  it('knows a picture by its first bytes', () => {
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageType(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
  });

  it('keeps only files of the record asked for', () => {
    expect(parseFile({ file: { fileID: 1, name: 'a.pdf', objectID: 5, objectTypeID: 11 } }, '5', '11')).not.toBeNull();
    expect(parseFile({ file: { fileID: 2, name: 'b.pdf', objectID: 6, objectTypeID: 11 } }, '5', '11')).toBeNull();
  });

  it('builds a portfolio and redacts it per role', async () => {
    const lists = await loadLists(fakeRentvine);
    expect(catalog(lists).map((c) => [c.id, c.photos])).toEqual([['502', 0], ['501', 1]]);
    const data = await buildPortfolio(fakeRentvine, lists, '501', async () => ({ low: 2080, high: 2260 }));
    expect(data.homes).toHaveLength(2);
    expect(data.homes[0].photoUrl).toBe('https://cdn.rentvine.com/photos/412.jpg');
    expect(data.homes[1]).toMatchObject({ photoUrl: null, photoFile: { kind: 'file', id: '950' } });
    expect(data.v).toBe(SNAPSHOT_VERSION);
    // The turnover, as facts: the last tenancy, the listing, and the files since a little before the notice.
    expect(data.homes[1].units[0].lease).toBeNull();
    expect(data.homes[1].units[0].turn).toMatchObject({
      previous: { start: '2024-08-01', moveOut: '2026-10-31', leaseId: '2' },
      next: null, listing: { advertised: '2026-11-03', available: '2026-11-20', active: true },
    });
    expect(data.homes[1].turnFiles?.map((f) => f.id).sort()).toEqual(['960', '961', '962']);
    expect(data.homes[0].turnFiles).toBeUndefined(); // a rented home reads no turnover files
    expect(calls).not.toContain('get properties/listings/search'); // one list call, no search per home
    expect(data.contacts[0].email).toBe('andrew@example.com');
    const now = Date.parse('2026-11-15T12:00:00Z');

    const owner = viewFor(data, 'owner', now);
    expect(owner.homes[0].units[0].lease?.tenants).toEqual(['Jordan P.']);
    expect(owner.homes[1].units[0].status).toBe('vacant');
    expect(owner.contacts).toBeUndefined();
    expect(owner.ledger[0]).toMatchObject({ month: '2026-10', paidCents: 362250 });
    expect(owner.keyDates.at(-1)).toMatchObject({ date: '2027-05-17', kind: 'tax' }); // May 15, 2027 is a Saturday
    // The last day counts until midnight in Texas (04:00 UTC is still the evening before there).
    expect(viewFor(data, 'owner', Date.parse('2027-05-18T04:00:00Z')).keyDates.at(-1)!.date).toBe('2027-05-17');
    expect(viewFor(data, 'owner', Date.parse('2027-05-18T06:00:00Z')).keyDates.at(-1)!.date).toBe('2028-05-15');
    // The owner sees the turnover's dates and its files by kind: never a tenant's name, never the application.
    expect(owner.homes[1].units[0].turn).toMatchObject({ previous: { moveOut: '2026-10-31' }, listing: { advertised: '2026-11-03' } });
    expect(owner.homes[1].files?.map((f) => f.label).sort()).toEqual(['Deposit letter', 'Move-out walk report']);
    expect(owner.homes[1].files?.[0].href).toMatch(/^\/api\/portal\/portfolios\/501\/files\/96[01]$/);
    expect(JSON.stringify(owner.homes[1])).not.toMatch(/Sam|Doe|leaseId/);

    const accountant = viewFor(data, 'accountant', now);
    expect(accountant.homes).toEqual([]);
    expect(accountant.statements).toHaveLength(1);
    // The days it covers: the page's own statement compares itself with exactly the same month only.
    expect(accountant.statements[0]).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    expect(JSON.stringify(accountant)).not.toContain('Jordan');
    expect(JSON.stringify(accountant)).not.toContain('Sam');

    // A lead: the house and the market. No papers, no repair requests, no activity.
    const withMeld = { ...data, homes: data.homes.map((h) => ({ ...h, melds: [{ ref: 'M-1', title: 'AC not cooling', status: 'COMPLETE', priority: null, opened: '2026-11-01', closed: '2026-11-03', open: false }] })) };
    const lead = viewFor(withMeld, 'prospect', now);
    expect(lead.homes).toHaveLength(2);
    expect(lead.documents).toEqual([]);
    expect(lead.homes[1].files).toBeUndefined();
    expect(lead.care).toBeUndefined();
    expect(lead.feed).toEqual([]);
    expect(viewFor(withMeld, 'owner', now).care?.melds).toHaveLength(2);

    const staff = viewFor(data, 'staff', now);
    expect(staff.homes[0].units[0].lease?.tenants).toEqual(['Jordan Alexander Price']);
    expect(staff.contacts?.[0].email).toBe('andrew@example.com');
  });
});

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'https://wgcassetguide.com';

describe.skipIf(!url)('portal over HTTP', () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  const imageFetches: string[] = [];
  const sent: { email: string; name: string | null; code: string }[] = [];
  const mails: QuestionMail[] = [];
  let mailDown = false;
  let clock = Date.parse('2026-11-15T12:00:00Z');

  beforeAll(async () => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
    await sql.unsafe('DROP TABLE IF EXISTS portal_lead_report, portal_repair_photo, portal_visitor_comment, portal_bid, portal_team, portal_question, portal_ledger, portal_streetview, portal_photo, portal_audit, portal_snapshot, portal_cache, portal_code, portal_invite, portal_session, portal_member, portal_user CASCADE');
    await migrate(sql);
    await sql`TRUNCATE pw_record`; // another test file's Propertyware homes
    app = createApp({
      allowedOrigins: [ORIGIN],
      store: new MemoryStore(),
      portal: {
        sql,
        warm: false,
        now: () => clock,
        rentvine: async () => fakeRentvine,
        streetView: async (address) => { if (streetOff) return 'off'; streetAsks.push(address); return address.startsWith('2207 Mesquite') && !streetNone ? { bytes: STREET_JPEG, type: 'image/jpeg' } : null; },
        estimate: async () => ({ low: 2080, high: 2260 }),
        sendCode: async (to, code) => { sent.push({ ...to, code }); },
        sendQuestion: async (mail) => { if (mailDown) throw new Error('down'); mails.push(mail); },
        fetchImpl: (async (u: string) => {
          imageFetches.push(String(u));
          return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
        }) as unknown as typeof fetch,
      },
    });
  });
  afterAll(async () => { await sql?.end({ timeout: 5 }); });

  const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
  const post = (path: string, body: unknown, cookie = '', origin: string | null = ORIGIN) => app.request(`/api/portal${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}) },
  });
  const get = (path: string, cookie = '') => app.request(`/api/portal${path}`, { headers: cookie ? { cookie } : {} });
  async function ready(path: string, cookie: string) {
    for (let i = 0; i < 60; i++) {
      const body = await (await get(path, cookie)).json() as { state: string };
      if (body.state === 'ready') return body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error('never ready');
  }
  async function signIn(email: string) {
    const before = sent.length;
    expect((await post('/login/start', { email })).status).toBe(200);
    const mail = sent.slice(before).find((m) => m.email === email.toLowerCase());
    if (!mail) throw new Error(`no code sent to ${email}`);
    const res = await post('/login/verify', { email, code: mail.code });
    expect(res.status).toBe(200);
    return cookieOf(res);
  }

  let staff = '', owner = '', accountant = '';

  it('signs staff in by their westromgroup.com email, with a code that works once', async () => {
    expect((await post('/login/start', { email: 'yousseff@westromgroup.com' }, '', null)).status).toBe(403); // no Origin
    const start = await post('/login/start', { email: 'Yousseff@westromgroup.com' });
    expect(await start.json()).toMatchObject({ ok: true });
    const code = sent.at(-1)!.code;
    expect(code).toMatch(/^\d{6}$/);
    expect((await post('/login/verify', { email: 'yousseff@westromgroup.com', code: code === '000000' ? '111111' : '000000' })).status).toBe(401);
    const ok = await post('/login/verify', { email: 'yousseff@westromgroup.com', code });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(ok.headers.get('set-cookie')).toMatch(/Path=\/api\/portal/);
    staff = cookieOf(ok);
    expect((await post('/login/verify', { email: 'yousseff@westromgroup.com', code })).status).toBe(401); // used
    expect(await (await get('/me', staff)).json()).toMatchObject({ user: { email: 'yousseff@westromgroup.com', staff: true, name: 'Yousseff' } });
  });

  it('gives a stranger the same answer and sends nothing', async () => {
    const before = sent.length;
    const res = await post('/login/start', { email: 'stranger@example.com' });
    const ownerish = await post('/login/start', { email: 'yousseff@westromgroup.com' });
    expect(await res.json()).toEqual(await ownerish.json());
    expect(sent.slice(before).map((m) => m.email)).toEqual(['yousseff@westromgroup.com']);
    expect((await post('/login/verify', { email: 'stranger@example.com', code: '123456' })).status).toBe(401);
  });

  it('expires codes and stops after five wrong tries', async () => {
    await post('/login/start', { email: 'tina@westromgroup.com' });
    const code = sent.at(-1)!.code;
    clock += 11 * 60_000;
    expect((await post('/login/verify', { email: 'tina@westromgroup.com', code })).status).toBe(401);
    clock -= 11 * 60_000;
    await post('/login/start', { email: 'tina@westromgroup.com' });
    const fresh = sent.at(-1)!.code;
    const bad = fresh === '999999' ? '888888' : '999999';
    for (let i = 0; i < 5; i++) expect((await post('/login/verify', { email: 'tina@westromgroup.com', code: bad })).status).toBe(401);
    expect((await post('/login/verify', { email: 'tina@westromgroup.com', code: fresh })).status).toBe(401);
  });

  it('lets staff browse every portfolio and read one', async () => {
    let cat: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let i = 0; i < 60 && !(cat?.portfolios?.length); i++) { cat = await (await get('/catalog', staff)).json(); await new Promise((r) => setTimeout(r, 40)); }
    expect(cat.portfolios.map((p: { name: string }) => p.name)).toEqual(['13 Kegs LLC', 'Morgan Family Trust']);
    const body = await ready('/portfolios/501', staff);
    expect(body.role).toBe('staff');
    expect(body.portfolio.contacts[0].email).toBe('andrew@example.com');
    expect(body.portfolio.homes[0].photo).toBe('/api/portal/portfolios/501/photo/11');
    const asOwner = await ready('/portfolios/501?as=owner', staff);
    expect(asOwner).toMatchObject({ role: 'owner', preview: 'owner' });
    expect(asOwner.portfolio.homes[0].units[0].lease.tenants).toEqual(['Jordan P.']);
    expect(asOwner.portfolio.contacts).toBeUndefined();
    expect((await get('/portfolios/setup', staff)).status).toBe(404);
  });

  it('shows the year from Rentvine transactions: months, totals, repairs and recent activity', async () => {
    let view: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let i = 0; i < 60 && !view?.portfolio?.year; i++) { view = await ready('/portfolios/501?as=owner', staff); await new Promise((r) => setTimeout(r, 40)); }
    const p = view.portfolio;
    expect(p.ledger).toHaveLength(12);
    expect(p.ledger.find((m: { month: string }) => m.month === '2026-10')).toMatchObject({ rentCents: 215000, feesCents: 21500, repairsCents: 18500, paidCents: 175000 });
    expect(p.ledger.find((m: { month: string }) => m.month === '2026-11')).toMatchObject({ rentCents: 215000, feesCents: 21500, repairsCents: 0 }); // the fee posted as a bill
    expect(p.year).toMatchObject({ rentCents: 430000, feesCents: 43000, billsCents: 18500, paidCents: 175000, lastPaid: '2026-10-20' });
    expect(p.care.repairs).toEqual([{ date: '2026-10-12', home: '412 Larkspur Bend', description: 'Garbage disposal replaced', amountCents: 18500, href: '/api/portal/portfolios/501/bills/300/pdf' }]);
    expect(p.care.meldsSetUp).toBe(false);
    expect(p.feed[0]).toMatchObject({ kind: 'payment', title: '$1,750 paid to you', date: '2026-10-20' });
    expect(JSON.stringify(p)).not.toContain('185000'); // another owner's rent (13 Kegs, $1,850) never shows
    // The repair line points to its bill, whose PDF and invoice are the proof.
    const repair = p.explained.flatMap((m: { entries: { billId?: string; label: string }[] }) => m.entries).find((e: { label: string }) => e.label === 'Garbage disposal replaced');
    expect(repair.billId).toBe('300');
    const bill = await (await get('/portfolios/501/bills/300', staff)).json();
    expect(bill).toEqual({
      pdf: '/api/portal/portfolios/501/bills/300/pdf',
      files: [{ label: 'Invoice', kind: 'invoice', date: '2026-10-12', href: '/api/portal/portfolios/501/bills/300/files/980' }],
    });
    const pdf = await get('/portfolios/501/bills/300/pdf', staff);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(calls).toContain('accounting/bills/300/print');
    const inv = await get('/portfolios/501/bills/300/files/980', staff);
    expect(inv.headers.get('content-disposition')).toBe('attachment; filename="Invoice 2026-10-12.pdf"');
    expect((await get('/portfolios/501/bills/300/files/981', staff)).status).toBe(404); // the screening file
    expect((await get('/portfolios/501/bills/700', staff)).status).toBe(404); // another portfolio's bill
    expect((await get('/portfolios/501/bills/abc', staff)).status).toBe(404);
  });

  it("puts the months before the switch in from Propertyware, for this owner's homes only, and says they are partial", async () => {
    const put = (kind: string, id: string, body: Record<string, unknown>) => sql`INSERT INTO pw_record (kind, id, body, sha256) VALUES (${kind}, ${id}, ${sql.json(body as never)}, 'x')`;
    await put('building', '900', { idNumber: 1, portfolioID: 7, address: { address: '412 Larkspur Bend', city: 'Haslet', postalCode: '76052' } });
    await put('building', '901', { idNumber: 2, portfolioID: 8, address: { address: '412 Larkspur Bend', city: 'Keller', postalCode: '76248' } });
    await put('lease', '910', { buildingID: 900 });
    await put('lease', '911', { buildingID: 901 });
    await put('lease_payment', '920', { leaseID: 910, date: '2026-09-02', amount: -2100, status: 'Active' });
    await put('lease_payment', '921', { leaseID: 911, date: '2026-09-02', amount: -7777, status: 'Active' });
    const p = (await ready('/portfolios/501?as=owner', staff)).portfolio;
    const month = (m: string) => p.explained.find((e: { month: string }) => e.month === m);
    expect(month('2026-09')).toMatchObject({ partial: true, entries: [{ kind: 'rent', amountCents: 210000, source: 'Propertyware', home: '412 Larkspur Bend' }] });
    expect(month('2026-10').entries.map((e: { source: string }) => e.source)).toContain('Rentvine'); // October is both
    expect(month('2026-11').partial).toBeUndefined();
    expect(p.ledger.find((m: { month: string }) => m.month === '2026-09').rentCents).toBe(210000);
    expect(p.year.rentCents).toBe(640000);
    await sql`TRUNCATE pw_record`;
  });

  it('signs an owner in with the email Rentvine has, and shows only their portfolio', async () => {
    owner = await signIn('Andrew@Example.com');
    expect(sent.at(-1)!.name).toBe('Andrew Morgan');
    expect(await (await get('/me', owner)).json()).toMatchObject({ user: { name: 'Andrew Morgan', staff: false }, portfolios: [{ id: '501', role: 'owner' }] });
    const mine = await ready('/portfolios/501', owner);
    expect(mine.portfolio.homes[0].units[0].lease.tenants).toEqual(['Jordan P.']);
    expect(mine.portfolio.contacts).toBeUndefined();
    expect((await get('/portfolios/502', owner)).status).toBe(403);
    expect((await ready('/portfolios/501?as=accountant', owner)).role).toBe('owner'); // only staff can preview
    expect((await get('/catalog', owner)).status).toBe(403);
    expect((await post('/portfolios/501/refresh', {}, owner)).status).toBe(403);
    const people = await (await get('/portfolios/501/members', owner)).json() as { owners: { email: string | null }[] };
    expect(people.owners[0].email).toBeNull(); // owners' emails are for staff only
  });

  it('sends an owner to the person who answers, with their home, and keeps it if the email is down', async () => {
    const list = await (await get('/portfolios/501/team', owner)).json() as { team: Record<string, string>[]; sent: unknown[]; canSend: boolean };
    expect(list.team.map((m) => m.topic)).toEqual(['repairs', 'money', 'leasing', 'tenant', 'else', 'jon']);
    expect(list.team.every((m) => m.name && m.phone && m.email.endsWith('@westromgroup.com') && !('cc' in m))).toBe(true);
    expect(list).toMatchObject({ sent: [], canSend: true });

    const home = (await ready('/portfolios/501', owner)).portfolio.homes[0];
    const ok = await post('/portfolios/501/ask', { topic: 'repairs', home: home.id, text: '  Is the AC fixed?  ' }, owner);
    expect(await ok.json()).toEqual({ ok: true, state: 'sent', to: 'Nathan', test: false });
    expect(mails.at(-1)).toMatchObject({ to: { email: 'nathan@westromgroup.com' }, cc: 'al@westromgroup.com', from: { email: 'andrew@example.com' }, home: `${home.address}, ${home.city}`, text: 'Is the AC fixed?', portfolioId: '501', test: false });

    mailDown = true;
    expect(await (await post('/portfolios/501/ask', { topic: 'jon', text: 'Please call me.' }, owner)).json()).toMatchObject({ ok: true, state: 'pending', to: 'Jon' });
    mailDown = false;
    const mine = await (await get('/portfolios/501/team', owner)).json() as { sent: { text: string; to: string; state: string }[] };
    expect(mine.sent.map((x) => [x.text, x.to, x.state])).toEqual([['Please call me.', 'Jon', 'sending'], ['Is the AC fixed?', 'Nathan', 'sent']]);
    // Given up on, or closed by a person without it being sent: the owner is told to call.
    for (const [status, state] of [['dead', 'call'], ['closed', 'call'], ['pending', 'sending']]) {
      await sql`UPDATE portal_question SET status = ${status} WHERE mail->>'text' = 'Please call me.'`;
      expect((await (await get('/portfolios/501/team', owner)).json() as typeof mine).sent[0].state).toBe(state);
    }
  });

  it('refuses a stranger, another portfolio, a home that is not theirs, and an empty question', async () => {
    const n = mails.length;
    expect((await post('/portfolios/501/ask', { topic: 'repairs', text: 'Hello' })).status).toBe(401);
    expect((await get('/portfolios/501/team')).status).toBe(401);
    expect((await post('/portfolios/502/ask', { topic: 'repairs', text: 'Hello' }, owner)).status).toBe(403);
    expect((await get('/portfolios/502/team', owner)).status).toBe(403);
    expect((await post('/portfolios/501/ask', { topic: 'repairs', home: '999', text: 'Hello' }, owner)).status).toBe(400);
    expect((await post('/portfolios/501/ask', { topic: 'nobody', text: 'Hello' }, owner)).status).toBe(400);
    expect((await post('/portfolios/501/ask', { topic: 'money', text: ' ' }, owner)).status).toBe(400);
    expect(mails).toHaveLength(n);
  });

  it('a staff member trying it writes to themselves; staff change who answers, with Westrom emails only', async () => {
    expect(await (await post('/portfolios/501/ask', { topic: 'jon', text: 'Trying it' }, staff)).json()).toMatchObject({ test: true, to: 'Yousseff' });
    expect(mails.at(-1)).toMatchObject({ to: { email: 'yousseff@westromgroup.com' }, cc: null, test: true });
    const change = { topic: 'money', name: 'Alina', title: 'Accounting', email: 'alina@westromgroup.com', phone: '(817) 445-1108' };
    expect((await post('/team', change, owner)).status).toBe(403);
    expect((await post('/team', { ...change, email: 'alina@example.com' }, staff)).status).toBe(400);
    expect((await post('/team', { ...change, cc: 'x@example.com' }, staff)).status).toBe(400);
    expect((await post('/team', change, staff)).status).toBe(200);
    await post('/portfolios/501/ask', { topic: 'money', text: 'When am I paid?' }, owner);
    expect(mails.at(-1)!.to.email).toBe('alina@westromgroup.com');
    expect((await post('/team', { ...change, email: '' }, staff)).status).toBe(400);
    expect((await post('/team', { ...change, email: 'a,b@westromgroup.com' }, staff)).status).toBe(400);
  });

  it('shows the photo of whoever answers now, and staff give a topic back in one press', async () => {
    type Team = { team: { topic: string; name: string; photo: string | null; cc?: string | null; ccPhoto?: string | null; usual?: string | null }[]; stuck: unknown[] };
    const money = async (path: string, who: string) => (await (await get(path, who)).json() as Team).team.find((m) => m.topic === 'money')!;
    // Alina covers: no photo of them, and never the photo of the person they cover for.
    expect(await money('/portfolios/501/team', owner)).toMatchObject({ name: 'Alina', photo: null });
    expect(await money('/portfolios/501/team', owner)).not.toHaveProperty('ccPhoto');
    expect(await money('/team', staff)).toMatchObject({ name: 'Alina', usual: 'Raeann' });
    await post('/team', { topic: 'money', name: 'Heather', title: 'Assistant Property Manager', email: 'heather@westromgroup.com', phone: '(817) 445-1108' }, staff);
    expect((await money('/portfolios/501/team', owner)).photo).toBe('/team/heather.webp');
    expect((await post('/team', { topic: 'money', usual: true }, owner)).status).toBe(403);
    expect((await post('/team', { topic: 'money', usual: true }, staff)).status).toBe(200);
    expect(await money('/team', staff)).toMatchObject({ name: 'Raeann', photo: '/team/raeann.webp', usual: null });
    const repairs = (await (await get('/portfolios/501/team', staff)).json() as Team).team[0];
    expect(repairs).toMatchObject({ photo: '/team/nathan.webp', cc: 'al@westromgroup.com', ccPhoto: '/team/al.webp' });
    expect((await (await get('/team', staff)).json() as Team).team.every((m) => m.photo)).toBe(true);
  });

  it('shows staff, and only staff, the questions nobody got, until someone has called', async () => {
    await sql`UPDATE portal_question SET status = 'dead' WHERE mail->>'text' = 'Please call me.'`;
    expect((await get('/team')).status).toBe(401);
    expect((await get('/team', owner)).status).toBe(403);
    const { stuck } = await (await get('/team', staff)).json() as { stuck: { id: string; text: string; email: string }[] };
    expect(stuck).toMatchObject([{ text: 'Please call me.', email: 'andrew@example.com', to: 'Jon', who: 'owner' }]);
    expect((await post('/team/called', { id: stuck[0].id }, owner)).status).toBe(403);
    expect((await post('/team/called', { id: 'x' }, staff)).status).toBe(404);
    expect((await post('/team/called', { id: stuck[0].id }, staff)).status).toBe(200);
    expect((await (await get('/team', staff)).json() as { stuck: unknown[] }).stuck).toEqual([]);
  });

  it('serves the photo from cdn.rentvine.com only, to people on the portfolio', async () => {
    const res = await get('/portfolios/501/photo/11', owner);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(imageFetches).toEqual(['https://cdn.rentvine.com/photos/412.jpg']);
    // No listing picture: the street picture comes before a Files-tab photo. Google's
    // terms do not let us keep a copy: nothing is stored, here or in the browser.
    const street = await get('/portfolios/501/photo/12', owner);
    expect(street.status).toBe(200);
    expect(street.headers.get('cache-control')).toBe('private, no-store');
    expect(new Uint8Array(await street.arrayBuffer())).toEqual(STREET_JPEG);
    await get('/portfolios/501/photo/12', owner);
    expect(streetAsks).toEqual(Array(2).fill('2207 Mesquite Trail, Fort Worth, TX 76179'));
    expect((await sql`SELECT 1 FROM portal_streetview`).length).toBe(0);
    // Google has no street picture: only that is remembered. The Files-tab photo, downloaded once.
    streetNone = true;
    const fromFiles = await get('/portfolios/501/photo/12', owner);
    expect(fromFiles.status).toBe(200);
    expect(fromFiles.headers.get('content-type')).toBe('image/jpeg');
    await get('/portfolios/501/photo/12', owner);
    expect(calls.filter((p) => p === 'files/950/download')).toHaveLength(1); // kept in memory
    expect(streetAsks).toHaveLength(3); // the miss is remembered
    streetNone = false;
    expect((await get('/portfolios/501/photo/99', owner)).status).toBe(404);
    expect((await get('/portfolios/501/photo/11')).status).toBe(401);
  });

  it('remembers nothing while no Google key is set', async () => {
    streetOff = true;
    await sql`DELETE FROM portal_streetview`;
    expect((await get('/portfolios/501/photo/12', owner)).status).toBe(200); // the Files photo meanwhile
    expect((await sql`SELECT 1 FROM portal_streetview`).length).toBe(0);
    streetOff = false;
  });

  it('lets staff add the real picture of a home, shown before Rentvine\'s, and nobody else', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
    const send = (path: string, body: BodyInit, cookie: string, origin: string | null = ORIGIN) => app.request(`/api/portal${path}`, {
      method: 'POST', body, headers: { 'content-type': 'image/jpeg', ...(origin ? { origin } : {}), cookie },
    });
    expect((await send('/portfolios/501/photo/11', jpeg, owner)).status).toBe(403);
    expect((await send('/portfolios/501/photo/11', jpeg, staff, null)).status).toBe(403);
    expect((await send('/portfolios/501/photo/11', new TextEncoder().encode('%PDF-1.7'), staff)).status).toBe(400);
    expect((await send('/portfolios/501/photo/13', jpeg, staff)).status).toBe(404); // another portfolio's home
    expect((await send('/portfolios/501/photo/11', new Uint8Array(9 * 1024 * 1024), staff)).status).toBe(413);
    expect((await send('/portfolios/501/photo/11', jpeg, staff)).status).toBe(200);
    const pic = await get('/portfolios/501/photo/11', owner);
    expect(pic.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(jpeg);
    const view = await ready('/portfolios/501', owner);
    expect(view.portfolio.homes[0].photo).toMatch(/^\/api\/portal\/portfolios\/501\/photo\/11\?v=\d+$/);
    expect((await post('/portfolios/501/photo/11/remove', {}, owner)).status).toBe(403);
    expect((await post('/portfolios/501/photo/11/remove', {}, staff)).status).toBe(200);
    expect((await ready('/portfolios/501', owner)).portfolio.homes[0].photo).toBe('/api/portal/portfolios/501/photo/11');
  });

  it('reads a portfolio again when its last read died with a restart', async () => {
    const minutesAgo = (n: number) => sql`UPDATE portal_snapshot SET state = 'building', data = NULL, started_at = ${new Date(clock - n * 60_000)} WHERE portfolio_id = '501'`;
    const reads = () => calls.filter((p) => p === 'portfolios/501/statements' || p === 'get portfolios/501/statements').length;
    await minutesAgo(1); // someone may still be reading it: wait
    const before = reads();
    expect(await (await get('/portfolios/501', owner)).json()).toMatchObject({ state: 'building' });
    await new Promise((r) => setTimeout(r, 120));
    expect(reads()).toBe(before);
    await minutesAgo(20); // nobody is: read it again
    expect((await ready('/portfolios/501', owner)).portfolio.homes).toHaveLength(2);
    expect(reads()).toBe(before + 1);
  });

  it('reads a home in turnover again within the hour, once, with a handful of requests', async () => {
    await ready('/portfolios/501', owner);
    const at = clock;
    const age = async (min: number) => {
      await sql`UPDATE portal_snapshot SET state = 'ready', fetched_at = ${new Date(at - min * 60_000)} WHERE portfolio_id = '501'`;
      await sql`UPDATE portal_cache SET fetched_at = ${new Date(at - min * 60_000)}, data = data - 'leasesAt' WHERE name = 'lists'`;
    };
    const reads = () => calls.filter((p) => p === 'get portfolios/501/statements').length;
    const views = async () => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM portal_audit WHERE action = 'view' AND portfolio_id = '501'`)[0].n);
    await age(30); // 30 minutes old: it serves as it is
    let before = reads();
    expect(await (await get('/portfolios/501', owner)).json()).toMatchObject({ state: 'ready' });
    expect(reads()).toBe(before);

    // Two hours old, and since then the empty home got its next lease.
    await age(120);
    FIX['leases/export#1'] = [{ lease: { leaseID: 7, unitID: 121, primaryLeaseStatusID: 1, startDate: '2026-12-01', moveInDate: '2026-12-01' }, unit: { unitID: 121 } }];
    before = reads();
    const [seen, start] = [await views(), calls.length];
    const [a, b] = await Promise.all([get('/portfolios/501', owner), get('/portfolios/501?again=1', owner)]);
    expect((await a.json() as { state: string }).state).toBe('refreshing'); // the saved page shows meanwhile
    expect((await b.json() as { state: string }).state).toBe('refreshing');
    const body = await ready('/portfolios/501?again=1', owner);
    expect(body.portfolio.homes[1].units[0].turn.next).toMatchObject({ moveIn: '2026-12-01' });
    expect(reads()).toBe(before + 1); // one read for two people
    expect(await views()).toBe(seen + 1); // asking again while it is read is not another visit
    // `again` hides nothing by itself: with no visit on record, it is one.
    await sql`DELETE FROM portal_audit WHERE action = 'view' AND portfolio_id = '501'`;
    await get('/portfolios/501?again=1', owner);
    expect(await views()).toBe(1);
    const asked = calls.slice(start);
    expect(asked).not.toContain('properties'); // only leases and listings, not the whole account
    expect(asked.filter((c) => c === 'leases/export')).toHaveLength(3);
    // The fresher leases were kept for the next portfolio, and the whole lists keep their own age.
    const kept = (await sql<{ data: { leases: { id?: string }[]; leasesAt?: number }; fetched_at: Date }[]>`SELECT data, fetched_at FROM portal_cache WHERE name = 'lists'`)[0];
    expect(kept.data.leasesAt).toBe(at);
    expect(kept.data.leases.map((l) => l.id)).toContain('7');
    expect(kept.fetched_at.getTime()).toBe(at - 120 * 60_000);
    delete FIX['leases/export#1'];
  });

  it('after a read that failed, waits before asking Rentvine again, and keeps the saved page', async () => {
    await sql`UPDATE portal_snapshot SET state = 'error', error = 'x', started_at = ${new Date(clock - 60_000)}, fetched_at = ${new Date(clock - 2 * 86_400_000)} WHERE portfolio_id = '501'`;
    expect((await (await get('/portfolios/501', owner)).json() as { state: string }).state).toBe('ready');
    await sql`UPDATE portal_snapshot SET started_at = ${new Date(clock - 11 * 60_000)} WHERE portfolio_id = '501'`;
    expect((await (await get('/portfolios/501', owner)).json() as { state: string }).state).toBe('refreshing');
    await ready('/portfolios/501', owner);
  });

  it('lets an owner add an accountant, who signs in and gets money and papers but no tenants', async () => {
    expect((await post('/portfolios/501/members/add', { email: 'dana@cpa.example', role: 'accountant' }, owner)).status).toBe(200);
    expect((await post('/portfolios/501/members/add', { email: 'x@y.example', role: 'prospect' }, owner)).status).toBe(400);
    expect((await post('/portfolios/501/members/add', { email: 'x@y.example', role: 'prospect' }, staff)).status).toBe(400); // a lead gets a page of their own, never a real portfolio
    accountant = await signIn('dana@cpa.example');
    const view = await ready('/portfolios/501', accountant);
    expect(view.role).toBe('accountant');
    expect(view.portfolio.homes).toEqual([]);
    expect(view.portfolio.statements).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain('Jordan');
    expect((await get('/portfolios/501/photo/11', accountant)).status).toBe(403);
    expect((await get('/portfolios/501/files/900', accountant)).status).toBe(200);
    // A turnover file goes out under its label, never under its stored name; the application never goes out.
    const walk = await get('/portfolios/501/files/960', owner);
    expect(walk.status).toBe(200);
    expect(walk.headers.get('content-disposition')).toBe('attachment; filename="Move-out walk report 2026-11-01.pdf"');
    expect((await get('/portfolios/501/files/962', owner)).status).toBe(404);
    expect((await get('/portfolios/501/statements/77', accountant)).status).toBe(200);
    expect((await get('/portfolios/501/statements/78', accountant)).status).toBe(404);
    expect((await post('/portfolios/501/members/add', { email: 'z@y.example', role: 'owner' }, accountant)).status).toBe(403);
  });

  it('removes a member, locks a disabled account out, and signs out', async () => {
    expect((await post('/portfolios/501/members/remove', { email: 'dana@cpa.example' }, owner)).status).toBe(200);
    expect((await get('/portfolios/501', accountant)).status).toBe(403);
    const before = sent.length;
    await post('/login/start', { email: 'dana@cpa.example' });
    expect(sent.length).toBe(before); // no longer on any portfolio: no code
    await sql`UPDATE portal_user SET disabled_at = now() WHERE email = 'andrew@example.com'`;
    expect(await (await get('/me', owner)).json()).toEqual({ user: null });
    await post('/login/start', { email: 'andrew@example.com' });
    expect(sent.length).toBe(before);
    expect((await post('/logout', {}, staff)).status).toBe(200);
    expect(await (await get('/me', staff)).json()).toEqual({ user: null });
    const denied = await sql`SELECT count(*)::int AS n FROM portal_audit WHERE action = 'denied'`;
    expect(denied[0].n).toBeGreaterThan(0);
  });
});
