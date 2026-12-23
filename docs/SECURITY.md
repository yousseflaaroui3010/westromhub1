# Security hardening: what changed and how to deploy it

Covers the 2026-11-10 audit (`WGC_Security_Audit_2026-11-10`) plus issues found
while fixing it. Companion changes live in `wgc-lead-pipeline` on the same
branch name.

## Request path after this change

```
visitor ─▶ Cloudflare ─▶ Railway edge ─▶ nginx (frontend service)
                                          │  derives real client IP
                                          │  per-IP limit_req / limit_conn
                                          │  adds X-Internal-Proxy-Token
                                          ▼
                                       API (private: api.railway.internal)
                                          │  per-route + per-session limits
                                          │  concurrency gate, daily read cap
                                          │  Turnstile-backed sessions
                                          ├─▶ extractor (private, Docling, no AI)
                                          └─▶ /api/leads/* ─▶ n8n WF-0 / WF-1
                                                (X-WGC-Gateway secret)
```

## Fixed

| Audit item | Fix | Where |
|---|---|---|
| API returned 502 / timed out | Root cause: nginx resolved `api.railway.internal` once at boot; the API redeployed on 2026-11-07 onto new private IPs, so every `/api` call hit dead addresses. nginx now re-resolves every 10 s. Reproduced and verified in Docker by moving the upstream to a new IP. | `nginx.conf.template` |
| Rate limiter trusts `X-Forwarded-For`, no expiry | XFF is never read. nginx derives the client from `CF-Connecting-IP` only when the Railway edge peer is a Cloudflare range, else `X-Real-IP`, and overwrites every identity header. API store has TTL eviction and a hard key cap, or Redis (`REDIS_URL`) for shared limits across replicas and restarts. | `nginx.conf.template`, `api/src/security/*` |
| Paid routes lack challenge, shared cost cap, concurrency | Turnstile-verified 30-min sessions required on paid routes (when keyed); per-IP and per-session quotas; 4 global / 1 per-client in-flight document reads; hard daily cap on reads (`EXTRACT_DAILY_CAP`, default 400; originally a cap on billable AI calls). nginx no longer strips `Origin`, and `INTERNAL_PROXY_TOKEN` refuses requests that skip nginx. | `api/src/app.ts` |
| Provider errors reach users | Public errors are fixed copy + `code` + `requestId`. Upstream detail is logged only, with key/token/URL-credential redaction. Tested with a mocked failure containing a fake key. | `api/src/http/errors.ts` |
| Weak AI input/output boundaries | Recommendations accept typed numbers + an allowlisted county only; status, explanation and county portal are computed server-side (rule engine mirrored, parity-tested). Extraction output validated field by field; a model's "not a document" text never reaches users. Recommendation HTML reduced to attribute-free `strong/b/em/i/p/ul/ol/li/br` on the server and again by DOMPurify in the browser. | `api/src/domain/*`, `src/lib/sanitize.ts` |
| Dependency advisories | API: hono 4.13, @hono/node-server 2, zod 4.6, @google/genai 1.52; unused `pdfjs-dist` removed. Frontend: dompurify 3.4.17, react-router 7.18.5. `npm audit --omit=dev`: 0 in both. Node 22 (20 is EOL). | `package*.json` |
| CSP `unsafe-inline` script, no HSTS | Inline nav script moved to `/site-nav.js`; `script-src` has no `unsafe-inline`. HSTS 180 d (no `includeSubDomains`/preload until every subdomain is checked). Added `frame-ancestors`, `base-uri`, `form-action`, `object-src`. Dotfiles return 404 instead of the SPA shell. | `nginx.conf.template` |
| `/privacy` 404, addresses logged | `/privacy` page written from the actual data flows (**needs counsel review**). Address and value logging removed. | `src/components/PrivacyView.tsx`, `api/src/adapters/index.ts` |

## Lead pipeline (LeadSimple) problems found and fixed

These were not in the audit. They come from reading the n8n workflows and the Railway setup.

