import React, { useState, useEffect } from 'react';
import { Teacher, AuditLog, Invitation, School, Student, TurmaData } from '../types';
import { mockAllTeachers, deduplicateTeachers } from '../mockData';
import {
  saveTeacherToFirestore,
  deleteTeacherFromFirestore,
  batchSyncTurmas,
  batchSyncStudents,
  registerSchoolToFirestore,
  fetchSchoolsFromFirestore,
  reconcileSchoolAccessInFirestore,
  consolidateDuplicateTurmasInFirestore,
  recordAuditLog,
  isFirebaseReadyForSync,
  BOOTSTRAP_ADMIN_EMAIL
} from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';
import { appAlert } from '../utils/appDialogs';
import {
  getUniqueDiretorias,
  getSchoolsForDiretoria,
  findSchoolInDirectory,
  findCanonicalSchoolByIdOrName,
  registerSchoolInDirectory,
  syncSchoolDirectoryFromRemote,
  normalizeLegacySchoolFields,
  normalizeSchoolText,
  canonicalizeDiretoriaInput,
  canonicalizeSchoolName,
  belongsToSchool,
  areSameTurma,
  dedupeTurmaNames,
  consolidateDuplicateTurmas,
  deduplicateTurmaDisciplines,
  deduplicateTurmaTeacherNames,
  canonicalizeTeacherTurmasForSchool,
  getArchivedOnlyTurmaKeys,
  normalizeTurmaText,
  teacherHasTurma,
  DEFAULT_SCHOOL_NAME,
  toSchoolSlug
} from '../utils/schoolDirectory';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import SchoolCatalogManager from './SchoolCatalogManager';
import { loadStudentsFromOfflineVault } from '../utils/offlineDataVault';
import { 
  Users, 
  ShieldAlert, 
  Check, 
  X, 
  Mail, 
  Clock, 
  History, 
  UserCheck, 
  Plus, 
  Trash2, 
  Lock, 
  UserMinus, 
  CheckCircle,
  FileText,
  Search,
  Filter,
  UserPlus,
  RefreshCw,
  Edit,
  RotateCcw,
  Building2,
  ShieldCheck,
  Copy,
  MessageSquare,
  Share2,
  MapPin,
  ArrowRightLeft
} from 'lucide-react';

