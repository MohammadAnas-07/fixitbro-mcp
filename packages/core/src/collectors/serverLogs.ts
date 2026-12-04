import { spawnSync, type ChildProcess } from 'node:child_process';
import spawn from 'cross-spawn';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { redact, type Logger } from '@fixitbro/shared';
import type { RawServerError, ServerErrorKind } from '../issues/raw.js';
import { parseStack } from '../issues/stack.js';

export interface LogLine {
  seq: number;
  /** ISO time the line was received; null for LOG_FILE lines. */
  at: string | null;
  stream: 'stdout' | 'stderr' | 'system' | 'file';
  /** Redacted. */
  text: string;
}

export type LogSource = 'dev_command' | 'log_file' | 'none';

export const RING_SIZE = 500;
const MAX_LINE = 2000;
const FILE_TAIL_BYTES = 256 * 1024;

/** Lines from the spawned DEV_COMMAND (ring buffer) or the tail of LOG_FILE. Redacted on the way in. */
export class ServerLogs {
  private ring: LogLine[] = [];
  private seq = 0;
  private child: ChildProcess | null = null;
  private readonly carry = { stdout: '', stderr: '' };
  private readonly killOnExit = (): void => {
    this.kill();
  };

  constructor(
    private readonly opts: { devCommand: string[] | null; logFile: string | null; cwd: string },
    private readonly logger: Logger,
  ) {}

  get source(): LogSource {
    if (this.opts.devCommand !== null) return 'dev_command';
    return this.opts.logFile === null ? 'none' : 'log_file';
  }

  /**
   * Spawns DEV_COMMAND (args array, no shell). It comes from config only.
   * cross-spawn resolves npm/pnpm/yarn/npx `.cmd` shims on Windows and escapes args safely.
   */
  start(): void {
    const cmd = this.opts.devCommand;
    if (cmd === null || this.child !== null) return;
    const [program, ...args] = cmd;
    if (program === undefined) return;
    const child = spawn(program, args, {
      cwd: this.opts.cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group on POSIX so the whole tree can be stopped.
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    this.child = child;
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      this.ingest('stdout', chunk);
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      this.ingest('stderr', chunk);
    });
    child.on('error', (error) => {
      this.push('system', `[fixitbro] dev command failed to start: ${error.message}`);
      this.logger.error('dev command failed to start', { error });
    });
    child.on('exit', (code, signal) => {
      this.flush();
      this.push(
        'system',
        `[fixitbro] dev command exited with code ${String(code)}${signal ? ` (${signal})` : ''}`,
      );
      this.child = null;
    });
    process.once('exit', this.killOnExit);
    this.logger.info('dev command started', { program, pid: child.pid });
  }

  /**
   * Stops the dev command and its whole process tree and waits for it to exit (POSIX: SIGTERM,
   * then SIGKILL after a grace period). Safe to call more than once.
   */
  async stop(graceMs = 3000): Promise<void> {
    process.removeListener('exit', this.killOnExit);
    const child = this.child;
    if (child?.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((r) =>
      child.once('exit', () => {
        r();
      }),
    );
    if (process.platform === 'win32') {
      this.kill(); // taskkill /T /F: the whole tree at once.
      await exited;
      return;
    }
    // POSIX: the group, not only its leader. A wrapper can exit on SIGTERM while a child ignores
    // it, so wait for the whole group (by the pid captured here) and then SIGKILL what is left.
    const group = child.pid;
    signalGroup(group, 'SIGTERM', this.logger);
    const deadline = Date.now() + graceMs;
    while (groupAlive(group) && Date.now() < deadline) await sleep(50);
    if (groupAlive(group)) signalGroup(group, 'SIGKILL', this.logger);
    await exited;
  }

  /** Last `n` lines. */
  tail(n: number): LogLine[] {
    return this.all().slice(-n);
  }

  /** Every buffered line (up to RING_SIZE). */
  all(): LogLine[] {
    return this.source === 'log_file' ? this.readFile(null) : [...this.ring];
  }

  /** Position to read new lines from later (see `since`). */
  cursor(): number {
    if (this.source !== 'log_file' || this.opts.logFile === null) return this.seq;
    return existsSync(this.opts.logFile) ? statSync(this.opts.logFile).size : 0;
  }

  /** Lines that arrived after `cursor`. */
  since(cursor: number): LogLine[] {
    if (this.source === 'log_file') return this.readFile(cursor);
    return this.ring.filter((l) => l.seq > cursor);
  }

  private kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    const pid = this.child?.pid;
    if (pid === undefined || this.child?.exitCode !== null) return;
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } else {
        process.kill(-pid, signal);
      }
    } catch (error) {
      this.logger.warn('could not stop dev command', { error });
    }
  }

  private ingest(stream: 'stdout' | 'stderr', chunk: string): void {
    const parts = (this.carry[stream] + chunk).split(/\r?\n/);
    this.carry[stream] = parts.pop() ?? '';
    for (const text of parts) this.push(stream, text);
  }

  private flush(): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.carry[stream] !== '') this.push(stream, this.carry[stream]);
      this.carry[stream] = '';
    }
  }

  private push(stream: LogLine['stream'], text: string): void {
    this.seq += 1;
    this.ring.push({
      seq: this.seq,
      at: new Date().toISOString(),
      stream,
      text: redact(text.slice(0, MAX_LINE)),
    });
    if (this.ring.length > RING_SIZE) this.ring.shift();
  }

  private readFile(from: number | null): LogLine[] {
    const file = this.opts.logFile;
    if (file === null || !existsSync(file)) return [];
    const size = statSync(file).size;
    const start =
      from === null || from > size
        ? Math.max(0, size - FILE_TAIL_BYTES)
        : Math.max(from, size - FILE_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    const fd = openSync(file, 'r');
    try {
      readSync(fd, buf, 0, buf.length, start);
    } finally {
      closeSync(fd);
    }
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (start > 0 && from === null) lines.shift(); // likely a partial line
    if (lines.at(-1) === '') lines.pop();
    return lines.slice(-RING_SIZE).map((text, i) => ({
      seq: i + 1,
      at: null,
      stream: 'file',
      text: redact(text.slice(0, MAX_LINE)),
    }));
  }
}

const DETECTORS: [ServerErrorKind, RegExp][] = [
  ['port_in_use', /EADDRINUSE/],
  ['module_not_found', /Cannot find module|ERR_MODULE_NOT_FOUND|Module not found/],
  ['exit_code', /exited with code [1-9]\d*/],
  ['exception', /\b[A-Z]?\w*Error\b:|^\s*Error\b|Uncaught\b|UnhandledPromiseRejection/],
];
const STACK_LINE = /^\s+at /;

/** Finds error lines (with their following stack frames) in server output. */
/** True while any process of the POSIX process group still exists. */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals, logger: Logger): void {
  try {
    process.kill(-pgid, signal);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH'))
      logger.warn('could not stop dev command', { error });
  }
}

export function detectServerErrors(lines: readonly LogLine[]): RawServerError[] {
  const found: RawServerError[] = [];
  let current: RawServerError | null = null;
  for (const { text } of lines) {
    if (current !== null && STACK_LINE.test(text)) {
      current.stack += `\n${text}`;
      continue;
    }
    current = null;
    const hit = DETECTORS.find(([, re]) => re.test(text));
    if (hit === undefined) continue;
    current = { source: 'server_log', kind: hit[0], message: text.trim(), frames: [], stack: text };
    found.push(current);
  }
  for (const e of found) e.frames = parseStack(e.stack);
  return found;
}
