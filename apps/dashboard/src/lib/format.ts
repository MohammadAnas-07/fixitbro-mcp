import type { Issue } from '@fixitbro/shared/wire';

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (iso == null) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${String(m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${String(h)} h ago`;
  return `${String(Math.round(h / 24))} d ago`;
}

/**
 * Where an issue lives: file:line, else the request path or storage location the scanner
 * recorded (network, exposure, browser secrets). Null when there is nothing worth a line.
 */
export function where(issue: Pick<Issue, 'file' | 'line' | 'details'>): string | null {
  const { file, line, details } = issue;
  if (file !== null) return line === null ? file : `${file}:${String(line)}`;
  for (const key of ['path', 'location'] as const) {
    const v = details[key];
    if (typeof v === 'string' && v !== '') return v;
  }
  return null;
}

export const SEVERITY_LABEL = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
} as const;

export const STATUS_LABEL = {
  found: 'Found',
  fixing: 'Fixing',
  fixed: 'Fixed',
  verified: 'Fixed and verified',
  failed: 'Fix failed',
  ignored: 'Ignored',
} as const;

export const TYPE_LABEL = {
  console: 'Console',
  network: 'Network',
  server_log: 'Server log',
  secret: 'Secret',
  exposure: 'Exposure',
  header: 'Header',
  seo: 'SEO',
  asset: 'Asset',
  dependency: 'Dependency',
  dev_prod: 'Dev leftover',
} as const;
