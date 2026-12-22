import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Copy, MapPin } from 'lucide-react';
import { call } from '../api';
import { Frame, type MenuItem } from '../Frame';
import { fmtDate, money } from '../ui';
import { LeadCard } from './LeadCard';
import type { Opened, Speed } from './lead';
import '../map/map.css';
import './lead.css';

/*
 * Westrom's side of the lead pages (staff only): make a page from an address,
 * see who opened what, and what to know before calling.
 */

interface Place { address: string; city: string; zip: string }
interface CountyHome { account: string; address: string; city: string | null; owner: string; sqft: number | null; yearBuilt: number | null; pool: boolean | null }
interface Look { place: Place; countySays: 'found' | 'several' | 'none' | 'off'; homes: CountyHome[] }
interface Prices { fast: Speed | null; wait: Speed | null; nearby: { street: string; rentCents: number; sqft: number | null; beds: number | null }[] }
interface Sheet { owner: string | null; ownerAddress: string | null; livesThere: boolean | null; homestead: boolean | null; deed: string | null; otherCount: number | null; others: string[] }
interface LeadRow {
  id: string; token: string; name: string; email: string | null; status: 'draft' | 'open' | 'expired'; until: string; opened: Opened[];
  homes: (Place & { beds: number | null; sqft: number | null; yearBuilt: number | null; valueCents: number | null; fast: Speed; wait: Speed; nearby: number; sheet: Sheet | null; questions: string[] })[];
}

const linkOf = (token: string) => `${window.location.origin}/portfolio/lead/${token}`;

export function LeadsDesk({ who, menu }: { who: { name: string; role?: string }; menu: MenuItem[] }) {
  const [leads, setLeads] = useState<LeadRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    const r = await call<{ leads: LeadRow[] }>('/leads');
    if (r.ok) { setLeads(r.data.leads); setError(null); } else setError(r.error);
    setNow(Date.now());
  }, []);
  useEffect(() => {
    const first = window.setTimeout(() => void load());
    const id = window.setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    window.addEventListener('focus', load);
    return () => { window.clearTimeout(first); window.clearInterval(id); window.removeEventListener('focus', load); };
  }, [load]);
  useEffect(() => { document.title = 'Leads · Westrom Group'; }, []);
  const lastLook = (l: LeadRow) => l.opened.at(-1)?.t ?? 0;

  return (
    <Frame label="Leads" who={who} menu={menu} watchKey={String(leads?.length)}>
      <section className="lx-jon" data-tone="paper" id="top">
        <h1 className="mx-headline">One address, <em>one page.</em></h1>
        <Maker leads={leads ?? []} onMade={load} />
        {error && <p className="pf-alert" role="alert">{error}</p>}
        {leads && leads.length > 0 && (
          <>
            <h2 className="mx-group-head">Who opened what</h2>
            <ul className="lx-leads">{[...leads].sort((a, b) => Number(b.status === 'draft') - Number(a.status === 'draft') || lastLook(b) - lastLook(a)).map((l) => <Row key={l.id} lead={l} now={now} onChanged={load} />)}</ul>
          </>
        )}
      </section>
    </Frame>
  );
}

/* ---------------- One lead ---------------- */

function CopyLink({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(linkOf(token)); } catch { box.current?.select(); document.execCommand('copy'); }
    setDone(true); window.setTimeout(() => setDone(false), 2500);
  };
  return (
    <span className="lx-copy">
      <label className="mx-sr" htmlFor={`link-${token}`}>The page's link</label>
      <input ref={box} id={`link-${token}`} readOnly value={linkOf(token)} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="mx-btn" onClick={copy}>{done ? <><Check size={16} aria-hidden="true" /> Copied</> : <><Copy size={16} aria-hidden="true" /> Copy the link</>}</button>
    </span>
  );
}

