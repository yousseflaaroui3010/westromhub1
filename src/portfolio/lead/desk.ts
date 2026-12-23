import { money } from '../ui';
import type { Opened, Speed, VideoSite } from './lead';

/*
 * The thinking behind Westrom's desk (LeadsDesk.tsx): what state a page is in,
 * what to say about it, and what may be sent. No screen here, so all of it is
 * tested in desk.test.ts.
 */

export interface Place { address: string; city: string; zip: string }
export interface CountyHome { account: string; address: string; city: string | null; owner: string; sqft: number | null; yearBuilt: number | null; pool: boolean | null; cityMatches: boolean | null }
/** `place` is null when the search was by owner. 'found' is one certain home; anything less is 'several' and a person confirms. */
export interface Look { place: Place | null; countySays: 'found' | 'several' | 'none' | 'off'; homes: CountyHome[] }
export interface Prices { fast: Speed | null; wait: Speed | null; nearby: { street: string; rentCents: number; sqft: number | null; beds: number | null }[] }
export interface Sheet { owner: string | null; ownerAddress: string | null; livesThere: boolean | null; homestead: boolean | null; deed: string | null; account?: string | null; otherCount: number | null; others: string[] }
/** Where a lead stands in LeadSimple. Null: no lead there now has this email. Left out: not known now. */
export interface LeadStage { stage: string; state: string | null; lastContact: string | null; link: string | null }
export interface PlatformRent { cents: number; lowCents: number; highCents: number; homes: number }
export type State = 'draft' | 'open' | 'expired' | 'closed';
export interface LeadHomeRow extends Place { beds: number | null; baths: number | null; pool: boolean | null; sqft: number | null; yearBuilt: number | null; valueCents: number | null; fast: Speed; wait: Speed; nearby: number; sheet: Sheet | null; questions: string[] }
export interface LeadRow { stage?: LeadStage | null; id: string; token: string; version: number; name: string; email: string | null; status: State; made?: string; until: string; opened: Opened[]; homes: LeadHomeRow[]; /** What staff added themselves, and the day. */ report?: { added: string } | null; video?: { site: VideoSite; id: string; added: string } | null }
/** Someone who used the website's rent form. The estimate is what the website told them, in dollars. */
export interface NewLead { stage?: LeadStage | null; id: string; at: string; name: string | null; email: string | null; phone: string | null; zip: string | null; sqft: number | null; beds: number | string | null; estimate: { low: number; high: number } | null; pageId: string | null }

/* ---------------- Where they stand in LeadSimple ---------------- */

/** LeadSimple's stage in Jon's words: "Slow burn", "Signed". Any other as it is there. */
export function stageWord(s: LeadStage): string {
  if (/slow burn/i.test(s.stage)) return 'Slow burn';
  return s.state === 'won' ? 'Signed' : s.stage;
}
/** Asks the staff platform its rent only for a whole address: a half-typed one would be looked up on the map. */
export const rentAsk = (f: Pick<Facts, 'address' | 'city' | 'zip' | 'beds' | 'baths' | 'sqft'>) =>
  (/^\d+\s+\S+\s+\S+/.test(f.address.trim()) && f.city.trim().length > 2 && /^\d{5}$/.test(f.zip.trim()) && f.beds.trim() !== ''
    ? { address: f.address.trim(), city: f.city.trim(), zip: f.zip.trim(), beds: f.beds.trim(), baths: f.baths.trim() || null, sqft: f.sqft.replace(/,/g, '').trim() || null } : null);

/* ---------------- The state of a page ---------------- */

/** A page left on screen past its last day has ended, whatever the last answer said. */
export const stateOf = (l: Pick<LeadRow, 'status' | 'until'>, now: number): State => (l.status === 'open' && Date.parse(l.until) < now ? 'expired' : l.status);
export const STATE_WORD: Record<State, string | undefined> = { draft: 'Draft', open: undefined, expired: 'Link ended', closed: 'Closed' };

