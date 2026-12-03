// Broken fixture app for FixItBro tests. Plain Node http, no framework.
// Usage: node server.js <port> <corsPort>
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4401);
const corsPort = Number(process.argv[3] ?? 4402);
const here = new URL('.', import.meta.url);
const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
};

function loadUser() {
  // Planted bug: server-side thrown error, logged to stdout.
  throw new Error('Database connection failed');
}

const app = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const file = STATIC[path];
  if (file) {
    const body = readFileSync(new URL(file[0], here), 'utf8').replace(
      '__CORS_PORT__',
      String(corsPort),
    );
    res.writeHead(200, { 'content-type': file[1] });
    res.end(body);
    return;
  }
  if (path === '/api/data') {
    try {
      loadUser();
    } catch (error) {
      console.log(error instanceof Error ? error.stack : String(error));
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":"internal"}');
    }
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

// Second origin with no CORS headers: the page's call to it is blocked by the browser.
const other = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{"ok":true}');
});

app.listen(port, '127.0.0.1', () => {
  console.log(`broken-app listening on http://127.0.0.1:${String(port)}`);
});
other.listen(corsPort, '127.0.0.1');
