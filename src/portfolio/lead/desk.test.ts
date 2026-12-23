import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LeadCard, noteFor } from './LeadCard';
import { LeadExtras, type ExtraActions } from './LeadExtras';
import {
  MAX_REPORT, alreadySay, arrange, checkReport, cityNote, extraSay, readsAsVideo, draftOf, factsNow, factsOf, isTheirs, priceFacts, webFacts, whyNot, formOf, leadOption, madeSay, offeredEmail, oddPrice, pageOf, pageWith, phoneSay, pricesBody, readFacts, readPrices, samePage, sorted, startPrices,
  stateOf, telOf, typedPlace, websiteLeads, websiteLine, whatChanged, withZip,
  type CountyHome, type LeadHomeRow, type LeadRow, type NewLead, rentAsk, stageWord } from './desk';
import type { Opened } from './lead';

// Invented people and homes only.
const NOW = Date.parse('2026-12-22T15:00:00Z');
const home = (address: string, over: Partial<LeadHomeRow> = {}): LeadHomeRow => ({ address, city: 'Haslet', zip: '76052', beds: 4, baths: 2, pool: null, sqft: 2390, yearBuilt: 2013, valueCents: null, fast: { rentCents: 265_000, days: 20 }, wait: { rentCents: 274_000, days: 35 }, nearby: 0, sheet: null, questions: [], ...over });
const page = (id: string, over: Partial<LeadRow> = {}): LeadRow => ({ id, token: 't'.repeat(22), version: 1, name: 'June Sample', email: null, status: 'open', made: '2026-12-01T15:00:00Z', until: '2027-03-01T15:00:00Z', opened: [], homes: [home('1806 Prairie Rose Dr')], ...over });
const web = (id: string, over: Partial<NewLead> = {}): NewLead => ({ id, at: '2026-12-22T14:00:00Z', name: 'June Sample', email: 'june@example.com', phone: '+18175550142', zip: '76052', sqft: 2400, beds: 4, estimate: { low: 2543, high: 2738 }, pageId: null, ...over });
const county: CountyHome = { account: '01234567', address: '1806 Prairie Rose Dr', city: 'Fort Worth', owner: 'Sample June', sqft: 2390, yearBuilt: 2013, pool: false, cityMatches: false };
const looked = (min: number, o: Partial<Opened> = {}): Opened => ({ t: NOW - min * 60_000, kind: 'page', key: 'rent', label: 'The rent', ...o });

const card = (over: Partial<Parameters<typeof LeadCard>[0]>) => renderToStaticMarkup(createElement(LeadCard, { name: 'June Sample', line: '', now: NOW, log: [looked(2)], children: null, ...over }));

describe('what a page is, and what is said about it', () => {
  it('says "Call now" only when it calls', () => {
    expect(card({ phone: '+18175550142' })).toMatch(/<a [^>]*href="tel:\+18175550142"[^>]*>.*Call now<\/a>/);
    expect(card({ phone: null })).toContain('Looking now');
    expect(card({ phone: null })).not.toContain('Call now');
    expect(card({ phone: '+18175550142', log: [looked(60)] })).not.toContain('Call now');
  });

  it('ends an open page on its last day, even when the screen is old', () => {
    expect(stateOf(page('a', { until: '2026-12-22T14:59:00Z' }), NOW)).toBe('expired');
    expect(stateOf(page('a'), NOW)).toBe('open');
    expect(stateOf(page('a', { status: 'draft', until: '2026-01-01T00:00:00Z' }), NOW)).toBe('draft');
  });

  it('says "send them this link" only when the link works', () => {
    for (const added of [false, true]) {
      expect(madeSay('June', 'open', added)).toContain('Send them this link');
      for (const s of ['draft', 'expired', 'closed'] as const) expect(madeSay('June', s, added)).not.toMatch(/send them this link|page is open/i);
    }
    expect(madeSay('June', 'draft', true)).toBe('The home was added. June’s page is a draft: only Westrom can see it. Check the prices, then open it.');
  });

  it('tells two pages of the same name apart, and says which is a draft', () => {
    expect(leadOption(page('a', { status: 'draft' }), NOW)).toBe('June Sample, 1806 Prairie Rose Dr (draft)');
    expect(leadOption(page('a'), NOW)).toBe('June Sample, 1806 Prairie Rose Dr');
  });

  it('calls the first screen "opened", and anything after it by name', () => {
    expect(noteFor([])).toBe('Not opened yet.');
    expect(noteFor([looked(5, { key: 'map', label: 'Opened the page' })])).toMatch(/^They opened the page and nothing in it yet/);
    expect(noteFor([looked(5, { key: 'map', label: 'Opened the page' }), looked(4, { key: 'start', label: 'Start' })])).toMatch(/Offer a date/);
  });
});

