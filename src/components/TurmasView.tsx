import React, { useState, useEffect, useMemo } from 'react';
import { 
  School, 
  Plus, 
  Search, 
  Edit, 
  Archive, 
  CheckCircle, 
  Calendar, 
  Users, 
  BookOpen, 
  ArrowRight, 
  AlertCircle, 
  ShieldAlert, 
  X, 
  Check, 
  RotateCcw,
  FileSpreadsheet,
  Upload,
  Filter
} from 'lucide-react';
import { Student, Teacher, TurmaData } from '../types';
import { mockAllTeachers, deduplicateTeachers } from '../mockData';
import ExportSedModal from './ExportSedModal';
import ImportSedModal from './ImportSedModal';
import { canImportSedRoster, isStudentActiveInTurma } from '../utils/sedCsvImporter';
import {
  auth,
  saveTurmaToFirestore,
  saveTeacherToFirestore,
  batchSyncStudents,
  reconcileSchoolAccessInFirestore,
  consolidateDuplicateTurmasInFirestore,
  recordAuditLog,
  isFirebaseReadyForSync,
  BOOTSTRAP_ADMIN_EMAIL
} from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';
import { appAlert, appConfirm } from '../utils/appDialogs';
import {
  areSameTurma,
  belongsToSchool,
  canonicalizeSchoolName,
  canonicalizeTeacherTurmasForSchool,
  compareTurmaNames,
  consolidateDuplicateTurmas,
  deduplicateTurmaDisciplines,
  deduplicateTurmas,
  deduplicateTurmaTeacherNames,
  DEFAULT_SCHOOL_NAME,
  getArchivedOnlyTurmaKeys,
  getSchoolDirectory,
  normalizeSchoolText,
  normalizeTurmaText,
  teacherHasTurma,
} from '../utils/schoolDirectory';
import { loadStudentsFromOfflineVault } from '../utils/offlineDataVault';
import { isManagementProfile } from '../utils/navigationConfig';

interface TurmasViewProps {
  teacher: Teacher;
  students?: Student[];
  setStudents?: React.Dispatch<React.SetStateAction<Student[]>>;
  onTeacherUpdated?: (updated: Teacher) => void;
}

