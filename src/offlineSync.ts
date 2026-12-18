import {
  saveStudentToFirestore,
  deleteStudentFromFirestore,
  batchSyncStudents,
  saveTeacherToFirestore,
  deleteTeacherFromFirestore,
  batchSyncTeachers,
  saveTurmaToFirestore,
  batchSyncTurmas,
  saveAuditLogToFirestore,
  saveClassObservationToFirestore,
  deleteClassObservationFromFirestore,
  savePlatformGoalToFirestore,
  batchSyncPlatformGoals,
  saveStudentPhotoToFirestore,
  deleteStudentPhotoFromFirestore,
  fetchStudentFromServer,
  getKnownRemoteStudentUpdatedAt,
  isFirebaseReadyForSync,
} from './firebase';
import {
  isNetworkOnline,
  isSimulatedOffline,
  isNetworkFailureError,
  probeRealConnectivity,
  reportNetworkReachability,
  ensureGlobalNetworkMonitor,
  NETWORK_STATUS_EVENT,
} from './hooks/useOnlineStatus';
import {
  Student,
  Teacher,
  TurmaData,
  AuditLog,
  ClassObservation,
  ScopedGoalConfigDoc,
  SyncConflict,
  SyncConflictFieldDiff,
  TimelineEvent,
} from './types';
import { safeSetLocalStorageJson } from './utils/offlineDataVault';

export interface StudentBaseMeta {
  baseUpdatedAt?: string;
  baseSnapshot?: Record<string, any>;
}

export interface OfflineOperation {
  id: string;
  type:
    | 'save_student'
    | 'delete_student'
    | 'batch_sync'
    | 'save_teacher'
    | 'delete_teacher'
    | 'batch_sync_teachers'
    | 'save_turma'
    | 'batch_sync_turmas'
    | 'save_audit_log'
    | 'save_class_observation'
    | 'delete_class_observation'
    | 'save_platform_goal'
    | 'batch_sync_goals'
    | 'save_student_photo'
    | 'delete_student_photo';
  payload: any;
  timestamp: string;
  description: string;
  baseUpdatedAt?: string;
  baseSnapshot?: Record<string, any>;
  studentBaseMap?: Record<string, StudentBaseMeta>;
  localUpdatedBy?: string;
}

const STORAGE_KEY = 'edugestor_offline_queue';
const CONFLICTS_KEY = 'edugestor_sync_conflicts';
let isFlushing = false;

function emitQueueEvent(eventName: string, detail: any): void {
  if (typeof window === 'undefined') return;
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }, 0);
}

function getActiveTeachersContext(): Teacher[] | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem('edugestor_active_users');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as Teacher[]) : undefined;
  } catch {
    return undefined;
  }
}

export function extractStudentScalarSnapshot(s: Student): Record<string, any> {
  return {
    turma: s.turma,
    status: s.status || 'active',
    attendanceRate: s.attendanceRate,
    sedSituation: s.sedSituation || '',
    generalObservations: s.generalObservations || '',
    administrativeNotes: s.administrativeNotes || '',
    specialNeeds: s.specialNeeds || '',
    aeeProfile: s.aeeProfile || null,
    platformStatus: s.platformStatus || '',
    callNumber: s.callNumber ?? null,
    microsoftEmail: s.microsoftEmail || '',
    googleEmail: s.googleEmail || '',
  };
}

function stableStringify(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'object') return String(val);
  if (Array.isArray(val)) return JSON.stringify(val);
  const sorted: Record<string, any> = {};
  for (const k of Object.keys(val).sort()) {
    if (val[k] !== undefined && val[k] !== '') sorted[k] = val[k];
  }
  return JSON.stringify(sorted);
}

function formatFieldValue(val: any): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'object') {
    const parts: string[] = [];
    if (val.hasPei) parts.push('PEI Ativo');
    if (val.learningProfile) parts.push(`Perfil: ${val.learningProfile}`);
    if (val.adaptations) parts.push(`Adaptações: ${val.adaptations}`);
    if (val.allergies) parts.push(`Alergias: ${val.allergies}`);
    if (val.medications) parts.push(`Medicação: ${val.medications}`);
    if (val.emergencyContact) parts.push(`Emergência: ${val.emergencyContact}`);
    return parts.length > 0 ? parts.join(' | ') : '—';
  }
  return String(val);
}

