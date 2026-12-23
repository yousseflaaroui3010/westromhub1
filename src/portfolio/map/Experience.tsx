import { useMemo, useState, type ReactNode } from 'react';
import type { Permission } from '../access';
type Perms = ReadonlySet<Permission>;
import type { Home, Portfolio } from '../data';
import { HomeDrawer } from '../sections';
import { StoryChapter } from '../story';
import { floorName, floorOf, storyFor } from './homeStory';
import { TODAY, clock, fmtDate } from '../ui';
import { bookFor } from './book';
import type { HubFacts } from './EstateMap';
import { MapShell } from './MapShell';
import { HomesArea, NewsArea, AheadArea, PapersArea, RepairsArea } from './areas';
import { MoneyArea } from './MoneyArea';
import { ResourcesArea } from './ResourcesArea';
import { TeamArea, type AskApi } from './TeamArea';
import { HomeFacts } from './HomeFacts';
import type { ChoosePhotos } from './RepairPhotos';
import { ProgressDesk } from './ProgressDesk';
import { VacantDesk } from './VacantDesk';
import { buildStations } from './stations';

export function greeting() {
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
  // The demo pays on the 15th; a real payout date is not known ahead, so it is not promised.
  let nextPayout: string | null = null;
  if (!p.real) {
    const next = new Date(TODAY);
    next.setMonth(next.getMonth() + (TODAY.getDate() >= 15 ? 1 : 0), 15);
    nextPayout = fmtDate(next.toISOString().slice(0, 10), { month: 'short', day: 'numeric' });
  }
  return { hello: `${greeting()}, ${firstName}`, headline, sub, streak: onTimeStreak(p), nextPayout };
}

/**
 * The owner experience: the map and the areas it opens. Used by the demo and by
 * the signed-in page; the parts that differ (who has access, the home drawer's
 * staff tools) come in as props.
 */
export function Experience({ portfolio, perms, firstName, people, access, ask, drawer, repairPhotos, sample = false }: {
  portfolio: Portfolio; perms: Perms; firstName: string;
  /** The demo as a possible client sees it. */
  sample?: boolean;
  /** How many people are on the portfolio, when known. */
  people: number | null;
  /** The "Who has access" area. */
  access: ReactNode;
  /** Who answers what, and sending them a question. */
  ask: AskApi;
  /** Staff only: choosing what the owner sees (a repair's photos, an empty home's comments and bids). */
  repairPhotos?: ChoosePhotos;
  /** The home drawer (defaults to the read-only one). */
  drawer?: (home: Home, close: () => void) => ReactNode;
}) {
  const book = useMemo(() => bookFor(portfolio, sample), [portfolio, sample]);
  const stations = useMemo(() => buildStations(portfolio, perms, book, people), [portfolio, perms, book, people]);
  const facts = useMemo(() => hubFacts(portfolio, firstName), [portfolio, firstName]);
  const [home, setHome] = useState<Home | null>(null);
  const today = clock(portfolio);
  const turning = portfolio.homes.find((h) => ['ready', 'market', 'moveout', 'movein'].includes(floorOf(h, today))) ?? null;

  return (
    <MapShell
      id={portfolio.id} stations={stations} facts={facts} held={!!home} onClosed={() => setHome(null)}
      overlay={home && (drawer ? drawer(home, () => setHome(null)) : <HomeDrawer home={home} portfolio={portfolio} perms={perms} onClose={() => setHome(null)} />)}
    >
      {(st) => (
        <>
          {st.key === 'money' && <MoneyArea portfolio={portfolio} book={book} />}
          {st.key === 'homes' && <HomesArea portfolio={portfolio} perms={perms} onOpen={setHome} choose={repairPhotos} />}
          {st.key === 'story' && turning && (
            <>
              <div className="mx-home-view-head is-solo">
                <h3 className="mx-home-view-addr">{turning.address}</h3>
                <p className="mx-home-view-sub">{floorOf(turning, today) === 'moveout' ? 'Tenant moving out' : 'Between tenants'} · {floorName(floorOf(turning, today))}</p>
              </div>
              <HomeFacts home={turning} portfolio={portfolio} perms={perms} />
              {repairPhotos && turning.desk && <VacantDesk key={`d-${turning.id}`} home={turning} choose={repairPhotos} />}
              {repairPhotos && turning.tools && <ProgressDesk key={`p-${turning.id}`} home={turning} choose={repairPhotos} />}
              <div className="mx-embed is-navy"><StoryChapter story={storyFor(turning, today, !!portfolio.real, { melds: portfolio.care?.meldsSetUp ? portfolio.care.melds : undefined })} today={today} /></div>
            </>
          )}
          {st.key === 'repairs' && <RepairsArea portfolio={portfolio} choose={repairPhotos} />}
          {st.key === 'news' && <NewsArea portfolio={portfolio} />}
          {st.key === 'ahead' && <AheadArea portfolio={portfolio} />}
          {st.key === 'papers' && <PapersArea portfolio={portfolio} />}
          {st.key === 'team' && <TeamArea api={ask} homes={perms.has('homes:view') ? portfolio.homes : []} />}
          {st.key === 'resources' && <ResourcesArea portfolio={portfolio} />}
          {st.key === 'access' && <div className="mx-embed">{access}</div>}
        </>
      )}
    </MapShell>
  );
}
