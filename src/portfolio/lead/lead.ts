import type { Home } from '../data';

/*
 * A lead's page (demo, invented homes and people): what a home would rent for,
 * what the owner would keep, the papers, the team and the answers, on the same
 * map current owners use. What the lead opens is recorded, so the call back
 * starts from what they care about.
 *
 * Plan prices are Westrom's standard plan. Titles in PAPERS and answers in
 * ANSWERS are placeholders until Jon sends the 11 documents and the 40 answers.
 */

const $ = (n: number) => Math.round(n * 100);

export interface Speed { rentCents: number; days: number }
/** A nearby home that leased: how long it took and at what rent. */
export interface Nearby { street: string; days: number; rentCents: number }
export interface LeadHome { home: Home; owner: string; ownedSince: number; countyValueCents: number; stories: number; pool: boolean; fast: Speed; wait: Speed; nearby: Nearby[] }
export interface Lead { key: string; name: string; first: string; homes: LeadHome[] }

const near = (rows: [string, number, number][]): Nearby[] => rows.map(([street, days, rent]) => ({ street, days, rentCents: $(rent) }));
const home = (h: Pick<Home, 'id' | 'address' | 'city' | 'zip' | 'style' | 'palette' | 'beds' | 'baths' | 'sqft' | 'yearBuilt'>, rent: number): Home => ({
  ...h, county: 'Tarrant', hoa: null, marketLowCents: null, marketHighCents: null, workOrders: [],
  units: [{ label: null, status: 'vacant', rentCents: $(rent), lease: null, payments: [] }],
});

export const LEADS: Lead[] = [
  {
    key: 'priya', name: 'Priya Shah', first: 'Priya', homes: [
      {
        home: home({ id: 'lead-a', address: '1806 Prairie Rose Dr', city: 'Haslet', zip: '76052', style: 'twostory', palette: 3, beds: 4, baths: 2.5, sqft: 2390, yearBuilt: 2013 }, 2650),
        owner: 'Priya Shah', ownedSince: 2016, countyValueCents: $(398_400), stories: 2, pool: false,
        fast: { rentCents: $(2650), days: 20 }, wait: { rentCents: $(2740), days: 35 },
        nearby: near([['Bluestem Way', 9, 2575], ['Switchgrass Ln', 14, 2620], ['Prairie Rose Dr', 19, 2650], ['Sage Hollow Ct', 23, 2645], ['Coneflower Dr', 27, 2710], ['Meadowlark Ln', 34, 2725], ['Windmill Rd', 41, 2760], ['Thistle Ct', 46, 2795]]),
      },
      {
        home: home({ id: 'lead-b', address: '904 Quail Hollow Ln', city: 'Fort Worth', zip: '76179', style: 'ranch', palette: 1, beds: 3, baths: 2, sqft: 1610, yearBuilt: 1998 }, 1990),
        owner: 'Priya Shah', ownedSince: 2021, countyValueCents: $(271_900), stories: 1, pool: false,
        fast: { rentCents: $(1990), days: 18 }, wait: { rentCents: $(2150), days: 33 },
        nearby: near([['Covey Trl', 8, 1925], ['Partridge Dr', 13, 1975], ['Quail Hollow Ln', 17, 1990], ['Bobwhite Ct', 22, 2050], ['Dove Creek Rd', 28, 2110], ['Pheasant Run', 33, 2145], ['Feather Ln', 42, 2195]]),
      },
    ],
  },
  {
    key: 'marcus', name: 'Marcus Reed', first: 'Marcus', homes: [
      {
        home: home({ id: 'lead-c', address: '77 Juniper Bend', city: 'Keller', zip: '76248', style: 'cottage', palette: 2, beds: 3, baths: 2, sqft: 1985, yearBuilt: 2004 }, 2390),
        owner: 'Marcus Reed', ownedSince: 2009, countyValueCents: $(356_200), stories: 1, pool: true,
        fast: { rentCents: $(2390), days: 21 }, wait: { rentCents: $(2450), days: 36 },
        nearby: near([['Cedar Elm Dr', 11, 2310], ['Juniper Bend', 16, 2375], ['Live Oak Ln', 22, 2400], ['Post Oak Ct', 29, 2425], ['Red Bud Trl', 37, 2455], ['Mimosa Dr', 45, 2480]]),
      },
    ],
  },
];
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

export const PLAN = { feeRate: 0.1, minimumCents: $(135), setUpCents: $(179), newLeaseRate: 0.75, renewalCents: $(225), repairLimitCents: $(350), reserveCents: $(350) };
export function month(rentCents: number, repairCents = 0) {
  const feeCents = Math.max(PLAN.minimumCents, Math.round(rentCents * PLAN.feeRate));
  return { inCents: rentCents, feeCents, repairCents, keepCents: rentCents - feeCents - repairCents };
}

