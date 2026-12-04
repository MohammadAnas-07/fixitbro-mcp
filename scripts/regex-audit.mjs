// ReDoS audit: times every regex literal in packages/*/src and apps/*/src against adversarial
// inputs built from its own literal fragments. Prints the slow ones. Usage: node scripts/regex-audit.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const N = Number(process.env.REGEX_AUDIT_LEN ?? 20000);
const LIMIT_MS = Number(process.env.REGEX_AUDIT_MS ?? 50);
const BS = String.fromCharCode(92);

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/[.]tsx?$/.test(name) && !/[.]test[.]tsx?$/.test(name)) out.push(p);
  }
  return out;
}

export function regexLiterals(roots) {
  const found = [];
  for (const root of roots)
    for (const file of files(root)) {
      const src = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (node) => {
        if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
          const text = node.getText();
          const end = text.lastIndexOf('/');
          const { line } = src.getLineAndCharacterOfPosition(node.getStart());
          found.push({
            where: `${file}:${String(line + 1)}`,
            source: text.slice(1, end),
            flags: text.slice(end + 1),
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(src);
    }
  return found;
}

/** Literal runs in the pattern source (escapes resolved for punctuation). */
function seeds(source) {
  const out = new Set();
  let cur = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === BS && i + 1 < source.length) {
      const next = source[i + 1];
      if (/[a-zA-Z0-9]/.test(next)) {
        if (next === 's') cur += ' ';
        else if (next === 'd') cur += '1';
        else if (next === 'w') cur += 'a';
        else if (next === 'n') cur += String.fromCharCode(10);
        else {
          if (cur.length > 0) out.add(cur);
          cur = '';
        }
      } else cur += next;
      i++;
    } else if ('[](){}|*+?^$.'.includes(ch)) {
      if (cur.length > 0) out.add(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.length > 0) out.add(cur);
  return [...out];
}

const FILLERS = [
  'a',
  'A',
  '0',
  ' ',
  String.fromCharCode(10),
  '/',
  '.',
  '-',
  ':',
  '=',
  '"',
  "'",
  'a.',
  'a ',
  'aA1',
  '<',
  ')',
  BS,
  '_',
];

function inputs(source) {
  const list = FILLERS.map((f) => f.repeat(Math.ceil(N / f.length)).slice(0, N));
  for (const s of seeds(source)) {
    list.push(s.repeat(Math.ceil(N / s.length)).slice(0, N));
    for (const f of ['a', '/', ' ', 'aA1', '.', '0', '=']) list.push(s + f.repeat(N));
  }
  return list;
}

export function audit(roots, n = N) {
  const slow = [];
  for (const r of regexLiterals(roots)) {
    let re;
    try {
      re = new RegExp(r.source, r.flags);
    } catch {
      continue;
    }
    for (const input of inputs(r.source)) {
      const text = input.slice(0, n);
      const time = () => {
        const t0 = performance.now();
        if (re.global) Array.from(text.matchAll(re));
        else re.test(text);
        return performance.now() - t0;
      };
      // Catastrophic backtracking is slow every time; a busy machine (GC, parallel test workers)
      // only sometimes. Re-time a slow hit and keep the fastest run.
      let ms = time();
      if (ms > LIMIT_MS) ms = Math.min(ms, time(), time());
      if (ms > LIMIT_MS) {
        slow.push({ ...r, ms: Math.round(ms), sample: JSON.stringify(text.slice(0, 40)) });
        break;
      }
    }
  }
  return slow;
}

if (process.argv[1]?.endsWith('regex-audit.mjs')) {
  const roots = [
    'packages/core/src',
    'packages/shared/src',
    'packages/mcp-server/src',
    'apps/dashboard/src',
  ];
  console.log(`regexes: ${String(regexLiterals(roots).length)}`);
  for (const s of audit(roots))
    console.log(`${String(s.ms)}ms ${s.where} /${s.source}/${s.flags} on ${s.sample}`);
}
