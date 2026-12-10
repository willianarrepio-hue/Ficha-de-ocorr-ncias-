import React, { useState } from 'react';
import { Teacher, School, Invitation } from '../types';
import { 
  School as SchoolIcon, 
  UserPlus, 
  Lock, 
  Check, 
  AlertTriangle, 
  ArrowRight, 
  UserCheck, 
  Users, 
  Key, 
  Clock, 
  HelpCircle,
  FileSpreadsheet,
  Mail,
  ShieldCheck,
  Loader2
} from 'lucide-react';
import {
  signInWithGoogle,
  signInWithMicrosoft,
  syncAuthUserAccount,
  saveTeacherToFirestore,
  recordAuditLog,
  isFirebaseReadyForSync
} from '../firebase';
import { deduplicateTeachers } from '../mockData';
import { enqueueOfflineOperation } from '../offlineSync';
import PWAInstallButton from './PWAInstallButton';
import { appAlert } from '../utils/appDialogs';
import { isSharedDeviceMode, setSharedDeviceMode } from '../utils/offlineDataVault';

const GoogleIcon = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
  </svg>
);

const MicrosoftIcon = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 21 21" aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
  </svg>
);

interface LoginRegisterViewProps {
  onLoginSuccess: (teacher: Teacher) => void;
  mockAllTeachers: Teacher[];
}

const getRegDynamicTurmas = (): string[] => {
  const saved = localStorage.getItem('edugestor_turmas');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const activeNames = parsed
        .filter((t: any) => t.status === 'active')
        .map((t: any) => t.name);
      if (activeNames.length > 0) return activeNames;
    } catch (e) {
      console.error(e);
    }
  }
  return ['6ºA', '6ºB', '7ºA', '8ºA', '9ºA'];
};

