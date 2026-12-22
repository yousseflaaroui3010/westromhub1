import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Flame, Wallet } from 'lucide-react';
import { StationArt, type Station, type StationKey } from './stations';

interface Pt { x: number; y: number }

/** Station centres in a 0..1000 box: a two-row serpentine on wide screens, a zigzag column on phones. */
export function layout(n: number, narrow: boolean): { pts: Pt[]; road: Pt[]; height: number } {
  if (narrow) {
    const step = 190;
    const height = 40 + n * step;
    const xs = [50, 74, 50, 26];
    const pts = Array.from({ length: n }, (_, i) => ({ x: xs[i % 4] * 10, y: ((80 + i * step) / height) * 1000 }));
    return { pts, road: [{ x: 500, y: -40 }, ...pts, { x: 500, y: 1040 }], height };
  }
  const top = Math.ceil(n / 2);
  const bottom = n - top;
  const xsFor = (k: number) => Array.from({ length: k }, (_, i) => (k === 1 ? 500 : 120 + (760 * i) / (k - 1)));
  const row1 = xsFor(top).map((x, i) => ({ x, y: i % 2 ? 250 : 190 }));
  const row2 = xsFor(Math.max(bottom, 1)).slice(0, bottom).reverse().map((x, i) => ({ x, y: i % 2 ? 730 : 670 }));
  const pts = [...row1, ...row2];
  const road = [{ x: -160, y: 220 }, ...row1, { x: 990, y: 450 }, ...row2, { x: -160, y: 700 }];
  return { pts, road, height: 0 };
}

