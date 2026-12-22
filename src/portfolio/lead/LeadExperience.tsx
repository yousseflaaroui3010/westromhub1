import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Clock, FileText, Info, Phone, Search, X } from 'lucide-react';
import { BlobReveal, HouseArt, HouseBlueprint } from '../HouseArt';
import { greeting } from '../map/Experience';
import { MapShell } from '../map/MapShell';
import { HUES, type Station, type StationKey } from '../map/stations';
import { useSheet } from '../map/useSheet';
import { money } from '../ui';
import {
  ANSWERS, PAPERS, PLAN, TEAM, answersFor, at, compare, firstYear, month, openedBy, personFor, plan, record,
  type Answer, type Lead, type LeadHome, type Paper, type Speed, type Topic, type Who,
} from './lead';
import './lead.css';

const street = (h: LeadHome) => h.home.address;
type Log = (o: Parameters<typeof record>[1]) => void;

function Picture({ h, intro }: { h: LeadHome; intro?: boolean }) {
  const { style, palette, beds, baths, sqft, yearBuilt } = h.home;
  return <BlobReveal intro={intro} label="See the plan" className="lx-pic" base={<HouseArt style={style} palette={palette} />} reveal={<HouseBlueprint style={style} facts={{ beds, baths, sqft, yearBuilt }} />} />;
}

/** A lead's page: the owner's map, before they are an owner. */
export function LeadExperience({ lead, index, onHome, phone }: { lead: Lead; index: number; onHome: (i: number) => void; phone: string }) {
  const h = lead.homes[index];
  const [t, setT] = useState(() => (compare(h).better === 'wait' ? 1 : 0));
  const [doc, setDoc] = useState<Paper | null>(null);
  const pick = at(h, t);
  const kept = month(pick.rentCents).keepCents;
  const log: Log = (o) => record(lead.key, o);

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
    if (p.href) window.open(p.href, '_blank', 'noopener'); else setDoc(p);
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
            {st.key === 'team' && <TeamStop phone={phone} log={log} />}
            {st.key === 'ask' && <AskStop phone={phone} log={log} />}
            {st.key === 'start' && <StartStop pick={pick} phone={phone} onRead={() => readPaper(PAPERS[0])} />}
            <p className="lx-foot"><Info size={14} aria-hidden="true" /> Demo with invented homes. Westrom sees what you open here, so we can help when we talk.</p>
          </div>
        )}
      </MapShell>
      {doc && <PaperView paper={doc} onClose={() => setDoc(null)} />}
    </>
  );
}

/* ---------------- Your home ---------------- */

