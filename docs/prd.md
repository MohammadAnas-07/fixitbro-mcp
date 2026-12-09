# prd.md

## 1. Problem

Developers who build with AI coding tools (Claude Code, Cursor, Copilot) lose time copying console errors, failed requests and server logs into chat by hand. The AI cannot see the running app, so it guesses. Worse, problems that only show up in production go unnoticed in dev: leaked keys in the browser, exposed `.env` or source maps, missing meta tags, broken images, missing security headers.

FixItBro is an MCP server that watches a localhost app, collects every error and risk, shows them live in a dashboard, fixes them with one command and re-checks the result.

## 2. Users

- **Primary:** solo devs and small teams running a local dev server (Vite, Next.js, Express, etc.) with an MCP-capable AI tool.
- **Secondary:** devs about to ship who want a quick "is this safe for production?" check.
- Not for: production monitoring, remote sites, teams needing a hosted SaaS.

## 3. Goals

1. The AI can read real runtime errors through MCP tools, with no copy-paste.
2. One command finds and fixes common issues, then proves the fix with a re-check.
3. Catch production risks (secrets, headers, SEO, assets) before deploy.
4. A live dashboard shows found / fixing / fixed at a glance.
5. The tool itself is safe: local only, no telemetry, secrets always redacted.

## 4. Non-goals

- Scanning or attacking any host other than localhost / 127.0.0.1.
- Replacing a full SAST suite, pentest or APM product.
- Cloud sync, accounts, multi-user collaboration.
- Auto-deploying or auto-committing fixes (the user commits).
- Supporting browsers other than Chromium in v1.

## 5. Features

### 5.1 Core MCP tools

| Tool                 | What it returns / does                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `get_console_errors` | Distinct console errors and uncaught exceptions with message, file and line (latest 20).    |
| `get_network_errors` | Distinct failed requests: 4xx/5xx, CORS, timeouts, with method, path, status and a hint.    |
| `get_server_logs`    | Detected server errors plus the latest distinct log lines (from up to the last 100).        |
| `read_file_and_fix`  | Reads the code around an issue and suggests a fix. Read-only; edits go through `apply_fix`. |
| `check_if_fixed`     | Re-runs the checks for an issue and reports `verified` or `failed`.                         |

### 5.2 Extra MCP tools

