import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { ArrowRight, MapPin, Phone } from 'lucide-react';
import { call } from '../api';
import { money } from '../ui';
import { agoSay, StageLine } from './LeadCard';
import {
  FAST_DAYS, WAIT_DAYS, cityNote, draftOf, factsNow, factsOf, isTheirs, priceFacts, webFacts, whyNot, formOf, leadOption, middle, oddPrice, pageOf, pageWith, phoneSay, readFacts, readPrices, startPrices, stateOf, telOf, typedPlace,
  websiteLeads, websiteLine, whatChanged, withZip,
  type CountyHome, type Facts, type LeadRow, type Look, type NewLead, type Place, type PriceForm, type Prices, type State, type Wrong, rentAsk, type PlatformRent,
} from './desk';

/* Making a page: from someone who used the website, or from an address. */

export interface Made { id: string; name: string; status: State; added: boolean; /** Open the call sheet: a call is next. */ calling: boolean }
export interface Shared { leads: LeadRow[]; now: number; onMade: (m: Made) => Promise<void>; /** Someone else made the page of this website lead first. */ onAlready: (from: NewLead) => Promise<void>; reload: () => Promise<LeadRow[] | null>; goTo: (id: string) => void }
/** A home on a page, written down wrong: the right one takes its place. */
interface Fix { lead: LeadRow; index: number }

/** What went wrong. Signed out: sign in beside this page, so nothing typed here is lost. */
export interface Oops { text: string; out?: boolean }
export const oops = (r: { status: number; error: string }): Oops => ({ text: r.error, out: r.status === 401 });
export const Alarm = ({ o }: { o: Oops | null }) => o && <p className="pf-alert" role="alert">{o.text}{o.out && <> <a className="mx-link" href="/portfolio/leads" target="_blank" rel="noopener">Sign in on a new tab</a> Then come back and press again.</>}</p>;

/* ---------------- New from the website ---------------- */

