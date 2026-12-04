import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Planted bug: the dev API the app calls is down (500).
const brokenApi = {
  name: 'broken-api',
  configureServer(server) {
    server.middlewares.use('/api/profile', (_req, res) => {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end('{"error":"profile service unavailable"}');
    });
  },
};

export default defineConfig({
  plugins: [react(), brokenApi],
  cacheDir: '.vite-cache',
  server: { strictPort: true, host: '127.0.0.1' },
});
