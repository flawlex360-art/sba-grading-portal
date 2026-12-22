import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, CheckCircle2, Download, Smartphone } from 'lucide-react';

/**
 * Shared live network & pending-sync banner (`no-print` so it never appears on printed reports).
 * Stays completely hidden when online with zero pending/error writes.
 */
export function NetworkSyncBanner({
  pendingCount = 0,
  syncStatus = 'idle', // 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error'
  onRetrySync = null,
}) {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!isOnline || syncStatus === 'offline') {
    return (
      <div className="no-print bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
        <div className="flex items-center gap-2 min-w-0">
          <CloudOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="font-semibold truncate sm:whitespace-normal">
            Offline mode — changes are saved safely on this device
            {pendingCount > 0 ? ` (${pendingCount} queued subject${pendingCount === 1 ? '' : 's'})` : ''} and will auto-sync when internet returns.
          </span>
        </div>
        {typeof onRetrySync === 'function' && pendingCount > 0 && isOnline && (
          <button
            type="button"
            onClick={onRetrySync}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Sync Now
          </button>
        )}
      </div>
    );
  }

  if (syncStatus === 'error') {
    return (
      <div className="no-print bg-rose-50 dark:bg-rose-950/60 border-b border-rose-300 dark:border-rose-800 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs text-rose-900 dark:text-rose-200">
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span className="font-semibold">
            Some gradebook changes could not sync yet
            {pendingCount > 0 ? ` (${pendingCount} pending)` : ''}. Keep this page open and retry.
          </span>
        </div>
        {typeof onRetrySync === 'function' && (
          <button
            type="button"
            onClick={onRetrySync}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Retry Sync
          </button>
        )}
      </div>
    );
  }

  if (syncStatus === 'saving' && pendingCount > 0) {
    return (
      <div className="no-print bg-sky-50 dark:bg-sky-950/50 border-b border-sky-200 dark:border-sky-800 px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2 text-[11px] text-sky-900 dark:text-sky-200">
        <div className="flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400" />
          <span className="font-semibold">
            Syncing {pendingCount} queued update{pendingCount === 1 ? '' : 's'} to cloud...
          </span>
        </div>
      </div>
    );
  }

  if (pendingCount > 0) {
    return (
      <div className="no-print bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-800 px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2 text-[11px] text-emerald-900 dark:text-emerald-200">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span className="font-semibold">
            {pendingCount} unsaved change{pendingCount === 1 ? '' : 's'} queued (auto-saving shortly)...
          </span>
        </div>
        {typeof onRetrySync === 'function' && (
          <button
            type="button"
            onClick={onRetrySync}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] transition-colors"
          >
            Save Now
          </button>
        )}
      </div>
    );
  }

  return null;
}

/**
 * Lightweight, non-intrusive PWA "Install App" button shown only when the browser
 * fires `beforeinstallprompt` and the app isn't already installed in standalone mode.
 */
export function PwaInstallButton({ compact = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [installed, setInstalled] = useState(() => {
    if (typeof window === 'undefined') return true;
    return (
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true
    );
  });

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (installed || !deferredPrompt) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setInstalled(true);
      }
    } catch {
      // Ignore user dismissal errors
    } finally {
      setDeferredPrompt(null);
    }
  };

  return (
    <button
      type="button"
      onClick={handleInstall}
      title="Install WebSBA on your home screen for full-screen mobile access"
      className={`no-print inline-flex items-center gap-1.5 rounded-lg font-bold transition-colors shrink-0 border ${
        compact
          ? 'px-2 py-1.5 text-[10px] bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100'
          : 'px-2.5 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-sm'
      }`}
    >
      {compact ? <Smartphone className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
      <span className="hidden sm:inline">Install App</span>
    </button>
  );
}

export default NetworkSyncBanner;
