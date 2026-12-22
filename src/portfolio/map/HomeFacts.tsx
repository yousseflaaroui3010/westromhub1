import { useState } from 'react';
import { ArrowUpRight, ChevronDown, Landmark, MapPin } from 'lucide-react';
import type { Permission } from '../access';
import type { Home, Portfolio } from '../data';
import { NearRents } from '../NearRents';
import { place } from '../near';
import { fmtDate, money } from '../ui';
import { COUNTIES } from '../../lib/constants';

export const TAD = COUNTIES.find((c) => c.name === 'Tarrant County')!.searchUrl;

/** The next day a protest must be in, from the portfolio's own dates. */
export const protestBy = (p: Portfolio) => p.keyDates.find((k) => k.kind === 'tax' && /protest/i.test(k.title))?.date ?? null;

/** What the county says a home is worth, and, while it is empty, what our homes nearby rent for. */
export function HomeFacts({ home, portfolio, perms }: { home: Home; portfolio: Portfolio; perms: ReadonlySet<Permission> }) {
  const [open, setOpen] = useState(false);
  const by = protestBy(portfolio);
  const near = perms.has('market:view') ? home.near?.homes ?? [] : [];
  const rent = home.near?.rentCents || null;
  const rents = near.map((n) => n.rentCents);
  const where = place(rent, near);
  const sizes = `${near.length} homes we look after nearby, close in size`;
  if (!home.tax && near.length < 3) return null;
  return (
    <div className="mx-facts">
      {near.length >= 3 && (
        <section className="mx-fact" aria-label="Rents nearby">
          <p className="mx-fact-k"><MapPin size={14} aria-hidden="true" /> Homes nearby rent for</p>
          <p className="mx-fact-big">{money(Math.min(...rents))} to {money(Math.max(...rents))}</p>
          <p className="mx-fact-sub">{rent && where ? <>Yours, at <b>{money(rent)}</b>, is {where}.</> : `${sizes}.`}</p>
          <button type="button" className="mx-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide them' : `See the ${near.length} homes`} <ChevronDown size={14} aria-hidden="true" /></button>
        </section>
      )}
      {home.tax && (
        <section className="mx-fact" aria-label="County value">
          <p className="mx-fact-k"><Landmark size={14} aria-hidden="true" /> County value, {home.tax.year}</p>
          <p className="mx-fact-big">{money(home.tax.valueCents)}</p>
          {by && <p className="mx-fact-sub">Next protest: by <b>{fmtDate(by, { month: 'long', day: 'numeric', year: 'numeric' })}</b>, or 30 days after the county sends your notice, if later.</p>}
          <a className="mx-link" href={TAD} target="_blank" rel="noopener noreferrer">{portfolio.real ? `Account ${home.tax.account} on tad.org` : 'Tarrant Appraisal District'} <ArrowUpRight size={14} aria-hidden="true" /></a>
        </section>
      )}
      {open && near.length >= 3 && <div className="mx-fact-chart"><NearRents near={near} mine={{ sqft: home.near!.sqft, rentCents: rent }} title={sizes} /></div>}
    </div>
  );
}
