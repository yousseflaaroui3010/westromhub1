import { useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { call } from '../api';
import type { Home } from '../data';
import { fmtDate, money } from '../ui';
import type { ChoosePhotos } from './RepairPhotos';

/*
 * Staff only, on an empty home: which visitors' comments and bids its owner
 * sees, and the one switch that lets every owner see showings and visits.
 */
export function VacantDesk({ home, choose }: { home: Home; choose: ChoosePhotos }) {
  const desk = home.desk!;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** What was just pressed, until the page has the fresh list: a second press undoes it. */
  const [mine, setMine] = useState<{ desk: typeof desk; on: Record<string, boolean> }>({ desk, on: {} });
  const isOn = (key: string, on: boolean) => (mine.desk === desk ? mine.on[key] ?? on : on);
  const base = `/portfolios/${choose.portfolioId}`;

  const send = async (key: string, path: string, body: object) => {
    if (busy) return false;
    setBusy(key); setError(null);
    const r = await call(path, body);
    setBusy(null);
    if (!r.ok) { setError(r.error); return false; }
    choose.changed();
    return true;
  };
  const show = async (key: string, path: string, body: object, on: boolean) => {
    if (await send(key, path, { ...body, show: on })) setMine((m) => ({ desk, on: { ...(m.desk === desk ? m.on : {}), [key]: on } }));
  };
  const live = (on: boolean) => {
    if (window.confirm(on ? 'Show showings and visits to every owner with an empty home?' : 'Hide showings and visits from every owner?')) void send('live', '/vacant/live', { on });
  };
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (await send('bid', `${base}/homes/${home.id}/bids`, { work: f.get('work'), vendor: f.get('vendor'), amount: f.get('amount') })) setAdding(false);
  };
  const tick = (on: boolean) => <span aria-hidden="true">{on && <Check size={14} />}</span>;

  return (
    <section className="mx-vd" aria-labelledby={`vd-${home.id}`}>
      <h4 id={`vd-${home.id}`}>For staff: what the owner sees</h4>
      {error && <p className="pf-alert" role="alert">{error}</p>}

      <div className="mx-vd-part">
        <h5>Showings and visits</h5>
        <p>{desk.live ? 'Every owner with an empty home sees them.'
          : desk.showings || desk.visits ? 'Only staff see them now. Compare this home with RentEngine and zInspector, then turn them on.'
          : 'Nothing came from RentEngine or zInspector for this home.'}</p>
        {(desk.live || desk.showings || desk.visits) && <button type="button" className={`mx-btn${desk.live ? ' is-quiet' : ''}`} disabled={!!busy} onClick={() => live(!desk.live)}>{desk.live ? 'Turn off for every owner' : 'Turn on for every owner'}</button>}
      </div>

      <div className="mx-vd-part">
        <h5>What visitors said</h5>
        {desk.comments.length ? (
          <>
            <p>The owner sees only what you tick{desk.live ? '' : ', once showings are on'}. Leave out names and anything private.</p>
            <ul>
              {desk.comments.map((c) => (
                <li key={`${c.unit}-${c.key}`}>
                  <button type="button" className="mx-rp-show" aria-pressed={isOn(c.unit + c.key, c.shown)} disabled={!!busy} onClick={() => void show(c.unit + c.key, `${base}/homes/${home.id}/comments`, { unit: c.unit, key: c.key }, !isOn(c.unit + c.key, c.shown))}>
                    {tick(isOn(c.unit + c.key, c.shown))} <span className="mx-vd-words">{c.text}<small>{[c.label, c.on && fmtDate(c.on, { month: 'short', day: 'numeric' })].filter(Boolean).join(', ')}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : <p>No comments yet.</p>}
      </div>

      <div className="mx-vd-part">
        <h5>Bids</h5>
        <p>The owner sees a bid only when you tick it.</p>
        {desk.bids.length > 0 && (
          <ul>
            {desk.bids.map((b) => (
              <li key={b.id} className="mx-vd-bid">
                <button type="button" className="mx-rp-show" aria-pressed={isOn(b.id, b.shown)} disabled={!!busy} onClick={() => void show(b.id, `${base}/bids/${b.id}`, {}, !isOn(b.id, b.shown))}>
                  {tick(isOn(b.id, b.shown))} <span className="mx-vd-words">{b.work}, {money(b.cents, { cents: b.cents % 100 !== 0 })}<small>{b.vendor}, added {fmtDate(b.on, { month: 'short', day: 'numeric' })}</small></span>
                </button>
                <button type="button" className="mx-vd-del" aria-label={`Remove the bid of ${b.vendor} for ${b.work}`} disabled={!!busy} onClick={() => { if (window.confirm(`Remove this bid${isOn(b.id, b.shown) ? '? The owner sees it now.' : '?'}`)) void send(b.id, `${base}/bids/${b.id}`, { remove: true }); }}><Trash2 size={16} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        )}
        {adding ? (
          <form onSubmit={(e) => void add(e)} className="mx-vd-form">
            <label>What for<input name="work" required maxLength={80} placeholder="Paint, whole interior" autoFocus /></label>
            <label>Vendor<input name="vendor" required maxLength={80} /></label>
            <label>Price<input name="amount" required inputMode="decimal" maxLength={14} placeholder="2,450" /></label>
            <div><button type="submit" className="mx-btn" disabled={!!busy}>{busy === 'bid' ? 'Saving' : 'Save, still hidden'}</button><button type="button" className="mx-link" onClick={() => setAdding(false)}>Cancel</button></div>
          </form>
        ) : <button type="button" className="mx-btn is-quiet" onClick={() => setAdding(true)}><Plus size={15} aria-hidden="true" /> Add a bid</button>}
      </div>
    </section>
  );
}