const COMPARED_STUDENT_FIELDS: { key: keyof Student; label: string }[] = [
  { key: 'turma', label: 'Turma' },
  { key: 'status', label: 'Situação da Matrícula' },
  { key: 'sedSituation', label: 'Situação SED' },
  { key: 'attendanceRate', label: 'Frequência (%)' },
  { key: 'generalObservations', label: 'Observações Gerais' },
  { key: 'administrativeNotes', label: 'Notas Administrativas' },
  { key: 'specialNeeds', label: 'Necessidades Específicas' },
  { key: 'aeeProfile', label: 'Perfil AEE / PEI / Cuidados' },
  { key: 'platformStatus', label: 'Status nas Plataformas' },
  { key: 'callNumber', label: 'Número da Chamada' },
];

export function computeStudentConflictDiffs(
  localStudent: Student,
  remoteStudent: Student,
  baseSnapshot?: Record<string, any>
): SyncConflictFieldDiff[] {
  const diffs: SyncConflictFieldDiff[] = [];

  for (const { key, label } of COMPARED_STUDENT_FIELDS) {
    const localVal = localStudent[key];
    const remoteVal = remoteStudent[key];
    if (stableStringify(localVal) === stableStringify(remoteVal)) continue;

    // If we have a baseSnapshot, ignore fields that local did NOT modify from base
    if (baseSnapshot && key in baseSnapshot) {
      const baseVal = baseSnapshot[key];
      const localChangedFromBase = stableStringify(localVal) !== stableStringify(baseVal);
      if (!localChangedFromBase) continue;
    }

    diffs.push({
      field: String(key),
      label,
      localValue: formatFieldValue(localVal),
      remoteValue: formatFieldValue(remoteVal),
    });
  }

  // Also check if the exact same timeline event ID was edited differently on both sides
  const remoteTimelineMap = new Map<string, TimelineEvent>();
  for (const ev of remoteStudent.timeline || []) {
    if (ev?.id) remoteTimelineMap.set(ev.id, ev);
  }
  for (const localEv of localStudent.timeline || []) {
    if (!localEv?.id) continue;
    const remEv = remoteTimelineMap.get(localEv.id);
    if (remEv && (remEv.text !== localEv.text || remEv.category !== localEv.category)) {
      diffs.push({
        field: `timeline:${localEv.id}`,
        label: `Registro (${localEv.date})`,
        localValue: localEv.text,
        remoteValue: remEv.text,
      });
    }
  }

  return diffs;
}

export function mergeStudentNonConflicting(
  localStudent: Student,
  remoteStudent: Student,
  baseSnapshot?: Record<string, any>
): Student {
  // Preserve remote scalar fields unless local explicitly changed them relative to baseSnapshot
  const merged: Student = { ...remoteStudent };
  for (const { key } of COMPARED_STUDENT_FIELDS) {
    const localVal = localStudent[key];
    if (baseSnapshot && key in baseSnapshot) {
      if (stableStringify(localVal) !== stableStringify(baseSnapshot[key])) {
        (merged as any)[key] = localVal;
      }
    } else if (localVal !== undefined && remoteStudent[key] === undefined) {
      (merged as any)[key] = localVal;
    }
  }

  // Union timeline events without discarding remote or local additions
  const tMap = new Map<string, TimelineEvent>();
  for (const ev of remoteStudent.timeline || []) {
    if (ev?.id) tMap.set(ev.id, ev);
  }
  for (const ev of localStudent.timeline || []) {
    if (!ev?.id) continue;
    const existing = tMap.get(ev.id);
    if (!existing || (ev.versionNumber || 1) >= (existing.versionNumber || 1)) {
      tMap.set(ev.id, ev);
    }
  }
  merged.timeline = Array.from(tMap.values()).sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
  merged.updatedAt = new Date().toISOString();
  return merged;
}

/**
 * Sync Conflicts Storage Helpers
 */
