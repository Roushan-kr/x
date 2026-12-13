import { Play, RotateCcw, Square } from 'lucide-react';
import { getQueueCounts } from '../../modules/queue';
import { MSG_TYPES, usePopupStore } from '../store';

export function StatusBanner() {
  const { executionState, queue, selectedGroupIds, sendCommand, uiError, setUiError } = usePopupStore();
  const counts = getQueueCounts(queue);
  const handled = counts.completed + counts.skipped;
  const pct = counts.total > 0 ? Math.round((handled / counts.total) * 100) : 0;

  return (
    <div className="border-b border-slate-800 bg-slate-900/90 px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                executionState.isRunning
                  ? 'bg-emerald-400 animate-pulse'
                  : executionState.phase === 'error'
                    ? 'bg-rose-400'
                    : 'bg-slate-500'
              }`}
            />
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              {executionState.phase}
            </span>
          </div>
          {executionState.message && (
            <p className="truncate text-xs text-slate-400 mt-0.5" title={executionState.message}>
              {executionState.message}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {executionState.isRunning ? (
            <button
              type="button"
              onClick={() => void sendCommand(MSG_TYPES.STOP_EXECUTION)}
              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </button>
          ) : (
            <>
              {counts.pending > 0 && (
                <button
                  type="button"
                  onClick={() => void sendCommand(MSG_TYPES.RESUME_EXECUTION)}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Resume
                </button>
              )}
              <button
                type="button"
                disabled={selectedGroupIds.length === 0}
                onClick={() => void sendCommand(MSG_TYPES.START_EXECUTION)}
                className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                Start
              </button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full bg-sky-500 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Done: {counts.completed}</span>
          <span>Pending: {counts.pending}</span>
          <span>Failed: {counts.failed}</span>
          <span>Attention: {counts.needsAttention}</span>
        </div>
      </div>

      {uiError && (
        <div className="flex items-center justify-between rounded bg-rose-950/70 border border-rose-800 px-2 py-1 text-xs text-rose-200">
          <span className="truncate">{uiError}</span>
          <button
            type="button"
            onClick={() => setUiError(null)}
            className="ml-2 text-rose-300 hover:text-white"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