/** What to say once a page was made, opened, or got a home. Only an open page has a link that works, so only then "send it". */
export function madeSay(name: string, state: State, added = false): string {
  const first = added ? 'The home was added. ' : '';
  if (state === 'open') return `${first}${name}’s page is open. Send them this link.`;
  if (state === 'draft') return `${first}${name}’s page is a draft: only Westrom can see it. Check the prices, then open it.`;
  if (state === 'expired') return `${first}The link to ${name}’s page has ended. Check the prices and open it again before you send it.`;
  return `${first}${name}’s page is closed. Open it again before you send it.`;
}

/** Two people, one website lead: nothing is made twice. */
export const alreadySay = (name: string, state: State) => `Someone here made ${name}’s page a moment ago, so nothing was made twice. ${state === 'open' ? 'It is open. Send them this link.' : 'Only Westrom can see it until it is opened.'}`;

const homeKey = (h: { address: string; zip: string }) => `${h.address.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} ${h.zip}`;
const streetOf = (h: { address: string }) => homeKey({ address: h.address, zip: '' });
const priceKey = (h: LeadHomeRow) => JSON.stringify([h.fast.rentCents, h.fast.days, h.wait.rentCents, h.wait.days]);
const factKey = (h: LeadHomeRow) => JSON.stringify([homeKey(h), h.city, h.beds, h.baths, h.sqft, h.yearBuilt]);
/** The same homes, facts and prices in the same state: what a person checked before is still what is there. */
export const samePage = (a: LeadRow, b: LeadRow) => a.status === b.status && a.homes.length === b.homes.length && a.homes.every((h, i) => priceKey(h) === priceKey(b.homes[i]) && factKey(h) === factKey(b.homes[i]));

/** What someone else did to a page while it was on this screen. */
export function whatChanged(before: LeadRow, after: LeadRow | undefined): string {
  if (!after || (after.status === 'closed' && before.status !== 'closed')) return `${before.name}’s page is no longer open here: someone may have closed it.`;
  const was = new Map(before.homes.map((h) => [streetOf(h), h]));
  const added = after.homes.filter((h) => !was.has(streetOf(h)));
  const off = before.homes.filter((h) => !after.homes.some((x) => streetOf(x) === streetOf(h)));
  const other = (key: (h: LeadHomeRow) => string) => after.homes.filter((h) => { const w = was.get(streetOf(h)); return w && key(w) !== key(h); });
  const priced = other(priceKey), facts = other(factKey);
  const said = [
    before.status !== after.status && (after.status === 'open' ? 'the page was opened' : after.status === 'expired' ? 'the link ended' : 'the page is a draft again'),
    added.length > 0 && `${added.map((h) => h.address).join(' and ')} was added`,
    off.length > 0 && `${off.map((h) => h.address).join(' and ')} was taken off`,
    facts.length > 0 && `the facts of ${facts.map((h) => h.address).join(' and ')} changed`,
    priced.length > 0 && `the prices of ${priced.map((h) => h.address).join(' and ')} changed`,
    before.email !== after.email && 'their email changed',
    before.report?.added !== after.report?.added && `the sales report was ${after.report ? before.report ? 'replaced' : 'added' : 'removed'}`,
    before.video?.id !== after.video?.id && `the video was ${after.video ? before.video ? 'replaced' : 'added' : 'removed'}`,
  ].filter(Boolean);
  return said.length ? `Someone changed this page just now: ${said.join(', ')}.` : 'Someone changed this page just now.';
}

/* ---------------- The list ---------------- */