const getStatusLabelAndStyle = (status: string) => {
  switch (status) {
    case 'created':
    case 'Criado':
      return { label: 'Criado', color: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-900/60 dark:text-slate-400' };
    case 'processing':
    case 'Em processamento':
      return { label: 'Em processamento', color: 'bg-sky-50 text-sky-700 border-sky-105 dark:bg-sky-950/20 dark:text-sky-400' };
    case 'sent':
    case 'Enviado':
      return { label: 'Enviado', color: 'bg-indigo-50 text-indigo-700 border-indigo-105 dark:bg-indigo-950/20 dark:text-indigo-400' };
    case 'delivered':
    case 'email_delivered':
    case 'Entregue':
      return { label: 'Entregue', color: 'bg-emerald-50 text-emerald-700 border-emerald-105 dark:bg-emerald-950/20 dark:text-emerald-400' };
    case 'opened':
    case 'Aberto':
      return { label: 'Aberto', color: 'bg-teal-50 text-teal-700 border-teal-105 dark:bg-teal-950/20 dark:text-teal-400' };
    case 'register_started':
    case 'Cadastro iniciado':
      return { label: 'Cadastro iniciado', color: 'bg-purple-50 text-purple-700 border-purple-105 dark:bg-purple-950/20 dark:text-purple-400' };
    case 'register_completed':
    case 'Cadastro concluído':
      return { label: 'Cadastro concluído', color: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-105 dark:bg-fuchsia-950/20 dark:text-fuchsia-400' };
    case 'waiting_approval':
    case 'Aguardando aprovação':
      return { label: 'Aguardando aprovação', color: 'bg-amber-50 text-amber-700 border-amber-105 dark:bg-amber-950/20 dark:text-amber-400' };
    case 'approved':
    case 'Aprovado':
      return { label: 'Aprovado', color: 'bg-green-50 text-green-700 border-green-105 dark:bg-green-950/20 dark:text-green-400' };
    case 'rejected':
    case 'Rejeitado':
      return { label: 'Rejeitado', color: 'bg-rose-50 text-rose-700 border-rose-105 dark:bg-rose-950/20 dark:text-rose-450' };
    case 'expired':
    case 'Expirado':
      return { label: 'Expirado', color: 'bg-zinc-150 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-450' };
    case 'failed':
    case 'Falha no envio':
      return { label: 'Falha no envio', color: 'bg-red-50 text-red-700 border-red-105 dark:bg-red-950/20 dark:text-red-400' };
    default:
      return { label: status, color: 'bg-slate-50 text-slate-600 border-slate-205 dark:bg-slate-800 dark:text-slate-350' };
  }
};

interface ControleAcessoViewProps {
  teacher: Teacher;
  studentsCount: number;
  students?: Student[];
}

export default function ControleAcessoView({ teacher, studentsCount, students }: ControleAcessoViewProps) {
  const [activeTab, setActiveTab] = useState<'approvals' | 'users' | 'invites' | 'audit' | 'catalog'>('approvals');
  
  // States loaded from localStorage or initialized
  const [pendingUsers, setPendingUsers] = useState<Teacher[]>(() => {
    const saved = localStorage.getItem('edugestor_pending_users');
    return saved ? JSON.parse(saved) : [];
  });

  const [activeUsers, setActiveUsers] = useState<Teacher[]>(() => {
    const saved = localStorage.getItem('edugestor_active_users');
    const raw = saved ? JSON.parse(saved) : mockAllTeachers;
    const clean = deduplicateTeachers(raw);
    if (saved && clean.length !== raw.length) {
      localStorage.setItem('edugestor_active_users', JSON.stringify(clean));
    }
    return clean;
  });

  const [revokedUsers, setRevokedUsers] = useState<Teacher[]>(() => {
    const saved = localStorage.getItem('edugestor_revoked_users');
    return saved ? JSON.parse(saved) : [];
  });

  const [userSubTab, setUserSubTab] = useState<'active' | 'revoked'>('active');
  const [editingUser, setEditingUser] = useState<Teacher | null>(null);
  const [editRole, setEditRole] = useState<Teacher['role']>('professor');
  const [editDisciplines, setEditDisciplines] = useState<string>('');
  const [editTurmas, setEditTurmas] = useState<string[]>([]);
  const [editDiretoria, setEditDiretoria] = useState<string>('');
  const [editSchoolName, setEditSchoolName] = useState<string>('');
  const [editMunicipio, setEditMunicipio] = useState<string>('');
  const [editIsNewDiretoria, setEditIsNewDiretoria] = useState<boolean>(false);
  const [editNewDiretoria, setEditNewDiretoria] = useState<string>('');
  const [editNewMunicipio, setEditNewMunicipio] = useState<string>('');
  const [editIsNewSchool, setEditIsNewSchool] = useState<boolean>(false);
  const [editNewSchoolName, setEditNewSchoolName] = useState<string>('');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [dirVersion, setDirVersion] = useState<number>(0);
  const [isProcessingAccess, setIsProcessingAccess] = useState<boolean>(false);
  const [processingMessage, setProcessingMessage] = useState<string>('');

  const saveRevoked = (updated: Teacher[]) => {
    setRevokedUsers(updated);
    localStorage.setItem('edugestor_revoked_users', JSON.stringify(updated));
  };


  const [invitations, setInvitations] = useState<Invitation[]>(() => {
    const saved = localStorage.getItem('edugestor_invitations');
    return saved ? JSON.parse(saved) : [
      {
        id: 'invite_1',
        email: 'coordenador.novo@escola.sp.gov.br',
        role: 'coordenador',
        disciplines: ['Coordenação Pedagógica'],
        turmas: ['6ºA', '6ºB', '7ºA', '8ºA', '9ºA'],
        invitedBy: 'Diretora Sandra Mendes',
        createdAt: new Date().toLocaleDateString('pt-BR'),
        status: 'email_delivered'
      },
      {
        id: 'invite_2',
        email: 'prof.matematica@escola.sp.gov.br',
        role: 'professor',
        disciplines: ['Matemática'],
        turmas: ['6ºB', '7ºA'],
        invitedBy: 'Diretora Sandra Mendes',
        createdAt: new Date().toLocaleDateString('pt-BR'),
        status: 'email_delivered'
      }
    ];
  });

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => {
    const saved = localStorage.getItem('edugestor_audit_logs');
    return saved ? JSON.parse(saved) : [
      {
        id: 'log_1',
        timestamp: new Date(Date.now() - 3600000 * 2).toISOString(),
        action: 'login',
        userId: 'dir_sandra',
        userName: 'Diretora Sandra Mendes',
        userRole: 'diretor',
        details: 'Login efetuado com sucesso no sistema.',
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 'log_2',
        timestamp: new Date(Date.now() - 3600000 * 1.5).toISOString(),
        action: 'create_record',
        userId: 'prof_leandro',
        userName: 'Prof. Leandro Souza',
        userRole: 'professor',
        details: 'Criado novo registro pedagógico para o aluno Arthur Gabriel Santos.',
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 'log_3',
        timestamp: new Date(Date.now() - 3600000).toISOString(),
        action: 'invite_user',
        userId: 'dir_sandra',
        userName: 'Diretora Sandra Mendes',
        userRole: 'diretor',
        details: 'Gerado convite institucional para prof.matematica@escola.sp.gov.br.',
        schoolName: 'E.E. Professor Alcides dos Santos'
      }
    ];
  });

  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
  const isAdmin =
    ['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
    isSuperAdmin;

  const belongsToCurrentSchool = (u: Teacher) =>
    isSuperAdmin ||
    !u.school?.name ||
    belongsToSchool(u.school.name, teacher.school.name);

  const getTurmasForSchoolName = (targetSchoolName?: string): string[] => {
    const scopeSchool = targetSchoolName || (isSuperAdmin ? '' : teacher.school.name);
    const archivedKeys = getArchivedOnlyTurmaKeys(scopeSchool, !scopeSchool && isSuperAdmin);
    const collected: string[] = [];

    const saved = localStorage.getItem('edugestor_turmas');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            if (!t || t.status !== 'active' || !t.name) continue;
            if (!scopeSchool || belongsToSchool(t.schoolName, scopeSchool)) {
              collected.push(t.name);
            }
          }
        }
      } catch (e) {
        console.error('Error parsing edugestor_turmas', e);
      }
    }

    let sourceStudents: Student[] = Array.isArray(students) && students.length > 0 ? students : [];
    if (sourceStudents.length === 0) {
      try {
        const rawSt =
          localStorage.getItem('edugestor_students_backup') ||
          localStorage.getItem('edugestor_students');
        if (rawSt) sourceStudents = JSON.parse(rawSt);
      } catch {
        // ignore parse failure
      }
    }
    for (const s of sourceStudents) {
      if (!s?.turma || !isStudentActiveInTurma(s)) continue;
      if (archivedKeys.has(normalizeTurmaText(s.turma))) continue;
      if (!scopeSchool || belongsToSchool(s.schoolName, scopeSchool)) {
        collected.push(s.turma);
      }
    }

    const deduped = dedupeTurmaNames(collected);
    if (deduped.length > 0) {
      return deduped;
    }
    if (!scopeSchool || belongsToSchool(scopeSchool, DEFAULT_SCHOOL_NAME)) {
      return ['6ºA', '6ºB', '7ºA', '8ºA', '9ºA'];
    }
    return [];
  };

  const [availableTurmas, setAvailableTurmas] = useState<string[]>(() => getTurmasForSchoolName());

  useEffect(() => {
    setAvailableTurmas(getTurmasForSchoolName());
  }, [students, teacher.school.name, isSuperAdmin]);

  // Subscribe to real-time Firestore & local sync events
  useEffect(() => {
    fetchSchoolsFromFirestore()
      .then((remote) => {
        if (remote.length > 0) syncSchoolDirectoryFromRemote(remote);
      })
      .catch(() => {});

    const onActive = () => {
      const saved = localStorage.getItem('edugestor_active_users');
      if (saved) setActiveUsers(deduplicateTeachers(JSON.parse(saved)));
    };
    const onPending = () => {
      const saved = localStorage.getItem('edugestor_pending_users');
      if (saved) setPendingUsers(JSON.parse(saved));
    };
    const onRevoked = () => {
      const saved = localStorage.getItem('edugestor_revoked_users');
      if (saved) setRevokedUsers(JSON.parse(saved));
    };
    const onAudit = (e: Event) => {
      const detail = (e as CustomEvent<AuditLog[]>).detail;
      if (Array.isArray(detail)) {
        setAuditLogs(detail);
      } else {
        const saved = localStorage.getItem('edugestor_audit_logs');
        if (saved) setAuditLogs(JSON.parse(saved));
      }
    };
    const onTurmas = () => {
      setAvailableTurmas(getTurmasForSchoolName());
    };
    const onDir = () => setDirVersion((v) => v + 1);

    window.addEventListener('edugestor_active_users_updated', onActive);
    window.addEventListener('edugestor_pending_users_updated', onPending);
    window.addEventListener('edugestor_revoked_users_updated', onRevoked);
    window.addEventListener('edugestor_audit_logs_updated', onAudit);
    window.addEventListener('edugestor_turmas_updated', onTurmas);
    window.addEventListener('edugestor_school_directory_updated', onDir);
    return () => {
      window.removeEventListener('edugestor_active_users_updated', onActive);
      window.removeEventListener('edugestor_pending_users_updated', onPending);
      window.removeEventListener('edugestor_revoked_users_updated', onRevoked);
      window.removeEventListener('edugestor_audit_logs_updated', onAudit);
      window.removeEventListener('edugestor_turmas_updated', onTurmas);
      window.removeEventListener('edugestor_school_directory_updated', onDir);
    };
  }, [isSuperAdmin, teacher.school.name]);

  void dirVersion;
  const scopedPendingUsers = pendingUsers.filter(belongsToCurrentSchool);
  const scopedActiveUsers = activeUsers.filter((u) => {
    if (!belongsToCurrentSchool(u)) return false;
    if (isSuperAdmin && schoolFilter !== 'all') {
      return belongsToSchool(u.school?.name, schoolFilter);
    }
    return true;
  });
  const scopedRevokedUsers = revokedUsers.filter(belongsToCurrentSchool);
  const scopedInvitations = invitations.filter(
    (inv) => isSuperAdmin || !inv.school?.name || belongsToSchool(inv.school.name, teacher.school.name)
  );
  const distinctSchoolsForFilterMap = new Map<string, string>();
  for (const u of activeUsers) {
    const canon = canonicalizeSchoolName(u.school?.name);
    if (!canon) continue;
    const key = normalizeSchoolText(canon);
    if (!distinctSchoolsForFilterMap.has(key)) distinctSchoolsForFilterMap.set(key, canon);
  }
  const distinctSchoolsForFilter = Array.from(distinctSchoolsForFilterMap.values()).sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );

  // Invitation Form State
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'professor' | 'coordenador' | 'diretor' | 'vice-diretor'>('professor');
  const [inviteDisciplines, setInviteDisciplines] = useState('');
  const [inviteTurmas, setInviteTurmas] = useState<string[]>(() => {
    return availableTurmas.length > 0 ? [availableTurmas[0]] : [];
  });

  // Filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilterAction, setAuditFilterAction] = useState('all');

  // Custom confirmation modal state to bypass iframe confirm() block
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    confirmText: string;
    isDanger: boolean;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    description: '',
    confirmText: 'Confirmar',
    isDanger: false,
    onConfirm: () => {}
  });

  // Sync state helpers
  const savePending = (list: Teacher[]) => {
    setPendingUsers(list);
    localStorage.setItem('edugestor_pending_users', JSON.stringify(list));
    window.dispatchEvent(new CustomEvent('edugestor_pending_users_updated', { detail: list }));
  };

  const saveActive = (list: Teacher[]) => {
    const clean = deduplicateTeachers(list);
    setActiveUsers(clean);
    localStorage.setItem('edugestor_active_users', JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: clean }));
    return clean;
  };

  const saveInvites = (list: Invitation[]) => {
    setInvitations(list);
    localStorage.setItem('edugestor_invitations', JSON.stringify(list));
  };

  const syncTeacherRecord = async (
    target: Teacher,
    contextList: Teacher[]
  ): Promise<{ syncedToCloud: boolean; queuedOffline: boolean; error?: string }> => {
    if (!isFirebaseReadyForSync()) {
      enqueueOfflineOperation('save_teacher', target, `Educador: ${target.name}`);
      return { syncedToCloud: false, queuedOffline: true };
    }
    try {
      await saveTeacherToFirestore(target, contextList);
      return { syncedToCloud: true, queuedOffline: false };
    } catch (err: any) {
      enqueueOfflineOperation('save_teacher', target, `Educador: ${target.name}`);
      return {
        syncedToCloud: false,
        queuedOffline: true,
        error: err?.message || 'Falha ao gravar perfil docente na nuvem.',
      };
    }
  };

  interface ReconcileSummary {
    updatedTeachers: number;
    updatedUsers: number;
    updatedTurmas: number;
    updatedStudents: number;
    updatedObservations: number;
    failedWrites: number;
    queuedOffline: boolean;
    error?: string;
  }

  const reconcileAccessPermissions = async (
    contextList: Teacher[],
    affectedTurmas?: string[],
    targetSchoolName?: string
  ): Promise<ReconcileSummary> => {
    const summary: ReconcileSummary = {
      updatedTeachers: 0,
      updatedUsers: 0,
      updatedTurmas: 0,
      updatedStudents: 0,
      updatedObservations: 0,
      failedWrites: 0,
      queuedOffline: false,
    };
    try {
      const canonicalTargetSchool = canonicalizeSchoolName(targetSchoolName);
      const matchesTargetSchool = (recordSchool?: string) => {
        if (!canonicalTargetSchool) return true;
        return belongsToSchool(recordSchool, canonicalTargetSchool);
      };
      const matchesTargetTurma = (turmaName?: string) => {
        if (!affectedTurmas || affectedTurmas.length === 0) return true;
        return affectedTurmas.some((tm) => areSameTurma(tm, turmaName));
      };

      const savedTurmas = localStorage.getItem('edugestor_turmas');
      let allTurmas: TurmaData[] = [];
      let duplicateIdsToDelete: string[] = [];
      if (savedTurmas) {
        try {
          const parsed = JSON.parse(savedTurmas);
          if (Array.isArray(parsed)) {
            const consolidated = consolidateDuplicateTurmas(parsed);
            allTurmas = consolidated.turmas;
            duplicateIdsToDelete = consolidated.duplicateIds;
          }
        } catch {
          allTurmas = [];
        }
      }

      let turmasMutated = duplicateIdsToDelete.length > 0;
      const toSyncTurmas: TurmaData[] = [];
      const updatedAllTurmas = allTurmas.map((t) => {
        const canonSchool = canonicalizeSchoolName(t.schoolName) || t.schoolName;
        const schoolMatch = matchesTargetSchool(canonSchool);
        const turmaMatch = matchesTargetTurma(t.name);
        if (!schoolMatch || !turmaMatch) {
          return canonSchool !== t.schoolName ? { ...t, schoolName: canonSchool } : t;
        }

        const linkedProfessorsList = contextList.filter(
          (u) =>
            u.status !== 'revoked' &&
            u.status !== 'rejected' &&
            u.status !== 'pending' &&
            u.role === 'professor' &&
            belongsToSchool(u.school?.name, canonSchool) &&
            teacherHasTurma(u.turmas, t.name)
        );
        const linkedProfessors = linkedProfessorsList.map((u) => u.name);
        const preservedOtherTeachers = (t.teachers || []).filter((name) => {
          const matchedUser = contextList.find(
            (u) => u.name.trim().toLowerCase() === name.trim().toLowerCase()
          );
          return matchedUser && matchedUser.role !== 'professor' && belongsToSchool(matchedUser.school?.name, canonSchool);
        });
        const mergedTurmaTeachers = deduplicateTurmaTeacherNames([...linkedProfessors, ...preservedOtherTeachers]);
        const hasActiveTwin = allTurmas.some(
          (other) =>
            other.id !== t.id &&
            other.status === 'active' &&
            belongsToSchool(other.schoolName, canonSchool) &&
            areSameTurma(other.name, t.name)
        );
        const shouldReactivate =
          t.status === 'archived' && !hasActiveTwin && linkedProfessors.length > 0;
        const nextStatus: TurmaData['status'] = shouldReactivate ? 'active' : t.status;
        const nextTurma: TurmaData = {
          ...t,
          status: nextStatus,
          schoolName: canonSchool,
          teachers: mergedTurmaTeachers,
          disciplines: deduplicateTurmaDisciplines(t.disciplines || []),
        };
        if (
          nextTurma.status !== t.status ||
          nextTurma.schoolName !== t.schoolName ||
          JSON.stringify(nextTurma.teachers) !== JSON.stringify(t.teachers || [])
        ) {
          turmasMutated = true;
        }
        toSyncTurmas.push(nextTurma);
        return nextTurma;
      });

      // Ensure every assigned active turma has a backing active TurmaData document in target school
      if (canonicalTargetSchool && affectedTurmas && affectedTurmas.length > 0) {
        for (let idx = 0; idx < affectedTurmas.length; idx++) {
          const rawTurmaName = String(affectedTurmas[idx] || '').trim();
          if (!rawTurmaName) continue;
          const alreadyHasActive = updatedAllTurmas.some(
            (t) =>
              t.status === 'active' &&
              belongsToSchool(t.schoolName, canonicalTargetSchool) &&
              areSameTurma(t.name, rawTurmaName)
          );
          if (alreadyHasActive) continue;

          const assignedProfs = contextList.filter(
            (u) =>
              u.status !== 'revoked' &&
              u.status !== 'rejected' &&
              u.status !== 'pending' &&
              u.role === 'professor' &&
              belongsToSchool(u.school?.name, canonicalTargetSchool) &&
              teacherHasTurma(u.turmas, rawTurmaName)
          );
          if (assignedProfs.length === 0) continue;

          const schoolPart = toSchoolSlug('', canonicalTargetSchool).slice(0, 24);
          const turmaPart = normalizeTurmaText(rawTurmaName) || `t${idx}`;
          const createdTurma: TurmaData = {
            id: `t_${schoolPart}_${turmaPart}_${Date.now()}_${idx}`.slice(0, 120),
            name: rawTurmaName,
            year: String(new Date().getFullYear() >= 2026 ? new Date().getFullYear() : 2026),
            status: 'active',
            teachers: deduplicateTurmaTeacherNames(assignedProfs.map((u) => u.name)),
            disciplines: deduplicateTurmaDisciplines(assignedProfs.flatMap((u) => u.disciplines || [])),
            createdAt: new Date().toISOString(),
            schoolName: canonicalTargetSchool,
          };
          updatedAllTurmas.push(createdTurma);
          toSyncTurmas.push(createdTurma);
          turmasMutated = true;
        }
      }

      if (turmasMutated) {
        localStorage.setItem('edugestor_turmas', JSON.stringify(updatedAllTurmas));
        window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: updatedAllTurmas }));
      }
      if (duplicateIdsToDelete.length > 0 && isFirebaseReadyForSync()) {
        await consolidateDuplicateTurmasInFirestore(
          savedTurmas ? JSON.parse(savedTurmas) : updatedAllTurmas,
          contextList
        ).catch(() => {});
      }
      if (toSyncTurmas.length > 0) {
        if (isFirebaseReadyForSync()) {
          try {
            await batchSyncTurmas(toSyncTurmas, contextList);
            summary.updatedTurmas += toSyncTurmas.length;
          } catch (err: any) {
            summary.queuedOffline = true;
            summary.failedWrites += 1;
            if (!summary.error) summary.error = err?.message || 'Erro ao sincronizar turmas.';
            enqueueOfflineOperation('batch_sync_turmas', toSyncTurmas, 'Atualização de permissões em turmas');
          }
        } else {
          summary.queuedOffline = true;
          enqueueOfflineOperation('batch_sync_turmas', toSyncTurmas, 'Atualização de permissões em turmas (offline)');
        }
      }

      let allStudents: Student[] = Array.isArray(students) && students.length > 0 ? students : [];
      if (allStudents.length === 0) {
        try {
          const { students: idbStudents } = await loadStudentsFromOfflineVault();
          if (idbStudents && idbStudents.length > 0) {
            allStudents = idbStudents;
          }
        } catch {
          // ignore vault read error
        }
      }
      if (allStudents.length === 0) {
        const savedStudents =
          localStorage.getItem('edugestor_students_backup') ||
          localStorage.getItem('edugestor_students');
        if (savedStudents) allStudents = JSON.parse(savedStudents);
      }

      if (allStudents.length > 0) {
        const toSyncStudents = allStudents
          .filter((s) => matchesTargetTurma(s.turma) && matchesTargetSchool(s.schoolName))
          .map((s) => {
            const canon = canonicalizeSchoolName(s.schoolName);
            return canon && canon !== s.schoolName ? { ...s, schoolName: canon } : s;
          });
        if (toSyncStudents.length > 0) {
          if (isFirebaseReadyForSync()) {
            try {
              await batchSyncStudents(toSyncStudents, contextList);
              summary.updatedStudents += toSyncStudents.length;
            } catch (err: any) {
              summary.queuedOffline = true;
              summary.failedWrites += 1;
              if (!summary.error) summary.error = err?.message || 'Erro ao sincronizar permissões de alunos.';
              enqueueOfflineOperation('batch_sync', toSyncStudents, 'Atualização de permissões em prontuários');
            }
          } else {
            summary.queuedOffline = true;
            enqueueOfflineOperation('batch_sync', toSyncStudents, 'Atualização de permissões em prontuários (offline)');
          }
        }
      }

      if (isFirebaseReadyForSync()) {
        const rec = await reconcileSchoolAccessInFirestore({
          targetSchoolName: canonicalTargetSchool || teacher.school?.name,
          affectedTurmas,
          teachersContext: contextList,
          syncUsersDocs: true,
          preferContextOverRemote: true,
        });
        summary.updatedTeachers += rec.updatedTeachers;
        summary.updatedUsers += rec.updatedUsers;
        summary.updatedTurmas += rec.updatedTurmas;
        summary.updatedStudents += rec.updatedStudents;
        summary.updatedObservations += rec.updatedObservations;
        summary.failedWrites += rec.failedWrites || 0;
        if (rec.error && !summary.error) summary.error = rec.error;
      } else {
        summary.queuedOffline = true;
      }
      return summary;
    } catch (e: any) {
      console.warn('Erro ao reconciliar permissões em turmas/alunos:', e);
      return {
        ...summary,
        failedWrites: summary.failedWrites + 1,
        error: e?.message || 'Erro ao reconciliar permissões na nuvem.',
      };
    }
  };

  const handleManualSchoolReconcile = async () => {
    if (isProcessingAccess) return;
    if (!isFirebaseReadyForSync()) {
      void appAlert('Conecte-se com sua conta Google institucional online para sincronizar as permissões da escola na nuvem.', {
        title: 'Nuvem Indisponível',
        tone: 'warning',
      });
      return;
    }
    setIsProcessingAccess(true);
    setProcessingMessage('Sincronizando turmas, docentes e prontuários na nuvem...');
    try {
      const targetSchool = schoolFilter !== 'all' ? schoolFilter : teacher.school?.name;
      const summary = await reconcileAccessPermissions(activeUsers, undefined, targetSchool);
      if (summary.error || summary.failedWrites > 0) {
        void appAlert(
          `Sincronização concluída com avisos (${summary.error || `${summary.failedWrites} falha(s) de escrita`}). Prontuários atualizados: ${summary.updatedStudents}, Turmas: ${summary.updatedTurmas}, Contas (/users): ${summary.updatedUsers}.`,
          { title: 'Sincronização Parcial', tone: 'warning' }
        );
      } else {
        addAuditLog(
          'sync_school_permissions',
          `Reconciliação manual de permissões concluída em ${targetSchool || 'todas as escolas'}: ${summary.updatedTeachers} docentes, ${summary.updatedUsers} contas, ${summary.updatedTurmas} turmas, ${summary.updatedStudents} estudantes.`
        );
        void appAlert(
          `Permissões sincronizadas com sucesso na nuvem!\n\n• Contas RBAC (/users): ${summary.updatedUsers}\n• Docentes: ${summary.updatedTeachers}\n• Turmas: ${summary.updatedTurmas}\n• Prontuários de alunos: ${summary.updatedStudents}\n• Observações de conselho: ${summary.updatedObservations}`,
          { title: 'Permissões Sincronizadas', tone: 'success' }
        );
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  const addAuditLog = (action: string, details: string) => {
    const newLog = recordAuditLog({
      action,
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details,
      schoolName: teacher.school.name
    });
    setAuditLogs((prev) => [newLog, ...prev.filter((l) => l.id !== newLog.id)].slice(0, 500));
  };

  // Approval handlers (blocking cloud sync with explicit feedback)
  const handleApprove = async (reqUser: Teacher, chosenRole: Teacher['role'], chosenTurmas: string[]) => {
    if (isProcessingAccess) return;

    const normReqSchool = normalizeLegacySchoolFields(reqUser.school || teacher.school);
    const canonicalEntry = findCanonicalSchoolByIdOrName({
      schoolId: reqUser.schoolId,
      schoolName: normReqSchool.name,
      diretoriaEnsino: normReqSchool.diretoriaEnsino,
    });
    const resolvedSchool: School = {
      name: canonicalEntry?.name || normReqSchool.name || teacher.school.name,
      diretoriaEnsino: canonicalEntry?.diretoriaEnsino || normReqSchool.diretoriaEnsino || teacher.school.diretoriaEnsino,
      municipio: canonicalEntry?.municipio || normReqSchool.municipio || teacher.school.municipio || 'São Paulo',
    };
    const resolvedSchoolId =
      canonicalEntry?.id ||
      (resolvedSchool.diretoriaEnsino ? toSchoolSlug(resolvedSchool.diretoriaEnsino, resolvedSchool.name) : reqUser.schoolId);

    const schoolTurmasForReq = getTurmasForSchoolName(resolvedSchool.name);
    const cleanedChosen = canonicalizeTeacherTurmasForSchool(
      dedupeTurmaNames(chosenTurmas),
      schoolTurmasForReq,
      resolvedSchool.name
    );
    const finalTurmas =
      chosenRole === 'professor'
        ? cleanedChosen
        : cleanedChosen.length > 0
          ? cleanedChosen
          : schoolTurmasForReq.length > 0
            ? schoolTurmasForReq
            : availableTurmas;

    const reqEmailLower = reqUser.email?.toLowerCase().trim();
    const knownAuthUid =
      reqUser.authUid ||
      activeUsers.find((u) => u.email?.toLowerCase().trim() === reqEmailLower && u.authUid)?.authUid;
    const approvedUser: Teacher & { updatedAt?: string } = {
      ...reqUser,
      authUid: knownAuthUid,
      role: chosenRole,
      turmas: finalTurmas,
      school: resolvedSchool,
      schoolId: resolvedSchoolId,
      status: 'approved',
      updatedAt: new Date().toISOString(),
    };

    setIsProcessingAccess(true);
    setProcessingMessage(`Homologando ${reqUser.name} e gravando turmas na nuvem...`);
    try {
      const updatedPending = pendingUsers.filter(u => u.id !== reqUser.id);
      savePending(updatedPending);
      const cleanActive = saveActive([...activeUsers, approvedUser]);

      const teacherSync = await syncTeacherRecord(approvedUser, cleanActive);
      const reconcileRes = await reconcileAccessPermissions(
        cleanActive,
        chosenRole === 'professor' ? finalTurmas : undefined,
        approvedUser.school?.name
      );

      addAuditLog(
        'approve_user',
        `Aprovado cadastro do usuário ${reqUser.name} com perfil de ${chosenRole} e turmas: ${finalTurmas.join(', ') || 'Todas (Gestão)'}.`
      );

      if (teacherSync.error || reconcileRes.error || reconcileRes.failedWrites > 0) {
        void appAlert(
          `${reqUser.name} foi homologado(a) localmente, porém houve falha ao propagar completamente na nuvem: ${teacherSync.error || reconcileRes.error || `${reconcileRes.failedWrites} falha(s)`}. Clique em "Sincronizar Permissões" quando a conexão estabilizar.`,
          { title: 'Homologação com Aviso de Nuvem', tone: 'warning' }
        );
      } else if (teacherSync.queuedOffline || reconcileRes.queuedOffline) {
        void appAlert(
          `${reqUser.name} foi homologado(a) em fila offline e será enviado(a) automaticamente à nuvem assim que houver internet.`,
          { title: 'Acesso Homologado (Fila Offline)', tone: 'info' }
        );
      } else {
        const linkedNotice = knownAuthUid
          ? ''
          : '\n\nObservação: Este usuário ainda não vinculou a conta Google — as permissões serão aplicadas automaticamente no próximo login.';
        void appAlert(
          `Usuário ${reqUser.name} homologado como ${chosenRole} e gravado na nuvem (${finalTurmas.length} turma(s), ${reconcileRes.updatedStudents} aluno(s) atualizados).${linkedNotice}`,
          { title: 'Acesso Aprovado e Sincronizado', tone: 'success' }
        );
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  const handleReject = async (reqUser: Teacher) => {
    if (isProcessingAccess) return;
    setIsProcessingAccess(true);
    setProcessingMessage(`Rejeitando solicitação de ${reqUser.name}...`);
    try {
      const updatedPending = pendingUsers.filter(u => u.id !== reqUser.id);
      savePending(updatedPending);

      let cloudErr: string | null = null;
      if (isFirebaseReadyForSync()) {
        try {
          await deleteTeacherFromFirestore(reqUser.id);
        } catch (err: any) {
          cloudErr = err?.message || 'Erro ao excluir solicitação na nuvem.';
          enqueueOfflineOperation('delete_teacher', reqUser.id, `Rejeição de solicitação: ${reqUser.name}`);
        }
      } else {
        enqueueOfflineOperation('delete_teacher', reqUser.id, `Rejeição de solicitação: ${reqUser.name}`);
      }

      addAuditLog('reject_user', `Rejeitado cadastro do usuário solicitante ${reqUser.name} (${reqUser.email}).`);
      if (cloudErr) {
        void appAlert(`Solicitação removida localmente, mas houve aviso na nuvem (${cloudErr}). Enfileirado para reenvio.`, { title: 'Solicitação Rejeitada (Fila Offline)', tone: 'warning' });
      } else {
        void appAlert(`A solicitação de acesso de ${reqUser.name} foi rejeitada.`, { title: 'Solicitação Rejeitada', tone: 'info' });
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  // Revoke/Deactivate user handler with explicit preservation of pedagogical records
  const handleRevoke = (uId: string, uName: string) => {
    if (isProcessingAccess) return;
    if (uId === teacher.id) {
      void appAlert("Você não pode revogar seu próprio acesso administrativo!", { title: 'Ação Não Permitida', tone: 'warning' });
      return;
    }
    const targetUser = activeUsers.find(u => u.id === uId);
    if (!targetUser) return;

    setConfirmModal({
      isOpen: true,
      title: 'Desativar / Revogar Acesso de Usuário',
      description: `Atenção: Tem certeza que deseja revogar o acesso de "${uName}"?\n\nO profissional perderá o login no EduGestor.\n\n🛡️ GARANTIA INSTITUCIONAL (ESCOLA-MATRIZ): Conforme as diretrizes da escola e da SEDUC, TODOS os registros pedagógicos, notas, pareceres e ocorrências previamente cadastrados por ${uName} NÃO serão apagados. Eles permanecem 100% PRESERVADOS no patrimônio escolar com a autoria nominal original intacta.`,
      confirmText: 'Confirmar Revogação (Preservar Registros)',
      isDanger: true,
      onConfirm: async () => {
        if (isProcessingAccess) return;
        setIsProcessingAccess(true);
        setProcessingMessage(`Revogando acesso de ${uName} na nuvem...`);
        try {
          const revoked: Teacher = {
            ...targetUser,
            status: 'revoked',
            revokedAt: new Date().toISOString(),
            revokedBy: teacher.name
          };
          const updatedActive = activeUsers.filter(u => u.id !== uId);
          const updatedRevoked = [revoked, ...revokedUsers];

          const cleanActive = saveActive(updatedActive);
          saveRevoked(updatedRevoked);
          window.dispatchEvent(new CustomEvent('edugestor_revoked_users_updated', { detail: updatedRevoked }));

          const teacherSync = await syncTeacherRecord(revoked, cleanActive);
          const reconcileRes = await reconcileAccessPermissions(
            cleanActive,
            revoked.role === 'professor' ? revoked.turmas : undefined,
            revoked.school?.name
          );

          addAuditLog('revoke_user', `Acesso revogado para o colaborador ${uName}. Todos os registros cadastrados por ele foram mantidos intactos no patrimônio da Escola.`);
          setConfirmModal(prev => ({ ...prev, isOpen: false }));
          if (teacherSync.error || reconcileRes.error) {
            void appAlert(
              `Acesso de ${uName} revogado localmente, mas houve falha na nuvem (${teacherSync.error || reconcileRes.error}). Todos os registros anteriores continuam preservados na Escola.`,
              { title: 'Revogação com Aviso de Nuvem', tone: 'warning' }
            );
          } else {
            void appAlert(`Acesso de ${uName} revogado na nuvem com sucesso. Todos os registros anteriores continuam preservados na Escola.`, { title: 'Acesso Revogado', tone: 'info' });
          }
        } finally {
          setIsProcessingAccess(false);
          setProcessingMessage('');
        }
      }
    });
  };

  const handleReactivateUser = async (uId: string, uName: string) => {
    if (isProcessingAccess) return;
    const target = revokedUsers.find(u => u.id === uId);
    if (!target) return;

    setIsProcessingAccess(true);
    setProcessingMessage(`Reativando acesso de ${uName} e restaurando turmas na nuvem...`);
    try {
      const reactivated: Teacher & { updatedAt?: string } = {
        ...target,
        status: 'approved',
        revokedAt: undefined,
        revokedBy: undefined,
        updatedAt: new Date().toISOString(),
      };

      const updatedRevoked = revokedUsers.filter(u => u.id !== uId);
      const cleanActive = saveActive([...activeUsers, reactivated]);
      saveRevoked(updatedRevoked);
      window.dispatchEvent(new CustomEvent('edugestor_revoked_users_updated', { detail: updatedRevoked }));

      const teacherSync = await syncTeacherRecord(reactivated, cleanActive);
      const reconcileRes = await reconcileAccessPermissions(
        cleanActive,
        reactivated.role === 'professor' ? reactivated.turmas : undefined,
        reactivated.school?.name
      );

      addAuditLog('reactivate_user', `Acesso reativado para o colaborador ${uName}.`);
      if (teacherSync.error || reconcileRes.error || reconcileRes.failedWrites > 0) {
        void appAlert(
          `Acesso de ${uName} reativado localmente, mas houve aviso ao sincronizar na nuvem (${teacherSync.error || reconcileRes.error || `${reconcileRes.failedWrites} falha(s)`}).`,
          { title: 'Reativação com Aviso', tone: 'warning' }
        );
      } else {
        void appAlert(`Acesso de ${uName} reativado e sincronizado na nuvem com sucesso!`, { title: 'Acesso Reativado', tone: 'success' });
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  // Open Edit User Modal
  const handleOpenEditUser = (u: Teacher) => {
    const dirs = getUniqueDiretorias();
    const normU = normalizeLegacySchoolFields(u.school || {});
    const canonicalMatch = findCanonicalSchoolByIdOrName({
      schoolId: u.schoolId,
      schoolName: normU.name,
      diretoriaEnsino: normU.diretoriaEnsino,
    });
    const matchedDir = canonicalMatch
      ? dirs.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(canonicalMatch.diretoriaEnsino))
      : dirs.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(normU.diretoriaEnsino)) ||
        dirs[0];
    const initialDir = canonicalMatch?.diretoriaEnsino || matchedDir?.diretoriaEnsino || normU.diretoriaEnsino || 'Centro-Sul';
    const schoolsInDir = getSchoolsForDiretoria(initialDir);
    const matchedSchool = canonicalMatch
      ? schoolsInDir.find((s) => s.id === canonicalMatch.id || belongsToSchool(s.name, canonicalMatch.name))
      : schoolsInDir.find((s) => belongsToSchool(s.name, normU.name));
    const initialSchool = matchedSchool?.name || canonicalMatch?.name || normU.name || schoolsInDir[0]?.name || teacher.school.name;
    const initialMun =
      canonicalMatch?.municipio ||
      matchedSchool?.municipio ||
      matchedDir?.municipio ||
      normU.municipio ||
      'São Paulo';

    setEditingUser(u);
    setEditRole(u.role);
    setEditDisciplines(u.disciplines?.join(', ') || '');
    setEditTurmas(u.turmas || []);
    setEditDiretoria(initialDir);
    setEditSchoolName(initialSchool);
    setEditMunicipio(initialMun);
    setEditIsNewDiretoria(false);
    setEditNewDiretoria('');
    setEditNewMunicipio('');
    setEditIsNewSchool(!matchedSchool && schoolsInDir.length === 0);
    setEditNewSchoolName(!matchedSchool && schoolsInDir.length === 0 ? initialSchool : '');
  };

  const handleEditDiretoriaChange = (value: string) => {
    if (value === '__new__') {
      setEditIsNewDiretoria(true);
      setEditIsNewSchool(true);
      setEditNewDiretoria('');
      setEditNewMunicipio('');
      setEditNewSchoolName('');
      setEditTurmas([]);
      return;
    }
    setEditIsNewDiretoria(false);
    setEditDiretoria(value);
    const schools = getSchoolsForDiretoria(value);
    const matchedDir = getUniqueDiretorias().find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(value));
    if (matchedDir) setEditMunicipio(matchedDir.municipio);
    if (schools.length > 0) {
      setEditIsNewSchool(false);
      setEditSchoolName(schools[0].name);
      if (editingUser && !belongsToSchool(schools[0].name, editingUser.school?.name)) {
        setEditTurmas([]);
      }
    } else {
      setEditIsNewSchool(true);
      setEditNewSchoolName('');
      setEditTurmas([]);
    }
  };

  const handleEditSchoolChange = (value: string) => {
    if (value === '__new__') {
      setEditIsNewSchool(true);
      setEditNewSchoolName('');
      setEditTurmas([]);
      return;
    }
    setEditIsNewSchool(false);
    setEditSchoolName(value);
    if (editingUser && !belongsToSchool(value, editingUser.school?.name)) {
      const destTurmas = getTurmasForSchoolName(value);
      setEditTurmas((prev) => prev.filter((t) => destTurmas.some((dt) => areSameTurma(dt, t))));
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || isProcessingAccess) return;

    setIsProcessingAccess(true);
    setProcessingMessage(`Salvando alterações e propagando turmas de ${editingUser.name} na nuvem...`);
    try {
      const dirs = getUniqueDiretorias();
      const rawResolvedDir = canonicalizeDiretoriaInput(
        (editIsNewDiretoria ? editNewDiretoria : editDiretoria).trim() ||
          editingUser.school?.diretoriaEnsino ||
          'Centro-Sul'
      );
      const rawResolvedSchool = canonicalizeSchoolName(
        ((editIsNewDiretoria || editIsNewSchool) ? editNewSchoolName : editSchoolName).trim() ||
          editingUser.school?.name ||
          teacher.school.name
      );
      const normResolved = normalizeLegacySchoolFields({
        name: rawResolvedSchool,
        diretoriaEnsino: rawResolvedDir,
      });
      const resolvedDir = normResolved.diretoriaEnsino;
      const resolvedMun = editIsNewDiretoria
        ? (editNewMunicipio.trim() || 'São Paulo')
        : dirs.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(resolvedDir))?.municipio || editMunicipio || 'São Paulo';
      const resolvedSchool = normResolved.name;

      const existingDirEntry =
        findCanonicalSchoolByIdOrName({
          schoolName: resolvedSchool,
          diretoriaEnsino: resolvedDir,
        }) || findSchoolInDirectory(resolvedDir, resolvedSchool);
      let destSchoolId = existingDirEntry?.id || toSchoolSlug(resolvedDir, resolvedSchool);
      let destSchool: School = {
        name: existingDirEntry?.name || resolvedSchool,
        diretoriaEnsino: existingDirEntry?.diretoriaEnsino || resolvedDir,
        municipio: existingDirEntry?.municipio || resolvedMun,
      };

      const creatingNewSchool = Boolean((editIsNewDiretoria || editIsNewSchool) && !existingDirEntry && resolvedSchool && resolvedDir);
      if (creatingNewSchool) {
        const newEntry = registerSchoolInDirectory({
          name: destSchool.name,
          diretoriaEnsino: destSchool.diretoriaEnsino,
          municipio: destSchool.municipio,
          createdByUid: teacher.authUid,
          createdByEmail: teacher.email,
        });
        destSchoolId = newEntry.id;
        destSchool = {
          name: newEntry.name,
          diretoriaEnsino: newEntry.diretoriaEnsino,
          municipio: newEntry.municipio,
        };
        if (isFirebaseReadyForSync()) {
          await registerSchoolToFirestore(newEntry);
        }
      }

      const schoolChanged =
        !belongsToSchool(destSchool.name, editingUser.school?.name) ||
        normalizeSchoolText(destSchool.diretoriaEnsino) !== normalizeSchoolText(normalizeLegacySchoolFields({ diretoriaEnsino: editingUser.school?.diretoriaEnsino || '' }).diretoriaEnsino);

      const targetEditSchool = isSuperAdmin ? destSchool.name : (editingUser.school?.name || teacher.school.name);
      const cleanedEditTurmas = canonicalizeTeacherTurmasForSchool(
        dedupeTurmaNames(editTurmas),
        getTurmasForSchoolName(targetEditSchool),
        targetEditSchool
      );
      const updatedUser: Teacher & { updatedAt?: string } = {
        ...editingUser,
        role: editRole,
        disciplines: editDisciplines.split(',').map(d => d.trim()).filter(Boolean),
        turmas: cleanedEditTurmas,
        school: isSuperAdmin ? destSchool : editingUser.school,
        schoolId: isSuperAdmin ? destSchoolId : editingUser.schoolId,
        independentSchool: isSuperAdmin
          ? (schoolChanged ? (creatingNewSchool && editRole === 'professor' ? true : undefined) : editingUser.independentSchool)
          : editingUser.independentSchool,
        updatedAt: new Date().toISOString(),
      };

      const cleanActive = saveActive(activeUsers.map(u => u.id === editingUser.id ? updatedUser : u));
      const touchedTurmas = Array.from(new Set([...(editingUser.turmas || []), ...cleanedEditTurmas]));
      const teacherSync = await syncTeacherRecord(updatedUser, cleanActive);

      let reconcileSummary: ReconcileSummary;
      if (schoolChanged) {
        let s1: ReconcileSummary | null = null;
        if (editingUser.role !== 'professor') {
          s1 = await reconcileAccessPermissions(cleanActive, undefined, editingUser.school?.name);
        } else if ((editingUser.turmas || []).length > 0) {
          s1 = await reconcileAccessPermissions(cleanActive, editingUser.turmas, editingUser.school?.name);
        }
        const s2 =
          updatedUser.role !== 'professor'
            ? await reconcileAccessPermissions(cleanActive, undefined, updatedUser.school?.name)
            : cleanedEditTurmas.length > 0
              ? await reconcileAccessPermissions(cleanActive, cleanedEditTurmas, updatedUser.school?.name)
              : s1 || await reconcileAccessPermissions(cleanActive, undefined, updatedUser.school?.name);
        reconcileSummary = s2;
      } else {
        const affected =
          editingUser.role !== 'professor' || updatedUser.role !== 'professor' ? undefined : touchedTurmas;
        reconcileSummary = await reconcileAccessPermissions(cleanActive, affected, updatedUser.school?.name);
      }

      if (editingUser.id === teacher.id || (editingUser.email && teacher.email && editingUser.email.toLowerCase() === teacher.email.toLowerCase())) {
        if (localStorage.getItem('edugestor_teacher')) {
          localStorage.setItem('edugestor_teacher', JSON.stringify(updatedUser));
        } else if (sessionStorage.getItem('edugestor_teacher')) {
          sessionStorage.setItem('edugestor_teacher', JSON.stringify(updatedUser));
        }
      }

      if (isSuperAdmin && schoolChanged) {
        addAuditLog(
          'transfer_teacher_school',
          `Movimentação institucional de ${editingUser.name}: de "${editingUser.school?.name || 'N/I'}" (DE ${editingUser.school?.diretoriaEnsino || 'N/I'}) para "${destSchool.name}" (DE ${destSchool.diretoriaEnsino}). Prontuários da escola de origem preservados.`
        );
      } else {
        addAuditLog('change_permission', `Atualizado perfil e atribuições do colaborador ${editingUser.name} (Novo cargo: ${editRole}).`);
      }

      const savedName = editingUser.name;
      setEditingUser(null);

      if (teacherSync.error || reconcileSummary.error || reconcileSummary.failedWrites > 0) {
        void appAlert(
          `Dados de ${savedName} salvos localmente, mas houve erro ao propagar na nuvem: ${teacherSync.error || reconcileSummary.error || `${reconcileSummary.failedWrites} falha(s)`}. Use "Sincronizar Permissões" após verificar a conexão.`,
          { title: 'Atualizado com Aviso de Nuvem', tone: 'warning' }
        );
      } else if (teacherSync.queuedOffline || reconcileSummary.queuedOffline) {
        void appAlert(
          `Dados de ${savedName} atualizados em fila offline e serão enviados à nuvem assim que houver conexão.`,
          { title: 'Perfil Atualizado (Fila Offline)', tone: 'info' }
        );
      } else {
        void appAlert(
          schoolChanged && isSuperAdmin
            ? `${savedName} transferido(a) para ${destSchool.name} (DE ${destSchool.diretoriaEnsino}) e sincronizado(a) na nuvem!`
            : `Dados e turmas de ${savedName} salvos e sincronizados na nuvem (${reconcileSummary.updatedStudents} aluno(s) atualizados)!`,
          { title: schoolChanged && isSuperAdmin ? 'Transferência Concluída' : 'Perfil Atualizado na Nuvem', tone: 'success' }
        );
      }
    } catch (err: any) {
      void appAlert(
        `Não foi possível salvar as alterações na nuvem: ${err?.message || 'Erro inesperado'}.`,
        { title: 'Erro ao Salvar', tone: 'danger' }
      );
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  // Permission edit handler
  const handleChangeRole = async (uId: string, newRole: Teacher['role'], uName: string) => {
    if (isProcessingAccess) return;
    const previousRole = activeUsers.find(u => u.id === uId)?.role;
    let targetUpdated: Teacher | null = null;
    const updatedActive = activeUsers.map(u => {
      if (u.id === uId) {
        targetUpdated = { ...u, role: newRole, updatedAt: new Date().toISOString() } as Teacher;
        return targetUpdated;
      }
      return u;
    });
    if (!targetUpdated) return;

    setIsProcessingAccess(true);
    setProcessingMessage(`Alterando perfil de ${uName} na nuvem...`);
    try {
      const cleanActive = saveActive(updatedActive);
      const updatedTarget = targetUpdated;
      const scopeSchool =
        previousRole === 'super-admin' || newRole === 'super-admin'
          ? undefined
          : updatedTarget.school?.name;

      const teacherSync = await syncTeacherRecord(updatedTarget, cleanActive);
      const reconcileRes = await reconcileAccessPermissions(cleanActive, undefined, scopeSchool);
      addAuditLog('change_permission', `Alterado cargo do usuário ${uName} para ${newRole}.`);

      if (teacherSync.error || reconcileRes.error) {
        void appAlert(
          `Permissão de ${uName} alterada localmente para ${newRole}, mas houve falha na nuvem (${teacherSync.error || reconcileRes.error}).`,
          { title: 'Permissão com Aviso', tone: 'warning' }
        );
      } else {
        void appAlert(`Permissão de ${uName} atualizada para ${newRole} e sincronizada na nuvem.`, { title: 'Permissão Atualizada', tone: 'success' });
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  // Invite handler
  const handleSendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;

    // Check if already invited
    if (invitations.some(i => i.email.toLowerCase() === inviteEmail.toLowerCase().trim())) {
      void appAlert("Este e-mail já possui um convite pendente.", { title: 'Convite Duplicado', tone: 'warning' });
      return;
    }

    const newInvite: Invitation = {
      id: 'invite_' + Date.now(),
      email: inviteEmail.trim().toLowerCase(),
      role: inviteRole,
      disciplines: inviteDisciplines.split(',').map(d => d.trim()).filter(Boolean),
      turmas: inviteTurmas,
      school: teacher.school,
      invitedBy: teacher.name,
      createdAt: new Date().toLocaleDateString('pt-BR'),
      status: 'email_delivered'
    };

    const updated = [newInvite, ...invitations];
    saveInvites(updated);
    addAuditLog('invite_user', `Gerado convite de acesso para o e-mail institucional ${inviteEmail}.`);

    void appAlert(`Convite gerado com sucesso para ${inviteEmail}! Ao registrar-se com esse e-mail, o professor será aprovado e vinculado automaticamente.`, { title: 'Convite Gerado', tone: 'success' });
    setInviteEmail('');
    setInviteDisciplines('');
  };

  const handleCancelInvite = (id: string, email: string) => {
    setConfirmModal({
      isOpen: true,
      title: 'Cancelar Convite Emitido',
      description: `Tem certeza que deseja cancelar e excluir o convite pré-autorizado para o e-mail ${email}? Ele não poderá mais usá-lo para registrar-se com homologação direta.`,
      confirmText: 'Sim, Excluir Convite',
      isDanger: true,
      onConfirm: () => {
        const updated = invitations.filter(i => i.id !== id);
        saveInvites(updated);
        addAuditLog('cancel_invite', `Cancelado convite de acesso pendente para ${email}.`);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const handleResendInvite = (id: string, email: string) => {
    const updated = invitations.map(inv => {
      if (inv.id === id) {
        return { 
          ...inv, 
          status: 'email_delivered' as const, 
          createdAt: new Date().toLocaleDateString('pt-BR')
        };
      }
      return inv;
    });
    saveInvites(updated);
    addAuditLog('resend_invite', `Reenviado convite de acesso pendente para ${email}. Link de ativação regenerado.`);
    void appAlert(`Convite reenviado com sucesso para ${email}!`, { title: 'Convite Reenviado', tone: 'success' });
  };

  const handleCopyInviteLink = (inv: Invitation) => {
    const inviteUrl = `${window.location.origin}?invite=${inv.id}&email=${encodeURIComponent(inv.email)}`;
    navigator.clipboard.writeText(inviteUrl);
    void appAlert(`Link de convite copiado para a área de transferência!\n\n${inviteUrl}\n\nEnvie este link diretamente ao professor.`, { title: 'Link Copiado', tone: 'success' });
  };

  const handleShareWhatsAppInvite = (inv: Invitation) => {
    const inviteUrl = `${window.location.origin}?invite=${inv.id}&email=${encodeURIComponent(inv.email)}`;
    const msg = `*EduGestor IA - Convite de Acesso Docente*\n\nOlá! Você foi convidado(a) para acessar a plataforma da escola *${teacher.school.name}* com perfil de *${inv.role.toUpperCase()}*.\n\n📚 *Disciplinas:* ${inv.disciplines?.join(', ') || 'Todas'}\n🏫 *Turmas:* ${inv.turmas?.join(', ')}\n\nPara homologar seu acesso com segurança, clique no link oficial:\n${inviteUrl}`;
    const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const handleInstantHomologate = async (inv: Invitation) => {
    if (isProcessingAccess) return;
    const rawName = inv.email.split('@')[0].replace(/[._-]/g, ' ');
    const formattedName = rawName.replace(/\b\w/g, l => l.toUpperCase());

    const baseSchool = inv.school || teacher.school;
    const normSchool = normalizeLegacySchoolFields(baseSchool);
    const canonicalEntry = findCanonicalSchoolByIdOrName({
      schoolName: normSchool.name,
      diretoriaEnsino: normSchool.diretoriaEnsino,
    });
    const resolvedSchool: School = {
      name: canonicalEntry?.name || normSchool.name || teacher.school.name,
      diretoriaEnsino: canonicalEntry?.diretoriaEnsino || normSchool.diretoriaEnsino || teacher.school.diretoriaEnsino,
      municipio: canonicalEntry?.municipio || normSchool.municipio || teacher.school.municipio || 'São Paulo',
    };
    const resolvedSchoolId =
      canonicalEntry?.id ||
      (resolvedSchool.diretoriaEnsino ? toSchoolSlug(resolvedSchool.diretoriaEnsino, resolvedSchool.name) : teacher.schoolId);

    const invSchoolTurmas = getTurmasForSchoolName(resolvedSchool.name);
    const newActiveUser: Teacher & { updatedAt?: string } = {
      id: 'prof_' + Date.now(),
      name: `Prof(a). ${formattedName}`,
      email: inv.email.toLowerCase().trim(),
      role: inv.role,
      disciplines: inv.disciplines && inv.disciplines.length > 0 ? inv.disciplines : ['Língua Portuguesa'],
      turmas: canonicalizeTeacherTurmasForSchool(
        dedupeTurmaNames(inv.turmas && inv.turmas.length > 0 ? inv.turmas : ['6ºA', '6ºB']),
        invSchoolTurmas,
        resolvedSchool.name
      ),
      school: resolvedSchool,
      schoolId: resolvedSchoolId,
      status: 'approved',
      updatedAt: new Date().toISOString(),
    };

    setIsProcessingAccess(true);
    setProcessingMessage(`Homologando convite de ${newActiveUser.name} na nuvem...`);
    try {
      const cleanActive = saveActive([...activeUsers, newActiveUser]);
      const teacherSync = await syncTeacherRecord(newActiveUser, cleanActive);
      const reconcileRes = await reconcileAccessPermissions(cleanActive, newActiveUser.turmas, newActiveUser.school?.name);

      const updatedInvites = invitations.map(i => i.id === inv.id ? { ...i, status: 'approved' as const } : i);
      saveInvites(updatedInvites);

      addAuditLog('homologate_user', `Acesso do convidado ${inv.email} homologado e ativado diretamente pela Gestão.`);
      if (teacherSync.error || reconcileRes.error) {
        void appAlert(
          `${newActiveUser.name} homologado(a) localmente, porém houve falha ao sincronizar na nuvem (${teacherSync.error || reconcileRes.error}).`,
          { title: 'Homologação com Aviso', tone: 'warning' }
        );
      } else {
        void appAlert(`Professor(a) ${newActiveUser.name} homologado(a) e sincronizado(a) na nuvem com sucesso!`, { title: 'Usuário Homologado', tone: 'success' });
      }
    } finally {
      setIsProcessingAccess(false);
      setProcessingMessage('');
    }
  };

  const handleToggleInviteTurma = (t: string) => {
    if (inviteTurmas.includes(t)) {
      setInviteTurmas(inviteTurmas.filter(item => item !== t));
    } else {
      setInviteTurmas([...inviteTurmas, t]);
    }
  };

  // Audit Logs filtering
  const filteredLogs = auditLogs.filter(log => {
    const matchesSchool = isSuperAdmin || !log.schoolName || log.schoolName === teacher.school.name;
    const matchesSearch = 
      log.userName.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.details.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.userRole.toLowerCase().includes(auditSearch.toLowerCase());
    
    const matchesAction = 
      auditFilterAction === 'all' || 
      log.action === auditFilterAction;

    return matchesSchool && matchesSearch && matchesAction;
  });

  return (
    <div className="space-y-6 animate-fade-in" id="controle-acesso-view">
      {/* Title Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <ShieldAlert className="w-5 h-5 mr-2 text-indigo-600 dark:text-indigo-400" /> Controle de Acesso e Segurança (LGPD)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Gerencie colaboradores, configure permissões oficiais da escola <strong>{teacher.school.name}</strong> e acompanhe logs de auditoria.
          </p>
        </div>
      </div>

      {/* Institutional School Matrix Banner */}
      <div className="p-4 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-900 dark:to-indigo-950/40 border border-blue-200/80 dark:border-indigo-900/50 rounded-2xl flex items-start gap-3.5 shadow-xs">
        <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
          <Building2 className="w-5 h-5" />
        </div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Escola-Matriz: {teacher.school.name}
            </h3>
            <span className="text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 px-2 py-0.5 rounded-full uppercase tracking-wider">
              DE: {teacher.school.diretoriaEnsino}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            A Escola é a matriz detentora permanente de todos os prontuários, apontamentos e ocorrências pedagógicas. 
            A entrada, movimentação ou revogação de docentes e gestores <strong>não apaga nem afeta</strong> os registros históricos cadastrados no acervo dos alunos.
          </p>
        </div>
      </div>

      {isProcessingAccess && (
        <div className="p-3.5 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl flex items-center gap-2.5 text-xs font-semibold text-blue-800 dark:text-blue-200">
          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          <span>{processingMessage || 'Sincronizando alterações na nuvem...'}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-slate-200 dark:border-slate-800" id="access-tabs">
        <button
          onClick={() => setActiveTab('approvals')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'approvals' 
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          <span>Aprovações Pendentes ({scopedPendingUsers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('users')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'users' 
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Usuários Ativos ({scopedActiveUsers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('invites')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'invites' 
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Mail className="w-4 h-4" />
          <span>Convites Oficiais ({scopedInvitations.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('audit')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'audit' 
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Log de Auditoria</span>
        </button>

        {isAdmin && (
          <button
            onClick={() => setActiveTab('catalog')}
            className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
              activeTab === 'catalog'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Catálogo de Escolas</span>
          </button>
        )}
      </div>

      {/* Tab Contents */}
      <div className="space-y-4">
        {/* Approvals tab */}
        {activeTab === 'approvals' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800/60">
              <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">Aprovação de Novos Professores</h3>
              <span className="text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400 font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">Padrão Seduc-SP</span>
            </div>

            {scopedPendingUsers.length === 0 ? (
              <div className="text-center py-10 space-y-2">
                <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto" />
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-200">Nenhuma solicitação pendente</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">Todos os novos cadastros foram avaliados. Novos professores que se registrarem para esta escola aparecerão aqui para validação imediata.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-150 dark:divide-slate-800/50">
                {scopedPendingUsers.map((pUser) => {
                  const schoolSpecific = getTurmasForSchoolName(pUser.school?.name);
                  const rowTurmas = dedupeTurmaNames([
                    ...(schoolSpecific.length > 0 ? schoolSpecific : availableTurmas),
                    ...(pUser.turmas || []),
                  ]);
                  return (
                    <PendingRow 
                      key={pUser.id} 
                      reqUser={pUser}
                      availableTurmas={rowTurmas.length > 0 ? rowTurmas : availableTurmas}
                      onApprove={handleApprove} 
                      onReject={handleReject}
                      disabled={isProcessingAccess}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Users tab */}
        {activeTab === 'users' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800/60">
              <div>
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">
                  Gestão de Equipe & Perfis de Acesso
                </h3>
                <p className="text-xs text-slate-500">
                  Coordenadores e diretores podem ajustar cargos, turmas atribuídas e desativar acessos com preservação perpétua dos registros.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {userSubTab === 'active' && (
                  <button
                    type="button"
                    onClick={handleManualSchoolReconcile}
                    disabled={isProcessingAccess}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    title="Reconciliar permissões de turmas e prontuários de toda a escola na nuvem"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isProcessingAccess ? 'animate-spin' : ''}`} />
                    <span>Sincronizar Permissões da Escola</span>
                  </button>
                )}

                {isSuperAdmin && distinctSchoolsForFilter.length > 1 && userSubTab === 'active' && (
                  <select
                    value={schoolFilter}
                    onChange={(e) => setSchoolFilter(e.target.value)}
                    aria-label="Filtrar colaboradores por escola"
                    className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <option value="all">Todas as Escolas ({activeUsers.length})</option>
                    {distinctSchoolsForFilter.map((sName) => (
                      <option key={sName} value={sName}>
                        {sName}
                      </option>
                    ))}
                  </select>
                )}

                {/* Sub-tabs: Active vs Revoked Users */}
                <div className="flex items-center space-x-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setUserSubTab('active')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      userSubTab === 'active'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    Colaboradores Ativos ({scopedActiveUsers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setUserSubTab('revoked')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      userSubTab === 'revoked'
                        ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    Acessos Revogados ({scopedRevokedUsers.length})
                  </button>
                </div>
              </div>
            </div>

            {userSubTab === 'active' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase tracking-wider font-bold">
                      <th className="py-3 px-2">Colaborador</th>
                      <th className="py-3 px-2">Documento / Matrícula</th>
                      <th className="py-3 px-2">Atribuição / Turmas</th>
                      <th className="py-3 px-2">Função / Permissão</th>
                      <th className="py-3 px-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                    {scopedActiveUsers.map((u, idx) => (
                      <tr key={`${u.id}-${idx}`} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/20">
                        <td className="py-3 px-2">
                          <div className="font-bold text-slate-800 dark:text-slate-200">{u.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{u.email}</div>
                          {u.school?.name && (
                            <div className="text-[10px] text-blue-700 dark:text-blue-400 font-semibold mt-0.5 flex items-center gap-1">
                              <Building2 className="w-3 h-3 shrink-0" />
                              <span>{u.school.name} · DE {u.school.diretoriaEnsino}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          <div>CPF: {u.cpf || 'Não informado'}</div>
                          <div>RGF: {u.matricula || '---'}</div>
                        </td>
                        <td className="py-3 px-2">
                          <div className="text-[10px] font-bold text-slate-600 dark:text-slate-350">{u.disciplines?.join(', ') || '---'}</div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            {u.turmas?.map(t => (
                              <span key={t} className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-1 py-0.2 rounded text-[9px] font-bold">{t}</span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-2">
                          <select
                            value={u.role}
                            onChange={(e) => handleChangeRole(u.id, e.target.value as Teacher['role'], u.name)}
                            disabled={u.id === teacher.id || isProcessingAccess}
                            className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-700 dark:text-slate-300 focus:outline-hidden disabled:opacity-60 cursor-pointer"
                          >
                            <option value="professor">Professor</option>
                            <option value="coordenador">Coordenador Pedagógico</option>
                            <option value="diretor">Diretor</option>
                            <option value="vice-diretor">Vice-Diretor</option>
                            {u.role === 'super-admin' && <option value="super-admin">Super Administrador</option>}
                          </select>
                        </td>
                        <td className="py-3 px-2 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditUser(u)}
                              disabled={isProcessingAccess}
                              className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer inline-flex items-center space-x-1"
                              title="Editar Atribuição de Turmas e Disciplinas"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              <span className="text-[10px] font-bold hidden md:inline">Editar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRevoke(u.id, u.name)}
                              disabled={u.id === teacher.id || isProcessingAccess}
                              className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-450 p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/20 disabled:opacity-40 cursor-pointer inline-flex items-center space-x-1"
                              title="Revogar Acesso (Os registros do professor serão 100% preservados)"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              <span className="text-[10px] font-bold hidden md:inline">Revogar</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Revoked Users Table */
              <div className="overflow-x-auto space-y-3">
                <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Os registros e pareceres cadastrados por estes profissionais permanecem permanentemente salvos nos prontuários dos alunos da Escola.</span>
                  </div>
                </div>

                {scopedRevokedUsers.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 text-xs">
                    Nenhum colaborador com acesso revogado no momento.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase tracking-wider font-bold">
                        <th className="py-3 px-2">Colaborador</th>
                        <th className="py-3 px-2">Função Anterior</th>
                        <th className="py-3 px-2">Data da Revogação</th>
                        <th className="py-3 px-2">Revogado Por</th>
                        <th className="py-3 px-2 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                      {scopedRevokedUsers.map((u, idx) => (
                        <tr key={`${u.id}-${idx}`} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/20">
                          <td className="py-3 px-2">
                            <div className="font-bold text-slate-800 dark:text-slate-200 line-through opacity-75">{u.name}</div>
                            <div className="text-[10px] text-slate-400 font-mono">{u.email}</div>
                          </td>
                          <td className="py-3 px-2 capitalize font-semibold text-slate-600 dark:text-slate-400">
                            {u.role}
                          </td>
                          <td className="py-3 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {u.revokedAt ? new Date(u.revokedAt).toLocaleString('pt-BR') : 'Data não registrada'}
                          </td>
                          <td className="py-3 px-2 text-slate-600 dark:text-slate-400 font-medium">
                            {u.revokedBy || 'Coordenação Geral'}
                          </td>
                          <td className="py-3 px-2 text-right">
                            <button
                              type="button"
                              disabled={isProcessingAccess}
                              onClick={() => handleReactivateUser(u.id, u.name)}
                              className="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 cursor-pointer inline-flex items-center space-x-1"
                              title="Reativar acesso para este colaborador"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reativar Acesso</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}

        {/* Invitations tab */}
        {activeTab === 'invites' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Create Invitation Form */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-1">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <UserPlus className="w-4 h-4 mr-1 text-indigo-500" /> Novo Convite Seguro
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">Gere um convite para e-mail oficial. O professor já entra aprovado e homologado para evitar erros.</p>
              </div>

              <form onSubmit={handleSendInvite} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">E-mail Institucional ou Pessoal</label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="exemplo@escola.sp.gov.br"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">Perfil de Acesso</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as any)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden text-xs cursor-pointer"
                  >
                    <option value="professor">Professor</option>
                    <option value="coordenador">Coordenador Pedagógico</option>
                    <option value="diretor">Diretor</option>
                    <option value="vice-diretor">Vice-Diretor</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">Disciplina(s) (separadas por vírgula)</label>
                  <input
                    type="text"
                    required={inviteRole === 'professor'}
                    value={inviteDisciplines}
                    onChange={(e) => setInviteDisciplines(e.target.value)}
                    placeholder="Matemática, Física"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">Turmas Autorizadas</label>
                  <div className="grid grid-cols-3 gap-2 bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200/50 dark:border-slate-800/80">
                    {availableTurmas.map(t => {
                      const isSelected = inviteTurmas.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => handleToggleInviteTurma(t)}
                          className={`p-1.5 text-[10px] font-bold rounded-md border text-center transition-all cursor-pointer ${
                            isSelected 
                              ? 'bg-indigo-600 border-indigo-600 text-white' 
                              : 'bg-white dark:bg-slate-900 border-slate-250 dark:border-slate-850 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
                          }`}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 rounded-lg text-xs transition-colors flex items-center justify-center space-x-1 shadow-sm cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Emitir Convite de Vínculo</span>
                </button>
              </form>
            </div>

            {/* Invitations List */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">Convites Emitidos Pendentes</h3>
                <p className="text-xs text-slate-400 mt-1">Esses e-mails estão pré-autorizados. O cadastro deles é feito sob demanda.</p>
              </div>

              {scopedInvitations.length === 0 ? (
                <div className="text-center py-12 text-slate-450 dark:text-slate-650">
                  <Mail className="w-10 h-10 text-slate-350 dark:text-slate-700 mx-auto mb-2" />
                  <p className="text-xs font-bold">Nenhum convite ativo pendente</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Utilize o formulário ao lado para pré-autorizar e-mails.</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[400px] overflow-y-auto pr-2">
                  {scopedInvitations.map((inv) => {
                    const statusCfg = getStatusLabelAndStyle(inv.status);
                    return (
                      <div 
                        key={inv.id} 
                        className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl"
                      >
                        <div className="space-y-1 text-xs">
                          <div className="flex items-center space-x-2">
                            <span className="font-extrabold text-slate-850 dark:text-slate-100">{inv.email}</span>
                            <span className="bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-indigo-100 dark:border-indigo-900/50">
                              {inv.role}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-450 space-y-0.5">
                            <div><strong>Disciplinas:</strong> {inv.disciplines?.join(', ') || 'Todas (Gestão)'}</div>
                            <div><strong>Turmas:</strong> {inv.turmas?.join(', ')}</div>
                            <div className="text-[9px] italic text-slate-400">Autorizado por: {inv.invitedBy} em {inv.createdAt}</div>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-full border text-[9px] font-extrabold uppercase tracking-wider ${statusCfg.color}`}>
                            {statusCfg.label}
                          </span>

                          <div className="flex items-center space-x-1.5">
                            {/* Copiar Link Seguro */}
                            <button
                              type="button"
                              onClick={() => handleCopyInviteLink(inv)}
                              className="bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-lg text-[10px] font-bold flex items-center space-x-1 transition-colors cursor-pointer"
                              title="Copiar Link de Convite Seguro para área de transferência"
                            >
                              <Copy className="w-3 h-3 text-slate-500" />
                              <span>Copiar Link</span>
                            </button>

                            {/* Enviar via WhatsApp */}
                            <button
                              type="button"
                              onClick={() => handleShareWhatsAppInvite(inv)}
                              className="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-1 rounded-lg text-[10px] font-bold flex items-center space-x-1 transition-colors cursor-pointer"
                              title="Enviar link de ativação diretamente no WhatsApp do docente"
                            >
                              <MessageSquare className="w-3 h-3 text-emerald-600" />
                              <span>WhatsApp</span>
                            </button>

                            {/* Homologação Imediata */}
                            {inv.status !== 'approved' && (
                              <button
                                type="button"
                                disabled={isProcessingAccess}
                                onClick={() => handleInstantHomologate(inv)}
                                className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-2 py-1 rounded-lg text-[10px] font-bold flex items-center space-x-1 transition-colors cursor-pointer shadow-xs"
                                title="Homologar e ativar este professor imediatamente sem aguardar e-mail"
                              >
                                <CheckCircle className="w-3 h-3" />
                                <span>Homologar Agora</span>
                              </button>
                            )}

                            <button
                              onClick={() => handleResendInvite(inv.id, inv.email)}
                              className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-1.5 hover:bg-white dark:hover:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
                              title="Regenerar Token & Reenviar Convite"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>

                            <button
                              onClick={() => handleCancelInvite(inv.id, inv.email)}
                              className="text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 p-1.5 hover:bg-white dark:hover:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
                              title="Cancelar Autorização de Convite"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Audit Logs tab */}
        {activeTab === 'audit' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">Trilha Auditável de Eventos do Sistema</h3>
                <p className="text-xs text-slate-400">Registro inalterável em conformidade legal com a segurança escolar e LDB.</p>
              </div>

              {/* Filtering layout */}
              <div className="flex items-center space-x-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Buscar nos logs..."
                    className="bg-slate-50 dark:bg-slate-950 border border-slate-250 dark:border-slate-800 rounded-lg pl-8 pr-2.5 py-1 text-xs focus:outline-hidden focus:border-indigo-500"
                  />
                </div>

                <select
                  value={auditFilterAction}
                  onChange={(e) => setAuditFilterAction(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-250 dark:border-slate-800 rounded-lg px-2 py-1 text-xs focus:outline-hidden cursor-pointer"
                >
                  <option value="all">Todas Ações</option>
                  <option value="login">Login</option>
                  <option value="logout">Logout</option>
                  <option value="create_record">Criação Registros</option>
                  <option value="edit_record">Retificações</option>
                  <option value="soft_delete">Exclusão Segura</option>
                  <option value="restore_record">Reativação Registro</option>
                  <option value="print_record">Impressão Física</option>
                  <option value="generate_pdf">Geração de PDFs</option>
                  <option value="update_delivery_status">Entrega de Documentos</option>
                  <option value="approve_user">Aprovação Usuário</option>
                  <option value="reject_user">Rejeição Usuário</option>
                  <option value="change_permission">Alt. Permissão</option>
                  <option value="transfer_teacher_school">Transferência de Escola</option>
                  <option value="invite_user">Convites Emitidos</option>
                </select>
              </div>
            </div>

            {/* Logs List */}
            <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
              {filteredLogs.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-xs font-bold">
                  Nenhum log de auditoria correspondente aos filtros.
                </div>
              ) : (
                filteredLogs.map((log) => (
                  <div 
                    key={log.id} 
                    className="flex flex-col sm:flex-row sm:items-start sm:justify-between p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200/60 dark:border-slate-850 rounded-xl text-xs gap-2"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-100">{log.userName}</span>
                        <span className="text-[10px] bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-1.5 py-0.2 rounded font-semibold uppercase tracking-wider">
                          {log.userRole}
                        </span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold uppercase tracking-wider font-mono ${getLogBadgeClass(log.action)}`}>
                          {log.action}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-350 text-[11px] font-medium">{log.details}</p>
                      <div className="text-[9px] text-slate-400 font-mono flex items-center space-x-2">
                        <span>ID Usuário: {log.userId}</span>
                        <span>•</span>
                        <span>Escola: {log.schoolName}</span>
                      </div>
                    </div>
                    
                    <span className="text-[10px] text-slate-400 font-mono shrink-0 pt-0.5">
                      {new Date(log.timestamp).toLocaleString('pt-BR')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* School Catalog tab */}
        {activeTab === 'catalog' && isAdmin && (
          <SchoolCatalogManager
            teacher={teacher}
            activeUsers={activeUsers}
            pendingUsers={pendingUsers}
            students={students || []}
            onCatalogMutated={() => {
              const savedAct = localStorage.getItem('edugestor_active_users');
              if (savedAct) setActiveUsers(deduplicateTeachers(JSON.parse(savedAct)));
              const savedPend = localStorage.getItem('edugestor_pending_users');
              if (savedPend) setPendingUsers(JSON.parse(savedPend));
              setAvailableTurmas(getTurmasForSchoolName());
              setDirVersion((v) => v + 1);
            }}
          />
        )}
      </div>

      {/* Modern Custom Confirmation Dialog */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/85 backdrop-blur-xs animate-fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-850 p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center space-x-3 text-rose-500">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-extrabold text-slate-850 dark:text-slate-100 tracking-tight">
                {confirmModal.title}
              </h3>
            </div>
            
            <p className="text-xs text-slate-600 dark:text-slate-350 leading-relaxed">
              {confirmModal.description}
            </p>

            <div className="flex items-center justify-end space-x-2.5 pt-2">
              <button
                type="button"
                disabled={isProcessingAccess}
                onClick={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                className="px-3.5 py-2 border border-slate-250 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-850 disabled:opacity-50 text-slate-600 dark:text-slate-400 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Voltar / Cancelar
              </button>
              <button
                type="button"
                disabled={isProcessingAccess}
                onClick={confirmModal.onConfirm}
                className={`px-3.5 py-2 text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-60 cursor-pointer flex items-center gap-1.5 ${
                  confirmModal.isDanger
                    ? 'bg-rose-500 hover:bg-rose-600'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {isProcessingAccess && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{isProcessingAccess ? 'Processando...' : confirmModal.confirmText}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Editar Perfil e Atribuição do Colaborador (incluindo Transferência de DE e Escola) */}
      {editingUser && (() => {
        const modalDirs = getUniqueDiretorias();
        const modalMatchedDir = modalDirs.find(
          (d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(editDiretoria)
        );
        const selectModalDir = modalMatchedDir ? modalMatchedDir.diretoriaEnsino : (modalDirs[0]?.diretoriaEnsino || editDiretoria);
        const modalSchoolsForDir = editIsNewDiretoria ? [] : getSchoolsForDiretoria(selectModalDir);
        const matchedModalSchool = modalSchoolsForDir.find(
          (s) => belongsToSchool(s.name, editSchoolName)
        );
        const selectModalSchool = matchedModalSchool ? matchedModalSchool.name : (modalSchoolsForDir[0]?.name || editSchoolName);
        const modalEffectiveSchoolName = (editIsNewDiretoria || editIsNewSchool || modalSchoolsForDir.length === 0) ? editNewSchoolName.trim() : selectModalSchool;
        const modalTurmasForSchool = getTurmasForSchoolName(modalEffectiveSchoolName || editingUser.school?.name);
        const schoolChangedInModal =
          isSuperAdmin &&
          Boolean(modalEffectiveSchoolName) &&
          (!belongsToSchool(modalEffectiveSchoolName, editingUser.school?.name) ||
            normalizeSchoolText((editIsNewDiretoria ? editNewDiretoria : selectModalDir).trim()) !==
              normalizeSchoolText(normalizeLegacySchoolFields({ diretoriaEnsino: editingUser.school?.diretoriaEnsino || '' }).diretoriaEnsino));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/85 backdrop-blur-xs animate-fade-in">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center space-x-2.5">
                  <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Edit className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Editar Atribuição do Colaborador
                    </h3>
                    <p className="text-[11px] text-slate-500 font-mono">{editingUser.name} ({editingUser.email})</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveUserEdit} className="space-y-4 text-xs">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Cargo / Função Oficial
                  </label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as Teacher['role'])}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="professor">Professor</option>
                    <option value="coordenador">Coordenador Pedagógico</option>
                    <option value="diretor">Diretor</option>
                    <option value="vice-diretor">Vice-Diretor</option>
                    {editingUser.role === 'super-admin' && <option value="super-admin">Super Administrador</option>}
                  </select>
                </div>

                {/* Lotação Institucional: Diretoria de Ensino & Escola (Transferência) */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>Lotação · Diretoria de Ensino e Escola</span>
                    </span>
                    {!isSuperAdmin && (
                      <span className="text-[10px] font-semibold text-slate-400">Somente SuperAdmin</span>
                    )}
                  </div>

                  {isSuperAdmin ? (
                    <div className="space-y-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-blue-600" /> Diretoria de Ensino
                          </label>
                          {editIsNewDiretoria && (
                            <button
                              type="button"
                              onClick={() => handleEditDiretoriaChange(modalDirs[0]?.diretoriaEnsino || 'Centro-Sul')}
                              className="text-[10.5px] font-bold text-blue-600 hover:underline cursor-pointer"
                            >
                              Escolher existente
                            </button>
                          )}
                        </div>
                        {!editIsNewDiretoria ? (
                          <select
                            value={selectModalDir}
                            onChange={(e) => handleEditDiretoriaChange(e.target.value)}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                          >
                            {modalDirs.map((d) => (
                              <option key={d.diretoriaEnsino} value={d.diretoriaEnsino}>
                                DE {d.diretoriaEnsino} ({d.municipio})
                              </option>
                            ))}
                            <option value="__new__">+ Cadastrar nova Diretoria de Ensino...</option>
                          </select>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              required
                              value={editNewDiretoria}
                              onChange={(e) => setEditNewDiretoria(e.target.value)}
                              placeholder="Nome da Diretoria (ex: Sul 1)"
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs"
                            />
                            <input
                              type="text"
                              required
                              value={editNewMunicipio}
                              onChange={(e) => setEditNewMunicipio(e.target.value)}
                              placeholder="Município"
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs"
                            />
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                            <Building2 className="w-3 h-3 text-indigo-600" /> Escola de Destino
                          </label>
                          {!editIsNewDiretoria && modalSchoolsForDir.length > 0 && editIsNewSchool && (
                            <button
                              type="button"
                              onClick={() => handleEditSchoolChange(modalSchoolsForDir[0].name)}
                              className="text-[10.5px] font-bold text-blue-600 hover:underline cursor-pointer"
                            >
                              Escolher cadastrada
                            </button>
                          )}
                        </div>
                        {!(editIsNewDiretoria || editIsNewSchool) && modalSchoolsForDir.length > 0 ? (
                          <select
                            value={selectModalSchool}
                            onChange={(e) => handleEditSchoolChange(e.target.value)}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                          >
                            {modalSchoolsForDir.map((s) => (
                              <option key={s.id} value={s.name}>
                                {s.name}
                              </option>
                            ))}
                            <option value="__new__">+ Cadastrar nova Escola nesta Diretoria...</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            required
                            value={editNewSchoolName}
                            onChange={(e) => setEditNewSchoolName(e.target.value)}
                            placeholder="Nome oficial da nova Escola"
                            className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs"
                          />
                        )}
                      </div>

                      {schoolChangedInModal && (
                        <p className="text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-lg px-2.5 py-2 leading-relaxed">
                          Transferência de escola detectada: os prontuários da escola anterior permanecem preservados na matriz de origem. Selecione abaixo as turmas da escola de destino.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      <div><strong>Escola:</strong> {editingUser.school?.name || teacher.school.name}</div>
                      <div><strong>Diretoria de Ensino:</strong> {editingUser.school?.diretoriaEnsino || teacher.school.diretoriaEnsino}</div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Componentes Curriculares / Disciplinas (separadas por vírgula)
                  </label>
                  <input
                    type="text"
                    value={editDisciplines}
                    onChange={(e) => setEditDisciplines(e.target.value)}
                    placeholder="Ex: Matemática, Ciências, Projeto de Vida"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Turmas Atribuídas ({editTurmas.length}/{modalTurmasForSchool.length})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditTurmas([...modalTurmasForSchool])}
                        className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Selecionar todas
                      </button>
                      {editTurmas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setEditTurmas([])}
                          className="text-[11px] font-semibold text-slate-500 hover:underline cursor-pointer"
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 p-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 max-h-40 overflow-y-auto">
                    {modalTurmasForSchool.map(turma => {
                      const isChecked = teacherHasTurma(editTurmas, turma);
                      return (
                        <button
                          key={turma}
                          type="button"
                          onClick={() => {
                            if (isChecked) {
                              setEditTurmas(editTurmas.filter(t => !areSameTurma(t, turma)));
                            } else {
                              setEditTurmas([...editTurmas, turma]);
                            }
                          }}
                          className={`px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            isChecked
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {isChecked ? `✓ ${turma}` : `+ ${turma}`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={isProcessingAccess}
                    onClick={() => setEditingUser(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 rounded-xl"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isProcessingAccess}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    {isProcessingAccess ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>{isProcessingAccess ? 'Gravando na nuvem...' : schoolChangedInModal ? 'Transferir e Salvar' : 'Salvar Alterações'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// Subcomponent: Approval Row
interface PendingRowProps {
  key?: any;
  reqUser: Teacher;
  availableTurmas: string[];
  onApprove: (user: Teacher, role: Teacher['role'], turmas: string[]) => void;
  onReject: (user: Teacher) => void;
  disabled?: boolean;
}

function PendingRow({ reqUser, availableTurmas, onApprove, onReject, disabled = false }: PendingRowProps) {
  const [selectedRole, setSelectedRole] = useState<Teacher['role']>(
    reqUser.role && ['professor', 'coordenador', 'diretor', 'vice-diretor'].includes(reqUser.role)
      ? reqUser.role
      : 'professor'
  );
  const [selectedTurmas, setSelectedTurmas] = useState<string[]>(
    Array.isArray(reqUser.turmas) && reqUser.turmas.length > 0 ? reqUser.turmas : []
  );

  const toggleTurma = (t: string) => {
    setSelectedTurmas((prev) =>
      teacherHasTurma(prev, t) ? prev.filter((item) => !areSameTurma(item, t)) : [...prev, t]
    );
  };

  return (
    <div className="py-4 flex flex-col gap-3.5 text-xs">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div className="space-y-1 max-w-xl">
          <div className="flex items-center space-x-2">
            <span className="text-sm font-bold text-slate-850 dark:text-white">{reqUser.name}</span>
            <span className="bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-100 dark:border-amber-900/50 text-[9px] font-bold px-1.5 py-0.2 rounded-full uppercase tracking-wider">
              Aguardando Aprovação
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
            <strong>E-mail:</strong> {reqUser.email} | <strong>CPF:</strong> {reqUser.cpf || 'Não informado'} | <strong>Matrícula:</strong> {reqUser.matricula || '---'}
          </p>
          <div className="text-[10.5px] text-slate-500 space-y-0.5">
            <div><strong>Disciplinas Solicitadas:</strong> {reqUser.disciplines?.join(', ') || 'Não informadas'}</div>
            <div><strong>Escola / Diretoria:</strong> {reqUser.school.name} ({reqUser.school.diretoriaEnsino})</div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-2.5 shrink-0">
          <div className="space-y-0.5">
            <label className="text-[9px] uppercase font-bold text-slate-450 block">Atribuir Função</label>
            <select
              value={selectedRole}
              disabled={disabled}
              onChange={(e) => setSelectedRole(e.target.value as Teacher['role'])}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 text-xs font-semibold focus:outline-hidden text-slate-700 dark:text-slate-300 disabled:opacity-50 cursor-pointer"
            >
              <option value="professor">Professor (Turmas selecionadas)</option>
              <option value="coordenador">Coordenador Pedagógico (Integral)</option>
              <option value="diretor">Diretor (Administrativo)</option>
              <option value="vice-diretor">Vice-Diretor (Administrativo)</option>
            </select>
          </div>

          <div className="flex space-x-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onReject(reqUser)}
              className="p-2 border border-slate-250 dark:border-slate-850 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-rose-500 hover:text-rose-700 rounded-lg flex items-center justify-center disabled:opacity-50 cursor-pointer transition-colors"
              title="Rejeitar Solicitação"
            >
              <X className="w-4 h-4" />
            </button>
            
            <button
              type="button"
              disabled={disabled}
              onClick={() => onApprove(reqUser, selectedRole, selectedTurmas)}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold rounded-lg flex items-center space-x-1 cursor-pointer shadow-xs transition-colors"
            >
              {disabled ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{disabled ? 'Gravando...' : 'Homologar Usuário'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Turmas Permission Selector right inside PendingRow */}
      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
            {selectedRole === 'professor'
              ? `Liberar Turmas e Fichas para o Docente (${selectedTurmas.length}/${availableTurmas.length})`
              : 'Gestão escolar tem acesso completo às turmas da escola (opcional pré-marcar abaixo):'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedTurmas([...availableTurmas])}
              className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Selecionar todas
            </button>
            {selectedTurmas.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTurmas([])}
                className="text-[11px] font-semibold text-slate-500 hover:underline cursor-pointer"
              >
                Limpar
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {availableTurmas.map((turma) => {
            const active = teacherHasTurma(selectedTurmas, turma);
            return (
              <button
                key={turma}
                type="button"
                onClick={() => toggleTurma(turma)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                {active ? `✓ ${turma}` : `+ ${turma}`}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Badge classes helper for audit actions
function getLogBadgeClass(action: string): string {
  switch (action) {
    case 'login':
      return 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-450';
    case 'logout':
      return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-450';
    case 'create_record':
      return 'bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-450';
    case 'edit_record':
      return 'bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-450';
    case 'soft_delete':
      return 'bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-450';
    case 'restore_record':
      return 'bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-450';
    case 'print_record':
      return 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-450';
    case 'generate_pdf':
      return 'bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-450';
    case 'update_delivery_status':
      return 'bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-450';
    case 'approve_user':
      return 'bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-450';
    case 'reject_user':
    case 'revoke_user':
      return 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-450';
    case 'invite_user':
      return 'bg-pink-50 dark:bg-pink-950/30 text-pink-700 dark:text-pink-450';
    case 'transfer_teacher_school':
      return 'bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-400';
    default:
      return 'bg-slate-100 dark:bg-slate-850 text-slate-500';
  }
}