function Row({ lead, now, onChanged }: { lead: LeadRow; now: number; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (body: object) => { const r = await call(`/leads/${lead.id}`, body); if (!r.ok) { setError(r.error); return false; } setError(null); await onChanged(); return true; };
  const state = lead.status === 'draft' ? 'Draft' : lead.status === 'expired' ? 'Link ended' : undefined;
  return (
    <LeadCard name={lead.name} line={lead.homes.map((h) => h.address).join(' · ')} log={lead.opened} now={now} state={state}>
      <details className="lx-call">
        <summary>Before you call</summary>
        {lead.homes.map((h) => (
          <div key={h.address} className="lx-call-home">
            {lead.homes.length > 1 && <h4>{h.address}</h4>}
            <Facts h={h} lead={lead.name} />
          </div>
        ))}
        <h4>Ask</h4>
        <ol>{lead.homes[0].questions.map((q) => <li key={q}>{q}</li>)}</ol>
      </details>
      {(editing || lead.status === 'draft') && (
        <PriceForm key={JSON.stringify(lead.homes.map((h) => [h.address, h.fast, h.wait]))} homes={lead.homes} button={lead.status === 'draft' ? 'Prices are right, open the page' : 'Save the prices'}
          onSave={async (prices) => { if (await change({ prices, ...(lead.status === 'draft' ? { status: 'open' } : {}) })) setEditing(false); }} />
      )}
      {error && <p className="pf-alert" role="alert">{error}</p>}
      <div className="lx-lead-foot">
        {lead.status === 'open' && <CopyLink token={lead.token} />}
        {lead.status === 'expired' && <button type="button" className="mx-btn" onClick={() => void (async () => { if (await change({ status: 'closed' })) await change({ status: 'open' }); })()}>Open it again</button>}
        {lead.status !== 'expired' && <a className="mx-link" href={`/portfolio/lead/${lead.token}`} target="_blank" rel="noopener">See their page</a>}
        {lead.status === 'open' && <button type="button" className="mx-link" onClick={() => setEditing((v) => !v)}>{editing ? 'Cancel' : 'Change the prices'}</button>}
        {sure ? <span className="lx-sure">Their link stops working. <button type="button" className="mx-link" onClick={() => void change({ status: 'closed' })}>Close it</button> <button type="button" className="mx-link" onClick={() => setSure(false)}>Keep it</button></span>
          : <button type="button" className="mx-link" onClick={() => setSure(true)}>Close the page</button>}
      </div>
    </LeadCard>
  );
}

function Facts({ h, lead }: { h: LeadRow['homes'][number]; lead: string }) {
  const s = h.sheet;
  if (!s) return <p>The county file has nothing on this home, so there is no owner or value to check.</p>;
  // The county writes "Last First": does any word of the lead's name appear on the deed?
  const onDeed = lead.toLowerCase().split(/\s+/).some((w) => w.length > 2 && (s.owner ?? '').toLowerCase().includes(w));
  const facts: [string, string][] = [
    ['On the deed', `${s.owner}${onDeed ? '' : ` (not ${lead}: ask who owns it)`}`],
    ['Owned since', s.deed ? fmtDate(s.deed, { month: 'long', year: 'numeric' }) : 'The county does not say'],
    ['Lives', s.livesThere || s.homestead ? 'Likely in this home' : s.ownerAddress ?? 'Not known'],
    ['County value', h.valueCents ? money(h.valueCents) : 'Not known'],
    ['Other homes', s.otherCount ? `${s.otherCount} more in Tarrant County under the same name` : 'None in Tarrant County under the same name'],
  ];
  return (
    <>
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {s.others.length > 0 && <details><summary>See {s.others.length === s.otherCount ? 'them' : `${s.others.length} of them`}</summary><ul>{s.others.map((o) => <li key={o}>{o}</li>)}</ul></details>}
    </>
  );
}

/* ---------------- The two prices ---------------- */

const dollars = (s: Speed | null) => (s ? String(Math.round(s.rentCents / 100)) : '');
const speedOf = (rent: string, days: string): Speed => ({ rentCents: Math.round(Number(rent.replace(/[^\d.]/g, '')) * 100), days: Number(days) });

function PriceFields({ v, on }: { v: Form; on: (p: Partial<Form>) => void }) {
  const one = (name: string, rent: 'fastRent' | 'waitRent', days: 'fastDays' | 'waitDays') => (
    <fieldset className="lx-price">
      <legend>{name}</legend>
      <label>Rent <span><i>$</i><input required inputMode="numeric" value={v[rent]} onChange={(e) => on({ [rent]: e.target.value })} /></span></label>
      <label>Days <span><input required inputMode="numeric" value={v[days]} onChange={(e) => on({ [days]: e.target.value })} /></span></label>
    </fieldset>
  );
  return <div className="lx-prices">{one('Rent it fast', 'fastRent', 'fastDays')}{one('Wait for more', 'waitRent', 'waitDays')}</div>;
}
interface Form { fastRent: string; fastDays: string; waitRent: string; waitDays: string }

/** Every home of a page in one form: one button saves them all. */
function PriceForm({ homes, button, onSave }: { homes: { address: string; fast: Speed; wait: Speed }[]; button: string; onSave: (prices: { index: number; fast: Speed; wait: Speed }[]) => Promise<void> }) {
  const [v, setV] = useState<Form[]>(homes.map(({ fast, wait }) => ({ fastRent: dollars(fast), fastDays: String(fast.days), waitRent: dollars(wait), waitDays: String(wait.days) })));
  return (
    <form className="lx-edit" onSubmit={(e) => { e.preventDefault(); void onSave(v.map((f, index) => ({ index, fast: speedOf(f.fastRent, f.fastDays), wait: speedOf(f.waitRent, f.waitDays) }))); }}>
      {homes.map((h, i) => (
        <div key={h.address}>
          {homes.length > 1 && <h4>{h.address}</h4>}
          <PriceFields v={v[i]} on={(p) => setV(v.map((f, n) => (n === i ? { ...f, ...p } : f)))} />
        </div>
      ))}
      <button className="mx-btn">{button}</button>
    </form>
  );
}

/* ---------------- Making a page ---------------- */

function Maker({ leads, onMade }: { leads: LeadRow[]; onMade: () => Promise<void> }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const [pick, setPick] = useState<CountyHome | null>(null);
  const [made, setMade] = useState<{ token: string; name: string } | null>(null);

  const find = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('Reading the county file'); setError(null); setMade(null); setLook(null); setPick(null);
    const r = await call<Look>('/leads/look', { address: q });
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    setLook(r.data);
    setPick(r.data.countySays === 'found' ? r.data.homes[0] : null);
  };
  return (
    <div className="lx-maker">
      <form className="lx-ask" onSubmit={find}>
        <MapPin size={20} aria-hidden="true" />
        <label className="mx-sr" htmlFor="lx-addr">Address with ZIP</label>
        <input id="lx-addr" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Address, city and ZIP" autoComplete="off" />
        <button className="mx-btn" disabled={!q.trim() || !!busy}>{busy ? 'Looking' : 'Find it'}</button>
      </form>
      <p className="lx-status" role="status">{busy && `${busy}. A few seconds.`}</p>
      {error && <p className="pf-alert" role="alert">{error}</p>}
      {made && <div className="lx-made"><p><Check size={18} aria-hidden="true" /> <b>{made.name}’s page is open.</b> Send them this link.</p><CopyLink token={made.token} /></div>}
      {look?.countySays === 'several' && !pick && (
        <div className="lx-choose">
          <p><b>Which one is it?</b></p>
          {look.homes.map((h) => <button key={h.account} type="button" onClick={() => setPick(h)}><b>{h.address}{h.city && `, ${h.city}`}</b><small>{[h.owner, h.sqft && `${h.sqft.toLocaleString()} sq ft`, h.yearBuilt && `built ${h.yearBuilt}`].filter(Boolean).join(' · ')}</small></button>)}
        </div>
      )}
      {look && (pick || look.countySays === 'none' || look.countySays === 'off') && (
        <Details key={`${look.place.address}${pick?.account ?? ''}`} place={look.place} home={pick} says={look.countySays} leads={leads}
          onDone={async (m) => { setLook(null); setPick(null); setQ(''); setMade(m); await onMade(); }} />
      )}
    </div>
  );
}

