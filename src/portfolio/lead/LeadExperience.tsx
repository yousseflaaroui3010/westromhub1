import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Clock, FileText, Info, Phone, Search, X } from 'lucide-react';
import type { AskTopic, Sent } from '../map/TeamArea';
import { BlobReveal, HouseArt, HouseBlueprint } from '../HouseArt';
import { greeting } from '../map/Experience';
import { MapShell } from '../map/MapShell';
import { HUES, type Station, type StationKey } from '../map/stations';
import { money } from '../ui';
import {
  ANSWERS, DEMO_TEAM, PAPERS, PLAN, RESERVE, TEAM, TOPIC, answersFor, askSaid, at, callWords, compare, firstVisit, firstYear, keepEmail, labelSpot, month, myEmail, officeOf, openedBy, personFor, personOf, plan, priceName, record, whenSettled,
  type Answer, type AskSaid, type Lead, type LeadHome, type Paper, type Nearby, type Person, type Source, type Speed, type Topic, type Who,
} from './lead';
import { Face } from '../map/Face';
import './lead.css';

const street = (h: LeadHome) => h.home.address;
type Log = (o: Parameters<typeof record>[1]) => void;

/** A question sent: `emailHint` is the masked address the answer goes to. */
export type LeadSent = Sent & { emailHint: string | null };
/** A real lead's page: where what they open and ask goes. Left out in the demo, which sends nothing. */
export interface LiveLead {
  opened: (o: Parameters<typeof record>[1]) => void;
  ask: (topic: AskTopic, text: string, email: string | null) => Promise<LeadSent | { error: string; code?: string }>;
  /** The address we already have for them, masked. */
  emailHint: string | null;
  /** Staff looking at the page: their question is a test, and comes to them. */
  staff: boolean;
  /** False: questions cannot be sent from here right now, so we offer the phone. */
  canSend: boolean;
  /** Who answers each topic. */
  team: Person[];
}

/** Darker than the owner's map where white text sits on them: each is at least 4.5:1, small text included. */
const LEAD_HUES: Partial<Record<StationKey, string>> = { rent: '#a34727', keep: '#2a6e4c', start: '#8a5a12' };

/** Arrow keys, Home and End inside a radio group or a tab list; the one you land on is chosen. */
function arrows(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio], [role=tab]')];
  const i = all.indexOf(document.activeElement as HTMLElement), n = all.length;
  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  const next = all[(to + n) % n];
  next.focus(); next.click();
}

const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** Jon's own words. They stand beside every rent estimate. */
function JonSays({ team, className = '' }: { team: Person[]; className?: string }) {
  return (
    <blockquote className={`lx-jonsays ${className}`}>
      <p>{RESERVE}</p>
      <cite><Face who="jon" photo={personOf(team, 'jon').photo} /> Jon Westrom</cite>
    </blockquote>
  );
}

function Picture({ h, intro }: { h: LeadHome; intro?: boolean }) {
  const { style, palette, beds, baths, sqft, yearBuilt } = h.home;
  const [photo, setPhoto] = useState(h.photo);
  // The street picture when there is one; the drawing when it does not load.
  if (photo) return <span className="lx-pic lx-photo"><img src={photo} alt={`Street View picture at ${h.home.address}`} onError={() => setPhoto(undefined)} /><small>Google Street View</small></span>;
  // The drawing says so, and has something under it only when we know something.
  const known = beds || sqft || yearBuilt;
  const art = <HouseArt style={style} palette={palette} />;
  return (
    <span className="lx-pic lx-photo lx-drawn" role="img" aria-label="A drawing, not your home">
      {known ? <BlobReveal intro={intro} base={art} reveal={<HouseBlueprint style={style} facts={{ beds, baths, sqft, yearBuilt }} />} /> : art}
      <small>Just a drawing</small>
    </span>
  );
}

/** Which home was picked by hand: the page starts over for it, and the focus should not get lost. */
let picked = false;

