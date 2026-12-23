import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANSWERS, DEMO_TEAM, LEADS, OFFICE, PAPERS, PLAN, RESERVE, TEAM, TOPIC, answersFor, askBody, askSaid, at, callNote, callWords, compare, failure, findAddress, firstVisit, firstYear, forget, isLead, keepEmail, leadBy, month, myEmail,
  openedBy, papersSay, personFor, personOf, plan, playerOf, priceName, record, reportPaper, whenSettled, type Video,
} from './lead';
import { labelSpot } from '../near';

const say = (key: string) => ANSWERS.find((a) => a.key === key)!.a;

const [haslet, fortWorth] = LEADS[0].homes;

describe('the rent at two speeds', () => {
  it('counts the empty days against the higher rent', () => {
    expect(firstYear({ rentCents: 100_000, days: 0 })).toBe(1_200_000);
    expect(compare(haslet)).toEqual({ better: 'fast', byCents: 33_100, costCents: 130_700, monthsBack: 15 });
    expect(compare(fortWorth).better).toBe('wait'); // a bigger step up is worth the wait
  });

  it('moves rent and days together, and never past either end', () => {
    expect(at(haslet, 0)).toEqual(haslet.fast);
    expect(at(haslet, 1)).toEqual(haslet.wait);
    expect(at(haslet, 5)).toEqual(haslet.wait);
    const mid = at(haslet, 0.5);
    expect(mid.rentCents).toBeGreaterThan(haslet.fast.rentCents);
    expect(mid.days).toBeLessThan(haslet.wait.days);
  });
});

describe('what the owner keeps', () => {
  it('shows whole dollars that add up, at every price offered', () => {
    for (const h of LEADS.flatMap((l) => l.homes)) {
      for (let t = 0; t <= 1; t += 0.05) {
        const m = month(at(h, t).rentCents);
        expect([m.inCents % 100, m.feeCents % 100, m.keepCents % 100]).toEqual([0, 0, 0]);
      }
      expect([firstYear(h.fast) % 100, firstYear(h.wait) % 100, compare(h).byCents % 100]).toEqual([0, 0, 0]);
    }
  });

  it('takes 10%, and never less than the $135 minimum', () => {
    expect(month(265_000)).toEqual({ inCents: 265_000, feeCents: 26_500, repairCents: 0, keepCents: 238_500 });
    expect(month(100_000).feeCents).toBe(13_500);
    expect(month(265_000, 24_000).keepCents).toBe(214_500);
  });
});

describe('questions', () => {
  it.each([
    ['how much do you charge', 'fee'], ['can I cancel?', 'cancel'], ['Do you allow dogs', 'pets'], ['do you ask before repairs', 'approve'],
    ['how fast will it be rented', 'howlong'], ['what if they stop paying and I need to evict', 'evict'], ['set up fee', 'setup'],
    ['who holds the security deposit', 'deposit'], ['what insurance do I need', 'insurance'], ['what credit score must a tenant have to qualify', 'qualify'], ['what if my dog owner tenant has pet damage', 'petdamage'],
    ['are there other fees', 'other'], ['when do I get paid', 'paid'], ['what if I sell', 'sell'], ['can I use my own plumber', 'vendor'],
  ])('%s', (q, key) => expect(answersFor(q)[0]?.key).toBe(key));

  it('finds each question by its own words', () => {
    for (const a of ANSWERS) expect(answersFor(a.q).map((x) => x.key)).toContain(a.key);
  });

  it('makes nothing up: a question without an approved answer goes to a person', () => {
    expect(answersFor('is mold covered')).toEqual([]);
    // Half the words is not a match: these found a wrong answer.
    for (const q of ['Should I rent or sell?', 'can I meet the tenant', 'do you use zillow', 'water heater leak', 'late rent']) expect([q, answersFor(q)]).toEqual([q, []]);
    expect(answersFor('hi how are you')).toEqual([]);
    expect(answersFor('')).toEqual([]);
    expect(personFor('my appliance broke').key).toBe('repairs');
    expect(personFor('do you allow dogs').key).toBe('leasing');
    expect(personFor('my roof has a leak').key).toBe('repairs');
    expect(personFor('where is my 1099').key).toBe('accounting');
    expect(personFor('something else entirely').key).toBe('jon');
  });

  it('sends each person’s own example questions to that person', () => {
    for (const p of TEAM) for (const q of p.ask) expect([q, personFor(q).key]).toEqual([q, p.key]);
  });
});

