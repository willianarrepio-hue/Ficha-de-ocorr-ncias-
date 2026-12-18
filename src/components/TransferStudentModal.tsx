import React, { useState } from 'react';
import { Student, Teacher, StudentTransferRecord, TimelineEvent } from '../types';
import { recordAuditLog } from '../firebase';
import { 
  ArrowRightLeft, 
  Building2, 
  RotateCcw, 
  X, 
  AlertCircle, 
  CheckCircle2, 
  School, 
  Calendar, 
  FileText,
  ShieldCheck
} from 'lucide-react';
import { appAlert } from '../utils/appDialogs';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';

interface TransferStudentModalProps {
  student: Student;
  isOpen: boolean;
  onClose: () => void;
  onTransferSuccess: (updatedStudent: Student) => void;
  teacher: Teacher;
  availableTurmas: string[];
}

export default function TransferStudentModal({
  student,
  isOpen,
  onClose,
  onTransferSuccess,
  teacher,
  availableTurmas
}: TransferStudentModalProps) {
  const isArchived = !isStudentActiveInTurma(student);

  const [activeTab, setActiveTab] = useState<'remanejamento' | 'transferencia' | 'reativacao'>(
    isArchived ? 'reativacao' : 'remanejamento'
  );

  // Remanejamento form
  const [newTurma, setNewTurma] = useState<string>(() => {
    return availableTurmas.find(t => t !== student.turma) || availableTurmas[0] || '6ºB';
  });
  const [remanejamentoType, setRemanejamentoType] = useState<'remanejamento_turma' | 'reclassificacao'>('remanejamento_turma');
  const [remanejamentoJustification, setRemanejamentoJustification] = useState<string>('');

  // Transferência de escola form
  const [destinationSchool, setDestinationSchool] = useState<string>('');
  const [transferSchoolJustification, setTransferSchoolJustification] = useState<string>('');

  // Reativação form
  const [reactivationTurma, setReactivationTurma] = useState<string>(student.turma || availableTurmas[0] || '6ºA');
  const [reactivationJustification, setReactivationJustification] = useState<string>('Retorno do estudante à unidade escolar.');

  if (!isOpen) return null;

  // Handle Remanejamento / Reclassificação
  const handleConfirmRemanejamento = (e: React.FormEvent) => {
    e.preventDefault();
    if (!remanejamentoJustification.trim()) {
      void appAlert('Por favor, informe a justificativa do remanejamento/reclassificação.', { title: 'Justificativa Obrigatória', tone: 'warning' });
      return;
    }

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const transferRecord: StudentTransferRecord = {
      id: 'transf_' + Date.now(),
      date: dateStr,
      type: remanejamentoType,
      fromTurma: student.turma,
      toTurma: newTurma,
      justification: remanejamentoJustification.trim(),
      processedBy: teacher.name,
      processedById: teacher.id
    };

    const actionTitle = remanejamentoType === 'reclassificacao' 
      ? 'RECLASSIFICAÇÃO DE SÉRIE / ANO' 
      : 'REMANEJAMENTO DE TURMA';

    const timelineEvent: TimelineEvent = {
      id: 'event_transf_' + Date.now(),
      date: dateStr,
      time: timeStr,
      category: 'Intervenção',
      eventType: 'registro_diario',
      text: `[${actionTitle}] Estudante movimentado da turma ${student.turma} para a turma ${newTurma}. Motivo: ${remanejamentoJustification.trim()}`,
      pedagogicalJustification: `Procedimento de remanejamento formal homologado pela equipe gestora (${teacher.name}).`,
      createdBy: teacher.name,
      createdById: teacher.id,
      createdAt: now.toISOString()
    };

    const updatedStudent: Student = {
      ...student,
      turma: newTurma,
      transferHistory: [...(student.transferHistory || []), transferRecord],
      timeline: [timelineEvent, ...(student.timeline || [])]
    };

    recordAuditLog({
      action: 'transfer_student_turma',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `${actionTitle}: ${student.name} transferido de ${student.turma} para ${newTurma}. Motivo: ${remanejamentoJustification}`,
      schoolName: teacher.school.name
    });

    onTransferSuccess(updatedStudent);
    void appAlert(`Estudante remanejado com sucesso para a turma ${newTurma}! Todos os registros anteriores foram preservados.`, { title: 'Remanejamento Concluído', tone: 'success' });
    onClose();
  };

  // Handle Transferência de Escola (Arquivamento)
  const handleConfirmTransferSchool = (e: React.FormEvent) => {
    e.preventDefault();
    if (!destinationSchool.trim()) {
      void appAlert('Por favor, informe a escola ou cidade de destino.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }
    if (!transferSchoolJustification.trim()) {
      void appAlert('Por favor, informe a justificativa da transferência escolar.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const transferRecord: StudentTransferRecord = {
      id: 'transf_school_' + Date.now(),
      date: dateStr,
      type: 'transferencia_escola',
      fromTurma: student.turma,
      destinationSchool: destinationSchool.trim(),
      justification: transferSchoolJustification.trim(),
      processedBy: teacher.name,
      processedById: teacher.id
    };

    const timelineEvent: TimelineEvent = {
      id: 'event_school_transf_' + Date.now(),
      date: dateStr,
      time: timeStr,
      category: 'Intervenção',
      eventType: 'registro_diario',
      text: `[TRANSFERÊNCIA DE ESCOLA] Prontuário arquivado. Estudante transferido para: ${destinationSchool.trim()}. Motivo: ${transferSchoolJustification.trim()}`,
      pedagogicalJustification: `Emissão de transferência escolar e arquivamento seguro de prontuário por ${teacher.name}.`,
      createdBy: teacher.name,
      createdById: teacher.id,
      createdAt: now.toISOString()
    };

    const updatedStudent: Student = {
      ...student,
      status: 'transferred_school',
      archivedAt: now.toISOString(),
      archivedReason: transferSchoolJustification.trim(),
      destinationSchool: destinationSchool.trim(),
      transferHistory: [...(student.transferHistory || []), transferRecord],
      timeline: [timelineEvent, ...(student.timeline || [])]
    };

    recordAuditLog({
      action: 'transfer_student_school',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Transferência de escola arquivada para ${student.name} (Destino: ${destinationSchool}). Histórico preservado.`,
      schoolName: teacher.school.name
    });

    onTransferSuccess(updatedStudent);
    void appAlert(`Transferência registrada com sucesso. O cadastro de ${student.name} foi arquivado com todo o histórico intacto e poderá ser reativado se o aluno retornar.`, { title: 'Transferência Registrada', tone: 'success' });
    onClose();
  };

  // Handle Reativação de Aluno Arquivado
  const handleConfirmReactivation = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const transferRecord: StudentTransferRecord = {
      id: 'transf_reactivate_' + Date.now(),
      date: dateStr,
      type: 'reativacao',
      fromTurma: student.turma,
      toTurma: reactivationTurma,
      justification: reactivationJustification.trim(),
      processedBy: teacher.name,
      processedById: teacher.id
    };

    const timelineEvent: TimelineEvent = {
      id: 'event_reactivate_' + Date.now(),
      date: dateStr,
      time: timeStr,
      category: 'Intervenção',
      eventType: 'registro_diario',
      text: `[REATIVAÇÃO DE MATRÍCULA] Estudante reingressou na unidade escolar e foi enturmado na turma ${reactivationTurma}. Motivo: ${reactivationJustification.trim()}`,
      pedagogicalJustification: `Reativação de prontuário e retorno homologado por ${teacher.name}. Todos os registros pedagógicos anteriores foram reincorporados.`,
      createdBy: teacher.name,
      createdById: teacher.id,
      createdAt: now.toISOString()
    };

    const updatedStudent: Student = {
      ...student,
      status: 'active',
      sedSituation: 'Ativo',
      turma: reactivationTurma,
      archivedAt: undefined,
      archivedReason: undefined,
      destinationSchool: undefined,
      transferHistory: [...(student.transferHistory || []), transferRecord],
      timeline: [timelineEvent, ...(student.timeline || [])]
    };

    onTransferSuccess(updatedStudent);
    void appAlert(`Aluno ${student.name} reativado com sucesso na turma ${reactivationTurma}! Todo o prontuário histórico foi reativado.`, { title: 'Matrícula Reativada', tone: 'success' });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <ArrowRightLeft className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Movimentação & Transferência do Estudante
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aluno: <strong className="text-slate-700 dark:text-slate-200">{student.name}</strong> • RA: {student.ra}
            </p>
          </div>
        </div>

        {/* Tab Selection */}
        <div className="grid grid-cols-2 gap-2 mb-5">
          {!isArchived ? (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('remanejamento')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'remanejamento'
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-300 dark:border-blue-800 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800/40 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>Remanejar Turma / Série</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('transferencia')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'transferencia'
                    ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-300 dark:border-amber-800 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800/40 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <Building2 className="w-4 h-4" />
                <span>Transferir de Escola</span>
              </button>
            </>
          ) : (
            <div className="col-span-2 p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
              <span className="font-semibold">
                {student.status === 'transferred_school'
                  ? 'Status Atual: Arquivado por Transferência'
                  : 'Status Atual: Arquivado / Fora da Turma Ativa'}
              </span>
              <span className="text-[10px] bg-amber-200/60 dark:bg-amber-900/60 px-2 py-0.5 rounded font-mono">
                {student.destinationSchool
                  ? `Destino: ${student.destinationSchool}`
                  : student.sedSituation
                    ? `SED: ${student.sedSituation}`
                    : 'Arquivo Permanente'}
              </span>
            </div>
          )}
        </div>

        {/* Tab 1: Remanejamento de Turma */}
        {activeTab === 'remanejamento' && !isArchived && (
          <form onSubmit={handleConfirmRemanejamento} className="space-y-4">
            <div className="p-3 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 rounded-xl text-xs text-blue-900 dark:text-blue-300 leading-relaxed">
              <p className="font-semibold mb-1">Preservação do Histórico Institucional:</p>
              Ao remanejar, o aluno passa a integrar a nova sala, mas todos os registros, notas e ocorrências de sua turma anterior permanecem salvos e identificados no prontuário.
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Turma Atual
                </label>
                <input
                  type="text"
                  disabled
                  value={student.turma}
                  className="w-full bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nova Turma / Série
                </label>
                <select
                  value={newTurma}
                  onChange={(e) => setNewTurma(e.target.value)}
                  className="w-full bg-white dark:bg-slate-800 border border-blue-400 dark:border-blue-600 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  {availableTurmas.map(t => (
                    <option key={t} value={t} disabled={t === student.turma}>
                      {t} {t === student.turma ? '(Atual)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Tipo de Movimentação
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRemanejamentoType('remanejamento_turma')}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                    remanejamentoType === 'remanejamento_turma'
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Remanejamento de Turma
                </button>
                <button
                  type="button"
                  onClick={() => setRemanejamentoType('reclassificacao')}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                    remanejamentoType === 'reclassificacao'
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Reclassificação de Série
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Justificativa Pedagógica / Administrativa *
              </label>
              <textarea
                rows={3}
                required
                value={remanejamentoJustification}
                onChange={(e) => setRemanejamentoJustification(e.target.value)}
                placeholder="Ex: Adaptação de horário, recomendação do conselho de classe, reclassificação por rendimento..."
                className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirmar Remanejamento</span>
              </button>
            </div>
          </form>
        )}

        {/* Tab 2: Transferência de Escola (Arquivamento) */}
        {activeTab === 'transferencia' && !isArchived && (
          <form onSubmit={handleConfirmTransferSchool} className="space-y-4">
            <div className="p-3 bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <p className="font-semibold mb-1">Arquivamento Seguro com Possibilidade de Retorno:</p>
              O estudante será arquivado da listagem ativa da escola. Se ele regressar no mesmo ano ou no futuro, seu prontuário completo poderá ser reativado com 1 clique pela coordenação.
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Escola ou Rede de Destino *
              </label>
              <input
                type="text"
                required
                value={destinationSchool}
                onChange={(e) => setDestinationSchool(e.target.value)}
                placeholder="Ex: E.E. Rodrigues Alves, Rede Municipal, Outro Estado..."
                className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Motivo da Transferência / Observações *
              </label>
              <textarea
                rows={3}
                required
                value={transferSchoolJustification}
                onChange={(e) => setTransferSchoolJustification(e.target.value)}
                placeholder="Ex: Mudança de residência da família, solicitação formal dos responsáveis via SED..."
                className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Building2 className="w-4 h-4" />
                <span>Efetivar Transferência & Arquivar</span>
              </button>
            </div>
          </form>
        )}

        {/* Tab 3: Reativação de Aluno Arquivado */}
        {(activeTab === 'reativacao' || isArchived) && (
          <form onSubmit={handleConfirmReactivation} className="space-y-4">
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
              <p className="font-semibold mb-1 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Reativação de Matrícula na Escola
              </p>
              Ao reativar, todo o histórico acumulado do aluno nesta escola (prontuários, pareceres, engajamento e ocorrências) volta a ficar ativo para os novos professores da turma atribuída.
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Turma de Reingresso
              </label>
              <select
                value={reactivationTurma}
                onChange={(e) => setReactivationTurma(e.target.value)}
                className="w-full bg-white dark:bg-slate-800 border border-emerald-400 dark:border-emerald-600 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                {availableTurmas.map(t => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Despacho / Justificativa da Reativação
              </label>
              <textarea
                rows={3}
                value={reactivationJustification}
                onChange={(e) => setReactivationJustification(e.target.value)}
                placeholder="Ex: Aluno reingressou na escola após retorno da família..."
                className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reativar Matrícula do Aluno</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
