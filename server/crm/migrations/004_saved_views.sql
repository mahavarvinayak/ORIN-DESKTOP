-- ORIN CRM migration 004: saved list views.
--
-- One row per named view. `object` is the CRM collection the view belongs to,
-- `query` is the JSON filter the list page reapplies, and `pinned` keeps a view
-- at the top of its object's list.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS saved_views (
  id         TEXT PRIMARY KEY,
  object     TEXT NOT NULL,
  name       TEXT NOT NULL,
  query      TEXT NOT NULL,
  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS saved_views_object
  ON saved_views(object, pinned DESC, updated_at DESC);
