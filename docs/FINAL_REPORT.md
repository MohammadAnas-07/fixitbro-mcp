# FixItBro v0.1.0: final report

Date: 2026-12-05. Machine: Windows 11 (local), Linux (CI). Not published; tag `v0.1.0` is local only.

## What was built

- Chunk 0: docs (PRD, architecture, database, rules, design, plan, tests), CLAUDE.md.
- Chunk 1: pnpm monorepo, strict TypeScript, ESLint/Prettier, Vitest, pre-commit secret scan, CI.
- Chunk 2: MCP server (stdio) with console, network and dev-server-log collectors, JSON store, redactor.
- Chunk 3: scanners for secrets, security headers/cookies/CORS, SEO, assets, dependencies; `run_full_scan`.
- Chunk 4: live dashboard (Vite + React) on 127.0.0.1 with token, SSE feed, issues, detail, history, axe tests.
- Chunk 5: fix engine: preview, dry-run, backups, verify, rollback, undo, `fix_all`, AI `apply_fix`.
- Chunk 6: hardening: Windows path rules, junctions, ReDoS audit, rate limits, SSE caps, prompt-injection wrapping, privacy spy test.
- Chunk 7: final verification, `BLOCK_EXTERNAL`, 5 bug fixes found by the checks below, MIT license, README, this report.

## Quality gates (final head of `chunk-7-final`)

