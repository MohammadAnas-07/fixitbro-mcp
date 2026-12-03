#!/usr/bin/env node
// Secret scan for this repo.
//   node scripts/scan-secrets.mjs           scan all tracked files (CI)
//   node scripts/scan-secrets.mjs --staged  scan staged content only (pre-commit)
// Uses gitleaks when it is on PATH, otherwise the built-in rules below.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const staged = process.argv.includes('--staged');

const RULES = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['Stripe key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/],
  ['OpenAI/Anthropic key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/],
  [
    'hardcoded secret',
    /\b[\w.-]*(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)[\w.-]*["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i,
  ],
];

// Obvious placeholders are allowed (see CLAUDE.md: fake values only).
const ALLOW = /FAKE|EXAMPLE|PLACEHOLDER|CHANGE_?ME|your[_-]|x{6,}|\*{4}|<[^>]+>/i;

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function listFiles() {
  const out = staged
    ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
    : git(['ls-files', '-z']);
  return out.split('\0').filter((f) => f !== '' && f !== 'pnpm-lock.yaml');
}

function readContent(file) {
  // Staged mode reads the index, not the working tree, so what is committed is what is scanned.
  if (staged) return execFileSync('git', ['show', `:${file}`], { maxBuffer: 64 * 1024 * 1024 });
  return existsSync(file) ? readFileSync(file) : null; // tracked but deleted locally
}

function scanFile(file, content) {
  if (content.includes(0)) return []; // binary
  const findings = [];
  content
    .toString('utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const [name, pattern] of RULES) {
        const match = pattern.exec(line);
        // Judge the value, not the key name: `fake_password = "real"` must still be caught.
        if (match && !ALLOW.test(match[1] ?? match[0])) findings.push(`${file}:${i + 1}  ${name}`);
      }
    });
  return findings;
}

function hasGitleaks() {
  return spawnSync('gitleaks', ['version'], { stdio: 'ignore' }).status === 0;
}

function runGitleaks() {
  const args = staged
    ? ['git', '--pre-commit', '--staged', '--redact', '--no-banner']
    : ['dir', '.', '--redact', '--no-banner'];
  return spawnSync('gitleaks', args, { stdio: 'inherit' }).status ?? 1;
}

function runBuiltIn() {
  const findings = listFiles().flatMap((file) => {
    const content = readContent(file);
    return content === null ? [] : scanFile(file, content);
  });
  if (findings.length === 0) {
    console.error(`secret scan: no secrets found (${staged ? 'staged files' : 'tracked files'})`);
    return 0;
  }
  console.error('secret scan: possible secrets found (values hidden):');
  for (const f of findings) console.error(`  ${f}`);
  console.error('Remove them, or use an obvious fake value like FAKE_API_KEY_EXAMPLE.');
  return 1;
}

process.exit(hasGitleaks() ? runGitleaks() : runBuiltIn());
