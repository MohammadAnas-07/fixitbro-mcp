export const CORE_PACKAGE = '@fixitbro/core';

export { BrowserDriver } from './browser/driver.js';
export { resolveTarget } from './browser/reach.js';
export { ConsoleCollector } from './collectors/console.js';
export { NetworkCollector, redactQuery } from './collectors/network.js';
export {
  detectServerErrors,
  RING_SIZE,
  ServerLogs,
  type LogLine,
  type LogSource,
} from './collectors/serverLogs.js';
export { FixBusyError, FixItBroError, FixRefusedError, TargetUnreachableError } from './errors.js';
export { EventBus, type EventOf, type EventType } from './events/bus.js';
export { readProjectFile, resolveProjectFile, type FileWindow } from './files/fileReader.js';
export { suggestFix, type FixSuggestion } from './fixer/suggest.js';
export { buildIssue, dedupe, type IssueDraft } from './issues/build.js';
export type { NetworkCause, RawEvent } from './issues/raw.js';
export {
  firstMapped,
  mapFrame,
  parseStack,
  type Frame,
  type SourceLocation,
} from './issues/stack.js';
export {
  Session,
  type CheckResult,
  type CollectOptions,
  type FixReport,
  type SessionOptions,
  type ScanOptions,
  type ScanReport,
} from './session.js';
export { ensureIgnored } from './store/ignore.js';
export { JsonStore } from './store/jsonStore.js';
export {
  AUDIT_SKIPPED,
  LocalFetcher,
  parseAudit,
  PROBE_PATHS,
  runCommand,
  runScanners,
  SCANNERS,
  scannersFor,
  SEVERITY_RANK,
  type Advisory,
  type CommandRunner,
  type FetchFn,
  type FetchResult,
  type ScanContext,
  type ScanGroup,
  type ScannerRun,
  type ScannerName,
} from './scanners/index.js';
export {
  FixEngine,
  PLAN_TTL_MS,
  type AiEdit,
  type FixAllOptions,
  type FixAllReport,
  type Plan,
  type Skipped,
} from './fixer/engine.js';
export { FIXERS, fixerFor } from './fixer/fixers/index.js';
export { isLeakedSecret, isProtectedPath, MAX_FIX_FILES, ROTATE_FIRST } from './fixer/safety.js';
export { fixHistory } from './fixer/history.js';
export {
  detectStack,
  fillPrompt,
  PROMPT_KIND_TYPES,
  PROMPT_PLACEHOLDERS,
  promptKindOf,
  promptTemplate,
} from './fixPrompt.js';
