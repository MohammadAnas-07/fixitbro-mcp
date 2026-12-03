// Clean fixture app: false-positive guard. A full scan must report no High/Critical issues.
// It holds benign look-alikes: a publishable key, an anon JWT, an SRI hash, a hashed bundle
// name, a password input and the word "token" in text. Usage: node server.js <port>
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4411);
const origin = `http://127.0.0.1:${String(port)}`;
const hex = (label, n) =>
  createHash('sha256').update(`clean-fixture-${label}`).digest('hex').slice(0, n);
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

const PUBLISHABLE_KEY = ['pk', 'test', hex('pk', 24)].join('_');
const ANON_JWT = [
  b64({ alg: 'HS256' }),
  b64({ role: 'anon', iss: 'supabase' }),
  hex('sig', 32),
].join('.');
const BUNDLE_NAME = `/assets/index-${hex('bundle', 8)}.js`;
const BUNDLE = `window.APP_CONFIG = { stripeKey: "${PUBLISHABLE_KEY}", supabaseAnonKey: "${ANON_JWT}" };
document.getElementById("status").textContent = "ready";
`;
const SRI = `sha384-${createHash('sha384').update(BUNDLE).digest('base64')}`;
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#2a6"/></svg>`;
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><rect width="120" height="40" fill="#246"/></svg>`;

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Clean App: a tidy sample page for scanner tests</title>
    <meta name="description" content="A small, well-formed sample page that FixItBro uses to make sure its scanners stay quiet on healthy apps." />
    <link rel="canonical" href="${origin}/" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <meta property="og:title" content="Clean App" />
    <meta property="og:description" content="A well-formed sample page." />
    <meta property="og:image" content="${origin}/logo.svg" />
    <meta property="og:url" content="${origin}/" />
    <meta name="twitter:card" content="summary" />
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Clean App","url":"${origin}/"}</script>
  </head>
  <body>
    <h1>Clean App</h1>
    <h2>Sign in</h2>
    <p>Your session token is stored in a secure, HttpOnly cookie, never in page scripts.</p>
    <img src="/logo.svg" alt="Clean App logo" width="120" height="40" />
    <form><label>Password <input type="password" name="password" autocomplete="current-password" /></label></form>
    <p id="status">loading</p>
    <a href="/about">About</a>
    <script src="${BUNDLE_NAME}" integrity="${SRI}" crossorigin="anonymous"></script>
  </body>
</html>
`;

const ABOUT = HTML.replace('<h1>Clean App</h1>', '<h1>About Clean App</h1>');
const ROBOTS = `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/about</loc></url></urlset>
`;

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000',
};

const ROUTES = {
  '/': ['text/html; charset=utf-8', HTML],
  '/about': ['text/html; charset=utf-8', ABOUT],
  [BUNDLE_NAME]: ['text/javascript', BUNDLE],
  '/favicon.svg': ['image/svg+xml', ICON],
  '/favicon.ico': ['image/svg+xml', ICON],
  '/logo.svg': ['image/svg+xml', LOGO],
  '/robots.txt': ['text/plain', ROBOTS],
  '/sitemap.xml': ['application/xml', SITEMAP],
};

createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const route = ROUTES[path];
  const headers = { ...SECURITY_HEADERS, 'content-type': route?.[0] ?? 'text/plain' };
  if (path === '/') {
    headers['set-cookie'] = `sid=${hex('sid', 24)}; Path=/; HttpOnly; Secure; SameSite=Lax`;
  }
  res.writeHead(route ? 200 : 404, headers);
  res.end(route ? route[1] : 'not found');
}).listen(port, '127.0.0.1', () => {
  console.log(`clean-app listening on ${origin}`);
});
