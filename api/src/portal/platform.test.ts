import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { floorOfStep, ownerSteps, PLATFORM, staffPlatform, type Platform, type Progress } from './platform';
import { addProgress, type PortfolioData, type PortfolioHome } from './rentvine';
import { viewFor } from './view';

const NOW = Date.parse('2026-12-23T18:00:00Z');
const asOf = '2026-12-23T17:30:00Z';
const part = (items: object[], x = {}) => ({ read: true, asOf, items, more: 0, unsure: 0, ...x });
const HOME = {
  unit: '42', propertyId: '9',
  processes: part([{ type: 'Make Ready', stage: 'Waiting on Stella', stageNumber: 3, stages: 7, opened: '2026-12-02', closed: null, tasksDone: 4, tasksOpen: 2, lastDone: '2026-12-20' }], { unsure: 1 }),
  tasks: part([{ list: 'Make Ready', status: 'in progress', opened: '2026-12-02', done: null, subtasksDone: 1, subtasksOpen: 2 }]),
  inspections: part([{ kind: 'MOVE_OUT', on: '2026-12-01' }, { kind: 'VACANT_WALK', on: '2026-12-14' }, { kind: 'VACANT_WALK', on: '2026-12-20' }, { kind: null, on: '2026-12-02' }]),
  showings: part([{ status: 'Available', priceCents: 189_500, firstPriceCents: 199_500, priceChanged: '2026-12-15', since: '2026-12-05', days: 18, done: 3, upcoming: 1, applications: 1, comments: [{ on: '2026-12-12', text: 'Loved it, 817-555-0100' }] }]),
  repairs: part([]), oldWorkOrders: part([]),
};
const serve = (answers: Record<string, unknown>, status = 200) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); const a = answers[url.replace(PLATFORM, '')]; return a === undefined ? new Response('{"detail":"Not found."}', { status: 404 }) : new Response(JSON.stringify(a), { status }); }) as typeof fetch;
  return { impl, calls };
};
const reader = (f: typeof fetch, now = () => NOW, key: string | null = 'k'.repeat(40)) => staffPlatform(async () => key, f, now);

