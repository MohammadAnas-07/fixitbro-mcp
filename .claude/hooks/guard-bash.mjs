#!/usr/bin/env node
// PreToolUse guard for Bash and PowerShell commands. Denies:
// force pushes, tag pushes, pushes to main/master, git reset --hard, git clean,
// git branch -D, and recursive deletes outside the project.
// A normal `git push origin <feature-branch>` is allowed.
import { execFileSync } from 'node:child_process';
import { isAbsolute, relative, resolve } from 'node:path';

const PROTECTED = new Set(['main', 'master']);

function readStdin() {
  return new Promise((done) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => done(data));
  });
}

/** Splits a command line into segments (on ; && || | and newlines), each a list of words. */
function segments(command) {
  const out = [];
  let words = [];
  let word = '';
  let quote = null;
  let started = false;
  const endWord = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) out.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote !== null) {
      if (c === quote) quote = null;
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      started = true;
    } else if (c === ' ' || c === '\t') endWord();
    else if (c === ';' || c === '\n' || c === '|' || c === '&' || c === '(' || c === ')')
      endSegment();
    else {
      word += c;
      started = true;
    }
  }
  endSegment();
  return out;
}

function git(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function isTag(cwd, name) {
  return git(cwd, ['rev-parse', '--verify', '--quiet', `refs/tags/${name}`]) !== null;
}

function checkPush(args, cwd) {
  const refspecs = [];
  for (const a of args) {
    if (/^(--force|--force-with-lease|--force-if-includes)(=|$)/.test(a) || /^-[a-zA-Z]*f/.test(a))
      return 'force push';
    if (a === '--tags' || a === '--follow-tags' || a === '--mirror' || a === '--all')
      return `git push ${a}`;
    if (a === '--delete' || a === '-d') return 'deleting a remote ref';
    if (!a.startsWith('-')) refspecs.push(a);
  }
  const specs = refspecs.slice(1); // first positional is the remote
  if (specs.length === 0) {
    const branch = git(cwd, ['branch', '--show-current']);
    return branch !== null && PROTECTED.has(branch) ? `push from ${branch}` : null;
  }
  for (const spec of specs) {
    if (spec.startsWith('+')) return 'force push (+refspec)';
    if (spec.startsWith(':')) return 'deleting a remote ref';
    const [src, dst = src] = spec.split(':');
    const target = dst.replace(/^refs\/heads\//, '');
    if (dst.startsWith('refs/tags/') || src.startsWith('refs/tags/') || isTag(cwd, src))
      return `pushing tag ${src}`;
    if (PROTECTED.has(target)) return `push to ${target}`;
    if (src === 'HEAD' && dst === src) {
      const branch = git(cwd, ['branch', '--show-current']);
      if (branch !== null && PROTECTED.has(branch)) return `push from ${branch}`;
    }
  }
  return null;
}

function checkGit(words, cwd) {
  let i = 1;
  let dir = cwd;
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-C') {
      dir = resolve(dir, words[i + 1] ?? '.');
      i += 2;
    } else if (words[i] === '-c') i += 2;
    else i += 1;
  }
  const sub = words[i];
  const args = words.slice(i + 1);
  if (sub === 'push') return checkPush(args, dir);
  if (sub === 'reset' && args.includes('--hard')) return 'git reset --hard';
  if (sub === 'clean') return 'git clean';
  if (
    sub === 'branch' &&
    (args.some((a) => /^-[a-zA-Z]*D/.test(a)) ||
      (args.some((a) => a === '-d' || a === '--delete') &&
        args.some((a) => a === '-f' || a === '--force')))
  )
    return 'git branch -D';
  return null;
}

function outsideProject(target, cwd, root) {
  if (/[$`*~]|^%/.test(target)) return true; // variables, globs and ~ are not checked: refuse
  const full = resolve(cwd, target.replace(/^\/([a-zA-Z])\//, '$1:/'));
  const rel = relative(root, full);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel);
}

function checkRemove(words, cwd, root) {
  const name = words[0].toLowerCase();
  const flags = words.slice(1).filter((w) => w.startsWith('-'));
  const targets = words.slice(1).filter((w) => !w.startsWith('-'));
  const recursive =
    name === 'rm'
      ? flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || f === '--recursive')
      : flags.some((f) => /^-r(ecurse)?$/i.test(f));
  if (!recursive) return null;
  const bad = targets.filter((t) => outsideProject(t, cwd, root));
  return bad.length > 0 ? `recursive delete outside the project (${bad.join(', ')})` : null;
}

function check(command, cwd, root) {
  let dir = cwd;
  for (let words of segments(command)) {
    while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words = words.slice(1);
    if (words[0] === 'sudo' || words[0] === 'command') words = words.slice(1);
    if (words.length === 0) continue;
    const name = words[0].toLowerCase().replace(/\.exe$/, '');
    if ((name === 'cd' || name === 'set-location') && words[1] !== undefined) {
      dir = resolve(dir, words[1].replace(/^\/([a-zA-Z])\//, '$1:/'));
      continue;
    }
    const reason =
      name === 'git'
        ? checkGit(words, dir)
        : name === 'rm' || name === 'remove-item' || name === 'rmdir' || name === 'del'
          ? checkRemove(words, dir, root)
          : null;
    if (reason !== null) return reason;
  }
  return null;
}

const input = JSON.parse(await readStdin());
const command = input.tool_input?.command;
if (typeof command === 'string') {
  const root = resolve(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
  const reason = check(command, resolve(input.cwd ?? root), root);
  if (reason !== null) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `Blocked by project hook: ${reason}. Ask the user to run it themselves if it is really needed.`,
        },
      }),
    );
  }
}