export function FromWebsite({ news, ...rest }: { news: NewLead[] } & Shared) {
  const [working, setWorking] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const { shown, hidden } = websiteLeads(news, working, all);
  if (!news.length) return null;
  return (
    <>
      <h2 className="mx-group-head">New from the website</h2>
      {shown.length > 0 && <ul className="lx-leads">{shown.map((n) => <WebsiteLead key={n.id} n={n} {...rest} on={working.includes(n.id)} setOn={(on) => setWorking((w) => [...w.filter((x) => x !== n.id), ...(on ? [n.id] : [])])} />)}</ul>}
      {(hidden > 0 || all) && <button type="button" className="mx-link lx-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show ${hidden} more`}</button>}
    </>
  );
}

function WebsiteLead({ n, on, setOn, ...rest }: { n: NewLead; on: boolean; setOn: (on: boolean) => void } & Shared) {
  const start = useRef<HTMLButtonElement>(null);
  const page = pageOf(n, rest.leads), line = websiteLine(n);
  const who = n.name ?? n.email ?? 'No name given';
  return (
    <li className="lx-lead">
      <div className="lx-lead-head">
        <div><h3>{who}</h3></div>
        <em>{agoSay(Date.parse(n.at), rest.now)}</em>
      </div>
      {n.email && <StageLine stage={n.stage} />}
      {line && <p className="lx-muted">{line}</p>}
      {n.estimate && <p className="lx-muted is-next">We told them {money(n.estimate.low * 100)} to {money(n.estimate.high * 100)} a month</p>}
      {on && page && n.pageId && <p className="lx-warn">Someone here just made their page.</p>}
      {!on && n.pageId && !page && <p className="lx-muted">The page made for them is closed.</p>}
      {!on && page && !n.pageId && <p className="lx-muted">There is already a page with this email.</p>}
      <div className="lx-lead-foot">
        {n.phone && <a className="mx-link" href={telOf(n.phone)}><Phone size={16} aria-hidden="true" /> Call {phoneSay(n.phone)}</a>}
        {page && <button type="button" className="mx-link" onClick={() => rest.goTo(page.id)}>See {n.pageId ? 'their page' : 'that page'}</button>}
        {!on && !(page && n.pageId) && <button ref={start} type="button" className={`mx-btn${n.pageId || page ? ' is-quiet' : ''}`} aria-label={`Get ready for ${who}`} onClick={() => setOn(true)}>{n.pageId ? 'Get ready again' : 'Get ready'}</button>}
      </div>
      {on && <Maker {...rest} from={n} onMade={async (m) => { await rest.onMade(m); setOn(false); }} onAlready={async (from) => { await rest.onAlready(from); setOn(false); }} onStop={() => { setOn(false); window.setTimeout(() => start.current?.focus()); }} />}
    </li>
  );
}

/* ---------------- One step at a time: find the home, confirm it, fill the rest ---------------- */

type Step =
  | { at: 'ask'; note?: string }
  | { at: 'look'; owner: string | null }
  | { at: 'choose'; look: Look }
  | { at: 'details'; place: Place | null; home: CountyHome | null; why: string; /** The home the website lead told us about: its ZIP, bedrooms and price are this home's. */ theirs?: boolean; error?: Oops };

export function Maker({ from, fix, onStop, ...rest }: { from?: NewLead; fix?: Fix; onStop?: () => void } & Shared) {
  const old = fix?.lead.homes[fix.index];
  const [q, setQ] = useState(old ? `${old.address}, ${old.city} ${old.zip}` : '');
  const [step, setStep] = useState<Step>(from?.name ? { at: 'look', owner: from.name } : { at: 'ask' });
  const [error, setError] = useState<Oops | null>(null);
  const [busy, setBusy] = useState(false);
  // The answer of a search the person left is not shown.
  const run = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const box = useId();

  const go = (s: Step) => { run.current += 1; setError(null); setBusy(false); setStep(s); };
  const land = (r: Awaited<ReturnType<typeof askCounty>>, name: string | null) => {
    if (!r.ok) { go({ at: 'ask' }); setError(oops(r)); return; }
    const { countySays: says, homes } = r.data;
    // The website's ZIP was only lent to the search: it is this home's when the size or a person says so.
    const place = r.data.place && from && !typedPlace(q).zip ? { ...r.data.place, zip: '' } : r.data.place;
    // One certain home of a typed address goes on; a website lead's home is confirmed too, as nobody typed it.
    if (says === 'found' && !from && homes[0]) go({ at: 'details', place, home: homes[0], why: `The county has it under ${homes[0].owner}.` });
    else if (homes.length) go({ at: 'choose', look: { ...r.data, place } });
    else if (name) go({ at: 'ask', note: says === 'off' ? 'The county file did not answer. Type the address and go on without it.' : `The county has no home under ${name}. Type the address.` });
    else go({ at: 'details', place, home: null, why: says === 'off' ? 'The county file did not answer, so type what you know.' : 'The Tarrant County file does not have it, so type what you know.' });
  };
  const search = async (body: { address: string } | { owner: string; sqft: number | null }) => {
    const owner = 'owner' in body ? body.owner : null;
    go({ at: 'look', owner });
    const n = run.current;
    const r = await askCounty(body);
    if (n === run.current) land(r, owner);
  };
  const first = useRef(search);
  useEffect(() => { if (from?.name) void first.current({ owner: from.name, sqft: from.sqft }); const r = run; return () => { r.current += 1; }; }, [from?.id, from?.name, from?.sqft]);

  // The new step is where the person is now: for the keyboard and for a screen reader.
  const seen = useRef(from || fix ? '' : 'ask');
  useEffect(() => {
    if (seen.current === step.at) return;
    seen.current = step.at;
    if (step.at === 'ask') field.current?.focus(); else panel.current?.focus();
  }, [step.at]);

  const stop = () => { if (onStop) { run.current += 1; onStop(); } else { go({ at: 'ask' }); setQ(''); } };
  const byHand = () => go({ at: 'details', place: step.at === 'look' && step.owner ? { address: '', city: '', zip: '' } : typedPlace(q), home: null, why: 'Type what you know.' });

  /** A website lead and a confirmed home: enough for a draft and its call sheet, with nothing typed. */
  const confirm = async (place: Place | null, home: CountyHome, offered: CountyHome[]) => {
    const why = `The county has it under ${home.owner}.`;
    const theirs = !!from && isTheirs(from, home, offered, place?.zip);
    const known = factsOf(place, home, from, theirs);
    // Not surely the home they told us about, or a page for this person or this home already: then a person decides.
    if (!from || !theirs || pageWith(rest.leads, known) || pageOf(from, rest.leads)) { go({ at: 'details', place, home, why, theirs }); return; }
    setBusy(true);
    const n = run.current;
    let start = startPrices(from.estimate);
    if (!start) {
      const p = await call<Prices>('/leads/prices', { zip: known.zip, sqft: known.sqft, beds: known.beds });
      if (n !== run.current) return;
      if (p.ok && p.data.fast && p.data.wait) start = { fast: p.data.fast, wait: p.data.wait };
    }
    const body = draftOf(from, place, home, start);
    if (!body) { go({ at: 'details', place, home, theirs, why: `${why} One thing is missing below.` }); return; }
    const r = await call<{ id: string; status: State }>('/leads', body);
    if (n !== run.current) { if (r.ok) await rest.reload(); return; }
    if (!r.ok && r.code === 'made') { await rest.onAlready(from); return; }
    if (!r.ok) { if (!r.status) await rest.reload(); go({ at: 'details', place, home, why, theirs, error: oops(r) }); return; }
    await rest.onMade({ id: r.data.id, name: body.name, status: r.data.status ?? 'draft', added: false, calling: true });
  };

  return (
    <div className={`lx-maker${from || fix ? ' is-inside' : ''}`}>
      {step.at === 'ask' && (
        <>
          {step.note && <p className="lx-muted" role="status">{step.note}</p>}
          <form className="lx-ask" onSubmit={(e: FormEvent) => { e.preventDefault(); if (q.trim()) void search({ address: withZip(q, from?.zip) }); }}>
            <MapPin size={20} aria-hidden="true" />
            <label className="mx-sr" htmlFor={box}>{from?.zip ? 'Address and city' : 'Address, city and ZIP'}</label>
            <input ref={field} id={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder={from?.zip ? 'Address and city' : 'Address, city and ZIP'} autoComplete="off" />
            <button className="mx-btn" disabled={!q.trim()}>Find it</button>
          </form>
          <Alarm o={error} />
          {(from || fix || error) && <p className="lx-ways"><button type="button" className="mx-link" onClick={byHand}>Type it myself</button>{onStop && <button type="button" className="mx-link" onClick={stop}>Cancel</button>}</p>}
        </>
      )}
      {step.at !== 'ask' && (
        <div ref={panel} tabIndex={-1} className="lx-panel" role="group" aria-label={step.at === 'look' ? 'Looking for the home' : step.at === 'choose' ? 'Confirm the home' : 'Make the page'}>
          {step.at === 'look' && <Looking what={step.owner ? `homes under ${step.owner}` : withZip(q, from?.zip)} onType={byHand} onStop={stop} />}
          {step.at === 'choose' && <Choose look={step.look} from={from} busy={busy} onPick={(h) => void confirm(step.look.place, h, step.look.homes)} onStop={stop}
            onNone={() => (step.look.place ? go({ at: 'details', place: step.look.place, home: null, why: 'Without the county file. Type what you know.' }) : go({ at: 'ask', note: 'Type the address of their home.' }))} />}
          {step.at === 'details' && <Details {...rest} {...step} from={from} fix={fix} onStop={stop} onMade={async (m) => { await rest.onMade(m); go({ at: 'ask' }); seen.current = 'ask'; setQ(''); }} />}
        </div>
      )}
    </div>
  );
}
const askCounty = (body: { address: string } | { owner: string; sqft: number | null }) => call<Look>('/leads/look', body);

function Looking({ what, onType, onStop }: { what: string; onType: () => void; onStop: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = window.setTimeout(() => setSlow(true), 10_000); return () => window.clearTimeout(id); }, []);
  return (
    <>
      <p role="status">{slow ? 'The county file is slow today. You can wait, or type it yourself.' : 'Reading the county file. A few seconds.'}</p>
      <p className="lx-muted">Looking for {what}</p>
      <p className="lx-ways"><button type="button" className={slow ? 'mx-btn' : 'mx-link'} onClick={onType}>Type it myself</button><button type="button" className="mx-link" onClick={onStop}>Cancel</button></p>
    </>
  );
}

function Choose({ look, from, busy, onPick, onNone, onStop }: { look: Look; from?: NewLead; busy: boolean; onPick: (h: CountyHome) => void; onNone: () => void; onStop: () => void }) {
  const p = look.place, one = look.homes.length === 1;
  const gave = from && [from.zip && `ZIP ${from.zip}`, from.sqft && `${from.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' and ');
  return (
    <>
      <h3 className="lx-h">{one ? 'Is this the one?' : 'Which one is it?'}</h3>
      {!p && from?.name && <p className="lx-muted">{one ? 'This is' : 'These are'} under the name {from.name}. Two people can have the same name, so ask for the street.</p>}
      {gave && <p className="lx-muted">On the website they gave {gave}.</p>}
      <ul className="lx-choose">{look.homes.map((h) => {
        const note = cityNote(p?.city ?? '', h);
        return (
          <li key={h.account}><button type="button" disabled={busy} onClick={() => onPick(h)}>
            <b>{h.address}{h.city && `, ${h.city}`}</b>
            <small>Owner: {h.owner || 'not in the file'}</small>
            <small>{[h.sqft ? `${h.sqft.toLocaleString('en-US')} sq ft` : 'Size not known', h.yearBuilt ? `built ${h.yearBuilt}` : 'year not known'].join(' · ')}</small>
            {note && <small className="lx-differs">{note}</small>}
            <span>Yes, this one <ArrowRight size={15} aria-hidden="true" /></span>
          </button></li>
        );
      })}</ul>
      <p role="status" className="lx-muted">{busy ? 'Making the draft. A few seconds.' : ''}</p>
      {!busy && <p className="lx-ways"><button type="button" className="mx-link" onClick={onNone}>{one ? 'No' : 'None of these'}, {p ? 'type it myself' : 'type the address'}</button><button type="button" className="mx-link" onClick={onStop}>Cancel</button></p>}
    </>
  );
}

/* ---------------- The facts and the two prices ---------------- */

/** Brings the person to the field that is wrong. */
function useWrong<F extends string>() {
  const [wrong, setWrong] = useState<Wrong<F> | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (wrong) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  return { wrong, setWrong, form };
}

/** With `onOther` it corrects a home as it is on the page; with only `fix` another home takes that one's place. */
function Details({ place, home, why, theirs = false, error: before, from, fix, onOther, leads, now, onMade, onAlready, onStop, reload, goTo }: { place: Place | null; home: CountyHome | null; why: string; theirs?: boolean; error?: Oops; from?: NewLead; fix?: Fix; /** The street is wrong, not only a fact. */ onOther?: () => void; onStop: () => void } & Shared) {
  const old = fix && onOther ? fix.lead.homes[fix.index] : undefined;
  const [first] = useState<Facts>(() => (old ? factsNow(old) : factsOf(place, home, from, theirs)));
  const [f, setF] = useState(first);
  const [same, setSame] = useState(theirs);
  const doubt = from && !same ? whyNot(from, home) : null;
  const [whose, setWhose] = useState(() => (from && pageOf(from, leads)?.id) || '');
  const told = from && same ? startPrices(from.estimate) : null;
  const [prices, setPrices] = useState<PriceForm>(old ? formOf(old.fast, old.wait) : told ? formOf(told.fast, told.wait) : { fastRent: '', fastDays: String(FAST_DAYS), waitRent: '', waitDays: String(WAIT_DAYS) });
  const [near, setNear] = useState<Prices['nearby']>([]);
  const [suggested, setSuggested] = useState(false);
  // A price typed by hand, told by the website or on the page already is never swapped: a new suggestion is offered.
  const touched = useRef(!!told || !!old);
  const [offer, setOffer] = useState<PriceForm | null>(null);
  const settled = useRef(priceFacts(first));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Oops | null>(before ?? null);
  const [sureOf, setSureOf] = useState<{ said: string; key: string } | null>(null);
  const { wrong, setWrong, form } = useWrong<keyof Facts | keyof PriceForm>();
  const zip = /^\d{5}$/.test(f.zip.trim()) ? f.zip.trim() : '';
  const size = f.sqft.replace(/,/g, '').trim();

  useEffect(() => {
    if (!Number(size) || !zip) return;
    let live = true;
    const id = window.setTimeout(() => void call<Prices>('/leads/prices', { zip, sqft: size, beds: f.beds }).then((r) => {
      if (!live || !r.ok) return;
      setNear(r.data.nearby);
      const { fast, wait } = r.data;
      if (!fast || !wait) return;
      if (touched.current) { setOffer(priceFacts({ zip, sqft: size, beds: f.beds }) === settled.current ? null : formOf(fast, wait)); return; }
      setSuggested(true);
      setPrices(formOf(fast, wait));
    }), 350);
    return () => { live = false; window.clearTimeout(id); };
  }, [zip, size, f.beds]);

  // The staff platform's own price, beside ours. Only for a whole address that has stood a moment.
  const [theirRent, setTheirRent] = useState<{ of: string; rent: PlatformRent | null } | null>(null);
  const ask = JSON.stringify(rentAsk(f));
  useEffect(() => {
    if (ask === 'null') return;
    let live = true;
    const id = window.setTimeout(() => void call<{ rent: PlatformRent | null }>('/leads/rent', JSON.parse(ask)).then((r) => { if (live && r.ok) setTheirRent({ of: ask, rent: r.data.rent }); }), 1500);
    return () => { live = false; window.clearTimeout(id); };
  }, [ask]);
  const rent = theirRent?.of === ask ? theirRent.rent : null;

  const to = fix?.lead ?? leads.find((l) => l.id === whose), toState = to && stateOf(to, now);
  const there = pageWith(leads, f);
  const rents = near.map((n) => n.rentCents);
  const key = JSON.stringify(prices), asked = sureOf?.key === key;

  /** A person says it is the home the website knows: now its facts may be used. */
  const useTheirs = () => {
    if (!from) return;
    const web = factsOf(place, home, from, true), start = startPrices(from.estimate);
    const next = { ...f, zip: web.zip || f.zip, beds: web.beds || f.beds, sqft: web.sqft || f.sqft };
    setF(next); setSame(true); setWrong(null); setOffer(null);
    if (start) { touched.current = true; settled.current = priceFacts(next); setPrices(formOf(start.fast, start.wait)); }
    form.current?.querySelector<HTMLElement>('.mx-edit input')?.focus();
  };

  const make = async (draft: boolean) => {
    if (busy) return;
    setError(null); setWrong(null);
    if (whose && !to) { setError({ text: 'That page was closed just now. Choose again whose home this is.' }); setWhose(''); return; }
    const read = readFacts(f, !to);
    if ('error' in read) { setWrong(read); return; }
    const two = readPrices(prices);
    if ('error' in two) { setWrong(two); return; }
    const odd = draft ? null : oddPrice(two, middle(rents));
    if (odd && !asked) { setSureOf({ said: odd, key }); return; }
    const body = { ...read, account: home?.account ?? old?.sheet?.account ?? undefined, pool: old ? old.pool : home?.pool, ...two };
    setBusy(true);
    touched.current = true;
    const r = to
      ? await call<{ id?: string; status: State }>(`/leads/${to.id}`, { version: to.version, home: body, ...(fix ? { replace: fix.index } : {}), ...(from ? { submissionId: from.id } : {}) })
      : await call<{ id: string; status: State }>('/leads', { name: f.name.trim(), email: f.email.trim(), ...(from ? { submissionId: from.id } : {}), ...(draft ? { draft: true } : {}), home: body });
    if (r.ok) { await onMade({ id: to?.id ?? r.data.id!, name: to?.name ?? f.name.trim(), status: to && toState === 'expired' ? 'expired' : r.data.status, added: !!to, calling: draft }); return; }
    if (from && r.code === 'made') { await onAlready(from); return; }
    if (to && (r.code === 'changed' || r.status === 404)) {
      const fresh = await reload();
      setError({ text: `Nothing was ${fix ? 'saved' : 'added'}. ${whatChanged(to, fresh?.find((l) => l.id === to.id))} Look at it below, then press again.` });
    } else if (!r.status) {
      // The answer was lost, not always the page: show what is there before anyone makes a second one.
      await reload();
      setError({ text: `${r.error} Look below for ${to?.name ?? f.name.trim()} before you press again.` });
    } else setError(oops(r));
    setBusy(false);
  };
  const input = (k: keyof Facts, label: string, more: InputHTMLAttributes<HTMLInputElement> = {}, hint?: ReactNode) => {
    const bad = wrong?.field === k ? wrong.error : null;
    return (
      <label className={`mx-edit-field${k === 'name' || k === 'email' || k === 'address' ? '' : ' is-short'}`}><span>{label}</span>
        <input value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); if (k === 'zip' || k === 'sqft' || k === 'beds') setOffer(null); if (bad) setWrong(null); }} autoComplete="off" aria-invalid={!!bad} {...more} />
        {bad ? <small className="lx-bad" role="alert">{bad}</small> : hint && <small>{hint}</small>}
      </label>
    );
  };
  const bad = wrong && wrong.field in prices ? wrong as Wrong<keyof PriceForm> : null;
  return (
    <form ref={form} noValidate onSubmit={(e) => { e.preventDefault(); void make(false); }}>
      <h3 className="lx-h">{old?.address ?? (home ? `${home.address}${home.city ? `, ${home.city}` : ''}` : f.address || 'The home')}</h3>
      <p className="lx-muted">{why}{home?.sqft ? ` ${home.sqft.toLocaleString('en-US')} sq ft${home.yearBuilt ? `, built ${home.yearBuilt}` : ''}.` : ''}</p>
      {onOther && <button type="button" className="mx-link" disabled={busy} onClick={onOther}>The address is wrong</button>}
      {doubt && <div className="lx-warn"><p>{doubt.said}</p>{doubt.ask && <button type="button" className="mx-link" onClick={useTheirs}>It is that home: use {webFacts(from!)}</button>}</div>}
      {there && there.id !== to?.id && <p className="lx-warn">This home is already on {there.name}’s page. <button type="button" className="mx-link" onClick={() => goTo(there.id)}>See that page</button></p>}
      <div className="mx-edit">
        {!fix && leads.length > 0 && (
          <label className="mx-edit-field is-wide"><span>Whose page?</span>
            <select value={whose} onChange={(e) => setWhose(e.target.value)}><option value="">A new page</option>{leads.map((l) => <option key={l.id} value={l.id}>Add to {leadOption(l, now)}</option>)}</select>
            {to && <small>{there?.id === to.id ? 'This home is already on their page. These facts and prices replace it.' : toState === 'open' ? 'Their page is open: they see this home and these prices at once.' : toState === 'draft' ? 'Their page is a draft: they see nothing until you open it.' : 'Their link has ended: they see nothing until you open it again.'}</small>}
          </label>
        )}
        {!to && <>{input('name', 'Their name')}{input('email', 'Their email, if you have it', { type: 'email', inputMode: 'email' })}</>}
        {!home && !old && input('address', 'House number and street')}
        {input('city', 'City', {}, home?.city && f.city.trim() && home.city.toLowerCase() !== f.city.trim().toLowerCase() ? `The county says ${home.city}. Use the city they get mail in.` : undefined)}
        {input('zip', 'ZIP', { inputMode: 'numeric' }, same && from?.zip && f.zip === from.zip && !place?.zip ? 'The one they gave on the website.' : undefined)}
        {input('beds', 'Bedrooms', { inputMode: 'numeric' })}{input('baths', 'Baths', { inputMode: 'decimal' })}
        {input('sqft', 'Size, sq ft', { inputMode: 'numeric' })}{input('yearBuilt', 'Year built', { inputMode: 'numeric' })}
      </div>
      <PriceFields v={prices} bad={bad} on={(p) => { touched.current = true; settled.current = priceFacts(f); setOffer(null); setSuggested(false); setWrong(null); setPrices({ ...prices, ...p }); }} />
      <div role="status">{offer && JSON.stringify(offer) !== key && <p className="lx-warn">With these facts we would start at {money(Number(offer.fastRent) * 100)} and {money(Number(offer.waitRent) * 100)}. <button type="button" className="mx-link" onClick={() => { settled.current = priceFacts(f); setPrices(offer); setOffer(null); setSuggested(true); }}>Use these prices</button></p>}</div>
      {fix && <p className="lx-muted">{toState === 'open' ? 'Their page is open: they see this at once.' : 'They see nothing until you open the page.'}</p>}
      <p className="lx-muted" role="status">{told && key === JSON.stringify(formOf(told.fast, told.wait)) ? 'These start from what our website told them. ' : suggested ? 'A start from our own rents nearby. ' : ''}Check both prices and days against your market report: the page gives them as yours.</p>
      {rent && <p className="lx-muted" role="status">The staff platform suggests <b>{money(rent.cents)}</b>. {rent.homes} of our homes like it rent for {money(rent.lowCents)} to {money(rent.highCents)}.</p>}
      {near.length > 0 && (
        <details className="lx-near"><summary>{near.length} of our homes nearby rent for {money(Math.min(...rents))} to {money(Math.max(...rents))}</summary>
          <table className="lx-table"><thead><tr><th scope="col">Street</th><th scope="col">Size</th><th scope="col">Rent</th></tr></thead><tbody>{near.map((n, i) => <tr key={i}><td>{n.street}</td><td>{n.sqft ? `${n.sqft.toLocaleString('en-US')} sq ft` : ''}</td><td>{money(n.rentCents)}</td></tr>)}</tbody></table>
        </details>
      )}
      {asked && !busy && <p className="pf-alert" role="alert">{sureOf.said} Is that right? Change it, or press the button again.</p>}
      <Alarm o={error} />
      <div className="lx-ways">
        <button className="mx-btn" disabled={busy}>{busy ? 'Saving, a few seconds' : `${asked ? 'Yes, it is right. ' : ''}${fix ? 'Save this home' : to ? 'Add this home' : there ? 'Make a second page' : 'Make the page'}`} <ArrowRight size={16} aria-hidden="true" /></button>
        {!busy && !to && <button type="button" className="mx-link" onClick={() => void make(true)}>Save a draft</button>}
        {!busy && <button type="button" className="mx-link" onClick={onStop}>Cancel</button>}
      </div>
    </form>
  );
}

/** A home on a page: its facts, or another address in its place. */
export function FixHome({ fix, ...rest }: { fix: Fix; onStop: () => void } & Shared) {
  const [other, setOther] = useState(false);
  const h = fix.lead.homes[fix.index];
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!other) box.current?.focus(); }, [other]);
  if (other) return <Maker {...rest} fix={fix} />;
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={`Correct ${h.address}`} className="lx-panel lx-fix">
      <Details {...rest} fix={fix} place={null} home={null} why={h.sheet?.owner ? `The county has it under ${h.sheet.owner}.` : 'This is what the page says now.'} onOther={() => setOther(true)} />
    </div>
  );
}

export function PriceFields({ v, bad, on }: { v: PriceForm; bad: Wrong<keyof PriceForm> | null; on: (p: Partial<PriceForm>) => void }) {
  const said = useId();
  const field = (k: keyof PriceForm, label: string) => <input inputMode="numeric" autoComplete="off" aria-label={label} aria-invalid={bad?.field === k} aria-describedby={bad?.field === k ? said : undefined} value={v[k]} onChange={(e) => on({ [k]: e.target.value })} />;
  const one = (name: string, rent: 'fastRent' | 'waitRent', days: 'fastDays' | 'waitDays') => (
    <fieldset className="lx-price">
      <legend>{name}</legend>
      <label>Rent <span><i>$</i>{field(rent, `${name}: rent a month`)}</span></label>
      <label>Days <span>{field(days, `${name}: days`)}</span></label>
      {bad && (bad.field === rent || bad.field === days) && <small id={said} className="lx-bad" role="alert">{bad.error}</small>}
    </fieldset>
  );
  return <div className="lx-prices">{one('Rent it fast', 'fastRent', 'fastDays')}{one('Wait for more', 'waitRent', 'waitDays')}</div>;
}