export function migratePermissionConflictsToQueue(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(CONFLICTS_KEY);
    if (!raw) return 0;
    const all = JSON.parse(raw) as SyncConflict[];
    if (!Array.isArray(all) || all.length === 0) return 0;

    const permConflicts = all.filter(
      (c) => c?.reason === 'permission_denied' || String(c?.id || '').startsWith('conflict_perm_')
    );
    if (permConflicts.length === 0) return 0;

    const versionConflicts = all.filter(
      (c) => c?.reason !== 'permission_denied' && !String(c?.id || '').startsWith('conflict_perm_')
    );

    if (versionConflicts.length === 0) {
      localStorage.removeItem(CONFLICTS_KEY);
    } else {
      safeSetLocalStorageJson(CONFLICTS_KEY, versionConflicts);
    }
    emitQueueEvent('edugestor_sync_conflicts_changed', versionConflicts.length);

    let reEnqueued = 0;
    for (const c of permConflicts) {
      if (!c?.localData) continue;
      if (c.entityType === 'student') {
        const list = Array.isArray(c.localData) ? c.localData : [c.localData];
        const valid = list.filter((s: any) => s && s.id);
        if (valid.length > 0) {
          enqueueOfflineOperation('batch_sync', valid, 'Reenvio automático de prontuário');
          reEnqueued++;
        }
      } else if (c.entityType === 'class_observation' && c.localData?.id) {
        enqueueOfflineOperation('save_class_observation', c.localData, 'Reenvio automático de diário');
        reEnqueued++;
      } else if (c.entityType === 'turma' && c.localData?.id) {
        enqueueOfflineOperation('save_turma', c.localData, 'Reenvio automático de turma');
        reEnqueued++;
      }
    }
    return reEnqueued;
  } catch {
    return 0;
  }
}

export function getSyncConflicts(): SyncConflict[] {
  if (typeof window === 'undefined') return [];
  try {
    migratePermissionConflictsToQueue();
    const raw = localStorage.getItem(CONFLICTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as SyncConflict[]) : [];
    return parsed.filter(
      (c) => c?.reason !== 'permission_denied' && !String(c?.id || '').startsWith('conflict_perm_')
    );
  } catch {
    return [];
  }
}

export function getSyncConflictsCount(): number {
  return getSyncConflicts().length;
}

export function upsertSyncConflict(conflict: SyncConflict): SyncConflict[] {
  if (typeof window === 'undefined') return [];
  if (conflict.reason === 'permission_denied' || String(conflict.id || '').startsWith('conflict_perm_')) {
    return getSyncConflicts();
  }
  const current = getSyncConflicts().filter(
    (c) => !(c.entityType === conflict.entityType && c.entityId === conflict.entityId)
  );
  const next = [conflict, ...current].slice(0, 50);
  safeSetLocalStorageJson(CONFLICTS_KEY, next);
  emitQueueEvent('edugestor_sync_conflicts_changed', next.length);
  return next;
}

export function dismissSyncConflict(conflictId: string): SyncConflict[] {
  if (typeof window === 'undefined') return [];
  const next = getSyncConflicts().filter((c) => c.id !== conflictId);
  if (next.length === 0) {
    localStorage.removeItem(CONFLICTS_KEY);
  } else {
    safeSetLocalStorageJson(CONFLICTS_KEY, next);
  }
  emitQueueEvent('edugestor_sync_conflicts_changed', next.length);
  return next;
}

export async function retryPermissionDeniedConflicts(): Promise<{ retried: number; resolved: number; remaining: number }> {
  if (typeof window === 'undefined') return { retried: 0, resolved: 0, remaining: 0 };
  const moved = migratePermissionConflictsToQueue();
  if (!isNetworkOnline() || !isFirebaseReadyForSync()) {
    return { retried: moved, resolved: 0, remaining: getOfflineQueueCount() };
  }
  const flushRes = await flushOfflineQueue();
  return {
    retried: moved + flushRes.processed + flushRes.errors,
    resolved: flushRes.processed,
    remaining: flushRes.errors,
  };
}

