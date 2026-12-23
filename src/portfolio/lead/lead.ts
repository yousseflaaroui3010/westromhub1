import type { Home } from '../data';
import type { AskTopic } from '../map/TeamArea';
import type { Nearby } from '../near';
import { fmtDate } from '../ui';

/*
 * A lead's page: what a home would rent for,
 * what the owner would keep, the papers, the team and the answers, on the same
 * map current owners use. What the lead opens is recorded, so the call back
 * starts from what they care about.
 *
 * LEADS are the demo's invented homes and people; a real lead's facts come from
 * the API (LeadPage.tsx) in the same shape.
 *
 * Every price, promise and answer here comes from one of the 12 papers of Jon's
 * "Sample Documents" email (read in December 2026), and says which one. What no
 * paper says goes to a person.
 */

const $ = (n: number) => Math.round(n * 100);

export interface Speed { rentCents: number; days: number }
/** Null: not known, so not shown. */
export interface LeadHome { home: Home; ownedSince: number | null; countyValueCents: number | null; stories: number | null; pool: boolean | null; fast: Speed; wait: Speed; nearby: Nearby[]; /** The street picture, when there may be one. */ photo?: string }
export type VideoSite = 'loom' | 'youtube' | 'vimeo';
export interface Video { site: VideoSite; id: string; hash: string | null }
/** `report`: the sales report staff made for this lead, and where it opens. `video`: 'sample' in the demo, which has none to play. */
export interface Lead { key: string; name: string; first: string; homes: LeadHome[]; report?: { added: string; href: string } | null; video?: Video | 'sample' | null }

/** The player's address, written by us from the video's number. The web server allows these three and no other (nginx.conf.template). Nothing starts by itself. */
export function playerOf(v: Video): string {
  const id = encodeURIComponent(v.id);
  if (v.site === 'loom') return `https://www.loom.com/embed/${id}`;
  if (v.site === 'youtube') return `https://www.youtube-nocookie.com/embed/${id}`;
  return `https://player.vimeo.com/video/${id}?dnt=1${v.hash ? `&h=${encodeURIComponent(v.hash)}` : ''}`;
}

const near = (rows: [number, number, number, number][]): Nearby[] => rows.map(([days, rent, sqft, beds]) => ({ days, rentCents: $(rent), sqft, beds }));
const home = (h: Pick<Home, 'id' | 'address' | 'city' | 'zip' | 'style' | 'palette' | 'beds' | 'baths' | 'sqft' | 'yearBuilt'>, rent: number): Home => ({
  ...h, county: 'Tarrant', hoa: null, marketLowCents: null, marketHighCents: null, workOrders: [],
  units: [{ label: null, status: 'vacant', rentCents: $(rent), lease: null, payments: [] }],
});

