import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { HouseStyle } from '../data';
import { Frame } from '../Frame';
import { call } from '../api';
import type { AskTopic, Sent } from '../map/TeamArea';
import { LeadExperience, type LiveLead } from './LeadExperience';
import type { Lead, Speed } from './lead';

/** What GET /api/portal/lead/:token answers (api/src/portal/leads.ts publicLead). */
interface Answer {
  name: string; first: string; status: 'draft' | 'open'; hasEmail: boolean; staff: boolean; picture: boolean; canSend: boolean;
  team: { topic: AskTopic; name: string; title: string; phone: string }[];
  homes: {
    address: string; city: string; zip: string; county: string | null; beds: number | null; baths: number | null; sqft: number | null; yearBuilt: number | null; pool: boolean | null;
    valueCents: number | null; ownedSince: number | null; fast: Speed; wait: Speed; nearby: { street: string; rentCents: number; sqft: number | null }[];
  }[];
}

const styleOf = (sqft: number | null, year: number | null): HouseStyle => ((sqft ?? 0) >= 2300 ? 'twostory' : year && year < 1980 ? 'cottage' : year && year >= 2016 ? 'modern' : 'ranch');

function toLead(token: string, a: Answer): Lead {
  return {
    key: token, name: a.name, first: a.first,
    homes: a.homes.map((h, i) => ({
      home: {
        id: `${token}-${i}`, address: h.address, city: h.city, zip: h.zip, county: h.county ?? '', style: styleOf(h.sqft, h.yearBuilt), palette: i % 5,
        beds: h.beds, baths: h.baths, sqft: h.sqft, yearBuilt: h.yearBuilt, hoa: null, marketLowCents: null, marketHighCents: null, workOrders: [],
        units: [{ label: null, status: 'vacant', rentCents: h.fast.rentCents, lease: null, payments: [] }],
      },
      ownedSince: h.ownedSince, countyValueCents: h.valueCents, stories: null, pool: h.pool, fast: h.fast, wait: h.wait, nearby: h.nearby,
      photo: a.picture ? `/api/portal/lead/${token}/photo/${i}` : undefined,
    })),
  };
}

/** A real lead's page, opened by its link: no sign-in. */
export default function LeadPage({ token }: { token: string }) {
  const [params, setParams] = useSearchParams();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void call<Answer>(`/lead/${token}`).then((r) => { if (!live) return; if (r.ok) setAnswer(r.data); else setError(r.error); });
    return () => { live = false; };
  }, [token]);
  const lead = useMemo(() => answer && toLead(token, answer), [token, answer]);
  const index = Math.min(Math.max(0, Number(params.get('h')) || 0), Math.max(0, (lead?.homes.length ?? 1) - 1));
  useEffect(() => { document.title = lead ? `${lead.homes[index].home.address} · Westrom Group` : 'Your home · Westrom Group'; }, [lead, index]);

  const opened = useCallback<LiveLead['opened']>((o) => { void call(`/lead/${token}/opened`, o); }, [token]);
  const ask = useCallback<LiveLead['ask']>(async (topic, text, email) => {
    const r = await call<Sent>(`/lead/${token}/ask`, { topic, text, email: email ?? undefined });
    return r.ok ? r.data : { error: r.error };
  }, [token]);

  if (error || !lead || !answer) {
    return (
      <Frame label="Your home, rented">
        <section className="pf-waiting" data-tone="paper" id="top">
          <span className="pf-waiting-line" aria-hidden />
          <h1 className="pf-title">{error ? <>This page <em>is not open.</em></> : <>One moment.</>}</h1>
          {error && <p className="pf-lede">{error}</p>}
        </section>
      </Frame>
    );
  }
  const go = (h: number) => { const q = new URLSearchParams(params); q.set('h', String(h)); q.delete('s'); setParams(q, { replace: true }); window.scrollTo({ top: 0 }); };
  return (
    <Frame label="Your home, rented" who={{ name: lead.name, role: 'Prepared by Westrom Group' }} footnote="Westrom Group" watchKey={`${token}:${index}`}
      menu={answer.staff ? [{ label: 'All leads', href: '/portfolio/leads' }] : []}>
      {answer.staff && <p className="lx-staffbar">{answer.status === 'draft' ? 'Draft: only staff can open this. Check the prices, then open it from Leads.' : 'You are signed in as staff: what you open here is not counted.'}</p>}
      <LeadExperience key={`${token}:${index}`} lead={lead} index={index} onHome={go} phone={answer.team[0]?.phone ?? '(817) 445-1108'} live={{ opened, ask, hasEmail: answer.hasEmail || answer.staff, team: answer.team }} />
    </Frame>
  );
}
