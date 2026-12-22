import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, type Sql } from '../db';
import { leadHealth } from '../leads/store';
import { askNow, DEFAULT_TEAM, MAX_QUESTION_TRIES, sendDueQuestions, teamOf, type QuestionMail } from './ask';
import { n8nQuestionSender } from './send';

const MAIL: QuestionMail = {
  id: 'q', to: { name: 'Nathan', email: 'nathan@westromgroup.com' }, cc: 'al@westromgroup.com', topic: 'Repairs',
  from: { name: 'Andrew Morgan', email: 'andrew@example.com' }, portfolio: 'Morgan Family Trust', portfolioId: '501', home: '412 Larkspur Bend, Haslet', text: 'Is the AC fixed?', test: false,
};

describe('the email n8n builds (WF-6)', () => {
  const wf = JSON.parse(readFileSync(join(__dirname, '../../../docs/n8n/wf6-owner-question.json'), 'utf8')) as { nodes: { name: string; parameters: { jsCode?: string } }[] };
  const code = wf.nodes.find((n) => n.name === 'Check and build email')!.parameters.jsCode!;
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
  const q = () => ({ portfolioId: '501', userId: '1', topic: 'repairs' as const, mail: MAIL });

  it('sends at once, and the worker does not send it again', async () => {
    const got: QuestionMail[] = [];
    expect(await askNow(sql, q(), async (m) => { got.push(m); })).toBe('sent');
    expect(got[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await sendDueQuestions(sql, async () => { throw new Error('should not run'); })).toBe(0);
  });

  it('keeps it when n8n is down, retries, and says so in the health check until a person closes it', async () => {
    const down = async () => { throw new Error('n8n answered HTTP 502'); };
    expect(await askNow(sql, q(), down)).toBe('pending');
    expect(await sendDueQuestions(sql, down)).toBe(0); // not due yet
    await sql`UPDATE portal_question SET next_attempt_at = now() WHERE status = 'pending'`;
    const got: QuestionMail[] = [];
    expect(await sendDueQuestions(sql, async (m) => { got.push(m); })).toBe(1);
    expect(got[0]).toMatchObject({ text: 'Is the AC fixed?', from: { email: 'andrew@example.com' } });
    expect(await leadHealth(sql)).toMatchObject({ ok: true, questionsStuck: 0 });

    await askNow(sql, q(), down);
    await sql`UPDATE portal_question SET attempts = ${MAX_QUESTION_TRIES - 1}, next_attempt_at = now() WHERE status = 'pending'`;
    await sendDueQuestions(sql, down);
    expect(await leadHealth(sql)).toMatchObject({ ok: false, questionsStuck: 1 });
    await sql`UPDATE portal_question SET status = 'closed' WHERE status = 'dead'`;
    expect((await leadHealth(sql)).ok).toBe(true);
  });

  it('uses the staff change for a topic, and the line that names them follows', async () => {
    expect(await teamOf(sql)).toEqual(DEFAULT_TEAM);
    await sql`INSERT INTO portal_team (topic, name, title, email, phone) VALUES ('else', 'Terri', 'Customer service', 'terri@westromgroup.com', '(817) 445-1108')`;
    const m = (await teamOf(sql)).find((x) => x.topic === 'else')!;
    expect(m).toMatchObject({ name: 'Terri', email: 'terri@westromgroup.com', cc: null, about: 'Not sure who? Terri gets it to the right person' });
  });
});
