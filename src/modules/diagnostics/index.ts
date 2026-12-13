import { STORAGE_KEYS } from '../../shared/constants';
import type { DiagnosticLogEntry, ErrorCategory, LogLevel } from '../../shared/types';
import { storage, type StorageAdapter } from '../storage';

const LOG_PRIORITY: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

const SENSITIVE_KEYS = new Set(['cookie', 'cookies', 'token', 'auth', 'authorization', 'password', 'passcode', 'dmtext']);

function sanitizeMetadata(
  raw?: Record<string, unknown>,
): Record<string, string | number | boolean | null> | undefined {
  if (!raw) return undefined;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) continue;
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export interface LogFilter {
  level?: LogLevel;
  sessionId?: string;
  errorCategory?: ErrorCategory;
  fromTs?: number;
  toTs?: number;
}

export function filterLogs(logs: DiagnosticLogEntry[], filter: LogFilter = {}): DiagnosticLogEntry[] {
  return logs.filter((entry) => {
    if (filter.level && LOG_PRIORITY[entry.level] < LOG_PRIORITY[filter.level]) return false;
    if (filter.sessionId && entry.sessionId !== filter.sessionId) return false;
    if (filter.errorCategory && entry.errorCategory !== filter.errorCategory) return false;
    if (filter.fromTs != null && entry.timestamp < filter.fromTs) return false;
    if (filter.toTs != null && entry.timestamp > filter.toTs) return false;
    return true;
  });
}

export function exportLogsAsJson(logs: DiagnosticLogEntry[]): string {
  return JSON.stringify({ exportedAt: new Date().toISOString(), count: logs.length, logs }, null, 2);
}

function csvEscape(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportLogsAsCsv(logs: DiagnosticLogEntry[]): string {
  const header = [
    'id',
    'timestamp',
    'isoTime',
    'level',
    'sessionId',
    'queueItemId',
    'groupId',
    'operation',
    'errorCategory',
    'message',
  ].join(',');

  const rows = logs.map((l) =>
    [
      csvEscape(l.id),
      csvEscape(l.timestamp),
      csvEscape(new Date(l.timestamp).toISOString()),
      csvEscape(l.level),
      csvEscape(l.sessionId),
      csvEscape(l.queueItemId),
      csvEscape(l.groupId),
      csvEscape(l.operation),
      csvEscape(l.errorCategory),
      csvEscape(l.message),
    ].join(','),
  );

  return [header, ...rows].join('\n');
}

export class DiagnosticsLogger {
  constructor(private readonly store: StorageAdapter = storage) {}

  async log(
    params: {
      level: LogLevel;
      operation: string;
      message: string;
      sessionId?: string | null;
      queueItemId?: string | null;
      groupId?: string | null;
      errorCategory?: ErrorCategory | null;
      metadata?: Record<string, unknown>;
    },
    options: { minLevel?: LogLevel; maxEntries?: number } = {},
  ): Promise<void> {
    const minLevel = options.minLevel ?? 'INFO';
    if (LOG_PRIORITY[params.level] < LOG_PRIORITY[minLevel]) {
      return;
    }

    const maxEntries = Math.max(50, options.maxEntries ?? 500);
    const entry: DiagnosticLogEntry = {
      id: `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      level: params.level,
      sessionId: params.sessionId ?? null,
      queueItemId: params.queueItemId ?? null,
      groupId: params.groupId ?? null,
      operation: params.operation,
      errorCategory: params.errorCategory ?? null,
      message: params.message.slice(0, 500),
      metadata: sanitizeMetadata(params.metadata),
    };

    await this.store.update<DiagnosticLogEntry[]>(
      STORAGE_KEYS.LOGS,
      (curr) => [...curr, entry].slice(-maxEntries),
      [],
    );
  }

  async getLogs(filter?: LogFilter): Promise<DiagnosticLogEntry[]> {
    const all = await this.store.get<DiagnosticLogEntry[]>(STORAGE_KEYS.LOGS, []);
    return filter ? filterLogs(all, filter) : all;
  }

  async clearLogs(): Promise<void> {
    await this.store.set(STORAGE_KEYS.LOGS, []);
  }
}

export const diagnosticsLogger = new DiagnosticsLogger();
