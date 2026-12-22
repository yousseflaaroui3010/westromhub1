import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, ChevronDown, Clock, Mail, Pencil, Phone, TriangleAlert } from 'lucide-react';
import type { Home } from '../data';
import { fmtDate } from '../ui';
import { Face, type FaceKind } from './Face';

/*
 * Who to ask: one person per topic, and a box to write to them. The question
 * goes by email to that person; their answer comes to the owner's own email.
 */

export type AskTopic = 'repairs' | 'money' | 'leasing' | 'tenant' | 'else' | 'jon';
export interface TeamPerson {
  topic: AskTopic; label: string; about: string; name: string; title: string; email: string; phone: string; photo?: string | null;
  /** Staff only: who else gets a copy, and who usually answers while someone covers for them. */
  cc?: string | null; ccPhoto?: string | null; usual?: string | null;
}
/** 'call': it never went and we stopped trying. */
export interface Asked { topic: AskTopic; at: string; text: string; to: string; state: 'sent' | 'sending' | 'call' }
export interface TeamAnswer { team: TeamPerson[]; sent: Asked[]; canSend: boolean }
export type Sent = { state: 'sent' | 'pending' | 'demo'; to: string; test?: boolean };

/** Where the people come from and where a question goes: the API for owners, invented people in the demo. */
export interface AskApi {
  load: () => Promise<TeamAnswer | { error: string }>;
  send: (topic: AskTopic, home: string | null, text: string) => Promise<Sent | { error: string }>;
  /** Staff: change who answers a topic, or give it back to the usual person. */
  save?: SaveTeam;
}
export type SaveTeam = (p: TeamPerson | { topic: AskTopic; usual: true }) => Promise<string | null>;

export const FACE: Record<AskTopic, FaceKind> = { repairs: 'repairs', money: 'accounting', leasing: 'leasing', tenant: 'manager', else: 'desk', jon: 'jon' };
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

export interface TeamState { data: TeamAnswer | null; error: string | null }
/** A list that does not load again keeps the one on screen, with what the owner wrote and "Sent" on it: losing them invites a second question. */
export const teamAfter = (was: TeamState, r: TeamAnswer | { error: string }): TeamState => ('error' in r ? { ...was, error: r.error } : { data: r, error: null });

export function TeamArea({ api, homes }: { api: AskApi; homes: Home[] }) {
  const [{ data, error }, setState] = useState<TeamState>({ data: null, error: null });
  const [open, setOpen] = useState<AskTopic | null>(null);
  const [nonce, setNonce] = useState(0);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    void api.load().then((r) => { if (live) setState((was) => teamAfter(was, r)); });
    return () => { live = false; };
  }, [api, nonce]);
  const reload = () => setNonce((n) => n + 1);

  const again = error && <>{error} <button type="button" className="mx-link" onClick={reload}>Try again</button></>;
  if (!data) return again ? <p className="mx-empty">{again}</p> : <p className="mx-empty" role="status">One moment.</p>;
  return (
    <section className="mx-ask-area">
      <p className="mx-ask-lede">What is it about?</p>
      <ul className="mx-team is-people">
        {data.team.map((p) => (
          <li key={p.topic} className={open === p.topic ? 'is-on' : ''}>
            <button type="button" className="mx-team-head" aria-expanded={open === p.topic} onClick={() => setOpen(open === p.topic ? null : p.topic)}>
              <Face who={FACE[p.topic]} photo={p.photo} />
              <span><b>{p.name}</b><strong>{p.label}</strong><small>{p.about}</small></span>
              <ChevronDown className="mx-team-more-i" size={20} aria-hidden="true" />
            </button>
            {/* Kept while closed, so a half-written question is not lost. */}
            <div className="mx-team-more" hidden={open !== p.topic}>
              <Person key={p.name + p.email} person={p} team={data.team} homes={homes} api={api} canSend={data.canSend} shown={open === p.topic} onChanged={reload} />
            </div>
          </li>
        ))}
      </ul>
      {(data.sent.length > 0 || again) && <h3 className="mx-group-head">You asked</h3>}
      {again && <p className="mx-asked-stale" role="status">This list may be out of date. {again}</p>}
      {data.sent.length > 0 && (
        <ul className="mx-asked">
          {data.sent.map((q) => <AskedItem key={`${q.at}${q.topic}`} q={q} phone={data.team.find((p) => p.topic === q.topic)?.phone ?? data.team[0].phone} now={now} />)}
        </ul>
      )}
    </section>
  );
}