/** A lead's page: the owner's map, before they are an owner. */
export function LeadExperience({ lead, index, onHome, live }: { lead: Lead; index: number; onHome: (i: number) => void; live?: LiveLead }) {
  const h = lead.homes[index];
  const team = live?.team ?? DEMO_TEAM;
  const several = lead.homes.length > 1;
  const [params] = useSearchParams();
  const [t, setT] = useState(0);
  const [rooms, setRooms] = useState<Rooms>('ask');
  const pick = at(h, t);
  const kept = month(pick.rentCents).keepCents;
  // Kept in this browser too, for the "opened" marks. With several homes a price or a fact says which one.
  const log: Log = (o) => {
    const said = several && (o.kind === 'price' || o.kind === 'fact') ? { ...o, label: `${o.label}, ${street(h)}` } : o;
    record(lead.key, said); live?.opened(said);
  };

  // Reading only the first screen counts too.
  useEffect(() => { if (firstVisit(lead.key)) log({ kind: 'page', key: 'map', label: 'Opened the page' }); });
  const now = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (picked) { picked = false; now.current?.focus({ preventScroll: true }); } }, []);

  const stations = useMemo<Station[]>(() => {
    const s = (key: StationKey, name: string, status: string): Station => ({ key, name, status, news: 1, newsKey: h.home.id, hue: LEAD_HUES[key] ?? HUES[key] });
    return [
      s('homes', 'Your home', factsOf(h).length ? 'What we found' : 'Tell us about it'),
      s('rent', 'Your rent', `${money(at(h, 0).rentCents)} to ${money(at(h, 1).rentCents)}`),
      s('keep', 'What you keep', `${money(kept)} at ${money(pick.rentCents)}`),
      s('papers', 'Papers', `${PAPERS.length}, all one click`),
      s('team', 'Your team', 'Who does what'),
      s('ask', 'Ask', 'Straight answers'),
      s('start', 'How it starts', 'From yes to rented'),
    ];
  }, [h, kept, pick.rentCents]);

  // The stop takes the focus when it opens; its button on the map gets it back.
  const open = useRef<StationKey | null>(null);
  const onOpened = (st: Station) => {
    open.current = st.key;
    document.querySelector<HTMLElement>('.mx-area .mx-back')?.focus({ preventScroll: true });
    log({ kind: 'page', key: st.key, label: st.name });
  };
  const onClosed = () => document.querySelector<HTMLElement>(`[data-station="${open.current}"]`)?.focus();

  const readPaper = (p: Paper) => log({ kind: 'paper', key: p.key, label: p.name });
  return (
    <>
      <MapShell
        id={`lead-${lead.key}-${h.home.id}`}
        stations={stations}
        facts={{
          hello: `${greeting()}, ${lead.first}`, headline: ['Your home would rent for', `${money(h.fast.rentCents)}.`],
          sub: `${[street(h), h.home.city].filter(Boolean).join(', ')} · ${priceName(0)}, in about ${h.fast.days} days`,
          streak: 0, nextPayout: null, counts: false, left: 'stops to see', done: 'You have seen it all',
          above: several && (
            <nav className="mx-seg lx-homes" aria-label="Your homes">
              {lead.homes.map((x, i) => <button key={x.home.id} type="button" ref={i === index ? now : undefined} aria-current={i === index ? 'page' : undefined} className={i === index ? 'is-on' : ''} onClick={() => { if (i !== index) { picked = true; onHome(i); } }}>{street(x)}</button>)}
            </nav>
          ),
          // Jon's words are placed under the estimate (lead.css): the map has one slot for both.
          picture: <><div className="lx-hero"><Picture key={h.home.id} h={h} intro /></div><JonSays team={team} className="is-hub" /></>,
        }}
        onOpened={onOpened}
        onClosed={onClosed}
      >
        {(st) => (
          <div className="lx">
            {st.key === 'homes' && <HomeStop h={h} rooms={rooms} onRooms={setRooms} log={log} />}
            {st.key === 'rent' && <RentStop h={h} t={t} onT={setT} log={log} team={team} />}
            {st.key === 'keep' && <KeepStop pick={pick} name={priceName(t)} team={team} />}
            {st.key === 'papers' && <PapersStop lead={lead.key} onRead={readPaper} />}
            {st.key === 'team' && <TeamStop team={team} log={log} />}
            {st.key === 'ask' && <AskStop lead={lead.key} about={several ? street(h) : null} team={team} log={log} onRead={readPaper} live={live} />}
            {st.key === 'start' && <StartStop pick={pick} name={priceName(t)} team={team} onRead={readPaper} />}
            <Watched live={!!live} />
          </div>
        )}
      </MapShell>
      {!params.get('s') && (
        <footer className="lx lx-hub-foot">
          <a className="mx-ask" href={tel(officeOf(team))}><Phone size={15} aria-hidden="true" /> Rather talk? {officeOf(team)}</a>
          <Watched live={!!live} />
        </footer>
      )}
    </>
  );
}

