# PRIVACY.md

FixItBro runs on your machine and keeps everything there. No account, no telemetry, no analytics, no crash reports, no update checks.

## What talks to the network

| Who                      | Talks to                                          | When                                                                                                |
| ------------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| MCP server (Node)        | `TARGET_URL` only: localhost, 127.0.0.1 or ::1    | Scanner probes (`LocalFetcher`, same origin, no redirects)                                          |
| Dashboard                | 127.0.0.1 only, random token, Host + Origin check | When you open it. Its CSP is `default-src 'self'`; no web fonts, CDNs or analytics                  |
| Scan browser             | The target page and whatever **that page** loads  | Every page load. Chromium runs with background networking, component updates and field trials off   |
| `npm audit`/`pnpm audit` | The npm registry                                  | Only with `ALLOW_NETWORK_AUDIT=true` **and** `confirm: true` on `scan_dependencies`. Off by default |

Proof: `packages/mcp-server/src/network.integration.test.ts` spies on every Node socket, every started program and every scan-browser request through a full session (scan, fix_all, dependencies with and without confirm, dashboard). Only loopback is seen and no `audit` runs. `tests/e2e/dashboard.spec.ts` ("loads nothing from other origins") checks the dashboard's own requests.

The scan browser loads your app as your own browser would. If your app loads Google Fonts, a CDN script or analytics, those requests still happen during a scan by default; each external origin is listed as an info "third-party" issue. Set `BLOCK_EXTERNAL=true` (launch mode only) to make the scan browser abort every non-local http(s) request; then failures of those resources are not checked. WebSocket connections are not covered by the block.

## What is stored

Only in `PROJECT_ROOT/.fixitbro/`. FixItBro writes `.fixitbro/.gitignore` (a single `*`) whenever it creates or opens the folder and the file is missing, so nothing in it (backups hold your original files, possibly with secrets) shows up in `git status` or gets committed. Your own `.gitignore` is never edited. Details: `docs/database.md`.

- Runs, issues, fixes, up to 5 evidence samples per issue. All redacted before they are written.
- Backups of files before each fix (needed for undo). These are **not** redacted: they are your original files.
- `.bak` (previous good copy) and `.invalid` (a corrupt file kept for inspection) next to each store file.
- FixItBro's own logs go to stderr only (redacted). No log files.

Retention runs at startup: last 20 runs, dead fix records and orphan backups older than 7 days, and a 50 MB cap. Backups of fixes you can still undo are never removed.

## Deleting your data

- `pnpm clean` (or `fixitbro-mcp clean`) deletes `PROJECT_ROOT/.fixitbro/` after a confirm (`--yes` to skip). Nothing else is stored anywhere.
- Set `PROJECT_ROOT`, or run `pnpm clean` from inside the project folder.

## Limits

- If FixItBro is killed hard (Task Manager, `kill -9`), no cleanup runs and child processes of `DEV_COMMAND` can be left running.
- The redactor matches known secret shapes and names; a secret in an unknown format can reach the store. Backups are never redacted.