export async function resolveStudentSyncConflict(
  conflictId: string,
  resolution: 'local' | 'remote' | 'merge',
  currentUserName = 'Educador'
): Promise<{ ok: boolean; resolvedStudent?: Student; error?: string }> {
  const conflicts = getSyncConflicts();
  const conflict = conflicts.find((c) => c.id === conflictId);
  if (!conflict || conflict.entityType !== 'student') {
    return { ok: false, error: 'Conflito não encontrado.' };
  }

  const localStudent = conflict.localData as Student;
  const remoteStudent = conflict.remoteData as Student | undefined;

  if (resolution === 'remote' && remoteStudent) {
    // Union brand-new local timeline events with remote record so observations aren't lost
    const remoteIds = new Set((remoteStudent.timeline || []).map((e) => e.id));
    const localAdditions = (localStudent.timeline || []).filter((e) => e?.id && !remoteIds.has(e.id));
    const finalStudent: Student = {
      ...remoteStudent,
      timeline: [...localAdditions, ...(remoteStudent.timeline || [])].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      ),
    };
    if (localAdditions.length > 0 && isFirebaseReadyForSync()) {
      try {
        await saveStudentToFirestore(finalStudent, getActiveTeachersContext());
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Erro ao enviar histórico mesclado.' };
      }
    }
    dismissSyncConflict(conflictId);
    return { ok: true, resolvedStudent: finalStudent };
  }

  let studentToSave: Student = {
    ...localStudent,
    updatedAt: new Date().toISOString(),
  };

  if (resolution === 'merge' && remoteStudent) {
    const mergeText = (remoteTxt?: string, localTxt?: string) => {
      const r = (remoteTxt || '').trim();
      const l = (localTxt || '').trim();
      if (!r) return l;
      if (!l || r === l) return r;
      return `${r}\n---\n[Mesclado offline por ${currentUserName}]: ${l}`.slice(0, 2000);
    };

    const tMap = new Map<string, TimelineEvent>();
    for (const ev of remoteStudent.timeline || []) {
      if (ev?.id) tMap.set(ev.id, ev);
    }
    for (const ev of localStudent.timeline || []) {
      if (!ev?.id) continue;
      const existing = tMap.get(ev.id);
      if (!existing) {
        tMap.set(ev.id, ev);
      } else if (existing.text !== ev.text) {
        tMap.set(ev.id, {
          ...existing,
          text: mergeText(existing.text, ev.text),
          updatedAt: new Date().toISOString(),
          updatedBy: currentUserName,
          versionNumber: (existing.versionNumber || 1) + 1,
        });
      }
    }

    studentToSave = {
      ...remoteStudent,
      ...localStudent,
      generalObservations: mergeText(remoteStudent.generalObservations, localStudent.generalObservations),
      administrativeNotes: mergeText(remoteStudent.administrativeNotes, localStudent.administrativeNotes),
      specialNeeds: mergeText(remoteStudent.specialNeeds, localStudent.specialNeeds),
      aeeProfile: {
        ...(remoteStudent.aeeProfile || {}),
        ...(localStudent.aeeProfile || {}),
      },
      timeline: Array.from(tMap.values()).sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      ),
      updatedAt: new Date().toISOString(),
    };
  }

  try {
    if (isFirebaseReadyForSync()) {
      await saveStudentToFirestore(studentToSave, getActiveTeachersContext());
    }
    dismissSyncConflict(conflictId);
    return { ok: true, resolvedStudent: studentToSave };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao aplicar resolução na nuvem.' };
  }
}

/**
 * Get all queued operations
 */
export function getOfflineQueue(): OfflineOperation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Get count of pending operations
 */
export function getOfflineQueueCount(): number {
  return getOfflineQueue().length;
}

/**
 * IDs of students currently queued offline or awaiting conflict resolution
 */
export function getProtectedLocalStudentIds(): Set<string> {
  const ids = new Set<string>();
  for (const op of getOfflineQueue()) {
    if (op.type === 'save_student' && op.payload?.id) ids.add(op.payload.id);
    if (op.type === 'batch_sync' && Array.isArray(op.payload)) {
      for (const s of op.payload) if (s?.id) ids.add(s.id);
    }
  }
  for (const c of getSyncConflicts()) {
    if (c.entityType === 'student' && c.entityId) ids.add(c.entityId);
  }
  return ids;
}

export function getProtectedLocalStudentPhotoIds(): Set<string> {
  const ids = new Set<string>();
  for (const op of getOfflineQueue()) {
    if (op.type === 'save_student_photo' && op.payload?.studentId) {
      ids.add(String(op.payload.studentId));
    } else if (op.type === 'delete_student_photo') {
      const sid = typeof op.payload === 'string' ? op.payload : op.payload?.studentId;
      if (sid) ids.add(String(sid));
    }
  }
  return ids;
}

/**
 * Enqueue an operation when offline or awaiting Firebase Auth session
 */
