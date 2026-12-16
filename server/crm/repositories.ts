// Repository layer for the ORIN CRM, self-contained apart from node:crypto,
// node:sqlite and ./types.ts.
//
// Each entity repository exposes create(input), get(id), list(options),
// update(id, patch) and delete(id). Settings is keyed by `key` and has its own
// class. Prepared statements are cached per repository instance.

import { randomUUID } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";

import type {
  ActivityRow,
  CampaignRow,
  CompanyRow,
  ConnectionRow,
  MessageRow,
  OpportunityRow,
  PersonRow,
  SavedViewRow,
  SettingRow,
  TaskRow,
} from "./types.ts";

/** Values this layer sends to SQLite. JSON columns travel as strings. */
export type SqlValue = string | number | null;

export interface ListOptions {
  readonly limit?: number;
  readonly offset?: number;
}

/** Static description of one table, supplied by createCrmRepositories(). */
export interface EntitySpec {
  readonly table: string;
  /** Every column, including managed ones (id, created_at, updated_at). */
  readonly columns: readonly string[];
  /** How the primary key is produced. "provided" means the caller sends it. */
  readonly idStrategy: "uuid" | "autoincrement" | "provided";
  readonly hasCreatedAt: boolean;
  readonly hasUpdatedAt: boolean;
  /** Trusted SQL fragment, never user input. */
  readonly orderBy: string;
}

function asSqlValue(column: string, value: unknown): SqlValue {
  if (typeof value === "string" || typeof value === "number" || value === null) {
    return value;
  }
  throw new Error(
    `Column "${column}" expects a string, number or null, received ${typeof value}`,
  );
}

function readField(source: object, key: string): unknown {
  return (source as Record<string, unknown>)[key];
}

export class EntityRepository<
  TId extends string | number,
  TRow extends { id: TId },
  TCreate extends object = Partial<Omit<TRow, "id" | "created_at" | "updated_at">>,
> {
  readonly #db: DatabaseSync;
  readonly #spec: EntitySpec;
  readonly #writable: ReadonlySet<string>;
  readonly #statements = new Map<string, StatementSync>();

  constructor(db: DatabaseSync, spec: EntitySpec) {
    this.#db = db;
    this.#spec = spec;

    const managed = new Set<string>(["id"]);
    if (spec.hasCreatedAt) managed.add("created_at");
    if (spec.hasUpdatedAt) managed.add("updated_at");
    this.#writable = new Set(spec.columns.filter((column) => !managed.has(column)));
  }

  #prepare(sql: string): StatementSync {
    const cached = this.#statements.get(sql);
    if (cached !== undefined) return cached;
    const statement = this.#db.prepare(sql);
    this.#statements.set(sql, statement);
    return statement;
  }

  #assertWritable(column: string): void {
    if (!this.#writable.has(column)) {
      throw new Error(`Column "${column}" cannot be written on ${this.#spec.table}`);
    }
  }

  create(input: TCreate): TRow {
    const now = new Date().toISOString();
    const columns: string[] = [];
    const values: SqlValue[] = [];
    let id: TId | null = null;

    if (this.#spec.idStrategy === "uuid") {
      id = randomUUID() as unknown as TId;
      columns.push("id");
      values.push(id);
    }

    if (this.#spec.hasCreatedAt) {
      columns.push("created_at");
      values.push(now);
    }
    if (this.#spec.hasUpdatedAt) {
      columns.push("updated_at");
      values.push(now);
    }

    for (const key of Object.keys(input)) {
      const value = readField(input, key);
      if (value === undefined) continue;

      if (key === "id" && this.#spec.idStrategy === "provided") {
        id = asSqlValue(key, value) as unknown as TId;
        columns.push(key);
        values.push(id as SqlValue);
        continue;
      }

      this.#assertWritable(key);
      columns.push(key);
      values.push(asSqlValue(key, value));
    }

    if (id === null && this.#spec.idStrategy !== "autoincrement") {
      throw new Error(`A primary key is required to create a ${this.#spec.table} row`);
    }

    const placeholders = columns.map(() => "?").join(", ");
    const result = this.#prepare(
      `INSERT INTO ${this.#spec.table} (${columns.join(", ")}) VALUES (${placeholders})`,
    ).run(...values);

    if (this.#spec.idStrategy === "autoincrement") {
      id = Number(result.lastInsertRowid) as unknown as TId;
    }

    const row = id === null ? null : this.get(id);
    if (row === null) {
      throw new Error(`${this.#spec.table} row ${String(id)} was not readable after insert`);
    }
    return row;
  }

  get(id: TId): TRow | null {
    const row = this.#prepare(
      `SELECT * FROM ${this.#spec.table} WHERE id = ?`,
    ).get(id);
    return row === undefined ? null : (row as unknown as TRow);
  }

  list(options: ListOptions = {}): TRow[] {
    const limit = options.limit ?? -1;
    const offset = options.offset ?? 0;
    const rows = this.#prepare(
      `SELECT * FROM ${this.#spec.table} ORDER BY ${this.#spec.orderBy} LIMIT ? OFFSET ?`,
    ).all(limit, offset);
    return rows as unknown as TRow[];
  }

  update(
    id: TId,
    patch: Partial<Omit<TRow, "id" | "created_at" | "updated_at">>,
  ): TRow | null {
    const assignments: string[] = [];
    const values: SqlValue[] = [];

    for (const key of Object.keys(patch)) {
      const value = readField(patch, key);
      if (value === undefined) continue;
      this.#assertWritable(key);
      assignments.push(`${key} = ?`);
      values.push(asSqlValue(key, value));
    }

    if (this.#spec.hasUpdatedAt) {
      assignments.push("updated_at = ?");
      values.push(new Date().toISOString());
    }

    if (assignments.length === 0) return this.get(id);

    values.push(id as SqlValue);
    this.#prepare(
      `UPDATE ${this.#spec.table} SET ${assignments.join(", ")} WHERE id = ?`,
    ).run(...values);

    return this.get(id);
  }

  delete(id: TId): boolean {
    const result = this.#prepare(
      `DELETE FROM ${this.#spec.table} WHERE id = ?`,
    ).run(id);
    return result.changes > 0;
  }
}