describe('the staff platform', () => {
  it("reads a home's progress with our own key", async () => {
    const f = serve({ '/homes/42': HOME }), got = (await reader(f.impl).home('42'))!;
    expect(new Headers(f.calls[0].init!.headers).get('x-site-key')).toBe('k'.repeat(40));
    expect(got.steps).toMatchObject([{ type: 'Make Ready', number: 3, of: 7, done: 4, open: 2, lastDone: '2026-12-20' }]);
    expect(got.inspections!.map((i) => i.on)).toEqual(['2026-12-20', '2026-12-14', '2026-12-02', '2026-12-01']);
    expect(got.showings).toMatchObject({ priceCents: 189_500, firstPriceCents: 199_500, done: 3, applications: 1, days: 18 });
    expect(got.showings!.comments[0].text).toBe('Loved it, (phone)');
    expect(got.unsure).toBe(1);
  });

  it('takes a part that was not read, or was read long ago, as not known: never as nothing', async () => {
    const odd = { ...HOME, processes: { ...HOME.processes, read: false }, tasks: part([], { asOf: '2026-12-21T00:00:00Z' }), inspections: part([]), showings: part([], { asOf: '2026-12-22T10:00:00Z' }) };
    expect(await reader(serve({ '/homes/42': odd }).impl).home('42')).toMatchObject({ steps: null, tasks: null, inspections: [], showings: undefined });
    expect(await reader(serve({ '/homes/42': { nothing: 'we know' } }).impl).home('42')).toMatchObject({ steps: null, tasks: null, inspections: null });
  });

  it('says nothing without a key or while its switch is off, and rests after a failure', async () => {
    const none = serve({});
    expect([await reader(none.impl, undefined, null).home('42'), none.calls.length]).toEqual([null, 0]);
    expect(await reader(none.impl).home('42')).toBeNull(); // 404: off, or not a home it manages
    const bad = serve({ '/homes/42': {} }, 500), p = reader(bad.impl);
    await expect(p.home('42')).rejects.toThrow('500');
    await expect(p.home('43')).rejects.toThrow('a moment ago');
    expect(bad.calls).toHaveLength(1);
  });

  it('finds where a lead stands by the mark of the email, once in ten minutes', async () => {
    const key = 'k'.repeat(40), mark = (e: string) => createHmac('sha256', key).update(e).digest('hex');
    const f = serve({ '/leads': part([
      { id: 'd1', stage: 'Working', state: 'active', lastContact: '2026-12-20T02:00:00Z', emailMarks: [mark('lena@example.com')], link: 'https://app.leadsimple.com/deals/1' },
      { id: 'd2', stage: 'Lost - Pricing', state: 'lost', lastContact: null, emailMarks: [mark('lena@example.com'), mark('leo@example.com')], link: 'https://evil.example.com/' }]) });
    let clock = NOW;
    const p = reader(f.impl, () => clock);
    // The open one stands; the evening of the 19th in Texas; only LeadSimple's own links.
    expect(await p.stages([' Lena@Example.com ', 'leo@example.com', 'nobody@example.com', null])).toEqual([
      { stage: 'Working', state: 'active', lastContact: '2026-12-19', link: 'https://app.leadsimple.com/deals/1' }, { stage: 'Lost - Pricing', state: 'lost', lastContact: null, link: null }, null, undefined]);
    await p.stages(['leo@example.com']);
    expect(f.calls).toHaveLength(1);
    clock += 11 * 60_000;
    await p.stages(['leo@example.com']);
    expect(f.calls).toHaveLength(2);
    // Not read there, or no answer: not known, never "not in LeadSimple".
    expect(await reader(serve({ '/leads': { read: false, items: [] } }).impl).stages(['leo@example.com'])).toEqual([undefined]);
    expect(await reader(serve({ '/leads': {} }, 500).impl).stages(['leo@example.com'])).toEqual([undefined]);
  });

  it('asks its rent, and takes only a whole answer', async () => {
    const q = { address: '9 Sample Rd, Fort Worth, TX 76137', zip: '76137', beds: 3, baths: 2, sqft: 1500 };
    const f = serve({ '/rent': { cents: 202_500, lowCents: 195_000, highCents: 235_000, enough: true, homes: 4, byDistance: 4 } });
    expect(await reader(f.impl).rent(q)).toEqual({ cents: 202_500, lowCents: 195_000, highCents: 235_000, homes: 4 });
    expect(JSON.parse(String(f.calls[0].init!.body))).toEqual(q);
    expect(await reader(serve({ '/rent': { cents: null, lowCents: null, highCents: null, enough: false, homes: 2 } }).impl).rent(q)).toBeNull();
  });
});

