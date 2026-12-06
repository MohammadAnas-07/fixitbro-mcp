import type { IssueDraft } from '../issues/build.js';
import { finding, shortUrl, type FindingInput, type ScanContext, type Scanner } from './context.js';
import type { PageSnapshot } from './snapshot.js';

const MAX_LINKS = 20;
const MAX_SITEMAP_LOCS = 5;

type SeoInput = Omit<FindingInput, 'type' | 'fixKind'> & { fixKind?: FindingInput['fixKind'] };

const seo = (f: SeoInput): IssueDraft =>
  finding('seo', {
    type: 'seo',
    fixKind: 'assisted',
    ...f,
    details: { rule: f.key, ...f.details },
  });

/** Title, description, canonical, viewport, lang, headings, social tags, indexing, robots, sitemap, JSON-LD, links. */
export const seoScanner: Scanner = {
  name: 'seo',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const snap = await ctx.page();
    return [
      ...pageStatus(snap),
      ...headChecks(snap),
      ...headingChecks(snap),
      ...socialChecks(snap),
      ...indexingChecks(snap),
      ...jsonLdChecks(snap),
      ...(await robotsAndSitemap(ctx)),
      ...(await brokenLinks(ctx, snap)),
      ...(await faviconCheck(ctx, snap)),
    ];
  },
};

const meta = (snap: PageSnapshot, key: string) =>
  snap.dom.metas.find((m) => m.key === key)?.content ?? null;

function pageStatus(snap: PageSnapshot): IssueDraft[] {
  const status = snap.document?.status ?? 200;
  if (status === 200) return [];
  return [
    seo({
      severity: 'high',
      key: 'page_status',
      title: `Main page returns HTTP ${String(status)}`,
      evidence: `GET ${snap.dom.url} -> ${String(status)}`,
      fixKind: 'manual',
      fixHint: 'Serve the page with status 200 (redirects and errors are not indexed).',
      prodRisk: 'Search engines drop pages that do not return 200.',
    }),
  ];
}

function headChecks(snap: PageSnapshot): IssueDraft[] {
  const out: IssueDraft[] = [];
  const title = snap.dom.title?.trim() ?? '';
  if (title === '') {
    out.push(
      seo({
        severity: 'high',
        key: 'title_missing',
        fixKind: 'autofix',
        title: 'Page has no <title>',
        evidence: '<title> missing or empty',
        fixHint: 'Add a unique <title> of 20-70 characters describing the page.',
        prodRisk: 'Search results and browser tabs show a bare URL, so fewer people click.',
      }),
    );
  } else if (title.length < 20 || title.length > 70) {
    out.push(
      seo({
        severity: 'low',
        key: 'title_length',
        title: `Title is ${String(title.length)} characters (aim for 20-70)`,
        evidence: `<title>${title}</title>`,
        fixHint: 'Rewrite the title to 20-70 characters.',
        prodRisk: 'Short titles waste ranking signal; long ones are cut off in results.',
      }),
    );
  }
  const desc = meta(snap, 'description');
  if (desc === null || desc === '') {
    out.push(
      seo({
        severity: 'medium',
        key: 'description_missing',
        fixKind: 'autofix',
        title: 'No meta description',
        evidence: '<meta name="description"> missing or empty',
        fixHint: 'Add <meta name="description" content="..."> with 50-165 characters.',
        prodRisk: 'Search engines invent a snippet from random page text.',
      }),
    );
  } else if (desc.length < 50 || desc.length > 165) {
    out.push(
      seo({
        severity: 'low',
        key: 'description_length',
        title: `Meta description is ${String(desc.length)} characters (aim for 50-165)`,
        evidence: desc,
        fixHint: 'Rewrite the description to 50-165 characters.',
        prodRisk: 'Snippets that are too short or cut off get fewer clicks.',
      }),
    );
  }
  if (!snap.dom.links.some((l) => l.rel.split(/\s+/).includes('canonical'))) {
    out.push(
      seo({
        severity: 'low',
        key: 'canonical_missing',
        fixKind: 'autofix',
        title: 'No canonical link',
        evidence: '<link rel="canonical"> missing',
        fixHint: 'Add <link rel="canonical" href="https://your-domain/path">.',
        prodRisk: 'Duplicate URLs (query strings, trailing slashes) split ranking between copies.',
      }),
    );
  }
  if (meta(snap, 'viewport') === null) {
    out.push(
      seo({
        severity: 'medium',
        key: 'viewport_missing',
        title: 'No viewport meta tag',
        evidence: '<meta name="viewport"> missing',
        fixKind: 'autofix',
        fixHint: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
        prodRisk: 'Mobile browsers render a zoomed-out desktop page; mobile ranking suffers.',
      }),
    );
  }
  if ((snap.dom.lang ?? '').trim() === '') {
    out.push(
      seo({
        severity: 'low',
        key: 'lang_missing',
        title: '<html> has no lang attribute',
        evidence: '<html lang> missing',
        fixKind: 'autofix',
        fixHint: 'Add lang to <html>, e.g. <html lang="en">.',
        prodRisk: 'Screen readers and search engines guess the language and can get it wrong.',
      }),
    );
  }
  return out;
}

