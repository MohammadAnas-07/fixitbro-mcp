import { basename, extname } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { FixRefusedError } from '../../errors.js';
import { spliceEdit, type TextEdit } from '../edits.js';
import { htmlEntry } from './project.js';
import { editsFor, matchRule, readExisting, type Fixer, type PlanDraft } from './types.js';

/** Placeholders pass the scanner's own length rules (title 20-70, description 50-165). */
const TITLE_PLACEHOLDER = 'TODO: page title for search results (FixItBro)';
const DESCRIPTION_PLACEHOLDER =
  'TODO: describe this page in one or two sentences for search results. Placeholder added by FixItBro.';

interface Tag {
  start: number;
  end: number;
  text: string;
}

function tags(text: string, re: RegExp): Tag[] {
  return [...text.matchAll(re)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    text: m[0],
  }));
}

function single(found: Tag[], what: string): Tag {
  if (found.length !== 1 || found[0] === undefined) {
    throw new FixRefusedError(
      `Expected one ${what}, found ${String(found.length)}; needs an AI patch.`,
    );
  }
  return found[0];
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag);
  return m === null ? null : (m[2] ?? '');
}

const escapeAttr = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Adds (or replaces the empty value of) an attribute, keeping the tag's `>` or `/>`. */
function setAttr(tag: string, name: string, value: string): string {
  const existing = new RegExp(`(\\s${name}\\s*=\\s*)(["'])(.*?)\\2`, 'i');
  if (existing.test(tag)) return tag.replace(existing, `$1"${escapeAttr(value)}"`);
  // Split off the closing `>` / `/>` and the whitespace before it without a regex (`\s*...$`
  // backtracks quadratically on long whitespace runs).
  const close = tag.endsWith('/>') ? '/>' : tag.endsWith('>') ? '>' : null;
  if (close === null) throw new FixRefusedError('Malformed tag; needs an AI patch.');
  const body = tag.slice(0, -close.length);
  const trimmed = body.trimEnd();
  const ws = body.slice(trimmed.length);
  const space = ws !== '' ? ws : close === '/>' ? ' ' : '';
  return `${trimmed} ${name}="${escapeAttr(value)}"${space}${close}`;
}

/**
 * The rest of a start tag: quoted attribute values may contain '>' (and '<'). Each alternative
 * starts with a different character, so matching stays linear.
 */
const ATTRS = String.raw`(?:[^<>"']|"[^"]*"|'[^']*')*`;
const tagRe = (start: string, flags = 'gi'): RegExp =>
  new RegExp(String.raw`<${start}${ATTRS}>`, flags);

/** Head insertion after <meta charset> (or right after <head>), matching the indentation. */
function insertInHead(text: string, lines: readonly string[]): TextEdit {
  const head = single(tags(text, tagRe(String.raw`head\b`)), '<head>');
  const close = text.search(/<\/head>/i);
  if (close < head.end) throw new FixRefusedError('No </head>; needs an AI patch.');
  const charset = tagRe(String.raw`meta\s+charset`, 'i').exec(text.slice(head.end, close));
  const anchorEnd = charset === null ? head.end : head.end + charset.index + charset[0].length;
  const lineStart = text.lastIndexOf('\n', anchorEnd - 1) + 1;
  const baseIndent = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
  const nl = text.indexOf('\n', anchorEnd);
  const restOfLine = text.slice(anchorEnd, nl === -1 ? text.length : nl).trim();
  if (nl === -1 || restOfLine !== '') {
    // Single-line head: insert inline.
    return spliceEdit(text, anchorEnd, anchorEnd, lines.join(''));
  }
  const indent = charset === null ? `${baseIndent}  ` : baseIndent;
  const at = nl + 1;
  return spliceEdit(text, at, at, lines.map((l) => `${indent}${l}\n`).join(''));
}

function entryPlan(root: string, make: (text: string) => TextEdit[]): PlanDraft['edits'] {
  const file = readExisting(root, htmlEntry(root));
  return editsFor(file, make(file.text));
}

function headFixer(
  key: string,
  lines: (text: string) => string[],
  summary: string,
  needsReview: boolean,
): Fixer {
  return {
    id: `seo.${key}`,
    matches: matchRule('seo', key),
    plan: (_issue, root) => ({
      edits: entryPlan(root, (text) => [insertInHead(text, lines(text))]),
      summary,
      risk: 'low',
      needsReview,
    }),
  };
}

const ogTags = (missing: string): string[] =>
  missing
    .split(',')
    .filter((k) => ['og:title', 'og:description', 'og:image'].includes(k))
    .map((k) => {
      const content =
        k === 'og:title'
          ? TITLE_PLACEHOLDER
          : k === 'og:description'
            ? DESCRIPTION_PLACEHOLDER
            : '/TODO-og-image.png';
      return `<meta property="${k}" content="${content}" />`;
    });

const refuseIfPresent = (text: string, re: RegExp, what: string): void => {
  if (re.test(text)) throw new FixRefusedError(`${what} already exists; needs an AI patch.`);
};

