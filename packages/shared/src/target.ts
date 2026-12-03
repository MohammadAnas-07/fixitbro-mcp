const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True only for http(s) URLs on localhost, 127.0.0.1 or [::1], with no credentials. */
export function isLocalTargetUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '') return false;
  return LOCAL_HOSTNAMES.has(url.hostname);
}
