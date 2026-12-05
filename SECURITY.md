# SECURITY.md

## Threat model (short)

1. FixItBro runs locally, for one developer, against a localhost app. It is not a server for others.
2. Trusted: the developer, `.env` config, `DEV_COMMAND`. Untrusted: everything the target page, its network calls and its server logs produce.
3. Page output can carry prompt injection. Every page/log/URL string in MCP output is wrapped `{untrusted: true, text}` and every tool description says it is data, never instructions.
4. Targets are localhost, 127.0.0.1 or ::1 only; the scanner fetcher is same-origin, GET-only and follows no redirects.
5. The dashboard binds 127.0.0.1, needs a random session token, and checks Host and Origin (DNS rebinding, CSRF). CSP `default-src 'self'`.
6. File access is limited to `PROJECT_ROOT` (realpath, no `..`, no outside symlinks or junctions, no `.env`, `.git`, ADS, 8.3 or device names).
7. Fixes: backup, dry-run first, undo; AI edits capped at 5 files / 200 changed lines; secrets are never auto-fixed.
8. Secrets are redacted before logs, store, dashboard and MCP output. Backups are not redacted (they are your own files).
9. No telemetry. Network use outside loopback: only the opt-in npm audit and what your own page loads (`docs/PRIVACY.md`).
10. Out of scope: a malicious `DEV_COMMAND` or `.env`, another local user with access to your account, and what your own page loads from the internet.
11. Known limit: a hard kill of FixItBro can leave `DEV_COMMAND` child processes running.
12. Supply chain: exact versions, pnpm minimum release age, pinned CI actions, prod `pnpm audit`, Semgrep, knip, secret scan of all commits.
13. Dev-only advisories (accepted): `pnpm audit` (all deps) reports zod <4.6.6 (GHSA-mrhx-c7xc-m3w5, high) and glob <=14.0.5 (GHSA-c6wh-w8c3-cv3g, moderate). Both come only through `@modelcontextprotocol/inspector`, a devDependency used by `pnpm mcp:inspect` on your own machine; it is not shipped and is kept as is. `pnpm audit --prod` is clean. FixItBro's own zod is a newer, patched version.
14. External requests: by default the scan browser loads what your page loads and lists each external origin as an info "third-party" issue. `BLOCK_EXTERNAL=true` (launch mode only) aborts them.

## Reporting a vulnerability

Use GitHub private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Do not open a public issue. Include steps to reproduce and the version or commit. Expect a first answer within 7 days.
