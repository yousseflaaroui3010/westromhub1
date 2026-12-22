import { ArrowUpRight, CalendarClock, Globe, Info, Mail, Phone } from 'lucide-react';
import type { Portfolio } from '../data';
import { clock, fmtDate, money } from '../ui';
import { TAD, protestBy } from './HomeFacts';
import { COUNTIES } from '../../lib/constants';
import { BROKER_DISCLAIMER, INSURANCE_BROKERS, POLICY_CHECKS, PROTEST_COMPANIES, TAX_YEAR, taxPhase } from '../../lib/resources';
import { MonthList, type Item } from './areas';

const HELLO = 'info@westromgroup.com';

/** The appraisal districts of the owner's own homes first (matched on the county's name), then every other one. */
function splitCounties(portfolio: Portfolio) {
  const named = portfolio.homes.map((h) => (h.county ?? '').toLowerCase()).filter(Boolean);
  const isMine = (name: string) => {
    const word = name.toLowerCase().split(' ')[0];
    return word !== 'other' && named.some((c) => c.includes(word));
  };
  return { mine: COUNTIES.filter((c) => isMine(c.name)), others: COUNTIES.filter((c) => !isMine(c.name)) };
}

/**
 * Resources: who to call about property taxes and insurance, and when to protest.
 * The same contacts as the hub's /taxes and /insurance pages (src/lib/resources.ts),
 * laid out for an owner who is already signed in.
 */