export class SettingsRepository {
  readonly #db: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  #prepare(sql: string): StatementSync {
    const cached = this.#statements.get(sql);
    if (cached !== undefined) return cached;
    const statement = this.#db.prepare(sql);
    this.#statements.set(sql, statement);
    return statement;
  }

  get(key: string): SettingRow | null {
    const row = this.#prepare("SELECT * FROM settings WHERE key = ?").get(key);
    return row === undefined ? null : (row as unknown as SettingRow);
  }

  list(): SettingRow[] {
    return this.#prepare(
      "SELECT * FROM settings ORDER BY key ASC",
    ).all() as unknown as SettingRow[];
  }

  set(key: string, value: string): SettingRow {
    const now = new Date().toISOString();
    this.#prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(key, value, now);
    const row = this.get(key);
    if (row === null) {
      throw new Error(`settings row "${key}" was not readable after upsert`);
    }
    return row;
  }

  delete(key: string): boolean {
    const result = this.#prepare("DELETE FROM settings WHERE key = ?").run(key);
    return result.changes > 0;
  }
}

export type CompanyCreate = Partial<Omit<CompanyRow, "id" | "created_at" | "updated_at">> &
  Pick<CompanyRow, "name">;

export type PersonCreate = Partial<Omit<PersonRow, "id" | "created_at" | "updated_at">> &
  Pick<PersonRow, "full_name">;

export type OpportunityCreate = Partial<
  Omit<OpportunityRow, "id" | "created_at" | "updated_at">
>;

export type MessageCreate = Partial<Omit<MessageRow, "id" | "created_at">>;

export type ActivityCreate = Partial<Omit<ActivityRow, "id" | "created_at">> &
  Pick<ActivityRow, "entity_type" | "type">;

export type CampaignCreate = Partial<Omit<CampaignRow, "id" | "created_at">> &
  Pick<CampaignRow, "name">;

export type TaskCreate = Partial<Omit<TaskRow, "id" | "created_at">> &
  Pick<TaskRow, "title">;

export type ConnectionCreate = Partial<Omit<ConnectionRow, "updated_at">> &
  Pick<ConnectionRow, "id" | "provider">;

export type SavedViewCreate = Partial<
  Omit<SavedViewRow, "id" | "created_at" | "updated_at">
> &
  Pick<SavedViewRow, "object" | "name" | "query">;

