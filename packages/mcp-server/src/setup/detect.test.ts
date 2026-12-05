import { describe, expect, it } from 'vitest';
import { detectProject } from './detect.js';

const noFiles = { lockfiles: [], viteConfig: null };

describe('detectProject', () => {
  it('vite: port from the script flag, else vite.config, else 5173', () => {
    const pkg = { scripts: { dev: 'vite --port 4000' } };
    expect(detectProject(pkg, noFiles)).toEqual({
      script: 'dev',
      devCommand: 'npm run dev',
      framework: 'vite',
      port: 4000,
    });
    const config = { lockfiles: ['pnpm-lock.yaml'], viteConfig: 'server: { port: 5555 }' };
    expect(detectProject({ scripts: { dev: 'vite' } }, config)).toMatchObject({
      devCommand: 'pnpm run dev',
      port: 5555,
    });
    expect(detectProject({ scripts: { dev: 'vite' } }, noFiles).port).toBe(5173);
  });

  it('next: defaults to 3000, honours -p', () => {
    expect(detectProject({ scripts: { dev: 'next dev' } }, noFiles)).toMatchObject({
      framework: 'next',
      port: 3000,
    });
    expect(detectProject({ scripts: { dev: 'next dev -p 3100' } }, noFiles).port).toBe(3100);
  });

  it('CRA: start script, port 3000, PORT= override', () => {
    const files = { lockfiles: ['yarn.lock'], viteConfig: null };
    expect(detectProject({ scripts: { start: 'react-scripts start' } }, files)).toEqual({
      script: 'start',
      devCommand: 'yarn run start',
      framework: 'cra',
      port: 3000,
    });
    const env = { scripts: { start: 'PORT=3005 react-scripts start' } };
    expect(detectProject(env, noFiles).port).toBe(3005);
  });

  it('plain node: finds the script but not the port', () => {
    expect(detectProject({ scripts: { serve: 'node server.js' } }, noFiles)).toEqual({
      script: 'serve',
      devCommand: 'npm run serve',
      framework: 'node',
      port: null,
    });
  });

  it('none found: no scripts or a broken package.json', () => {
    const none = { script: null, devCommand: null, framework: null, port: null };
    expect(detectProject({ name: 'x' }, noFiles)).toEqual(none);
    expect(detectProject(null, noFiles)).toEqual(none);
  });
});
