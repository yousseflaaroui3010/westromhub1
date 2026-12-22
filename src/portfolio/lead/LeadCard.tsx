import type { ReactNode } from 'react';
import { Check, CircleHelp, FileText, House, Phone, Tag, UserRound } from 'lucide-react';
import { callNote, type Opened } from './lead';

const ICON = { page: House, paper: FileText, price: Tag, question: CircleHelp, person: UserRound, fact: Check } as const;
const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};

/** One lead, as Westrom sees it: when they last looked, what to start the call with, and what they opened. */
export function LeadCard({ name, line, log, now, state, children }: { name: string; line: string; log: Opened[]; now: number; /** Shown instead of "last looked" (a draft, an expired link). */ state?: string; children: ReactNode }) {
  const last = log.at(-1);
  const warm = !state && !!last && now - last.t < 10 * 60_000;
  return (
    <li className={`lx-lead${warm ? ' is-warm' : ''}`}>
      <div className="lx-lead-head">
        <span><b>{name}</b><small>{line}</small></span>
        <em>{state ?? (warm ? <><Phone size={14} aria-hidden="true" /> Call now</> : last ? `${ago(last.t, now)} ago` : 'Not opened')}</em>
      </div>
      {!state && <p className="lx-note">{callNote(log)}</p>}
      {log.length > 0 && (
        <ol className="lx-log">
          {log.slice(-6).reverse().map((o, i) => { const Icon = ICON[o.kind]; return <li key={`${o.t}-${o.key}-${i}`}><Icon size={15} aria-hidden="true" /><span>{o.label}</span><time>{ago(o.t, now)}</time></li>; })}
        </ol>
      )}
      {children}
    </li>
  );
}