export function enqueueOfflineOperation(
  type: OfflineOperation['type'],
  payload: any,
  description: string,
  options?: {
    baseUpdatedAt?: string;
    baseSnapshot?: Record<string, any>;
    studentBaseMap?: Record<string, StudentBaseMeta>;
    localUpdatedBy?: string;
  }
): OfflineOperation[] {
  if (typeof window === 'undefined') return [];
  try {
    const current = getOfflineQueue();
    let next: OfflineOperation[];
    let preservedStudentBaseMap: Record<string, StudentBaseMeta> = { ...(options?.studentBaseMap || {}) };
    let preservedBaseUpdatedAt = options?.baseUpdatedAt;
    let preservedBaseSnapshot = options?.baseSnapshot;

    if (
      (type === 'save_student' ||
        type === 'save_teacher' ||
        type === 'save_turma' ||
        type === 'save_class_observation' ||
        type === 'save_platform_goal') &&
      payload?.id
    ) {
      const prevOp = current.find((op) => op.type === type && op.payload?.id === payload.id);
      if (prevOp) {
        preservedBaseUpdatedAt = prevOp.baseUpdatedAt || preservedBaseUpdatedAt;
        preservedBaseSnapshot = prevOp.baseSnapshot || preservedBaseSnapshot;
      }
      if (type === 'save_student' && !preservedBaseUpdatedAt) {
        preservedBaseUpdatedAt = getKnownRemoteStudentUpdatedAt(payload.id) || payload.updatedAt;
      }
      next = current.filter((op) => !(op.type === type && op.payload?.id === payload.id));
    } else if (type === 'save_student_photo' && payload?.studentId) {
      const targetStudentId = String(payload.studentId);
      next = current.filter((op) => {
        if (op.type === 'save_student_photo') return String(op.payload?.studentId || '') !== targetStudentId;
        if (op.type === 'delete_student_photo') {
          const sid = typeof op.payload === 'string' ? op.payload : op.payload?.studentId;
          return String(sid || '') !== targetStudentId;
        }
        return true;
      });
    } else if (type === 'delete_student_photo') {
      const targetStudentId = String(typeof payload === 'string' ? payload : payload?.studentId || '');
      next = current.filter((op) => {
        if (op.type === 'save_student_photo') return String(op.payload?.studentId || '') !== targetStudentId;
        if (op.type === 'delete_student_photo') {
          const sid = typeof op.payload === 'string' ? op.payload : op.payload?.studentId;
          return String(sid || '') !== targetStudentId;
        }
        return true;
      });
    } else if (type === 'save_audit_log' && payload?.id) {
      next = current.filter((op) => !(op.type === 'save_audit_log' && op.payload?.id === payload.id));
    } else if (type === 'batch_sync' && Array.isArray(payload)) {
      const incomingIds = new Set(payload.map((item: any) => item?.id).filter(Boolean));
      next = current
        .map((op) => {
          if (op.type === 'batch_sync' && Array.isArray(op.payload)) {
            if (op.studentBaseMap) {
              for (const [sid, meta] of Object.entries(op.studentBaseMap)) {
                if (incomingIds.has(sid) && !preservedStudentBaseMap[sid]) {
                  preservedStudentBaseMap[sid] = meta;
                }
              }
            }
            return {
              ...op,
              payload: op.payload.filter((item: any) => !incomingIds.has(item?.id)),
            };
          }
          return op;
        })
        .filter((op) => !(op.type === 'batch_sync' && Array.isArray(op.payload) && op.payload.length === 0));

      for (const item of payload) {
        if (item?.id && !preservedStudentBaseMap[item.id]) {
          preservedStudentBaseMap[item.id] = {
            baseUpdatedAt: getKnownRemoteStudentUpdatedAt(item.id) || item.updatedAt,
          };
        }
      }
    } else {
      next = [...current];
    }

    const newOp: OfflineOperation = {
      id: 'op_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      type,
      payload,
      timestamp: new Date().toISOString(),
      description,
      baseUpdatedAt: preservedBaseUpdatedAt,
      baseSnapshot: preservedBaseSnapshot,
      studentBaseMap: Object.keys(preservedStudentBaseMap).length > 0 ? preservedStudentBaseMap : undefined,
      localUpdatedBy: options?.localUpdatedBy,
    };

    next.push(newOp);
    if (next.length > 250) {
      next = next.slice(next.length - 250);
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    emitQueueEvent('edugestor_offline_queue_changed', next.length);
    return next;
  } catch (err) {
    console.warn('Erro ao enfileirar operação offline:', err);
    return [];
  }
}

/**
 * Clear the offline queue
 */
export function clearOfflineQueue(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
  emitQueueEvent('edugestor_offline_queue_changed', 0);
}

export function isPermissionDeniedError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const code = String((err as any)?.code || '').toLowerCase();
  return code.includes('permission-denied') || msg.includes('permission') || msg.includes('insufficient permissions');
}

