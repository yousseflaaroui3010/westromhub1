import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { call, upload, type Result } from '../api';
import { Frame, type MenuItem } from '../Frame';
import { fmtDate, money, reducedMotion } from '../ui';
import { LeadCard, Sure } from './LeadCard';
import { LeadExtras } from './LeadExtras';
import { Alarm, FixHome, FromWebsite, Maker, PriceFields, oops, type Made, type Oops, type Shared } from './LeadMaker';
import {
  STATE_WORD, alreadySay, arrange, extraSay, formOf, isEmail, madeSay, offeredEmail, oddPrice, pageOf, phoneSay, pricesBody, readPrices, samePage, stateOf, telOf, whatChanged,
  type LeadHomeRow, type LeadRow, type NewLead, type PriceForm, type State, type Wrong,
} from './desk';
import '../map/map.css';
import './lead.css';
import './desk.css';

/*
 * Westrom's side of the lead pages (staff only): who came in from the website,
 * make a page from an address, see who opened what, and what to know before
 * calling. The thinking is in desk.ts, making a page in LeadMaker.tsx.
 */

const linkOf = (token: string) => `${window.location.origin}/portfolio/lead/${token}`;
const cardId = (id: string) => `lead-${id}`;
/** What just happened to one page: said out loud, and its card brought to the person. */
interface Told { id: string; text: string; /** The call sheet: open before a call, shut once there is a link to send. */ sheet?: 'open' | 'shut'; /** Not said any more once the page is in another state. */ state: State }