export const LEADS: Lead[] = [
  {
    key: 'priya', name: 'Priya Shah', first: 'Priya', report: { added: '2026-11-13', href: '/demo/sales-report.pdf' }, video: 'sample', homes: [
      {
        home: home({ id: 'lead-a', address: '1806 Prairie Rose Dr', city: 'Haslet', zip: '76052', style: 'twostory', palette: 3, beds: 4, baths: 2.5, sqft: 2390, yearBuilt: 2013 }, 2650),
        ownedSince: 2016, countyValueCents: $(398_400), stories: 2, pool: false,
        fast: { rentCents: $(2650), days: 20 }, wait: { rentCents: $(2740), days: 35 },
        nearby: near([[9, 2575, 2210, 4], [14, 2620, 2305, 4], [19, 2650, 2390, 4], [23, 2645, 2340, 3], [27, 2710, 2450, 4], [34, 2725, 2480, 4], [41, 2760, 2560, 4], [46, 2795, 2615, 5]]),
      },
      {
        home: home({ id: 'lead-b', address: '904 Quail Hollow Ln', city: 'Fort Worth', zip: '76179', style: 'ranch', palette: 1, beds: 3, baths: 2, sqft: 1610, yearBuilt: 1998 }, 1990),
        ownedSince: 2021, countyValueCents: $(271_900), stories: 1, pool: false,
        fast: { rentCents: $(1990), days: 18 }, wait: { rentCents: $(2150), days: 33 },
        nearby: near([[8, 1925, 1490, 3], [13, 1975, 1560, 3], [17, 1990, 1610, 3], [22, 2050, 1655, 3], [28, 2110, 1720, 3], [33, 2145, 1780, 4], [42, 2195, 1840, 4]]),
      },
    ],
  },
  {
    key: 'marcus', name: 'Marcus Reed', first: 'Marcus', homes: [
      {
        home: home({ id: 'lead-c', address: '77 Juniper Bend', city: 'Keller', zip: '76248', style: 'cottage', palette: 2, beds: 3, baths: 2, sqft: 1985, yearBuilt: 2004 }, 2390),
        ownedSince: 2009, countyValueCents: $(356_200), stories: 1, pool: true,
        fast: { rentCents: $(2390), days: 21 }, wait: { rentCents: $(2450), days: 36 },
        nearby: near([[11, 2310, 1850, 3], [16, 2375, 1960, 3], [22, 2400, 1985, 3], [29, 2425, 2040, 3], [37, 2455, 2110, 4], [45, 2480, 2150, 4]]),
      },
    ],
  },
];
/** ?as= names a lead too (?as=marcus), not only ?as=priya&lead=marcus. */
export const isLead = (key: string | null) => LEADS.some((l) => l.key === key);
export const leadBy = (key: string | null) => LEADS.find((l) => l.key === key) ?? LEADS[0];

/** A typed address, matched to the demo's invented homes only: it never makes up facts for a real one. */
export function findAddress(q: string): { lead: Lead; index: number } | null {
  const t = q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (t.length < 3) return null;
  for (const lead of LEADS) {
    const index = lead.homes.findIndex((h) => h.home.address.toLowerCase().startsWith(t) || t.startsWith(h.home.address.toLowerCase()));
    if (index >= 0) return { lead, index };
  }
  return null;
}

/* ---------------- The rent, at two speeds ---------------- */

/** Whole tens, so 10% of it is whole dollars. 0 leases fastest, 1 holds out for the most: rent and days move together between the two. */
export function at(h: LeadHome, t: number): Speed {
  const k = Math.min(1, Math.max(0, t));
  const mix = (a: number, b: number) => a + (b - a) * k;
  return { rentCents: Math.round(mix(h.fast.rentCents, h.wait.rentCents) / 1000) * 1000, days: Math.round(mix(h.fast.days, h.wait.days)) };
}
/** What to call the price they are looking at. The page starts at the fast one, like its headline. */
export const priceName = (t: number) => (t === 0 ? 'our estimate to rent it fast' : t === 1 ? 'our estimate if you wait for more' : 'a price in between');
/** Rent collected in the first 12 months, the empty days taken off. Whole dollars, so what is shown adds up. */
export const firstYear = (s: Speed) => Math.round((s.rentCents * 12 * (365 - s.days)) / 36_500) * 100;

export interface Compared {
  /** Which makes more in the first year, and by how much. */
  better: 'fast' | 'wait';
  byCents: number;
  /** Rent lost while waiting longer. */
  costCents: number;
  /** Months the higher rent needs to win that back. */
  monthsBack: number;
}
export function compare(h: LeadHome): Compared {
  const [a, b] = [firstYear(h.fast), firstYear(h.wait)];
  const costCents = Math.round((h.fast.rentCents * 12 * (h.wait.days - h.fast.days)) / 36_500) * 100;
  return { better: b > a ? 'wait' : 'fast', byCents: Math.abs(b - a), costCents, monthsBack: Math.ceil(costCents / (h.wait.rentCents - h.fast.rentCents)) };
}

/* ---------------- What the owner keeps ---------------- */

