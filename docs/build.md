# build.md

Commands below are the target set; they are wired up in chunk 1.

## 1. Requirements

- Node 22+, pnpm 9+ (`corepack enable`)
- Chromium for Playwright: `pnpm exec playwright install chromium`

## 2. Install

```
git clone <repo-url> fixitbro-mcp
cd fixitbro-mcp
pnpm install
cp .env.example .env   # then edit values
```

## 3. Develop

| Command              | What it does                              |
| -------------------- | ----------------------------------------- |
| `pnpm dev`           | MCP server + dashboard in watch mode      |
| `pnpm build`         | Build all packages and the dashboard      |
| `pnpm test`          | Unit + integration tests                  |
| `pnpm test:e2e`      | Dashboard e2e (Playwright)                |
| `pnpm test:security` | Security tests against localhost fixtures |
| `pnpm lint`          | ESLint + Prettier check                   |
| `pnpm typecheck`     | `tsc --noEmit` in every package           |
| `pnpm secrets`       | Secret scan of the repo                   |

## 4. Register in Claude Code (stdio)

```
claude mcp add fixitbro \
  -e TARGET_URL=http://localhost:3000 \
  -e PROJECT_ROOT=/path/to/your/project \
  -- node /path/to/fixitbro-mcp/packages/mcp-server/dist/index.js
```

Check with `claude mcp list`. Then ask: "use fixitbro to get console errors".

## 5. Register in Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fixitbro": {
      "command": "node",
      "args": ["/path/to/fixitbro-mcp/packages/mcp-server/dist/index.js"],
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
5. Publishing to npm is decided later; until then, install from source.
