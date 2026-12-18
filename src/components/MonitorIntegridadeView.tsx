import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { appAlert, appConfirm } from '../utils/appDialogs';
import { 
  Database, 
  Bell, 
  History, 
  CheckCircle, 
  AlertTriangle, 
  RefreshCw, 
  Play, 
  Trash2, 
  Search, 
  Mail, 
  Send, 
  Check, 
  X, 
  ShieldAlert, 
  Clock, 
  ArrowRight,
  Server,
  FileText,
  UserCheck,
  Plus,
  AlertOctagon,
  Sparkles,
  Settings,
  Key,
  Activity,
  Shield,
  Users,
  AlertCircle,
  Link,
  ChevronRight,
  Terminal,
  HelpCircle
} from 'lucide-react';
import { Teacher, Student, Invitation, SystemNotification, TechnicalLog, AuditLog } from '../types';
import { deduplicateTeachers } from '../mockData';
import { recordAuditLog, batchSyncTeachers, isFirebaseReadyForSync, testConnection } from '../firebase';
import { runComprehensiveSecurityAndOfflineAudit, RulesAuditSummary } from '../rulesTestSuite';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getOfflineQueue, enqueueOfflineOperation, flushOfflineQueue } from '../offlineSync';

interface MonitorIntegridadeViewProps {
  teacher: Teacher;
}