1. **Anyone could mail anyone through Westrom's Brevo account.** The n8n token
   endpoint was public, tokens were reusable for 2 h, and `submission_id` is
   client-chosen. One script could create unlimited LeadSimple deals, send
   unlimited "new lead" emails to Jon/Ashley/Youssef, and send the guide email
   to any address on the internet. That is a spam relay that could get the
   Brevo account suspended. Fix: the `/api/leads/*` gateway with per-IP limits,
   at most 3 submissions per render token, one guide email per address per
   24 h, daily caps on submissions (300) and guide emails (150), and optional
   Turnstile. n8n accepts only gateway calls once `WGC_GATEWAY_SECRET` is set.
2. **No rate limiting existed in production.** The nginx limit in
   `wgc-lead-pipeline/infra` belonged to the abandoned VPS design. On Railway,
   n8n was called directly.
3. **Consent evidence was forgeable.** The IP came from the first
   `X-Forwarded-For` entry (client-controlled) and `ts` from the client clock.
   Now it uses the gateway-verified IP/UA and server receipt time.
4. **The documented embed snippet could not submit.** `data-endpoint=".../hook"`
   fell through to the SPA on Railway. `/hook/token` and `/hook/lead` now map to
   the gateway.
5. **The dedupe buffer was unbounded** (rewritten on every execution). It is now capped at 5000.

Still open (needs a decision or Railway access, not code):

- **n8n consolidated (2026-11-11).** n8n now runs as one `main` service in
  regular mode, pinned to `n8nio/n8n:2.44.4`, plus Postgres. The `worker`, `Redis`
  and its volume were deleted. Measured: n8n memory went from ~0.85 GB
  (main 0.41 + worker 0.43 + Redis 0.01) to ~0.69 GB on main alone (~19% less;
  main now runs the executions and JS task runner itself), with two fewer
  services to run and patch.
  `main`'s `/home/node/.n8n` is still ephemeral, so the estimator's
  `segment-index.json` and the metrics file are lost on each `main` redeploy.
  The index is currently missing (estimates fall back to RentCast market data):
  re-seed it (`wgc-lead-pipeline/infra/runbooks/deploy-estimator.md` STEP 1).
- **Metrics/dedupe use local files and workflow static data,** which race if
  executions overlap. At today's volume this is acceptable. If it grows, move
  them to Postgres.
