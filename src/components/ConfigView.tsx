import React, { useState, useEffect } from 'react';
import { Teacher, School, SchoolDirectoryEntry, SystemNotification } from '../types';
import { Shield, User, Key, RefreshCw, HardDrive, ArrowRightLeft, Building2, MapPin, CheckCircle2, Clock, Trash2, AlertTriangle, X } from 'lucide-react';
import {
  auth,
  recordAuditLog,
  requestSelfSchoolTransferInFirestore,
  fetchSchoolsFromFirestore,
  registerSchoolToFirestore,
  deleteOwnAccountInFirestore,
  BOOTSTRAP_ADMIN_EMAIL
} from '../firebase';
import { appAlert } from '../utils/appDialogs';
import { isSharedDeviceMode, setSharedDeviceMode } from '../utils/offlineDataVault';
import {
  getUniqueDiretorias,
  getSchoolsForDiretoria,
  findSchoolInDirectory,
  findCanonicalSchoolByIdOrName,
  registerSchoolInDirectory,
  syncSchoolDirectoryFromRemote,
  normalizeLegacySchoolFields,
  canonicalizeDiretoriaInput,
  canonicalizeSchoolName,
  normalizeSchoolText,
  toSchoolSlug
} from '../utils/schoolDirectory';

import {
  isProtectedBootstrapProfile,
  isSuperAdminSimulatingProfile,
} from '../utils/accountDeletion';

interface ConfigViewProps {
  teacher: Teacher;
  setTeacher: (updated: Teacher, options?: { skipCloudSync?: boolean }) => void;
  onAccountDeleted?: (result?: { switchedToSuperAdmin?: boolean }) => void;
}