const Watched = ({ live }: { live: boolean }) => <p className="lx-foot"><Info size={14} aria-hidden="true" /> {live ? 'Westrom sees what you open here, so we can help when we talk.' : 'A demo with invented homes. Nothing you do here is sent: it stays in this browser.'}</p>;

/* ---------------- Your home ---------------- */

/** Only what is known. "Last deed", not "owned since": a new deed is not always a new owner. */
const factsOf = (h: LeadHome) => ([
  ['Size', h.home.sqft && `${h.home.sqft.toLocaleString()} sq ft`], ['Built', h.home.yearBuilt && String(h.home.yearBuilt)], ['Floors', h.stories && String(h.stories)],
  ['Pool', h.pool === null ? null : h.pool ? 'Yes' : 'No'], ['Last deed', h.ownedSince && String(h.ownedSince)], ['County value', h.countyValueCents && money(h.countyValueCents)],
] as [string, string | null][]).filter((f): f is [string, string] => !!f[1]);

/** The bedrooms: still to ask, being typed, or answered. */
type Rooms = 'ask' | 'type' | 'done';
const beds = (n: number | string) => `${n} ${Number(n) === 1 ? 'bedroom' : 'bedrooms'}`;
const baths = (n: number | string) => `${n} ${Number(n) === 1 ? 'bath' : 'baths'}`;