/** The management agreement, parts 4, 5, 7 and 20. */
export const PLAN = { feeRate: 0.1, minimumCents: $(135), setUpCents: $(179), newLeaseRate: 0.75, renewalCents: $(225), repairLimitCents: $(350), reserveCents: $(350) };
export function month(rentCents: number, repairCents = 0) {
  const feeCents = Math.max(PLAN.minimumCents, Math.round(rentCents * PLAN.feeRate));
  return { inCents: rentCents, feeCents, repairCents, keepCents: rentCents - feeCents - repairCents };
}

/* ---------------- The papers ---------------- */

export interface Paper { key: string; name: string; line: string; first?: boolean; pages?: number; href: string }
const link = (id: string) => `https://links.gogoodjuju.com/l/${id}`;
/**
 * The documents of Jon's "Sample Documents" email, in its order. The links are
 * that email's own (GoHighLevel): a new version there is the one that opens
 * here. No sign-in is needed for any of them.
 */
export const PAPERS: Paper[] = [
  { key: 'agreement', name: 'Management agreement', line: 'A sample of what you would sign. Month to month.', first: true, pages: 14, href: link('rC3tmcDpl') },
  { key: 'handbook', name: 'Resident handbook', line: 'The guide for the people who rent from us.', first: true, href: link('ZCrDWRDBgC') },
  { key: 'guarantees', name: 'Our guarantees', line: 'Six promises on one page.', first: true, pages: 1, href: link('dfIUJ2aJNq') },
  { key: 'lease', name: 'Sample lease', line: 'What your tenant signs.', pages: 17, href: link('gCIbfIs3t') },
  { key: 'evaluation', name: 'Sample inspection', line: 'A real move-out report, room by room.', pages: 95, href: link('xugk2-oGr1') },
  { key: 'screening', name: 'How we screen tenants', line: 'Credit, income, rental history, background.', pages: 1, href: link('aMygAt95YO') },
  { key: 'petguarantee', name: 'Pet guarantee', line: 'What covers you if an approved pet does damage.', pages: 1, href: link('pCcZ33goq') },
  { key: 'pets', name: 'Pet screening', line: 'How pets are checked first.', pages: 1, href: link('iHPqa86l8X') },
  { key: 'animals', name: 'Assistance animals', line: 'What the law asks of a landlord.', pages: 3, href: link('7xfZhZe_BT') },
  { key: 'access', name: 'Showing an empty home', line: 'Your OK for visits without an agent.', pages: 1, href: link('OHrwNTa4PT') },
  { key: 'benefits', name: 'Resident benefits', line: 'What your tenant gets with the lease.', pages: 2, href: link('R4bOOXo2_8') },
  { key: 'brochure', name: 'Our brochure', line: 'Westrom Group on one page.', pages: 1, href: link('IfwESdmO0t') },
];

/** The report staff added for them, as one more paper. A new one on another day is a new paper, not one they have read. */
export const reportPaper = (r: NonNullable<Lead['report']>): Paper => ({ key: `report-${r.added}`, name: 'Sales report for your home', line: `Added ${fmtDate(r.added, { month: 'long', day: 'numeric', year: 'numeric' })}.`, href: r.href });
/** What the Papers stop says on the map. */
export const papersSay = (l: Pick<Lead, 'report' | 'video'>) => (l.report && l.video ? 'Report and video' : l.report ? 'Your sales report' : l.video ? 'A video for you' : `${PAPERS.length}, all one click`);

/** Jon's own sentence, word for word: it goes with every rent estimate. */
export const RESERVE = 'I do want to reserve the right to adjust my opinion up or down once we’re able to walk the property in person and get a better feel for the condition, finishes, layout, and overall presentation.';

/* ---------------- The team: who to ask about what ---------------- */

/** On the agreement and on every paper. */
export const OFFICE = '(817) 445-1108';

