import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import DashboardView from './components/DashboardView';
import AlunosView from './components/AlunosView';
import RegistroRapidoView from './components/RegistroRapidoView';
import ConselhoView from './components/ConselhoView';
import SearchView from './components/SearchView';
import MetricsView from './components/MetricsView';
import ConfigView from './components/ConfigView';
import ControleAcessoView from './components/ControleAcessoView';
import MetasView from './components/MetasView';
import EngajamentoView from './components/EngajamentoView';
import LoginRegisterView from './components/LoginRegisterView';
import TurmasView from './components/TurmasView';
import MonitorIntegridadeView from './components/MonitorIntegridadeView';
import { Student, Teacher, TimelineEvent, TurmaData, AuditLog, ClassObservation, ScopedGoalConfigDoc, OfflinePreloadStatus } from './types';
import { mockStudents, mockTeacher, mockAllTeachers, deduplicateTeachers } from './mockData';
import { School, Menu, Calendar, Sparkles, HelpCircle, Users, ShieldAlert, Clock, RefreshCw, LogOut } from 'lucide-react';
import {
  subscribeToAuthState,
  waitForAuthReady,
  syncAuthUserAccount,
  subscribeToOwnRbacStatus,
  subscribeToApprovedUserDoc,
  fetchExistingCloudTeacherProfile,
  signOutFirebase,
  isFirebaseReadyForSync,
  BOOTSTRAP_ADMIN_EMAIL,
  subscribeToStudents,
  saveStudentToFirestore,
  deleteStudentFromFirestore,
  batchSyncStudents,
  subscribeToTeachers,
  saveTeacherToFirestore,
  batchSyncTeachers,
  subscribeToTurmas,
  batchSyncTurmas,
  subscribeToAuditLogs,
  batchSyncAuditLogs,
  subscribeToClassObservations,
  batchSyncClassObservations,
  subscribeToPlatformGoals,
  batchSyncPlatformGoals,
  subscribeToStudentPhotos,
  saveStudentPhotoToFirestore,
  deleteStudentPhotoFromFirestore,
  subscribeToSchools,
  preloadAllAllowedCollectionsFromFirestore,
  getKnownRemoteStudentUpdatedAt,
  recordAuditLog,
  recordAuditLogAndSync,
  setSigningOutState,
  consolidateBootstrapAdminDocsInFirestore,
  reconcileLegacySchoolEntriesInFirestore,
  reconcileSchoolAccessInFirestore,
  fetchSchoolsFromFirestore,
  getRbacSyncDiagnostics,
  consolidateDuplicateTurmasInFirestore,
  RbacSyncDiagnostics
} from './firebase';
import {
  APP_UPDATE_AVAILABLE_EVENT,
  applyAppUpdateNow,
  checkForAppUpdate,
} from './utils/swUpdater';
import {
  syncSchoolDirectoryFromRemote,
  getSchoolDirectory,
  findCanonicalSchoolByIdOrName,
  normalizeLegacySchoolFields,
  normalizeSchoolText,
  canonicalizeSchoolName,
  consolidateDuplicateTurmas,
  deduplicateTurmas,
  belongsToSchool,
  teacherHasTurma,
  toSchoolSlug,
} from './utils/schoolDirectory';
import { getDeletedAccountTombstones, isTeacherTombstoned } from './utils/accountDeletion';
import type { User } from 'firebase/auth';
import OfflineIndicator from './components/OfflineIndicator';
import MobileNavigation from './components/MobileNavigation';
import SyncConflictModal from './components/SyncConflictModal';
import CloudAuthModal from './components/CloudAuthModal';
import {
  isNetworkOnline,
  useOnlineStatus,
  probeRealConnectivity,
  reportNetworkReachability,
  isNetworkFailureError,
} from './hooks/useOnlineStatus';
import {
  setupAutoSync,
  flushOfflineQueue,
  enqueueOfflineOperation,
  getProtectedLocalStudentIds,
  getProtectedLocalStudentPhotoIds,
  extractStudentScalarSnapshot,
  getOfflineQueueCount,
  getSyncConflictsCount,
  isPermissionDeniedError,
  migratePermissionConflictsToQueue,
  retryPermissionDeniedConflicts,
  StudentBaseMeta
} from './offlineSync';
import { isManagementProfile } from './utils/navigationConfig';
import { AppDialogsHost, appAlert, appConfirm } from './utils/appDialogs';
import {
  saveStudentsToOfflineVault,
  loadStudentsFromOfflineVault,
  saveClassObservationsToVault,
  saveGoalsToVault,
  saveStudentPhotosToVault,
  loadStudentPhotosFromVault,
  buildOfflinePreloadSnapshot,
  getCachedPreloadStatus,
  isSharedDeviceMode,
  clearSensitiveOfflineCaches,
  safeSetLocalStorageJson
} from './utils/offlineDataVault';
import { clearAllMediaBlobs } from './utils/offlineMediaVault';


function getStudentFreshnessMs(s?: Student | null): number {
  if (!s) return 0;
  return Math.max(
    Date.parse(s.updatedAt || '') || 0,
    Date.parse(s.archivedAt || '') || 0,
    Date.parse(s.platformStatusUpdatedAt || '') || 0
  );
}

function mergeStudentTransferHistory(a?: Student['transferHistory'], b?: Student['transferHistory']) {
  const tMap = new Map<string, NonNullable<Student['transferHistory']>[number]>();
  for (const item of a || []) if (item?.id) tMap.set(item.id, item);
  for (const item of b || []) if (item?.id) tMap.set(item.id, item);
  const merged = Array.from(tMap.values());
  return merged.length > 0 ? merged.slice(0, 50) : undefined;
}

