import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BadgeCheck, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, FileText, Image, Phone, Printer, ScrollText, X } from 'lucide-react';
import type { Portfolio } from '../data';
import { fmtDate, fmtMonth, money } from '../ui';
import { Empty, FilterBar, matches } from './areas';
import { HANDOVER, KIND_LABEL, RESERVE_CENTS, addsUp, totals, type BookMonth, type DocRef, type Kind, type Line } from './book';

const KIND_ORDER: Kind[] = ['rent', 'late fee', 'fee', 'repair', 'payout'];
const SEGMENTS = [
  { key: 'fee', label: "Westrom's fee", cls: 'fee' },
  { key: 'repair', label: 'Repairs', cls: 'repair' },
  { key: 'payout', label: 'Paid to you', cls: 'payout' },
] as const;

const sourceName = (m: BookMonth) => (m.source === 'Propertyware' ? 'Propertyware' : m.source === 'Rentvine' ? 'Rentvine' : 'Sample');

export function MoneyArea({ portfolio, book }: { portfolio: Portfolio; book: BookMonth[] }) {
  const [view, setView] = useState<'month' | 'year'>('month');
  const [idx, setIdx] = useState(book.length - 1);
  const [chip, setChip] = useState('all');
  const [home, setHome] = useState('');
  const [query, setQuery] = useState('');
  const [line, setLine] = useState<Line | null>(null);
  const [doc, setDoc] = useState<{ doc: DocRef; line: Line } | null>(null);
  const [math, setMath] = useState(false);
  const [compare, setCompare] = useState(false);
  const [picker, setPicker] = useState(false);
  const [print, setPrint] = useState(false);

  const m = book[Math.max(0, Math.min(idx, book.length - 1))];
  const t = totals(m.lines);
  const ok = addsUp(m);
  const payout = m.lines.find((l) => l.kind === 'payout');
  const homes = [...new Set(m.lines.map((l) => l.home).filter(Boolean) as string[])];
  const shown = m.lines
    .filter((l) => (chip === 'all' || l.kind === chip || (chip === 'rent' && l.kind === 'late fee')) && (!home || l.home === home) && matches(query, l.label, l.home, l.ref, l.cents / 100, l.who))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.date.localeCompare(b.date));
  const prevMonth = book[book.indexOf(m) - 1];

  const goMonth = (i: number) => { setIdx(i); setChip('all'); setHome(''); setQuery(''); setMath(false); setPicker(false); };

  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(false);
    window.addEventListener('afterprint', done);
    const id = window.setTimeout(() => window.print(), 60);
    return () => { window.clearTimeout(id); window.removeEventListener('afterprint', done); };
  }, [print]);

  return (
    <div className="mx-money">
      <div className="mx-seg" role="tablist" aria-label="View">
        <button role="tab" aria-selected={view === 'month'} className={view === 'month' ? 'is-on' : ''} onClick={() => setView('month')}>Month</button>
        <button role="tab" aria-selected={view === 'year'} className={view === 'year' ? 'is-on' : ''} onClick={() => setView('year')}>Year</button>
      </div>

      {view === 'year' ? (
        <YearView book={book} onPick={(i) => { goMonth(i); setView('month'); }} />
      ) : (
        <>
          <div className="mx-month-nav">
            <button type="button" className="mx-round" onClick={() => goMonth(idx - 1)} disabled={idx <= 0} aria-label="Previous month"><ChevronLeft size={18} aria-hidden="true" /></button>
            <div className="mx-month-pick">
              <button type="button" className="mx-month-name" aria-expanded={picker} onClick={() => setPicker((p) => !p)}>
                {fmtMonth(m.month, true)} <ChevronDown size={16} aria-hidden="true" />
              </button>
              {picker && (
                <div className="mx-month-menu" role="listbox" aria-label="Choose a month">
                  {book.map((b, i) => (
                    <button key={b.month} role="option" aria-selected={i === idx} className={`${i === idx ? 'is-on' : ''}${b.month === HANDOVER ? ' is-handover' : ''}`} onClick={() => goMonth(i)}>
                      {fmtMonth(b.month)} <small>{fmtDate(b.month, { year: 'numeric' })}</small>
                      <i className={`mx-src is-${b.source.toLowerCase()}`}>{b.source === 'Propertyware' ? 'PW' : b.source === 'Rentvine' ? 'RV' : ''}</i>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="mx-round" onClick={() => goMonth(idx + 1)} disabled={idx >= book.length - 1} aria-label="Next month"><ChevronRight size={18} aria-hidden="true" /></button>
            <span className={`mx-source is-${m.source.toLowerCase()}`} title="Where this month is recorded">{sourceName(m)}</span>
          </div>

          <section className="mx-answer" key={m.month}>
            <p className="mx-answer-k">Paid to you</p>
            <p className="mx-answer-big">{money(t.paidCents)}</p>
            <p className="mx-answer-sub">{payout ? `on ${fmtDate(payout.date, { month: 'long', day: 'numeric' })}` : 'nothing was paid out this month'}</p>
            {m.partial ? (
              <p className="mx-seal is-partial"><BadgeCheck size={16} aria-hidden="true" /> Rent and payouts so far. Fees and repairs are being copied from Propertyware.</p>
            ) : (
              <button type="button" className={`mx-seal${ok ? '' : ' is-off'}`} aria-expanded={math} onClick={() => setMath((v) => !v)}>
                <BadgeCheck size={16} aria-hidden="true" /> {ok ? 'Adds up to the cent' : 'Does not add up: we are checking'}
              </button>
            )}
            {math && (
              <p className="mx-math">
                {m.openingCents !== null && <><span>Started with</span> <b>{money(m.openingCents, { cents: true })}</b> <span>+ in</span> </>}
                <b>{money(t.inCents, { cents: true })}</b> <span>− out</span> <b>{money(t.feeCents + t.repairCents + t.paidCents, { cents: true })}</b>
                {m.closingCents !== null && <> <span>= ended with</span> <b>{money(m.closingCents, { cents: true })}</b></>}
                {m.openingCents !== null && <small>The {money(RESERVE_CENTS)} that stays is your repair reserve.</small>}
              </p>
            )}
          </section>

          <Flow t={t} active={chip} onPick={(k) => setChip(chip === k ? 'all' : k)} pending={!!m.partial} />

          {m.month === HANDOVER && prevMonth && (
            <button type="button" className="mx-handover" onClick={() => setCompare(true)}>
              <span className="mx-handover-systems"><i className="is-propertyware">Propertyware</i><ArrowRight size={14} aria-hidden="true" /><i className="is-rentvine">Rentvine</i></span>
              <span className="mx-handover-text">
                <b>First month in Rentvine.</b>{' '}
                {prevMonth.closingCents !== null && m.openingCents !== null
                  ? prevMonth.closingCents === m.openingCents ? `October closed at ${money(prevMonth.closingCents)} and November opened at ${money(m.openingCents)}. Same to the cent.` : 'October\'s closing and November\'s opening differ. See why.'
                  : 'The balances are compared once the Propertyware copy is complete.'}
              </span>
              <span className="mx-link">Compare <ChevronRight size={14} aria-hidden="true" /></span>
            </button>
          )}

          <FilterBar
            chips={[
              { key: 'all', label: 'All', count: m.lines.length },
              { key: 'rent', label: 'Rent', count: m.lines.filter((l) => l.kind === 'rent' || l.kind === 'late fee').length },
              { key: 'fee', label: 'Fee', count: m.lines.filter((l) => l.kind === 'fee').length },
              { key: 'repair', label: 'Repairs', count: m.lines.filter((l) => l.kind === 'repair').length },
              { key: 'payout', label: 'Paid to you', count: m.lines.filter((l) => l.kind === 'payout').length },
            ]}
            chip={chip} onChip={setChip} homes={homes} home={home} onHome={setHome} query={query} onQuery={setQuery} placeholder="Amount, home or entry #"
          />

          {shown.length ? (
            <ul className="mx-lines">
              {shown.map((l, i) => (
                <li key={l.id} style={{ ['--i' as string]: i }}>
                  <button type="button" className="mx-line" onClick={() => setLine(l)}>
                    <i className={`mx-kind is-${l.kind.replace(' ', '-')}`} aria-hidden="true" />
                    <span className="mx-line-main">
                      <b>{l.label}</b>
                      <small>{[l.home, l.who].filter(Boolean).join(' · ') || (l.kind === 'fee' && t.inCents ? `${Math.round((l.cents / t.inCents) * 100)}% of the rent collected` : l.kind === 'payout' ? 'To your bank account' : '')}</small>
                    </span>
                    <span className="mx-line-date">{fmtDate(l.date, { month: 'short', day: 'numeric' })}</span>
                    <span className={`mx-line-amt${l.sign > 0 ? ' is-in' : ''}`}>{l.sign > 0 ? '+' : '−'}{money(l.cents, { cents: l.cents % 100 !== 0 })}</span>
                    <span className="mx-line-proof">Proof <ChevronRight size={14} aria-hidden="true" /></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <Empty onReset={() => { setChip('all'); setHome(''); setQuery(''); }}>No line matches.</Empty>}

          <div className="mx-money-foot">
            <button type="button" className="mx-btn" onClick={() => setPrint(true)}><Printer size={16} aria-hidden="true" /> Proof pack (PDF)</button>
            <a className="mx-ask" href={`tel:${portfolio.manager.phone.replace(/[^\d+]/g, '')}`}>
              <Phone size={15} aria-hidden="true" /> Something look wrong? Call {portfolio.manager.name.split(' ')[0]}, {portfolio.manager.phone}
            </a>
          </div>
        </>
      )}

      {line && <Layer><EvidenceSheet line={line} month={m} portfolio={portfolio} onClose={() => setLine(null)} onDoc={(d) => setDoc({ doc: d, line })} /></Layer>}
      {doc && <Layer><DocViewer doc={doc.doc} line={doc.line} portfolio={portfolio} month={m} onClose={() => setDoc(null)} /></Layer>}
      {compare && prevMonth && <Layer><HandoverSheet before={prevMonth} after={m} onClose={() => setCompare(false)} /></Layer>}
      {print && createPortal(<ProofPack portfolio={portfolio} month={m} />, document.body)}
    </div>
  );
}

/** Sheets render at the page root, so no animated ancestor can trap them. */
function Layer({ children }: { children: ReactNode }) {
  const root = document.querySelector('.pf-root') ?? document.body;
  return createPortal(children, root);
}

/* ---------------- Where the money went ---------------- */

function Flow({ t, active, onPick, pending }: { t: ReturnType<typeof totals>; active: string; onPick: (k: string) => void; pending: boolean }) {
  const total = Math.max(1, t.inCents);
  const parts = SEGMENTS.map((s) => ({ ...s, cents: s.key === 'fee' ? t.feeCents : s.key === 'repair' ? t.repairCents : t.paidCents })).filter((s) => s.cents > 0);
  const kept = t.inCents - parts.reduce((a, p) => a + p.cents, 0);
  return (
    <section className="mx-flow" aria-label="Where the money went">
      <div className="mx-flow-row">
        <span className="mx-flow-k">Came in</span>
        <button type="button" className={`mx-flow-bar is-in${active === 'rent' ? ' is-on' : ''}`} onClick={() => onPick('rent')}>
          <i style={{ width: '100%' }} /><b>{money(t.inCents)}</b>
        </button>
      </div>
      <div className="mx-flow-row">
        <span className="mx-flow-k">Went to</span>
        <div className="mx-flow-split">
          {parts.map((p) => (
            <button key={p.key} type="button" className={`is-${p.cls}${active === p.key ? ' is-on' : ''}`} style={{ flexGrow: p.cents / total }} onClick={() => onPick(p.key)} aria-label={`${p.label}: ${money(p.cents)}`} />
          ))}
          {kept > 0 && <span className={pending ? 'is-pending' : 'is-kept'} style={{ flexGrow: kept / total }} title={pending ? 'Fees and repairs, not copied yet' : undefined} />}
        </div>
      </div>
      <ul className="mx-flow-legend">
        {pending && kept > 0 && <li><span><i className="is-pending" />Fees and repairs <small>being copied</small></span></li>}
        {parts.map((p) => (
          <li key={p.key}>
            <button type="button" className={active === p.key ? 'is-on' : ''} onClick={() => onPick(p.key)}>
              <i className={`is-${p.cls}`} />{p.label} <b>{money(p.cents)}</b>
              {p.key === 'fee' && t.inCents > 0 && <small>{Math.round((p.cents / t.inCents) * 100)}%</small>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- The year ---------------- */

function YearView({ book, onPick }: { book: BookMonth[]; onPick: (i: number) => void }) {
  const rows = book.map((m) => ({ m, t: totals(m.lines) }));
  const max = Math.max(1, ...rows.map((r) => r.t.inCents));
  const paid = rows.reduce((a, r) => a + r.t.paidCents, 0);
  const pw = rows.filter((r) => r.m.source === 'Propertyware').length;
  return (
    <section className="mx-year">
      <div className="mx-answer">
        <p className="mx-answer-k">Paid to you, last {rows.length} months</p>
        <p className="mx-answer-big">{money(paid)}</p>
        <p className="mx-answer-sub">Tap a month to see every line behind it.</p>
      </div>
      <div className="mx-year-chart" role="list">
        {rows.map((r, i) => (
          <button key={r.m.month} type="button" role="listitem" className="mx-year-col" onClick={() => onPick(i)} aria-label={`${fmtMonth(r.m.month, true)}: ${money(r.t.paidCents)} paid to you`} style={{ ['--i' as string]: i }}>
            <span className="mx-year-amt">{money(r.t.paidCents)}</span>
            <span className="mx-year-bar" style={{ height: `${(r.t.inCents / max) * 100}%` }}>
              <i className="is-payout" style={{ flexGrow: r.t.paidCents }} />
              <i className="is-repair" style={{ flexGrow: r.t.repairCents }} />
              <i className="is-fee" style={{ flexGrow: r.t.feeCents }} />
            </span>
            <span className="mx-year-m">{fmtMonth(r.m.month)}</span>
          </button>
        ))}
      </div>
      {pw > 0 && (
        <div className="mx-year-systems" style={{ gridTemplateColumns: `${pw}fr ${rows.length - pw}fr` }} aria-hidden="true">
          <span className="is-propertyware">Propertyware</span>
          {rows.length - pw > 0 && <span className="is-rentvine">Rentvine</span>}
        </div>
      )}
      <ul className="mx-flow-legend is-static">
        <li><span><i className="is-payout" />Paid to you</span></li>
        <li><span><i className="is-repair" />Repairs</span></li>
        <li><span><i className="is-fee" />Westrom's fee</span></li>
      </ul>
    </section>
  );
}

/* ---------------- One line, with its proof ---------------- */

function useSheet(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return ref;
}

const DOC_ICON = { invoice: FileText, lease: ScrollText, agreement: ScrollText, statement: FileText, photos: Image } as const;

/** A real line's bill: its PDF and the files attached to it, read when the proof is opened. */
function useBillDocs(portfolioId: string, billId: string | null | undefined): { docs: DocRef[]; loading: boolean } {
  const [got, setGot] = useState<{ billId: string; docs: DocRef[] } | null>(null);
  useEffect(() => {
    if (!billId) return;
    let alive = true;
    const done = (docs: DocRef[]) => { if (alive) setGot({ billId, docs }); };
    fetch(`/api/portal/portfolios/${encodeURIComponent(portfolioId)}/bills/${encodeURIComponent(billId)}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pdf: string; files: { label: string; kind: string; date: string | null; href: string }[] } | null) => done(!d ? [] : [
        { id: `bill-${billId}`, name: 'The bill (PDF)', kind: 'statement', href: d.pdf },
        ...d.files.map((f, i) => ({ id: `bf-${i}`, name: f.date ? `${f.label}, ${fmtDate(f.date, { month: 'short', day: 'numeric' })}` : f.label, kind: (f.kind === 'photo' ? 'photos' : 'invoice') as DocRef['kind'], href: f.href })),
      ]))
      .catch(() => done([]));
    return () => { alive = false; };
  }, [portfolioId, billId]);
  if (!billId) return { docs: [], loading: false };
  return got?.billId === billId ? { docs: got.docs, loading: false } : { docs: [], loading: true };
}

function EvidenceSheet({ line, month, portfolio, onClose, onDoc }: { line: Line; month: BookMonth; portfolio: Portfolio; onClose: () => void; onDoc: (d: DocRef) => void }) {
  const ref = useSheet(onClose);
  const bill = useBillDocs(portfolio.id, portfolio.real ? line.billId : null);
  const docs = [...line.docs, ...bill.docs];
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!line.ref) return;
    try { await navigator.clipboard.writeText(line.ref); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked */ }
  };
  return (
    <div className="mx-scrim" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="mx-sheet" role="dialog" aria-modal="true" aria-label={`Proof: ${line.label}`} onClick={(e) => e.stopPropagation()}>
        <span className="mx-sheet-grip" aria-hidden="true" />
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <p className="mx-sheet-k"><i className={`mx-kind is-${line.kind.replace(' ', '-')}`} aria-hidden="true" />{KIND_LABEL[line.kind]}</p>
        <h3 className="mx-sheet-title">{line.label}</h3>
        <p className={`mx-sheet-amt${line.sign > 0 ? ' is-in' : ''}`}>{line.sign > 0 ? '+' : '−'}{money(line.cents, { cents: true })}</p>
        <p className="mx-sheet-meta">{fmtDate(line.date, { month: 'long', day: 'numeric', year: 'numeric' })}{line.home ? ` · ${line.home}` : ''}</p>

        <div className="mx-record">
          <span className={`mx-source is-${line.source.toLowerCase()}`}>{line.source}</span>
          <dl>
            <div><dt>Entry</dt><dd>{line.ref ? <button type="button" className="mx-copy" onClick={copy}>#{line.ref} {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}<span className="mx-sr">{copied ? 'Copied' : 'Copy'}</span></button> : 'Shown after the next refresh'}</dd></div>
            <div><dt>Ledger</dt><dd>{portfolio.name}, owner account</dd></div>
            <div><dt>Statement</dt><dd>{fmtMonth(month.month, true)}</dd></div>
          </dl>
          {line.source === 'Propertyware' && <p className="mx-record-note">Copied from Propertyware into Westrom's own archive, unchanged, so it stays provable after Propertyware closes.</p>}
        </div>

        <h4 className="mx-sheet-h">How it happened</h4>
        <ol className="mx-trail">
          {line.trail.map((s, i) => (
            <li key={i} style={{ ['--i' as string]: i }}>
              <span className="mx-trail-dot" aria-hidden="true" />
              <div>
                <b>{s.title}</b>
                {s.detail && <span>{s.detail}</span>}
                {s.doc && <button type="button" className="mx-doc-chip" onClick={() => onDoc(s.doc!)}><FileText size={13} aria-hidden="true" /> {s.doc.name}</button>}
              </div>
              {s.date && <time>{fmtDate(s.date, { month: 'short', day: 'numeric' })}</time>}
            </li>
          ))}
        </ol>

        {(docs.length > 0 || bill.loading) && (
          <>
            <h4 className="mx-sheet-h">Documents</h4>
            {bill.loading && !docs.length ? <p className="mx-sheet-body">Reading the bill from Rentvine…</p> : (
              <ul className="mx-docs">
                {docs.map((d) => {
                  const Icon = DOC_ICON[d.kind];
                  const inner = <><span className={`mx-doc-thumb is-${d.kind}`}><Icon size={20} aria-hidden="true" /></span>{d.name}</>;
                  return <li key={d.id}>{d.href ? <a href={d.href} target="_blank" rel="noopener">{inner}</a> : <button type="button" onClick={() => onDoc(d)}>{inner}</button>}</li>;
                })}
              </ul>
            )}
          </>
        )}
        {portfolio.real && line.source === 'Rentvine' && !line.billId && line.kind === 'repair' && (
          <p className="mx-record-note">The invoice for this line can be sent to you on request: call {portfolio.manager.name.split(' ')[0]}, {portfolio.manager.phone}.</p>
        )}
      </div>
    </div>
  );
}

/* ---------------- The documents (sample renderings in the demo) ---------------- */

function DocViewer({ doc, line, portfolio, month, onClose }: { doc: DocRef; line: Line; portfolio: Portfolio; month: BookMonth; onClose: () => void }) {
  const ref = useSheet(onClose);
  const t = totals(month.lines);
  const sample = line.source !== 'Rentvine' || !portfolio.real;
  return (
    <div className="mx-scrim is-doc" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="mx-doc" role="dialog" aria-modal="true" aria-label={doc.name} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <div className="mx-paper">
          {sample && <span className="mx-watermark" aria-hidden="true">Sample</span>}
          {doc.kind === 'invoice' && (
            <>
              <p className="mx-paper-k">Invoice</p>
              <h3>{doc.name.replace('Invoice, ', '')}</h3>
              <dl className="mx-paper-grid">
                <div><dt>Bill to</dt><dd>Westrom Group, for {portfolio.name}</dd></div>
                <div><dt>Property</dt><dd>{line.home}</dd></div>
                <div><dt>Date</dt><dd>{fmtDate(line.date)}</dd></div>
              </dl>
              <table><tbody><tr><td>{line.label}</td><td>{money(line.cents, { cents: true })}</td></tr></tbody><tfoot><tr><td>Total</td><td>{money(line.cents, { cents: true })}</td></tr></tfoot></table>
              <span className="mx-stamp">Paid {fmtDate(line.date, { month: 'short', day: 'numeric' })}</span>
            </>
          )}
          {doc.kind === 'photos' && (
            <>
              <p className="mx-paper-k">Photos</p>
              <h3>{line.label}</h3>
              <div className="mx-photos"><figure><span className="is-before" /><figcaption>Before</figcaption></figure><figure><span className="is-after" /><figcaption>After</figcaption></figure></div>
            </>
          )}
          {doc.kind === 'lease' && (
            <>
              <p className="mx-paper-k">Residential lease</p>
              <h3>{line.home}</h3>
              <p>Tenant: {line.who ?? 'on file'} (names are kept off this page)</p>
              <p className="mx-hl"><b>Rent:</b> {money(line.kind === 'rent' ? line.cents : 0)} a month, due on the 1st. A late fee applies from the 6th.</p>
            </>
          )}
          {doc.kind === 'agreement' && (
            <>
              <p className="mx-paper-k">Management agreement</p>
              <h3>{portfolio.name}</h3>
              <p><b>Section 4. Management fee.</b></p>
              <p className="mx-hl">Westrom Group is paid 10% of the rent it collects, taken when the rent is collected. No fee is charged on late fees or on months with no rent.</p>
            </>
          )}
          {doc.kind === 'statement' && (
            <>
              <p className="mx-paper-k">Owner statement</p>
              <h3>{fmtMonth(month.month, true)}</h3>
              <table>
                <tbody>
                  <tr><td>Came in</td><td>{money(t.inCents, { cents: true })}</td></tr>
                  <tr><td>Westrom's fee</td><td>−{money(t.feeCents, { cents: true })}</td></tr>
                  <tr><td>Repairs</td><td>−{money(t.repairCents, { cents: true })}</td></tr>
                </tbody>
                <tfoot><tr><td>Paid to you</td><td>{money(t.paidCents, { cents: true })}</td></tr></tfoot>
              </table>
            </>
          )}
        </div>
        <p className="mx-doc-note">{sample ? 'Sample document for this demo. On your real page this opens the original file.' : 'The original file, as recorded.'}</p>
      </div>
    </div>
  );
}

/* ---------------- Propertyware → Rentvine ---------------- */

function HandoverSheet({ before, after, onClose }: { before: BookMonth; after: BookMonth; onClose: () => void }) {
  const ref = useSheet(onClose);
  const same = before.closingCents !== null && before.closingCents === after.openingCents;
  return (
    <div className="mx-scrim" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="mx-sheet is-wide" role="dialog" aria-modal="true" aria-label="Propertyware to Rentvine" onClick={(e) => e.stopPropagation()}>
        <span className="mx-sheet-grip" aria-hidden="true" />
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <p className="mx-sheet-k">The move to Rentvine</p>
        <h3 className="mx-sheet-title">Nothing lost in between.</h3>
        <div className="mx-hand">
          <div className="mx-hand-card is-propertyware">
            <span className="mx-source is-propertyware">Propertyware</span>
            <p>{fmtMonth(before.month, true)} closed with</p>
            <b>{before.closingCents !== null ? money(before.closingCents, { cents: true }) : '—'}</b>
          </div>
          <span className={`mx-hand-eq${same ? ' is-ok' : ''}`} aria-label={same ? 'equal' : 'differs'}>{same ? <Check size={20} aria-hidden="true" /> : '≠'}</span>
          <div className="mx-hand-card is-rentvine">
            <span className="mx-source is-rentvine">Rentvine</span>
            <p>{fmtMonth(after.month, true)} opened with</p>
            <b>{after.openingCents !== null ? money(after.openingCents, { cents: true }) : '—'}</b>
          </div>
        </div>
        <p className="mx-sheet-body">
          {same
            ? 'Every month up to October is read from Westrom\'s copy of Propertyware; every month from November from Rentvine. The money you had with us carried over exactly.'
            : 'The two balances do not match yet. The difference will be listed here entry by entry once the Propertyware copy is complete.'}
        </p>
      </div>
    </div>
  );
}

/* ---------------- Proof pack (printed to PDF) ---------------- */

function ProofPack({ portfolio, month }: { portfolio: Portfolio; month: BookMonth }) {
  const t = totals(month.lines);
  return (
    <div className="mx-print">
      <h1>{portfolio.name}: {fmtMonth(month.month, true)}</h1>
      <p>Recorded in {month.source}. Prepared {fmtDate(new Date().toISOString().slice(0, 10))}.</p>
      <table>
        <tbody>
          {month.openingCents !== null && <tr><td>Started with</td><td>{money(month.openingCents, { cents: true })}</td></tr>}
          <tr><td>Came in</td><td>{money(t.inCents, { cents: true })}</td></tr>
          <tr><td>Westrom's fee</td><td>−{money(t.feeCents, { cents: true })}</td></tr>
          <tr><td>Repairs</td><td>−{money(t.repairCents, { cents: true })}</td></tr>
          <tr><td>Paid to you</td><td>−{money(t.paidCents, { cents: true })}</td></tr>
          {month.closingCents !== null && <tr><td>Ended with</td><td>{money(month.closingCents, { cents: true })}</td></tr>}
        </tbody>
      </table>
      <h2>Every line</h2>
      {month.lines.map((l) => (
        <section key={l.id}>
          <h3>{fmtDate(l.date)} · {l.label} · {l.sign > 0 ? '+' : '−'}{money(l.cents, { cents: true })}</h3>
          <p>{l.source}{l.ref ? `, entry #${l.ref}` : ''}{l.home ? ` · ${l.home}` : ''}</p>
          <ul>{l.trail.map((s, i) => <li key={i}>{s.date ? `${fmtDate(s.date)}: ` : ''}{s.title}{s.detail ? ` (${s.detail})` : ''}</li>)}</ul>
          {l.docs.length > 0 && <p>Documents: {l.docs.map((d) => d.name).join(', ')}</p>}
        </section>
      ))}
    </div>
  );
}
