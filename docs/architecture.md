# architecture.md

## 1. Overview

FixItBro is one local Node process. It drives a Chromium browser against a localhost target, collects runtime signals, runs scanners, and publishes every finding to an in-process event bus. Two consumers read the bus: the MCP server (stdio, for the AI tool) and the dashboard (HTTP + SSE, for the human).

## 2. Diagram

```
                 localhost target app (e.g. http://localhost:3000)
                    ^                         ^
                    | page load, CDP          | dev-server stdout/stderr
                    |                         |
        +-----------+-----------+   +---------+---------+
        | Browser driver        |   | Log collector     |
        | (Playwright + CDP)    |   | (spawn or tail)   |
        +-----------+-----------+   +---------+---------+
                    |  console, network, storage, DOM, headers
                    v                         v
        +---------------------------------------------------+
        | Collectors  (raw events -> zod-validated records) |
        +-------------------------+-------------------------+
                                  v
        +---------------------------------------------------+
        | packages/core                                      |
        |  scanners: runtime | secrets | headers | seo |     |
        |            assets  | deps    | dev-vs-prod         |
        |  redactor  (every record passes through here)      |
        |  fixer (backup, dry-run, apply, undo)              |
        |  verifier (re-run scanner for one issue)           |
        +-------------------------+-------------------------+
                                  v
        +---------------------------------------------------+
        | Event bus (typed events) + store (.fixitbro/)      |
        +------------+--------------------------+-----------+
                     |                          |
                     v                          v
        +------------------------+  +---------------------------+
        | packages/mcp-server    |  | Dashboard server          |
        | stdio transport        |  | 127.0.0.1 only, token,    |
        | tools: get_*, scan_*,  |  | Origin check, SSE stream  |
        | fix_all, check_if_fixed|  +-------------+-------------+
        +-----------+------------+                |
                    v                             v
          AI tool (Claude Code,          apps/dashboard (React)
          Claude Desktop, ...)           in the user's browser
```

## 3. Components

| Component        | Package        | Responsibility                                                                                                    |
| ---------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| Browser driver   | core           | Launch Chromium, open target, attach CDP listeners, reload on demand.                                             |
| Log collector    | core           | Capture dev-server output (spawned child or tailed log file), ring buffer of last N lines.                        |
| Collectors       | core           | Turn raw CDP/log events into typed records; validate with zod.                                                    |
| Scanners         | core           | Pure functions: records in, issues out. One scanner per check family.                                             |
| Redactor         | core           | Mask secrets in any string before it leaves core.                                                                 |
| Fixer            | core           | Build a patch for an issue, back up the file, apply or dry-run, undo.                                             |
| Verifier         | core           | Re-run the scanner(s) that produced an issue; set `verified` or `failed`.                                         |
| Event bus        | core           | In-process typed emitter: `issue.found`, `issue.updated`, `fix.started`, `fix.done`, `scan.progress`, `run.done`. |
| Store            | core           | Persist runs, issues and fixes as JSON files in `.fixitbro/` (atomic writes; see `database.md`).                  |
| Types and config | shared         | zod schemas, inferred TS types, config loader (env + file).                                                       |
| MCP server       | mcp-server     | Register tools, validate input with zod, call core, return redacted output.                                       |
| Dashboard server | mcp-server     | Small HTTP server: static UI, REST for actions, SSE for live events.                                              |
| Dashboard UI     | apps/dashboard | React app; subscribes to SSE; sends actions with token.                                                           |

## 4. Data flow

1. **Collect.** Browser driver loads `TARGET_URL`. CDP streams console, network, response headers; scripts read storage and cookies; the DOM is captured for SEO and assets. Log collector streams server output.
2. **Normalize.** Collectors validate each event with zod and drop or flag malformed ones.
3. **Scan.** Scanners turn records into `Issue` objects (type, severity, file, line, evidence).
4. **Redact.** Evidence goes through the redactor before it is stored or emitted.
5. **Publish.** Store saves the issue; bus emits `issue.found`.
6. **Consume.** MCP tools read from the store; dashboard receives the event via SSE.
7. **Fix.** `read_file_and_fix` / `fix_all` call the fixer: resolve path safely, back up, apply (or dry-run), emit `fix.*`.
8. **Verify.** `check_if_fixed` reloads the target and re-runs the relevant scanner; status becomes `verified` or `failed`. Only `verified` counts as fixed.

## 5. Transport

- **MCP:** stdio only. No network listener for MCP.
- **Dashboard:** HTTP on `127.0.0.1:DASHBOARD_PORT`. Live events via SSE (one-way, simple, auto-reconnect). Actions (fix, undo, re-check) via POST. WebSocket only if a later need appears.

## 6. Security model (the tool itself)

- **Bind:** dashboard listens on `127.0.0.1` only, never `0.0.0.0`.
- **Session token:** random 32-byte token generated at start, required on every request (query param once, then header). Never logged.
- **Origin / Host check:** reject requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding) and whose `Origin` is not the dashboard origin (blocks CSRF). State-changing routes are POST only.
- **Target allowlist:** browser driver and scanners only talk to `localhost`, `127.0.0.1` or `::1`. Any other host is refused.
- **File access:** `read_file_and_fix` resolves the real path (`fs.realpath`) and requires it to stay inside `PROJECT_ROOT`. Blocks `..`, absolute paths outside root, and symlinks that point outside. Blocks `.git/`, `node_modules/` and `.fixitbro/` writes.
- **Redaction:** secrets are masked (keep a short prefix/suffix) before they reach logs, the store, the UI or MCP output.
- **Fixes:** every write makes a backup in `.fixitbro/backups/`, supports dry-run (diff only) and undo. No fix runs shell commands.
- **No telemetry.** No network calls except to the localhost target. One opt-in exception: the dependency audit queries the npm registry, and only when the user asks.
- **Least output:** MCP tools return summaries with limits (e.g. last 100 log lines) to keep payloads small.

## 7. Error handling

- Every boundary (MCP input, HTTP input, CDP events, config, store reads) is validated with zod.
- Errors are typed (`TargetUnreachable`, `BrowserMissing`, `PathOutsideRoot`, ...) and returned to MCP as clear messages, never stack traces with secrets.
- Browser crash or target down: driver retries with backoff, bus emits `target.offline`, dashboard shows offline state.

## 8. Concurrency

- One scan run at a time per target; new requests join the running scan.
- Fixes to the same file are serialized with a per-file lock.
- `fix_all` runs fixes in severity order, then verifies each.

## 9. Configuration

Env vars (see `.env.example`): `PORT`, `DASHBOARD_PORT`, `TARGET_URL`, `PROJECT_ROOT`, `LOG_LEVEL`. Optional `fixitbro.config.json` at project root for ignore rules and scanner toggles. Loaded and validated in `packages/shared`.
