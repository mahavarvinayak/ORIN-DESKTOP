-- ORIN CRM migration 005: LinkedIn read-only co-pilot & guard state.
--
-- New columns on `companies` (linkedin_url) and `people` (connection_note,
-- followup_dm, linkedin_opened_at) are added idempotently in server/crm/service.ts
-- so repeated restarts on existing databases never fail with duplicate column errors.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS linkedin_read_cache (
  cache_key  TEXT PRIMARY KEY,
  tool       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS linkedin_read_cache_expires
  ON linkedin_read_cache(expires_at);

CREATE TABLE IF NOT EXISTS linkedin_guard_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  day_key      TEXT NOT NULL,
  live_count   INTEGER NOT NULL DEFAULT 0,
  cached_count INTEGER NOT NULL DEFAULT 0,
  last_live_at INTEGER NOT NULL DEFAULT 0,
  paused       INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  pause_reason TEXT NOT NULL DEFAULT '',
  paused_at    TEXT,
  updated_at   TEXT NOT NULL
);
