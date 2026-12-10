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
import { School, Menu, Calendar, Sparkles, HelpCircle, Users, ShieldAlert, Cloud, CloudOff } from 'lucide-react';
import {
  subscribeToAuthState,
  syncAuthUserAccount,
  signInWithGoogle,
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
  preloadAllAllowedCollectionsFromFirestore,
  getKnownRemoteStudentUpdatedAt,
  recordAuditLog,
  recordAuditLogAndSync,
  setSigningOutState
} from './firebase';
import type { User } from 'firebase/auth';
import OfflineIndicator from './components/OfflineIndicator';
import MobileNavigation from './components/MobileNavigation';
import SyncConflictModal from './components/SyncConflictModal';
import { isNetworkOnline } from './hooks/useOnlineStatus';
import {
  setupAutoSync,
  flushOfflineQueue,
  enqueueOfflineOperation,
  getProtectedLocalStudentIds,
  extractStudentScalarSnapshot,
  getOfflineQueueCount,
  getSyncConflictsCount,
  StudentBaseMeta
} from './offlineSync';
import { isManagementProfile } from './utils/navigationConfig';
import { AppDialogsHost, appAlert, appConfirm } from './utils/appDialogs';
import {
  saveStudentsToOfflineVault,
  loadStudentsFromOfflineVault,
  saveClassObservationsToVault,
  saveGoalsToVault,
  buildOfflinePreloadSnapshot,
  getCachedPreloadStatus,
  isSharedDeviceMode,
  clearSensitiveOfflineCaches,
  safeSetLocalStorageJson
} from './utils/offlineDataVault';
import { clearAllMediaBlobs } from './utils/offlineMediaVault';


