import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { Frame } from './Frame';
import { ROLE_LABEL, permissionsFor, roleIn, visiblePortfolios } from './access';
import { MEMBERSHIPS, PERSONAS, PORTFOLIOS, portfolioById, type Home } from './data';
import {
  Access, Ahead, CareChapter, Footer, Hero, HomeDrawer, Homes, Manifesto, Money, Papers, Updates,
} from './sections';
import { DEMO_STORY, StoryChapter } from './story';
import { Experience } from './map/Experience';
import { demoAsk } from './map/TeamArea';
import { LeadExperience } from './lead/LeadExperience';
import { JonSide } from './lead/JonSide';
import { OFFICE, isLead, leadBy } from './lead/lead';
import './map/map.css';

const ALL_IDS = PORTFOLIOS.map((p) => p.id);
const DEMO_ASK = demoAsk(OFFICE);

/**
 * MOCKUP of the owner portfolio page: invented data, and the "View as" dock
 * stands in for signing in. Access comes from access.ts exactly as the server
 * will decide it; in this mockup it only runs in the browser.
 */
export default function PortfolioPreview() {
  const [params, setParams] = useSearchParams();
  const persona = PERSONAS.find((p) => p.key === (isLead(params.get('as')) ? 'priya' : params.get('as'))) ?? PERSONAS[0];
  const session = persona.session;
  const mine = visiblePortfolios(session, MEMBERSHIPS, ALL_IDS);
  const portfolioId = params.get('p') ?? mine[0];
  const role = roleIn(session, portfolioId, MEMBERSHIPS);
  const portfolio = role ? portfolioById(portfolioId) : null;
  const perms = permissionsFor(session, portfolioId, MEMBERSHIPS);
  const [open, setOpen] = useState<Home | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const prospect = portfolio?.stage === 'prospect';
  // The lead's page, and what Westrom sees of it (?as=jon).
  const jon = params.get('as') === 'jon';
  const lead = leadBy(params.get('lead') ?? params.get('as'));
  // Opened from a lead's page: a sample for someone who is not a client, never the mockup's controls.
  const sample = params.has('sample');
  const home = Math.min(Math.max(0, Number(params.get('h')) || 0), lead.homes.length - 1);
  useEffect(() => {
    document.title = jon ? 'Leads · Westrom Group' : prospect ? `${lead.homes[home].home.address} · Westrom Group` : portfolio ? `${portfolio.name} · Westrom Group` : 'Owner portfolio · Westrom Group';
  });

  const openLead = (key: string, h: number, replace = false) => { setParams({ as: 'priya', lead: key, h: String(h) }, { replace }); window.scrollTo({ top: 0 }); };

  const go = (next: { as?: string; p?: string | null }) => {
    const q = new URLSearchParams(params);
    if (next.as !== undefined) { q.set('as', next.as); for (const k of ['p', 's', 'q', 'lead', 'h']) q.delete(k); }
    if (next.p === null) q.delete('p'); else if (next.p) q.set('p', next.p);
    setParams(q, { replace: true });
    setOpen(null);
    window.scrollTo({ top: 0 });
  };

  const notMine = ALL_IDS.find((id) => !mine.includes(id));
  const firstName = session.name.split(' ')[0];
  // The estate map is the owner experience; ?view=classic keeps the long page for comparison.
  const mapView = !!portfolio && !prospect && params.get('view') !== 'classic';

  const chapters: { id: string; label: string }[] = !portfolio || prospect ? []
    : ([
        ['homes:view', 'homes', 'Homes'], ['homes:view', 'story', 'Story'], ['money:view', 'money', 'Money'], ['feed:view', 'updates', 'This week'],
        ['alerts:view', 'ahead', 'Ahead'], ['documents:view', 'papers', 'Papers'], ['members:view', 'access', 'Access'],
      ] as const).filter(([perm]) => perms.has(perm)).map(([, id, label]) => ({ id, label }));

  return (
    <Frame
      label={jon ? 'Leads' : prospect ? 'Your home' : 'Owner portfolio'}
      who={jon ? { name: 'Jon', role: 'Westrom Group' } : prospect ? { name: lead.name, role: 'Prepared by Westrom Group' } : { name: session.name, role: role ? ROLE_LABEL[role] : 'No access' }}
      menu={portfolio && !mapView && !jon ? chapters.map((c) => ({ label: c.label, href: `#${c.id}` })) : []}
      footnote={jon || prospect ? 'Westrom Group' : portfolio?.name}
      watchKey={`${portfolioId}:${persona.key}:${jon}`}
    >
      {jon ? (
        <JonSide onOpen={openLead} />
      ) : !portfolio ? (
        <Denied name={portfolioById(portfolioId)?.name ?? 'This portfolio'} onBack={() => go({ p: null })} />
      ) : prospect ? (
        <LeadExperience key={`${lead.key}:${home}`} lead={lead} index={home} onHome={(h) => openLead(lead.key, h, true)} />
      ) : mapView ? (
        <Experience
          key={`${portfolio.id}:${persona.key}`} portfolio={portfolio} perms={perms} firstName={firstName}
          ask={DEMO_ASK} sample={sample}
          people={MEMBERSHIPS.filter((m) => m.portfolioId === portfolio.id).length}
          access={<Access portfolio={portfolio} members={MEMBERSHIPS} perms={perms} role={role!} />}
        />
      ) : (
        <main>
          <Hero portfolio={portfolio} firstName={firstName} perms={perms} role={role!} />
              <Manifesto portfolio={portfolio} perms={perms} />
              {perms.has('homes:view') && <Homes portfolio={portfolio} perms={perms} onOpen={setOpen} />}
              {perms.has('homes:view') && <StoryChapter story={DEMO_STORY} />}
              {perms.has('money:view') && <Money portfolio={portfolio} perms={perms} />}
              {portfolio.care && (perms.has('money:view') || perms.has('homes:view')) && <CareChapter portfolio={portfolio} />}
              {perms.has('feed:view') && <Updates portfolio={portfolio} />}
              {perms.has('alerts:view') && <Ahead portfolio={portfolio} />}
              {perms.has('documents:view') && <Papers portfolio={portfolio} />}
              {perms.has('members:view') && <Access portfolio={portfolio} members={MEMBERSHIPS} perms={perms} role={role!} />}
          <Footer portfolio={portfolio} />
        </main>
      )}

      {open && portfolio && <HomeDrawer home={open} portfolio={portfolio} perms={perms} onClose={close} />}

      {sample ? <p className="mx-sample">Sample, invented numbers</p> : <aside className="pf-dock" aria-label="Mockup controls">
        <span className="pf-dock-tag">Mockup<span className="pf-hide-sm"> · invented data · view as</span></span>
        <div className="pf-dock-people" role="group" aria-label="View as">
          {PERSONAS.map((p) => (
            <button key={p.key} aria-pressed={!jon && p.key === persona.key} className={!jon && p.key === persona.key ? 'is-on' : ''} onClick={() => go({ as: p.key })} title={p.blurb}>
              {p.key === 'priya' ? 'A lead' : p.session.name.split(' ')[0]}
            </button>
          ))}
          <button aria-pressed={jon} className={jon ? 'is-on' : ''} onClick={() => go({ as: 'jon' })} title="What Westrom sees of its leads">Jon</button>
        </div>
        {jon || prospect ? null : session.staff ? (
          <select className="pf-dock-select" value={portfolioId} onChange={(e) => go({ p: e.target.value })} aria-label="Portfolio">
            {ALL_IDS.map((id) => <option key={id} value={id}>{portfolioById(id)!.name}</option>)}
          </select>
        ) : notMine && portfolio ? (
          <button className="pf-dock-try" onClick={() => go({ p: notMine })}><Lock aria-hidden /> Open {portfolioById(notMine)!.shortName}’s</button>
        ) : null}
      </aside>}
    </Frame>
  );
}

function Denied({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <section className="pf-denied" data-tone="paper">
      <p className="pf-kicker">403 · Not your portfolio</p>
      <h1 className="pf-title">{name} <em>is private.</em></h1>
      <p className="pf-lede">You can only open portfolios you are on. On the live site the server refuses this before a single figure leaves Westrom Group, and the attempt goes in the access log.</p>
      <button className="pf-btn is-red" onClick={onBack}><ShieldCheck aria-hidden /> Back to my portfolio</button>
    </section>
  );
}
