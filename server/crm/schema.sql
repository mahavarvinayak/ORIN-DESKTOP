-- ORIN CRM schema (V1)
--
-- Engine: SQLite 3 via node:sqlite (DatabaseSync).
--
-- Conventions
--   * ids are TEXT PRIMARY KEY (uuid), except activities.id (INTEGER autoincrement).
--   * timestamps are ISO-8601 UTC strings, e.g. 2026-12-12T09:30:00.000Z.
--   * enum columns are guarded by CHECK constraints that match the unions in types.ts.
--   * JSON columns are TEXT holding a JSON document (tags, slop_flags, detail, meta).
--
-- This file is migration 001: forward-only, applied once, tracked with PRAGMA user_version.
-- It is idempotent so a fresh database can be bootstrapped from it directly.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  domain     TEXT NOT NULL DEFAULT '',
  size       TEXT NOT NULL DEFAULT '',
  summary    TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS people (
  id           TEXT PRIMARY KEY,
  company_id   TEXT REFERENCES companies(id) ON DELETE CASCADE,
  full_name    TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  email        TEXT NOT NULL DEFAULT '',
  email_status TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (email_status IN (
      'UNVERIFIED', 'VERIFIED', 'MX_SYNTAX_ONLY', 'INVALID_SYNTAX',
      'DISPOSABLE', 'NO_MX_RECORD', 'UNDELIVERABLE'
    )),
  linkedin_url TEXT NOT NULL DEFAULT '',
  location     TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED')),
  drip_min   INTEGER NOT NULL DEFAULT 0 CHECK (drip_min >= 0),
  drip_max   INTEGER NOT NULL DEFAULT 0 CHECK (drip_max >= 0),
  daily_cap  INTEGER NOT NULL DEFAULT 0 CHECK (daily_cap >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunities (
  id         TEXT PRIMARY KEY,
  person_id  TEXT REFERENCES people(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  stage      TEXT NOT NULL DEFAULT 'SIGNAL'
    CHECK (stage IN (
      'SIGNAL', 'ENRICHED', 'VERIFIED', 'DRAFT_READY', 'APPROVED',
      'SENT', 'REPLIED', 'BOUNCED', 'ARCHIVED'
    )),
  icp_score  INTEGER NOT NULL DEFAULT 0 CHECK (icp_score BETWEEN 0 AND 100),
  value      TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT '',
  proof_hook TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id             TEXT PRIMARY KEY,
  opportunity_id TEXT REFERENCES opportunities(id) ON DELETE CASCADE,
  campaign_id    TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  person_id      TEXT REFERENCES people(id) ON DELETE SET NULL,
  channel        TEXT NOT NULL DEFAULT 'EMAIL'
    CHECK (channel IN ('EMAIL', 'LINKEDIN', 'BOTH')),
  direction      TEXT NOT NULL DEFAULT 'OUT'
    CHECK (direction IN ('OUT', 'IN')),
  subject        TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL DEFAULT '',
  human_score    INTEGER NOT NULL DEFAULT 0 CHECK (human_score BETWEEN 0 AND 100),
  slop_flags     TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN (
      'DRAFT', 'PENDING_HUMAN_APPROVAL', 'APPROVED', 'SENDING',
      'SENT', 'REPLIED', 'BOUNCED', 'FAILED'
    )),
  sent_at        TEXT,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activities (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL DEFAULT '',
  type        TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  due_at         TEXT,
  done           INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  opportunity_id TEXT REFERENCES opportunities(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  id         TEXT PRIMARY KEY, -- 'mail' | 'linkedin'
  provider   TEXT NOT NULL,
  account    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  meta       TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- domain is indexed and unique when non-empty (a partial unique index covers both).
CREATE UNIQUE INDEX IF NOT EXISTS companies_domain_unique
  ON companies(domain) WHERE domain <> '';

CREATE INDEX IF NOT EXISTS people_email ON people(email);
CREATE INDEX IF NOT EXISTS people_company ON people(company_id);

CREATE INDEX IF NOT EXISTS opportunities_stage ON opportunities(stage);
CREATE INDEX IF NOT EXISTS opportunities_icp ON opportunities(icp_score DESC);

CREATE INDEX IF NOT EXISTS messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS messages_opportunity ON messages(opportunity_id);

CREATE INDEX IF NOT EXISTS activities_created ON activities(created_at DESC);

PRAGMA user_version = 1;
