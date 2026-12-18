import {
  Student,
  TimelineEvent,
  ClassObservation,
  OfflinePreloadStatus,
  PlatformGoalIndicatorItem,
  ScopedGoalConfigDoc,
} from '../types';
import { getOfflineMediaCount } from './offlineMediaVault';

const DB_NAME = 'edugestor_offline_data_v1';
const STORE_NAME = 'kv_store';
const DB_VERSION = 1;
const LOCAL_STORAGE_SOFT_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MB per key to avoid 5 MB quota crash

interface KvEntry {
  key: string;
  value: any;
  updatedAt: string;
}

function openDataDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro ao abrir IndexedDB de dados offline.'));
  });
}

async function putVaultItem(key: string, value: any): Promise<void> {
  try {
    const db = await openDataDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const entry: KvEntry = { key, value, updatedAt: new Date().toISOString() };
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erro ao gravar item offline.'));
    });
    db.close();
  } catch (err) {
    console.warn(`IndexedDB put warning (${key}):`, err);
  }
}

async function getVaultItem<T>(key: string): Promise<T | null> {
  try {
    const db = await openDataDb();
    const entry = await new Promise<KvEntry | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as KvEntry | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return (entry?.value as T) ?? null;
  } catch {
    return null;
  }
}

export function safeSetLocalStorageJson(key: string, value: any): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > LOCAL_STORAGE_SOFT_LIMIT_BYTES) {
      return false;
    }
    localStorage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

export async function saveStudentsToOfflineVault(
  students: Student[],
  vault?: Record<string, TimelineEvent[]>
): Promise<void> {
  await putVaultItem('students', students);
  if (vault) {
    await putVaultItem('prontuarios_vault', vault);
  }
  safeSetLocalStorageJson('edugestor_students', students);
  safeSetLocalStorageJson('edugestor_students_backup', students);
  if (vault) {
    safeSetLocalStorageJson('edugestor_prontuarios_vault', vault);
  }
}

export async function loadStudentsFromOfflineVault(): Promise<{
  students: Student[] | null;
  vault: Record<string, TimelineEvent[]> | null;
}> {
  const [students, vault] = await Promise.all([
    getVaultItem<Student[]>('students'),
    getVaultItem<Record<string, TimelineEvent[]>>('prontuarios_vault'),
  ]);
  return { students, vault };
}

export async function saveClassObservationsToVault(observations: ClassObservation[]): Promise<void> {
  await putVaultItem('class_observations', observations);
  safeSetLocalStorageJson('edugestor_class_observations', observations);
}

export async function loadClassObservationsFromVault(): Promise<ClassObservation[] | null> {
  return getVaultItem<ClassObservation[]>('class_observations');
}

export async function saveStudentPhotosToVault(photosMap: Record<string, string>): Promise<void> {
  await putVaultItem('student_photos', photosMap);
}

export async function loadStudentPhotosFromVault(): Promise<Record<string, string> | null> {
  return getVaultItem<Record<string, string>>('student_photos');
}

export async function saveGoalsToVault(
  scopedOverrides: ScopedGoalConfigDoc[],
  generalIndicators?: PlatformGoalIndicatorItem[]
): Promise<void> {
  await putVaultItem('scoped_goals', scopedOverrides);
  safeSetLocalStorageJson('edugestor_scoped_goals_v2', scopedOverrides);
  if (generalIndicators) {
    await putVaultItem('general_indicators', generalIndicators);
    safeSetLocalStorageJson('edugestor_general_indicators_v2', generalIndicators);
  }
}

export async function loadGoalsFromVault(): Promise<{
  scopedOverrides: ScopedGoalConfigDoc[] | null;
  generalIndicators: PlatformGoalIndicatorItem[] | null;
}> {
  const [scopedOverrides, generalIndicators] = await Promise.all([
    getVaultItem<ScopedGoalConfigDoc[]>('scoped_goals'),
    getVaultItem<PlatformGoalIndicatorItem[]>('general_indicators'),
  ]);
  return { scopedOverrides, generalIndicators };
}

export async function savePreloadStatus(status: OfflinePreloadStatus): Promise<void> {
  await putVaultItem('preload_status', status);
  safeSetLocalStorageJson('edugestor_offline_preload_status', status);
}

export function getCachedPreloadStatus(): OfflinePreloadStatus | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('edugestor_offline_preload_status');
    return raw ? (JSON.parse(raw) as OfflinePreloadStatus) : null;
  } catch {
    return null;
  }
}

export async function buildOfflinePreloadSnapshot(counts: {
  studentsCount: number;
  turmasCount: number;
  observationsCount: number;
  goalsCount: number;
  complete: boolean;
}): Promise<OfflinePreloadStatus> {
  const mediaCount = await getOfflineMediaCount().catch(() => 0);

  let estimatedBytes: number | undefined;
  let quotaBytes: number | undefined;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      estimatedBytes = est.usage;
      quotaBytes = est.quota;
    } catch {
      // ignore storage estimate error
    }
  }

  let swReady = false;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      swReady = Boolean(reg?.active || navigator.serviceWorker.controller);
    } catch {
      swReady = false;
    }
  }

  const status: OfflinePreloadStatus = {
    lastSyncedAt: new Date().toISOString(),
    studentsCount: counts.studentsCount,
    turmasCount: counts.turmasCount,
    observationsCount: counts.observationsCount,
    goalsCount: counts.goalsCount,
    mediaCount,
    estimatedBytes,
    quotaBytes,
    swReady,
    complete: counts.complete,
  };

  await savePreloadStatus(status);
  return status;
}

const SHARED_DEVICE_KEY = 'edugestor_shared_device_mode';

export function isSharedDeviceMode(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(SHARED_DEVICE_KEY) === 'true';
}

export function setSharedDeviceMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(SHARED_DEVICE_KEY, enabled ? 'true' : 'false');
}

export async function clearSensitiveOfflineCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  const sensitiveKeys = [
    'edugestor_students',
    'edugestor_students_backup',
    'edugestor_prontuarios_vault',
    'edugestor_class_observations',
    'edugestor_audit_logs',
    'edugestor_offline_queue',
    'edugestor_sync_conflicts',
    'edugestor_offline_preload_status',
  ];
  for (const key of sensitiveKeys) {
    localStorage.removeItem(key);
  }
  try {
    const db = await openDataDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore IndexedDB cleanup failure
  }
}
