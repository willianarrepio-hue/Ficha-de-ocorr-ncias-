import { useState, useEffect } from 'react';

const SIMULATED_OFFLINE_KEY = 'edugestor_simulated_offline';
export const NETWORK_STATUS_EVENT = 'edugestor_network_status_changed';

export function isSimulatedOffline(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(SIMULATED_OFFLINE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function isNetworkOnline(): boolean {
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  return browserOnline && !isSimulatedOffline();
}

export function setSimulatedOffline(offline: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (offline) {
      localStorage.setItem(SIMULATED_OFFLINE_KEY, 'true');
    } else {
      localStorage.removeItem(SIMULATED_OFFLINE_KEY);
    }
    window.dispatchEvent(
      new CustomEvent(NETWORK_STATUS_EVENT, {
        detail: { online: isNetworkOnline(), simulatedOffline: offline },
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() => isNetworkOnline());

  useEffect(() => {
    const syncState = () => setIsOnline(isNetworkOnline());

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
