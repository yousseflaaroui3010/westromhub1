import { useMemo, useState } from 'react';
import { BadgeCheck, ChevronDown, FileSearch } from 'lucide-react';
import type { Entry, ExplainedMonth, Portfolio } from './data';
import { fmtDate, fmtMonth, money, Reveal } from './ui';

/*
 * "Your statements, explained" (owner, 2026-12-01): every month in plain
 * words, every line with the entry it came from, because owners sometimes ask
 * for proof. Real portfolios read Rentvine's entries (and, before November
 * 2026, the Propertyware archive once it is wired); the demo derives sample
 * lines from its invented months. Nothing here is computed by AI: the words
 * are filled in from the numbers, which must add up.
 */

const ORDER: Entry['kind'][] = ['rent', 'other', 'owner in', 'fee', 'bill', 'deposit', 'paid'];
const signed = (e: Entry) => e.sign * e.amountCents;
const sum = (es: Entry[], kinds: Entry['kind'][]) => es.filter((e) => kinds.includes(e.kind)).reduce((s, e) => s + signed(e), 0);
const listAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** Lower-case the first letter for mid-sentence use, unless it starts an acronym (HVAC). */
const inline = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const day = (iso: string) => fmtDate(iso, { month: 'short', day: 'numeric' });

/** Sample lines for the demo portfolios, from their invented months (rent, fee, repairs, payout). */
function demoMonths(p: Portfolio): ExplainedMonth[] {
  const homes = p.homes.map((h) => h.address);
  return p.ledger.map((m) => {
    const entries: Entry[] = [];
    const share = homes.length ? Math.round(m.rentCents / homes.length) : m.rentCents;
    homes.forEach((home, i) => entries.push({ date: `${m.month}-0${3 + (i % 5)}`, kind: 'rent', sign: 1, amountCents: i === homes.length - 1 ? m.rentCents - share * (homes.length - 1) : share, home, label: 'Rent collected', source: 'Sample', ref: null }));
    if (m.feesCents) entries.push({ date: `${m.month}-08`, kind: 'fee', sign: -1, amountCents: m.feesCents, home: null, label: "Westrom's management fee", source: 'Sample', ref: null });
    if (m.repairsCents) entries.push({ date: `${m.month}-12`, kind: 'bill', sign: -1, amountCents: m.repairsCents, home: homes[0] ?? null, label: 'HVAC service visit', source: 'Sample', ref: null });
    if (m.paidCents) entries.push({ date: `${m.month}-15`, kind: 'paid', sign: -1, amountCents: m.paidCents, home: null, label: 'Paid to you', source: 'Sample', ref: null });
    return { month: m.month, entries };
  });
}

/** The month in plain words, built from its lines only. */
function story(month: string, es: Entry[]): string[] {
  const out: string[] = [];
  const rent = es.filter((e) => e.kind === 'rent' && e.sign > 0);
  const rentIn = sum(es, ['rent']);
  const homes = [...new Set(rent.map((e) => e.home).filter(Boolean) as string[])];
  if (rentIn > 0) out.push(`${money(rentIn)} in rent came in${homes.length === 1 ? ` for ${homes[0]}` : homes.length > 1 ? ` from ${homes.length} homes` : ''}${rent.length ? `, first on ${day(rent[0].date)}` : ''}.`);
  else out.push(`No rent came in during ${fmtMonth(month, true)}.`);
  const other = sum(es, ['other']);
  if (other > 0) out.push(`Tenants also paid ${money(other)} in other charges.`);
  const added = sum(es, ['owner in']);
  if (added > 0) out.push(`You added ${money(added)} to your account.`);
  const fee = -sum(es, ['fee']);
  if (fee > 0) out.push(`Westrom's management fee was ${money(fee)}${rentIn > 0 ? ` (${Math.round((fee / rentIn) * 100)}% of the rent)` : ''}.`);
  const bills = es.filter((e) => e.kind === 'bill' && e.sign < 0).sort((a, b) => b.amountCents - a.amountCents);
  if (bills.length) {
    const named = bills.slice(0, 3).map((b) => `${inline(b.label)} (${money(b.amountCents)})`);
    out.push(`Repairs and bills came to ${money(-sum(es, ['bill']))}: ${listAnd(named)}${bills.length > 3 ? `, and ${bills.length - 3} more` : ''}.`);
  } else out.push('There were no repairs or bills.');
  const paid = es.filter((e) => e.kind === 'paid' && e.sign < 0);
  if (paid.length) out.push(`${money(-sum(es, ['paid']))} was paid to you on ${listAnd(paid.map((p) => day(p.date)))}.`);
  const kept = es.reduce((s, e) => s + signed(e), 0);
  if (kept > 0) out.push(`${money(kept)} stayed in your account, for upcoming bills or next month's payout.`);
  else if (kept < 0) out.push(`${money(-kept)} came from money already in your account to cover the month.`);
  return out;
}