/** One question the owner sent. */
export function AskedItem({ q, phone, now }: { q: Asked; phone: string; now: number }) {
  const day = fmtDate(q.at.slice(0, 10), { month: 'short', day: 'numeric' });
  const call = <a href={tel(phone)}>{phone}</a>;
  const slow = q.state === 'sending' && now - Date.parse(q.at) > 30 * 60_000;
  return (
    <li>
      <p>{q.text}</p>
      {q.state === 'call' ? <small className="is-call"><TriangleAlert size={14} aria-hidden="true" /> <span>Not sent. Please call {call}. You asked on {day}.</span></small>
        : q.state === 'sent' ? <small><Check size={14} aria-hidden="true" /> <span>Sent to {q.to}, {day}</span></small>
        : <small><Clock size={14} aria-hidden="true" /> <span>Sending to {q.to}, {day}.{slow && <> It is slow. If it cannot wait, call {call}.</>}</span></small>}
    </li>
  );
}

function Person({ person: p, team, homes, api, canSend, shown, onChanged }: { person: TeamPerson; team: TeamPerson[]; homes: Home[]; api: AskApi; canSend: boolean; shown: boolean; onChanged: () => void }) {
  const [text, setText] = useState('');
  const [home, setHome] = useState(homes.length === 1 ? homes[0].id : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Sent | null>(null);
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // With a mouse the cursor is ready to type; on a phone the keyboard would cover the numbers.
  useEffect(() => { if (shown && window.matchMedia?.('(hover: hover)').matches) box.current?.focus({ preventScroll: true }); }, [shown]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || text.trim().length < 2) return;
    setBusy(true); setError(null);
    const r = await api.send(p.topic, home || null, text.trim());
    setBusy(false);
    if ('error' in r) { setError(r.error); return; }
    setDone(r); setText('');
    if (r.state !== 'demo') onChanged();
  };

  if (editing && api.save) return <EditPerson person={p} team={team} save={api.save} onDone={(changed) => { setEditing(false); if (changed) onChanged(); }} />;
  return (
    <>
      <p className="mx-team-who">{p.title}</p>
      {p.topic === 'repairs' && <p className="mx-team-now"><b>Cannot wait?</b> Call, do not write.</p>}
      <div className="mx-team-ways">
        <a className="mx-btn is-quiet" href={tel(p.phone)}><Phone size={16} aria-hidden="true" /> {p.phone}</a>
        {p.email && <a className="mx-btn is-quiet" href={`mailto:${p.email}`}><Mail size={16} aria-hidden="true" /> {p.email}</a>}
      </div>
      <div aria-live="polite">
        {done && (
          <p className="mx-team-done"><Check size={18} aria-hidden="true" />
            <span>
              {done.state === 'demo' ? <><b>It would go to {done.to}.</b> In this demo nothing is sent.</>
                : done.test ? <><b>Test {done.state === 'sent' ? 'sent' : 'saved'}: it goes to you, {done.to}.</b> An owner's question goes to {p.name}.</>
                : done.state === 'sent' ? <><b>Sent to {done.to}.</b> The answer comes to your email. Nothing after a work day? Call {p.phone}.</>
                : <><b>Saved for {done.to}.</b> The email is slow right now; we keep trying. If it cannot wait, call.</>}
            </span>
          </p>
        )}
      </div>
      {done ? <button type="button" className="mx-link" onClick={() => { setDone(null); window.setTimeout(() => box.current?.focus(), 0); }}>Ask something else</button>
        : canSend ? (
          <form className="mx-write" onSubmit={send}>
            <label htmlFor={`ask-${p.topic}`}>Write to {p.name}</label>
            <textarea ref={box} id={`ask-${p.topic}`} rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} aria-describedby={error ? `ask-err-${p.topic}` : undefined} />
            <div className="mx-write-row">
              {homes.length > 1 && (
                <span className="mx-select">
                  <label className="mx-sr" htmlFor={`ask-home-${p.topic}`}>Which home</label>
                  <select id={`ask-home-${p.topic}`} value={home} onChange={(e) => setHome(e.target.value)}>
                    <option value="">Which home?</option>
                    {homes.map((h) => <option key={h.id} value={h.id}>{h.address}</option>)}
                  </select>
                </span>
              )}
              <button className="mx-btn" disabled={busy || text.trim().length < 2}>{busy ? 'Sending' : 'Send'} <ArrowRight size={16} aria-hidden="true" /></button>
            </div>
            {error && <p className="pf-alert" role="alert" id={`ask-err-${p.topic}`}>{error}</p>}
          </form>
        ) : null}
      {api.save && p.cc && <p className="mx-team-cc">{p.ccPhoto && <Face who={FACE[p.topic]} photo={p.ccPhoto} />}<span>Copy to {p.cc}</span></p>}
      {api.save && <button type="button" className="mx-link mx-team-edit" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" /> Staff: change who answers this</button>}
    </>
  );
}

