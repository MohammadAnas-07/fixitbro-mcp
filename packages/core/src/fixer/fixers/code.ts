import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FixRefusedError } from '../../errors.js';
import { eolOf, spliceEdit, type TextEdit } from '../edits.js';
import { readEditable } from '../safety.js';
import { configFiles, servedFile, sourceFiles } from './project.js';
import { editsFor, matchRule, readExisting, ruleOf, type Fixer } from './types.js';

const debuggerFixer: Fixer = {
  id: 'prod_risk.debugger',
  matches: matchRule('prod_risk', 'debugger'),
  plan: (issue, root) => {
    const file = readExisting(root, servedFile(root, issue.file ?? ''));
    const lines = [...file.text.matchAll(/^[ \t]*debugger;?[ \t]*(?:\r?\n|$)/gm)];
    if (lines.length === 0)
      throw new FixRefusedError('debugger is not on its own line; needs an AI patch.');
    return {
      edits: editsFor(
        file,
        lines.map((m) => spliceEdit(file.text, m.index, m.index + m[0].length, '')),
      ),
      summary: `Remove ${String(lines.length)} debugger statement(s) from ${file.path}.`,
      risk: 'low',
      needsReview: false,
    };
  },
};

const ENV_LINES = ['.env*', '!.env.example'];

const gitignoreFixer: Fixer = {
  id: 'project_secrets.gitignore_env',
  matches: matchRule('project_secrets', 'gitignore_env'),
  plan: (_issue, root) => {
    const file = readEditable(root, '.gitignore');
    const text = file.text ?? '';
    const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
    const add = ENV_LINES.filter((l) => !have.has(l));
    if (add.length === 0) throw new FixRefusedError('.gitignore already lists .env*.');
    const eol = text === '' ? '\n' : eolOf(text);
    const block = `# Local env files (secrets). Added by FixItBro.${eol}${add.join(eol)}${eol}`;
    const edit: TextEdit =
      text === ''
        ? { find: '', replace: block }
        : spliceEdit(text, text.length, text.length, `${text.endsWith('\n') ? '' : eol}${block}`);
    return {
      edits: editsFor(file, [edit]),
      summary: `Add ${add.join(' and ')} to .gitignore.`,
      risk: 'low',
      needsReview: false,
    };
  },
};

interface ConfigRule {
  files: string[];
  find: RegExp;
  replace: string;
}

