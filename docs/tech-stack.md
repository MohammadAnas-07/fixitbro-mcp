# tech-stack.md

Versions are pinned (exact) in each `package.json` and in `pnpm-lock.yaml` since chunk 1.
TypeScript stays on 6.0.x until typescript-eslint supports 7.

| Area         | Choice                                           | Why                                                                                                                |
| ------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Runtime      | Node 22 (LTS)                                    | Stable ESM, built-in `fetch`, `node:test` fallback, long support window.                                           |
| Language     | TypeScript (strict)                              | Typed events and schemas across packages; catches bugs before runtime.                                             |
| Monorepo     | pnpm workspaces                                  | Fast, disk-efficient, strict dependency isolation between packages.                                                |
| MCP          | `@modelcontextprotocol/sdk`                      | Official SDK; stdio transport and tool registration out of the box.                                                |
| Browser      | Playwright (Chromium)                            | Reliable launch, CDP access for console/network/headers, same tool for e2e tests.                                  |
| Validation   | zod                                              | One schema gives runtime checks and TS types; used at every boundary.                                              |
| Tests        | Vitest                                           | Fast, native ESM + TS, works in all packages; Playwright Test for dashboard e2e.                                   |
| Dashboard    | Vite + React + TypeScript                        | Fast dev server and build; React is familiar to most contributors.                                                 |
| Styling      | Tailwind CSS                                     | Design tokens in one config; dark/light themes with CSS variables.                                                 |
| Live updates | Server-Sent Events                               | One-way, simple, auto-reconnect; no extra dependency.                                                              |
| Storage      | JSON files in `.fixitbro/`                       | Local files, no server, no native module; see `database.md`.                                                       |
| Lint         | ESLint (typescript-eslint)                       | Enforces no `any`, no floating promises, no empty catch.                                                           |
| Format       | Prettier                                         | No style debates; runs in CI.                                                                                      |
| Secret scan  | gitleaks (or gitleaks-style rules in `scripts/`) | Blocks real secrets in commits and in CI.                                                                          |
| SAST         | Semgrep                                          | Catches path traversal, injection and unsafe patterns in our own code.                                             |
| Dep audit    | `pnpm audit`                                     | Built in. Opt-in only: the one allowed network call outside localhost (npm registry), run only when the user asks. |
| CI           | GitHub Actions                                   | Lint, typecheck, test, secret scan, Semgrep on every PR.                                                           |

## Rejected (for now)

- **Puppeteer:** Playwright has better multi-browser support and its own test runner.
- **WebSocket for the dashboard:** SSE covers one-way live events; POST covers actions.
- **Express:** Node `http` or a tiny router is enough for a localhost-only dashboard server.
- **Jest:** slower and weaker ESM support than Vitest.
- **Hosted DB / ORM:** not needed for local single-user data.
- **SQLite (better-sqlite3):** native build step and platform issues; JSON files are enough for the last 20 runs.

## Dependency rules

- Add a dependency only if it removes real work or risk; prefer the standard library.
- Every new dependency must pass `pnpm audit` and have an active maintainer.
- Lockfile is committed; CI installs with `--frozen-lockfile`.
