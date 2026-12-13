import { useState } from 'react';
import { KeyRound, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { BetaAuthState } from '../../modules/beta-auth';

interface BetaAuthCardProps {
  betaAuth: BetaAuthState;
  onActivate: (code: string) => Promise<void>;
  onDeactivate: () => Promise<void>;
  compact?: boolean;
}

export function BetaAuthCard({ betaAuth, onActivate, onDeactivate, compact = false }: BetaAuthCardProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isActive = betaAuth.status === 'active';
  const errorText = localError ?? betaAuth.lastError;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) {
      setLocalError('Please enter an activation code.');
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      await onActivate(code.trim());
      setCode('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeactivate() {
    setBusy(true);
    setLocalError(null);
    try {
      await onDeactivate();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (isActive) {
    return (
      <div className="rounded-lg border border-emerald-800/70 bg-emerald-950/30 p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Beta Access Active</span>
          </div>
          {betaAuth.expiresAt && (
            <p className="text-[11px] text-slate-300 mt-0.5">
              Expires {new Date(betaAuth.expiresAt).toLocaleDateString()}
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleDeactivate()}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 shrink-0"
        >
          <LogOut className="h-3.5 w-3.5" />
          Deactivate
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className={`rounded-lg border border-amber-800/70 bg-slate-900/90 ${compact ? 'p-3 space-y-2' : 'p-4 space-y-3'}`}
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
        {betaAuth.status === 'expired' || betaAuth.status === 'revoked' ? (
          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
        ) : (
          <KeyRound className="h-4 w-4 shrink-0" />
        )}
        <span>
          {betaAuth.status === 'expired'
            ? 'Beta Access Expired (30-Day Limit)'
            : betaAuth.status === 'revoked'
              ? 'Beta Access Revoked'
              : 'Beta Activation Required'}
        </span>
      </div>

      <p className="text-[11px] text-slate-400">
        Enter your one-time beta activation code to enable group scanning and repost automation.
      </p>

      <div className="flex gap-2">
        <input
          type="text"
          value={code}
          disabled={busy}
          onChange={(e) => setCode(e.target.value)}
          placeholder="BETA-XXXX-XXXX-XXXX-XXXX"
          className="flex-1 min-w-0 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 shrink-0"
        >
          {busy ? 'Activating…' : 'Activate'}
        </button>
      </div>

      {errorText && (
        <p className="rounded bg-rose-950/70 border border-rose-800/80 px-2 py-1 text-[11px] text-rose-200">
          {errorText}
        </p>
      )}
    </form>
  );
}
