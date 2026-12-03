import type { Frame } from './stack.js';

export type ConsoleKind = 'console_error' | 'uncaught_exception' | 'unhandled_rejection';

export interface RawConsoleEvent {
  source: 'console';
  kind: ConsoleKind;
  message: string;
  frames: Frame[];
  stack: string | null;
}

export type NetworkCause =
  | 'not_found'
  | 'server_error'
  | 'auth'
  | 'client_error'
  | 'cors'
  | 'timeout'
  | 'blocked'
  | 'connection_refused'
  | 'failed';

export interface RawNetworkEvent {
  source: 'network';
  method: string;
  /** Query values already redacted. */
  url: string;
  status: number | null;
  resourceType: string;
  cause: NetworkCause;
  errorText: string | null;
}

export type ServerErrorKind = 'exception' | 'port_in_use' | 'module_not_found' | 'exit_code';

export interface RawServerError {
  source: 'server_log';
  kind: ServerErrorKind;
  message: string;
  frames: Frame[];
  stack: string;
}

export type RawEvent = RawConsoleEvent | RawNetworkEvent | RawServerError;
