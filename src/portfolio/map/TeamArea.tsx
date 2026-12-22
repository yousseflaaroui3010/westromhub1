import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Clock, Mail, Pencil, Phone } from 'lucide-react';
import type { Home } from '../data';
import { fmtDate } from '../ui';
import { Face, type FaceKind } from './Face';

/*
 * Who to ask: one person per topic, and a box to write to them. The question
 * goes by email to that person; their answer comes to the owner's own email.
 */

export type AskTopic = 'repairs' | 'money' | 'leasing' | 'tenant' | 'else' | 'jon';
export interface TeamPerson { topic: AskTopic; label: string; about: string; name: string; title: string; email: string; phone: string; /** Staff only: who else gets a copy. */ cc?: string | null }
export interface Asked { topic: AskTopic; at: string; text: string; to: string; sent: boolean }
export interface TeamAnswer { team: TeamPerson[]; sent: Asked[]; canSend: boolean }
export type Sent = { state: 'sent' | 'pending' | 'demo'; to: string; test?: boolean };

/** Where the people come from and where a question goes: the API for owners, invented people in the demo. */
export interface AskApi {
  load: () => Promise<TeamAnswer | { error: string }>;
  send: (topic: AskTopic, home: string | null, text: string) => Promise<Sent | { error: string }>;
  /** Staff: change who answers a topic. */
  save?: (p: TeamPerson) => Promise<string | null>;
}

const FACE: Record<AskTopic, FaceKind> = { repairs: 'repairs', money: 'accounting', leasing: 'leasing', tenant: 'manager', else: 'desk', jon: 'jon' };
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

export function TeamArea({ api, homes }: { api: AskApi; homes: Home[] }) {
  const [data, setData] = useState<TeamAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<AskTopic | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    void api.load().then((r) => { if (!live) return; if ('error' in r) setError(r.error); else { setData(r); setError(null); } });
    return () => { live = false; };
  }, [api, nonce]);
  const reload = () => setNonce((n) => n + 1);

  if (error) return <p className="mx-empty">{error} <button type="button" className="mx-link" onClick={reload}>Try again</button></p>;
  if (!data) return <p className="mx-empty" role="status">One moment.</p>;
  return (
    <section className="mx-ask-area">
      <p className="mx-ask-lede">What is it about?</p>
      <ul className="mx-team">
        {data.team.map((p) => (
          <li key={p.topic} className={open === p.topic ? 'is-on' : ''}>
            <button type="button" className="mx-team-head" aria-expanded={open === p.topic} onClick={() => setOpen(open === p.topic ? null : p.topic)}>
              <Face who={FACE[p.topic]} />
              <span><b>{p.label}</b><small>{p.about}</small></span>
              <em>{p.name}</em>
            </button>
            {/* Kept while closed, so a half-written question is not lost. */}
            <div className="mx-team-more" hidden={open !== p.topic}>
              <Person key={p.name + p.email} person={p} homes={homes} api={api} canSend={data.canSend} shown={open === p.topic} onChanged={reload} />
            </div>
          </li>
        ))}
      </ul>
      {data.sent.length > 0 && (
        <>
          <h3 className="mx-group-head">You asked</h3>
          <ul className="mx-asked">
            {data.sent.map((q) => (
              <li key={`${q.at}${q.topic}`}>
                <p>{q.text}</p>
                <small>{q.sent ? <Check size={14} aria-hidden="true" /> : <Clock size={14} aria-hidden="true" />} {q.sent ? 'Sent' : 'Sending'} to {q.to}, {fmtDate(q.at.slice(0, 10), { month: 'short', day: 'numeric' })}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Person({ person: p, homes, api, canSend, shown, onChanged }: { person: TeamPerson; homes: Home[]; api: AskApi; canSend: boolean; shown: boolean; onChanged: () => void }) {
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

  if (editing && api.save) return <EditPerson person={p} save={api.save} onDone={(changed) => { setEditing(false); if (changed) onChanged(); }} />;
  return (
    <>
      <p className="mx-team-who"><b>{p.name}</b> {p.title}</p>
      {p.topic === 'repairs' && <p className="mx-team-now"><b>Cannot wait?</b> Call, do not write.</p>}
      <div className="mx-team-ways">
        <a className="mx-btn is-quiet" href={tel(p.phone)}><Phone size={16} aria-hidden="true" /> {p.phone}</a>
        <a className="mx-btn is-quiet" href={`mailto:${p.email}`}><Mail size={16} aria-hidden="true" /> {p.email}</a>
      </div>
      <div aria-live="polite">
        {done && (
          <p className="mx-team-done"><Check size={18} aria-hidden="true" />
            <span>
              {done.state === 'demo' ? <><b>It would go to {done.to}.</b> In this demo nothing is sent.</>
                : done.test ? <><b>Test {done.state === 'sent' ? 'sent' : 'saved'}: it goes to you, {done.to}.</b> An owner's question goes to {p.name}.</>
                : done.state === 'sent' ? <><b>Sent to {done.to}.</b> The answer comes to your email.</>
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
      {api.save && <button type="button" className="mx-link mx-team-edit" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" /> Staff: change who answers this</button>}
    </>
  );
}

function EditPerson({ person: p, save, onDone }: { person: TeamPerson; save: NonNullable<AskApi['save']>; onDone: (changed: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const bad = await save({ ...p, name: v('name'), title: v('title'), email: v('email'), phone: v('phone'), cc: v('cc') || null });
    if (bad) setError(bad); else onDone(true);
  };
  const field = (name: string, label: string, value: string, type = 'text', required = true) => (
    <label key={name} className="mx-edit-field"><span>{label}</span><input name={name} type={type} defaultValue={value} required={required} autoComplete="off" /></label>
  );
  return (
    <form className="mx-edit" onSubmit={submit}>
      {field('name', 'Name', p.name)}{field('title', 'Job', p.title)}{field('phone', 'Phone', p.phone, 'tel')}
      {field('email', 'Westrom email', p.email, 'email')}{field('cc', 'Also send a copy to', p.cc ?? '', 'email', false)}
      {error && <p className="pf-alert" role="alert">{error}</p>}
      <div className="mx-write-row"><button className="mx-btn">Save for every owner</button><button type="button" className="mx-link" onClick={() => onDone(false)}>Cancel</button></div>
    </form>
  );
}

/** The demo's people: invented, like its homes. */
export const demoAsk = (phone: string): AskApi => {
  const p = (topic: AskTopic, label: string, about: string, name: string, title: string): TeamPerson => ({ topic, label, about, name, title, phone, email: `${name.toLowerCase()}@example.com` });
  const team = [
    p('repairs', 'Repairs', 'Something is broken, or a repair is under way', 'Sam', 'Maintenance coordinator'),
    p('money', 'Money', 'Your payout, a statement, a fee, tax forms', 'Robin', 'Accounting'),
    p('leasing', 'Leasing', 'An empty home: its price, photos and showings', 'Casey', 'Leasing and marketing'),
    p('tenant', 'Your tenant', 'A renewal, a move-out, a notice or the deposit', 'Avery', 'Property manager'),
    p('else', 'Anything else', 'Not sure who? Jamie gets it to the right person', 'Jamie', 'Front desk'),
    p('jon', 'Something went wrong', 'You are not happy, or want the owner of the company', 'Jon', 'Owner of Westrom Group'),
  ];
  return {
    load: async () => ({ team, sent: [], canSend: true }),
    send: async (topic) => ({ state: 'demo', to: team.find((t) => t.topic === topic)!.name }),
  };
};
