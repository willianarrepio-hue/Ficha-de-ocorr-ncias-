import { useState, useEffect } from 'react';

const SIMULATED_OFFLINE_KEY = 'edugestor_simulated_offline';
export const NETWORK_STATUS_EVENT = 'edugestor_network_status_changed';

let realReachable: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
let monitorInitialized = false;

function clearPersistedSimulatedOfflineFlag(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(SIMULATED_OFFLINE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isSimulatedOffline(): boolean {
  return false;
}

export function isNetworkOnline(): boolean {
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  return browserOnline && realReachable;
}

export function isNetworkFailureError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('network-request-failed') ||
    code.includes('deadline-exceeded') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('client is offline') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('aborted') ||
    msg.includes('timeout') ||
    msg.includes('unavailable')
  );
}

function emitNetworkStatus(reason: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(NETWORK_STATUS_EVENT, {
      detail: {
        online: isNetworkOnline(),
        realReachable,
        simulatedOffline: false,
        reason,
      },
    })
  );
}

export function reportNetworkReachability(reachable: boolean, reason = 'runtime_signal'): void {
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const nextReachable = browserOnline ? reachable : false;
  const prevEffective = isNetworkOnline();
  const prevReachable = realReachable;
  realReachable = nextReachable;
  const nextEffective = isNetworkOnline();

  if (prevEffective !== nextEffective || prevReachable !== realReachable) {
    emitNetworkStatus(reason);
  }
}

export async function probeRealConnectivity(_force = false): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  clearPersistedSimulatedOfflineFlag();
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  reportNetworkReachability(browserOnline, browserOnline ? 'navigator_online' : 'navigator_offline');
  return browserOnline;
}

export function ensureGlobalNetworkMonitor(): void {
  if (typeof window === 'undefined' || monitorInitialized) return;
  monitorInitialized = true;
  clearPersistedSimulatedOfflineFlag();

  const handleBrowserOnline = () => {
    reportNetworkReachability(true, 'browser_online');
  };

  const handleBrowserOffline = () => {
    reportNetworkReachability(false, 'browser_offline');
  };

  const handleFocusOrVisible = () => {
    if (document.visibilityState === 'hidden') return;
    if (typeof navigator === 'undefined' || navigator.onLine) {
      reportNetworkReachability(true, 'window_focus_restore');
    }
  };

  window.addEventListener('online', handleBrowserOnline);
  window.addEventListener('offline', handleBrowserOffline);
  window.addEventListener('focus', handleFocusOrVisible);
  document.addEventListener('visibilitychange', handleFocusOrVisible);
}

export function setSimulatedOffline(_offline: boolean): void {
  clearPersistedSimulatedOfflineFlag();
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  reportNetworkReachability(browserOnline, 'offline_mode_removed');
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() => isNetworkOnline());

  useEffect(() => {
    ensureGlobalNetworkMonitor();
    const syncState = () => setIsOnline(isNetworkOnline());

    syncState();
    window.addEventListener('online', syncState);
    window.addEventListener('offline', syncState);
    window.addEventListener(NETWORK_STATUS_EVENT, syncState);

    return () => {
      window.removeEventListener('online', syncState);
      window.removeEventListener('offline', syncState);
      window.removeEventListener(NETWORK_STATUS_EVENT, syncState);
    };
  }, []);

  return isOnline;
}