/* ---------------- The papers ---------------- */

export interface Paper { key: string; name: string; line: string; first?: boolean; /** A page or file that exists today. */ href?: string; /** Otherwise what the sample shows. */ points?: string[] }
export const PAPERS: Paper[] = [
  { key: 'agreement', name: 'Management agreement', line: 'What you sign, in plain words.', first: true, points: ['10% of the rent we collect, at least $135 a month.', 'Any repair over $350 waits for your OK.', 'Leave with a simple email. No cancellation penalty.'] },
  { key: 'prices', name: 'What it costs', line: 'Every price on one page.', first: true, points: ['Set-up, once: $179.', 'New lease: 75% of one month’s rent.', 'Renewal: $225.', 'Repair reserve: $350. It stays yours.'] },
  { key: 'guarantees', name: 'Our guarantees', line: 'Six promises, in writing.', first: true, href: '/guarantees' },
  { key: 'hire', name: 'How to hire a property manager', line: 'What to ask us, and anyone else.', href: '/how-to-hire-the-best-property-manager.pdf' },
  { key: 'statement', name: 'A sample statement', line: 'Your money, line by line.', href: '/portfolio-preview?as=andrew&s=money' },
  { key: 'screening', name: 'How we screen tenants', line: 'The same checks for everyone.', points: ['Income, rental history, credit and background.', 'The same rules for every applicant.'] },
  { key: 'pets', name: 'Pets', line: 'When we say yes, and what covers you.', points: ['Decided case by case.', 'Up to $3,000 of protection for pet damage.'] },
  { key: 'repairs', name: 'Repairs', line: 'Who we call and when we ask you.', points: ['Over $350, we ask first.', 'No markup: you pay what it costs.', 'Every invoice lands on your page.'] },
  { key: 'insurance', name: 'Insurance checklist', line: 'What your policy should have.', href: '/insurance' },
  { key: 'taxes', name: 'Property taxes', line: 'When and how to protest.', href: '/taxes' },
  { key: 'lease', name: 'A sample lease', line: 'What your tenant signs.', points: ['Rent is due on the 1st.', 'The deposit, repairs and move-out rules, all in one place.'] },
];

/* ---------------- The team: who to ask about what ---------------- */

export type Who = 'jon' | 'leasing' | 'manager' | 'repairs' | 'accounting';
export const TEAM: { key: Who; name: string; line: string; ask: string[]; words: RegExp }[] = [
  { key: 'jon', name: 'Jon, the owner', line: 'Signing, big decisions, or something went wrong.', ask: ['Should I rent or sell?', 'I am not happy'], words: /unhappy|upset|angry|complain|sell|sale|liabil|insur|agreement|contract|sign|owner|jon/ },
  { key: 'leasing', name: 'Leasing', line: 'The rent, photos, showings and applicants.', ask: ['How is my home shown?', 'Who applied?'], words: /show|photo|list|applic|screen|\bpets?\b|\bdogs?\b|\bcats?\b|market|advert|vacan|price|lease/ },
  { key: 'manager', name: 'Your property manager', line: 'Your tenant, renewals and the HOA.', ask: ['Will they renew?', 'I got an HOA letter'], words: /tenant|renew|hoa|notice|neighbor|inspection|late|evict/ },
  { key: 'repairs', name: 'Repairs', line: 'Anything broken, and who fixes it.', ask: ['Can I use my own plumber?', 'Is it fixed yet?'], words: /repair|fix|broke|leak|plumb|roof|heat|cool|hvac|vendor|contractor|maintenance|warranty/ },
  { key: 'accounting', name: 'Accounting', line: 'Payouts, statements and tax forms.', ask: ['When am I paid?', 'Where is my 1099?'], words: /paid|pay|payout|statement|1099|tax|deposit|bank|money|account/ },
];
export const personFor = (q: string) => TEAM.find((t) => t.words.test(q.toLowerCase())) ?? TEAM[0];

/* ---------------- The answers ---------------- */