- **Estimate-only submissions (no email) never reach LeadSimple** (WF-2 "Has
  contact?" has no false branch). This is intentional: no contact, no lead. Say
  so if the team expected otherwise.

## Data model

No new database is needed. The state these controls need is small, short-lived
counters (rate windows, token-use counts, a per-email-hash cooldown, daily
budgets). It lives in the API's counter store: memory by default, Redis with
`REDIS_URL`. Emails are stored only as SHA-256 hashes with a 24 h TTL.
`wgc-lead-pipeline` ADR-5 ("no lead database of ours") still holds.

The one model change worth considering later is a **delivery ledger**:
`submission_id → {status, deal_id, attempts, timestamps}`, with no PII. It would
let you reconcile "submitted vs. in LeadSimple" instead of relying on alert
emails. It touches ADR-5, so it is a product decision.

## Recommendations: templates, not AI (2026-11-11)

The rule engine already decides every outcome, so the recommendation text is
a template over its numbers (`api/src/domain/recommendations.ts`). No AI text
provider, no session, no budget slot; nothing leaves our server. The Groq and
Moonshot providers were removed; `GROQ_*`, `MOONSHOT_*` and
`OPENROUTER_TEXT_MODEL` are no longer read. Document reading moved to the private Docling `extractor` the same day, and
the remaining AI code (Gemini/OpenRouter providers, prompts, `@google/genai`)
was deleted; no AI keys are set anywhere. The daily cap and concurrency gate
now bound document reads (`EXTRACT_DAILY_CAP`, `EXTRACT_MAX_CONCURRENCY`;
the old `AI_*` names are still read as a fallback).

## Leads: accept, then deliver (2026-11-12)

Every accepted lead is written to the private Postgres (`lead` table, kept
permanently; owner decision, supersedes wgc-lead-pipeline ADR-5) before it
is handed to n8n WF-1. If n8n answers within 8 s the visitor sees the
estimate as before; otherwise the visitor still gets the normal success
answer, the lead stays `pending`, and the `worker` service (`node
dist/worker.js`, same image as the API) retries with backoff (30 s doubling
to hourly) until delivered. After 30 attempts it is marked `dead` and logged
as an error; it is never deleted. Rows are claimed with `FOR UPDATE SKIP
LOCKED` leases, so any number of API replicas and workers can share the
queue; WF-1 also dedupes on submission_id. If the database itself is down,
the API falls back to delivering directly.

Render tokens: the API can mint and verify them itself (`lead_token_key` in
`app_secret`), so the form keeps working while n8n is down. This is switched
on with `LEAD_TOKEN_ISSUER=api` only after WF-1 is imported with Header Auth
"WGC gateway" (value = `app_secret.n8n_gateway_secret`), because WF-1 then
trusts `gateway_verified` leads that waited in the queue past the 2 h token
window.

## Rental estimate from Rentvine (2026-11-12)

The `worker` service syncs active leases from Rentvine (corporation
`westromgroup`) at start when the data is over 20 h old and nightly at 03:17
America/Chicago; `NOTIFY rentvine_sync` runs it on demand. Its own client:
no connection to any other app. The key is read from this project's private
Postgres (`app_secret` rows `rentvine_api_key`, `rentvine_api_secret`, added
by a person in Railway's database view); it is never a variable. Read-only,
one request every 3 s, at most 40 pages; 429/5xx back off, 401/403 stop.
Only zip, beds, baths, sqft, rent, lease start date and an opaque unit id are
kept (`segment_index`); unchanged data is not rewritten; a partial read never
replaces a good index. Outcomes are in `rentvine_status`.

The API computes the estimate itself from that index (cached 10 min in
memory), so visitors get it even while n8n is down; n8n's estimate (RentCast)
is used only when ours has no data for the segment.

## Propertyware archive (2026-12-01)

Rentvine replaced Propertyware in November 2026. Owner statements before that
month can only be explained, and proven, from Propertyware's ledgers, which go
away with the subscription. The `worker` copies them once into this project's
private Postgres, then re-reads what changed once a week while the key works
(`api/src/propertyware/archive.ts`).

- **Key:** this project's own read-only Propertyware API key, three
  `app_secret` rows added by a person in Railway's database view:
  `propertyware_client_id`, `propertyware_client_secret`,
  `propertyware_system_id`. Never a variable, never borrowed from another app.
  Remove the rows to stop the archive.
- **Requests:** GET only, one every 250 ms, 500 records a page; redirects are
  refused so the key headers never reach another host; 429/5xx back off; 403
  on one list is recorded, the others go on, and the list is asked again each
  run (one request), so granting the permission on the key is enough; 401
  stops the run. The archive is complete only when every list is copied.
- **What is copied:** portfolios, buildings, leases, GL accounts, vendors,
  work orders, the general ledger, owner contributions and draws, bills, bill
  payments, vendor checks, lease charges, payments, refunds, credit memos,
  adjustments, discounts, journal entries, and the list of documents (not the
  files yet). Propertyware lists documents one record at a time, so they are
  read per portfolio, building, lease, bill, bill payment, work order and
  vendor once that list is copied in full, plus "OTHER" documents in one call. Money lists are read one calendar year at a time from 2000, so a
  run resumes where it stopped.
- **What is never stored:** SSNs, bank account and routing numbers, card
  numbers, tax ids, birth dates, vendors' account numbers (dropped at any
  depth before saving).
- **Evidence is never overwritten:** `pw_record` holds each record as last
  read, with a SHA-256 of its body; when Propertyware changes a record, the
  previous body is kept in `pw_record_change`.
- **Progress:** `pw_segment` (each list and year: done, refused, error) and
  `pw_archive_state` (complete, last refresh, last result). Runs start 3 min
  after the worker starts and hourly; `NOTIFY propertyware_archive` starts one
  now. A lease in `pw_archive_state` keeps two workers from running at once.
- Nothing in the archive is served to anyone yet; the owner statement pages
  that will read it are a later change, behind the portal's sign-in and roles.

## Owner portal (2026-11-16)

`/portfolio` is a signed-in page that shows one owner portfolio read from
Rentvine. It changes this project's data model: the private Postgres now
holds **owner and tenant names, owner emails, addresses and statement
amounts**, copied from Rentvine, plus portal sign-ins. `/portfolio-preview`
stays a demo with invented data and no server calls.

- **Sign-in: email + a 6-digit code, no passwords.** `POST /api/portal/login/start`
  decides who may get a code:
  - an email on a staff domain (`PORTAL_STAFF_DOMAINS`, default
    `westromgroup.com`): staff, every portfolio;
  - an email Rentvine lists on an active portfolio's owner contact: owner of
    those portfolios (Rentvine is the source of truth; nobody is invited);
  - an email an owner or staff added to a portfolio (an accountant).
  Anyone else gets the same answer and nothing is sent, so the form does not
  tell who is an owner. Codes: random 6 digits, stored as an HMAC keyed by the
  email (`portal_code`), 10 minutes, 5 tries, one live code per email.
  `POST /api/portal/login/verify` turns a right code into a session.
- **Sending.** The API asks n8n to email the code (`N8N_LEAD_WEBHOOK_BASE` +
  `/portal-code`, `X-WGC-Gateway` from app_secret `n8n_gateway_secret`, the
  lead form's secret). n8n's "WF-5 Portal sign-in code" sends it with Brevo
  and does not save successful executions (`docs/n8n/`).
- **Sessions.** Cookie `wg_portal`: HttpOnly, SameSite=Lax, Path=/api/portal,
  Secure behind HTTPS, 14 days; only a SHA-256 of the token is stored. Staff
  is the email's domain, checked on every request. Every POST must carry an
  allowed Origin (a missing Origin is refused).
- **Limits.** Codes: 10 per IP per 15 min and 5 per email per hour. Code
  checks: 20 per IP per 15 min. Portal reads have their own bucket in the API
  (900 per 15 min) and in nginx (`api_portal`, 120/min, burst 40), because a
  page loads a photo per home.
- **Access.** Every portfolio route works out the person's role on THAT
  portfolio. `portal/view.ts` cuts the data down by role on the server, from
  the same table as the page (`parity.test.ts` fails on any drift): owners see
  tenants as "Jordan P."; accountants get money, papers and tax dates and no
  homes or tenants at all; only staff see owners' emails.
- **Rentvine.** Read only, through this project's own key (app_secret
  `rentvine_api_key` / `rentvine_api_secret`), one request at a time, 0.8 s
  apart. Shared lists (portfolios, owners, properties, units, active leases)
  are kept 6 hours in `portal_cache` and refreshed in the background (owners
  sign in against them); one portfolio is kept 24 hours in `portal_snapshot`,
  or 55 minutes while one of its homes is empty or changing tenants. That hourly
  read asks only for leases changed since the last one and for the listings
  (four requests, shared by every portfolio), then for that portfolio. It runs
  when someone opens the page, in one API copy only; after a failed read the
  saved page serves for 10 minutes before the next try.
  Staff can force a re-read. Photos only from `https://cdn.rentvine.com/`, only
  for a home in the person's portfolio; documents and statements only by an id
  in that portfolio's snapshot.
- **Locking someone out.** Owner access follows Rentvine: change the owner
  email there and their access follows at the next list refresh (6 h). To
  lock an account at once: `UPDATE portal_user SET disabled_at = now() WHERE
  email = '...'` (sessions stop and no new code is sent). Removing an added
  person: "Remove" in the Access section. To end every session: `DELETE FROM
  portal_session`. The tables `portal_invite` and `portal_user.password_hash`
  are left from the first version and unused.


**Money and care (2026-11-16).** Every 6 hours the API reads the account's
Rentvine transactions of the last 12 months (`GET /accounting/transactions/search`,
not voided) in one sweep, as the deposit dashboard's Owners read does, and keeps
each portfolio's rows in `portal_ledger` (replaced whole by each sweep). The page
shows months, the year's totals, bills paid and recent payouts to people with
`money:view` on that portfolio only. Maintenance requests come from PropertyMeld
(read only; OAuth client credentials in `PROPERTYMELD_CLIENT_ID`,
`PROPERTYMELD_CLIENT_SECRET`, `PROPERTYMELD_MULTITENANT_ID` (or `PM_CLIENT_ID`,
`PM_CLIENT_SECRET`, `PM_MULTITENANT_ID`) or the matching app_secret rows). Only a request's short title, status, priority, dates, the vendor who
accepted it and the next booked visit are kept: no estimates, no tenant names, phones, emails or long descriptions. Without the keys the
Care chapter shows Rentvine's paid repairs only.

**The monthly statement (PDF).** "Download statement" makes the file in the owner's browser from the lines already on
their page (`src/portfolio/map/statement.ts`, `pdf-lib`, loaded when pressed): no new route, nothing stored, tenants
never named. It says it matches Rentvine's own statement only when Rentvine has one for exactly that month and what came
in, what went out and what was paid are all the same to the cent.

**Repair photos.** Staff open a repair on an owner's page and see the photos
Property Meld holds, through the API (`GET .../repairs/{request}/files`, staff
only; the links never reach the browser). What they choose is redrawn in their
browser at 1600 pixels at most, which drops everything the phone wrote into the
file, and the API refuses a copy that still carries EXIF, XMP, IPTC or a comment.
Only that copy is stored (`portal_repair_photo`, 12 per repair at most); owners
get it from `.../repairs/shown/{photo}` and nothing else. Taking a photo back
deletes it. Each step is in `portal_audit` (`repair_photo_*`). Property Meld's
login goes to its own API only; its file links are followed over HTTPS to public
addresses only (`publicGet.ts`).

**Empty homes: showings, visits, bids (2026-12-22).** For a home without a
tenant the API asks RentEngine for its price, showings and applications of the
last 30 days and visitors' comments (`showings.ts`; app_secret
`rentengine_api_key`, a read-only key), and zInspector for the days of its
vacant-walk reports (`walks.ts`; app_secret `zinspector_api_key`, "id:secret";
the key's allowed sites must include https://wgcassetguide.com). Both are only
read, about once an hour for the whole account, outside the Rentvine queue and for
45 seconds at most; showings older than a day are not shown. Prospects' names never leave
`showings.ts`, and a phone or email inside a comment is blanked; of a report only
its day is kept, never its link, words or photos, which can show a lockbox. A home
is matched by street, and by city or ZIP: any doubt shows nothing.
Owners see showings and visits only once staff turn them on for everyone ("For
staff: what the owner sees", on any empty home's page). A visitor's comment and a
bid (typed in by staff; no tool holds bids) show only when staff tick them. Each
step is in `portal_audit`. A lease Rentvine still calls active is over here once
its move-out date has passed.

**The staff platform's answers (2026-12-23).** `platform.ts` reads LeadSimple's,
ClickUp's, zInspector's and RentEngine's facts from Westrom's staff platform
(three addresses made for this site; app_secret `staff_platform_key`, the same key
as in its Settings, Connections). It sends counts, kinds, stages and days, never
codes, tenants' or staff names. Where it answers, it stands over our own two
readers above (what those find stays where it has nothing to tell). A part it did not read, or read more than 36 hours ago, is "not
known", never "nothing"; what is saved here is told until it is 48 hours old by
the platform's own reading. An owner reads the stage's number and the tasks done of
this turnover, and the inspections of it or of the people who live there now, for four kinds of work (moving out, make-ready,
marketing, moving in): a legal, renewal or office process is never told, and staff's
own stage names stay on the staff panel. Nothing shows until staff turn it on for
every owner. A lead's stage is found by a keyed mark of the email, never the email,
and is shown on the staff desk only. For the platform's rent, the lead's address,
size and rooms go to the platform, only when the address is whole.

**What a line of money is called (2026-12-22).** Rentvine posts Westrom's own
charges as bills. `ledger.ts` tells them apart by Rentvine's wording: "Management
Fee", "Lease Fee" and "Lease Renewal" are Westrom's fees; "... for 12/2026" (late,
benefit, pet, returned payment, notice) is a fee the tenant paid that goes on to
Westrom; the rest are repairs and bills. If staff change those wordings in
Rentvine, change them there too, or a fee shows as a repair.

**County values and nearby rents.** A home in Tarrant County shows the county's
value from the public property file (`county.ts`), only when the file leaves no
doubt which home it is; the county's owner name never reaches the page. An empty
home shows what at least three of our homes nearby rent for: rent, size and
bedrooms, never which homes.

**Street pictures (Google Street View).** For a home with no listing picture in
Rentvine, the API asks Google's Street View Static API for the picture of the
home's address (server side; the key, `GOOGLE_MAPS_API_KEY` or app_secret
`google_maps_api_key`, never reaches the browser and is never logged). The free
metadata call runs first, so a miss bills nothing. Only the address is sent to
Google. Each picture is kept in `portal_streetview` and fetched once; a miss is
asked again after 30 days. Without a key nothing is asked or remembered.

