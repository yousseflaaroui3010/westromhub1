// "Who to ask" on an owner's page: who at Westrom answers what, and the
// questions owners send them.
//
// A question is saved first, then emailed by n8n (docs/n8n/wf6-owner-question.json).
// If n8n is down it stays 'pending' and the worker sends it later, with the
// lead queue's lease and backoff; one that can never be sent turns the health
// check red, so a person sees it. The answer goes straight to the owner: the
// email's Reply-To is theirs.

import { randomUUID } from 'node:crypto';
import type { Sql } from '../db';
import { backoffMs, LEASE_MS } from '../leads/store';

export type AskTopic = 'repairs' | 'money' | 'leasing' | 'tenant' | 'else' | 'jon';
export interface TeamMember { topic: AskTopic; label: string; about: string; name: string; title: string; email: string; cc: string | null; phone: string }

export const OFFICE_PHONE = '(817) 445-1108';

/**
 * Who answers what, unless staff changed it on the page (portal_team). From the
 * staff platform's own people list (December 2026).
 */
export const DEFAULT_TEAM: readonly TeamMember[] = ([
  { topic: 'repairs', label: 'Repairs', about: 'Something is broken, or a repair is under way', name: 'Nathan', title: 'Maintenance coordinator', email: 'nathan@westromgroup.com', cc: 'al@westromgroup.com' },
  { topic: 'money', label: 'Money', about: 'Your payout, a statement, a fee, tax forms', name: 'Raeann', title: 'Accounting', email: 'raeann@westromgroup.com', cc: null },
  { topic: 'leasing', label: 'Leasing', about: 'An empty home: its price, photos and showings', name: 'Marifer', title: 'Leasing and marketing', email: 'marifer@westromgroup.com', cc: null },
  { topic: 'tenant', label: 'Your tenant', about: 'A renewal, a move-out, a notice or the deposit', name: 'Heather', title: 'Assistant property manager', email: 'heather@westromgroup.com', cc: null },
  { topic: 'else', label: 'Anything else', about: 'Not sure who? Andrea gets it to the right person', name: 'Andrea', title: 'Front desk', email: 'andrea@westromgroup.com', cc: null },
  { topic: 'jon', label: 'Something went wrong', about: 'You are not happy, or want the owner of the company', name: 'Jon', title: 'Owner of Westrom Group', email: 'jon@westromgroup.com', cc: null },
] as const).map((m) => ({ ...m, phone: OFFICE_PHONE }));

export const isTopic = (t: unknown): t is AskTopic => DEFAULT_TEAM.some((m) => m.topic === t);

export async function teamOf(sql: Sql): Promise<TeamMember[]> {
  const rows = await sql<{ topic: string; name: string; title: string; email: string; cc: string | null; phone: string }[]>`SELECT topic, name, title, email, cc, phone FROM portal_team`;
  const by = new Map(rows.map((r) => [r.topic, r]));
  return DEFAULT_TEAM.map((m) => {
    const r = by.get(m.topic);
    if (!r) return m;
    // The line that names a person follows the person.
    return { ...m, ...r, topic: m.topic, about: m.about.replace(m.name, r.name) };
  });
}

/** What n8n needs to write the email. */
export interface QuestionMail {
  id: string;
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

export const MAX_QUESTION_TRIES = 30;

export interface NewQuestion { portfolioId: string; /** Null: a lead, who has no account. */ userId: string | null; topic: AskTopic; mail: Omit<QuestionMail, 'id'> }

/** Save a question and try to send it now. Saved is the promise; 'pending' means the worker has it. */
export async function askNow(sql: Sql, q: NewQuestion, send: QuestionSender): Promise<'sent' | 'pending'> {
  const id = randomUUID();
  const mail: QuestionMail = { ...q.mail, id };
  await sql`INSERT INTO portal_question (id, portfolio_id, user_id, topic, mail, test, next_attempt_at)
            VALUES (${id}, ${q.portfolioId}, ${q.userId}, ${q.topic}, ${sql.json(mail as never)}, ${mail.test}, now() + ${LEASE_MS} * interval '1 millisecond')`;
  return attempt(sql, { id, mail, attempts: 0 }, send);
}

async function attempt(sql: Sql, row: { id: string; mail: QuestionMail; attempts: number }, send: QuestionSender): Promise<'sent' | 'pending'> {
  try {
    await send(row.mail);
  } catch (err) {
    const attempts = row.attempts + 1;
    const dead = attempts >= MAX_QUESTION_TRIES;
    const why = err instanceof Error ? err.message.slice(0, 200) : 'error';
    await sql`UPDATE portal_question SET attempts = ${attempts}, last_error = ${why}, status = ${dead ? 'dead' : 'pending'},
              next_attempt_at = now() + ${backoffMs(attempts)} * interval '1 millisecond' WHERE id = ${row.id}`;
    console[dead ? 'error' : 'warn'](`[ask] question ${row.id.slice(0, 8)} not sent (try ${attempts}): ${why}${dead ? '; kept in portal_question, needs a person' : ''}`);
    return 'pending';
  }
  await sql`UPDATE portal_question SET status = 'sent', attempts = attempts + 1, sent_at = now(), last_error = NULL WHERE id = ${row.id}`;
  return 'sent';
}

/** The worker's pass over questions still waiting. */
export async function sendDueQuestions(sql: Sql, send: QuestionSender, limit = 10): Promise<number> {
  const due = await sql<{ id: string; mail: QuestionMail; attempts: number }[]>`
    UPDATE portal_question SET next_attempt_at = now() + ${LEASE_MS} * interval '1 millisecond'
    WHERE id IN (SELECT id FROM portal_question WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id::text, mail, attempts`;
  let sent = 0;
  for (const row of due) if (await attempt(sql, row, send) === 'sent') sent++;
  return sent;
}