| Tool                | What it returns / does                                                                                                                                                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scan_security`     | Secrets in the browser and in project files; exposed `.env`, `.git`, source maps, debug routes; headers, cookies, CORS; dev leftovers.                                                                                                                                                       |
| `scan_seo`          | Meta tags, robots, sitemap, canonical, OG, viewport, lang, alt text, indexing blockers.                                                                                                                                                                                                      |
| `scan_assets`       | Broken images, missing alt, unsized/oversized/eager images, old formats, failed fonts/CSS/JS, favicon.                                                                                                                                                                                       |
| `scan_dependencies` | Lockfile and `*`/`latest` ranges offline; `npm`/`pnpm audit` only with `ALLOW_NETWORK_AUDIT=true` and `confirm`.                                                                                                                                                                             |
| `run_full_scan`     | All scanners (audit only when opted in): score, counts by severity, top 5 rows, run id. `detail: "full"`, `limit`, `offset` page through the rest.                                                                                                                                           |
| `get_fix_prompt`    | Only on request: one fix prompt (`kind`: seo, ui_ux, security, performance, errors, system_design (review plan, no code changes), top_issues (fix up to 5 findings); optional `findingIds`, `scope`, `detail`). Built from real findings and the stack in package.json; never secret values. |
| `get_finding`       | Full detail of one finding: evidence, hint, risk, suggested diff.                                                                                                                                                                                                                            |
| `preview_fix`       | Changed lines (40 max), file, risk and the apply command for one autofix issue. Writes nothing; the plan is kept 15 minutes.                                                                                                                                                                 |
| `apply_fix`         | Applies a stored plan or AI-supplied exact edits (same safety rules), verifies, rolls back on failure. First apply per issue is a dry run unless `confirm`.                                                                                                                                  |
| `fix_all`           | One command: plans every autofix issue, applies with backups, verifies, rolls back failures; lists manual and AI-patch issues by reason. Dry run without `confirm`: a table of fix id, file, change and safe.                                                                                |
| `undo_fix`          | Restores one fix (`fixId`) or a whole `fix_all` run (`runId`) from backup; refuses on conflict.                                                                                                                                                                                              |
| `get_dashboard_url` | Opens the dashboard in the browser (not with `--no-open`, in CI or headless) and returns one line: the URL with the session token.                                                                                                                                                           |

### 5.3 Checks

- **Runtime:** red console errors, uncaught promise rejections; failed API calls (404, 500, CORS); errors in dev-server logs.
- **Secrets:** keys and tokens in localStorage, sessionStorage, cookies, IndexedDB names, window globals, inline scripts, JS bundles and responses; in project files (tracked `.env`, `.gitignore` gaps, hardcoded keys, real-looking `.env.example`). Publishable/anon keys are info only; a leaked secret is critical with "rotate this key first".
- **Exposure:** fixed GET-only probe list: `/.env*`, `/.git/config`, `/.git/HEAD`, `.map` of loaded scripts, `/package.json`, `/debug`, `/admin`, GraphQL introspection, stack traces in errors, directory listing. No brute force.
- **Assets:** broken images, missing alt, no width/height, > 300 KB or far larger than shown, no lazy-loading below the fold, WebP/AVIF hint, 404 fonts/scripts/styles, favicon.
- **SEO:** missing or bad `<title>`, meta description, canonical, Open Graph, `robots` meta and robots.txt, sitemap, viewport, `lang`, image alt text, `noindex` left on.
- **Headers:** CSP, HSTS (low, prod hint), X-Content-Type-Options, X-Frame-Options / frame-ancestors, Referrer-Policy, Permissions-Policy, X-Powered-By (low, disable it), CORS `*` (+ credentials), cookie HttpOnly/Secure (low on http)/SameSite, mixed content.
- **Dependencies:** lockfile missing, unpinned ranges; known vulnerable packages via the package manager audit (opt-in, contacts the registry).
- **Dev vs prod:** things that work in dev but break in prod: hardcoded `localhost` URLs, dev-only env vars used in client code, case-sensitive import paths, missing build-time env, `console.log` of sensitive data.

### 5.4 Severity

Critical (leaked key, exposed `.env`), High (5xx, CORS wrong, token in web storage, noindex), Medium (console errors, broken images, missing headers), Low (SEO gaps, http-only findings), Info (public keys, format hints). Full table in `design.md`.

### 5.5 Dashboard

- Live feed of what is broken, being fixed, fixed (`found -> fixing -> fixed -> verified`, or `failed` / `ignored`).
- Each issue: severity (color + icon + text), file and line, redacted evidence, before/after diff.
- Progress bar for scans and fix runs. Re-check button per issue and for all.
- Details in `design.md`.

## 6. User stories

1. As a dev, I ask my AI "why is the page blank?" and it calls `get_console_errors` and sees the real stack trace.
2. As a dev, I see a 500 in the network tab; the AI calls `get_network_errors` and `get_server_logs` and finds the failing route.
3. As a dev, I run `fix_all` and watch issues move from found to verified in the dashboard.
4. As a dev about to deploy, I run `scan_security` and learn that an API key sits in localStorage.
5. As a dev, I run `scan_seo` and get a list of missing meta tags with the exact file to edit.
6. As a dev, a fix breaks something; I click Undo and the file is restored from backup.
7. As a dev, I preview a fix with dry-run and see the diff before anything is written.
8. As a dev, I open the dashboard and use only the keyboard (Ctrl/Cmd+K) to re-check an issue.

## 7. Success metrics

- Time from error to AI seeing it: under 2 s after it happens.
- `fix_all` on the fixture apps: at least 80% of planted bugs reach `verified`.
- Zero false "fixed": every `fixed` status is backed by a passing re-check.
- Zero secrets shown unredacted in logs, UI or MCP output (enforced by tests).
- Dashboard first paint under 1 s on localhost; new issue visible under 500 ms.
- Setup in under 5 minutes: install, `mcp add`, open dashboard.

## 8. Constraints

- Runs only against localhost targets; refuses other hosts.
- Node 22+, Chromium via Playwright.
- No telemetry, no outbound network calls except to the local target (and the package manager audit when the user runs it).

## 9. Open questions

- Decided in chunk 1: storage is JSON files in `.fixitbro/` (see `database.md`).
- Which dev servers get first-class log capture (spawn vs attach to existing process).
