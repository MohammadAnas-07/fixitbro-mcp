# FixItBro

An MCP server for debugging the app you run on localhost. It collects browser console errors, failed network calls, dev-server logs, leaked secrets, security headers, SEO and asset problems. It shows them live in a local dashboard, fixes the safe ones with backup and undo, and re-checks the result. Everything runs on your machine.

Version 0.2.3 · MIT · Node 22+ · pnpm 12

## Install

Needs Node 22+ and an MCP client. Works on Windows, macOS and Linux: the same commands everywhere, run from your project folder. On Windows, PowerShell, cmd and Git Bash all work.

### With npx

1. In your project folder, run `npx fixitbro init`. It finds your dev command and port, asks you to confirm, and registers FixItBro with Claude Code.
2. Restart Claude Code.
3. Start your dev server, then say "open the fixitbro dashboard" (or run `npx fixitbro dashboard`).

Flags: `--yes` accepts the detected settings, `--target http://localhost:<port>` sets the address (needed for plain Node/Express apps), `--print` only prints the `claude mcp add-json` command and the raw JSON, quoted for `--shell powershell|cmd|bash` (detected; PowerShell by default on Windows). Remove it with `claude mcp remove fixitbro`.

### Global install

`npm i -g fixitbro`, then use `fixitbro init` and `fixitbro dashboard` instead of `npx fixitbro ...`. A global or local install has a stable path, so `init` registers `node <that path>`. Run through `npx`, `init` sees it is inside npm's temporary npx cache (which can be pruned, leaving the MCP with `CONNECTION_CLOSED`) and registers `npx -y fixitbro@<version> serve` (`cmd /c npx ...` on Windows). `init` prints which mode it used.

### From source

```sh
git clone https://github.com/MohammadAnas-07/fixitbro-mcp.git
cd fixitbro-mcp
pnpm install
pnpm build
cd /path/to/your-app
node /path/to/fixitbro-mcp/dist/fixitbro.js init
```

Then do steps 2 and 3 below, using `node /path/to/fixitbro-mcp/dist/fixitbro.js` wherever they say `npx fixitbro`.

## Supported clients

- **Claude Code**: `init` registers it for you (local scope: only this project folder).
- **Claude Desktop**: `npx fixitbro init --client claude-desktop`, paste into `claude_desktop_config.json`, restart the app.
- **Cursor**: `npx fixitbro init --client cursor`, paste into `.cursor/mcp.json`, reload Cursor.
- **VS Code**: `npx fixitbro init --client vscode`, paste into `.vscode/mcp.json`, start the server from that file.

For the last three, `init` only prints the snippet and the file it belongs in; it writes nothing.

Tip: check security headers against a production-like build (e.g. `vite preview`), not the dev server.

## Troubleshooting

Run `npx fixitbro doctor` in your project folder. It prints one fix per failed check and exits 1 if anything fails.

- Node too old: install Node 22 or newer.
- Chromium missing: `npx playwright install chromium`.
- Target offline: start your dev server, or pass `--target http://localhost:<port>`. On Windows `localhost` can be IPv6 (`::1`); FixItBro tries `127.0.0.1`, `[::1]` and the host as given.
- Missing security headers on a dev server are shown as Low and left out of the health score. Check headers against a production-like build (e.g. `vite preview`).
- `claude` not found: install Claude Code, or run `npx fixitbro init --print` and paste the printed command.
- Printed command fails ("not a JSON object"): print it for your shell, e.g. `--print --shell cmd`. PowerShell gets a `cmd /c '...'` line because it strips inner quotes. If your path has `& | < > ^ % !`, use plain `npx fixitbro init`.
- Not registered or not connected: re-run `npx fixitbro init`, then `claude mcp get fixitbro`.

## What it checks

- Console errors and uncaught exceptions (mapped to file and line), failed network calls with a likely cause, dev-server log errors.
- Secrets in project files, page source, bundles and storage; `.env` not git-ignored.
- Security headers, cookies, CORS, exposed files, debug code; Vite and Next.js dev-server output (source maps, dev bundles) is skipped.
- SEO (title, description, canonical, Open Graph, lang) and assets (broken, oversized, unsized, missing alt).
- Dependencies (lockfile, loose ranges; `npm audit` only when you opt in) and third-party requests (info).

## What it fixes

- **Auto-fix** (dry-run diff, backup, re-check, undo): meta, Open Graph and Twitter tags, canonical, lang, alt text, lazy-loading, `debugger`, `.env` in `.gitignore`, production source maps, security headers in Express/Vite configs.
- **Assisted**: code bugs. FixItBro gives file, line and context; your AI client writes the edit through `apply_fix` (diff first, at most 5 files and 200 lines).
- **Manual**: server errors, CORS policy, and every leaked secret (rotate it).

## What it never does

- Never edits or prints a leaked secret, never commits, pushes, runs a writing git command or installs packages.
- Never touches files outside `PROJECT_ROOT` or protected files (`.env*`, lockfiles, `.git`, `node_modules`).
- Never scans anything but localhost / 127.0.0.1 / ::1, and never sends telemetry.

## Limits

- One developer, one machine. The dashboard listens on 127.0.0.1 only and needs a one-session token.
- A hard kill (Task Manager, `kill -9`) can leave dev-command child processes running.
- Backups in `.fixitbro/backups` are plain copies, kept 7 days or up to 50 MB.
- Assisted fixes are only as good as your AI client.
- Tested on Windows locally and Linux in CI. macOS should work (same Node code paths) but is not tested.

## Docs

[PRD](docs/prd.md) · [Architecture](docs/architecture.md) · [Build](docs/build.md) · [Privacy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Tests](docs/test.md) · [Final report](docs/FINAL_REPORT.md) · [Release](docs/RELEASE.md) · [Changelog](CHANGELOG.md)
