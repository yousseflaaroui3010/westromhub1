import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, type Sql } from '../db';
import { leadHealth, LEASE_MS } from '../leads/store';
import { askNow, closeQuestion, DEFAULT_TEAM, MAX_QUESTION_TRIES, RETRY_CAP_MS, sendDueQuestions, stateOf, stuckQuestions, teamOf, type NewQuestion, type QuestionMail, asTyped, RefusedError } from './ask';
import { n8nQuestionSender, SEND_WAIT_MS } from './send';

const MAIL: QuestionMail = {
  id: '3f0c1c52-7a0e-4b57-9a59-0f3a6a2f1d11', to: { name: 'Nathan', email: 'nathan@westromgroup.com' }, cc: 'al@westromgroup.com', topic: 'Repairs',
  from: { name: 'Andrew Morgan', email: 'andrew@example.com' }, portfolio: 'Morgan Family Trust', portfolioId: '501', home: '412 Larkspur Bend, Haslet', text: 'Is the AC fixed?', test: false,
};

describe('the email n8n builds (WF-6)', () => {
  const wf = JSON.parse(readFileSync(join(__dirname, '../../../docs/n8n/wf6-owner-question.json'), 'utf8')) as {
    nodes: { name: string; parameters: { jsCode?: string; jsonBody?: string; options?: { timeout?: number } } }[]; connections: Record<string, { main: { node: string }[][] }>; settings: { executionTimeout: number };
  };
  const node = (name: string) => wf.nodes.find((n) => n.name === name)!;
  const code = node('Check and build email').parameters.jsCode!;
  const KEY = 'k'.repeat(40);
  const run = (body: unknown, key = KEY) => (new Function('$json', '$env', 'require', code)({ body, headers: { 'x-wgc-gateway': key } }, { WGC_GATEWAY_SECRET: KEY }, createRequire(__filename)) as { json: any }[])[0].json; // eslint-disable-line @typescript-eslint/no-explicit-any

  it('goes to the person who answers it, and Reply goes to the owner', () => {
    const { reject, check, message } = run(MAIL);
    expect([reject, check]).toEqual([false, false]);
    expect(message.to).toEqual([{ email: 'nathan@westromgroup.com', name: 'Nathan' }]);
    expect(message.cc).toEqual([{ email: 'al@westromgroup.com' }]);
    expect(message.replyTo).toEqual({ email: 'andrew@example.com', name: 'Andrew Morgan' });
    expect(message.subject).toBe('Owner question (Repairs): Andrew Morgan, 412 Larkspur Bend, Haslet');
    expect(message.textContent).toContain('Is the AC fixed?');
    expect(message.htmlContent).toContain('https://wgcassetguide.com/portfolio/501');
  });

  it('says a question from a lead is a new lead, and its button opens the desk', () => {
    const lead = { ...MAIL, topic: 'New lead, money', who: 'lead', link: '/portfolio/leads', portfolio: 'Not a client yet', portfolioId: '' };
    const { message } = run(lead);
    expect(message.subject).toBe('New lead (money): Andrew Morgan, 412 Larkspur Bend, Haslet');
    expect(run({ ...lead, topic: 'New lead' }).message.subject).toMatch(/^New lead: Andrew/);
    expect(message.htmlContent + message.textContent).not.toMatch(/owner question|their page/i);
    expect(message.htmlContent).toMatch(/href="https:\/\/wgcassetguide\.com\/portfolio\/leads"[^>]*>Open the lead desk/);
    expect(message.replyTo.email).toBe('andrew@example.com');
    expect(run({ ...lead, link: undefined }).message.textContent).toContain('https://wgcassetguide.com/portfolio/leads');
  });

  it('links only to pages of our own site', () => {
    expect(run({ ...MAIL, link: '/portfolio/leads?lead=ab-1' }).message.textContent).toContain('https://wgcassetguide.com/portfolio/leads?lead=ab-1');
    for (const link of ['https://evil.example/x', 'evil.example', '@evil.example', '/x" onclick="1', 'javascript:1', '/a\nb', '\\\\evil.example']) {
      const { message } = run({ ...MAIL, link });
      expect(message.textContent).toContain('https://wgcassetguide.com/portfolio/501');
      expect(message.htmlContent).not.toMatch(/evil|onclick|javascript/);
    }
  });

  it('can be called twice: Brevo gets the question id as its key, and "sent before" counts as sent', () => {
    expect(run(MAIL).message.headers).toEqual({ idempotencyKey: MAIL.id });
    expect(run({ ...MAIL, id: undefined }).reject).toBe(true);
    const sent = (json: unknown) => (new Function('$json', node('Sent, now or before?').parameters.jsCode!)(json) as { json: { ok: boolean } }[])[0].json.ok;
    expect(sent({ statusCode: 201, body: { messageId: '<1@x>' } })).toBe(true);
    expect(sent({ statusCode: 400, body: { code: 'duplicate_parameter', message: 'x' } })).toBe(true);
    expect(sent({ statusCode: 400, body: '{"code":"duplicate_parameter"}' })).toBe(true);
    // A clear no: nothing went, and the API is told so. No clear answer (or "too often"): the run fails and the same key is tried again.
    for (const no of [{ statusCode: 400, body: { code: 'invalid_parameter' } }, { statusCode: 401, body: { code: 'unauthorized' } }, { statusCode: 402, body: { code: 'not_enough_credits' } }]) expect(sent(no)).toBe(false);
    for (const bad of [{ statusCode: 502, body: '<html>' }, {}, { statusCode: 400, body: { code: 'duplicate_request' } }]) expect(() => sent(bad)).toThrow(/Brevo answered/);
    // After a no, the new key is the one Brevo gets.
    expect(run({ ...MAIL, key: '11111111-1111-4111-8111-111111111111' }).message.headers).toEqual({ idempotencyKey: '11111111-1111-4111-8111-111111111111' });
    // "ok" is said only after that check.
    expect(wf.connections['Send question (Brevo)'].main[0][0].node).toBe('Sent, now or before?');
    expect(wf.connections['Sent, now or before?'].main[0][0].node).toBe('Respond sent');
  });

  it('is never still sending when we stop waiting, nor when another copy may try', () => {
    expect(node('Send question (Brevo)').parameters.options!.timeout!).toBeLessThan(wf.settings.executionTimeout * 1000);
    expect(wf.settings.executionTimeout * 1000).toBeLessThan(SEND_WAIT_MS);
    expect(SEND_WAIT_MS * 2).toBeLessThan(LEASE_MS);
    // Brevo remembers a key for 30 minutes (its guide) or 15 (an older note): every next try must fall inside them.
    expect(RETRY_CAP_MS + LEASE_MS + SEND_WAIT_MS).toBeLessThan(15 * 60_000);
  });

  it('never leaves Westrom, whatever the call says, and refuses a wrong key', () => {
    for (const bad of [
      { ...MAIL, to: { name: 'x', email: 'someone@example.com' } }, { ...MAIL, to: { name: 'x', email: 'a@westromgroup.com.evil.com' } },
      { ...MAIL, cc: 'someone@example.com' }, { ...MAIL, from: { name: 'x', email: 'nope' } }, { ...MAIL, text: ' ' }, {},
    ]) expect(run(bad).reject).toBe(true);
    expect(run(MAIL, 'wrong').reject).toBe(true);
  });

  it('shows markup as text and keeps the subject on one line', () => {
    const { message } = run({ ...MAIL, text: '<img src=x onerror=1>\nsecond line', from: { name: 'Eve\r\nBcc: all@example.com', email: 'eve@example.com' }, home: '<b>1 Main</b>' });
    expect(message.htmlContent).not.toMatch(/<img|<b>1 Main/);
    expect(message.htmlContent).toContain('second line');
    expect(message.subject).not.toMatch(/[\r\n]/);
  });

  it('marks a staff test, and a check sends nothing', () => {
    expect(run({ ...MAIL, test: true }).message.subject).toMatch(/^\[TEST\] /);
    expect(run({ ...MAIL, check: true }).check).toBe(true);
  });
});

