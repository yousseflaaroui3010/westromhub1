import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, MapPin } from 'lucide-react';
import { HouseArt } from '../HouseArt';
import { reducedMotion } from '../ui';
import { LeadCard } from './LeadCard';
import type { LeadStage } from './desk';
import { LeadExtras } from './LeadExtras';
import { LEADS, findAddress, forget, openedBy, type Lead } from './lead';
import './lead.css';
import './desk.css';

/** Invented, as LeadSimple would say it. */
const STAGES: LeadStage[] = [{ stage: 'Working', state: 'active', lastContact: '2026-11-13', link: null }, { stage: 'Working - Slow Burn Lead', state: 'active', lastContact: '2026-10-28', link: null }, { stage: 'New Lead', state: 'active', lastContact: null, link: null }];

const STEPS = ['County record', 'Picture', 'Nearby rents', 'Page ready'];

/** What Westrom sees: make a page from an address, and who opened what. */
export function JonSide({ onOpen }: { onOpen: (lead: string, index: number) => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const on = () => setNow(Date.now());
    window.addEventListener('storage', on);
    window.addEventListener('focus', on);
    const id = window.setInterval(on, 20_000);
    return () => { window.removeEventListener('storage', on); window.removeEventListener('focus', on); window.clearInterval(id); };
  }, []);
  const rows = LEADS.map((lead) => ({ lead, log: openedBy(lead.key) })).sort((a, b) => (b.log.at(-1)?.t ?? 0) - (a.log.at(-1)?.t ?? 0));
  return (
    <main className="lx-jon" data-tone="paper" id="top">
      <p className="mx-hello">What Jon sees</p>
      <h1 className="mx-headline">One address, <em>one page.</em></h1>
      <Maker onOpen={onOpen} />
      <h2 className="mx-group-head">Who opened what</h2>
      <ul className="lx-leads">{rows.map(({ lead, log }) => (
        <LeadCard key={lead.key} name={lead.name} line={lead.homes.map((h) => h.home.address).join(' · ')} log={log} now={now} stage={STAGES[LEADS.indexOf(lead)]}>
          <LeadExtras name={lead.name} report={lead.report} video={lead.video ? { site: 'loom', id: 'sample', added: '2026-11-13' } : null} see={lead.report?.href} />
          <div className="lx-lead-foot">
            <button type="button" className="mx-btn" onClick={() => onOpen(lead.key, 0)}>Open their page <ArrowRight size={16} aria-hidden="true" /></button>
            {log.length > 0 && <button type="button" className="mx-link" onClick={() => { forget(lead.key); setNow(Date.now()); }}>Start over</button>}
          </div>
        </LeadCard>
      ))}</ul>
    </main>
  );
}

function Maker({ onOpen }: { onOpen: (lead: string, index: number) => void }) {
  const [q, setQ] = useState('');
  const [making, setMaking] = useState<{ lead: Lead; index: number; step: number } | null>(null);
  const [miss, setMiss] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const make = (text: string) => {
    const hit = findAddress(text);
    setMiss(!hit);
    if (!hit) return;
    if (reducedMotion()) { onOpen(hit.lead.key, hit.index); return; }
    const next = (step: number) => {
      setMaking({ ...hit, step });
      timer.current = window.setTimeout(() => (step < STEPS.length ? next(step + 1) : onOpen(hit.lead.key, hit.index)), step < STEPS.length ? 650 : 500);
    };
    next(0);
  };
  const h = making?.lead.homes[making.index].home;
  return (
    <div className="lx-maker">
      <form className="lx-ask" onSubmit={(e: FormEvent) => { e.preventDefault(); make(q); }}>
        <MapPin size={20} aria-hidden="true" />
        <label className="mx-sr" htmlFor="lx-addr">Address</label>
        <input id="lx-addr" value={q} onChange={(e) => { setQ(e.target.value); setMiss(false); }} placeholder="Type the lead’s address" autoComplete="off" disabled={!!making} />
        <button type="submit" className="mx-btn" disabled={!q.trim() || !!making}>Make the page</button>
      </form>
      {making && h ? (
        <div className="lx-making" role="status">
          <span className={`lx-making-pic is-${Math.min(making.step, 4)}`}><HouseArt style={h.style} palette={h.palette} /></span>
          <ol>{STEPS.map((s, i) => <li key={s} className={i < making.step ? 'is-done' : i === making.step ? 'is-now' : ''}><i>{i < making.step && <Check size={13} strokeWidth={3} aria-hidden="true" />}</i>{s}</li>)}</ol>
        </div>
      ) : (
        <p className="lx-try"><span role="status">{miss ? 'The demo knows three invented homes. Try' : 'Try'}</span>
          {LEADS.flatMap((l) => l.homes).map((x) => <button key={x.home.id} type="button" onClick={() => { setQ(x.home.address); make(x.home.address); }}>{x.home.address}</button>)}
        </p>
      )}
    </div>
  );
}