function headingChecks(snap: PageSnapshot): IssueDraft[] {
  const out: IssueDraft[] = [];
  const h1 = snap.dom.headings.filter((h) => h.level === 1).length;
  if (h1 !== 1) {
    out.push(
      seo({
        severity: h1 === 0 ? 'medium' : 'low',
        key: 'h1_count',
        title: h1 === 0 ? 'Page has no <h1>' : `Page has ${String(h1)} <h1> elements`,
        evidence: `${String(h1)} h1 elements`,
        fixHint: 'Use exactly one <h1> that states the page topic.',
        prodRisk:
          'Search engines and screen readers rely on one main heading to understand the page.',
      }),
    );
  }
  let prev = 0;
  for (const h of snap.dom.headings) {
    if (prev > 0 && h.level > prev + 1) {
      out.push(
        seo({
          severity: 'low',
          key: 'heading_order',
          title: `Heading level skips from h${String(prev)} to h${String(h.level)}`,
          evidence: `h${String(prev)} -> h${String(h.level)} "${h.text}"`,
          fixHint: 'Do not skip heading levels; nest h2 under h1, h3 under h2.',
          prodRisk: 'A broken outline makes the page harder to navigate with assistive tech.',
        }),
      );
      break;
    }
    prev = h.level;
  }
  return out;
}

function socialChecks(snap: PageSnapshot): IssueDraft[] {
  const missingOg = ['og:title', 'og:description', 'og:image'].filter(
    (k) => meta(snap, k) === null,
  );
  const missingTw = ['twitter:card'].filter((k) => meta(snap, k) === null);
  const out: IssueDraft[] = [];
  if (missingOg.length > 0) {
    out.push(
      seo({
        severity: 'low',
        key: 'og_tags',
        fixKind: 'autofix',
        title: `Missing Open Graph tags: ${missingOg.join(', ')}`,
        evidence: missingOg.join(', '),
        fixHint: 'Add og:title, og:description and og:image meta tags.',
        prodRisk: 'Links shared on social apps show no title or preview image.',
        details: { missing: missingOg.join(',') },
      }),
    );
  }
  if (missingTw.length > 0) {
    out.push(
      seo({
        severity: 'low',
        key: 'twitter_tags',
        fixKind: 'autofix',
        title: 'Missing twitter:card meta tag',
        evidence: missingTw.join(', '),
        fixHint: 'Add <meta name="twitter:card" content="summary_large_image">.',
        prodRisk: 'Links shared on X/Twitter show a plain URL without a card.',
      }),
    );
  }
  return out;
}

