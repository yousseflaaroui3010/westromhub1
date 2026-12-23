import { useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, CalendarClock, FileText, Search, X } from 'lucide-react';
import type { Permission } from '../access';
type Perms = ReadonlySet<Permission>;
import type { Home, Portfolio } from '../data';
import { HomePicture, homeLine } from '../sections';
import { FLOORS, StoryChapter, type FloorKey } from '../story';
import { clock, daysFrom, fmtDate, fmtMonth, money } from '../ui';
import { HomeFacts } from './HomeFacts';
import { ProgressDesk } from './ProgressDesk';
import { VacantDesk } from './VacantDesk';
import { RepairPhotos, type ChoosePhotos } from './RepairPhotos';
import { floorName, floorOf, storyFor } from './homeStory';

/* ---------------- The filter bar every area shares ---------------- */

export interface Chip { key: string; label: string; count: number }

export function FilterBar({ chips, chip, onChip, homes, home, onHome, query, onQuery, placeholder }: {
  chips: Chip[]; chip: string; onChip: (k: string) => void;
  homes?: string[]; home?: string; onHome?: (h: string) => void;
  query: string; onQuery: (q: string) => void; placeholder: string;
}) {
  return (
    <div className="mx-filters">
      <div className="mx-chipset" role="radiogroup" aria-label="Show">
        {chips.filter((c) => c.key === 'all' || c.count > 0).map((c) => (
          <button key={c.key} type="button" role="radio" aria-checked={chip === c.key} className={chip === c.key ? 'is-on' : ''} onClick={() => onChip(c.key)}>
            {c.label}<small>{c.count}</small>
          </button>
        ))}
      </div>
      <div className="mx-filters-right">
        {homes && homes.length > 1 && onHome && (
          <label className="mx-select">
            <span className="mx-sr">Home</span>
            <select value={home} onChange={(e) => onHome(e.target.value)}>
              <option value="">All homes</option>
              {homes.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </label>
        )}
        <label className="mx-search">
          <Search size={16} aria-hidden="true" />
          <span className="mx-sr">Search</span>
          <input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder={placeholder} />
          {query && <button type="button" onClick={() => onQuery('')} aria-label="Clear search"><X size={14} aria-hidden="true" /></button>}
        </label>
      </div>
    </div>
  );
}

export const matches = (q: string, ...fields: (string | number | null | undefined)[]) => {
  const t = q.trim().toLowerCase().replace(/[$,]/g, '');
  if (!t) return true;
  return fields.some((f) => f != null && String(f).toLowerCase().replace(/[$,]/g, '').includes(t));
};

export function Empty({ children, onReset }: { children: ReactNode; onReset?: () => void }) {
  return (
    <div className="mx-empty">
      <p>{children}</p>
      {onReset && <button type="button" className="mx-link" onClick={onReset}>Clear filters</button>}
    </div>
  );
}

/* ---------------- A list grouped by month ---------------- */

export interface Item { id: string; date: string; title: string; body?: string; kind: string; home?: string | null; right?: ReactNode; tone?: 'open' | 'done' | 'new'; href?: string; /** Under the row, outside its link. */ below?: ReactNode }

/** `upcoming`: today's date, to count down to each item. */
export function MonthList({ items, upcoming }: { items: Item[]; upcoming?: Date }) {
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) { const k = it.date.slice(0, 7); m.set(k, [...(m.get(k) ?? []), it]); }
    return [...m.entries()];
  }, [items]);
  return (
    <div className="mx-groups">
      {groups.map(([month, rows], gi) => (
        <section key={month} className="mx-group" style={{ ['--i' as string]: gi }}>
          <h3 className="mx-group-head">{fmtMonth(month, true)}</h3>
          <ul className="mx-rows">
            {rows.map((it) => {
              const inner = (
                <>
                  <span className="mx-row-date">{fmtDate(it.date, { month: 'short', day: 'numeric' })}{upcoming && <small>{countdown(it.date, upcoming)}</small>}</span>
                  <span className="mx-row-main">
                    <b>{it.tone === 'new' && <><i className="mx-dot" /><span className="mx-sr">New: </span></>}{it.title}</b>
                    {it.body && <span>{it.body}</span>}
                    {it.home && <small>{it.home}</small>}
                  </span>
                  {it.right && <span className={`mx-row-right${it.tone ? ` is-${it.tone}` : ''}`}>{it.right}</span>}
                </>
              );
              return <li key={it.id}>{it.href ? <a className="mx-row" href={it.href} {...(it.href.startsWith('/api/') ? { target: '_blank', rel: 'noopener' } : {})}>{inner}</a> : <div className="mx-row">{inner}</div>}{it.below}</li>;
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

const countdown = (iso: string, today: Date) => {
  const d = daysFrom(iso, today);
  return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d < 0 ? `${-d} days ago` : d < 60 ? `In ${d} days` : `In ${Math.round(d / 30)} months`;
};

function useFilters() {
  const [chip, setChip] = useState('all');
  const [home, setHome] = useState('');
  const [query, setQuery] = useState('');
  return { chip, setChip, home, setHome, query, setQuery, reset: () => { setChip('all'); setHome(''); setQuery(''); } };
}

const count = <T,>(rows: T[], pred: (r: T) => boolean) => rows.filter(pred).length;

/* ---------------- Homes ---------------- */

const HOME_STATE = (h: Home) => h.units.some((u) => u.status === 'vacant' || u.status === 'make-ready') ? 'empty' : h.units.some((u) => u.status === 'renewal') ? 'renewal' : 'rented';

/** A tiny house of floors: the current one lit, the ones lived through softly on. */
export function MiniFloors({ current }: { current: FloorKey }) {
  const at = FLOORS.findIndex((f) => f.key === current);
  return (
    <span className="mx-mini" aria-hidden="true">
      <i className="mx-mini-roof" />
      {[...FLOORS].reverse().map((f) => {
        const i = FLOORS.findIndex((x) => x.key === f.key);
        return <i key={f.key} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} />;
      })}
    </span>
  );
}

export function HomesArea({ portfolio, perms, onOpen, choose: desk }: { portfolio: Portfolio; perms: Perms; onOpen: (h: Home) => void; choose?: ChoosePhotos }) {
  const f = useFilters();
  const [chosenId, setChosen] = useState<string | null>(null);
  // By number: after a change the home is the fresh one.
  const chosen = portfolio.homes.find((h) => h.id === chosenId) ?? null;
  const today = clock(portfolio);
  const homes = portfolio.homes;
  const shown = homes.filter((h) => (f.chip === 'all' || HOME_STATE(h) === f.chip) && matches(f.query, h.address, h.city, h.zip, h.county));

  const choose = (h: Home) => { setChosen(h.id); document.querySelector('.mx-area')?.scrollTo({ top: 180, behavior: 'smooth' }); };
  if (chosen) {
    const story = storyFor(chosen, today, !!portfolio.real, { melds: portfolio.care?.meldsSetUp ? portfolio.care.melds : undefined });
    return (
      <div className="mx-home-view">
        <div className="mx-home-view-head">
          <button type="button" className="mx-link mx-crumb" onClick={() => setChosen(null)}><ArrowLeft size={15} aria-hidden="true" /> All homes</button>
          <h3 className="mx-home-view-addr">{chosen.address}</h3>
          <p className="mx-home-view-sub">{[chosen.city, floorName(story.current)].filter(Boolean).join(' · ')}</p>
          <button type="button" className="mx-btn is-quiet" onClick={() => onOpen(chosen)}>Home details <ArrowUpRight size={15} aria-hidden="true" /></button>
        </div>
        <HomeFacts key={`f-${chosen.id}`} home={chosen} portfolio={portfolio} perms={perms} />
        {desk && chosen.desk && <VacantDesk key={`d-${chosen.id}`} home={chosen} choose={desk} />}
        {desk && chosen.tools && <ProgressDesk key={`p-${chosen.id}`} home={chosen} choose={desk} />}
        <div className="mx-embed is-navy"><StoryChapter key={chosen.id} story={story} today={today} /></div>
      </div>
    );
  }

  return (
    <>
      <FilterBar
        chips={[
          { key: 'all', label: 'All', count: homes.length },
          { key: 'rented', label: 'Rented', count: count(homes, (h) => HOME_STATE(h) === 'rented') },
          { key: 'renewal', label: 'Lease ending', count: count(homes, (h) => HOME_STATE(h) === 'renewal') },
          { key: 'empty', label: 'Between tenants', count: count(homes, (h) => HOME_STATE(h) === 'empty') },
        ]}
        chip={f.chip} onChip={f.setChip} query={f.query} onQuery={f.setQuery} placeholder="Address, city or ZIP"
      />
      {shown.length ? (
        <ul className="mx-homes">
          {shown.map((h, i) => {
            const floor = floorOf(h, today);
            return (
              <li key={h.id} style={{ ['--i' as string]: i }}>
                <button type="button" className="mx-home" onClick={() => choose(h)}>
                  <span className={`mx-home-state is-${HOME_STATE(h)}`}>{HOME_STATE(h) === 'empty' ? 'Between tenants' : HOME_STATE(h) === 'renewal' ? 'Lease ending' : 'Rented'}</span>
                  <HomePicture home={h} perms={perms} className="mx-home-pic" />
                  <span className="mx-home-addr">{h.address}</span>
                  <span className="mx-home-line">{homeLine(h, perms)}</span>
                  <span className="mx-home-foot">
                    <MiniFloors current={floor} />
                    <span className="mx-home-floor"><small>Now</small>{floorName(floor)}</span>
                    <span className="mx-home-open">Its story <ArrowUpRight size={14} aria-hidden="true" /></span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <Empty onReset={f.reset}>No home matches.</Empty>}
    </>
  );
}

/* ---------------- Repairs ---------------- */

export function RepairsArea({ portfolio, choose }: { portfolio: Portfolio; choose?: ChoosePhotos }) {
  const f = useFilters();
  const rows: Item[] = useMemo(() => {
    const out: Item[] = [];
    for (const m of portfolio.care?.melds ?? []) out.push({
      id: `m-${m.id ?? m.ref}`, below: m.photos?.length || (choose && m.id) ? <RepairPhotos meld={m} choose={choose} /> : undefined, date: m.opened ?? m.closed ?? '', title: m.title, home: m.home, kind: m.open ? 'open' : 'done', tone: m.open ? 'open' : 'done',
      body: [m.vendor, m.ref && `Request ${m.ref}`].filter(Boolean).join(' · ') || undefined,
      right: m.open ? (m.visit ? <>Visit {fmtDate(m.visit, { month: 'short', day: 'numeric' })}</> : 'In progress') : m.days == null ? 'Done' : m.days === 0 ? 'Fixed same day' : `Fixed in ${m.days} ${m.days === 1 ? 'day' : 'days'}`,
    });
    for (const h of portfolio.homes) for (const w of h.workOrders) {
      const near = out.find((o) => o.home === h.address && Math.abs(Date.parse(o.date) - Date.parse(w.date)) <= 3 * 86_400_000);
      if (near) { if (w.costCents) near.right = <>{near.right} · {money(w.costCents)}</>; continue; }
      out.push({
        id: `w-${h.id}-${w.date}`, date: w.date, title: w.title, home: h.address, kind: w.state === 'done' ? 'done' : 'open', tone: w.state === 'done' ? 'done' : 'open',
        right: w.state === 'done' ? (w.costCents ? money(w.costCents) : 'Done') : w.state === 'scheduled' ? 'Scheduled' : 'In progress',
      });
    }
    // The bills Rentvine paid from the owner's account. Not matched to a request: nothing records which is whose.
    portfolio.care?.repairs.forEach((r, i) => {
      // The demo's work orders already carry their cost.
      if (!portfolio.real && !portfolio.homes.some((h) => h.address === r.home && !h.workOrders.some((w) => w.costCents === r.amountCents))) return;
      out.push({ id: `b-${i}`, date: r.date, title: r.refund ? `Refund: ${r.description ?? 'bill'}` : r.description ?? 'Bill', home: r.home, kind: 'bill', href: r.href, right: <>{r.refund && '+'}{money(r.amountCents, { cents: r.amountCents % 100 !== 0 })}{r.href && <> <FileText size={15} aria-hidden="true" /></>}</>, body: r.refund ? 'Given back to you' : r.href ? 'Bill paid. Open to see it' : 'Bill paid' });
    });
    return out.filter((r) => r.date).sort((a, b) => b.date.localeCompare(a.date));
  }, [portfolio, choose]);
  const homes = [...new Set(rows.map((r) => r.home).filter(Boolean) as string[])];
  const shown = rows.filter((r) => (f.chip === 'all' || r.kind === f.chip) && (!f.home || r.home === f.home) && matches(f.query, r.title, r.home, r.body));
  return (
    <>
      <FilterBar
        chips={[{ key: 'all', label: 'All', count: rows.length }, { key: 'open', label: 'In progress', count: count(rows, (r) => r.kind === 'open') }, { key: 'done', label: 'Done', count: count(rows, (r) => r.kind === 'done') }, { key: 'bill', label: 'Bills paid', count: count(rows, (r) => r.kind === 'bill') }]}
        chip={f.chip} onChip={f.setChip} homes={homes} home={f.home} onHome={f.setHome} query={f.query} onQuery={f.setQuery} placeholder="Repair, vendor or home"
      />
      {shown.length ? <MonthList items={shown} /> : <Empty onReset={f.reset}>No repair matches.</Empty>}
    </>
  );
}

/* ---------------- Updates ---------------- */

const NEWS_KIND: Record<string, string> = { update: 'Weekly', payment: 'Money', repair: 'Repairs', showing: 'Showings', renewal: 'Renewals', document: 'Papers' };

export function NewsArea({ portfolio }: { portfolio: Portfolio }) {
  const f = useFilters();
  const rows: Item[] = portfolio.feed.map((it, i) => ({ id: `f-${i}`, date: it.date, title: it.title, body: it.body, kind: it.kind, tone: it.isNew ? 'new' : undefined }));
  const kinds = [...new Set(rows.map((r) => r.kind))];
  const shown = rows.filter((r) => (f.chip === 'all' || r.kind === f.chip) && matches(f.query, r.title, r.body));
  return (
    <>
      <FilterBar
        chips={[{ key: 'all', label: 'All', count: rows.length }, ...kinds.map((k) => ({ key: k, label: NEWS_KIND[k] ?? k, count: count(rows, (r) => r.kind === k) }))]}
        chip={f.chip} onChip={f.setChip} query={f.query} onQuery={f.setQuery} placeholder="Search updates"
      />
      {shown.length ? <MonthList items={shown} /> : <Empty onReset={f.reset}>No update matches.</Empty>}
    </>
  );
}

/* ---------------- Coming up ---------------- */

const DATE_KIND: Record<string, string> = { lease: 'Leases', inspection: 'Inspections', insurance: 'Insurance', tax: 'Taxes' };

export function AheadArea({ portfolio }: { portfolio: Portfolio }) {
  const f = useFilters();
  const rows: Item[] = [...portfolio.keyDates].sort((a, b) => a.date.localeCompare(b.date)).map((k, i) => ({
    id: `k-${i}`, date: k.date, title: k.title, body: k.detail, kind: k.kind, href: k.href,
    right: k.href ? <>Get ready <ArrowUpRight size={14} aria-hidden="true" /></> : <CalendarClock size={16} aria-hidden="true" />,
  }));
  const kinds = [...new Set(rows.map((r) => r.kind))];
  const shown = rows.filter((r) => (f.chip === 'all' || r.kind === f.chip) && matches(f.query, r.title, r.body));
  return (
    <>
      <FilterBar
        chips={[{ key: 'all', label: 'All', count: rows.length }, ...kinds.map((k) => ({ key: k, label: DATE_KIND[k] ?? k, count: count(rows, (r) => r.kind === k) }))]}
        chip={f.chip} onChip={f.setChip} query={f.query} onQuery={f.setQuery} placeholder="Search dates"
      />
      {shown.length ? <MonthList items={shown} upcoming={clock(portfolio)} /> : <Empty onReset={f.reset}>Nothing matches.</Empty>}
    </>
  );
}

/* ---------------- Papers ---------------- */

const DOC_KIND: Record<string, string> = { turnover: 'Move-outs and turnovers', agreement: 'Agreements', addendum: 'Addenda', lease: 'Leases', inspection: 'Inspections', tax: 'Tax forms', statement: 'Statements', sample: 'Samples' };

export function PapersArea({ portfolio }: { portfolio: Portfolio }) {
  const f = useFilters();
  const rows: Item[] = [
    ...portfolio.documents.map((d, i) => ({
      id: `d-${i}`, date: d.date, title: d.name, home: d.home ?? 'All homes', kind: d.kind as string, href: d.href,
      right: <><FileText size={15} aria-hidden="true" /> {d.href ? 'Open' : 'On file'}</>,
    })),
    // A turnover's files (real homes): the move-out walk, the deposit letter, photos, invoices.
    ...portfolio.homes.flatMap((h) => (h.files ?? []).filter((f) => f.date).map((f, i) => ({
      id: `t-${h.id}-${i}`, date: f.date!, title: f.label, home: h.address, kind: 'turnover', href: f.href,
      right: <><FileText size={15} aria-hidden="true" /> Open</>,
    }))),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const kinds = [...new Set(rows.map((r) => r.kind))];
  const homes = [...new Set(rows.map((r) => r.home).filter((h) => h && h !== 'All homes') as string[])];
  const shown = rows.filter((r) => (f.chip === 'all' || r.kind === f.chip) && (!f.home || r.home === f.home) && matches(f.query, r.title, r.home));
  return (
    <>
      <FilterBar
        chips={[{ key: 'all', label: 'All', count: rows.length }, ...kinds.map((k) => ({ key: k, label: DOC_KIND[k] ?? k, count: count(rows, (r) => r.kind === k) }))]}
        chip={f.chip} onChip={f.setChip} homes={homes} home={f.home} onHome={f.setHome} query={f.query} onQuery={f.setQuery} placeholder="Search papers"
      />
      {shown.length ? <MonthList items={shown} /> : <Empty onReset={f.reset}>No paper matches.</Empty>}
    </>
  );
}
