export const APP_UPDATE_AVAILABLE_EVENT = 'edugestor_sw_update_available';

const watchedRegistrations = new WeakSet<ServiceWorkerRegistration>();
const AUTO_RELOAD_ATTEMPTS_KEY = 'edugestor_auto_reload_attempts_v2';
const AUTO_RELOAD_TS_KEY = 'edugestor_auto_reload_ts';
const RECOVER_ONCE_KEY = 'edugestor_sw_recover_once';
const BROADCAST_STORAGE_KEY = 'edugestor_broadcast_build_update';
const BROADCAST_CHANNEL_NAME = 'edugestor_app_version_channel';
const CACHE_BUST_QUERY_PARAM = '_v';
const CHECK_THROTTLE_MS = 20_000;
const PERIODIC_CHECK_MS = 60_000;
const RELOAD_COOLDOWN_MS = 4_000;
const MAX_AUTO_RELOAD_ATTEMPTS_PER_BUILD = 2;

let lastUpdateCheckAt = 0;
let watcherInitialized = false;
let reloadInProgress = false;
let explicitUpdateTriggered = false;
let updateChannel: BroadcastChannel | null = null;

export function getAppBuildId(): string {
  try {
    return typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';
  } catch {
    return 'dev';
  }
}

function getBaseUrl(): string {
  try {
    const raw = import.meta.env.BASE_URL || '/';
    return raw.endsWith('/') ? raw : `${raw}/`;
  } catch {
    return '/';
  }
}

function cleanAppUpdateQueryParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has(CACHE_BUST_QUERY_PARAM)) {
      url.searchParams.delete(CACHE_BUST_QUERY_PARAM);
      const nextRelative = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', nextRelative || '/');
    }
  } catch {
    // ignore URL parse errors
  }
}

function buildCacheBustedUrl(targetBuildId?: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const token = targetBuildId
      ? `${targetBuildId.replace(/[^a-zA-Z0-9._-]/g, '')}-${Date.now()}`
      : String(Date.now());
    url.searchParams.set(CACHE_BUST_QUERY_PARAM, token);
    return url.toString();
  } catch {
    return null;
  }
}

function navigateToLatestVersion(targetBuildId?: string): void {
  if (typeof window === 'undefined') return;
  if (navigator.onLine) {
    const nextUrl = buildCacheBustedUrl(targetBuildId);
    if (nextUrl) {
      window.location.replace(nextUrl);
      return;
    }
  }
  window.location.reload();
}

function dispatchUpdateAvailable(targetBuildId?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(APP_UPDATE_AVAILABLE_EVENT, {
      detail: { buildId: targetBuildId || getAppBuildId() },
    })
  );
}

async function clearNonFirestoreCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => !/firestore|indexeddb/i.test(key))
        .map((key) => caches.delete(key))
    );
  } catch {
    // ignore CacheStorage delete errors
  }
}

function readAttemptRecord(): { buildId: string; count: number } {
  try {
    const raw = sessionStorage.getItem(AUTO_RELOAD_ATTEMPTS_KEY);
    if (!raw) return { buildId: '', count: 0 };
    const parsed = JSON.parse(raw) as { buildId?: string; count?: number };
    return {
      buildId: typeof parsed.buildId === 'string' ? parsed.buildId : '',
      count: typeof parsed.count === 'number' && Number.isFinite(parsed.count) ? parsed.count : 0,
    };
  } catch {
    return { buildId: '', count: 0 };
  }
}

function canAutoReloadForBuild(targetBuildId?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const now = Date.now();
    const lastTs = Number(sessionStorage.getItem(AUTO_RELOAD_TS_KEY) || '0');
    if (Number.isFinite(lastTs) && now - lastTs < RELOAD_COOLDOWN_MS) {
      return false;
    }
    const buildKey = targetBuildId || '__sw_controller_change__';
    const record = readAttemptRecord();
    if (record.buildId === buildKey && record.count >= MAX_AUTO_RELOAD_ATTEMPTS_PER_BUILD) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function markAutoReload(targetBuildId?: string): void {
  try {
    const buildKey = targetBuildId || '__sw_controller_change__';
    const prev = readAttemptRecord();
    const nextCount = prev.buildId === buildKey ? prev.count + 1 : 1;
    sessionStorage.setItem(AUTO_RELOAD_TS_KEY, String(Date.now()));
    sessionStorage.setItem(
      AUTO_RELOAD_ATTEMPTS_KEY,
      JSON.stringify({ buildId: buildKey, count: nextCount })
    );
  } catch {
    // ignore storage restrictions
  }
}

function clearReloadAttemptState(): void {
  try {
    sessionStorage.removeItem(AUTO_RELOAD_ATTEMPTS_KEY);
    sessionStorage.removeItem(AUTO_RELOAD_TS_KEY);
    sessionStorage.removeItem(RECOVER_ONCE_KEY);
  } catch {
    // ignore storage errors
  }
}

function broadcastUpdateToOtherTabs(targetBuildId?: string): void {
  if (typeof window === 'undefined') return;
  const buildId = targetBuildId || getAppBuildId();
  try {
    if (updateChannel) {
      updateChannel.postMessage({ type: 'NEW_BUILD_DETECTED', buildId, ts: Date.now() });
    }
  } catch {
    // ignore BroadcastChannel errors
  }
  try {
    localStorage.setItem(
      BROADCAST_STORAGE_KEY,
      JSON.stringify({ buildId, ts: Date.now() })
    );
  } catch {
    // ignore localStorage errors
  }
}

async function unregisterAllServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
  } catch {
    // ignore SW unregister errors
  }
}

