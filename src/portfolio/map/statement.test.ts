import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFArray, PDFDocument, PDFRawStream, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { PORTFOLIOS, type Entry, type Portfolio } from '../data';
import { bookFor, fromExplained, totals, type BookMonth } from './book';
import { printable, sameAsRentvine, statementOf, statementPdf, texasToday, type StatementDoc } from './statement';

const e = (date: string, kind: Entry['kind'], sign: 1 | -1, amountCents: number, home: string | null, label: string, source: Entry['source'] = 'Rentvine'): Entry => ({ date, kind, sign, amountCents, home, label, source, ref: '1' });
const ENTRIES: Entry[] = [
  e('2026-11-02', 'rent', 1, 210_033, '1 Sample St', 'Paid by your tenant'), e('2026-11-09', 'other', 1, 7_500, '1 Sample St', 'Other tenant charges collected'),
  e('2026-11-03', 'rent', 1, 185_000, '2 Example Ave', 'Paid by your tenant'), e('2026-11-04', 'rent', -1, 5_000, '2 Example Ave', 'Rent returned'),
  e('2026-11-05', 'owner in', 1, 30_000, null, 'Money you added'),
  e('2026-11-10', 'fee', -1, 21_003, '1 Sample St', "Westrom's management fee"), e('2026-11-10', 'fee', -1, 18_000, '2 Example Ave', "Westrom's management fee"),
  e('2026-11-10', 'passed', -1, 7_500, '1 Sample St', 'Late fees'),
  e('2026-11-08', 'bill', -1, 12_349, '1 Sample St', 'Water heater − new valve'), e('2026-11-12', 'bill', 1, 2_000, '1 Sample St', 'Part returned'),
  e('2026-11-06', 'deposit', -1, 10_000, '2 Example Ave', 'Tenant deposit'), e('2026-11-15', 'paid', -1, 300_000, null, 'Paid to you'),
];
const owner = (o: { entries?: Entry[]; partial?: boolean; statements?: Portfolio['statements']; name?: string } = {}): Portfolio => ({
  ...PORTFOLIOS[0], real: true, name: o.name ?? 'Sample Family Trust', shortName: 'Sample', statements: o.statements ?? [], manager: { name: 'Westrom Group', title: '', phone: '(817) 555-0100', email: '' },
  explained: [{ month: '2026-11', entries: o.entries ?? ENTRIES, ...(o.partial ? { partial: true } : {}) }],
});
const doc = (p: Portfolio, today = '2026-12-05') => statementOf(p, fromExplained(p)[0], today);
const cents = (v: string) => Math.round(Number(v.replace(/[$,]|listed/g, '')) * 100);
const sum = (rows: { amount: string }[]) => rows.reduce((n, r) => n + cents(r.amount), 0);

/** The words of a PDF, read back out of its pages. */
async function words(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((p) => {
    const c = p.node.Contents()!;
    const streams = c instanceof PDFArray ? c.asArray().map((r) => pdf.context.lookup(r)) : [c];
    const ops = streams.map((x) => new TextDecoder('latin1').decode(decodePDFRawStream(x as PDFRawStream).decode())).join('\n');
    return [...ops.matchAll(/<([0-9A-F]*)> Tj/g)].map((m) => new TextDecoder('windows-1252').decode(Uint8Array.from(m[1].match(/../g) ?? [], (h) => parseInt(h, 16)))).join('\n');
  });
}

/** Every section is its lines, and the page's own total. */
function agrees(s: StatementDoc, m: BookMonth) {
  const t = totals(m.lines);
  const of = (title: RegExp) => s.sections.find((x) => title.test(x.title));
  for (const [title, want] of [[/^Came in/, t.inCents], [/^Westrom/, -t.feeCents], [/^Tenant fees/, -t.passedCents], [/^Repairs/, -t.repairCents], [/^Tenant deposits/, -t.depositCents], [/^Paid to you/, -t.paidCents]] as const) {
    const x = of(title);
    if (!x) { expect(want + 0).toBe(0); continue; }
    expect([x.title, cents(x.amount!) + 0, sum(x.rows) + 0]).toEqual([x.title, want + 0, want + 0]);
  }
  expect(cents(s.paid.amount)).toBe(t.paidCents);
  expect(cents(s.end.find((r) => /Not paid out|More went out/.test(r.label))!.amount)).toBe(t.netCents);
}

