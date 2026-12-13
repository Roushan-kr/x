import { useEffect } from 'react';
import { AlertTriangle, LayoutDashboard, ListTodo, Settings, Users } from 'lucide-react';
import { getQueueCounts } from '../modules/queue';
import { BetaAuthCard } from './components/BetaAuthCard';
import { StatusBanner } from './components/StatusBanner';
import { AttentionPage } from './pages/AttentionPage';
import { GroupsPage } from './pages/GroupsPage';
import { QueuePage } from './pages/QueuePage';
import { SettingsPage } from './pages/SettingsPage';
import { type PopupTab, MSG_TYPES, usePopupStore } from './store';

export default function App() {
  const { initialized, activeTab, setActiveTab, init, queue, betaAuth, sendCommand } = usePopupStore();

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void init().then((unsub) => {
      cleanup = unsub;
    });
    return () => {
      cleanup?.();
    };
  }, [init]);

  const counts = getQueueCounts(queue);
  const attentionCount = counts.needsAttention + counts.failed;

  const tabs: Array<{ id: PopupTab; label: string; icon: typeof Users; badge?: number }> = [
    { id: 'groups', label: 'Groups', icon: Users },
    { id: 'queue', label: 'Queue', icon: ListTodo, badge: counts.pending },
    { id: 'attention', label: 'Attention', icon: AlertTriangle, badge: attentionCount },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  if (!initialized) {
    return (
      <div className="flex h-[540px] items-center justify-center text-xs text-slate-400">
        Loading…
      </div>
    );
  }

  return (
    <div className="flex min-h-[540px] flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <h1 className="text-sm font-semibold tracking-tight text-white">
          Automatic Group RT
        </h1>
        <button
          type="button"
          onClick={() =>
            void chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard/index.html') })
          }
          className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-slate-700"
          title="Open full-page dashboard"
        >
          <LayoutDashboard className="h-3.5 w-3.5" />
          Dashboard
        </button>
      </header>

      <StatusBanner />

      <div className="px-3 pt-2.5">
        <BetaAuthCard
          compact
          betaAuth={betaAuth}
          onActivate={async (activationCode) => {
            await sendCommand(MSG_TYPES.BETA_ACTIVATE, { activationCode });
          }}
          onDeactivate={async () => {
            await sendCommand(MSG_TYPES.BETA_DEACTIVATE);
          }}
        />
      </div>

      <nav className="grid grid-cols-4 border-b border-slate-800 bg-slate-900/50">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center justify-center gap-1 py-2 text-xs font-medium border-b-2 transition-colors ${
                active
                  ? 'border-sky-500 text-sky-400 bg-slate-900'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.badge != null && tab.badge > 0 && (
                <span className="rounded-full bg-slate-800 px-1.5 text-[10px] text-slate-200">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <main className="flex-1">
        {activeTab === 'groups' && <GroupsPage />}
        {activeTab === 'queue' && <QueuePage />}
        {activeTab === 'attention' && <AttentionPage />}
        {activeTab === 'settings' && <SettingsPage />}
      </main>
    </div>
  );
}