/**
 * Staff: who answers a topic. A colleague covers in two presses; anyone else is
 * typed in. Who gets a copy stays as it is unless changed.
 */
export function EditPerson({ person: p, team, save, onDone }: { person: TeamPerson; team: TeamPerson[]; save: SaveTeam; onDone: (changed: boolean) => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const others = [...new Map(team.filter((t) => t.email !== p.email).map((t) => [t.email, t])).values()];
  const chosen = others.find((t) => t.email === pick);
  const send = async (body: Parameters<SaveTeam>[0]) => {
    if (busy) return;
    setBusy(true);
    const bad = await save(body);
    setBusy(false);
    if (bad) setError(bad); else onDone(true);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (chosen) return void send({ ...p, name: chosen.name, title: chosen.title, email: chosen.email, phone: chosen.phone, cc: p.cc === chosen.email ? null : p.cc });
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    void send({ ...p, name: v('name'), title: v('title'), email: v('email'), phone: v('phone'), cc: v('cc') || null });
  };
  const field = (name: string, label: string, value: string, type = 'text', required = true) => (
    <label key={name} className="mx-edit-field"><span>{label}</span><input name={name} type={type} defaultValue={value} required={required} autoComplete="off" /></label>
  );
  return (
    <form className="mx-edit" onSubmit={submit}>
      <fieldset className="mx-cover">
        <legend>Who answers {p.label.toLowerCase()} now?</legend>
        {p.usual && <button type="button" className="mx-cover-back" disabled={busy} onClick={() => void send({ topic: p.topic, usual: true })}>Give it back to {p.usual}</button>}
        {others.map((t) => (
          <label key={t.email}><input type="radio" name="cover" checked={pick === t.email} onChange={() => setPick(t.email)} /><Face who={FACE[t.topic]} photo={t.photo} /><span>{t.name}</span></label>
        ))}
        <label className="is-plain"><input type="radio" name="cover" checked={pick === 'type'} onChange={() => setPick('type')} /><span>Someone else</span></label>
      </fieldset>
      {pick === 'type' && <>{field('name', 'Name', '')}{field('title', 'Job', '')}{field('phone', 'Phone', p.phone, 'tel')}{field('email', 'Westrom email', '', 'email')}{field('cc', 'Also send a copy to', p.cc ?? '', 'email', false)}</>}
      {error && <p className="pf-alert" role="alert">{error}</p>}
      <div className="mx-write-row"><button className="mx-btn" disabled={busy || !pick}>{chosen ? `Send ${p.label.toLowerCase()} questions to ${chosen.name}` : 'Save'}</button><button type="button" className="mx-link" onClick={() => onDone(false)}>Cancel</button></div>
      <p className="mx-edit-note">It changes for every owner and lead at once.</p>
    </form>
  );
}

/** The demo's people: the real team (names, jobs and photos as on westromgroup.com). Nothing is sent. */
export const demoAsk = (phone: string): AskApi => {
  const p = (topic: AskTopic, label: string, about: string, name: string, title: string): TeamPerson => ({ topic, label, about, name, title, phone, email: '', photo: `/team/${name.toLowerCase()}.webp` });
  const team = [
    p('repairs', 'Repairs', 'Something is broken, or a repair is under way', 'Nathan', 'Maintenance Coordinator'),
    p('money', 'Money', 'Your payout, a statement, a fee, tax forms', 'Raeann', 'Account Manager'),
    p('leasing', 'Leasing', 'An empty home: its price, photos and showings', 'Marifer', 'Marketing & Operations Support'),
    p('tenant', 'Your tenant', 'A renewal, a move-out, a notice or the deposit', 'Heather', 'Assistant Property Manager'),
    p('else', 'Anything else', 'Not sure who? Andrea gets it to the right person', 'Andrea', 'Receptionist'),
    p('jon', 'Something went wrong', 'You are not happy, or want the owner of the company', 'Jon', 'Owner of Westrom Group'),
  ];
  return {
    load: async () => ({ team, sent: [], canSend: true }),
    send: async (topic) => ({ state: 'demo', to: team.find((t) => t.topic === topic)!.name }),
  };
};