async function triggerCleanReload(targetBuildId?: string, forceUnregisterSw = false): Promise<void> {
  if (typeof window === 'undefined' || reloadInProgress) return;
  dispatchUpdateAvailable(targetBuildId);

  if (!canAutoReloadForBuild(targetBuildId)) {
    return;
  }

  reloadInProgress = true;
  markAutoReload(targetBuildId);
  broadcastUpdateToOtherTabs(targetBuildId);

  await clearNonFirestoreCaches();
  if (forceUnregisterSw) {
    await unregisterAllServiceWorkers();
  }
  navigateToLatestVersion(targetBuildId);
}

async function fetchLiveServerBuildId(): Promise<string | null> {
  if (typeof window === 'undefined' || !navigator.onLine) return null;
  const baseUrl = getBaseUrl();
  const cacheBust = `t=${Date.now()}`;
  const candidates = [`${baseUrl}api/app-version?${cacheBust}`, `${baseUrl}version.json?${cacheBust}`];

  for (const url of candidates) {
    try {
      const resp = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = (await resp.json()) as { buildId?: unknown };
      if (typeof data?.buildId === 'string' && data.buildId.trim()) {
        return data.buildId.trim();
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function promoteWaitingWorker(worker: ServiceWorker | null | undefined): void {
  if (!worker) return;
  explicitUpdateTriggered = true;
  dispatchUpdateAvailable();
  try {
    worker.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    // ignore postMessage errors on terminating worker
  }
}

function inspectRegistration(reg: ServiceWorkerRegistration | undefined): void {
  if (!reg) return;
  if (reg.waiting) {
    promoteWaitingWorker(reg.waiting);
  }
  if (!watchedRegistrations.has(reg)) {
    watchedRegistrations.add(reg);
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          promoteWaitingWorker(installing);
        }
      });
    });
  }
}

export async function checkForAppUpdate(force = false): Promise<boolean> {
  if (typeof window === 'undefined' || !import.meta.env.PROD) {
    return false;
  }
  const now = Date.now();
  if (!force && now - lastUpdateCheckAt < CHECK_THROTTLE_MS) return false;
  lastUpdateCheckAt = now;

  let updateDetected = false;

  // 1. Live server buildId parity check (bypasses stale SW / HTTP cache on desktop & mobile)
  const localBuildId = getAppBuildId();
  const serverBuildId = await fetchLiveServerBuildId();
  if (
    serverBuildId &&
    serverBuildId !== 'dev' &&
    localBuildId !== 'dev' &&
    serverBuildId !== localBuildId
  ) {
    updateDetected = true;
    await triggerCleanReload(serverBuildId, true);
    return true;
  }

  // 2. Service Worker byte-check update
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      inspectRegistration(reg);
      await reg?.update();
      if (reg?.waiting) {
        updateDetected = true;
        promoteWaitingWorker(reg.waiting);
      }
    } catch {
      // ignore background SW check errors
    }
  }

  return updateDetected;
}

export function registerAppServiceWorkerUpdateWatcher(): void {
  if (typeof window === 'undefined') return;
  cleanAppUpdateQueryParam();

  if (watcherInitialized || !import.meta.env.PROD) {
    return;
  }
  watcherInitialized = true;

  // Multi-tab coordination so an idle desktop tab never keeps an outdated SW alive
  if ('BroadcastChannel' in window) {
    try {
      updateChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      updateChannel.addEventListener('message', (event) => {
        const data = event.data as { type?: string; buildId?: string } | null;
        if (data?.type === 'NEW_BUILD_DETECTED' && data.buildId && data.buildId !== getAppBuildId()) {
          void triggerCleanReload(data.buildId, true);
        }
      });
    } catch {
      // ignore BroadcastChannel failures in restricted contexts
    }
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== BROADCAST_STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as { buildId?: string };
      if (parsed?.buildId && parsed.buildId !== getAppBuildId()) {
        void triggerCleanReload(parsed.buildId, true);
      }
    } catch {
      // ignore malformed storage signal
    }
  });

  if ('serviceWorker' in navigator) {
    const baseUrl = getBaseUrl();
    const hadController = Boolean(navigator.serviceWorker.controller);

    // Register SW cleanly with updateViaCache: 'none' (sole authoritative registration)
    navigator.serviceWorker
      .register(`${baseUrl}sw.js`, { scope: baseUrl, updateViaCache: 'none' })
      .then((reg) => {
        inspectRegistration(reg);
      })
      .catch(() => {
        // ignore SW registration failure in restricted environments
      });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadInProgress) return;
      if (!hadController && !explicitUpdateTriggered) return;
      void triggerCleanReload(undefined, false);
    });
  }

  void checkForAppUpdate(true);

  window.addEventListener('focus', () => {
    void checkForAppUpdate(false);
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      void checkForAppUpdate(true);
    }
  });

  window.addEventListener('online', () => {
    void checkForAppUpdate(true);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate(false);
    }
  });

  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate(false);
    }
  }, PERIODIC_CHECK_MS);
}

export async function applyAppUpdateNow(): Promise<void> {
  if (typeof window === 'undefined' || reloadInProgress) return;
  reloadInProgress = true;
  clearReloadAttemptState();

  const liveBuildId = await fetchLiveServerBuildId();
  broadcastUpdateToOtherTabs(liveBuildId || undefined);

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update().catch(() => {});
      if (reg?.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      await unregisterAllServiceWorkers();
    } catch {
      // fallback to cache clear + reload below
    }
  }

  await clearNonFirestoreCaches();
  navigateToLatestVersion(liveBuildId || String(Date.now()));
}
