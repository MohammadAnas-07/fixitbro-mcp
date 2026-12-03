# FixItBro

MCP server for localhost debugging. It collects browser console errors, failed network calls, dev-server logs, leaked secrets, SEO and asset problems, shows them live in a local dashboard, fixes them with one command and re-checks the result.

Status: early. Docs and structure only (chunk 0 of 7).

## Quick start

Coming in chunk 1. Target flow: `pnpm install`, `pnpm build`, then register with `claude mcp add` (see [docs/build.md](docs/build.md)).

## Docs

[PRD](docs/prd.md) · [Architecture](docs/architecture.md) · [Database](docs/database.md) · [Tech stack](docs/tech-stack.md) · [Rules](docs/rules.md) · [Design](docs/design.md) · [Plan](docs/plan.md) · [Tests](docs/test.md) · [Debug](docs/debug.md) · [Build](docs/build.md)

Local only: talks to localhost targets, no telemetry.
