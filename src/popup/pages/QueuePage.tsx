import { useMemo, useState } from 'react';
import { Check, ExternalLink, Play, SkipForward, Trash2 } from 'lucide-react';
import { sortQueueItems } from '../../modules/queue';
import type { QueueStatus } from '../../shared/types';
import { MSG_TYPES, usePopupStore } from '../store';

const STATUS_BADGE: Record<QueueStatus, string> = {
  PENDING: 'bg-slate-800 text-slate-300',
  PROCESSING: 'bg-sky-900/80 text-sky-200',
  COMPLETED: 'bg-emerald-900/70 text-emerald-200',
  FAILED: 'bg-rose-900/70 text-rose-200',
  NEEDS_ATTENTION: 'bg-amber-900/70 text-amber-200',
  SKIPPED: 'bg-slate-800 text-slate-400',
};

export function QueuePage() {
  const { queue, selectedGroupIds, groups, executionState, sendCommand } = usePopupStore();
  const [filter, setFilter] = useState<'ALL' | QueueStatus>('ALL');

  const items = useMemo(() => {
    const sorted = sortQueueItems(queue, selectedGroupIds);
    return filter === 'ALL' ? sorted : sorted.filter((i) => i.status === filter);
  }, [queue, selectedGroupIds, filter]);

  return (
    <div className="p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as 'ALL' | QueueStatus)}
          className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-200"
        >
          <option value="ALL">All statuses</option>
          <option value="PENDING">Pending</option>
          <option value="PROCESSING">Processing</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
          <option value="NEEDS_ATTENTION">Needs attention</option>
          <option value="SKIPPED">Skipped</option>
        </select>

        <button
          type="button"
          disabled={executionState.isRunning || Object.keys(queue).length === 0}
          onClick={() => void sendCommand(MSG_TYPES.CLEAR_QUEUE)}
          className="inline-flex items-center gap-1 rounded-md border border-slate-800 px-2 py-1 text-xs text-slate-400 hover:text-rose-300 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
          No queue items match this filter.
        </div>
      ) : (
        <ul className="space-y-1.5 max-h-[370px] overflow-y-auto pr-1">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-slate-800 bg-slate-900/70 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-slate-100">
                  {item.handle ? `@${item.handle}` : item.tweetId ?? 'Unresolved link'}
                </span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_BADGE[item.status]}`}>
                  {item.status}
                </span>
              </div>

              {item.sharedAt && (
                <p className="text-[11px] text-slate-400">
                  Shared {new Date(item.sharedAt).toLocaleString()}
                </p>
              )}

              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span className="truncate">
                  {groups[item.sourceGroupId]?.name ?? item.sourceGroupId}
                </span>
                <a
                  href={item.postUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-sky-400 hover:underline shrink-0"
                >
                  Open <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>

              {item.error && (
                <p className="text-[11px] text-amber-300">{item.error}</p>
              )}

              <div className="flex items-center gap-1.5 pt-0.5">
                {item.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={executionState.isRunning}
                    onClick={() =>
                      void sendCommand(MSG_TYPES.MANUAL_REPOST, { itemId: item.id })
                    }
                    className="inline-flex items-center gap-1 rounded bg-sky-700/80 px-2 py-1 text-[11px] text-white hover:bg-sky-600 disabled:opacity-40"
                  >
                    <Play className="h-3 w-3" />
                    Manual Repost
                  </button>
                )}
                {item.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={executionState.isRunning}
                    onClick={() =>
                      void sendCommand(MSG_TYPES.MARK_COMPLETED, { itemId: item.id })
                    }
                    className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Check className="h-3 w-3" />
                    Done
                  </button>
                )}
                {item.status !== 'SKIPPED' && item.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={executionState.isRunning}
                    onClick={() =>
                      void sendCommand(MSG_TYPES.SKIP_ITEM, { itemId: item.id })
                    }
                    className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <SkipForward className="h-3 w-3" />
                    Skip
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
