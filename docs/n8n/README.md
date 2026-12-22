# n8n: portal sign-in code (WF-5)

The owner portal (`/portfolio`) signs people in with a 6-digit code. The API
decides who may get one, then asks n8n to email it, like the lead pipeline's
other emails (Brevo, `BREVO_API_KEY` and `MAIL_FROM` on the n8n service).

`wf5-portal-code.json` is that workflow. It lives here because the API calls
it; the other workflows are in `wgc-lead-pipeline/n8n/workflows`.

**Installed 2026-11-16** in Westrom's n8n (main-production-bf72.up.railway.app)
as workflow `aUgppmCsVqF8UaXY`, published, webhook `d043c102d78e/portal-code`,
credential **X-WGC-Gateway** (the Header Auth credential WF-1 uses). A call
without the gateway header answers 403.

To import it again elsewhere:

1. n8n → Workflows → Import from file → `wf5-portal-code.json`.
2. Open **POST /portal-code**: Credential = the Header Auth credential WF-1 uses
   (named **X-WGC-Gateway** in Westrom's n8n). Check the path is `<hook id>/portal-code`
   with the same hook id as WF-1's `<hook id>/lead`.
3. **Publish** (top right). The API calls
   `N8N_LEAD_WEBHOOK_BASE + /portal-code` with `X-WGC-Gateway`.

Executions that succeed are not saved (`saveDataSuccessExecution: none`), so
codes do not sit in n8n's execution history.

# n8n: a question from an owner or a lead (WF-6)

"Who to ask" on the owner page, and the questions on a lead's page, go to the
person who answers them (`api/src/portal/ask.ts`). `wf6-owner-question.json`
emails each one with Brevo: to @westromgroup.com only, with the asker as
Reply-To. `who: "lead"` makes it a "New lead" email whose button opens the lead
desk; `link` may only be a path on https://wgcassetguide.com.

The API calls `N8N_LEAD_WEBHOOK_BASE + /portal-question` with `X-WGC-Gateway`.
To check an installation without sending anything, post a full question (a UUID
as `id`) with `"check": true`.

## Once, not twice

A slow answer used to mean a second email: the API gave up after 12 seconds,
while Brevo had 15 to answer. Now:

- **One id, one email.** The question's id goes to Brevo as its idempotency
  key: in the JSON body, `"headers": { "idempotencyKey": "<uuid>" }` (not an HTTP
  header). Brevo sends one email per key for 30 minutes and answers a repeat
  with 400 `duplicate_parameter`, which the node "Sent, now or before?" counts as
  sent. When Brevo refuses for good (no credit, a bad address) nothing was sent,
  and the next try gets a new key: a used-up key never passes for a delivery. Source: https://developers.brevo.com/docs/heterogenous-versions-batch-emails
  (its example is this same `POST /v3/smtp/email`).
- **The next try comes at most 10 minutes later**, inside the key's life (30
  minutes in Brevo's guide, 15 in an older changelog). The one gap left: Brevo
  takes the email, its answer is lost, and n8n is then down for longer than the
  key lives. That question can arrive twice; it is never lost.
- **Nobody tries while another still is.** Brevo has 15 s, the whole workflow
  30 s (`executionTimeout`), the API waits 45 s, and a question is leased to one
  sender for 120 s. A test reads these numbers from the JSON and the code.

Not used, on purpose: the Remove Duplicates node notes an id when it first sees
it, so a question whose first try failed would be dropped as "seen"; and n8n's
own docs call workflow static data experimental.

## Installing a change

Import it like WF-5 (same credential, same hook id in the path), or `PUT` its
`name`, `nodes`, `connections` and `settings` to `/api/v1/workflows/{id}`. First
copy the `credentials` of the live **POST /portal-question** node into the file
you send: here the credential's id is empty, because it belongs to one n8n.

The new workflow works with the old API and the old workflow with the new API,
so the order does not matter. After it is live, post the same test question
twice (`"test": true`, to yourself, same `id`): both answers must say
`{"ok": true}` and one email must arrive.

## When it cannot be sent

A question that cannot be sent is kept in `portal_question` and tried again by
the worker for about a day. `/api/leads/health` turns red after 90 minutes
(`questionsStuck`, owners' and leads' questions alike) and the uptime monitor
tells a person. Staff see the question itself on `/portfolio/team`, with who
asked; "I called them" closes it. The owner sees "Not sent. Please call".

An address can bounce after Brevo accepted it, and we are not told. So every
question has two readers: the person who answers, and whoever is in copy; when
nobody is, the front desk. The exceptions are an owner's word to Jon, which may
be about the desk, and questions that go to the front desk itself.