**Home pictures added by staff.** When Rentvine has no picture of a home, staff
(and only staff) can add one from the home's panel: `POST
/api/portal/portfolios/{id}/photo/{home}` with the image as the body. The API
checks the staff role, the Origin header, that the home is on that portfolio,
the size (8 MB; nginx allows 9 MB on that path only) and the image type by its
first bytes (JPEG, PNG, WebP, GIF). The picture is stored in `portal_photo`,
shown before Rentvine's, served only to people on the portfolio, and every add
or remove is written to `portal_audit`.

## Lead pages and the assistant connector (2026-12-22)

- **Lead page** (`/portfolio/lead/<token>`, `api/src/portal/leads.ts`): opened by a random 128-bit link, no sign-in,
  never indexed. It stops after 120 days or when staff close it. A draft answers 404 to everyone but staff. The staff
  notes (name on the deed, mailing address, other homes) are in `homes[].sheet` and never leave with the public answer;
  nor do staff emails, or the street of any other client's home nearby.
- **Nothing opens unseen.** Every change names the `version` of the page the person saw and is refused if it moved on.
  Opening needs the prices of every home. A home is certain only when it is the one home with that street line and the
  county's city is the one asked for; otherwise a person picks.
- **Emails typed on a lead page** are used for that question only: the link may have been passed on.
- **Pictures** (Google bills each): at most 60 a day per page and 1,500 a day for all pages.
- **A sales report and a video** (`leadExtras.ts`), added by staff to one page. The report is a PDF of 10 MB at most (nginx
  allows 11 MB on that path only), checked by its first bytes, kept in `portal_lead_report` and deleted when it is taken
  off. It leaves by one route, `/api/portal/lead/<token>/report`, with the page's own rules: a draft, closed or old page
  gives a stranger nothing. No list of pages and no assistant ever gets the file. A video is a Loom, YouTube or Vimeo
  link: only its number is kept and the page writes the player's address itself; the player loads when the lead presses
  play. The CSP's `frame-src` names those three players. Each step is in `portal_audit` (`lead_report_*`,
  `lead_video_*`).
- **County file**: read from disk, checked before it replaces the good one, refreshed in the background.
- **Assistant connector** (`/api/mcp`, `api/src/portal/connector.ts`): staff ask Claude or Grok to look up a home, draft
  a page, or read who opened what. That includes leads' names, emails and phone numbers. The person signs in at
  `/portfolio/connect` (OAuth code flow with PKCE); only the return addresses the two companies publish are accepted.
  Tokens are kept as hashes; access lasts one hour, refresh 60 days, replaced on each use. The replaced one works for
  another 60 seconds (a lost answer), and ends the connection when used later. Westrom staff only, checked on every
  call. An assistant cannot open a page, change an open one, or send anything, and must have a person confirm the home
  unless it is certain. To cut one person off, set `portal_user.disabled_at`; everyone, empty `portal_connector`.

## Two API copies, shared limits, uptime alert (2026-11-12)

The API runs as two always-on replicas behind Railway's edge, so a crash or
deploy never drops requests (it does not sleep: nginx reaches it over the
private network, which refuses connections while a service is asleep; that
caused 502s on the lead form on 2026-11-12). Rate-limit and abuse counters
(per-IP limits, token-reuse cap, guide-email cooldown, daily caps) live in
the private Postgres (`rate_counter`, UNLOGGED, one atomic upsert each), so
the limits stay global across replicas; database trouble degrades to
per-process limits, never to a failed request. The worker sweeps expired
counters.

`GET /api/leads/health` (counts and ages only) answers 503 when a lead has
waited over 90 min, any lead failed for good in 24 h, or Rentvine has not
synced in 48 h. A Sentry uptime monitor watches it.

## Railway configuration (2026-11-11)

- frontend + api: serverless (sleep after idle), healthchecks (`/`, `/health`),
  restart ON_FAILURE x10, watch paths so each only rebuilds on its own files,
  and `RAILWAY_DOCKERFILE_PATH` pinned. Without it, a dashboard "Redeploy"
  rebuilt the frontend with Railpack/Caddy (no nginx, no `/api` proxy): the
  site's `/api` was down for ~35 minutes on 2026-11-10 until this was set.
- api: the Railway-generated public domain was removed; `api.wgcassetguide.com`
  stays attached (token-locked) until its Cloudflare DNS record is deleted.
- n8n: see "n8n consolidated" above.

## Environment variables

API service:

| Var | Required | Notes |
|---|---|---|
| `INTERNAL_PROXY_TOKEN` | yes | Same value on the frontend service. `openssl rand -hex 32` |
| `ALLOWED_ORIGINS` | yes | `https://wgcassetguide.com` |
| `LEAD_ALLOWED_ORIGINS` | no | Default `https://wgcassetguide.com,https://westromgroup.com,https://www.westromgroup.com` |
| `N8N_LEAD_WEBHOOK_BASE` | yes | `https://main-production-bf72.up.railway.app/webhook/d043c102d78e` |
| `N8N_GATEWAY_SECRET` | yes | ≥ 32 chars; same value as `WGC_GATEWAY_SECRET` on n8n |
| ~~`TURNSTILE_SECRET_KEY`~~ | **not a variable** | The Turnstile secret is a row in the private database: `app_secret` name `turnstile_secret_key`, added by a person in Railway's database view; restart the API after adding it. Absent = no challenge. (The variable is read only for local development.) |
| ~~`SESSION_SECRET`~~ | **not a variable** | Generated on first use in `app_secret` (`session_secret`) and shared by both API copies, so a session issued by one copy is valid on the other. Delete the variable if it is still set |
| `LEAD_REQUIRE_TURNSTILE` | later | `true` only after the widget carries `data-turnstile-sitekey` everywhere |
| `EXTRACTOR_URL` | recommended | `http://${{extractor.RAILWAY_PRIVATE_DOMAIN}}:8080`. Document reading via the private Docling service (no AI). Unset = legacy AI vision chain |
| `DATABASE_URL` | recommended | `${{Postgres.DATABASE_URL}}`, the project's private Postgres (no TCP proxy). Holds the API↔extractor token in `app_secret`, generated on first use; it is never a variable. Same reference on the extractor |
| `REDIS_URL` | no | Not used: with `DATABASE_URL` the rate-limit counters are shared by every API copy in Postgres (`rate_counter`) |
| `EXTRACT_DAILY_CAP` | no | Default 400 document reads per UTC day |
| `LEAD_DAILY_SUBMIT_CAP` / `LEAD_DAILY_GUIDE_EMAIL_CAP` | no | Defaults 300 / 150 |

