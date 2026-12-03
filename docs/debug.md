# debug.md

How to debug FixItBro itself (not the target app).

## 1. Log levels

- `LOG_LEVEL=error|warn|info|debug` (default `info`).
- Logs go to **stderr** (stdout is the MCP protocol channel) and to `.fixitbro/logs/`.
- All log lines are redacted. If you see a raw secret in a log, that is a bug: file it.

## 2. DEBUG flag

- `DEBUG=fixitbro:*` turns on verbose namespaces.
- Namespaces: `fixitbro:browser`, `fixitbro:collect`, `fixitbro:scan`, `fixitbro:fix`, `fixitbro:mcp`, `fixitbro:dashboard`, `fixitbro:store`.
- Example: `DEBUG=fixitbro:browser,fixitbro:mcp LOG_LEVEL=debug pnpm dev`.

## 3. MCP Inspector

Run the server under the official inspector to call tools by hand:

```
pnpm build
npx @modelcontextprotocol/inspector node packages/mcp-server/dist/index.js
```

- Set `TARGET_URL` and `PROJECT_ROOT` in the inspector's env panel.
- Call `get_console_errors` first; it confirms the browser and target are working.

## 4. Common failures

| Symptom                                        | Cause                                                  | Fix                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `BROWSER_MISSING` / "Executable doesn't exist" | Playwright Chromium not installed                      | `pnpm exec playwright install chromium`                                              |
| `EADDRINUSE` on dashboard start                | `DASHBOARD_PORT` busy                                  | Change `DASHBOARD_PORT` or stop the other process (`netstat -ano` / `lsof -i :PORT`) |
| `TARGET_UNREACHABLE`                           | Dev server not running or wrong `TARGET_URL`           | Start the app; open `TARGET_URL` in a browser to check                               |
| `TARGET_NOT_LOCAL`                             | `TARGET_URL` is not localhost                          | Use `localhost`, `127.0.0.1` or `::1` only                                           |
| `PATH_OUTSIDE_ROOT`                            | File path or symlink leaves `PROJECT_ROOT`             | Check `PROJECT_ROOT`; use paths relative to it                                       |
| MCP client shows no tools                      | Server wrote to stdout, or crashed on start            | Run with the inspector; check stderr for the error                                   |
| Dashboard 403                                  | Missing/old token, or wrong Host/Origin                | Open the URL from `get_dashboard_url` again                                          |
| Dashboard stuck "offline"                      | SSE blocked or server restarted                        | Reload the page; check the server is running                                         |
| Server logs empty                              | Dev server not started by FixItBro and no log file set | Let FixItBro spawn the dev command, or point it at the log file                      |

## 5. Reset

- Stop FixItBro, delete `.fixitbro/` in the target project to clear history and backups (undo will no longer work).

## 6. Reporting a bug

Include: OS, Node version, `LOG_LEVEL=debug` output (already redacted), the tool called and its input, and which fixture or app reproduces it.