export interface CrmRepositories {
  readonly companies: EntityRepository<string, CompanyRow, CompanyCreate>;
  readonly people: EntityRepository<string, PersonRow, PersonCreate>;
  readonly opportunities: EntityRepository<string, OpportunityRow, OpportunityCreate>;
  readonly messages: EntityRepository<string, MessageRow, MessageCreate>;
  readonly activities: EntityRepository<number, ActivityRow, ActivityCreate>;
  readonly campaigns: EntityRepository<string, CampaignRow, CampaignCreate>;
  readonly tasks: EntityRepository<string, TaskRow, TaskCreate>;
  readonly connections: EntityRepository<string, ConnectionRow, ConnectionCreate>;
  readonly savedViews: EntityRepository<string, SavedViewRow, SavedViewCreate>;
  readonly settings: SettingsRepository;
}

/** Opens (or creates) a CRM database file with the pragmas the schema assumes. */
export function openCrmDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

/** Applies schema or migration SQL to an open CRM database. */
export function applyCrmSchema(db: DatabaseSync, schemaSql: string): void {
  db.exec(schemaSql);
}

export function createCrmRepositories(db: DatabaseSync): CrmRepositories {
  return {
    companies: new EntityRepository<string, CompanyRow, CompanyCreate>(db, {
      table: "companies",
      columns: [
        "id",
        "name",
        "domain",
        "linkedin_url",
        "size",
        "summary",
        "tags",
        "created_at",
        "updated_at",
      ],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: true,
      orderBy: "updated_at DESC, id ASC",
    }),
    people: new EntityRepository<string, PersonRow, PersonCreate>(db, {
      table: "people",
      columns: [
        "id",
        "company_id",
        "full_name",
        "title",
        "email",
        "email_status",
        "linkedin_url",
        "connection_note",
        "followup_dm",
        "linkedin_opened_at",
        "location",
        "created_at",
        "updated_at",
      ],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: true,
      orderBy: "updated_at DESC, id ASC",
    }),
    opportunities: new EntityRepository<string, OpportunityRow, OpportunityCreate>(db, {
      table: "opportunities",
      columns: [
        "id",
        "person_id",
        "company_id",
        "stage",
        "icp_score",
        "value",
        "source",
        "proof_hook",
        "created_at",
        "updated_at",
      ],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: true,
      orderBy: "updated_at DESC, id ASC",
    }),
    messages: new EntityRepository<string, MessageRow, MessageCreate>(db, {
      table: "messages",
      columns: [
        "id",
        "opportunity_id",
        "campaign_id",
        "person_id",
        "channel",
        "direction",
        "subject",
        "body",
        "human_score",
        "slop_flags",
        "status",
        "sent_at",
        "created_at",
      ],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: false,
      orderBy: "created_at DESC, id ASC",
    }),
    activities: new EntityRepository<number, ActivityRow, ActivityCreate>(db, {
      table: "activities",
      columns: ["id", "entity_type", "entity_id", "type", "detail", "created_at"],
      idStrategy: "autoincrement",
      hasCreatedAt: true,
      hasUpdatedAt: false,
      orderBy: "created_at DESC, id DESC",
    }),
    campaigns: new EntityRepository<string, CampaignRow, CampaignCreate>(db, {
      table: "campaigns",
      columns: [
        "id",
        "name",
        "status",
        "drip_min",
        "drip_max",
        "daily_cap",
        "created_at",
      ],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: false,
      orderBy: "created_at DESC, id ASC",
    }),
    tasks: new EntityRepository<string, TaskRow, TaskCreate>(db, {
      table: "tasks",
      columns: ["id", "title", "due_at", "done", "opportunity_id", "created_at"],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: false,
      orderBy: "done ASC, due_at IS NULL, due_at ASC, created_at DESC",
    }),
    connections: new EntityRepository<string, ConnectionRow, ConnectionCreate>(db, {
      table: "connections",
      columns: ["id", "provider", "account", "status", "meta", "updated_at"],
      idStrategy: "provided",
      hasCreatedAt: false,
      hasUpdatedAt: true,
      orderBy: "id ASC",
    }),
    savedViews: new EntityRepository<string, SavedViewRow, SavedViewCreate>(db, {
      table: "saved_views",
      columns: ["id", "object", "name", "query", "pinned", "created_at", "updated_at"],
      idStrategy: "uuid",
      hasCreatedAt: true,
      hasUpdatedAt: true,
      orderBy: "pinned DESC, updated_at DESC, id ASC",
    }),
    settings: new SettingsRepository(db),
  };
}