export type Who = 'jon' | 'leasing' | 'manager' | 'repairs' | 'accounting' | 'desk';
export const TEAM: { key: Who; name: string; line: string; ask: string[]; words: RegExp }[] = [
  { key: 'jon', name: 'Jon, the owner', line: 'Signing, big decisions, or something went wrong.', ask: ['Should I rent or sell?', 'I am not happy'], words: /unhappy|not happy|upset|angry|complain|sell|sale|liabil|insur|agreement|contract|sign|owner|jon/ },
  { key: 'leasing', name: 'Leasing', line: 'The rent, photos, showings and applicants.', ask: ['How is my home shown?', 'How do you choose a tenant?'], words: /show|photo|list|appli(?:c|e)|apply|screen|choose|\bpets?\b|\bdogs?\b|\bcats?\b|market|advert|vacan|price|lease/ },
  { key: 'manager', name: 'Your property manager', line: 'Your tenant, renewals and the HOA.', ask: ['Will they renew?', 'I got an HOA letter'], words: /tenant|renew|hoa|notice|neighbor|inspection|\blate\b|evict/ },
  { key: 'repairs', name: 'Repairs', line: 'Anything broken, and who fixes it.', ask: ['Can I use my own plumber?', 'Do you ask me before a repair?'], words: /repair|fix|broke|leak|plumb|roof|heat|cool|hvac|vendor|contractor|maintenance|warranty/ },
  { key: 'accounting', name: 'Accounting', line: 'Payouts, statements and tax forms.', ask: ['When am I paid?', 'Where is my 1099?'], words: /paid|pay|payout|statement|1099|tax|deposit|bank|money|account/ },
  { key: 'desk', name: 'Front desk', line: 'Not sure who? They get it to the right person.', ask: ['Who should I talk to?'], words: /who (?:do|should|can) i|talk to|office/ },
];
/** Who answers it at Westrom (the topics of the owner page's "Who to ask"). */
export const TOPIC: Record<Who, AskTopic> = { jon: 'jon', leasing: 'leasing', manager: 'tenant', repairs: 'repairs', accounting: 'money', desk: 'else' };
export const personFor = (q: string) => TEAM.find((t) => t.words.test(q.toLowerCase())) ?? TEAM[0];

/** The person who answers a topic now. `photo` null: a drawing instead. */
export interface Person { topic: AskTopic; name: string; title: string; phone: string; photo: string | null }
/** The demo shows the real team too (api/src/portal/ask.ts DEFAULT_TEAM). */
export const DEMO_TEAM: Person[] = ([
  ['repairs', 'Nathan', 'Maintenance Coordinator'], ['money', 'Raeann', 'Account Manager'], ['leasing', 'Marifer', 'Marketing & Operations Support'],
  ['tenant', 'Heather', 'Assistant Property Manager'], ['else', 'Andrea', 'Receptionist'], ['jon', 'Jon', 'Owner of Westrom Group'],
] as [AskTopic, string, string][]).map(([topic, name, title]) => ({ topic, name, title, phone: OFFICE, photo: `/team/${name.toLowerCase()}.webp` }));
export function personOf(team: Person[], who: Who): Person {
  return team.find((p) => p.topic === TOPIC[who]) ?? { topic: TOPIC[who], name: TEAM.find((t) => t.key === who)!.name, title: '', phone: officeOf(team), photo: null };
}
/** The number of the front desk. */
export const officeOf = (team: Person[]) => team.find((p) => p.topic === 'else')?.phone ?? OFFICE;
/** What a call button may say: most of the team is reached at the office number, not on a line of their own. */
export const callWords = (p: Person, team: Person[]) => (p.phone === officeOf(team) ? 'Call the office' : `Call ${p.name}`);

/** What is sent with a question. `home` is the one on screen: without it staff cannot tell which of several it is about. */
export const askBody = (topic: AskTopic, text: string, email: string | null, home: number) => ({ topic, text, email: email ?? undefined, home });

export interface AskSaid { done: boolean; head: string; text: string; call: boolean }
/** What to say after a question. Saved is not sent: when the mail is slow we say so, and give the phone. */
export function askSaid(r: { state: string; to: string; test?: boolean }, there: string | null, about: string | null): AskSaid {
  const it = about ? ` about ${about}` : '', done = r.state === 'sent';
  if (r.test) return { done, head: `Test ${done ? 'sent' : 'saved'}${it}.`, text: 'It goes to you, not to the team.', call: false };
  const answer = `The answer comes to ${there ?? 'your email'}.`;
  return done ? { done, head: `Sent to ${r.to}${it}.`, text: answer, call: false }
    : { done, head: `Saved for ${r.to}${it}.`, text: `The email is slow right now. We keep trying. ${answer} If it cannot wait, call`, call: true };
}