function HomeStop({ h, rooms, onRooms, log }: { h: LeadHome; rooms: Rooms; onRooms: (r: Rooms) => void; log: Log }) {
  const { home } = h;
  const facts = factsOf(h);
  const [typed, setTyped] = useState({ beds: '', baths: '' });
  const say = (label: string, next: Rooms) => { onRooms(next); log({ kind: 'fact', key: 'rooms', label }); };
  return (
    <section className="lx-home">
      <div className="lx-home-pic"><Picture h={h} /></div>
      <div>
        <h3 className="lx-h">{home.address}</h3>
        <p className="lx-muted">{[home.city, `TX ${home.zip}`].filter(Boolean).join(', ')}{home.county && ` · from the ${home.county} County record`}</p>
        {facts.length > 0 && <dl className="lx-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        <div className="lx-check" aria-live="polite">
          {rooms === 'done' ? <p><Check size={18} aria-hidden="true" /> <b>Thank you.</b> Westrom will see it.</p>
            : rooms === 'type' || !home.beds ? (
              <form onSubmit={(e) => { e.preventDefault(); say(`Says ${beds(typed.beds)}${typed.baths ? `, ${baths(typed.baths)}` : ''}`, 'done'); }}>
                <p><b>How many bedrooms and baths?</b> {rooms === 'type' ? 'Then we have it right.' : 'We do not know yet.'}</p>
                <div>
                  <label className="lx-room">Bedrooms <input required type="number" min={0} max={12} inputMode="numeric" value={typed.beds} onChange={(e) => setTyped({ ...typed, beds: e.target.value })} /></label>
                  <label className="lx-room">Baths <input type="number" min={0} max={12} step={0.5} inputMode="decimal" value={typed.baths} onChange={(e) => setTyped({ ...typed, baths: e.target.value })} /></label>
                  <button className="mx-btn">Save</button>
                </div>
              </form>
            ) : (
              <>
                <p><b>{beds(home.beds)}{home.baths ? `, ${baths(home.baths)}` : ''}.</b> Is that right?</p>
                <div><button type="button" className="mx-btn" onClick={() => say(`Confirmed ${beds(home.beds!)}`, 'done')}>That’s right</button><button type="button" className="mx-btn is-quiet" onClick={() => say('Said the bedrooms are wrong', 'type')}>Not quite</button></div>
              </>
            )}
        </div>
      </div>
    </section>
  );
}

/* ---------------- The rent, at two speeds ---------------- */

function RentStop({ h, t, onT, log, team }: { h: LeadHome; t: number; onT: (t: number) => void; log: Log; team: Person[] }) {
  const pick = at(h, t);
  const c = compare(h);
  // A price counts when they moved to it and stayed a moment, not when they pass it or only tab onto the slider.
  const [chosen] = useState(() => whenSettled(t, (v) => { const s = at(h, v); log({ kind: 'price', key: String(v), label: `${money(s.rentCents)} in about ${s.days} days` }); }));
  useEffect(() => { chosen.set(t); return chosen.stop; }, [chosen, t]);
  return (
    <section>
      <div className="lx-speeds" role="radiogroup" aria-label="Which price" onKeyDown={arrows}>
        {([['Rent it fast', 0, h.fast], ['Wait for more', 1, h.wait]] as const).map(([name, v, s]) => (
          <button key={name} type="button" role="radio" aria-checked={t === v} tabIndex={t === v || (v === 0 && t !== 1) ? 0 : -1} className={`lx-speed${t === v ? ' is-on' : ''}`} onClick={() => onT(v)}>
            <span className="lx-k">{name}</span>
            <b className="lx-big">{money(s.rentCents)}</b>
            <span className="lx-days"><Clock size={15} aria-hidden="true" /> about {s.days} days</span>
            <span className="lx-year">{money(firstYear(s))} <small>rent in the first year</small>{c.byCents > 0 && (c.better === 'fast') === (v === 0) && <i>+{money(c.byCents)}</i>}</span>
          </button>
        ))}
      </div>
      <p className="lx-verdict">
        {c.byCents === 0 ? <><b>Both bring in the same in the first year.</b> Waiting costs {money(c.costCents)} in empty days.</>
          : c.better === 'fast'
            ? <><b>Faster wins the first year.</b> Waiting costs about {money(c.costCents)} in empty days. The higher rent needs {c.monthsBack} months to win it back.</>
            : <><b>Waiting wins the first year.</b> It costs about {money(c.costCents)} in empty days, and the higher rent wins it back in {c.monthsBack} months.</>}
        {' '}These are our estimates, before our fees.
      </p>
      <JonSays team={team} />
      {h.nearby.length >= 3 && <Near h={h} pick={pick} />}
      <div className="lx-slide">
        <label htmlFor="lx-price">Try a price in between</label>
        <input id="lx-price" type="range" min={0} max={1} step={0.05} value={t} onChange={(e) => onT(Number(e.target.value))} aria-valuetext={`${money(pick.rentCents)}, about ${pick.days} days`} />
        <output htmlFor="lx-price"><b>{money(pick.rentCents)}</b> in about {pick.days} days</output>
      </div>
    </section>
  );
}

const W = 640, H = 270, PAD = { l: 78, r: 20, t: 22, b: 38 };
const sqft = (n: number | null) => (n ? `${n.toLocaleString()} sq ft` : 'Not known');

/** Homes we look after nearby, by size (or by days, which only the demo knows) and rent. Never which homes. */
function Near({ h, pick }: { h: LeadHome; pick: Speed }) {
  const [over, setOver] = useState<number | null>(null);
  const byDays = h.nearby.every((n) => n.days !== undefined);
  const across = (n: Nearby) => (byDays ? n.days! : n.sqft);
  // A home whose size we do not know is in the list, not at a made-up place in the picture.
  const dots = h.nearby.filter((n) => across(n));
  const mine = byDays ? pick.days : h.home.sqft;
  const rows = [...h.nearby].sort((a, b) => a.rentCents - b.rentCents);
  const title = byDays ? `${h.nearby.length} homes we look after near you, and how fast they rented` : `What ${h.nearby.length} homes we look after near you rent for`;

  const rents = [...h.nearby.map((n) => n.rentCents), h.fast.rentCents, h.wait.rentCents];
  const least = Math.min(...rents), most = Math.max(...rents);
  const step = [10_000, 20_000, 50_000, 100_000, 200_000].find((s) => (most - least) / s <= 5) ?? 500_000;
  const lo = Math.floor(least / step) * step, hi = Math.max(lo + step, Math.ceil(most / step) * step);
  const sizes = [...dots.map((n) => across(n)!), ...(mine ? [mine] : [])];
  const span = byDays ? [0, 50] : [Math.min(...sizes) - 50, Math.max(...sizes) + 50];
  const every = byDays ? 10 : [100, 200, 500, 1000, 2000].find((s) => Math.ceil(span[1] / s) - Math.floor(span[0] / s) <= 3) ?? 5000;
  const x0 = Math.floor(span[0] / every) * every, x1 = Math.ceil(span[1] / every) * every;
  const x = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const marks = Array.from({ length: Math.round((x1 - x0) / every) + 1 }, (_, i) => x0 + i * every);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const o = over === null ? null : dots[over];
  // With no size for their home it is a line; its name goes where no other home is.
  const me = { x: mine ? x(mine) : (PAD.l + W - PAD.r) / 2, y: y(pick.rentCents) }, reach = (W - PAD.r - PAD.l) / 2;
  const spot = labelSpot(me, dots.map((n) => ({ x: x(across(n)!), y: y(n.rentCents) })), { l: PAD.l, r: W - PAD.r, t: 0, b: H - PAD.b },
    mine ? undefined : [-14, 26].flatMap((dy) => [{ dx: -reach, dy, anchor: 'start' }, { dx: reach, dy, anchor: 'end' }, { dx: 0, dy, anchor: 'middle' }] as const));
  const drawn = dots.length >= 3;
  return (
    <figure className="lx-chart">
      <figcaption><b>{title}</b></figcaption>
      {drawn && (
        <div className="lx-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. From ${money(least)} to ${money(most)} a month. Yours: ${money(pick.rentCents)}. The list below has each one.`}>
            {ticks.map((r) => <g key={r}><path d={`M${PAD.l} ${y(r)}H${W - PAD.r}`} className="lx-grid" /><text x={PAD.l - 10} y={y(r) + 4} textAnchor="end">{money(r)}</text></g>)}
            {marks.map((d, i) => <text key={d} x={x(d)} y={H - 14} textAnchor={i === marks.length - 1 ? 'end' : 'middle'}>{byDays ? (d === 0 ? 'Day 0' : d) : i === marks.length - 1 ? sqft(d) : d.toLocaleString()}</text>)}
            {!mine && <path d={`M${PAD.l} ${y(pick.rentCents)}H${W - PAD.r}`} className="lx-youline" />}
            {dots.map((n, i) => (
              <g key={i} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)}>
                <circle cx={x(across(n)!)} cy={y(n.rentCents)} r={18} fill="transparent" />
                <circle cx={x(across(n)!)} cy={y(n.rentCents)} r={over === i ? 8 : 6} className="lx-dot" />
              </g>
            ))}
            <g className="lx-you" style={{ transform: `translate(${me.x}px, ${me.y}px)` }}>
              {mine && <circle r={11} />}
              <text x={spot.dx} y={spot.dy} textAnchor={spot.anchor}>Your home</text>
            </g>
          </svg>
          {o && <span className="lx-tip" style={{ left: `${Math.min(74, Math.max(26, (x(across(o)!) / W) * 100))}%`, top: `${(y(o.rentCents) / H) * 100}%` }}><b>{money(o.rentCents)}</b> {[o.sqft && sqft(o.sqft), o.beds && beds(o.beds), byDays && `${o.days} days`].filter(Boolean).join(', ')}</span>}
        </div>
      )}
      <details open={!drawn || undefined}><summary>See the list</summary>
        <table className="lx-table"><thead><tr><th scope="col">Size</th><th scope="col">Bedrooms</th>{byDays && <th scope="col">Days</th>}<th scope="col">Rent</th></tr></thead>
          <tbody>{rows.map((n, i) => <tr key={i}><td>{sqft(n.sqft)}</td><td>{n.beds ?? 'Not known'}</td>{byDays && <td>{n.days}</td>}<td>{money(n.rentCents)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}

/* ---------------- What you keep ---------------- */

/** A link to another stop, with a question already typed when it goes to Ask. */
function useStop() {
  const [params] = useSearchParams();
  return (k: StationKey, q?: string) => { const p = new URLSearchParams(params); p.set('s', k); if (q) p.set('q', q); else p.delete('q'); return { search: `?${p}` }; };
}

const REPAIR = 24_000;
function KeepStop({ pick, name, team }: { pick: Speed; name: string; team: Person[] }) {
  const to = useStop();
  const [repair, setRepair] = useState(false);
  const m = month(pick.rentCents, repair ? REPAIR : 0);
  const once: [string, string, string][] = [
    ['Set-up', money(PLAN.setUpCents), 'once for each home'], ['New tenant', money(pick.rentCents * PLAN.newLeaseRate), '75% of a month, each new tenant'],
    ['Renewal', money(PLAN.renewalCents), 'when the lease is renewed'], ['Reserve', money(PLAN.reserveCents), 'held for you, for the home’s costs'],
  ];
  return (
    <section>
      <p className="mx-answer-k">You keep, each month</p>
      <p className="mx-answer-big" key={m.keepCents}>{money(m.keepCents)}</p>
      <p className="lx-muted">at {money(pick.rentCents)} rent ({name}), {repair ? `with a ${money(REPAIR)} repair` : 'with no repairs'}, before your own mortgage, taxes, insurance and HOA. Our fee is 10%, and at least {money(PLAN.minimumCents)} a month, also while the home is empty.</p>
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
      <JonSays team={team} />
      <h3 className="mx-sheet-h">Only sometimes</h3>
      <ul className="lx-once">{once.map(([k, v, w]) => <li key={k}><span>{k}<small>{w}</small></span><b>{v}</b></li>)}</ul>
      <p className="lx-muted">A few special cases cost extra. <Link className="lx-more" to={to('ask', 'Are there any other fees?')}>See all of them</Link></p>
      <a className="lx-peek" href="/portfolio-preview?as=andrew&s=money&sample=1" target="_blank" rel="noopener"><span><b>See an owner’s Money page</b>A sample, with invented homes and numbers.</span><ArrowUpRight aria-hidden="true" /><span className="mx-sr">(opens in a new tab)</span></a>
    </section>
  );
}

/* ---------------- Papers ---------------- */

function PapersStop({ lead, onRead }: { lead: string; onRead: (p: Paper) => void }) {
  const [read, setRead] = useState(() => new Set(openedBy(lead).filter((o) => o.kind === 'paper').map((o) => o.key)));
  const row = (p: Paper) => (
    <li key={p.key}>
      <a href={p.href} target="_blank" rel="noopener" onClick={() => { onRead(p); setRead((s) => new Set(s).add(p.key)); }}>
        <span className={`lx-sheet${read.has(p.key) ? ' is-read' : ''}`}>{read.has(p.key) ? <Check size={18} aria-hidden="true" /> : <FileText size={18} aria-hidden="true" />}</span>
        <span className="lx-paper"><b>{p.name}</b> <small>{p.line} {p.pages && <i>{p.pages} {p.pages === 1 ? 'page' : 'pages'}</i>}</small></span>
        <ArrowUpRight size={18} aria-hidden="true" />
        <span className="mx-sr">({read.has(p.key) ? 'opened before, ' : ''}opens in a new tab)</span>
      </a>
    </li>
  );
  return (
    <section>
      <h3 className="mx-sheet-h">Start with these</h3>
      <ul className="lx-papers is-first">{PAPERS.filter((p) => p.first).map(row)}</ul>
      <h3 className="mx-sheet-h">When you want more</h3>
      <ul className="lx-papers">{PAPERS.filter((p) => !p.first).map(row)}</ul>
    </section>
  );
}

/* ---------------- The team ---------------- */

function TeamStop({ team, log }: { team: Person[]; log: Log }) {
  const to = useStop();
  const [open, setOpen] = useState<Who | null>('jon');
  return (
    <section>
      <p className="lx-lede">Know who does what. Tap a person.</p>
      <ul className="mx-team">
        {TEAM.map((p) => {
          const who = personOf(team, p.key);
          return (
            <li key={p.key} className={open === p.key ? 'is-on' : ''}>
              <button type="button" className="mx-team-head" aria-expanded={open === p.key} onClick={() => { if (open === p.key) { setOpen(null); return; } setOpen(p.key); log({ kind: 'person', key: p.key, label: p.name }); }}>
                <Face who={p.key} photo={who.photo} /><span><b>{who.name}</b> {who.title && <small className="lx-job">{who.title}</small>} <small>{p.line}</small></span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
              {open === p.key && (
                <div className="mx-team-more is-row">
                  {p.ask.map((q) => <Link key={q} className="lx-say" to={to('ask', q)}>{q}</Link>)}
                  <a className="mx-btn" href={tel(who.phone)}><Phone size={16} aria-hidden="true" /> {callWords(who, team)}</a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------- Ask ---------------- */

const TOPICS: Topic[] = ['Money', 'Renting', 'Repairs', 'Protection', 'Leaving'];

/** The papers an answer comes from, one tap away. */
function Proof({ source, onRead }: { source: Source[]; onRead: (p: Paper) => void }) {
  const papers = source.flatMap((s) => { const p = PAPERS.find((x) => x.key === s.paper); return p ? [{ p, at: s.at }] : []; });
  return papers.length > 0 && (
    <small className="lx-proof">{papers.map(({ p, at: where }) => <a key={p.key} href={p.href} target="_blank" rel="noopener" onClick={() => onRead(p)}><FileText size={14} aria-hidden="true" /> {p.name}, {where}<span className="mx-sr"> (opens in a new tab)</span></a>)}</small>
  );
}

function AskStop({ lead, about, team, log, onRead, live }: { lead: string; /** Which home it is about, on a page with several. */ about: string | null; team: Person[]; log: Log; onRead: (p: Paper) => void; live?: LiveLead }) {
  const [params] = useSearchParams();
  const to = useStop();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [topic, setTopic] = useState<Topic>('Money');
  const [sent, setSent] = useState<AskSaid | null>(null);
  // Where the answer goes: the address they typed before in this browser, else the one we have for them.
  const hint = live?.emailHint ?? null;
  const [mine, setMine] = useState(() => (live ? myEmail(lead) : ''));
  const [asking, setAsking] = useState(!!live && !live.staff && !hint && !mine);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLFormElement>(null);
  const typed = q.trim();
  const found = answersFor(typed);
  const shown = found.length ? found : typed ? [] : ANSWERS.filter((a) => a.topic === topic);
  const who = personFor(typed);
  const person = personOf(team, who.key);

  // A question they typed and found the answer to, once they stop typing. Half-typed words are not questions.
  const [settled] = useState(() => whenSettled<Answer | null>(null, (a) => { if (a) log({ kind: 'question', key: a.key, label: a.q }); }));
  const best = typed ? found[0] ?? null : null;
  useEffect(() => { settled.set(best); return settled.stop; }, [settled, best]);

  const send = async () => {
    if (busy) return;
    // A real question is written down by the API when it is sent; the demo only notes it here.
    if (!live) { log({ kind: 'question', key: 'person', label: typed.slice(0, 160) }); setSent({ done: true, head: `It would go to ${person.name}${about ? ` about ${about}` : ''}.`, text: 'In this demo nothing is sent.', call: false }); setQ(''); box.current?.focus(); return; }
    const own = asking ? email.trim() : mine;
    setBusy(true); setError(null);
    const r = await live.ask(TOPIC[who.key], typed, own || null);
    setBusy(false);
    if ('error' in r) { setError(r.error); if (r.code === 'email') setAsking(true); return; }
    if (own) { keepEmail(lead, own); setMine(own); setAsking(false); }
    setQ('');
    setSent(askSaid(r, r.emailHint ?? (own || hint), about));
    box.current?.focus();
  };
  const useOurs = () => { keepEmail(lead, ''); setMine(''); setEmail(''); setAsking(false); setError(null); };
  const item = (a: Answer, first: boolean) => (
    <details key={a.key} open={first && !!typed}>
      <summary onClick={(e) => { if (!(e.currentTarget.parentElement as HTMLDetailsElement).open) log({ kind: 'question', key: a.key, label: a.q }); }}>{a.q}<ChevronRight size={18} aria-hidden="true" /></summary>
      <p>{a.a}{a.see && <> <Link to={to(a.see.station)}>{a.see.label}</Link></>}</p>
      <Proof source={a.source} onRead={onRead} />
    </details>
  );
  return (
    <section>
      <form className="lx-ask" role="search" onSubmit={(e) => { e.preventDefault(); card.current?.querySelector<HTMLElement>('input, .mx-btn')?.focus(); }}>
        <Search size={20} aria-hidden="true" />
        <label className="mx-sr" htmlFor="lx-q">Ask anything about us</label>
        <input ref={box} id="lx-q" value={q} onChange={(e) => { setQ(e.target.value); setSent(null); setError(null); }} placeholder="Ask anything about us" autoComplete="off" maxLength={500} />
        {q && <button type="button" onClick={() => { setQ(''); box.current?.focus(); }} aria-label="Clear"><X size={16} aria-hidden="true" /></button>}
      </form>
      <div aria-live="polite">
        {sent && <p className="lx-sent">{sent.done ? <Check size={18} aria-hidden="true" /> : <Clock size={18} aria-hidden="true" />}<span><b>{sent.head}</b> {sent.text}{sent.call && <> <a href={tel(officeOf(team))}>{officeOf(team)}</a>.</>}</span></p>}
      </div>
      {!typed && (
        <div className="mx-chipset lx-topics" role="radiogroup" aria-label="Topic" onKeyDown={arrows}>
          {TOPICS.map((x) => <button key={x} type="button" role="radio" aria-checked={topic === x} tabIndex={topic === x ? 0 : -1} className={topic === x ? 'is-on' : ''} onClick={() => setTopic(x)}>{x}</button>)}
        </div>
      )}
      <div className="lx-faq" key={typed ? 'found' : topic}>{shown.map((a, i) => item(a, i === 0))}</div>
      {typed.length > 1 && (
        <form ref={card} className="lx-person" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <Face who={who.key} photo={person.photo} />
          <span><b>{found.length ? 'Not what you meant?' : 'That one needs a person.'}</b>{person.name}{person.title && `, ${person.title},`} can answer it.{about && <> It is about <strong>{about}</strong>.</>}</span>
          {live && !live.canSend ? <a className="mx-btn" href={tel(person.phone)}><Phone size={16} aria-hidden="true" /> {callWords(person, team)}</a> : (
            <>
              {live?.staff ? <p className="lx-mail">You are staff, so this is a test: it comes to you.</p> : live && (asking ? (
                <div className="lx-mail">
                  <label htmlFor="lx-email">Your email, for the answer</label>
                  <input id="lx-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                  {hint && <button type="button" className="mx-link" onClick={useOurs}>Use {hint}</button>}
                </div>
              ) : (
                <p className="lx-mail">The answer goes to <b>{mine || hint}</b>. <button type="button" className="mx-link" onClick={() => { setAsking(true); window.setTimeout(() => document.getElementById('lx-email')?.focus(), 0); }}>Use another email</button></p>
              ))}
              <button className="mx-btn" disabled={busy}>{busy ? 'Sending' : 'Send it'} <ArrowRight size={16} aria-hidden="true" /></button>
            </>
          )}
          {error && <p className="pf-alert" role="alert">{error}</p>}
        </form>
      )}
      <a className="mx-ask" href={tel(officeOf(team))}><Phone size={15} aria-hidden="true" /> Rather talk? {officeOf(team)}</a>
    </section>
  );
}

/* ---------------- From yes to rented: a house that lights up floor by floor ---------------- */

function StartStop({ pick, name, team, onRead }: { pick: Speed; name: string; team: Person[]; onRead: (p: Paper) => void }) {
  const steps = plan(pick.days);
  const [on, setOn] = useState(0);
  const s = steps[on];
  const last = on === steps.length - 1;
  return (
    <section className="lx-start">
      <div className="lx-tower" role="tablist" aria-label="Steps, the first at the bottom" aria-orientation="vertical" onKeyDown={arrows}>
        <span className="lx-tower-roof" aria-hidden="true" />
        {steps.map((x, i) => ({ x, i })).reverse().map(({ x, i }) => (
          <button key={x.key} id={`lx-tab-${x.key}`} type="button" role="tab" aria-selected={i === on} aria-controls="lx-step" tabIndex={i === on ? 0 : -1} className={i < on ? 'is-done' : i === on ? 'is-now' : ''} style={{ ['--i' as string]: i }} onClick={() => setOn(i)}>
            <span className="lx-win" aria-hidden="true"><i /><i /></span><b>{x.name}</b> <small>{x.time ?? `Step ${i + 1}`}</small>
          </button>
        ))}
      </div>
      <div>
        <div className="lx-step" id="lx-step" role="tabpanel" aria-labelledby={`lx-tab-${s.key}`} aria-live="polite" key={s.key}>
          <p className="lx-k">Step {on + 1} of {steps.length}{s.time && `, ${s.time} after it is listed`}</p>
          <h3 className="lx-h">{s.name}</h3>
          <dl><div><dt>We</dt><dd>{s.us}</dd></div><div><dt>You</dt><dd>{s.you}</dd></div></dl>
        </div>
        {/* The same button all the way, so the focus stays on it. */}
        <button type="button" className={`mx-btn${last ? ' is-quiet' : ''}`} onClick={() => setOn(last ? 0 : on + 1)}>{last ? 'Back to the first step' : <>Next step <ArrowRight size={16} aria-hidden="true" /></>}</button>
        <p className="lx-muted lx-small">An example. We think it takes about {pick.days} days to rent at {name}. How long the other steps take depends on your home.</p>
      </div>
      <div className="lx-go">
        <a className="mx-btn" href={PAPERS[0].href} target="_blank" rel="noopener" onClick={() => onRead(PAPERS[0])}>Read the agreement <ArrowUpRight size={16} aria-hidden="true" /><span className="mx-sr">(opens in a new tab)</span></a>
        <a className="mx-btn is-quiet" href={tel(officeOf(team))}><Phone size={16} aria-hidden="true" /> Call the office</a>
      </div>
    </section>
  );
}