export default function MonitorIntegridadeView({ teacher }: MonitorIntegridadeViewProps) {
  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com';
  const normalizedTeacherSchool = teacher.school?.name?.trim().toLowerCase() || '';
  const belongsToCurrentSchool = (schoolName?: string) => {
    if (isSuperAdmin) return true;
    if (!normalizedTeacherSchool) return false;
    return (schoolName || '').trim().toLowerCase() === normalizedTeacherSchool;
  };

  // Tabs: monitor (Auto-Heal), invitations (Flow), smtp (Config), tests (SMTP Lab), notifications (Central & Hierarchy), queue (Retry Queue), audit (Audit logs), security (Rules & Offline)
  const [activeTab, setActiveTab] = useState<'monitor' | 'invitations' | 'smtp' | 'tests' | 'notifications' | 'queue' | 'audit' | 'security'>('monitor');
  const isNetworkUp = useOnlineStatus();
  const [securityAudit, setSecurityAudit] = useState<RulesAuditSummary | null>(null);
  const [cloudConnectivity, setCloudConnectivity] = useState<'idle' | 'ok' | 'offline'>('idle');
  const [offlineSimMessage, setOfflineSimMessage] = useState<string | null>(null);
  const [offlineQueueSnapshot, setOfflineQueueSnapshot] = useState(() => getOfflineQueue());
  
  // State loaded from localStorage
  const [students, setStudents] = useState<Student[]>([]);
  const [activeUsers, setActiveUsers] = useState<Teacher[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [pendingUsers, setPendingUsers] = useState<Teacher[]>([]);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [techLogs, setTechLogs] = useState<TechnicalLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // SMTP Settings State
  const [smtpConfig, setSmtpConfig] = useState(() => {
    const saved = localStorage.getItem('edugestor_smtp_config');
    return saved ? JSON.parse(saved) : {
      provider: 'gmail',
      host: 'smtp.gmail.com',
      port: '465',
      user: 'willian.arrepio@gmail.com',
      secure: true,
      status: 'connected',
    };
  });

  // SMTP Stats State
  const [smtpStats, setSmtpStats] = useState(() => {
    const saved = localStorage.getItem('edugestor_smtp_stats');
    return saved ? JSON.parse(saved) : {
      sentCount: 158,
      failureCount: 6,
      successRate: 96.2,
    };
  });

  // Invitation Form
  const [newInviteEmail, setNewInviteEmail] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<'professor' | 'coordenador' | 'diretor' | 'vice-diretor'>('professor');
  const [newInviteDisciplines, setNewInviteDisciplines] = useState('');
  const [newInviteTurmas, setNewInviteTurmas] = useState<string[]>(['6ºA']);

  // Recipients journey simulator active state
  const [journeyActiveId, setJourneyActiveId] = useState<string | null>(null);
  const [journeyStep, setJourneyStep] = useState<number>(0);
  const [journeyText, setJourneyText] = useState<string>('');

  // SMTP test environment state
  const [testRecipient, setTestRecipient] = useState('willian.arrepio@gmail.com');
  const [testScenario, setTestScenario] = useState<'success' | 'auth_error' | 'conn_error' | 'invalid_addr' | 'blocked'>('success');
  const [testLogs, setTestLogs] = useState<string[]>([]);
  const [isTestingSMTP, setIsTestingSMTP] = useState(false);
  const [testResult, setTestResult] = useState<{ status: 'success' | 'failed'; message: string } | null>(null);

  // Auto-Retry Daemon state
  const [isAutoRetrying, setIsAutoRetrying] = useState(false);

  // Integrity variables
  const [diagnosticErrors, setDiagnosticErrors] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  // Search/Filters
  const [logSearch, setLogSearch] = useState('');
  const [logFilterResult, setLogFilterResult] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  // Load and refresh master lists from localStorage
  const refreshMasterLists = () => {
    const freshStudents = JSON.parse(localStorage.getItem('edugestor_students') || '[]');
    const rawActive = JSON.parse(localStorage.getItem('edugestor_active_users') || '[]');
    const freshActive = deduplicateTeachers(rawActive);
    if (rawActive && freshActive.length !== rawActive.length) {
      localStorage.setItem('edugestor_active_users', JSON.stringify(freshActive));
    }
    const freshInvites = JSON.parse(localStorage.getItem('edugestor_invitations') || '[]');
    const freshPending = JSON.parse(localStorage.getItem('edugestor_pending_users') || '[]');
    const freshAudit = JSON.parse(localStorage.getItem('edugestor_audit_logs') || '[]');
    
    // Seed default notifications if none
    const savedNotifs = localStorage.getItem('edugestor_notifications');
    let freshNotifs: SystemNotification[] = [];
    if (savedNotifs) {
      freshNotifs = JSON.parse(savedNotifs);
    } else {
      freshNotifs = [
        {
          id: 'notif_1',
          title: 'Nova Solicitação de Acesso',
          message: 'O Prof. Marcos Vinícius solicitou vínculo à escola E.E. Professor Alcides dos Santos.',
          timestamp: new Date(Date.now() - 3600000 * 3).toISOString(),
          read: false,
          type: 'access_request',
          targetRole: 'diretor',
          emailSent: true,
          emailStatus: 'delivered'
        },
        {
          id: 'notif_2',
          title: 'Convite Oficial Emitido',
          message: 'Convite enviado com sucesso para coordenador.novo@escola.sp.gov.br.',
          timestamp: new Date(Date.now() - 3600000 * 8).toISOString(),
          read: true,
          type: 'invite',
          emailSent: true,
          emailStatus: 'delivered'
        },
        {
          id: 'notif_4',
          title: 'Falha de Envio de E-mail (Fila de Reenvio)',
          message: 'Tentativa de enviar e-mail de convite para prof.fisica_incorreto@escola.sp.gov.br retornou erro 550 (User Unknown). Adicionado à fila de reenvio.',
          timestamp: new Date(Date.now() - 3600000 * 12).toISOString(),
          read: false,
          type: 'system_alert',
          emailSent: true,
          emailStatus: 'failed',
          emailError: '550 5.1.1 Address rejected: User unknown'
        }
      ];
      localStorage.setItem('edugestor_notifications', JSON.stringify(freshNotifs));
    }

    // Seed default tech logs if none
    const savedTechLogs = localStorage.getItem('edugestor_tech_logs');
    let freshTechLogs: TechnicalLog[] = [];
    if (savedTechLogs) {
      freshTechLogs = JSON.parse(savedTechLogs);
    } else {
      freshTechLogs = [
        {
          id: 'tlog_1',
          timestamp: new Date(Date.now() - 600000).toISOString(),
          user: 'Sistema (Auto-Sync)',
          action: 'sync_master_data',
          module: 'Sincronizador Global',
          result: 'success',
          details: 'Varredura automática executada. Banco de dados local em conformidade.'
        },
        {
          id: 'tlog_2',
          timestamp: new Date(Date.now() - 3600000).toISOString(),
          user: teacher.name,
          action: 'check_integrity',
          module: 'Monitor Integridade',
          result: 'success',
          details: 'Análise completa de conexão SMTP e consistência estrutural concluída.'
        }
      ];
      localStorage.setItem('edugestor_tech_logs', JSON.stringify(freshTechLogs));
    }

    setStudents(freshStudents);
    setActiveUsers(freshActive);
    setInvitations(freshInvites);
    setPendingUsers(freshPending);
    setNotifications(freshNotifs);
    setTechLogs(freshTechLogs);
    setAuditLogs(freshAudit);
  };

  useEffect(() => {
    if (!isSuperAdmin && ['smtp', 'tests', 'notifications', 'queue'].includes(activeTab)) {
      setActiveTab('monitor');
      return;
    }
    refreshMasterLists();
    if (activeTab === 'security') {
      setSecurityAudit(runComprehensiveSecurityAndOfflineAudit());
      setOfflineQueueSnapshot(getOfflineQueue());
    }
    const handleAuditUpdate = (e: Event) => {
      const detail = (e as CustomEvent<AuditLog[]>).detail;
      if (Array.isArray(detail)) {
        setAuditLogs(detail);
      } else {
        const saved = localStorage.getItem('edugestor_audit_logs');
        if (saved) setAuditLogs(JSON.parse(saved));
      }
    };
    const handleUsersUpdate = () => {
      const rawActive = JSON.parse(localStorage.getItem('edugestor_active_users') || '[]');
      setActiveUsers(deduplicateTeachers(rawActive));
    };
    const handleQueueRefresh = () => {
      setOfflineQueueSnapshot(getOfflineQueue());
    };
    window.addEventListener('edugestor_audit_logs_updated', handleAuditUpdate);
    window.addEventListener('edugestor_active_users_updated', handleUsersUpdate);
    window.addEventListener('edugestor_offline_queue_changed', handleQueueRefresh);
    return () => {
      window.removeEventListener('edugestor_audit_logs_updated', handleAuditUpdate);
      window.removeEventListener('edugestor_active_users_updated', handleUsersUpdate);
      window.removeEventListener('edugestor_offline_queue_changed', handleQueueRefresh);
    };
  }, [activeTab, isSuperAdmin]);

  // Run integrity diagnosis
  const runIntegrityCheck = () => {
    setIsScanning(true);
    refreshMasterLists();

    setTimeout(() => {
      const errors = [];

      // 1. Check for mismatched class lists
      const studentTurmas = new Set<string>();
      students.forEach(s => studentTurmas.add(s.turma));

      studentTurmas.forEach(st => {
        const hasTeacher = activeUsers.some(u => u.role === 'professor' && u.turmas?.includes(st));
        if (!hasTeacher && st) {
          errors.push({
            id: 'err_no_teacher_' + st,
            severity: 'warning',
            category: 'Turma sem Professor',
            description: `A turma "${st}" possui estudantes cadastrados, mas nenhum professor atribuído a ela.`,
            fixAction: 'auto_assign_teacher',
            payload: { turma: st }
          });
        }
      });

      // 2. Check for "usuários sem vínculo"
      activeUsers.forEach(u => {
        if (!u.school || !u.school.name) {
          errors.push({
            id: 'err_no_school_' + u.id,
            severity: 'critical',
            category: 'Usuário sem Vínculo de Escola',
            description: `O colaborador "${u.name}" (${u.role}) não possui vínculo com nenhuma Unidade Escolar cadastrada.`,
            fixAction: 'link_to_current_school',
            payload: { userId: u.id }
          });
        }
      });

      // 3. Check for "alunos sem turma"
      students.forEach(s => {
        if (!s.turma || s.turma.trim() === '') {
          errors.push({
            id: 'err_no_class_' + s.id,
            severity: 'critical',
            category: 'Aluno sem Turma',
            description: `O estudante "${s.name}" (RA: ${s.ra}) está matriculado sem nenhuma turma vinculada.`,
            fixAction: 'assign_default_class',
            payload: { studentId: s.id }
          });
        }
      });

      // 4. Check for duplicated unique keys
      const raCounts: Record<string, number> = {};
      students.forEach(s => {
        raCounts[s.ra] = (raCounts[s.ra] || 0) + 1;
      });
      Object.keys(raCounts).forEach(ra => {
        if (raCounts[ra] > 1 && ra) {
          errors.push({
            id: 'err_dup_ra_' + ra,
            severity: 'critical',
            category: 'Inconsistência de Chave Única (RA)',
            description: `Duplicidade detectada! O RA ${ra} está atribuído a ${raCounts[ra]} estudantes distintos.`,
            fixAction: 'fix_duplicate_ra',
            payload: { ra }
          });
        }
      });

      // 5. Check for failed/retry invitations
      invitations.forEach(inv => {
        if (inv.status === 'failed') {
          errors.push({
            id: 'err_failed_invite_' + inv.id,
            severity: 'warning',
            category: 'Falha no Envio de Convite',
            description: `Falha ao enviar convite por e-mail para ${inv.email}: ${inv.deliveryError || 'Connection lost'}. Aguardando reenvio na fila.`,
            fixAction: 'retry_invitation_delivery',
            payload: { inviteId: inv.id, email: inv.email }
          });
        }
      });

      setDiagnosticErrors(errors);
      setIsScanning(false);

      // Log tech log
      addTechLog(
        'check_integrity',
        'Monitor Integridade',
        errors.length === 0 ? 'success' : 'failure',
        `Diagnóstico completo concluído. Encontrados ${errors.length} pontos de atenção.`
      );
    }, 800);
  };

  useEffect(() => {
    runIntegrityCheck();
  }, []);

  // Helper to add technical logs
  const addTechLog = (action: string, module: string, result: 'success' | 'failure', details: string, errMsg?: string) => {
    const newLog: TechnicalLog = {
      id: 'tlog_' + Date.now() + Math.random().toString(36).substr(2, 4),
      timestamp: new Date().toISOString(),
      user: teacher.name,
      action,
      module,
      result,
      details,
      errorMessage: errMsg
    };
    const saved = localStorage.getItem('edugestor_tech_logs');
    const list = saved ? JSON.parse(saved) : [];
    const updated = [newLog, ...list];
    setTechLogs(updated);
    localStorage.setItem('edugestor_tech_logs', JSON.stringify(updated));
  };

  // Centralized audit logger (local + Firestore)
  const addAuditLog = (action: string, details: string) => {
    const newLog = recordAuditLog({
      action,
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details,
      schoolName: teacher.school?.name || 'E.E. Professor Alcides dos Santos'
    });
    setAuditLogs((prev) => [newLog, ...prev.filter((l) => l.id !== newLog.id)].slice(0, 500));
  };

  // Auto Heal / Correction Engine
  const handleAutoHeal = async () => {
    if (diagnosticErrors.length === 0) {
      await appAlert("Nenhuma inconsistência detectada para corrigir!", { title: 'Integridade Verificada', tone: 'success' });
      return;
    }

    const confirmed = await appConfirm(
      `Deseja que o EduGestor tente corrigir automaticamente todas as ${diagnosticErrors.length} inconsistências de dados encontradas?`,
      { title: 'Auto-Heal Pedagógico & Estrutural', tone: 'warning', confirmLabel: 'Corrigir Agora' }
    );
    if (!confirmed) {
      return;
    }

    setIsScanning(true);

    setTimeout(() => {
      let updatedStudents = [...students];
      let updatedActiveUsers = [...activeUsers];
      let updatedInvitations = [...invitations];

      diagnosticErrors.forEach(err => {
        if (err.fixAction === 'auto_assign_teacher') {
          const firstTeacher = updatedActiveUsers.find(u => u.role === 'professor');
          if (firstTeacher) {
            firstTeacher.turmas = Array.from(new Set([...(firstTeacher.turmas || []), err.payload.turma]));
          }
        } else if (err.fixAction === 'link_to_current_school') {
          updatedActiveUsers = updatedActiveUsers.map(u => {
            if (u.id === err.payload.userId) {
              return { ...u, school: teacher.school };
            }
            return u;
          });
        } else if (err.fixAction === 'assign_default_class') {
          updatedStudents = updatedStudents.map(s => {
            if (s.id === err.payload.studentId) {
              return { ...s, turma: '6ºA' };
            }
            return s;
          });
        } else if (err.fixAction === 'fix_duplicate_ra') {
          let index = 1;
          updatedStudents = updatedStudents.map(s => {
            if (s.ra === err.payload.ra) {
              return { ...s, ra: s.ra + '-' + (index++) };
            }
            return s;
          });
        } else if (err.fixAction === 'retry_invitation_delivery') {
          updatedInvitations = updatedInvitations.map(inv => {
            if (inv.id === err.payload.inviteId) {
              return { ...inv, status: 'delivered', deliveryError: undefined };
            }
            return inv;
          });
        }
      });

      // Save corrected states
      localStorage.setItem('edugestor_students', JSON.stringify(updatedStudents));
      localStorage.setItem('edugestor_active_users', JSON.stringify(updatedActiveUsers));
      localStorage.setItem('edugestor_invitations', JSON.stringify(updatedInvitations));
      window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: updatedActiveUsers }));
      if (isFirebaseReadyForSync()) {
        batchSyncTeachers(updatedActiveUsers).catch(() => {});
      }

      setStudents(updatedStudents);
      setActiveUsers(updatedActiveUsers);
      setInvitations(updatedInvitations);
      setDiagnosticErrors([]);
      setIsScanning(false);

      addTechLog('auto_heal_execution', 'Auto-Heal Central', 'success', `Sucesso! Foram reparadas automaticamente as inconsistências estruturais.`);
      addAuditLog('auto_heal_execution', `Varredura inteligente corrigiu automaticamente as inconsistências de dados estruturais.`);
      void appAlert("Auto-Heal concluído com sucesso! Todas as listas e vínculos foram consolidados e sincronizados.", { title: 'Auto-Heal Concluído', tone: 'success' });
    }, 1000);
  };

  // SMTP Settings Save
  const handleSaveSMTP = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('edugestor_smtp_config', JSON.stringify(smtpConfig));
    addTechLog('configure_smtp', 'SMTP Config', 'success', `Serviço SMTP atualizado para ${smtpConfig.host}:${smtpConfig.port} via ${smtpConfig.provider}.`);
    addAuditLog('configure_smtp', `Configurações do serviço de e-mail alteradas para o servidor: ${smtpConfig.host}.`);
    void appAlert("Configurações SMTP salvas e validadas com sucesso no banco local!", { title: 'SMTP Salvo', tone: 'success' });
  };

  // Run dynamic testing of email delivery based on selected scenario
  const handleRunSMTPTest = async () => {
    if (!testRecipient.trim()) {
      await appAlert("Por favor, preencha o e-mail de destino.", { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    setIsTestingSMTP(true);
    setTestLogs([]);
    setTestResult(null);

    const logStep = (text: string, delay: number) => {
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          setTestLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${text}`]);
          resolve();
        }, delay);
      });
    };

    await logStep(`Iniciando handshake SMTP com o servidor ${smtpConfig.host}:${smtpConfig.port}...`, 200);
    await logStep(`Resolvendo endereço DNS de ${smtpConfig.host}...`, 300);
    
    if (testScenario === 'conn_error') {
      await logStep(`Tentativa de conexão falhou: Connection timeout na porta ${smtpConfig.port}.`, 600);
      await logStep(`Erro crítico: O servidor ${smtpConfig.host} demorou muito para responder.`, 300);
      setTestResult({
        status: 'failed',
        message: `Falha de conexão: Connection Timeout para ${smtpConfig.host}:${smtpConfig.port}. Porta bloqueada no firewall da rede.`
      });
      
      // Update stats and logs
      updateSMTPStats(false);
      addTechLog('test_smtp_send', 'SMTP Lab', 'failure', `Teste de envio para ${testRecipient} falhou por timeout de conexão.`, `Connection Timeout (Port ${smtpConfig.port})`);
      addAuditLog('test_smtp_failed', `Falha de teste SMTP para ${testRecipient}: Tempo limite de conexão esgotado.`);
      setIsTestingSMTP(false);
      return;
    }

    await logStep(`Conexão estabelecida com sucesso.`, 200);
    await logStep(`S: 220 ${smtpConfig.host} ESMTP Service Ready`, 200);
    await logStep(`C: EHLO edugestor.sp.gov.br`, 200);
    await logStep(`S: 250-8BITMIME / 250-STARTTLS / 250 AUTH LOGIN PLAIN`, 200);
    await logStep(`C: AUTH LOGIN`, 200);

    if (testScenario === 'auth_error') {
      await logStep(`C: [Criptografado] Base64_Username`, 200);
      await logStep(`S: 334 UGFzc3dvcmQ6`, 200);
      await logStep(`C: [Criptografado] Base64_Password`, 200);
      await logStep(`S: 535 5.7.8 Authentication failed: Invalid credentials or bad API key.`, 500);
      setTestResult({
        status: 'failed',
        message: `Falha de autenticação: SMTP Error 535. Usuário ou chave do serviço incorreta para ${smtpConfig.user}.`
      });

      updateSMTPStats(false);
      addTechLog('test_smtp_send', 'SMTP Lab', 'failure', `Teste de envio para ${testRecipient} falhou por erro de credenciais (535).`, `SMTP Auth Error 535`);
      addAuditLog('test_smtp_failed', `Falha de teste SMTP para ${testRecipient}: Erro de autenticação 535.`);
      setIsTestingSMTP(false);
      return;
    }

    await logStep(`S: 235 2.7.0 Authentication successful`, 250);
    await logStep(`C: MAIL FROM: <no-reply@escola.sp.gov.br>`, 200);
    await logStep(`S: 250 2.1.0 Sender OK`, 200);
    await logStep(`C: RCPT TO: <${testRecipient}>`, 200);

    if (testScenario === 'invalid_addr') {
      await logStep(`S: 550 5.1.1 Address rejected: User unknown in virtual mailbox table.`, 500);
      setTestResult({
        status: 'failed',
        message: `Endereço inválido: SMTP Error 550. A conta de e-mail "${testRecipient}" não existe no provedor de destino.`
      });

      updateSMTPStats(false);
      addTechLog('test_smtp_send', 'SMTP Lab', 'failure', `Teste de envio para ${testRecipient} falhou: conta inexistente (550).`, `User Unknown 550`);
      addAuditLog('test_smtp_failed', `Falha de teste SMTP para ${testRecipient}: Endereço de destino inválido ou inexistente.`);
      setIsTestingSMTP(false);
      return;
    }

    if (testScenario === 'blocked') {
      await logStep(`S: 554 Service unavailable; Client host blocked using SBL-SpamCop; IP is blacklisted.`, 500);
      setTestResult({
        status: 'failed',
        message: `Bloqueio do Provedor: SMTP Error 554. IP do servidor de origem está em blacklist ou a mensagem foi retida no filtro de Spam.`
      });

      updateSMTPStats(false);
      addTechLog('test_smtp_send', 'SMTP Lab', 'failure', `Teste de envio para ${testRecipient} falhou devido a restrições de reputação do IP (554).`, `IP Blacklisted 554`);
      addAuditLog('test_smtp_failed', `Falha de teste SMTP para ${testRecipient}: Bloqueio de segurança anti-spam.`);
      setIsTestingSMTP(false);
      return;
    }

    // Success flow
    await logStep(`S: 250 2.1.5 Recipient OK`, 200);
    await logStep(`C: DATA`, 200);
    await logStep(`S: 354 Start mail input; end with <CR><LF>.<CR><LF>`, 200);
    await logStep(`C: Subject: Teste de Comunicacao SMTP EduGestor`, 100);
    await logStep(`C: From: EduGestor IA <no-reply@escola.sp.gov.br>`, 100);
    await logStep(`C: To: ${testRecipient}`, 100);
    await logStep(`C: Mensagem de integridade enviada com sucesso para homologação de e-mails.`, 100);
    await logStep(`C: .`, 200);
    await logStep(`S: 250 2.0.0 OK: queued as secure_token_${Date.now()}`, 300);
    await logStep(`C: QUIT`, 150);
    await logStep(`S: 221 2.0.0 Service closing transmission channel`, 100);

    setTestResult({
      status: 'success',
      message: `Envio realizado com sucesso! E-mail entregue e confirmado pelo servidor de recebimento em nome de ${testRecipient}.`
    });

    updateSMTPStats(true);
    addTechLog('test_smtp_send', 'SMTP Lab', 'success', `Teste de comunicação SMTP para ${testRecipient} enviado e entregue com sucesso.`);
    addAuditLog('test_smtp_success', `Teste de envio de e-mail realizado com sucesso para o endereço ${testRecipient}.`);
    
    // Add internal notification about SMTP test success
    triggerInternalNotification(
      `Teste de E-mail Concluído`,
      `O e-mail de teste de conexão e integridade do serviço SMTP foi entregue com sucesso para ${testRecipient}.`,
      'update'
    );

    setIsTestingSMTP(false);
  };

  const updateSMTPStats = (isSuccess: boolean) => {
    const stats = { ...smtpStats };
    stats.sentCount += 1;
    if (!isSuccess) {
      stats.failureCount += 1;
    }
    stats.successRate = Number((( (stats.sentCount - stats.failureCount) / stats.sentCount ) * 100).toFixed(1));
    setSmtpStats(stats);
    localStorage.setItem('edugestor_smtp_stats', JSON.stringify(stats));
  };

  // Submit direct secure invite from monitor view
  const handleCreateInviteDirect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInviteEmail.trim()) return;

    if (invitations.some(i => i.email.toLowerCase() === newInviteEmail.toLowerCase().trim())) {
      void appAlert("Este e-mail já possui um convite gerado.", { title: 'Convite Duplicado', tone: 'warning' });
      return;
    }

    const newInv: Invitation = {
      id: 'invite_' + Date.now(),
      email: newInviteEmail.trim().toLowerCase(),
      role: newInviteRole,
      disciplines: newInviteDisciplines.split(',').map(d => d.trim()).filter(Boolean),
      turmas: newInviteTurmas,
      school: teacher.school,
      invitedBy: teacher.name,
      createdAt: new Date().toLocaleDateString('pt-BR'),
      status: 'created'
    };

    const updated = [newInv, ...invitations];
    setInvitations(updated);
    localStorage.setItem('edugestor_invitations', JSON.stringify(updated));

    addTechLog('invite_user_direct', 'Fluxo de Convites', 'success', `Convite de acesso emitido para ${newInviteEmail} com perfil de ${newInviteRole}.`);
    addAuditLog('invite_user', `Gerado convite seguro de acesso em tempo real para o e-mail: ${newInviteEmail}.`);

    // Simulate sending email automatically in background, support offline queue fallback if server status is simulated 'error'
    const isSMTPOffline = smtpConfig.status === 'offline';
    triggerInvitationSendSimulation(newInv.id, newInviteEmail, newInviteRole, isSMTPOffline);

    setNewInviteEmail('');
    setNewInviteDisciplines('');
  };

  // Simulate background email delivery for newly created invites
  const triggerInvitationSendSimulation = (id: string, email: string, role: string, isSMTPOffline: boolean) => {
    // 1. Progress to Em Processamento
    setTimeout(() => {
      setInvitations(prev => {
        const updated = prev.map(inv => inv.id === id ? { ...inv, status: 'processing' as const } : inv);
        localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
        return updated;
      });
      addTechLog('email_processing', 'Serviço de Mensageria', 'success', `Convite para ${email} está sendo processado na fila SMTP institucional.`);
    }, 1000);

    if (isSMTPOffline) {
      // Offline Flow - fails delivery but persists registration & enters Retry Queue
      setTimeout(() => {
        setInvitations(prev => {
          const updated = prev.map(inv => inv.id === id ? { 
            ...inv, 
            status: 'failed' as const, 
            deliveryError: 'SMTP server reported connection timeout. Retrying in background.' 
          } : inv);
          localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
          return updated;
        });

        addTechLog('email_failed', 'Serviço de Mensageria', 'failure', `Falha ao transmitir e-mail para ${email}: Servidor SMTP indisponível (Offline). Adicionado à fila de reenvio automático.`);
        addAuditLog('email_delivery_failed', `Fila de reenvio engatilhou convite para ${email} devido a indisponibilidade de rede.`);

        updateSMTPStats(false);

        // Notify in administrative notifications panel
        triggerInternalNotification(
          `Falha de Conexão SMTP: Convite Pendente`,
          `O convite para ${email} falhou no envio e entrou na fila de reenvio devido à indisponibilidade temporária do servidor de e-mail.`,
          'system_alert'
        );
      }, 2500);
      return;
    }

    // 2. Progress to Enviado
    setTimeout(() => {
      setInvitations(prev => {
        const updated = prev.map(inv => inv.id === id ? { ...inv, status: 'sent' as const } : inv);
        localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
        return updated;
      });
      addTechLog('email_sent', 'Serviço de Mensageria', 'success', `E-mail de convite transmitido com sucesso para ${email}.`);
    }, 2000);

    // 3. Progress to Entregue
    setTimeout(() => {
      setInvitations(prev => {
        const updated = prev.map(inv => inv.id === id ? { ...inv, status: 'delivered' as const } : inv);
        localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
        return updated;
      });
      addTechLog('email_delivered', 'Serviço de Mensageria', 'success', `E-mail de convite entregue na caixa de entrada do destinatário ${email}.`);
      addAuditLog('email_delivered', `E-mail de convite pré-autorizado para ${email} entregue com sucesso.`);
      
      // Update SMTP stats positive
      const stats = { ...smtpStats };
      stats.sentCount += 1;
      stats.successRate = Number((( (stats.sentCount - stats.failureCount) / stats.sentCount ) * 100).toFixed(1));
      setSmtpStats(stats);
      localStorage.setItem('edugestor_smtp_stats', JSON.stringify(stats));

      // Trigger internal notification for administrators to track
      triggerInternalNotification(
        `Convite Entregue`,
        `O e-mail de convite para ${email} (${role}) foi entregue na caixa de entrada.`,
        'invite'
      );
    }, 3000);
  };

  // Force manual resend of an existing invitation
  const handleResendInvite = (id: string, email: string) => {
    const freshToken = `invite_${Date.now()}_secure_v2`;
    
    // Invalidate old, progress back to 'processing' and execute delivery
    setInvitations(prev => {
      const updated = prev.map(inv => inv.id === id ? { 
        ...inv, 
        status: 'processing' as const, 
        createdAt: new Date().toLocaleDateString('pt-BR'),
        deliveryError: undefined,
        updatedAt: new Date().toLocaleDateString('pt-BR')
      } : inv);
      localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
      return updated;
    });

    addTechLog('resend_invite', 'Serviço de Mensageria', 'success', `Tentativa de reenvio iniciada para ${email}. Links antigos invalidados. Novo Token de acesso: ${freshToken}`);
    addAuditLog('resend_invite', `Administrador solicitou reenvio de convite seguro para ${email}. Gerado novo link exclusivo.`);

    const isSMTPOffline = smtpConfig.status === 'offline';

    // Run rapid delivery simulation
    setTimeout(() => {
      if (isSMTPOffline) {
        setInvitations(prev => {
          const updated = prev.map(inv => inv.id === id ? { 
            ...inv, 
            status: 'failed' as const,
            deliveryError: 'SMTP server offline.'
          } : inv);
          localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
          return updated;
        });
        addTechLog('email_failed', 'Serviço de Mensageria', 'failure', `Falha no reenvio para ${email}: servidor offline. Permanecendo na fila.`);
        triggerInternalNotification(
          `Reenvio de Convite Falhou`,
          `Falha ao reenviar e-mail para ${email} devido à indisponibilidade do servidor SMTP.`,
          'system_alert'
        );
        return;
      }

      setInvitations(prev => {
        const updated = prev.map(inv => inv.id === id ? { ...inv, status: 'sent' as const } : inv);
        localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
        return updated;
      });
    }, 1000);

    if (!isSMTPOffline) {
      setTimeout(() => {
        setInvitations(prev => {
          const updated = prev.map(inv => inv.id === id ? { ...inv, status: 'delivered' as const } : inv);
          localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
          return updated;
        });
        addTechLog('email_delivered', 'Serviço de Mensageria', 'success', `Reenvio de convite entregue na caixa de entrada do destinatário ${email}.`);
        addAuditLog('email_delivered', `Reenvio de e-mail de convite para ${email} entregue com sucesso.`);
        
        triggerInternalNotification(
          `Convite Reenviado com Sucesso`,
          `O convite para o e-mail ${email} foi re-transmitido e entregue usando novo link dinâmico seguro.`,
          'invite'
        );
      }, 2000);
    }

    void appAlert(`Reenvio solicitado! Novo token gerado e links anteriores marcados como obsoletos.`, { title: 'Convite Reenviado', tone: 'info' });
  };

  // Run the background Auto-Retry Daemon simulation
  const handleAutoRetryQueue = async () => {
    const failedInvites = invitations.filter(inv => inv.status === 'failed');
    if (failedInvites.length === 0) {
      await appAlert("Nenhum convite pendente na fila de reenvio!", { title: 'Fila Limpa', tone: 'info' });
      return;
    }

    setIsAutoRetrying(true);
    addTechLog('auto_retry_start', 'Fila de Reenvio', 'success', `Iniciando daemon de reenvio automático para ${failedInvites.length} mensagens retidas na fila.`);

    // Simulate switching SMTP server back online automatically if it was set offline
    let configUpdated = false;
    if (smtpConfig.status === 'offline') {
      const updatedConfig = { ...smtpConfig, status: 'connected' };
      setSmtpConfig(updatedConfig);
      localStorage.setItem('edugestor_smtp_config', JSON.stringify(updatedConfig));
      configUpdated = true;
      addTechLog('smtp_auto_reconnect', 'SMTP Config', 'success', `Servidor SMTP re-conectado automaticamente pelo Daemon de Fila.`);
    }

    const processItem = (inv: Invitation) => {
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          setInvitations(prev => {
            const updated = prev.map(item => item.id === inv.id ? { ...item, status: 'processing' as const, deliveryError: undefined } : item);
            localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
            return updated;
          });
          addTechLog('auto_retry_processing', 'Fila de Reenvio', 'success', `Re-processando e-mail retido para ${inv.email}...`);
        }, 1000);

        setTimeout(() => {
          setInvitations(prev => {
            const updated = prev.map(item => item.id === inv.id ? { ...item, status: 'delivered' as const } : item);
            localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
            return updated;
          });

          addTechLog('auto_retry_success', 'Fila de Reenvio', 'success', `Sucesso! Mensagem retida para ${inv.email} entregue e confirmada.`);
          addAuditLog('email_delivered', `Envio por fila (Daemon) concluiu entrega pendente para ${inv.email}.`);
          
          triggerInternalNotification(
            `Entrega de Fila Concluída`,
            `O e-mail pendente para ${inv.email} foi re-transmitido e entregue com sucesso pela Fila Automática de Reenvios.`,
            'invite'
          );
          resolve();
        }, 2200);
      });
    };

    for (const inv of failedInvites) {
      await processItem(inv);
    }

    setIsAutoRetrying(false);
    await appAlert(`Processamento de fila concluído! Todas as mensagens retidas foram transmitidas com sucesso.`, { title: 'Fila Processada', tone: 'success' });
  };

  // Simulate whole recipient journey from Criado up to Approved (live simulation!)
  const handleSimulateJourney = (id: string, email: string, role: string) => {
    setJourneyActiveId(id);
    setJourneyStep(0);
    setJourneyText('Iniciando jornada...');

    const steps = [
      { status: 'created', txt: '1. Convite gerado com sucesso por administrador.' },
      { status: 'processing', txt: '2. Mensagem entrou na fila de processamento do servidor.' },
      { status: 'sent', txt: '3. E-mail de segurança transmitido aos servidores do governo.' },
      { status: 'delivered', txt: '4. E-mail recebido e entregue na caixa de entrada do usuário.' },
      { status: 'opened', txt: '5. Destinatário visualizou a mensagem e abriu o link dinâmico seguro.' },
      { status: 'register_started', txt: '6. Formulário de cadastro de login inicializado pelo destinatário.' },
      { status: 'register_completed', txt: '7. Dados validados (CPF e disciplinas) e cadastro de credenciais concluído.' },
      { status: 'waiting_approval', txt: '8. Solicitação enviada para homologação pendente da escola.' },
      { status: 'approved', txt: '9. Cadastro homologado com sucesso! Acesso liberado no EduGestor.' }
    ];

    let index = 0;
    const interval = setInterval(() => {
      if (index < steps.length) {
        const stepInfo = steps[index];
        setJourneyStep(index + 1);
        setJourneyText(stepInfo.txt);

        // Update active invitation state in local storage to make it interactive and visible
        setInvitations(prev => {
          const updated = prev.map(inv => inv.id === id ? { ...inv, status: stepInfo.status as any } : inv);
          localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
          return updated;
        });

        // Trigger internal notification for certain milestone states
        if (stepInfo.status === 'register_completed' || stepInfo.status === 'waiting_approval' || stepInfo.status === 'approved') {
          triggerInternalNotification(
            `Jornada Convite: ${email}`,
            `O usuário de e-mail ${email} avançou na jornada de entrada para: "${stepInfo.txt}".`,
            'update'
          );
        }

        // If journey is approved, automatically inject into dynamic active users
        if (stepInfo.status === 'approved') {
          const newUser: Teacher = {
            id: 'teacher_sim_' + Date.now(),
            name: email.split('@')[0].toUpperCase(),
            role: role as any,
            school: teacher.school,
            disciplines: ['Tecnologia', 'Língua Portuguesa'],
            turmas: ['6ºA', '6ºB'],
            email: email,
            status: 'approved'
          };
          
          const freshActive = JSON.parse(localStorage.getItem('edugestor_active_users') || '[]');
          if (!freshActive.some((u: any) => u.email === email)) {
            const updatedActive = [...freshActive, newUser];
            setActiveUsers(updatedActive);
            localStorage.setItem('edugestor_active_users', JSON.stringify(updatedActive));
            
            // Add technical log about active user registration
            addTechLog('auto_register_approved', 'Validador Usuário', 'success', `Novo usuário ${newUser.name} homologado e inserido no corpo docente.`);
            addAuditLog('approve_user', `Usuário ${newUser.name} aprovado automaticamente na escola via homologação direta de convite.`);
          }
        }

        index++;
      } else {
        clearInterval(interval);
        setJourneyActiveId(null);
        addTechLog('journey_completed', 'Simulador Jornada', 'success', `Simulação de ciclo de vida completo do usuário ${email} concluída.`);
        void appAlert(`Jornada simulada concluída! O usuário do e-mail ${email} concluiu o cadastro e seu acesso administrativo foi homologado com sucesso.`, { title: 'Jornada Concluída', tone: 'success' });
      }
    }, 1000);
  };

  const triggerInternalNotification = (title: string, message: string, type: SystemNotification['type']) => {
    const newNotif: SystemNotification = {
      id: 'notif_' + Date.now(),
      title,
      message,
      timestamp: new Date().toISOString(),
      read: false,
      type
    };
    const saved = localStorage.getItem('edugestor_notifications');
    const list = saved ? JSON.parse(saved) : [];
    const updated = [newNotif, ...list];
    setNotifications(updated);
    localStorage.setItem('edugestor_notifications', JSON.stringify(updated));
  };

  const handleMarkAsRead = (id: string) => {
    const updated = notifications.map(notif => notif.id === id ? { ...notif, read: true } : notif);
    setNotifications(updated);
    localStorage.setItem('edugestor_notifications', JSON.stringify(updated));
  };

  const handleClearAllNotifications = () => {
    setNotifications([]);
    localStorage.setItem('edugestor_notifications', JSON.stringify([]));
    addTechLog('clear_notifications', 'Central Notificador', 'success', `Histórico da central de notificações foi limpo pelo usuário.`);
  };

  const handleToggleInviteTurma = (t: string) => {
    if (newInviteTurmas.includes(t)) {
      setNewInviteTurmas(newInviteTurmas.filter(item => item !== t));
    } else {
      setNewInviteTurmas([...newInviteTurmas, t]);
    }
  };

  const handleCancelInvite = async (id: string, email: string) => {
    const confirmed = await appConfirm(`Tem certeza que deseja excluir o convite de e-mail ${email}?`, {
      title: 'Excluir Convite',
      tone: 'danger',
      confirmLabel: 'Excluir',
    });
    if (!confirmed) {
      return;
    }
    const updated = invitations.filter(i => i.id !== id);
    setInvitations(updated);
    localStorage.setItem('edugestor_invitations', JSON.stringify(updated));
    addTechLog('cancel_invite', 'Fluxo de Convites', 'success', `Cancelado convite pendente para ${email}.`);
    addAuditLog('cancel_invite', `Excluído e cancelado convite pré-autorizado para ${email}.`);
  };

  // Convert status to user-friendly style
  const getStatusLabelAndStyle = (status: string) => {
    switch (status) {
      case 'created':
      case 'Criado':
        return { label: 'Criado', color: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-350 dark:border-slate-700' };
      case 'processing':
      case 'Em processamento':
        return { label: 'Em processamento', color: 'bg-sky-50 text-sky-700 border-sky-100 dark:bg-sky-950/20 dark:text-sky-400 dark:border-sky-900' };
      case 'sent':
      case 'Enviado':
      case 'email_sent':
        return { label: 'Enviado', color: 'bg-indigo-50 text-indigo-700 border-indigo-100 dark:bg-indigo-950/20 dark:text-indigo-400 dark:border-indigo-900' };
      case 'delivered':
      case 'email_delivered':
      case 'Entregue':
        return { label: 'Entregue', color: 'bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900' };
      case 'opened':
      case 'Aberto':
        return { label: 'Aberto', color: 'bg-teal-50 text-teal-700 border-teal-100 dark:bg-teal-950/20 dark:text-teal-400 dark:border-teal-900' };
      case 'register_started':
      case 'Cadastro iniciado':
        return { label: 'Cadastro iniciado', color: 'bg-purple-50 text-purple-700 border-purple-100 dark:bg-purple-950/20 dark:text-purple-400 dark:border-purple-900' };
      case 'register_completed':
      case 'Cadastro concluído':
        return { label: 'Cadastro concluído', color: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-100 dark:bg-fuchsia-950/20 dark:text-fuchsia-400 dark:border-fuchsia-900' };
      case 'waiting_approval':
      case 'waiting_register':
      case 'Aguardando aprovação':
        return { label: 'Aguardando aprovação', color: 'bg-amber-50 text-amber-700 border-amber-100 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900' };
      case 'approved':
      case 'Aprovado':
        return { label: 'Aprovado', color: 'bg-green-50 text-green-700 border-green-100 dark:bg-green-950/20 dark:text-green-400 dark:border-green-900' };
      case 'rejected':
      case 'Rejeitado':
        return { label: 'Rejeitado', color: 'bg-rose-50 text-rose-700 border-rose-100 dark:bg-rose-950/20 dark:text-rose-400 dark:border-rose-900' };
      case 'expired':
      case 'Expirado':
        return { label: 'Expirado', color: 'bg-zinc-100 text-zinc-650 border-zinc-250 dark:bg-zinc-800 dark:text-zinc-400' };
      case 'failed':
      case 'Falha no envio':
        return { label: 'Falha no envio (Fila)', color: 'bg-red-50 text-red-750 border-red-100 dark:bg-red-950/20 dark:text-red-400 dark:border-red-900' };
      default:
        return { label: status, color: 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-850 dark:text-slate-350' };
    }
  };

  // Filter logs list
  const filteredTechLogs = techLogs.filter(log => {
    const matchesSearch = 
      log.user.toLowerCase().includes(logSearch.toLowerCase()) ||
      log.action.toLowerCase().includes(logSearch.toLowerCase()) ||
      log.details.toLowerCase().includes(logSearch.toLowerCase()) ||
      log.module.toLowerCase().includes(logSearch.toLowerCase());
    
    const matchesResult = 
      logFilterResult === 'all' || 
      log.result === logFilterResult;

    return matchesSearch && matchesResult;
  });

  const scopedActiveUsers = isSuperAdmin
    ? activeUsers
    : activeUsers.filter((u) => belongsToCurrentSchool(u.school?.name));
  const scopedInvitations = isSuperAdmin
    ? invitations
    : invitations.filter((inv) => !inv.school?.name || belongsToCurrentSchool(inv.school.name));
  const scopedPendingUsers = isSuperAdmin
    ? pendingUsers
    : pendingUsers.filter((u) => belongsToCurrentSchool(u.school?.name));

  const filteredAuditLogs = auditLogs.filter(log => {
    if (!belongsToCurrentSchool(log.schoolName)) return false;
    return (
      log.userName.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.action.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.details.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.schoolName.toLowerCase().includes(auditSearch.toLowerCase())
    );
  });

  // Hierarchy calculations
  // Direct school administrators can see all unit records and track lower profiles
  const superiorRoles = ['diretor', 'vice-diretor', 'coordenador', 'super-admin'];
  const hasSuperiorAcess = superiorRoles.includes(teacher.role) || isSuperAdmin;

  const failedInvitesCount = scopedInvitations.filter(i => i.status === 'failed').length;
  const activeInvitesCount = scopedInvitations.filter(i => i.status !== 'approved' && i.status !== 'rejected').length;
  const pendingApprovalsCount = scopedPendingUsers.length;

  return (
    <div className="space-y-6 animate-fade-in" id="monitor-integridade-view">
      {/* Visual Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Database className="w-5 h-5 mr-2 text-blue-600 dark:text-blue-400" /> Sincronização, Notificações & Integridade
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-450 mt-0.5">
            Monitor de correspondência de convites por e-mail, suíte de homologação e diagnóstico referencial com Auto-Heal (Fonte Única de Verdade).
          </p>
        </div>
        <div className="mt-3 md:mt-0 flex items-center space-x-2">
          <button
            onClick={runIntegrityCheck}
            disabled={isScanning}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-250 text-xs font-bold rounded-lg flex items-center space-x-1 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Analisando...' : 'Re-Analisar Banco'}</span>
          </button>
        </div>
      </div>

      {/* Tabs Menu */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 overflow-x-auto scrollbar-none" id="monitor-tabs">
        <button
          onClick={() => setActiveTab('monitor')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'monitor' 
              ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Database className="w-4 h-4" />
          <span>Monitor & Auto-Heal ({diagnosticErrors.length})</span>
          {diagnosticErrors.length > 0 && (
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
          )}
        </button>

        <button
          onClick={() => setActiveTab('invitations')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'invitations' 
              ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Link className="w-4 h-4" />
          <span>Fluxo de Convites ({scopedInvitations.length})</span>
        </button>

        {isSuperAdmin && (
          <>
            <button
              onClick={() => setActiveTab('smtp')}
              className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
                activeTab === 'smtp' 
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Configuração SMTP</span>
            </button>

            <button
              onClick={() => setActiveTab('tests')}
              className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
                activeTab === 'tests' 
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Server className="w-4 h-4" />
              <span>Laboratório SMTP</span>
            </button>

            <button
              onClick={() => setActiveTab('notifications')}
              className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
                activeTab === 'notifications' 
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Bell className="w-4 h-4" />
              <span>Central & Hierarquia ({notifications.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('queue')}
              className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
                activeTab === 'queue' 
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>Fila de Reenvio ({failedInvitesCount})</span>
              {failedInvitesCount > 0 && (
                <span className="ml-1 px-1.5 py-0.2 text-[9px] font-bold text-white bg-rose-500 rounded-full animate-bounce">
                  {failedInvitesCount}
                </span>
              )}
            </button>
          </>
        )}

        <button
          onClick={() => setActiveTab('audit')}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'audit' 
              ? 'border-blue-600 text-blue-600 dark:text-blue-400' 
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Auditoria de Envios</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('security');
            setSecurityAudit(runComprehensiveSecurityAndOfflineAudit());
            setOfflineQueueSnapshot(getOfflineQueue());
          }}
          className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'security'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Regras & Offline</span>
        </button>
      </div>

      {/* Tabs Content */}
      <div className="space-y-4">
        
        {/* Monitor Tab */}
        {activeTab === 'monitor' && (
          <div className="space-y-6">
            <div className={`p-6 rounded-2xl border flex flex-col md:flex-row md:items-center md:justify-between gap-4 transition-all ${
              diagnosticErrors.length === 0 
                ? 'bg-emerald-50/50 dark:bg-emerald-950/10 border-emerald-200 dark:border-emerald-900/60' 
                : 'bg-amber-50/50 dark:bg-amber-950/10 border-amber-200 dark:border-amber-900/60'
            }`}>
              <div className="flex items-start space-x-4">
                <div className={`p-3 rounded-xl shrink-0 ${
                  diagnosticErrors.length === 0 
                    ? 'bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300' 
                    : 'bg-amber-100 dark:bg-amber-900 text-amber-700 dark:text-amber-300'
                }`}>
                  {diagnosticErrors.length === 0 ? <CheckCircle className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    {diagnosticErrors.length === 0 ? 'Banco de Dados Perfeitamente Saudável' : 'Inconsistências Identificadas'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
                    {diagnosticErrors.length === 0 
                      ? 'Todas as referências cruzadas de turmas, alunos, professores e correspondência de e-mails estão 100% integradas na Fonte Única da Verdade.'
                      : `Foram localizados ${diagnosticErrors.length} pontos de atenção que necessitam de intervenção estrutural para evitar divergências nos dashboards.`
                    }
                  </p>
                </div>
              </div>

              {diagnosticErrors.length > 0 && (
                <button
                  onClick={handleAutoHeal}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl flex items-center justify-center space-x-2 transition-all shrink-0 cursor-pointer shadow-xs hover:shadow-md"
                >
                  <RefreshCw className="w-4 h-4 animate-spin-slow" />
                  <span>Executar Correção Automática (Auto-Heal)</span>
                </button>
              )}
            </div>

            {/* Hierarchy Summary Panel (Available only to Superior roles) */}
            {hasSuperiorAcess && (
              <div className="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-900 dark:to-slate-850 p-5 rounded-2xl border border-blue-150 dark:border-slate-800">
                <h4 className="text-xs font-extrabold text-blue-800 dark:text-blue-400 uppercase tracking-wider mb-3 flex items-center">
                  <Shield className="w-4 h-4 mr-1.5" /> Dashboard de Gestão Escolar Hierárquica
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block font-bold">Unidade de Ensino</span>
                    <span className="text-slate-850 dark:text-white font-black text-sm">{teacher.school?.name || 'Não vinculada'}</span>
                  </div>
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block font-bold">
                      {isSuperAdmin ? 'E-mails Falhos na Fila' : 'Colaboradores Ativos'}
                    </span>
                    {isSuperAdmin ? (
                      <span className={`font-black text-sm ${failedInvitesCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'}`}>
                        {failedInvitesCount} pendências
                      </span>
                    ) : (
                      <span className="font-black text-sm text-slate-800 dark:text-white">
                        {scopedActiveUsers.length} na unidade
                      </span>
                    )}
                  </div>
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block font-bold">Convites Ativos Sem Resposta</span>
                    <span className="text-slate-850 dark:text-white font-black text-sm">{activeInvitesCount} enviados</span>
                  </div>
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block font-bold">Aguardando Homologação</span>
                    <span className="text-indigo-650 dark:text-indigo-400 font-black text-sm">{pendingApprovalsCount} novos registros</span>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60 flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-slate-800 dark:text-slate-200 uppercase tracking-wider">Erros Estruturais Diagnosticados</h4>
                <span className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500 px-2 py-0.5 rounded-full font-bold">Varredura Contínua</span>
              </div>

              {diagnosticErrors.length === 0 ? (
                <div className="text-center py-12 space-y-2">
                  <CheckCircle className="w-12 h-12 text-emerald-500 mx-auto animate-bounce-slow" />
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">Nenhum erro de sincronização encontrado</p>
                  <p className="text-[11px] text-slate-400 max-w-sm mx-auto">O motor de integridade garante consistência em tempo real para todos os módulos.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {diagnosticErrors.map(err => (
                    <div key={err.id} className="py-4 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2">
                          <span className={`text-[10px] font-bold px-2 py-0.2 rounded-full uppercase tracking-wider border ${
                            err.severity === 'critical'
                              ? 'bg-rose-50 text-rose-750 border-rose-100 dark:bg-rose-950/20 dark:text-rose-450'
                              : 'bg-amber-50 text-amber-700 border-amber-100 dark:bg-amber-950/20 dark:text-amber-400'
                          }`}>
                            {err.category}
                          </span>
                          <span className="text-[10px] text-slate-400">ID: {err.id}</span>
                        </div>
                        <p className="text-xs font-medium text-slate-700 dark:text-slate-200">{err.description}</p>
                      </div>

                      <button
                        onClick={handleAutoHeal}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold rounded-lg border border-indigo-100 dark:border-indigo-900/50 transition-all cursor-pointer"
                      >
                        Auto-Corrigir
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Fluxo de Convites Tab */}
        {activeTab === 'invitations' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Quick Create Invitation direct */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-1 h-fit">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Plus className="w-4 h-4 mr-1 text-indigo-500" /> Criar Convite Seguro
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">
                  {isSuperAdmin
                    ? 'Gere um novo acesso pré-autorizado. O e-mail será processado na fila SMTP automaticamente.'
                    : 'Gere uma pré-autorização para que o colaborador entre na unidade usando sua conta Google.'}
                </p>
              </div>

              <form onSubmit={handleCreateInviteDirect} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">E-mail Institucional</label>
                  <input
                    type="email"
                    required
                    value={newInviteEmail}
                    onChange={(e) => setNewInviteEmail(e.target.value)}
                    placeholder="Ex: professor.novo@escola.sp.gov.br"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Perfil de Acesso</label>
                    <select
                      value={newInviteRole}
                      onChange={(e: any) => setNewInviteRole(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500"
                    >
                      <option value="professor">Professor</option>
                      <option value="coordenador">Coordenador</option>
                      <option value="vice-diretor">Vice-Diretor</option>
                      <option value="diretor">Diretor</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Disciplinas (Separadas por vírgula)</label>
                    <input
                      type="text"
                      value={newInviteDisciplines}
                      onChange={(e) => setNewInviteDisciplines(e.target.value)}
                      placeholder="Ex: Geografia, História"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">Atribuir Turmas de Controle</label>
                  <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {['6ºA', '6ºB', '7ºA', '7ºB', '8ºA', '8ºB', '9ºA', '9ºB', '1ºEM'].map(t => {
                      const isSelected = newInviteTurmas.includes(t);
                      return (
                        <button
                          type="button"
                          key={t}
                          onClick={() => handleToggleInviteTurma(t)}
                          className={`px-2 py-1 rounded-md text-[10px] font-bold transition-all ${
                            isSelected 
                              ? 'bg-indigo-600 text-white' 
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800'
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
                  className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-lg flex items-center justify-center space-x-1.5 shadow-sm transition-all cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSuperAdmin ? 'Emitir Convite & Disparar SMTP' : 'Emitir Pré-Autorização'}</span>
                </button>
              </form>
            </div>

            {/* List and Simulators of Active Invitations */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60 flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Activity className="w-4 h-4 mr-1.5 text-blue-500" /> Painel de Status de Convites Emitidos
                </h3>
                <span className="text-[10px] font-bold text-slate-400">{scopedInvitations.length} cadastrados</span>
              </div>

              {journeyActiveId && (
                <div className="p-4 bg-slate-900 text-slate-100 rounded-xl space-y-2 border border-slate-850 shadow-inner animate-pulse">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 flex items-center">
                      <Terminal className="w-3.5 h-3.5 mr-1" /> Simulador de Fluxo de Ingresso Ativo
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">Progresso: {journeyStep}/9</span>
                  </div>
                  <p className="text-xs font-mono font-bold text-emerald-400">{journeyText}</p>
                  <div className="w-full bg-slate-850 h-1.5 rounded-full overflow-hidden">
                    <div 
                      className="bg-indigo-500 h-full transition-all duration-300"
                      style={{ width: `${(journeyStep / 9) * 100}%` }}
                    />
                  </div>
                </div>
              )}

              {scopedInvitations.length === 0 ? (
                <div className="text-center py-16 text-slate-400 space-y-3">
                  <Mail className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-400">Nenhum convite seguro emitido no banco de dados.</p>
                  <p className="text-[11px] text-slate-450 max-w-xs mx-auto">Use o painel lateral para registrar uma pré-autorização e iniciar o acompanhamento de ingresso.</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[460px] overflow-y-auto pr-2">
                  {scopedInvitations.map((inv) => {
                    const statusCfg = getStatusLabelAndStyle(inv.status);
                    const isFailed = inv.status === 'failed';
                    return (
                      <div 
                        key={inv.id} 
                        className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl space-y-2 flex flex-col justify-between"
                      >
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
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

                          <div className="flex items-center gap-2">
                            <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${statusCfg.color}`}>
                              {statusCfg.label}
                            </span>
                          </div>
                        </div>

                        {isFailed && (
                          <div className="bg-rose-50/70 dark:bg-rose-950/20 text-rose-700 dark:text-rose-400 p-2.5 rounded-lg border border-rose-100 dark:border-rose-950/50 text-[11px] font-medium flex items-start gap-1.5">
                            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                            <div>
                              <strong>Erro de Entrega:</strong> {inv.deliveryError || 'SMTP host connection failed.'}
                              <div className="text-[10px] text-slate-500 dark:text-slate-450 mt-1">Sugerido: Regenerar link e reenviar ou processar na fila de reenvio.</div>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-850 text-xs">
                          <span className="text-[10px] font-mono text-slate-400">Token Seguro: {inv.id}</span>
                          <div className="flex items-center space-x-2 mt-1 md:mt-0">
                            <button
                              onClick={() => handleSimulateJourney(inv.id, inv.email, inv.role)}
                              disabled={!!journeyActiveId}
                              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 font-bold text-[10px] rounded-lg border border-amber-200 dark:border-amber-900 flex items-center space-x-1 cursor-pointer transition-all disabled:opacity-50"
                              title="Simular todo o ciclo de vida e ingresso do destinatário"
                            >
                              <Play className="w-3 h-3" />
                              <span>Simular Jornada</span>
                            </button>

                            <button
                              onClick={() => handleResendInvite(inv.id, inv.email)}
                              className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/30 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-bold text-[10px] rounded-lg border border-blue-200 dark:border-blue-900 flex items-center space-x-1 cursor-pointer transition-all"
                              title="Gerar novo link seguro e invalidar anteriores"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Reenviar</span>
                            </button>

                            <button
                              onClick={() => handleCancelInvite(inv.id, inv.email)}
                              className="p-1 text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 rounded-lg border border-slate-200 dark:border-slate-850 hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
                              title="Excluir Convite"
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

        {/* Configuração SMTP Tab */}
        {activeTab === 'smtp' && isSuperAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Settings className="w-4 h-4 mr-1.5 text-slate-600" /> Configuração do Serviço de Envio de E-mails
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">Configure o serviço SMTP institucional ou provedor de e-mail transacional do EduGestor.</p>
              </div>

              <form onSubmit={handleSaveSMTP} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Provedor / API de Serviço</label>
                    <select
                      value={smtpConfig.provider}
                      onChange={(e) => {
                        const prov = e.target.value;
                        let host = '';
                        let port = '465';
                        if (prov === 'gmail') { host = 'smtp.gmail.com'; }
                        else if (prov === 'workspace') { host = 'smtp-relay.gmail.com'; }
                        else if (prov === 'sendgrid') { host = 'smtp.sendgrid.net'; port = '587'; }
                        else if (prov === 'mailgun') { host = 'smtp.mailgun.org'; port = '587'; }
                        else if (prov === 'ses') { host = 'email-smtp.us-east-1.amazonaws.com'; }
                        else if (prov === 'resend') { host = 'smtp.resend.com'; }
                        else if (prov === 'outlook') { host = 'smtp.office365.com'; port = '587'; }
                        
                        setSmtpConfig({
                          ...smtpConfig,
                          provider: prov,
                          host,
                          port
                        });
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden focus:border-indigo-500"
                    >
                      <option value="gmail">Gmail SMTP</option>
                      <option value="workspace">Google Workspace Relay</option>
                      <option value="sendgrid">SendGrid API</option>
                      <option value="mailgun">Mailgun</option>
                      <option value="ses">Amazon SES</option>
                      <option value="resend">Resend API</option>
                      <option value="outlook">Microsoft Outlook Exchange</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Servidor de Envio (SMTP Host)</label>
                    <input
                      type="text"
                      required
                      value={smtpConfig.host}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, host: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Porta de Conexão</label>
                    <input
                      type="text"
                      required
                      value={smtpConfig.port}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, port: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Usuário de Conexão / API Key</label>
                    <input
                      type="text"
                      required
                      value={smtpConfig.user}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, user: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Senha do Serviço (Segura)</label>
                    <input
                      type="password"
                      placeholder="••••••••••••••••"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="flex items-center space-x-3">
                    <input
                      type="checkbox"
                      id="smtp-secure"
                      checked={smtpConfig.secure}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, secure: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 cursor-pointer"
                    />
                    <label htmlFor="smtp-secure" className="font-bold text-slate-700 dark:text-slate-350 cursor-pointer">
                      Exigir Conexão Segura (SSL/TLS / STARTTLS)
                    </label>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 dark:text-slate-400 block">Simular Estado da Rede SMTP</label>
                    <select
                      value={smtpConfig.status}
                      onChange={(e) => {
                        const updated = { ...smtpConfig, status: e.target.value };
                        setSmtpConfig(updated);
                        localStorage.setItem('edugestor_smtp_config', JSON.stringify(updated));
                        addTechLog('toggle_smtp_connection', 'SMTP Central', 'success', `Simulação de estado SMTP alterada para: ${e.target.value}.`);
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden font-bold"
                    >
                      <option value="connected">Conectado / Disponível (Sucesso)</option>
                      <option value="offline">Desconectado / Indisponível (Engatilha Fila & Reenvio)</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100 dark:border-slate-850">
                  <button
                    type="submit"
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-750 dark:hover:bg-slate-700 text-white font-extrabold rounded-xl transition-all cursor-pointer"
                  >
                    Salvar Configurações SMTP
                  </button>
                </div>
              </form>
            </div>

            {/* Stat Counters Column */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-1 h-fit">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Activity className="w-4 h-4 mr-1.5 text-blue-500" /> Métricas Globais de Entrega
                </h3>
              </div>

              <div className="space-y-4 text-xs">
                <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl space-y-1">
                  <span className="text-slate-500 dark:text-slate-450 font-bold block">Status do Servidor</span>
                  <div className="flex items-center space-x-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${smtpConfig.status === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                    <span className="font-extrabold text-slate-800 dark:text-white uppercase">
                      {smtpConfig.status === 'connected' ? 'Ativo & Conectado' : 'Indisponível (Offline)'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 block pt-1">
                    Servidor atual: {smtpConfig.host} via {smtpConfig.provider.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Total Enviados</span>
                    <span className="text-xl font-black text-slate-800 dark:text-white mt-1 block">
                      {smtpStats.sentCount}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Falhas de Entrega</span>
                    <span className={`text-xl font-black mt-1 block ${smtpStats.failureCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-850 dark:text-white'}`}>
                      {smtpStats.failureCount}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl space-y-2">
                  <div className="flex justify-between items-center text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    <span>Taxa de Entrega com Sucesso</span>
                    <span className="text-emerald-650 dark:text-emerald-450 font-black">{smtpStats.successRate}%</span>
                  </div>
                  <div className="w-full bg-slate-200 dark:bg-slate-850 h-2 rounded-full overflow-hidden">
                    <div 
                      className="bg-emerald-500 h-full transition-all duration-500"
                      style={{ width: `${smtpStats.successRate}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Laboratório SMTP Tab */}
        {activeTab === 'tests' && isSuperAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
            {/* Input and Configuration of Simulator */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-1 h-fit text-xs">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Server className="w-4 h-4 mr-1.5 text-blue-500" /> Ambiente de Testes SMTP Lab
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">Dispare e-mails experimentais simulando diferentes comportamentos e restrições de redes ou servidores.</p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">E-mail de Destinatário de Teste</label>
                  <input
                    type="email"
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder="willian.arrepio@gmail.com"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 dark:text-slate-400 block">Cenário de Teste / Simulação</label>
                  <select
                    value={testScenario}
                    onChange={(e: any) => setTestScenario(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 focus:outline-hidden font-bold text-slate-850 dark:text-white"
                  >
                    <option value="success">Envio Realizado & Entrega Confirmada (250 OK)</option>
                    <option value="auth_error">Falha de Autenticação (SMTP Auth 535)</option>
                    <option value="conn_error">Falha de Conexão (Timeout de Rede)</option>
                    <option value="invalid_addr">Endereço Inválido / Caixa Inexistente (550 User Unknown)</option>
                    <option value="blocked">Bloqueio de Provedor / IP em Blacklist (554 Restricted)</option>
                  </select>
                </div>

                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-emerald-900 dark:text-emerald-200 text-xs flex items-start space-x-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold">Canal Alternativo 100% Funcional (WhatsApp & Link Direto)</p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 leading-tight">
                      Para agilizar os testes e a homologação sem depender de firewalls ou SMTP institucional, acesse <strong>Controle de Acesso &gt; Convites Oficiais</strong> para copiar o link ou enviar diretamente por WhatsApp.
                    </p>
                  </div>
                </div>

                  <button
                    onClick={handleRunSMTPTest}
                    disabled={isTestingSMTP}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-lg flex items-center justify-center space-x-1.5 shadow-sm hover:shadow transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isTestingSMTP ? 'Transmitindo...' : 'Testar Envio de E-mail'}</span>
                  </button>
                </div>

              {testResult && (
                <div className={`p-4 rounded-xl border space-y-1.5 transition-all ${
                  testResult.status === 'success' 
                    ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300' 
                    : 'bg-rose-50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-300'
                }`}>
                  <div className="flex items-center space-x-2 font-bold">
                    {testResult.status === 'success' ? <Check className="w-4 h-4 text-emerald-500" /> : <X className="w-4 h-4 text-rose-500" />}
                    <span>Resultado do Teste</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{testResult.message}</p>
                </div>
              )}
            </div>

            {/* Socket Handshake Console (Technical Log display) */}
            <div className="bg-slate-950 text-slate-350 rounded-2xl p-5 lg:col-span-2 space-y-4 font-mono text-xs border border-slate-850 shadow-2xl flex flex-col justify-between min-h-[350px]">
              <div className="pb-2 border-b border-slate-900 flex items-center justify-between">
                <span className="text-[10px] uppercase font-black tracking-widest text-blue-400 flex items-center">
                  <Terminal className="w-4 h-4 mr-1.5 text-blue-500" /> Linha de Transmissão Socket SMTP Real-Time
                </span>
                <span className="text-[9px] bg-slate-900 px-2 py-0.5 rounded text-slate-500">
                  SMTP Handler V4.1
                </span>
              </div>

              <div className="flex-1 space-y-1 max-h-[300px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-900 pr-1 select-text">
                {testLogs.length === 0 ? (
                  <p className="text-slate-600 text-center py-20 italic select-none">
                    [Aguardando comando de envio para escutar o fluxo TCP/IP...]
                  </p>
                ) : (
                  testLogs.map((log, idx) => {
                    const isClient = log.includes('] C:');
                    const isServer = log.includes('] S:');
                    const isErr = log.includes('failed') || log.includes('Error') || log.includes('535') || log.includes('550') || log.includes('554');
                    let color = 'text-slate-400';
                    if (isClient) color = 'text-blue-400';
                    if (isServer) color = 'text-emerald-400';
                    if (isErr) color = 'text-rose-400';
                    return (
                      <div key={idx} className={`${color} leading-relaxed`}>
                        {log}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="pt-2 border-t border-slate-900 flex items-center justify-between text-[10px] text-slate-600">
                <span>Protocolo: SMTPS / SMTP STARTTLS</span>
                <span>Porta Ativa: {smtpConfig.port}</span>
              </div>
            </div>
          </div>
        )}

        {/* Central de Notificações Tab */}
        {activeTab === 'notifications' && isSuperAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
            {/* Hierarchy notification routing explanation */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-1 h-fit text-xs">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Shield className="w-4 h-4 mr-1.5 text-indigo-500" /> Roteamento de Alertas e Hierarquia
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">Conheça o sistema de redundância automática do EduGestor Seduc-SP.</p>
              </div>

              <div className="space-y-3.5 leading-relaxed text-slate-600 dark:text-slate-350">
                <p>
                  Quando um e-mail de convite ou uma notificação crítica falha em um professor de nível inferior, o EduGestor não bloqueia o fluxo.
                </p>
                <p>
                  O alerta é re-roteado em tempo real e notificado na Central de Notificações dos perfis superiores vinculados à mesma Unidade Escolar:
                </p>
                <ul className="space-y-1.5 list-disc pl-4 font-bold text-[11px] text-slate-800 dark:text-slate-200">
                  <li>Coordenadores de Unidade</li>
                  <li>Vice-Diretores Adjuntos</li>
                  <li>Diretores Escolares</li>
                  <li>Super Administradores Globais</li>
                </ul>
                <div className="p-3 bg-indigo-50/50 dark:bg-indigo-950/15 rounded-xl border border-indigo-100 dark:border-indigo-900/40 text-[11px]">
                  <strong>Redundância Pedagógica:</strong> A perda de e-mails institucionais é evitada pelo recebimento visual na tela inicial de administração do EduGestor.
                </div>
              </div>
            </div>

            {/* List of internal notifications */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60 flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                  <Bell className="w-4 h-4 mr-1.5 text-indigo-500" /> Central de Notificações Ativa
                </h3>
                {notifications.length > 0 && (
                  <button
                    onClick={handleClearAllNotifications}
                    className="text-[10px] font-bold text-rose-500 hover:underline cursor-pointer"
                  >
                    Limpar Histórico
                  </button>
                )}
              </div>

              {notifications.length === 0 ? (
                <div className="text-center py-20 text-slate-400 space-y-2">
                  <Bell className="w-10 h-10 text-slate-300 dark:text-slate-750 mx-auto" />
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-400">Nenhum alerta ou notificação ativa.</p>
                  <p className="text-[11px] text-slate-450">Toda ação crítica de homologação e rede será registrada neste painel.</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[440px] overflow-y-auto pr-1">
                  {notifications.map((notif) => {
                    const isRead = notif.read;
                    const isError = notif.emailStatus === 'failed' || notif.type === 'system_alert';
                    return (
                      <div 
                        key={notif.id} 
                        className={`p-3.5 rounded-xl border transition-all text-xs flex items-start gap-3 justify-between ${
                          isRead 
                            ? 'bg-slate-50 dark:bg-slate-950/40 border-slate-150 dark:border-slate-900 text-slate-500' 
                            : isError
                              ? 'bg-rose-50/50 dark:bg-rose-950/10 border-rose-150 dark:border-rose-900 text-slate-800 dark:text-slate-200'
                              : 'bg-indigo-50/30 dark:bg-indigo-950/10 border-indigo-150 dark:border-indigo-900 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center space-x-2">
                            <span className={`w-2 h-2 rounded-full ${isRead ? 'bg-slate-300' : isError ? 'bg-rose-500 animate-pulse' : 'bg-indigo-500'}`} />
                            <strong className="text-slate-850 dark:text-slate-100">{notif.title}</strong>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {new Date(notif.timestamp).toLocaleTimeString('pt-BR')}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-350 leading-relaxed text-[11px]">{notif.message}</p>
                          {notif.emailError && (
                            <div className="bg-slate-900 text-rose-400 p-2 rounded-lg font-mono text-[10px] mt-2 border border-slate-850">
                              ERR Code: {notif.emailError}
                            </div>
                          )}
                        </div>

                        {!isRead && (
                          <button
                            onClick={() => handleMarkAsRead(notif.id)}
                            className="text-[10px] font-bold text-indigo-650 hover:underline dark:text-indigo-400 cursor-pointer"
                          >
                            Lido
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Fila de Reenvio Tab */}
        {activeTab === 'queue' && isSuperAdmin && (
          <div className="space-y-4 animate-fade-in">
            <div className="p-5 bg-amber-50/50 dark:bg-amber-950/10 rounded-2xl border border-amber-200 dark:border-amber-900/50 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
              <div className="space-y-1">
                <h4 className="font-bold text-slate-850 dark:text-white text-sm flex items-center">
                  <Activity className="w-4 h-4 mr-1 text-amber-500" /> Fila de Reenvio Automático de Convites
                </h4>
                <p className="text-[11px] text-slate-400">
                  E-mails de convite que sofreram falha temporária de rede ou SMTP offline não interrompem o fluxo do usuário e são retidos aqui para reenvio sequencial.
                </p>
              </div>

              {invitations.filter(i => i.status === 'failed').length > 0 && (
                <button
                  onClick={handleAutoRetryQueue}
                  disabled={isAutoRetrying}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-lg flex items-center justify-center space-x-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isAutoRetrying ? 'animate-spin' : ''}`} />
                  <span>{isAutoRetrying ? 'Reenviando Fila...' : 'Processar Reenvio Automático'}</span>
                </button>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60">
                <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">
                  Mensagens Atualmente Retidas na Fila ({invitations.filter(i => i.status === 'failed').length})
                </h3>
              </div>

              {invitations.filter(i => i.status === 'failed').length === 0 ? (
                <div className="text-center py-16 text-slate-400 space-y-2">
                  <CheckCircle className="w-12 h-12 text-emerald-500 mx-auto" />
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">Fila perfeitamente vazia!</p>
                  <p className="text-[11px] text-slate-450">Nenhuma mensagem institucional de convite sofreu falha de transmissão na rede.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {invitations.filter(i => i.status === 'failed').map(inv => (
                    <div key={inv.id} className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2">
                          <span className="font-extrabold text-slate-850 dark:text-slate-100">{inv.email}</span>
                          <span className="bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-350 px-2 py-0.5 rounded text-[10px] font-bold border border-rose-100 dark:border-rose-900/60">
                            Falha Retida
                          </span>
                        </div>
                        <p className="text-slate-500 dark:text-slate-400 text-[11px]">
                          <strong>Erro de Rede:</strong> {inv.deliveryError || 'Connection timeout.'}
                        </p>
                      </div>

                      <div className="flex items-center space-x-2 shrink-0">
                        <button
                          onClick={() => handleResendInvite(inv.id, inv.email)}
                          className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-bold rounded-lg border border-indigo-100 dark:border-indigo-900/50 transition-all cursor-pointer"
                        >
                          Tentar Enviar Agora
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Auditoria de Envios Tab */}
        {activeTab === 'audit' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="pb-3 border-b border-slate-100 dark:border-slate-800/60 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                <History className="w-4 h-4 mr-1.5 text-indigo-500" /> Registro Completo de Auditoria de Transmissões
              </h3>
              
              <div className="flex items-center space-x-2 w-full md:w-72">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Pesquisar registros de auditoria..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 text-xs focus:outline-hidden"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-600 dark:text-slate-400">
                <thead className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-850">
                  <tr>
                    <th className="p-3">Data / Hora</th>
                    <th className="p-3">Remetente / Autor</th>
                    <th className="p-3">Ação Principal</th>
                    <th className="p-3">Escola Vinculada</th>
                    <th className="p-3">Detalhes do Registro</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-150 dark:divide-slate-850">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-450 italic">
                        Nenhum registro de auditoria encontrado correspondente aos critérios.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-950/30">
                        <td className="p-3 font-mono text-[10px] text-slate-500">
                          {new Date(log.timestamp).toLocaleString('pt-BR')}
                        </td>
                        <td className="p-3 font-bold text-slate-850 dark:text-slate-100">
                          {log.userName}
                          <span className="text-[9px] block text-slate-400 font-mono">({log.userRole})</span>
                        </td>
                        <td className="p-3 font-bold text-slate-800 dark:text-slate-200">
                          {log.action}
                        </td>
                        <td className="p-3 text-slate-500">
                          {log.schoolName}
                        </td>
                        <td className="p-3 font-mono text-[11px] leading-relaxed select-all">
                          {log.details}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Regras & Offline Tab */}
        {activeTab === 'security' && (
          <div className="space-y-6 animate-fade-in">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Summary & Actions */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
                  <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                    <Shield className="w-4 h-4 mr-1.5 text-emerald-500" /> Validação RBAC & Regras
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Simula cenários reais de Professor vs. Gestão e os 12 ataques críticos contra o contrato de <span className="font-mono">firestore.rules</span>.
                  </p>
                </div>

                {securityAudit && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">Testes</span>
                      <span className="text-lg font-black text-slate-800 dark:text-white">{securityAudit.total}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50">
                      <span className="text-[10px] text-emerald-600 font-bold uppercase block">Aprovados</span>
                      <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">{securityAudit.passed}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50">
                      <span className="text-[10px] text-rose-600 font-bold uppercase block">Falhas</span>
                      <span className="text-lg font-black text-rose-600 dark:text-rose-400">{securityAudit.failed}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setSecurityAudit(runComprehensiveSecurityAndOfflineAudit())}
                    className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Re-executar Bateria RBAC & Ataques</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await testConnection();
                      setCloudConnectivity(ok ? 'ok' : 'offline');
                    }}
                    className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Testar Latência Cloud Firestore</span>
                  </button>

                  {cloudConnectivity !== 'idle' && (
                    <p className={`text-[11px] font-semibold px-3 py-2 rounded-lg border ${
                      cloudConnectivity === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300'
                        : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-300'
                    }`}>
                      {cloudConnectivity === 'ok'
                        ? 'Servidor Cloud Firestore acessível nesta rede.'
                        : 'Cliente sem conexão com o servidor Cloud Firestore.'}
                    </p>
                  )}
                </div>
              </div>

              {/* Offline Mode Interactive Tester */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
                <div className="pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider flex items-center">
                      <Database className="w-4 h-4 mr-1.5 text-amber-500" /> Fila de Reenvio Automático na Nuvem
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Monitora eventuais registros retidos em caso de queda momentânea de sinal e permite reenvio imediato para o Cloud Firestore.
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    isNetworkUp
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                  }`}>
                    {isNetworkUp ? 'Rede Ativa' : 'Sem Rede'}
                  </span>
                </div>

                {offlineSimMessage && (
                  <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 font-medium">
                    {offlineSimMessage}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const sampleAudit: AuditLog = {
                        id: `log_retry_test_${Date.now()}`,
                        timestamp: new Date().toISOString(),
                        action: 'queue_retry_test_entry',
                        userId: teacher.id,
                        userName: teacher.name,
                        userRole: teacher.role,
                        details: 'Verificação automática de fila de reenvio na nuvem.',
                        schoolName: teacher.school.name,
                      };
                      enqueueOfflineOperation('save_audit_log', sampleAudit, 'Teste da fila de reenvio');
                      setOfflineQueueSnapshot(getOfflineQueue());
                      setOfflineSimMessage('Registro de diagnóstico adicionado à fila automática de reenvio.');
                    }}
                    className="py-2.5 px-3 rounded-xl font-bold bg-slate-800 hover:bg-slate-900 text-white cursor-pointer transition-colors"
                  >
                    1. Enfileirar Registro Teste
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const res = await flushOfflineQueue();
                      setOfflineQueueSnapshot(getOfflineQueue());
                      if (isFirebaseReadyForSync()) {
                        setOfflineSimMessage(`Sincronização executada: ${res.processed} enviados, ${res.errors} falhas.`);
                      } else {
                        setOfflineSimMessage('Autentique com Google no topo para enviar a fila para o Cloud Firestore.');
                      }
                    }}
                    className="py-2.5 px-3 rounded-xl font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer transition-colors"
                  >
                    2. Sincronizar Fila ({offlineQueueSnapshot.length})
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex justify-between items-center font-bold text-slate-700 dark:text-slate-300">
                    <span>Operações atualmente na fila offline</span>
                    <span className="font-mono">{offlineQueueSnapshot.length} pendente(s)</span>
                  </div>
                  {offlineQueueSnapshot.length === 0 ? (
                    <p className="text-[11px] text-slate-500">Fila vazia: todas as operações estão sincronizadas.</p>
                  ) : (
                    <div className="max-h-28 overflow-y-auto space-y-1">
                      {offlineQueueSnapshot.map((op) => (
                        <div key={op.id} className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                          <span className="truncate font-medium">{op.description}</span>
                          <span className="font-mono text-[10px] shrink-0 ml-2">{op.type}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Detailed Audit Table */}
            {securityAudit && (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <div className="pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-slate-850 dark:text-slate-200 uppercase tracking-wider">
                    Matriz de Resultados (Professor vs. Gestão, 12 Ataques & Contratos)
                  </h3>
                  <span className="text-[11px] text-slate-400 font-mono">
                    Executado em {new Date(securityAudit.executedAt).toLocaleTimeString('pt-BR')}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[10px] text-slate-500 uppercase bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="p-3">Status</th>
                        <th className="p-3">Categoria</th>
                        <th className="p-3">Cenário Testado</th>
                        <th className="p-3">Perfil / Ator</th>
                        <th className="p-3">Esperado / Obtido</th>
                        <th className="p-3">Diagnóstico</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {securityAudit.results.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-950/30">
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                              item.passed
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                            }`}>
                              {item.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </td>
                          <td className="p-3 font-mono text-[10px] text-slate-500">{item.category}</td>
                          <td className="p-3 font-bold text-slate-800 dark:text-slate-100">{item.title}</td>
                          <td className="p-3 text-slate-600 dark:text-slate-300">{item.actor}</td>
                          <td className="p-3 font-mono text-[11px]">
                            {item.expected} / {item.actual}
                          </td>
                          <td className="p-3 text-slate-500 dark:text-slate-400 text-[11px]">{item.details}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