Frontend service: `INTERNAL_PROXY_TOKEN` (same value), `API_UPSTREAM`
(unchanged), and optionally `VITE_TURNSTILE_SITE_KEY` (a public key, baked into
the build). `VITE_API_BASE_URL` must NOT be set in production: the site calls
its own `/api` (deleted 2026-11-13; the API has no public address). The old
AI variables (`OLLAMA_BASE_URL`, `TEXT_MODEL`, `VISION_MODEL`, `ESTATED_API_KEY`,
`AI_DAILY_CALL_CAP`) are gone and no longer read.

n8n `main`: `WGC_GATEWAY_SECRET` (step 6 below).

## Deploy order

Each step is safe on its own. Stop at any step if a check fails.

1. **Immediate outage relief (optional, before merging):** redeploy the
   frontend service. Restarting nginx re-resolves the API's current IP. This
   holds until the API's next redeploy.
2. Generate three secrets: `INTERNAL_PROXY_TOKEN`, `SESSION_SECRET`,
   `N8N_GATEWAY_SECRET`.
3. Set the API and frontend variables above. Old code ignores them, so this is
   safe before merge. It triggers redeploys, which also gives the step 1 relief.
4. Merge. Railway deploys both services from `main`. Check:
   - `https://wgcassetguide.com/taxes`: upload a notice; values + recommendation appear.
   - `/analysis`: submit; the estimate appears and a LeadSimple deal is created.
   - `curl -X POST https://api.wgcassetguide.com/api/recommend-tax` returns `403 forbidden`.