export function ResourcesArea({ portfolio }: { portfolio: Portfolio }) {
  const today = clock(portfolio);
  const now = taxPhase(today);
  const at = TAX_YEAR.findIndex((t) => t.key === now);
  const { mine, others } = splitCounties(portfolio);
  const iso = today.toISOString().slice(0, 10);
  const dates: Item[] = portfolio.keyDates
    .filter((k) => (k.kind === 'tax' || k.kind === 'insurance') && k.date >= iso)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((k, i) => ({ id: `r-${i}`, date: k.date, title: k.title, body: k.detail, kind: k.kind, href: k.href, right: <CalendarClock size={16} aria-hidden="true" /> }));

  const valued = portfolio.homes.filter((h) => h.tax);
  const by = protestBy(portfolio);

  return (
    <div className="mx-res">
      <nav className="mx-res-jump" aria-label="On this page">
        <a href="#res-when">When to protest</a>
        <a href="#res-taxes">Taxes: who to contact</a>
        <a href="#res-insurance">Insurance: who to contact</a>
      </nav>

      <section className="mx-res-sec" aria-labelledby="res-when">
        <p className="mx-answer-k">Property taxes</p>
        <h3 className="mx-res-h" id="res-when">When to protest</h3>
        <p className="mx-res-lede">
          Every Texas rental goes through the same year. The window that matters is <strong>April to May 15</strong>: your
          appraisal notice arrives, and you have until May 15 (or 30 days after it was mailed, whichever is later) to protest.
          {by && <> Your next date is <strong>{fmtDate(by, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</strong>{by.slice(8) !== '15' && ', because the 15th falls on a weekend'}.</>}
        </p>
        {valued.length > 0 && (
          <div className="mx-res-values">
            <h4 className="mx-res-sub">What the county says your {valued.length === 1 ? 'home is' : 'homes are'} worth</h4>
            <ul>
              {valued.map((h) => <li key={h.id}><span>{h.address}<small>{h.city}</small></span><b>{money(h.tax!.valueCents)}</b><small>{h.tax!.year}</small></li>)}
            </ul>
            <a className="mx-link" href={TAD} target="_blank" rel="noopener noreferrer">From the Tarrant Appraisal District <ArrowUpRight size={14} aria-hidden="true" /></a>
          </div>
        )}
        <ol className="mx-res-year">
          {TAX_YEAR.map((t, i) => {
            const state = t.key === now ? 'is-now' : now !== 'due' && i < at ? 'is-past' : '';
            return (
              <li key={t.key} className={state} style={{ ['--i' as string]: i }} aria-current={t.key === now ? 'step' : undefined}>
                <span className="mx-res-when">{t.when}{t.key === now && <em>Now</em>}</span>
                <b>{t.title}</b>
                <span>{t.body}</span>
              </li>
            );
          })}
        </ol>
        <a className="mx-btn" href="/taxes" target="_blank" rel="noopener noreferrer">
          Check my appraisal notice <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </section>

      {dates.length > 0 && (
        <section className="mx-res-sec" aria-labelledby="res-dates">
          <p className="mx-answer-k">Your homes</p>
          <h3 className="mx-res-h" id="res-dates">Your next tax and insurance dates</h3>
          <MonthList items={dates} upcoming={today} />
        </section>
      )}

      <section className="mx-res-sec" aria-labelledby="res-taxes">
        <p className="mx-answer-k">Property taxes</p>
        <h3 className="mx-res-h" id="res-taxes">Who to contact about taxes</h3>
        <div className="mx-res-grid">
          <article className="mx-res-card">
            <p className="mx-paper-k">{mine.length ? `Your ${mine.length === 1 ? 'county' : 'counties'}` : 'Your appraisal district'}</p>
            <h4>Do it yourself, free</h4>
            <p>File your protest with the appraisal district of the county your home is in. Most counties take it online.</p>
            <ul className="mx-res-links">
              {(mine.length ? mine : COUNTIES.filter((c) => c.name === 'Other (Texas)')).map((c) => (
                <li key={c.name}>
                  <a href={c.url} target="_blank" rel="noopener noreferrer">
                    <span><b>{c.name}</b><small>{c.description}</small></span>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </article>
          <article className="mx-res-card">
            <p className="mx-paper-k">Hire a protest firm</p>
            <h4>They handle everything</h4>
            <p>Typically 20–35% of your tax savings, and only if they win. No upfront cost.</p>
            <ul className="mx-res-links">
              {PROTEST_COMPANIES.map((c) => (
                <li key={c.name}>
                  <a href={c.website} target="_blank" rel="noopener noreferrer">
                    <span><b>{c.name}</b></span>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </article>
        </div>
        {others.length > 0 && (
          <details className="mx-res-more">
            <summary>Other appraisal districts</summary>
            <ul className="mx-res-links">
              {others.map((c) => (
                <li key={c.name}>
                  <a href={c.url} target="_blank" rel="noopener noreferrer">
                    <span><b>{c.name}</b><small>{c.description}</small></span>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="mx-res-sec" aria-labelledby="res-insurance">
        <p className="mx-answer-k">Insurance</p>
        <h3 className="mx-res-h" id="res-insurance">Who to contact about insurance</h3>
        <p className="mx-res-lede">
          A good time to shop your policy is a few weeks before it renews. Send a broker your current declarations page and
          ask if they can beat it.
        </p>
        <div className="mx-res-grid">
          {INSURANCE_BROKERS.map((b) => (
            <article key={b.email} className="mx-res-card">
              <p className="mx-paper-k">{b.agency}</p>
              <h4>{b.name}</h4>
              <p>{b.about}</p>
              <ul className="mx-res-contact">
                <li><Mail size={15} aria-hidden="true" /><a href={`mailto:${b.email}`}>{b.email}</a></li>
                <li><Phone size={15} aria-hidden="true" />Contact for phone number</li>
                <li>
                  <Globe size={15} aria-hidden="true" />
                  {b.website ? <a href={b.website.href} target="_blank" rel="noopener noreferrer">{b.website.label}</a> : 'Contact for website'}
                </li>
              </ul>
            </article>
          ))}
        </div>
        <p className="mx-res-note"><Info size={15} aria-hidden="true" /><span><b>Disclaimer:</b> {BROKER_DISCLAIMER}</span></p>

        <h4 className="mx-res-sub">What to check in your policy</h4>
        <ul className="mx-res-checks">
          {POLICY_CHECKS.map((c) => <li key={c.title}><b>{c.title}</b><span>{c.body}</span></li>)}
        </ul>
        <a className="mx-btn is-quiet" href="/insurance" target="_blank" rel="noopener noreferrer">
          Review my policy <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </section>

      <footer className="mx-res-foot">
        <p>Questions? Email us at <a href={`mailto:${HELLO}`}>{HELLO}</a>.</p>
        <p>
          This is general information, not tax, legal or insurance advice. Westrom Group does not file protests or take
          action on behalf of owners; please consult a qualified professional for your situation.
        </p>
      </footer>
    </div>
  );
}