/* ---------------- The answers ---------------- */

export type Topic = 'Money' | 'Renting' | 'Repairs' | 'Protection' | 'Leaving';
/** Where it is written: one of PAPERS and the place in it. Null: the numbers staff set for this home. */
export interface Source { paper: string | null; at: string }
export interface Answer { key: string; topic: Topic; q: string; a: string; words: string; source: Source[]; see?: { station: 'rent' | 'keep' | 'papers' | 'start'; label: string } }
const from = (paper: string, at: string): Source => ({ paper, at });
export const ANSWERS: Answer[] = [
  { key: 'fee', topic: 'Money', q: 'What do you charge?', a: '10% of the rent we collect, and at least $135 a month. The $135 also applies while the home is empty.', words: 'charge fee cost price percent management monthly much empty vacant minimum', source: [from('agreement', 'parts 4 and 6')], see: { station: 'keep', label: 'See what you keep' } },
  { key: 'setup', topic: 'Money', q: 'Is there a set-up fee?', a: 'Yes, $179 for each home, once. It covers getting you started, your portal, the software and tenant set-up, an evaluation of the home, and professional photos.', words: 'setup set-up set up start starting onboarding fee once begin 179 included photos', source: [from('agreement', 'part 20')] },
  { key: 'newlease', topic: 'Money', q: 'What does a new tenant cost me?', a: '75% of one month’s rent, each time the home is leased to a new tenant. It is due when the lease is signed.', words: 'new tenant lease placement leasing find fee cost', source: [from('agreement', 'parts 4 and 6')] },
  { key: 'renewal', topic: 'Money', q: 'And when the tenant renews?', a: '$225 when the lease is renewed or extended. Nothing when it simply goes on month to month.', words: 'renew renewal renews extend stay another year fee cost', source: [from('agreement', 'parts 4 and 6')] },
  { key: 'reserve', topic: 'Money', q: 'What is the reserve?', a: '$350 for each home, held for you in a trust account. We may use it for the home’s costs and our fees, and fill it back up from the rent. It is not a monthly charge. When a tenant is leaving we may hold more for a while, to get the home ready.', words: 'reserve hold held account balance keep 350', source: [from('agreement', 'parts 4 and 5')] },
  { key: 'other', topic: 'Money', q: 'Are there any other fees?', a: 'Yes, for special cases. 10% of the cost when getting the home ready for a tenant costs $2,500 or more. $75 each time we use a home warranty, and $75 if you use a vendor who does not meet our rules. $125 an hour if you ask us to deal with an insurance claim or go to court. We can also bill costs such as certified mail, photos, travel, or help with a refinance.', words: 'other any more extra hidden fee fees special surprise', source: [from('agreement', 'parts 4, 6 and 14')] },
  { key: 'paid', topic: 'Money', q: 'When am I paid?', a: 'Every month. We send you the rent we collected, less fees and costs, with a statement of what came in and went out.', words: 'paid pay payout payment receive rent money send month statement', source: [from('agreement', 'part 7')] },
  { key: 'howlong', topic: 'Renting', q: 'How long until it is rented?', a: 'It depends on the price. Your rent page shows our estimate for two prices.', words: 'long days time soon fast quickly rented vacant empty', source: [{ paper: null, at: 'the two prices and days staff set for this home' }], see: { station: 'rent', label: 'See both prices' } },
  { key: 'shown', topic: 'Renting', q: 'How is my home shown?', a: 'We advertise it and list it with the agents’ listing service (MLS). When it is empty, people can visit without an agent, after we check who they are. You sign your OK for that first. You are responsible for any damage, injury or loss from those visits, unless our own negligence caused it. Other agents can show it too.', words: 'show shown showing visit tour view advertise market list listing mls agent keybox lockbox', source: [from('access', 'parts A, B and C'), from('agreement', 'parts 7 and 15')] },
  { key: 'screen', topic: 'Renting', q: 'How do you choose a tenant?', a: 'We check credit, income, rental history and background against written rules.', words: 'screen screening choose tenant pick credit background check applicant approve', source: [from('screening', 'the whole page')] },
  { key: 'qualify', topic: 'Renting', q: 'What does it take to qualify?', a: 'Income of more than 3 times the rent. 2 years of rental or mortgage history we can check. No eviction, foreclosure, felony conviction or bankruptcy in the last 5 years. With an average credit score of 625 or under, we may ask for a bigger deposit.', words: 'qualify qualified tenant rules requirement criteria income credit score earn applicant', source: [from('screening', 'the whole page')] },
  { key: 'pets', topic: 'Renting', q: 'Do you allow pets?', a: 'Yes, with rules. At most 2 pets in a home, each at least 1 year old, and some dog breeds are not allowed. The tenant pays $300 for each pet, not refunded. An assistance animal is not a pet, and the law treats it differently.', words: 'pet pets dog dogs cat cats animal animals allow breed', source: [from('screening', 'pet policy'), from('animals', 'page 1')] },
  { key: 'length', topic: 'Renting', q: 'How long is a lease?', a: 'A new lease is for 12 to 24 months. We sign it for you, at the market rent.', words: 'long length lease term year months sign', source: [from('agreement', 'part 7')] },
  { key: 'need', topic: 'Renting', q: 'What do you need from me to start?', a: 'The signed agreement, a W-9 tax form, your keys and proof of insurance. If the home has an HOA, its papers and contact too.', words: 'need start begin bring give key keys paperwork document ready w-9', source: [from('agreement', 'parts 11, 12 and 21')], see: { station: 'start', label: 'See how it starts' } },
  { key: 'approve', topic: 'Repairs', q: 'Do you ask me before a repair?', a: 'Yes, for any single repair over $350. Only an emergency does not wait: when it is needed to protect the home, or a tenant’s health or safety.', words: 'repair repairs ask approve approval before permission limit spend emergency', source: [from('agreement', 'part 7')] },
  { key: 'markup', topic: 'Repairs', q: 'Do you add a markup?', a: 'Not on repairs: you pay what the repair costs. One thing does have a fee: when getting the home ready for a tenant costs $2,500 or more, we charge 10% of the total.', words: 'markup mark-up extra profit add repair vendor invoice make-ready turnover', source: [from('guarantees', 'number 6'), from('agreement', 'part 4')] },
  { key: 'vendor', topic: 'Repairs', q: 'Can I use my own plumber?', a: 'If your vendor does not meet our rules, there is a $75 fee. We do not advise a home warranty: using one costs $75 each time.', words: 'own plumber vendor contractor handyman electrician use home warranty', source: [from('agreement', 'part 6')] },
  { key: 'breaks', topic: 'Protection', q: 'What if the tenant leaves early?', a: 'If a tenant we placed breaks the lease in the first 12 months, we find the next one with no new leasing fee.', words: 'leaves early breaks break lease tenant moves out guarantee', source: [from('guarantees', 'number 1')] },
  { key: 'evict', topic: 'Protection', q: 'What if there is an eviction?', a: 'We guide you through it. For a tenant we screened, we cover up to $1,000 of eligible eviction costs. The rest is yours to pay.', words: 'evict eviction evicted cost court stops paying not paying', source: [from('guarantees', 'number 2'), from('agreement', 'part 7')] },
  { key: 'petdamage', topic: 'Protection', q: 'What if a pet does damage?', a: 'For a pet we approved, up to $3,000 beyond the tenant’s deposit, at no extra charge to you. It does not cover assistance animals, a pet the tenant hid from us, or damage by people.', words: 'pet dog cat damage damages destroy scratch guarantee', source: [from('petguarantee', 'the whole page'), from('guarantees', 'number 3')] },
  { key: 'deposit', topic: 'Protection', q: 'Who holds the security deposit?', a: 'You do. We do not keep it: we send the tenant’s deposit to you.', words: 'security deposit hold holds keep keeps held', source: [from('agreement', 'part 20'), from('lease', 'addendum')] },
  { key: 'insurance', topic: 'Protection', q: 'What insurance do I need?', a: 'Two things. Liability cover of at least $500,000 that also names Westrom Group. And a policy for what it would cost to rebuild the home, that allows renting it and empty times. We need proof within 15 days of the start.', words: 'insurance insure insured liability policy coverage landlord need', source: [from('agreement', 'part 12')] },
  { key: 'cancel', topic: 'Leaving', q: 'Can I cancel?', a: 'Yes. It is month to month: give us 30 days’ notice in writing, and an email counts. There is no cancellation fee. You pay only what is already owed.', words: 'cancel leave stop quit terminate end contract locked notice penalty', source: [from('agreement', 'parts 3, 4 and 22'), from('guarantees', 'number 4')] },
  { key: 'ninety', topic: 'Leaving', q: 'What if I do not like it?', a: 'If you are not satisfied in the first 90 days, we refund the monthly management fees you paid.', words: 'unhappy like refund money back satisfied 90 ninety days happy', source: [from('guarantees', 'number 5')] },
  { key: 'sell', topic: 'Leaving', q: 'What if I sell the home?', a: 'The agreement has no fee for that. Tell us before you list it for sale.', words: 'sell selling sale sold fee list', source: [from('agreement', 'parts 4 and 11')] },
];

