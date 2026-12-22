import type { Permission } from '../access';
type Perms = ReadonlySet<Permission>;
import type { Portfolio } from '../data';
import { DEMO_STORY } from '../story';
import { floorName, floorOf, storyFor } from './homeStory';
import { clock, daysFrom, fmtDate, money } from '../ui';
import { payoutChange, totals, type BookMonth } from './book';
import { inProtestSeason, protestDay } from '../../lib/resources';

export type StationKey = 'homes' | 'story' | 'money' | 'repairs' | 'news' | 'ahead' | 'papers' | 'resources' | 'access'
  | 'team'
  // A lead's map (lead/LeadExperience.tsx).
  | 'rent' | 'keep' | 'ask' | 'start';

export interface Station {
  key: StationKey;
  name: string;
  /** Three words at most: what is true right now. */
  status: string;
  /** What changed since the owner last opened this station (drives the badge). */
  news: number;
  /** Fingerprint of the latest news; a visit stores it, so the badge clears until something new comes. */
  newsKey: string;
  /** 0..1 when the station tracks something in progress (the ring). */
  progress?: number;
  hue: string;
  /** One short sentence shown when the owner should look here first. */
  nudge?: string;
}

export const HUES: Record<StationKey, string> = {
  homes: '#3f6187', story: '#c38b2c', money: '#2f7a55', repairs: '#b4532f',
  news: '#a8170f', ahead: '#6a4c7a', papers: '#1d3557', resources: '#5f7431', access: '#2f6f6a',
  rent: '#b4532f', keep: '#2f7a55', team: '#8a3f5c', ask: '#2f6f6a', start: '#c38b2c',
};

/** Behind white words an amber station turns bronze: white on amber cannot be read. */
export const HEAD_HUES: Partial<Record<StationKey, string>> = { story: '#8a5f14', start: '#8a5f14' };