5. Remove the API's public domains (`api.wgcassetguide.com` and the
   `*.up.railway.app` one) once you confirm nothing else calls them. Nothing in
   either repo does. The token from step 3 already blocks them.
6. **n8n lock:** import the updated WF-0 and WF-1 from `wgc-lead-pipeline`,
   Publish both, then set `WGC_GATEWAY_SECRET` on n8n `main`. Setting it
   redeploys `main` and **wipes the estimator index**; re-seed right after. Confirm a direct
   `GET .../webhook/d043c102d78e/token` now returns an empty body.
7. Turnstile: create one widget in Cloudflare (Managed mode) with hostnames
   `wgcassetguide.com`, `westromgroup.com` and `www.westromgroup.com`. Add the
   SECRET key as an `app_secret` row named `turnstile_secret_key` (database
   view, never a variable) and restart the API; its log then says
   `Bot challenge: Turnstile on`. Set the public SITE key as
   `VITE_TURNSTILE_SITE_KEY` on the frontend service (a build-time value) and
   redeploy it. For the lead form, add `data-turnstile-sitekey` to every
   embed, then set `LEAD_REQUIRE_TURNSTILE=true` on the API.
8. AI provider keys: none are used any more (all removed from Railway on
   2026-11-11). Revoke the old OpenRouter / Groq / Google AI / Moonshot keys
   in those dashboards so they cannot be misused.

## Verification done in this branch

- API: 95 tests (security, gateway, contracts, parity), lint, `npm audit` clean.
- Frontend: 31 tests, lint, build, `npm audit` clean.
- Real nginx 1.31 container: config test, identity derivation (Cloudflare
  vs. direct peer, forged headers), per-client 429s with JSON body, dotfile
  404s, security headers, body limits, `/hook` alias, and DNS re-resolution
  after the upstream moved IPs.
- Compiled API behind real nginx: internal-token gate, CORS, generic errors
  on real provider 401s with redacted logs. Real Redis: atomic counters,
  expiry, degraded mode when Redis is down.
- Browser (Playwright) against the full local stack: lead form submit through
  the gateway (gateway secret and allowlisted body reached the fake n8n; the
  estimate rendered), all SPA routes and the static pages load with zero CSP
  or console errors, mobile nav works without inline script.
- Not verified here: a Docker image build (the sandbox's network proxy is not
  reachable from inside `docker build`), real Turnstile keys, and real n8n.
