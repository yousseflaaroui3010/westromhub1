// "Who to ask" on an owner's page: who at Westrom answers what, and the
// questions owners send them.
//
// A question is saved first, then emailed by n8n (docs/n8n/wf6-owner-question.json).
// If n8n is down it stays 'pending' and the worker sends it later, with the
// lead queue's lease and backoff; one that can never be sent turns the health
// check red, and waits on the staff page "Who answers" for a person to call.
// The answer goes straight to the owner: the email's Reply-To is theirs.
//
// Once, not twice: every try of one question carries the same id, which n8n
// hands to the email service as its idempotency key (kept 30 minutes), so a
// try after a slow answer sends nothing new. That needs the next try inside
// those 30 minutes (RETRY_CAP_MS), and nobody else trying meanwhile: the lease
// outlasts our wait for n8n (SEND_WAIT_MS), which outlasts its whole workflow.

import { randomUUID } from 'node:crypto';
import type { Sql } from '../db';
import { backoffMs, LEASE_MS, STUCK_QUESTION as STUCK } from '../leads/store';

export type AskTopic = 'repairs' | 'money' | 'leasing' | 'tenant' | 'else' | 'jon';
export interface TeamMember { topic: AskTopic; label: string; about: string; name: string; title: string; email: string; cc: string | null; phone: string }

export const OFFICE_PHONE = '(817) 445-1108';

/**
 * Who answers what, unless staff changed it on the page (portal_team). From the
 * staff platform's own people list; titles as on westromgroup.com (December 2026).
 */
export const DEFAULT_TEAM: readonly TeamMember[] = ([
  { topic: 'repairs', label: 'Repairs', about: 'Something is broken, or a repair is under way', name: 'Nathan', title: 'Maintenance Coordinator', email: 'nathan@westromgroup.com', cc: 'al@westromgroup.com' },
  { topic: 'money', label: 'Money', about: 'Your payout, a statement, a fee, tax forms', name: 'Raeann', title: 'Account Manager', email: 'raeann@westromgroup.com', cc: null },
  { topic: 'leasing', label: 'Leasing', about: 'An empty home: its price, photos and showings', name: 'Marifer', title: 'Marketing & Operations Support', email: 'marifer@westromgroup.com', cc: null },
  { topic: 'tenant', label: 'Your tenant', about: 'A renewal, a move-out, a notice or the deposit', name: 'Heather', title: 'Assistant Property Manager', email: 'heather@westromgroup.com', cc: null },
  { topic: 'else', label: 'Anything else', about: 'Not sure who? Andrea gets it to the right person', name: 'Andrea', title: 'Receptionist', email: 'andrea@westromgroup.com', cc: null },
  { topic: 'jon', label: 'Something went wrong', about: 'You are not happy, or want the owner of the company', name: 'Jon', title: 'Owner of Westrom Group', email: 'jon@westromgroup.com', cc: null },
] as const).map((m) => ({ ...m, phone: OFFICE_PHONE }));

export const isTopic = (t: unknown): t is AskTopic => DEFAULT_TEAM.some((m) => m.topic === t);

/** A mailbox a question can go to: n8n sends to no other. */
export const ourMailbox = (e: string | null | undefined): e is string => /^[^\s@<>,;"]+@westromgroup\.com$/.test(e ?? '');

/** Who answers each topic now. A stored address no email can reach counts as none: the usual person answers. */
export async function teamOf(sql: Sql): Promise<TeamMember[]> {
  const rows = await sql<{ topic: string; name: string; title: string; email: string; cc: string | null; phone: string }[]>`SELECT topic, name, title, email, cc, phone FROM portal_team`;
  const by = new Map(rows.map((r) => [r.topic, r]));
  return DEFAULT_TEAM.map((m) => {
    const r = by.get(m.topic);
    if (!r || !ourMailbox(r.email)) return m;
    // The line that names a person follows the person.
    return { ...m, ...r, cc: ourMailbox(r.cc) ? r.cc : null, topic: m.topic, about: m.about.replace(m.name, r.name) };
  });
}

/** What n8n needs to write the email. */
export interface QuestionMail {
  id: string;
  /** The key the email service knows this try by, once it refused the id (RefusedError). */
  key?: string;
  to: { name: string; email: string };
  cc: string | null;
  topic: string;
  from: { name: string; email: string };
  portfolio: string;
  portfolioId: string;
  home: string | null;
  text: string;
  /** A staff member trying it: goes to them, and says so. */
  test: boolean;
  /** Who is asking. Left out: an owner. */
  who?: 'owner' | 'lead';
  /** The page to open from the email, a path on our site. Left out: the owner's portfolio. */
  link?: string;
}
export type QuestionSender = (mail: QuestionMail) => Promise<void>;

/** About a day of tries, at most 20 minutes apart (see the top of this file). */
export const MAX_QUESTION_TRIES = 150;
export const RETRY_CAP_MS = 10 * 60_000;
/** The email service said no for good: nothing was sent, so the next try is a new email to it, not a repeat. */
export class RefusedError extends Error {}

/** What was typed, without the two things the database cannot keep: NUL, and half of an emoji. */
export const asTyped = (v: unknown): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/\0|\p{Surrogate}/gu, '').trim() : '');
/** How long the person who asked waits for "sent"; the sending goes on without them. */
const ANSWER_MS = 10_000;
/** The same words again within this time are the same question (a second press, a lost connection). */
const SAME_MINUTES = 10;

export interface NewQuestion { portfolioId: string; /** Null: a lead, who has no account. */ userId: string | null; topic: AskTopic; mail: Omit<QuestionMail, 'id'> }

/**
 * An address can bounce without us hearing of it, so two mailboxes get every
 * question: with nobody in copy, the front desk is. Not an owner's word to Jon,
 * which may be about the desk.
 */
