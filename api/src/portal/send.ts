// Sends a portal sign-in code through n8n (the "WF-5 Portal sign-in code"
// workflow, docs/n8n/wf5-portal-code.json), which emails it with Brevo like
// the lead pipeline's other emails. Same base URL and gateway secret as the
// lead form (N8N_LEAD_WEBHOOK_BASE, app_secret n8n_gateway_secret).

import { RefusedError, type QuestionMail, type QuestionSender } from './ask';

type Secret = string | (() => Promise<string | undefined>) | undefined;

export function n8nCodeSender(baseUrl: string, secret: Secret, fetchImpl: typeof fetch = fetch) {
  return async (to: { email: string; name: string | null }, code: string): Promise<void> => {
    const key = typeof secret === 'function' ? await secret() : secret;
    if (!key || key.length < 32) throw new Error('gateway secret unavailable');
    const res = await fetchImpl(`${baseUrl}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WGC-Gateway': key },
      body: JSON.stringify({ email: to.email, name: to.name, code, minutes: 10 }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`n8n answered HTTP ${res.status}`);
  };
}

/** Longer than all of WF-6 (it stops itself after 30 s), shorter than a question's lease: we never give up on one still being sent. */
export const SEND_WAIT_MS = 45_000;

/** A question from an owner or a lead, by the "WF-6 Owner question" workflow (docs/n8n/wf6-owner-question.json). */
export function n8nQuestionSender(baseUrl: string, secret: Secret, fetchImpl: typeof fetch = fetch): QuestionSender {
  return async (mail: QuestionMail): Promise<void> => {
    const key = typeof secret === 'function' ? await secret() : secret;
    if (!key || key.length < 32) throw new Error('gateway secret unavailable');
    const res = await fetchImpl(`${baseUrl}/portal-question`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WGC-Gateway': key },
      body: JSON.stringify(mail),
      signal: AbortSignal.timeout(SEND_WAIT_MS),
    });
    // n8n says ok only after the email service took it; a 200 with anything else is not a delivery.
    const reply = await res.json().catch(() => null) as { ok?: unknown; refused?: unknown; why?: unknown } | null;
    if (reply?.refused === true) throw new RefusedError(`the email service refused it: ${String(reply.why ?? '').slice(0, 100)}`);
    if (!res.ok || reply?.ok !== true) throw new Error(`n8n answered HTTP ${res.status}${res.ok ? ' without ok' : ''}`);
  };
}