describe('the monthly statement', () => {
  it('has the same figures as the page, to the cent, in every month of every demo owner', () => {
    for (const p of PORTFOLIOS.filter((x) => x.stage === 'owner')) for (const sample of [false, true]) for (const m of bookFor(p, sample)) agrees(statementOf(p, m, '2026-12-05'), m);
  });

  it('counts returned rent, refunds, tenant fees and deposits where the page does', () => {
    const p = owner(), s = doc(p);
    agrees(s, fromExplained(p)[0]);
    expect(s.sections.map((x) => [x.title, x.amount])).toEqual([
      ['Came in', '$4,275.33'], ["Westrom's fees", '-$390.03'], ['Tenant fees, passed to Westrom', '-$75.00'], ['Repairs and bills', '-$103.49'], ['Tenant deposits', '-$100.00'], ['Paid to you', '-$3,000.00'],
    ]);
    expect(s.sections[0].rows).toEqual([
      { label: '1 Sample St', sub: undefined, amount: '$2,175.33' }, { label: '2 Example Ave', sub: undefined, amount: '$1,800.00' }, { label: 'Money you added', sub: 'Nov 5', amount: '$300.00' },
    ]);
    expect(s.sections[1].rows).toEqual([{ label: "Westrom's management fee", sub: '2 homes', amount: '-$390.03' }]);
    expect(s.sections[3].rows.map((r) => r.amount)).toEqual(['-$123.49', '$20.00']);
    expect(s.paid).toEqual({ label: 'Paid to you', amount: '$3,000.00', when: 'on November 15, 2026' });
    // The real balance is not known, so none is shown.
    expect(JSON.stringify(s.end)).not.toMatch(/balance/i);
    expect(s.notes).toEqual([]);
  });

  it('claims no total when Propertyware’s lines are missing', () => {
    const s = doc(owner({ partial: true, entries: [e('2026-11-02', 'rent', 1, 200_000, '1 Sample St', 'Rent', 'Propertyware')] }));
    expect(s.notes.join()).toMatch(/^Not complete\. Fees and repairs from Propertyware are not here yet\./);
    expect(s.paid).toMatchObject({ amount: 'Not known yet' });
    expect(s.sections.map((x) => [x.title, x.amount, x.none])).toEqual([['Came in', '$2,000.00 listed', 'Not here yet.'], ["Westrom's fees", null, 'Not here yet.'], ['Repairs and bills', null, 'Not here yet.']]);
    expect(s.end).toEqual([]);
    expect(s.match).toBeNull();
    const paid = doc(owner({ partial: true, entries: [e('2026-11-15', 'paid', -1, 90_000, null, 'Paid to you', 'Propertyware')] }));
    expect(paid.paid).toEqual({ label: 'Paid to you, listed here', amount: '$900.00', when: 'on November 15, 2026' });
  });

  it('says "so far" while the month runs, by Texas’s day', () => {
    expect(doc(owner(), '2026-11-20')).toMatchObject({ month: 'November 2026, so far', notes: [expect.stringMatching(/not over/)] });
    expect(doc(owner())).toMatchObject({ month: 'November 2026' });
    expect(texasToday(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11-30');
  });

  it('shows a balance carried over without counting it', () => {
    const s = doc(owner({ entries: [...ENTRIES, e('2026-11-01', 'carried', 1, 55_000, null, 'Balance carried over from Propertyware')] }));
    expect(s.sections.at(-1)).toMatchObject({ amount: null, rows: [{ amount: '$550.00' }] });
    expect(s.sections[0].amount).toBe('$4,275.33');
  });

  it('says it matches Rentvine’s statement only for exactly this month and only to the cent', () => {
    const st = { id: '7', period: '2026-11', from: '2026-11-01', to: '2026-11-30', incomeCents: 427_533, expenseCents: 66_852, paidCents: 300_000, reserveCents: 0 };
    const match = (o: object, today?: string, more: object = {}) => doc(owner({ statements: [{ ...st, ...o }], ...more }), today).match;
    expect(match({})).toMatch(/to the cent/);
    for (const o of [{ incomeCents: 427_532 }, { expenseCents: 66_853 }, { paidCents: 299_999 }, { from: '2026-10-31' }, { to: '2026-11-29' }, { from: null }]) expect([o, match(o)]).toEqual([o, null]);
    expect(match({}, '2026-11-30')).toBeNull();
    expect(match({}, undefined, { partial: true })).toBeNull();
    // Two statements of one month that do not agree with each other prove nothing.
    expect(sameAsRentvine(owner({ statements: [st, { ...st, paidCents: 1 }] }), '2026-11', totals(fromExplained(owner())[0].lines))).toBe(false);
    expect(sameAsRentvine(owner({ statements: [] }), '2026-11', totals([]))).toBe(false);
  });

  it('is marked as a sample in the demo, and names no system to a possible client', () => {
    const p = PORTFOLIOS[0], [ours, theirs] = [false, true].map((sample) => statementOf(p, bookFor(p, sample).at(-1)!, '2026-11-15'));
    for (const s of [ours, theirs]) expect(s.notes[0]).toMatch(/^A sample/);
    expect(JSON.stringify(theirs)).not.toMatch(/propertyware|rentvine|\(817\)/i);
  });

  it('never prints who the tenant is', () => {
    for (const p of PORTFOLIOS) for (const m of bookFor(p)) {
      const out = JSON.stringify(statementOf(p, m, '2026-12-05'));
      for (const t of p.homes.flatMap((h) => h.units).flatMap((u) => u.lease?.tenants ?? [])) expect(out).not.toContain(t);
    }
  });
});

describe('the PDF', () => {
  it('is a real one-page PDF with the figures in it', async () => {
    const bytes = await statementPdf(doc(owner()));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const [page, ...more] = await words(bytes);
    expect(more).toEqual([]);
    for (const w of ['November 2026', 'Sample Family Trust', '$3,000.00', 'on November 15, 2026', '1 Sample St', '-$390.03', 'Water heater - new valve', '-$100.00', 'Page 1 of 1']) expect(page).toContain(w);
  });

  it('stays on one page for every month of the demo, and breaks a long one without losing a line', async () => {
    for (const p of PORTFOLIOS.filter((x) => x.stage === 'owner')) for (const m of bookFor(p)) expect(await words(await statementPdf(statementOf(p, m, '2026-12-05')))).toHaveLength(1);
    const many = Array.from({ length: 90 }, (_, i) => e('2026-11-08', 'bill', -1, 100 + i, `${i} Long Rd`, `Repair number ${i}`));
    const pages = await words(await statementPdf(doc(owner({ entries: many }))));
    expect(pages.length).toBeGreaterThan(2);
    for (let i = 0; i < 90; i++) expect(pages.join('\n').split('\n')).toContain(`Repair number ${i}`);
    pages.forEach((x, i) => expect(x).toContain(`Page ${i + 1} of ${pages.length}`));
  });

  it('never stops on a name or a bill, whatever letters it has', async () => {
    const odd = ['Muñoz “The” O’Neil – Söhne', 'Łukasz Đorđević Őri', '山田 太郎', 'Fix 🔧 the A/C\u202e\u200b', 'line\nbreak\ttab', '\ud800 half', 'x'.repeat(400), '', 'e\u0301', '½″ pipe'];
    for (const name of odd) await expect(statementPdf(doc(owner({ name, entries: [e('2026-11-08', 'bill', -1, 100, name, name)] })))).resolves.toBeInstanceOf(Uint8Array);
    const [page] = await words(await statementPdf(doc(owner({ name: 'Muñoz “The” O’Neil – Łukasz Őri 山 e\u0301' }))));
    expect(page).toContain('Muñoz “The” O’Neil – Lukasz Ori ? é');
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica), known = new Set(font.getCharacterSet());
    for (let c = 0; c < 0x3000; c++) font.encodeText(printable(String.fromCodePoint(c), (x) => known.has(x)));
  });

  it('is not loaded with the page', () => {
    const page = readFileSync(join(__dirname, 'MoneyArea.tsx'), 'utf8');
    expect(page).not.toMatch(/from '\.\/statement'|from 'pdf-lib'/);
    expect(page).toContain("import('./statement')");
  });
});
