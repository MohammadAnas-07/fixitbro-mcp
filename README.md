# FixItBro

FixItBro is an MCP server that lets your AI coding tool debug the app you run on localhost.

[![npm](https://img.shields.io/npm/v/fixitbro)](https://www.npmjs.com/package/fixitbro)
[![CI](https://github.com/MohammadAnas-07/fixitbro-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/MohammadAnas-07/fixitbro-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## The problem

Your AI tool cannot see your browser console, your failed requests or your dev server logs. So you copy errors by hand.

FixItBro gives it that data. It also finds leaked keys and SEO problems, and it fixes the safe ones.

## What you get

![FixItBro dashboard overview](docs/screens/redesign/overview-1440-dark.jpg)

- Console errors and uncaught exceptions, with file and line (`get_console_errors`).
- Failed network calls with a likely cause (`get_network_errors`).
- Dev server log errors (`get_server_logs`).
- Leaked keys in project files, page source, bundles and localStorage, and a `.env` that git does not ignore (`scan_security`).
- Security headers, cookies and CORS (`scan_security`).
- SEO and meta tags (`scan_seo`), and broken or oversized images (`scan_assets`).
- Dependency checks, only when you ask (`scan_dependencies`).
- A live dashboard (`get_dashboard_url`).
- One-command fix with a backup and undo (`fix_all`, `undo_fix`).

## Quick start

You need Node 22 or newer, an MCP client and your app's dev server.

1. Start your dev server, for example `npm run dev`.
2. In your project folder, run:

   ```sh
   npx fixitbro init
   ```

   FixItBro shows the dev command and port it found, and asks you to confirm. The first run may ask to download Chromium. Answer `y`. Then it registers itself with Claude Code.

3. Restart Claude Code.
4. Say "open the fixitbro dashboard". Your browser opens the dashboard.
5. Say "run full scan". You get counts by severity and the top issues.
6. Say "fix all". FixItBro shows a dry run first, so you see every change before it writes.

## The dashboard

Say "open the fixitbro dashboard" or run `npx fixitbro dashboard`. It runs on 127.0.0.1 only.

- Overview: health score in plain words, open issues by severity, "Fix these first" (top 5 by impact), live activity and recent fixes with Undo.
- Issues: severity tabs with counts, search, category, status and file filters, and sort by severity, newest, most seen or file. Click an issue to open it, click again to close it.
- Detail: evidence (redacted), why it matters, the suggested fix, and copy buttons for the issue id, the path, the issue details and the fix command (`preview_fix {"issueId":"…"}`) to paste into your AI tool. Get fix prompt opens a ready prompt built from your findings, with Copy prompt.
- Fixes: Preview fix shows the diff and writes nothing; Apply fix writes it with a backup. Undo is in the toast, the More menu and History. Fix all asks first and lists the files.
- Top bar: connection status, target URL, last scan time, Fix all and Scan now; pause/resume live updates, refresh data and shortcuts under More; the command palette (Ctrl/Cmd+K) and the theme toggle. Press `?` for shortcuts. Filters and theme are remembered.

## Use it with other tools

`init` prints the config and the file it belongs in. It writes nothing for these clients.

```sh
npx fixitbro init --client cursor
npx fixitbro init --client vscode
npx fixitbro init --client claude-desktop
```

| Client         | Paste the config into                                   |
| -------------- | ------------------------------------------------------- |
| Cursor         | `.cursor/mcp.json` in your project                      |
| VS Code        | `.vscode/mcp.json`, then start the server from the file |
| Claude Desktop | `claude_desktop_config.json`, then restart the app      |

Merge the printed block with any servers already in the file.

## What it will and will not do

- It edits a file only after it makes a backup.
- You can undo any fix with `undo_fix`.
- It never runs git commands.
- It never auto-fixes a leaked secret. You rotate the key yourself.
- It only talks to localhost, 127.0.0.1 and ::1.
- It sends no telemetry.

Details: [docs/PRIVACY.md](docs/PRIVACY.md).

## Commands

CLI (`npx fixitbro <command>`):

| Command     | What it does                                           |
| ----------- | ------------------------------------------------------ |
| `init`      | Sets up FixItBro for this project.                     |
| `doctor`    | Checks the setup and prints one fix per problem.       |
| `dashboard` | Opens the live dashboard.                              |
| `serve`     | Runs the MCP server over stdio. Your AI tool starts it |

Useful flags: `--yes` accepts the detected settings, `--target <url>` sets the dev server address, `--print` prints the registration instead of running it, `--shell powershell|cmd|bash` sets the quoting for `--print`.

MCP tools (17):

| Tool                                              | Purpose                                        |
| ------------------------------------------------- | ---------------------------------------------- |
| `run_full_scan`                                   | Score, counts and top 5 findings (short text). |
| `get_console_errors`                              | Browser console errors with file and line.     |
| `get_network_errors`                              | Failed requests with a likely cause.           |
| `get_server_logs`                                 | Detected errors and recent distinct log lines. |
| `scan_security`, `scan_seo`, `scan_assets`        | One scanner each. `detail: "full"` for more.   |
| `get_finding`                                     | Full detail of one finding by id.              |
| `get_fix_prompt`                                  | A ready fix prompt built from your findings.   |
| `scan_dependencies`                               | Lockfile and loose version ranges.             |
| `get_dashboard_url`                               | Opens the dashboard and returns its link.      |
| `preview_fix`, `apply_fix`, `fix_all`, `undo_fix` | Show, write, batch and revert fixes.           |
| `read_file_and_fix`, `check_if_fixed`             | Give context for a code bug, then re-check it. |

Tool output is short text to save tokens; the dashboard keeps the full detail. In Claude Code the server also adds the prompts `/mcp__fixitbro__scan`, `/mcp__fixitbro__fix`, `/mcp__fixitbro__dashboard` and `/mcp__fixitbro__prompt` (a fix prompt for the top category).

## Troubleshooting

Run `npx fixitbro doctor` first. It exits 1 if a check fails.

**Target offline.** FixItBro cannot reach your app. Start the dev server, or pass `--target http://localhost:<port>`. On Windows, `localhost` can mean `::1`. FixItBro tries `127.0.0.1`, `[::1]` and the host you gave.

**CONNECTION_CLOSED.** The registered command no longer exists, often a pruned npx cache. Run `npx fixitbro doctor`, then run `npx fixitbro init` again.

**The printed command fails on Windows.** Your shell stripped the quotes. Run `npx fixitbro init --print --shell cmd` (or `powershell`, `bash`) to get a command quoted for your shell.

**Port not detected.** `init` could not find your port, which is common for plain Node apps. Run `npx fixitbro init --target http://localhost:3000` with your real port.

**Playwright browser missing.** FixItBro needs Chromium. Run `npx playwright install chromium`.

## Run from source and contribute

```sh
git clone https://github.com/MohammadAnas-07/fixitbro-mcp.git
cd fixitbro-mcp
pnpm install
pnpm build
node dist/fixitbro.js init
```

Run the last command inside your own app's folder. Architecture, tests and design are in [docs/](docs/): [architecture](docs/architecture.md), [build](docs/build.md), [tests](docs/test.md), [design](docs/design.md).

## Security and license

Report vulnerabilities as described in [SECURITY.md](SECURITY.md). FixItBro is released under the [MIT license](LICENSE).