const COMMON = new Set('a an the is are do does did i me my you your we our it if in on of to for and or what how when who will can much be with there this that have has get at from home house happen happens'.split(' '));
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9$ -]+/g, ' ').split(/\s+/).filter((w) => w && !COMMON.has(w)).map(stem);

/**
 * The approved answers that fit a question, best first. Nothing is written for
 * the occasion: when none fits, the question goes to a person.
 */
export function answersFor(q: string): Answer[] {
  const asked = [...new Set(tokens(q))];
  if (!asked.length) return [];
  return ANSWERS
    .map((x) => {
      const inQ = new Set(tokens(x.q)); const all = new Set([...inQ, ...tokens(x.words)]);
      const hits = asked.filter((w) => all.has(w));
      return { x, score: hits.length + hits.filter((w) => inQ.has(w)).length * 0.5, share: hits.length / asked.length };
    })
    .filter((r) => r.share > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3).map((r) => r.x);
}

/* ---------------- From yes to rented ---------------- */

/** The steps in order. Only one has a time we know: the days staff set for this rent. */
export function plan(days: number) {
  const steps: { key: string; name: string; time?: string; us: string; you: string; source: Source[] }[] = [
    { key: 'sign', name: 'You sign', us: 'Set up your portal and get your home into our system.', you: 'Sign the agreement. Send a W-9 and proof of insurance.', source: [from('agreement', 'parts 12, 20 and 21')] },
    { key: 'photos', name: 'Photos', us: 'Evaluate the home and take professional photos. Both are in the $179 set-up.', you: 'Give us your keys.', source: [from('agreement', 'parts 11 and 20')] },
    { key: 'listed', name: 'For rent', us: 'Advertise it, list it and show it.', you: 'Send anyone who asks about it to us.', source: [from('agreement', 'parts 7 and 11')] },
    { key: 'approved', name: 'Tenant approved', time: `about ${days} days`, us: 'Check credit, income, rental history and background. Then sign the lease for you.', you: 'Receive the tenant’s deposit. You hold it, not us.', source: [from('screening', 'the whole page'), from('agreement', 'parts 7 and 20')] },
    { key: 'in', name: 'Moved in', us: 'Have the keys at the home on move-in day. Then collect the rent.', you: 'Get the rent we collected each month, less fees and costs, with a statement.', source: [from('benefits', 'number 3'), from('agreement', 'part 7')] },
  ];
  return steps;
}

