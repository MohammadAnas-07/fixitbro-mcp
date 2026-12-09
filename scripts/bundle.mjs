// Bundles the publishable `fixitbro` package: dist/fixitbro.js (CLI + MCP server + core + shared)
// and dist/ui/ (the built dashboard). Playwright stays a runtime dependency (it ships browsers/binaries).
// Run after `pnpm build`.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const ui = 'apps/dashboard/dist';
if (!existsSync(`${ui}/index.html`)) throw new Error('Run `pnpm build` first: no dashboard build.');

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['packages/mcp-server/src/cli.ts'],
  outfile: 'dist/fixitbro.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  conditions: ['source'],
  external: ['playwright', 'playwright-core'],
  // Bundled CommonJS deps (cross-spawn) call require() for Node built-ins.
  banner: {
    js: "import { createRequire as __fixitbroRequire } from 'node:module';\nconst require = __fixitbroRequire(import.meta.url);",
  },
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
});
cpSync(ui, 'dist/ui', { recursive: true });
// Prompt templates are read at runtime next to the code: the bundle and core's tsc output.
const prompts = 'packages/core/src/prompts';
cpSync(prompts, 'dist/prompts', { recursive: true });
cpSync(prompts, 'packages/core/dist/prompts', { recursive: true });
console.log('bundled dist/fixitbro.js, dist/ui/ and dist/prompts/');
