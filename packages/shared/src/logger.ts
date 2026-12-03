import type { LogLevel } from './config.js';
import { redact, redactValue } from './redact.js';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogFn = (message: string, data?: Record<string, unknown>) => void;
export type Logger = Record<LogLevel, LogFn>;

export interface LoggerOptions {
  level: LogLevel;
  /** Line sink. Defaults to stderr: stdout is reserved for the MCP stdio channel. */
  write?: (line: string) => void;
}

/** JSON-lines logger. Every message and data field is redacted before it is written. */
export function createLogger({ level, write = writeStderr }: LoggerOptions): Logger {
  const log =
    (lvl: LogLevel): LogFn =>
    (message, data) => {
      if (ORDER[lvl] < ORDER[level]) return;
      const entry = {
        time: new Date().toISOString(),
        level: lvl,
        msg: redact(message),
        ...(data === undefined ? {} : { data: redactValue(data) }),
      };
      write(`${JSON.stringify(entry)}\n`);
    };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

function writeStderr(line: string): void {
  process.stderr.write(line);
}
