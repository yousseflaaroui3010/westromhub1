import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWERS, LEADS, PAPERS, answersFor, at, callNote, compare, findAddress, firstYear, forget, month, openedBy, personFor, plan, record } from './lead';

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
  ])('%s', (q, key) => expect(answersFor(q)[0]?.key).toBe(key));

  it('finds each question by its own words', () => {
    for (const a of ANSWERS) expect(answersFor(a.q).map((x) => x.key)).toContain(a.key);
  });

  it('makes nothing up: a question without an approved answer goes to a person', () => {
    expect(answersFor('how much liability insurance do I get')).toEqual([]);
    expect(answersFor('hi how are you')).toEqual([]);
    expect(answersFor('')).toEqual([]);
    expect(personFor('how much liability insurance do I get').key).toBe('jon');
    expect(personFor('do you allow dogs').key).toBe('leasing');
    expect(personFor('my roof has a leak').key).toBe('repairs');
    expect(personFor('where is my 1099').key).toBe('accounting');
    expect(personFor('something else entirely').key).toBe('jon');
  });
});

describe('the page', () => {
  it('has the 12 papers of Jon’s email, each one a link', () => {
    expect(PAPERS).toHaveLength(12);
    expect(new Set(PAPERS.map((p) => p.href)).size).toBe(12);
    for (const p of PAPERS) expect(p.href).toMatch(/^https:\/\/links\.gogoodjuju\.com\/l\/[\w-]+$/);
  });

  it('knows its invented addresses and no others', () => {
    expect(findAddress('904 quail')?.index).toBe(1);
    expect(findAddress('77 Juniper Bend, Keller TX')?.lead.key).toBe('marcus');
    expect(findAddress('100 Main St')).toBeNull();
    expect(findAddress('1')).toBeNull();
  });

  it('takes longer from yes to rented when the owner waits for more', () => {
    expect(plan(35).at(-1)!.day - plan(20).at(-1)!.day).toBe(15);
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

  it('gives Jon the most telling thing first', () => {
    const o = (kind: 'page' | 'paper' | 'price' | 'question', key: string, label = key) => ({ t: 1, kind, key, label });
    expect(callNote([])).toBe('Not opened yet.');
    expect(callNote([o('question', 'person', 'Is mold covered?'), o('paper', 'agreement'), o('page', 'team')])).toContain('Is mold covered?');
    expect(callNote([o('paper', 'agreement'), o('page', 'team')])).toContain('agreement');
    expect(callNote([o('price', 'wait', '$2,740')])).toContain('$2,740');
  });
});