function Details({ place, home, says, leads, onDone }: { place: Place; home: CountyHome | null; says: Look['countySays']; leads: LeadRow[]; onDone: (m: { token: string; name: string }) => Promise<void> }) {
  const [whose, setWhose] = useState('');
  const [f, setF] = useState({ name: '', email: '', city: home?.city ?? place.city, beds: '', baths: '', sqft: home?.sqft ? String(home.sqft) : '', yearBuilt: home?.yearBuilt ? String(home.yearBuilt) : '' });
  const [prices, setPrices] = useState<Form>({ fastRent: '', fastDays: '20', waitRent: '', waitDays: '35' });
  const [near, setNear] = useState<Prices['nearby']>([]);
  const [suggested, setSuggested] = useState(false);
  const touched = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Suggest again when the size or the bedrooms change, until a price is typed by hand.
  useEffect(() => {
    if (!Number(f.sqft)) return;
    let live = true;
    const id = window.setTimeout(() => void call<Prices>('/leads/prices', { zip: place.zip, sqft: f.sqft, beds: f.beds }).then((r) => {
      if (!live || !r.ok) return;
      setNear(r.data.nearby);
      const { fast, wait } = r.data;
      if (touched.current || !fast || !wait) return;
      setSuggested(true);
      setPrices({ fastRent: dollars(fast), fastDays: String(fast.days), waitRent: dollars(wait), waitDays: String(wait.days) });
    }), 350);
    return () => { live = false; window.clearTimeout(id); };
  }, [place.zip, f.sqft, f.beds]);

  const make = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const body = { address: home?.address ?? place.address, city: f.city, zip: place.zip, account: home?.account, beds: f.beds, baths: f.baths, sqft: f.sqft, yearBuilt: f.yearBuilt, fast: speedOf(prices.fastRent, prices.fastDays), wait: speedOf(prices.waitRent, prices.waitDays) };
    const to = leads.find((l) => l.id === whose);
    const r = to ? await call(`/leads/${to.id}`, { home: body }) : await call<{ token: string }>('/leads', { name: f.name, email: f.email, home: body });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    await onDone(to ? { token: to.token, name: to.name } : { token: (r.data as { token: string }).token, name: f.name });
  };
  const input = (k: keyof typeof f, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="mx-edit-field"><span>{label}</span><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete="off" {...more} /></label>
  );
  const rents = near.map((n) => n.rentCents);
  return (
    <form className="lx-details" onSubmit={make}>
      <h2 className="lx-h">{home?.address ?? place.address}</h2>
      <p className="lx-muted">{home ? `The county has it under ${home.owner}.` : says === 'none' ? 'The Tarrant County file does not have it, so type what you know.' : 'The county file did not answer, so type what you know.'}</p>
      <div className="mx-edit">
        {leads.length > 0 && (
          <label className="mx-edit-field is-wide"><span>Whose page?</span>
            <select value={whose} onChange={(e) => setWhose(e.target.value)}><option value="">A new lead</option>{leads.map((l) => <option key={l.id} value={l.id}>Add to {l.name}’s page</option>)}</select>
          </label>
        )}
        {!whose && <>{input('name', 'Their name', { required: true, autoFocus: true })}{input('email', 'Their email, if you have it', { type: 'email' })}</>}
        {!home?.city && input('city', 'City', { required: true })}
        {input('beds', 'Bedrooms', { inputMode: 'numeric' })}{input('baths', 'Baths', { inputMode: 'decimal' })}
        {input('sqft', 'Size, sq ft', { inputMode: 'numeric' })}{input('yearBuilt', 'Year built', { inputMode: 'numeric' })}
      </div>
      <PriceFields v={prices} on={(p) => { touched.current = true; setPrices({ ...prices, ...p }); }} />
      <p className="lx-muted">{suggested ? 'A start from our own rents nearby. ' : ''}Check both prices and days against your market report: the page gives them as yours.</p>
      {near.length > 0 && (
        <details className="lx-near"><summary>{near.length} of our homes nearby rent for {money(Math.min(...rents))} to {money(Math.max(...rents))}</summary>
          <table className="lx-table"><tbody>{near.map((n, i) => <tr key={i}><td>{n.street}</td><td>{n.sqft ? `${n.sqft.toLocaleString()} sq ft` : ''}</td><td>{money(n.rentCents)}</td></tr>)}</tbody></table>
        </details>
      )}
      {error && <p className="pf-alert" role="alert">{error}</p>}
      <button className="mx-btn" disabled={busy}>{busy ? 'Making it, a few seconds' : whose ? 'Add this home' : 'Make the page'} <ArrowRight size={16} aria-hidden="true" /></button>
    </form>
  );
}