/* Checked by hand against the papers in December 2026. A change here needs the paper open. */
describe('the answers say what the papers say', () => {
  it('names a paper we show, and the place in it, for every answer and every step', () => {
    const papers = new Set(PAPERS.map((p) => p.key));
    for (const x of [...ANSWERS, ...plan(20)]) {
      expect(x.source.length, x.key).toBeGreaterThan(0);
      for (const s of x.source) {
        expect(s.at, x.key).toBeTruthy();
        // Only the timing comes from the numbers staff set for the home.
        if (s.paper === null) expect(x.key).toBe('howlong'); else expect(papers, x.key).toContain(s.paper);
      }
    }
    expect(new Set(ANSWERS.map((a) => a.key)).size).toBe(ANSWERS.length);
  });

  it.each([
    ['fee', /10%.*collect.*\$135.*empty/], // parts 4 and 6
    ['setup', /\$179.*once.*portal.*evaluation.*photos/], // part 20
    ['newlease', /75%/], ['renewal', /\$225.*month to month/],
    ['reserve', /\$350.*trust account.*not a monthly charge/],
    ['other', /10%.*\$2,500.*\$75.*warranty.*\$75.*vendor.*\$125 an hour/],
    ['markup', /^Not on repairs.*\$2,500 or more.*10%/], // "No" alone was wrong
    ['approve', /over \$350.*emergency/i],
    ['cancel', /30 days.*writing.*email counts.*no cancellation fee/i],
    ['evict', /up to \$1,000.*eligible/],
    ['petdamage', /approved.*\$3,000.*does not cover assistance animals/],
    ['pets', /2 pets.*1 year.*breeds.*assistance animal is not a pet/i],
    ['qualify', /3 times the rent.*2 years.*5 years.*625/],
    ['deposit', /You do.*send.*to you/], ['insurance', /\$500,000.*15 days/], ['ninety', /90 days.*monthly management fees/], ['breaks', /12 months.*no new leasing fee/],
    ['shown', /without an agent.*You are responsible for any damage, injury or loss.*unless our own negligence/], // access form, part C
  ])('%s', (key, words) => expect(say(key)).toMatch(words));

  it('does not promise what no paper supports', () => {
    const all = [...ANSWERS.map((a) => a.a), ...plan(20).flatMap((s) => [s.us, s.you])].join(' ');
    expect(all).not.toMatch(/you decide|watch the showings|on this page|lockbox|we call you|walk the home|the same rules for everyone/i);
    expect(all).not.toContain('\u2014');
    expect(PLAN).toEqual({ feeRate: 0.1, minimumCents: 13_500, setUpCents: 17_900, newLeaseRate: 0.75, renewalCents: 22_500, repairLimitCents: 35_000, reserveCents: 35_000 });
  });

  it('keeps Jon’s sentence word for word', () => {
    expect(RESERVE).toBe('I do want to reserve the right to adjust my opinion up or down once we’re able to walk the property in person and get a better feel for the condition, finishes, layout, and overall presentation.');
  });
});

describe('the team', () => {
  it('is one real person per topic, with a photo, and nobody who is on leave', () => {
    expect(DEMO_TEAM.map((p) => p.topic).sort()).toEqual(TEAM.map((t) => TOPIC[t.key]).sort());
    for (const p of DEMO_TEAM) expect(p.photo).toBe(`/team/${p.name.toLowerCase()}.webp`);
    expect(JSON.stringify([TEAM, DEMO_TEAM])).not.toMatch(/mc?a?c?kenzie/i);
  });

  it('has the names and titles staff see too', () => {
    const api = readFileSync(join(__dirname, '../../../api/src/portal/ask.ts'), 'utf8');
    for (const p of DEMO_TEAM) expect(api).toContain(`name: '${p.name}', title: '${p.title}'`);
    expect(api).toContain(`OFFICE_PHONE = '${OFFICE}'`);
  });

  it('says "Call the office" unless the person has a line of their own', () => {
    const jon = personOf(DEMO_TEAM, 'jon');
    expect(callWords(jon, DEMO_TEAM)).toBe('Call the office');
    expect(callWords({ ...jon, phone: '(817) 555-0100' }, DEMO_TEAM)).toBe('Call Jon');
    expect(personOf([], 'repairs')).toMatchObject({ name: 'Repairs', phone: OFFICE, photo: null });
  });
});

