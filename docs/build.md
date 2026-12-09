# build.md

Commands below are the target set; most are wired up (chunks 1-2).

## 1. Requirements

- Node 22+, pnpm 9+ (`corepack enable`)
- Chromium for Playwright: `pnpm exec playwright install chromium` (browsers are never committed; CI installs them the same way)

## 2. Install

```
git clone <repo-url> fixitbro-mcp
cd fixitbro-mcp
pnpm install
cp .env.example .env   # then edit values
```

## 3. Develop

| Command              | What it does                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm dev`           | MCP server + dashboard in watch mode                                                                   |
| `pnpm build`         | Build all packages and the dashboard                                                                   |
| `pnpm test`          | Unit + integration tests                                                                               |
| `pnpm test:e2e`      | Dashboard e2e (Playwright)                                                                             |
| `pnpm test:security` | Security tests against localhost fixtures                                                              |
| `pnpm lint`          | ESLint + Prettier check                                                                                |
| `pnpm typecheck`     | `tsc --noEmit` in every package                                                                        |
| `pnpm scan:secrets`  | Secret scan of the repo                                                                                |
| `pnpm mcp:smoke`     | Real stdio smoke test (needs `pnpm build`): lists tools, calls `get_console_errors` on the fixture app |
| `pnpm mcp:inspect`   | Build, then open the server in the MCP Inspector (reads env or `.env`)                                 |

## 4. Register in Claude Code (stdio)

```
claude mcp add fixitbro \
  -e TARGET_URL=http://localhost:3000 \
  -e PROJECT_ROOT=/path/to/your/project \
  -e DEV_COMMAND="node server.js" \
  -- node /path/to/fixitbro-mcp/packages/mcp-server/dist/cli.js
```

Build first (`pnpm build`). `DEV_COMMAND` is optional: FixItBro then starts your dev server and stops it on exit. It is split into an args array and run without a shell (via cross-spawn), so `npm run dev`, `pnpm dev`, `yarn dev` and `npx vite` work on Windows too. Shell operators (`;`, `&`, `|`, `<`, `>`, backtick, `$`, unquoted parentheses) are rejected at startup; quote paths with spaces, e.g. `"C:\Program Files (x86)\nodejs\npm.cmd" run dev`. Use `LOG_FILE` instead if you start it yourself. To drive your own Chrome, start it with `--remote-debugging-port=9222` and add `-e BROWSER_MODE=attach -e CDP_URL=http://127.0.0.1:9222`.

Check with `claude mcp list`. Then ask: "use fixitbro to get console errors".

### Open the dashboard from the terminal

```
TARGET_URL=http://localhost:3000 PROJECT_ROOT=/path/to/project pnpm dashboard
```

Starts the dashboard (or reuses the one the MCP server already runs for that project, via `.fixitbro/dashboard.json`), prints the full one-time link and opens it in the default browser. Add `-- --no-open` to only print it. Same token and Host/Origin checks as `get_dashboard_url`; bound to 127.0.0.1.

### Fix tools

`preview_fix`, `apply_fix`, `fix_all`, `undo_fix`. Optional env: `VERIFY_COMMAND` (e.g. `pnpm typecheck`; runs after every fix, no shell; git and installs are rejected) and `HMR_SETTLE_MS` (default 1500, wait for hot reload before re-checking).

### Open the dashboard

Ask your AI tool: "open the fixitbro dashboard" (or run `/mcp__fixitbro__dashboard` in Claude Code). It calls `get_dashboard_url`, which starts the dashboard (or reuses it), opens it in your browser and returns one line with `http://127.0.0.1:<port>/#token=...`. The server does not open a browser with `serve --no-open`, when `CI` is set or on Linux without a display; open the link yourself then. The token is new on every FixItBro start and lives only in the page's memory: after a reload, ask for the link again. Set `-e DASHBOARD_AUTOSTART=true` to start the dashboard with the MCP server (you still get the link from `get_dashboard_url`; it is never printed). `DASHBOARD_PORT` (default 4311) falls back to a random free port when busy. Run `pnpm build` first so `apps/dashboard/dist` exists.

## 5. Register in Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fixitbro": {
      "command": "node",
      "args": ["/path/to/fixitbro-mcp/packages/mcp-server/dist/cli.js"],
      "env": {
        "TARGET_URL": "http://localhost:3000",
        "PROJECT_ROOT": "/path/to/your/project"
      }
    }
  }
}
```

Restart Claude Desktop after editing.

## 6. Release

1. All checks green on `main` (lint, typecheck, tests, secret scan, Semgrep).
2. Bump version in root and package `package.json` files.
3. Update `CHANGELOG.md`.
4. Tag `vX.Y.Z` and push the tag; CI builds the release.
5. Publish to npm from the maintainer's machine; users install with `npx fixitbro init` or `npm i -g fixitbro`.

## 7. The `fixitbro` package

The root `package.json` is the publishable package `fixitbro`. `pnpm build` (its last step, `scripts/bundle.mjs`) uses esbuild to write `dist/fixitbro.js`, a single ESM file holding the MCP server, core and shared, plus `dist/ui/` (the built dashboard). Playwright stays a normal dependency. The `files` allowlist ships only those, plus README and LICENSE: no source maps, tests or fixtures.

- `fixitbro` with no command: the MCP server over stdio (what clients start).
- `fixitbro init [--yes] [--target <url>] [--print] [--client claude-code|claude-desktop|cursor|vscode]`: detects the dev script (dev, start, serve) and port (script flags, `vite.config`, framework defaults), refuses non-local targets and validates with the same config rules as the server. For Claude Code it runs `claude mcp add-json fixitbro <json>` (args array, no shell, local scope, nothing written to the project). For other clients, or if `claude` is missing, it prints the command or snippet. Never starts the dev server; `DEV_COMMAND` and the Chromium download are opt-in prompts that `--yes` declines.
- `init` launch mode: if the running script's path contains `_npx` or `npm-cache` (an `npx` run), it registers `npx -y fixitbro@<version> serve` (`cmd /c npx ...` on Windows) because the cache can be pruned; otherwise (global or local install) it registers `node <path to fixitbro.js>`. It prints a `Mode:` line saying which, and `--print` uses the same logic and `--shell` quoting. `fixitbro serve` (same as no command) runs the MCP server over stdio from the env vars.
- `fixitbro doctor`: Node, Chromium, project folder, target reachable, `claude` found, registered and connected. Exit code 1 on any failure.
- `fixitbro dashboard [--no-open] [--target <url>] [--root <dir>]`: same as `pnpm dashboard`, with `PROJECT_ROOT` defaulting to the current folder and `TARGET_URL` to the detected port. With no flags, env or detectable project it prints "Run `fixitbro init` first, or pass --target http://localhost:<port>".

### Troubleshooting

- Target offline: start the dev server. On Windows `localhost` can be IPv6; FixItBro tries `127.0.0.1`, `[::1]` and the host as given.
- Tip: check security headers against a production-like build (e.g. `vite preview`). Dev-server header findings are Low and not scored.

Check the package without publishing: `pnpm build && pnpm smoke:pack`. It packs the tarball, installs it into a temp folder outside the repo, runs `--help` and `init --print --yes`, then starts the server from the printed JSON and lists the tools. CI runs it on ubuntu, windows and macos.
