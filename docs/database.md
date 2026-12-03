# database.md

## 1. Approach
No server database. All data is local, per project, in `PROJECT_ROOT/.fixitbro/` (gitignored).
- Default: SQLite file `.fixitbro/fixitbro.db` (one file, transactions, easy queries).
- Fallback: JSON files (`runs.json`, `issues.json`, `fixes.json`) if SQLite cannot load.
- Final choice is made in chunk 1; the schema below applies to both.

```
.fixitbro/
  fixitbro.db        # or *.json fallback
  backups/<fix_id>/  # original files before each fix
  logs/              # FixItBro's own logs (redacted)
```

## 2. Tables

### run
| Field | Type | Notes |
|---|---|---|
| id | uuid | primary key |
| target_url | text | localhost only |
| started_at | timestamp (ISO 8601) | |
| finished_at | timestamp, nullable | null while running |
| status | enum | `running`, `done`, `failed`, `cancelled` |
| summary | json | counts by severity and status |

### issue
| Field | Type | Notes |
|---|---|---|
| id | uuid | primary key |
| run_id | uuid | FK -> run.id |
| fingerprint | text | hash of type + file + line + rule; dedupes across runs |
| type | enum | `console`, `network`, `server_log`, `secret`, `exposure`, `header`, `seo`, `asset`, `dependency`, `dev_prod` |
| severity | enum | `critical`, `high`, `medium`, `low` |
| title | text | short, human readable |
| file | text, nullable | path relative to project root |
| line | integer, nullable | |
| evidence_redacted | text | never raw secrets |
| status | enum | `found`, `fixing`, `fixed`, `verified`, `failed`, `ignored` |
| created_at | timestamp | |
| updated_at | timestamp | |

### fix
| Field | Type | Notes |
|---|---|---|
| id | uuid | primary key |
| issue_id | uuid | FK -> issue.id |
| diff | text | unified diff, redacted |
| backup_path | text | inside `.fixitbro/backups/` |
| dry_run | boolean | true = diff only, nothing written |
| status | enum | `pending`, `applied`, `verified`, `failed`, `undone` |
| created_at | timestamp | |
| updated_at | timestamp | |

## 3. Indexes
- `issue(run_id)`, `issue(fingerprint)`, `issue(status, severity)`
- `fix(issue_id)`

## 4. Rules
- Every write goes through zod schemas from `packages/shared`.
- `evidence_redacted` and `diff` pass the redactor before insert. A test asserts no planted fake secret ever appears in the DB.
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
