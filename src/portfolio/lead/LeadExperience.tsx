import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Clock, FileText, Info, Phone, Search, X } from 'lucide-react';
import type { AskTopic, Sent } from '../map/TeamArea';
import { BlobReveal, HouseArt, HouseBlueprint } from '../HouseArt';
import { greeting } from '../map/Experience';
import { MapShell } from '../map/MapShell';
import { HUES, type Station, type StationKey } from '../map/stations';
import { money } from '../ui';
import {
  ANSWERS, PAPERS, PLAN, RESERVE, TEAM, TOPIC, answersFor, at, compare, firstYear, month, openedBy, personFor, plan, record,
  type Answer, type Lead, type LeadHome, type Paper, type Speed, type Topic, type Who,
} from './lead';
import { Face } from '../map/Face';
import './lead.css';

const street = (h: LeadHome) => h.home.address;
type Log = (o: Parameters<typeof record>[1]) => void;

/** A real lead's page: where what they open and ask goes. Left out in the demo, which sends nothing. */
export interface LiveLead {
  opened: (o: Parameters<typeof record>[1]) => void;
  ask: (topic: AskTopic, text: string, email: string | null) => Promise<Sent | { error: string }>;
  /** Without an email we ask for one before a question. */
  hasEmail: boolean;
  /** Who answers each topic. */
  team: { topic: AskTopic; name: string; title: string }[];
}

function Picture({ h, intro }: { h: LeadHome; intro?: boolean }) {
  const { style, palette, beds, baths, sqft, yearBuilt } = h.home;
  const [photo, setPhoto] = useState(h.photo);
  // The street picture when there is one; the drawing when it does not load.
  if (photo) return <span className="lx-pic lx-photo"><img src={photo} alt={`${h.home.address} from the street`} onError={() => setPhoto(undefined)} /><small>Google Street View</small></span>;
  return <BlobReveal intro={intro} label="See the plan" className="lx-pic" base={<HouseArt style={style} palette={palette} />} reveal={<HouseBlueprint style={style} facts={{ beds, baths, sqft, yearBuilt }} />} />;
}

/** A lead's page: the owner's map, before they are an owner. */
export function LeadExperience({ lead, index, onHome, phone, live }: { lead: Lead; index: number; onHome: (i: number) => void; phone: string; live?: LiveLead }) {
  const h = lead.homes[index];
  const [t, setT] = useState(() => (compare(h).better === 'wait' ? 1 : 0));
  const pick = at(h, t);
  const kept = month(pick.rentCents).keepCents;
  // Kept in this browser too, for the "opened" marks.
  const log: Log = (o) => { record(lead.key, o); live?.opened(o); };

  const stations = useMemo<Station[]>(() => {
    const s = (key: StationKey, name: string, status: string): Station => ({ key, name, status, news: 1, newsKey: h.home.id, hue: HUES[key] });
    return [
      s('homes', 'Your home', 'What we found'),
      s('rent', 'Your rent', `${money(at(h, 0).rentCents)} to ${money(at(h, 1).rentCents)}`),
      s('keep', 'What you keep', `${money(kept)} most months`),
      s('papers', 'Papers', `${PAPERS.length}, all one click`),
      s('team', 'Your team', 'Who does what'),
      s('ask', 'Ask', 'Straight answers'),
      s('start', 'How it starts', `Rented by day ${plan(pick.days)[3].day}`),
    ];
  }, [h, kept, pick.days]);

  const readPaper = (p: Paper) => {
    log({ kind: 'paper', key: p.key, label: p.name });
    window.open(p.href, '_blank', 'noopener');
  };
  return (
    <>
      <MapShell
        id={`lead-${lead.key}-${h.home.id}`}
        stations={stations}
        facts={{
          hello: `${greeting()}, ${lead.first}`, headline: ['Your home would rent for', `${money(h.fast.rentCents)}.`],
          sub: `${street(h)}, ${h.home.city} · in about ${h.fast.days} days`,
          streak: 0, nextPayout: null, counts: false, left: 'stops to see', done: 'You have seen it all',
          above: lead.homes.length > 1 && (
            <div className="mx-seg lx-homes" role="radiogroup" aria-label="Which home">
              {lead.homes.map((x, i) => <button key={x.home.id} type="button" role="radio" aria-checked={i === index} className={i === index ? 'is-on' : ''} onClick={() => onHome(i)}>{street(x)}</button>)}
            </div>
          ),
          picture: <div className="lx-hero"><Picture key={h.home.id} h={h} intro /></div>,
        }}
        onOpened={(st) => log({ kind: 'page', key: st.key, label: st.name })}
      >
        {(st) => (
          <div className="lx">
            {st.key === 'homes' && <HomeStop h={h} log={log} />}
            {st.key === 'rent' && <RentStop h={h} t={t} onT={setT} log={log} />}
            {st.key === 'keep' && <KeepStop pick={pick} />}
            {st.key === 'papers' && <PapersStop lead={lead.key} onRead={readPaper} />}
            {st.key === 'team' && <TeamStop phone={phone} log={log} live={live} />}
            {st.key === 'ask' && <AskStop phone={phone} log={log} live={live} />}
            {st.key === 'start' && <StartStop pick={pick} phone={phone} onRead={() => readPaper(PAPERS[0])} />}
            <p className="lx-foot"><Info size={14} aria-hidden="true" /> {live ? '' : 'Demo with invented homes. '}Westrom sees what you open here, so we can help when we talk.</p>
          </div>
        )}
      </MapShell>
    </>
  );
}

