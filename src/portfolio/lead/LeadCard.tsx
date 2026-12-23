import { useEffect, useRef, type ReactNode } from 'react';
import { Check, CircleHelp, FileText, House, Phone, Tag, UserRound } from 'lucide-react';
import { WARM_MS, telOf } from './desk';
import { callNote, type Opened } from './lead';
import './desk.css';

const ICON = { page: House, paper: FileText, price: Tag, question: CircleHelp, person: UserRound, fact: Check } as const;
const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
export const agoSay = (t: number, now: number) => (ago(t, now) === 'now' ? 'just now' : `${ago(t, now)} ago`);

/** The sentence for the call. The first screen is logged too ('map'): having only that is "opened", not "looked around". */
export function noteFor(log: Opened[]): string {
  const rest = log.filter((o) => !(o.kind === 'page' && o.key === 'map'));
  return log.length && !rest.length ? 'They opened the page and nothing in it yet. Ask what they want for the home.' : callNote(rest);
}

/** One lead, as Westrom sees it: when they last looked, what to start the call with, and what they opened. */
export function LeadCard({ id, name, line, log, now, state, phone, children }: { /** So the desk can bring a person here. */ id?: string; name: string; line: string; log: Opened[]; now: number; /** Shown instead of "last looked" (a draft, an expired link). */ state?: string; /** Without one there is nobody to call from here. */ phone?: string | null; children: ReactNode }) {
  const last = log.at(-1);
  const warm = !state && !!last && now - last.t < WARM_MS;
  return (
    <li id={id} tabIndex={id ? -1 : undefined} className={`lx-lead${warm ? ' is-warm' : ''}`}>
      <div className="lx-lead-head">
        <div><h3>{name}</h3><small>{line}</small></div>
        {warm && phone ? <a className="lx-callnow" href={telOf(phone)} aria-label={`Call now: ${name}`}><Phone size={16} aria-hidden="true" /> Call now</a> : <em>{state ?? (warm ? 'Looking now' : last ? agoSay(last.t, now) : 'Not opened')}</em>}
      </div>
      {!state && <p className="lx-note">{noteFor(log)}</p>}
      {log.length > 0 && (
        <ol className="lx-log">
          {log.slice(-6).reverse().map((o, i) => { const Icon = ICON[o.kind] ?? House; return <li key={`${o.t}-${o.key}-${i}`}><Icon size={15} aria-hidden="true" /><span>{o.label}</span><time>{ago(o.t, now)}</time></li>; })}
        </ol>
      )}
      {children}
    </li>
  );
}

/** A step that cannot be taken back, asked once more. */
export function Sure({ text, yes = 'Close it', busy, onYes, onNo }: { text: string; yes?: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => { no.current?.focus(); }, []);
  return <span className="lx-sure" role="group" aria-label={text}>{text} <button type="button" className="mx-link" disabled={busy} onClick={onYes}>{busy ? 'One moment' : yes}</button> <button ref={no} type="button" className="mx-link" disabled={busy} onClick={onNo}>Keep it</button></span>;
}