/** A smooth path through the points (Catmull-Rom as cubic Béziers). */
export function smooth(p: Pt[]): string {
  if (p.length < 2) return '';
  let d = `M${p[0].x},${p[0].y}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c;
    const c1 = { x: b.x + (c.x - a.x) / 6, y: b.y + (c.y - a.y) / 6 };
    const c2 = { x: c.x - (e.x - b.x) / 6, y: c.y - (e.y - b.y) / 6 };
    d += ` C${c1.x.toFixed(1)},${c1.y.toFixed(1)} ${c2.x.toFixed(1)},${c2.y.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`;
  }
  return d;
}

const DECOR_WIDE: (Pt & { k: 'tree' | 'pond' })[] = [
  { x: 30, y: 60, k: 'tree' }, { x: 990, y: 90, k: 'tree' }, { x: 360, y: 450, k: 'tree' }, { x: 640, y: 430, k: 'pond' },
  { x: 820, y: 470, k: 'tree' }, { x: 200, y: 960, k: 'tree' }, { x: 990, y: 900, k: 'tree' }, { x: 520, y: 990, k: 'tree' },
];
const DECOR_NARROW: (Pt & { k: 'tree' | 'pond' })[] = [
  { x: 110, y: 110, k: 'tree' }, { x: 900, y: 330, k: 'tree' }, { x: 100, y: 560, k: 'pond' }, { x: 910, y: 760, k: 'tree' },
];

function useNarrow() {
  const q = '(max-width: 760px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

export interface HubFacts {
  hello: string;
  headline: [string, string];
  sub?: string;
  streak: number;
  nextPayout: string | null;
  /** After the count of unopened stations ("3 to catch up on"), and when none are left. */
  left?: string;
  done?: string;
  /** False when nothing is news, only unopened: no red counts. */
  counts?: boolean;
  /** Above the headline: a choice of homes, a picture. */
  above?: ReactNode;
  picture?: ReactNode;
}

export function EstateMap({ stations, seen, onOpen, facts, justSeen }: {
  stations: Station[];
  seen: Record<string, string>;
  onOpen: (k: StationKey, el: HTMLElement) => void;
  facts: HubFacts;
  justSeen: StationKey | null;
}) {
  const narrow = useNarrow();
  const { pts, road, height } = useMemo(() => layout(stations.length, narrow), [stations.length, narrow]);
  const path = useMemo(() => smooth(road), [road]);
  const unread = stations.filter((s) => s.news > 0 && seen[s.key] !== s.newsKey);
  const first = unread.find((s) => s.nudge) ?? unread[0];
  const caught = stations.length - unread.length;
  // Keep scenery clear of every station and its label (which hangs below the medal).
  const decor = (narrow ? DECOR_NARROW : DECOR_WIDE).filter((d) => pts.every((p) => Math.abs(p.x - d.x) > 130 || d.y < p.y - 130 || d.y > p.y + 290));

  return (
    <div className="mx-hub">
      <header className={`mx-hub-head${facts.picture ? ' has-picture' : ''}`}>
        {facts.above}
        <p className="mx-hello">{facts.hello}</p>
        {facts.picture}
        <h1 className="mx-headline">{facts.headline[0]} <em>{facts.headline[1]}</em></h1>
        {facts.sub && <p className="mx-sub">{facts.sub}</p>}
        <ul className="mx-chips" aria-label="At a glance">
          {facts.streak > 0 && <li><Flame size={15} aria-hidden="true" /> {facts.streak} {facts.streak === 1 ? 'month' : 'months'} with no late rent</li>}
          {facts.nextPayout && <li><Wallet size={15} aria-hidden="true" /> Next payout {facts.nextPayout}</li>}
          <li className={`mx-caught${caught === stations.length ? ' is-done' : ''}`} aria-label={`Caught up on ${caught} of ${stations.length}`}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" pathLength={1} style={{ strokeDasharray: `${caught / stations.length} 1` }} /></svg>
            {caught === stations.length ? facts.done ?? 'All caught up' : `${stations.length - caught} ${facts.left ?? 'to catch up on'}`}
          </li>
        </ul>
      </header>

      <div className={`mx-map${narrow ? ' is-narrow' : ''}`} style={narrow ? { height } : undefined}>
        <svg className="mx-road" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <path d={path} className="mx-road-edge" vectorEffect="non-scaling-stroke" pathLength={1} />
          <path d={path} className="mx-road-bed" vectorEffect="non-scaling-stroke" pathLength={1} />
          <path d={path} className="mx-road-line" vectorEffect="non-scaling-stroke" pathLength={1} />
        </svg>
        {decor.map((d, i) => (
          <span key={i} className={`mx-decor is-${d.k}`} style={{ left: `${d.x / 10}%`, top: `${d.y / 10}%`, ['--i' as string]: i }} aria-hidden="true">
            {d.k === 'tree' && <><i /><i /><i /></>}
          </span>
        ))}
        <ol className="mx-stations">
          {stations.map((s, i) => {
            const isNew = s.news > 0 && seen[s.key] !== s.newsKey;
            const wasSeen = !!seen[s.key] && !isNew;
            return (
              <li key={s.key} className="mx-station-slot" style={{ left: `${pts[i].x / 10}%`, top: `${pts[i].y / 10}%`, ['--i' as string]: i, ['--hue' as string]: s.hue }}>
                {first?.key === s.key && <span className="mx-bubble" aria-hidden="true">Start here</span>}
                <button
                  type="button"
                  className={`mx-station${isNew ? ' is-new' : ''}${wasSeen ? ' is-seen' : ''}${justSeen === s.key ? ' is-just-seen' : ''}`}
                  data-station={s.key}
                  onClick={(e) => onOpen(s.key, e.currentTarget)}
                >
                  <span className="mx-medal">
                    {s.progress !== undefined && (
                      <svg className="mx-ring" viewBox="0 0 100 100" aria-hidden="true">
                        <circle cx="50" cy="50" r="47" pathLength={1} />
                        <circle cx="50" cy="50" r="47" pathLength={1} style={{ strokeDasharray: `${s.progress} 1` }} />
                      </svg>
                    )}
                    <span className="mx-medal-face"><StationArt k={s.key} hue={s.hue} /></span>
                    {isNew && facts.counts !== false && <b className="mx-badge" aria-hidden="true">{s.news > 9 ? '9+' : s.news}</b>}
                    {wasSeen && <b className="mx-check"><Check size={12} strokeWidth={3} aria-hidden="true" /></b>}
                  </span>
                  <span className="mx-station-name">{s.name}</span>
                  <span className="mx-station-status">{s.status}</span>
                  {isNew && <span className="mx-sr">{facts.counts === false ? 'not opened yet' : `${s.news} new`}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
