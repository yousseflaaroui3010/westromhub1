import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { Membership, Permission, Role } from '../access';
type Perms = ReadonlySet<Permission>;
import type { Home, Portfolio } from '../data';
import { Access, HomeDrawer } from '../sections';
import { DEMO_STORY, StoryChapter } from '../story';
import { TODAY, fmtDate, reducedMotion } from '../ui';
import { bookFor } from './book';
import { EstateMap, type HubFacts } from './EstateMap';
import { HomesArea, NewsArea, AheadArea, PapersArea, RepairsArea } from './areas';
import { MoneyArea } from './MoneyArea';
import { StationArt, buildStations, type Station, type StationKey } from './stations';

const SEEN_KEY = (pid: string) => `wg-map-seen:${pid}`;
const loadSeen = (pid: string): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY(pid)) ?? '{}') as Record<string, string>; } catch { return {}; }
};

const EASE = 'cubic-bezier(0.7, 0, 0.2, 1)';
const DURATION = 820;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Months since the last late or missed rent on any rented home (the demo keeps six months). */
function onTimeStreak(p: Portfolio): number {
  const rows = p.homes.flatMap((h) => h.units).filter((u) => u.lease && u.payments.length);
  if (!rows.length) return 0;
  let streak = 0;
  for (let i = 1; i <= 6; i++) {
    if (rows.some((u) => u.payments.at(-i) === 'late')) break;
    streak++;
  }
  return streak;
}

function hubFacts(p: Portfolio, firstName: string): HubFacts {
  const units = p.homes.flatMap((h) => h.units);
  const earning = units.filter((u) => u.status === 'occupied' || u.status === 'renewal').length;
  const empty = p.homes.filter((h) => h.units.some((u) => u.status === 'vacant' || u.status === 'make-ready'));
  const headline: [string, string] = earning === units.length
    ? [units.length === 1 ? 'Your home is' : `All ${units.length} homes are`, 'earning.']
    : [`${earning} of ${units.length} ${units.length === 1 ? 'home' : 'homes'}`, 'earning.'];
  const sub = empty.length === 1 ? `${empty[0].address} is between tenants.` : empty.length > 1 ? `${empty.length} homes are between tenants.` : undefined;
  const next = new Date(TODAY);
  next.setMonth(next.getMonth() + (TODAY.getDate() >= 15 ? 1 : 0), 15);
  return { hello: `${greeting()}, ${firstName}`, headline, sub, streak: onTimeStreak(p), nextPayout: fmtDate(next.toISOString().slice(0, 10), { month: 'short', day: 'numeric' }) };
}

export function Experience({ portfolio, perms, role, firstName, members }: {
  portfolio: Portfolio; perms: Perms; role: Role; firstName: string; members: Membership[];
}) {
  const [params, setParams] = useSearchParams();
  const want = (params.get('s') as StationKey | null) ?? null;
  const book = useMemo(() => bookFor(portfolio), [portfolio]);
  const people = members.filter((m) => m.portfolioId === portfolio.id).length;
  const stations = useMemo(() => buildStations(portfolio, perms, book, people), [portfolio, perms, book, people]);
  const facts = useMemo(() => hubFacts(portfolio, firstName), [portfolio, firstName]);
  const [seen, setSeen] = useState(() => loadSeen(portfolio.id));
  const [shown, setShown] = useState<StationKey | null>(want && stations.some((s) => s.key === want) ? want : null);
  const [justSeen, setJustSeen] = useState<StationKey | null>(null);
  const [home, setHome] = useState<Home | null>(null);
  const hub = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => { setSeen(loadSeen(portfolio.id)); }, [portfolio.id]);

  const markSeen = useCallback((s: Station) => {
    setSeen((prev) => {
      const next = { ...prev, [s.key]: s.newsKey || 'seen' };
      try { localStorage.setItem(SEEN_KEY(portfolio.id), JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, [portfolio.id]);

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
    if (st) markSeen(st);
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
      setHome(null);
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
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !home && !document.querySelector('.mx-sheet, .mx-doc')) back(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const st = stations.find((s) => s.key === shown) ?? null;

  return (
    <>
      <div ref={hub} className="mx-hub-wrap">
        <EstateMap stations={stations} seen={seen} onOpen={(k) => open(k)} facts={facts} justSeen={justSeen} />
      </div>
      {st && (
        <div
          ref={area} className="mx-area" style={{ ['--hue' as string]: st.hue }} role="dialog" aria-modal="true" aria-labelledby="mx-area-name"
          onScroll={(e) => e.currentTarget.classList.toggle('is-scrolled', e.currentTarget.scrollTop > 140)}
        >
          <AreaShell station={st} onBack={back}>
            {st.key === 'money' && <MoneyArea portfolio={portfolio} book={book} />}
            {st.key === 'homes' && <HomesArea portfolio={portfolio} perms={perms} onOpen={setHome} />}
            {st.key === 'story' && <div className="mx-embed is-navy"><StoryChapter story={DEMO_STORY} /></div>}
            {st.key === 'repairs' && <RepairsArea portfolio={portfolio} />}
            {st.key === 'news' && <NewsArea portfolio={portfolio} />}
            {st.key === 'ahead' && <AheadArea portfolio={portfolio} />}
            {st.key === 'papers' && <PapersArea portfolio={portfolio} />}
            {st.key === 'access' && <div className="mx-embed"><Access portfolio={portfolio} members={members} perms={perms} role={role} /></div>}
          </AreaShell>
          {home && <HomeDrawer home={home} portfolio={portfolio} perms={perms} onClose={() => setHome(null)} />}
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
      <header className="mx-area-hero">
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
      </header>
      <div className="mx-area-sheet">{children}</div>
    </>
  );
}
