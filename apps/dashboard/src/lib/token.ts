const TOKEN = /^#token=([\w-]{40,128})$/;

/** Reads the session token from `#token=...` (fragments never reach the server or logs). */
export function tokenFromHash(hash: string): string | null {
  return TOKEN.exec(hash)?.[1] ?? null;
}

/**
 * Takes the token once at boot and strips it from the address bar.
 * Kept in memory only: a reload needs a fresh link from get_dashboard_url.
 */
export function takeToken(): string | null {
  const token = tokenFromHash(window.location.hash);
  if (token !== null) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return token;
}