| Gate                                                                          | Result                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Build (`pnpm build`)                                                          | pass                                                                                                          |
| Lint (ESLint + Prettier)                                                      | pass, 0 warnings                                                                                              |
| Typecheck (packages, dashboard, e2e)                                          | pass                                                                                                          |
| Unit + integration tests                                                      | 465 passed, 1 skipped (POSIX-only; runs on Linux CI), 56 files                                                |
| e2e (Playwright) + axe                                                        | 16 passed, 3 skipped (opt-in screenshot refresh); axe: 0 serious/critical on every screen, both themes        |
| Semgrep                                                                       | CI job on `main` green (not installed locally); runs again on the PR                                          |
| Code review (PR #7)                                                           | CodeRabbit ran and passed (Free plan: walkthrough only, no line comments, nothing to fix); Codex: no findings |
| `pnpm audit --prod`                                                           | no known vulnerabilities                                                                                      |
| `pnpm audit` (all)                                                            | 2 dev-only advisories (zod, glob) via MCP Inspector, accepted, `SECURITY.md` §13                              |
| Secret scan, current files                                                    | no secrets found                                                                                              |
| Secret scan, full git history (all refs)                                      | no secrets found                                                                                              |
| knip (unused code/deps)                                                       | pass                                                                                                          |
| `npm pack --dry-run`                                                          | shared, core, mcp-server: only `dist`, README, LICENSE; no tests, maps or `.env`                              |
| Fresh clone (`--frozen-lockfile`, build, Chromium, stdio session on vite-app) | 13/13 steps pass                                                                                              |
| Attack tests                                                                  | 232/232 pass (table below) + new git-write spy + 3 review regressions                                         |
| Independent review                                                            | 3 confirmed findings, all fixed with a failing test first                                                     |

### Attack tests

| Area                                                                                          | Passing tests                                                        |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Path traversal incl. Windows (drive, UNC, `\\?\`, ADS, 8.3, device names, trailing dot/space) | 73                                                                   |
| Symlink / junction                                                                            | 4 (+2 new: `.fixitbro` and `backups` as link)                        |
| Protected files (`.env`, lockfiles, `.git`, `node_modules`, store)                            | 29                                                                   |
| Stale hash                                                                                    | 4                                                                    |
| Rollback                                                                                      | 2                                                                    |
| Undo conflict                                                                                 | 6 (+1 new: planted `backup_path`, tampered backup)                   |
| Git-write spy                                                                                 | 1 new: full session, only `git ls-files` runs, `.git` byte-identical |
| DNS rebinding / Host                                                                          | 3                                                                    |
| Token / Origin                                                                                | 8                                                                    |
| CSRF (Origin required on POST, JSON only)                                                     | covered by the token/Origin tests                                    |
| Rate limits (429 + Retry-After)                                                               | covered in dashboard server tests                                    |
| SSE caps                                                                                      | covered in dashboard server tests                                    |
| Prompt injection (untrusted wrapping)                                                         | 7                                                                    |
| Redaction fuzz + rules                                                                        | 45 (+9 new)                                                          |
| Regex timing (ReDoS)                                                                          | 13 tests + audit of all 177 regexes                                  |

### Performance (honest numbers, this laptop)

- Lighthouse, dashboard, desktop, 3 runs each. "Before" was not recorded in chunk 4, so it was measured now from the chunk-4 merge (`0809032`).
  - Before: Performance 100, Accessibility 100, Best practices 100, SEO 100; LCP ~688 ms.
  - After: Performance 99–100, Accessibility 100, Best practices 100, SEO 100; LCP ~725 ms, TBT 0, CLS 0.
  - Note: Lighthouse cannot trace the page with our `Cross-Origin-Opener-Policy` header (NO_NAVSTART). It was run with COOP turned off in the measuring browser only; the shipped header is unchanged.
- Scan time on vite-app (`run_full_scan`): cold 2.5–2.9 s; warm p50 1.2–1.4 s, p95 1.3–1.9 s.
- Memory, 50 scans: server 148 → 204 MB, browser 207 → 247 MB. Over 150 scans the server stays at 210–240 MB (flat after ~100). In the chunk-7 long run the headless browser jumped to ~1.28 GB after scan ~110 (Chromium's own per-context caches; FixItBro's store and lists stay capped). Since then FixItBro closes the browser context every 25 loads and opens a fresh one. New test `memory.integration.test.ts` "100 scans keep the Chromium process tree flat": Chromium tree 237 MB at start, 215–263 MB at every 10th scan up to 100. Honest note: the ~1.3 GB jump did not reproduce inside the test harness even with recycling turned off (150 scans stayed flat), so this test guards against growth but did not fail before the change.
- Load test, 127.0.0.1 only, real token + Host check, `GET /api/state`, 20 s each, keep-alive, closed loop (each connection sends its next request when the last one answers). Exact percentiles from every request, measured with a small Node client (autocannon gives no p95):

| Connections | Requests (per s) | p50     | p95     | p99     | Max    | Error rate |
| ----------- | ---------------- | ------- | ------- | ------- | ------ | ---------- |
| 100         | 169,567 (~8,470) | 10.7 ms | 20.3 ms | 30.0 ms | 100 ms | 0 %        |
| 1,000       | 174,808 (~8,700) | 111 ms  | 148 ms  | 219 ms  | 380 ms | 0 %        |
| 10,000      | 102,668 (~4,840) | 1.58 s  | 5.30 s  | 6.03 s  | 6.18 s | 0 %        |

- 10,000 is reached on this machine: netstat showed 10,000 open connections to the dashboard during the run, all answered 200. Latency is seconds, not milliseconds, at that level. An earlier run without keep-alive (autocannon, new connection per request) gave ~1,300 req/s at 100 and 3,163 timeouts at 10,000; reusing connections is what a browser does.
- 429 behavior: fix routes (dry-run, fix, undo, fix-all) allow 20 requests per 10 s. A burst of 200 at once gave 20 normal answers and 180 × 429 with `Retry-After: 10` (the header was missing on fix routes before; fixed, test in `server.test.ts`). `GET /api/state` kept answering 200 during the 429 window, and fix routes answered normally again after 10 s. A second scan while one runs gets 409; scans within the 10 s cooldown get 429 with `Retry-After`. No token → 401; wrong Origin → 403.
- SSE: 8 streams accepted at once; extra ones get 503 at 100 and 1,000. At 10,000: 8 accepted, 2,115 × 503, 7,877 failed in the client with `EADDRINUSE` (Windows ran out of local ports). The dashboard answered 200 right after every storm.
- First bottleneck: throughput tops out at ~8,700 req/s because Node runs on a single thread (server and test client share 4 cores); at 10,000 connections requests queue and latency climbs to seconds, but none fail. FixItBro is a single-user local tool: one person, one browser tab, a few requests per second. The real limit is far above any real use. No load balancer, scaling or CDN is needed.

### Accessibility

- axe (WCAG 2.1 AA): 0 serious/critical on Overview, Issues, Detail, Fix plan, History, both themes.
- Keyboard-only walk-through (scripted e2e): Ctrl+K "Re-scan" → `j` to the issue → Enter opens detail (focus on title) → Tab "Fix this issue" → focus moves to the plan → Tab "Apply fix" → Verified → "More" → "Undo fix" restores every byte → Escape → Ctrl+K "Go to History" shows Undone. It found one bug (focus stayed below the plan, Tab left the panel); fixed.

## What FixItBro checks

- Console errors, uncaught exceptions, unhandled rejections (source-mapped to file:line).
- Failed network calls: 4xx/5xx, CORS, timeouts, refused connections, with a likely cause.
- Dev-server logs: stack traces, port in use, missing modules, exit codes.
- Secrets in project files, page HTML, JS bundles, browser storage; `.env` not git-ignored.
- Security headers, cookies, CORS, exposed files, local URLs in bundles, debugger statements, source maps.
- SEO: title, meta description, lang, canonical, Open Graph/Twitter, headings, robots.
- Assets: broken or huge images, missing alt/size, lazy loading, failed CSS/JS/fonts, favicon.
- Dependencies: lockfile, `*`/`latest` ranges; `npm audit` only when you opt in twice.
- Third-party origins the page loads from (info).

## Auto-fix vs assisted vs manual

- **Auto-fix** (backup, dry-run, verify, undo): missing `<title>`, `lang`, meta description, canonical, Open Graph/Twitter tags, viewport, `loading="lazy"`, image `alt` placeholder, `debugger` removal, production source maps off, simple security headers (nosniff, Referrer-Policy, Permissions-Policy, framing) in Express/Vite config, `.env` into `.gitignore`.
- **Assisted** (FixItBro gives location, evidence and context; the AI client writes the patch through `apply_fix`, with the same safety rules): code errors like the TypeError, CSP, CORS, anything in JSX/templates.
- **Manual** (a person must act): leaked secrets (rotate first; never auto-edited), failing APIs and servers, dependency upgrades, third-party origins, HSTS (needs HTTPS).

## What I could not do and why

- Semgrep locally: not installed; the CI job runs it (green on `main`, runs again on the PR).
- k6: not installed; autocannon and a small Node client (exact p50/p95/p99) were used instead.
- Lighthouse with the real COOP header: Lighthouse cannot trace it; measured with COOP off in the measuring browser only.
- macOS: not tested anywhere (Windows local, Linux CI only).
- PR #6 Codex comments: all 6 were already fixed in that PR; nothing left.

## MY MANUAL TO-DO LIST

- Rotate nothing: no real secret was found in files or in the full git history.
- Turn on 2FA on GitHub and npm.
- Decide whether to publish to npm (nothing is published; tag `v0.1.0` is local, push it with `git push origin v0.1.0` if you want it on GitHub).
- Set GitHub branch protection on `main`: require the CI checks, no force push.
- Decide on easy install (Chunk 8: npm package + `npx fixitbro init` + auto-detect of the dev command and port).
- Do the design redesign with your own `design.md`; then re-verify the rows marked "re-verify after redesign" in `COVERAGE.md`.
- Fill any `[PLACEHOLDER]`s (none left today; LICENSE uses "Mohammad Anas" from git config).

## Known risks that remain

- A hard kill (Task Manager, `kill -9`) of FixItBro can leave the `DEV_COMMAND` child processes running.
- Backups are plain copies in `.fixitbro/backups` (not encrypted); they may hold the same content as your source files.
- Only tested on Windows (local) and Linux (CI).
- Assisted fixes depend on the AI client writing a good patch; FixItBro checks scope, size and paths, and verifies, but cannot judge the logic.
- Browser memory: the context is now recycled every 25 scans, but the original ~1.3 GB growth was never reproduced in a test, so the fix is unproven on that exact case; restarting the MCP server still resets it.
- `BLOCK_EXTERNAL` does not block WebSocket connections.

## How a new user can use it today

1. Install Node 22+, pnpm, Git, and an MCP client (Claude Code).
2. `git clone https://github.com/MohammadAnas-07/fixitbro-mcp.git` and `cd fixitbro-mcp`.
3. `pnpm install --frozen-lockfile` then `pnpm build`.
4. `pnpm exec playwright install chromium`.
5. Register it (Windows PowerShell shown; macOS/Linux in README):
   `claude mcp add fixitbro -e TARGET_URL=http://localhost:3000 -e PROJECT_ROOT=C:\path\to\app -e "DEV_COMMAND=npm run dev" -- node "$PWD\packages\mcp-server\dist\cli.js"`
6. In Claude Code: "use fixitbro to run a full scan", then "preview the fix for …", "fix all", "check if fixed", "undo".
7. Open the dashboard with `get_dashboard_url` or `pnpm dashboard --no-open`.
