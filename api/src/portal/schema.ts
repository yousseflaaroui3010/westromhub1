// Owner portal tables in the project's private Postgres.
// People, their access to portfolios, sessions and invites, plus the copies of
// Rentvine data the portal shows (owner and tenant names, addresses, money).
// Nothing here is reachable without a signed-in session: see portal/routes.ts.

export const PORTAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS portal_user (
  id             bigserial PRIMARY KEY,
  email          text NOT NULL UNIQUE CHECK (email = lower(email)),
  name           text NOT NULL,
  password_hash  text,
  staff          boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  disabled_at    timestamptz
);
CREATE TABLE IF NOT EXISTS portal_member (
  portfolio_id   text NOT NULL,
  user_id        bigint NOT NULL REFERENCES portal_user(id) ON DELETE CASCADE,
  role           text NOT NULL CHECK (role IN ('owner', 'accountant', 'prospect')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, user_id)
);
CREATE INDEX IF NOT EXISTS portal_member_user ON portal_member (user_id);
CREATE TABLE IF NOT EXISTS portal_session (
  token_hash     text PRIMARY KEY,
  user_id        bigint NOT NULL REFERENCES portal_user(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  ip             text
);
CREATE INDEX IF NOT EXISTS portal_session_user ON portal_session (user_id);
CREATE TABLE IF NOT EXISTS portal_invite (
  token_hash     text PRIMARY KEY,
  email          text NOT NULL CHECK (email = lower(email)),
  staff          boolean NOT NULL DEFAULT false,
  portfolio_id   text,
  role           text CHECK (role IN ('owner', 'accountant', 'prospect')),
  created_by     bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz,
  CHECK (staff OR (portfolio_id IS NOT NULL AND role IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS portal_code (
  email          text PRIMARY KEY CHECK (email = lower(email)),
  code_hash      text NOT NULL,
  expires_at     timestamptz NOT NULL,
  attempts       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS portal_cache (
  name           text PRIMARY KEY,
  data           jsonb NOT NULL,
  fetched_at     timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_snapshot (
  portfolio_id   text PRIMARY KEY,
  state          text NOT NULL CHECK (state IN ('building', 'ready', 'error')),
  data           jsonb,
  error          text,
  started_at     timestamptz,
  fetched_at     timestamptz
);
-- A home's picture added by staff (the real photo when Rentvine has none), shown before Rentvine's.
CREATE TABLE IF NOT EXISTS portal_photo (
  portfolio_id   text NOT NULL,
  home_id        text NOT NULL,
  bytes          bytea NOT NULL,
  type           text NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  uploaded_by    bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, home_id)
);
-- A repair's photo staff chose to show the owner: a clean, smaller copy (portal/repairPhotos.ts). Taking it back deletes it.
CREATE TABLE IF NOT EXISTS portal_repair_photo (
  id             uuid PRIMARY KEY,
  portfolio_id   text NOT NULL,
  meld_id        text NOT NULL,
  file_id        text NOT NULL,
  stage          text CHECK (stage IN ('before', 'after')),
  bytes          bytea NOT NULL,
  approved_by    bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  approved_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (portfolio_id, meld_id, file_id)
);
-- What a visitor said of an empty home, once staff chose to show it (portal/vacant.ts). Hidden again: deleted.
CREATE TABLE IF NOT EXISTS portal_visitor_comment (
  portfolio_id   text NOT NULL,
  home_id        text NOT NULL,
  unit_id        text NOT NULL,
  key            text NOT NULL,
  said_on        date,
  text           text NOT NULL,
  shown_by       bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  shown_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, home_id, unit_id, key)
);
-- A bid for an empty home, typed in by staff. The owner sees it only when shown.
CREATE TABLE IF NOT EXISTS portal_bid (
  id             uuid PRIMARY KEY,
  portfolio_id   text NOT NULL,
  home_id        text NOT NULL,
  work           text NOT NULL,
  vendor         text NOT NULL,
  cents          bigint NOT NULL CHECK (cents > 0),
  shown          boolean NOT NULL DEFAULT false,
  created_by     bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS portal_bid_home ON portal_bid (portfolio_id, home_id, created_at);
-- Homes Google Street View has no picture of (asked again after 30 days). The
-- pictures themselves are never kept: Google's terms do not allow a copy, so
-- the ones stored until December 2026 are deleted here.
CREATE TABLE IF NOT EXISTS portal_streetview (
  portfolio_id   text NOT NULL,
  home_id        text NOT NULL,
  checked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, home_id)
);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'portal_streetview' AND column_name = 'bytes') THEN
    EXECUTE 'DELETE FROM portal_streetview WHERE bytes IS NOT NULL';
    ALTER TABLE portal_streetview DROP COLUMN bytes, DROP COLUMN type;
  END IF;
END $$;
-- Each portfolio's transactions of the last 12 months (Rentvine's accounting
-- transactions), replaced whole by each sweep (every 6 hours).
CREATE TABLE IF NOT EXISTS portal_ledger (
  portfolio_id   text PRIMARY KEY,
  rows           jsonb NOT NULL,
  fetched_at     timestamptz NOT NULL
);
-- Who answers what, where staff changed the default (portal/ask.ts).
CREATE TABLE IF NOT EXISTS portal_team (
  topic          text PRIMARY KEY,
  name           text NOT NULL,
  title          text NOT NULL,
  email          text NOT NULL,
  cc             text,
  phone          text NOT NULL,
  updated_by     bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
-- Owners' questions: saved first, then emailed. A person closes a dead one with status = 'closed'.
CREATE TABLE IF NOT EXISTS portal_question (
  id              uuid PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(),
  portfolio_id    text NOT NULL,
  user_id         bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  topic           text NOT NULL,
  mail            jsonb NOT NULL,
  test            boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead', 'closed')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  sent_at         timestamptz
);
CREATE INDEX IF NOT EXISTS portal_question_due ON portal_question (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS portal_question_mine ON portal_question (portfolio_id, user_id, created_at DESC);
-- A lead's own page (portal/leads.ts): opened by its link, no sign-in. What only staff may see is in homes[].sheet.
CREATE TABLE IF NOT EXISTS portal_lead (
  id             uuid PRIMARY KEY,
  token          text NOT NULL UNIQUE,
  name           text NOT NULL,
  email          text,
  homes          jsonb NOT NULL,
  status         text NOT NULL CHECK (status IN ('draft', 'open', 'closed')),
  created_by     bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL
);
-- version: goes up on every change, so two people cannot overwrite each other.
ALTER TABLE portal_lead ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
-- The website leads (lead.submission_id) this page is for: someone may use the form once per home.
ALTER TABLE portal_lead ADD COLUMN IF NOT EXISTS submission_ids uuid[] NOT NULL DEFAULT '{}';
-- A video staff added: { site, id, hash, at }, never the link that was pasted (portal/leadExtras.ts).
ALTER TABLE portal_lead ADD COLUMN IF NOT EXISTS video jsonb;
-- The sales report (a PDF) staff added to one page. Taking it off deletes it.
CREATE TABLE IF NOT EXISTS portal_lead_report (
  lead_id        uuid PRIMARY KEY REFERENCES portal_lead(id) ON DELETE CASCADE,
  bytes          bytea NOT NULL,
  added_by       bigint REFERENCES portal_user(id) ON DELETE SET NULL,
  added_at       timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_lead_event (
  id             bigserial PRIMARY KEY,
  lead_id        uuid NOT NULL REFERENCES portal_lead(id) ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  kind           text NOT NULL,
  key            text NOT NULL,
  label          text NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_lead_event_lead ON portal_lead_event (lead_id, at);
-- Claude, signed in as a staff member (portal/connector.ts). Only hashes of the code and tokens are kept.
-- expires_at: the code's end until it is used, then the refresh token's.
CREATE TABLE IF NOT EXISTS portal_connector (
  id               uuid PRIMARY KEY,
  user_id          bigint NOT NULL REFERENCES portal_user(id) ON DELETE CASCADE,
  code_hash        text UNIQUE,
  challenge        text NOT NULL,
  redirect_uri     text NOT NULL,
  access_hash      text UNIQUE,
  access_expires   timestamptz,
  refresh_hash     text UNIQUE,
  old_refresh_hash text,
  rotated_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_audit (
  id             bigserial PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  user_id        bigint,
  action         text NOT NULL,
  portfolio_id   text,
  detail         text,
  ip             text
);
CREATE INDEX IF NOT EXISTS portal_audit_at ON portal_audit (at DESC);
`;