// Bi-directional union merge with immutable vault protection (Zero Data Loss)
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

  // 1. Seed with backup list
  for (const b of backupList) {
    if (b && b.id) {
      map.set(b.id, { ...b, timeline: [...(b.timeline || [])] });
    }
  }

  // 2. Union with local list
  for (const s of localList) {
    if (s && s.id) {
      const existing = map.get(s.id);
      if (!existing) {
        map.set(s.id, { ...s, timeline: [...(s.timeline || [])] });
      } else {
        const tMap = new Map<string, TimelineEvent>();
        for (const ev of existing.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
        for (const ev of s.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
        map.set(s.id, {
          ...existing,
          ...s,
          timeline: Array.from(tMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        });
      }
    }
  }

  // 3. Union with remote list (protecting queued offline/conflicting local student edits)
  for (const r of remoteList) {
    if (r && r.id) {
      const existing = map.get(r.id);
      if (!existing) {
        map.set(r.id, { ...r, timeline: [...(r.timeline || [])] });
      } else if (protectedSet.has(r.id)) {
        // Keep queued/conflicting local fields intact while preserving brand-new remote timeline events
        const tMap = new Map<string, TimelineEvent>();
        for (const ev of existing.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
        for (const ev of r.timeline || []) if (ev?.id && !tMap.has(ev.id)) tMap.set(ev.id, ev);
        map.set(r.id, {
          ...existing,
          timeline: Array.from(tMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        });
      } else {
        const tMap = new Map<string, TimelineEvent>();
        for (const ev of existing.timeline || []) if (ev?.id) tMap.set(ev.id, ev);
        for (const ev of r.timeline || []) {
          if (ev?.id) {
            if (!tMap.has(ev.id)) {
              tMap.set(ev.id, ev);
            } else {
              const loc = tMap.get(ev.id)!;
              const locVer = loc.versionNumber || 1;
              const remVer = ev.versionNumber || 1;
              if (remVer >= locVer) tMap.set(ev.id, ev);
            }
          }
        }
        map.set(r.id, {
          ...existing,
          ...r,
          platformStatus: (existing.platformStatusUpdatedAt && r.platformStatusUpdatedAt)
            ? (new Date(existing.platformStatusUpdatedAt) >= new Date(r.platformStatusUpdatedAt) ? existing.platformStatus : r.platformStatus)
            : (r.platformStatus || existing.platformStatus),
          pendingPlatforms: r.pendingPlatforms ?? existing.pendingPlatforms,
          metrics: { ...existing.metrics, ...r.metrics },
          timeline: Array.from(tMap.values()).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        });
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
    const localParsed: Student[] = saved ? JSON.parse(saved) : mockStudents;
    return mergeStudentsWithVault(localParsed, []);
  });
  const studentsRef = React.useRef<Student[]>(students);
  useEffect(() => {
    studentsRef.current = students;
  }, [students]);

  // Active teacher account state. Checks both persistent (localStorage) and session-only (sessionStorage) keys.
  const [teacher, setTeacher] = useState<Teacher | null>(() => {
    const savedLocal = localStorage.getItem('edugestor_teacher');
    if (savedLocal) return JSON.parse(savedLocal);
    const savedSession = sessionStorage.getItem('edugestor_teacher');
    return savedSession ? JSON.parse(savedSession) : null;
  });

  const [currentView, setView] = useState<string>('dashboard');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('edugestor_dark_mode');
    return saved === 'true';
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isPreloadingOffline, setIsPreloadingOffline] = useState<boolean>(false);
  const [preloadStatus, setPreloadStatus] = useState<OfflinePreloadStatus | null>(() => getCachedPreloadStatus());
  const [isConflictModalOpen, setIsConflictModalOpen] = useState<boolean>(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [teachersVersion, setTeachersVersion] = useState<number>(0);
  const [isSuperAdminSession, setIsSuperAdminSession] = useState<boolean>(() => {
    return sessionStorage.getItem('edugestor_superadmin_session') === 'true';
  });

  // Hydrate students from IndexedDB offline vault on boot (prevents 5MB localStorage ceiling truncation)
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
    return () => {
      active = false;
    };
  }, []);

  // Track Firebase Authentication state
  useEffect(() => {
    const unsubscribeAuth = subscribeToAuthState((user) => {
      setFirebaseUser(user);
      if (user?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) {
        sessionStorage.setItem('edugestor_superadmin_session', 'true');
        setIsSuperAdminSession(true);
      }
    });
    return () => unsubscribeAuth();
  }, []);

  // Re-render header switcher when active users list updates
  useEffect(() => {
    const handleActiveUpdate = () => setTeachersVersion((v) => v + 1);
    window.addEventListener('edugestor_active_users_updated', handleActiveUpdate);
    return () => window.removeEventListener('edugestor_active_users_updated', handleActiveUpdate);
  }, []);

  // Always setup auto-sync queue, conflict detection alert, & offline enqueue listener
  useEffect(() => {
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
      ['diretor', 'vice-diretor', 'coordenador', 'super-admin'].includes(teacher.role) ||
      teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
      firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;

    setIsPreloadingOffline(true);
    try {
      const data = await preloadAllAllowedCollectionsFromFirestore(isAdminUser, teacher.school.name);
      if (data.students.length > 0) {
        const merged = mergeStudentsWithVault(studentsRef.current, data.students, getProtectedLocalStudentIds());
        studentsRef.current = merged;
        setStudents(merged);
        await saveStudentsToOfflineVault(merged);
      }
      if (data.turmas.length > 0) {
        const localTurmas: TurmaData[] = JSON.parse(localStorage.getItem('edugestor_turmas') || '[]');
        const tMap = new Map<string, TurmaData>();
        for (const lt of localTurmas) if (lt?.id) tMap.set(lt.id, lt);
        for (const rt of data.turmas) if (rt?.id) tMap.set(rt.id, rt);
        const mergedTurmas = Array.from(tMap.values());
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
      await refreshLocalPreloadMetrics(true);
    } catch (err) {
      console.warn('Aviso no pré-carregamento offline:', err);
      await refreshLocalPreloadMetrics(false);
    } finally {
      setIsPreloadingOffline(false);
    }
  };

  // Cloud Synchronization: Only subscribe to Firestore when Firebase Auth verified session is active
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !teacher) {
      return;
    }

    let isSubscribed = true;
    const isAdminUser =
      ['diretor', 'vice-diretor', 'coordenador', 'super-admin'].includes(teacher.role) ||
      teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
      firebaseUser.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
    const isBootstrapUser = firebaseUser.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;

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

    // 1. Sync RBAC /users/{uid}, validate remote revocation, flush queue, and warm offline cache
    syncAuthUserAccount(firebaseUser, teacher).then((rbac) => {
      if (!isSubscribed) return;
      if (rbac && !isBootstrapUser && (rbac.status === 'revoked' || rbac.status === 'rejected')) {
        void forceRevokedSignOut(
          'Seu acesso institucional foi revogado ou bloqueado pela Direção da escola. Entre em contato com a gestão caso precise reativar.'
        );
        return;
      }
      if (rbac && teacher.authUid !== firebaseUser.uid) {
        const updatedSelf: Teacher = { ...teacher, authUid: firebaseUser.uid };
        setTeacher(updatedSelf);
        if (localStorage.getItem('edugestor_teacher')) {
          localStorage.setItem('edugestor_teacher', JSON.stringify(updatedSelf));
        } else if (sessionStorage.getItem('edugestor_teacher')) {
          sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedSelf));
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
    });

    // 2. Subscribe to Students collection
    const unsubStudents = subscribeToStudents(
      (remoteStudents) => {
        if (!isSubscribed) return;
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
            batchSyncStudents(toSeed).catch(() => {
              enqueueOfflineOperation('batch_sync', toSeed, 'Carga inicial de estudantes');
            });
          }
        }
      },
      (err) => console.warn('Firestore students listener warning:', err.message)
    );

    // 3. Subscribe to Teachers collection
    const unsubTeachers = subscribeToTeachers(
      (remoteTeachers) => {
        if (!isSubscribed) return;
        if (remoteTeachers.length > 0) {
          const remoteActive = remoteTeachers.filter(
            (t) => t.status !== 'revoked' && t.status !== 'rejected' && t.status !== 'pending'
          );
          const remoteRevoked = remoteTeachers.filter((t) => t.status === 'revoked');
          const remotePending = remoteTeachers.filter((t) => t.status === 'pending');

          if (remoteActive.length > 0 || isAdminUser) {
            try {
              const savedActive = localStorage.getItem('edugestor_active_users');
              const localActive: Teacher[] = savedActive ? JSON.parse(savedActive) : mockAllTeachers;
              const revokedEmails = new Set(remoteRevoked.map((r) => r.email?.toLowerCase().trim()).filter(Boolean));
              const mergedActive = deduplicateTeachers([
                ...remoteActive,
                ...localActive.filter((l) => !revokedEmails.has(l.email?.toLowerCase().trim())),
              ]);
              localStorage.setItem('edugestor_active_users', JSON.stringify(mergedActive));
              window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: mergedActive }));
            } catch (e) {
              console.warn('Merge active teachers error:', e);
            }
          }

          if (remoteRevoked.length > 0) {
            try {
              const savedRevoked = localStorage.getItem('edugestor_revoked_users');
              const localRevoked: Teacher[] = savedRevoked ? JSON.parse(savedRevoked) : [];
              const mergedRevoked = deduplicateTeachers([...remoteRevoked, ...localRevoked]);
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

          if (remotePending.length > 0) {
            try {
              const savedPending = localStorage.getItem('edugestor_pending_users');
              const localPending: Teacher[] = savedPending ? JSON.parse(savedPending) : [];
              const mergedPending = deduplicateTeachers([...remotePending, ...localPending]);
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
    );

    // 4. Subscribe to Turmas collection
    const unsubTurmas = subscribeToTurmas(
      (remoteTurmas) => {
        if (!isSubscribed) return;
        if (remoteTurmas.length > 0) {
          try {
            const savedTurmas = localStorage.getItem('edugestor_turmas');
            const localTurmas: TurmaData[] = savedTurmas ? JSON.parse(savedTurmas) : [];
            const turmaMap = new Map<string, TurmaData>();
            for (const lt of localTurmas) {
              if (lt?.id) turmaMap.set(lt.id, lt);
            }
            for (const rt of remoteTurmas) {
              if (rt?.id) turmaMap.set(rt.id, rt);
            }
            const mergedTurmas = Array.from(turmaMap.values());
            localStorage.setItem('edugestor_turmas', JSON.stringify(mergedTurmas));
            window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: mergedTurmas }));
          } catch (e) {
            console.warn('Merge turmas error:', e);
          }
        } else if (isAdminUser) {
          const savedTurmas = localStorage.getItem('edugestor_turmas');
          if (savedTurmas) {
            const parsedTurmas: TurmaData[] = JSON.parse(savedTurmas);
            if (parsedTurmas.length > 0) {
              batchSyncTurmas(parsedTurmas).catch(() => {
                enqueueOfflineOperation('batch_sync_turmas', parsedTurmas, 'Carga inicial de turmas');
              });
            }
          }
        }
      },
      (err) => console.warn('Firestore turmas listener warning:', err.message)
    );

    // 5. Subscribe to AuditLogs collection (Append-only)
    const unsubAudit = subscribeToAuditLogs(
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
    );

    // 6. Subscribe to Class Observations (Conselho / Turma)
    const unsubObservations = subscribeToClassObservations(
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
              batchSyncClassObservations(parsedObs).catch(() => {});
            }
          }
        }
      },
      (err) => console.warn('Firestore classObservations listener warning:', err.message)
    );

    // 7. Subscribe to Platform Goals (Metas)
    const unsubGoals = subscribeToPlatformGoals(
      teacher.school.name,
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
    );

    return () => {
      isSubscribed = false;
      unsubStudents();
      unsubTeachers();
      unsubTurmas();
      unsubAudit();
      unsubObservations();
      unsubGoals();
    };
  }, [firebaseUser, teacher?.id, teacher?.role, teacher?.email]);

  const handleLinkCloudAuth = async () => {
    try {
      const cred = await signInWithGoogle();
      if (cred.user && teacher) {
        await syncAuthUserAccount(cred.user, teacher);
        await flushOfflineQueue();
      }
    } catch (err) {
      console.warn('Erro ao vincular conta Google para sincronização:', err);
    }
  };

  const handleForceSync = async () => {
    if (!isNetworkOnline()) {
      return;
    }
    if (!isFirebaseReadyForSync()) {
      await handleLinkCloudAuth();
      return;
    }
    setIsSyncing(true);
    const isAdminUser =
      teacher &&
      (['diretor', 'vice-diretor', 'coordenador', 'super-admin'].includes(teacher.role) ||
        teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL);
    const scopedStudents =
      teacher?.role === 'professor' && !isAdminUser
        ? students.filter((s) => teacher.turmas.includes(s.turma))
        : students;
    try {
      await flushOfflineQueue();
      if (scopedStudents.length > 0) {
        await batchSyncStudents(scopedStudents);
      }
      if (isAdminUser) {
        const savedActive = localStorage.getItem('edugestor_active_users');
        if (savedActive) {
          await batchSyncTeachers(JSON.parse(savedActive));
        }
        const savedTurmas = localStorage.getItem('edugestor_turmas');
        if (savedTurmas) {
          await batchSyncTurmas(JSON.parse(savedTurmas));
        }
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
    const isAdminWriter = Boolean(
      teacher &&
        (['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
          teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
          firebaseUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL)
    );
    const changedStudents = next.filter((s) => {
      const old = prevMap.get(s.id);
      if (!old) return true;
      return JSON.stringify(old) !== JSON.stringify(s);
    });

    const stampedChanged = changedStudents.map((s) => ({
      ...s,
      updatedAt: new Date().toISOString(),
    }));
    const stampedMap = new Map(stampedChanged.map((s) => [s.id, s]));
    const nextWithStamps = next.map((s) => stampedMap.get(s.id) || s);

    studentsRef.current = nextWithStamps;
    setStudents(nextWithStamps);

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
        batchSyncStudents(stampedChanged).catch(() => {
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
          deleteStudentFromFirestore(rid).catch(() => {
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
      await clearSensitiveOfflineCaches();
      await clearAllMediaBlobs();
    }
    if (hadFirebaseUser) {
      await signOutFirebase().catch(() => {});
    }
    setSigningOutState(false);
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
    ? (isProfessor && !isSuperAdmin
        ? students.filter(s => teacher.turmas.includes(s.turma))
        : students)
    : [];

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

  // Render view based on state
  const renderViewContent = () => {
    switch (currentView) {
      case 'dashboard':
        return (
          <DashboardView 
            students={visibleStudents} 
            teacher={teacher} 
            setView={setView} 
            setSelectedStudent={handleSelectStudent}
          />
        );
      case 'alunos':
        return (
          <AlunosView 
            students={visibleStudents} 
            setStudents={handleUpdateStudents}
            selectedStudent={selectedStudent}
            setSelectedStudent={handleSelectStudent}
            onOpenFastObserve={handleOpenFastObserve}
            teacher={teacher}
          />
        );
      case 'registro-rapido':
        return (
          <RegistroRapidoView 
            students={visibleStudents} 
            setStudents={handleUpdateStudents}
            preSelectedStudent={selectedStudent}
            setView={setView}
            teacher={teacher}
          />
        );
      case 'conselho':
        return (
          <ConselhoView students={visibleStudents} teacher={teacher} setStudents={handleUpdateStudents} />
        );
      case 'pesquisa-inteligente':
        return (
          <SearchView students={visibleStudents} />
        );
      case 'estatisticas':
        return (
          <MetricsView students={visibleStudents} />
        );
      case 'controle-acesso':
        return (
          <ControleAcessoView 
            teacher={teacher} 
            studentsCount={visibleStudents.length} 
          />
        );
      case 'turmas':
        return (
          <TurmasView 
            teacher={teacher}
            students={students}
            setStudents={handleUpdateStudents}
          />
        );
      case 'engajamento':
        return (
          <EngajamentoView students={visibleStudents} teacher={teacher} />
        );
      case 'metas':
        return (
          <MetasView teacher={teacher} />
        );
      case 'configuracoes':
        return (
          <ConfigView 
            teacher={teacher} 
            setTeacher={(updatedTeacher) => {
              setTeacher(updatedTeacher);
              localStorage.setItem('edugestor_teacher', JSON.stringify(updatedTeacher));
              
              // Also update in dynamic active users list
              const savedActive = localStorage.getItem('edugestor_active_users');
              if (savedActive) {
                const list = JSON.parse(savedActive);
                const updatedList = list.map((u: Teacher) => u.id === updatedTeacher.id ? updatedTeacher : u);
                localStorage.setItem('edugestor_active_users', JSON.stringify(updatedList));
                window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: updatedList }));
              }
              if (isFirebaseReadyForSync()) {
                saveTeacherToFirestore(updatedTeacher).catch(() => {
                  enqueueOfflineOperation('save_teacher', updatedTeacher, `Perfil de ${updatedTeacher.name}`);
                });
              } else {
                enqueueOfflineOperation('save_teacher', updatedTeacher, `Perfil de ${updatedTeacher.name}`);
              }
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
  const rawActiveList: Teacher[] = savedActiveRaw ? JSON.parse(savedActiveRaw) : mockAllTeachers;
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

            {/* Right Actions: Cloud Status + Primary Action */}
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {!firebaseUser && (
                <button
                  type="button"
                  onClick={handleLinkCloudAuth}
                  className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="Autentique com Google para ativar a sincronização em tempo real no Cloud Firestore"
                >
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                  <span>Conectar Nuvem</span>
                </button>
              )}

              <OfflineIndicator
                onForceSync={handleForceSync}
                onPreloadOffline={handlePreloadAllOffline}
                onOpenConflictsModal={() => setIsConflictModalOpen(true)}
                preloadStatus={preloadStatus}
                isPreloading={isPreloadingOffline}
                isSyncing={isSyncing}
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
        hasCloudAuth={Boolean(firebaseUser)}
        onLinkCloudAuth={handleLinkCloudAuth}
        canSwitchProfile={canUseSuperAdminSwitcher}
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