export default function TurmasView({ teacher, students, setStudents, onTeacherUpdated }: TurmasViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingTurma, setEditingTurma] = useState<TurmaData | null>(null);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const [selectedExportTurma, setSelectedExportTurma] = useState<string>('todas');
  const [showImportModal, setShowImportModal] = useState<boolean>(false);
  const [selectedImportTurma, setSelectedImportTurma] = useState<string | undefined>(undefined);
  const [importToast, setImportToast] = useState<string | null>(null);
  const [localStudentsFallback, setLocalStudentsFallback] = useState<Student[]>(() => {
    const saved = localStorage.getItem('edugestor_students');
    return saved ? JSON.parse(saved) : [];
  });
  const studentsList = students ?? localStudentsFallback;
  const canManageTurmas = isManagementProfile(teacher) || Boolean(teacher.independentSchool);
  const allowSedImport = canManageTurmas && canImportSedRoster(teacher);

  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
  const isWillianBootstrapUser =
    auth.currentUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;

  const [selectedSchoolFilter, setSelectedSchoolFilter] = useState<string>(
    () => canonicalizeSchoolName(teacher.school.name) || teacher.school.name || DEFAULT_SCHOOL_NAME
  );
  const [selectedUserFilter, setSelectedUserFilter] = useState<string>('all');

  useEffect(() => {
    const nextSchool = canonicalizeSchoolName(teacher.school.name) || teacher.school.name || DEFAULT_SCHOOL_NAME;
    setSelectedSchoolFilter(nextSchool);
    setSelectedUserFilter('all');
  }, [teacher.id, teacher.school.name]);

  // Load from localstorage or initialize (tagged with default school)
  const [turmas, setTurmas] = useState<TurmaData[]>(() => {
    const saved = localStorage.getItem('edugestor_turmas');
    if (saved) return deduplicateTurmas(JSON.parse(saved));
    
    // Initial mock list for default school
    const initial: TurmaData[] = [
      {
        id: 't_1',
        name: '6ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. João Silva', 'Prof. Ana Oliveira'],
        disciplines: ['Língua Portuguesa', 'Matemática', 'Projeto de Vida'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 't_2',
        name: '6ºB',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. João Silva', 'Prof. Carlos Santos'],
        disciplines: ['Língua Portuguesa', 'Matemática', 'Arte'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 't_3',
        name: '7ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. João Silva', 'Prof. Ana Oliveira', 'Prof. Marina Souza'],
        disciplines: ['Matemática', 'História', 'Inglês'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 't_4',
        name: '8ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. Ana Oliveira', 'Prof. Marina Souza'],
        disciplines: ['Língua Portuguesa', 'História', 'Tecnologia e Inovação'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 't_5',
        name: '9ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. Carlos Santos', 'Prof. Marina Souza'],
        disciplines: ['Língua Portuguesa', 'Arte', 'Inglês'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      },
      {
        id: 't_6',
        name: '9ºB',
        year: '2025',
        status: 'archived',
        teachers: ['Prof. Carlos Santos'],
        disciplines: ['Arte'],
        createdAt: new Date().toISOString(),
        schoolName: 'E.E. Professor Alcides dos Santos'
      }
    ];
    localStorage.setItem('edugestor_turmas', JSON.stringify(initial));
    return initial;
  });

  // Query registered active teachers from base de dados (localStorage/Firestore)
  const [registeredTeachers, setRegisteredTeachers] = useState<Teacher[]>(() => {
    const saved = localStorage.getItem('edugestor_active_users');
    const raw = saved ? JSON.parse(saved) : mockAllTeachers;
    return deduplicateTeachers(raw);
  });

  // Listen to live Firestore snapshot updates for turmas & active users
  useEffect(() => {
    const handleTurmasSync = (e: Event) => {
      const detail = (e as CustomEvent<TurmaData[]>).detail;
      if (Array.isArray(detail)) {
        setTurmas(deduplicateTurmas(detail));
      } else {
        const saved = localStorage.getItem('edugestor_turmas');
        if (saved) setTurmas(deduplicateTurmas(JSON.parse(saved)));
      }
    };
    const handleTeachersSync = () => {
      const saved = localStorage.getItem('edugestor_active_users');
      if (saved) {
        setRegisteredTeachers(deduplicateTeachers(JSON.parse(saved)));
      }
    };
    window.addEventListener('edugestor_turmas_updated', handleTurmasSync);
    window.addEventListener('edugestor_active_users_updated', handleTeachersSync);
    return () => {
      window.removeEventListener('edugestor_turmas_updated', handleTurmasSync);
      window.removeEventListener('edugestor_active_users_updated', handleTeachersSync);
    };
  }, []);

  const consolidatedDupKeyRef = React.useRef<string>('');
  useEffect(() => {
    const check = consolidateDuplicateTurmas(turmas);
    if (!check.removedAny) return;
    setTurmas(check.turmas);
    localStorage.setItem('edugestor_turmas', JSON.stringify(check.turmas));
    if (canManageTurmas && isFirebaseReadyForSync() && check.duplicateIds.length > 0) {
      const key = [...check.duplicateIds].sort().join(',');
      if (consolidatedDupKeyRef.current !== key) {
        consolidatedDupKeyRef.current = key;
        void consolidateDuplicateTurmasInFirestore(turmas, registeredTeachers).catch(() => {});
      }
    }
  }, [turmas, canManageTurmas, registeredTeachers]);

  // Form State
  const [formName, setFormName] = useState('');
  const [formYear, setFormYear] = useState('2026');
  const [formSchoolName, setFormSchoolName] = useState(teacher.school.name || 'E.E. Professor Alcides dos Santos');
  const [showOtherSchoolTeachers, setShowOtherSchoolTeachers] = useState(false);
  const [selectedTeachers, setSelectedTeachers] = useState<string[]>([]);
  const [formDisciplines, setFormDisciplines] = useState('');
  const [isSavingTurma, setIsSavingTurma] = useState<boolean>(false);

  const syncTurmaAndRelatedAuth = async (
    targetTurma: TurmaData,
    updatedTeachersList?: Teacher[],
    pendingTeacherSaves?: Promise<{ failed: number; error?: string }>
  ): Promise<{ queuedOffline: boolean; failedWrites: number; error?: string }> => {
    const teachersCtx = updatedTeachersList || registeredTeachers;
    let sourceStudents = studentsList;
    if (sourceStudents.length === 0) {
      try {
        const { students: vaultStudents } = await loadStudentsFromOfflineVault();
        if (vaultStudents && vaultStudents.length > 0) {
          sourceStudents = vaultStudents;
        }
      } catch {
        // ignore vault read error
      }
    }
    const affectedStudents = sourceStudents
      .filter(
        (s) =>
          areSameTurma(s.turma, targetTurma.name) &&
          belongsToSchool(s.schoolName, targetTurma.schoolName)
      )
      .map((s) => {
        const canon = canonicalizeSchoolName(s.schoolName);
        return canon && canon !== s.schoolName ? { ...s, schoolName: canon } : s;
      });
    let queuedOffline = false;
    let failedWrites = 0;
    let firstError: string | undefined;

    if (isFirebaseReadyForSync()) {
      if (pendingTeacherSaves) {
        const tSave = await pendingTeacherSaves;
        failedWrites += tSave.failed;
        if (tSave.error && !firstError) firstError = tSave.error;
      }
      try {
        await saveTurmaToFirestore(targetTurma, teachersCtx);
      } catch (err: any) {
        queuedOffline = true;
        failedWrites += 1;
        if (!firstError) firstError = err?.message || 'Erro ao gravar turma na nuvem.';
        enqueueOfflineOperation('save_turma', targetTurma, `Turma ${targetTurma.name}`);
      }
      if (affectedStudents.length > 0) {
        try {
          await batchSyncStudents(affectedStudents, teachersCtx);
        } catch (err: any) {
          queuedOffline = true;
          failedWrites += 1;
          if (!firstError) firstError = err?.message || 'Erro ao atualizar permissões dos alunos.';
          enqueueOfflineOperation('batch_sync', affectedStudents, `Permissões da turma ${targetTurma.name}`);
        }
      }
      const rec = await reconcileSchoolAccessInFirestore({
        targetSchoolName: targetTurma.schoolName,
        affectedTurmas: [targetTurma.name],
        teachersContext: teachersCtx,
        syncUsersDocs: true,
        preferContextOverRemote: true,
      });
      failedWrites += rec.failedWrites || 0;
      if (rec.error && !firstError) firstError = rec.error;
    } else {
      queuedOffline = true;
      enqueueOfflineOperation('save_turma', targetTurma, `Turma ${targetTurma.name}`);
      if (affectedStudents.length > 0) {
        enqueueOfflineOperation('batch_sync', affectedStudents, `Permissões da turma ${targetTurma.name}`);
      }
    }
    return { queuedOffline, failedWrites, error: firstError };
  };

  const syncLinkedTeachersForTurma = (
    turmaName: string,
    linkedTeacherNames: string[],
    turmaSchoolName: string,
    forceSyncSelected = false,
    previousTurmaName?: string
  ): { teachers: Teacher[]; syncPromise: Promise<{ failed: number; error?: string }> } => {
    const selectedSet = new Set(linkedTeacherNames.map((n) => n.trim().toLowerCase()));
    const canonicalTurmaSchool = canonicalizeSchoolName(turmaSchoolName) || turmaSchoolName;
    const teachersToSync: Teacher[] = [];
    let rosterChanged = false;
    let updatedSelf: Teacher | null = null;

    const nextTeachers = registeredTeachers.map((t) => {
      const sameSchool = belongsToSchool(t.school?.name, canonicalTurmaSchool);
      const shouldHave = selectedSet.has(t.name.trim().toLowerCase());
      const baseTurmas =
        previousTurmaName && !areSameTurma(previousTurmaName, turmaName)
          ? (t.turmas || []).filter((tm) => !areSameTurma(tm, previousTurmaName))
          : t.turmas || [];
      const hasTurma = teacherHasTurma(baseTurmas, turmaName);

      if (shouldHave && (sameSchool || isSuperAdmin)) {
        const nextTurmas = canonicalizeTeacherTurmasForSchool(
          hasTurma ? baseTurmas : [...baseTurmas, turmaName],
          [turmaName],
          canonicalTurmaSchool
        );
        const renamedChanged = JSON.stringify(nextTurmas) !== JSON.stringify(t.turmas || []);
        if (!hasTurma || renamedChanged || forceSyncSelected) {
          const updatedT = { ...t, turmas: nextTurmas, updatedAt: new Date().toISOString() };
          if (!hasTurma || renamedChanged) rosterChanged = true;
          teachersToSync.push(updatedT);
          if (
            updatedT.id === teacher.id ||
            (updatedT.email && teacher.email && updatedT.email.toLowerCase() === teacher.email.toLowerCase())
          ) {
            updatedSelf = updatedT;
          }
          return updatedT;
        }
        return t;
      }

      if (!shouldHave && sameSchool && hasTurma && t.role === 'professor') {
        const updatedT = {
          ...t,
          turmas: baseTurmas.filter((tm) => !areSameTurma(tm, turmaName)),
          updatedAt: new Date().toISOString(),
        };
        rosterChanged = true;
        teachersToSync.push(updatedT);
        if (
          updatedT.id === teacher.id ||
          (updatedT.email && teacher.email && updatedT.email.toLowerCase() === teacher.email.toLowerCase())
        ) {
          updatedSelf = updatedT;
        }
        return updatedT;
      }

      return t;
    });

    if (rosterChanged) {
      setRegisteredTeachers(nextTeachers);
      localStorage.setItem('edugestor_active_users', JSON.stringify(nextTeachers));
      window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: nextTeachers }));
    }
    if (updatedSelf && onTeacherUpdated) {
      onTeacherUpdated(updatedSelf);
    }
    const savePromises: Array<Promise<{ ok: boolean; error?: string }>> = [];
    if (teachersToSync.length > 0) {
      for (const ct of teachersToSync) {
        if (isFirebaseReadyForSync()) {
          savePromises.push(
            saveTeacherToFirestore(ct, nextTeachers)
              .then(() => ({ ok: true }))
              .catch((err: any) => {
                enqueueOfflineOperation('save_teacher', ct, `Vínculo de ${ct.name} à turma ${turmaName}`);
                return { ok: false, error: err?.message || `Falha ao atualizar ${ct.name}` };
              })
          );
        } else {
          enqueueOfflineOperation('save_teacher', ct, `Vínculo de ${ct.name} à turma ${turmaName}`);
        }
      }
    }
    return {
      teachers: nextTeachers,
      syncPromise: Promise.all(savePromises).then((results) => {
        const failedItems = results.filter((r) => !r.ok);
        return { failed: failedItems.length, error: failedItems[0]?.error };
      }),
    };
  };

  const saveToLocalStorage = (updatedTurmas: TurmaData[]) => {
    const deduped = deduplicateTurmas(updatedTurmas);
    setTurmas(deduped);
    localStorage.setItem('edugestor_turmas', JSON.stringify(deduped));
    window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: deduped }));
  };

  // Centralized audit logger
  const logAudit = (action: string, details: string) => {
    recordAuditLog({
      action,
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details,
      schoolName: teacher.school.name,
    });
  };

  const resetForm = () => {
    setFormName('');
    setFormYear('2026');
    setFormSchoolName(
      (isWillianBootstrapUser ? selectedSchoolFilter : canonicalizeSchoolName(teacher.school.name)) ||
        teacher.school.name ||
        DEFAULT_SCHOOL_NAME
    );
    setShowOtherSchoolTeachers(false);
    setSelectedTeachers(teacher.role === 'professor' ? [teacher.name] : []);
    setFormDisciplines(teacher.role === 'professor' ? (teacher.disciplines || []).join(', ') : '');
    setEditingTurma(null);
  };

  const handleToggleTeacher = (prof: Teacher) => {
    const isSelected = selectedTeachers.includes(prof.name);
    let updatedTeachers: string[];
    if (isSelected) {
      updatedTeachers = selectedTeachers.filter(name => name !== prof.name);
    } else {
      updatedTeachers = [...selectedTeachers, prof.name];
      // Automatically add their disciplines to formDisciplines if not already present
      const currentDiscList = formDisciplines.split(',').map(d => d.trim()).filter(Boolean);
      const newDiscs = (prof.disciplines || []).filter(d => !currentDiscList.includes(d));
      if (newDiscs.length > 0) {
        const merged = [...currentDiscList, ...newDiscs];
        setFormDisciplines(merged.join(', '));
      }
    }
    setSelectedTeachers(updatedTeachers);
  };

  const handleCreateTurma = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingTurma) return;
    if (!formName.trim()) {
      void appAlert('O nome da turma é obrigatório.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    const targetSchoolName =
      canonicalizeSchoolName(isSuperAdmin ? formSchoolName : teacher.school.name) ||
      canonicalizeSchoolName(teacher.school.name) ||
      DEFAULT_SCHOOL_NAME;

    const normalizedName = formName.trim().toUpperCase();
    const duplicateActive = turmas.find(
      (t) =>
        t.status === 'active' &&
        belongsToSchool(t.schoolName, targetSchoolName) &&
        areSameTurma(t.name, normalizedName)
    );
    if (duplicateActive) {
      void appAlert(
        `Já existe uma turma ativa equivalente ("${duplicateActive.name}") cadastrada na unidade ${targetSchoolName}. Edite ou importe os dados diretamente nela para evitar duplicidades.`,
        { title: 'Turma Equivalente Já Cadastrada', tone: 'warning' }
      );
      return;
    }

    const finalTeachers = deduplicateTurmaTeacherNames(
      teacher.independentSchool && !selectedTeachers.includes(teacher.name)
        ? [...selectedTeachers, teacher.name]
        : selectedTeachers
    );

    const newTurma: TurmaData = {
      id: 't_' + Date.now(),
      name: normalizedName,
      year: formYear,
      status: 'active',
      teachers: finalTeachers,
      disciplines: deduplicateTurmaDisciplines(formDisciplines.split(',').map(d => d.trim()).filter(Boolean)),
      createdAt: new Date().toISOString(),
      schoolName: targetSchoolName
    };

    setIsSavingTurma(true);
    try {
      const updated = [...turmas, newTurma];
      saveToLocalStorage(updated);
      const { teachers: updatedTeachers, syncPromise } = syncLinkedTeachersForTurma(
        newTurma.name,
        finalTeachers,
        targetSchoolName,
        true
      );
      if (teacher.independentSchool && !teacherHasTurma(teacher.turmas, newTurma.name) && onTeacherUpdated) {
        const syncedFounder: Teacher = { ...teacher, turmas: [...teacher.turmas, newTurma.name] };
        onTeacherUpdated(syncedFounder);
      }
      const syncRes = await syncTurmaAndRelatedAuth(newTurma, updatedTeachers, syncPromise);
      logAudit('create_turma', `Criou nova turma "${newTurma.name}" na escola ${targetSchoolName} para o ano letivo ${newTurma.year}.`);
      setShowAddModal(false);
      resetForm();
      if (syncRes.error || syncRes.failedWrites > 0) {
        void appAlert(
          `Turma "${newTurma.name}" criada localmente, mas houve aviso na nuvem: ${syncRes.error || `${syncRes.failedWrites} falha(s)`}.`,
          { title: 'Turma Salva com Aviso', tone: 'warning' }
        );
      }
    } finally {
      setIsSavingTurma(false);
    }
  };

  const handleStartEdit = (t: TurmaData) => {
    const resolvedSchool = canonicalizeSchoolName(t.schoolName || teacher.school.name) || DEFAULT_SCHOOL_NAME;
    const assignedInRoster = registeredTeachers
      .filter(
        (u) =>
          u.status !== 'revoked' &&
          u.status !== 'rejected' &&
          u.status !== 'pending' &&
          u.role === 'professor' &&
          belongsToSchool(u.school?.name, resolvedSchool) &&
          teacherHasTurma(u.turmas, t.name)
      )
      .map((u) => u.name);
    const mergedSelectedTeachers = Array.from(new Set([...(t.teachers || []), ...assignedInRoster]));

    setEditingTurma(t);
    setFormName(t.name);
    setFormYear(t.year);
    setFormSchoolName(resolvedSchool);
    setShowOtherSchoolTeachers(false);
    setSelectedTeachers(mergedSelectedTeachers);
    setFormDisciplines(t.disciplines.join(', '));
    setShowAddModal(true);
  };

  const handleUpdateTurma = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTurma || isSavingTurma) return;

    const targetSchoolName =
      canonicalizeSchoolName(isSuperAdmin ? formSchoolName : editingTurma.schoolName || teacher.school.name) ||
      canonicalizeSchoolName(teacher.school.name) ||
      DEFAULT_SCHOOL_NAME;

    const editedName = formName.trim().toUpperCase();
    const duplicateActive = turmas.find(
      (t) =>
        t.id !== editingTurma.id &&
        t.status === 'active' &&
        belongsToSchool(t.schoolName, targetSchoolName) &&
        areSameTurma(t.name, editedName)
    );
    if (duplicateActive) {
      void appAlert(
        `Já existe outra turma ativa equivalente ("${duplicateActive.name}") cadastrada na unidade ${targetSchoolName}. Utilize ou arquive a outra antes de renomear.`,
        { title: 'Turma Equivalente Já Existente', tone: 'warning' }
      );
      return;
    }

    const editedObj: TurmaData = {
      ...editingTurma,
      name: editedName,
      year: formYear,
      schoolName: targetSchoolName,
      teachers: deduplicateTurmaTeacherNames(selectedTeachers),
      disciplines: deduplicateTurmaDisciplines(formDisciplines.split(',').map(d => d.trim()).filter(Boolean))
    };
    const existsInState = turmas.some(t => t.id === editingTurma.id);
    const updated = existsInState
      ? turmas.map(t => (t.id === editingTurma.id ? editedObj : t))
      : [...turmas, editedObj];

    setIsSavingTurma(true);
    try {
      saveToLocalStorage(updated);
      const { teachers: updatedTeachers, syncPromise } = syncLinkedTeachersForTurma(
        editedObj.name,
        selectedTeachers,
        targetSchoolName,
        true,
        editingTurma.name
      );
      const syncRes = await syncTurmaAndRelatedAuth(editedObj, updatedTeachers, syncPromise);
      logAudit('edit_turma', `Editou dados cadastrais da turma "${editingTurma.name}" na escola ${targetSchoolName} (${selectedTeachers.length} professores vinculados).`);
      setShowAddModal(false);
      resetForm();
      if (syncRes.error || syncRes.failedWrites > 0) {
        void appAlert(
          `Turma "${editedObj.name}" atualizada localmente, porém houve falha ao sincronizar na nuvem: ${syncRes.error || `${syncRes.failedWrites} falha(s)`}.`,
          { title: 'Atualização com Aviso de Nuvem', tone: 'warning' }
        );
      }
    } finally {
      setIsSavingTurma(false);
    }
  };

  const handleArchiveTurma = async (t: TurmaData) => {
    if (isSavingTurma) return;
    const confirmed = await appConfirm(`Tem certeza de que deseja arquivar a turma ${t.name} (${t.year})?`, {
      title: 'Arquivar Turma',
      tone: 'warning',
      confirmLabel: 'Arquivar',
    });
    if (!confirmed) return;

    setIsSavingTurma(true);
    try {
      const archivedTurma: TurmaData = { ...t, status: 'archived' };
      const updated = turmas.map(item => (item.id === t.id ? archivedTurma : item));

      saveToLocalStorage(updated);
      await syncTurmaAndRelatedAuth(archivedTurma);
      logAudit('archive_turma', `Arquivou a turma escolar "${t.name}" (${t.year}).`);
    } finally {
      setIsSavingTurma(false);
    }
  };

  const handleReactivateTurma = async (t: TurmaData) => {
    if (isSavingTurma) return;
    const duplicateActive = turmas.find(
      (other) =>
        other.id !== t.id &&
        other.status === 'active' &&
        belongsToSchool(other.schoolName, t.schoolName) &&
        areSameTurma(other.name, t.name)
    );
    if (duplicateActive) {
      void appAlert(
        `Já existe uma turma ativa equivalente ("${duplicateActive.name}") nesta unidade. Não é necessário reativar esta cópia arquivada.`,
        { title: 'Turma Equivalente Já Ativa', tone: 'warning' }
      );
      return;
    }
    const confirmed = await appConfirm(`Tem certeza de que deseja reativar a turma ${t.name} (${t.year})?`, {
      title: 'Reativar Turma',
      tone: 'info',
      confirmLabel: 'Reativar',
    });
    if (!confirmed) return;

    setIsSavingTurma(true);
    try {
      const reactivatedTurma: TurmaData = { ...t, status: 'active' };
      const updated = turmas.map(item => (item.id === t.id ? reactivatedTurma : item));

      saveToLocalStorage(updated);
      await syncTurmaAndRelatedAuth(reactivatedTurma);
      logAudit('reactivate_turma', `Reativou e homologou a turma escolar "${t.name}" (${t.year}).`);
    } finally {
      setIsSavingTurma(false);
    }
  };

  const modalTargetSchoolName = canonicalizeSchoolName(
    isSuperAdmin ? formSchoolName : editingTurma?.schoolName || teacher.school.name
  );
  const availableSchoolsMap = new Map<string, string>();
  for (const candidate of [
    ...getSchoolDirectory().map((s) => s.name),
    ...turmas.map((t) => t.schoolName).filter((s): s is string => Boolean(s && s.trim())),
    ...registeredTeachers.map((u) => u.school?.name).filter((s): s is string => Boolean(s && s.trim())),
    teacher.school.name,
  ]) {
    const canon = canonicalizeSchoolName(candidate);
    if (!canon) continue;
    const key = normalizeSchoolText(canon);
    if (!availableSchoolsMap.has(key)) availableSchoolsMap.set(key, canon);
  }
  const availableSchoolsForModal = Array.from(availableSchoolsMap.values()).sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );

  const registeredUserSchools = useMemo(() => {
    const schoolCounts = new Map<string, { name: string; userCount: number }>();
    const activeRosterForFilter = deduplicateTeachers([
      ...registeredTeachers,
      ...(teacher.status !== 'revoked' && teacher.status !== 'rejected' ? [teacher] : []),
    ]).filter((u) => u.status !== 'revoked' && u.status !== 'rejected' && u.status !== 'pending');

    for (const u of activeRosterForFilter) {
      const sName = canonicalizeSchoolName(u.school?.name) || u.school?.name;
      if (!sName) continue;
      const key = normalizeSchoolText(sName);
      const prev = schoolCounts.get(key);
      if (prev) prev.userCount += 1;
      else schoolCounts.set(key, { name: sName, userCount: 1 });
    }
    const selfSchool = canonicalizeSchoolName(teacher.school.name) || teacher.school.name || DEFAULT_SCHOOL_NAME;
    const selfKey = normalizeSchoolText(selfSchool);
    if (!schoolCounts.has(selfKey)) {
      schoolCounts.set(selfKey, { name: selfSchool, userCount: 1 });
    }
    return Array.from(schoolCounts.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [registeredTeachers, teacher]);

  const activeTargetSchool = isWillianBootstrapUser
    ? selectedSchoolFilter
    : canonicalizeSchoolName(teacher.school.name) || teacher.school.name || DEFAULT_SCHOOL_NAME;

  const activeUsersInSelectedSchool = useMemo(() => {
    return deduplicateTeachers([
      ...registeredTeachers,
      ...(teacher.status !== 'revoked' && teacher.status !== 'rejected' ? [teacher] : []),
    ])
      .filter(
        (u) =>
          u.status !== 'revoked' &&
          u.status !== 'rejected' &&
          u.status !== 'pending' &&
          belongsToSchool(u.school?.name, activeTargetSchool)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [registeredTeachers, teacher, activeTargetSchool]);

  const scopedTurmas = useMemo(() => {
    const baseScoped = deduplicateTurmas(
      turmas.filter((t) => belongsToSchool(t.schoolName, activeTargetSchool))
    );
    const currentSchoolCanon = activeTargetSchool;
    const activeRoster = deduplicateTeachers([
      ...registeredTeachers,
      ...(teacher.status !== 'revoked' && teacher.status !== 'rejected' ? [teacher] : []),
    ]).filter((u) => u.status !== 'revoked' && u.status !== 'rejected' && u.status !== 'pending');

    const activeKeysInSchool = new Set<string>(
      baseScoped
        .filter((t) => t.status === 'active')
        .map((t) => `${normalizeSchoolText(canonicalizeSchoolName(t.schoolName) || currentSchoolCanon)}::${normalizeTurmaText(t.name)}`)
    );

    const synthesized: TurmaData[] = [];
    const ensureSyntheticActive = (turmaName: string, schoolName: string) => {
      const cleanName = String(turmaName || '').trim();
      const turmaKey = normalizeTurmaText(cleanName);
      if (!cleanName || !turmaKey) return;
      const canonSchool = canonicalizeSchoolName(schoolName) || schoolName || currentSchoolCanon;
      if (!belongsToSchool(canonSchool, currentSchoolCanon)) return;
      const compositeKey = `${normalizeSchoolText(canonSchool)}::${turmaKey}`;
      if (activeKeysInSchool.has(compositeKey)) return;
      activeKeysInSchool.add(compositeKey);

      const linkedProfs = activeRoster.filter(
        (u) => belongsToSchool(u.school?.name, canonSchool) && teacherHasTurma(u.turmas, cleanName)
      );
      synthesized.push({
        id: `t_virtual_${normalizeSchoolText(canonSchool).replace(/[^a-z0-9]/g, '').slice(0, 16)}_${turmaKey}`,
        name: cleanName,
        year: String(new Date().getFullYear() >= 2026 ? new Date().getFullYear() : 2026),
        status: 'active',
        teachers: deduplicateTurmaTeacherNames(linkedProfs.map((u) => u.name)),
        disciplines: deduplicateTurmaDisciplines(linkedProfs.flatMap((u) => u.disciplines || [])),
        createdAt: new Date().toISOString(),
        schoolName: canonSchool,
      });
    };

    // Always ensure the signed-in educator's explicitly assigned turmas appear when viewing their own school
    if (belongsToSchool(teacher.school.name, currentSchoolCanon) && Array.isArray(teacher.turmas)) {
      for (const tm of teacher.turmas) {
        ensureSyntheticActive(tm, currentSchoolCanon);
      }
    }

    // Also include active turmas from approved school colleagues & active students (excluding archived-only)
    const archivedOnly = getArchivedOnlyTurmaKeys(currentSchoolCanon, false);
    for (const u of activeRoster) {
      if (u.role !== 'professor') continue;
      if (!belongsToSchool(u.school?.name, currentSchoolCanon)) continue;
      const uSchool = canonicalizeSchoolName(u.school?.name) || currentSchoolCanon;
      for (const tm of u.turmas || []) {
        if (!archivedOnly.has(normalizeTurmaText(tm))) {
          ensureSyntheticActive(tm, uSchool);
        }
      }
    }
    for (const s of studentsList) {
      if (!s?.turma || !isStudentActiveInTurma(s)) continue;
      if (!belongsToSchool(s.schoolName, currentSchoolCanon)) continue;
      if (archivedOnly.has(normalizeTurmaText(s.turma))) continue;
      ensureSyntheticActive(s.turma, canonicalizeSchoolName(s.schoolName) || currentSchoolCanon);
    }

    // Enrich teachers displayed on each active turma with approved professors assigned to it
    const enriched = deduplicateTurmas([...baseScoped, ...synthesized]).map((t) => {
      const cleanDisciplines = deduplicateTurmaDisciplines(t.disciplines || []);
      if (t.status !== 'active') {
        return {
          ...t,
          teachers: deduplicateTurmaTeacherNames(t.teachers || []),
          disciplines: cleanDisciplines,
        };
      }
      const tSchool = canonicalizeSchoolName(t.schoolName) || currentSchoolCanon;
      const assignedRosterNames = activeRoster
        .filter(
          (u) =>
            u.role === 'professor' &&
            belongsToSchool(u.school?.name, tSchool) &&
            teacherHasTurma(u.turmas, t.name)
        )
        .map((u) => u.name);
      const mergedTeachers = deduplicateTurmaTeacherNames([...(t.teachers || []), ...assignedRosterNames]);
      return {
        ...t,
        teachers: mergedTeachers,
        disciplines: cleanDisciplines,
      };
    });
    return deduplicateTurmas(enriched);
  }, [turmas, registeredTeachers, studentsList, teacher, activeTargetSchool]);

  const scopedRegisteredTeachers = registeredTeachers.filter((u) => {
    if (isSuperAdmin && showOtherSchoolTeachers) return true;
    return belongsToSchool(u.school?.name, modalTargetSchoolName);
  });

  const selectedFilterUserObj = useMemo(() => {
    if (!isWillianBootstrapUser || selectedUserFilter === 'all') return null;
    return activeUsersInSelectedSchool.find((u) => u.id === selectedUserFilter) || null;
  }, [isWillianBootstrapUser, selectedUserFilter, activeUsersInSelectedSchool]);

  const filteredTurmas = scopedTurmas
    .filter(t => {
      const matchesTab = t.status === tab;
      const matchesSearch = t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            t.teachers.some(tch => tch.toLowerCase().includes(searchQuery.toLowerCase())) ||
                            t.disciplines.some(d => d.toLowerCase().includes(searchQuery.toLowerCase()));
      if (!matchesTab || !matchesSearch) return false;
      if (selectedFilterUserObj && (selectedFilterUserObj.role === 'professor' || (selectedFilterUserObj.turmas?.length || 0) > 0)) {
        const targetUserName = normalizeSchoolText(selectedFilterUserObj.name);
        const linkedByTurmas = teacherHasTurma(selectedFilterUserObj.turmas, t.name);
        const linkedByCard = t.teachers.some((tch) => normalizeSchoolText(tch) === targetUserName);
        return linkedByTurmas || linkedByCard;
      }
      return true;
    })
    .sort((a, b) => compareTurmaNames(a.name, b.name));

  return (
    <div className="space-y-6" id="gestao-turmas-view">
      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white flex items-center">
            <School className="w-5 h-5 mr-2 text-blue-600 dark:text-blue-400" /> Gestão de Turmas
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            {canManageTurmas
              ? 'Gerencie as turmas, atribua ano letivo, vincule professores, importe listas da SED e organize componentes curriculares.'
              : `Consulte todas as turmas da escola ${teacher.school.name}, professores vinculados e componentes curriculares.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowSedImport && (
            <button
              type="button"
              onClick={() => {
                setSelectedImportTurma(undefined);
                setShowImportModal(true);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs px-3.5 py-2.5 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
              title="Importar ou encaminhar lista de turmas a partir de arquivo CSV da SED"
            >
              <Upload className="w-4 h-4" />
              <span>Importar CSV (SED)</span>
            </button>
          )}

          {(canManageTurmas || studentsList.length > 0) && (
            <button
              type="button"
              onClick={() => {
                setSelectedExportTurma('todas');
                setShowExportModal(true);
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs px-3.5 py-2.5 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
              title="Exportar planilhas bimestrais das suas turmas para a SEDUC"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Exportar SED (.xlsx / .csv)</span>
            </button>
          )}

          {canManageTurmas && (
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAddModal(true);
              }}
              className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-4 py-2.5 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Criar Nova Turma</span>
            </button>
          )}
        </div>
      </div>

      {!canManageTurmas && (
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 text-xs flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <span className="font-bold text-slate-800 dark:text-slate-100">Visualização por escola · </span>
            Você visualiza todas as turmas cadastradas em <span className="font-semibold">{teacher.school.name}</span>. A criação, edição, arquivamento de turmas e a importação em lote da SED são restritas à Gestão Escolar e SuperAdmin.
          </p>
        </div>
      )}

      {importToast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2">
          <span>{importToast}</span>
          <button
            type="button"
            onClick={() => setImportToast(null)}
            className="text-emerald-600 dark:text-emerald-400 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isWillianBootstrapUser && (
        <div
          className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3"
          id="willian-school-user-filter"
        >
          <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 shrink-0">
            <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
              <Filter className="w-4 h-4" />
            </div>
            <div>
              <span className="font-bold block">Filtro por Escola do Cadastro</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Exibindo somente turmas de <strong className="text-slate-700 dark:text-slate-200">{activeTargetSchool}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 lg:max-w-2xl justify-end">
            <select
              value={selectedSchoolFilter}
              onChange={(e) => {
                setSelectedSchoolFilter(e.target.value);
                setSelectedUserFilter('all');
              }}
              aria-label="Filtrar turmas pela escola dos usuários cadastrados"
              className="min-h-[40px] flex-1 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold focus:outline-hidden focus:border-blue-500 cursor-pointer"
            >
              {registeredUserSchools.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.name} ({entry.userCount} {entry.userCount === 1 ? 'usuário' : 'usuários'})
                </option>
              ))}
            </select>

            <select
              value={selectedUserFilter}
              onChange={(e) => setSelectedUserFilter(e.target.value)}
              aria-label="Filtrar turmas por usuário cadastrado na escola"
              className="min-h-[40px] sm:w-64 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold focus:outline-hidden focus:border-blue-500 cursor-pointer"
            >
              <option value="all">Todos os usuários da escola ({activeUsersInSelectedSchool.length})</option>
              {activeUsersInSelectedSchool.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Navigation Tabs and Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-850 shadow-xs">
        <div className="flex space-x-2">
          <button
            onClick={() => setTab('active')}
            className={`px-4 py-2 rounded-lg text-xs font-bold tabular-nums transition-all cursor-pointer ${
              tab === 'active'
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 border border-blue-200 dark:border-blue-900/50'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
            }`}
          >
            Turmas Ativas ({scopedTurmas.filter(t => t.status === 'active').length})
          </button>
          <button
            onClick={() => setTab('archived')}
            className={`px-4 py-2 rounded-lg text-xs font-bold tabular-nums transition-all cursor-pointer ${
              tab === 'archived'
                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
            }`}
          >
            Turmas Arquivadas ({scopedTurmas.filter(t => t.status === 'archived').length})
          </button>
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar por turma, professor ou disciplina..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 pl-9 pr-4 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden focus:border-blue-500 transition-all"
          />
        </div>
      </div>

      {/* Grid of classes */}
      {filteredTurmas.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 p-12 text-center rounded-2xl border border-slate-200 dark:border-slate-850 space-y-3">
          <AlertCircle className="w-10 h-10 text-slate-350 dark:text-slate-600 mx-auto" />
          <h3 className="font-bold text-slate-800 dark:text-slate-200">Nenhuma Turma Encontrada</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            {canManageTurmas
              ? `Não há turmas correspondentes na lista de ${tab === 'active' ? 'ativas' : 'arquivadas'}. Crie uma nova para começar.`
              : `Não há turmas correspondentes na lista de ${tab === 'active' ? 'ativas' : 'arquivadas'} desta unidade escolar.`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredTurmas.map((t) => (
            <div
              key={t.id}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-850 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition-all relative overflow-hidden"
            >
              {/* Status Indicator */}
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-500 to-indigo-500"></div>

              <div className="space-y-4">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center font-mono">
                      Turma {t.name}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold flex items-center mt-0.5 tabular-nums">
                      <Calendar className="w-3 h-3 mr-1 text-slate-400" /> Ano Letivo {t.year}
                      {teacherHasTurma(teacher.turmas, t.name) && ' · Sua turma'}
                    </p>
                  </div>

                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                    t.status === 'active'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/50'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50'
                  }`}>
                    {t.status === 'active' ? 'Ativa' : 'Arquivada'}
                  </span>
                </div>

                {/* Disciplines linked */}
                <div className="space-y-1">
                  <span className="text-[9px] font-extrabold text-slate-450 dark:text-slate-500 uppercase tracking-wider flex items-center">
                    <BookOpen className="w-3 h-3 mr-1 text-slate-450" /> Componentes Curriculares
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {t.disciplines.length === 0 ? (
                      <span className="text-[10px] text-slate-400 italic">Nenhum componente vinculado</span>
                    ) : (
                      t.disciplines.map((d, idx) => (
                        <span
                          key={idx}
                          className="bg-slate-50 dark:bg-slate-800 text-slate-650 dark:text-slate-350 px-2 py-0.5 rounded-md text-[10px] font-semibold border border-slate-100 dark:border-slate-750"
                        >
                          {d}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {/* Teachers linked */}
                <div className="space-y-1">
                  <span className="text-[9px] font-extrabold text-slate-450 dark:text-slate-500 uppercase tracking-wider flex items-center">
                    <Users className="w-3 h-3 mr-1 text-slate-450" /> Professores Vinculados
                  </span>
                  <div className="space-y-1">
                    {t.teachers.length === 0 ? (
                      <p className="text-[10px] text-slate-400 italic">Nenhum professor vinculado</p>
                    ) : (
                      t.teachers.map((tch, idx) => (
                        <div key={idx} className="text-[11px] text-slate-650 dark:text-slate-350 flex items-center pl-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 mr-2"></span>
                          <span className="font-medium">{tch}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              {(canManageTurmas || teacherHasTurma(teacher.turmas, t.name)) && (
                <div className="flex justify-end space-x-2 pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                  {allowSedImport && t.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedImportTurma(t.name);
                        setShowImportModal(true);
                      }}
                      className="p-2 text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30 rounded-lg cursor-pointer transition-colors"
                      title={`Importar CSV da SED para ${t.name}`}
                    >
                      <Upload className="w-4 h-4" />
                    </button>
                  )}

                  {(canManageTurmas || teacherHasTurma(teacher.turmas, t.name)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedExportTurma(t.name);
                        setShowExportModal(true);
                      }}
                      className="p-2 text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 rounded-lg cursor-pointer transition-colors"
                      title={`Exportar dados da turma ${t.name} para a SEDUC`}
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                    </button>
                  )}

                  {canManageTurmas && (
                    <button
                      type="button"
                      onClick={() => handleStartEdit(t)}
                      className="p-2 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 rounded-lg cursor-pointer transition-colors"
                      title="Editar Turma"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  )}

                  {canManageTurmas && (
                    t.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => handleArchiveTurma(t)}
                        className="p-2 text-slate-500 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400 bg-slate-50 dark:bg-slate-800 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 rounded-lg cursor-pointer transition-colors"
                        title="Arquivar Turma"
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleReactivateTurma(t)}
                        className="p-2 text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 rounded-lg cursor-pointer transition-colors"
                        title="Reativar Turma"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Creation / Editing Modal */}
      {canManageTurmas && showAddModal && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-lg animate-fade-in flex flex-col">
            
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center">
                <School className="w-4 h-4 mr-1.5 text-blue-600" />
                {editingTurma ? 'Editar Turma' : 'Criar Nova Turma'}
              </h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={editingTurma ? handleUpdateTurma : handleCreateTurma} className="p-5 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Nome da Turma *</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: 8ºB, 1ºEM-A"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 focus:outline-hidden focus:border-blue-500 font-semibold uppercase"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Ano Letivo *</label>
                <select
                  value={formYear}
                  onChange={(e) => setFormYear(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 focus:outline-hidden text-xs cursor-pointer tabular-nums"
                >
                  <option value="2028">2028</option>
                  <option value="2027">2027</option>
                  <option value="2026">2026</option>
                  <option value="2025">2025</option>
                  <option value="2024">2024</option>
                </select>
              </div>

              {isSuperAdmin && (
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400">Unidade Escolar da Turma *</label>
                  <select
                    value={formSchoolName}
                    onChange={(e) => setFormSchoolName(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 focus:outline-hidden text-xs font-semibold cursor-pointer"
                  >
                    {availableSchoolsForModal.map((schoolLabel) => (
                      <option key={schoolLabel} value={schoolLabel}>
                        {schoolLabel}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Multi-select Checklist de Professores Cadastrados na Base */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center gap-2">
                  <label className="font-bold text-slate-700 dark:text-slate-300">
                    Professores Vinculados que Lecionam na Turma
                  </label>
                  <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold tabular-nums bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-900 shrink-0">
                    {selectedTeachers.length} selecionado(s)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Docentes da unidade <span className="font-semibold">{modalTargetSchoolName}</span>:
                  </p>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowOtherSchoolTeachers((v) => !v)}
                      className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                    >
                      {showOtherSchoolTeachers ? 'Filtrar só esta escola' : 'Mostrar outras escolas'}
                    </button>
                  )}
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                  {scopedRegisteredTeachers.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-4">
                      Nenhum educador cadastrado nesta unidade escolar.
                    </p>
                  ) : (
                    scopedRegisteredTeachers.map((prof, idx) => {
                      const isSelected = selectedTeachers.includes(prof.name);
                      return (
                        <button
                          key={`${prof.id}-${idx}`}
                          type="button"
                          onClick={() => handleToggleTeacher(prof)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-left text-xs transition-all cursor-pointer border ${
                            isSelected
                              ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-950 dark:text-blue-200 font-bold shadow-2xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-850'
                          }`}
                        >
                          <div className="flex items-center space-x-2.5 min-w-0">
                            <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              isSelected 
                                ? 'bg-blue-600 border-blue-600 text-white' 
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                            }`}>
                              {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                            </div>
                            <div className="truncate">
                              <p className="leading-tight truncate">{prof.name}</p>
                              <p className="text-[10px] text-slate-400 font-normal truncate">
                                {(prof.disciplines || []).join(', ') || prof.role}
                                {isSuperAdmin && prof.school?.name ? ` · ${prof.school.name}` : ''}
                              </p>
                            </div>
                          </div>
                          <span className="text-[10px] text-slate-400 uppercase font-mono shrink-0 ml-2">
                            {prof.role}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between">
                  <label className="font-bold text-slate-600 dark:text-slate-400">Componentes Curriculares</label>
                  <span className="text-[10px] text-slate-400">Separados por vírgula</span>
                </div>
                <input
                  type="text"
                  placeholder="Ex: Matemática, Língua Portuguesa"
                  value={formDisciplines}
                  onChange={(e) => setFormDisciplines(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 focus:outline-hidden"
                />
              </div>

              <div className="flex space-x-2 pt-4 border-t border-slate-100 dark:border-slate-800 justify-end">
                <button
                  type="button"
                  disabled={isSavingTurma}
                  onClick={() => setShowAddModal(false)}
                  className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-300 font-bold px-4 py-2 rounded-lg cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingTurma}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold px-4 py-2 rounded-lg cursor-pointer transition-colors flex items-center space-x-1"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingTurma ? 'Gravando na nuvem...' : editingTurma ? 'Salvar Alterações' : 'Criar Turma'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Exportação para SED / SEDUC */}
      <ExportSedModal
        students={studentsList}
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        defaultTurma={selectedExportTurma}
      />

      {/* Modal de Importação de CSV da SED */}
      <ImportSedModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        teacher={teacher}
        students={studentsList}
        defaultTurma={selectedImportTurma}
        onApplyImport={(nextStudents, _changedStudents, summaryText) => {
          if (setStudents) {
            setStudents(nextStudents);
          } else {
            setLocalStudentsFallback(nextStudents);
            localStorage.setItem('edugestor_students', JSON.stringify(nextStudents));
          }
          setImportToast(summaryText);
          setTimeout(() => setImportToast(null), 7000);
        }}
      />
    </div>
  );
}
