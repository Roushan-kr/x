import { ExternalLink, RotateCcw, SkipForward } from 'lucide-react';
import { sortQueueItems } from '../../modules/queue';
import { MSG_TYPES, usePopupStore } from '../store';

export function AttentionPage() {
  const { queue, selectedGroupIds, groups, executionState, sendCommand } = usePopupStore();

  const attentionItems = sortQueueItems(queue, selectedGroupIds).filter(
    (i) => i.status === 'NEEDS_ATTENTION' || i.status === 'FAILED',
  );

  return (
    <div className="p-3 space-y-2.5">
      <p className="text-xs text-slate-400">
        Items that could not be verified or failed during execution. Inspect and retry or skip.
      </p>

      {attentionItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
          No items need attention.
        </div>
      ) : (
        <ul className="space-y-2 max-h-[370px] overflow-y-auto pr-1">
          {attentionItems.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-amber-900/60 bg-amber-950/20 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-slate-100">
                  {item.handle ? `@${item.handle}` : item.tweetId ?? item.postUrl}
                </span>
                <span className="rounded bg-amber-900/70 px-1.5 py-0.5 text-[10px] text-amber-200">
                  {item.status}
                </span>
              </div>

              <p className="text-[11px] text-amber-200/90">
                {item.error ?? 'Requires manual review.'}
              </p>

              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>{groups[item.sourceGroupId]?.name ?? item.sourceGroupId}</span>
                <span>Retries: {item.retryCount}</span>
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <a
                  href={item.postUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  Inspect
                </a>
                <button
                  type="button"
                  disabled={executionState.isRunning}
                  onClick={() => void sendCommand(MSG_TYPES.RETRY_ITEM, { itemId: item.id })}
                  className="inline-flex items-center gap-1 rounded bg-sky-700/80 px-2 py-1 text-[11px] text-white hover:bg-sky-600 disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
                <button
                  type="button"
                  disabled={executionState.isRunning}
                  onClick={() => void sendCommand(MSG_TYPES.SKIP_ITEM, { itemId: item.id })}
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                >
                  <SkipForward className="h-3 w-3" />
                  Skip
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
