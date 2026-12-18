import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { Teacher, School, Invitation, SystemNotification } from '../types';
import {
  School as SchoolIcon,
  UserPlus,
  AlertTriangle,
  UserCheck,
  Clock,
  ShieldCheck,
  Loader2,
  WifiOff,
  Building2,
  MapPin,
} from 'lucide-react';
import {
  auth,
  signInWithGoogle,
  formatFirebaseAuthError,
  syncAuthUserAccount,
  fetchExistingCloudTeacherProfile,
  submitPendingTeacherRequestToFirestore,
  saveTeacherToFirestore,
  consolidateBootstrapAdminDocsInFirestore,
  fetchSchoolsFromFirestore,
  subscribeToOwnRbacStatus,
  recordAuditLog,
  BOOTSTRAP_ADMIN_EMAIL,
} from '../firebase';
import { useOnlineStatus, probeRealConnectivity, isNetworkOnline } from '../hooks/useOnlineStatus';
import { deduplicateTeachers } from '../mockData';
import { enqueueOfflineOperation } from '../offlineSync';
import PWAInstallButton from './PWAInstallButton';
import { appAlert } from '../utils/appDialogs';
import { isSharedDeviceMode, setSharedDeviceMode } from '../utils/offlineDataVault';
import {
  getUniqueDiretorias,
  getSchoolsForDiretoria,
  findSchoolInDirectory,
  findCanonicalSchoolByIdOrName,
  syncSchoolDirectoryFromRemote,
  normalizeLegacySchoolFields,
  toSchoolSlug,
} from '../utils/schoolDirectory';
import {
  clearDeletedAccountTombstone,
  getDeletedAccountTombstones,
  isTeacherTombstoned,
} from '../utils/accountDeletion';

const GoogleIcon = () => (
  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
  </svg>
);

interface LoginRegisterViewProps {
  onLoginSuccess: (teacher: Teacher) => void;
  mockAllTeachers: Teacher[];
}

const getRegDynamicTurmas = (schoolName?: string): string[] => {
  const saved = localStorage.getItem('edugestor_turmas');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const activeNames = parsed
        .filter((t: any) => t.status === 'active' && (!schoolName || !t.schoolName || t.schoolName === schoolName))
        .map((t: any) => t.name);
      if (activeNames.length > 0) return activeNames;
    } catch (e) {
      console.error(e);
    }
  }
  return ['6ºA', '6ºB', '7ºA', '8ºA', '9ºA'];
};

