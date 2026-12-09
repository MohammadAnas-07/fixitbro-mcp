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

| Component        | Package        | Responsibility                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser driver   | core           | `BROWSER_MODE=launch` (Playwright Chromium, headless by default) or `attach` (CDP to a local `CDP_URL`). One reused page on `TARGET_URL`; CDP listeners; reload on demand; navigations to non-local origins are recorded, never scanned as the target.                                                                                                   |
| Log collector    | core           | Spawn `DEV_COMMAND` from config (args array, no shell; never from tool input; killed on exit) into a 500-line timestamped ring buffer, or read the tail of `LOG_FILE`. Detects stack traces, `Error:`, exit codes, `EADDRINUSE`, module not found.                                                                                                       |
| Collectors       | core           | Turn raw CDP/log events into typed records; validate with zod.                                                                                                                                                                                                                                                                                           |
| Scanners         | core           | `(ctx) => IssueDraft[]`, one per family: `browser_secrets`, `project_secrets`, `exposure`, `headers`, `seo`, `assets`, `dependencies` (opt-in), `prod_risk`. A run shares one page snapshot and one GET-only, no-redirect, localhost-only response cache. Each issue has `fix_kind`, `fix_hint`, `prod_risk`; evidence redacted; deduped by fingerprint. |
| Redactor         | core           | Mask secrets in any string before it leaves core.                                                                                                                                                                                                                                                                                                        |
| Fixer            | core           | Build a patch for an issue, back up the file, apply or dry-run, undo.                                                                                                                                                                                                                                                                                    |
| Verifier         | core           | Re-run the scanner(s) that produced an issue; set `verified` or `failed`.                                                                                                                                                                                                                                                                                |
| Event bus        | core           | In-process typed emitter: `scan.started`, `issue.found`, `issue.updated`, `scan.finished`, `fix.started`, `fix.done`, `scan.progress`.                                                                                                                                                                                                                   |
| Store            | core           | Persist runs, issues, evidence (and fixes) as JSON files in `.fixitbro/`; redacted, atomic writes (see `database.md`).                                                                                                                                                                                                                                   |
| Types and config | shared         | zod schemas, inferred TS types, config loader (env + file).                                                                                                                                                                                                                                                                                              |
| MCP server       | mcp-server     | Register tools, validate input with zod, call core, return redacted output.                                                                                                                                                                                                                                                                              |
| Dashboard server | mcp-server     | Small HTTP server: static UI, REST for actions, SSE for live events.                                                                                                                                                                                                                                                                                     |
| Dashboard UI     | apps/dashboard | React app; subscribes to SSE; sends actions with token.                                                                                                                                                                                                                                                                                                  |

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
- **Dashboard:** HTTP on `127.0.0.1:DASHBOARD_PORT` (random free port if busy), in `packages/mcp-server/src/dashboard/`, separate from the MCP tools. Started by the first `get_dashboard_url` call, or at startup with `DASHBOARD_AUTOSTART=true`. Never writes to stdout (MCP stdio owns it); logs go to stderr.
  - `GET /api/state`: runs (latest 20), issues, counts, `scanning`, `last_event_id`.
  - `GET /api/events`: SSE. Every bus event (`scan.started`, `scan.progress`, `issue.found`, `issue.updated`, `scan.finished`, `target.offline`, `tool.called`) is schema-checked, redacted, numbered and kept in a 500-event ring. A reconnect with `Last-Event-ID` gets what it missed; an unknown id gets `event: reset` and the client refetches state. Heartbeat comment every 15 s, max 8 streams (503).
  - `POST /api/scan` (`{}`): 202 and the full scan runs in the background (network audit off). 409 while any scan runs (dashboard or MCP), 429 + `Retry-After` within 10 s of the last dashboard scan.
  - `POST /api/prompt` (`{"kind", "findingIds"?}`): the same text as `get_fix_prompt`, built on request for the Get fix prompt panel (returns `{"text", "findings"}`).
  - `POST /api/issues/:id/ignore` (`{"ignored": bool}`): ignore / un-ignore. Ignored issues stay ignored on re-scan.
  - No endpoint reads or writes project files. The diff view shows the suggestion `read_file_and_fix` stored on the issue.
  - The browser reads the stream with `fetch` (EventSource cannot send the token header) and folds events into the TanStack Query cache.
  - `tool.called` carries the tool name and `started` / `ok` / `failed` only, never arguments.
  - Fix actions arrive in chunk 5.

## 6. Security model (the tool itself)