/* ---------------- Your home ---------------- */

function HomeStop({ h, log }: { h: LeadHome; log: Log }) {
  const [right, setRight] = useState<'yes' | 'no' | null>(null);
  const { home } = h;
  // Only what is known.
  const facts = ([
    ['Size', home.sqft && `${home.sqft.toLocaleString()} sq ft`], ['Built', home.yearBuilt && String(home.yearBuilt)], ['Floors', h.stories && String(h.stories)],
    ['Pool', h.pool === null ? null : h.pool ? 'Yes' : 'No'], ['Owned since', h.ownedSince && String(h.ownedSince)], ['County value', h.countyValueCents && money(h.countyValueCents)],
  ] as [string, string | null][]).filter((f): f is [string, string] => !!f[1]);
  const [rooms, setRooms] = useState({ beds: '', baths: '' });
  const say = (v: 'yes' | 'no') => { setRight(v); log({ kind: 'fact', key: 'rooms', label: v === 'yes' ? 'Confirmed the bedrooms' : 'Said the bedrooms are wrong' }); };
  return (
    <section className="lx-home">
      <div className="lx-home-pic"><Picture h={h} /></div>
      <div>
        <h3 className="lx-h">{home.address}</h3>
        <p className="lx-muted">{home.city}, TX {home.zip}{home.county && ` · from the ${home.county} County record`}</p>
        <dl className="lx-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div className="lx-check" aria-live="polite">
          {right === null && !home.beds ? (
            <form onSubmit={(e) => { e.preventDefault(); setRight('yes'); log({ kind: 'fact', key: 'rooms', label: `Says ${rooms.beds} bedrooms${rooms.baths ? `, ${rooms.baths} baths` : ''}` }); }}>
              <p><b>How many bedrooms and baths?</b> The county does not say.</p>
              <div>
                <label className="lx-room">Bedrooms <input required type="number" min={0} max={12} inputMode="numeric" value={rooms.beds} onChange={(e) => setRooms({ ...rooms, beds: e.target.value })} /></label>
                <label className="lx-room">Baths <input type="number" min={0} max={12} step={0.5} inputMode="decimal" value={rooms.baths} onChange={(e) => setRooms({ ...rooms, baths: e.target.value })} /></label>
                <button className="mx-btn">Save</button>
              </div>
            </form>
          ) : right === null ? (
            <>
              <p><b>{home.beds} bedrooms{home.baths ? `, ${home.baths} baths` : ''}?</b> The county does not say.</p>
              <div><button type="button" className="mx-btn" onClick={() => say('yes')}>That’s right</button><button type="button" className="mx-btn is-quiet" onClick={() => say('no')}>Not quite</button></div>
            </>
          ) : <p><Check size={18} aria-hidden="true" /> <b>{right === 'yes' ? 'Thank you.' : 'We will ask you on the call.'}</b></p>}
        </div>
      </div>
    </section>
  );
}

/* ---------------- The rent, at two speeds ---------------- */