export function LeadsDesk({ who, menu }: { who: { name: string; role?: string }; menu: MenuItem[] }) {
  const [leads, setLeads] = useState<LeadRow[] | null>(null);
  const [more, setMore] = useState(0);
  const [news, setNews] = useState<NewLead[]>([]);
  const [newsError, setNewsError] = useState(false);
  const [closed, setClosed] = useState<{ leads: LeadRow[]; more: number } | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [error, setError] = useState<Oops | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [told, setTold] = useState<Told | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const seen = useRef<LeadRow[]>([]);
  const website = useRef<NewLead[]>([]);

  const load = useCallback(async () => {
    const n = ++run.current;
    const [a, b, c] = await Promise.all([
      call<{ leads: LeadRow[]; more?: number }>('/leads'), call<{ leads: NewLead[] }>('/leads/new'),
      showClosed ? call<{ leads: LeadRow[]; more?: number }>('/leads?closed=1') : null,
    ]);
    // An older answer never replaces a newer one: it would show a page as it was before it was changed.
    if (n !== run.current) return a.ok ? a.data.leads : null;
    const at = Date.now();
    setNow(at);
    setNewsError(!b.ok);
    if (b.ok) { website.current = b.data.leads; setNews(b.data.leads); }
    if (c?.ok) setClosed({ leads: c.data.leads, more: c.data.more ?? 0 });
    setError(!a.ok ? oops(a) : c && !c.ok ? oops(c) : null);
    if (!a.ok) return null;
    const fresh = a.data.leads;
    // A card with half-typed prices must not just vanish.
    const typing = !!list.current?.querySelector('form');
    const gone = typing ? seen.current.filter((l) => !fresh.some((x) => x.id === l.id)) : [];
    if (gone.length) setNotice(gone.map((l) => whatChanged(l, undefined)).join(' '));
    seen.current = fresh;
    setLeads((prev) => arrange(prev, fresh, typing, at));
    setMore(a.data.more ?? 0);
    return fresh;
  }, [showClosed]);
  useEffect(() => {
    const again = () => void load();
    const first = window.setTimeout(again);
    const id = window.setInterval(() => { if (!document.hidden) again(); }, 30_000);
    window.addEventListener('focus', again);
    return () => { window.clearTimeout(first); window.clearInterval(id); window.removeEventListener('focus', again); };
  }, [load]);
  useEffect(() => { document.title = 'Leads · Westrom Group'; }, []);

  const goTo = useCallback((id: string) => {
    const el = document.getElementById(cardId(id));
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, []);
  const made = async (m: Made) => {
    const now = (await load())?.find((l) => l.id === m.id);
    const state = now ? stateOf(now, Date.now()) : m.status;
    // Without its card there is no link to show, so do not promise one.
    if (now) setTold({ id: m.id, text: madeSay(m.name, state, m.added), sheet: m.calling ? 'open' : 'shut', state }); else setNotice(`${m.name}’s page was saved, but the list did not load. Load this page again to see it.`);
  };
  const already = async (from: NewLead) => {
    const id = (await load(), website.current.find((n) => n.id === from.id)?.pageId);
    const page = seen.current.find((l) => l.id === id);
    if (page) { const state = stateOf(page, Date.now()); setTold({ id: page.id, text: alreadySay(page.name, state), sheet: state === 'open' ? 'shut' : 'open', state }); } else setNotice('Someone here already made a page for them, so nothing was made twice. Load this page again to see it.');
  };
  const row = (l: LeadRow) => (
    <Row key={l.id} lead={l} now={now} phone={news.find((n) => n.pageId === l.id || (pageOf(n, [l]) && n.phone))?.phone ?? null} told={told?.id === l.id ? told : null}
      shared={shared} say={(text, state, sheet) => { setTold(text ? { id: l.id, text, sheet, state } : null); setNotice(null); }} onClosed={() => { setTold(null); setNotice(`${l.name}’s page is closed. You can open it again under Closed pages.`); }} />
  );
  const shared = { leads: leads ?? [], now, onMade: made, onAlready: already, reload: load, goTo };

  return (
    <Frame label="Leads" who={who} menu={menu} watchKey={String(leads?.length)}>
      <main className="lx-jon lx-desk" data-tone="paper" id="top">
        <h1 className="mx-headline">One address, <em>one page.</em></h1>
        <p className="mx-sr" role="status">{told?.text}</p>
        {error && <p className="pf-alert" role="alert">{error.out ? 'You are signed out.' : error.text}{leads ? ' What you see here may be old.' : ''} {error.out
          // The same address with the sign-in form on it; after signing in the desk is back.
          ? <button type="button" className="mx-link" onClick={() => window.location.reload()}>Sign in</button>
          : <button type="button" className="mx-link" onClick={() => void load()}>Try again</button>}</p>}
        <FromWebsite news={news} {...shared} />
        {newsError && !error && <p className="lx-muted">The leads from the website did not load.</p>}
        <h2 className="mx-group-head">From an address</h2>
        <Maker {...shared} />
        <div ref={list}>
          {leads && <h2 className="mx-group-head">Who opened what</h2>}
          <p className={notice ? 'lx-notice' : undefined} role="status">{notice}</p>
          {!leads && !error && <p className="lx-muted" role="status">Loading the pages.</p>}
          {leads?.length === 0 && <p className="lx-muted">No drafts or open pages right now. The next one you make shows here.</p>}
          {leads && leads.length > 0 && <ul className="lx-leads">{leads.map(row)}</ul>}
          {more > 0 && <p className="lx-muted">These are the {leads?.length} newest. {more} older {more === 1 ? 'page is' : 'pages are'} not shown.</p>}
          {leads && <button type="button" className="mx-link lx-more" aria-expanded={showClosed} onClick={() => { setShowClosed((v) => !v); setClosed(null); }}>{showClosed ? 'Hide closed pages' : 'Closed pages'}</button>}
          {showClosed && (closed
            ? closed.leads.length ? <><ul className="lx-leads is-closed">{closed.leads.map(row)}</ul>{closed.more > 0 && <p className="lx-muted">{closed.more} older {closed.more === 1 ? 'one is' : 'ones are'} not shown.</p>}</> : <p className="lx-muted" role="status">No closed pages.</p>
            : <p className="lx-muted" role="status">Loading the closed pages.</p>)}
        </div>
      </main>
    </Frame>
  );
}

/* ---------------- One page ---------------- */

function CopyLink({ token, name }: { token: string; name: string }) {
  const [done, setDone] = useState<'copied' | 'by hand' | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const copy = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(linkOf(token)); } catch { box.current?.select(); ok = document.execCommand('copy'); }
    setDone(ok ? 'copied' : 'by hand'); if (ok) window.setTimeout(() => setDone(null), 2500);
  };
  return (
    <span className="lx-copy">
      <label className="mx-sr" htmlFor={`link-${token}`}>The link to {name}’s page</label>
      <input ref={box} id={`link-${token}`} readOnly value={linkOf(token)} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="mx-btn" onClick={() => void copy()}>{done === 'copied' ? <><Check size={16} aria-hidden="true" /> Copied</> : <><Copy size={16} aria-hidden="true" /> Copy the link</>}</button>
      <span role="status" className={done === 'by hand' ? 'lx-small' : 'mx-sr'}>{done === 'by hand' ? 'It did not copy. Press and hold the link to copy it.' : done && 'Link copied.'}</span>
    </span>
  );
}

