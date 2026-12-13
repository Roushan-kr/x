import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Download,
  FileText,
  History,
  LayoutDashboard,
  ListTodo,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import { exportLogsAsCsv, exportLogsAsJson, filterLogs } from '../modules/diagnostics';
import { createDefaultGroupConfig } from '../modules/groups/config';
import { clearExecutionHistory, queryExecutionSessions, queryHistoryEntries } from '../modules/history';
import { getQueueCounts, sortQueueItems } from '../modules/queue';
import { storage } from '../modules/storage';
import { BetaAuthCard } from '../popup/components/BetaAuthCard';
import type { ErrorCategory, LogLevel, QueueStatus } from '../shared/types';
import { type DashboardSection, MSG_TYPES, useDashboardStore } from './store';

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function DashboardApp() {
  const {
    initialized,
    section,
    setSection,
    init,
    groups,
    selectedGroupIds,
    groupConfigs,
    queue,
    history,
    sessions,
    logs,
    settings,
    executionState,
    pacingState,
    betaAuth,
    uiNotice,
    setNotice,
    toggleGroup,
    saveGroupConfig,
    resetGroupConfig,
    updateSettings,
    sendCommand,
  } = useDashboardStore();

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<'ALL' | QueueStatus>('ALL');
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'ALL' | QueueStatus>('ALL');
  const [historyGroup, setHistoryGroup] = useState('');
  const [logLevelFilter, setLogLevelFilter] = useState<LogLevel>('DEBUG');
  const [logCategoryFilter, setLogCategoryFilter] = useState<'' | ErrorCategory>('');

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void init().then((unsub) => {
      cleanup = unsub;
    });
    return () => cleanup?.();
  }, [init]);

  const counts = useMemo(() => getQueueCounts(queue), [queue]);
  const attentionCount = counts.needsAttention + counts.failed;

  const filteredQueue = useMemo(() => {
    const sorted = sortQueueItems(queue, selectedGroupIds);
    return queueFilter === 'ALL' ? sorted : sorted.filter((i) => i.status === queueFilter);
  }, [queue, selectedGroupIds, queueFilter]);

  const filteredSessions = useMemo(
    () => queryExecutionSessions(sessions, { search: historySearch, groupId: historyGroup || undefined }),
    [sessions, historySearch, historyGroup],
  );

  const filteredHistory = useMemo(
    () =>
      queryHistoryEntries(history, {
        search: historySearch,
        status: historyStatus,
        groupId: historyGroup || undefined,
      }),
    [history, historySearch, historyStatus, historyGroup],
  );

  const filteredLogs = useMemo(
    () =>
      filterLogs(logs, {
        level: logLevelFilter,
        errorCategory: logCategoryFilter || undefined,
      }).slice().reverse(),
    [logs, logLevelFilter, logCategoryFilter],
  );

  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Loading dashboard…
      </div>
    );
  }

  const navItems: Array<{ id: DashboardSection; label: string; icon: typeof LayoutDashboard; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'groups', label: 'Groups & Rules', icon: Users, badge: selectedGroupIds.length },
    { id: 'queue', label: 'Queue & Attention', icon: ListTodo, badge: counts.pending + attentionCount },
    { id: 'history', label: 'Execution History', icon: History, badge: sessions.length },
    { id: 'diagnostics', label: 'Diagnostics & Logs', icon: Activity, badge: logs.length },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-slate-800 bg-slate-900/70 p-4 flex flex-col justify-between">
        <div className="space-y-6">
          <div>
            <h1 className="text-base font-semibold text-white">Automatic Group RT</h1>
            <p className="text-xs text-slate-400 mt-0.5">Local Dashboard · MV3</p>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-sky-600/20 text-sky-300 border border-sky-700/50'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.badge != null && item.badge > 0 && (
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400 space-y-1">
          <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
            <ShieldCheck className="h-4 w-4" />
            Data Saver: {settings.dataSaverEnabled ? 'Enabled' : 'Disabled'}
          </div>
          <p>Active during runs only. Normal X browsing stays unchanged.</p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-6">
        <div className="max-w-5xl mx-auto space-y-6">
        {uiNotice && (
          <div
            className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-sm ${
              uiNotice.tone === 'error'
                ? 'border-rose-800 bg-rose-950/60 text-rose-200'
                : uiNotice.tone === 'success'
                  ? 'border-emerald-800 bg-emerald-950/60 text-emerald-200'
                  : 'border-sky-800 bg-sky-950/60 text-sky-200'
            }`}
          >
            <span>{uiNotice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-xs opacity-75 hover:opacity-100">
              Dismiss
            </button>
          </div>
        )}

        {/* OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-6">
            <BetaAuthCard
              betaAuth={betaAuth}
              onActivate={async (activationCode) => {
                await sendCommand(MSG_TYPES.BETA_ACTIVATE, { activationCode });
              }}
              onDeactivate={async () => {
                await sendCommand(MSG_TYPES.BETA_DEACTIVATE);
              }}
            />

            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      executionState.isRunning ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                    }`}
                  />
                  <h2 className="text-lg font-semibold capitalize">
                    Status: {executionState.phase}
                  </h2>
                </div>
                <p className="text-sm text-slate-400 mt-1">
                  {executionState.message ?? 'Ready to scan or process selected groups.'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {executionState.isRunning ? (
                  <button
                    type="button"
                    onClick={() => void sendCommand(MSG_TYPES.STOP_EXECUTION)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500"
                  >
                    <Square className="h-4 w-4" />
                    Stop Safely
                  </button>
                ) : (
                  <>
                    {counts.pending > 0 && (
                      <button
                        type="button"
                        onClick={() => void sendCommand(MSG_TYPES.RESUME_EXECUTION)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-500"
                      >
                        <RotateCcw className="h-4 w-4" />
                        Resume Queue
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedGroupIds.length === 0}
                      onClick={() => void sendCommand(MSG_TYPES.START_EXECUTION)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                    >
                      <Play className="h-4 w-4" />
                      Start Run
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: 'Pending', value: counts.pending, tone: 'text-sky-300' },
                { label: 'Completed', value: counts.completed, tone: 'text-emerald-300' },
                { label: 'Needs Attention', value: counts.needsAttention, tone: 'text-amber-300' },
                { label: 'Failed', value: counts.failed, tone: 'text-rose-300' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                  <p className="text-xs text-slate-400">{stat.label}</p>
                  <p className={`text-2xl font-semibold mt-1 ${stat.tone}`}>{stat.value}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-300 flex items-center justify-between">
              <span>
                Adaptive Pacing: <strong>{pacingState.currentDelayMs} ms</strong> ({pacingState.lastReason ?? 'baseline'})
              </span>
              <span className="text-xs text-slate-400">
                Selected groups: {selectedGroupIds.length}
              </span>
            </div>
          </div>
        )}

        {/* GROUPS & PER-GROUP CONFIG */}
        {section === 'groups' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">Groups & Per-Group Settings</h2>
                <p className="text-xs text-slate-400">Select groups to include and customize overrides if needed.</p>
              </div>
              <button
                type="button"
                disabled={executionState.isRunning}
                onClick={() => void sendCommand(MSG_TYPES.SCAN_GROUPS)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm hover:bg-slate-700 disabled:opacity-40"
              >
                <RefreshCw className="h-4 w-4" />
                Scan X Chat
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <ul className="space-y-2">
                {Object.values(groups).map((g) => {
                  const selected = selectedGroupIds.includes(g.id);
                  const hasOverride = Boolean(groupConfigs[g.id]);
                  return (
                    <li
                      key={g.id}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5"
                    >
                      <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={g.unavailable || executionState.isRunning}
                          onChange={() => void toggleGroup(g.id)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{g.name}</p>
                          <p className="text-xs text-slate-400">
                            {g.memberCount ? `${g.memberCount} members` : 'Group'}
                            {hasOverride ? ' · Custom rules' : ''}
                          </p>
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() => setEditingGroupId(g.id)}
                        className="rounded bg-slate-800 px-2.5 py-1 text-xs text-sky-300 hover:bg-slate-700"
                      >
                        Configure
                      </button>
                    </li>
                  );
                })}
              </ul>

              {editingGroupId && groups[editingGroupId] && (
                <GroupConfigEditor
                  groupName={groups[editingGroupId].name}
                  config={groupConfigs[editingGroupId] ?? createDefaultGroupConfig(editingGroupId)}
                  onSave={(cfg) => void saveGroupConfig(cfg)}
                  onReset={() => void resetGroupConfig(editingGroupId)}
                  onClose={() => setEditingGroupId(null)}
                />
              )}
            </div>
          </div>
        )}

        {/* QUEUE & ATTENTION */}
        {section === 'queue' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-semibold">Queue & Needs Attention</h2>
                <select
                  value={queueFilter}
                  onChange={(e) => setQueueFilter(e.target.value as 'ALL' | QueueStatus)}
                  className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs"
                >
                  <option value="ALL">All ({counts.total})</option>
                  <option value="PENDING">Pending ({counts.pending})</option>
                  <option value="NEEDS_ATTENTION">Needs Attention ({counts.needsAttention})</option>
                  <option value="FAILED">Failed ({counts.failed})</option>
                  <option value="COMPLETED">Completed ({counts.completed})</option>
                  <option value="SKIPPED">Skipped ({counts.skipped})</option>
                </select>
              </div>
              <button
                type="button"
                disabled={executionState.isRunning || counts.total === 0}
                onClick={() => void sendCommand(MSG_TYPES.CLEAR_QUEUE)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:text-rose-300 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Queue
              </button>
            </div>

            <ul className="space-y-2">
              {filteredQueue.map((item) => (
                <li
                  key={item.id}
                  className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">
                        {item.handle ? `@${item.handle}` : item.tweetId ?? item.postUrl}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px]">{item.status}</span>
                      {item.classification && (
                        <span className="rounded bg-sky-950 px-2 py-0.5 text-[11px] text-sky-300">
                          {item.classification.category}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      Group: {groups[item.sourceGroupId]?.name ?? item.sourceGroupId}
                      {item.retry?.attemptCount ? ` · Attempts: ${item.retry.attemptCount}` : ''}
                    </p>
                    {item.error && <p className="text-xs text-amber-300">{item.error}</p>}
                  </div>

                  <div className="flex items-center gap-2">
                    {item.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={executionState.isRunning}
                        onClick={() => void sendCommand(MSG_TYPES.MANUAL_REPOST, { itemId: item.id })}
                        className="rounded bg-sky-700 px-2.5 py-1 text-xs text-white hover:bg-sky-600 disabled:opacity-40"
                      >
                        Manual Repost
                      </button>
                    )}
                    {(item.status === 'FAILED' || item.status === 'NEEDS_ATTENTION') && (
                      <button
                        type="button"
                        disabled={executionState.isRunning}
                        onClick={() => void sendCommand(MSG_TYPES.RETRY_ITEM, { itemId: item.id })}
                        className="rounded bg-amber-700 px-2.5 py-1 text-xs text-white hover:bg-amber-600 disabled:opacity-40"
                      >
                        Retry
                      </button>
                    )}
                    {item.status !== 'SKIPPED' && item.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={executionState.isRunning}
                        onClick={() => void sendCommand(MSG_TYPES.SKIP_ITEM, { itemId: item.id })}
                        className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                      >
                        Skip
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* EXECUTION HISTORY */}
        {section === 'history' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Searchable Execution History</h2>
              <button
                type="button"
                onClick={() =>
                  void clearExecutionHistory(storage, { clearProcessedRegistry: false }).then(() =>
                    setNotice({
                      tone: 'info',
                      text: 'Execution history cleared. Processed-post memory was preserved.',
                    }),
                  )
                }
                className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-rose-300"
              >
                Clear History (Keep Processed Memory)
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by post URL, tweet ID, or error…"
                className="flex-1 min-w-[200px] rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs"
              />
              <select
                value={historyStatus}
                onChange={(e) => setHistoryStatus(e.target.value as 'ALL' | QueueStatus)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All item statuses</option>
                <option value="COMPLETED">Completed</option>
                <option value="FAILED">Failed</option>
                <option value="NEEDS_ATTENTION">Needs Attention</option>
                <option value="SKIPPED">Skipped</option>
              </select>
              <select
                value={historyGroup}
                onChange={(e) => setHistoryGroup(e.target.value)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs"
              >
                <option value="">All groups</option>
                {Object.values(groups).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Sessions ({filteredSessions.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredSessions.slice(0, 10).map((s) => (
                  <div key={s.sessionId} className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs space-y-1">
                    <div className="flex justify-between font-medium">
                      <span>{new Date(s.startedAt).toLocaleString()}</span>
                      <span className="uppercase text-sky-300">{s.status}</span>
                    </div>
                    <p className="text-slate-400">
                      Done: {s.completedCount} · Failed: {s.failedCount} · Skipped: {s.skippedCount} · Attention: {s.needsAttentionCount}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Item Events ({filteredHistory.length})
              </h3>
              <ul className="space-y-1.5">
                {filteredHistory.slice(0, 50).map((h) => (
                  <li
                    key={h.id}
                    className="rounded-md border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-slate-200">{h.postUrl}</span>
                      {h.message && <p className="text-amber-300 truncate">{h.message}</p>}
                    </div>
                    <div className="text-right shrink-0 text-slate-400">
                      <span className="font-medium text-slate-200">{h.status}</span>
                      <p>{new Date(h.timestamp).toLocaleTimeString()}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* DIAGNOSTICS & LOGS */}
        {section === 'diagnostics' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Diagnostics & Exportable Logs</h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadText(
                      `agr-logs-${Date.now()}.json`,
                      exportLogsAsJson(filteredLogs),
                      'application/json',
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-xs hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export JSON
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadText(
                      `agr-logs-${Date.now()}.csv`,
                      exportLogsAsCsv(filteredLogs),
                      'text/csv',
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-xs hover:bg-slate-700"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Export CSV
                </button>
              </div>
            </div>

            <div className="flex gap-2">
              <select
                value={logLevelFilter}
                onChange={(e) => setLogLevelFilter(e.target.value as LogLevel)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs"
              >
                <option value="DEBUG">DEBUG+</option>
                <option value="INFO">INFO+</option>
                <option value="WARN">WARN+</option>
                <option value="ERROR">ERROR only</option>
              </select>
              <select
                value={logCategoryFilter}
                onChange={(e) => setLogCategoryFilter(e.target.value as '' | ErrorCategory)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs"
              >
                <option value="">All error categories</option>
                <option value="RATE_LIMIT">RATE_LIMIT</option>
                <option value="TRANSIENT_NETWORK">TRANSIENT_NETWORK</option>
                <option value="DOM_UNCERTAIN">DOM_UNCERTAIN</option>
                <option value="AUTH_REQUIRED">AUTH_REQUIRED</option>
                <option value="PERMANENT_UNAVAILABLE">PERMANENT_UNAVAILABLE</option>
              </select>
            </div>

            <ul className="space-y-1.5 font-mono text-xs">
              {filteredLogs.slice(0, 100).map((log) => (
                <li key={log.id} className="rounded border border-slate-800 bg-slate-900/60 p-2">
                  <div className="flex items-center justify-between text-slate-400">
                    <span>
                      [{log.level}] {log.operation}
                      {log.errorCategory ? ` (${log.errorCategory})` : ''}
                    </span>
                    <span>{new Date(log.timestamp).toLocaleTimeString()}</span>
                  </div>
                  <p className="text-slate-200 mt-0.5">{log.message}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* ADVANCED SETTINGS */}
        {section === 'settings' && (
          <div className="space-y-6">
            <h2 className="text-lg font-semibold">Advanced Settings</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <h3 className="text-sm font-semibold">Retry & Recovery</h3>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Max retry attempts (0–10)</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={settings.maxRetryAttempts}
                    onChange={(e) => void updateSettings({ maxRetryAttempts: Number(e.target.value) })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Initial retry delay (ms)</span>
                  <input
                    type="number"
                    min={1000}
                    max={60000}
                    value={settings.initialRetryDelayMs}
                    onChange={(e) => void updateSettings({ initialRetryDelayMs: Number(e.target.value) })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Max retry delay (ms)</span>
                  <input
                    type="number"
                    min={1000}
                    max={600000}
                    value={settings.maxRetryDelayMs}
                    onChange={(e) => void updateSettings({ maxRetryDelayMs: Number(e.target.value) })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  />
                </label>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <h3 className="text-sm font-semibold">Pacing, Retention & Logging</h3>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.adaptivePacingEnabled}
                    onChange={(e) => void updateSettings({ adaptivePacingEnabled: e.target.checked })}
                  />
                  <span>Enable adaptive rate-limit pacing</span>
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Baseline interval (ms)</span>
                  <input
                    type="number"
                    min={500}
                    max={30000}
                    value={settings.baselineIntervalMs}
                    onChange={(e) => void updateSettings({ baselineIntervalMs: Number(e.target.value) })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Diagnostic log level</span>
                  <select
                    value={settings.logLevel}
                    onChange={(e) => void updateSettings({ logLevel: e.target.value as LogLevel })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="DEBUG">DEBUG</option>
                    <option value="INFO">INFO</option>
                    <option value="WARN">WARN</option>
                    <option value="ERROR">ERROR</option>
                  </select>
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">History retention (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={settings.historyRetentionDays}
                    onChange={(e) => void updateSettings({ historyRetentionDays: Number(e.target.value) })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                  />
                </label>
              </div>
            </div>
          </div>
        )}
        </div>
      </main>
    </div>
  );
}

function GroupConfigEditor({
  groupName,
  config,
  onSave,
  onReset,
  onClose,
}: {
  groupName: string;
  config: ReturnType<typeof createDefaultGroupConfig>;
  onSave: (cfg: ReturnType<typeof createDefaultGroupConfig>) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(config);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 space-y-3 h-fit">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Settings for {groupName}</h3>
        <button type="button" onClick={onClose} className="text-xs text-slate-400 hover:text-white">
          Close
        </button>
      </div>

      <label className="flex items-center gap-2 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
        />
        <span>Group enabled for runs</span>
      </label>

      <label className="block space-y-1 text-xs">
        <span className="text-slate-400">Max posts per run (blank = unlimited)</span>
        <input
          type="number"
          min={1}
          max={1000}
          value={draft.maxPostsPerRun ?? ''}
          onChange={(e) =>
            setDraft({ ...draft, maxPostsPerRun: e.target.value ? Number(e.target.value) : null })
          }
          className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
        />
      </label>

      <label className="block space-y-1 text-xs">
        <span className="text-slate-400">Custom completion template (blank = use global)</span>
        <input
          type="text"
          value={draft.completionTemplate ?? ''}
          onChange={(e) =>
            setDraft({ ...draft, completionTemplate: e.target.value || null })
          }
          className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5"
        />
      </label>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onReset}
          className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
        >
          Reset to Defaults
        </button>
        <button
          type="button"
          onClick={() => onSave(draft)}
          className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
        >
          Save Override
        </button>
      </div>
    </div>
  );
}
