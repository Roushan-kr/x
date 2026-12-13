import { APP_CONFIG } from '../../modules/entitlements';
import type { DelayLevel } from '../../shared/types';
import { usePopupStore } from '../store';

export function SettingsPage() {
  const { settings, updateSettings } = usePopupStore();

  return (
    <div className="p-3 space-y-4 max-h-[420px] overflow-y-auto">
      <section className="space-y-2 rounded-md border border-slate-800 bg-slate-900/60 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Data Saver (Network Blocking)
        </h3>
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.dataSaverEnabled}
            onChange={(e) => void updateSettings({ dataSaverEnabled: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
          />
          <div>
            <span className="text-xs font-medium text-slate-100">
              Block images & videos during active execution
            </span>
            <p className="text-[11px] text-slate-400">
              Uses declarativeNetRequest session rules while running and restores normal media loading when stopped.
            </p>
          </div>
        </label>
      </section>

      <section className="space-y-2.5 rounded-md border border-slate-800 bg-slate-900/60 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Reading & Reposting
        </h3>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Fallback window (hours)</span>
            <input
              type="number"
              min={1}
              max={168}
              value={settings.fallbackHours}
              onChange={(e) =>
                void updateSettings({ fallbackHours: Math.max(1, Number(e.target.value) || 25) })
              }
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Speed / Delay level</span>
            <select
              value={settings.delayLevel}
              onChange={(e) =>
                void updateSettings({ delayLevel: Number(e.target.value) as DelayLevel })
              }
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            >
              <option value={1}>1 — Fastest</option>
              <option value={2}>2 — Fast</option>
              <option value={3}>3 — Normal</option>
              <option value={4}>4 — Slow</option>
              <option value={5}>5 — Slowest</option>
            </select>
          </label>
        </div>

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.redoReposted}
            onChange={(e) => void updateSettings({ redoReposted: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
          />
          <span className="text-xs text-slate-200">Undo & repost if already reposted</span>
        </label>

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.includeSelfPosts}
            onChange={(e) => void updateSettings({ includeSelfPosts: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
          />
          <span className="text-xs text-slate-200">Include my own posts</span>
        </label>
      </section>

      <section className="space-y-2 rounded-md border border-slate-800 bg-slate-900/60 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Completion Message
        </h3>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.sendCompletionMessage}
            onChange={(e) => void updateSettings({ sendCompletionMessage: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
          />
          <span className="text-xs text-slate-200">Send completion message automatically</span>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">
            Message template ({'{count}'}, {'{group}'}, {'{date}'})
          </span>
          <input
            type="text"
            value={settings.completionTemplate}
            onChange={(e) => void updateSettings({ completionTemplate: e.target.value })}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </label>
      </section>

      <section className="rounded-md border border-slate-800 bg-slate-900/40 p-3 space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Local Configuration
        </h3>
        <p className="text-[11px] text-slate-400">
          App Key: <code className="text-sky-300">{APP_CONFIG.APP_KEY}</code> · License Check:{' '}
          <span className="text-emerald-400">{APP_CONFIG.REQUIRE_KEY ? 'Required' : 'Disabled'}</span>
        </p>
      </section>
    </div>
  );
}
