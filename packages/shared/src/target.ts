const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** localhost, 127.0.0.1 or [::1] (URL.hostname form). */
export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname);
}

function isLocalUrl(value: string, protocols: readonly string[]): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (!protocols.includes(url.protocol)) return false;
  if (url.username !== '' || url.password !== '') return false;
  return isLocalHostname(url.hostname);
}

/** True only for http(s) URLs on localhost, 127.0.0.1 or [::1], with no credentials. */
export function isLocalTargetUrl(value: string): boolean {
  return isLocalUrl(value, ['http:', 'https:']);
}

/** Same host rule for a Chrome DevTools endpoint, which may also be a ws(s) URL. */
export function isLocalCdpUrl(value: string): boolean {
  return isLocalUrl(value, ['http:', 'https:', 'ws:', 'wss:']);
}