function indexingChecks(snap: PageSnapshot): IssueDraft[] {
  const robots = `${meta(snap, 'robots') ?? ''} ${meta(snap, 'googlebot') ?? ''}`;
  const header = snap.document?.headers['x-robots-tag'] ?? '';
  const out: IssueDraft[] = [];
  if (/noindex/i.test(robots)) {
    out.push(
      seo({
        severity: 'high',
        key: 'noindex_meta',
        title: 'Page is marked noindex (meta robots)',
        evidence: `<meta name="robots" content="${robots.trim()}">`,
        fixHint: 'Remove noindex from the production build (keep it only on staging).',
        prodRisk: 'Search engines will drop this page from results.',
      }),
    );
  }
  if (/noindex/i.test(header)) {
    out.push(
      seo({
        severity: 'high',
        key: 'noindex_header',
        title: 'Page is marked noindex (X-Robots-Tag header)',
        evidence: `X-Robots-Tag: ${header}`,
        fixHint: 'Remove the X-Robots-Tag noindex header in production.',
        prodRisk: 'Search engines will drop this page from results.',
      }),
    );
  }
  return out;
}

function jsonLdChecks(snap: PageSnapshot): IssueDraft[] {
  return snap.dom.jsonLd.flatMap((text, i) => {
    try {
      JSON.parse(text);
      return [];
    } catch (error) {
      return [
        seo({
          severity: 'medium',
          key: `jsonld_invalid|${String(i)}`,
          title: `Structured data block ${String(i + 1)} is not valid JSON`,
          evidence: error instanceof Error ? error.message : 'parse error',
          fixHint: 'Fix the JSON-LD syntax (validate it with a JSON parser).',
          prodRisk: 'Search engines ignore broken structured data, so rich results disappear.',
        }),
      ];
    }
  });
}

async function robotsAndSitemap(ctx: ScanContext): Promise<IssueDraft[]> {
  const out: IssueDraft[] = [];
  const robots = await ctx.fetch.get('/robots.txt');
  const robotsOk = robots !== null && robots.status === 200 && !/<html/i.test(robots.body);
  if (!robotsOk) {
    out.push(
      seo({
        severity: 'info',
        key: 'robots_missing',
        title: 'No robots.txt',
        evidence: `GET /robots.txt -> ${robots === null ? 'no response' : String(robots.status)}`,
        fixHint: 'Add /robots.txt with a Sitemap: line.',
        prodRisk: 'Crawlers get no guidance and cannot find the sitemap.',
      }),
    );
  } else if (disallowsAll(robots.body)) {
    out.push(
      seo({
        severity: 'high',
        key: 'robots_disallow_all',
        title: 'robots.txt blocks all crawlers (Disallow: /)',
        evidence: 'User-agent: * / Disallow: /',
        fixHint: 'Remove "Disallow: /" for production.',
        prodRisk: 'The whole site disappears from search results.',
      }),
    );
  }
  const named = robotsOk ? /^[ \t]*sitemap:[ \t]*(\S+)/im.exec(robots.body)?.[1] : undefined;
  const sitemapPath =
    named !== undefined && URL.canParse(named) && new URL(named).origin === ctx.fetch.origin
      ? new URL(named).pathname
      : '/sitemap.xml';
  const sitemap = await ctx.fetch.get(sitemapPath);
  if (sitemap === null || sitemap.status !== 200 || /<html/i.test(sitemap.body)) {
    out.push(
      seo({
        severity: 'info',
        key: 'sitemap_missing',
        title: `No sitemap at ${sitemapPath}`,
        evidence: `GET ${sitemapPath} -> ${sitemap === null ? 'no response' : String(sitemap.status)}`,
        fixHint: 'Generate sitemap.xml at build time and reference it from robots.txt.',
        prodRisk: 'New and deep pages are discovered slowly or never.',
      }),
    );
    return out;
  }
  if (!/<(?:urlset|sitemapindex)[\s>]/.test(sitemap.body)) {
    out.push(
      seo({
        severity: 'medium',
        key: 'sitemap_invalid',
        title: `${sitemapPath} is not a valid sitemap`,
        evidence: `${sitemapPath} has no <urlset> or <sitemapindex>`,
        fixHint: 'Serve a sitemap with a <urlset> root and <url><loc> entries.',
        prodRisk: 'Search engines reject the sitemap and ignore its URLs.',
      }),
    );
    return out;
  }
  const locs = [...sitemap.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)]
    .map((m) => m[1] ?? '')
    .filter((u) => URL.canParse(u) && new URL(u).origin === ctx.fetch.origin)
    .slice(0, MAX_SITEMAP_LOCS);
  for (const loc of locs) {
    const res = await ctx.fetch.get(loc);
    if (res !== null && res.status < 400) continue;
    const path = shortUrl(loc, ctx.fetch.origin);
    out.push(
      seo({
        severity: 'medium',
        key: `sitemap_loc|${path}`,
        title: `Sitemap URL ${path} is not reachable`,
        evidence: `GET ${path} -> ${res === null ? 'no response' : String(res.status)}`,
        fixKind: 'manual',
        fixHint: 'Remove dead URLs from the sitemap or fix the pages.',
        prodRisk: 'Crawlers waste budget on dead URLs and trust the sitemap less.',
      }),
    );
  }
  return out;
}

