import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Phone } from 'lucide-react';
import { Frame } from '../Frame';
import { call } from '../api';
import { LeadExperience, type LeadSent, type LiveLead } from './LeadExperience';
import { OFFICE, askBody, failure, type Lead, type Person, type Speed, type Video } from './lead';
import type { Nearby } from '../near';

/** What GET /api/portal/lead/:token answers (api/src/portal/leads.ts publicLead). */
interface Answer {
  name: string; first: string; status: 'draft' | 'open'; emailHint: string | null; staff: boolean; picture: boolean; canSend: boolean;
  team: Person[];
  report: { added: string } | null; video: Video | null;
  homes: {
    address: string; city: string; zip: string; county: string | null; beds: number | null; baths: number | null; sqft: number | null; yearBuilt: number | null; pool: boolean | null;
    valueCents: number | null; ownedSince: number | null; fast: Speed; wait: Speed; nearby: Nearby[];
  }[];
}

function toLead(token: string, a: Answer): Lead {
  return {
    key: token, name: a.name, first: a.first, report: a.report && { added: a.report.added, href: `/api/portal/lead/${token}/report` }, video: a.video,
    homes: a.homes.map((h, i) => ({
      home: {
        id: `${token}-${i}`, address: h.address, city: h.city, zip: h.zip, county: h.county ?? '',
        // Always the same plain house: a drawing that changed with the size would look like a fact.
        style: 'ranch', palette: i % 5,
        beds: h.beds, baths: h.baths, sqft: h.sqft, yearBuilt: h.yearBuilt, hoa: null, marketLowCents: null, marketHighCents: null, workOrders: [],
        units: [{ label: null, status: 'vacant', rentCents: h.fast.rentCents, lease: null, payments: [] }],
      },
      ownedSince: h.ownedSince, countyValueCents: h.valueCents, stories: null, pool: h.pool, fast: h.fast, wait: h.wait, nearby: h.nearby,
      photo: a.picture ? `/api/portal/lead/${token}/photo/${i}` : undefined,
    })),
  };
}

/** A real lead's page, opened by its link: no sign-in. `token` null: the link is damaged, which looks the same as a closed page. */
export default function LeadPage({ token }: { token: string | null }) {
  const [params, setParams] = useSearchParams();
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** The status it failed with; 0 is no connection. */
  const [error, setError] = useState<number | null>(token ? null : 404);
  const [busy, setBusy] = useState(true);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void call<Answer>(`/lead/${token}`).then((r) => {
      if (!live) return;
      setBusy(false);
      // A page in between (a proxy's own answer) can come back without the homes.
      if (r.ok && r.data.homes?.length) { setAnswer(r.data); setError(null); } else setError(r.ok ? 502 : r.status);
    });
    return () => { live = false; };
  }, [token, nonce]);
  const retry = useCallback(() => { setBusy(true); setNonce((n) => n + 1); }, []);
  // Back online: no need to press anything.
  useEffect(() => { if (error !== 0) return; window.addEventListener('online', retry); return () => window.removeEventListener('online', retry); }, [error, retry]);
  const lead = useMemo(() => answer && token ? toLead(token, answer) : null, [token, answer]);
  const index = Math.min(Math.max(0, Number(params.get('h')) || 0), Math.max(0, (lead?.homes.length ?? 1) - 1));
  useEffect(() => { document.title = lead ? `${lead.homes[index].home.address} · Westrom Group` : 'Your home · Westrom Group'; }, [lead, index]);

  const opened = useCallback<LiveLead['opened']>((o) => { void call(`/lead/${token}/opened`, o); }, [token]);
  const ask = useCallback<LiveLead['ask']>(async (topic, text, email) => {
    const r = await call<LeadSent>(`/lead/${token}/ask`, askBody(topic, text, email, index));
    return r.ok ? r.data : { error: r.error, code: r.code };
  }, [token, index]);

  if (!lead || !answer) {
    const why = error === null ? null : failure(error);
    return (
      <Frame label="Your home">
        <main className="pf-waiting" data-tone="paper" id="top" aria-live="polite">
          <span className="pf-waiting-line" aria-hidden />
          <h1 className="pf-title">{why ? <>{why.title[0]} <em>{why.title[1]}</em></> : <>One moment.</>}</h1>
          {why && <p className="pf-lede">{why.line}</p>}
          {why?.again && <button type="button" className="pf-btn lx-again" aria-disabled={busy} onClick={() => { if (!busy) retry(); }}>{busy ? 'Trying' : 'Try again'}</button>}
          {why && <a className="mx-ask lx-again" href={`tel:${OFFICE.replace(/\D/g, '')}`}><Phone size={15} aria-hidden="true" /> Call us: {OFFICE}</a>}
        </main>
      </Frame>
    );
  }
  const go = (h: number) => { const q = new URLSearchParams(params); q.set('h', String(h)); q.delete('s'); q.delete('q'); setParams(q, { replace: true }); window.scrollTo({ top: 0 }); };
  return (
    <Frame label="Your home" who={{ name: lead.name, role: 'Prepared by Westrom Group' }} footnote="Westrom Group" watchKey={`${token}:${index}`}
      menu={answer.staff ? [{ label: 'All leads', href: '/portfolio/leads' }] : []}>
      {answer.staff && <p className="lx-staffbar">{answer.status === 'draft' ? 'Draft: only staff can open this. Check the prices, then open it from Leads.' : 'You are signed in as staff: what you open here is not counted.'}</p>}
      <LeadExperience key={`${token}:${index}`} lead={lead} index={index} onHome={go} live={{ opened, ask, emailHint: answer.emailHint, staff: answer.staff, canSend: answer.canSend, team: answer.team }} />
    </Frame>
  );
}
