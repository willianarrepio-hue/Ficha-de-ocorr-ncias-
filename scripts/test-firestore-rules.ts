import fs from 'node:fs';
import path from 'node:path';

// Polyfill browser globals in Node BEFORE importing app modules
const storageMap = new Map<string, string>();
const listeners = new Map<string, Set<(e: any) => void>>();

const localStorageMock = {
  getItem: (k: string) => storageMap.get(k) ?? null,
  setItem: (k: string, v: string) => {
    storageMap.set(k, String(v));
  },
  removeItem: (k: string) => {
    storageMap.delete(k);
  },
  clear: () => {
    storageMap.clear();
  },
  key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
  get length() {
    return storageMap.size;
  },
};

(globalThis as any).localStorage = localStorageMock;
(globalThis as any).sessionStorage = localStorageMock;
(globalThis as any).CustomEvent = class CustomEvent<T = any> {
  type: string;
  detail: T;
  constructor(type: string, init?: { detail?: T }) {
    this.type = type;
    this.detail = init?.detail as T;
  }
};
(globalThis as any).window = {
  addEventListener: (type: string, fn: (e: any) => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: (e: any) => void) => {
    listeners.get(type)?.delete(fn);
  },
  dispatchEvent: (event: any) => {
    const set = listeners.get(event.type);
    if (set) {
      for (const fn of set) fn(event);
    }
    return true;
  },
  localStorage: localStorageMock,
};
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  configurable: true,
});

async function main() {
  const { runComprehensiveSecurityAndOfflineAudit } = await import('../src/rulesTestSuite');
  const { isFirebaseReadyForSync } = await import('../src/firebase');
  const { setSimulatedOffline, isNetworkOnline } = await import('../src/hooks/useOnlineStatus');
  const { enqueueOfflineOperation, getOfflineQueue, flushOfflineQueue, clearOfflineQueue, setupAutoSync } = await import('../src/offlineSync');

  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  const summary = runComprehensiveSecurityAndOfflineAudit(rulesText);

  // Additional Node-only offline -> online reconnection transition test
  clearOfflineQueue();
  let autoSyncFired = false;
  const cleanup = setupAutoSync();

  setSimulatedOffline(true);
  const offlineReady = isFirebaseReadyForSync();
  enqueueOfflineOperation('save_student', { id: 'offline_st_1', name: 'Teste Offline' }, 'Lançamento sem rede');
  const queuedCountOffline = getOfflineQueue().length;

  // Verify flushOfflineQueue refuses to drop items while offline
  const flushWhileOffline = await flushOfflineQueue();
  const stillQueuedOffline = getOfflineQueue().length;

  // Restore network (still no Firebase Auth session in CLI, so queue must stay protected instead of silently discarding data!)
  setSimulatedOffline(false);
  const onlineNetworkCheck = isNetworkOnline();
  const flushWithoutAuth = await flushOfflineQueue();
  const preservedWithoutAuth = getOfflineQueue().length;
  autoSyncFired = stillQueuedOffline === 1 && preservedWithoutAuth === 1 && !flushWhileOffline.success && !flushWithoutAuth.success;

  cleanup();
  clearOfflineQueue();

  console.log('\n==============================================================');
  console.log(' EDUGESTOR - AUDITORIA DE REGRAS FIRESTORE & MODO OFFLINE');
  console.log('==============================================================');

  for (const r of summary.results) {
    const badge = r.passed ? 'PASS' : 'FAIL';
    console.log(`[${badge}] (${r.category}) ${r.title}`);
    if (!r.passed) {
      console.log(`       Esperado: ${r.expected} | Obtido: ${r.actual} | ${r.details}`);
    }
  }

  console.log('--------------------------------------------------------------');
  console.log(
    `[${autoSyncFired ? 'PASS' : 'FAIL'}] (offline_reconnection_guard) Preservação de fila offline durante desconexão e antes da sessão Auth (offlineReady=${offlineReady}, online=${onlineNetworkCheck}, queued=${queuedCountOffline}, preserved=${preservedWithoutAuth})`
  );

  const total = summary.total + 1;
  const passed = summary.passed + (autoSyncFired ? 1 : 0);
  const failed = total - passed;

  console.log('==============================================================');
  console.log(`Resumo: ${passed}/${total} verificações aprovadas (${failed} falhas)`);
  console.log('==============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Erro ao executar suíte de testes:', err);
  process.exit(1);
});
