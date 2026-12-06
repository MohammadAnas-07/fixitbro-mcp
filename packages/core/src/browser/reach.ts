import { connect } from 'node:net';
import { isLocalTargetUrl } from '@fixitbro/shared';
import { FixItBroError } from '../errors.js';

const PROBE_TIMEOUT_MS = 1500;
/** Dev servers may bind only one loopback family (Vite picks ::1 for "localhost" on Windows). */
const LOOPBACK = ['127.0.0.1', '[::1]'];

export interface Resolved {
  /** The target URL on the address that answered, or null when none did. */
  url: string | null;
  /** Hosts tried, in order. */
  tried: string[];
  /** Offline explanation naming the tried addresses (empty when reachable). */
  message: string;
}

/** True when something accepts TCP connections on host:port. */
function accepts(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: host.replace(/^\[|\]$/g, ''), port, timeout: PROBE_TIMEOUT_MS });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

/**
 * Finds the loopback address the dev server answers on: 127.0.0.1, [::1], then the host as
 * given. Localhost-only: any other host is refused before a connection is made.
 */
export async function resolveTarget(
  targetUrl: string,
  probe: (host: string, port: number) => Promise<boolean> = accepts,
): Promise<Resolved> {
  if (!isLocalTargetUrl(targetUrl)) throw new FixItBroError('Scans run against localhost only.');
  const url = new URL(targetUrl);
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  const tried = [...new Set([...LOOPBACK, url.hostname])];
  for (const host of tried) {
    if (await probe(host, port)) {
      const found = new URL(targetUrl);
      found.hostname = host;
      return { url: found.href, tried, message: '' };
    }
  }
  return {
    url: null,
    tried,
    message: `Target is not reachable at ${tried.map((h) => `${h}:${String(port)}`).join(', ')}. Is the dev server running? If it listens on another address, start it on 127.0.0.1 (for Vite: \`--host 127.0.0.1\`).`,
  };
}
