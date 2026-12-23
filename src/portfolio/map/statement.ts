import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Portfolio } from '../data';
import { fmtDate, fmtMonth } from '../ui';
import { KIND_LABEL, addsUp, totals, type BookMonth, type Kind, type Line, type Totals } from './book';

/*
 * The month on screen as a plain statement: a real PDF file, made in the
 * browser. Its figures come from the page's own totals(), so the two cannot
 * differ. Loaded only when someone presses the button (pdf-lib is large).
 *
 * Money in is plus, money out is minus: every line adds up to its section, and
 * the sections add up to what stayed in the account.
 */

export interface Row { label: string; sub?: string; amount: string }
export interface Section { title: string; amount: string | null; rows: Row[]; /** Said when there are no rows. */ none?: string }
export interface StatementDoc {
  owner: string; month: string;
  /** What the reader must know first: a sample, a month still running, lines that are missing. */
  notes: string[];
  paid: { label: string; amount: string; when: string };
  sections: Section[];
  /** The last rows: what stayed, and the balances when known. */
  end: Row[];
  /** Only when it is true to the cent. */
  match: string | null;
  foot: string;
  file: string;
}

const usd = (cents: number) => `${cents < 0 ? '-' : ''}${(Math.abs(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}`;
const longDay = (iso: string) => fmtDate(iso, { month: 'long', day: 'numeric', year: 'numeric' });
const shortDay = (iso: string) => fmtDate(iso, { month: 'short', day: 'numeric' });
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Rentvine has its own statement of exactly this month, and all three of its figures are ours. Anything less is not a match. */
export function sameAsRentvine(p: Portfolio, month: string, t: Totals): boolean {
  const theirs = p.statements.filter((s) => s.from === `${month}-01` && s.to === lastDay(month));
  return theirs.length > 0 && theirs.every((s) => s.incomeCents === t.inCents && s.expenseCents === t.feeCents + t.passedCents + t.repairCents + t.depositCents && s.paidCents === t.paidCents);
}

/** `today`: YYYY-MM-DD in Texas. */
export function statementOf(p: Portfolio, m: BookMonth, today: string): StatementDoc {
  const t = totals(m.lines);
  const running = today.startsWith(m.month), partial = !!m.partial;
  const invented = m.sources.includes('Sample');
  const of = (...kinds: Kind[]) => m.lines.filter((l) => kinds.includes(l.kind));
  const put = (l: Line) => l.sign * l.cents;
  const row = (l: Line): Row => ({ label: l.label, sub: [shortDay(l.date), l.home].filter(Boolean).join(' · '), amount: usd(put(l)) });
  /** One row for each home, or each kind of fee. */
  const grouped = (lines: Line[], key: (l: Line) => string, sub: (of: Line[]) => string | undefined) => [...new Set(lines.map(key))].map((label): Row => {
    const mine = lines.filter((l) => key(l) === label);
    return { label, sub: sub(mine), amount: usd(mine.reduce((sum, l) => sum + put(l), 0)) };
  });
  const homes = (lines: Line[]) => { const h = [...new Set(lines.map((l) => l.home).filter(Boolean))]; return h.length > 1 ? plural(h.length, 'home') : h[0] ?? undefined; };
  // With lines missing we know what is listed, not what the month came to.
  const sum = (cents: number, rows: Row[]) => (!partial ? usd(cents) : rows.length ? `${usd(cents)} listed` : null);
  const section = (title: string, cents: number, rows: Row[], none?: string): Section => ({ title, amount: sum(cents, rows), rows, none: partial && none ? 'Not here yet.' : none });

  const payouts = of('payout'), sent = payouts.filter((l) => l.sign < 0), carried = of('carried');
  const some = (title: string, cents: number, rows: Row[]) => (rows.length ? [section(title, cents, rows)] : []);
  const check = addsUp(m);
  const both = m.sources.length > 1;

  return {
    owner: p.name,
    month: `${fmtMonth(m.month, true)}${running ? ', so far' : ''}`,
    notes: [
      ...(p.real ? [] : ['A sample. The homes and the numbers are invented.']),
      ...(running ? [`This month is not over. It shows what was recorded when this was made, on ${longDay(today)}.`] : []),
      ...(partial ? [`Not complete. ${both ? 'Fees and repairs from before October 13 are not here yet.' : 'Fees and repairs from Propertyware are not here yet.'} So this statement does not say what the whole month came to.`] : []),
      ...(check === 'no' ? ['The balances do not add up with these lines. We are checking.'] : []),
    ],
    paid: {
      label: partial && payouts.length ? 'Paid to you, listed here' : 'Paid to you',
      amount: partial && !payouts.length ? 'Not known yet' : usd(t.paidCents),
      when: sent.length === 1 ? `on ${longDay(sent[0].date)}` : sent.length ? `in ${plural(sent.length, 'payment')}, the last on ${longDay(sent.at(-1)!.date)}`
        : partial ? 'This month’s payout is not here yet.' : running ? 'Nothing was paid out so far.' : 'Nothing was paid out this month.',
    },
    sections: [
      section('Came in', t.inCents, [
        ...grouped(of('rent', 'late fee'), (l) => l.home ?? 'Not under one home', () => undefined),
        ...of('added').map(row),
      ], 'Nothing came in.'),
      section(KIND_LABEL.fee, 0 - t.feeCents, grouped(of('fee'), (l) => l.label, homes), 'None.'),
      ...some(KIND_LABEL.passed, 0 - t.passedCents, grouped(of('passed'), (l) => l.label, homes)),
      section(KIND_LABEL.repair, 0 - t.repairCents, of('repair').map(row), 'None.'),
      ...some(KIND_LABEL.deposit, 0 - t.depositCents, of('deposit').map(row)),
      ...some(KIND_LABEL.payout, 0 - t.paidCents, payouts.map((l) => ({ label: l.sign < 0 ? longDay(l.date) : `${l.label}, ${longDay(l.date)}`, amount: usd(put(l)) }))),
      ...(carried.length ? [{ title: 'Carried over: already yours, so not counted here', amount: null, rows: carried.map((l) => ({ ...row(l), amount: usd(l.cents) })) }] : []),
    ],
    end: [
      ...(m.openingCents !== null ? [{ label: 'Your balance at the start', amount: usd(m.openingCents) }] : []),
      ...(partial ? [] : [{ label: t.netCents < 0 ? 'More went out than came in' : 'Not paid out this month', amount: usd(t.netCents) }]),
      ...(m.closingCents !== null ? [{ label: running ? 'Your balance now' : 'Your balance at the end', amount: usd(m.closingCents) }] : []),
    ],
    match: p.real && !partial && !running && check !== 'no' && sameAsRentvine(p, m.month, t) ? 'What came in, what went out and what was paid to you match Rentvine’s own statement for this month, to the cent.' : null,
    foot: invented || !p.real ? `Prepared ${longDay(today)}. A sample.` : `Prepared ${longDay(today)} from ${m.sources.join(' and ')}. Questions? Call ${p.manager.name}, ${p.manager.phone}.`,
    file: `Westrom-statement-${[p.shortName.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, ''), m.month].filter(Boolean).join('-')}.pdf`,
  };
}