export default function LoginRegisterView({ onLoginSuccess, mockAllTeachers }: LoginRegisterViewProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'pending' | 'recovery' | 'recovery-reset'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [keepConnected, setKeepConnected] = useState(true);
  const [sharedDevice, setSharedDevice] = useState<boolean>(() => isSharedDeviceMode());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [socialLoading, setSocialLoading] = useState<'google' | 'microsoft' | null>(null);

  // Password Recovery States
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [recoveryStep, setRecoveryStep] = useState<1 | 2>(1);
  const [recoverySuccess, setRecoverySuccess] = useState<string | null>(null);

  // Registration Form State
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regCpf, setRegCpf] = useState('');
  const [regMatricula, setRegMatricula] = useState('');
  const [regRole, setRegRole] = useState<'professor' | 'coordenador' | 'diretor' | 'vice-diretor'>('professor');
  const [regDisciplines, setRegDisciplines] = useState('');
  const [regSchoolName, setRegSchoolName] = useState('E.E. Professor Alcides dos Santos');
  const [regTurmas, setRegTurmas] = useState<string[]>(() => {
    const dynamic = getRegDynamicTurmas();
    return dynamic.length > 0 ? [dynamic[0]] : [];
  });

  // Logged pending user details for display
  const [pendingUserEmail, setPendingUserEmail] = useState('');

  // Password persistence management
  const getUserPasswords = (): Record<string, string> => {
    const saved = localStorage.getItem('edugestor_user_passwords');
    if (saved) return JSON.parse(saved);
    
    const defaultPasswords: Record<string, string> = {
      'willian.arrepio@gmail.com': 'admin123',
      'sandra@escola.sp.gov.br': 'senha123',
      'leandro@escola.sp.gov.br': 'senha123',
      'ana@escola.sp.gov.br': 'senha123',
      'joao@escola.sp.gov.br': 'senha123',
      'carlos@escola.sp.gov.br': 'senha123',
      'marina@escola.sp.gov.br': 'senha123',
      'reginaldo@escola.sp.gov.br': 'senha123',
    };
    localStorage.setItem('edugestor_user_passwords', JSON.stringify(defaultPasswords));
    return defaultPasswords;
  };

  const saveUserPassword = (email: string, pass: string) => {
    const current = getUserPasswords();
    current[email.toLowerCase().trim()] = pass;
    localStorage.setItem('edugestor_user_passwords', JSON.stringify(current));
  };

  // Local storage lists helper with active deduplication
  const getActiveList = (): Teacher[] => {
    const saved = localStorage.getItem('edugestor_active_users');
    const rawList: Teacher[] = saved ? JSON.parse(saved) : mockAllTeachers;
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

  const getInvitationsList = (): Invitation[] => {
    const saved = localStorage.getItem('edugestor_invitations');
    return saved ? JSON.parse(saved) : [];
  };

  // Centralized audit logger (localStorage + Firestore/offline queue)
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
    } else {
      sessionStorage.setItem('edugestor_teacher', JSON.stringify(user));
    }
    onLoginSuccess(user);
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const trimmedEmail = emailInput.trim().toLowerCase();
    const passwords = getUserPasswords();

    if (!trimmedEmail) return;

    // Check password
    const expectedPassword = passwords[trimmedEmail] || 'senha123'; // fallback for newly imported teachers
    if (passwordInput !== expectedPassword) {
      setLoginError('Senha incorreta para o e-mail informado. Use "senha123" ou clique em "Esqueci minha senha" para recuperar.');
      return;
    }

    // Check developer universal bypass exception
    if (trimmedEmail === 'willian.arrepio@gmail.com') {
      const devTeacher: Teacher = {
        id: 'dev_willian',
        name: 'Willian Arrepio',
        role: 'super-admin', // Super Admin!
        school: {
          name: 'E.E. Professor Alcides dos Santos',
          diretoriaEnsino: 'Centro-Sul',
          municipio: 'São Paulo'
        },
        disciplines: ['Tecnologia', 'Gestão Escolar'],
        turmas: getRegDynamicTurmas(),
        email: 'willian.arrepio@gmail.com',
        status: 'approved'
      };

      // Ensure dev is cleanly added or updated in active without duplicates
      const active = getActiveList().filter(u => u.id !== 'dev_willian' && u.email?.toLowerCase() !== 'willian.arrepio@gmail.com');
      localStorage.setItem('edugestor_active_users', JSON.stringify([...active, devTeacher]));

      logAuditOutside(devTeacher, 'login', 'Login efetuado via perfil de Super Administrador.');
      handleLoginSuccessWithSession(devTeacher);
      return;
    }

    // Check approved list
    const activeList = getActiveList();
    const foundActive = activeList.find(u => u.email?.toLowerCase() === trimmedEmail);
    if (foundActive) {
      if (foundActive.email?.toLowerCase() === 'willian.arrepio@gmail.com') {
        foundActive.role = 'super-admin';
      }
      logAuditOutside(foundActive, 'login', `Login efetuado com sucesso por ${foundActive.name}.`);
      handleLoginSuccessWithSession(foundActive);
      return;
    }

    // Check pending list
    const pendingList = getPendingList();
    const foundPending = pendingList.find(u => u.email?.toLowerCase() === trimmedEmail);
    if (foundPending) {
      setPendingUserEmail(trimmedEmail);
      setMode('pending');
      return;
    }

    // Not found
    setLoginError('E-mail não cadastrado neste estabelecimento de ensino. Por favor, solicite seu Primeiro Acesso abaixo.');
  };

  const handleSocialLogin = async (providerType: 'google' | 'microsoft') => {
    setLoginError(null);
    setSocialLoading(providerType);
    try {
      const result = providerType === 'google' 
        ? await signInWithGoogle(keepConnected) 
        : await signInWithMicrosoft(keepConnected);
      
      const firebaseUser = result.user;
      const email = firebaseUser.email?.toLowerCase().trim();
      const displayName = firebaseUser.displayName || (providerType === 'google' ? 'Docente Google' : 'Docente Microsoft');

      if (!email) {
        setLoginError('Não foi possível obter o e-mail da conta selecionada.');
        return;
      }

      // Check bypass developer / super admin
      if (email === 'willian.arrepio@gmail.com') {
        const devTeacher: Teacher = {
          id: 'dev_willian',
          authUid: firebaseUser.uid,
          name: displayName || 'Willian Arrepio',
          role: 'super-admin',
          school: {
            name: 'E.E. Professor Alcides dos Santos',
            diretoriaEnsino: 'Centro-Sul',
            municipio: 'São Paulo'
          },
          disciplines: ['Tecnologia', 'Gestão Escolar'],
          turmas: getRegDynamicTurmas(),
          email: 'willian.arrepio@gmail.com',
          status: 'approved'
        };

        const active = getActiveList().filter(u => u.id !== 'dev_willian' && u.email?.toLowerCase() !== 'willian.arrepio@gmail.com');
        const nextActive = [...active, devTeacher];
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, devTeacher);
        saveTeacherToFirestore(devTeacher, nextActive).catch(() => {});
        logAuditOutside(devTeacher, 'login', `Login efetuado via ${providerType === 'google' ? 'Google Workspace' : 'Microsoft 365'} como Super Administrador.`);
        handleLoginSuccessWithSession(devTeacher);
        return;
      }

      // Check approved active list
      const activeList = getActiveList();
      const foundActive = activeList.find(u => u.email?.toLowerCase() === email);
      if (foundActive) {
        const syncedActive: Teacher = { ...foundActive, authUid: firebaseUser.uid };
        const nextActive = activeList.map(u => u.id === syncedActive.id ? syncedActive : u);
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, syncedActive);
        saveTeacherToFirestore(syncedActive, nextActive).catch(() => {});
        logAuditOutside(syncedActive, 'login', `Login via ${providerType === 'google' ? 'Google' : 'Microsoft'} efetuado com sucesso por ${syncedActive.name}.`);
        handleLoginSuccessWithSession(syncedActive);
        return;
      }

      // Check invitations list (auto-approve)
      const invitations = getInvitationsList();
      const matchedInviteIndex = invitations.findIndex(i => i.email.toLowerCase() === email);
      if (matchedInviteIndex !== -1) {
        const invite = invitations[matchedInviteIndex];
        const newTeacher: Teacher = {
          id: 'prof_' + Date.now(),
          authUid: firebaseUser.uid,
          name: displayName,
          role: invite.role,
          school: {
            name: 'E.E. Professor Alcides dos Santos',
            diretoriaEnsino: 'Centro-Sul',
            municipio: 'São Paulo'
          },
          disciplines: invite.disciplines,
          turmas: invite.turmas,
          email: email,
          status: 'approved'
        };

        const updatedInvites = invitations.filter((_, idx) => idx !== matchedInviteIndex);
        const nextActive = [...activeList, newTeacher];
        localStorage.setItem('edugestor_invitations', JSON.stringify(updatedInvites));
        localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
        await syncAuthUserAccount(firebaseUser, newTeacher);
        saveTeacherToFirestore(newTeacher, nextActive).catch(() => {
          enqueueOfflineOperation('save_teacher', newTeacher, `Novo docente convidado: ${newTeacher.name}`);
        });
        logAuditOutside(newTeacher, 'login', `Acesso auto-aprovado via Convite Institucional pré-existente (${providerType}).`);
        handleLoginSuccessWithSession(newTeacher);
        return;
      }

      // Check pending list
      const pendingList = getPendingList();
      const foundPending = pendingList.find(u => u.email?.toLowerCase() === email);
      if (foundPending) {
        const syncedPending: Teacher = { ...foundPending, authUid: firebaseUser.uid };
        await syncAuthUserAccount(firebaseUser, syncedPending);
        setPendingUserEmail(email);
        setMode('pending');
        return;
      }

      // New institutional educator: auto-provision profile in school matrix
      const dynamicTurmas = getRegDynamicTurmas();
      const autoTeacher: Teacher = {
        id: 'prof_' + Date.now(),
        authUid: firebaseUser.uid,
        name: displayName,
        role: 'professor',
        school: {
          name: 'E.E. Professor Alcides dos Santos',
          diretoriaEnsino: 'Centro-Sul',
          municipio: 'São Paulo'
        },
        disciplines: ['Educação Básica', 'Polivalente'],
        turmas: dynamicTurmas.length > 0 ? [dynamicTurmas[0]] : ['6ºA'],
        email: email,
        status: 'approved'
      };

      const nextActive = [...activeList, autoTeacher];
      localStorage.setItem('edugestor_active_users', JSON.stringify(nextActive));
      await syncAuthUserAccount(firebaseUser, autoTeacher);
      saveTeacherToFirestore(autoTeacher, nextActive).catch(() => {
        enqueueOfflineOperation('save_teacher', autoTeacher, `Auto-cadastro institucional: ${autoTeacher.name}`);
      });
      logAuditOutside(autoTeacher, 'login', `Novo docente homologado na instituição via ${providerType === 'google' ? 'Google Workspace' : 'Microsoft 365 Educação'}.`);
      handleLoginSuccessWithSession(autoTeacher);

    } catch (err: any) {
      console.warn(`Erro no login social (${providerType}):`, err);
      if (err?.code === 'auth/popup-closed-by-user') {
        setLoginError('A janela de autenticação foi fechada antes de concluir.');
      } else if (err?.code === 'auth/popup-blocked') {
        setLoginError('O navegador bloqueou a janela de autenticação. Por favor, permita pop-ups para este site.');
      } else {
        setLoginError(`Falha na autenticação via ${providerType === 'google' ? 'Google' : 'Microsoft'}: ${err?.message || 'Tente novamente ou use seu e-mail institucional.'}`);
      }
    } finally {
      setSocialLoading(null);
    }
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const emailLower = regEmail.trim().toLowerCase();

    if (!regName || !emailLower) return;

    if (regPassword !== regConfirmPassword) {
      void appAlert('As senhas digitadas não coincidem. Por favor, redigite.', { title: 'Validação de Senha', tone: 'warning' });
      return;
    }

    const schoolObj: School = {
      name: regSchoolName,
      diretoriaEnsino: 'Centro-Sul',
      municipio: 'São Paulo'
    };

    const requestedUser: Teacher = {
      id: 'prof_' + Date.now(),
      name: regName,
      role: regRole,
      school: schoolObj,
      disciplines: regDisciplines.split(',').map(d => d.trim()).filter(Boolean),
      turmas: regTurmas,
      email: emailLower,
      cpf: regCpf,
      matricula: regMatricula,
      status: 'pending'
    };

    // Save password
    saveUserPassword(emailLower, regPassword);

    // 1. Check bypass developer email
    if (emailLower === 'willian.arrepio@gmail.com') {
      requestedUser.role = 'super-admin'; // Super-admin
      requestedUser.status = 'approved';
      
      const active = getActiveList();
      localStorage.setItem('edugestor_active_users', JSON.stringify([...active, requestedUser]));
      logAuditOutside(requestedUser, 'login', 'Acesso Universal do Desenvolvedor registrado e auto-aprovado.');
      handleLoginSuccessWithSession(requestedUser);
      void appAlert('Acesso Universal de Super Administrador ativado com sucesso!', { title: 'Acesso Concedido', tone: 'success' });
      return;
    }

    // 2. Check if invited (auto-approve)
    const invitations = getInvitationsList();
    const matchedInviteIndex = invitations.findIndex(i => i.email.toLowerCase() === emailLower);

    if (matchedInviteIndex !== -1) {
      const invite = invitations[matchedInviteIndex];
      requestedUser.role = invite.role;
      requestedUser.disciplines = invite.disciplines;
      requestedUser.turmas = invite.turmas;
      requestedUser.status = 'approved';

      // Remove consumed invite
      const updatedInvites = invitations.filter((_, idx) => idx !== matchedInviteIndex);
      localStorage.setItem('edugestor_invitations', JSON.stringify(updatedInvites));

      // Save to active list
      const active = getActiveList();
      localStorage.setItem('edugestor_active_users', JSON.stringify([...active, requestedUser]));
      if (isFirebaseReadyForSync()) {
        saveTeacherToFirestore(requestedUser).catch(() => {
          enqueueOfflineOperation('save_teacher', requestedUser, `Cadastro convidado: ${requestedUser.name}`);
        });
      } else {
        enqueueOfflineOperation('save_teacher', requestedUser, `Cadastro convidado: ${requestedUser.name}`);
      }

      logAuditOutside(requestedUser, 'login', `Cadastro auto-aprovado via Convite Institucional pré-existente para ${emailLower}.`);
      handleLoginSuccessWithSession(requestedUser);
      void appAlert(`Convite Oficial Identificado!\nSeu e-mail foi homologado automaticamente pela diretoria como ${invite.role}. Acesso concedido.`, { title: 'Convite Homologado', tone: 'success' });
      return;
    }

    // 3. Regular registration - put in pending
    const pendingList = getPendingList();
    if (pendingList.some(p => p.email?.toLowerCase() === emailLower)) {
      void appAlert('Já existe uma solicitação pendente para este e-mail.', { title: 'Solicitação Pendente', tone: 'info' });
      setPendingUserEmail(emailLower);
      setMode('pending');
      return;
    }

    const updatedPending = [...pendingList, requestedUser];
    localStorage.setItem('edugestor_pending_users', JSON.stringify(updatedPending));
    enqueueOfflineOperation('save_teacher', requestedUser, `Solicitação pendente: ${requestedUser.name}`);

    // Audit log
    const systemMockUser: Teacher = {
      id: 'new_registration',
      name: regName,
      role: 'professor',
      school: schoolObj,
      disciplines: [],
      turmas: []
    };
    logAuditOutside(systemMockUser, 'registration_request', `Solicitação de vínculo escolar enviada por ${regName} (${emailLower}).`);

    setPendingUserEmail(emailLower);
    setMode('pending');
  };

  const checkPendingStatus = () => {
    const activeList = getActiveList();
    const approved = activeList.find(u => u.email?.toLowerCase() === pendingUserEmail);
    if (approved) {
      logAuditOutside(approved, 'login', `Login bem-sucedido após homologação administrativa.`);
      onLoginSuccess(approved);
      void appAlert(`Seu cadastro foi homologado pela administração da escola.\nBem-vindo(a) ao sistema!`, { title: 'Cadastro Homologado', tone: 'success' });
    } else {
      void appAlert('Seu cadastro ainda está pendente de aprovação pela Diretoria ou Coordenação Pedagógica da escola.', { title: 'Aguardando Aprovação', tone: 'info' });
    }
  };

  const handleRecoveryRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryEmail.trim()) return;

    // Simulate sending recovery code
    setRecoveryStep(2);
    setRecoveryCode('123456'); // Simulation code
    void appAlert(`Código de recuperação enviado para ${recoveryEmail}.\n\nCódigo para simulação: 123456`, { title: 'Recuperação de Senha', tone: 'info' });
  };

  const handleResetPasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (recoveryCode !== '123456') {
      void appAlert('Código de recuperação inválido ou expirado.', { title: 'Código Inválido', tone: 'warning' });
      return;
    }
    if (newPassword.length < 4) {
      void appAlert('Sua nova senha deve possuir pelo menos 4 caracteres.', { title: 'Senha Curta', tone: 'warning' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      void appAlert('As senhas informadas não coincidem.', { title: 'Validação de Senha', tone: 'warning' });
      return;
    }

    saveUserPassword(recoveryEmail, newPassword);
    
    // Log audit action
    const mockUser: Teacher = {
      id: 'pass_recovery',
      name: 'Professor (Recuperação)',
      role: 'professor',
      school: { name: 'E.E. Professor Alcides dos Santos', diretoriaEnsino: 'Centro-Sul', municipio: 'São Paulo' },
      disciplines: [],
      turmas: [],
      email: recoveryEmail
    };
    logAuditOutside(mockUser, 'password_reset', `Recuperação de senha efetuada com sucesso para ${recoveryEmail}.`);

    void appAlert('Sua senha foi redefinida com sucesso! Você já pode realizar o login com a nova credencial.', { title: 'Senha Redefinida', tone: 'success' });
    setMode('login');
    setRecoveryStep(1);
    setRecoveryEmail('');
    setNewPassword('');
    setConfirmNewPassword('');
  };

  const handleToggleTurma = (t: string) => {
    if (regTurmas.includes(t)) {
      setTurmas(regTurmas.filter(item => item !== t));
    } else {
      setTurmas([...regTurmas, t]);
    }
  };

  const setTurmas = (tList: string[]) => {
    setRegTurmas(tList);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4 font-sans text-slate-900 dark:text-slate-100 selection:bg-indigo-500 selection:text-white" id="auth-container">
      
      {/* Branding Header */}
      <div className="text-center mb-6 max-w-sm space-y-2 animate-fade-in">
        <div className="w-12 h-12 bg-blue-600 dark:bg-indigo-600 text-white rounded-2xl flex items-center justify-center shadow-md mx-auto">
          <SchoolIcon className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight">EduGestor IA</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">Prontuário Permanente & Apoio Pedagógico da Rede Estadual de Ensino</p>
      </div>

      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden p-6 relative">
        
        {/* LOGIN MODE */}
        {mode === 'login' && (
          <div className="space-y-4 animate-fade-in">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 tracking-wider">Acesso Institucional</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Autentique-se com sua conta educacional oficial ou credenciais homologadas.</p>
            </div>

            {loginError && (
              <div role="alert" className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 p-3 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{loginError}</span>
              </div>
            )}

            {/* Federated Social Logins (Google & Microsoft) */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => handleSocialLogin('google')}
                disabled={socialLoading !== null}
                className="w-full flex items-center justify-center space-x-2.5 py-2.5 px-4 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-750 dark:text-slate-150 border border-slate-250 dark:border-slate-700 rounded-xl text-xs font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 focus:outline-hidden disabled:opacity-60 disabled:cursor-not-allowed"
                aria-label="Entrar com conta Google Institucional"
              >
                {socialLoading === 'google' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                    <span>Conectando ao Google...</span>
                  </>
                ) : (
                  <>
                    <GoogleIcon />
                    <span>Continuar com Google</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSocialLogin('microsoft')}
                disabled={socialLoading !== null}
                className="w-full flex items-center justify-center space-x-2.5 py-2.5 px-4 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-750 dark:text-slate-150 border border-slate-250 dark:border-slate-700 rounded-xl text-xs font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 focus:outline-hidden disabled:opacity-60 disabled:cursor-not-allowed"
                aria-label="Entrar com Microsoft 365 Educação"
              >
                {socialLoading === 'microsoft' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    <span>Conectando à Microsoft...</span>
                  </>
                ) : (
                  <>
                    <MicrosoftIcon />
                    <span>Continuar com Microsoft</span>
                  </>
                )}
              </button>
            </div>

            {/* Divider */}
            <div className="relative flex items-center justify-center my-3">
              <div className="border-t border-slate-200 dark:border-slate-800 w-full"></div>
              <span className="bg-white dark:bg-slate-900 px-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500 whitespace-nowrap">
                ou acesse com outro e-mail institucional
              </span>
            </div>

            {/* Institutional Email & Password Form */}
            <form onSubmit={handleLoginSubmit} className="space-y-3">
              <div className="space-y-1 text-xs">
                <label className="font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                  <span>E-mail Institucional</span>
                  <span className="text-[10px] text-slate-400 font-normal">(@escola.sp.gov.br, SEDUC ou corporativo)</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="exemplo@escola.sp.gov.br ou seu e-mail institucional"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-500/30 transition-all font-medium"
                  />
                </div>
              </div>

              <div className="space-y-1 text-xs">
                <div className="flex justify-between items-center">
                  <label className="font-bold text-slate-700 dark:text-slate-300">Sua Senha</label>
                  <button 
                    type="button" 
                    onClick={() => { setMode('recovery'); setRecoveryStep(1); }} 
                    className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
                  >
                    Esqueci minha senha
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Digite sua senha cadastrada"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-500/30 transition-all font-medium"
                  />
                </div>
              </div>

              {/* Sessão contínua e proteção de PC compartilhado */}
              <div className="space-y-1.5 py-1 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800">
                <label htmlFor="keepConnected" className="flex items-center space-x-2 text-slate-700 dark:text-slate-200 font-semibold select-none cursor-pointer text-[11px]">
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
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5 cursor-pointer"
                  />
                  <span>Sempre conectado até clicar em Sair</span>
                </label>

                <label htmlFor="sharedDeviceMode" className="flex items-center space-x-2 text-slate-500 dark:text-slate-400 font-medium select-none cursor-pointer text-[10.5px]">
                  <input
                    type="checkbox"
                    id="sharedDeviceMode"
                    checked={sharedDevice}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSharedDevice(next);
                      setSharedDeviceMode(next);
                    }}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500 h-3.5 w-3.5 cursor-pointer"
                  />
                  <span>Computador compartilhado (limpar cache offline ao Sair)</span>
                </label>
              </div>

              <button
                type="submit"
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 rounded-xl text-xs shadow-xs transition-colors flex items-center justify-center space-x-1.5 cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <span>Acessar Plataforma</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="text-center pt-2 border-t border-slate-100 dark:border-slate-800/80">
              <button
                onClick={() => setMode('register')}
                className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
              >
                Não possui acesso? Solicitar Primeiro Acesso (Vínculo Escolar)
              </button>
            </div>

            {/* Institutional Custody Reassurance */}
            <div className="p-3 bg-slate-50 dark:bg-slate-950/60 rounded-xl border border-slate-200/60 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 flex items-start space-x-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-slate-700 dark:text-slate-300">Custódia Perpétua da Matriz Escolar:</span>
                <p className="mt-0.5 leading-relaxed text-[10.5px]">
                  Todos os arquivos, prontuários e ocorrências lançados pertencem à Escola Matriz. A autoria nominal é preservada integralmente para fins pedagógicos e de auditoria oficial (LGPD), mesmo em eventual desativação de conta.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* RECOVERY MODE */}
        {mode === 'recovery' && (
          <div className="space-y-5 animate-fade-in">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 tracking-wider">Recuperar Senha</h2>
              <p className="text-xs text-slate-400">Insira seu e-mail corporativo cadastrado para receber o código de recuperação simulado.</p>
            </div>

            {recoveryStep === 1 ? (
              <form onSubmit={handleRecoveryRequest} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Seu E-mail Cadastrado</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={recoveryEmail}
                      onChange={(e) => setRecoveryEmail(e.target.value)}
                      placeholder="exemplo@escola.sp.gov.br"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-hidden focus:border-indigo-500 transition-all font-medium"
                    />
                  </div>
                </div>

                <div className="flex space-x-2 pt-2">
                  <button
                    type="button"
                    onClick={() => { setMode('login'); setRecoveryStep(1); }}
                    className="flex-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2.5 rounded-xl text-xs cursor-pointer"
                  >
                    Voltar ao Login
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 rounded-xl text-xs cursor-pointer flex items-center justify-center space-x-1"
                  >
                    <span>Receber Código</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleResetPasswordSubmit} className="space-y-4 text-xs">
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 rounded-lg text-[11px] text-amber-700 dark:text-amber-400">
                  <p className="font-semibold">Simulação SGP: Código enviado para {recoveryEmail}!</p>
                  <p className="mt-0.5">Use o código de verificação <strong>123456</strong> para validar.</p>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Código de Verificação (6 dígitos)</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="Digite 123456"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 text-xs focus:outline-hidden focus:border-indigo-500 font-bold text-center tracking-widest"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Nova Senha</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Mínimo 4 caracteres"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-hidden focus:border-indigo-500 font-medium"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Confirmar Nova Senha</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Redigite a nova senha"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-hidden focus:border-indigo-500 font-medium"
                    />
                  </div>
                </div>

                <div className="flex space-x-2 pt-2">
                  <button
                    type="button"
                    onClick={() => { setRecoveryStep(1); }}
                    className="flex-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2.5 rounded-xl text-xs cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 rounded-xl text-xs cursor-pointer flex items-center justify-center space-x-1"
                  >
                    <span>Salvar Nova Senha</span>
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* REGISTER MODE */}
        {mode === 'register' && (
          <div className="space-y-4 animate-fade-in max-h-[80vh] overflow-y-auto pr-1">
            <div className="space-y-1">
              <h2 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 tracking-wider">Solicitação de Primeiro Acesso</h2>
              <p className="text-xs text-slate-400">Preencha seus dados funcionais para solicitar a homologação do seu cadastro pelo Diretor.</p>
            </div>

            <form onSubmit={handleRegisterSubmit} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-500">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Seu nome oficial"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-500">E-mail Corporativo ou Pessoal</label>
                <input
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="nome@escola.sp.gov.br"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Sua Senha</label>
                  <input
                    type="password"
                    required
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Defina uma senha"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Confirmar Senha</label>
                  <input
                    type="password"
                    required
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    placeholder="Redigite a senha"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-bold text-slate-500">CPF (Opcional)</label>
                  <input
                    type="text"
                    value={regCpf}
                    onChange={(e) => setRegCpf(e.target.value)}
                    placeholder="000.000.000-00"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-500">Matrícula (Opcional)</label>
                  <input
                    type="text"
                    value={regMatricula}
                    onChange={(e) => setRegMatricula(e.target.value)}
                    placeholder="Ex: RGF 7712345"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-500">Sede Escolar</label>
                <input
                  type="text"
                  required
                  value={regSchoolName}
                  onChange={(e) => setRegSchoolName(e.target.value)}
                  placeholder="Escola sede de atuação"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-500">Função Solicitada</label>
                <select
                  value={regRole}
                  onChange={(e) => setRegRole(e.target.value as any)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden text-xs cursor-pointer"
                >
                  <option value="professor">Professor (Acesso restrito às suas turmas)</option>
                  <option value="coordenador">Coordenador Pedagógico (Acesso integral)</option>
                  <option value="diretor">Diretor (Acesso integral + aprovações)</option>
                  <option value="vice-diretor">Vice-Diretor (Acesso integral + aprovações)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-500">Disciplinas que Leciona (se Professor)</label>
                <input
                  type="text"
                  required={regRole === 'professor'}
                  value={regDisciplines}
                  onChange={(e) => setRegDisciplines(e.target.value)}
                  placeholder="Língua Portuguesa, Geografia"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-500">Turmas de Atribuição</label>
                <div className="grid grid-cols-5 gap-1.5 bg-slate-50 dark:bg-slate-950 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
                  {getRegDynamicTurmas().map(t => {
                    const isSelected = regTurmas.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleToggleTurma(t)}
                        className={`p-1 text-[10px] font-bold rounded-md border text-center transition-all cursor-pointer ${
                          isSelected 
                            ? 'bg-indigo-600 border-indigo-600 text-white' 
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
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
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 rounded-lg text-xs shadow-xs transition-colors flex items-center justify-center space-x-1 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Solicitar Homologação de Vínculo</span>
              </button>
            </form>

            <div className="text-center pt-2 border-t border-slate-100 dark:border-slate-800/60">
              <button
                onClick={() => setMode('login')}
                className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
              >
                Já possui cadastro? Ir para Tela de Acesso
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
              <h2 className="text-base font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">Aguardando Homologação</h2>
              <p className="text-xs text-amber-700 dark:text-amber-400 font-bold bg-amber-50 dark:bg-amber-950/40 p-3 rounded-xl border border-amber-200/50 dark:border-amber-900/30">
                ⚖️ "Aguardando aprovação da administração da escola."
              </p>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-450 text-left bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-850 space-y-2 leading-relaxed">
              <p>Conforme diretrizes legais de segurança e a LGPD, o seu acesso ao prontuário pedagógico permanente está <strong>pendente de validação pela gestão da escola</strong>.</p>
              <div className="text-[10px] space-y-1 text-slate-400 font-medium">
                <div><strong>E-mail solicitado:</strong> {pendingUserEmail}</div>
                <div><strong>Status:</strong> Aguardando assinatura digital da direção</div>
              </div>
              <p className="text-[10px] italic border-t border-slate-200 dark:border-slate-800 pt-1 text-slate-400">💡 Para fins de teste desta funcionalidade de aprovação de novos professores, faça o seguinte:</p>
              <ul className="list-disc list-inside text-[9px] pl-1 text-slate-400 space-y-1">
                <li>Clique em "Voltar" abaixo.</li>
                <li>Na seção "Simulação", selecione a <strong>Diretora Sandra Mendes</strong>.</li>
                <li>No menu da barra lateral, abra o painel **Controle de Acesso**.</li>
                <li>Na aba **Aprovações Pendentes**, localize o seu cadastro e clique em **Homologar**.</li>
                <li>Faça logout, acesse com seu e-mail e confira a liberação!</li>
              </ul>
            </div>

            <div className="flex space-x-2 pt-2">
              <button
                onClick={() => setMode('login')}
                className="flex-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2 rounded-lg text-xs cursor-pointer"
              >
                Voltar
              </button>

              <button
                onClick={checkPendingStatus}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 rounded-lg text-xs shadow-xs cursor-pointer flex items-center justify-center space-x-1"
              >
                <UserCheck className="w-4 h-4" />
                <span>Verificar Novamente</span>
              </button>
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/70">
          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
}
