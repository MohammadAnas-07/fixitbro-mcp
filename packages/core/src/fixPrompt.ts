import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IssueType, PromptKind } from '@fixitbro/shared';

/**
 * Prompt templates live as plain text in ./prompts/<kind>.txt (copied next to the built and the
 * bundled code). Each has the placeholders {{findings}}, {{stack}} and {{rules}}.
 */
export const PROMPT_PLACEHOLDERS = ['findings', 'stack', 'rules'] as const;
type Placeholder = (typeof PROMPT_PLACEHOLDERS)[number];

/** Issue types each prompt kind covers. system_design covers all of them. */
export const PROMPT_KIND_TYPES: Record<PromptKind, readonly IssueType[]> = {
  seo: ['seo'],
  ui_ux: ['asset'],
  security: ['secret', 'exposure', 'header', 'dev_prod', 'dependency'],
  performance: ['asset'],
  errors: ['console', 'network', 'server_log'],
  system_design: [
    'console',
    'network',
    'server_log',
    'secret',
    'exposure',
    'header',
    'seo',
    'asset',
    'dependency',
    'dev_prod',
  ],
};

/** The prompt kind for one issue (asset issues get the performance prompt). */
export function promptKindOf(type: IssueType): PromptKind {
  const order: PromptKind[] = ['seo', 'security', 'performance', 'errors'];
  return order.find((k) => PROMPT_KIND_TYPES[k].includes(type)) ?? 'system_design';
}

const templates = new Map<PromptKind, string>();

export function promptTemplate(kind: PromptKind): string {
  let text = templates.get(kind);
  if (text === undefined) {
    text = readFileSync(new URL(`./prompts/${kind}.txt`, import.meta.url), 'utf8').trim();
    templates.set(kind, text);
  }
  return text;
}

/**
 * Fills every placeholder in one pass, so placeholder-like text inside a value is never expanded.
 * Throws when the template has an unknown or missing placeholder.
 */
export function fillPrompt(kind: PromptKind, values: Record<Placeholder, string>): string {
  const template = promptTemplate(kind);
  for (const p of PROMPT_PLACEHOLDERS) {
    if (!template.includes(`{{${p}}}`)) throw new Error(`Template ${kind} has no {{${p}}}.`);
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
    if (!(PROMPT_PLACEHOLDERS as readonly string[]).includes(name)) {
      throw new Error(`Template ${kind} has unknown {{${name}}}.`);
    }
    return values[name as Placeholder];
  });
}

/** Main frameworks and tools worth naming in a prompt, in display order. */
const STACK_DEPS = [
  'next',
  'nuxt',
  '@remix-run/react',
  '@sveltejs/kit',
  'astro',
  'gatsby',
  '@angular/core',
  'react',
  'vue',
  'svelte',
  'solid-js',
  'preact',
  'express',
  'fastify',
  'koa',
  'hono',
  '@nestjs/core',
  'vite',
  'webpack',
  'tailwindcss',
  'typescript',
];
const MAX_STACK = 6;
const VERSION = /^[\w.^~<>=*| -]{1,24}$/;

/**
 * "next 15.1.0, react 19.0.0, typescript ^5.6.0" from PROJECT_ROOT/package.json: only names and
 * versions of known main dependencies, never scripts, URLs or other fields.
 */
export function detectStack(projectRoot: string): string {
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  } catch {
    return 'web';
  }
  const deps = { ...field(pkg, 'devDependencies'), ...field(pkg, 'dependencies') };
  const found = STACK_DEPS.filter((name) => typeof deps[name] === 'string')
    .slice(0, MAX_STACK)
    .map((name) => {
      const version = String(deps[name]).trim();
      return VERSION.test(version) ? `${name} ${version}` : name;
    });
  return found.length === 0 ? 'Node.js' : found.join(', ');
}

function field(pkg: unknown, key: string): Record<string, unknown> {
  if (typeof pkg !== 'object' || pkg === null) return {};
  const value = (pkg as Record<string, unknown>)[key];
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