const titleFixer: Fixer = {
  id: 'seo.title_missing',
  matches: matchRule('seo', 'title_missing'),
  plan: (_issue, root) => ({
    edits: entryPlan(root, (text) => {
      const empty = tags(text, new RegExp(String.raw`<title\b${ATTRS}>\s*</title>`, 'gi'));
      if (empty[0] !== undefined) {
        const t = single(empty, 'empty <title>');
        return [spliceEdit(text, t.start, t.end, `<title>${TITLE_PLACEHOLDER}</title>`)];
      }
      refuseIfPresent(text, /<title\b/i, '<title>');
      return [insertInHead(text, [`<title>${TITLE_PLACEHOLDER}</title>`])];
    }),
    summary: 'Add a placeholder <title> (TODO: write the real one).',
    risk: 'low',
    needsReview: true,
  }),
};

const langFixer: Fixer = {
  id: 'seo.lang_missing',
  matches: matchRule('seo', 'lang_missing'),
  plan: (_issue, root) => ({
    edits: entryPlan(root, (text) => {
      const html = single(tags(text, tagRe(String.raw`html\b`)), '<html> tag');
      return [spliceEdit(text, html.start, html.end, setAttr(html.text, 'lang', 'en'))];
    }),
    summary: 'Add lang="en" to <html> (change it if the page is not in English).',
    risk: 'low',
    needsReview: true,
  }),
};

/** <img> tags whose src points at the route the scanner reported. */
function imageTag(text: string, issue: Issue): Tag {
  const route = (issue.file ?? '').replace(/^\/+/, '');
  if (route === '') throw new FixRefusedError('Issue has no image path.');
  const norm = (src: string): string => src.split(/[?#]/)[0]?.replace(/^\.?\/+/, '') ?? '';
  return single(
    tags(text, tagRe(String.raw`img\b`)).filter((t) => norm(attr(t.text, 'src') ?? '') === route),
    `<img> for /${route} in the HTML entry`,
  );
}

const lazyFixer: Fixer = {
  id: 'assets.lazy',
  matches: matchRule('assets', 'lazy'),
  plan: (issue, root) => ({
    edits: entryPlan(root, (text) => {
      const img = imageTag(text, issue);
      return [spliceEdit(text, img.start, img.end, setAttr(img.text, 'loading', 'lazy'))];
    }),
    summary: `Add loading="lazy" to the below-the-fold image ${issue.file ?? ''}.`,
    risk: 'low',
    needsReview: false,
  }),
};

/** Words from the file name: "/img/team-photo_2.png" -> "Team photo 2". */
function altFromFilename(src: string): string {
  const words = basename(src, extname(src))
    .replace(/[-_.]+/g, ' ')
    .trim();
  return words === '' ? 'Image' : words.charAt(0).toUpperCase() + words.slice(1);
}

const altFixer: Fixer = {
  id: 'assets.alt',
  matches: matchRule('assets', 'alt'),
  plan: (issue, root) => {
    const flags = { decorative: false };
    const edits = entryPlan(root, (text) => {
      const img = imageTag(text, issue);
      flags.decorative =
        /^(?:presentation|none)$/i.test(attr(img.text, 'role') ?? '') ||
        attr(img.text, 'aria-hidden') === 'true';
      const alt = flags.decorative ? '' : altFromFilename(issue.file ?? '');
      return [spliceEdit(text, img.start, img.end, setAttr(img.text, 'alt', alt))];
    });
    const { decorative } = flags;
    return {
      edits,
      summary: decorative
        ? `Add alt="" to the decorative image ${issue.file ?? ''}.`
        : `Add alt text from the file name to ${issue.file ?? ''} (review: describe the image).`,
      risk: 'low',
      needsReview: !decorative,
    };
  },
};

export const HTML_FIXERS: Fixer[] = [
  titleFixer,
  headFixer(
    'description_missing',
    (text) => {
      refuseIfPresent(text, /<meta\s+name=["']description["']/i, 'A description meta tag');
      return [`<meta name="description" content="${DESCRIPTION_PLACEHOLDER}" />`];
    },
    'Add a placeholder meta description (TODO: write the real one).',
    true,
  ),
  headFixer(
    'canonical_missing',
    () => [
      '<!-- TODO(FixItBro): set the canonical URL of this page on your real domain -->',
      '<link rel="canonical" href="https://example.com/" />',
    ],
    'Add a placeholder canonical link (TODO: set your real URL).',
    true,
  ),
  headFixer(
    'viewport_missing',
    () => ['<meta name="viewport" content="width=device-width, initial-scale=1" />'],
    'Add the standard responsive viewport meta tag.',
    false,
  ),
  {
    id: 'seo.og_tags',
    matches: matchRule('seo', 'og_tags'),
    plan: (issue, root) => {
      const missing = issue.details['missing'];
      const lines = ogTags(typeof missing === 'string' ? missing : '');
      if (lines.length === 0) throw new FixRefusedError('No missing Open Graph tags recorded.');
      return {
        edits: entryPlan(root, (text) => [insertInHead(text, lines)]),
        summary: 'Add placeholder Open Graph tags (TODO: real title, description, image).',
        risk: 'low',
        needsReview: true,
      };
    },
  },
  headFixer(
    'twitter_tags',
    () => ['<meta name="twitter:card" content="summary_large_image" />'],
    'Add the twitter:card meta tag.',
    false,
  ),
  langFixer,
  lazyFixer,
  altFixer,
];