function HomeStop({ h, log }: { h: LeadHome; log: Log }) {
  const [right, setRight] = useState<'yes' | 'no' | null>(null);
  const { home } = h;
  const facts: [string, string][] = [
    ['Size', `${home.sqft!.toLocaleString()} sq ft`], ['Built', String(home.yearBuilt)], ['Floors', String(h.stories)],
    ['Pool', h.pool ? 'Yes' : 'No'], ['Yours since', String(h.ownedSince)], ['County value', money(h.countyValueCents)],
  ];
  const say = (v: 'yes' | 'no') => { setRight(v); log({ kind: 'fact', key: 'rooms', label: v === 'yes' ? 'Confirmed the bedrooms' : 'Said the bedrooms are wrong' }); };
  return (
    <section className="lx-home">
      <div className="lx-home-pic"><Picture h={h} /></div>
      <div>
        <h3 className="lx-h">{home.address}</h3>
        <p className="lx-muted">{home.city}, TX {home.zip} · from the {home.county} County record</p>
        <dl className="lx-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div className="lx-check" aria-live="polite">
          {right === null ? (
            <>
              <p><b>{home.beds} bedrooms, {home.baths} baths?</b> The county does not say.</p>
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
      <Nearby h={h} pick={pick} />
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
  const x = (d: number) => PAD.l + (d / 50) * (W - PAD.l - PAD.r);
  const y = (r: number) => H - PAD.b - ((r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const o = over === null ? null : h.nearby[over];
  const right = pick.days > 30;
  return (
    <figure className="lx-chart">
      <figcaption><b>{h.nearby.length} homes like yours that rented nearby</b></figcaption>
      <div className="lx-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Nearby homes by days to rent and monthly rent. Yours at ${money(pick.rentCents)} would take about ${pick.days} days.`}>
          {ticks.map((r) => <g key={r}><path d={`M${PAD.l} ${y(r)}H${W - PAD.r}`} className="lx-grid" /><text x={PAD.l - 10} y={y(r) + 4} textAnchor="end">{money(r)}</text></g>)}
          {[0, 10, 20, 30, 40, 50].map((d) => <text key={d} x={x(d)} y={H - 14} textAnchor="middle">{d === 0 ? 'Day 0' : d}</text>)}
          {h.nearby.map((n, i) => (
            <g key={n.street} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)}>
              <circle cx={x(n.days)} cy={y(n.rentCents)} r={18} fill="transparent" />
              <circle cx={x(n.days)} cy={y(n.rentCents)} r={over === i ? 8 : 6} className="lx-dot" />
            </g>
          ))}
          <g className="lx-you" style={{ transform: `translate(${x(pick.days)}px, ${y(pick.rentCents)}px)` }}>
            <circle r={11} />
            <text x={right ? -20 : 20} y={-14} textAnchor={right ? 'end' : 'start'}>Your home</text>
          </g>
        </svg>
        {o && <span className="lx-tip" style={{ left: `${(x(o.days) / W) * 100}%`, top: `${(y(o.rentCents) / H) * 100}%` }}><b>{money(o.rentCents)}</b> {o.street}, {o.days} days</span>}
      </div>
      <details><summary>See the list</summary>
        <table className="lx-table"><thead><tr><th scope="col">Street</th><th scope="col">Days</th><th scope="col">Rent</th></tr></thead><tbody>{h.nearby.map((n) => <tr key={n.street}><td>{n.street}</td><td>{n.days}</td><td>{money(n.rentCents)}</td></tr>)}</tbody></table>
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
      <a className="lx-peek" href="/portfolio-preview?as=andrew&s=money" target="_blank" rel="noopener"><span><b>See an owner’s Money page</b>Every dollar, with the bill behind it.</span><ArrowUpRight aria-hidden="true" /></a>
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
        <span className="lx-paper"><b>{p.name}</b><small>{p.line}</small></span>
        {p.href ? <ArrowUpRight size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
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

function PaperView({ paper, onClose }: { paper: Paper; onClose: () => void }) {
  const ref = useSheet(onClose);
  return (
    <div className="mx-scrim is-doc" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="mx-doc" role="dialog" aria-modal="true" aria-label={paper.name} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <div className="mx-paper">
          <span className="mx-watermark" aria-hidden="true">Sample</span>
          <p className="mx-paper-k">In short</p>
          <h3>{paper.name}</h3>
          <ul className="lx-points">{paper.points?.map((x) => <li key={x}><Check size={16} aria-hidden="true" />{x}</li>)}</ul>
        </div>
        <p className="mx-doc-note">Demo. The full document opens here once it is added.</p>
      </div>
    </div>
  );
}

/* ---------------- The team ---------------- */

const FACE: Record<Who, string> = { jon: '#c38b2c', leasing: '#3f6187', manager: '#6a4c7a', repairs: '#b4532f', accounting: '#2f7a55' };
function Face({ who }: { who: Who }) {
  return (
    <svg className="lx-face" viewBox="0 0 64 64" aria-hidden="true" stroke="#1b1d22" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <circle cx="32" cy="32" r="31" fill={FACE[who]} stroke="none" opacity=".18" />
      <path d="M12 58c1-12 8-17 20-17s19 5 20 17" fill={FACE[who]} /><circle cx="32" cy="26" r="11" fill="#fbf8f1" />
      {who === 'jon' && <path d="M27 41l5 6 5-6M32 47v8M21 23c1-9 21-9 22 0" />}
      {who === 'leasing' && <path d="M21 25c0-13 22-13 22 0M40 50h8M44 46v8" />}
      {who === 'manager' && <path d="M21 27c-2-14 24-14 22 0 0 5 2 7 2 9M21 27c0 5-2 7-2 9" />}
      {who === 'repairs' && <path d="M20 22h24M22 22c0-11 20-11 20 0" fill="#ffd27a" />}
      {who === 'accounting' && <><circle cx="28" cy="26" r="3.4" /><circle cx="36.5" cy="26" r="3.4" /><path d="M31.4 26h1.7M22 21c3-8 17-8 20 0" /></>}
    </svg>
  );
}

function TeamStop({ phone, log }: { phone: string; log: Log }) {
  const [open, setOpen] = useState<Who>('jon');
  return (
    <section>
      <p className="lx-lede">Know who does what. Tap a person.</p>
      <ul className="lx-team">
        {TEAM.map((p) => (
          <li key={p.key} className={open === p.key ? 'is-on' : ''}>
            <button type="button" aria-expanded={open === p.key} onClick={() => { setOpen(p.key); log({ kind: 'person', key: p.key, label: p.name }); }}>
              <Face who={p.key} /><span><b>{p.name}</b><small>{p.line}</small></span>
            </button>
            {open === p.key && (
              <div className="lx-team-more">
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

function AskStop({ phone, log }: { phone: string; log: Log }) {
  const [params] = useSearchParams();
  const to = (k: StationKey) => { const p = new URLSearchParams(params); p.set('s', k); return { search: `?${p}` }; };
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState<Topic>('Cost');
  const [sent, setSent] = useState<string | null>(null);
  const typed = q.trim();
  const found = answersFor(typed);
  const shown = found.length ? found : typed ? [] : ANSWERS.filter((a) => a.topic === topic);
  const who = personFor(typed);
  const send = () => { log({ kind: 'question', key: 'person', label: typed.slice(0, 160) }); setSent(typed); setQ(''); };
  const item = (a: Answer, first: boolean) => (
    <details key={a.key} open={first && !!typed} onToggle={(e) => { if (e.currentTarget.open) log({ kind: 'question', key: a.key, label: a.q }); }}>
      <summary>{a.q}<ChevronRight size={18} aria-hidden="true" /></summary>
      <p>{a.a}{a.see && <> <Link to={to(a.see.station)}>{a.see.label}</Link></>}</p>
    </details>
  );
  return (
    <section>
      <form className="lx-ask" onSubmit={(e) => { e.preventDefault(); if (typed && !found.length) send(); }}>
        <Search size={20} aria-hidden="true" />
        <label className="mx-sr" htmlFor="lx-q">Your question</label>
        <input id="lx-q" value={q} onChange={(e) => { setQ(e.target.value); setSent(null); }} placeholder="Ask anything about us" autoComplete="off" maxLength={200} />
        {q && <button type="button" onClick={() => setQ('')} aria-label="Clear"><X size={16} aria-hidden="true" /></button>}
      </form>
      <div aria-live="polite">
        {sent && <p className="lx-sent"><Check size={18} aria-hidden="true" /><span><b>Kept for {personFor(sent).name.split(',')[0]}.</b> In this demo nothing is sent.</span></p>}
        {typed && (
          <div className="lx-person">
            <Face who={who.key} />
            <span><b>{found.length ? 'Not what you meant?' : 'That one needs a person.'}</b>{who.name.split(',')[0]} can answer it.</span>
            <button type="button" className="mx-btn" onClick={send}>Send it <ArrowRight size={16} aria-hidden="true" /></button>
          </div>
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

