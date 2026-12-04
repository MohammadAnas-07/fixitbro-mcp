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

Runs at every startup (`JsonStore.prune`, `store/retention.ts`):

- Keep the last 20 runs. Issues whose latest run was pruned and their evidence are deleted (skipped when the runs file is empty or lost, so a bad file never wipes every issue).
- Fix records are deleted when older than 7 days, not undoable (`failed`, `rolled_back`, `undone`), not in the latest fix_all run, and their issue is gone. The store also caps records (200 fixes, 50 fix runs, 1000 issues).
- Backups: a backup with no fix record is deleted once it is older than 7 days. Backups of fixes that can still be undone (`fixing`, `fixed`, `verified`) or that belong to the latest fix_all run are never deleted.
- Size cap: 50 MB for `.fixitbro/`, counting `.bak` and `.invalid` store files. When over it: `.invalid` files first, then the oldest backups that are not protected. `.bak` files and protected backups stay, with a warning in the log.
- Own logs: FixItBro logs to stderr only (redacted) and keeps no log files, so there is nothing to rotate.

## 6. Delete

- `pnpm clean` (or `fixitbro-mcp clean`) removes `PROJECT_ROOT/.fixitbro/` after a confirm prompt; `--yes` skips it. It refuses a symlinked `.fixitbro` and, without a terminal, refuses unless `--yes`.
- Deleting a run cascades to its issues and fixes, then removes their backups.
- Nothing is ever stored outside `.fixitbro/`; deleting the folder removes all FixItBro data.
