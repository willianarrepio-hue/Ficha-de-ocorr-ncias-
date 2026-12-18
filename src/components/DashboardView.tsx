import React, { useState, useEffect, useMemo } from 'react';
import { Student, Teacher, SystemNotification } from '../types';
import {
  Users,
  AlertTriangle,
  CheckCircle,
  TrendingUp,
  Clock,
  School,
  Award,
  ArrowRight,
  Bell,
  ShieldAlert,
  Sparkles,
  UserCheck,
  RefreshCw
} from 'lucide-react';
import type { RbacSyncDiagnostics } from '../firebase';
import { calculateStudentDropoutRisk } from '../utils/pedagogicalIntelligence';
import { isManagementProfile } from '../utils/navigationConfig';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import StudentAvatar from './StudentAvatar';

interface DashboardViewProps {
  students: Student[];
  teacher: Teacher;
  setView: (view: string) => void;
  setSelectedStudent: (student: Student | null) => void;
  hasInitialRemoteStudentsLoad?: boolean;
  remoteStudentsError?: string | null;
  rbacDiagnostics?: RbacSyncDiagnostics | null;
  isRepairingSync?: boolean;
  onRepairAccessSync?: () => Promise<void> | void;
}

export default function DashboardView({
  students,
  teacher,
  setView,
  setSelectedStudent,
  hasInitialRemoteStudentsLoad = false,
  remoteStudentsError = null,
  rbacDiagnostics = null,
  isRepairingSync = false,
  onRepairAccessSync,
}: DashboardViewProps) {
  const [unreadNotifs, setUnreadNotifs] = useState<SystemNotification[]>([]);

  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com';
  const isManagement = isManagementProfile(teacher);

  useEffect(() => {
    const saved = localStorage.getItem('edugestor_notifications');
    if (saved) {
      const all = JSON.parse(saved) as SystemNotification[];
      const filtered = all.filter((n) => {
        if (n.read) return false;
        const isSmtpOrHierarchyAlert =
          n.type === 'system_alert' ||
          n.emailStatus === 'failed' ||
          n.targetRole === 'super-admin' ||
          /smtp|hierarquia|fila de reenvio|blacklist|550|535|554/i.test(
            `${n.title || ''} ${n.message || ''}`
          );
        if (!isSuperAdmin && isSmtpOrHierarchyAlert) {
          return false;
        }
        return true;
      });
      setUnreadNotifs(filtered);
    }
  }, [isSuperAdmin]);

  const activeStudents = useMemo(
    () => students.filter(isStudentActiveInTurma),
    [students]
  );

  const totalStudents = activeStudents.length;

  const allEvents = useMemo(
    () =>
      activeStudents
        .flatMap((s) =>
          (s.timeline || [])
            .filter((e) => !e.deleted)
            .map((e) => ({ ...e, studentName: s.name, student: s }))
        )
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [activeStudents]
  );

  const occurrences = allEvents.filter(
    (e) => e.eventType === 'ocorrencia' || e.category === 'Ocorrência'
  );
  const recentOccurrencesCount = occurrences.length;

  const studentsRealizando = activeStudents.filter((s) => s.platformStatus === 'sim').length;
  const studentsNaoRealizando = activeStudents.filter((s) => s.platformStatus === 'nao').length;
  const studentsParcial = activeStudents.filter((s) => s.platformStatus === 'parcial').length;

  const pendingPlatformCounts = {
    tarefaSp: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('tarefaSp')).length,
    matific: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('matific')).length,
    redacaoPaulista: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('redacaoPaulista')).length,
    leiaSp: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('leiaSp')).length,
    alura: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('alura')).length,
    speak: activeStudents.filter((s) => s.platformStatus !== 'sim' && s.pendingPlatforms?.includes('speak')).length
  };
  const totalPendingFlags = Object.values(pendingPlatformCounts).reduce((a, b) => a + b, 0);

  const averageAttendance =
    totalStudents > 0
      ? (activeStudents.reduce((acc, s) => acc + s.attendanceRate, 0) / totalStudents).toFixed(1)
      : '0';

  // Radar de Risco de Evasão & Busca Ativa
  const studentsAtRisk = useMemo(() => {
    return activeStudents
      .map((student) => ({
        student,
        risk: calculateStudentDropoutRisk(student)
      }))
      .filter((item) => item.risk.level !== 'low')
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [activeStudents]);

  const highRiskCount = studentsAtRisk.filter((i) => i.risk.level === 'high').length;

  const bestLeiaSp = [...activeStudents].sort((a, b) => b.metrics.leiaSp - a.metrics.leiaSp)[0];
  const bestMatific = [...activeStudents].sort((a, b) => b.metrics.matific - a.metrics.matific)[0];
  const bestRedacaoPaulista = [...activeStudents].sort(
    (a, b) => (b.metrics.redacaoPaulista || 0) - (a.metrics.redacaoPaulista || 0)
  )[0];
  const bestSpeak = [...activeStudents].sort((a, b) => (b.metrics.speak || 0) - (a.metrics.speak || 0))[0];

  const handleOpenBuscaAtivaForStudent = (student: Student) => {
    setSelectedStudent(student);
    setView('registro-rapido');
  };

  const assignedTurmas =
    rbacDiagnostics?.turmas && rbacDiagnostics.turmas.length > 0
      ? rbacDiagnostics.turmas
      : teacher.turmas || [];
  const activeCloudSchoolName = rbacDiagnostics?.schoolName || teacher.school.name;
  const syncDiagnosticError = rbacDiagnostics?.error || remoteStudentsError || null;
  const showProfessorAccessDiagnostics =
    !isManagement &&
    !isSuperAdmin &&
    !teacher.independentSchool &&
    Boolean(
      syncDiagnosticError ||
        (hasInitialRemoteStudentsLoad && totalStudents === 0)
    );

  return (
    <div className="space-y-5 sm:space-y-6" id="dashboard-view">
      {/* Clean Hero Header Banner (no pill tags, crisp typography) */}
      <div
        className="bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 dark:from-indigo-950 dark:to-slate-900 text-white rounded-2xl p-5 sm:p-7 shadow-sm relative overflow-hidden"
        id="welcome-banner"
      >
        <div className="relative z-10 max-w-2xl">
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-100/90">
            {teacher.school.name} · Acompanhamento Pedagógico
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold mt-1.5 tracking-tight">
            Olá, {teacher.name}
          </h1>
          <p className="text-blue-100 mt-1.5 text-xs sm:text-sm leading-relaxed">
            Acompanhe frequência, adesão às plataformas e lance observações diárias em poucos toques.
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => setView('registro-rapido')}
              className="min-h-[44px] bg-white text-indigo-700 hover:bg-slate-100 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl transition-colors cursor-pointer shadow-xs flex items-center gap-1.5"
              id="btn-fast-obs"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Novo Lançamento Rápido</span>
            </button>
            <button
              type="button"
              onClick={() => setView('alunos')}
              className="min-h-[44px] bg-white/10 hover:bg-white/20 text-white border border-white/20 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5"
              id="btn-ask-ai"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Prontuários dos Alunos</span>
            </button>
          </div>
        </div>
        <div className="absolute right-0 bottom-0 top-0 w-1/3 opacity-10 pointer-events-none hidden md:block">
          <School className="w-full h-full p-6 text-white" />
        </div>
      </div>

      {/* Real-time Notifications Strip (Somente gestão escolar e sem alertas SMTP para não-SuperAdmin) */}
      {isManagement && unreadNotifs.length > 0 && (
        <div
          className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 rounded-2xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 shadow-xs"
          id="dashboard-notif-bar"
        >
          <div className="flex items-start gap-3 text-xs">
            <div className="p-2 bg-amber-100 dark:bg-amber-900 text-amber-700 dark:text-amber-300 rounded-xl shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-bold text-slate-900 dark:text-white">
                {unreadNotifs.length} alerta{unreadNotifs.length > 1 ? 's' : ''} na central
              </h4>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5 font-medium">
                {unreadNotifs[0].title}: {unreadNotifs[0].message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setView('monitor-integridade')}
            className="min-h-[40px] text-xs font-bold bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 px-3.5 py-2 rounded-xl flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
          >
            <span>Ver na Central</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Professor Session Access Diagnostics & 1-Click Cloud Sync Repair */}
      {showProfessorAccessDiagnostics && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xs ${
            syncDiagnosticError
              ? 'bg-rose-50 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/80'
              : 'bg-amber-50 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/80'
          }`}
          id="professor-access-diagnostics"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2 rounded-xl shrink-0 ${
                syncDiagnosticError
                  ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300'
                  : 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
              }`}
            >
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0 text-xs">
              <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                {syncDiagnosticError
                  ? 'Falha na sincronização das suas turmas e prontuários'
                  : assignedTurmas.length > 0
                    ? 'Turmas atribuídas sem prontuários carregados neste dispositivo'
                    : 'Nenhuma turma vinculada na nuvem até o momento'}
              </h3>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                Unidade: <strong>{activeCloudSchoolName}</strong>
                {' · '}
                Turmas na nuvem (<span className="font-mono tabular-nums">{assignedTurmas.length}</span>):{' '}
                <strong>{assignedTurmas.length > 0 ? assignedTurmas.join(', ') : 'Nenhuma atribuída'}</strong>
              </p>
              {syncDiagnosticError ? (
                <p className="text-rose-700 dark:text-rose-300 font-medium break-words">
                  Detalhe técnico: {syncDiagnosticError}
                </p>
              ) : (
                <p className="text-slate-600 dark:text-slate-400">
                  {assignedTurmas.length > 0
                    ? 'Clique no botão ao lado para revalidar suas permissões e baixar os prontuários das suas turmas.'
                    : 'Se a Direção já atribuiu suas turmas, clique ao lado para buscar a atualização na nuvem.'}
                </p>
              )}
            </div>
          </div>

          {onRepairAccessSync && (
            <button
              type="button"
              disabled={isRepairingSync}
              onClick={() => void onRepairAccessSync()}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 dark:text-slate-900 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${isRepairingSync ? 'animate-spin' : ''}`} />
              <span>{isRepairingSync ? 'Sincronizando...' : 'Sincronizar Turmas e Prontuários'}</span>
            </button>
          )}
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" id="stats-grid">
        <button
          type="button"
          onClick={() => setView('alunos')}
          className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center gap-3.5 shadow-xs hover:shadow-md hover:border-blue-400 dark:hover:border-blue-500 transition-all cursor-pointer text-left"
        >
          <div className="p-2.5 sm:p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl text-blue-600 dark:text-blue-400 shrink-0">
            <Users className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-bold truncate">
              Total de Alunos
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-0.5 leading-none font-mono tabular-nums">
              {totalStudents}
            </h3>
            <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold mt-1 inline-block">
              Ver prontuários →
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setView('registro-rapido')}
          className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center gap-3.5 shadow-xs hover:shadow-md hover:border-rose-400 dark:hover:border-rose-500 transition-all cursor-pointer text-left"
        >
          <div className="p-2.5 sm:p-3 bg-rose-50 dark:bg-rose-950/40 rounded-xl text-rose-600 dark:text-rose-400 shrink-0">
            <AlertTriangle className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-bold truncate">
              Ocorrências
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-0.5 leading-none font-mono tabular-nums">
              {recentOccurrencesCount}
            </h3>
            <span className="text-[10px] text-rose-600 dark:text-rose-400 font-semibold mt-1 inline-block">
              Registrar agora →
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setView('alunos')}
          className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center gap-3.5 shadow-xs hover:shadow-md hover:border-emerald-400 dark:hover:border-emerald-500 transition-all cursor-pointer text-left"
        >
          <div className="p-2.5 sm:p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl text-emerald-600 dark:text-emerald-400 shrink-0">
            <CheckCircle className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-bold truncate">
              Plataformas Ativas
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-0.5 leading-none font-mono tabular-nums">
              {studentsRealizando} <span className="text-xs font-semibold text-slate-400">/ {totalStudents}</span>
            </h3>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-1 truncate font-mono tabular-nums">
              Parcial: {studentsParcial} · Pendente: {studentsNaoRealizando}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setView('alunos')}
          className="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center gap-3.5 shadow-xs hover:shadow-md hover:border-indigo-400 dark:hover:border-indigo-500 transition-all cursor-pointer text-left"
        >
          <div className="p-2.5 sm:p-3 bg-indigo-50 dark:bg-indigo-950/40 rounded-xl text-indigo-600 dark:text-indigo-400 shrink-0">
            <TrendingUp className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-bold truncate">
              Frequência Média
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-0.5 leading-none font-mono tabular-nums">
              {averageAttendance}%
            </h3>
            <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 inline-block">
              {studentsAtRisk.length} em atenção →
            </span>
          </div>
        </button>
      </div>

      {/* Radar de Risco de Evasão & Busca Ativa (Actionable Panel) */}
      <section
        id="dropout-risk-radar"
        className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 sm:p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-700">
          <div className="flex items-start gap-2.5">
            <div
              className={`p-2 rounded-xl shrink-0 ${
                highRiskCount > 0
                  ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                Radar de Risco de Evasão & Busca Ativa
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Identificação automática por frequência abaixo de 85%, faltas seguidas registradas e baixa adesão digital.
              </p>
            </div>
          </div>

          <span className="text-xs font-bold font-mono tabular-nums text-slate-600 dark:text-slate-300 self-start sm:self-center">
            {studentsAtRisk.length} estudante(s) em monitoramento
          </span>
        </div>

        {studentsAtRisk.length === 0 ? (
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 flex items-center gap-3 text-xs text-emerald-800 dark:text-emerald-300">
            <UserCheck className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="font-semibold">
              Nenhum estudante em alerta de evasão ou faltas seguidas no momento.
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {studentsAtRisk.slice(0, 6).map(({ student, risk }) => (
              <div
                key={student.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <StudentAvatar student={student} size="md" />
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                        {student.name}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {student.turma} · Freq. {student.attendanceRate}%
                      </p>
                    </div>
                  </div>

                  {/* Accessible Risk Tag: Icon + Text + Color */}
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg border shrink-0 whitespace-nowrap ${
                      risk.level === 'high'
                        ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                        : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span>{risk.label}</span>
                  </span>
                </div>

                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  {risk.reasons.slice(0, 2).map((reason, idx) => (
                    <li key={idx}>• {reason}</li>
                  ))}
                </ul>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStudent(student);
                      setView('alunos');
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
                  >
                    Abrir Prontuário
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenBuscaAtivaForStudent(student)}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors"
                  >
                    Registrar Busca Ativa
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Timeline */}
        <div
          className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 sm:p-5 space-y-4 shadow-xs"
          id="recent-activities"
        >
          <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                Linha do Tempo Recente
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Últimos registros pedagógicos efetuados nas turmas
              </p>
            </div>
            <button
              type="button"
              onClick={() => setView('alunos')}
              className="text-blue-600 dark:text-blue-400 hover:underline text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>Ver Alunos</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
            {allEvents.slice(0, 6).map((event, idx) => (
              <div
                key={event.id || idx}
                className="flex items-start gap-3 p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors"
              >
                <div
                  className={`mt-0.5 px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                    event.category === 'Ocorrência'
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400'
                      : event.category === 'Aprendizagem'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                        : event.category === 'Conselho de Classe'
                          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {event.category}
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStudent(event.student);
                        setView('alunos');
                      }}
                      className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {event.studentName}
                    </button>
                    <span className="text-slate-400 font-mono">
                      {event.student.turma} · {event.date}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                    {event.text}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Seduc Platforms Metrics */}
        <div
          className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 sm:p-5 space-y-4 shadow-xs"
          id="platform-metrics"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Plataformas da Secretaria
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Média de engajamento do bimestre
            </p>
          </div>

          <div className="space-y-3.5">
            {[
              {
                label: 'Alura (Programação)',
                color: 'bg-blue-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + s.metrics.alura, 0) / totalStudents).toFixed(0) : 0}%`,
                pct: totalStudents ? students.reduce((acc, s) => acc + s.metrics.alura, 0) / totalStudents : 0
              },
              {
                label: 'Leia SP (Leitura)',
                color: 'bg-emerald-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + s.metrics.leiaSp, 0) / totalStudents).toFixed(1) : 0} livros`,
                pct: totalStudents ? Math.min(100, (students.reduce((acc, s) => acc + s.metrics.leiaSp, 0) / totalStudents / 10) * 100) : 0
              },
              {
                label: 'Tarefa SP (Exercícios)',
                color: 'bg-purple-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + s.metrics.tarefaSp, 0) / totalStudents).toFixed(0) : 0}%`,
                pct: totalStudents ? students.reduce((acc, s) => acc + s.metrics.tarefaSp, 0) / totalStudents : 0
              },
              {
                label: 'Matific (Matemática)',
                color: 'bg-amber-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + s.metrics.matific, 0) / totalStudents).toFixed(0) : 0}%`,
                pct: totalStudents ? students.reduce((acc, s) => acc + s.metrics.matific, 0) / totalStudents : 0
              },
              {
                label: 'Redação Paulista',
                color: 'bg-rose-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + (s.metrics.redacaoPaulista || 0), 0) / totalStudents).toFixed(1) : 0} red.`,
                pct: totalStudents ? Math.min(100, (students.reduce((acc, s) => acc + (s.metrics.redacaoPaulista || 0), 0) / totalStudents / 5) * 100) : 0
              },
              {
                label: 'Speak (Inglês)',
                color: 'bg-teal-500',
                val: `${totalStudents ? (students.reduce((acc, s) => acc + (s.metrics.speak || 0), 0) / totalStudents).toFixed(0) : 0}%`,
                pct: totalStudents ? students.reduce((acc, s) => acc + (s.metrics.speak || 0), 0) / totalStudents : 0
              }
            ].map((item) => (
              <div key={item.label} className="space-y-1">
                <div className="flex justify-between text-xs font-medium">
                  <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                  <span className="text-slate-900 dark:text-white font-semibold font-mono tabular-nums">
                    {item.val}
                  </span>
                </div>
                <div className="w-full bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                  <div
                    className={`${item.color} h-full rounded-full transition-all duration-500`}
                    style={{ width: `${Math.min(100, Math.max(0, item.pct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
            <h3 className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
              <Award className="w-4 h-4 text-amber-500" /> Destaques Digitais
            </h3>
            {bestLeiaSp && (
              <p className="text-slate-600 dark:text-slate-400">
                <strong>Leia SP:</strong> {bestLeiaSp.name} ({bestLeiaSp.metrics.leiaSp} livros)
              </p>
            )}
            {bestMatific && (
              <p className="text-slate-600 dark:text-slate-400">
                <strong>Matific:</strong> {bestMatific.name} ({bestMatific.metrics.matific}%)
              </p>
            )}
            {bestRedacaoPaulista && (
              <p className="text-slate-600 dark:text-slate-400">
                <strong>Redação Paulista:</strong> {bestRedacaoPaulista.name} ({bestRedacaoPaulista.metrics.redacaoPaulista || 0})
              </p>
            )}
            {bestSpeak && (
              <p className="text-slate-600 dark:text-slate-400">
                <strong>Speak:</strong> {bestSpeak.name} ({bestSpeak.metrics.speak || 0}%)
              </p>
            )}
          </div>

          {(studentsNaoRealizando > 0 || studentsParcial > 0 || totalPendingFlags > 0) && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-800 dark:text-slate-200 text-xs flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-500" /> Pendências por Plataforma
                </h3>
                <button
                  type="button"
                  onClick={() => setView('alunos')}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Abrir Prontuários →
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="p-2 bg-rose-50/80 dark:bg-rose-950/30 rounded-lg border border-rose-200 dark:border-rose-900/40">
                  <span className="font-semibold text-rose-800 dark:text-rose-300 block">Tarefas SP</span>
                  <span className="font-bold text-rose-700 dark:text-rose-200 font-mono tabular-nums">
                    {pendingPlatformCounts.tarefaSp} pend.
                  </span>
                </div>
                <div className="p-2 bg-amber-50/80 dark:bg-amber-950/30 rounded-lg border border-amber-200 dark:border-amber-900/40">
                  <span className="font-semibold text-amber-800 dark:text-amber-300 block">Matific</span>
                  <span className="font-bold text-amber-700 dark:text-amber-200 font-mono tabular-nums">
                    {pendingPlatformCounts.matific} pend.
                  </span>
                </div>
                <div className="p-2 bg-indigo-50/80 dark:bg-indigo-950/30 rounded-lg border border-indigo-200 dark:border-indigo-900/40">
                  <span className="font-semibold text-indigo-800 dark:text-indigo-300 block">Redação Paulista</span>
                  <span className="font-bold text-indigo-700 dark:text-indigo-200 font-mono tabular-nums">
                    {pendingPlatformCounts.redacaoPaulista} pend.
                  </span>
                </div>
                <div className="p-2 bg-emerald-50/80 dark:bg-emerald-950/30 rounded-lg border border-emerald-200 dark:border-emerald-900/40">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300 block">Leia SP</span>
                  <span className="font-bold text-emerald-700 dark:text-emerald-200 font-mono tabular-nums">
                    {pendingPlatformCounts.leiaSp} pend.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
