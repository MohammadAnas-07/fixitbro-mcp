import { spawn } from 'node:child_process';

export type Opener = (url: string) => void;

/** Opens a URL in the default browser. No shell: the URL is passed as one argument. */
export const openInBrowser: Opener = (url) => {
  const [program, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  const child = spawn(program, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined); // No browser: the printed link still works.
  child.unref();
};

/** True in CI or on a Linux box without a display, where opening a browser makes no sense. */
export function isHeadless(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): boolean {
  if ((env.CI ?? '') !== '' && env.CI !== 'false' && env.CI !== '0') return true;
  return platform === 'linux' && (env.DISPLAY ?? '') === '' && (env.WAYLAND_DISPLAY ?? '') === '';
}