const SOURCE_MAP_RULES: ConfigRule[] = [
  {
    files: ['vite.config.js', 'vite.config.ts', 'vite.config.mjs', 'vite.config.mts'],
    find: /\bsourcemap\s*:\s*true\b/g,
    replace: 'sourcemap: false',
  },
  {
    files: ['next.config.js', 'next.config.mjs', 'next.config.ts'],
    find: /\bproductionBrowserSourceMaps\s*:\s*true\b/g,
    replace: 'productionBrowserSourceMaps: false',
  },
  {
    files: ['webpack.config.js', 'webpack.config.cjs', 'webpack.config.mjs', 'webpack.config.ts'],
    find: /\bdevtool\s*:\s*(["'])(?:source-map|inline-source-map|eval-source-map)\1/g,
    replace: 'devtool: false',
  },
];

interface ConfigHit {
  path: string;
  start: number;
  end: number;
  replace: string;
}

/** The single build-config line that turns production source maps on, or null. */
export function sourceMapSetting(root: string): ConfigHit | null {
  const hits: ConfigHit[] = [];
  for (const rule of SOURCE_MAP_RULES) {
    for (const path of configFiles(root, rule.files)) {
      for (const m of readFileSync(join(root, path), 'utf8').matchAll(rule.find)) {
        hits.push({ path, start: m.index, end: m.index + m[0].length, replace: rule.replace });
      }
    }
  }
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

const sourceMapFixer: Fixer = {
  id: 'exposure.sourcemap',
  matches: matchRule('exposure', 'sourcemap'),
  needsRestart: true,
  plan: (_issue, root) => {
    const hit = sourceMapSetting(root);
    if (hit === null) {
      throw new FixRefusedError(
        'No single vite/next/webpack setting enables source maps (CRA: set GENERATE_SOURCEMAP=false in your build env by hand).',
      );
    }
    const file = readExisting(root, hit.path);
    return {
      edits: editsFor(file, [spliceEdit(file.text, hit.start, hit.end, hit.replace)]),
      summary: `Turn off production source maps in ${hit.path}.`,
      risk: 'low',
      needsReview: false,
    };
  },
};

/** Header rules FixItBro can set with a fixed, safe value. CSP and HSTS stay assisted. */
export const SIMPLE_HEADERS: Record<string, [string, string]> = {
  nosniff: ['X-Content-Type-Options', 'nosniff'],
  framing: ['X-Frame-Options', 'SAMEORIGIN'],
  referrer: ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  permissions: ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
};

interface ServerApp {
  path: string;
  kind: 'express' | 'fastify';
  name: string;
  indent: string;
  /** Offset just past the line that creates the app. */
  at: number;
}

const APP_LINE = {
  express: /^([ \t]*)(?:const|let|var)\s+(\w+)\s*=\s*express\(\s*\)\s*;?[ \t]*\r?\n/gm,
  fastify:
    /^([ \t]*)(?:const|let|var)\s+(\w+)\s*=\s*(?:fastify|Fastify)\([^)\n]*\)\s*;?[ \t]*\r?\n/gm,
} as const;

/** The single Express or Fastify app in the project's source files, or null. */
export function serverApp(root: string): ServerApp | null {
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) return null;
  const pkg = readFileSync(pkgPath, 'utf8');
  const kinds = (['express', 'fastify'] as const).filter((k) => pkg.includes(`"${k}"`));
  const apps: ServerApp[] = [];
  for (const path of sourceFiles(root)) {
    const text = readFileSync(join(root, path), 'utf8');
    for (const kind of kinds) {
      for (const m of text.matchAll(APP_LINE[kind])) {
        apps.push({
          path,
          kind,
          name: m[2] ?? 'app',
          indent: m[1] ?? '',
          at: m.index + m[0].length,
        });
      }
    }
  }
  return apps.length === 1 ? (apps[0] ?? null) : null;
}

function headerLine(app: ServerApp, header: string, value: string): string {
  const tag = '// Security header added by FixItBro.';
  return app.kind === 'express'
    ? `${app.indent}${app.name}.use((req, res, next) => { res.setHeader('${header}', '${value}'); next(); }); ${tag}`
    : `${app.indent}${app.name}.addHook('onSend', async (req, reply) => { reply.header('${header}', '${value}'); }); ${tag}`;
}

const headersFixer: Fixer = {
  id: 'headers.simple',
  matches: matchRule('headers', ...Object.keys(SIMPLE_HEADERS)),
  needsRestart: true,
  plan: (issue, root) => {
    const app = serverApp(root);
    const header = SIMPLE_HEADERS[ruleOf(issue) ?? ''];
    if (app === null || header === undefined) {
      throw new FixRefusedError(
        'No single Express/Fastify app found; add the header in your server by hand.',
      );
    }
    const file = readExisting(root, app.path);
    const eol = eolOf(file.text);
    if (file.text.includes(`'${header[0]}'`))
      throw new FixRefusedError(`${header[0]} is already set in ${app.path}.`);
    return {
      edits: editsFor(file, [
        spliceEdit(file.text, app.at, app.at, `${headerLine(app, header[0], header[1])}${eol}`),
      ]),
      summary: `Send ${header[0]}: ${header[1]} from the ${app.kind} app in ${app.path} (restart the dev server).`,
      risk: 'medium',
      needsReview: false,
    };
  },
};

export const CODE_FIXERS: Fixer[] = [debuggerFixer, gitignoreFixer, sourceMapFixer, headersFixer];
