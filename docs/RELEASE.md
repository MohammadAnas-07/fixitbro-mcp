# RELEASE.md

Checklist for making the repo public and publishing `fixitbro` to npm. Checked on 2026-12-06 (branch `chunk-10-release`).

## 1. Before the repo goes public

| Item                       | Result                                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm name                   | `npm view fixitbro` -> 404: the unscoped name is free.                                                                                                                                                                  |
| Secret scan, current files | `pnpm scan:secrets` -> no secrets found (tracked files).                                                                                                                                                                |
| Secret scan, full history  | `pnpm scan:secrets:history` -> no secrets found (all commits on all refs, 196 commits). Built-in rules; gitleaks was not on PATH, so run `gitleaks git .` once if you have it.                                          |
| Author emails in history   | Every commit (196) is authored with one personal gmail.com address; 11 commits are committed by GitHub (`noreply@github.com`, web merges). **Your decision**: keep it, or rewrite to your GitHub noreply address first. |
| LICENSE                    | MIT, `Copyright (c) 2026 Mohammad Anas`. Shipped in the package.                                                                                                                                                        |
| SECURITY.md                | Present: threat model and how to report a vulnerability.                                                                                                                                                                |
| `.env` files               | Only `.env.example` is tracked; `.env` and `.env.*` are git-ignored.                                                                                                                                                    |

To hide the email: set `git config user.email <id>+<user>@users.noreply.github.com` for new commits. Old commits keep the old address unless you rewrite history (`git filter-repo --mailmap`), which changes every commit id and needs a force push. A `.mailmap` only changes how `git log` shows it, not what the commits contain.

## 2. Files to keep out

- The npm package is an allow-list (`files` in `package.json`): `dist/fixitbro.js`, `dist/ui/**`, `README.md`, `LICENSE`, `package.json`. Source maps are excluded. Nothing else ships, whatever is in the folder.
- Never commit: `.env*` (except `.env.example`), `.fixitbro/`, `.tmp/`, `*.pem`, `*.key`, `CLAUDE.md`, `docs/design-reference.md*` (all in `.gitignore`).
- Not ignored yet, keep out of commits: `.claude/worktrees/` (local agent worktrees), and the locally installed agent skill `.agents/`, `.claude/skills/`, `skills-lock.json` (add them to `.gitignore` or commit them on purpose).

## 3. Publish (manual, by you)

1. `git checkout main && git pull`, with the release PR merged and CI green.
2. Version: set `version` in `package.json` and `VERSION`, update `CHANGELOG.md`, commit.
3. `pnpm install && pnpm build && pnpm bundle && pnpm smoke:pack`.
4. `npm pack --dry-run`: check the file list below.
5. `npm login` (account with 2FA on, "auth and writes").
6. `npm publish --provenance --access public` (asks for the 2FA code). `--provenance` only works from a CI provider with OIDC (GitHub Actions with `permissions: id-token: write`); from a laptop npm refuses it, so either publish from a workflow or drop the flag locally.
7. Only after the publish succeeds: `git tag v<version> && git push origin v<version>`.
8. Check: `npm view fixitbro`, then `npx fixitbro@<version> init --print` in a fresh app.

## 4. Rollback

- Bad release, keep it installable: publish a fixed patch version, then `npm deprecate fixitbro@<bad> "Broken, use <good>"`.
- Within 72 hours of publishing (and no other package depends on it): `npm unpublish fixitbro@<bad>`. That version number can never be reused.
- After 72 hours: deprecate only (npm support handles exceptions).
- Delete a pushed tag only if the publish never happened: `git push origin :refs/tags/v<version>`.

## 5. Dry runs (2026-12-06, version 0.2.0)

Filled in below from `npm pack --dry-run` and `npm publish --dry-run`.