- **Bind:** dashboard listens on `127.0.0.1` only, never `0.0.0.0`.
- **Session token:** random 32-byte token per start, never logged. `get_dashboard_url` returns `http://127.0.0.1:<port>/#token=...`; the fragment never reaches the server, logs or Referer. The page reads it, strips it with `history.replaceState` and keeps it in memory only (a reload needs a new link). Every `/api/*` call sends `Authorization: Bearer <token>` (constant-time compare; 401 otherwise). The static shell is served without a token: it holds no data.
- **Response headers:** CSP `default-src 'self'` (no inline scripts or styles, no eval, `connect-src 'self'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP/CORP `same-origin`; `/api/*` is `Cache-Control: no-store`. POST bodies: JSON only (415), 4 KB cap (413), strict zod objects (400). Errors are generic; unknown routes 404.
- **Origin / Host check:** reject requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding) and whose `Origin` is not the dashboard origin (blocks CSRF); both checked on every request, generic 403. `Origin: null` is refused and POST must send a matching `Origin`. State-changing routes are POST only.
- **Target allowlist:** `TARGET_URL` and `CDP_URL` must be `localhost`, `127.0.0.1` or `::1` (same validator in `packages/shared`). Requests the page makes to other origins are only recorded as network findings (`external`), never treated as the target. Each external origin becomes one info `third_party` finding; `BLOCK_EXTERNAL=true` (launch mode only, default false) aborts them in the scan browser, and those self-made blocks are not reported as failures.
- **File access:** `read_file_and_fix` resolves the real path (`fs.realpath`) and requires it to stay inside `PROJECT_ROOT`. Blocks `..`, absolute paths outside root, and symlinks that point outside. Blocks `.git/`, `node_modules/`, `.fixitbro/`, `.env*` and key files, and files over 200 KB. MCP never takes a free-form path: `read_file_and_fix` takes an issue id and reads the file mapped from its stack trace.
- **Redaction:** secrets are masked (keep a short prefix/suffix) before they reach logs, the store, the UI or MCP output.
- **Fixes:** every write makes a backup in `.fixitbro/backups/<fixId>/`, supports dry-run (diff only) and undo. No fix runs shell commands. Full rule list: `docs/rules.md` §5.1.
- **Backups are not redacted.** They hold the original files byte for byte so undo is exact. They stay on this machine in `.fixitbro/backups/` (files 0600; `.fixitbro/` is added to `.gitignore` on first backup) and never reach logs, the store, the dashboard or MCP output.
- **Fix engine** (`packages/core/src/fixer/`): `fixers/` hold deterministic planners (`plan(issue) -> edits {path, baseHash, find, replace}`); `engine.ts` stores plans (15 min), applies them under a single mutex (backup -> atomic write -> re-scan -> `VERIFY_COMMAND` -> keep or roll back) and undoes by restoring backups only when the file still has the post-fix hash. Status events: `fix.updated` (fixing -> fixed -> verified | failed | rolled_back, with step text) and `fix_run.updated` (`done` of `total`).
- **Fix kinds:** autofix = FixItBro's own fixer (`.gitignore` env entries, `debugger`, lazy images, `lang`, viewport, title/description/canonical/OG/Twitter placeholders, alt, source maps in vite/next/webpack configs, security headers for Express/Fastify/Next). Assisted = the AI client writes edits and submits them through `apply_fix`, which applies the same rules. Manual = a person acts (leaked keys, rotation, history).
- **No telemetry.** No network calls except to the localhost target. One opt-in exception: the dependency audit queries the npm registry, and only when the user asks.
- **Least output:** scan, log and fix tools return short text (one row per finding, top 5 by default; `detail: "full"`, `limit`, `offset` for more); `read_file_and_fix`, `check_if_fixed`, `apply_fix` and `undo_fix` return compact JSON. Lists are capped at 50 items (`N more`), messages at about 300 chars, 24k chars per response, all redacted. The dashboard API is separate and keeps full findings.
- **Strict tool input:** every tool input is a strict zod object (unknown keys rejected, advertised as `additionalProperties: false`). Errors return a short message; details go to the stderr log only.

## 7. Error handling

- Every boundary (MCP input, HTTP input, CDP events, config, store reads) is validated with zod.
- Errors are typed (`TargetUnreachable`, `BrowserMissing`, `PathOutsideRoot`, ...) and returned to MCP as clear messages, never stack traces with secrets.
- Target down: a circuit breaker opens after 3 failures and answers "Target unavailable" at once, retrying after 5 s up to 60 s (`browser/breaker.ts`); the dashboard shows the offline state.
- Every scan step (page load, each scanner) has a timeout (default 60 s); a hung page is discarded.
- Browser crash: tab or browser restarted once. Attach mode: a lost Chrome is reported, never silently relaunched.
- Shutdown (signal, stdin end): waits for the `DEV_COMMAND` process tree (`taskkill /T` on Windows, SIGTERM then SIGKILL elsewhere).
- Store: `.bak` copy on every write; a corrupt file is moved to `.invalid` and the `.bak` loaded. Renames retry briefly on Windows lock errors. Retention and a 50 MB cap run at startup (`docs/database.md` §5).
- SSE: a client with over 1 MB unsent is dropped and reconnects with Last-Event-ID.

## 8. Concurrency

- One scan run at a time per target; new requests join the running scan.
- Fixes to the same file are serialized with a per-file lock.
- `fix_all` runs fixes in severity order, then verifies each.

## 9. Configuration

Env vars (see `.env.example`): `PORT`, `DASHBOARD_PORT`, `TARGET_URL`, `PROJECT_ROOT`, `LOG_LEVEL`, `BROWSER_MODE` (`launch`|`attach`), `HEADLESS`, `CDP_URL` (local only, required for attach), `DEV_COMMAND` or `LOG_FILE` (inside root; not both). Optional `fixitbro.config.json` at project root for ignore rules and scanner toggles. Loaded and validated in `packages/shared`.
