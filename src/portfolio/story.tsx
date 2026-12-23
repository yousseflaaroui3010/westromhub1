import { useEffect, useState } from 'react';
import { Check, ChevronDown, FileText, Sparkles } from 'lucide-react';
import { fmtDate, money, reducedMotion, Reveal, TODAY } from './ui';

/*
 * "Your home's story": the life of one home as a house of floors (Jon,
 * 2026-11-27: owners follow the turnover step by step, with dates; Youssef: "a
 * home with many stories and the light is on in the current story").
 *
 * The floors are the owner's words for the broker's lines (renewal, move-out,
 * make-ready, leasing, move-in): only what an owner needs, with proof, never
 * who on staff did it or which tool it lives in. Decisions (2026-12-01):
 * bids are shown only on "Show details"; nothing is approved or paid here
 * (that stays by email or phone); renewals show the outcome only; nothing is
 * sent to the owner, the page is where they look.
 */

export type FloorKey = 'lived' | 'renewal' | 'moveout' | 'ready' | 'market' | 'movein';
type MilestoneState = 'done' | 'now' | 'next';

export interface Milestone {
  floor: FloorKey;
  title: string;
  /** Done/now: the day it happened. Next: the day on record (the sample home's are expected days, shown as "about"). */
  date?: string;
  state: MilestoneState;
  note?: string;
  proof?: { label: string; href?: string };
  /** Folded away until "Show details" (bids: vendor and amount). */
  details?: { label: string; value: string }[];
  /** What the fold is called ("Show details"). */
  more?: string;
}

export interface HomeStory {
  address: string;
  current: FloorKey;
  turnoverStarted?: string;
  /** The sample home only: a real home's page has no such figure, so it says none. */
  typicalTurnoverDays?: number;
  monthlyRentCents: number;
  backToEarning?: string;
  badges: string[];
  milestones: Milestone[];
  /** What the owner needs to do now (finishes "Your move: …"). */
  yourMove?: string;
}

/** Bottom to top: a home's year, as an owner lives it. */
export const FLOORS: { key: FloorKey; name: string; blurb: string }[] = [
  { key: 'lived', name: 'Lived in', blurb: 'Rent comes in, repairs are handled.' },
  { key: 'renewal', name: 'Renewal', blurb: 'The tenant stays or gives notice.' },
  { key: 'moveout', name: 'Moving out', blurb: 'Notice, the move-out walk, the deposit.' },
  { key: 'ready', name: 'Getting it ready', blurb: 'The walk report, bids, the work, a final check.' },
  { key: 'market', name: 'On the market', blurb: 'Price, photos, showings, applications.' },
  { key: 'movein', name: 'Moving in', blurb: 'Lease signed, keys handed over, settled.' },
];

/** A sample home in the middle of a turnover (mockup only; real homes read the same shape). */
export const DEMO_STORY: HomeStory = {
  address: '2207 Mesquite Trail',
  current: 'ready',
  turnoverStarted: '2026-10-31',
  typicalTurnoverDays: 33,
  monthlyRentCents: 215_000,
  backToEarning: '2026-12-15',
  badges: ['26 of 26 months paid on time', 'Renewed once', 'Same tenant since 2024'],
  milestones: [
    { floor: 'lived', state: 'done', title: 'Lived in', date: '2024-08-01', note: 'Aug 2024 to Oct 2026. Rent paid on time every month.' },
    { floor: 'renewal', state: 'done', title: 'Not renewing', date: '2026-09-28', note: 'The tenant chose to move out at the end of the lease.' },
    { floor: 'moveout', state: 'done', title: 'Notice received', date: '2026-09-28', note: 'Move-out set for Oct 31.' },
    { floor: 'moveout', state: 'done', title: 'Utilities moved to your name', date: '2026-10-29' },
    { floor: 'moveout', state: 'done', title: 'Move-out walk', date: '2026-10-31', note: 'Keys back. 48 photos, room by room.', proof: { label: 'Walk report (48 photos)' } },
    { floor: 'moveout', state: 'done', title: 'Deposit letter mailed to the tenant', date: '2026-11-12', note: 'Your copy is in Papers.', proof: { label: 'Itemized deposit letter' } },
    { floor: 'ready', state: 'done', title: 'What the home needs', date: '2026-11-02', note: 'Interior paint, bedroom carpet, a deep clean, front-bed mulch.' },
    {
      floor: 'ready', state: 'done', title: '3 bids received', date: '2026-11-08', note: 'Compared against your repair reserve.',
      details: [
        { label: 'Paint (whole interior)', value: '$2,450 · Lone Star Painting' },
        { label: 'Carpet (2 bedrooms)', value: '$1,180 · DFW Flooring' },
        { label: 'Deep clean', value: '$340 · Spotless Crew' },
      ],
    },
    { floor: 'ready', state: 'done', title: 'We checked the empty home', date: '2026-11-12', note: 'Also on Nov 4.' },
    { floor: 'ready', state: 'done', title: 'You approved the work', date: '2026-11-10', note: 'By phone with your property manager. Total $3,970.' },
    { floor: 'ready', state: 'now', title: '6 tasks done so far', date: '2026-11-14', note: 'Stage 3 of 5.' },
    { floor: 'ready', state: 'done', title: 'Painting finished', date: '2026-11-13', proof: { label: '12 photos' } },
    { floor: 'ready', state: 'now', title: 'Carpet going in', date: '2026-11-15', note: 'Bedrooms 2 and 3, today.' },
    { floor: 'ready', state: 'next', title: 'Deep clean', date: '2026-11-17' },
    { floor: 'ready', state: 'next', title: 'Walk after the work', date: '2026-11-19', note: 'Anything missed goes back to the vendor.' },
    { floor: 'market', state: 'next', title: 'Price set with you', date: '2026-11-20' },
    { floor: 'market', state: 'next', title: 'Photos and listing live', date: '2026-11-22' },
    { floor: 'market', state: 'next', title: 'Showings and applications', note: 'Homes like yours here usually lease in about 14 days.' },
    { floor: 'movein', state: 'next', title: 'Lease signed and funds in' },
    { floor: 'movein', state: 'next', title: 'Move-in and keys', date: '2026-12-15' },
  ],
};