const lastLook = (l: LeadRow) => l.opened.at(-1)?.t ?? 0;
export const WARM_MS = 10 * 60_000;
/** Who is looking right now, then what still waits for us, then the newest. */
export function sorted(leads: LeadRow[], now: number): LeadRow[] {
  const rank = (l: LeadRow) => (l.status === 'open' && now - lastLook(l) < WARM_MS ? 0 : l.status === 'draft' ? 1 : 2);
  const last = (l: LeadRow) => Math.max(lastLook(l), Date.parse(l.made ?? '') || 0);
  return [...leads].sort((a, b) => rank(a) - rank(b) || last(b) - last(a));
}
/** While someone types in the list nothing moves under their finger: known cards keep their place, new ones wait at the end. */
export function arrange(prev: LeadRow[] | null, fresh: LeadRow[], typing: boolean, now: number): LeadRow[] {
  if (!typing || !prev) return sorted(fresh, now);
  const at = new Map(prev.map((l, i) => [l.id, i]));
  return [...fresh].sort((a, b) => (at.get(a.id) ?? prev.length) - (at.get(b.id) ?? prev.length));
}

/* ---------------- From the website ---------------- */

const mail = (e: string | null | undefined) => (e ?? '').trim().toLowerCase();
/** The page made from this lead, or one that already has their email. */
export const pageOf = (n: NewLead, leads: LeadRow[]) => leads.find((l) => l.id === n.pageId) ?? leads.find((l) => !!mail(l.email) && mail(l.email) === mail(n.email));
/** Those without a page first. At most `max` on screen, but never hide one that is being worked on. */
export function websiteLeads(news: NewLead[], working: string[], all: boolean, max = 3): { shown: NewLead[]; hidden: number } {
  const list = [...news.filter((n) => !n.pageId), ...news.filter((n) => n.pageId)];
  const waiting = news.filter((n) => !n.pageId).length;
  const shown = all ? list : list.filter((n, i) => working.includes(n.id) || i < Math.min(max, waiting));
  return { shown, hidden: list.length - shown.length };
}
/** "76052 · 2,390 sq ft · 4 bedrooms": only what they gave. */
export const websiteLine = (n: NewLead) => [n.zip && `ZIP ${n.zip}`, n.sqft && `${n.sqft.toLocaleString('en-US')} sq ft`, n.beds !== null && n.beds !== '' && `${n.beds} bedroom${String(n.beds) === '1' ? '' : 's'}`].filter(Boolean).join(' · ');
export const phoneSay = (p: string) => { const d = p.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };
export const telOf = (p: string) => `tel:${p.trim().startsWith('+') ? '+' : ''}${p.replace(/\D/g, '')}`;

/**
 * Is this the home the person told the website about? The website asked for no
 * street, only a ZIP and a size, so the size is the only thing that can tell.
 * People round to the nearest hundred, so they are up to 50 sq ft off: 5% covers
 * that from 1,000 sq ft up. Two homes within it, a size nobody gave, or another
 * ZIP typed by hand leave a doubt, and a doubt is a no: the lead would read
 * another home's ZIP and price.
 */
export const SAME_SIZE = 0.05;
const near = (from: NewLead, h: Pick<CountyHome, 'sqft'>) => !!from.sqft && !!h.sqft && Math.abs(h.sqft - from.sqft) <= from.sqft * SAME_SIZE;
export const isTheirs = (from: NewLead, home: CountyHome | null, offered: CountyHome[], typedZip = '') =>
  !!home && near(from, home) && (!typedZip || typedZip === from.zip) && offered.filter((h) => near(from, h)).length <= 1;