describe('when someone else changes a page', () => {
  it('sees a new home or price, but does not mind a new email', () => {
    const was = page('a');
    expect(samePage(was, page('a', { version: 2, email: 'june@example.com' }))).toBe(true);
    expect(samePage(was, page('a', { homes: [...was.homes, home('904 Quail Hollow Ln')] }))).toBe(false);
    expect(samePage(was, page('a', { homes: [home('1806 Prairie Rose Dr', { fast: { rentCents: 250_000, days: 20 } })] }))).toBe(false);
    expect(samePage(was, page('a', { status: 'closed' }))).toBe(false);
  });

  it('says what happened', () => {
    const was = page('a');
    expect(whatChanged(was, page('a', { homes: [...was.homes, home('904 Quail Hollow Ln')] }))).toContain('904 Quail Hollow Ln was added');
    expect(whatChanged(was, page('a', { homes: [home('1806 Prairie Rose Dr', { wait: { rentCents: 280_000, days: 35 } })] }))).toContain('the prices of 1806 Prairie Rose Dr changed');
    expect(whatChanged(page('a', { status: 'draft' }), was)).toContain('the page was opened');
    expect(whatChanged(was, undefined)).toContain('someone may have closed it');
    expect(whatChanged(was, page('a', { status: 'closed' }))).toContain('someone may have closed it');
  });

  it('sees a corrected home, and says which way it changed', () => {
    const was = page('a');
    const zip = page('a', { homes: [home('1806 Prairie Rose Dr', { zip: '76180' })] }), street = page('a', { homes: [home('12 Larkspur Ct')] });
    expect(samePage(was, zip)).toBe(false);
    expect(samePage(was, page('a', { homes: [home('1806 Prairie Rose Dr', { baths: 3 })] }))).toBe(false);
    expect(whatChanged(was, zip)).toBe('Someone changed this page just now: the facts of 1806 Prairie Rose Dr changed.');
    expect(whatChanged(was, street)).toContain('12 Larkspur Ct was added, 1806 Prairie Rose Dr was taken off');
  });

  it('starts a correction from every fact on the page, and knows which ones move the price', () => {
    const f = factsNow(home('1806 Prairie Rose Dr', { baths: 2.5 }));
    expect(f).toMatchObject({ address: '1806 Prairie Rose Dr', city: 'Haslet', zip: '76052', beds: '4', baths: '2.5', sqft: '2390', yearBuilt: '2013' });
    expect(priceFacts({ ...f, sqft: '2,390' })).toBe(priceFacts(f));
    for (const k of ['zip', 'sqft', 'beds'] as const) expect(priceFacts({ ...f, [k]: '5' })).not.toBe(priceFacts(f));
  });

  it('sends every home with the version, and opens in the same call', () => {
    const p = [{ fast: { rentCents: 265_000, days: 20 }, wait: { rentCents: 274_000, days: 35 } }, { fast: { rentCents: 199_000, days: 18 }, wait: { rentCents: 215_000, days: 33 } }];
    expect(pricesBody(7, p, true)).toEqual({ version: 7, status: 'open', prices: [{ index: 0, ...p[0] }, { index: 1, ...p[1] }] });
    expect(pricesBody(7, p, false)).not.toHaveProperty('status');
  });
});

describe('the list', () => {
  const quiet = page('quiet', { opened: [looked(600)] }), warm = page('warm', { opened: [looked(2)] }), draft = page('draft', { status: 'draft' }), fresh = page('fresh', { made: '2026-12-22T14:58:00Z' });
  it('puts who is looking now first, then drafts, then the newest', () => {
    expect(sorted([quiet, draft, fresh, warm], NOW).map((l) => l.id)).toEqual(['warm', 'draft', 'fresh', 'quiet']);
  });
  it('moves nothing while someone types', () => {
    expect(arrange([quiet, draft], [fresh, warm, draft, quiet], true, NOW).map((l) => l.id)).toEqual(['quiet', 'draft', 'fresh', 'warm']);
    expect(arrange([quiet, draft], [draft, quiet], false, NOW).map((l) => l.id)).toEqual(['draft', 'quiet']);
  });
});

