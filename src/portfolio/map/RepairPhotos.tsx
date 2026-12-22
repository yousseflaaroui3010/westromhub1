import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, Info, Maximize2, X } from 'lucide-react';
import { call } from '../api';
import type { MeldItem, RepairPhoto } from '../data';
import { fmtDate } from '../ui';
import { cleanPhoto } from './cleanPhoto';
import { useSheet } from './useSheet';

/** Staff only: whose repairs, and what to do once the choice changed. */
export interface ChoosePhotos { portfolioId: string; changed: () => void }

type Stage = 'before' | 'after' | null;
const STAGE: Record<string, string> = { before: 'Before', after: 'After' };
const RANK = (s: Stage) => (s === 'before' ? 0 : s === 'after' ? 1 : 2);
const root = () => document.querySelector('.pf-root') ?? document.body;

/** Under a repair: the photos the owner may see, and for staff the way to choose them. */
export function RepairPhotos({ meld, choose }: { meld: MeldItem; choose?: ChoosePhotos }) {
  const [open, setOpen] = useState<'look' | 'choose' | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const photos = [...(meld.photos ?? [])].sort((a, b) => RANK(a.stage) - RANK(b.stage));
  return (
    <div className="mx-rp">
      {photos.length > 0 && (
        <button type="button" className="mx-rp-strip" onClick={() => setOpen('look')} aria-label={`See ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} of ${meld.title}`}>
          {photos.slice(0, 2).map((p) => <span key={p.id}><img src={p.href} alt="" loading="lazy" />{p.stage && <em>{STAGE[p.stage]}</em>}</span>)}
          {photos.length > 2 && <b>+{photos.length - 2}</b>}
        </button>
      )}
      {choose && meld.id && <button type="button" className="mx-link mx-rp-choose" onClick={() => setOpen('choose')}><Camera size={15} aria-hidden="true" /> {photos.length ? 'Change the photos' : 'Choose photos to show'}</button>}
      {open === 'look' && createPortal(<Look meld={meld} photos={photos} onClose={close} />, root())}
      {open === 'choose' && choose && createPortal(<Choose meld={meld} choose={choose} onClose={close} />, root())}
    </div>
  );
}

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useSheet(onClose);
  return (
    <div className="mx-scrim" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="mx-sheet is-wide" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <span className="mx-sheet-grip" aria-hidden="true" />
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        {children}
      </div>
    </div>
  );
}

/* ---------------- What the owner sees ---------------- */

function Look({ meld, photos, onClose }: { meld: MeldItem; photos: RepairPhoto[]; onClose: () => void }) {
  const before = photos.find((p) => p.stage === 'before'), after = photos.find((p) => p.stage === 'after');
  const pair = before && after ? [before, after] : [];
  const rest = photos.filter((p) => !pair.includes(p));
  const one = (p: RepairPhoto, i: number) => (
    <figure key={p.id}>
      <a href={p.href} target="_blank" rel="noopener"><img src={p.href} alt={`${meld.title}, ${p.stage ? `${p.stage} the repair` : `photo ${i + 1}`}`} /></a>
      {p.stage && <figcaption>{STAGE[p.stage]}</figcaption>}
    </figure>
  );
  return (
    <Sheet label={`Photos: ${meld.title}`} onClose={onClose}>
      <p className="mx-sheet-k">Repair photos</p>
      <h3 className="mx-sheet-title">{meld.title}</h3>
      <p className="mx-sheet-meta">{[meld.home, meld.vendor, meld.closed && `Done ${fmtDate(meld.closed, { month: 'long', day: 'numeric' })}`].filter(Boolean).join(' · ')}</p>
      {pair.length > 0 && <div className="mx-rp-pair">{pair.map(one)}</div>}
      {rest.length > 0 && <div className="mx-rp-all">{rest.map(one)}</div>}
    </Sheet>
  );
}

/* ---------------- Staff choose ---------------- */

interface File { id: string; by: string; date: string | null; shown: string | null; stage: Stage }
interface Answer { photos: File[]; gone: { shown: string; stage: Stage }[]; others: number; most: number; /** Property Meld did not answer: photos can only be taken back. */ down?: boolean }
/** A page of pictures at a time: each is fetched from Property Meld. */
const PAGE = 12;