async function processStudentWithConflictCheck(
  student: Student,
  baseMeta: StudentBaseMeta | undefined,
  opTimestamp: string
): Promise<{ synced: boolean; conflict?: SyncConflict }> {
  const baseUpdatedAt = baseMeta?.baseUpdatedAt;
  const remoteStudent = await fetchStudentFromServer(student.id).catch(() => null);

  if (remoteStudent && baseUpdatedAt && remoteStudent.updatedAt && remoteStudent.updatedAt !== baseUpdatedAt) {
    const remoteTime = new Date(remoteStudent.updatedAt).getTime();
    const baseTime = new Date(baseUpdatedAt).getTime();
    if (!Number.isNaN(remoteTime) && !Number.isNaN(baseTime) && remoteTime > baseTime) {
      const diffs = computeStudentConflictDiffs(student, remoteStudent, baseMeta?.baseSnapshot);
      if (diffs.length > 0) {
        const conflict: SyncConflict = {
          id: `conflict_student_${student.id}`,
          entityType: 'student',
          entityId: student.id,
          entityLabel: `${student.name} (${student.turma})`,
          reason: 'version_mismatch',
          detectedAt: new Date().toISOString(),
          baseUpdatedAt,
          remoteUpdatedAt: remoteStudent.updatedAt,
          remoteUpdatedBy: remoteStudent.platformStatusUpdatedBy || 'Outro usuário na nuvem',
          localTimestamp: opTimestamp,
          localData: student,
          remoteData: remoteStudent,
          diffs,
        };
        return { synced: false, conflict };
      }

      // No scalar conflict: safely merge non-conflicting timeline & fields
      const merged = mergeStudentNonConflicting(student, remoteStudent, baseMeta?.baseSnapshot);
      await saveStudentToFirestore(merged, getActiveTeachersContext());
      return { synced: true };
    }
  }

  await saveStudentToFirestore(student, getActiveTeachersContext());
  return { synced: true };
}

/**
 * Flushes all pending operations to Firebase Firestore when authenticated and online,
 * detecting version conflicts BEFORE overwriting remote records.
 */