function RentStop({ h, t, onT, log }: { h: LeadHome; t: number; onT: (t: number) => void; log: Log }) {
  const pick = at(h, t);
  const c = compare(h);
  const choose = (v: number) => { onT(v); const s = at(h, v); log({ kind: 'price', key: String(v), label: `${money(s.rentCents)} in about ${s.days} days` }); };
  return (
    <section>
      <div className="lx-speeds" role="radiogroup" aria-label="Which price">
        {([['Rent it fast', 0, h.fast], ['Wait for more', 1, h.wait]] as const).map(([name, v, s]) => (
          <button key={name} type="button" role="radio" aria-checked={t === v} className={`lx-speed${t === v ? ' is-on' : ''}`} onClick={() => choose(v)}>
            <span className="lx-k">{name}</span>
            <b className="lx-big">{money(s.rentCents)}</b>
            <span className="lx-days"><Clock size={15} aria-hidden="true" /> about {s.days} days</span>
            <span className="lx-year">{money(firstYear(s))} <small>in the first year</small>{(c.better === 'fast') === (v === 0) && <i>+{money(c.byCents)}</i>}</span>
          </button>
        ))}
      </div>
      <p className="lx-verdict">
        {c.better === 'fast'
          ? <><b>Faster wins here.</b> Waiting costs {money(c.costCents)} in empty days. The higher rent needs {c.monthsBack} months to win it back.</>
          : <><b>Waiting pays here.</b> It costs {money(c.costCents)} in empty days, and the higher rent wins it back in {c.monthsBack} months.</>}
      </p>
      <blockquote className="lx-jonsays"><p>{RESERVE}</p><cite>Jon Westrom</cite></blockquote>
      {h.nearby.length >= 3 && <Nearby h={h} pick={pick} />}
      <label className="lx-slide">
        <span>Try a price in between</span>
        <input type="range" min={0} max={1} step={0.05} value={t} onChange={(e) => onT(Number(e.target.value))} onPointerUp={(e) => choose(Number(e.currentTarget.value))} onKeyUp={(e) => choose(Number(e.currentTarget.value))} aria-valuetext={`${money(pick.rentCents)}, about ${pick.days} days`} />
        <output><b>{money(pick.rentCents)}</b> in about {pick.days} days</output>
      </label>
    </section>
  );
}

const W = 640, H = 270, PAD = { l: 58, r: 20, t: 22, b: 38 };