describe('after a question', () => {
  it('goes with the home on screen, the second one too', () => {
    expect(askBody('repairs', 'Hi there', null, 1)).toEqual({ topic: 'repairs', text: 'Hi there', email: undefined, home: 1 });
    expect(askBody('jon', 'Hi there', 'sample@example.com', 0)).toMatchObject({ email: 'sample@example.com', home: 0 });
  });

  it('says sent only when it was sent, and gives the phone when it was not', () => {
    expect(askSaid({ state: 'sent', to: 'Jon' }, 'j•••@example.com', '12 Sample Trail')).toEqual({ done: true, head: 'Sent to Jon about 12 Sample Trail.', text: 'The answer comes to j•••@example.com.', call: false });
    const slow = askSaid({ state: 'pending', to: 'Jon' }, null, null);
    expect(slow).toMatchObject({ done: false, head: 'Saved for Jon.', call: true });
    expect(slow.text).toMatch(/We keep trying\..*If it cannot wait, call$/);
    expect(askSaid({ state: 'pending', to: 'Sam', test: true }, null, null)).toMatchObject({ head: 'Test saved.', call: false });
  });
});

describe('the price on every stop', () => {
  it('has a name, the fast one first', () => {
    expect([0, 1, 0.4].map(priceName)).toEqual(['our estimate to rent it fast', 'our estimate if you wait for more', 'a price in between']);
  });
});

describe('the label on the rent chart', () => {
  const frame = { l: 78, r: 620, t: 0, b: 232 };
  it('covers no other home', () => {
    expect(labelSpot({ x: 300, y: 100 }, [], frame)).toMatchObject({ dx: 20, dy: -14 });
    // As on the reviewed page: a home just up and to the right.
    const dots = [{ x: 390, y: 82 }, { x: 316, y: 108 }, { x: 360, y: 112 }, { x: 276, y: 128 }];
    expect(labelSpot({ x: 300, y: 100 }, dots, frame)).toMatchObject({ dx: -20, dy: -14, anchor: 'end' });
  });
  it('stays in the picture', () => {
    expect(labelSpot({ x: 600, y: 100 }, [], frame).anchor).toBe('end');
    expect(labelSpot({ x: 90, y: 10 }, [], frame).dy).toBeGreaterThan(0);
  });
});

describe('when the page does not load', () => {
  it('tells a closed page from one that can still open', () => {
    expect(failure(404)).toMatchObject({ title: ['This page', 'is not open.'], again: false });
    for (const status of [0, 429, 500, 502]) {
      const f = failure(status);
      expect(f.again).toBe(true);
      expect(f.title.join(' ')).not.toContain('not open');
    }
    expect(new Set([0, 429, 500].map((s) => failure(s).line)).size).toBe(3);
  });
});

describe('the page', () => {
  it('has the 12 papers of Jon’s email, each one a link', () => {
    expect(PAPERS).toHaveLength(12);
    expect(new Set(PAPERS.map((p) => p.href)).size).toBe(12);
    for (const p of PAPERS) expect(p.href).toMatch(/^https:\/\/links\.gogoodjuju\.com\/l\/[\w-]+$/);
  });

  it('opens each demo lead by name', () => {
    expect([isLead('marcus'), isLead('andrew'), isLead(null)]).toEqual([true, false, false]);
    expect(leadBy('marcus').name).toBe('Marcus Reed');
  });

  it('knows its invented addresses and no others', () => {
    expect(findAddress('904 quail')?.index).toBe(1);
    expect(findAddress('77 Juniper Bend, Keller TX')?.lead.key).toBe('marcus');
    expect(findAddress('100 Main St')).toBeNull();
    expect(findAddress('1')).toBeNull();
  });

  it('gives a time only to the step we have one for', () => {
    expect(plan(35).filter((s) => s.time).map((s) => [s.key, s.time])).toEqual([['approved', 'about 35 days']]);
  });

  it('names no street near the lead', () => {
    for (const n of LEADS.flatMap((l) => l.homes).flatMap((h) => h.nearby)) expect(Object.keys(n).sort()).toEqual(['beds', 'days', 'rentCents', 'sqft']);
  });
});