describe('handing a question to n8n', () => {
  const sender = (res: () => Response) => n8nQuestionSender('https://n8n.example/webhook/x', 's'.repeat(32), (async () => res()) as unknown as typeof fetch);
  it('counts only an ok from n8n as sent', async () => {
    await expect(sender(() => Response.json({ ok: true }))(MAIL)).resolves.toBeUndefined();
    await expect(sender(() => Response.json({ message: 'Workflow was started' }))(MAIL)).rejects.toThrow(/without ok/);
    await expect(sender(() => Response.json({ ok: false }, { status: 400 }))(MAIL)).rejects.toThrow(/400/);
    await expect(sender(() => new Response('not registered', { status: 404 }))(MAIL)).rejects.toThrow(/404/);
  });
  it('waits longer than the workflow can take', async () => {
    let waited = 0;
    const timeout = AbortSignal.timeout;
    AbortSignal.timeout = (ms) => { waited = ms; return timeout.call(AbortSignal, ms); };
    try { await sender(() => Response.json({ ok: true }))(MAIL); } finally { AbortSignal.timeout = timeout; }
    expect(waited).toBe(SEND_WAIT_MS);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('questions are never lost', () => {
  let sql: Sql;
  // A schema of its own: other test files drop and refill the portal tables.
  beforeAll(async () => {
    sql = postgres(url as string, { max: 1, onnotice: () => {} });
    await sql.unsafe('DROP SCHEMA IF EXISTS ask_test CASCADE; CREATE SCHEMA ask_test; SET search_path TO ask_test');
    await migrate(sql);
    await sql`INSERT INTO portal_user (email, name) VALUES ('andrew@example.com', 'Andrew Morgan')`;
  });
  afterAll(async () => { await sql?.unsafe('DROP SCHEMA IF EXISTS ask_test CASCADE'); await sql?.end({ timeout: 5 }); });
  let n = 0;
  /** A new question each time: the same words twice are one question. */
  const q = (over: Partial<NewQuestion> = {}): NewQuestion => {
    return { portfolioId: '501', userId: '1', topic: 'repairs', ...over, mail: { ...MAIL, text: `Is the AC fixed? ${++n}`, ...over.mail } };
  };
  const down = async () => { throw new Error('n8n answered HTTP 502'); };
  const due = () => sql`UPDATE portal_question SET next_attempt_at = now() WHERE status = 'pending'`;

  it('sends at once, and the worker does not send it again', async () => {
    const got: QuestionMail[] = [];
    expect(await askNow(sql, q(), async (m) => { got.push(m); })).toBe('sent');
    expect(got[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await sendDueQuestions(sql, async () => { throw new Error('should not run'); })).toBe(0);
  });

  it('keeps it when n8n is down, retries, and says so in the health check until a person closes it', async () => {
    expect(await askNow(sql, q(), down)).toBe('pending');
    expect(await sendDueQuestions(sql, down)).toBe(0); // not due yet
    await due();
    const got: QuestionMail[] = [];
    expect(await sendDueQuestions(sql, async (m) => { got.push(m); })).toBe(1);
    expect(got[0]).toMatchObject({ text: expect.stringMatching(/^Is the AC fixed/), from: { email: 'andrew@example.com' } });
    expect(await leadHealth(sql)).toMatchObject({ ok: true, questionsStuck: 0 });

    await askNow(sql, q(), down);
    await sql`UPDATE portal_question SET attempts = ${MAX_QUESTION_TRIES - 1}, next_attempt_at = now() WHERE status = 'pending'`;
    await sendDueQuestions(sql, down);
    expect(await leadHealth(sql)).toMatchObject({ ok: false, questionsStuck: 1 });
    await sql`UPDATE portal_question SET status = 'closed' WHERE status = 'dead'`;
    expect((await leadHealth(sql)).ok).toBe(true);
  });

  it('is one question when the same words come twice, with one id on every try', async () => {
    const same = q();
    const ids: string[] = [];
    const slow = async (m: QuestionMail) => { ids.push(m.id); throw new Error('timeout'); };
    expect(await askNow(sql, same, slow)).toBe('pending');
    expect(await askNow(sql, same, slow)).toBe('pending'); // a second press
    await due();
    expect(await sendDueQuestions(sql, async (m) => { ids.push(m.id); })).toBe(1);
    expect(ids).toEqual([ids[0], ids[0]]);
    expect(await askNow(sql, same, down)).toBe('sent');
    // Another visitor's same words are another question.
    expect(await askNow(sql, { ...same, mail: { ...same.mail, from: { name: 'June', email: 'june@example.com' } } }, async () => {})).toBe('sent');
  });

  it('does not keep the person waiting for a slow email, and still notes that it went', async () => {
    let go = () => {};
    const sending = new Promise<void>((done) => { go = done; });
    const slow = q();
    expect(await askNow(sql, slow, () => sending, 20)).toBe('pending');
    // Leased meanwhile: the worker does not take it.
    expect(await sendDueQuestions(sql, async () => { throw new Error('should not run'); })).toBe(0);
    go();
    await expect.poll(async () => (await sql`SELECT status FROM portal_question WHERE mail->>'text' = ${slow.mail.text}`)[0].status).toBe('sent');
  });

  it('gives every waiting question a whole lease, and stops at the first failure', async () => {
    for (let i = 0; i < 3; i++) await askNow(sql, q(), down);
    await due();
    const waiting = async () => (await sql`SELECT count(*)::int AS n FROM portal_question WHERE status = 'pending' AND next_attempt_at <= now()`)[0].n;
    const left: number[] = [];
    expect(await sendDueQuestions(sql, async () => { left.push(await waiting()); if (left.length === 2) throw new Error('n8n is gone'); })).toBe(1);
    expect(left).toEqual([2, 1]); // taken one by one, not all at once
    expect(await waiting()).toBe(1);
    await due();
    expect(await sendDueQuestions(sql, async () => {})).toBe(2);
  });

  it('uses a new key after a clear no, and the same key after silence', async () => {
    const keys: (string | undefined)[] = [];
    const how = [new RefusedError('no credit'), new Error('timeout'), null];
    const send = async (m: QuestionMail) => { keys.push(m.key ?? m.id); const e = how.shift(); if (e) throw e; };
    const once = q();
    await askNow(sql, once, send);
    expect(await askNow(sql, once, send)).toBe('pending'); // still the same question
    for (let i = 0; i < 2; i++) { await due(); await sendDueQuestions(sql, send); }
    expect(keys).toHaveLength(3);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
  });

  it('keeps what was typed when it holds something the database cannot', async () => {
    expect(asTyped(' a\0b \ud83d \u{1F600}\r\nc ')).toBe('ab  \u{1F600}\nc');
    expect(await askNow(sql, q({ mail: { ...MAIL, text: asTyped('Fixed? \0\ud83d') } }), async () => {})).toBe('sent');
  });

  it('holds when many come at once, over many connections', async () => {
    const many = postgres(url as string, { max: 8, onnotice: () => {}, connection: { search_path: 'ask_test' } });
    try {
      // A double press: one question, one email.
      const once = q(); let sends = 0;
      const slow = async () => { sends++; await new Promise((r) => setTimeout(r, 60)); };
      await Promise.all(Array.from({ length: 6 }, () => askNow(many, once, slow)));
      expect(sends).toBe(1);
      // Two copies of the worker: each question is taken once.
      for (let i = 0; i < 4; i++) await askNow(sql, q(), down);
      await due();
      const took: string[] = [];
      const take = async (m: QuestionMail) => { took.push(m.id); await new Promise((r) => setTimeout(r, 40)); };
      await Promise.all(Array.from({ length: 6 }, () => sendDueQuestions(many, take)));
      expect(took).toHaveLength(4);
      expect(new Set(took).size).toBe(4);
    } finally { await many.end({ timeout: 5 }); }
  });

  it('a failed try never revives a question a person closed meanwhile', async () => {
    const it = q();
    await askNow(sql, it, async () => { await sql`UPDATE portal_question SET status = 'closed' WHERE mail->>'text' = ${it.mail.text}`; throw new Error('late'); });
    expect((await sql`SELECT status FROM portal_question WHERE mail->>'text' = ${it.mail.text}`)[0].status).toBe('closed');
  });

  it('never waits so long that the email service has forgotten the last try', async () => {
    await askNow(sql, q(), down);
    await sql`UPDATE portal_question SET attempts = 40, next_attempt_at = now() WHERE status = 'pending'`;
    await sendDueQuestions(sql, down);
    const [row] = await sql`SELECT extract(epoch FROM next_attempt_at - now())::int AS s FROM portal_question WHERE status = 'pending'`;
    expect(row.s).toBeLessThanOrEqual(RETRY_CAP_MS / 1000);
    await sql`UPDATE portal_question SET status = 'closed' WHERE status = 'pending'`;
  });

  it('counts a lead\'s question nobody got too, and a person can close it after calling them', async () => {
    await askNow(sql, q({ portfolioId: 'lead:9a', userId: null, mail: { ...MAIL, who: 'lead', text: 'What do you charge?' } }), down);
    expect(await leadHealth(sql)).toMatchObject({ ok: true, questionsStuck: 0 });
    await sql`UPDATE portal_question SET created_at = now() - interval '91 minutes' WHERE status = 'pending'`;
    expect(await leadHealth(sql)).toMatchObject({ ok: false, questionsStuck: 1 });
    const [stuck] = await stuckQuestions(sql);
    expect(stuck).toMatchObject({ who: 'lead', name: 'Andrew Morgan', email: 'andrew@example.com', text: 'What do you charge?', to: 'Nathan' });
    expect(await closeQuestion(sql, stuck.id)).toBe(true);
    expect(await leadHealth(sql)).toMatchObject({ ok: true, questionsStuck: 0 });
    expect(await closeQuestion(sql, stuck.id)).toBe(false);
    const [row] = await sql`SELECT status, sent_at FROM portal_question WHERE id = ${stuck.id}`;
    expect(stateOf(row as never)).toBe('call');
  });

  it('tells a question closed after it was sent from one closed unsent', () => {
    const at = new Date();
    expect([
      { status: 'sent', sent_at: at }, { status: 'closed', sent_at: at }, { status: 'pending', sent_at: null }, { status: 'dead', sent_at: null }, { status: 'closed', sent_at: null },
    ].map(stateOf)).toEqual(['sent', 'sent', 'sending', 'call', 'call']);
  });

  it('always goes to two mailboxes, except an owner\'s word to Jon, and a test only to the tester', async () => {
    const cc = async (over: Partial<NewQuestion>) => { let got: QuestionMail | null = null; await askNow(sql, q(over), async (m) => { got = m; }); return got!.cc; };
    const to = (name: string, extra: Partial<QuestionMail> = {}) => ({ ...MAIL, to: { name, email: `${name}@westromgroup.com` }, cc: null, text: `Hello ${++n}`, ...extra });
    expect(await cc({})).toBe('al@westromgroup.com');
    expect(await cc({ topic: 'money', mail: to('raeann') })).toBe('andrea@westromgroup.com');
    expect(await cc({ topic: 'else', mail: to('andrea') })).toBeNull();
    expect(await cc({ topic: 'jon', mail: to('jon') })).toBeNull();
    expect(await cc({ topic: 'jon', mail: to('jon', { who: 'lead' }) })).toBe('andrea@westromgroup.com');
    expect(await cc({ topic: 'money', mail: to('sam', { test: true }) })).toBeNull();
  });

  it('falls back to the usual person when the stored address is empty or not ours', async () => {
    await sql`INSERT INTO portal_team (topic, name, title, email, cc, phone) VALUES ('money', 'Nobody', 'x', '', NULL, '1'), ('tenant', 'Terri', 'x', 'terri@westromgroup.com', 'terri@example.com', '1')`;
    const team = await teamOf(sql);
    expect(team.find((x) => x.topic === 'money')).toMatchObject({ name: 'Raeann', email: 'raeann@westromgroup.com' });
    expect(team.find((x) => x.topic === 'tenant')).toMatchObject({ name: 'Terri', cc: null });
    await sql`DELETE FROM portal_team`;
  });

  it('uses the staff change for a topic, and the line that names them follows', async () => {
    expect(await teamOf(sql)).toEqual(DEFAULT_TEAM);
    await sql`INSERT INTO portal_team (topic, name, title, email, phone) VALUES ('else', 'Terri', 'Customer service', 'terri@westromgroup.com', '(817) 445-1108')`;
    const m = (await teamOf(sql)).find((x) => x.topic === 'else')!;
    expect(m).toMatchObject({ name: 'Terri', email: 'terri@westromgroup.com', cc: null, about: 'Not sure who? Terri gets it to the right person' });
  });
});
