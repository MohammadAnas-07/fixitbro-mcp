import { isLocalHostname } from '@fixitbro/shared';

/** An http(s) URL on a host other than localhost / 127.0.0.1 / ::1. */
export function isExternalHttpUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return /^https?:$/.test(u.protocol) && !isLocalHostname(u.hostname);
}

/**
 * The browser itself refused the request: FixItBro's BLOCK_EXTERNAL rule (launch mode) or the
 * user's ad blocker (attach mode). Neither is a bug in the app, so it is not reported as a failure.
 */
export function isBlockedByClient(errorText: string | null | undefined): boolean {
  return errorText?.includes('ERR_BLOCKED_BY_CLIENT') === true;
}
