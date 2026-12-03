# database.md (local store)

## 1. Approach

No server database. All data is local, per project, in `PROJECT_ROOT/.fixitbro/` (gitignored).

- Storage is plain JSON files (decided in chunk 1). No SQLite, no native modules.
- One file per record kind: `runs.json`, `issues.json`, `evidence.json`, `fixes.json` (chunk 5).
- Writes are atomic: write a temp file in the same folder, then rename over the old one.
- Writes are serialized per file inside the process (one writer at a time).

```
.fixitbro/
  runs.json
  issues.json
  evidence.json      # last 5 redacted samples per issue
  fixes.json
  backups/<fix_id>/  # original files before each fix
  logs/              # FixItBro's own logs (redacted)
```

## 2. Records

Field names are stored as written below (snake_case). zod schemas in `packages/shared` match them 1:1.

### run

| Field       | Type                 | Notes                                    |
| ----------- | -------------------- | ---------------------------------------- |
| id          | uuid                 | unique                                   |
| target_url  | text                 | localhost only                           |
| started_at  | timestamp (ISO 8601) |                                          |
| finished_at | timestamp, nullable  | null while running                       |
| status      | enum                 | `running`, `done`, `failed`, `cancelled` |
| summary     | json                 | counts by severity and status            |

### issue

| Field             | Type              | Notes                                                                                                                         |
| ----------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| id                | uuid              | unique                                                                                                                        |
| run_id            | uuid              | refers to run.id                                                                                                              |
| fingerprint       | text              | hash of type + kind + normalized message (no line, column, query values or numbers) + file; dedupes across runs               |
| type              | enum              | `console`, `network`, `server_log`, `secret`, `exposure`, `header`, `seo`, `asset`, `dependency`, `dev_prod`                  |
| severity          | enum              | `critical`, `high`, `medium`, `low`, `info`                                                                                   |
| title             | text              | short, human readable                                                                                                         |
| file              | text, nullable    | path relative to project root                                                                                                 |
| line              | integer, nullable |                                                                                                                               |
| evidence_redacted | text              | never raw secrets                                                                                                             |
| fix_kind          | enum              | `autofix`, `assisted`, `manual`                                                                                               |
| fix_hint          | text              | short next step                                                                                                               |
| prod_risk         | text              | one sentence: why it hurts in production                                                                                      |
| count             | integer           | times seen in the latest run that saw it                                                                                      |
| details           | json              | small typed facts per type: `kind`, `column`, `method`, `status`, `cause`, `path`, `external`; scanners add `scanner`, `rule` |
| status            | enum              | `found`, `fixing`, `fixed`, `verified`, `failed`, `ignored`                                                                   |
| created_at        | timestamp         |                                                                                                                               |
| updated_at        | timestamp         |                                                                                                                               |

### evidence

| Field      | Type      | Notes                                         |
| ---------- | --------- | --------------------------------------------- |
| issue_id   | uuid      | refers to issue.id                            |
| updated_at | timestamp |                                               |
| samples    | text[]    | up to 5 redacted raw records (stack, request) |

### fix

| Field       | Type      | Notes                                                |
| ----------- | --------- | ---------------------------------------------------- |
| id          | uuid      | unique                                               |
| issue_id    | uuid      | refers to issue.id                                   |
| diff        | text      | unified diff, redacted                               |
| backup_path | text      | inside `.fixitbro/backups/`                          |
| dry_run     | boolean   | true = diff only, nothing written                    |
| status      | enum      | `pending`, `applied`, `verified`, `failed`, `undone` |
| created_at  | timestamp |                                                      |
| updated_at  | timestamp |                                                      |

## 3. Lookups

- No indexes. Data is small (last 20 runs); core filters in memory by `run_id`, `fingerprint`, `status`, `severity` and `issue_id`.

## 4. Rules

- Every write goes through zod schemas from `packages/shared`.
- `evidence_redacted` and `diff` pass the redactor before they are saved. A test asserts no planted fake secret ever appears in the store files.
- Status changes only via core functions that also emit bus events.
- `fixed` / `verified` only after `check_if_fixed` passes.

## 5. Retention

- Keep the last 20 runs per project (configurable). Older runs, their issues and fixes are deleted at startup.
- Backups: kept until the fix is older than 7 days **and** its run is pruned; never deleted while `undo` is still possible for the latest run.
- Own logs: rotate at 5 MB, keep 3 files.

## 6. Delete

- `fixitbro clean` (chunk 6) removes `.fixitbro/` after a confirm prompt.
- Deleting a run cascades to its issues and fixes, then removes their backups.
- Nothing is ever stored outside `.fixitbro/`; deleting the folder removes all FixItBro data.