describe('what the lead opened', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  });

  it('is kept in order, once per minute for the same thing, and can be cleared', () => {
    record('priya', { kind: 'page', key: 'rent', label: 'Your rent' }, 1_000);
    record('priya', { kind: 'page', key: 'rent', label: 'Your rent' }, 2_000);
    record('priya', { kind: 'paper', key: 'prices', label: 'What it costs' }, 3_000);
    expect(openedBy('priya').map((o) => [o.key, o.t])).toEqual([['rent', 2_000], ['prices', 3_000]]);
    expect(openedBy('marcus')).toEqual([]);
    forget('priya');
    expect(openedBy('priya')).toEqual([]);
  });

  it('counts the first screen once a visit, and again after a fresh start', () => {
    expect([firstVisit('v'), firstVisit('v'), firstVisit('w')]).toEqual([true, false, true]);
    forget('v');
    expect(firstVisit('v')).toBe(true);
  });

  it('keeps a typed email in this browser, for that page only, until it is taken away', () => {
    keepEmail('priya', 'sample@example.com');
    expect([myEmail('priya'), myEmail('marcus')]).toEqual(['sample@example.com', '']);
    keepEmail('priya', '');
    expect(myEmail('priya')).toBe('');
  });

  it('gives Jon the most telling thing first', () => {
    const o = (kind: 'page' | 'paper' | 'price' | 'question', key: string, label = key) => ({ t: 1, kind, key, label });
    expect(callNote([])).toBe('Not opened yet.');
    expect(callNote([o('page', 'map')])).toContain('first screen');
    expect(callNote([o('page', 'map'), o('page', 'team')])).toContain('looked around');
    expect(callNote([o('question', 'person', 'Is mold covered?'), o('paper', 'agreement'), o('page', 'team')])).toContain('Is mold covered?');
    expect(callNote([o('paper', 'agreement'), o('page', 'team')])).toContain('agreement');
    expect(callNote([o('price', 'wait', '$2,740')])).toContain('$2,740');
  });
});

describe('a price they chose', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('counts once they stay on it: not when they pass it, come back or only touch the slider', () => {
    const said: number[] = [];
    const price = whenSettled(0, (v) => said.push(v), 1000);
    price.set(0); vi.advanceTimersByTime(5000);
    expect(said).toEqual([]);
    for (const v of [0.1, 0.2, 0.3]) { price.set(v); vi.advanceTimersByTime(200); }
    vi.advanceTimersByTime(1000);
    expect(said).toEqual([0.3]);
    price.set(0.3); price.set(0.6); price.set(0.3); vi.advanceTimersByTime(5000);
    expect(said).toEqual([0.3]);
    price.set(1); price.stop(); vi.advanceTimersByTime(5000);
    expect(said).toEqual([0.3]);
  });
});

describe('the sales report and the video made for one lead', () => {
  const videos: Video[] = [{ site: 'loom', id: '0123456789abcdef0123456789abcdef', hash: null }, { site: 'youtube', id: 'a-b_C1d2E3f', hash: null }, { site: 'vimeo', id: '123456789', hash: 'ab12cd34ef' }];

  it('plays from the three players the web server allows, and never by itself', () => {
    expect(videos.map(playerOf)).toEqual(['https://www.loom.com/embed/0123456789abcdef0123456789abcdef', 'https://www.youtube-nocookie.com/embed/a-b_C1d2E3f', 'https://player.vimeo.com/video/123456789?dnt=1&h=ab12cd34ef']);
    const page = readFileSync(join(__dirname, 'LeadExperience.tsx'), 'utf8');
    for (const text of [page, ...videos.map(playerOf)]) expect(text).not.toMatch(/autoplay/i);
    // Every page's rules, both places in the file: these players, the bot check, and nothing wider.
    const frames = [...readFileSync(join(__dirname, '../../../nginx.conf.template'), 'utf8').matchAll(/frame-src ([^;]+);/g)].map((m) => m[1].split(' '));
    expect(frames).toHaveLength(2);
    for (const f of frames) expect([...f].sort()).toEqual([...videos.map((v) => new URL(playerOf(v)).origin), 'https://challenges.cloudflare.com'].sort());
  });

  it('shows on the map and among the papers only when it is there', () => {
    const report = { added: '2026-12-22', href: '/x' }, video = videos[0];
    expect(papersSay({})).toBe(papersSay({ report: null, video: null }));
    expect(papersSay({})).not.toMatch(/report|video/i);
    expect([papersSay({ report }), papersSay({ video }), papersSay({ report, video })]).toEqual(['Your sales report', 'A video for you', 'Report and video']);
    expect(reportPaper(report)).toEqual({ key: 'report-2026-12-22', name: 'Sales report for your home', line: 'Added December 22, 2026.', href: '/x' });
    expect(PAPERS.some((p) => /sales report/i.test(p.name))).toBe(false);
  });

  it('is what the call starts from once they opened it', () => {
    expect(callNote([{ t: 1, kind: 'paper', key: 'report-2026-12-22', label: 'Sales report for your home' }])).toContain('the sales report');
  });

  it('is a marked sample in the demo, on one lead only', () => {
    expect(LEADS.map((l) => [l.key, !!l.report, l.video ?? null])).toEqual([['priya', true, 'sample'], ['marcus', false, null]]);
    expect(readFileSync(join(__dirname, '../../../public', LEADS[0].report!.href)).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
