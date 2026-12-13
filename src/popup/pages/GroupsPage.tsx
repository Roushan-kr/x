import { useMemo, useState } from 'react';
import { RefreshCw, Search, Send } from 'lucide-react';
import { getGroupCompletion } from '../../modules/queue';
import { MSG_TYPES, usePopupStore } from '../store';

export function GroupsPage() {
  const {
    groups,
    selectedGroupIds,
    queue,
    settings,
    executionState,
    toggleGroup,
    selectAllGroups,
    sendCommand,
  } = usePopupStore();
  const [search, setSearch] = useState('');

  const groupList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(groups)
      .filter((g) => !q || g.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [groups, search]);

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter groups…"
            className="w-full rounded-md border border-slate-800 bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          disabled={executionState.isRunning}
          onClick={() => void sendCommand(MSG_TYPES.SCAN_GROUPS)}
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${executionState.phase === 'scanning' ? 'animate-spin' : ''}`} />
          Scan
        </button>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{selectedGroupIds.length} selected</span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void selectAllGroups(true)}
            className="hover:text-sky-400"
          >
            Select all
          </button>
          <button
            type="button"
            onClick={() => void selectAllGroups(false)}
            className="hover:text-sky-400"
          >
            Select none
          </button>
        </div>
      </div>

      {groupList.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center space-y-2">
          <p className="text-xs text-slate-400">
            No groups loaded yet. Open X Chat and click Scan.
          </p>
          <button
            type="button"
            onClick={() => void sendCommand(MSG_TYPES.OPEN_X_CHAT)}
            className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-sky-400 hover:bg-slate-700"
          >
            Open X Chat
          </button>
        </div>
      ) : (
        <ul className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
          {groupList.map((group) => {
            const selected = selectedGroupIds.includes(group.id);
            const completion = getGroupCompletion(queue, group.id);
            const canSendDone =
              settings.sendCompletionMessage &&
              completion.total > 0 &&
              (!settings.onlySendWhenComplete || completion.allHandled);

            return (
              <li
                key={group.id}
                className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 ${
                  selected
                    ? 'border-sky-700/70 bg-sky-950/30'
                    : 'border-slate-800 bg-slate-900/60'
                }`}
              >
                <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={group.unavailable || executionState.isRunning}
                    onChange={() => void toggleGroup(group.id)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-slate-100">
                        {group.name}
                      </span>
                      {group.unread && (
                        <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shrink-0" title="Unread" />
                      )}
                      {group.unavailable && (
                        <span className="rounded bg-amber-900/60 px-1 text-[10px] text-amber-300">
                          unavailable
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {group.memberCount ? `${group.memberCount} members` : 'Group chat'}
                      {completion.total > 0 && ` · ${completion.completed}/${completion.total} done`}
                    </p>
                  </div>
                </label>

                {canSendDone && (
                  <button
                    type="button"
                    disabled={executionState.isRunning}
                    onClick={() =>
                      void sendCommand(MSG_TYPES.SEND_COMPLETION_MESSAGE, { groupId: group.id })
                    }
                    title="Send completion message"
                    className="inline-flex items-center gap-1 rounded bg-emerald-700/80 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:opacity-40"
                  >
                    <Send className="h-3 w-3" />
                    Done
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
