#!/usr/bin/env node
// Secret scan for this repo.
//   node scripts/scan-secrets.mjs           scan all tracked files (CI)
//   node scripts/scan-secrets.mjs --staged  scan staged content only (pre-commit)
//   node scripts/scan-secrets.mjs --history every line ever added in any commit (CI)
// Uses gitleaks when it is on PATH, otherwise the built-in rules below.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const staged = process.argv.includes('--staged');
const history = process.argv.includes('--history');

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
      findings.push(...scanLine(`${file}:${i + 1}`, line));
    });
  return findings;
}

/** Every added line of every commit on every ref, as [`<commit>:<file>:<line>`, text]. */
function historyLines() {
  const out = git([
    'log',
    '--all',
    '-p',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--format=commit %H',
  ]);
  const lines = [];
  let commit = '';
  let file = '';
  let lineNo = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7, 19);
    else if (line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('@@')) lineNo = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    else if (line.startsWith('+') && file !== 'pnpm-lock.yaml') {
      lines.push([`${commit}:${file}:${String(lineNo)}`, line.slice(1)]);
      lineNo += 1;
    }
  }
  return lines;
}

/** Judges the value, not the key name: `fake_password = "real"` must still be caught. */
function scanLine(where, line) {
  const found = [];
  for (const [name, pattern] of RULES) {
    const match = pattern.exec(line);
    if (match && !ALLOW.test(match[1] ?? match[0])) found.push(`${where}  ${name}`);
  }
  return found;
}

function hasGitleaks() {
  return spawnSync('gitleaks', ['version'], { stdio: 'ignore' }).status === 0;
}

function runGitleaks() {
  const args = staged
    ? ['git', '--pre-commit', '--staged', '--redact', '--no-banner']
    : history
      ? ['git', '.', '--log-opts=--all', '--redact', '--no-banner']
      : ['dir', '.', '--redact', '--no-banner'];
  return spawnSync('gitleaks', args, { stdio: 'inherit' }).status ?? 1;
}

function runBuiltIn() {
  const findings = history
    ? historyLines().flatMap(([where, line]) => scanLine(where, line))
    : listFiles().flatMap((file) => {
        const content = readContent(file);
        return content === null ? [] : scanFile(file, content);
      });
  const scope = staged ? 'staged files' : history ? 'all commits on all refs' : 'tracked files';
  if (findings.length === 0) {
    console.error(`secret scan: no secrets found (${scope})`);
    return 0;
  }
  console.error('secret scan: possible secrets found (values hidden):');
  for (const f of findings) console.error(`  ${f}`);
  console.error('Remove them, or use an obvious fake value like FAKE_API_KEY_EXAMPLE.');
  return 1;
}

process.exit(hasGitleaks() ? runGitleaks() : runBuiltIn());
