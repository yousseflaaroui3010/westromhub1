import { useCallback, useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { call } from '../api';
import { Frame, type MenuItem } from '../Frame';
import { fmtDate } from '../ui';
import { Face } from './Face';
import { EditPerson, FACE, type AskTopic, type SaveTeam, type TeamPerson } from './TeamArea';

/*
 * /portfolio/team, for staff: who answers owners and leads, changed here when
 * someone is away, and the questions no one received, so a person calls.
 */

interface Stuck { id: string; at: string; topic: string; text: string; home: string | null; to: string; name: string; email: string; who: 'owner' | 'lead'; test: boolean }
export interface StaffTeamAnswer { team: TeamPerson[]; stuck: Stuck[] }

export function StaffTeam({ who, menu }: { who: { name: string; role?: string }; menu: MenuItem[] }) {
  const [data, setData] = useState<StaffTeamAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<AskTopic | null>(null);
  const load = useCallback(() => call<StaffTeamAnswer>('/team').then((r) => { if (r.ok) { setData(r.data); setError(null); } else setError(r.error); }), []);
  useEffect(() => { void load(); }, [load]);
  const save: SaveTeam = async (p) => { const r = await call('/team', p); return r.ok ? null : r.error; };
  const called = async (id: string) => { const r = await call('/team/called', { id }); if (!r.ok && r.status !== 404) setError(r.error); else void load(); };

  return (
    <Frame label="Who answers" who={who} menu={menu} watchKey={String(!!data)}>
      <main className="mx-staff-team" id="top" data-tone="paper">
        <h1 className="mx-headline">Who answers <em>today.</em></h1>
        <p className="mx-sub">Someone away? Choose who covers. Owners and leads see the change at once.</p>
        {error && <p className="pf-alert" role="alert">{error} <button type="button" className="mx-link" onClick={() => void load()}>Try again</button></p>}
        {!data && !error && <p className="mx-empty" role="status">One moment.</p>}
        {data && data.stuck.length > 0 && (
          <section className="mx-stuck" aria-labelledby="mx-stuck-h">
            <h2 id="mx-stuck-h">{data.stuck.length === 1 ? 'One question reached nobody' : `${data.stuck.length} questions reached nobody`}</h2>
            <p>The email did not go. Please answer {data.stuck.length === 1 ? 'it' : 'them'} yourself.</p>
            <ul>
              {data.stuck.map((q) => (
                <li key={q.id}>
                  <p>{q.text}</p>
                  <small>{q.name}, {q.who === 'lead' ? 'a new lead' : 'an owner'}{q.test ? ' (a staff test)' : ''}. For {q.to}, {fmtDate(q.at.slice(0, 10), { month: 'short', day: 'numeric' })}.{q.home ? ` ${q.home}.` : ''}</small>
                  <div className="mx-write-row"><a className="mx-btn is-quiet" href={`mailto:${q.email}`}>Email {q.email}</a><button type="button" className="mx-btn" onClick={() => void called(q.id)}>I answered it</button></div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data && (
          <ul className="mx-team is-people">
            {data.team.map((p) => (
              <li key={p.topic} className={editing === p.topic ? 'is-on' : ''}>
                <div className="mx-team-head">
                  <Face who={FACE[p.topic]} photo={p.photo} />
                  <span><b>{p.name}</b><strong>{p.label}</strong><small>{p.usual ? `Covers for ${p.usual}. ` : ''}{p.email}{p.cc ? `, copy to ${p.cc}` : ''}</small></span>
                  {editing !== p.topic && <button type="button" className="mx-btn is-quiet" aria-label={`Change who answers ${p.label.toLowerCase()}`} onClick={() => setEditing(p.topic)}><Pencil size={15} aria-hidden="true" /> Change</button>}
                </div>
                {editing === p.topic && <div className="mx-team-more"><EditPerson person={p} team={data.team} save={save} onDone={(changed) => { setEditing(null); if (changed) void load(); }} /></div>}
              </li>
            ))}
          </ul>
        )}
      </main>
    </Frame>
  );
}
