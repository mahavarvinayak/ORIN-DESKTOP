-- ORIN CRM migration 002: the send outbox.
--
-- One row per outgoing message. A worker claims a row (state SENDING + a fresh
-- claim_token), talks to the provider, then records the outcome. A lease that
-- expires is resolved to UNKNOWN, never back to QUEUED: a message whose send
-- may have happened must be reconciled with the provider before any retry.
--
-- Applied after schema.sql (migration 001) and tracked with PRAGMA user_version.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS outbox (
  message_id      TEXT PRIMARY KEY NOT NULL
    REFERENCES messages(id) ON DELETE CASCADE,
  state           TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (state IN ('QUEUED', 'SENDING', 'UNKNOWN', 'SENT', 'FAILED')),
  claim_token     TEXT,
  claimed_at      TEXT,
  heartbeat_at    TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider        TEXT NOT NULL DEFAULT '',
  provider_msg_id TEXT,
  sent_folder_uid TEXT,
  last_error      TEXT,
  outcome_known   INTEGER NOT NULL DEFAULT 0 CHECK (outcome_known IN (0, 1)),
  next_attempt_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS outbox_state ON outbox(state);

-- A provider message id identifies one send; it must never be recorded twice.
CREATE UNIQUE INDEX IF NOT EXISTS outbox_provider_msg
  ON outbox(provider, provider_msg_id) WHERE provider_msg_id IS NOT NULL;

PRAGMA user_version = 2;