describe('what an owner reads of it', () => {
  const step = (type: string, x = {}) => ({ type, stage: 'Waiting on Stella', number: 2, of: 5, opened: '2026-12-02', closed: null, done: 3, open: 1, lastDone: '2026-12-10', ...x });
  const progress = (steps: ReturnType<typeof step>[]): Progress => ({ at: NOW, steps, tasks: [], inspections: [{ kind: 'VACANT_WALK', on: '2026-12-14' }, { kind: null, on: '2026-12-05' }, { kind: 'MOVE_OUT', on: '2026-12-01' }, { kind: 'MOVE_OUT', on: '2024-01-01' }], showings: undefined, unsure: 0 });

  it('tells four kinds of work only, never a legal, renewal or office process', () => {
    expect(['Move Out', 'Move-Out ', 'Make Ready', 'Marketing', 'Move In'].map(floorOfStep)).toEqual(['moveout', 'moveout', 'ready', 'market', 'movein']);
    for (const t of ['Eviction', 'Renewal', 'Lease Renewal', '3 Day Notice', 'Owner Termination', 'Move Out Dispute', 'Weekly Owner Updates', 'Marketing Complaint']) expect(floorOfStep(t), t).toBeNull();
  });

  it("keeps this turnover's, the open one first, without staff's words", () => {
    const got = ownerSteps(progress([step('Make Ready', { opened: '2024-03-01' }), step('Make Ready', { opened: '2026-12-01', closed: '2026-12-05' }), step('Make Ready'), step('Eviction')]), '2026-10-15');
    expect(got).toEqual([{ floor: 'ready', number: 2, of: 5, tasks: 3, opened: '2026-12-02', closed: null, lastDone: '2026-12-10' }]);
    expect(ownerSteps(progress([step('Make Ready')]), null)).toEqual([]);
  });

  const data = (p?: Progress, lease: object | null = null): PortfolioData => ({ id: '501', name: 'A', since: null, contacts: [], statements: [], files: [], notes: [],
    homes: [{ id: 'p1', address: '2 Empty Ct', city: 'Fort Worth', state: 'TX', zip: '76179', county: 'Tarrant', yearBuilt: 1999, photoUrl: null, marketLowCents: null, marketHighCents: null,
      units: [{ id: '42', label: '', beds: 3, baths: 2, sqft: 1500, rentCents: 189_500, lease, turn: { notice: null, expectedMoveOut: null, previous: lease ? null : { start: '2025-01-01', end: null, moveOut: '2026-11-30' }, next: null, listing: null }, progress: p }] } as PortfolioHome] });
  const view = (d: PortfolioData, role: 'owner' | 'staff', on: boolean) => viewFor(d, role, NOW, new Map(), false, null, [], new Map(), { live: false, progress: on, comments: new Map(), bids: new Map() }).homes[0] as { progress?: { steps: object[]; inspections: { on: string }[] }[]; tools?: { live: boolean; units: { steps: object[] }[] } };

  it('shows an owner nothing until staff turn it on, and never the tools’ words', () => {
    const d = data(progress([step('Make Ready'), step('Eviction')]));
    expect(view(d, 'owner', false)).not.toHaveProperty('progress', expect.anything());
    const o = view(d, 'owner', true);
    expect(o.progress).toMatchObject([{ steps: [{ floor: 'ready', tasks: 3 }], inspections: [{ kind: 'MOVE_OUT', on: '2026-12-01' }] }]);
    expect(o.tools).toBeUndefined();
    expect(JSON.stringify(o)).not.toMatch(/Stella|Eviction/);
    expect(view(d, 'staff', false).tools).toMatchObject({ live: false, units: [{ steps: [{ type: 'Make Ready' }, { type: 'Eviction' }] }] });
  });

  it('tells the people who live there now nothing of an earlier turnover', () => {
    const lived = { tenants: ['Sam Doe'], start: '2026-06-01', end: '2027-05-31', monthToMonth: false, depositCents: null, moveIn: '2024-06-01' };
    const p = { ...progress([step('Make Ready')]), inspections: [{ kind: 'RENEWAL', on: '2026-03-03' }, { kind: 'MOVE_IN', on: '2024-05-30' }, { kind: 'MOVE_OUT', on: '2024-04-30' }] };
    expect(view(data(p, lived), 'owner', true).progress).toEqual([{ label: null, steps: [], inspections: [{ kind: 'RENEWAL', on: '2026-03-03' }, { kind: 'MOVE_IN', on: '2024-05-30' }] }]);
  });

  it('asks a quiet home once a day, one in turnover hourly, all when staff refresh, and keeps the last answer two days', async () => {
    const asked: string[] = [], full = { ...progress([step('Make Ready')]), showings: null };
    const platform = { home: async (u: string) => { asked.push(u); return full; } } as unknown as Platform;
    const first = await addProgress(data(), { platform, now: NOW });
    expect(first.homes[0]).toMatchObject({ walks: ['2026-12-14'], units: [{ progress: { at: NOW } }] });
    const lived = { tenants: [], start: '2026-06-01', end: null, monthToMonth: true, depositCents: null };
    const again = async (min: number, x: { again?: boolean } = {}, lease: object | null = null) => { asked.length = 0; await addProgress(data(undefined, lease), { platform, before: first, now: NOW + min * 60_000, ...x }); return asked.length; };
    expect([await again(30), await again(55), await again(55, {}, lived), await again(21 * 60, {}, lived), await again(5, { again: true })]).toEqual([0, 1, 0, 1, 1]);
    const down = { home: async () => { throw new Error('down'); } } as unknown as Platform;
    const day = await addProgress(data(), { platform: down, before: first, now: NOW + 26 * 3600_000 });
    expect(day.homes[0].units[0].progress).toMatchObject({ at: NOW }); expect(day.notes[0]).toMatch(/did not answer/);
    expect((await addProgress(data(), { platform: down, before: first, now: NOW + 50 * 3600_000 })).homes[0].units[0].progress).toBeUndefined();
    const began = Date.now();
    await addProgress(data(), { platform: { home: () => new Promise(() => {}) } as unknown as Platform, now: NOW, most: 60 });
    expect(Date.now() - began).toBeLessThan(1500);
  });
});
