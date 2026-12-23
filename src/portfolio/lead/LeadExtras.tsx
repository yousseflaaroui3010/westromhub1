import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FileText, Play } from 'lucide-react';
import { fmtDate } from '../ui';
import { Sure } from './LeadCard';
import { SITE_NAME, checkReport, readsAsVideo, type LeadRow } from './desk';

/*
 * On the desk, what Jon makes himself for one lead: his sales report (a PDF)
 * and a video. The lead sees each only while it is here.
 */

type Doing = 'link' | 'no report' | 'no video' | null;
export interface ExtraActions {
  busy: boolean;
  /** False: nothing more can be added (a closed page), only taken off. */
  open: boolean;
  onReport: (file: File) => Promise<boolean>;
  onVideo: (link: string) => Promise<boolean>;
  onRemove: (what: 'report' | 'video') => Promise<boolean>;
}

export function LeadExtras({ name, report, video, see, act }: { name: string; report?: LeadRow['report']; video?: LeadRow['video']; /** Where the report opens; left out when the link does not work now. */ see?: string; /** Left out in the demo: nothing can be changed there. */ act?: ExtraActions }) {
  const [doing, setDoing] = useState<Doing>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const first = name.split(' ')[0];
  if (!report && !video && !act?.open) return null;

  const stop = () => { setDoing(null); setWrong(null); };
  const picked = async (f: File | undefined) => {
    if (file.current) file.current.value = ''; // the same file again is a new choice
    if (!f || !act) return;
    const bad = await checkReport(f);
    stop(); setWrong(bad);
    if (bad) return;
    setAdding(true);
    await act.onReport(f);
    setAdding(false);
  };
  const remove = (what: 'report' | 'video') => act && void act.onRemove(what).then((ok) => { if (ok) stop(); });
  const on = act?.open;
  return (
    <section className="lx-extras" aria-label={`Added for ${first}`}>
      <div className="lx-extra">
        <FileText size={18} aria-hidden="true" />
        <span className="lx-extra-what"><b>Sales report</b><small role="status">{adding ? 'Adding the report. Keep this page open.' : report ? `Added ${fmtDate(report.added)}` : 'None yet'}</small></span>
        {doing === 'no report' ? <Sure text={`The report is deleted and comes off ${first}’s page.`} yes="Remove it" busy={!!act?.busy} onYes={() => remove('report')} onNo={stop} /> : (
          <span className="lx-extra-do">
            {report && see && <a className="mx-link" href={see} target="_blank" rel="noopener">See it<span className="mx-sr"> (the sales report, opens in a new tab)</span></a>}
            {on && <button type="button" className="mx-link" disabled={act.busy} onClick={() => file.current?.click()}>{report ? <>Replace<span className="mx-sr"> the sales report</span></> : 'Add a sales report'}</button>}
            {act && report && <button type="button" className="mx-link" disabled={act.busy} onClick={() => { setWrong(null); setDoing('no report'); }}>Remove<span className="mx-sr"> the sales report</span></button>}
          </span>
        )}
        {on && <input ref={file} type="file" accept="application/pdf,.pdf" hidden aria-label={`The sales report for ${name}, a PDF`} onChange={(e) => void picked(e.target.files?.[0])} />}
      </div>
      {wrong && <p className="lx-bad" role="alert">{wrong}</p>}
      <div className="lx-extra">
        <Play size={18} aria-hidden="true" />
        <span className="lx-extra-what"><b>Video</b><small>{video ? `${SITE_NAME[video.site]}, added ${fmtDate(video.added)}` : 'None yet'}</small></span>
        {doing === 'no video' ? <Sure text={`The video comes off ${first}’s page.`} yes="Remove it" busy={!!act?.busy} onYes={() => remove('video')} onNo={stop} /> : doing !== 'link' && (
          <span className="lx-extra-do">
            {on && <button type="button" className="mx-link" disabled={act.busy} onClick={() => { setWrong(null); setDoing('link'); }}>{video ? <>Replace<span className="mx-sr"> the video</span></> : 'Add a video'}</button>}
            {act && video && <button type="button" className="mx-link" disabled={act.busy} onClick={() => { setWrong(null); setDoing('no video'); }}>Remove<span className="mx-sr"> the video</span></button>}
          </span>
        )}
      </div>
      {doing === 'link' && act && <LinkForm busy={act.busy} onStop={stop} onSave={(link) => void act.onVideo(link).then((ok) => { if (ok) stop(); })} />}
    </section>
  );
}

function LinkForm({ busy, onSave, onStop }: { busy: boolean; onSave: (link: string) => void; onStop: () => void }) {
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const send = (e: FormEvent) => { e.preventDefault(); if (!readsAsVideo(v)) { setBad(true); box.current?.focus(); return; } onSave(v.trim()); };
  return (
    <form className="lx-email is-link" noValidate onSubmit={send}>
      <label className="mx-edit-field"><span>The link to the video</span><input ref={box} type="url" inputMode="url" autoComplete="off" placeholder="https://www.loom.com/share/..." value={v} aria-invalid={bad} onChange={(e) => { setV(e.target.value); setBad(false); }} />
        {bad ? <small className="lx-bad" role="alert">Paste the whole link to one video. It starts like loom.com/share, youtube.com/watch or vimeo.com.</small> : <small>From Loom, YouTube or Vimeo. Anyone with the link must be able to watch it.</small>}</label>
      <p className="lx-ways"><button className="mx-btn" disabled={busy}>{busy ? 'Saving' : 'Add the video'}</button><button type="button" className="mx-link" disabled={busy} onClick={onStop}>Cancel</button></p>
    </form>
  );
}
