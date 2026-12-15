# ORIN CRM foundation (server)

Self-contained server-side foundation for the ORIN CRM: the SQLite schema, the
row/enum types, and a small repository layer. It does not import anything from
`server/index.ts`, the routes, or the renderer, so it can be wired in without
touching existing modules.

The product shape comes from `D:\ORIN\ORIN\docs\CRM_DATA_MODEL.md`.

## Files

| File | What it is |
|---|---|
| `schema.sql` | Migration 001: all tables, CHECK constraints, foreign keys and documented indexes. Tracked with `PRAGMA user_version`. |
| `types.ts` | Row types plus the enum unions (stage, message status, email status, ...), matching the schema. |
| `repositories.ts` | `EntityRepository` (create/get/list/update/delete per entity), `SettingsRepository`, `openCrmDatabase`, `applyCrmSchema`, `createCrmRepositories`. |

## Design notes

- **SQLite via `node:sqlite`** (`DatabaseSync`), the same driver the rest of the server uses.
- **Ids**: `TEXT` uuid primary keys, except `activities.id` (`INTEGER` autoincrement) and `connections.id` (`mail` / `linkedin`, provided by the caller).
- **Timestamps**: ISO-8601 UTC strings written by the repository (`new Date().toISOString()`).
- **Enums** are enforced by SQL `CHECK` constraints and mirrored as `as const` unions in `types.ts`. TS enums are avoided because the server build uses `erasableSyntaxOnly`.
- **JSON columns** (`tags`, `slop_flags`, `detail`, `meta`) are stored as JSON text. The repository does not parse them; callers use `JSON.parse`/`JSON.stringify`.
- **Prepared statements** are cached per repository instance by SQL string.
- **WAL + foreign keys** are enabled per connection in `openCrmDatabase` (`journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`).

### Small deviations from the data-model doc

The doc is a draft; these additions keep the relations it describes representable:

- `messages.campaign_id` (nullable FK) because section 5 says `campaigns 1─n messages`.
- `tasks.created_at` for stable ordering of follow-ups.
- `connections.updated_at` and `settings.updated_at` so auth/config changes are timestamped.
- `settings` is a `key`/`value` table (app config).
- `people.company_id` is nullable (only `full_name` is marked required in the doc) but still `ON DELETE CASCADE`.

## How it will be wired later

1. A storage module opens the database once:
   ```ts
   const db = openCrmDatabase(join(dataDir, "orin-crm.sqlite"));
   applyCrmSchema(db, readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
   const crm = createCrmRepositories(db);
   ```
2. A CRM route module (new file under `server/routes/`) maps HTTP endpoints onto
   `crm.companies`, `crm.opportunities`, ... and returns the row types as JSON.
3. The renderer consumes those endpoints through the DTOs in `src/crm/types.ts`.
4. Later migrations are new SQL files applied in order, guarded by `PRAGMA user_version`.

## Not in this foundation

No HTTP routes, no auth, no CSV import, no enrichment, no sending. Those are
separate slices built on top of this layer.