/* ---------------- On paper ---------------- */

// The PDF's built-in fonts know Western European letters only, and stop on anything else.
const SWAP: Record<string, string> = { '−': '-', '‐': '-', '‑': '-', '‒': '-', '′': "'", '″': '"', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ı': 'i' };
/** Any text, in letters the font has. A letter it lacks loses its accent; one it cannot show at all becomes "?". */
export function printable(text: string, has: (code: number) => boolean): string {
  const fit = (s: string) => [...s].filter((c) => has(c.codePointAt(0)!)).join('');
  return [...text.normalize('NFC').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').replace(/\p{Cf}/gu, '')]
    .map((c) => SWAP[c] ?? (fit(c) || fit(c.normalize('NFKD')) || (/\p{M}/u.test(c) ? '' : '?'))).join('');
}

const PAGE = [612, 792] as const, SIDE = 54, TOP = 54, BOTTOM = 62, WIDTH = PAGE[0] - 2 * SIDE;
const INK = rgb(0.086, 0.09, 0.102), SOFT = rgb(0.36, 0.35, 0.32), RULE = rgb(0.86, 0.84, 0.79), TINT = rgb(0.984, 0.973, 0.945), WARN = rgb(1, 0.957, 0.84), GREEN = rgb(0.122, 0.369, 0.247);

export async function statementPdf(s: StatementDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const [plain, bold, serif] = await Promise.all([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.TimesRoman].map((f) => pdf.embedFont(f)));
  const known = new Set(plain.getCharacterSet());
  const safe = (v: string) => printable(v, (c) => known.has(c));
  pdf.setTitle(safe(`Owner statement, ${s.month}, ${s.owner}`)); pdf.setAuthor('Westrom Group'); pdf.setLanguage('en-US');

  let page!: PDFPage, y = 0;
  const pages: PDFPage[] = [];
  /** Lines that fit the width. A word longer than the line is cut into pieces. */
  const wrap = (v: string, font: PDFFont, size: number, width: number) => {
    const wide = (x: string) => font.widthOfTextAtSize(x, size) > width;
    const out: string[] = [];
    let now = '';
    for (const word of safe(v).split(' ')) {
      if (now && wide(`${now} ${word}`)) { out.push(now); now = word; } else now = now ? `${now} ${word}` : word;
      while (wide(now)) { let n = now.length - 1; while (n > 1 && wide(now.slice(0, n))) n--; out.push(now.slice(0, n)); now = now.slice(n); }
    }
    return [...out, now];
  };
  const write = (v: string, x: number, at: number, font = plain, size = 10, color = INK) => page.drawText(safe(v), { x, y: at, font, size, color });
  const right = (v: string, at: number, font = plain, size = 10, color = INK, inset = 0) => write(v, PAGE[0] - SIDE - inset - font.widthOfTextAtSize(safe(v), size), at, font, size, color);
  const rule = (at: number, color = RULE, thickness = 0.75) => page.drawLine({ start: { x: SIDE, y: at }, end: { x: PAGE[0] - SIDE, y: at }, thickness, color });
  const turn = () => {
    page = pdf.addPage([...PAGE]); pages.push(page); y = PAGE[1] - TOP;
    write('Westrom Group', SIDE, y, bold, 11); right(pages.length > 1 ? `Owner statement, ${s.month}` : 'Owner statement', y, plain, 11, SOFT);
    y -= 34;
  };
  const room = (height: number) => { if (y - height < BOTTOM) turn(); };

  turn();
  y -= 8;
  for (const l of wrap(s.month, serif, 32, WIDTH)) { write(l, SIDE, y, serif, 32); y -= 34; }
  y += 10;
  for (const l of wrap(s.owner, bold, 12, WIDTH)) { write(l, SIDE, y, bold, 12); y -= 16; }
  y -= 4;
  for (const note of s.notes) {
    const lines = wrap(note, plain, 10, WIDTH - 24), high = lines.length * 14 + 12;
    page.drawRectangle({ x: SIDE, y: y - high + 8, width: WIDTH, height: high, color: WARN });
    lines.forEach((l, i) => write(l, SIDE + 12, y - 8 - i * 14, plain, 10));
    y -= high + 6;
  }
  page.drawRectangle({ x: SIDE, y: y - 58, width: WIDTH, height: 64, color: TINT, borderColor: RULE, borderWidth: 0.75 });
  write(s.paid.label, SIDE + 16, y - 16, plain, 10, SOFT);
  write(s.paid.amount, SIDE + 16, y - 43, serif, 26);
  right(s.paid.when, y - 41, plain, 11, SOFT, 16);
  y -= 88;

  const amountRow = (r: Row, font = plain) => {
    const lines = wrap(r.label, font, 10, WIDTH - 120), under = r.sub ? wrap(r.sub, plain, 8.5, WIDTH - 120) : [];
    room(lines.length * 13 + under.length * 11);
    right(r.amount, y, font);
    for (const l of lines) { write(l, SIDE, y, font); y -= 13; }
    for (const l of under) { write(l, SIDE, y + 1, plain, 8.5, SOFT); y -= 11; }
    y -= 3;
  };
  for (const x of s.sections) {
    room(48); // a heading never stands alone at the foot of a page
    write(x.title, SIDE, y, bold, 11.5);
    if (x.amount) right(x.amount, y, bold, 11.5);
    rule(y - 6); y -= 21;
    x.rows.forEach((r) => amountRow(r));
    if (!x.rows.length && x.none) { write(x.none, SIDE, y, plain, 10, SOFT); y -= 16; }
    y -= 10;
  }
  if (s.end.length) {
    room(s.end.length * 16 + 14);
    rule(y + 6, INK, 1); y -= 10;
    s.end.forEach((r) => amountRow(r, bold));
  }
  if (s.match) { const lines = wrap(s.match, plain, 10, WIDTH); room(lines.length * 14 + 8); y -= 8; for (const l of lines) { write(l, SIDE, y, plain, 10, GREEN); y -= 14; } }

  pages.forEach((p, i) => {
    page = p;
    rule(BOTTOM - 14);
    const lines = wrap(s.foot, plain, 8.5, WIDTH - 70);
    lines.slice(0, 2).forEach((l, n) => write(l, SIDE, BOTTOM - 28 - n * 11, plain, 8.5, SOFT));
    right(`Page ${i + 1} of ${pages.length}`, BOTTOM - 28, plain, 8.5, SOFT);
  });
  return pdf.save();
}

/** Texas's day: a month ends there, not in London or on the owner's trip. */
export const texasToday = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Makes the file and hands it to the browser as a download. */
export async function downloadStatement(p: Portfolio, m: BookMonth, now: Date): Promise<void> {
  const s = statementOf(p, m, texasToday(now));
  const url = URL.createObjectURL(new Blob([await statementPdf(s) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url; a.download = s.file;
  document.body.append(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000); // a phone may still be reading it
}