export function StatementsChapter({ portfolio }: { portfolio: Portfolio }) {
  const months = useMemo(() => {
    const all = portfolio.explained ?? (portfolio.real ? [] : demoMonths(portfolio));
    return all.filter((m) => m.entries.length > 0).reverse(); // newest first
  }, [portfolio]);
  const [sel, setSel] = useState(0);
  const [proof, setProof] = useState<number | null>(null);
  if (months.length === 0) return null;
  const m = months[Math.min(sel, months.length - 1)];
  const es = [...m.entries].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.date.localeCompare(b.date));
  const rentIn = sum(es, ['rent', 'other', 'owner in']);
  const fee = -sum(es, ['fee']);
  const bills = -sum(es, ['bill', 'deposit']);
  const paid = -sum(es, ['paid']);
  const kept = rentIn - fee - bills - paid;
  const scale = Math.max(1, rentIn, fee + bills + paid + Math.max(0, kept));
  const sample = es.some((e) => e.source === 'Sample');

  return (
    <section id="explained" data-tone="paper" className="pf-chapter pf-explain">
      <Reveal className="pf-chapter-in">
        <p className="pf-kicker">Your statements, explained</p>
        <h2 className="pf-title">Where every dollar went in <em>{fmtMonth(m.month, true)}</em>.</h2>

        <div className="pf-explain-months" role="tablist" aria-label="Month">
          {months.slice(0, 12).map((x, i) => (
            <button key={x.month} type="button" role="tab" aria-selected={x.month === m.month} className={x.month === m.month ? 'is-on' : ''}
              onClick={() => { setSel(i); setProof(null); }}>
              {fmtMonth(x.month)}
            </button>
          ))}
        </div>

        <div className="pf-explain-grid">
          <div>
            <div className="pf-explain-story">
              {story(m.month, m.entries).map((line) => <p key={line}>{line}</p>)}
            </div>
            <div className="pf-waterfall" aria-label="How the month adds up">
              {[
                { label: 'Came in', cents: rentIn, cls: 'in' },
                { label: "Westrom's fee", cents: -fee, cls: 'out' },
                { label: 'Repairs and bills', cents: -bills, cls: 'out' },
                { label: 'Paid to you', cents: -paid, cls: 'paid' },
              ].filter((r) => r.cents !== 0).map((r) => (
                <div key={r.label} className={`pf-wf-row is-${r.cls}`}>
                  <span className="pf-wf-label">{r.label}</span>
                  <span className="pf-wf-bar"><i style={{ width: `${(Math.abs(r.cents) / scale) * 100}%` }} /></span>
                  <span className="pf-wf-amt">{r.cents > 0 ? '' : '− '}{money(Math.abs(r.cents))}</span>
                </div>
              ))}
              <p className="pf-wf-check">
                <BadgeCheck size={16} aria-hidden="true" />
                {money(rentIn)} − {money(fee)} − {money(bills)} − {money(paid)} = <b>{money(kept)}</b> {kept >= 0 ? 'stayed in your account' : 'from your account'}. It adds up.
              </p>
            </div>
          </div>

          <div>
            <p className="pf-kicker">Every line, with its proof</p>
            <ul className="pf-lines">
              {es.map((e, i) => (
                <li key={`${e.ref ?? i}-${e.date}-${i}`}>
                  <div className="pf-line">
                    <span className="pf-line-date">{day(e.date)}</span>
                    <span className="pf-line-what">{e.label}{e.home && e.kind !== 'paid' && e.kind !== 'fee' ? <small>{e.home}</small> : null}</span>
                    <span className={`pf-line-amt${e.sign > 0 ? ' is-in' : ''}`}>{e.sign > 0 ? '+' : '−'}{money(e.amountCents)}</span>
                    <button type="button" className="pf-line-proof" aria-expanded={proof === i} onClick={() => setProof(proof === i ? null : i)}>
                      <FileSearch size={14} aria-hidden="true" /> Proof <ChevronDown size={13} aria-hidden="true" className={proof === i ? 'is-up' : ''} />
                    </button>
                  </div>
                  {proof === i && (
                    <dl className="pf-line-source">
                      <div><dt>Recorded in</dt><dd>{e.source === 'Sample' ? 'Sample data (demo)' : e.source}</dd></div>
                      <div><dt>Entry</dt><dd>{e.ref ? `#${e.ref}` : e.source === 'Sample' ? '—' : 'number shown after the next refresh'}</dd></div>
                      <div><dt>Posted</dt><dd>{fmtDate(e.date)}</dd></div>
                      <div><dt>Amount</dt><dd>{money(e.amountCents, { cents: true })}</dd></div>
                    </dl>
                  )}
                </li>
              ))}
            </ul>
            <p className="pf-muted pf-explain-note">
              {sample ? 'Sample lines for this demo. ' : ''}
              From November 2026 the lines come from Rentvine. Earlier months come from Propertyware, kept in Westrom's archive, and appear here as it is completed.
            </p>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
