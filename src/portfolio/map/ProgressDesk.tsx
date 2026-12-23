import { useState } from 'react';
import { call } from '../api';
import type { Home, ToolsUnit } from '../data';
import { fmtDate } from '../ui';
import type { ChoosePhotos } from './RepairPhotos';

/*
 * Staff only: what LeadSimple, ClickUp and zInspector say of this home, by way
 * of the staff platform, to compare before every owner sees it. An owner reads
 * the stage's number and the tasks done, never these words.
 */

const day = (d: string) => fmtDate(d, { month: 'short', day: 'numeric' });
const KIND: Record<string, string> = { MOVE_IN: 'Move-in', MOVE_OUT: 'Move-out', RENEWAL: 'Renewal', VACANT_WALK: 'Empty home visit' };
const MOST = 6;

export function ProgressDesk({ home, choose }: { home: Home; choose: ChoosePhotos }) {
  const { live, units } = home.tools!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = async (on: boolean) => {
    if (!window.confirm(on ? 'Show every owner their homes’ progress and inspections?' : 'Hide progress and inspections from every owner?')) return;
    setBusy(true); setError(null);
    const r = await call('/progress/live', { on });
    setBusy(false);
    if (r.ok) choose.changed(); else setError(r.error);
  };
  return (
    <section className="mx-vd" aria-labelledby={`pd-${home.id}`}>
      <h4 id={`pd-${home.id}`}>For staff: what our tools say</h4>
      {error && <p className="pf-alert" role="alert">{error}</p>}
      {units.map((u, i) => <Tools key={u.label ?? i} u={u} />)}
      <div className="mx-vd-part">
        <h5>What owners see</h5>
        <p>{live ? 'Every owner sees the stage number, the tasks done and the inspections. Never the words here.' : 'Nothing yet. Compare a few homes with the tools, then turn it on.'}</p>
        <button type="button" className={`mx-btn${live ? ' is-quiet' : ''}`} disabled={busy} onClick={() => void turn(!live)}>{live ? 'Turn off for every owner' : 'Turn on for every owner'}</button>
      </div>
    </section>
  );
}

function Tools({ u }: { u: ToolsUnit }) {
  const at = u.label ? `, ${u.label}` : '';
  const steps = [...(u.steps ?? [])].sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || (b.opened ?? '').localeCompare(a.opened ?? ''));
  const tasks = [...(u.tasks ?? [])].sort((a, b) => Number(!!a.done) - Number(!!b.done));
  return (
    <>
      <Part title={`LeadSimple${at}`} known={!!u.steps} at={u.asOf.steps} rows={steps.map((s) => ({
        main: [s.type, s.stage].filter(Boolean).join(': '),
        small: [s.number && s.of && `Stage ${s.number} of ${s.of}`, `${s.done} done, ${s.open} open`, s.closed ? `closed ${day(s.closed)}` : s.opened && `since ${day(s.opened)}`] }))} />
      <Part title={`ClickUp${at}`} known={!!u.tasks} at={u.asOf.tasks} rows={tasks.map((t) => ({
        main: [t.list, t.status].filter(Boolean).join(': ') || 'A task', small: [t.subsDone + t.subsOpen > 0 && `${t.subsDone} of ${t.subsDone + t.subsOpen} sub-tasks done`, t.done && `done ${day(t.done)}`] }))} />
      <Part title={`zInspector${at}`} known={!!u.inspections} at={u.asOf.inspections} rows={(u.inspections ?? []).map((x) => ({ main: (x.kind && KIND[x.kind]) || 'Another report', small: [day(x.on)] }))} />
      {u.unsure > 0 && <p className="mx-vd-wide">{u.unsure === 1 ? '1 more record may be about this home. Its address is not clear, so it is left out.' : `${u.unsure} more records may be about this home. Their addresses are not clear, so they are left out.`}</p>}
    </>
  );
}

const read = (at: number) => new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Part({ title, known, at, rows }: { title: string; known: boolean; at: number | null; rows: { main: string; small: (string | false | null | 0)[] }[] }) {
  return (
    <div className="mx-vd-part">
      <h5>{title}</h5>
      {!known ? <p>Not known right now.</p> : !rows.length ? <p>Nothing for this home.</p> : (
        <ul>{rows.slice(0, MOST).map((r, i) => <li key={i} className="mx-vd-row"><span className="mx-vd-words">{r.main}<small>{r.small.filter(Boolean).join(' · ')}</small></span></li>)}</ul>
      )}
      {rows.length > MOST && <p>And {rows.length - MOST} older.</p>}
      {known && at !== null && <p className="mx-vd-read">Read {read(at)}</p>}
    </div>
  );
}
