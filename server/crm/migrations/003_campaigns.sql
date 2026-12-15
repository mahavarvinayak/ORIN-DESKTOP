-- ORIN CRM migration 003: campaign enrollments and their sequence state.
--
-- One row per opportunity enrolled in a campaign. `steps` is the JSON sequence
-- the enrollment walks, `step_index` is where it is, and `pending_message_id`
-- is the draft currently between steps. `paused_by` records who paused it so a
-- campaign resume never restarts an enrollment stopped by a reply or a bounce.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS campaign_enrollments (
  id                 TEXT PRIMARY KEY,
  campaign_id        TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  opportunity_id     TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  status             TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PAUSED', 'COMPLETED', 'STOPPED')),
  paused_by          TEXT
    CHECK (paused_by IS NULL OR paused_by IN ('CAMPAIGN', 'REPLY', 'BOUNCE')),
  step_index         INTEGER NOT NULL DEFAULT 0 CHECK (step_index >= 0),
  steps              TEXT NOT NULL DEFAULT '[]',
  pending_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  next_step_at       TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (campaign_id, opportunity_id)
);

CREATE INDEX IF NOT EXISTS campaign_enrollments_due
  ON campaign_enrollments(campaign_id, status, next_step_at);

CREATE INDEX IF NOT EXISTS campaign_enrollments_pending
  ON campaign_enrollments(pending_message_id);