/** "ZIP 76052, 4 bedrooms and their estimate" */
export const webFacts = (n: NewLead) => [n.zip && `ZIP ${n.zip}`, n.beds !== null && n.beds !== '' && `${n.beds} bedrooms`, n.estimate && 'their estimate'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
/** Why the website's ZIP, bedrooms and price were not carried over. `ask`: nothing says it is another home, so a person may say it is the same. */
export function whyNot(from: NewLead, home: CountyHome | null): { said: string; ask: boolean } {
  const sq = (n: number) => `${n.toLocaleString('en-US')} sq ft`;
  if (home?.sqft && from.sqft && !near(from, home)) return { said: `They told the website ${sq(from.sqft)}, and the county has ${sq(home.sqft)} here. So this looks like another home: type its own ZIP and bedrooms.`, ask: false };
  return { said: `${home?.sqft && from.sqft ? 'They have more than one home of about this size' : 'We cannot tell by the size'}, so check that this is the home they told the website about.`, ask: !!(from.zip || from.beds || from.estimate) };
}

/** An email they gave with a question, when it is not the one we have. */
export function offeredEmail(log: Opened[], have: string | null): string | null {
  const got = log.filter((o) => o.kind === 'fact' && o.key === 'email').at(-1)?.label.match(/[^\s@<>:,;“”"']+@[^\s@<>,;“”"']+\.[a-z]{2,}/i)?.[0] ?? null;
  return got && mail(got) !== mail(have) ? got : null;
}

/* ---------------- The home ---------------- */

/** What was typed, in parts, as far as it goes: for typing the rest by hand when the county does not answer. */
export function typedPlace(text: string): Place {
  const t = text.replace(/\s+/g, ' ').trim();
  const zip = t.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? '';
  const rest = (zip ? t.replace(/\b\d{5}(?:-\d{4})?\s*$/, '') : t).replace(/[,\s]+$/, '').replace(/[,\s]+(?:TX|Texas)$/i, '');
  const parts = rest.split(',').map((x) => x.trim()).filter(Boolean);
  return { address: parts[0] ?? '', city: parts.length > 1 ? parts[parts.length - 1] : '', zip };
}
/** The website already asked for the ZIP: nobody types it again. */
export const withZip = (text: string, zip: string | null | undefined) => (zip && !typedPlace(text).zip ? `${text.trim().replace(/,$/, '')}, ${zip}` : text.trim());

/** Said out loud when the county has the home in another city than the one typed. */
export function cityNote(typed: string, home: Pick<CountyHome, 'city' | 'cityMatches'>): string | null {
  if (!typed || home.cityMatches === true) return null;
  if (!home.city) return `You typed ${typed}. The county does not say the city.`;
  return home.city.toLowerCase() === typed.toLowerCase() ? null : `You typed ${typed}. The county has this one in ${home.city}.`;
}
/** The page that already has this home. */
export const pageWith = (leads: LeadRow[], h: { address: string; zip: string }) => leads.find((l) => l.homes.some((x) => homeKey(x) === homeKey(h)));

/* ---------------- The two prices ---------------- */

export interface PriceForm { fastRent: string; fastDays: string; waitRent: string; waitDays: string }
export const FAST_DAYS = 20, WAIT_DAYS = 35;
const dollars = (cents: number) => String(Math.round(cents / 100));
export const formOf = (fast: Speed, wait: Speed): PriceForm => ({ fastRent: dollars(fast.rentCents), fastDays: String(fast.days), waitRent: dollars(wait.rentCents), waitDays: String(wait.days) });
/** What the website told them, as a start: whole tens, the patient price always higher. */
export function startPrices(e: NewLead['estimate']): { fast: Speed; wait: Speed } | null {
  if (!e || !(e.low > 0) || !(e.high > 0)) return null;
  const tens = (n: number) => Math.round(n / 10) * 1000;
  const low = tens(Math.min(e.low, e.high));
  return { fast: { rentCents: low, days: FAST_DAYS }, wait: { rentCents: Math.max(tens(Math.max(e.low, e.high)), low + 1000), days: WAIT_DAYS } };
}

const plain = (s: string) => s.trim().replace(/^\$/, '').replace(/,(?=\d{3}(\D|$))/g, '');
const whole = (s: string) => (/^\d+(\.0+)?$/.test(plain(s)) ? Number(plain(s)) : NaN);
export type Wrong<F extends string> = { field: F; error: string };
export function readPrices(f: PriceForm): { fast: Speed; wait: Speed } | Wrong<keyof PriceForm> {
  const n = { fastRent: whole(f.fastRent), fastDays: whole(f.fastDays), waitRent: whole(f.waitRent), waitDays: whole(f.waitDays) };
  for (const field of ['fastRent', 'waitRent'] as const) {
    if (!(n[field] >= 300 && n[field] <= 20_000)) return { field, error: 'Type the rent for a month in dollars, from 300 to 20,000. Like 2650.' };
    // The page works in whole tens. It must never show another rent than the one typed.
    if (n[field] % 10) return { field, error: `Rents go in steps of $10. Type ${Math.floor(n[field] / 10) * 10} or ${Math.ceil(n[field] / 10) * 10}.` };
  }
  for (const field of ['fastDays', 'waitDays'] as const) if (!(n[field] >= 1 && n[field] <= 365)) return { field, error: 'Type the days as a number from 1 to 365.' };
  if (n.waitRent <= n.fastRent) return { field: 'waitRent', error: `“Wait for more” must be more than ${money(n.fastRent * 100)}.` };
  if (n.waitDays <= n.fastDays) return { field: 'waitDays', error: `“Wait for more” must take longer than ${n.fastDays} days.` };
  return { fast: { rentCents: n.fastRent * 100, days: n.fastDays }, wait: { rentCents: n.waitRent * 100, days: n.waitDays } };
}
/** A slip of the finger ("12650") is allowed, but only after a second look. `near`: the price before, or what homes nearby rent for. */
export function oddPrice(p: { fast: Speed; wait: Speed }, near: number | null): string | null {
  const far = near ? [p.fast, p.wait].find((s) => s.rentCents > near * 1.5 || s.rentCents < near / 1.5) : undefined;
  if (far) return `${money(far.rentCents)} a month is far from ${money(near!)}.`;
  return p.wait.rentCents > p.fast.rentCents * 1.3 ? `${money(p.wait.rentCents)} is a lot more than ${money(p.fast.rentCents)}.` : null;
}
export const middle = (n: number[]) => (n.length ? [...n].sort((a, b) => a - b)[Math.floor((n.length - 1) / 2)] : null);

/* ---------------- A sales report and a video ---------------- */

export const SITE_NAME: Record<VideoSite, string> = { loom: 'Loom', youtube: 'YouTube', vimeo: 'Vimeo' };
export const MAX_REPORT = 10 * 1024 * 1024;
/** Why a file cannot be the report, before it is sent; the API checks again. */
export async function checkReport(f: Blob): Promise<string | null> {
  if (f.size > MAX_REPORT) return `That file is ${(f.size / 1024 / 1024).toFixed(1)} MB. A report can be 10 MB at most.`;
  return await f.slice(0, 5).text() === '%PDF-' ? null : 'That file is not a PDF. Save the report as a PDF, then add it.';
}
/** Good enough to send: the API reads the link itself and has the last word. */
export const readsAsVideo = (link: string) => /^(https?:\/\/)?([\w-]+\.)?(loom\.com|youtu\.be|youtube\.com|youtube-nocookie\.com|vimeo\.com)\/\S+$/i.test(link.trim());
/** What to say after: the lead sees it only on an open page. */
export function extraSay(name: string, what: 'report' | 'video', did: 'on' | 'off', state: State): string {
  const it = what === 'report' ? 'The sales report' : 'The video';
  if (did === 'off') return what === 'report' ? `${it} is deleted.` : `${it} is off the page.`;
  return state === 'open' ? `${it} is on ${name}’s page.` : `${it} is added. ${name} sees it once the page is open.`;
}

/* ---------------- What is sent ---------------- */

export interface Facts { name: string; email: string; address: string; city: string; zip: string; beds: string; baths: string; sqft: string; yearBuilt: string }
/** The form of a home, checked here: the API drops a number it cannot read, and a lost bedroom count is a wrong page. */
export function readFacts(f: Facts, isNew: boolean): { address: string; city: string; zip: string; beds: number | null; baths: number | null; sqft: number | null; yearBuilt: number | null } | Wrong<keyof Facts> {
  if (isNew && f.name.trim().length < 2) return { field: 'name', error: 'Type their name.' };
  if (isNew && f.email.trim() && !isEmail(f.email)) return { field: 'email', error: 'Check the email. It looks like name@example.com.' };
  if (!/^\d+\S*\s+\S/.test(f.address.trim())) return { field: 'address', error: 'Type the house number and the street.' };
  if (!f.city.trim()) return { field: 'city', error: 'Type the city they get their mail in.' };
  if (!/^\d{5}$/.test(f.zip.trim())) return { field: 'zip', error: 'Type the ZIP: five numbers.' };
  const limits = { beds: [0, 20, 'Type the bedrooms as a number, like 3.'], baths: [0, 20, 'Type the baths as a number, like 2.5.'], sqft: [200, 20_000, 'Type the size as a number from 200 to 20,000.'], yearBuilt: [1800, 2100, 'Type the year, like 2004.'] } as const;
  const out = { beds: null, baths: null, sqft: null, yearBuilt: null } as Record<keyof typeof limits, number | null>;
  for (const field of ['beds', 'baths', 'sqft', 'yearBuilt'] as const) {
    if (!f[field].trim()) continue;
    const n = Number(plain(f[field])), [lo, hi, error] = limits[field];
    if (!(n >= lo && n <= hi)) return { field, error };
    out[field] = n;
  }
  return { address: f.address.trim(), city: f.city.trim(), zip: f.zip.trim(), ...out };
}
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/** Everything known about a home, from the county and what was typed. What the website asked about it is used only for `theirs`. */
export function factsOf(place: Place | null, home: CountyHome | null, from?: NewLead, theirs = false): Facts {
  const web = theirs ? from : undefined;
  const s = (v: number | string | null | undefined) => (v === null || v === undefined ? '' : String(v));
  return {
    name: from?.name ?? '', email: from?.email ?? '', address: home?.address ?? place?.address ?? '',
    // The city they get mail in is the one typed; the county's own city is often another.
    city: place?.city || home?.city || '', zip: place?.zip || web?.zip || '',
    beds: s(web?.beds).replace('+', ''), baths: '', sqft: s(home?.sqft ?? web?.sqft), yearBuilt: s(home?.yearBuilt),
  };
}
/** The facts on a page now, to correct them. */
export const factsNow = (h: LeadHomeRow): Facts => {
  const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  return { name: '', email: '', address: h.address, city: h.city, zip: h.zip, beds: s(h.beds), baths: s(h.baths), sqft: s(h.sqft), yearBuilt: s(h.yearBuilt) };
};
/** The suggestion depends on these three only. */
export const priceFacts = (f: Pick<Facts, 'zip' | 'sqft' | 'beds'>) => [f.zip, plain(f.sqft), plain(f.beds)].join('|');
/** A draft from a website lead and the home they told us about, or null when a person has to type something first. */
export function draftOf(from: NewLead, place: Place | null, home: CountyHome, start: { fast: Speed; wait: Speed } | null) {
  const f = factsOf(place, home, from, true), read = readFacts(f, true);
  return 'error' in read || !start ? null
    : { name: f.name.trim(), email: f.email.trim(), submissionId: from.id, draft: true, home: { ...read, account: home.account, ...start } };
}
/** Opening again, saving prices: always every home, at the version on screen. */
export const pricesBody = (version: number, prices: { fast: Speed; wait: Speed }[], open: boolean) => ({ version, prices: prices.map((p, index) => ({ index, fast: p.fast, wait: p.wait })), ...(open ? { status: 'open' } : {}) });

export const leadOption = (l: LeadRow, now: number) => `${l.name}, ${l.homes[0]?.address ?? ''}${STATE_WORD[stateOf(l, now)] ? ` (${STATE_WORD[stateOf(l, now)]!.toLowerCase()})` : ''}`;