type Doing = 'prices' | 'email' | 'close' | { do: 'off'; i: number; address: string; version: number } | { do: 'fix'; i: number } | null;

function Row({ lead, now, phone, told, shared, say, onClosed }: { lead: LeadRow; now: number; phone: string | null; told: Told | null; shared: Shared; say: (text: string | null, state: State, sheet?: Told['sheet']) => void; onClosed: () => void }) {
  const { reload, goTo } = shared;
  const [doing, setDoing] = useState<Doing>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Oops | null>(null);
  const sheet = useRef<HTMLDetailsElement>(null);
  const state = stateOf(lead, now), open = state === 'open';
  const pricing = doing === 'prices', at = doing && typeof doing === 'object' ? doing : null;
  const inForm = pricing || at?.do === 'fix', said = told?.state === state;
  const first = lead.name.split(' ')[0];

  // Something was just done to this page: bring the person here, the call sheet open when a call is next.
  useEffect(() => {
    if (!told) return;
    if (told.sheet && sheet.current) sheet.current.open = told.sheet === 'open';
    goTo(told.id);
  }, [told, goTo]);

  const shut = () => { setDoing(null); setError(null); };
  /** Every change goes out with the version on screen. Someone was faster: nothing is saved, and the card shows what is there now. */
  const change = (body: object, after: () => void) => send(() => call(`/leads/${lead.id}`, { version: lead.version, ...body }), after);
  const send = async (go: () => Promise<Result<unknown>>, after: () => void) => {
    if (busy) return false;
    setBusy(true); setError(null);
    const r = await go();
    if (r.ok) { setDoing(null); setMore(false); await reload(); after(); } else {
      // No answer can also mean saved: what is there now decides, and the version stops a second save.
      const fresh = r.code === 'changed' || r.status === 404 || !r.status ? await reload() : null;
      const there = fresh?.find((l) => l.id === lead.id);
      // The price form says itself what changed under it.
      const saysIt = pricing && !!there && !samePage(lead, there);
      setError(saysIt ? null : r.code === 'changed' || r.status === 404 ? { text: `Nothing was saved. ${whatChanged(lead, there)}` } : oops(r));
      if (r.code === 'changed' && !pricing) setDoing(null);
    }
    setBusy(false);
    return r.ok;
  };
  const extra = (what: 'report' | 'video', did: 'on' | 'off', go: () => Promise<Result<unknown>>) => send(go, () => say(extraSay(first, what, did, state), state));
  const base = `/leads/${lead.id}`, version = lead.version;
  const offered = offeredEmail(lead.opened, lead.email);
  const saveEmail = (email: string) => change({ email }, () => say(email ? 'The email is saved.' : 'The email was taken off.', state));
  const openWord = state === 'draft' ? 'Check the prices and open' : 'Open it again';

  return (
    <LeadCard id={cardId(lead.id)} name={lead.name} line={lead.homes.map((h) => `${h.address}, ${h.city}\u00a0${h.zip}`).join(' · ')} log={lead.opened} now={now} state={STATE_WORD[state]} phone={phone} stage={lead.email ? lead.stage : undefined}>
      {said && <p className="lx-said"><Check size={18} aria-hidden="true" /> {told.text}</p>}
      {said && open && !inForm && <div className="lx-send"><CopyLink token={lead.token} name={lead.name} /></div>}
      <details ref={sheet} className="lx-call">
        <summary>Before you call</summary>
        {lead.homes.map((h) => (
          <div key={`${h.address}${h.zip}`} className="lx-call-home">
            {lead.homes.length > 1 && <h4>{h.address}</h4>}
            <Facts h={h} lead={lead.name} />
          </div>
        ))}
        {lead.homes[0] && <><h4>Ask</h4><ol>{lead.homes[0].questions.map((q) => <li key={q}>{q}</li>)}</ol></>}
      </details>
      {doing === 'email' ? <EmailForm email={lead.email} busy={busy} onSave={(e) => void saveEmail(e)} onCancel={shut} /> : (phone || lead.email) && (
        <p className="lx-contact">
          {phone && <a className="mx-link" href={telOf(phone)}>{phoneSay(phone)}</a>}
          {lead.email && <a className="mx-link" href={`mailto:${lead.email}`}>{lead.email}</a>}
        </p>
      )}
      {offered && doing !== 'email' && <p className="lx-muted">With a question they gave <b>{offered}</b>. <button type="button" className="mx-link" disabled={busy} onClick={() => void saveEmail(offered)}>{lead.email ? 'Use this one instead' : 'Save it as their email'}</button></p>}
      <LeadExtras name={lead.name} report={lead.report} video={lead.video} see={open || state === 'draft' ? `/api/portal/lead/${lead.token}/report` : undefined} act={{
        busy, open: state !== 'closed',
        onReport: (f) => extra('report', 'on', () => upload(`${base}/report?version=${version}`, f, 'application/pdf')),
        onVideo: (link) => extra('video', 'on', () => call(`${base}/video`, { version, link })),
        onRemove: (what) => extra(what, 'off', () => (what === 'report' ? call(`${base}/report/remove`, { version }) : call(`${base}/video`, { version, link: null }))),
      }} />
      {pricing && (
        <Pinned lead={{ ...lead, status: state }} hold={busy} onCancel={shut}>
          <Pricing homes={lead.homes} busy={busy} button={open ? 'Save the prices' : 'Prices are right, open the page'} onCancel={shut}
            onSave={(p) => void change(pricesBody(lead.version, p, !open), () => (open ? say('The new prices are on their page.', 'open') : say(madeSay(lead.name, 'open'), 'open', 'shut')))} />
        </Pinned>
      )}
      {at?.do === 'fix' && (
        <Pinned lead={{ ...lead, status: state }} hold={false} onCancel={shut}>
          {lead.homes[at.i] && <FixHome {...shared} fix={{ lead: { ...lead, status: state }, index: at.i }} onStop={shut}
            onMade={async () => { setDoing(null); setMore(false); await reload(); say('The home is corrected.', state); }} />}
        </Pinned>
      )}
      <Alarm o={error} />
      <div className="lx-lead-foot">
        {at?.do === 'off' ? (
          <Sure text={`${at.address} comes off ${first}’s page.`} yes="Take it off" busy={busy} onYes={() => void change({ version: at.version, removeHome: at.i }, () => say(`${at.address} is off their page.`, state))} onNo={shut} />
        ) : doing === 'close' ? (
          <Sure text={open ? `${first}’s link stops working.` : 'It moves to the closed pages.'} busy={busy} onYes={() => void change({ status: 'closed' }, onClosed)} onNo={shut} />
        ) : (
          <>
            {open && !said && !inForm && <CopyLink token={lead.token} name={lead.name} />}
            {!open && !inForm && <button type="button" className={`mx-btn${state === 'draft' ? '' : ' is-quiet'}`} disabled={busy} aria-label={`${openWord}: ${lead.name}`} onClick={() => { shut(); say(null, state); setDoing('prices'); }}>{openWord}</button>}
            {(open || state === 'draft') && <a className="mx-link" href={`/portfolio/lead/${lead.token}`} target="_blank" rel="noopener">See their page</a>}
            {!doing && <button type="button" className="mx-link" aria-expanded={more} aria-label={`Change something on ${lead.name}’s page`} onClick={() => setMore((v) => !v)}>Change <ChevronDown size={16} aria-hidden="true" className={more ? 'is-up' : ''} /></button>}
            {!doing && more && (
              <span className="lx-change">
                {open && <button type="button" className="mx-link" disabled={busy} onClick={() => { shut(); say(null, state); setDoing('prices'); }}>Change the prices</button>}
                <button type="button" className="mx-link" disabled={busy} onClick={() => { shut(); setDoing('email'); }}>{lead.email ? 'Change the email' : 'Add their email'}</button>
                {state !== 'closed' && lead.homes.map((h, i) => <button key={`${h.address}${h.zip}`} type="button" className="mx-link" disabled={busy} onClick={() => { shut(); say(null, state); setDoing({ do: 'fix', i }); }}>Correct {lead.homes.length > 1 ? h.address : 'the home'}</button>)}
                {state !== 'closed' && lead.homes.length > 1 && lead.homes.map((h, i) => <button key={`${h.address}${h.zip}`} type="button" className="mx-link" disabled={busy} onClick={() => { shut(); setDoing({ do: 'off', i, address: h.address, version: lead.version }); }}>Take {h.address} off</button>)}
                {state !== 'closed' && <button type="button" className="mx-link" disabled={busy} onClick={() => { shut(); setDoing('close'); }}>Close {state === 'draft' ? 'the draft' : 'the page'}</button>}
              </span>
            )}
          </>
        )}
      </div>
    </LeadCard>
  );
}

