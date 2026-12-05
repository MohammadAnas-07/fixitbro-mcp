# FixItBro

An MCP server for debugging the app you run on localhost. It collects browser console errors, failed network calls, dev-server logs, leaked secrets, security headers, SEO and asset problems. It shows them live in a local dashboard, fixes the safe ones with backup and undo, and re-checks the result. Everything runs on your machine.

Version 0.2.0 · MIT · Node 22+ · pnpm 12

## Quick start

Needs Node 22+ and Claude Code. Same steps on Windows, macOS and Linux.

### Install from source (until the npm release)

`npx fixitbro` does not work yet: the package is not published. Build it once, then run `init` from your project folder:

```sh
git clone https://github.com/MohammadAnas-07/fixitbro-mcp.git
cd fixitbro-mcp
pnpm install
pnpm build && pnpm bundle
cd /path/to/your-app
node /path/to/fixitbro-mcp/dist/fixitbro.js init
```

Then do steps 2 and 3 below. Use `node /path/to/fixitbro-mcp/dist/fixitbro.js` wherever the steps say `npx fixitbro`.

### With npx (after npm release)

1. In your project folder, run `npx fixitbro init`. It finds your dev command and port, asks you to confirm, and registers FixItBro with Claude Code.
2. Restart Claude Code.
3. Start your dev server, then say "open the fixitbro dashboard" (or run `npx fixitbro dashboard`).

Flags: `--yes` accepts the detected settings, `--target http://localhost:<port>` sets the address, `--print` only prints the `claude mcp add-json` command. Remove it with `claude mcp remove fixitbro`.

Other clients (`init` only prints the snippet and the file it belongs in; it writes nothing):

- Claude Desktop: `npx fixitbro init --client claude-desktop`. Paste into `claude_desktop_config.json`, then restart the app.
- Cursor: `npx fixitbro init --client cursor`. Paste into `.cursor/mcp.json` in your project, then reload Cursor.
- VS Code: `npx fixitbro init --client vscode`. Paste into `.vscode/mcp.json` in your project, then start the server from that file.

## Troubleshooting

Run `npx fixitbro doctor` in your project folder. It checks the items below and prints one fix for each failure. It exits with code 1 if anything fails.

- Node too old: install Node 22 or newer.
- Chromium missing: `npx playwright install chromium`.
- Dev server not reachable: start it, or pass `--target http://localhost:<port>`.
- `claude` not found: install Claude Code, or use `npx fixitbro init --print` and run the printed command yourself.
- Printed command fails in PowerShell or cmd ("not a JSON object"): those shells strip the inner quotes. Run plain `npx fixitbro init` instead, or paste the command in Git Bash.
- Not registered or not connected: re-run `npx fixitbro init`, then `claude mcp get fixitbro`.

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