async function brokenLinks(ctx: ScanContext, snap: PageSnapshot): Promise<IssueDraft[]> {
  const page = snap.dom.url.split('#')[0];
  const internal = [
    ...new Set(
      snap.dom.anchors
        .filter((h) => URL.canParse(h) && new URL(h).origin === ctx.fetch.origin)
        .map((h) => h.split('#')[0] ?? h)
        .filter((h) => h !== page),
    ),
  ].slice(0, MAX_LINKS);
  const results = await Promise.all(
    internal.map(async (u) => ({ u, res: await ctx.fetch.get(u) })),
  );
  return results
    .filter(({ res }) => res !== null && res.status >= 400)
    .map(({ u, res }) => {
      const path = shortUrl(u, ctx.fetch.origin);
      return seo({
        severity: 'medium',
        key: `broken_link|${path}`,
        title: `Internal link to ${path} returns ${String(res?.status)}`,
        evidence: `<a href="${path}"> -> ${String(res?.status)}`,
        fixKind: 'manual',
        fixHint: 'Fix the link target or remove the link.',
        prodRisk: 'Users and crawlers hit dead ends; broken links lower perceived quality.',
      });
    });
}

/** Shared with the assets scanner: same fingerprint, so a full scan reports it once. */
export async function faviconCheck(ctx: ScanContext, snap: PageSnapshot): Promise<IssueDraft[]> {
  const declared = snap.dom.links.find((l) => /(?:^|\s)icon(?:\s|$)/.test(l.rel));
  const href = declared?.href ?? `${ctx.fetch.origin}/favicon.ico`;
  if (URL.canParse(href) && new URL(href).origin !== ctx.fetch.origin) return [];
  const res = await ctx.fetch.get(href);
  if (res !== null && res.status === 200 && !/<html/i.test(res.body.slice(0, 200))) return [];
  const path = shortUrl(href, ctx.fetch.origin);
  return [
    seo({
      severity: 'low',
      key: 'favicon',
      title: 'Favicon missing or broken',
      evidence: `GET ${path} -> ${res === null ? 'no response' : String(res.status)}`,
      fixHint: 'Add a favicon file and <link rel="icon" href="/favicon.ico">.',
      prodRisk:
        'Tabs, bookmarks and search results show a blank icon; browsers log a 404 on every visit.',
    }),
  ];
}

/** A `Disallow: /` line after `User-agent: *`. Line by line: a regex spanning lines backtracks. */
function disallowsAll(robots: string): boolean {
  let anyAgent = false;
  for (const raw of robots.split('\n')) {
    const line = raw.trim().toLowerCase();
    if (/^user-agent:[ \t]*\*$/.test(line)) anyAgent = true;
    else if (anyAgent && /^disallow:[ \t]*\/$/.test(line)) return true;
  }
  return false;
}