const LAST_VISIT_KEY = 'pf-story-last-visit';

function lastVisit(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_VISIT_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

function floorState(key: FloorKey, story: HomeStory): MilestoneState {
  const order = FLOORS.findIndex((f) => f.key === key);
  const current = FLOORS.findIndex((f) => f.key === story.current);
  return order < current ? 'done' : order === current ? 'now' : 'next';
}

/** `today`: the demo's fixed day, or the real one on a signed-in page. */
export function StoryChapter({ story, today = TODAY }: { story: HomeStory; today?: Date }) {
  const [floor, setFloor] = useState<FloorKey>(story.current);
  const [details, setDetails] = useState(false);
  const [since] = useState(lastVisit);
  // Demo: with no earlier visit, the last five days count as new.
  const newAfter = since ?? today.getTime() - 5 * 86_400_000;
  useEffect(() => {
    try { localStorage.setItem(LAST_VISIT_KEY, String(Date.now())); } catch { /* private mode: nothing remembered */ }
  }, []);

  const choose = (key: FloorKey) => {
    setDetails(false);
    const swap = () => setFloor(key);
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !reducedMotion()) doc.startViewTransition(swap);
    else swap();
  };

  const isNew = (m: Milestone) => !!m.date && m.state !== 'next' && new Date(m.date).getTime() > newAfter;
  const fresh = story.milestones.filter(isNew);
  const shown = story.milestones.filter((m) => m.floor === floor);
  const meta = FLOORS.find((f) => f.key === floor)!;
  const day = story.turnoverStarted ? Math.max(1, Math.round((today.getTime() - new Date(story.turnoverStarted).getTime()) / 86_400_000)) : null;
  const typical = story.typicalTurnoverDays;
  const lostCents = day !== null ? Math.round((story.monthlyRentCents * 12 * day) / 365) : 0;

  return (
    <section id="story" data-tone="navy" className="pf-chapter pf-story">
      <Reveal className="pf-chapter-in">
        <p className="pf-kicker">Your home's story</p>
        <h2 className="pf-title">{story.address}, <em>floor by floor</em>.</h2>
        <p className="pf-lede">
          Every home goes through the same floors. The lit one is where yours is today. Tap a floor to see what
          happened there, and when.
        </p>

        {fresh.length > 0 && (
          <button type="button" className="pf-story-new" onClick={() => choose(fresh[fresh.length - 1].floor)}>
            <Sparkles size={15} aria-hidden="true" />
            {fresh.length} new {fresh.length === 1 ? 'update' : 'updates'} since your last visit
          </button>
        )}

        <div className="pf-story-grid">
          <div className="pf-house" role="tablist" aria-label="The floors of your home's year" aria-orientation="vertical">
            <div className="pf-house-roof" aria-hidden="true" />
            {[...FLOORS].reverse().map((f) => {
              const state = floorState(f.key, story);
              const count = story.milestones.filter((m) => m.floor === f.key && m.state === 'done').length;
              const total = story.milestones.filter((m) => m.floor === f.key).length;
              return (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={floor === f.key}
                  aria-controls="pf-story-panel"
                  className={`pf-floor is-${state}${floor === f.key ? ' is-open' : ''}`}
                  onClick={() => choose(f.key)}
                >
                  <span className="pf-floor-windows" aria-hidden="true"><i /><i /><i /></span>
                  <span className="pf-floor-label">
                    <span className="pf-floor-name">{f.name}</span>
                    <span className="pf-floor-sub">
                      {state === 'done' ? (count ? <><Check size={12} aria-hidden="true" /> Done</> : total ? 'On record' : 'Nothing on record') : state === 'now' ? `Now · step ${Math.min(total, count + 1)} of ${total}` : 'Coming up'}
                    </span>
                  </span>
                </button>
              );
            })}
            <div className="pf-house-ground" aria-hidden="true" />
          </div>

          <div id="pf-story-panel" role="tabpanel" className="pf-story-panel" style={{ viewTransitionName: 'pf-story-panel' }}>
            {floor === story.current && day !== null && (
              <div className="pf-story-stats">
                <div>
                  <p className="pf-kicker">Turnover</p>
                  <p className="pf-story-big">Day {day}</p>
                  {typical ? (
                    <>
                      <p className="pf-muted">Westrom's typical: {typical} days · {day <= typical ? 'on track' : 'taking longer than usual'}</p>
                      <div className="pf-story-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (day / typical) * 100)}%` }} /></div>
                    </>
                  ) : <p className="pf-muted">Since the move-out on {fmtDate(story.turnoverStarted!, { month: 'short', day: 'numeric' })}</p>}
                </div>
                {story.backToEarning && (
                  <div>
                    {/* A real home: the next lease's own date. Whether rent stopped the day the tenant left is not on record. */}
                    <p className="pf-kicker">{typical ? 'Back to earning' : 'Next lease'}</p>
                    <p className="pf-story-big">{typical ? 'about ' : ''}{fmtDate(story.backToEarning, { month: 'short', day: 'numeric' })}</p>
                    {typical && <p className="pf-muted">Rent paused for {day} days so far{lostCents > 0 && <> (≈ {money(lostCents)})</>}</p>}
                  </div>
                )}
              </div>
            )}

            <h3 className="pf-story-floor">{meta.name}</h3>
            <p className="pf-muted">{meta.blurb}</p>

            <ol className="pf-steps">
              {shown.map((m, i) => (
                <li key={i} className={`pf-step is-${m.state}`}>
                  <span className="pf-step-dot" aria-hidden="true">{m.state === 'done' && <Check size={11} />}</span>
                  <div className="pf-step-body">
                    <p className="pf-step-head">
                      <span className="pf-step-title">{m.title}</span>
                      {isNew(m) && <span className="pf-pill">New</span>}
                      <span className="pf-step-date">
                        {m.date ? `${m.state === 'next' && typical ? 'about ' : ''}${fmtDate(m.date, { month: 'short', day: 'numeric', ...(m.date.startsWith(String(today.getFullYear())) ? {} : { year: 'numeric' }) })}` : m.state === 'next' ? 'to come' : ''}
                      </span>
                    </p>
                    {m.note && <p className="pf-step-note">{m.note}</p>}
                    {m.proof && (
                      m.proof.href
                        ? <a className="pf-step-proof" href={m.proof.href}><FileText size={14} aria-hidden="true" /> {m.proof.label}</a>
                        : <span className="pf-step-proof"><FileText size={14} aria-hidden="true" /> {m.proof.label}</span>
                    )}
                    {m.details && (
                      <div className="pf-step-details">
                        <button type="button" className="pf-link-btn" aria-expanded={details} onClick={() => setDetails((v) => !v)}>
                          {details ? 'Hide' : m.more ?? 'Show details'} <ChevronDown size={14} aria-hidden="true" className={details ? 'is-up' : ''} />
                        </button>
                        {details && (
                          <dl>
                            {m.details.map((d, i) => (<div key={i}><dt>{d.label}</dt><dd>{d.value}</dd></div>))}
                          </dl>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              ))}
              {shown.length === 0 && <li className="pf-muted">{floorState(floor, story) === 'next' ? 'Not there yet.' : 'Nothing on record for this one.'}</li>}
            </ol>

            {floor === story.current && (
              <p className="pf-story-move">
                <strong>Your move:</strong> {story.yourMove ?? "nothing right now. We'll call or email you when the home is ready to price."}
              </p>
            )}
          </div>
        </div>

        {story.badges.length > 0 && (
          <ul className="pf-badges" aria-label="This home's record">
            {story.badges.map((b) => <li key={b}>{b}</li>)}
          </ul>
        )}
      </Reveal>
    </section>
  );
}