function EmailForm({ email, busy, onSave, onCancel }: { email: string | null; busy: boolean; onSave: (email: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(email ?? '');
  const [bad, setBad] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const send = (e: FormEvent) => {
    e.preventDefault();
    const t = v.trim();
    if (t && !isEmail(t)) { setBad(true); box.current?.focus(); return; }
    if (t === (email ?? '')) onCancel(); else onSave(t);
  };
  return (
    <form className="lx-email" noValidate onSubmit={send}>
      <label className="mx-edit-field"><span>Their email</span><input ref={box} type="email" inputMode="email" autoComplete="off" value={v} aria-invalid={bad} onChange={(e) => { setV(e.target.value); setBad(false); }} />
        {bad ? <small className="lx-bad" role="alert">Check the email. It looks like name@example.com.</small> : <small>Answers to their questions go here.{email ? ' Leave it empty to take it off.' : ''}</small>}</label>
      <p className="lx-ways"><button className="mx-btn" disabled={busy}>{busy ? 'Saving' : 'Save the email'}</button><button type="button" className="mx-link" disabled={busy} onClick={onCancel}>Cancel</button></p>
    </form>
  );
}

function Facts({ h, lead }: { h: LeadHomeRow; lead: string }) {
  const s = h.sheet;
  // The county writes "Last First": does any word of the lead's name appear on the deed?
  const onDeed = !!s && lead.toLowerCase().split(/\s+/).some((w) => w.length > 2 && (s.owner ?? '').toLowerCase().includes(w));
  const facts: [string, string][] = [
    ...(s ? [
      ['On the deed', `${s.owner ?? 'Not known'}${onDeed ? '' : ` (not ${lead}: ask who owns it)`}`],
      ['Owned since', s.deed ? fmtDate(s.deed, { month: 'long', year: 'numeric' }) : 'The county does not say'],
      ['Lives', s.livesThere || s.homestead ? 'Likely in this home' : s.ownerAddress ?? 'Not known'],
      ['County value', h.valueCents ? money(h.valueCents) : 'Not known'],
      ['Other homes', s.otherCount === null ? 'Not known' : s.otherCount ? `${s.otherCount} more in Tarrant County under the same name` : 'None in Tarrant County under the same name'],
    ] as [string, string][] : []),
    ['Prices here', `${money(h.fast.rentCents)} in ${h.fast.days} days, or ${money(h.wait.rentCents)} in ${h.wait.days}`],
  ];
  return (
    <>
      {!s && <p className="lx-muted">The county file has nothing on this home, so there is no owner or value to check.</p>}
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {s && s.others.length > 0 && <details><summary>See {s.others.length === s.otherCount ? 'them' : `${s.others.length} of them`}</summary><ul>{s.others.map((o) => <li key={o}>{o}</li>)}</ul></details>}
    </>
  );
}

/**
 * A form about a page keeps what is typed through every refresh. When someone
 * else changes the homes or the prices meanwhile it says so, and starts over
 * from what is there now instead of saving over it.
 */
function Pinned({ lead, hold, onCancel, children }: { lead: LeadRow; /** Our own change is on its way. */ hold: boolean; onCancel: () => void; children: ReactNode }) {
  const [was, setWas] = useState(lead);
  if (hold || samePage(was, lead)) return children;
  return (
    <div className="lx-edit">
      <p className="pf-alert" role="alert">{whatChanged(was, lead)} Nothing you typed was saved.</p>
      <p className="lx-ways"><button type="button" className="mx-btn" onClick={() => setWas(lead)}>Show it as it is now</button><button type="button" className="mx-link" onClick={onCancel}>Cancel</button></p>
    </div>
  );
}

/** Every home of a page in one form: one button saves them all. */
function Pricing({ homes, busy, button, onSave, onCancel }: { homes: LeadHomeRow[]; busy: boolean; button: string; onSave: (prices: ReturnType<typeof good>) => void; onCancel: () => void }) {
  const [v, setV] = useState<PriceForm[]>(() => homes.map((h) => formOf(h.fast, h.wait)));
  const [wrong, setWrong] = useState<(Wrong<keyof PriceForm> & { i: number }) | null>(null);
  const [sureOf, setSureOf] = useState<{ said: string; key: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const key = JSON.stringify(v), asked = sureOf?.key === key;
  useEffect(() => { form.current?.querySelector('input')?.focus(); }, []);
  useEffect(() => { if (wrong) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const read = v.map(readPrices), i = read.findIndex((r) => 'error' in r);
    if (i >= 0) { setWrong({ ...(read[i] as Wrong<keyof PriceForm>), i }); return; }
    const p = good(read);
    const odd = p.map((x, n) => oddPrice(x, homes[n].fast.rentCents)).filter(Boolean).join(' ');
    if (odd && !asked) { setSureOf({ said: odd, key }); return; }
    onSave(p);
  };
  return (
    <form ref={form} className="lx-edit" noValidate onSubmit={send}>
      {homes.map((h, i) => (
        <div key={`${h.address}${h.zip}`} role="group" aria-label={h.address}>
          <h4>{h.address}, {h.city} {h.zip}</h4>
          <PriceFields v={v[i]} bad={wrong?.i === i ? wrong : null} on={(p) => { setWrong(null); setV(v.map((f, n) => (n === i ? { ...f, ...p } : f))); }} />
        </div>
      ))}
      <p className="lx-muted">Check the ZIP, and check the prices against your market report: the page gives them as yours.</p>
      {asked && !busy && <p className="pf-alert" role="alert">{sureOf.said} Is that right? Change it, or press the button again.</p>}
      <p className="lx-ways"><button className="mx-btn" disabled={busy}>{busy ? 'Saving' : asked ? `Yes, it is right. ${button}` : button}</button><button type="button" className="mx-link" disabled={busy} onClick={onCancel}>Cancel</button></p>
    </form>
  );
}
const good = (read: ReturnType<typeof readPrices>[]) => read.filter((r) => !('error' in r)) as Exclude<ReturnType<typeof readPrices>, Wrong<keyof PriceForm>>[];
