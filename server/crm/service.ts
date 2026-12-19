// The CRM database for this server: one SQLite file under DATA_DIR, opened once and shared by the CRM routes.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { DATA_DIR } from "../config.ts";
import { Outbox } from "./outbox.ts";
import {
  applyCrmSchema,
  createCrmRepositories,
  openCrmDatabase,
  type CrmRepositories,
} from "./repositories.ts";
import { CrmWidgets } from "./widgets.ts";

export { createCrmRepositories };

export interface CrmService {
  readonly db: DatabaseSync;
  readonly repositories: CrmRepositories;
  readonly outbox: Outbox;
  readonly widgets: CrmWidgets;
}

let service: CrmService | null = null;

/** Adds a column only when it does not already exist, keeping upgrades idempotent. */
export function ensureCrmColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (rows.some((row) => row.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** Ensures migration 005's additive columns exist on companies and people. */
export function applyLinkedInCopilotColumns(db: DatabaseSync): void {
  ensureCrmColumn(db, "companies", "linkedin_url", "TEXT NOT NULL DEFAULT ''");
  ensureCrmColumn(db, "people", "connection_note", "TEXT NOT NULL DEFAULT ''");
  ensureCrmColumn(db, "people", "followup_dm", "TEXT NOT NULL DEFAULT ''");
  ensureCrmColumn(db, "people", "linkedin_opened_at", "TEXT");
}

/** Opens `<DATA_DIR>/crm.sqlite` (creating it and its folder) and applies the schema and migrations; later calls return the same handle. */
export function getCrmService(): CrmService {
  if (service !== null) return service;
  mkdirSync(DATA_DIR, { recursive: true });
  const db = openCrmDatabase(join(DATA_DIR, "crm.sqlite"));
  applyCrmSchema(db, readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  applyCrmSchema(db, readFileSync(new URL("./migrations/002_outbox.sql", import.meta.url), "utf8"));
  applyCrmSchema(db, readFileSync(new URL("./migrations/003_campaigns.sql", import.meta.url), "utf8"));
  applyCrmSchema(db, readFileSync(new URL("./migrations/004_saved_views.sql", import.meta.url), "utf8"));
  applyCrmSchema(db, readFileSync(new URL("./migrations/005_linkedin_copilot.sql", import.meta.url), "utf8"));
  applyLinkedInCopilotColumns(db);
  service = {
    db,
    repositories: createCrmRepositories(db),
    outbox: new Outbox(db),
    widgets: new CrmWidgets(db),
  };
  return service;
}