export type Topic = 'Cost' | 'Renting' | 'Repairs' | 'Protection' | 'Leaving';
export interface Answer { key: string; topic: Topic; q: string; a: string; words: string; see?: { station: 'rent' | 'keep' | 'papers' | 'start'; label: string } }
export const ANSWERS: Answer[] = [
  { key: 'fee', topic: 'Cost', q: 'What do you charge?', a: '10% of the rent we collect, and at least $135 a month.', words: 'charge fee cost price percent management monthly much', see: { station: 'keep', label: 'See what you keep' } },
  { key: 'setup', topic: 'Cost', q: 'Is there a set-up fee?', a: 'Yes, $179, once.', words: 'setup set-up set up start starting onboarding fee once begin' },
  { key: 'newlease', topic: 'Cost', q: 'What does a new tenant cost me?', a: '75% of one month’s rent, when the new lease starts.', words: 'new tenant lease placement leasing find fee cost' },
  { key: 'renewal', topic: 'Cost', q: 'And when the tenant renews?', a: '$225 for the renewal.', words: 'renew renewal renews extend stay another year fee cost' },
  { key: 'reserve', topic: 'Cost', q: 'What is the reserve?', a: '$350 we hold for small repairs. It is your money.', words: 'reserve hold held account balance keep' },
  { key: 'howlong', topic: 'Renting', q: 'How long until it is rented?', a: 'It depends on the price. Your rent page shows both speeds.', words: 'long days time soon fast quickly rented vacant empty', see: { station: 'rent', label: 'See both prices' } },
  { key: 'screen', topic: 'Renting', q: 'How do you choose a tenant?', a: 'Income, rental history, credit and background. The same rules for everyone.', words: 'screen screening choose tenant pick credit background check income applicant approve' },
  { key: 'pets', topic: 'Renting', q: 'Do you allow pets?', a: 'Case by case, and you decide. Approved pets come with up to $3,000 of damage protection.', words: 'pet pets dog dogs cat cats animal animals allow damage' },
  { key: 'approve', topic: 'Repairs', q: 'Do you ask me before a repair?', a: 'Yes, for anything over $350.', words: 'repair repairs ask approve approval before permission limit spend' },
  { key: 'markup', topic: 'Repairs', q: 'Do you add a markup?', a: 'No. You pay what the repair costs.', words: 'markup mark-up extra profit add repair vendor invoice' },
  { key: 'breaks', topic: 'Protection', q: 'What if the tenant leaves early?', a: 'If a tenant we placed breaks the lease in the first 12 months, we find the next one with no new leasing fee.', words: 'leaves early breaks break lease tenant moves out guarantee' },
  { key: 'evict', topic: 'Protection', q: 'What if there is an eviction?', a: 'We guide you through it, and a guarantee covers eligible costs for tenants we screened.', words: 'evict eviction evicted court stops paying not paying', see: { station: 'papers', label: 'Read the guarantees' } },
  { key: 'cancel', topic: 'Leaving', q: 'Can I cancel?', a: 'Yes, with a simple email. No cancellation penalty.', words: 'cancel leave stop quit terminate end contract locked' },
  { key: 'ninety', topic: 'Leaving', q: 'What if I do not like it?', a: 'In the first 90 days we refund the management fees you paid.', words: 'unhappy like refund money back satisfied 90 ninety days happy' },
];

const COMMON = new Set('a an the is are do does did i me my you your we our it if in on of to for and or what how when who will can much be with there this that have has get at from'.split(' '));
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
    .filter((r) => r.score > 0 && r.share >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3).map((r) => r.x);
}

/* ---------------- From yes to rented ---------------- */

export function plan(days: number) {
  const listed = 6;
  return [
    { key: 'sign', day: 1, name: 'You sign', us: 'We set up your page and your account.', you: 'Read and sign the agreement.' },
    { key: 'photos', day: 4, name: 'Photos', us: 'We photograph the home and put a lockbox on it.', you: 'Leave us a key.' },
    { key: 'listed', day: listed, name: 'For rent', us: 'We list it and show it.', you: 'Watch the showings on this page.' },
    { key: 'approved', day: listed + days, name: 'Tenant approved', us: 'We screen, then prepare the lease.', you: 'Nothing. We call you with the choice.' },
    { key: 'in', day: listed + days + 7, name: 'Moved in', us: 'We walk the home with them and keep the photos.', you: 'Your first rent is on its way.' },
  ];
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
  try { localStorage.removeItem(LOG(lead)); localStorage.removeItem(`wg-map-seen:lead-${lead}`); } catch { /* private mode */ }
}

/** One sentence for the call: the most telling thing they did, not the last. */
export function callNote(log: Opened[]): string {
  if (!log.length) return 'Not opened yet.';
  const last = (kind: Opened['kind'], key?: string) => log.filter((o) => o.kind === kind && (!key || o.key === key)).at(-1);
  const asked = last('question', 'person');
  if (asked) return `Start with their question: “${asked.label}”`;
  if (last('paper', 'agreement')) return 'They opened the agreement. Ask what is unclear.';
  if (last('page', 'start')) return 'They looked at how it starts. Offer a date.';
  const price = last('price');
  if (price) return `They are weighing ${price.label}. Walk them through the first year.`;
  if (last('page', 'keep') || last('paper', 'prices')) return 'They are checking what they keep. Go over the costs.';
  return 'They just looked around. Ask what they want for the home.';
}