function Choose({ meld, choose, onClose }: { meld: MeldItem; choose: ChoosePhotos; onClose: () => void }) {
  const base = `/portfolios/${choose.portfolioId}/repairs`;
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** File id → before, after or neither. In the map: the owner sees it. */
  const [picked, setPicked] = useState<ReadonlyMap<string, Stage>>(new Map());
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const [count, setCount] = useState(PAGE);
  const [large, setLarge] = useState<File | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const largeRef = useRef<File | null>(null);
  const busy = useRef(false), unsaved = useRef(0);
  /** The button the large photo came from: focus goes back to it. */
  const from = useRef<HTMLElement | null>(null);
  const zoom = useCallback((f: File | null) => { if (f) from.current = document.activeElement as HTMLElement | null; largeRef.current = f; setLarge(f); if (!f) from.current?.focus(); }, []);
  // Escape and the scrim: first the large photo, then the sheet; never in the middle of saving.
  const close = useCallback(() => { if (largeRef.current) zoom(null); else if (!busy.current && (!unsaved.current || window.confirm('Close without saving your choice?'))) onClose(); }, [onClose, zoom]);

  const load = useCallback(async () => {
    const r = await call<Answer>(`${base}/${meld.id}/files`);
    if (!r.ok) { setError(r.error); return; }
    setError(null); setData(r.data);
    setPicked(new Map(r.data.photos.filter((p) => p.shown).map((p) => [p.id, p.stage])));
  }, [base, meld.id]);
  useEffect(() => { void load(); }, [load]);

  const src = (f: File, small: boolean) => `/api/portal${base}/${meld.id}/files/${f.id}${small ? '?size=small' : ''}`;
  const set = (id: string, stage: Stage | 'off') => setPicked((m) => { const n = new Map(m); if (stage === 'off') n.delete(id); else n.set(id, stage); return n; });
  const changes = !data ? 0 : data.photos.filter((p) => (picked.has(p.id) !== !!p.shown) || (p.shown && picked.get(p.id) !== p.stage)).length + back.size;
  useEffect(() => { unsaved.current = changes; });
  const most = data?.most ?? 12;
  const full = picked.size + (data ? data.gone.length - back.size : 0) >= most;

  const save = async () => {
    if (!data || busy.current) return;
    busy.current = true; setError(null);
    const fail: string[] = [];
    // First what is taken back: it makes room, and a private photo leaves at once.
    const off = [...data.photos.filter((p) => p.shown && !picked.has(p.id)).map((p) => p.shown!), ...back];
    for (const id of off) { setSaving('Taking photos back'); const r = await call(`${base}/shown/${id}`, { remove: true }); if (!r.ok) fail.push(r.error); }
    const todo = data.photos.filter((p) => picked.has(p.id) && (!p.shown || p.stage !== picked.get(p.id)));
    for (const [i, p] of todo.entries()) {
      setSaving(`Preparing photo ${i + 1} of ${todo.length}`);
      const stage = picked.get(p.id) ?? null;
      if (p.shown) { const r = await call(`${base}/shown/${p.shown}`, { stage }); if (!r.ok) fail.push(r.error); continue; }
      try {
        const got = await fetch(src(p, false), { credentials: 'same-origin' });
        if (!got.ok) throw new Error();
        const copy = await cleanPhoto(await got.blob());
        const res = await fetch(`/api/portal${base}/${meld.id}/photos/${p.id}${stage ? `?stage=${stage}` : ''}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: copy });
        if (!res.ok) fail.push(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'A photo did not save.');
      } catch { fail.push('We could not confirm that every photo was saved. Please check below.'); }
    }
    busy.current = false; setSaving(null);
    choose.changed();
    if (!fail.length) { onClose(); return; }
    setBack(new Set());
    await load();
    setError([...new Set(fail)].join(' '));
  };

  return (
    <Sheet label={`Choose photos: ${meld.title}`} onClose={close}>
      <p className="mx-sheet-k">For the owner</p>
      <h3 className="mx-sheet-title">{meld.title}</h3>
      <p className="mx-sheet-meta">{meld.home}</p>
      <p className="mx-rp-rule"><Info size={16} aria-hidden="true" /><span>The owner sees what you choose at once. <b>Leave out people, mail, medicine, IDs and anything private.</b></span></p>
      {error && <p className="pf-alert" role="alert">{error}{!data && <> <button type="button" className="mx-link" onClick={() => void load()}>Try again</button></>}</p>}
      {!data && !error && <p className="mx-empty" role="status">Reading the photos from Property Meld.</p>}
      {data?.down && <p className="pf-alert" role="alert">Property Meld did not answer, so its photos cannot be chosen right now.{data.gone.length > 0 && ' You can still take back what the owner sees.'} <button type="button" className="mx-link" onClick={() => void load()}>Try again</button></p>}
      {data && !data.down && !data.photos.length && <p className="mx-empty">There are no photos on this repair in Property Meld.</p>}
      {data && data.photos.length > 0 && (
        <ul className="mx-rp-grid">
          {data.photos.slice(0, count).map((p, i) => {
            const on = picked.has(p.id), stage = picked.get(p.id) ?? null;
            const name = `photo ${i + 1}, from ${p.by}`;
            return (
              <li key={p.id} className={on ? 'is-on' : ''}>
                <button type="button" className="mx-rp-pic" onClick={() => zoom(p)} aria-label={`Look closer at ${name}`}>
                  <Pic src={src(p, true)} /><i aria-hidden="true"><Maximize2 size={15} /></i>
                </button>
                <p>From {p.by}{p.date ? `, ${fmtDate(p.date, { month: 'short', day: 'numeric' })}` : ''}</p>
                <button type="button" className="mx-rp-show" aria-pressed={on} disabled={!!saving || (!on && full)} aria-label={`Show ${name} to the owner`} onClick={() => set(p.id, on ? 'off' : p.stage)}>
                  <span aria-hidden="true">{on && <Check size={14} />}</span> Show to owner
                </button>
                {on && (
                  <div className="mx-rp-stage" role="group" aria-label={`When was ${name} taken?`}>
                    {(['before', 'after'] as const).map((s) => <button key={s} type="button" aria-pressed={stage === s} disabled={!!saving} onClick={() => set(p.id, stage === s ? null : s)}>{STAGE[s]}</button>)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data && data.photos.length > count && <button type="button" className="mx-link mx-rp-more" onClick={() => setCount((n) => n + PAGE)}>Show {Math.min(PAGE, data.photos.length - count)} more</button>}
      {data && data.gone.length > 0 && (
        <div className="mx-rp-gone">
          <p>{data.down ? 'What the owner sees now:' : `The owner still sees ${data.gone.length === 1 ? 'one photo' : `${data.gone.length} photos`} no longer in Property Meld.`}</p>
          <ul>{data.gone.map((g) => <li key={g.shown} className={back.has(g.shown) ? 'is-off' : ''}><img src={`/api/portal${base}/shown/${g.shown}`} alt="" /><button type="button" className="mx-link" disabled={!!saving} onClick={() => setBack((b) => { const n = new Set(b); if (!n.delete(g.shown)) n.add(g.shown); return n; })}>{back.has(g.shown) ? 'Keep it' : 'Take it back'}</button></li>)}</ul>
        </div>
      )}
      {data && data.others > 0 && <p className="mx-rp-note">{data.others} other {data.others === 1 ? 'file' : 'files'} on this repair (videos or papers) cannot be shown here.</p>}
      {data && (data.photos.length > 0 || data.gone.length > 0) && (
        <div className="mx-rp-save">
          <p role="status">{saving ? `${saving}…` : full ? `${most} photos is the most for one repair.` : changes ? `${changes} ${changes === 1 ? 'change' : 'changes'} not saved yet` : picked.size ? `The owner sees ${picked.size} ${picked.size === 1 ? 'photo' : 'photos'}` : 'The owner sees no photos of this repair'}</p>
          <button type="button" className="mx-btn" disabled={!changes || !!saving} onClick={() => void save()}>{saving ? 'Saving' : 'Save for the owner'}</button>
        </div>
      )}
      {large && createPortal(
        <div className="mx-rp-large" role="dialog" aria-modal="true" aria-label={`Photo from ${large.by}, large`} onClick={(e) => { e.stopPropagation(); zoom(null); }}>
          <button type="button" className="mx-close" onClick={() => zoom(null)} aria-label="Back to the photos" autoFocus><X size={18} aria-hidden="true" /></button>
          <Pic src={src(large, false)} />
        </div>, root())}
    </Sheet>
  );
}

/** The server lets one address ask for a few things at once: pictures wait their turn, four at a time. */
let loading = 0;
const queue: (() => void)[] = [];
const done = () => { loading--; queue.shift()?.(); };
function turn(start: () => void): () => void {
  let state: 'waiting' | 'on' | 'over' = 'waiting';
  const go = () => { if (state === 'over') { queue.shift()?.(); return; } state = 'on'; loading++; start(); };
  if (loading < 4) go(); else queue.push(go);
  return () => { if (state === 'on') done(); state = 'over'; };
}

/** A picture from Property Meld: two more tries, then it says that it did not load. */
function Pic({ src }: { src: string }) {
  const [on, setOn] = useState(false);
  const [misses, setMisses] = useState(0);
  const leave = useRef<() => void>(() => {});
  useEffect(() => {
    if (misses > 2) return;
    const id = window.setTimeout(() => { leave.current = turn(() => setOn(true)); }, misses * 1500);
    return () => { window.clearTimeout(id); leave.current(); leave.current = () => {}; };
  }, [misses]);
  const end = () => { leave.current(); leave.current = () => {}; };
  if (misses > 2) return <span className="mx-rp-bad">This photo did not load</span>;
  return on ? <img src={misses ? `${src}${src.includes('?') ? '&' : '?'}try=${misses}` : src} alt="" onLoad={end} onError={() => { end(); setOn(false); setMisses((n) => n + 1); }} /> : <span className="mx-rp-bad" aria-hidden="true" />;
}
