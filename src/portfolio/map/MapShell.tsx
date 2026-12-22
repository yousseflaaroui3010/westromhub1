import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { reducedMotion } from '../ui';
import { EstateMap, type HubFacts } from './EstateMap';
import { HEAD_HUES, StationArt, type Station, type StationKey } from './stations';

const SEEN_KEY = (pid: string) => `wg-map-seen:${pid}`;
const loadSeen = (pid: string): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY(pid)) ?? '{}') as Record<string, string>; } catch { return {}; }
};

const EASE = 'cubic-bezier(0.7, 0, 0.2, 1)';
const DURATION = 820;

/**
 * The map and the way its stations open and close: the owner's page and a
 * lead's page are the same place with different stations. `?s=` holds the open
 * one, so the browser's back button walks back to the map.
 */
export function MapShell({ id, stations, facts, children, overlay, held = false, onOpened, onClosed }: {
  /** Whose map this is: what they have already opened is remembered per id. */
  id: string;
  stations: Station[];
  facts: HubFacts;
  /** What a station opens. */
  children: (station: Station) => ReactNode;
  /** Something on top of the open area (a drawer); `held` keeps Escape for it. */
  overlay?: ReactNode;
  held?: boolean;
  onOpened?: (station: Station) => void;
  onClosed?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const want = (params.get('s') as StationKey | null) ?? null;
  const [seen, setSeen] = useState(() => loadSeen(id));
  const [shown, setShown] = useState<StationKey | null>(want && stations.some((s) => s.key === want) ? want : null);
  const [justSeen, setJustSeen] = useState<StationKey | null>(null);
  const hub = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => { setSeen(loadSeen(id)); }, [id]);

  const markSeen = useCallback((s: Station) => {
    setSeen((prev) => {
      const next = { ...prev, [s.key]: s.newsKey || 'seen' };
      try { localStorage.setItem(SEEN_KEY(id), JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, [id]);

  const originOf = (k: StationKey) => {
    const el = hub.current?.querySelector<HTMLElement>(`[data-station="${k}"] .mx-medal`);
    if (!el) return { x: window.innerWidth / 2, y: window.innerHeight / 2, el: null };
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
  };

  // Open / close in step with the URL, so the browser's back button walks back to the map.
  const prev = useRef(shown);
  useLayoutEffect(() => {
    const from = prev.current;
    prev.current = want;
    if (want === from) return;
    if (want && !stations.some((s) => s.key === want)) return;
    if (want && !from) { setShown(want); return; }
    if (!want && from) { closeAnim(from); return; }
    if (want && from) setShown(want);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);

  // After the area mounts: reveal it from its station.
  const opened = useRef<StationKey | null>(null);
  useLayoutEffect(() => {
    if (!shown || opened.current === shown) return;
    opened.current = shown;
    document.documentElement.classList.add('mx-lock');
    area.current?.scrollTo({ top: 0 });
    const st = stations.find((s) => s.key === shown);
    if (st) { markSeen(st); onOpened?.(st); }
    if (reducedMotion() || !area.current || !hub.current) { hub.current?.setAttribute('inert', ''); return; }
    busy.current = true;
    const { x, y, el } = originOf(shown);
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 40;
    area.current.animate(
      [{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${r}px at ${x}px ${y}px)` }],
      { duration: DURATION, easing: EASE },
    );
    hub.current.style.transformOrigin = `${x}px ${y + window.scrollY}px`;
    hub.current.animate(
      [{ transform: 'scale(1)', filter: 'blur(0px)', opacity: 1 }, { transform: 'scale(1.7)', filter: 'blur(10px)', opacity: 0.2 }],
      { duration: DURATION, easing: EASE, fill: 'forwards' },
    );
    flyArt(el, area.current.querySelector<HTMLElement>('.mx-area-art'), DURATION).finally(() => {
      busy.current = false;
      hub.current?.setAttribute('inert', '');
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  function closeAnim(from: StationKey) {
    const done = () => {
      document.documentElement.classList.remove('mx-lock');
      hub.current?.removeAttribute('inert');
      hub.current?.getAnimations().forEach((a) => a.cancel());
      opened.current = null;
      setShown(null);
      onClosed?.();
      setJustSeen(from);
      window.setTimeout(() => setJustSeen((j) => (j === from ? null : j)), 1400);
    };
    if (reducedMotion() || !area.current || !hub.current) { done(); return; }
    busy.current = true;
    hub.current.removeAttribute('inert');
    hub.current.getAnimations().forEach((a) => a.cancel());
    const { x, y, el } = originOf(from);
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 40;
    hub.current.style.transformOrigin = `${x}px ${y + window.scrollY}px`;
    hub.current.animate(
      [{ transform: 'scale(1.7)', filter: 'blur(10px)', opacity: 0.2 }, { transform: 'scale(1)', filter: 'blur(0px)', opacity: 1 }],
      { duration: DURATION, easing: EASE },
    );
    const art = area.current.querySelector<HTMLElement>('.mx-area-art');
    void flyArt(art, el, DURATION);
    area.current.animate(
      [{ clipPath: `circle(${r}px at ${x}px ${y}px)` }, { clipPath: `circle(0px at ${x}px ${y}px)` }],
      { duration: DURATION, easing: EASE, fill: 'forwards' },
    ).finished.then(done, done).finally(() => { busy.current = false; });
  }

  const open = (k: StationKey) => {
    if (busy.current) return;
    const q = new URLSearchParams(params);
    q.set('s', k);
    setParams(q);
  };
  const back = () => {
    if (busy.current) return;
    if (window.history.state?.idx > 0) window.history.back();
    else { const q = new URLSearchParams(params); q.delete('s'); setParams(q, { replace: true }); }
  };

  useEffect(() => () => document.documentElement.classList.remove('mx-lock'), []);
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !held && !document.querySelector('.mx-sheet, .mx-doc')) back(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const st = stations.find((s) => s.key === shown) ?? null;
  return (
    <>
      <main ref={hub} className="mx-hub-wrap">
        <EstateMap stations={stations} seen={seen} onOpen={(k) => open(k)} facts={facts} justSeen={justSeen} />
      </main>
      {st && (
        <div
          ref={area} className="mx-area" style={{ ['--hue' as string]: HEAD_HUES[st.key] ?? st.hue }} role="dialog" aria-modal="true" aria-labelledby="mx-area-name"
          onScroll={(e) => e.currentTarget.classList.toggle('is-scrolled', e.currentTarget.scrollTop > 140)}
        >
          <AreaShell station={st} onBack={back}>{children(st)}</AreaShell>
          {overlay}
        </div>
      )}
    </>
  );
}

/** Flies a copy of a station's illustration from one element to another. */
function flyArt(from: HTMLElement | null | undefined, to: HTMLElement | null | undefined, duration: number): Promise<void> {
  if (!from || !to) return Promise.resolve();
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const face = from.querySelector('.mx-medal-face, .mx-area-art-in') as HTMLElement | null;
  const ghost = document.createElement('div');
  ghost.className = 'mx-ghost';
  ghost.innerHTML = (face ?? from).innerHTML;
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.appendChild(ghost);
  to.style.visibility = 'hidden';
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const s = b.width / a.width;
  const anim = ghost.animate(
    [
      { transform: 'translate(0,0) scale(1) rotate(0deg)' },
      { transform: `translate(${dx * 0.55}px, ${dy * 0.35}px) scale(${1 + (s - 1) * 0.6}) rotate(-6deg)`, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(0deg)` },
    ],
    { duration, easing: EASE },
  );
  return anim.finished.then(() => undefined, () => undefined).finally(() => { ghost.remove(); to.style.visibility = ''; });
}

function AreaShell({ station, onBack, children }: { station: Station; onBack: () => void; children: ReactNode }) {
  return (
    <>
      <div className="mx-area-top">
        <button type="button" className="mx-back" onClick={onBack} aria-label="Back to the map">
          <ArrowLeft size={18} aria-hidden="true" /> <span>Map</span>
        </button>
        <span className="mx-area-top-name" aria-hidden="true">{station.name}</span>
      </div>
      <div className="mx-area-hero">
        <svg className="mx-blueprint" aria-hidden="true">
          <defs>
            <pattern id="mx-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" /></pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#mx-grid)" />
        </svg>
        <div className="mx-area-art"><div className="mx-area-art-in"><StationArt k={station.key} hue={station.hue} /></div></div>
        <div>
          <h2 className="mx-area-name" id="mx-area-name">{station.name}</h2>
          <p className="mx-area-status">{station.status}</p>
        </div>
      </div>
      <div className="mx-area-sheet">{children}</div>
    </>
  );
}
