import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, CircleHelp, FileText, House, MapPin, Phone, Tag, UserRound } from 'lucide-react';
import { HouseArt } from '../HouseArt';
import { reducedMotion } from '../ui';
import { LEADS, callNote, findAddress, forget, openedBy, type Lead, type Opened } from './lead';
import './lead.css';

const ICON = { page: House, paper: FileText, price: Tag, question: CircleHelp, person: UserRound, fact: Check } as const;
const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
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
    <section className="lx-jon" data-tone="paper" id="top">
      <p className="mx-hello">What Jon sees</p>
      <h1 className="mx-headline">One address, <em>one page.</em></h1>
      <Maker onOpen={onOpen} />
      <h2 className="mx-group-head">Who opened what</h2>
      <ul className="lx-leads">{rows.map(({ lead, log }) => <LeadRow key={lead.key} lead={lead} log={log} now={now} onOpen={onOpen} onForget={() => { forget(lead.key); setNow(Date.now()); }} />)}</ul>
    </section>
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
        <p className="lx-try">{miss ? 'The demo knows three invented homes. Try ' : 'Try '}
          {LEADS.flatMap((l) => l.homes).map((x) => <button key={x.home.id} type="button" onClick={() => { setQ(x.home.address); make(x.home.address); }}>{x.home.address}</button>)}
        </p>
      )}
    </div>
  );
}

function LeadRow({ lead, log, now, onOpen, onForget }: { lead: Lead; log: Opened[]; now: number; onOpen: (lead: string, index: number) => void; onForget: () => void }) {
  const last = log.at(-1);
  const warm = !!last && now - last.t < 10 * 60_000;
  return (
    <li className={`lx-lead${warm ? ' is-warm' : ''}`}>
      <div className="lx-lead-head">
        <span><b>{lead.name}</b><small>{lead.homes.map((h) => h.home.address).join(' · ')}</small></span>
        <em>{warm ? <><Phone size={14} aria-hidden="true" /> Call now</> : last ? `${ago(last.t, now)} ago` : 'Not opened'}</em>
      </div>
      <p className="lx-note">{callNote(log)}</p>
      {log.length > 0 && (
        <ol className="lx-log">
          {log.slice(-6).reverse().map((o) => { const Icon = ICON[o.kind]; return <li key={`${o.t}-${o.key}`}><Icon size={15} aria-hidden="true" /><span>{o.label}</span><time>{ago(o.t, now)}</time></li>; })}
        </ol>
      )}
      <div className="lx-lead-foot">
        <button type="button" className="mx-btn" onClick={() => onOpen(lead.key, 0)}>Open their page <ArrowRight size={16} aria-hidden="true" /></button>
        {log.length > 0 && <button type="button" className="mx-link" onClick={onForget}>Start over</button>}
      </div>
    </li>
  );
}