export default function ConfigView({ teacher, setTeacher, onAccountDeleted }: ConfigViewProps) {
  const isBootstrapSignedIn =
    auth.currentUser?.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
  const isSimulatingOtherUser = isSuperAdminSimulatingProfile(
    teacher,
    auth.currentUser?.email,
    BOOTSTRAP_ADMIN_EMAIL
  );
  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL ||
    isBootstrapSignedIn;
  const isAdmin =
    ['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
    isSuperAdmin;
  const canEditSchool = isSuperAdmin || (isAdmin && teacher.status === 'approved');

  const roleProfileInfo = (() => {
    if (teacher.role === 'super-admin' || teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) {
      return {
        label: 'Super Administrador',
        desc: 'Acesso integral de governança institucional, auditoria técnica e gestão da rede escolar.',
      };
    }
    switch (teacher.role) {
      case 'diretor':
        return {
          label: 'Diretor Escolar',
          desc: 'Visualização institucional completa da unidade, aprovações de equipe, turmas e encaminhamentos.',
        };
      case 'vice-diretor':
        return {
          label: 'Vice-Diretor',
          desc: 'Gestão pedagógica e disciplinar da escola, aprovações de vínculos e acompanhamento global.',
        };
      case 'coordenador':
        return {
          label: 'Coordenador Pedagógico',
          desc: 'Acesso consolidado de todas as turmas da escola, pareceres e acompanhamento dos docentes.',
        };
      case 'admin-geral':
        return {
          label: 'Administrador Escolar',
          desc: 'Administração das turmas, vínculos e configurações operacionais da unidade.',
        };
      default:
        return teacher.independentSchool
          ? {
              label: 'Professor (Escola Autônoma)',
              desc: 'Criação e gestão das próprias turmas e prontuários dos estudantes na escola cadastrada.',
            }
          : {
              label: 'Professor',
              desc: 'Acesso protegido apenas às turmas, diário e prontuários liberados pela gestão escolar.',
            };
    }
  })();

  const initialNormSchool = normalizeLegacySchoolFields(teacher.school);
  const [editTeacher, setEditTeacher] = useState({
    name: teacher.name,
    schoolName: initialNormSchool.name || teacher.school.name,
    diretoria: initialNormSchool.diretoriaEnsino || teacher.school.diretoriaEnsino,
    municipio: initialNormSchool.municipio || teacher.school.municipio,
    disciplines: teacher.disciplines.join(', '),
    schedules: teacher.schedules || '',
  });
  const [profileIsNewDir, setProfileIsNewDir] = useState(false);
  const [profileIsNewSchool, setProfileIsNewSchool] = useState(false);

  useEffect(() => {
    const norm = normalizeLegacySchoolFields(teacher.school);
    setEditTeacher({
      name: teacher.name,
      schoolName: norm.name || teacher.school.name,
      diretoria: norm.diretoriaEnsino || teacher.school.diretoriaEnsino,
      municipio: norm.municipio || teacher.school.municipio,
      disciplines: teacher.disciplines.join(', '),
      schedules: teacher.schedules || '',
    });
    setProfileIsNewDir(false);
    setProfileIsNewSchool(false);
  }, [
    teacher.id,
    teacher.name,
    teacher.school.name,
    teacher.school.diretoriaEnsino,
    teacher.school.municipio,
    teacher.disciplines,
    teacher.schedules,
  ]);

  const [saveMsg, setSaveMsg] = useState(false);

  // Self account deletion state (preserves all student history)
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  const isBootstrapAccount = isProtectedBootstrapProfile(
    teacher,
    auth.currentUser?.email,
    BOOTSTRAP_ADMIN_EMAIL
  );

  // Transfer Diretoria / Escola state
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [transferSubmitting, setTransferSubmitting] = useState(false);
  const [dirVersion, setDirVersion] = useState(0);
  const [tDiretoria, setTDiretoria] = useState(initialNormSchool.diretoriaEnsino || 'Centro-Sul');
  const [tIsNewDiretoria, setTIsNewDiretoria] = useState(false);
  const [tNewDiretoria, setTNewDiretoria] = useState('');
  const [tNewMunicipio, setTNewMunicipio] = useState('');
  const [tSchoolName, setTSchoolName] = useState(initialNormSchool.name || '');
  const [tIsNewSchool, setTIsNewSchool] = useState(false);
  const [tNewSchoolName, setTNewSchoolName] = useState('');

  useEffect(() => {
    fetchSchoolsFromFirestore()
      .then((remote) => {
        if (remote.length > 0) syncSchoolDirectoryFromRemote(remote);
      })
      .catch(() => {});
    const onDir = () => setDirVersion((v) => v + 1);
    window.addEventListener('edugestor_school_directory_updated', onDir);
    return () => window.removeEventListener('edugestor_school_directory_updated', onDir);
  }, []);

  const syncTransferDefaultsFromTeacher = () => {
    const dirs = getUniqueDiretorias();
    const norm = normalizeLegacySchoolFields(teacher.school);
    const matchedCatalog = findCanonicalSchoolByIdOrName({
      schoolId: teacher.schoolId,
      schoolName: norm.name,
      diretoriaEnsino: norm.diretoriaEnsino,
    });
    const preferredDir = matchedCatalog?.diretoriaEnsino || norm.diretoriaEnsino;
    const matchedDir =
      dirs.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(preferredDir)) ||
      dirs[0];
    const nextDir = matchedDir?.diretoriaEnsino || preferredDir || 'Centro-Sul';
    const dirSchools = getSchoolsForDiretoria(nextDir);
    const matchedSchool =
      dirSchools.find((s) => normalizeSchoolText(s.name) === normalizeSchoolText(matchedCatalog?.name || norm.name)) ||
      dirSchools[0];

    setTIsNewDiretoria(false);
    setTDiretoria(nextDir);
    if (dirSchools.length > 0 && matchedSchool) {
      setTIsNewSchool(false);
      setTSchoolName(matchedSchool.name);
      setTNewSchoolName('');
    } else if (canEditSchool) {
      setTIsNewSchool(true);
      setTSchoolName('');
      setTNewSchoolName(norm.name || '');
    } else {
      setTIsNewSchool(false);
      setTSchoolName('');
      setTNewSchoolName('');
    }
  };

  useEffect(() => {
    syncTransferDefaultsFromTeacher();
  }, [teacher.id, teacher.school.name, teacher.school.diretoriaEnsino, dirVersion]);

  const handleToggleTransferForm = () => {
    setShowTransferForm((prev) => {
      const next = !prev;
      if (next) {
        syncTransferDefaultsFromTeacher();
      }
      return next;
    });
  };

  void dirVersion;
  const uniqueDiretorias = getUniqueDiretorias();
  const matchedProfileDir = uniqueDiretorias.find(
    (d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(editTeacher.diretoria)
  );
  const selectProfileDirValue = matchedProfileDir
    ? matchedProfileDir.diretoriaEnsino
    : editTeacher.diretoria;
  const profileSchoolsUnderDir = profileIsNewDir ? [] : getSchoolsForDiretoria(selectProfileDirValue);
  const matchedProfileSchool = profileSchoolsUnderDir.find(
    (s) => normalizeSchoolText(s.name) === normalizeSchoolText(editTeacher.schoolName)
  );
  const selectProfileSchoolValue = matchedProfileSchool
    ? matchedProfileSchool.name
    : editTeacher.schoolName;

  const handleProfileDiretoriaChange = (val: string) => {
    if (val === '__new__') {
      setProfileIsNewDir(true);
      setProfileIsNewSchool(true);
      setEditTeacher((prev) => ({
        ...prev,
        diretoria: '',
        schoolName: '',
        municipio: prev.municipio || 'São Paulo',
      }));
      return;
    }
    setProfileIsNewDir(false);
    const schools = getSchoolsForDiretoria(val);
    const dirDefaultMun =
      uniqueDiretorias.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(val))?.municipio ||
      editTeacher.municipio ||
      'São Paulo';
    const existingSchoolInDir = schools.find(
      (s) => normalizeSchoolText(s.name) === normalizeSchoolText(editTeacher.schoolName)
    );
    if (existingSchoolInDir) {
      setProfileIsNewSchool(false);
      setEditTeacher((prev) => ({
        ...prev,
        diretoria: val,
        schoolName: existingSchoolInDir.name,
        municipio: existingSchoolInDir.municipio || dirDefaultMun,
      }));
    } else if (schools.length > 0) {
      setProfileIsNewSchool(false);
      setEditTeacher((prev) => ({
        ...prev,
        diretoria: val,
        schoolName: schools[0].name,
        municipio: schools[0].municipio || dirDefaultMun,
      }));
    } else {
      setProfileIsNewSchool(canEditSchool);
      setEditTeacher((prev) => ({
        ...prev,
        diretoria: val,
        schoolName: '',
        municipio: dirDefaultMun,
      }));
    }
  };

  const handleProfileSchoolChange = (val: string) => {
    if (val === '__new__') {
      setProfileIsNewSchool(true);
      setEditTeacher((prev) => ({ ...prev, schoolName: '' }));
      return;
    }
    setProfileIsNewSchool(false);
    const chosen = profileSchoolsUnderDir.find(
      (s) => normalizeSchoolText(s.name) === normalizeSchoolText(val)
    );
    setEditTeacher((prev) => ({
      ...prev,
      schoolName: chosen?.name || val,
      municipio: chosen?.municipio || prev.municipio,
    }));
  };

  const matchedTDir = uniqueDiretorias.find(
    (d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(tDiretoria)
  );
  const selectTDirValue = matchedTDir
    ? matchedTDir.diretoriaEnsino
    : (uniqueDiretorias[0]?.diretoriaEnsino || '');
  const schoolsUnderDir = tIsNewDiretoria || !selectTDirValue ? [] : getSchoolsForDiretoria(selectTDirValue);
  const matchedTSchool = schoolsUnderDir.find(
    (s) => normalizeSchoolText(s.name) === normalizeSchoolText(tSchoolName)
  );
  const selectTSchoolValue = matchedTSchool ? matchedTSchool.name : (schoolsUnderDir[0]?.name || '');

  const resolvedTDir = canonicalizeDiretoriaInput(tIsNewDiretoria && canEditSchool ? tNewDiretoria : selectTDirValue);
  const resolvedTMun = tIsNewDiretoria && canEditSchool
    ? tNewMunicipio.trim() || 'São Paulo'
    : matchedTDir?.municipio ||
      uniqueDiretorias.find((d) => normalizeSchoolText(d.diretoriaEnsino) === normalizeSchoolText(selectTDirValue))?.municipio ||
      'São Paulo';
  const effectiveTransferNewSchool = canEditSchool && (tIsNewDiretoria || tIsNewSchool || schoolsUnderDir.length === 0);
  const resolvedTSchool = canonicalizeSchoolName(effectiveTransferNewSchool ? tNewSchoolName : selectTSchoolValue);
  const matchedExistingDest = resolvedTDir && resolvedTSchool ? findSchoolInDirectory(resolvedTDir, resolvedTSchool) : undefined;
  const isDestBrandNewSchool = Boolean(canEditSchool && effectiveTransferNewSchool && resolvedTDir && resolvedTSchool && !matchedExistingDest);

  const handleTransferDiretoriaChange = (val: string) => {
    if (val === '__new__' && canEditSchool) {
      setTIsNewDiretoria(true);
      setTIsNewSchool(true);
      setTNewDiretoria('');
      setTNewMunicipio('');
      setTNewSchoolName('');
      return;
    }
    setTIsNewDiretoria(false);
    setTDiretoria(val);
    const list = getSchoolsForDiretoria(val);
    if (list.length > 0) {
      setTIsNewSchool(false);
      setTSchoolName(list[0].name);
    } else if (canEditSchool) {
      setTIsNewSchool(true);
      setTNewSchoolName('');
    } else {
      setTIsNewSchool(false);
      setTSchoolName('');
    }
  };

  const handleExecuteSchoolTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedTDir || !resolvedTSchool || (!canEditSchool && !matchedExistingDest)) {
      void appAlert(
        canEditSchool
          ? 'Informe a Diretoria de Ensino e a Escola de destino.'
          : 'Selecione uma Diretoria de Ensino e uma Escola pré-cadastradas no catálogo.',
        { title: 'Campos Obrigatórios', tone: 'warning' }
      );
      return;
    }

    const sameAsCurrent =
      normalizeSchoolText(resolvedTSchool) === normalizeSchoolText(teacher.school.name) &&
      normalizeSchoolText(resolvedTDir) === normalizeSchoolText(teacher.school.diretoriaEnsino);
    if (sameAsCurrent) {
      void appAlert('Você já está vinculado(a) a esta Diretoria de Ensino e Escola.', { title: 'Sem Alteração', tone: 'info' });
      return;
    }

    setTransferSubmitting(true);
    try {
      let newSchoolEntry: SchoolDirectoryEntry | null = null;
      let destSchool: School = {
        name: matchedExistingDest?.name || resolvedTSchool,
        diretoriaEnsino: matchedExistingDest?.diretoriaEnsino || resolvedTDir,
        municipio: matchedExistingDest?.municipio || resolvedTMun,
      };
      let destSchoolId = matchedExistingDest?.id || toSchoolSlug(destSchool.diretoriaEnsino, destSchool.name);

      if (isDestBrandNewSchool && canEditSchool) {
        newSchoolEntry = registerSchoolInDirectory({
          name: destSchool.name,
          diretoriaEnsino: destSchool.diretoriaEnsino,
          municipio: destSchool.municipio,
          createdByUid: auth.currentUser?.uid || teacher.authUid,
          createdByEmail: teacher.email,
        });
        destSchoolId = newSchoolEntry.id;
        destSchool = {
          name: newSchoolEntry.name,
          diretoriaEnsino: newSchoolEntry.diretoriaEnsino,
          municipio: newSchoolEntry.municipio,
        };
      }

      const immediateApproved = isSuperAdmin || isDestBrandNewSchool;
      const nextStatus: Teacher['status'] = immediateApproved ? 'approved' : 'pending';
      const nextRole: Teacher['role'] = isSuperAdmin ? teacher.role : 'professor';
      const nextTurmas: string[] = isSuperAdmin ? teacher.turmas : [];

      const transferredTeacher: Teacher = {
        ...teacher,
        role: nextRole,
        status: nextStatus,
        school: destSchool,
        schoolId: destSchoolId,
        independentSchool: isDestBrandNewSchool && !isSuperAdmin ? true : undefined,
        turmas: nextTurmas,
      };

      // Update local rosters consistently
      const savedActiveRaw = localStorage.getItem('edugestor_active_users');
      const activeList: Teacher[] = savedActiveRaw ? JSON.parse(savedActiveRaw) : [];
      const savedPendingRaw = localStorage.getItem('edugestor_pending_users');
      const pendingList: Teacher[] = savedPendingRaw ? JSON.parse(savedPendingRaw) : [];

      if (immediateApproved) {
        const nextActive = [
          transferredTeacher,
          ...activeList.filter((u) => u.id !== teacher.id && u.email?.toLowerCase() !== teacher.email?.toLowerCase()),
        ];
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: nextActive }));
      } else {
        const nextActive = activeList.filter((u) => u.id !== teacher.id && u.email?.toLowerCase() !== teacher.email?.toLowerCase());
        const nextPending = [
          transferredTeacher,
          ...pendingList.filter((u) => u.id !== teacher.id && u.email?.toLowerCase() !== teacher.email?.toLowerCase()),
        ];
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        localStorage.setItem('edugestor_pending_users', JSON.stringify(nextPending));
        window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: nextActive }));
        window.dispatchEvent(new CustomEvent('edugestor_pending_users_updated', { detail: nextPending }));

        try {
          const savedNotifs = localStorage.getItem('edugestor_notifications');
          const existingNotifs: SystemNotification[] = savedNotifs ? JSON.parse(savedNotifs) : [];
          const notif: SystemNotification = {
            id: `notif_transf_${Date.now()}`,
            title: `Solicitação de transferência (${destSchool.name})`,
            message: `${teacher.name} (${teacher.email}) solicitou transferência para ${destSchool.name} (DE ${destSchool.diretoriaEnsino}). Homologue em Controle de Acesso e atribua as novas turmas.`,
            timestamp: new Date().toISOString(),
            read: false,
            type: 'access_request',
            targetRole: 'diretor',
          };
          localStorage.setItem('edugestor_notifications', JSON.stringify([notif, ...existingNotifs].slice(0, 100)));
        } catch {}
      }

      if (isSimulatingOtherUser) {
        if (newSchoolEntry && auth.currentUser?.emailVerified) {
          await registerSchoolToFirestore(newSchoolEntry);
        }
        setEditTeacher((prev) => ({
          ...prev,
          schoolName: destSchool.name,
          diretoria: destSchool.diretoriaEnsino,
          municipio: destSchool.municipio,
        }));
        setTeacher(transferredTeacher);
      } else {
        if (auth.currentUser?.emailVerified) {
          await requestSelfSchoolTransferInFirestore(auth.currentUser, transferredTeacher, newSchoolEntry);
        }
        setEditTeacher((prev) => ({
          ...prev,
          schoolName: destSchool.name,
          diretoria: destSchool.diretoriaEnsino,
          municipio: destSchool.municipio,
        }));
        setTeacher(transferredTeacher, { skipCloudSync: true });
      }

      recordAuditLog({
        action: 'transfer_teacher_school',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Mudança de lotação solicitada por ${teacher.name}: de "${teacher.school.name}" (${teacher.school.diretoriaEnsino}) para "${destSchool.name}" (${destSchool.diretoriaEnsino}). Status: ${nextStatus}.`,
        schoolName: destSchool.name,
      });

      setShowTransferForm(false);

      if (isDestBrandNewSchool) {
        void appAlert(
          `Nova escola "${destSchool.name}" criada e vinculada! Acesse Turmas & Salas para cadastrar suas turmas e estudantes.`,
          { title: 'Mudança de Escola Concluída', tone: 'success' }
        );
      } else if (isSuperAdmin) {
        void appAlert(
          `Lotação atualizada para ${destSchool.name} (DE ${destSchool.diretoriaEnsino}).`,
          { title: 'Lotação Atualizada', tone: 'success' }
        );
      } else {
        void appAlert(
          `Solicitação enviada para ${destSchool.name} (DE ${destSchool.diretoriaEnsino}). Assim que a gestão da nova escola aprovar seu vínculo e liberar suas turmas, seu acesso será liberado.`,
          { title: 'Transferência Solicitada', tone: 'info' }
        );
      }
    } catch (err: any) {
      console.warn('Erro ao transferir escola:', err);
      void appAlert('Não foi possível concluir a transferência agora. Tente novamente conectado à internet.', {
        title: 'Erro na Transferência',
        tone: 'danger',
      });
    } finally {
      setTransferSubmitting(false);
    }
  };

  // 2FA preference state
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(() => {
    return localStorage.getItem(`edugestor_2fa_enabled_${teacher.id}`) === 'true';
  });
  const [showTwoFactorSetup, setShowTwoFactorSetup] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [sharedDevice, setSharedDevice] = useState<boolean>(() => isSharedDeviceMode());

  const handleToggleSharedDevice = (checked: boolean) => {
    setSharedDevice(checked);
    setSharedDeviceMode(checked);
  };

  const handleToggle2FA = () => {
    if (twoFactorEnabled) {
      setTwoFactorEnabled(false);
      localStorage.setItem(`edugestor_2fa_enabled_${teacher.id}`, 'false');

      recordAuditLog({
        action: '2fa_disabled',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Autenticação de dois fatores (2FA) desativada.`,
        schoolName: teacher.school.name,
      });
      void appAlert('Autenticação em duas etapas desativada com sucesso.', { title: 'Segurança 2FA', tone: 'info' });
    } else {
      setShowTwoFactorSetup(true);
    }
  };

  const handleVerify2FACode = (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorError(null);
    if (twoFactorCode !== '123456') {
      setTwoFactorError('Código verificador incorreto. Digite 123456 para simular.');
      return;
    }

    setTwoFactorEnabled(true);
    localStorage.setItem(`edugestor_2fa_enabled_${teacher.id}`, 'true');
    setShowTwoFactorSetup(false);
    setTwoFactorCode('');

    recordAuditLog({
      action: '2fa_enabled',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Autenticação de dois fatores (2FA) ativada com sucesso.`,
      schoolName: teacher.school.name,
    });
    void appAlert('Autenticação em Duas Etapas (2FA) ativada com sucesso no EduGestor!', {
      title: '2FA Ativado',
      tone: 'success',
    });
  };

  const handleSaveConfigs = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = editTeacher.name.trim() || teacher.name;
    const trimmedSchool = canonicalizeSchoolName(editTeacher.schoolName);
    const trimmedDir = canonicalizeDiretoriaInput(editTeacher.diretoria);
    const trimmedMun = editTeacher.municipio.trim() || teacher.school.municipio || 'São Paulo';

    if (canEditSchool && (!trimmedDir || !trimmedSchool)) {
      void appAlert('Selecione ou informe a Diretoria de Ensino e a Escola Sede antes de salvar.', {
        title: 'Campos Obrigatórios',
        tone: 'warning',
      });
      return;
    }

    const finalDir = trimmedDir || teacher.school.diretoriaEnsino;
    const finalSchool = trimmedSchool || teacher.school.name;

    let nextSchool: School = teacher.school;
    let nextSchoolId = teacher.schoolId;

    if (canEditSchool) {
      const existingEntry = findCanonicalSchoolByIdOrName({
        schoolName: finalSchool,
        diretoriaEnsino: finalDir,
      }) || findSchoolInDirectory(finalDir, finalSchool);
      if (existingEntry) {
        nextSchool = {
          name: existingEntry.name,
          diretoriaEnsino: existingEntry.diretoriaEnsino,
          municipio: existingEntry.municipio || trimmedMun,
        };
        nextSchoolId = existingEntry.id;
      } else {
        const registered = registerSchoolInDirectory({
          name: finalSchool,
          diretoriaEnsino: finalDir,
          municipio: trimmedMun,
          createdByUid: auth.currentUser?.uid || teacher.authUid,
          createdByEmail: teacher.email,
        });
        nextSchool = {
          name: registered.name,
          diretoriaEnsino: registered.diretoriaEnsino,
          municipio: registered.municipio,
        };
        nextSchoolId = registered.id;
        if (auth.currentUser?.emailVerified) {
          void registerSchoolToFirestore(registered).catch(() => {});
        }
      }
    }

    const updated: Teacher = {
      ...teacher,
      name: trimmedName,
      school: nextSchool,
      schoolId: nextSchoolId,
      disciplines: editTeacher.disciplines
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean),
      schedules: editTeacher.schedules.trim(),
    };

    setProfileIsNewDir(false);
    setProfileIsNewSchool(false);
    setTeacher(updated);
    setSaveMsg(true);
    setTimeout(() => setSaveMsg(false), 2000);
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteAccountError(null);
    if (isBootstrapAccount) {
      setDeleteAccountError('A conta matriz (SuperAdmin) não pode ser excluída.');
      return;
    }
    if (deleteConfirmInput.trim().toUpperCase() !== 'EXCLUIR') {
      setDeleteAccountError('Digite EXCLUIR em letras maiúsculas para confirmar.');
      return;
    }
    if (!auth.currentUser || !auth.currentUser.emailVerified) {
      setDeleteAccountError('Conecte sua conta Google verificada na nuvem antes de excluir o cadastro.');
      return;
    }

    setDeletingAccount(true);
    try {
      const result = await deleteOwnAccountInFirestore(auth.currentUser, teacher);
      setShowDeleteAccountModal(false);
      setDeleteConfirmInput('');
      const isSimulated = result?.mode === 'simulated_profile_deleted';
      void appAlert(
        isSimulated
          ? `O cadastro de ${teacher.name} foi excluído com sucesso e sua sessão retornou ao perfil SuperAdmin. Todos os prontuários, ocorrências e históricos pedagógicos dos estudantes continuam integralmente preservados na escola.`
          : 'Sua conta de acesso foi excluída com sucesso. Todos os prontuários, ocorrências e históricos pedagógicos dos estudantes continuam integralmente preservados na escola.',
        { title: 'Conta Excluída', tone: 'info' }
      );
      onAccountDeleted?.({ switchedToSuperAdmin: isSimulated });
    } catch (err: any) {
      setDeleteAccountError(err?.message || 'Não foi possível excluir a conta agora. Tente novamente.');
    } finally {
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-6" id="config-view">
      {/* Title */}
      <div>
        <h2 className="text-xl font-bold text-slate-800 dark:text-white">Configurações do Professor & Escola</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
          Personalize seus dados cadastrais, mudança de escola/diretoria e preferências de segurança da sua conta Google.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Esquerda: Nível de Acesso Real (Somente Leitura - LGPD) */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Shield className="w-4 h-4 mr-1.5 text-blue-600" /> Nível de Acesso (LGPD)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Visibilidade ativa do seu perfil conforme as diretrizes de segurança e a LGPD.
          </p>

          <div className="p-4 rounded-xl border bg-blue-50/60 border-blue-200 dark:bg-blue-950/25 dark:border-blue-900 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-xs text-blue-900 dark:text-blue-300">
                {roleProfileInfo.label}
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300 uppercase tracking-wider">
                Ativo
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {roleProfileInfo.desc}
            </p>
            {teacher.role === 'professor' && !isSuperAdmin && (
              <div className="pt-2 border-t border-blue-200/60 dark:border-blue-800/50 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-bold block mb-1">Turmas liberadas:</span>
                {teacher.turmas && teacher.turmas.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {teacher.turmas.map((t) => (
                      <span
                        key={t}
                        className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-[10px] font-bold text-blue-800 dark:text-blue-300"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-500 italic">
                    {teacher.independentSchool
                      ? 'Crie suas turmas no menu Turmas & Salas para começar.'
                      : 'Nenhuma turma vinculada ainda. Solicite liberação à gestão da escola.'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Por segurança, o nível de acesso é somente leitura e gerenciado exclusivamente pela Direção, Vice-Direção ou Coordenação da escola.
          </div>
        </div>

        {/* Direita: Cadastro do Professor & Transferência */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
              <User className="w-4 h-4 mr-1.5 text-blue-600" /> Perfil do Professor
            </h3>
            <button
              type="button"
              onClick={handleToggleTransferForm}
              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>{showTransferForm ? 'Fechar Transferência' : 'Mudar de Diretoria / Escola'}</span>
            </button>
          </div>

          {/* Transferência de Diretoria de Ensino e Escola (inline no topo do card para visualização imediata) */}
          {showTransferForm && (
            <form
              onSubmit={handleExecuteSchoolTransfer}
              className="p-4 sm:p-5 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/60 space-y-4 animate-fade-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Mudança de Diretoria de Ensino e Escola</span>
                  </h4>
                  <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Selecione primeiro a nova Diretoria de Ensino e depois a Escola de destino. Todos os prontuários da unidade anterior permanecem preservados.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-blue-600" /> 1º Passo · Diretoria de Ensino
                    </label>
                    {tIsNewDiretoria && canEditSchool && (
                      <button
                        type="button"
                        onClick={() => handleTransferDiretoriaChange(uniqueDiretorias[0]?.diretoriaEnsino || 'Centro-Sul')}
                        className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                      >
                        Escolher existente
                      </button>
                    )}
                  </div>
                  {!(tIsNewDiretoria && canEditSchool) ? (
                    <select
                      value={selectTDirValue}
                      onChange={(e) => handleTransferDiretoriaChange(e.target.value)}
                      className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 font-semibold cursor-pointer"
                    >
                      {uniqueDiretorias.map((d) => (
                        <option key={d.diretoriaEnsino} value={d.diretoriaEnsino}>
                          DE {d.diretoriaEnsino} ({d.municipio})
                        </option>
                      ))}
                      {canEditSchool && (
                        <option value="__new__">+ Cadastrar nova Diretoria de Ensino...</option>
                      )}
                    </select>
                  ) : (
                    <div className="space-y-2">
                      <input
                        type="text"
                        required
                        value={tNewDiretoria}
                        onChange={(e) => setTNewDiretoria(e.target.value)}
                        placeholder="Nome da nova Diretoria (ex: Sul 1)"
                        className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2"
                      />
                      <input
                        type="text"
                        required
                        value={tNewMunicipio}
                        onChange={(e) => setTNewMunicipio(e.target.value)}
                        placeholder="Município (ex: São Paulo)"
                        className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2"
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" /> 2º Passo · Escola de Destino
                    </label>
                    {canEditSchool && !tIsNewDiretoria && schoolsUnderDir.length > 0 && tIsNewSchool && (
                      <button
                        type="button"
                        onClick={() => {
                          setTIsNewSchool(false);
                          setTSchoolName(schoolsUnderDir[0].name);
                        }}
                        className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                      >
                        Escolher cadastrada
                      </button>
                    )}
                  </div>
                  {!(canEditSchool && (tIsNewDiretoria || tIsNewSchool)) && schoolsUnderDir.length > 0 ? (
                    <select
                      value={selectTSchoolValue}
                      onChange={(e) => {
                        if (e.target.value === '__new__' && canEditSchool) {
                          setTIsNewSchool(true);
                          setTNewSchoolName('');
                        } else {
                          setTIsNewSchool(false);
                          setTSchoolName(e.target.value);
                        }
                      }}
                      className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 font-semibold cursor-pointer"
                    >
                      {schoolsUnderDir.map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                      {canEditSchool && (
                        <option value="__new__">+ Cadastrar nova Escola nesta Diretoria...</option>
                      )}
                    </select>
                  ) : canEditSchool ? (
                    <input
                      type="text"
                      required
                      value={tNewSchoolName}
                      onChange={(e) => setTNewSchoolName(e.target.value)}
                      placeholder="Nome oficial da Escola (ex: E.E. Vila Nova)"
                      className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2"
                    />
                  ) : (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-lg p-2.5">
                      Nenhuma escola cadastrada nesta Diretoria. Solicite o cadastro à Gestão Escolar ou ao SuperAdmin.
                    </p>
                  )}
                </div>
              </div>

              {isDestBrandNewSchool ? (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Nova Escola no Catálogo:</strong> Esta unidade será criada no catálogo oficial e vinculada imediatamente à sua conta.
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Escola Pré-Cadastrada:</strong> Por segurança (LGPD), ao transferir para uma escola já existente, sua solicitação será encaminhada à Coordenação, Vice-Direção ou Direção da nova unidade para liberação das turmas (SuperAdmin entra imediatamente).
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTransferForm(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={transferSubmitting || (!canEditSchool && !matchedExistingDest)}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>{transferSubmitting ? 'Transferindo...' : 'Confirmar Mudança de Escola'}</span>
                </button>
              </div>
            </form>
          )}

          <form onSubmit={handleSaveConfigs} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Nome do Professor</label>
                <input
                  type="text"
                  value={editTeacher.name}
                  onChange={(e) => setEditTeacher({ ...editTeacher, name: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-slate-600 dark:text-slate-400">Diretoria de Ensino</label>
                  {canEditSchool && profileIsNewDir && uniqueDiretorias.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleProfileDiretoriaChange(uniqueDiretorias[0].diretoriaEnsino)}
                      className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                    >
                      Escolher cadastrada
                    </button>
                  )}
                  {!canEditSchool && !showTransferForm && (
                    <button
                      type="button"
                      onClick={handleToggleTransferForm}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Alterar via transferência
                    </button>
                  )}
                </div>
                {!canEditSchool ? (
                  <div className="w-full min-h-[38px] bg-slate-50/70 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 font-medium flex items-center justify-between gap-2">
                    <span className="truncate">
                      DE {editTeacher.diretoria || 'N/I'} ({editTeacher.municipio || 'São Paulo'})
                    </span>
                  </div>
                ) : !profileIsNewDir ? (
                  <select
                    value={selectProfileDirValue}
                    onChange={(e) => handleProfileDiretoriaChange(e.target.value)}
                    className="w-full min-h-[38px] bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500 font-medium cursor-pointer"
                  >
                    {!matchedProfileDir && editTeacher.diretoria && (
                      <option value={editTeacher.diretoria}>
                        DE {editTeacher.diretoria} (Atual — selecione uma oficial)
                      </option>
                    )}
                    {uniqueDiretorias.map((d) => (
                      <option key={d.diretoriaEnsino} value={d.diretoriaEnsino}>
                        DE {d.diretoriaEnsino} ({d.municipio})
                      </option>
                    ))}
                    <option value="__new__">+ Cadastrar nova Diretoria de Ensino...</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={editTeacher.diretoria}
                    onChange={(e) => setEditTeacher({ ...editTeacher, diretoria: e.target.value })}
                    placeholder="Ex: Leste 1"
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
                  />
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-slate-600 dark:text-slate-400">Escola Sede</label>
                  {canEditSchool && !profileIsNewDir && profileIsNewSchool && profileSchoolsUnderDir.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleProfileSchoolChange(profileSchoolsUnderDir[0].name)}
                      className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                    >
                      Escolher cadastrada
                    </button>
                  )}
                </div>
                {!canEditSchool ? (
                  <div className="w-full min-h-[38px] bg-slate-50/70 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 font-medium flex items-center">
                    <span className="truncate">{editTeacher.schoolName || 'N/I'}</span>
                  </div>
                ) : !(profileIsNewDir || profileIsNewSchool) && profileSchoolsUnderDir.length > 0 ? (
                  <select
                    value={selectProfileSchoolValue}
                    onChange={(e) => handleProfileSchoolChange(e.target.value)}
                    className="w-full min-h-[38px] bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500 font-medium cursor-pointer"
                  >
                    {!matchedProfileSchool && editTeacher.schoolName && (
                      <option value={editTeacher.schoolName}>
                        {editTeacher.schoolName} (Cadastro atual)
                      </option>
                    )}
                    {profileSchoolsUnderDir.map((s) => (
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
                    value={editTeacher.schoolName}
                    onChange={(e) => setEditTeacher({ ...editTeacher, schoolName: e.target.value })}
                    placeholder="Nome oficial da Escola (ex: E.E. Vila Nova)"
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
                  />
                )}
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Município</label>
                <input
                  type="text"
                  disabled={!canEditSchool || (!profileIsNewDir && !profileIsNewSchool && Boolean(matchedProfileSchool))}
                  value={editTeacher.municipio}
                  onChange={(e) => setEditTeacher({ ...editTeacher, municipio: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Disciplinas (Separadas por vírgula)</label>
                <input
                  type="text"
                  value={editTeacher.disciplines}
                  onChange={(e) => setEditTeacher({ ...editTeacher, disciplines: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Horários e Regência</label>
                <input
                  type="text"
                  value={editTeacher.schedules}
                  onChange={(e) => setEditTeacher({ ...editTeacher, schedules: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saveMsg}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-500 text-white font-semibold text-xs px-5 py-2.5 rounded-lg flex items-center space-x-1 transition-colors cursor-pointer"
              >
                {saveMsg ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Salvando Perfil...</span>
                  </>
                ) : (
                  <span>Salvar Perfil</span>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Offline Privacy + 2FA Row (No password creation or change section) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Offline & Session Privacy (LGPD) */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <HardDrive className="w-4 h-4 mr-1.5 text-blue-600" /> Sessão Persistente & Privacidade Offline (LGPD)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sua sessão Google permanece ativa neste aparelho até você clicar em Sair. Em computadores compartilhados, ative a limpeza automática ao encerrar.
          </p>
          <label className="flex items-start justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200/70 dark:border-slate-800 cursor-pointer">
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
                Computador compartilhado (limpar cache e mídias offline ao clicar em Sair)
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                Quando ativo, remove prontuários locais, histórico pré-carregado, fotos e áudios do navegador ao encerrar a sessão.
              </span>
            </div>
            <input
              type="checkbox"
              checked={sharedDevice}
              onChange={(e) => handleToggleSharedDevice(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
            />
          </label>
        </div>

        {/* Card: 2FA simulation */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Shield className="w-4 h-4 mr-1.5 text-blue-600" /> Duplo Fator de Autenticação (2FA)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Adicione uma camada extra de segurança à sua conta corporativa exigindo um token gerado pelo seu smartphone.
          </p>

          <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200/55 dark:border-slate-850">
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-150">Status da Autenticação</span>
              <p className="text-[10px] text-slate-450 dark:text-slate-500">
                {twoFactorEnabled ? 'Ativo e protegendo sua sessão escolar.' : 'Inativo. Sua conta está menos protegida.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggle2FA}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-all ${
                twoFactorEnabled
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/25 dark:text-rose-450 dark:hover:bg-rose-950/45'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
              }`}
            >
              {twoFactorEnabled ? 'Desativar 2FA' : 'Ativar 2FA'}
            </button>
          </div>

          {showTwoFactorSetup && (
            <div className="border border-indigo-100 dark:border-indigo-900/60 bg-indigo-50/20 dark:bg-indigo-950/10 rounded-xl p-4 space-y-3.5 animate-fade-in text-xs">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-slate-850 dark:text-slate-150 flex items-center">
                  <Key className="w-3.5 h-3.5 mr-1 text-indigo-500" /> Configurar Autenticação
                </span>
                <button
                  type="button"
                  onClick={() => setShowTwoFactorSetup(false)}
                  className="text-slate-400 hover:text-slate-650 text-xs font-bold"
                >
                  Cancelar
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3.5 bg-white dark:bg-slate-900 p-3 rounded-lg border border-indigo-50 dark:border-indigo-950">
                <div className="w-24 h-24 shrink-0 bg-slate-200 dark:bg-slate-850 rounded-lg flex flex-col items-center justify-center border border-slate-300 dark:border-slate-700 text-center p-1 relative overflow-hidden select-none">
                  <div className="grid grid-cols-4 gap-1 opacity-80 w-16 h-16">
                    {Array.from({ length: 16 }).map((_, i) => (
                      <div
                        key={i}
                        className={`rounded-xs ${i % 3 === 0 || i % 5 === 1 ? 'bg-slate-900 dark:bg-white' : 'bg-transparent'}`}
                      />
                    ))}
                  </div>
                  <span className="absolute bottom-0.5 bg-slate-900/80 text-white text-[8px] font-semibold px-1 rounded-sm tracking-widest">
                    SGP-2FA
                  </span>
                </div>
                <div className="space-y-1.5">
                  <p className="font-extrabold text-slate-700 dark:text-slate-350 text-[11px]">Como ativar o token:</p>
                  <ol className="list-decimal list-inside space-y-0.5 text-[10px] text-slate-500 leading-normal">
                    <li>Abra o Google Authenticator ou similar;</li>
                    <li>Leia o código QR ao lado ou use a chave manual;</li>
                    <li>Informe abaixo o código de 6 dígitos gerado.</li>
                  </ol>
                  <p className="text-[10px] text-indigo-600 dark:text-indigo-450 font-bold">
                    Chave Manual: <span className="font-mono bg-slate-100 dark:bg-slate-950 p-0.5 rounded px-1 select-all">EDUG ESTO RIA2 FA</span>
                  </p>
                </div>
              </div>

              {twoFactorError && (
                <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-2.5 rounded-lg text-xs text-rose-700 dark:text-rose-400">
                  {twoFactorError}
                </div>
              )}

              <form onSubmit={handleVerify2FACode} className="space-y-2">
                <div className="space-y-1">
                  <label className="font-bold text-slate-650 dark:text-slate-400">
                    Código Verificador do App (Digite 123456 para simular):
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="Digite 123456"
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 font-bold text-center tracking-widest text-xs text-slate-800 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 rounded-lg text-xs cursor-pointer"
                >
                  Verificar e Concluir Ativação
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Exclusão de Conta (LGPD) com Preservação Integral do Histórico dos Alunos */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-rose-200/80 dark:border-rose-900/50 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Exclusão de Conta & Preservação Histórica (LGPD)</span>
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Se desejar encerrar seu acesso ao sistema, você pode excluir sua conta de usuário a qualquer momento.{' '}
            <strong className="text-slate-800 dark:text-slate-100">
              Todos os prontuários, ocorrências, observações de conselho e registros históricos feitos por você permanecem preservados na escola
            </strong>{' '}
            para continuidade pedagógica dos estudantes.
          </p>
        </div>

        <div className="shrink-0">
          {isBootstrapAccount ? (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-500 dark:text-slate-400">
              <Shield className="w-3.5 h-3.5 text-blue-500" />
              Conta Matriz Protegida
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmInput('');
                setDeleteAccountError(null);
                setShowDeleteAccountModal(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/60 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Excluir Minha Conta</span>
            </button>
          )}
        </div>
      </div>

      {/* Modal de Confirmação de Exclusão de Conta */}
      {showDeleteAccountModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-fade-in">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm">
                <AlertTriangle className="w-4 h-4" />
                <span>Confirmar Exclusão de Conta</span>
              </div>
              <button
                type="button"
                onClick={() => !deletingAccount && setShowDeleteAccountModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteAccount} className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1">
                <div className="font-bold text-slate-900 dark:text-white">{teacher.name}</div>
                <div className="text-slate-500 dark:text-slate-400">{teacher.email}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{teacher.school.name}</div>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200 leading-relaxed">
                <strong>Histórico dos alunos garantido:</strong> somente o acesso e o cadastro deste usuário serão removidos. Todas as fichas, ocorrências, atendimentos e observações criadas por ele continuam salvas na escola.
              </div>

              {isSimulatingOtherUser && (
                <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 text-blue-800 dark:text-blue-200 leading-relaxed">
                  <strong>Modo Simulação SuperAdmin:</strong> apenas o perfil selecionado (<strong>{teacher.name}</strong>) será excluído; sua conta matriz de SuperAdmin permanecerá conectada.
                </div>
              )}

              {deleteAccountError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 font-medium">
                  {deleteAccountError}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 dark:text-slate-300 block">
                  Para confirmar, digite <span className="font-mono text-rose-600 dark:text-rose-400">EXCLUIR</span> abaixo:
                </label>
                <input
                  type="text"
                  value={deleteConfirmInput}
                  onChange={(e) => setDeleteConfirmInput(e.target.value)}
                  placeholder="Digite EXCLUIR"
                  disabled={deletingAccount}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 font-bold tracking-wider text-slate-900 dark:text-white focus:outline-hidden focus:border-rose-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setShowDeleteAccountModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={deletingAccount || deleteConfirmInput.trim().toUpperCase() !== 'EXCLUIR'}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deletingAccount ? 'Excluindo Conta...' : 'Confirmar Exclusão'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