export function buildStations(p: Portfolio, perms: Perms, book: BookMonth[], members: number | null): Station[] {
  const units = p.homes.flatMap((h) => h.units);
  const rented = units.filter((u) => u.status === 'occupied' || u.status === 'renewal').length;
  const today = clock(p);
  const turning = p.homes.find((h) => ['moveout', 'ready', 'market', 'movein'].includes(floorOf(h, today)));
  const last = book.at(-1);
  const paid = last ? totals(last.lines).paidCents : 0;
  const lower = payoutChange(book, book.length - 1, today.toISOString().slice(0, 10));
  const openFixes = (p.care?.melds.filter((m) => m.open).length ?? 0) + p.homes.flatMap((h) => h.workOrders).filter((w) => w.state !== 'done').length;
  const fresh = p.feed.filter((f) => f.isNew);
  const papers = p.homes.reduce((n, h) => n + (h.files?.filter((f) => f.date).length ?? 0), 0);
  const next = [...p.keyDates].filter((k) => daysFrom(k.date, today) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
  const demoTurn = !p.real && turning?.address === DEMO_STORY.address;
  const turnStory = turning ? storyFor(turning, today, !!p.real, { melds: p.care?.meldsSetUp ? p.care.melds : undefined }) : null;
  // Resources: tax and insurance help for every owner. In protest season (Jan 1 to May 15) it says so, once a season.
  const season = inProtestSeason(today);
  const lastDay = `May ${protestDay(today.getFullYear())}`;
  const storyDay = turnStory?.turnoverStarted ? Math.max(1, Math.round((today.getTime() - new Date(turnStory.turnoverStarted).getTime()) / 86_400_000)) : null;

  const all: (Station & { perm: string; show: boolean })[] = [
    { key: 'homes', perm: 'homes:view', show: p.homes.length > 0, name: 'Homes', status: units.length === 1 ? (rented ? 'Rented' : 'Not rented') : `${rented} of ${units.length} rented`, news: 0, newsKey: '', hue: HUES.homes },
    {
      key: 'story', perm: 'homes:view', show: !!turning, name: 'Turnover', hue: HUES.story,
      status: storyDay ? turnStory!.typicalTurnoverDays ? `Day ${storyDay} of ~${turnStory!.typicalTurnoverDays}` : `Day ${storyDay}` : turning ? floorName(floorOf(turning, today)) : '',
      progress: storyDay && turnStory!.typicalTurnoverDays ? Math.min(1, storyDay / turnStory!.typicalTurnoverDays) : undefined,
      news: demoTurn ? 3 : 1, newsKey: `story-${turning?.id ?? ''}-${turning ? floorOf(turning, today) : ''}-${turnStory?.milestones.filter((m) => m.state === 'done').length ?? 0}`,
      nudge: turning ? `${turning.address} is ${floorName(floorOf(turning, today)).toLowerCase()}.` : undefined,
    },
    {
      key: 'money', perm: 'money:view', show: book.length > 0, name: 'Money', hue: HUES.money,
      status: paid ? `${money(paid)} paid` : 'Statements',
      news: last ? 1 : 0, newsKey: `money-${last?.month ?? ''}`,
      nudge: last && paid ? `Your ${fmtDate(last.month, { month: 'long' })} statement is in: ${money(paid)} paid to you${lower && lower.diffCents <= -100 ? `, ${money(-lower.diffCents)} less than ${fmtDate(lower.before.month, { month: 'long' })}${lower.running ? ' so far' : ''}. See why` : ''}.` : undefined,
    },
    { key: 'repairs', perm: 'homes:view', show: true, name: 'Repairs', hue: HUES.repairs, status: openFixes ? `${openFixes} in progress` : 'All done', news: openFixes, newsKey: `repairs-${openFixes}` },
    {
      key: 'news', perm: 'feed:view', show: p.feed.length > 0, name: 'Updates', hue: HUES.news,
      status: fresh.length ? `${fresh.length} new` : 'Up to date', news: fresh.length, newsKey: `news-${fresh[0]?.date ?? ''}`,
      nudge: fresh[0] ? fresh[0].title : undefined,
    },
    { key: 'ahead', perm: 'alerts:view', show: p.keyDates.length > 0, name: 'Coming up', hue: HUES.ahead, status: next ? `Next: ${fmtDate(next.date, { month: 'short', day: 'numeric' })}` : 'Nothing soon', news: 0, newsKey: '' },
    { key: 'papers', perm: 'documents:view', show: p.documents.length + papers > 0, name: 'Papers', hue: HUES.papers, status: `${p.documents.length + papers} files`, news: 0, newsKey: '' },
    { key: 'team', perm: '*', show: true, name: 'Who to ask', status: 'Write to a person', news: 0, newsKey: '', hue: HUES.team },
    {
      key: 'resources', perm: '*', show: true, name: 'Resources', hue: HUES.resources,
      status: season ? `Protest by ${lastDay}` : 'Taxes & insurance',
      news: season ? 1 : 0, newsKey: season ? `resources-protest-${today.getFullYear()}` : '',
      nudge: season ? `Protest season: check your appraisal notice, and protest by ${lastDay} if the value is too high.` : undefined,
    },
    { key: 'access', perm: 'members:view', show: true, name: 'Who has access', hue: HUES.access, status: members === null ? 'Owners and helpers' : `${members} ${members === 1 ? 'person' : 'people'}`, news: 0, newsKey: '' },
  ];
  return all.filter((s) => s.show && (s.perm === '*' || perms.has(s.perm as Permission))).map((s): Station => ({ key: s.key, name: s.name, status: s.status, news: s.news, newsKey: s.newsKey, progress: s.progress, hue: s.hue, nudge: s.nudge }));
}

/* ---------------- Illustrations: one small building or object per station ---------------- */

const INK = '#1b1d22';
const PAPER = '#fbf8f1';

export function StationArt({ k, hue, lit = true }: { k: StationKey; hue: string; lit?: boolean }) {
  const glow = lit ? '#ffd27a' : '#e9e2d0';
  const common = { width: '100%', height: '100%', viewBox: '0 0 64 64', 'aria-hidden': true, fill: 'none', stroke: INK, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  switch (k) {
    case 'homes': return (
      <svg {...common}>
        <path d="M8 50V32l12-10 12 10v18Z" fill={PAPER} />
        <path d="M5 34 20 21l15 13" />
        <rect x="16" y="38" width="8" height="12" fill={hue} />
        <path d="M30 50V27l14-12 14 12v23Z" fill={hue} />
        <path d="M27 29 44 14l17 15" />
        <rect x="36" y="31" width="7" height="7" fill={glow} /><rect x="46" y="31" width="7" height="7" fill={glow} />
        <rect x="40" y="41" width="8" height="9" fill={PAPER} />
        <path d="M3 50h58" />
      </svg>
    );
    case 'story': return (
      <svg {...common}>
        <path d="M14 52V22l18-12 18 12v30Z" fill={PAPER} />
        <path d="M10 25 32 9l22 16" />
        <path d="M14 32h36M14 42h36" strokeWidth={1.2} />
        <rect x="20" y="24" width="6" height="5" fill="#e9e2d0" /><rect x="38" y="24" width="6" height="5" fill="#e9e2d0" />
        <rect x="20" y="34" width="6" height="5" fill={glow} /><rect x="29" y="34" width="6" height="5" fill={glow} /><rect x="38" y="34" width="6" height="5" fill={glow} />
        <rect x="20" y="44" width="6" height="5" fill={hue} /><rect x="38" y="44" width="6" height="5" fill={hue} />
        <path d="M44 52h14V42H44Z" fill={hue} /><path d="M44 46h14M51 42v4" />
        <path d="M3 52h58" />
      </svg>
    );
    case 'money': return (
      <svg {...common}>
        <path d="M10 48h34V20H10Z" fill={PAPER} />
        <path d="M15 27h18M15 33h24M15 39h14" strokeWidth={1.2} />
        <ellipse cx="46" cy="47" rx="11" ry="4" fill={hue} />
        <path d="M35 47v-5M57 47v-5" />
        <ellipse cx="46" cy="42" rx="11" ry="4" fill={hue} />
        <path d="M35 42v-5M57 42v-5" />
        <ellipse cx="46" cy="37" rx="11" ry="4" fill={glow} />
        <path d="m41 37 3 2 6-4" stroke={INK} />
      </svg>
    );
    case 'repairs': return (
      <svg {...common}>
        <path d="M8 50V30h48v20Z" fill={hue} />
        <path d="M8 38h48" />
        <path d="M24 30v-5a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v5" />
        <rect x="28" y="35" width="8" height="6" fill={PAPER} />
        <path d="m40 22 12-12M49 8l6 6-4 1-3-3Z" fill={PAPER} />
        <path d="M3 50h58" />
      </svg>
    );
    case 'news': return (
      <svg {...common}>
        <path d="M30 52V36" strokeWidth={2.4} />
        <path d="M14 36V24a9 9 0 0 1 9-9h20a8 8 0 0 1 8 8v13Z" fill={hue} />
        <path d="M23 15a9 9 0 0 1 9 9v12" />
        <path d="M40 22h10v-2" />
        <path d="M51 20V8h8v6h-8" fill={lit ? '#ffd27a' : PAPER} />
        <path d="M18 29h10" stroke={PAPER} />
        <path d="M3 52h58" />
      </svg>
    );
    case 'ahead': return (
      <svg {...common}>
        <rect x="10" y="14" width="44" height="38" rx="3" fill={PAPER} />
        <path d="M10 24h44" /><rect x="10" y="14" width="44" height="10" rx="3" fill={hue} />
        <path d="M20 10v8M44 10v8" strokeWidth={2.2} />
        <path d="M18 32h6M29 32h6M40 32h6M18 41h6M29 41h6" strokeWidth={2.4} stroke="#cfc6b2" />
        <circle cx="43" cy="42" r="6" fill={glow} />
      </svg>
    );
    case 'papers': return (
      <svg {...common}>
        <path d="M14 50V18h22l8 8v24Z" fill={PAPER} />
        <path d="M36 18v8h8" />
        <path d="M19 32h18M19 38h18M19 44h12" strokeWidth={1.2} />
        <path d="M40 54h18V34H40Z" fill={hue} />
        <path d="M44 42h10M44 47h7" stroke={PAPER} />
      </svg>
    );
    case 'resources': return (
      <svg {...common}>
        <path d="M6 18c8-3 16-3 24 2v32c-8-5-16-5-24-2Z" fill={PAPER} />
        <path d="M30 20c6-5 14-5 22-2v18" fill={PAPER} />
        <path d="M11 26c5-1 10-1 14 1M11 33c5-1 10-1 14 1M11 40c5-1 10-1 14 1" strokeWidth={1.2} />
        <path d="M44 30c4 2 8 2 12 0v11c0 6-5 9-6 10-1-1-6-4-6-10Z" fill={hue} />
        <path d="m46.5 40 2.5 2.5 4.5-5" stroke={PAPER} strokeWidth={2} />
        <path d="M34 26h7l4 4-4 4h-7Z" fill={glow} />
        <circle cx="37" cy="30" r="1.2" fill={INK} />
        <path d="M3 54h58" />
      </svg>
    );
    case 'rent': return (
      <svg {...common}>
        <path d="M32 54V20" />
        <path d="M12 14h40v20H12Z" fill={hue} />
        <path d="M20 14V9M44 14V9" />
        <path d="M36 20.5c-1-1.6-2.4-2.2-4-2.2-2.2 0-4 1-4 2.9 0 4 8 1.8 8 5.7 0 1.9-1.8 2.9-4 2.9-1.7 0-3.2-.7-4.2-2.3M32 16.5v15" stroke={PAPER} strokeWidth={2} />
        <rect x="18" y="39" width="28" height="8" rx="1.5" fill={PAPER} /><path d="M23 43h18" strokeWidth={1.2} />
        <path d="M20 54h24" />
      </svg>
    );
    case 'keep': return (
      <svg {...common}>
        <path d="M12 26h34a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6Z" fill={hue} />
        <path d="M12 26v-4a4 4 0 0 1 4-4h26v8" fill={PAPER} />
        <path d="M52 35H42a4 4 0 0 0 0 8h10Z" fill={PAPER} /><circle cx="43" cy="39" r="1.2" fill={INK} />
        <circle cx="30" cy="11" r="6" fill={glow} /><path d="M30 8.5v5" />
      </svg>
    );
    case 'team': return (
      <svg {...common}>
        <circle cx="32" cy="20" r="8" fill={glow} />
        <path d="M18 50c0-11 6-17 14-17s14 6 14 17Z" fill={hue} />
        <circle cx="14" cy="28" r="5.5" fill={PAPER} /><path d="M5 50c0-8 3-13 9-13 2 0 4 .6 5 1.6" fill={PAPER} />
        <circle cx="50" cy="28" r="5.5" fill={PAPER} /><path d="M59 50c0-8-3-13-9-13-2 0-4 .6-5 1.6" fill={PAPER} />
        <path d="M3 50h58" />
      </svg>
    );
    case 'ask': return (
      <svg {...common}>
        <path d="M8 14h34v22H24l-9 8v-8H8Z" fill={hue} />
        <path d="M21 22a4 4 0 1 1 5 4c-1 .4-1 1-1 2" stroke={PAPER} strokeWidth={2} /><circle cx="25" cy="31.4" r=".6" stroke={PAPER} />
        <path d="M46 26h10v18h-5v7l-7-7H30v-4" fill={PAPER} />
      </svg>
    );
    case 'start': return (
      <svg {...common}>
        <path d="M14 30 32 14l18 16v22H14Z" fill={PAPER} />
        <path d="M9 33 32 12l23 21" />
        <rect x="26" y="36" width="12" height="16" fill={hue} /><circle cx="35" cy="44.5" r=".8" fill={INK} />
        <path d="M44 12V4h12l-3 3.5L56 11H44" fill={hue} />
        <path d="M6 52h52" />
      </svg>
    );
    case 'access': return (
      <svg {...common}>
        <circle cx="22" cy="26" r="11" fill={hue} />
        <circle cx="22" cy="26" r="4" fill={PAPER} />
        <path d="m30 33 20 20M42 45l4-4M47 50l4-4" strokeWidth={2.4} />
        <circle cx="44" cy="20" r="7" fill={glow} />
        <path d="M44 27v12M44 33h4" strokeWidth={2} />
      </svg>
    );
  }
}