export async function flushOfflineQueue(): Promise<{
  success: boolean;
  processed: number;
  errors: number;
  conflictsDetected: number;
}> {
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { success: true, processed: 0, errors: 0, conflictsDetected: 0 };
  }

  if (!isNetworkOnline() || !isFirebaseReadyForSync()) {
    return { success: false, processed: 0, errors: 0, conflictsDetected: 0 };
  }

  if (isFlushing) {
    return { success: false, processed: 0, errors: 0, conflictsDetected: 0 };
  }

  isFlushing = true;
  let processed = 0;
  let errors = 0;
  let conflictsDetected = 0;
  const remaining: OfflineOperation[] = [];

  try {
    for (let i = 0; i < queue.length; i++) {
      const op = queue[i];
      if (!isNetworkOnline() || !isFirebaseReadyForSync()) {
        remaining.push(...queue.slice(i));
        break;
      }
      try {
        if (op.type === 'save_student') {
          const s = op.payload as Student;
          const res = await processStudentWithConflictCheck(
            s,
            { baseUpdatedAt: op.baseUpdatedAt, baseSnapshot: op.baseSnapshot },
            op.timestamp
          );
          if (res.conflict) {
            upsertSyncConflict(res.conflict);
            conflictsDetected++;
          } else {
            processed++;
          }
        } else if (op.type === 'delete_student') {
          await deleteStudentFromFirestore(op.payload as string);
          processed++;
        } else if (op.type === 'batch_sync') {
          const list = Array.isArray(op.payload) ? (op.payload as Student[]) : [];
          if (list.length <= 25) {
            const retryStudents: Student[] = [];
            let abortedByNetwork = false;
            // Check student-by-student against server before overwriting
            for (let idx = 0; idx < list.length; idx++) {
              const s = list[idx];
              if (!s?.id) continue;
              const baseMeta = op.studentBaseMap?.[s.id];
              try {
                const res = await processStudentWithConflictCheck(s, baseMeta, op.timestamp);
                if (res.conflict) {
                  upsertSyncConflict(res.conflict);
                  conflictsDetected++;
                } else {
                  processed++;
                }
              } catch (studentErr) {
                if (isPermissionDeniedError(studentErr)) {
                  console.warn('Permissão ainda propagando para estudante na fila; reagendando sincronização silenciosa:', s.id);
                  emitQueueEvent('edugestor_rbac_refresh_requested', { source: 'batch_sync_student', studentId: s.id });
                  errors++;
                  retryStudents.push(s);
                } else if (isNetworkFailureError(studentErr)) {
                  reportNetworkReachability(false, 'sync_network_error');
                  errors++;
                  const unsentStudents = list.slice(idx);
                  remaining.push({ ...op, payload: [...retryStudents, ...unsentStudents] });
                  remaining.push(...queue.slice(i + 1));
                  abortedByNetwork = true;
                  break;
                } else {
                  errors++;
                  retryStudents.push(s);
                }
              }
            }
            if (abortedByNetwork) {
              break;
            }
            if (retryStudents.length > 0) {
              remaining.push({ ...op, payload: retryStudents });
            }
          } else {
            await batchSyncStudents(list, getActiveTeachersContext());
            processed++;
          }
        } else if (op.type === 'save_teacher') {
          await saveTeacherToFirestore(op.payload as Teacher, getActiveTeachersContext());
          processed++;
        } else if (op.type === 'delete_teacher') {
          await deleteTeacherFromFirestore(op.payload as string);
          processed++;
        } else if (op.type === 'batch_sync_teachers') {
          await batchSyncTeachers(op.payload as Teacher[]);
          processed++;
        } else if (op.type === 'save_turma') {
          await saveTurmaToFirestore(op.payload as TurmaData, getActiveTeachersContext());
          processed++;
        } else if (op.type === 'batch_sync_turmas') {
          await batchSyncTurmas(op.payload as TurmaData[], getActiveTeachersContext());
          processed++;
        } else if (op.type === 'save_audit_log') {
          await saveAuditLogToFirestore(op.payload as AuditLog);
          processed++;
        } else if (op.type === 'save_class_observation') {
          await saveClassObservationToFirestore(op.payload as ClassObservation, getActiveTeachersContext());
          processed++;
        } else if (op.type === 'delete_class_observation') {
          await deleteClassObservationFromFirestore(op.payload as string);
          processed++;
        } else if (op.type === 'save_platform_goal') {
          await savePlatformGoalToFirestore(op.payload as ScopedGoalConfigDoc);
          processed++;
        } else if (op.type === 'batch_sync_goals') {
          await batchSyncPlatformGoals(op.payload as ScopedGoalConfigDoc[]);
          processed++;
        } else if (op.type === 'save_student_photo') {
          await saveStudentPhotoToFirestore(op.payload);
          processed++;
        } else if (op.type === 'delete_student_photo') {
          const sid = typeof op.payload === 'string' ? op.payload : String(op.payload?.studentId || '');
          if (sid) {
            await deleteStudentPhotoFromFirestore(sid);
          }
          processed++;
        }
        reportNetworkReachability(true, 'sync_success');
      } catch (err) {
        console.warn(`Erro ao sincronizar operação offline (${op.description}):`, err);
        if (isPermissionDeniedError(err)) {
          if (op.type === 'save_audit_log') {
            console.warn('Registro de auditoria antigo ou não autorizado descartado da fila:', op.id);
            continue;
          }
          console.warn('Aguardando propagação de permissões na nuvem; operação mantida na fila para reenvio automático:', op.description);
          emitQueueEvent('edugestor_rbac_refresh_requested', { source: op.type, opId: op.id });
          errors++;
          remaining.push(op);
        } else if (isNetworkFailureError(err)) {
          reportNetworkReachability(false, 'sync_network_error');
          errors++;
          remaining.push(...queue.slice(i));
          break;
        } else {
          errors++;
          remaining.push(op);
        }
      }
    }

    if (typeof window !== 'undefined') {
      if (remaining.length === 0) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
      }
      emitQueueEvent('edugestor_offline_queue_changed', remaining.length);
      if (processed > 0 || errors > 0 || conflictsDetected > 0) {
        emitQueueEvent('edugestor_offline_queue_synced', {
          processed,
          errors,
          conflictsDetected,
          remaining: remaining.length,
          timestamp: new Date().toISOString(),
        });
      }
    }

    return { success: errors === 0 && conflictsDetected === 0, processed, errors, conflictsDetected };
  } finally {
    isFlushing = false;
  }
}

