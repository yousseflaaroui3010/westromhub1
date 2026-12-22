import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { leadToken, pageOf, STAFF_PAGES } from '../pages';
import { PORTFOLIOS } from '../data';
import { bookFor } from './book';
import { EstateMap } from './EstateMap';
import { Face } from './Face';
import { MoneyArea } from './MoneyArea';
import { HEAD_HUES, HUES, type StationKey } from './stations';
import { AskedItem, demoAsk, teamAfter, type Asked, type TeamAnswer } from './TeamArea';

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

describe('who to ask', () => {
  const now = Date.parse('2026-12-22T15:00:00Z');
  const q = (state: Asked['state'], at = '2026-12-22T14:59:00Z'): Asked => ({ topic: 'money', at, text: 'When am I paid?', to: 'Raeann', state });
  const shown = (x: Asked) => renderToStaticMarkup(<AskedItem q={x} phone="(817) 555-0100" now={now} />);

  it('says sent only of what was sent, and gives the number when it never went', () => {
    expect(text(shown(q('sent')))).toContain('Sent to Raeann');
    expect(text(shown(q('call')))).toContain('Not sent. Please call (817) 555-0100.');
    expect(shown(q('call'))).toContain('href="tel:8175550100"');
    expect(text(shown(q('sending')))).toMatch(/Sending to Raeann, Dec 22\.$/);
    expect(text(shown(q('sending', '2026-12-22T14:00:00Z')))).toContain('If it cannot wait, call (817) 555-0100.');
  });

  it('keeps the list on screen when it does not load again', () => {
    const data: TeamAnswer = { team: [], sent: [q('sent')], canSend: true };
    expect(teamAfter({ data, error: null }, { error: 'Offline.' })).toEqual({ data, error: 'Offline.' });
    expect(teamAfter({ data, error: 'Offline.' }, { ...data, sent: [] })).toEqual({ data: { ...data, sent: [] }, error: null });
  });

  it('shows a photo with room kept for it, and the drawing without one', () => {
    expect(renderToStaticMarkup(<Face who="repairs" photo="/team/nathan.webp" />)).toMatch(/<img [^>]*alt="" width="64" height="64"/);
    for (const photo of [null, undefined]) expect(renderToStaticMarkup(<Face who="repairs" photo={photo} />)).toMatch(/^<svg/);
  });

  it('has the photo of everyone in the demo, and sends nothing from there', async () => {
    const ask = demoAsk('(817) 555-0142');
    const { team } = await ask.load() as TeamAnswer;
    for (const p of team) expect(readFileSync(join(__dirname, '../../../public', p.photo!)).length).toBeGreaterThan(1000);
    expect(await ask.send('repairs', null, 'Hello')).toEqual({ state: 'demo', to: 'Nathan' });
  });
});

describe('the money page a possible client sees', () => {
  it('has no systems of ours and nobody to call; the owner demo has both', () => {
    const shown = (sample: boolean) => text(renderToStaticMarkup(<MoneyArea portfolio={PORTFOLIOS[0]} book={bookFor(PORTFOLIOS[0], sample)} />));
    expect(shown(true)).not.toMatch(/propertyware|rentvine|call /i);
    expect(shown(false)).toMatch(/Propertyware.*Rentvine.*Call Heather, \(817\) 445-1108/);
  });
});

describe('pages under /portfolio', () => {
  it('knows each page by its address, so signing in never moves its visitor', () => {
    expect(['/portfolio/leads', '/portfolio/connect/', '/portfolio/team', '/portfolio', '/portfolio/501', '/portfolio/setup'].map((p) => pageOf(p).page))
      .toEqual(['leads', 'connect', 'team', 'home', 'one', '']);
    expect(pageOf('/portfolio/501').id).toBe('501');
    expect([...STAFF_PAGES]).toEqual(['leads', 'connect', 'team']);
  });

  it('opens a lead page from a link an email app added to, and never the sign-in', () => {
    const token = 'aB3_-'.repeat(4) + 'xY';
    for (const extra of ['', '/', '.', ')', ').', '%29', '>', '/?', ',thanks']) expect([extra, leadToken(`/portfolio/lead/${token}${extra}`)]).toEqual([extra, token]);
    // Damaged: still a lead page, one that says it is not open.
    for (const bad of [token.slice(0, 20), `${token}zz`, '', 'x/y']) expect([bad, leadToken(`/portfolio/lead/${bad}`)]).toEqual([bad, null]);
    expect(leadToken('/portfolio/lead')).toBeNull();
    for (const other of ['/portfolio', '/portfolio/leads', '/portfolio/501', '/portfolio-preview']) expect(leadToken(other)).toBeUndefined();
  });
});

describe('readable by everyone', () => {
  const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const css = readFileSync(join(__dirname, '../portfolio.css'), 'utf8');
  const token = (name: string, nth = 0) => [...css.matchAll(new RegExp(`${name}: (#[0-9a-f]{6})`, 'g'))][nth][1];

  it('quiet words and every station header reach 4.5:1', () => {
    for (const paper of [token('--paper'), token('--paper-2'), '#ffffff']) expect(contrast(token('--ink-3'), paper)).toBeGreaterThanOrEqual(4.5);
    // On navy, up to the lightest floor of the house.
    for (const navy of [token('--navy'), '#1a2c47', '#1e3352']) expect(contrast(token('--fg-3'), navy)).toBeGreaterThanOrEqual(4.5);
    for (const k of Object.keys(HUES) as StationKey[]) expect(contrast('#ffffff', HEAD_HUES[k] ?? HUES[k]), k).toBeGreaterThanOrEqual(4.5);
  });

  it('a station is named by the words on it, news included', () => {
    const html = renderToStaticMarkup(<EstateMap seen={{}} onOpen={() => {}} justSeen={null} facts={{ hello: 'Hi', headline: ['All homes', 'earning.'], streak: 0, nextPayout: null }}
      stations={[{ key: 'money', name: 'Money', status: '$10 paid', news: 2, newsKey: 'a', hue: HUES.money }]} />);
    const button = html.match(/<button.*?<\/button>/s)![0];
    expect(button).not.toContain('aria-label');
    expect(text(button.replace(/<b class="mx-badge" aria-hidden="true">2<\/b>/, ''))).toBe('Money$10 paid2 new');
  });
});
