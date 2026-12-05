# FixItBro

An MCP server for debugging the app you run on localhost. It collects browser console errors, failed network calls, dev-server logs, leaked secrets, security headers, SEO and asset problems. It shows them live in a local dashboard, fixes the safe ones with backup and undo, and re-checks the result. Everything runs on your machine.

Version 0.1.0 · MIT · Node 22+ · pnpm 12

## Quick start

```sh
git clone https://github.com/MohammadAnas-07/fixitbro-mcp.git && cd fixitbro-mcp
pnpm install --frozen-lockfile && pnpm build
pnpm exec playwright install chromium
# macOS / Linux
claude mcp add fixitbro -e TARGET_URL=http://localhost:3000 -e PROJECT_ROOT=/path/to/app -e DEV_COMMAND="npm run dev" -- node "$PWD/packages/mcp-server/dist/cli.js"
# Windows (PowerShell)
claude mcp add fixitbro -e TARGET_URL=http://localhost:3000 -e PROJECT_ROOT=C:\path\to\app -e "DEV_COMMAND=npm run dev" -- node "$PWD\packages\mcp-server\dist\cli.js"
```

Then ask your AI client: "use fixitbro to run a full scan". To open the dashboard, ask for `get_dashboard_url`, or run `pnpm dashboard --no-open` with the same `TARGET_URL` and `PROJECT_ROOT`. More options (Claude Desktop, attach to your Chrome, `VERIFY_COMMAND`, `BLOCK_EXTERNAL`) are in [docs/build.md](docs/build.md) and [.env.example](.env.example).

## What it checks

- Console errors, uncaught exceptions, unhandled rejections, mapped to source file and line.
- Failed network calls (4xx/5xx, CORS, timeouts, connection refused) with a likely cause.
- Dev-server log errors (stack traces, port in use, missing modules).
- Secrets in project files, page source, bundles and browser storage; `.env` not git-ignored.
- Security headers, cookies, CORS, exposed files, local URLs in bundles, debug code.
- SEO (title, description, canonical, Open Graph, lang) and assets (broken, oversized, unsized, missing alt).
- Dependencies (lockfile, loose ranges; `npm audit` only when you opt in).
- Third-party requests the page makes (listed as info; `BLOCK_EXTERNAL=true` blocks them).

## What it fixes

- **Auto-fix** (backup, dry-run diff, verify, undo): missing title, description, lang, Open Graph and Twitter tags, canonical, alt text, lazy-loading, `debugger` statements, `.env` in `.gitignore`, production source maps, and security headers in Express/Vite configs.
- **Assisted**: code bugs. FixItBro gives the file, line and context; your AI client writes the edit and sends it through `apply_fix` (diff first, at most 5 files and 200 lines).
- **Manual**: everything that needs a person, such as server errors, CORS policy, and every leaked secret (rotate it).

## What it never does

- Never edits, moves or "fixes" a leaked secret. It tells you to rotate it and never prints the value.
- Never runs a git command that writes, and never commits, pushes or installs packages.
- Never touches files outside `PROJECT_ROOT`, or protected files (`.env*`, lockfiles, `.git`, `node_modules`).
- Never scans anything other than localhost / 127.0.0.1 / ::1, and never sends telemetry.

## Limits

- One developer, one machine. The dashboard listens on 127.0.0.1 only and needs a one-session token.
- A hard kill (Task Manager, `kill -9`) can leave dev-command child processes running.
- Backups in `.fixitbro/backups` are plain copies, kept 7 days or up to 50 MB.
- Assisted fixes are only as good as your AI client.
- Tested on Windows locally and Linux in CI. macOS is not tested.

## Docs

[PRD](docs/prd.md) · [Architecture](docs/architecture.md) · [Build](docs/build.md) · [Privacy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Tests](docs/test.md) · [Final report](docs/FINAL_REPORT.md) · [Changelog](CHANGELOG.md)