/* ---------------- What the lead opened (for Jon) ---------------- */

export interface Opened { t: number; kind: 'page' | 'paper' | 'price' | 'question' | 'person' | 'fact'; key: string; label: string }
const LOG = (lead: string) => `wg-lead-opened:${lead}`;
export function openedBy(lead: string): Opened[] {
  try { const v = JSON.parse(localStorage.getItem(LOG(lead)) ?? '[]') as unknown; return Array.isArray(v) ? v as Opened[] : []; } catch { return []; }
}
/** Kept in this browser only: the demo sends nothing anywhere. The same thing twice in a row is kept once. */
export function record(lead: string, o: Omit<Opened, 't'>, now = Date.now()) {
  const log = openedBy(lead);
  const last = log.at(-1);
  if (last && last.kind === o.kind && last.key === o.key && now - last.t < 60_000) log.pop();
  try { localStorage.setItem(LOG(lead), JSON.stringify([...log, { ...o, t: now }].slice(-60))); } catch { /* private mode */ }
}
export function forget(lead: string) {
  visited.delete(lead);
  try { localStorage.removeItem(LOG(lead)); localStorage.removeItem(MAIL(lead)); localStorage.removeItem(`wg-map-seen:lead-${lead}`); } catch { /* private mode */ }
}

const visited = new Set<string>();
/** True once per visit (one load of the page), however often they switch between homes. */
export const firstVisit = (lead: string) => !visited.has(lead) && !!visited.add(lead);

