import { isBlockedByClient } from '../browser/external.js';
import type { IssueDraft } from '../issues/build.js';
import { finding, shortUrl, type FindingInput, type ScanContext, type Scanner } from './context.js';
import { faviconCheck } from './seo.js';
import type { PageImage, PageSnapshot } from './snapshot.js';

const HUGE_BYTES = 300 * 1024;
/** Natural pixels vs displayed pixels (both axes multiplied) above this is "far larger than shown". */
const OVERSIZE_RATIO = 4;
/** Below this a too-large image wastes too little to report (a @2x 13 KB icon is fine). */
const MIN_OVERSIZE_BYTES = 50 * 1024;
const MIN_MEANINGFUL_PX = 48;
const LEGACY_FORMAT = /\.(?:png|jpe?g|gif|bmp)(?:$|[?#])/i;
const CRITICAL_TYPES = new Set(['stylesheet', 'script', 'font']);

type AssetInput = Omit<FindingInput, 'type'>;
const asset = (f: AssetInput): IssueDraft => finding('assets', { type: 'asset', ...f });

/** Broken/oversized/unsized images, alt text, lazy-loading, formats, failed CSS/JS/fonts, favicon. */
export const assetsScanner: Scanner = {
  name: 'assets',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const snap = await ctx.page();
    const origin = ctx.fetch.origin;
    const sizes = new Map(
      snap.responses.filter((r) => r.resourceType === 'image').map((r) => [r.url, r] as const),
    );
    const out: IssueDraft[] = [];
    const seen = new Set<string>();
    for (const img of snap.dom.images) {
      if (img.src === '' || seen.has(img.src)) continue;
      seen.add(img.src);
      out.push(...imageChecks(img, sizes.get(img.src), snap, origin));
    }
    out.push(...failedResources(snap, origin));
    out.push(...(await faviconCheck(ctx, snap)));
    return out;
  },
};

function isSvg(src: string, res: PageSnapshot['responses'][number] | undefined): boolean {
  const type = res?.headers['content-type'] ?? '';
  return type.startsWith('image/svg') || /\.svg(?:[?#]|$)/i.test(src);
}

function imageChecks(
  img: PageImage,
  res: PageSnapshot['responses'][number] | undefined,
  snap: PageSnapshot,
  origin: string,
): IssueDraft[] {
  const path = shortUrl(img.src, origin);
  const route = path.split('?')[0] ?? path;
  const broken =
    (res !== undefined && res.status >= 400) || (img.complete && img.naturalWidth === 0);
  if (broken) {
    return [
      asset({
        severity: 'medium',
        key: `broken_image|${route}`,
        title: `Broken image: ${route}`,
        evidence: `${route} -> ${res === undefined ? 'did not decode (naturalWidth 0)' : `HTTP ${String(res.status)}`}`,
        file: route,
        fixKind: 'manual',
        fixHint: 'Fix the image path or add the missing file.',
        prodRisk: 'Users see a broken-image icon and the layout looks unfinished.',
        details: { status: res?.status ?? null },
      }),
    ];
  }
  const out: IssueDraft[] = [];
  const meaningful =
    !img.decorative &&
    img.displayWidth >= MIN_MEANINGFUL_PX &&
    img.displayHeight >= MIN_MEANINGFUL_PX;
  // alt="" is the author marking the image decorative (as axe and Lighthouse read it).
  if (meaningful && img.alt === null) {
    out.push(
      asset({
        severity: 'medium',
        key: `alt|${route}`,
        title: `Image without alt text: ${route}`,
        evidence: `<img src="${route}"> shown at ${String(img.displayWidth)}x${String(img.displayHeight)}`,
        file: route,
        fixKind: 'autofix',
        fixHint: 'Add alt text describing the image (alt="" only for purely decorative images).',
        prodRisk: 'Screen-reader users get no description, and image search cannot index it.',
      }),
    );
  }
  if (!img.widthAttr || !img.heightAttr) {
    out.push(
      asset({
        severity: 'low',
        key: `dimensions|${route}`,
        title: `Image without width/height: ${route}`,
        evidence: `<img src="${route}"> has no ${!img.widthAttr ? 'width' : ''}${!img.widthAttr && !img.heightAttr ? '/' : ''}${!img.heightAttr ? 'height' : ''} attribute`,
        file: route,
        fixKind: 'assisted',
        fixHint: `Add width="${String(img.naturalWidth)}" height="${String(img.naturalHeight)}" (or a CSS aspect-ratio).`,
        prodRisk: 'Content jumps when the image loads (layout shift), hurting Core Web Vitals.',
      }),
    );
  }
  const bytes = res?.size ?? null;
  const shown = Math.max(1, img.displayWidth) * Math.max(1, img.displayHeight);
  // An SVG scales without loss: its natural size says nothing about wasted bytes.
  const ratio = isSvg(img.src, res) ? 0 : (img.naturalWidth * img.naturalHeight) / shown;
  const wasteful = bytes === null || bytes > MIN_OVERSIZE_BYTES;
  if (
    (bytes !== null && bytes > HUGE_BYTES) ||
    (img.displayWidth > 0 && ratio > OVERSIZE_RATIO && wasteful)
  ) {
    out.push(
      asset({
        severity: 'medium',
        key: `oversized|${route}`,
        title: `Oversized image: ${route}`,
        evidence: `${route}: ${bytes === null ? '?' : `${String(Math.round(bytes / 1024))} KB`}, ${String(img.naturalWidth)}x${String(img.naturalHeight)} shown at ${String(img.displayWidth)}x${String(img.displayHeight)}`,
        file: route,
        fixKind: 'manual',
        fixHint: 'Resize to the displayed size, compress, and serve srcset sizes.',
        prodRisk: 'Large images slow the page on mobile data and cost users bandwidth.',
        details: { bytes, natural_width: img.naturalWidth, display_width: img.displayWidth },
      }),
    );
  }
  if (img.top > snap.dom.viewportHeight && img.loading !== 'lazy') {
    out.push(
      asset({
        severity: 'low',
        key: `lazy|${route}`,
        title: `Below-the-fold image is not lazy-loaded: ${route}`,
        evidence: `<img src="${route}"> starts at ${String(Math.round(img.top))}px (viewport ${String(snap.dom.viewportHeight)}px), loading="${img.loading ?? 'eager'}"`,
        file: route,
        fixKind: 'autofix',
        fixHint: 'Add loading="lazy" to images below the fold.',
        prodRisk: 'The browser downloads images the user may never scroll to, slowing first load.',
      }),
    );
  }
  if (LEGACY_FORMAT.test(img.src) && bytes !== null && bytes > 50 * 1024) {
    out.push(
      asset({
        severity: 'info',
        key: `format|${route}`,
        title: `Consider WebP/AVIF for ${route}`,
        evidence: `${route}: ${String(Math.round(bytes / 1024))} KB legacy format`,
        file: route,
        fixKind: 'manual',
        fixHint: 'Serve WebP or AVIF (e.g. with <picture>) for smaller files.',
        prodRisk: 'Legacy formats are often 25-50% larger than WebP/AVIF for the same quality.',
      }),
    );
  }
  return out;
}

function failedResources(snap: PageSnapshot, origin: string): IssueDraft[] {
  const failures = [
    ...snap.responses
      .filter((r) => CRITICAL_TYPES.has(r.resourceType) && r.status >= 400)
      .map((r) => ({ url: r.url, type: r.resourceType, why: `HTTP ${String(r.status)}` })),
    ...snap.failed
      .filter((f) => CRITICAL_TYPES.has(f.resourceType) && !isBlockedByClient(f.error))
      .map((f) => ({ url: f.url, type: f.resourceType, why: f.error })),
  ];
  return failures.map((f) => {
    const path = shortUrl(f.url, origin);
    const route = path.split('?')[0] ?? path;
    return asset({
      severity: f.type === 'font' ? 'low' : 'high',
      key: `failed_${f.type}|${route}`,
      title: `Failed to load ${f.type}: ${route}`,
      evidence: `${route} -> ${f.why}`,
      file: route,
      fixKind: 'manual',
      fixHint: 'Fix the path in the HTML/CSS or add the missing file to the build.',
      prodRisk:
        f.type === 'font'
          ? 'Text falls back to a system font and the design looks off.'
          : 'Styles or scripts are missing, so the page renders or behaves incorrectly.',
    });
  });
}