function mergeTwoStudentRecords(older: Student, newer: Student): Student {
  const tMap = new Map<string, TimelineEvent>();
  for (const ev of older.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
  for (const ev of newer.timeline || []) {
    if (ev?.id) {
      if (!tMap.has(ev.id)) {
        tMap.set(ev.id, ev);
      } else {
        const prevEv = tMap.get(ev.id)!;
        const prevVer = prevEv.versionNumber || 1;
        const nextVer = ev.versionNumber || 1;
        if (nextVer >= prevVer) tMap.set(ev.id, ev);
      }
    }
  }

  const olderPlatTs = Date.parse(older.platformStatusUpdatedAt || '') || 0;
  const newerPlatTs = Date.parse(newer.platformStatusUpdatedAt || '') || 0;
  const useOlderPlat = olderPlatTs > newerPlatTs && olderPlatTs > 0;
  const finalStatus = newer.status ?? older.status ?? 'active';
  const isArchivedStatus = finalStatus === 'archived' || finalStatus === 'transferred_school';

  return {
    ...older,
    ...newer,
    status: finalStatus,
    archivedAt: isArchivedStatus ? (newer.archivedAt || older.archivedAt) : undefined,
    archivedReason: isArchivedStatus ? (newer.archivedReason || older.archivedReason) : undefined,
    destinationSchool: isArchivedStatus ? (newer.destinationSchool || older.destinationSchool) : undefined,
    platformStatus: useOlderPlat ? older.platformStatus : (newer.platformStatus || older.platformStatus),
    platformStatusUpdatedAt: useOlderPlat ? older.platformStatusUpdatedAt : (newer.platformStatusUpdatedAt || older.platformStatusUpdatedAt),
    platformStatusUpdatedBy: useOlderPlat ? older.platformStatusUpdatedBy : (newer.platformStatusUpdatedBy || older.platformStatusUpdatedBy),
    pendingPlatforms: useOlderPlat ? (older.pendingPlatforms ?? newer.pendingPlatforms) : (newer.pendingPlatforms ?? older.pendingPlatforms),
    metrics: { ...older.metrics, ...newer.metrics },
    transferHistory: mergeStudentTransferHistory(older.transferHistory, newer.transferHistory),
    timeline: Array.from(tMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
  };
}

// Bi-directional union merge with timestamp precedence & immutable timeline vault protection (Zero Data Loss)
export function mergeStudentsWithVault(
  localList: Student[],
  remoteList: Student[],
  protectedIds?: Set<string>
): Student[] {
  let vault: Record<string, TimelineEvent[]> = {};
  try {
    const vaultRaw = localStorage.getItem('edugestor_prontuarios_vault');
    if (vaultRaw) vault = JSON.parse(vaultRaw);
  } catch (e) {
    console.warn('Vault read error:', e);
  }

  let backupList: Student[] = [];
  try {
    const backupRaw = localStorage.getItem('edugestor_students_backup');
    if (backupRaw) backupList = JSON.parse(backupRaw);
  } catch (e) {
    console.warn('Backup read error:', e);
  }

  const protectedSet = protectedIds ?? getProtectedLocalStudentIds();
  const map = new Map<string, Student>();

  const normalizeStudentSchool = (s: Student): Student => {
    const canonical = canonicalizeSchoolName(s.schoolName);
    return canonical && canonical !== s.schoolName
      ? { ...s, schoolName: canonical, timeline: [...(s.timeline || [])] }
      : { ...s, timeline: [...(s.timeline || [])] };
  };

  // 1. Seed with backup list
  for (const b of backupList) {
    if (b && b.id) {
      map.set(b.id, normalizeStudentSchool(b));
    }
  }

  // 2. Union with local list (respecting newer freshness when comparing against backup)
  for (const s of localList) {
    if (s && s.id) {
      const normS = normalizeStudentSchool(s);
      const existing = map.get(normS.id);
      if (!existing) {
        map.set(normS.id, normS);
      } else {
        const localIsNewerOrEqual = getStudentFreshnessMs(normS) >= getStudentFreshnessMs(existing);
        map.set(
          normS.id,
          localIsNewerOrEqual ? mergeTwoStudentRecords(existing, normS) : mergeTwoStudentRecords(normS, existing)
        );
      }
    }
  }

  // 3. Union with remote list (protecting queued offline/conflicting local edits; otherwise newest timestamp wins)
  for (const r of remoteList) {
    if (r && r.id) {
      const normR = normalizeStudentSchool(r);
      const existing = map.get(normR.id);
      if (!existing) {
        map.set(normR.id, normR);
      } else if (protectedSet.has(normR.id)) {
        const tMap = new Map<string, TimelineEvent>();
        for (const ev of existing.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
        for (const ev of normR.timeline || []) if (ev?.id && !tMap.has(ev.id)) tMap.set(ev.id, ev);
        map.set(normR.id, {
          ...existing,
          transferHistory: mergeStudentTransferHistory(normR.transferHistory, existing.transferHistory),
          timeline: Array.from(tMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        });
      } else {
        const remoteFreshness = getStudentFreshnessMs(normR);
        const existingFreshness = getStudentFreshnessMs(existing);
        const remoteIsNewer = remoteFreshness >= existingFreshness;
        map.set(
          normR.id,
          remoteIsNewer ? mergeTwoStudentRecords(existing, normR) : mergeTwoStudentRecords(normR, existing)
        );
      }
    }
  }

  // 4. Ensure all vault records are preserved for every student
  const result: Student[] = [];
  const updatedVault: Record<string, TimelineEvent[]> = { ...vault };

  for (const [id, student] of map.entries()) {
    const studentVaultEvents = vault[id] || [];
    const currentTimeline = student.timeline || [];
    const evIds = new Set(currentTimeline.map(e => e.id));
    let hasNewFromVault = false;

    for (const ve of studentVaultEvents) {
      if (ve?.id && !evIds.has(ve.id)) {
        currentTimeline.push(ve);
        hasNewFromVault = true;
      }
    }

    if (hasNewFromVault) {
      currentTimeline.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }

    if (currentTimeline.length > 0) {
      updatedVault[id] = currentTimeline;
    }

    result.push({
      ...student,
      timeline: currentTimeline
    });
  }

  safeSetLocalStorageJson('edugestor_prontuarios_vault', updatedVault);
  safeSetLocalStorageJson('edugestor_students_backup', result);

  return result;
}

export default function App() {
  // Load master list of students from localstorage to ensure persistence
  const [students, setStudents] = useState<Student[]>(() => {
    const saved = localStorage.getItem('edugestor_students');
    const hasSavedTeacher = Boolean(
      localStorage.getItem('edugestor_teacher') || sessionStorage.getItem('edugestor_teacher')
    );
    const localParsed: Student[] = saved ? JSON.parse(saved) : hasSavedTeacher ? [] : mockStudents;
    return mergeStudentsWithVault(localParsed, []);
  });
  const studentsRef = React.useRef<Student[]>(students);
  useEffect(() => {
    studentsRef.current = students;
  }, [students]);

  // Active teacher account state. Checks both persistent (localStorage) and session-only (sessionStorage) keys.
  const [teacher, setTeacher] = useState<Teacher | null>(() => {
    const raw = localStorage.getItem('edugestor_teacher') || sessionStorage.getItem('edugestor_teacher');
    if (!raw) return null;
    try {
      const parsed: Teacher = JSON.parse(raw);
      if (parsed?.school) {
        const norm = normalizeLegacySchoolFields(parsed.school);
        const matched = findCanonicalSchoolByIdOrName({
          schoolId: parsed.schoolId,
          schoolName: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
        });
        const finalName = matched?.name || norm.name || parsed.school.name;
        const finalDir = matched?.diretoriaEnsino || norm.diretoriaEnsino || parsed.school.diretoriaEnsino;
        const finalMun = matched?.municipio || norm.municipio || parsed.school.municipio || 'São Paulo';
        const finalId = matched?.id || (finalDir && finalName ? toSchoolSlug(finalDir, finalName) : parsed.schoolId);
        const needsUpdate =
          norm.changed ||
          finalName !== parsed.school.name ||
          finalDir !== parsed.school.diretoriaEnsino ||
          finalMun !== parsed.school.municipio ||
          Boolean(finalId && finalId !== parsed.schoolId);

        if (needsUpdate) {
          const updated: Teacher = {
            ...parsed,
            school: {
              name: finalName,
              diretoriaEnsino: finalDir,
              municipio: finalMun,
            },
            schoolId: finalId,
          };
          if (localStorage.getItem('edugestor_teacher')) {
            localStorage.setItem('edugestor_teacher', JSON.stringify(updated));
          } else {
            sessionStorage.setItem('edugestor_teacher', JSON.stringify(updated));
          }
          return updated;
        }
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const [currentView, setView] = useState<string>('dashboard');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('edugestor_dark_mode');
    return saved === 'true';
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [studentPhotos, setStudentPhotos] = useState<Record<string, string>>({});
  const [savingStudentPhotoId, setSavingStudentPhotoId] = useState<string | null>(null);
  const studentPhotosRef = React.useRef<Record<string, string>>({});
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isPreloadingOffline, setIsPreloadingOffline] = useState<boolean>(false);
  const [preloadStatus, setPreloadStatus] = useState<OfflinePreloadStatus | null>(() => getCachedPreloadStatus());
  const [isConflictModalOpen, setIsConflictModalOpen] = useState<boolean>(false);
  const [isCloudAuthModalOpen, setIsCloudAuthModalOpen] = useState<boolean>(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [teachersVersion, setTeachersVersion] = useState<number>(0);
  const [checkingPendingTransfer, setCheckingPendingTransfer] = useState<boolean>(false);
  const [isSuperAdminSession, setIsSuperAdminSession] = useState<boolean>(() => {
    return sessionStorage.getItem('edugestor_superadmin_session') === 'true';
  });
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const [hasInitialRemoteStudentsLoad, setHasInitialRemoteStudentsLoad] = useState<boolean>(false);
  const [lastStudentsSyncError, setLastStudentsSyncError] = useState<string | null>(null);
  const [rbacDiagnostics, setRbacDiagnostics] = useState<RbacSyncDiagnostics | null>(() => getRbacSyncDiagnostics());
  const [isRepairingSync, setIsRepairingSync] = useState<boolean>(false);
  const isOnline = useOnlineStatus();
  const prevOnlineRef = React.useRef<boolean>(isOnline);
  const reconciledBootstrapUidRef = React.useRef<string | null>(null);
  const reconciledSchoolAccessKeyRef = React.useRef<string | null>(null);
  const consolidatedDuplicateTurmasRef = React.useRef<boolean>(false);
  const isRepairingSyncRef = React.useRef<boolean>(false);
  const lastFocusRecoveryRef = React.useRef<number>(0);

  const getLocalActiveTeachersContext = (): Teacher[] | undefined => {
    try {
      const raw = localStorage.getItem('edugestor_active_users');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore active users read warning
    }
    return mockAllTeachers;
  };

  // Hydrate students & student photos from IndexedDB offline vault on boot
  useEffect(() => {
    let active = true;
    loadStudentsFromOfflineVault().then(({ students: idbStudents }) => {
      if (!active || !idbStudents || idbStudents.length === 0) return;
      setStudents((prev) => {
        const merged = mergeStudentsWithVault(prev, idbStudents);
        studentsRef.current = merged;
        return merged;
      });
    });
    loadStudentPhotosFromVault().then((idbPhotos) => {
      if (!active || !idbPhotos) return;
      setStudentPhotos((prev) => {
        const next = { ...idbPhotos, ...prev };
        studentPhotosRef.current = next;
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Track Firebase Authentication state and wait for initial persistence restoration
  useEffect(() => {
    let mounted = true;
    void waitForAuthReady().then((restoredUser) => {
      if (!mounted) return;
      setFirebaseUser(restoredUser);
      setAuthReady(true);
    });
    const unsubscribeAuth = subscribeToAuthState((user) => {
      if (!mounted) return;
      setFirebaseUser(user);
      setAuthReady(true);
      if (user?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) {
        sessionStorage.setItem('edugestor_superadmin_session', 'true');
        setIsSuperAdminSession(true);
      }
    });
    return () => {
      mounted = false;
      unsubscribeAuth();
    };
  }, []);

  // Re-render header switcher when active users list updates and keep current profile synced
  useEffect(() => {
    const handleActiveUpdate = (e: Event) => {
      setTeachersVersion((v) => v + 1);
      const detail = (e as CustomEvent<Teacher[]>).detail;
      const activeList = Array.isArray(detail)
        ? detail
        : (() => {
            try {
              return JSON.parse(localStorage.getItem('edugestor_active_users') || '[]') as Teacher[];
            } catch {
              return [];
            }
          })();
      if (!Array.isArray(activeList) || activeList.length === 0) return;
      setTeacher((prev) => {
        if (!prev) return prev;
        const prevEmail = prev.email?.toLowerCase().trim();
        const match = activeList.find(
          (u) =>
            u.id === prev.id ||
            (prevEmail && u.email?.toLowerCase().trim() === prevEmail)
        );
        if (!match) return prev;
        const isBootstrapSelf =
          prevEmail === BOOTSTRAP_ADMIN_EMAIL && prev.id === 'dev_willian';
        if (isBootstrapSelf && match.role !== 'super-admin') return prev;
        const changed =
          match.role !== prev.role ||
          JSON.stringify(match.turmas || []) !== JSON.stringify(prev.turmas || []) ||
          JSON.stringify(match.disciplines || []) !== JSON.stringify(prev.disciplines || []) ||
          !belongsToSchool(match.school?.name, prev.school?.name) ||
          normalizeSchoolText(match.school?.diretoriaEnsino || '') !== normalizeSchoolText(prev.school?.diretoriaEnsino || '');
        if (!changed) return prev;
        const synced: Teacher = {
          ...prev,
          ...match,
          authUid: match.authUid || prev.authUid,
          status: 'approved',
        };
        if (localStorage.getItem('edugestor_teacher')) {
          localStorage.setItem('edugestor_teacher', JSON.stringify(synced));
        } else if (sessionStorage.getItem('edugestor_teacher')) {
          sessionStorage.setItem('edugestor_teacher', JSON.stringify(synced));
        }
        return synced;
      });
    };
    window.addEventListener('edugestor_active_users_updated', handleActiveUpdate);
    return () => window.removeEventListener('edugestor_active_users_updated', handleActiveUpdate);
  }, []);

  // Always setup auto-sync queue, conflict detection alert, & offline enqueue listener
  useEffect(() => {
    migratePermissionConflictsToQueue();
    const cleanupAutoSync = setupAutoSync((result) => {
      if (result.conflictsDetected > 0) {
        setIsConflictModalOpen(true);
      } else if (result.processed > 0) {
        console.log(`EduGestor: ${result.processed} operações offline sincronizadas com sucesso!`);
      }
    });
    const handleSyncEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ conflictsDetected?: number }>).detail;
      if (detail?.conflictsDetected && detail.conflictsDetected > 0) {
        setIsConflictModalOpen(true);
      }
    };
    window.addEventListener('edugestor_offline_queue_synced', handleSyncEvent);
    return () => {
      cleanupAutoSync();
      window.removeEventListener('edugestor_offline_queue_synced', handleSyncEvent);
    };
  }, []);

  useEffect(() => {
    const handleUpdateAvailable = () => {
      setUpdateAvailable(true);
    };
    window.addEventListener(APP_UPDATE_AVAILABLE_EVENT, handleUpdateAvailable);
    return () => window.removeEventListener(APP_UPDATE_AVAILABLE_EVENT, handleUpdateAvailable);
  }, []);

  // Automatically flush offline queue when real connectivity returns (offline -> online)
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!wasOnline && isOnline && firebaseUser?.emailVerified && teacher) {
      void flushOfflineQueue().then((res) => {
        if (res.conflictsDetected > 0) {
          setIsConflictModalOpen(true);
        }
      });
    }
  }, [isOnline, firebaseUser, teacher]);

  const refreshLocalPreloadMetrics = async (complete = false) => {
    try {
      const savedTurmas = JSON.parse(localStorage.getItem('edugestor_turmas') || '[]');
      const savedObs = JSON.parse(localStorage.getItem('edugestor_class_observations') || '[]');
      const savedGoals = JSON.parse(localStorage.getItem('edugestor_scoped_goals_v2') || '[]');
      const status = await buildOfflinePreloadSnapshot({
        studentsCount: studentsRef.current.length,
        turmasCount: Array.isArray(savedTurmas) ? savedTurmas.length : 0,
        observationsCount: Array.isArray(savedObs) ? savedObs.length : 0,
        goalsCount: Array.isArray(savedGoals) ? savedGoals.length : 0,
        complete,
      });
      setPreloadStatus(status);
    } catch {
      // ignore snapshot update warning
    }
  };

  const handlePreloadAllOffline = async () => {
    if (!teacher || !isNetworkOnline() || !isFirebaseReadyForSync()) {
      await refreshLocalPreloadMetrics(false);
      return;
    }
    const isAdminUser =
      ['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
      teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
      firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;

    setIsPreloadingOffline(true);
    try {
      const data = await preloadAllAllowedCollectionsFromFirestore(
        isAdminUser,
        teacher.school.name,
        Boolean(teacher.independentSchool)
      );
      if (data.students.length > 0) {
        const merged = mergeStudentsWithVault(studentsRef.current, data.students, getProtectedLocalStudentIds());
        studentsRef.current = merged;
        setStudents(merged);
        await saveStudentsToOfflineVault(merged);
      }
      if (data.turmas.length > 0) {
        const localTurmas: TurmaData[] = JSON.parse(localStorage.getItem('edugestor_turmas') || '[]');
        const remoteIds = new Set(data.turmas.map((rt) => rt.id).filter(Boolean));
        const keptLocal = localTurmas.filter(
          (lt) => lt?.id && !remoteIds.has(lt.id) && !belongsToSchool(lt.schoolName, teacher.school.name)
        );
        const mergedTurmas = deduplicateTurmas([...keptLocal, ...data.turmas]);
        safeSetLocalStorageJson('edugestor_turmas', mergedTurmas);
        window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: mergedTurmas }));
      }
      if (data.observations.length > 0) {
        const localObs: ClassObservation[] = JSON.parse(localStorage.getItem('edugestor_class_observations') || '[]');
        const oMap = new Map<string, ClassObservation>();
        for (const lo of localObs) if (lo?.id) oMap.set(lo.id, lo);
        for (const ro of data.observations) if (ro?.id) oMap.set(ro.id, ro);
        const mergedObs = Array.from(oMap.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        await saveClassObservationsToVault(mergedObs);
        window.dispatchEvent(new CustomEvent('edugestor_class_observations_updated', { detail: mergedObs }));
      }
      if (data.goals.length > 0) {
        const localGoals: ScopedGoalConfigDoc[] = JSON.parse(localStorage.getItem('edugestor_scoped_goals_v2') || '[]');
        const gMap = new Map<string, ScopedGoalConfigDoc>();
        for (const lg of localGoals) if (lg?.id) gMap.set(lg.id, lg);
        for (const rg of data.goals) if (rg?.id) gMap.set(rg.id, rg);
        const mergedGoals = Array.from(gMap.values());
        await saveGoalsToVault(mergedGoals);
        window.dispatchEvent(new CustomEvent('edugestor_goals_updated', { detail: mergedGoals }));
      }
      if (data.auditLogs.length > 0) {
        const localLogs: AuditLog[] = JSON.parse(localStorage.getItem('edugestor_audit_logs') || '[]');
        const lMap = new Map<string, AuditLog>();
        for (const ll of localLogs) if (ll?.id) lMap.set(ll.id, ll);
        for (const rl of data.auditLogs) if (rl?.id) lMap.set(rl.id, rl);
        const mergedLogs = Array.from(lMap.values())
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
          .slice(0, 500);
        safeSetLocalStorageJson('edugestor_audit_logs', mergedLogs);
        window.dispatchEvent(new CustomEvent('edugestor_audit_logs_updated', { detail: mergedLogs }));
      }
      if (data.studentPhotos) {
        const protectedPhotoIds = getProtectedLocalStudentPhotoIds();
        const prevPhotos = studentPhotosRef.current;
        const nextPhotos: Record<string, string> = { ...data.studentPhotos };
        for (const sid of protectedPhotoIds) {
          if (prevPhotos[sid]) {
            nextPhotos[sid] = prevPhotos[sid];
          } else {
            delete nextPhotos[sid];
          }
        }
        studentPhotosRef.current = nextPhotos;
        setStudentPhotos(nextPhotos);
        await saveStudentPhotosToVault(nextPhotos);
      }
      await refreshLocalPreloadMetrics(true);
    } catch (err) {
      console.warn('Aviso no pré-carregamento offline:', err);
      await refreshLocalPreloadMetrics(false);
    } finally {
      setIsPreloadingOffline(false);
    }
  };

  // Cloud Synchronization: Only subscribe to Firestore when Firebase Auth verified session AND approved RBAC profile are active
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !teacher) {
      return;
    }

    let isSubscribed = true;
    const unsubs: Array<() => void> = [];
    let hasSyncedMissingTeachers = false;
    let hasConsolidatedBootstrap = false;

    const isBootstrapUser = firebaseUser.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
    const isSimulatingOtherUser =
      isBootstrapUser &&
      teacher.id !== 'dev_willian' &&
      (teacher.email || '').toLowerCase().trim() !== BOOTSTRAP_ADMIN_EMAIL;

    const forceRevokedSignOut = async (reasonMsg: string) => {
      if (!isSubscribed || isBootstrapUser) return;
      isSubscribed = false;
      setSigningOutState(true);
      setTeacher(null);
      setIsSuperAdminSession(false);
      sessionStorage.removeItem('edugestor_superadmin_session');
      localStorage.removeItem('edugestor_teacher');
      sessionStorage.removeItem('edugestor_teacher');
      await signOutFirebase().catch(() => {});
      setSigningOutState(false);
      void appAlert(reasonMsg, { title: 'Acesso Revogado', tone: 'danger' });
    };

    const applyCanonicalSchoolToCurrentTeacher = (catalog?: ReturnType<typeof getSchoolDirectory>) => {
      if (!teacher?.school) return;
      const norm = normalizeLegacySchoolFields(teacher.school);
      const matched = findCanonicalSchoolByIdOrName({
        schoolId: teacher.schoolId,
        schoolName: norm.name,
        diretoriaEnsino: norm.diretoriaEnsino,
        catalog,
      });
      const finalName = matched?.name || norm.name || teacher.school.name;
      const finalDir = matched?.diretoriaEnsino || norm.diretoriaEnsino || teacher.school.diretoriaEnsino;
      const finalMun = matched?.municipio || norm.municipio || teacher.school.municipio || 'São Paulo';
      const finalId = matched?.id || (finalDir && finalName ? toSchoolSlug(finalDir, finalName) : teacher.schoolId);
      const diff =
        finalName !== teacher.school.name ||
        finalDir !== teacher.school.diretoriaEnsino ||
        finalMun !== teacher.school.municipio ||
        Boolean(finalId && finalId !== teacher.schoolId);
      if (diff) {
        const nextSelf: Teacher = {
          ...teacher,
          school: {
            name: finalName,
            diretoriaEnsino: finalDir,
            municipio: finalMun,
          },
          schoolId: finalId,
        };
        setTeacher(nextSelf);
        if (localStorage.getItem('edugestor_teacher')) {
          localStorage.setItem('edugestor_teacher', JSON.stringify(nextSelf));
        } else if (sessionStorage.getItem('edugestor_teacher')) {
          sessionStorage.setItem('edugestor_teacher', JSON.stringify(nextSelf));
        }
      }
    };

    const startCloudSync = async () => {
      setHasInitialRemoteStudentsLoad(false);
      setLastStudentsSyncError(null);

      if (isBootstrapUser && reconciledBootstrapUidRef.current !== firebaseUser.uid) {
        reconciledBootstrapUidRef.current = firebaseUser.uid;
        await reconcileLegacySchoolEntriesInFirestore(firebaseUser);
        if (!isSubscribed) return;
        applyCanonicalSchoolToCurrentTeacher();
      } else {
        const remoteSchools = await fetchSchoolsFromFirestore().catch(() => []);
        if (!isSubscribed) return;
        if (remoteSchools.length > 0) {
          const synced = syncSchoolDirectoryFromRemote(remoteSchools);
          applyCanonicalSchoolToCurrentTeacher(synced);
        }
      }

      // 1. Sync RBAC /users/{uid} FIRST before any protected Firestore listener or write fires
      const rbac = await syncAuthUserAccount(firebaseUser, teacher);
      if (!isSubscribed) return;
      setRbacDiagnostics(getRbacSyncDiagnostics());

      if (rbac && !isBootstrapUser && (rbac.status === 'revoked' || rbac.status === 'rejected')) {
        void forceRevokedSignOut(
          'Seu acesso institucional foi revogado ou bloqueado pela Direção da escola. Entre em contato com a gestão caso precise reativar.'
        );
        return;
      }

      if (rbac && !isSimulatingOtherUser) {
        const rbacIsApproved = isBootstrapUser || rbac.status === 'approved';
        const rbacTurmas = Array.isArray(rbac.turmas) ? rbac.turmas : teacher.turmas;
        const normRbacSchool = normalizeLegacySchoolFields({ name: rbac.schoolName });
        const matchedRbacCatalog = findCanonicalSchoolByIdOrName({
          schoolId: rbac.schoolId,
          schoolName: normRbacSchool.name,
          diretoriaEnsino: teacher.school?.diretoriaEnsino,
        });
        const resolvedRbacSchoolName = matchedRbacCatalog?.name || normRbacSchool.name;
        const resolvedRbacDir = matchedRbacCatalog?.diretoriaEnsino || teacher.school.diretoriaEnsino;
        const resolvedRbacId = matchedRbacCatalog?.id || rbac.schoolId || teacher.schoolId;

        const resolvedSchoolChanged = Boolean(
          !isBootstrapUser &&
          rbacIsApproved &&
          resolvedRbacSchoolName &&
          (
            !belongsToSchool(teacher.school.name, resolvedRbacSchoolName) ||
            normalizeSchoolText(resolvedRbacDir) !== normalizeSchoolText(teacher.school.diretoriaEnsino) ||
            (resolvedRbacId && resolvedRbacId !== teacher.schoolId)
          )
        );
        const nextTurmas = isBootstrapUser
          ? teacher.turmas
          : rbacIsApproved && Array.isArray(rbac.turmas)
            ? rbacTurmas
            : teacher.turmas;

        const turmasChanged = JSON.stringify(nextTurmas) !== JSON.stringify(teacher.turmas);
        const roleChanged = !isBootstrapUser && rbacIsApproved && rbac.role && rbac.role !== teacher.role;
        const authUidChanged = teacher.authUid !== firebaseUser.uid;
        const statusNeedsSync = rbacIsApproved && teacher.status !== 'approved';
        const independentChanged = !isBootstrapUser && rbacIsApproved && Boolean(rbac.independentSchool) !== Boolean(teacher.independentSchool);

        if (authUidChanged || turmasChanged || roleChanged || resolvedSchoolChanged || statusNeedsSync || independentChanged) {
          let nextSchool = teacher.school;
          if (resolvedSchoolChanged && resolvedRbacSchoolName) {
            nextSchool = {
              name: resolvedRbacSchoolName,
              diretoriaEnsino: resolvedRbacDir,
              municipio: matchedRbacCatalog?.municipio || teacher.school.municipio,
            };
          }
          const updatedSelf: Teacher = {
            ...teacher,
            authUid: firebaseUser.uid,
            role: isBootstrapUser ? teacher.role : (rbacIsApproved && rbac.role ? rbac.role : teacher.role),
            turmas: nextTurmas,
            status: rbacIsApproved ? 'approved' : teacher.status,
            school: nextSchool,
            schoolId: resolvedSchoolChanged ? resolvedRbacId : teacher.schoolId,
            independentSchool: !isBootstrapUser && rbacIsApproved ? rbac.independentSchool : teacher.independentSchool,
          };
          setTeacher(updatedSelf);
          if (localStorage.getItem('edugestor_teacher')) {
            localStorage.setItem('edugestor_teacher', JSON.stringify(updatedSelf));
          } else if (sessionStorage.getItem('edugestor_teacher')) {
            sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedSelf));
          }
          if (turmasChanged || roleChanged || resolvedSchoolChanged || statusNeedsSync) {
            return;
          }
        }
      }

      // Always subscribe to public school directory (only requires verified Google email)
      unsubs.push(
        subscribeToSchools((remoteSchools) => {
          if (!isSubscribed || remoteSchools.length === 0) return;
          const synced = syncSchoolDirectoryFromRemote(remoteSchools);
          applyCanonicalSchoolToCurrentTeacher(synced);
        })
      );

      // Gate protected collections on approved RBAC status (or bootstrap admin)
      const isApprovedCloudUser = isBootstrapUser || rbac?.status === 'approved';
      if (!isApprovedCloudUser) {
        const emailLower = firebaseUser.email!.toLowerCase().trim();
        let promoted = false;
        unsubs.push(
          subscribeToOwnRbacStatus(firebaseUser.uid, emailLower, () => {
            if (!isSubscribed || promoted) return;
            promoted = true;
            void startCloudSync();
          })
        );
        return;
      }

      if (!isBootstrapUser && !isSimulatingOtherUser) {
        unsubs.push(
          subscribeToApprovedUserDoc(firebaseUser.uid, (liveUserDoc) => {
            if (!isSubscribed) return;
            if (liveUserDoc.status === 'revoked' || liveUserDoc.status === 'rejected') {
              void forceRevokedSignOut(
                'Seu acesso institucional foi revogado ou bloqueado pela Direção da escola. Entre em contato com a gestão caso precise reativar.'
              );
              return;
            }
            if (liveUserDoc.status !== 'approved') return;
            const liveTurmas = Array.isArray(liveUserDoc.turmas) ? liveUserDoc.turmas : teacher.turmas;
            const normLiveSchool = normalizeLegacySchoolFields({ name: liveUserDoc.schoolName });
            const matchedLive = findCanonicalSchoolByIdOrName({
              schoolId: liveUserDoc.schoolId,
              schoolName: normLiveSchool.name,
              diretoriaEnsino: teacher.school?.diretoriaEnsino,
            });
            const resolvedName = matchedLive?.name || normLiveSchool.name || teacher.school.name;
            const resolvedDir = matchedLive?.diretoriaEnsino || teacher.school.diretoriaEnsino;
            const resolvedId = matchedLive?.id || liveUserDoc.schoolId || teacher.schoolId;
            const turmasDiff = JSON.stringify(liveTurmas) !== JSON.stringify(teacher.turmas);
            const roleDiff = Boolean(liveUserDoc.role && liveUserDoc.role !== teacher.role);
            const schoolDiff = Boolean(
              resolvedName &&
              (!belongsToSchool(teacher.school.name, resolvedName) ||
                normalizeSchoolText(resolvedDir) !== normalizeSchoolText(teacher.school.diretoriaEnsino) ||
                (resolvedId && resolvedId !== teacher.schoolId))
            );
            const indepDiff = Boolean(liveUserDoc.independentSchool) !== Boolean(teacher.independentSchool);
            if (turmasDiff || roleDiff || schoolDiff || indepDiff) {
              const updatedLive: Teacher = {
                ...teacher,
                role: liveUserDoc.role || teacher.role,
                turmas: liveTurmas,
                independentSchool: liveUserDoc.independentSchool,
                school: schoolDiff
                  ? {
                      name: resolvedName,
                      diretoriaEnsino: resolvedDir,
                      municipio: matchedLive?.municipio || teacher.school.municipio,
                    }
                  : teacher.school,
                schoolId: schoolDiff ? resolvedId : teacher.schoolId,
              };
              setTeacher(updatedLive);
              if (localStorage.getItem('edugestor_teacher')) {
                localStorage.setItem('edugestor_teacher', JSON.stringify(updatedLive));
              } else if (sessionStorage.getItem('edugestor_teacher')) {
                sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedLive));
              }
            }
          })
        );
      }

      const effectiveRole = isBootstrapUser ? teacher.role : (rbac?.role || teacher.role);
      const isAdminUser =
        ['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(effectiveRole) ||
        teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
        isBootstrapUser;
      const isIndependentFounder = !isAdminUser && Boolean(rbac?.independentSchool ?? teacher.independentSchool);
      const isSuperCloudUser = effectiveRole === 'super-admin' || isBootstrapUser;
      const activeCloudSchoolName = canonicalizeSchoolName(
        isBootstrapUser ? teacher.school.name : (rbac?.schoolName || teacher.school.name)
      );

      if (!isBootstrapUser && (isAdminUser || isIndependentFounder) && activeCloudSchoolName) {
        const reconcileKey = `${firebaseUser.uid}::${activeCloudSchoolName}`;
        if (reconciledSchoolAccessKeyRef.current !== reconcileKey) {
          reconciledSchoolAccessKeyRef.current = reconcileKey;
          void reconcileSchoolAccessInFirestore({
            targetSchoolName: activeCloudSchoolName,
            syncUsersDocs: isAdminUser,
            preferContextOverRemote: false,
          }).catch(() => {});
        }
      }

      flushOfflineQueue()
        .then((res) => {
          if (res.conflictsDetected > 0 && isSubscribed) {
            setIsConflictModalOpen(true);
          }
        })
        .catch((err) => console.warn('Auto-flush falhou:', err));
      void handlePreloadAllOffline();

      // 2. Subscribe to Students collection
      unsubs.push(
        subscribeToStudents(
          (remoteStudents) => {
            if (!isSubscribed) return;
            setHasInitialRemoteStudentsLoad(true);
            setLastStudentsSyncError(null);
            setRbacDiagnostics(getRbacSyncDiagnostics());
            if (remoteStudents.length > 0) {
              setStudents((prev) => {
                const merged = mergeStudentsWithVault(prev, remoteStudents, getProtectedLocalStudentIds());
                void saveStudentsToOfflineVault(merged);
                return merged;
              });
            } else if (isAdminUser) {
              const currentSaved = localStorage.getItem('edugestor_students');
              const toSeed: Student[] = currentSaved ? JSON.parse(currentSaved) : mockStudents;
              if (toSeed && toSeed.length > 0) {
                batchSyncStudents(toSeed, getLocalActiveTeachersContext()).catch(() => {
                  enqueueOfflineOperation('batch_sync', toSeed, 'Carga inicial de estudantes');
                });
              }
            }
          },
          (err) => {
            console.warn('Firestore students listener warning:', err.message);
            if (!isSubscribed) return;
            setHasInitialRemoteStudentsLoad(true);
            setLastStudentsSyncError(err.message);
            setRbacDiagnostics(getRbacSyncDiagnostics());
          },
          {
            isAdminOrFounder: isAdminUser || isIndependentFounder,
            isSuperAdmin: isSuperCloudUser,
            schoolName: activeCloudSchoolName,
          }
        )
      );

      // 3. Subscribe to Teachers collection
      unsubs.push(
        subscribeToTeachers(
          (remoteTeachers) => {
            if (!isSubscribed) return;
            if (remoteTeachers.length > 0) {
              if (
                isBootstrapUser &&
                !hasConsolidatedBootstrap &&
                remoteTeachers.filter((t) => t.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL).length > 1
              ) {
                hasConsolidatedBootstrap = true;
                void consolidateBootstrapAdminDocsInFirestore(firebaseUser);
              }

              const remoteActive = remoteTeachers.filter(
                (t) => t.status !== 'revoked' && t.status !== 'rejected' && t.status !== 'pending'
              );
              const remoteRevoked = remoteTeachers.filter((t) => t.status === 'revoked');
              const remotePending = remoteTeachers.filter((t) => t.status === 'pending');

              if (remoteActive.length > 0 || isAdminUser) {
                try {
                  const savedActive = localStorage.getItem('edugestor_active_users');
                  const tombstones = getDeletedAccountTombstones();
                  const localActive: Teacher[] = (savedActive ? JSON.parse(savedActive) : mockAllTeachers).filter(
                    (l: Teacher) => !isTeacherTombstoned(l, tombstones)
                  );
                  const revokedEmails = new Set(remoteRevoked.map((r) => r.email?.toLowerCase().trim()).filter(Boolean));
                  const pendingEmails = new Set(remotePending.map((r) => r.email?.toLowerCase().trim()).filter(Boolean));
                  const remoteApprovedEmails = new Set(remoteActive.map((r) => r.email?.toLowerCase().trim()).filter(Boolean));

                  // Propagate locally-approved teachers missing from Firestore when an admin is online
                  // Never overwrite teachers that are currently pending or revoked in Firestore
                  let needsCloudApprovalSync: Teacher[] = [];
                  if (isAdminUser && !hasSyncedMissingTeachers) {
                    hasSyncedMissingTeachers = true;
                    needsCloudApprovalSync = localActive.filter((l) => {
                      const lEmail = l.email?.toLowerCase().trim();
                      return Boolean(
                        lEmail &&
                        !isTeacherTombstoned(l, tombstones) &&
                        !remoteApprovedEmails.has(lEmail) &&
                        !revokedEmails.has(lEmail) &&
                        !pendingEmails.has(lEmail) &&
                        l.status !== 'revoked' &&
                        l.status !== 'rejected' &&
                        l.status !== 'pending'
                      );
                    });
                    if (needsCloudApprovalSync.length > 0) {
                      batchSyncTeachers(needsCloudApprovalSync).catch(() => {});
                    }
                  }

                  const mergedActive = deduplicateTeachers([
                    ...remoteActive,
                    ...needsCloudApprovalSync,
                    ...localActive.filter((l) => {
                      const lEmail = l.email?.toLowerCase().trim();
                      if (isTeacherTombstoned(l, tombstones)) return false;
                      if (lEmail && (revokedEmails.has(lEmail) || pendingEmails.has(lEmail))) return false;
                      if (!isAdminUser) return true;
                      if (isBootstrapUser) return false;
                      return Boolean(activeCloudSchoolName && !belongsToSchool(l.school?.name, activeCloudSchoolName));
                    }),
                  ]);
                  localStorage.setItem('edugestor_active_users', JSON.stringify(mergedActive));
                  window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: mergedActive }));

                  // Keep current user's live session synced if an admin updated their turmas, role, or transferred their school
                  const currentEmailLower = (teacher.email || firebaseUser.email || '').toLowerCase().trim();
                  const remoteSelf = deduplicateTeachers(remoteActive).find(
                    (r) => r.email?.toLowerCase().trim() === currentEmailLower
                  );
                  if (remoteSelf && !isBootstrapUser) {
                    const selfChanged =
                      remoteSelf.role !== teacher.role ||
                      JSON.stringify(remoteSelf.turmas || []) !== JSON.stringify(teacher.turmas || []) ||
                      !belongsToSchool(remoteSelf.school?.name, teacher.school?.name) ||
                      normalizeSchoolText(remoteSelf.school?.diretoriaEnsino || '') !== normalizeSchoolText(teacher.school?.diretoriaEnsino || '') ||
                      (remoteSelf.schoolId && remoteSelf.schoolId !== teacher.schoolId) ||
                      Boolean(remoteSelf.independentSchool) !== Boolean(teacher.independentSchool);
                    if (selfChanged) {
                      const syncedSelf: Teacher = {
                        ...teacher,
                        ...remoteSelf,
                        authUid: firebaseUser.uid,
                        status: 'approved',
                      };
                      setTeacher(syncedSelf);
                      if (localStorage.getItem('edugestor_teacher')) {
                        localStorage.setItem('edugestor_teacher', JSON.stringify(syncedSelf));
                      } else if (sessionStorage.getItem('edugestor_teacher')) {
                        sessionStorage.setItem('edugestor_teacher', JSON.stringify(syncedSelf));
                      }
                      void syncAuthUserAccount(firebaseUser, syncedSelf).then(() => {
                        if (isSubscribed) setRbacDiagnostics(getRbacSyncDiagnostics());
                      });
                    }
                  }
                } catch (e) {
                  console.warn('Merge active teachers error:', e);
                }
              }

              if (remoteRevoked.length > 0 || isAdminUser) {
                try {
                  const savedRevoked = localStorage.getItem('edugestor_revoked_users');
                  const localRevoked: Teacher[] = savedRevoked ? JSON.parse(savedRevoked) : [];
                  const mergedRevoked = deduplicateTeachers([
                    ...remoteRevoked,
                    ...localRevoked.filter((l) => {
                      if (!isAdminUser) return true;
                      if (isBootstrapUser) return false;
                      return Boolean(activeCloudSchoolName && !belongsToSchool(l.school?.name, activeCloudSchoolName));
                    }),
                  ]);
                  localStorage.setItem('edugestor_revoked_users', JSON.stringify(mergedRevoked));
                  window.dispatchEvent(new CustomEvent('edugestor_revoked_users_updated', { detail: mergedRevoked }));
                  const currentEmailLower = (teacher.email || firebaseUser.email || '').toLowerCase().trim();
                  if (
                    currentEmailLower &&
                    !isBootstrapUser &&
                    mergedRevoked.some((r) => r.email?.toLowerCase().trim() === currentEmailLower)
                  ) {
                    void forceRevokedSignOut(
                      'Seu acesso institucional foi revogado pela Direção da escola. Entre em contato com a gestão caso precise reativar.'
                    );
                  }
                } catch (e) {
                  console.warn('Merge revoked teachers error:', e);
                }
              }

              if (remotePending.length > 0 || isAdminUser) {
                try {
                  const savedPending = localStorage.getItem('edugestor_pending_users');
                  const localPending: Teacher[] = savedPending ? JSON.parse(savedPending) : [];
                  const mergedPending = deduplicateTeachers([
                    ...remotePending,
                    ...localPending.filter((l) => {
                      if (!isAdminUser) return true;
                      if (isBootstrapUser) return false;
                      return Boolean(activeCloudSchoolName && !belongsToSchool(l.school?.name, activeCloudSchoolName));
                    }),
                  ]);
                  localStorage.setItem('edugestor_pending_users', JSON.stringify(mergedPending));
                  window.dispatchEvent(new CustomEvent('edugestor_pending_users_updated', { detail: mergedPending }));
                } catch (e) {
                  console.warn('Merge pending teachers error:', e);
                }
              }
            } else if (isAdminUser) {
              const savedActive = localStorage.getItem('edugestor_active_users');
              const toSeed: Teacher[] = savedActive ? JSON.parse(savedActive) : mockAllTeachers;
              if (toSeed.length > 0) {
                batchSyncTeachers(toSeed).catch(() => {
                  enqueueOfflineOperation('batch_sync_teachers', toSeed, 'Carga inicial de professores');
                });
              }
            }
          },
          isAdminUser,
          (err) => console.warn('Firestore teachers listener warning:', err.message)
        )
      );

      // 4. Subscribe to Turmas collection
      unsubs.push(
        subscribeToTurmas(
          (remoteTurmas) => {
            if (!isSubscribed) return;
            if (remoteTurmas.length > 0) {
              try {
                if ((isAdminUser || isSuperCloudUser) && !consolidatedDuplicateTurmasRef.current) {
                  const consolidationCheck = consolidateDuplicateTurmas(remoteTurmas);
                  if (consolidationCheck.duplicateIds.length > 0) {
                    consolidatedDuplicateTurmasRef.current = true;
                    void consolidateDuplicateTurmasInFirestore(remoteTurmas, getLocalActiveTeachersContext()).catch(() => {});
                  }
                }
                const savedTurmas = localStorage.getItem('edugestor_turmas');
                const localTurmas: TurmaData[] = savedTurmas ? JSON.parse(savedTurmas) : [];
                const remoteTurmaIds = new Set(remoteTurmas.map((rt) => rt.id).filter(Boolean));
                const localToKeep = localTurmas.filter((lt) => {
                  if (!lt?.id) return false;
                  if (remoteTurmaIds.has(lt.id)) return false;
                  if (isSuperCloudUser) return false;
                  return Boolean(activeCloudSchoolName && !belongsToSchool(lt.schoolName, activeCloudSchoolName));
                });
                const mergedTurmas = deduplicateTurmas([...localToKeep, ...remoteTurmas]);
                localStorage.setItem('edugestor_turmas', JSON.stringify(mergedTurmas));
                window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: mergedTurmas }));
              } catch (e) {
                console.warn('Merge turmas error:', e);
              }
            } else if (isAdminUser) {
              const savedTurmas = localStorage.getItem('edugestor_turmas');
              if (savedTurmas) {
                const parsedTurmas: TurmaData[] = deduplicateTurmas(JSON.parse(savedTurmas));
                if (parsedTurmas.length > 0) {
                  batchSyncTurmas(parsedTurmas, getLocalActiveTeachersContext()).catch(() => {
                    enqueueOfflineOperation('batch_sync_turmas', parsedTurmas, 'Carga inicial de turmas');
                  });
                }
              }
            }
          },
          (err) => console.warn('Firestore turmas listener warning:', err.message),
          activeCloudSchoolName
        )
      );

      // 5. Subscribe to AuditLogs collection (Append-only)
      unsubs.push(
        subscribeToAuditLogs(
          (remoteLogs) => {
            if (!isSubscribed) return;
            if (remoteLogs.length > 0) {
              try {
                const savedLogs = localStorage.getItem('edugestor_audit_logs');
                const localLogs: AuditLog[] = savedLogs ? JSON.parse(savedLogs) : [];
                const logMap = new Map<string, AuditLog>();
                for (const ll of localLogs) {
                  if (ll?.id) logMap.set(ll.id, ll);
                }
                for (const rl of remoteLogs) {
                  if (rl?.id) logMap.set(rl.id, rl);
                }
                const mergedLogs = Array.from(logMap.values())
                  .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                  .slice(0, 500);
                localStorage.setItem('edugestor_audit_logs', JSON.stringify(mergedLogs));
                window.dispatchEvent(new CustomEvent('edugestor_audit_logs_updated', { detail: mergedLogs }));
              } catch (e) {
                console.warn('Merge audit logs error:', e);
              }
            } else {
              const savedLogs = localStorage.getItem('edugestor_audit_logs');
              if (savedLogs) {
                const localLogs: AuditLog[] = JSON.parse(savedLogs);
                if (localLogs.length > 0) {
                  batchSyncAuditLogs(localLogs).catch(() => {});
                }
              }
            }
          },
          isAdminUser,
          (err) => console.warn('Firestore auditLogs listener warning:', err.message)
        )
      );

      // 6. Subscribe to Class Observations (Conselho / Turma)
      unsubs.push(
        subscribeToClassObservations(
          (remoteObs) => {
            if (!isSubscribed) return;
            if (remoteObs.length > 0) {
              try {
                const localObs: ClassObservation[] = JSON.parse(localStorage.getItem('edugestor_class_observations') || '[]');
                const obsMap = new Map<string, ClassObservation>();
                for (const lo of localObs) if (lo?.id) obsMap.set(lo.id, lo);
                for (const ro of remoteObs) if (ro?.id) obsMap.set(ro.id, ro);
                const mergedObs = Array.from(obsMap.values()).sort(
                  (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
                );
                void saveClassObservationsToVault(mergedObs);
                window.dispatchEvent(new CustomEvent('edugestor_class_observations_updated', { detail: mergedObs }));
              } catch (e) {
                console.warn('Merge classObservations error:', e);
              }
            } else if (isAdminUser) {
              const savedObs = localStorage.getItem('edugestor_class_observations');
              if (savedObs) {
                const parsedObs: ClassObservation[] = JSON.parse(savedObs);
                if (parsedObs.length > 0) {
                  batchSyncClassObservations(parsedObs, getLocalActiveTeachersContext()).catch(() => {});
                }
              }
            }
          },
          (err) => console.warn('Firestore classObservations listener warning:', err.message),
          {
            isAdminOrFounder: isAdminUser || isIndependentFounder,
            isSuperAdmin: isSuperCloudUser,
            schoolName: activeCloudSchoolName,
          }
        )
      );

      // 7. Subscribe to Platform Goals (Metas)
      unsubs.push(
        subscribeToPlatformGoals(
          activeCloudSchoolName,
          (remoteGoals) => {
            if (!isSubscribed) return;
            if (remoteGoals.length > 0) {
              try {
                const localGoals: ScopedGoalConfigDoc[] = JSON.parse(localStorage.getItem('edugestor_scoped_goals_v2') || '[]');
                const gMap = new Map<string, ScopedGoalConfigDoc>();
                for (const lg of localGoals) if (lg?.id) gMap.set(lg.id, lg);
                for (const rg of remoteGoals) if (rg?.id) gMap.set(rg.id, rg);
                const mergedGoals = Array.from(gMap.values());
                void saveGoalsToVault(mergedGoals);
                window.dispatchEvent(new CustomEvent('edugestor_goals_updated', { detail: mergedGoals }));
              } catch (e) {
                console.warn('Merge platformGoals error:', e);
              }
            } else if (isAdminUser) {
              const savedGoals = localStorage.getItem('edugestor_scoped_goals_v2');
              if (savedGoals) {
                const parsedGoals: ScopedGoalConfigDoc[] = JSON.parse(savedGoals);
                if (parsedGoals.length > 0) {
                  const enriched = parsedGoals.map((g) => ({ ...g, schoolName: g.schoolName || teacher.school.name }));
                  batchSyncPlatformGoals(enriched).catch(() => {});
                }
              }
            }
          },
          (err) => console.warn('Firestore platformGoals listener warning:', err.message)
        )
      );

      // 8. Subscribe to Student Photos
      unsubs.push(
        subscribeToStudentPhotos(
          activeCloudSchoolName,
          (remotePhotos) => {
            if (!isSubscribed) return;
            const protectedPhotoIds = getProtectedLocalStudentPhotoIds();
            setStudentPhotos((prev) => {
              const next: Record<string, string> = { ...remotePhotos };
              for (const sid of protectedPhotoIds) {
                if (prev[sid]) {
                  next[sid] = prev[sid];
                } else {
                  delete next[sid];
                }
              }
              studentPhotosRef.current = next;
              void saveStudentPhotosToVault(next);
              return next;
            });
          },
          (err) => console.warn('Firestore studentPhotos listener warning:', err.message)
        )
      );
    };

    void startCloudSync();

    return () => {
      isSubscribed = false;
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // ignore unsubscribe cleanup error
        }
      }
    };
  }, [firebaseUser, teacher?.id, teacher?.role, teacher?.email, teacher?.school?.name, teacher?.status, JSON.stringify(teacher?.turmas || [])]);

  const handleLinkCloudAuth = () => {
    setIsCloudAuthModalOpen(true);
  };

  const handleForceSync = async () => {
    const reachable = await probeRealConnectivity(true);
    if (!reachable || !isNetworkOnline()) {
      return;
    }
    if (!isFirebaseReadyForSync()) {
      setIsCloudAuthModalOpen(true);
      return;
    }
    setIsSyncing(true);
    const isAdminUser =
      teacher &&
      (['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
        teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL);
    const isIndependentFounder = Boolean(teacher && !isAdminUser && teacher.independentSchool);
    const teachersCtx = getLocalActiveTeachersContext();
    const scopedStudents =
      teacher?.role === 'professor' && !isAdminUser && !isIndependentFounder
        ? students.filter((s) => belongsToSchool(s.schoolName, teacher.school.name) && teacherHasTurma(teacher.turmas, s.turma))
        : students;
    try {
      await flushOfflineQueue();
      if (scopedStudents.length > 0) {
        await batchSyncStudents(scopedStudents, teachersCtx);
      }
      if (isAdminUser) {
        const savedActive = localStorage.getItem('edugestor_active_users');
        if (savedActive) {
          await batchSyncTeachers(JSON.parse(savedActive));
        }
        const savedTurmas = localStorage.getItem('edugestor_turmas');
        if (savedTurmas) {
          await batchSyncTurmas(JSON.parse(savedTurmas), teachersCtx);
        }
      }
      if ((isAdminUser || isIndependentFounder) && teacher?.school?.name) {
        await reconcileSchoolAccessInFirestore({
          targetSchoolName: teacher.school.name,
          syncUsersDocs: false,
          preferContextOverRemote: false,
        }).catch(() => {});
      }
      const savedLogs = localStorage.getItem('edugestor_audit_logs');
      if (savedLogs) {
        await batchSyncAuditLogs(JSON.parse(savedLogs));
      }
    } catch (err) {
      console.warn('Sync error:', err);
      if (scopedStudents.length > 0) {
        enqueueOfflineOperation('batch_sync', scopedStudents, 'Sincronização forçada');
      }
    } finally {
      setTimeout(() => setIsSyncing(false), 800);
    }
  };

  const handleRepairAccessSync = async (options?: { silent?: boolean }) => {
    if (isRepairingSyncRef.current || !teacher) return;
    const reachable = await probeRealConnectivity(true);
    if (!reachable || !isNetworkOnline()) {
      if (!options?.silent) {
        void appAlert(
          'Sem conexão com a internet no momento. Verifique o sinal e tente sincronizar novamente.',
          { title: 'Conexão Indisponível', tone: 'warning' }
        );
      }
      return;
    }
    if (!firebaseUser || !firebaseUser.emailVerified) {
      if (!options?.silent) {
        setIsCloudAuthModalOpen(true);
      }
      return;
    }

    isRepairingSyncRef.current = true;
    setIsRepairingSync(true);
    try {
      const isBootstrapUser = firebaseUser.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
      const isSimulatingOtherUser =
        isBootstrapUser &&
        teacher.id !== 'dev_willian' &&
        (teacher.email || '').toLowerCase().trim() !== BOOTSTRAP_ADMIN_EMAIL;

      const rbac = await syncAuthUserAccount(firebaseUser, teacher);
      const nextDiag = getRbacSyncDiagnostics();
      setRbacDiagnostics(nextDiag);

      let activeTeacher = teacher;
      if (rbac && !isBootstrapUser && !isSimulatingOtherUser) {
        const rbacIsApproved = rbac.status === 'approved';
        const normRbacSchool = normalizeLegacySchoolFields({ name: rbac.schoolName });
        const matchedRbacCatalog = findCanonicalSchoolByIdOrName({
          schoolId: rbac.schoolId,
          schoolName: normRbacSchool.name,
          diretoriaEnsino: teacher.school?.diretoriaEnsino,
        });
        const resolvedRbacSchoolName = matchedRbacCatalog?.name || normRbacSchool.name || teacher.school.name;
        const resolvedRbacDir = matchedRbacCatalog?.diretoriaEnsino || teacher.school.diretoriaEnsino;
        const resolvedRbacId = matchedRbacCatalog?.id || rbac.schoolId || teacher.schoolId;
        const nextTurmas = rbacIsApproved && Array.isArray(rbac.turmas) ? rbac.turmas : teacher.turmas;
        const changed =
          teacher.authUid !== firebaseUser.uid ||
          JSON.stringify(nextTurmas) !== JSON.stringify(teacher.turmas) ||
          (rbacIsApproved && rbac.role && rbac.role !== teacher.role) ||
          !belongsToSchool(teacher.school.name, resolvedRbacSchoolName) ||
          (rbacIsApproved && teacher.status !== 'approved');

        if (changed) {
          activeTeacher = {
            ...teacher,
            authUid: firebaseUser.uid,
            role: rbacIsApproved && rbac.role ? rbac.role : teacher.role,
            turmas: nextTurmas,
            status: rbacIsApproved ? 'approved' : teacher.status,
            school: {
              name: resolvedRbacSchoolName,
              diretoriaEnsino: resolvedRbacDir,
              municipio: matchedRbacCatalog?.municipio || teacher.school.municipio,
            },
            schoolId: resolvedRbacId,
            independentSchool: rbacIsApproved ? rbac.independentSchool : teacher.independentSchool,
          };
          setTeacher(activeTeacher);
          if (localStorage.getItem('edugestor_teacher')) {
            localStorage.setItem('edugestor_teacher', JSON.stringify(activeTeacher));
          } else if (sessionStorage.getItem('edugestor_teacher')) {
            sessionStorage.setItem('edugestor_teacher', JSON.stringify(activeTeacher));
          }
        }
      }

      await flushOfflineQueue().catch(() => {});
      await retryPermissionDeniedConflicts().catch(() => {});
      await handlePreloadAllOffline();

      const updatedDiag = getRbacSyncDiagnostics();
      setRbacDiagnostics(updatedDiag);
      setHasInitialRemoteStudentsLoad(true);
      setLastStudentsSyncError(updatedDiag.error || null);

      if (!options?.silent) {
        const isProf = activeTeacher.role === 'professor' && !activeTeacher.independentSchool && !isBootstrapUser;
        const matchedCount = studentsRef.current.filter((s) => {
          const sameSchool = isBootstrapUser || belongsToSchool(s.schoolName, activeTeacher.school.name);
          if (!sameSchool) return false;
          return isProf ? teacherHasTurma(activeTeacher.turmas, s.turma) : true;
        }).length;

        if (updatedDiag.error) {
          void appAlert(
            `Não foi possível concluir a sincronização na nuvem: ${updatedDiag.error}`,
            { title: 'Erro de Sincronização', tone: 'danger' }
          );
        } else {
          const turmasText =
            activeTeacher.turmas && activeTeacher.turmas.length > 0
              ? activeTeacher.turmas.join(', ')
              : 'Nenhuma turma atribuída';
          void appAlert(
            `Sincronização concluída em ${activeTeacher.school.name}.\nTurmas na nuvem: ${turmasText}.\nProntuários visíveis: ${matchedCount}.`,
            {
              title: matchedCount > 0 ? 'Turmas Sincronizadas' : 'Diagnóstico da Sessão',
              tone: matchedCount > 0 ? 'success' : 'info',
            }
          );
        }
      }
    } catch (err: any) {
      const msg = err?.message || 'Erro inesperado ao sincronizar sessão.';
      setLastStudentsSyncError(msg);
      if (!options?.silent) {
        void appAlert(msg, { title: 'Falha na Sincronização', tone: 'danger' });
      }
    } finally {
      isRepairingSyncRef.current = false;
      setIsRepairingSync(false);
    }
  };

  useEffect(() => {
    if (!firebaseUser?.emailVerified || !teacher || !isOnline) return;
    const isProfMissingData =
      teacher.role === 'professor' &&
      !teacher.independentSchool &&
      teacher.email?.toLowerCase().trim() !== BOOTSTRAP_ADMIN_EMAIL &&
      (teacher.turmas?.length || 0) > 0 &&
      students.filter(
        (s) => belongsToSchool(s.schoolName, teacher.school.name) && teacherHasTurma(teacher.turmas, s.turma)
      ).length === 0;

    const needsImmediateRecovery = Boolean(lastStudentsSyncError || rbacDiagnostics?.error || isProfMissingData);
    const cooldownMs = needsImmediateRecovery ? 10_000 : 25_000;

    const triggerFocusRecovery = () => {
      const now = Date.now();
      if (now - lastFocusRecoveryRef.current < cooldownMs) return;
      lastFocusRecoveryRef.current = now;
      void handleRepairAccessSync({ silent: true });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerFocusRecovery();
      }
    };

    const syncLocalStudentsFromStorage = () => {
      try {
        const raw = localStorage.getItem('edugestor_students');
        if (!raw) return;
        const parsed = JSON.parse(raw) as Student[];
        if (!Array.isArray(parsed)) return;
        setStudents((prev) => mergeStudentsWithVault(parsed, prev, getProtectedLocalStudentIds()));
      } catch {
        // ignore parse error
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('edugestor_cross_tab_sync');
        channel.onmessage = (ev) => {
          const kind = ev?.data?.type;
          if (kind === 'students_updated') {
            syncLocalStudentsFromStorage();
          } else if (kind === 'turmas_updated') {
            try {
              const rawT = localStorage.getItem('edugestor_turmas');
              if (rawT) window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: JSON.parse(rawT) }));
            } catch {
              // ignore
            }
          } else if (kind === 'teachers_updated') {
            try {
              const rawU = localStorage.getItem('edugestor_active_users');
              if (rawU) window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: JSON.parse(rawU) }));
            } catch {
              // ignore
            }
          }
        };
      } catch {
        channel = null;
      }
    }

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'edugestor_students' || e.key === 'edugestor_students_backup') {
        syncLocalStudentsFromStorage();
      } else if (e.key === 'edugestor_turmas' && e.newValue) {
        try {
          window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: JSON.parse(e.newValue) }));
        } catch {
          // ignore
        }
      } else if (e.key === 'edugestor_active_users' && e.newValue) {
        try {
          window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: JSON.parse(e.newValue) }));
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('focus', triggerFocusRecovery);
    window.addEventListener('online', triggerFocusRecovery);
    window.addEventListener('edugestor_rbac_refresh_requested', triggerFocusRecovery);
    window.addEventListener('storage', handleStorageChange);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', triggerFocusRecovery);
      window.removeEventListener('online', triggerFocusRecovery);
      window.removeEventListener('edugestor_rbac_refresh_requested', triggerFocusRecovery);
      window.removeEventListener('storage', handleStorageChange);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
      }
    };
  }, [firebaseUser, teacher, isOnline, lastStudentsSyncError, rbacDiagnostics?.error, students.length]);


  // Sync state to localstorage
  useEffect(() => {
    localStorage.setItem('edugestor_dark_mode', String(darkMode));
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Handle student selection and sync changes
  const handleSelectStudent = (student: Student | null) => {
    if (student) {
      const fresh = students.find(s => s.id === student.id) || student;
      setSelectedStudent(fresh);
    } else {
      setSelectedStudent(null);
    }
  };

  const handleOpenFastObserve = (student: Student) => {
    handleSelectStudent(student);
    setView('registro-rapido');
  };

  // Safe students state updater to update individual student timeline/records in master array and cloud
  const handleUpdateStudents = (updatedListOrFn: Student[] | ((prev: Student[]) => Student[])) => {
    const prev = studentsRef.current;
    let next: Student[];
    if (typeof updatedListOrFn === 'function') {
      next = updatedListOrFn(prev);
    } else {
      // Bi-directional non-destructive merge: update matching students and append new ones.
      // Never implicitly delete other students (e.g. from other classes or unselected in filter).
      const updateMap = new Map(updatedListOrFn.map(u => [u.id, u]));
      const updatedPrev = prev.map(s => updateMap.get(s.id) || s);
      const brandNew = updatedListOrFn.filter(u => !prev.some(s => s.id === u.id));
      next = [...brandNew, ...updatedPrev];
    }

    const prevMap = new Map<string, Student>(prev.map((s): [string, Student] => [s.id, s]));
    const nextMap = new Map<string, Student>(next.map((s): [string, Student] => [s.id, s]));
    const stripInlineDataPhoto = (s: Student): Student =>
      s.photoUrl && (s.photoUrl.startsWith('data:') || s.photoUrl.length > 500)
        ? { ...s, photoUrl: '' }
        : s;

    const cleanPrev = prev.map(stripInlineDataPhoto);
    const cleanPrevMap = new Map<string, Student>(cleanPrev.map((s): [string, Student] => [s.id, s]));
    const cleanNext = next.map(stripInlineDataPhoto);

    const isAdminWriter = Boolean(
      teacher &&
        (['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
          teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
          firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL)
    );
    const changedStudents = cleanNext.filter((s) => {
      const old = cleanPrevMap.get(s.id);
      if (!old) return true;
      return JSON.stringify(old) !== JSON.stringify(s);
    });

    const stampedChanged = changedStudents.map((s) => ({
      ...s,
      updatedAt: new Date().toISOString(),
    }));
    const stampedMap = new Map(stampedChanged.map((s) => [s.id, s]));
    const nextWithStamps = cleanNext.map((s) => stampedMap.get(s.id) || s);

    studentsRef.current = nextWithStamps;
    setStudents(nextWithStamps);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('edugestor_cross_tab_sync');
        ch.postMessage({ type: 'students_updated', at: Date.now() });
        ch.close();
      } catch {
        // ignore broadcast errors
      }
    }

    // Safeguard vault in IndexedDB + safe localStorage mirror (Zero 5MB quota crash)
    try {
      const vaultRaw = localStorage.getItem('edugestor_prontuarios_vault');
      const vault: Record<string, TimelineEvent[]> = vaultRaw ? JSON.parse(vaultRaw) : {};
      for (const s of nextWithStamps) {
        if (s.timeline && s.timeline.length > 0) {
          const existingEvents = vault[s.id] || [];
          const evMap = new Map(existingEvents.map(e => [e.id, e]));
          for (const ev of s.timeline) {
            if (ev && ev.id) evMap.set(ev.id, ev);
          }
          vault[s.id] = Array.from(evMap.values());
        }
      }
      void saveStudentsToOfflineVault(nextWithStamps, vault);
    } catch (e) {
      console.warn('Vault save warning:', e);
      void saveStudentsToOfflineVault(nextWithStamps);
    }

    const removedIds = prev.filter(p => !nextMap.has(p.id)).map(p => p.id);

    if (stampedChanged.length > 0) {
      const studentBaseMap: Record<string, StudentBaseMeta> = {};
      for (const s of stampedChanged) {
        const was = prevMap.get(s.id);
        studentBaseMap[s.id] = {
          baseUpdatedAt: getKnownRemoteStudentUpdatedAt(s.id) || was?.updatedAt,
          baseSnapshot: was ? extractStudentScalarSnapshot(was) : undefined,
        };
      }

      if (isFirebaseReadyForSync()) {
        batchSyncStudents(stampedChanged, getLocalActiveTeachersContext())
          .then(() => {
            reportNetworkReachability(true, 'firestore_write_ok');
          })
          .catch((err) => {
            if (isNetworkFailureError(err)) {
              reportNetworkReachability(false, 'firestore_write_failed');
            }
            if (isPermissionDeniedError(err)) {
              console.warn('Aguardando sincronização de permissões na nuvem; mantendo prontuário salvo para reenvio automático.');
              window.dispatchEvent(new CustomEvent('edugestor_rbac_refresh_requested', { detail: { source: 'batch_sync_students' } }));
            }
            enqueueOfflineOperation('batch_sync', stampedChanged, 'Atualização de prontuários', {
              studentBaseMap,
              localUpdatedBy: teacher?.name,
            });
          });
      } else {
        enqueueOfflineOperation('batch_sync', stampedChanged, 'Atualização de prontuários (aguardando nuvem)', {
          studentBaseMap,
          localUpdatedBy: teacher?.name,
        });
      }
    }

    if (removedIds.length > 0 && isAdminWriter) {
      removedIds.forEach((rid) => {
        if (isFirebaseReadyForSync()) {
          deleteStudentFromFirestore(rid).catch((err) => {
            if (isNetworkFailureError(err)) {
              reportNetworkReachability(false, 'firestore_delete_failed');
            }
            enqueueOfflineOperation('delete_student', rid, 'Exclusão de estudante');
          });
        } else {
          enqueueOfflineOperation('delete_student', rid, 'Exclusão de estudante (aguardando nuvem)');
        }
      });
    }
  };


  // Handle Logout Action (with pending offline check + LGPD shared-PC cache wipe)
  const handleLogout = async () => {
    const pendingOps = getOfflineQueueCount();
    const pendingConflicts = getSyncConflictsCount();
    if (pendingOps > 0 || pendingConflicts > 0) {
      const confirmed = await appConfirm(
        `Existem ${pendingOps} operação(ões) na fila offline e ${pendingConflicts} conflito(s) aguardando envio para a nuvem. Deseja realmente sair agora?`,
        {
          title: 'Pendências Offline no Aparelho',
          tone: 'warning',
          confirmLabel: 'Sair Mesmo Assim',
          cancelLabel: 'Continuar Conectado',
        }
      );
      if (!confirmed) return;
    }

    const currentTeacher = teacher;
    const hadFirebaseUser = Boolean(firebaseUser);
    if (currentTeacher) {
      await recordAuditLogAndSync({
        action: 'logout',
        userId: currentTeacher.id,
        userName: currentTeacher.name,
        userRole: currentTeacher.role,
        details: 'Logout efetuado com sucesso.',
        schoolName: currentTeacher.school.name
      });
    }
    setSigningOutState(true);
    setTeacher(null);
    setIsSuperAdminSession(false);
    sessionStorage.removeItem('edugestor_superadmin_session');
    localStorage.removeItem('edugestor_teacher');
    sessionStorage.removeItem('edugestor_teacher');
    if (isSharedDeviceMode()) {
      studentPhotosRef.current = {};
      setStudentPhotos({});
      await clearSensitiveOfflineCaches();
      await clearAllMediaBlobs();
    }
    if (hadFirebaseUser) {
      await signOutFirebase().catch(() => {});
    }
    setSigningOutState(false);
  };

  const handleUpdateStudentPhoto = async (targetStudent: Student, photoDataUrl: string) => {
    if (!teacher) return;
    const schoolName =
      canonicalizeSchoolName(targetStudent.schoolName) ||
      canonicalizeSchoolName(teacher.school?.name) ||
      teacher.school?.name ||
      '';
    const prevPhotos = studentPhotosRef.current;
    const nextPhotos = { ...prevPhotos, [targetStudent.id]: photoDataUrl };
    studentPhotosRef.current = nextPhotos;
    setStudentPhotos(nextPhotos);
    await saveStudentPhotosToVault(nextPhotos);

    const payload = {
      studentId: targetStudent.id,
      schoolName,
      photoDataUrl,
      updatedByName: teacher.name,
    };

    setSavingStudentPhotoId(targetStudent.id);
    try {
      if (isNetworkOnline() && isFirebaseReadyForSync()) {
        await saveStudentPhotoToFirestore(payload);
      } else {
        enqueueOfflineOperation('save_student_photo', payload, `Foto de ${targetStudent.name}`);
      }
      recordAuditLog({
        action: 'update_student_photo',
        details: `Atualizou a foto de perfil do estudante ${targetStudent.name} (${targetStudent.turma}).`,
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        schoolName: teacher.school.name,
      });
    } catch (err: any) {
      if (isNetworkFailureError(err)) {
        enqueueOfflineOperation('save_student_photo', payload, `Foto de ${targetStudent.name}`);
      } else {
        studentPhotosRef.current = prevPhotos;
        setStudentPhotos(prevPhotos);
        await saveStudentPhotosToVault(prevPhotos);
        const msg = isPermissionDeniedError(err)
          ? 'Sem permissão na nuvem para atualizar a foto deste estudante. Verifique sua conexão e escola vinculada.'
          : err?.message || 'Não foi possível salvar a foto na nuvem.';
        throw new Error(msg);
      }
    } finally {
      setSavingStudentPhotoId(null);
    }
  };

  const handleRemoveStudentPhoto = async (targetStudent: Student) => {
    if (!teacher) return;
    const prevPhotos = studentPhotosRef.current;
    const nextPhotos = { ...prevPhotos };
    delete nextPhotos[targetStudent.id];
    studentPhotosRef.current = nextPhotos;
    setStudentPhotos(nextPhotos);
    await saveStudentPhotosToVault(nextPhotos);

    setSavingStudentPhotoId(targetStudent.id);
    try {
      if (isNetworkOnline() && isFirebaseReadyForSync()) {
        await deleteStudentPhotoFromFirestore(targetStudent.id);
      } else {
        enqueueOfflineOperation(
          'delete_student_photo',
          { studentId: targetStudent.id },
          `Remoção de foto de ${targetStudent.name}`
        );
      }
      recordAuditLog({
        action: 'remove_student_photo',
        details: `Removeu a foto de perfil do estudante ${targetStudent.name} (${targetStudent.turma}).`,
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        schoolName: teacher.school.name,
      });
    } catch (err: any) {
      if (isNetworkFailureError(err)) {
        enqueueOfflineOperation(
          'delete_student_photo',
          { studentId: targetStudent.id },
          `Remoção de foto de ${targetStudent.name}`
        );
      } else {
        studentPhotosRef.current = prevPhotos;
        setStudentPhotos(prevPhotos);
        await saveStudentPhotosToVault(prevPhotos);
        const msg = isPermissionDeniedError(err)
          ? 'Sem permissão na nuvem para remover a foto deste estudante.'
          : err?.message || 'Não foi possível remover a foto na nuvem.';
        throw new Error(msg);
      }
    } finally {
      setSavingStudentPhotoId(null);
    }
  };

  // ⚖️ STRICT SECURITY: Check permissions based on LGPD rules
  // Standard Professor can only see students belonging to the turmas they are assigned to.
  // Directors, Co-Directors, Coordinators, and Super Administrators bypass and see all.
  const isSuperAdmin = teacher?.role === 'super-admin' || teacher?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
  const canUseSuperAdminSwitcher = Boolean(
    teacher && (
      isSuperAdmin ||
      firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
      isSuperAdminSession
    )
  );
  const isProfessor = teacher?.role === 'professor';
  const visibleStudents = teacher
    ? students.filter((s) => {
        const sameSchool = isSuperAdmin || belongsToSchool(s.schoolName, teacher.school.name);
        if (!sameSchool) return false;
        if (isProfessor && !isSuperAdmin && !teacher.independentSchool) {
          return teacherHasTurma(teacher.turmas, s.turma);
        }
        return true;
      })
    : [];

  const visibleStudentsWithPhotos = React.useMemo(() => {
    return visibleStudents.map((s) => {
      const syncedPhoto = studentPhotos[s.id];
      return syncedPhoto ? { ...s, photoUrl: syncedPhoto } : s;
    });
  }, [visibleStudents, studentPhotos]);

  const selectedStudentWithPhoto = React.useMemo(() => {
    if (!selectedStudent) return null;
    const fresh = visibleStudentsWithPhotos.find((s) => s.id === selectedStudent.id) || selectedStudent;
    const syncedPhoto = studentPhotos[fresh.id];
    return syncedPhoto ? { ...fresh, photoUrl: syncedPhoto } : fresh;
  }, [selectedStudent, visibleStudentsWithPhotos, studentPhotos]);

  // Redundant check: if no teacher is authenticated, display the login/first-access page immediately.
  if (!teacher) {
    return (
      <>
        <LoginRegisterView 
          onLoginSuccess={(loggedTeacher) => {
            // Initialize active list in localStorage on first login
            const savedActive = localStorage.getItem('edugestor_active_users');
            if (!savedActive) {
              localStorage.setItem('edugestor_active_users', JSON.stringify(mockAllTeachers));
            }

            const loggedIsSuperAdmin =
              loggedTeacher.role === 'super-admin' ||
              loggedTeacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
            if (loggedIsSuperAdmin) {
              sessionStorage.setItem('edugestor_superadmin_session', 'true');
              setIsSuperAdminSession(true);
            } else {
              sessionStorage.removeItem('edugestor_superadmin_session');
              setIsSuperAdminSession(false);
            }

            setTeacher(loggedTeacher);
            localStorage.setItem('edugestor_teacher', JSON.stringify(loggedTeacher));
            setView('dashboard');
          }}
          mockAllTeachers={mockAllTeachers}
        />
        <AppDialogsHost />
      </>
    );
  }

  // LGPD Gate: Block access to students/turmas if educator requested transfer to another existing school pending approval
  if (teacher.status === 'pending' && !isSuperAdmin) {
    const handleRecheckTransferApproval = async () => {
      setCheckingPendingTransfer(true);
      try {
        let approvedProfile: Teacher | null = null;
        if (firebaseUser?.emailVerified) {
          const cloud = await fetchExistingCloudTeacherProfile(firebaseUser);
          if (cloud.status === 'approved' && cloud.teacher) {
            approvedProfile = cloud.teacher;
            await syncAuthUserAccount(firebaseUser, approvedProfile);
          } else if (cloud.status === 'revoked' || cloud.status === 'rejected') {
            await handleLogout();
            void appAlert('Sua solicitação de acesso foi recusada ou revogada pela gestão escolar.', {
              title: 'Acesso Não Autorizado',
              tone: 'danger',
            });
            return;
          }
        }
        if (!approvedProfile) {
          const savedActive = localStorage.getItem('edugestor_active_users');
          const activeList: Teacher[] = savedActive ? JSON.parse(savedActive) : [];
          const localMatch = activeList.find(
            (u) => u.email?.toLowerCase().trim() === teacher.email?.toLowerCase().trim() && u.status !== 'pending'
          );
          if (localMatch) approvedProfile = localMatch;
        }
        if (approvedProfile) {
          const finalTeacher: Teacher = { ...approvedProfile, status: 'approved' };
          setTeacher(finalTeacher);
          if (sessionStorage.getItem('edugestor_teacher') && !localStorage.getItem('edugestor_teacher')) {
            sessionStorage.setItem('edugestor_teacher', JSON.stringify(finalTeacher));
          } else {
            localStorage.setItem('edugestor_teacher', JSON.stringify(finalTeacher));
          }
          setView('dashboard');
          void appAlert(`Vínculo homologado em ${finalTeacher.school.name}! Bem-vindo(a) de volta.`, {
            title: 'Transferência Aprovada',
            tone: 'success',
          });
        } else {
          void appAlert(
            `Sua transferência para ${teacher.school.name} ainda aguarda aprovação da Direção/Coordenação.`,
            { title: 'Ainda Pendente', tone: 'info' }
          );
        }
      } finally {
        setCheckingPendingTransfer(false);
      }
    };

    return (
      <div className={`min-h-screen flex items-center justify-center p-4 font-sans ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
        <div className="max-w-lg w-full bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-8 text-center space-y-5">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              Aguardando Homologação da Nova Escola
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Olá, <strong>{teacher.name}</strong>. Sua solicitação de mudança de lotação foi registrada. Por segurança e conformidade LGPD, o acesso aos estudantes fica restrito até a aprovação da gestão de destino.
            </p>
          </div>
          <div className="bg-slate-50 dark:bg-slate-800/70 rounded-2xl p-4 text-left border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
            <div className="text-slate-500 dark:text-slate-400">Nova Unidade Solicitada</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">{teacher.school.name}</div>
            <div className="text-slate-600 dark:text-slate-300">
              Diretoria de Ensino: <strong>{teacher.school.diretoriaEnsino}</strong> · {teacher.school.municipio}
            </div>
            <div className="text-slate-500 dark:text-slate-400 pt-1">{teacher.email}</div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={handleRecheckTransferApproval}
              disabled={checkingPendingTransfer}
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-bold transition shadow-lg shadow-blue-600/20 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${checkingPendingTransfer ? 'animate-spin' : ''}`} />
              <span>{checkingPendingTransfer ? 'Verificando...' : 'Verificar Novamente'}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold transition cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sair da Conta</span>
            </button>
          </div>
        </div>
        <AppDialogsHost />
      </div>
    );
  }

  // Render view based on state
  const renderViewContent = () => {
    switch (currentView) {
      case 'dashboard':
        return (
          <DashboardView 
            students={visibleStudentsWithPhotos} 
            teacher={teacher} 
            setView={setView} 
            setSelectedStudent={handleSelectStudent}
            hasInitialRemoteStudentsLoad={hasInitialRemoteStudentsLoad}
            remoteStudentsError={lastStudentsSyncError}
            rbacDiagnostics={rbacDiagnostics}
            isRepairingSync={isRepairingSync}
            onRepairAccessSync={() => handleRepairAccessSync({ silent: false })}
          />
        );
      case 'alunos':
        return (
          <AlunosView 
            students={visibleStudentsWithPhotos} 
            setStudents={handleUpdateStudents}
            selectedStudent={selectedStudentWithPhoto}
            setSelectedStudent={handleSelectStudent}
            onOpenFastObserve={handleOpenFastObserve}
            teacher={teacher}
            savingStudentPhotoId={savingStudentPhotoId}
            onUpdateStudentPhoto={handleUpdateStudentPhoto}
            onRemoveStudentPhoto={handleRemoveStudentPhoto}
          />
        );
      case 'registro-rapido':
        return (
          <RegistroRapidoView 
            students={visibleStudentsWithPhotos} 
            setStudents={handleUpdateStudents}
            preSelectedStudent={selectedStudentWithPhoto}
            setView={setView}
            teacher={teacher}
          />
        );
      case 'conselho':
        return (
          <ConselhoView students={visibleStudentsWithPhotos} teacher={teacher} setStudents={handleUpdateStudents} />
        );
      case 'pesquisa-inteligente':
        return (
          <SearchView students={visibleStudentsWithPhotos} />
        );
      case 'estatisticas':
      case 'engajamento':
      case 'metas':
        return (
          <DashboardView 
            students={visibleStudentsWithPhotos} 
            teacher={teacher} 
            setView={setView} 
            setSelectedStudent={handleSelectStudent}
            hasInitialRemoteStudentsLoad={hasInitialRemoteStudentsLoad}
            remoteStudentsError={lastStudentsSyncError}
            rbacDiagnostics={rbacDiagnostics}
            isRepairingSync={isRepairingSync}
            onRepairAccessSync={() => handleRepairAccessSync({ silent: false })}
          />
        );
      case 'controle-acesso':
        return (
          <ControleAcessoView 
            teacher={teacher} 
            studentsCount={visibleStudentsWithPhotos.length}
            students={students}
          />
        );
      case 'turmas': {
        const canAccessAllSchoolStudents =
          isSuperAdmin || isManagementProfile(teacher) || Boolean(teacher.independentSchool);
        return (
          <TurmasView 
            teacher={teacher} 
            students={
              canAccessAllSchoolStudents
                ? isSuperAdmin
                  ? students
                  : students.filter((s) => belongsToSchool(s.schoolName, teacher.school.name))
                : visibleStudentsWithPhotos
            }
            setStudents={handleUpdateStudents}
            onTeacherUpdated={(updatedTeacher) => {
              setTeacher(updatedTeacher);
              if (localStorage.getItem('edugestor_teacher')) {
                localStorage.setItem('edugestor_teacher', JSON.stringify(updatedTeacher));
              } else if (sessionStorage.getItem('edugestor_teacher')) {
                sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedTeacher));
              }
              if (isFirebaseReadyForSync()) {
                const teachersCtx = getLocalActiveTeachersContext();
                saveTeacherToFirestore(updatedTeacher, teachersCtx).catch(() => {
                  enqueueOfflineOperation('save_teacher', updatedTeacher, `Turmas de ${updatedTeacher.name}`);
                });
              } else {
                enqueueOfflineOperation('save_teacher', updatedTeacher, `Turmas de ${updatedTeacher.name}`);
              }
            }}
          />
        );
      }
      case 'configuracoes':
        return (
          <ConfigView 
            teacher={teacher} 
            setTeacher={(updatedTeacher, options) => {
              const previousTeacher = teacher;
              setTeacher(updatedTeacher);
              if (sessionStorage.getItem('edugestor_teacher') && !localStorage.getItem('edugestor_teacher')) {
                sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedTeacher));
              } else {
                localStorage.setItem('edugestor_teacher', JSON.stringify(updatedTeacher));
              }

              if (options?.skipCloudSync) {
                return;
              }

              // Update or insert user in dynamic active users list
              const savedActive = localStorage.getItem('edugestor_active_users');
              const list: Teacher[] = savedActive ? JSON.parse(savedActive) : [...mockAllTeachers];
              const existsInList = list.some(
                (u) =>
                  u.id === updatedTeacher.id ||
                  (u.email && updatedTeacher.email && u.email.toLowerCase() === updatedTeacher.email.toLowerCase())
              );
              const updatedList = existsInList
                ? list.map((u) =>
                    u.id === updatedTeacher.id ||
                    (u.email && updatedTeacher.email && u.email.toLowerCase() === updatedTeacher.email.toLowerCase())
                      ? updatedTeacher
                      : u
                  )
                : [...list, updatedTeacher];
              localStorage.setItem('edugestor_active_users', JSON.stringify(updatedList));
              window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: updatedList }));

              if (isFirebaseReadyForSync()) {
                saveTeacherToFirestore(updatedTeacher, updatedList).catch(() => {
                  enqueueOfflineOperation('save_teacher', updatedTeacher, `Perfil de ${updatedTeacher.name}`);
                });
              } else {
                enqueueOfflineOperation('save_teacher', updatedTeacher, `Perfil de ${updatedTeacher.name}`);
              }

              const profileSchoolOrTurmasChanged =
                !belongsToSchool(previousTeacher.school?.name, updatedTeacher.school?.name) ||
                JSON.stringify(previousTeacher.turmas || []) !== JSON.stringify(updatedTeacher.turmas || []);
              const canPropagatePermissions =
                Boolean(firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) ||
                isManagementProfile(updatedTeacher) ||
                updatedTeacher.role === 'super-admin';
              if (profileSchoolOrTurmasChanged && canPropagatePermissions) {
                const targetSchools = [previousTeacher.school?.name, updatedTeacher.school?.name].filter(
                  (n): n is string => Boolean(n && n.trim())
                );
                const affectedStudents = studentsRef.current.filter((st) =>
                  targetSchools.some((sc) => belongsToSchool(st.schoolName, sc))
                );
                if (affectedStudents.length > 0 && isFirebaseReadyForSync()) {
                  batchSyncStudents(affectedStudents, updatedList).catch(() => {});
                }
                try {
                  const savedTurmas = localStorage.getItem('edugestor_turmas');
                  if (savedTurmas && isFirebaseReadyForSync()) {
                    const parsedTurmas: TurmaData[] = JSON.parse(savedTurmas);
                    const affectedTurmas = parsedTurmas.filter((tm) =>
                      targetSchools.some((sc) => belongsToSchool(tm.schoolName, sc))
                    );
                    if (affectedTurmas.length > 0) {
                      batchSyncTurmas(affectedTurmas, updatedList).catch(() => {});
                    }
                  }
                } catch {
                  // ignore local turma parse warning
                }
                if (isFirebaseReadyForSync()) {
                  void reconcileSchoolAccessInFirestore({
                    targetSchoolName: updatedTeacher.school?.name || previousTeacher.school?.name,
                    teachersContext: updatedList,
                  }).catch(() => {});
                }
              }
            }}
            onAccountDeleted={(result) => {
              if (result?.switchedToSuperAdmin) {
                let superAdminProfile: Teacher | undefined;
                try {
                  const savedActive = JSON.parse(localStorage.getItem('edugestor_active_users') || '[]') as Teacher[];
                  superAdminProfile = savedActive.find(
                    (u) => u.id === 'dev_willian' || u.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL
                  );
                } catch {
                  // ignore
                }
                const fallbackSuperAdmin: Teacher = superAdminProfile || {
                  id: 'dev_willian',
                  authUid: firebaseUser?.uid,
                  name: firebaseUser?.displayName || 'Willian Arrepio',
                  role: 'super-admin',
                  school: teacher.school,
                  schoolId: teacher.schoolId,
                  disciplines: ['Tecnologia', 'Gestão Escolar'],
                  turmas: teacher.turmas || [],
                  email: BOOTSTRAP_ADMIN_EMAIL,
                  status: 'approved',
                };
                setTeacher(fallbackSuperAdmin);
                setIsSuperAdminSession(true);
                sessionStorage.setItem('edugestor_superadmin_session', 'true');
                localStorage.setItem('edugestor_teacher', JSON.stringify(fallbackSuperAdmin));
                setView('dashboard');
                return;
              }
              setTeacher(null);
              setIsSuperAdminSession(false);
              sessionStorage.removeItem('edugestor_superadmin_session');
              localStorage.removeItem('edugestor_teacher');
              sessionStorage.removeItem('edugestor_teacher');
              setView('dashboard');
            }}
          />
        );
      case 'monitor-integridade':
        return (
          <MonitorIntegridadeView 
            teacher={teacher}
          />
        );
      default:
        return (
          <DashboardView 
            students={visibleStudents} 
            teacher={teacher} 
            setView={setView} 
            setSelectedStudent={handleSelectStudent}
            hasInitialRemoteStudentsLoad={hasInitialRemoteStudentsLoad}
            remoteStudentsError={lastStudentsSyncError}
            rbacDiagnostics={rbacDiagnostics}
            isRepairingSync={isRepairingSync}
            onRepairAccessSync={() => handleRepairAccessSync({ silent: false })}
          />
        );
    }
  };

  // Formatted date
  const today = new Date();
  const formattedDate = today.toLocaleDateString('pt-BR', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Active teacher switcher list (used in desktop top bar & mobile drawer)
  void teachersVersion;
  const savedActiveRaw = localStorage.getItem('edugestor_active_users');
  const activeTombstones = getDeletedAccountTombstones();
  const rawActiveList: Teacher[] = (savedActiveRaw ? JSON.parse(savedActiveRaw) : mockAllTeachers).filter(
    (u: Teacher) => !isTeacherTombstoned(u, activeTombstones)
  );
  const activeTeachersList = deduplicateTeachers(rawActiveList);
  if (savedActiveRaw && activeTeachersList.length !== rawActiveList.length) {
    localStorage.setItem('edugestor_active_users', JSON.stringify(activeTeachersList));
  }

  const handleSwitchTeacherProfile = (teacherId: string) => {
    const selected = activeTeachersList.find((t) => t.id === teacherId);
    if (selected) {
      recordAuditLog({
        action: 'login',
        userId: selected.id,
        userName: selected.name,
        userRole: selected.role,
        details: `Sessão alternada via Simulador rápido de perfis para ${selected.name}.`,
        schoolName: selected.school.name
      });

      setTeacher(selected);
      localStorage.setItem('edugestor_teacher', JSON.stringify(selected));
      setView('dashboard');
    }
  };

  const isGestaoProfile = isManagementProfile(teacher);

  return (
    <div className={`min-h-screen font-sans antialiased transition-colors duration-300 ${
      darkMode ? 'dark bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
    }`} id="edugestor-root">
      
      {/* Container Wrapper */}
      <div className="flex h-screen overflow-hidden">
        
        {/* Desktop Sidebar */}
        <Sidebar 
          currentView={currentView} 
          setView={setView} 
          darkMode={darkMode} 
          setDarkMode={setDarkMode}
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
          teacher={teacher}
          onLogout={handleLogout}
        />

        {/* Main Workspace content */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
          
          {/* Top Bar Header (Clean 3-zone bar, compact on mobile) */}
          <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 h-12 sm:h-14 lg:h-16 flex items-center justify-between gap-2 px-3 sm:px-6 shrink-0 relative z-20" id="main-header">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {/* Mobile Brand */}
              <div className="flex lg:hidden items-center gap-2 min-w-0">
                <div className="p-1.5 bg-blue-600 text-white rounded-lg shrink-0">
                  <School className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white tracking-tight block leading-none truncate">
                    EduGestor IA
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium block truncate">
                    {isGestaoProfile ? 'Gestão' : 'Professor'} · {teacher.name.split(' ')[0]}
                  </span>
                </div>
              </div>

              {/* Desktop School & Super Admin Role Switcher */}
              <div className="hidden lg:flex items-center gap-3 min-w-0">
                <span className="text-slate-600 dark:text-slate-300 text-xs font-semibold truncate max-w-[220px]">
                  {teacher.school.name}
                </span>
                {canUseSuperAdminSwitcher && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-slate-400 shrink-0" />
                      <select
                        value={teacher.id}
                        onChange={(e) => handleSwitchTeacherProfile(e.target.value)}
                        aria-label="Alternar perfil de usuário (Super Admin)"
                        className="bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden focus:border-blue-500 transition-all cursor-pointer"
                      >
                        {activeTeachersList.map((t, idx) => (
                          <option key={`${t.id}-${idx}`} value={t.id}>
                            {t.name} ({t.role === 'professor' ? t.disciplines.join('/') : t.role})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right Actions: Quiet Cloud Status + Optional Update + Primary Action */}
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {updateAvailable && (
                <button
                  type="button"
                  onClick={() => void applyAppUpdateNow()}
                  title="Nova versão do aplicativo disponível. Clique para atualizar."
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  id="btn-header-app-update"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Nova versão</span>
                  <span className="sm:hidden">Atualizar</span>
                </button>
              )}

              <OfflineIndicator
                onForceSync={handleForceSync}
                onOpenConflictsModal={() => setIsConflictModalOpen(true)}
                onLinkCloudAuth={handleLinkCloudAuth}
                onApplyAppUpdate={() => void applyAppUpdateNow()}
                onCheckAppUpdate={() => checkForAppUpdate(true)}
                updateAvailable={updateAvailable}
                isSyncing={isSyncing}
                hasCloudAuth={Boolean(firebaseUser && firebaseUser.emailVerified)}
                authReady={authReady}
              />

              <button
                type="button"
                onClick={() => setView('registro-rapido')}
                className="hidden sm:inline-flex bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3.5 py-2 rounded-lg items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                id="btn-header-quick-launch"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>+ Lançar</span>
              </button>

              <div className="text-right hidden 2xl:block border-l border-slate-200 dark:border-slate-800 pl-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center justify-end whitespace-nowrap">
                  <Calendar className="w-3.5 h-3.5 mr-1.5 text-slate-400" />
                  {formattedDate}
                </p>
              </div>
            </div>
          </header>

          {/* Core scrollable body content wrapper */}
          <main className="flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6 pb-20 lg:pb-6 relative bg-slate-50/50 dark:bg-slate-950/20" id="main-scrollable-content">
            <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6">
              {renderViewContent()}
            </div>
          </main>

        </div>
      </div>

      {/* Mobile Bottom Navigation & Slide-up Sheet */}
      <MobileNavigation
        currentView={currentView}
        setView={setView}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        teacher={teacher}
        onLogout={handleLogout}
        activeTeachers={activeTeachersList}
        onSwitchTeacher={handleSwitchTeacherProfile}
        hasCloudAuth={Boolean(firebaseUser && firebaseUser.emailVerified)}
        onLinkCloudAuth={handleLinkCloudAuth}
        canSwitchProfile={canUseSuperAdminSwitcher}
      />
      <CloudAuthModal
        isOpen={isCloudAuthModalOpen}
        onClose={() => setIsCloudAuthModalOpen(false)}
        teacher={teacher}
        firebaseUser={firebaseUser}
        onAuthenticated={(u) => setFirebaseUser(u)}
      />
      <SyncConflictModal
        isOpen={isConflictModalOpen}
        onClose={() => setIsConflictModalOpen(false)}
        teacherId={teacher.id}
        teacherName={teacher.name}
        teacherRole={teacher.role}
        schoolName={teacher.school.name}
        onStudentResolved={(resolvedStudent) => {
          setStudents((prev) => {
            const next = prev.map((s) => (s.id === resolvedStudent.id ? resolvedStudent : s));
            studentsRef.current = next;
            void saveStudentsToOfflineVault(next);
            return next;
          });
        }}
      />
      <AppDialogsHost />
    </div>
  );
}