export default function LoginRegisterView({ onLoginSuccess, mockAllTeachers }: LoginRegisterViewProps) {
  const isOnline = useOnlineStatus();
  const [mode, setMode] = useState<'login' | 'register' | 'school-onboarding' | 'pending'>('login');
  const [keepConnected, setKeepConnected] = useState(true);
  const [sharedDevice, setSharedDevice] = useState<boolean>(() => isSharedDeviceMode());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [socialLoading, setSocialLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Authenticated Google user waiting for initial Diretoria/Escola selection
  const [pendingGoogleUser, setPendingGoogleUser] = useState<{
    firebaseUser: User;
    email: string;
    displayName: string;
  } | null>(null);

  // School directory version trigger
  const [dirVersion, setDirVersion] = useState(0);

  // Cascading Diretoria de Ensino -> Escola state (strictly from pre-registered catalog)
  const [selectedDiretoria, setSelectedDiretoria] = useState<string>(() => {
    const dirs = getUniqueDiretorias();
    return dirs[0]?.diretoriaEnsino || 'Centro-Sul';
  });

  const [selectedSchoolName, setSelectedSchoolName] = useState<string>(() => {
    const dirs = getUniqueDiretorias();
    const firstDir = dirs[0]?.diretoriaEnsino || 'Centro-Sul';
    const schools = getSchoolsForDiretoria(firstDir);
    return schools[0]?.name || 'E.E. Professor Alcides dos Santos';
  });

  // Registration / Onboarding Form State
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regCpf, setRegCpf] = useState('');
  const [regMatricula, setRegMatricula] = useState('');
  const [regRole, setRegRole] = useState<'professor' | 'coordenador' | 'diretor' | 'vice-diretor'>('professor');
  const [regDisciplines, setRegDisciplines] = useState('');
  const [regTurmas, setRegTurmas] = useState<string[]>(() => {
    const dynamic = getRegDynamicTurmas();
    return dynamic.length > 0 ? [dynamic[0]] : [];
  });

  // Pending user email for status check
  const [pendingUserEmail, setPendingUserEmail] = useState('');

  useEffect(() => {
    fetchSchoolsFromFirestore()
      .then((remote) => {
        if (remote.length > 0) syncSchoolDirectoryFromRemote(remote);
      })
      .catch(() => {});
    const onDirUpdated = () => setDirVersion((v) => v + 1);
    window.addEventListener('edugestor_school_directory_updated', onDirUpdated);
    return () => window.removeEventListener('edugestor_school_directory_updated', onDirUpdated);
  }, []);

  void dirVersion;
  const uniqueDiretorias = getUniqueDiretorias();
  const schoolsUnderSelectedDiretoria = getSchoolsForDiretoria(selectedDiretoria);
  const selectedSchoolInList = schoolsUnderSelectedDiretoria.find((s) => s.name === selectedSchoolName) || schoolsUnderSelectedDiretoria[0];

  const resolvedDiretoriaName = (selectedDiretoria || uniqueDiretorias[0]?.diretoriaEnsino || '').trim();
  const resolvedMunicipio =
    selectedSchoolInList?.municipio ||
    uniqueDiretorias.find((d) => d.diretoriaEnsino === resolvedDiretoriaName)?.municipio ||
    'São Paulo';
  const resolvedSchoolName = (selectedSchoolInList?.name || '').trim();

  const existingSchoolMatch =
    resolvedDiretoriaName && resolvedSchoolName
      ? findSchoolInDirectory(resolvedDiretoriaName, resolvedSchoolName)
      : undefined;

  const availableTurmasForSelectedSchool = getRegDynamicTurmas(resolvedSchoolName || undefined);

  const getActiveList = (): Teacher[] => {
    const saved = localStorage.getItem('edugestor_active_users');
    const tombstones = getDeletedAccountTombstones();
    const rawList: Teacher[] = (saved ? JSON.parse(saved) : mockAllTeachers).filter(
      (t: Teacher) => !isTeacherTombstoned(t, tombstones)
    );
    const cleanList = deduplicateTeachers(rawList);
    if (saved && cleanList.length !== rawList.length) {
      localStorage.setItem('edugestor_active_users', JSON.stringify(cleanList));
    }
    return cleanList;
  };

  const getPendingList = (): Teacher[] => {
    const saved = localStorage.getItem('edugestor_pending_users');
    return saved ? JSON.parse(saved) : [];
  };

  const getRevokedList = (): Teacher[] => {
    const saved = localStorage.getItem('edugestor_revoked_users');
    return saved ? JSON.parse(saved) : [];
  };

  const getInvitationsList = (): Invitation[] => {
    const saved = localStorage.getItem('edugestor_invitations');
    return saved ? JSON.parse(saved) : [];
  };

  const pushAccessRequestNotification = (requester: Teacher) => {
    try {
      const saved = localStorage.getItem('edugestor_notifications');
      const existing: SystemNotification[] = saved ? JSON.parse(saved) : [];
      const notif: SystemNotification = {
        id: `notif_req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: `Nova solicitação de vínculo (${requester.school.name})`,
        message: `${requester.name} (${requester.email}) solicitou acesso como ${requester.role} na ${requester.school.name}. Acesse Controle de Acesso para homologar e atribuir turmas.`,
        timestamp: new Date().toISOString(),
        read: false,
        type: 'access_request',
        targetRole: 'diretor',
      };
      localStorage.setItem('edugestor_notifications', JSON.stringify([notif, ...existing].slice(0, 100)));
    } catch {
      // ignore storage error
    }
  };

  const logAuditOutside = (user: Teacher, action: string, details: string) => {
    recordAuditLog({
      action,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      details,
      schoolName: user.school.name,
    });
  };

  const handleLoginSuccessWithSession = (user: Teacher) => {
    if (keepConnected) {
      localStorage.setItem('edugestor_teacher', JSON.stringify(user));
      sessionStorage.removeItem('edugestor_teacher');
    } else {
      sessionStorage.setItem('edugestor_teacher', JSON.stringify(user));
      localStorage.removeItem('edugestor_teacher');
    }
    onLoginSuccess(user);
  };

  const handleDiretoriaSelectChange = (value: string) => {
    setSelectedDiretoria(value);
    const schools = getSchoolsForDiretoria(value);
    setSelectedSchoolName(schools[0]?.name || '');
  };

  const handleSchoolSelectChange = (value: string) => {
    setSelectedSchoolName(value);
  };

  const handleGoogleLogin = async () => {
    setLoginError(null);
    setSocialLoading(true);
    try {
      const reachable = await probeRealConnectivity(true);
      if (!reachable || !isNetworkOnline()) {
        setLoginError(
          'Aparelho sem internet no momento. Conecte-se a uma rede para autenticar com sua conta Google pela primeira vez neste aparelho.'
        );
        return;
      }

      const result = await signInWithGoogle(keepConnected);
      const firebaseUser = result.user;
      const email = firebaseUser.email?.toLowerCase().trim();
      const displayName = firebaseUser.displayName || 'Docente Google';

      if (!email) {
        setLoginError('Não foi possível obter o e-mail da conta Google selecionada.');
        return;
      }

      // Hydrate directory from Firestore right after Google authentication
      const remoteSchools = await fetchSchoolsFromFirestore().catch(() => []);
      if (remoteSchools.length > 0) {
        syncSchoolDirectoryFromRemote(remoteSchools);
      }

      // 1. Bootstrap Super Administrator (preserve previously saved cloud/local profile edits)
      if (email === BOOTSTRAP_ADMIN_EMAIL) {
        const cloudBootstrap = await fetchExistingCloudTeacherProfile(firebaseUser).catch(() => ({
          status: 'not_found' as const,
          teacher: undefined as Teacher | undefined,
        }));
        const activeBefore = getActiveList();
        const localBootstrap = activeBefore.find(
          (u) => u.id === 'dev_willian' || u.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL
        );
        const existingSaved = cloudBootstrap.teacher || localBootstrap;
        const normSavedSchool = existingSaved?.school ? normalizeLegacySchoolFields(existingSaved.school) : null;
        const matchedSavedCatalog = normSavedSchool?.name
          ? findCanonicalSchoolByIdOrName({
              schoolId: existingSaved?.schoolId,
              schoolName: normSavedSchool.name,
              diretoriaEnsino: normSavedSchool.diretoriaEnsino,
            })
          : undefined;
        const resolvedDevSchool: School = matchedSavedCatalog
          ? {
              name: matchedSavedCatalog.name,
              diretoriaEnsino: matchedSavedCatalog.diretoriaEnsino,
              municipio: matchedSavedCatalog.municipio,
            }
          : normSavedSchool?.name && normSavedSchool.diretoriaEnsino
            ? {
                name: normSavedSchool.name,
                diretoriaEnsino: normSavedSchool.diretoriaEnsino,
                municipio: normSavedSchool.municipio || 'São Paulo',
              }
            : {
                name: 'E.E. Professor Alcides dos Santos',
                diretoriaEnsino: 'Centro-Sul',
                municipio: 'São Paulo',
              };

        const devTeacher: Teacher = {
          id: 'dev_willian',
          authUid: firebaseUser.uid,
          name: existingSaved?.name || displayName || 'Willian Arrepio',
          role: 'super-admin',
          school: resolvedDevSchool,
          schoolId: matchedSavedCatalog?.id || toSchoolSlug(resolvedDevSchool.diretoriaEnsino, resolvedDevSchool.name),
          disciplines:
            existingSaved?.disciplines && existingSaved.disciplines.length > 0
              ? existingSaved.disciplines
              : ['Tecnologia', 'Gestão Escolar'],
          schedules: existingSaved?.schedules,
          turmas:
            existingSaved?.turmas && existingSaved.turmas.length > 0
              ? existingSaved.turmas
              : getRegDynamicTurmas(),
          email: BOOTSTRAP_ADMIN_EMAIL,
          status: 'approved',
        };

        const active = activeBefore.filter(
          (u) => u.id !== 'dev_willian' && u.email?.toLowerCase().trim() !== BOOTSTRAP_ADMIN_EMAIL
        );
        const nextActive = deduplicateTeachers([...active, devTeacher]);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, devTeacher);
        await consolidateBootstrapAdminDocsInFirestore(firebaseUser, devTeacher).catch(() => {});
        logAuditOutside(devTeacher, 'login', 'Login efetuado via Google Workspace como Super Administrador.');
        handleLoginSuccessWithSession(devTeacher);
        return;
      }

      // 2. Query Firestore /users & /teachers so existing teachers NEVER lose access across devices/updates
      const cloudProfile = await fetchExistingCloudTeacherProfile(firebaseUser).catch(() => ({
        status: 'not_found' as const,
        teacher: undefined as Teacher | undefined,
      }));

      // 3. Check revoked / rejected access (local OR cloud)
      const revokedList = getRevokedList();
      if (
        cloudProfile.status === 'revoked' ||
        cloudProfile.status === 'rejected' ||
        revokedList.some((r) => r.email?.toLowerCase().trim() === email)
      ) {
        setLoginError(
          'Seu acesso institucional foi revogado pela Direção da escola. Entre em contato com a gestão caso precise reativar.'
        );
        return;
      }

      // 4. Approved active roster (Cloud authoritative profile first, merged with local roster)
      const activeList = getActiveList();
      const foundLocalActive = activeList.find((u) => u.email?.toLowerCase().trim() === email);

      if (cloudProfile.status === 'approved' && cloudProfile.teacher) {
        const cloudT = cloudProfile.teacher;
        clearDeletedAccountTombstone({ id: cloudT.id, email });
        const mergedApproved: Teacher = {
          ...(foundLocalActive || {}),
          ...cloudT,
          authUid: firebaseUser.uid,
          email,
          status: 'approved',
          disciplines:
            cloudT.disciplines && cloudT.disciplines.length > 0
              ? cloudT.disciplines
              : foundLocalActive?.disciplines || ['Educação Básica'],
          turmas: Array.isArray(cloudT.turmas)
            ? cloudT.turmas
            : foundLocalActive?.turmas || [],
        };
        const nextActive = deduplicateTeachers([
          mergedApproved,
          ...activeList.filter((u) => u.email?.toLowerCase().trim() !== email && u.id !== mergedApproved.id),
        ]);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, mergedApproved);
        saveTeacherToFirestore(mergedApproved, nextActive).catch(() => {});
        logAuditOutside(mergedApproved, 'login', `Login via Google efetuado com sucesso por ${mergedApproved.name}.`);
        handleLoginSuccessWithSession(mergedApproved);
        return;
      }

      if (foundLocalActive) {
        const syncedActive: Teacher = { ...foundLocalActive, authUid: firebaseUser.uid, status: 'approved' };
        const nextActive = activeList.map((u) => (u.id === syncedActive.id ? syncedActive : u));
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, syncedActive);
        saveTeacherToFirestore(syncedActive, nextActive).catch(() => {});
        logAuditOutside(syncedActive, 'login', `Login via Google efetuado com sucesso por ${syncedActive.name}.`);
        handleLoginSuccessWithSession(syncedActive);
        return;
      }

      // 5. Institutional invitation auto-approval (uses invited school if set)
      const invitations = getInvitationsList();
      const matchedInviteIndex = invitations.findIndex((i) => i.email.toLowerCase().trim() === email);
      if (matchedInviteIndex !== -1) {
        const invite = invitations[matchedInviteIndex];
        const rawInviteSchool: School = invite.school || {
          name: 'E.E. Professor Alcides dos Santos',
          diretoriaEnsino: 'Centro-Sul',
          municipio: 'São Paulo',
        };
        const normInvSchool = normalizeLegacySchoolFields(rawInviteSchool);
        const matchedInvCatalog = findCanonicalSchoolByIdOrName({
          schoolName: normInvSchool.name,
          diretoriaEnsino: normInvSchool.diretoriaEnsino,
        });
        const inviteSchool: School = {
          name: matchedInvCatalog?.name || normInvSchool.name,
          diretoriaEnsino: matchedInvCatalog?.diretoriaEnsino || normInvSchool.diretoriaEnsino,
          municipio: matchedInvCatalog?.municipio || normInvSchool.municipio || 'São Paulo',
        };
        const newTeacher: Teacher = {
          id: 'prof_' + Date.now(),
          authUid: firebaseUser.uid,
          name: displayName,
          role: invite.role,
          school: inviteSchool,
          schoolId: matchedInvCatalog?.id || toSchoolSlug(inviteSchool.diretoriaEnsino, inviteSchool.name),
          disciplines: invite.disciplines,
          turmas: invite.turmas,
          email,
          status: 'approved',
        };

        const updatedInvites = invitations.filter((_, idx) => idx !== matchedInviteIndex);
        const nextActive = [...activeList, newTeacher];
        localStorage.setItem('edugestor_invitations', JSON.stringify(updatedInvites));
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, newTeacher);
        saveTeacherToFirestore(newTeacher, nextActive).catch(() => {
          enqueueOfflineOperation('save_teacher', newTeacher, `Novo docente convidado: ${newTeacher.name}`);
        });
        logAuditOutside(newTeacher, 'login', 'Acesso auto-aprovado via Convite Institucional pré-existente (Google).');
        handleLoginSuccessWithSession(newTeacher);
        return;
      }

      // 6. Previously pending profile -> auto-activate professors instead of trapping them
      const pendingList = getPendingList();
      const foundPending = pendingList.find((u) => u.email?.toLowerCase().trim() === email);
      if (cloudProfile.status === 'pending' || foundPending) {
        const pendingRecord = cloudProfile.teacher || foundPending!;
        if (pendingRecord.role === 'professor') {
          const remainingPending = pendingList.filter((u) => u.email?.toLowerCase().trim() !== email);
          localStorage.setItem('edugestor_pending_users', JSON.stringify(remainingPending));

          if (pendingRecord.school?.name && Array.isArray(pendingRecord.turmas) && pendingRecord.turmas.length > 0) {
            const promotedTeacher: Teacher = {
              ...pendingRecord,
              authUid: firebaseUser.uid,
              email,
              status: 'approved',
            };
            const nextActive = deduplicateTeachers([promotedTeacher, ...activeList]);
            localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
            await syncAuthUserAccount(firebaseUser, promotedTeacher);
            await saveTeacherToFirestore(promotedTeacher, nextActive).catch(() => {});
            logAuditOutside(
              promotedTeacher,
              'login',
              `Acesso docente ativado automaticamente em ${promotedTeacher.school.name}.`
            );
            handleLoginSuccessWithSession(promotedTeacher);
            return;
          }

          setPendingGoogleUser({ firebaseUser, email, displayName });
          setRegName(pendingRecord.name || displayName);
          setRegEmail(email);
          setRegRole('professor');
          setRegDisciplines((pendingRecord.disciplines || []).join(', '));
          if (pendingRecord.school?.diretoriaEnsino) setSelectedDiretoria(pendingRecord.school.diretoriaEnsino);
          if (pendingRecord.school?.name) setSelectedSchoolName(pendingRecord.school.name);
          setMode('school-onboarding');
          return;
        }

        const syncedPending: Teacher = {
          ...pendingRecord,
          authUid: firebaseUser.uid,
          status: 'pending',
        };
        if (!foundPending) {
          const nextPending = deduplicateTeachers([syncedPending, ...pendingList]);
          localStorage.setItem('edugestor_pending_users', JSON.stringify(nextPending));
        }
        await syncAuthUserAccount(firebaseUser, syncedPending);
        setPendingUserEmail(email);
        setMode('pending');
        return;
      }

      // 7. Unknown user -> Direct to 2-step Cascading Diretoria de Ensino -> Escola onboarding
      setPendingGoogleUser({ firebaseUser, email, displayName });
      setRegName(displayName);
      setRegEmail(email);
      setRegRole('professor');
      setRegDisciplines('');
      const dirs = getUniqueDiretorias();
      const firstDir = dirs[0]?.diretoriaEnsino || 'Centro-Sul';
      const firstSchools = getSchoolsForDiretoria(firstDir);
      setSelectedDiretoria(firstDir);
      setSelectedSchoolName(firstSchools[0]?.name || '');
      setMode('school-onboarding');
    } catch (err: any) {
      console.warn('Erro no login Google:', err);
      setLoginError(formatFirebaseAuthError(err).message);
    } finally {
      setSocialLoading(false);
    }
  };

  const handleOnboardingOrRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailLower = (pendingGoogleUser?.email || regEmail).trim().toLowerCase();
    const cleanName = (regName || pendingGoogleUser?.displayName || '').trim();
    if (!cleanName || !emailLower) return;

    if (!resolvedDiretoriaName || !resolvedSchoolName || !existingSchoolMatch) {
      void appAlert(
        'Selecione uma Diretoria de Ensino e uma Escola pré-cadastradas no catálogo. Caso sua unidade ainda não conste na lista, solicite o cadastro ao SuperAdmin ou à gestão escolar.',
        {
          title: 'Escola Obrigatória do Catálogo',
          tone: 'warning',
        }
      );
      return;
    }

    setSubmitting(true);
    try {
      const schoolObj: School = {
        name: existingSchoolMatch.name,
        diretoriaEnsino: existingSchoolMatch.diretoriaEnsino,
        municipio: existingSchoolMatch.municipio,
      };
      const schoolId = existingSchoolMatch.id;
      const parsedDisciplines = regDisciplines
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);

      // Existing School: Check Bootstrap / Invite first
      if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
        const adminUser: Teacher = {
          id: 'dev_willian',
          authUid: pendingGoogleUser?.firebaseUser.uid,
          name: cleanName,
          role: 'super-admin',
          school: schoolObj,
          schoolId,
          disciplines: parsedDisciplines,
          turmas: availableTurmasForSelectedSchool,
          email: emailLower,
          status: 'approved',
        };
        const active = getActiveList().filter((u) => u.email?.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL);
        localStorage.setItem('edugestor_active_users', JSON.stringify([...active, adminUser]));
        logAuditOutside(adminUser, 'login', 'Acesso Universal registrado e auto-aprovado.');
        if (pendingGoogleUser) {
          await syncAuthUserAccount(pendingGoogleUser.firebaseUser, adminUser);
          handleLoginSuccessWithSession(adminUser);
        } else {
          setMode('login');
        }
        return;
      }

      const invitations = getInvitationsList();
      const matchedInviteIndex = invitations.findIndex((i) => i.email.toLowerCase().trim() === emailLower);
      if (matchedInviteIndex !== -1) {
        const invite = invitations[matchedInviteIndex];
        const rawInvSchool = invite.school || schoolObj;
        const normInvSchool = normalizeLegacySchoolFields(rawInvSchool);
        const matchedInvCatalog = findCanonicalSchoolByIdOrName({
          schoolName: normInvSchool.name,
          diretoriaEnsino: normInvSchool.diretoriaEnsino,
        });
        const resolvedInvSchool: School = {
          name: matchedInvCatalog?.name || normInvSchool.name,
          diretoriaEnsino: matchedInvCatalog?.diretoriaEnsino || normInvSchool.diretoriaEnsino,
          municipio: matchedInvCatalog?.municipio || normInvSchool.municipio || schoolObj.municipio,
        };
        const invitedUser: Teacher = {
          id: 'prof_' + Date.now(),
          authUid: pendingGoogleUser?.firebaseUser.uid,
          name: cleanName,
          role: invite.role,
          school: resolvedInvSchool,
          schoolId: matchedInvCatalog?.id || toSchoolSlug(resolvedInvSchool.diretoriaEnsino, resolvedInvSchool.name),
          disciplines: invite.disciplines,
          turmas: invite.turmas,
          email: emailLower,
          cpf: regCpf.trim() || undefined,
          matricula: regMatricula.trim() || undefined,
          status: 'approved',
        };
        const updatedInvites = invitations.filter((_, idx) => idx !== matchedInviteIndex);
        localStorage.setItem('edugestor_invitations', JSON.stringify(updatedInvites));
        const nextActive = [...getActiveList(), invitedUser];
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        if (pendingGoogleUser) {
          await syncAuthUserAccount(pendingGoogleUser.firebaseUser, invitedUser);
          saveTeacherToFirestore(invitedUser, nextActive).catch(() => {});
          setPendingGoogleUser(null);
          handleLoginSuccessWithSession(invitedUser);
        } else {
          enqueueOfflineOperation('save_teacher', invitedUser, `Cadastro convidado: ${invitedUser.name}`);
          void appAlert(
            `Convite Oficial Identificado! Toque em "Entrar com Google" usando ${emailLower} para acessar.`,
            { title: 'Convite Homologado', tone: 'success' }
          );
          setMode('login');
        }
        return;
      }

      // Professor self-onboarding -> Immediate auto-activation with selected school & turmas
      if (regRole === 'professor') {
        if (regTurmas.length === 0) {
          void appAlert('Selecione ao menos uma turma para liberar seus lançamentos e prontuários.', {
            title: 'Selecione suas Turmas',
            tone: 'warning',
          });
          return;
        }

        const pendingList = getPendingList();
        const remainingPending = pendingList.filter((p) => p.email?.toLowerCase().trim() !== emailLower);
        if (remainingPending.length !== pendingList.length) {
          localStorage.setItem('edugestor_pending_users', JSON.stringify(remainingPending));
          window.dispatchEvent(new CustomEvent('edugestor_pending_users_updated', { detail: remainingPending }));
        }

        const existingActive = getActiveList().find((u) => u.email?.toLowerCase().trim() === emailLower);
        const activatedUser: Teacher = {
          id: existingActive?.id || 'prof_' + Date.now(),
          authUid: pendingGoogleUser?.firebaseUser.uid,
          name: cleanName,
          role: 'professor',
          school: schoolObj,
          schoolId,
          disciplines: parsedDisciplines.length > 0 ? parsedDisciplines : ['Educação Básica'],
          turmas: regTurmas,
          email: emailLower,
          cpf: regCpf.trim() || undefined,
          matricula: regMatricula.trim() || undefined,
          status: 'approved',
        };

        clearDeletedAccountTombstone({ email: emailLower, id: activatedUser.id });
        const nextActive = deduplicateTeachers([
          activatedUser,
          ...getActiveList().filter((u) => u.email?.toLowerCase().trim() !== emailLower && u.id !== activatedUser.id),
        ]);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: nextActive }));

        if (pendingGoogleUser) {
          await syncAuthUserAccount(pendingGoogleUser.firebaseUser, activatedUser);
          await saveTeacherToFirestore(activatedUser, nextActive).catch(() => {
            enqueueOfflineOperation('save_teacher', activatedUser, `Ativação docente: ${activatedUser.name}`);
          });
          logAuditOutside(
            activatedUser,
            'login',
            `Primeiro acesso auto-ativado em ${schoolObj.name} (${schoolObj.diretoriaEnsino}) por ${cleanName} (${emailLower}) com turmas: ${regTurmas.join(', ')}.`
          );
          setPendingGoogleUser(null);
          handleLoginSuccessWithSession(activatedUser);
        } else {
          enqueueOfflineOperation('save_teacher', activatedUser, `Cadastro docente: ${activatedUser.name}`);
          void appAlert(
            `Cadastro liberado para ${schoolObj.name}! Toque em "Entrar com Google" usando ${emailLower} para acessar imediatamente.`,
            { title: 'Acesso Liberado', tone: 'success' }
          );
          setMode('login');
        }
        return;
      }

      // Management roles without invite -> Trio Gestor / SuperAdmin homologation
      const pendingList = getPendingList();
      if (pendingList.some((p) => p.email?.toLowerCase().trim() === emailLower)) {
        setPendingUserEmail(emailLower);
        setMode('pending');
        return;
      }

      const requestedUser: Teacher = {
        id: 'prof_' + Date.now(),
        authUid: pendingGoogleUser?.firebaseUser.uid,
        name: cleanName,
        role: regRole,
        school: schoolObj,
        schoolId,
        disciplines: parsedDisciplines,
        turmas: regTurmas,
        email: emailLower,
        cpf: regCpf.trim() || undefined,
        matricula: regMatricula.trim() || undefined,
        status: 'pending',
      };

      clearDeletedAccountTombstone({ email: emailLower, id: requestedUser.id });
      const updatedPending = [...pendingList, requestedUser];
      localStorage.setItem('edugestor_pending_users', JSON.stringify(updatedPending));
      window.dispatchEvent(new CustomEvent('edugestor_pending_users_updated', { detail: updatedPending }));
      pushAccessRequestNotification(requestedUser);

      if (pendingGoogleUser) {
        await syncAuthUserAccount(pendingGoogleUser.firebaseUser, requestedUser);
        submitPendingTeacherRequestToFirestore(requestedUser).catch(() => {
          enqueueOfflineOperation('save_teacher', requestedUser, `Solicitação pendente: ${requestedUser.name}`);
        });
      } else {
        enqueueOfflineOperation('save_teacher', requestedUser, `Solicitação pendente: ${requestedUser.name}`);
      }

      logAuditOutside(
        requestedUser,
        'registration_request',
        `Solicitação de vínculo enviada para ${schoolObj.name} (${schoolObj.diretoriaEnsino}) por ${cleanName} (${emailLower}).`
      );

      setPendingGoogleUser(null);
      setPendingUserEmail(emailLower);
      setMode('pending');
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (mode !== 'pending') return;
    const emailLower = pendingUserEmail.toLowerCase().trim();
    const currentUser = auth.currentUser;
    if (!emailLower || !currentUser || !currentUser.emailVerified) return;
    if (currentUser.email?.toLowerCase().trim() !== emailLower) return;

    let cancelled = false;
    let promoted = false;
    const unsub = subscribeToOwnRbacStatus(currentUser.uid, emailLower, async () => {
      if (cancelled || promoted) return;
      const cloudCheck = await fetchExistingCloudTeacherProfile(currentUser).catch(() => null);
      if (cancelled || promoted) return;
      if (cloudCheck?.status === 'approved' && cloudCheck.teacher) {
        promoted = true;
        const activeList = getActiveList();
        const nextActive = deduplicateTeachers([cloudCheck.teacher, ...activeList]);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(currentUser, cloudCheck.teacher);
        if (cancelled) return;
        logAuditOutside(cloudCheck.teacher, 'login', 'Cadastro confirmado automaticamente após homologação administrativa.');
        handleLoginSuccessWithSession(cloudCheck.teacher);
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [mode, pendingUserEmail]);

  const checkPendingStatus = async () => {
    const emailLower = pendingUserEmail.toLowerCase().trim();
    const activeList = getActiveList();
    let approved = activeList.find((u) => u.email?.toLowerCase().trim() === emailLower);
    const currentUser = auth.currentUser;

    if (currentUser?.emailVerified && currentUser.email?.toLowerCase().trim() === emailLower) {
      const cloudCheck = await fetchExistingCloudTeacherProfile(currentUser).catch(() => null);
      if (cloudCheck?.status === 'approved' && cloudCheck.teacher) {
        approved = cloudCheck.teacher;
        const nextActive = deduplicateTeachers([approved, ...activeList]);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
      }
    }

    if (approved) {
      if (currentUser?.emailVerified && currentUser.email?.toLowerCase().trim() === emailLower) {
        await syncAuthUserAccount(currentUser, approved);
        logAuditOutside(approved, 'login', `Cadastro confirmado após homologação administrativa.`);
        handleLoginSuccessWithSession(approved);
        return;
      }
      logAuditOutside(approved, 'login', `Cadastro confirmado após homologação administrativa.`);
      setMode('login');
      void appAlert(
        `Seu cadastro foi homologado pela gestão de ${approved.school.name}! Toque em "Entrar com Google" com ${pendingUserEmail} para acessar.`,
        { title: 'Cadastro Homologado', tone: 'success' }
      );
    } else {
      void appAlert('Seu cadastro ainda está pendente de autorização da Coordenação, Vice-Direção ou Direção da escola.', {
        title: 'Aguardando Aprovação',
        tone: 'info',
      });
    }
  };

  const handleToggleTurma = (t: string) => {
    if (regTurmas.includes(t)) {
      setRegTurmas(regTurmas.filter((item) => item !== t));
    } else {
      setRegTurmas([...regTurmas, t]);
    }
  };

  const isOnboardingOrRegister = mode === 'register' || mode === 'school-onboarding';

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4 font-sans text-slate-900 dark:text-slate-100 selection:bg-blue-500 selection:text-white"
      id="auth-container"
    >
      {/* Branding Header */}
      <div className="text-center mb-6 max-w-sm space-y-2 animate-fade-in">
        <div className="w-12 h-12 bg-blue-600 text-white rounded-2xl flex items-center justify-center shadow-md mx-auto">
          <SchoolIcon className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight">EduGestor IA</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Prontuário Permanente & Apoio Pedagógico da Rede Estadual de Ensino
        </p>
      </div>

      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden p-6 relative">
        {/* LOGIN MODE — GOOGLE ONLY */}
        {mode === 'login' && (
          <div className="space-y-5 animate-fade-in">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 tracking-wider">
                Acesso Institucional
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Entre em 1 clique com sua conta Google ou e-mail institucional (<span className="font-semibold">@prof.educacao.sp.gov.br</span>), sem precisar digitar nem lembrar senhas.
              </p>
            </div>

            {!isOnline && (
              <div
                role="status"
                className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5"
              >
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span className="leading-relaxed">
                  Aparelho sem internet. O primeiro login em um dispositivo novo precisa de sinal para autenticar com o Google; depois disso, o uso em sala funciona mesmo offline.
                </span>
              </div>
            )}

            {loginError && (
              <div
                role="alert"
                className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 p-3 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start space-x-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{loginError}</span>
              </div>
            )}

            {/* Single Primary Google Sign-In CTA */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={socialLoading}
                className="w-full min-h-[48px] flex items-center justify-center gap-3 py-3 px-4 bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white rounded-xl text-sm font-bold transition-all shadow-sm hover:shadow cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-hidden disabled:opacity-60 disabled:cursor-not-allowed"
                aria-label="Entrar com Google"
              >
                {socialLoading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin text-white" />
                    <span>Conectando ao Google...</span>
                  </>
                ) : (
                  <>
                    <span className="w-6 h-6 rounded-lg bg-white flex items-center justify-center shrink-0 shadow-xs">
                      <GoogleIcon />
                    </span>
                    <span>Entrar com Google</span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-relaxed">
                Autentica o acesso ao aplicativo e libera a sincronização automática em nuvem e proteção offline em uma única etapa.
              </p>
            </div>

            {/* Session persistence & shared device preference */}
            <div className="space-y-1.5 py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800">
              <label
                htmlFor="keepConnected"
                className="min-h-[36px] flex items-center space-x-2.5 text-slate-700 dark:text-slate-200 font-semibold select-none cursor-pointer text-xs"
              >
                <input
                  type="checkbox"
                  id="keepConnected"
                  checked={keepConnected}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setKeepConnected(next);
                    if (!next) {
                      setSharedDevice(true);
                      setSharedDeviceMode(true);
                    }
                  }}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
                />
                <span>Sempre conectado até clicar em Sair (recomendado para usar offline)</span>
              </label>

              <label
                htmlFor="sharedDeviceMode"
                className="min-h-[36px] flex items-center space-x-2.5 text-slate-500 dark:text-slate-400 font-medium select-none cursor-pointer text-[11px]"
              >
                <input
                  type="checkbox"
                  id="sharedDeviceMode"
                  checked={sharedDevice}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSharedDevice(next);
                    setSharedDeviceMode(next);
                  }}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500 h-4 w-4 cursor-pointer"
                />
                <span>Computador compartilhado (limpar cache offline ao Sair)</span>
              </label>
            </div>

            <div className="text-center pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setPendingGoogleUser(null);
                  setMode('register');
                }}
                className="min-h-[44px] px-3 text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold cursor-pointer"
              >
                Novo na escola? Solicitar Primeiro Acesso (Vínculo Escolar)
              </button>
            </div>

            {/* Institutional Custody Reassurance */}
            <div className="p-3 bg-slate-50 dark:bg-slate-950/60 rounded-xl border border-slate-200/60 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 flex items-start space-x-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-slate-700 dark:text-slate-300">Custódia Perpétua da Matriz Escolar:</span>
                <p className="mt-0.5 leading-relaxed text-[10.5px]">
                  Todos os arquivos, prontuários e ocorrências lançados pertencem à Escola Matriz. A autoria nominal é preservada integralmente para fins pedagógicos e de auditoria oficial (LGPD).
                </p>
              </div>
            </div>
          </div>
        )}

        {/* CASCADING DIRETORIA DE ENSINO -> ESCOLA ONBOARDING / FIRST ACCESS */}
        {isOnboardingOrRegister && (
          <div className="space-y-4 animate-fade-in max-h-[80vh] overflow-y-auto pr-1">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 tracking-wider">
                {mode === 'school-onboarding'
                  ? 'Vínculo Escolar · Diretoria e Escola'
                  : 'Solicitação de Primeiro Acesso'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'school-onboarding'
                  ? 'Selecione primeiro a Diretoria de Ensino e depois a Escola para continuar.'
                  : 'Informe seus dados, a Diretoria de Ensino e a Escola de atuação (sem necessidade de senha).'}
              </p>
            </div>

            {pendingGoogleUser && (
              <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400 block">
                    Conta Google verificada
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 truncate block">
                    {pendingGoogleUser.email}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingGoogleUser(null);
                    setMode('login');
                  }}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                >
                  Trocar conta
                </button>
              </div>
            )}

            <form onSubmit={handleOnboardingOrRegisterSubmit} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-300">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Seu nome oficial"
                  className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500"
                />
              </div>

              {!pendingGoogleUser && (
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-300">E-mail Google / Institucional</label>
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="seu.nome@prof.educacao.sp.gov.br"
                    className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500"
                  />
                </div>
              )}

              {/* Step 1: Diretoria de Ensino (strictly cataloged) */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>1º Passo · Diretoria de Ensino</span>
                  </label>
                </div>

                <select
                  value={resolvedDiretoriaName}
                  onChange={(e) => handleDiretoriaSelectChange(e.target.value)}
                  className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500 text-xs font-semibold cursor-pointer"
                >
                  {uniqueDiretorias.map((d) => (
                    <option key={d.diretoriaEnsino} value={d.diretoriaEnsino}>
                      DE {d.diretoriaEnsino} ({d.municipio})
                    </option>
                  ))}
                </select>

                {/* Step 2: Escola under selected Diretoria */}
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>2º Passo · Escola</span>
                    </label>
                  </div>

                  {schoolsUnderSelectedDiretoria.length > 0 ? (
                    <select
                      value={resolvedSchoolName}
                      onChange={(e) => handleSchoolSelectChange(e.target.value)}
                      className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500 text-xs font-semibold cursor-pointer"
                    >
                      {schoolsUnderSelectedDiretoria.map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-lg p-2.5">
                      Nenhuma escola cadastrada nesta Diretoria ainda. Solicite o cadastro prévio à gestão escolar ou ao SuperAdmin.
                    </p>
                  )}

                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Para evitar duplicidades de cadastro, o catálogo oficial de Diretorias e Escolas é mantido exclusivamente pela Gestão Escolar e pelo SuperAdmin.
                  </p>
                </div>
              </div>

              {regRole === 'professor' ? (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    <strong>Ativação Imediata de Docente:</strong> Escolha sua Diretoria, Escola e Turmas abaixo para acessar os prontuários e lançar ocorrências imediatamente, sem fila de espera.
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    <strong>Homologação de Gestão:</strong> Perfis administrativos (Coordenação, Vice-Direção ou Direção) requerem confirmação da gestão da escola ou convite oficial.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-300">CPF (Opcional)</label>
                  <input
                    type="text"
                    value={regCpf}
                    onChange={(e) => setRegCpf(e.target.value)}
                    placeholder="000.000.000-00"
                    className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-300">Matrícula (Opcional)</label>
                  <input
                    type="text"
                    value={regMatricula}
                    onChange={(e) => setRegMatricula(e.target.value)}
                    placeholder="Ex: RGF 7712345"
                    className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-300">Função Solicitada</label>
                <select
                  value={regRole}
                  onChange={(e) => setRegRole(e.target.value as any)}
                  className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500 text-xs cursor-pointer"
                >
                  <option value="professor">Professor (Ativação imediata para as turmas selecionadas)</option>
                  <option value="coordenador">Coordenador Pedagógico (Requer aprovação)</option>
                  <option value="diretor">Diretor (Requer aprovação)</option>
                  <option value="vice-diretor">Vice-Diretor (Requer aprovação)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-300">Disciplinas que Leciona</label>
                <input
                  type="text"
                  required={regRole === 'professor'}
                  value={regDisciplines}
                  onChange={(e) => setRegDisciplines(e.target.value)}
                  placeholder="Língua Portuguesa, Geografia"
                  className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 focus:outline-hidden focus:border-blue-500"
                />
              </div>

              {regRole === 'professor' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-slate-600 dark:text-slate-300">
                      Turmas que Leciona ({regTurmas.length} selecionada{regTurmas.length === 1 ? '' : 's'})
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected =
                          availableTurmasForSelectedSchool.length > 0 &&
                          availableTurmasForSelectedSchool.every((t) => regTurmas.includes(t));
                        setRegTurmas(allSelected ? [] : [...availableTurmasForSelectedSchool]);
                      }}
                      className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {availableTurmasForSelectedSchool.length > 0 &&
                      availableTurmasForSelectedSchool.every((t) => regTurmas.includes(t))
                        ? 'Limpar seleção'
                        : 'Selecionar todas'}
                    </button>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 bg-slate-50 dark:bg-slate-950 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
                    {availableTurmasForSelectedSchool.map((t) => {
                      const isSelected = regTurmas.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => handleToggleTurma(t)}
                          className={`min-h-[36px] p-1 text-[10px] font-bold rounded-md border text-center transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
                          }`}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !existingSchoolMatch}
                className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs shadow-xs transition-colors flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>
                  {regRole === 'professor'
                    ? 'Concluir Cadastro e Acessar Agora'
                    : 'Solicitar Homologação de Vínculo'}
                </span>
              </button>
            </form>

            <div className="text-center pt-2 border-t border-slate-100 dark:border-slate-800/60">
              <button
                type="button"
                onClick={() => {
                  setPendingGoogleUser(null);
                  setMode('login');
                }}
                className="min-h-[44px] px-3 text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold cursor-pointer"
              >
                Já possui acesso? Voltar e entrar com Google
              </button>
            </div>
          </div>
        )}

        {/* PENDING APPROVAL VIEW */}
        {mode === 'pending' && (
          <div className="space-y-5 text-center py-4 animate-fade-in">
            <div className="w-14 h-14 bg-amber-50 dark:bg-amber-950/40 text-amber-500 border border-amber-200 dark:border-amber-900 rounded-full flex items-center justify-center mx-auto animate-pulse">
              <Clock className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-base font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">
                Aguardando Homologação
              </h2>
              <p className="text-xs text-amber-700 dark:text-amber-400 font-bold bg-amber-50 dark:bg-amber-950/40 p-3 rounded-xl border border-amber-200/50 dark:border-amber-900/30">
                "Aguardando aprovação da administração da escola."
              </p>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 text-left bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 leading-relaxed">
              <p>
                Conforme diretrizes de segurança e a LGPD, o seu acesso ao prontuário pedagógico está{' '}
                <strong>pendente de validação pela gestão da escola</strong> (Coordenação, Vice-Direção ou Direção).
              </p>
              <div className="text-[11px] space-y-1 text-slate-500 dark:text-slate-400 font-medium">
                <div>
                  <strong>E-mail Google solicitado:</strong> {pendingUserEmail}
                </div>
                <div>
                  <strong>Status:</strong> Aguardando autorização e liberação de turmas
                </div>
              </div>
              <p className="text-[10.5px] border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-500">
                Assim que a gestão aprovar seu cadastro, basta tocar em <strong>"Entrar com Google"</strong> com esse mesmo e-mail.
              </p>
            </div>

            <div className="flex space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setMode('login')}
                className="flex-1 min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2 rounded-xl text-xs cursor-pointer"
              >
                Voltar
              </button>

              <button
                type="button"
                onClick={checkPendingStatus}
                className="flex-1 min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 rounded-xl text-xs shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
              >
                <UserCheck className="w-4 h-4" />
                <span>Verificar Novamente</span>
              </button>
            </div>
          </div>
        )}

        <div className="pt-3 mt-4 border-t border-slate-100 dark:border-slate-800/70">
          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
}