describe('leads from the website', () => {
  it('shows a few that wait, and never hides one being worked on', () => {
    const news = ['a', 'b', 'c', 'd', 'e'].map((id) => web(id, id === 'a' ? { pageId: 'x' } : {}));
    expect(websiteLeads(news, [], false)).toMatchObject({ shown: [{ id: 'b' }, { id: 'c' }, { id: 'd' }], hidden: 2 });
    expect(websiteLeads(news, ['e'], false).shown.map((n) => n.id)).toEqual(['b', 'c', 'd', 'e']);
    expect(websiteLeads(news, [], true)).toMatchObject({ hidden: 0 });
    expect(websiteLeads([web('a', { pageId: 'x' })], [], false)).toEqual({ shown: [], hidden: 1 });
  });

  it('finds their page by its id, or by their email', () => {
    expect(pageOf(web('a', { pageId: 'p' }), [page('q'), page('p')])?.id).toBe('p');
    expect(pageOf(web('a'), [page('q', { email: 'June@Example.com' })])?.id).toBe('q');
    expect(pageOf(web('a', { email: null }), [page('q')])).toBeUndefined();
  });

  it('says only what they gave', () => {
    expect(websiteLine(web('a'))).toBe('ZIP 76052 · 2,400 sq ft · 4 bedrooms');
    expect(websiteLine(web('a', { zip: null, sqft: null, beds: 1 }))).toBe('1 bedroom');
    expect(phoneSay('+18175550142')).toBe('(817) 555-0142');
    expect(telOf('+1 (817) 555-0142')).toBe('tel:+18175550142');
  });

  it('makes a draft from a confirmed home with nothing typed twice', () => {
    const start = startPrices(web('a').estimate);
    expect(start).toEqual({ fast: { rentCents: 254_000, days: 20 }, wait: { rentCents: 274_000, days: 35 } });
    expect(draftOf(web('sub-1'), null, county, start)).toEqual({
      name: 'June Sample', email: 'june@example.com', submissionId: 'sub-1', draft: true,
      home: { address: '1806 Prairie Rose Dr', city: 'Fort Worth', zip: '76052', beds: 4, baths: null, sqft: 2390, yearBuilt: 2013, account: '01234567', ...start },
    });
  });

  it('asks a person when something is missing', () => {
    const start = startPrices(web('a').estimate);
    expect(draftOf(web('a', { zip: null }), null, county, start)).toBeNull();
    expect(draftOf(web('a', { name: null }), null, county, start)).toBeNull();
    expect(draftOf(web('a'), null, { ...county, city: null }, start)).toBeNull();
    expect(draftOf(web('a'), null, county, null)).toBeNull();
    expect(startPrices({ low: 2000, high: 2000 })!.wait.rentCents).toBe(201_000);
  });

  it('carries the website’s ZIP, price and bedrooms only to the home they told it about', () => {
    const other = { ...county, account: '2', address: '12 Larkspur Ct', sqft: 3370 }, from = web('a');
    expect(isTheirs(from, county, [county, other])).toBe(true);
    expect(isTheirs(from, other, [county, other])).toBe(false);
    // 5%: a rounded size is the same home, a room more is not.
    expect(isTheirs(web('a', { sqft: 1000 }), { ...county, sqft: 1050 }, [])).toBe(true);
    expect(isTheirs(web('a', { sqft: 1000 }), { ...county, sqft: 1051 }, [])).toBe(false);
    // Any doubt is a no: two of that size, a size not known, another ZIP typed by hand, nothing from the county.
    expect(isTheirs(from, county, [county, { ...other, sqft: 2420 }])).toBe(false);
    expect(isTheirs(web('a', { sqft: null }), county, [county])).toBe(false);
    expect(isTheirs(from, { ...county, sqft: null }, [county])).toBe(false);
    expect(isTheirs(from, county, [county], '76179')).toBe(false);
    expect(isTheirs(from, null, [])).toBe(false);

    expect(factsOf(null, other, from)).toMatchObject({ name: 'June Sample', email: 'june@example.com', zip: '', beds: '', sqft: '3370' });
    expect(readFacts(factsOf(null, other, from), true)).toMatchObject({ field: 'zip' });
    expect(whyNot(from, other)).toEqual({ said: 'They told the website 2,400 sq ft, and the county has 3,370 sq ft here. So this looks like another home: type its own ZIP and bedrooms.', ask: false });
    expect(whyNot(from, county).said).toMatch(/more than one home of about this size/);
    expect(whyNot(from, null)).toMatchObject({ ask: true });
    expect(webFacts(from)).toBe('ZIP 76052, 4 bedrooms and their estimate');
  });

  it('says there is a page already, and never hands out a draft’s link', () => {
    expect(alreadySay('June', 'open')).toContain('Send them this link');
    expect(alreadySay('June', 'draft')).toBe('Someone here made June’s page a moment ago, so nothing was made twice. Only Westrom can see it until it is opened.');
  });

  it('offers the email they gave with a question', () => {
    const log = [looked(9, { kind: 'fact', key: 'email', label: 'Answer them at june.b@example.com.' })];
    expect(offeredEmail(log, null)).toBe('june.b@example.com');
    expect(offeredEmail(log, 'June.B@example.com')).toBeNull();
    expect(offeredEmail([looked(9, { kind: 'fact', key: 'beds', label: 'Said 4 bedrooms' })], null)).toBeNull();
  });
});