/**
 * Setup continuous auto-sync trigger on real connectivity recovery, focus, visibility,
 * Firebase Auth cloud unlock, and pending-queue retry loop.
 */
export function setupAutoSync(
  onSyncComplete?: (result: { processed: number; errors: number; conflictsDetected: number }) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureGlobalNetworkMonitor();

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const tryFlushNow = async (verifyConnectivityFirst = false) => {
    if (getOfflineQueueCount() === 0 || isSimulatedOffline() || isFlushing) return;
    if (verifyConnectivityFirst) {
      const reachable = await probeRealConnectivity(true);
      if (!reachable) return;
    }
    if (!isNetworkOnline() || !isFirebaseReadyForSync()) return;
    const result = await flushOfflineQueue();
    if (onSyncComplete) {
      onSyncComplete(result);
    }
  };

  const scheduleFlush = (delayMs = 300, verifyConnectivityFirst = false) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void tryFlushNow(verifyConnectivityFirst);
    }, delayMs);
  };

  const handleBrowserOnline = () => {
    scheduleFlush(350, true);
  };

  const handleNetworkStatusChanged = (e: Event) => {
    const detail = (e as CustomEvent<{ online?: boolean }>).detail;
    if (detail?.online) {
      scheduleFlush(250, false);
    }
  };

  const handleCloudAuthReady = () => {
    scheduleFlush(200, false);
  };

  const handleQueueChanged = (e: Event) => {
    const count = Number((e as CustomEvent<number>).detail ?? getOfflineQueueCount());
    if (count > 0 && isNetworkOnline() && isFirebaseReadyForSync()) {
      scheduleFlush(750, false);
    }
  };

  const handleFocusOrVisibility = () => {
    if (document.visibilityState === 'hidden') return;
    if (getOfflineQueueCount() > 0) {
      scheduleFlush(300, true);
    }
  };

  const handleEnqueueEvent = (e: Event) => {
    const customEvent = e as CustomEvent<{
      type: OfflineOperation['type'];
      payload: any;
      description: string;
      baseUpdatedAt?: string;
      baseSnapshot?: Record<string, any>;
    }>;
    if (customEvent.detail?.type) {
      enqueueOfflineOperation(
        customEvent.detail.type,
        customEvent.detail.payload,
        customEvent.detail.description || 'Operação pendente',
        {
          baseUpdatedAt: customEvent.detail.baseUpdatedAt,
          baseSnapshot: customEvent.detail.baseSnapshot,
        }
      );
    }
  };

  // Continuous background retry loop while operations remain in queue
  const retryInterval = setInterval(() => {
    if (getOfflineQueueCount() === 0 || isSimulatedOffline() || isFlushing) return;
    if (!isNetworkOnline()) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void tryFlushNow(true);
      }
      return;
    }
    if (isFirebaseReadyForSync()) {
      void tryFlushNow(false);
    }
  }, 10000);

  window.addEventListener('online', handleBrowserOnline);
  window.addEventListener(NETWORK_STATUS_EVENT, handleNetworkStatusChanged);
  window.addEventListener('edugestor_cloud_auth_ready', handleCloudAuthReady);
  window.addEventListener('edugestor_offline_queue_changed', handleQueueChanged);
  window.addEventListener('focus', handleFocusOrVisibility);
  document.addEventListener('visibilitychange', handleFocusOrVisibility);
  window.addEventListener('edugestor_enqueue_offline', handleEnqueueEvent);

  if (isNetworkOnline() && isFirebaseReadyForSync() && getOfflineQueueCount() > 0) {
    scheduleFlush(800, false);
  }

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    clearInterval(retryInterval);
    window.removeEventListener('online', handleBrowserOnline);
    window.removeEventListener(NETWORK_STATUS_EVENT, handleNetworkStatusChanged);
    window.removeEventListener('edugestor_cloud_auth_ready', handleCloudAuthReady);
    window.removeEventListener('edugestor_offline_queue_changed', handleQueueChanged);
    window.removeEventListener('focus', handleFocusOrVisibility);
    document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    window.removeEventListener('edugestor_enqueue_offline', handleEnqueueEvent);
  };
}