/** Says a value once it has stayed the same for a moment, and only when it is not the one before. Passing by is not choosing. */
export function whenSettled<T>(first: T, say: (v: T) => void, ms = 1200) {
  let last = first, timer: ReturnType<typeof setTimeout> | undefined;
  return {
    set(v: T) { clearTimeout(timer); if (v !== last) timer = setTimeout(() => { last = v; say(v); }, ms); },
    stop() { clearTimeout(timer); },
  };
}

/** The address they typed for an answer, kept in this browser only and always shown before it is used. */
const MAIL = (lead: string) => `wg-lead-email:${lead}`;
export function myEmail(lead: string): string {
  try { return localStorage.getItem(MAIL(lead)) ?? ''; } catch { return ''; }
}
export function keepEmail(lead: string, email: string) {
  try { if (email) localStorage.setItem(MAIL(lead), email); else localStorage.removeItem(MAIL(lead)); } catch { /* private mode */ }
}

/* ---------------- When the page does not load ---------------- */

/** What to say for each way it can fail; `again` when trying again can help. */
export function failure(status: number): { title: [string, string]; line: string; again: boolean } {
  if (status === 0) return { title: ['You seem to be', 'offline.'], line: 'Check your connection. Your page is still here.', again: true };
  if (status === 429) return { title: ['Too many tries', 'just now.'], line: 'Wait a few minutes, then try again.', again: true };
  if (status >= 500) return { title: ['Your page did', 'not load.'], line: 'Something went wrong on our side. Try again in a moment.', again: true };
  return { title: ['This page', 'is not open.'], line: 'Call us and we will send you a new link.', again: false };
}

/** One sentence for the call: the most telling thing they did, not the last. */
export function callNote(log: Opened[]): string {
  if (!log.length) return 'Not opened yet.';
  const last = (kind: Opened['kind'], key?: string) => log.filter((o) => o.kind === kind && (!key || o.key === key)).at(-1);
  const asked = last('question', 'person');
  if (asked) return `Start with their question: “${asked.label}”`;
  if (last('paper', 'agreement')) return 'They opened the agreement. Ask what is unclear.';
  if (log.some((o) => o.kind === 'paper' && o.key.startsWith('report-'))) return 'They opened the sales report. Ask what they think of it.';
  if (last('page', 'start')) return 'They looked at how it starts. Offer a date.';
  const price = last('price');
  if (price) return `They are weighing ${price.label}. Walk them through the first year.`;
  if (last('page', 'keep')) return 'They are checking what they keep. Go over the costs.';
  if (log.every((o) => o.key === 'map')) return 'They read the first screen. Ask what they want for the home.';
  return 'They just looked around. Ask what they want for the home.';
}