describe('which home it is', () => {
  it('says so when the county has another city than the one typed', () => {
    expect(cityNote('Keller', county)).toBe('You typed Keller. The county has this one in Fort Worth.');
    expect(cityNote('Keller', { city: null, cityMatches: null })).toBe('You typed Keller. The county does not say the city.');
    expect(cityNote('Fort Worth', { city: 'Fort Worth', cityMatches: true })).toBeNull();
    expect(cityNote('', county)).toBeNull();
  });

  it('keeps the typed city for the page, not the county’s', () => {
    expect(factsOf({ address: '1806 Prairie Rose Dr', city: 'Haslet', zip: '76052' }, county).city).toBe('Haslet');
    expect(factsOf({ address: '1806 Prairie Rose Dr', city: '', zip: '76052' }, county).city).toBe('Fort Worth');
  });

  it('knows a home that is already on a page', () => {
    expect(pageWith([page('a')], { address: '1806 PRAIRIE ROSE DR.', zip: '76052' })?.id).toBe('a');
    expect(pageWith([page('a')], { address: '1806 Prairie Rose Dr', zip: '76179' })).toBeUndefined();
  });

  it('keeps what was typed when the county does not answer', () => {
    expect(typedPlace('77 Juniper Bend, Keller, TX 76248')).toEqual({ address: '77 Juniper Bend', city: 'Keller', zip: '76248' });
    expect(typedPlace('77 Juniper Bend')).toEqual({ address: '77 Juniper Bend', city: '', zip: '' });
    expect(withZip('77 Juniper Bend, Keller', '76248')).toBe('77 Juniper Bend, Keller, 76248');
    expect(withZip('77 Juniper Bend, Keller 76244', '76248')).toBe('77 Juniper Bend, Keller 76244');
  });
});

describe('what may be sent', () => {
  const ok = formOf({ rentCents: 265_000, days: 20 }, { rentCents: 274_000, days: 35 });
  it('reads prices as typed, and never sends another number than the one on screen', () => {
    expect(readPrices({ ...ok, fastRent: '$2,650' })).toEqual({ fast: { rentCents: 265_000, days: 20 }, wait: { rentCents: 274_000, days: 35 } });
    expect(readPrices({ ...ok, fastRent: '2655' })).toEqual({ field: 'fastRent', error: 'Rents go in steps of $10. Type 2650 or 2660.' });
    for (const [field, value] of [['fastRent', ''], ['fastRent', '26500'], ['fastRent', '-2650'], ['waitRent', '2650'], ['waitDays', '20'], ['fastDays', '20 days'], ['waitDays', '0'], ['waitRent', '27.40.0']] as const) {
      expect(readPrices({ ...ok, [field]: value })).toMatchObject({ field });
    }
  });

  it('asks again about a price far from the last one', () => {
    const p = (a: number, b: number) => ({ fast: { rentCents: a * 100, days: 20 }, wait: { rentCents: b * 100, days: 35 } });
    expect(oddPrice(p(2650, 2740), 265_000)).toBeNull();
    expect(oddPrice(p(12_650, 12_740), 265_000)).toContain('$12,650 a month is far from $2,650');
    expect(oddPrice(p(2650, 4740), null)).toContain('$4,740 is a lot more');
  });

  it('refuses a fact it cannot read instead of dropping it', () => {
    const f = { ...factsOf({ address: '1806 Prairie Rose Dr', city: 'Haslet', zip: '76052' }, county, web('a'), true), sqft: '2,390' };
    expect(readFacts(f, true)).toMatchObject({ sqft: 2390, beds: 4, baths: null });
    expect(readFacts({ ...f, beds: '4 or 5' }, true)).toMatchObject({ field: 'beds' });
    expect(readFacts({ ...f, sqft: '23' }, true)).toMatchObject({ field: 'sqft' });
    expect(readFacts({ ...f, zip: '7605' }, true)).toMatchObject({ field: 'zip' });
    expect(readFacts({ ...f, name: '' }, true)).toMatchObject({ field: 'name' });
    expect(readFacts({ ...f, name: '' }, false)).toMatchObject({ city: 'Haslet' });
    expect(readFacts({ ...f, email: 'june@' }, true)).toMatchObject({ field: 'email' });
  });
});