/** Homes like this one that leased nearby: one dot each, and the price being considered. */
function Nearby({ h, pick }: { h: LeadHome; pick: Speed }) {
  const [over, setOver] = useState<number | null>(null);
  const rents = [...h.nearby.map((n) => n.rentCents), h.fast.rentCents, h.wait.rentCents];
  const step = 10_000;
  const lo = Math.floor(Math.min(...rents) / step) * step, hi = Math.ceil(Math.max(...rents) / step) * step;
  // Across: days to rent when known (the demo), else the size of each home.
  const byDays = h.nearby.every((n) => n.days !== undefined);
  const sizes = [...h.nearby.map((n) => n.sqft ?? 0), h.home.sqft ?? 0].filter(Boolean);
  const from = byDays ? 0 : Math.floor((Math.min(...sizes) - 100) / 200) * 200, to = byDays ? 50 : Math.ceil((Math.max(...sizes) + 100) / 200) * 200;
  const x = (v: number) => PAD.l + ((v - from) / (to - from)) * (W - PAD.l - PAD.r);
  const across = (n: { days?: number; sqft?: number | null }) => (byDays ? n.days! : n.sqft || h.home.sqft || from);
  const mine = byDays ? pick.days : h.home.sqft ?? (from + to) / 2;
  const marks = byDays ? [0, 10, 20, 30, 40, 50] : Array.from({ length: 5 }, (_, i) => Math.round(from + (i * (to - from)) / 4));
  const unit = (n: { days?: number; sqft?: number | null }) => (byDays ? `${n.days} days` : n.sqft ? `${n.sqft.toLocaleString()} sq ft` : 'size not known');
  const y = (r: number) => H - PAD.b - ((r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const o = over === null ? null : h.nearby[over];
  const right = x(mine) > W * 0.6;
  return (
    <figure className="lx-chart">
      <figcaption><b>{byDays ? `${h.nearby.length} homes like yours that rented nearby` : `What ${h.nearby.length} homes we look after near you rent for`}</b></figcaption>
      <div className="lx-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Nearby homes by ${byDays ? 'days to rent' : 'size'} and monthly rent. Yours: ${money(pick.rentCents)}, about ${pick.days} days.`}>
          {ticks.map((r) => <g key={r}><path d={`M${PAD.l} ${y(r)}H${W - PAD.r}`} className="lx-grid" /><text x={PAD.l - 10} y={y(r) + 4} textAnchor="end">{money(r)}</text></g>)}
          {marks.map((d, i) => <text key={d} x={x(d)} y={H - 14} textAnchor={i === marks.length - 1 && !byDays ? 'end' : 'middle'}>{byDays ? (d === 0 ? 'Day 0' : d) : `${d.toLocaleString()}${i === 0 ? ' sq ft' : ''}`}</text>)}
          {h.nearby.map((n, i) => (
            <g key={`${n.street}${i}`} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)}>
              <circle cx={x(across(n))} cy={y(n.rentCents)} r={18} fill="transparent" />
              <circle cx={x(across(n))} cy={y(n.rentCents)} r={over === i ? 8 : 6} className="lx-dot" />
            </g>
          ))}
          <g className="lx-you" style={{ transform: `translate(${x(mine)}px, ${y(pick.rentCents)}px)` }}>
            <circle r={11} />
            <text x={right ? -20 : 20} y={-14} textAnchor={right ? 'end' : 'start'}>Your home</text>
          </g>
        </svg>
        {o && <span className="lx-tip" style={{ left: `${(x(across(o)) / W) * 100}%`, top: `${(y(o.rentCents) / H) * 100}%` }}><b>{money(o.rentCents)}</b> {o.street}, {unit(o)}</span>}
      </div>
      <details><summary>See the list</summary>
        <table className="lx-table"><thead><tr><th scope="col">Street</th><th scope="col">{byDays ? 'Days' : 'Size'}</th><th scope="col">Rent</th></tr></thead><tbody>{h.nearby.map((n, i) => <tr key={`${n.street}${i}`}><td>{n.street}</td><td>{byDays ? n.days : unit(n)}</td><td>{money(n.rentCents)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}

/* ---------------- What you keep ---------------- */

const REPAIR = 24_000;
function KeepStop({ pick }: { pick: Speed }) {
  const [repair, setRepair] = useState(false);
  const m = month(pick.rentCents, repair ? REPAIR : 0);
  const once: [string, string, string][] = [
    ['Set-up', money(PLAN.setUpCents), 'once'], ['New tenant', money(pick.rentCents * PLAN.newLeaseRate), '75% of a month, per new lease'],
    ['Renewal', money(PLAN.renewalCents), 'when they stay'], ['Reserve', money(PLAN.reserveCents), 'held for repairs, stays yours'],
  ];
  return (
    <section>
      <p className="mx-answer-k">You keep, each month</p>
      <p className="mx-answer-big" key={m.keepCents}>{money(m.keepCents)}</p>
      <p className="lx-muted">at {money(pick.rentCents)} rent, before your own mortgage, taxes and insurance</p>
      <div className="mx-flow">
        <div className="mx-flow-row"><span className="mx-flow-k">Rent</span><div className="mx-flow-bar"><b>{money(m.inCents)}</b></div></div>
        <div className="mx-flow-row"><span className="mx-flow-k">Goes to</span>
          <div className="mx-flow-split"><span className="is-fee" style={{ flexGrow: m.feeCents }} />{repair && <span className="is-repair" style={{ flexGrow: REPAIR }} />}<span className="is-payout" style={{ flexGrow: m.keepCents }} /></div>
        </div>
        <ul className="mx-flow-legend">
          <li><span><i className="is-fee" />Westrom’s fee <b>{money(m.feeCents)}</b></span></li>
          {repair && <li><span><i className="is-repair" />Repair <b>{money(REPAIR)}</b></span></li>}
          <li><span><i className="is-payout" />You <b>{money(m.keepCents)}</b></span></li>
        </ul>
      </div>
      <button type="button" className="lx-toggle" role="switch" aria-checked={repair} onClick={() => setRepair((v) => !v)}><i aria-hidden="true" /> Show a month with a {money(REPAIR)} repair</button>
      <h4 className="mx-sheet-h">Only sometimes</h4>
      <ul className="lx-once">{once.map(([k, v, w]) => <li key={k}><span>{k}<small>{w}</small></span><b>{v}</b></li>)}</ul>
      <a className="lx-peek" href="/portfolio-preview?as=andrew&s=money" target="_blank" rel="noopener"><span><b>See an owner’s Money page</b>A sample: every dollar, with the bill behind it.</span><ArrowUpRight aria-hidden="true" /></a>
    </section>
  );
}

/* ---------------- Papers ---------------- */

function PapersStop({ lead, onRead }: { lead: string; onRead: (p: Paper) => void }) {
  const [read, setRead] = useState(() => new Set(openedBy(lead).filter((o) => o.kind === 'paper').map((o) => o.key)));
  const row = (p: Paper) => (
    <li key={p.key}>
      <button type="button" onClick={() => { onRead(p); setRead((s) => new Set(s).add(p.key)); }}>
        <span className={`lx-sheet${read.has(p.key) ? ' is-read' : ''}`}>{read.has(p.key) ? <Check size={18} aria-label="Opened" /> : <FileText size={18} aria-hidden="true" />}</span>
        <span className="lx-paper"><b>{p.name}</b><small>{p.line}{p.pages && <i>{p.pages} {p.pages === 1 ? 'page' : 'pages'}</i>}</small></span>
        <ArrowUpRight size={18} aria-label="opens in a new tab" />
      </button>
    </li>
  );
  return (
    <section>
      <h4 className="mx-sheet-h">Start with these</h4>
      <ul className="lx-papers is-first">{PAPERS.filter((p) => p.first).map(row)}</ul>
      <h4 className="mx-sheet-h">When you want more</h4>
      <ul className="lx-papers">{PAPERS.filter((p) => !p.first).map(row)}</ul>
    </section>
  );
}

/* ---------------- The team ---------------- */

function TeamStop({ phone, log, live }: { phone: string; log: Log; live?: LiveLead }) {
  const named = (k: Who) => live?.team.find((t) => t.topic === TOPIC[k]);
  const [open, setOpen] = useState<Who>('jon');
  return (
    <section>
      <p className="lx-lede">Know who does what. Tap a person.</p>
      <ul className="mx-team">
        {TEAM.map((p) => (
          <li key={p.key} className={open === p.key ? 'is-on' : ''}>
            <button type="button" className="mx-team-head" aria-expanded={open === p.key} onClick={() => { setOpen(p.key); log({ kind: 'person', key: p.key, label: p.name }); }}>
              <Face who={p.key} /><span><b>{p.name}</b><small>{p.line}</small></span>
              {p.key !== 'jon' && named(p.key) && <em>{named(p.key)!.name}</em>}
            </button>
            {open === p.key && (
              <div className="mx-team-more is-row">
                {p.ask.map((q) => <span key={q}>“{q}”</span>)}
                <a className="mx-btn" href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Phone size={16} aria-hidden="true" /> Call</a>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- Ask ---------------- */

const TOPICS: Topic[] = ['Cost', 'Renting', 'Repairs', 'Protection', 'Leaving'];

function AskStop({ phone, log, live }: { phone: string; log: Log; live?: LiveLead }) {
  const [params] = useSearchParams();
  const to = (k: StationKey) => { const p = new URLSearchParams(params); p.set('s', k); return { search: `?${p}` }; };
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState<Topic>('Cost');
  const [sent, setSent] = useState<{ to: string; text: string } | null>(null);
  const [email, setEmail] = useState('');
  const [known, setKnown] = useState(live?.hasEmail ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = q.trim();
  const found = answersFor(typed);
  const shown = found.length ? found : typed ? [] : ANSWERS.filter((a) => a.topic === topic);
  const who = personFor(typed);
  const name = live?.team.find((t) => t.topic === TOPIC[who.key])?.name ?? who.name.split(',')[0];
  const send = async () => {
    if (busy) return;
    // A real question is written down by the API when it is sent; the demo only notes it here.
    if (!live) { log({ kind: 'question', key: 'person', label: typed.slice(0, 160) }); setSent({ to: name, text: 'In this demo nothing is sent.' }); setQ(''); return; }
    setBusy(true); setError(null);
    const r = await live.ask(TOPIC[who.key], typed, known ? null : email.trim());
    setBusy(false);
    if ('error' in r) { setError(r.error); return; }
    setKnown(true); setQ('');
    setSent({ to: r.to, text: r.test ? 'A test: it goes to you, not to the team.' : r.state === 'sent' ? 'The answer comes to your email.' : 'The email is slow right now; we keep trying.' });
  };
  const item = (a: Answer, first: boolean) => (
    <details key={a.key} open={first && !!typed} onToggle={(e) => { if (e.currentTarget.open) log({ kind: 'question', key: a.key, label: a.q }); }}>
      <summary>{a.q}<ChevronRight size={18} aria-hidden="true" /></summary>
      <p>{a.a}{a.see && <> <Link to={to(a.see.station)}>{a.see.label}</Link></>}</p>
    </details>
  );
  return (
    <section>
      <form className="lx-ask" onSubmit={(e) => { e.preventDefault(); if (typed && !found.length && known) void send(); }}>
        <Search size={20} aria-hidden="true" />
        <label className="mx-sr" htmlFor="lx-q">Your question</label>
        <input id="lx-q" value={q} onChange={(e) => { setQ(e.target.value); setSent(null); }} placeholder="Ask anything about us" autoComplete="off" maxLength={200} />
        {q && <button type="button" onClick={() => setQ('')} aria-label="Clear"><X size={16} aria-hidden="true" /></button>}
      </form>
      <div aria-live="polite">
        {sent && <p className="lx-sent"><Check size={18} aria-hidden="true" /><span><b>{live ? 'Sent to' : 'It would go to'} {sent.to}.</b> {sent.text}</span></p>}
        {typed && (
          <form className="lx-person" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <Face who={who.key} />
            <span><b>{found.length ? 'Not what you meant?' : 'That one needs a person.'}</b>{name} can answer it.</span>
            {!known && <label className="lx-mail">Your email, for the answer <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>}
            <button className="mx-btn" disabled={busy}>{busy ? 'Sending' : 'Send it'} <ArrowRight size={16} aria-hidden="true" /></button>
            {error && <p className="pf-alert" role="alert">{error}</p>}
          </form>
        )}
      </div>
      {!typed && (
        <div className="mx-chipset lx-topics" role="radiogroup" aria-label="Topic">
          {TOPICS.map((x) => <button key={x} type="button" role="radio" aria-checked={topic === x} className={topic === x ? 'is-on' : ''} onClick={() => setTopic(x)}>{x}</button>)}
        </div>
      )}
      <div className="lx-faq" key={typed ? 'found' : topic}>{shown.map((a, i) => item(a, i === 0))}</div>
      <a className="mx-ask" href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Phone size={15} aria-hidden="true" /> Rather talk? {phone}</a>
    </section>
  );
}

/* ---------------- From yes to rented: a house that lights up floor by floor ---------------- */

function StartStop({ pick, phone, onRead }: { pick: Speed; phone: string; onRead: () => void }) {
  const steps = plan(pick.days);
  const [on, setOn] = useState(0);
  const s = steps[on];
  return (
    <section className="lx-start">
      <div className="lx-tower" role="tablist" aria-label="Steps" aria-orientation="vertical">
        <span className="lx-tower-roof" aria-hidden="true" />
        {steps.map((x, i) => ({ x, i })).reverse().map(({ x, i }) => (
          <button key={x.key} type="button" role="tab" aria-selected={i === on} className={i < on ? 'is-done' : i === on ? 'is-now' : ''} style={{ ['--i' as string]: i }} onClick={() => setOn(i)}>
            <span className="lx-win" aria-hidden="true"><i /><i /></span><b>{x.name}</b><small>Day {x.day}</small>
          </button>
        ))}
      </div>
      <div className="lx-step" key={s.key}>
        <p className="lx-k">Day {s.day}</p>
        <h3 className="lx-h">{s.name}</h3>
        <dl><div><dt>We</dt><dd>{s.us.replace(/^We /, '').replace(/^./, (c) => c.toUpperCase())}</dd></div><div><dt>You</dt><dd>{s.you}</dd></div></dl>
        {on < steps.length - 1
          ? <button type="button" className="mx-btn" onClick={() => setOn(on + 1)}>Next floor <ArrowRight size={16} aria-hidden="true" /></button>
          : <p className="lx-muted">Then this page becomes your owner page.</p>}
        <p className="lx-muted lx-small">Example timing at {money(pick.rentCents)}.</p>
      </div>
      <div className="lx-go">
        <button type="button" className="mx-btn" onClick={onRead}>Read the agreement</button>
        <a className="mx-btn is-quiet" href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Phone size={16} aria-hidden="true" /> Call Jon</a>
      </div>
    </section>
  );
}