async function secondReader(sql: Sql, q: NewQuestion): Promise<string | null> {
  if (q.mail.test || q.mail.cc) return q.mail.cc;
  if (q.topic === 'jon' && q.mail.who !== 'lead') return null;
  const desk = (await teamOf(sql)).find((m) => m.topic === 'else')!.email;
  return desk === q.mail.to.email ? null : desk;
}

/** Save a question and try to send it now. Saved is the promise; 'pending' means the worker has it. */
export async function askNow(sql: Sql, q: NewQuestion, send: QuestionSender, answerMs = ANSWER_MS): Promise<'sent' | 'pending'> {
  const id = randomUUID();
  const mail: QuestionMail = { ...q.mail, cc: await secondReader(sql, q), id };
  const before = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${q.portfolioId}))`;
    const [same] = await tx<{ status: 'sent' | 'pending' }[]>`
      SELECT status FROM portal_question WHERE portfolio_id = ${q.portfolioId} AND status IN ('pending', 'sent')
        AND created_at > now() - ${SAME_MINUTES} * interval '1 minute' AND mail - 'id' - 'key' = ${tx.json(mail as never)}::jsonb - 'id' LIMIT 1`;
    if (same) return same.status;
    await tx`INSERT INTO portal_question (id, portfolio_id, user_id, topic, mail, test, next_attempt_at)
             VALUES (${id}, ${q.portfolioId}, ${q.userId}, ${q.topic}, ${tx.json(mail as never)}, ${mail.test}, now() + ${LEASE_MS} * interval '1 millisecond')`;
    return null;
  });
  if (before) return before;
  let timer: NodeJS.Timeout | undefined;
  const slow = new Promise<'pending'>((done) => { timer = setTimeout(done, answerMs, 'pending'); });
  const sending = attempt(sql, { id, mail, attempts: 0 }, send);
  // The database failing after the answer was given: the lease ends and the worker takes it up.
  sending.catch(() => {});
  return Promise.race([sending, slow]).finally(() => clearTimeout(timer));
}

async function attempt(sql: Sql, row: { id: string; mail: QuestionMail; attempts: number }, send: QuestionSender): Promise<'sent' | 'pending'> {
  try {
    await send(row.mail);
  } catch (err) {
    const attempts = row.attempts + 1;
    const dead = attempts >= MAX_QUESTION_TRIES;
    const why = err instanceof Error ? err.message.slice(0, 200) : 'error';
    const mail = err instanceof RefusedError ? { ...row.mail, key: randomUUID() } : row.mail;
    // Only while it still waits: a person may have closed it meanwhile.
    await sql`UPDATE portal_question SET mail = ${sql.json(mail as never)}, attempts = ${attempts}, last_error = ${why}, status = ${dead ? 'dead' : 'pending'},
              next_attempt_at = now() + ${Math.min(backoffMs(attempts), RETRY_CAP_MS)} * interval '1 millisecond' WHERE id = ${row.id} AND status = 'pending'`;
    console[dead ? 'error' : 'warn'](`[ask] question ${row.id.slice(0, 8)} not sent (try ${attempts}): ${why}${dead ? '; kept in portal_question, needs a person' : ''}`);
    return 'pending';
  }
  await sql`UPDATE portal_question SET status = 'sent', attempts = attempts + 1, sent_at = now(), last_error = NULL WHERE id = ${row.id}`;
  return 'sent';
}

/**
 * The worker's pass over questions still waiting. Taken one at a time, so each
 * has a whole lease of its own; after a failure the rest wait for the next pass,
 * so a silent n8n cannot hold up the leads for long.
 */
export async function sendDueQuestions(sql: Sql, send: QuestionSender, limit = 10): Promise<number> {
  for (let sent = 0; sent < limit; sent++) {
    const [row] = await sql<{ id: string; mail: QuestionMail; attempts: number }[]>`
      UPDATE portal_question SET next_attempt_at = now() + ${LEASE_MS} * interval '1 millisecond'
      WHERE id IN (SELECT id FROM portal_question WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id::text, mail, attempts`;
    if (!row || await attempt(sql, row, send) !== 'sent') return sent;
  }
  return limit;
}

/** What the person who asked sees. A question can be closed after it was sent, or without: only sent_at tells. */
export function stateOf(q: { status: string; sent_at: Date | null }): 'sent' | 'sending' | 'call' {
  return q.sent_at || q.status === 'sent' ? 'sent' : q.status === 'pending' ? 'sending' : 'call';
}

export interface StuckQuestion { id: string; at: Date; topic: string; text: string; home: string | null; to: string; name: string; email: string; who: 'owner' | 'lead'; test: boolean }

/** Questions nobody has received: given up on, or waiting over 90 minutes (the health check counts the same ones). */
export async function stuckQuestions(sql: Sql): Promise<StuckQuestion[]> {
  return sql<StuckQuestion[]>`
    SELECT id::text, created_at AS at, mail->>'topic' AS topic, mail->>'text' AS text, mail->>'home' AS home, mail->'to'->>'name' AS "to",
           mail->'from'->>'name' AS name, mail->'from'->>'email' AS email, CASE WHEN portfolio_id LIKE 'lead:%' THEN 'lead' ELSE 'owner' END AS who, test
    FROM portal_question WHERE ${STUCK(sql)} ORDER BY created_at LIMIT 50`;
}

/** A person called them: stop trying, and the health check is quiet again. */
export async function closeQuestion(sql: Sql, id: string): Promise<boolean> {
  return (await sql`UPDATE portal_question SET status = 'closed' WHERE id = ${id} AND ${STUCK(sql)}`).count > 0;
}
