import { useState } from 'react';
import { money } from './ui';
import { labelSpot, type Nearby } from './near';
import './near.css';

const beds = (n: number | string) => `${n} ${Number(n) === 1 ? 'bedroom' : 'bedrooms'}`;
const W = 640, H = 270, PAD = { l: 78, r: 20, t: 22, b: 38 };
const sqft = (n: number | null) => (n ? `${n.toLocaleString()} sq ft` : 'Not known');

/**
 * Homes we look after nearby, by size (or by days, which only the lead's demo knows) and rent. Never which homes.
 * `mine`: the home it is for; no rent, no mark. `also`: other rents the picture must have room for.
 */
export function NearRents({ near, mine: me0, also = [], title: given }: { near: Nearby[]; mine: { sqft: number | null; days?: number; rentCents: number | null }; also?: number[]; title?: string }) {
  const [over, setOver] = useState<number | null>(null);
  const byDays = near.every((n) => n.days !== undefined);
  const across = (n: Nearby) => (byDays ? n.days! : n.sqft);
  // A home whose size we do not know is in the list, not at a made-up place in the picture.
  const dots = near.filter((n) => across(n));
  const mine = byDays ? me0.days ?? null : me0.sqft;
  const myRent = me0.rentCents;
  const rows = [...near].sort((a, b) => a.rentCents - b.rentCents);
  const title = given ?? (byDays ? `${near.length} homes we look after near you, and how fast they rented` : `What ${near.length} homes we look after near you rent for`);

  const rents = [...near.map((n) => n.rentCents), ...also, ...(myRent ? [myRent] : [])];
  const least = Math.min(...rents), most = Math.max(...rents);
  const step = [10_000, 20_000, 50_000, 100_000, 200_000].find((s) => (most - least) / s <= 5) ?? 500_000;
  const lo = Math.floor(least / step) * step, hi = Math.max(lo + step, Math.ceil(most / step) * step);
  const sizes = [...dots.map((n) => across(n)!), ...(mine ? [mine] : [])];
  const span = byDays ? [0, 50] : [Math.min(...sizes) - 50, Math.max(...sizes) + 50];
  const every = byDays ? 10 : [100, 200, 500, 1000, 2000].find((s) => Math.ceil(span[1] / s) - Math.floor(span[0] / s) <= 3) ?? 5000;
  const x0 = Math.floor(span[0] / every) * every, x1 = Math.ceil(span[1] / every) * every;
  const x = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const marks = Array.from({ length: Math.round((x1 - x0) / every) + 1 }, (_, i) => x0 + i * every);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const o = over === null ? null : dots[over];
  // With no size for their home it is a line; its name goes where no other home is.
  const me = { x: mine ? x(mine) : (PAD.l + W - PAD.r) / 2, y: y(myRent ?? lo) }, reach = (W - PAD.r - PAD.l) / 2;
  const spot = labelSpot(me, dots.map((n) => ({ x: x(across(n)!), y: y(n.rentCents) })), { l: PAD.l, r: W - PAD.r, t: 0, b: H - PAD.b },
    mine ? undefined : [-14, 26].flatMap((dy) => [{ dx: -reach, dy, anchor: 'start' }, { dx: reach, dy, anchor: 'end' }, { dx: 0, dy, anchor: 'middle' }] as const));
  const drawn = dots.length >= 3;
  return (
    <figure className="lx-chart">
      <figcaption><b>{title}</b></figcaption>
      {drawn && (
        <div className="lx-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. From ${money(least)} to ${money(most)} a month.${myRent ? ` Yours: ${money(myRent)}.` : ''} The list below has each one.`}>
            {ticks.map((r) => <g key={r}><path d={`M${PAD.l} ${y(r)}H${W - PAD.r}`} className="lx-grid" /><text x={PAD.l - 10} y={y(r) + 4} textAnchor="end">{money(r)}</text></g>)}
            {marks.map((d, i) => <text key={d} x={x(d)} y={H - 14} textAnchor={i === marks.length - 1 ? 'end' : 'middle'}>{byDays ? (d === 0 ? 'Day 0' : d) : i === marks.length - 1 ? sqft(d) : d.toLocaleString()}</text>)}
            {!mine && myRent && <path d={`M${PAD.l} ${y(myRent)}H${W - PAD.r}`} className="lx-youline" />}
            {dots.map((n, i) => (
              <g key={i} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)}>
                <circle cx={x(across(n)!)} cy={y(n.rentCents)} r={18} fill="transparent" />
                <circle cx={x(across(n)!)} cy={y(n.rentCents)} r={over === i ? 8 : 6} className="lx-dot" />
              </g>
            ))}
            {myRent && <g className="lx-you" style={{ transform: `translate(${me.x}px, ${me.y}px)` }}>
              {mine && <circle r={11} />}
              <text x={spot.dx} y={spot.dy} textAnchor={spot.anchor}>Your home</text>
            </g>}
          </svg>
          {o && <span className="lx-tip" style={{ left: `${Math.min(74, Math.max(26, (x(across(o)!) / W) * 100))}%`, top: `${(y(o.rentCents) / H) * 100}%` }}><b>{money(o.rentCents)}</b> {[o.sqft && sqft(o.sqft), o.beds && beds(o.beds), byDays && `${o.days} days`].filter(Boolean).join(', ')}</span>}
        </div>
      )}
      <details open={!drawn || undefined}><summary>See the list</summary>
        <table className="lx-table"><thead><tr><th scope="col">{byDays ? 'Size' : 'Size, about'}</th><th scope="col">Bedrooms</th>{byDays && <th scope="col">Days</th>}<th scope="col">Rent</th></tr></thead>
          <tbody>{rows.map((n, i) => <tr key={i}><td>{sqft(n.sqft)}</td><td>{n.beds ?? 'Not known'}</td>{byDays && <td>{n.days}</td>}<td>{money(n.rentCents)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