describe('adding a sales report and a video', () => {
  const report = { added: '2026-12-22' }, video = { site: 'loom' as const, id: 'x', added: '2026-12-20' };
  const act = (open: boolean): ExtraActions => ({ busy: false, open, onReport: async () => true, onVideo: async () => true, onRemove: async () => true });
  const shown = (p: Partial<Parameters<typeof LeadExtras>[0]>) => renderToStaticMarkup(createElement(LeadExtras, { name: 'June Sample', ...p })).replace(/<span class="mx-sr">[^<]*<\/span>/g, '');
  const doors = (html: string) => [...html.matchAll(/<(?:button|a) [^>]*>([^<]*)</g)].map((m) => m[1]);

  it('offers what fits the page', () => {
    expect(doors(shown({ act: act(true) }))).toEqual(['Add a sales report', 'Add a video']);
    expect(doors(shown({ act: act(true), report, video, see: '/x' }))).toEqual(['See it', 'Replace', 'Remove', 'Replace', 'Remove']);
    expect(shown({ act: act(true), report, video })).toMatch(/Added Dec 22, 2026.*Loom, added Dec 20, 2026/);
    // Closed: a file can still be deleted, nothing can be added. With nothing there, nothing shows.
    expect(doors(shown({ act: act(false), report }))).toEqual(['Remove']);
    expect(shown({ act: act(false) })).toBe('');
    // The demo shows them and changes nothing.
    expect(doors(shown({ report, video, see: '/demo/sales-report.pdf' }))).toEqual(['See it']);
  });

  it('checks the file before it is sent', async () => {
    expect(await checkReport(new Blob(['%PDF-1.7 x']))).toBeNull();
    expect(await checkReport(new Blob(['PK a Word file']))).toMatch(/not a PDF/);
    expect(await checkReport(new Blob([new Uint8Array(MAX_REPORT + 1)]))).toMatch(/10 MB at most/);
  });

  it('takes a link that looks like a video, and leaves the rest to the API', () => {
    for (const ok of ['https://www.loom.com/share/abc', 'youtu.be/abc', ' https://vimeo.com/1 ']) expect(readsAsVideo(ok)).toBe(true);
    for (const bad of ['', 'loom', 'https://evil.example/loom.com/x', 'https://loom.com.evil.example/x', 'javascript:alert(1)']) expect(readsAsVideo(bad)).toBe(false);
  });

  it('says the lead sees it only when they do, and what someone else did meanwhile', () => {
    expect(extraSay('June', 'report', 'on', 'open')).toBe('The sales report is on June’s page.');
    for (const s of ['draft', 'expired'] as const) expect(extraSay('June', 'video', 'on', s)).toBe('The video is added. June sees it once the page is open.');
    expect(extraSay('June', 'report', 'off', 'open')).toBe('The sales report is deleted.');
    expect(whatChanged(page('a'), page('a', { report }))).toContain('the sales report was added');
    expect(whatChanged(page('a', { report, video }), page('a', { report }))).toContain('the video was removed');
    // A price form open meanwhile keeps what was typed: the homes and prices are the same.
    expect(samePage(page('a'), page('a', { report }))).toBe(true);
  });
});

describe('where a lead stands', () => {
  const at = (stage: string, state: string) => stageWord({ stage, state, lastContact: null, link: null });
  it("uses Jon's words for LeadSimple's stages", () => {
    expect([at('New Lead', 'active'), at('Working', 'active'), at('Working - Slow Burn Lead', 'active'), at('New Client', 'won'), at('Lost - Pricing', 'lost')]).toEqual(['New Lead', 'Working', 'Slow burn', 'Signed', 'Lost - Pricing']);
  });
  it('asks a rent only for a whole address', () => {
    const f = { address: '9 Sample Rd', city: 'Fort Worth', zip: '76137', beds: '3', baths: '', sqft: '1,500' };
    expect(rentAsk(f)).toEqual({ address: '9 Sample Rd', city: 'Fort Worth', zip: '76137', beds: '3', baths: null, sqft: '1500' });
    for (const x of [{ address: '9 Sa' }, { city: '' }, { zip: '7613' }, { beds: '' }]) expect(rentAsk({ ...f, ...x }), JSON.stringify(x)).toBeNull();
  });
});
