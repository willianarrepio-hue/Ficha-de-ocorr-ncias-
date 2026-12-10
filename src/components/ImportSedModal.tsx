import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Plus,
  RefreshCw,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { Student, Teacher, TurmaData } from '../types';
import {
  applySedReconciliation,
  canImportSedRoster,
  decodeSedCsvFile,
  parseSedCsvText,
  reconcileSedRoster,
  ReconciliationItem,
  SedCsvParseResult,
  SedReconciliationSummary,
} from '../utils/sedCsvImporter';
import { isFirebaseReadyForSync, recordAuditLog, saveTurmaToFirestore } from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';

interface ImportSedModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: Teacher;
  students: Student[];
  onApplyImport: (nextStudents: Student[], changedStudents: Student[], summaryText: string) => void;
  defaultTurma?: string;
}

type WizardStep = 'select_turma' | 'upload_csv' | 'preview_diff';
type PreviewFilter = 'changes' | 'nao_comparecimento' | 'transferred' | 'missing' | 'all';

function loadSavedTurmas(): TurmaData[] {
  try {
    const raw = localStorage.getItem('edugestor_turmas');
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore parse failure
  }
  return [];
}

function getKindBadge(kind: ReconciliationItem['kind']): { label: string; cls: string } {
  switch (kind) {
    case 'new_active':
      return {
        label: 'Novo Ativo',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
      };
    case 'new_nao_comparecimento':
    case 'alert_nao_comparecimento':
      return {
        label: 'Alerta · Não Comparecimento',
        cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
      };
    case 'new_transferred':
    case 'transferred_out':
      return {
        label: 'Arquivo · Transferido/Baixa',
        cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
      };
    case 'reactivated':
      return {
        label: 'Reativado na Turma',
        cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
      };
    case 'remanejamento':
      return {
        label: 'Remanejado de Turma',
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
      };
    case 'update_active':
      return {
        label: 'Atualizado',
        cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
      };
    case 'unchanged':
    default:
      return {
        label: 'Sem alterações',
        cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      };
  }
}

export default function ImportSedModal({
  isOpen,
  onClose,
  teacher,
  students,
  onApplyImport,
  defaultTurma,
}: ImportSedModalProps) {
  const [step, setStep] = useState<WizardStep>('select_turma');
  const [turmaMode, setTurmaMode] = useState<'existing' | 'new'>('existing');
  const [selectedTurma, setSelectedTurma] = useState<string>('');
  const [newTurmaName, setNewTurmaName] = useState<string>('');
  const [newTurmaYear, setNewTurmaYear] = useState<string>('2026');

  const [fileName, setFileName] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<SedCsvParseResult | null>(null);
  const [reconciliation, setReconciliation] = useState<SedReconciliationSummary | null>(null);
  const [archiveMissingIds, setArchiveMissingIds] = useState<Set<string>>(new Set());
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('changes');
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const availableTurmas = useMemo(() => {
    const saved = loadSavedTurmas();
    const activeNames = saved.filter((t) => t.status === 'active').map((t) => t.name);
    const fromStudents = students.map((s) => s.turma).filter(Boolean);
    const unique = Array.from(new Set([...activeNames, ...fromStudents])).sort((a, b) =>
      a.localeCompare(b, 'pt-BR')
    );
    return unique;
  }, [students, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setStep('select_turma');
    setFileName('');
    setParseError(null);
    setParseResult(null);
    setReconciliation(null);
    setArchiveMissingIds(new Set());
    setPreviewFilter('changes');
    setIsApplying(false);

    if (defaultTurma && defaultTurma !== 'Todas' && defaultTurma !== 'todas') {
      setTurmaMode('existing');
      setSelectedTurma(defaultTurma);
    } else if (availableTurmas.length > 0) {
      setTurmaMode('existing');
      setSelectedTurma(availableTurmas[0]);
    } else {
      setTurmaMode('new');
      setSelectedTurma('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultTurma]);

  const filteredPreviewItems = useMemo(() => {
    if (!reconciliation) return [];
    switch (previewFilter) {
      case 'changes':
        return reconciliation.items.filter((i) => i.kind !== 'unchanged');
      case 'nao_comparecimento':
        return reconciliation.items.filter(
          (i) => i.kind === 'new_nao_comparecimento' || i.kind === 'alert_nao_comparecimento'
        );
      case 'transferred':
        return reconciliation.items.filter(
          (i) => i.kind === 'new_transferred' || i.kind === 'transferred_out'
        );
      case 'all':
        return reconciliation.items;
      case 'missing':
      default:
        return [];
    }
  }, [reconciliation, previewFilter]);

  if (!isOpen) return null;
  if (!canImportSedRoster(teacher)) return null;

  const resolvedTurmaName =
    turmaMode === 'new' ? newTurmaName.trim().toUpperCase() : selectedTurma.trim();

  const existingInSelectedTurma = students.filter(
    (s) => s.turma === resolvedTurmaName && s.status !== 'archived' && s.status !== 'transferred_school'
  ).length;

  const handleConfirmTurmaStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedTurmaName) {
      setParseError('Selecione uma turma existente ou informe o nome da nova turma antes de continuar.');
      return;
    }
    setParseError(null);
    setStep('upload_csv');
  };

  const handleFileSelected = async (file?: File | null) => {
    if (!file) return;
    setParseError(null);
    setIsParsing(true);
    setFileName(file.name);

    try {
      const text = await decodeSedCsvFile(file);
      const parsed = parseSedCsvText(text);
      const summary = reconcileSedRoster(parsed.rows, students, resolvedTurmaName, teacher);

      setParseResult(parsed);
      setReconciliation(summary);
      setArchiveMissingIds(new Set());

      const hasChanges =
        summary.counts.newActive +
          summary.counts.newNaoComparecimento +
          summary.counts.newTransferred +
          summary.counts.updated +
          summary.counts.naoComparecimentoAlerts +
          summary.counts.reactivated +
          summary.counts.remanejamentos +
          summary.counts.transferredOut >
        0;

      if (summary.counts.missingCount > 0 && !hasChanges) {
        setPreviewFilter('missing');
      } else if (hasChanges) {
        setPreviewFilter('changes');
      } else {
        setPreviewFilter('all');
      }

      setStep('preview_diff');
    } catch (err: any) {
      setParseError(err?.message || 'Não foi possível ler o arquivo CSV da SED.');
    } finally {
      setIsParsing(false);
    }
  };

  const toggleArchiveMissingStudent = (studentId: string) => {
    setArchiveMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleToggleAllMissing = (selectAll: boolean) => {
    if (!reconciliation) return;
    if (selectAll) {
      setArchiveMissingIds(new Set(reconciliation.missingFromCsv.map((m) => m.student.id)));
    } else {
      setArchiveMissingIds(new Set());
    }
  };

  const handleConfirmImport = () => {
    if (!reconciliation || !parseResult) return;
    setIsApplying(true);

    try {
      // Ensure new turma exists in localStorage & Firestore if created on the fly
      const savedTurmas = loadSavedTurmas();
      const turmaAlreadyExists = savedTurmas.some(
        (t) => t.name.toLowerCase() === resolvedTurmaName.toLowerCase()
      );
      if (!turmaAlreadyExists) {
        const createdTurma: TurmaData = {
          id: `t_${Date.now()}`,
          name: resolvedTurmaName,
          year: parseResult.schoolYear || newTurmaYear || '2026',
          status: 'active',
          teachers: teacher.role === 'professor' ? [teacher.name] : [],
          disciplines: [],
          createdAt: new Date().toISOString(),
          schoolName: teacher.school?.name,
        };
        const updatedTurmas = [...savedTurmas, createdTurma];
        localStorage.setItem('edugestor_turmas', JSON.stringify(updatedTurmas));
        window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: updatedTurmas }));

        if (isFirebaseReadyForSync()) {
          saveTurmaToFirestore(createdTurma).catch(() => {
            enqueueOfflineOperation('save_turma', createdTurma, `Turma ${createdTurma.name}`);
          });
        } else {
          enqueueOfflineOperation('save_turma', createdTurma, `Turma ${createdTurma.name}`);
        }
      }

      const result = applySedReconciliation(reconciliation, students, archiveMissingIds, teacher);

      const totalNew =
        reconciliation.counts.newActive +
        reconciliation.counts.newNaoComparecimento +
        reconciliation.counts.newTransferred;
      const totalUpdated =
        reconciliation.counts.updated +
        reconciliation.counts.naoComparecimentoAlerts +
        reconciliation.counts.reactivated +
        reconciliation.counts.remanejamentos +
        reconciliation.counts.transferredOut;

      const summaryText =
        `Importação SED (${resolvedTurmaName}) concluída: ` +
        `${totalNew} novo(s), ${totalUpdated} atualizado(s), ` +
        `${result.archivedMissingCount} ausente(s) arquivado(s). Histórico preservado.`;

      recordAuditLog({
        action: 'sed_csv_import',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `${summaryText} Arquivo: ${fileName}. Duplicidades resolvidas: ${parseResult.duplicatesResolved.length}.`,
        schoolName: teacher.school.name,
      });

      onApplyImport(result.nextStudents, result.changedStudents, summaryText);
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  const totalActionableChanges = reconciliation
    ? reconciliation.items.filter((i) => i.kind !== 'unchanged').length + archiveMissingIds.size
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-sed-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="import-sed-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white truncate"
              >
                Importar Lista de Turma da SED (CSV)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Confronto incremental de prontuários com preservação integral do histórico escolar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Fechar assistente de importação"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs shrink-0">
          <span
            className={`font-bold ${
              step === 'select_turma'
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            1. Selecionar Turma
          </span>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <span
            className={`font-bold ${
              step === 'upload_csv'
                ? 'text-blue-600 dark:text-blue-400'
                : step === 'preview_diff'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
            }`}
          >
            2. Enviar CSV da SED
          </span>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <span
            className={`font-bold ${
              step === 'preview_diff' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
            }`}
          >
            3. Prévia & Confronto
          </span>
          {resolvedTurmaName && step !== 'select_turma' && (
            <span className="ml-auto font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
              Turma alvo: {resolvedTurmaName}
            </span>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {parseError && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div>
                <p className="font-bold">Atenção na leitura dos dados</p>
                <p className="mt-0.5">{parseError}</p>
              </div>
            </div>
          )}

          {/* STEP 1: Mandatory Turma Selection before analyzing CSV */}
          {step === 'select_turma' && (
            <form onSubmit={handleConfirmTurmaStep} className="space-y-5">
              <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-3">
                <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">
                    A qual turma pertencem as informações deste arquivo CSV?
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    O arquivo padrão exportado da SED não inclui o nome da turma nas colunas. Confirme abaixo a turma correta antes de analisarmos os estudantes.
                  </p>
                </div>
              </div>

              {/* Mode toggle */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
                <button
                  type="button"
                  onClick={() => setTurmaMode('existing')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    turmaMode === 'existing'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Turma Existente
                </button>
                <button
                  type="button"
                  onClick={() => setTurmaMode('new')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1.5 ${
                    turmaMode === 'new'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nova Turma</span>
                </button>
              </div>

              {turmaMode === 'existing' ? (
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Escolha a turma da escola
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {availableTurmas.map((tName) => {
                      const activeCount = students.filter(
                        (s) =>
                          s.turma === tName &&
                          s.status !== 'archived' &&
                          s.status !== 'transferred_school'
                      ).length;
                      const isSel = selectedTurma === tName;
                      return (
                        <button
                          key={tName}
                          type="button"
                          onClick={() => setSelectedTurma(tName)}
                          className={`min-h-[48px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            isSel
                              ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/40'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="font-mono font-bold text-sm">{tName}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {activeCount} ativo(s)
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {resolvedTurmaName && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Ao enviar o CSV para <strong className="text-slate-800 dark:text-slate-200">{resolvedTurmaName}</strong>, os dados serão confrontados com os{' '}
                      <strong className="tabular-nums">{existingInSelectedTurma}</strong> prontuário(s) ativo(s) atuais sem apagar ocorrências ou históricos.
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2 space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Nome / Sigla da Nova Turma
                    </label>
                    <input
                      type="text"
                      required
                      value={newTurmaName}
                      onChange={(e) => setNewTurmaName(e.target.value)}
                      placeholder="Ex: 6ºC, 7ºB, 1ºEM A"
                      className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:border-blue-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Ano Letivo
                    </label>
                    <input
                      type="text"
                      value={newTurmaYear}
                      onChange={(e) => setNewTurmaYear(e.target.value)}
                      placeholder="2026"
                      className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 text-sm font-mono text-slate-900 dark:text-white focus:outline-hidden focus:border-blue-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  <span>Confirmar Turma e Enviar CSV</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}

          {/* STEP 2: Upload CSV File */}
          {step === 'upload_csv' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div className="text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Turma selecionada para confronto: </span>
                  <strong className="font-mono text-slate-900 dark:text-white">{resolvedTurmaName}</strong>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {existingInSelectedTurma} ativo(s) atualmente
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep('select_turma')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Trocar Turma</span>
                </button>
              </div>

              <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-slate-50/50 dark:bg-slate-950/30">
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => handleFileSelected(e.target.files?.[0])}
                />
                <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-3">
                  {isParsing ? <RefreshCw className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
                </div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {isParsing ? 'Analisando arquivo CSV da SED...' : 'Clique para selecionar o arquivo CSV exportado da SED'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                  Compatível com o padrão oficial separado por ponto e vírgula (`Nº de chamada`, `Nome do Aluno`, `RA`, `Dig. RA`, `Data de Nascimento`, `Email Microsoft`, `Email Google`, `Situação do Aluno`).
                </p>
              </label>

              <div className="flex justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setStep('select_turma')}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Diff Preview & Confirmation */}
          {step === 'preview_diff' && reconciliation && parseResult && (
            <div className="space-y-4">
              {/* Metadata bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{fileName}</span>
                  <span>·</span>
                  <span className="tabular-nums">{parseResult.rows.length} estudante(s) únicos no CSV</span>
                  {parseResult.schoolYear && (
                    <>
                      <span>·</span>
                      <span>Ano Letivo {parseResult.schoolYear}</span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setStep('upload_csv')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Trocar arquivo
                </button>
              </div>

              {/* Tabular Stats Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Novos Ativos</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {reconciliation.counts.newActive}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Atualizados</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {reconciliation.counts.updated + reconciliation.counts.reactivated + reconciliation.counts.remanejamentos}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20">
                  <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Não Comparec.</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
                    {reconciliation.counts.newNaoComparecimento + reconciliation.counts.naoComparecimentoAlerts}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20">
                  <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">Transfer./Baixas</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                    {reconciliation.counts.newTransferred + reconciliation.counts.transferredOut}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Ausentes Lista</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {reconciliation.counts.missingCount}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Sem Mudança</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {reconciliation.counts.unchanged}
                  </p>
                </div>
              </div>

              {/* Duplicate RA Resolution Notice */}
              {parseResult.duplicatesResolved.length > 0 && (
                <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 text-xs space-y-1.5">
                  <p className="font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 shrink-0" />
                    <span>
                      {parseResult.duplicatesResolved.length} RA(s) repetido(s) no mesmo CSV consolidados automaticamente
                    </span>
                  </p>
                  {parseResult.duplicatesResolved.map((dup, i) => (
                    <p key={i} className="text-blue-800 dark:text-blue-300 text-[11px]">
                      <strong>{dup.name}</strong> (RA {dup.formattedRa}): mantida linha {dup.keptRowIndex} (
                      {dup.keptCallNumber !== undefined ? `Nº ${dup.keptCallNumber} · ` : ''}
                      <strong>{dup.keptSituation}</strong>) no lugar da linha {dup.supersededRowIndex} (
                      {dup.supersededCallNumber !== undefined ? `Nº ${dup.supersededCallNumber} · ` : ''}
                      {dup.supersededSituation}).
                    </p>
                  ))}
                </div>
              )}

              {/* Filter Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => setPreviewFilter('changes')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    previewFilter === 'changes'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Com Alterações ({reconciliation.items.filter((i) => i.kind !== 'unchanged').length})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFilter('nao_comparecimento')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    previewFilter === 'nao_comparecimento'
                      ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Não Comparecimento ({reconciliation.counts.newNaoComparecimento + reconciliation.counts.naoComparecimentoAlerts})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFilter('transferred')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    previewFilter === 'transferred'
                      ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Transferidos / Baixas ({reconciliation.counts.newTransferred + reconciliation.counts.transferredOut})
                </button>
                {reconciliation.counts.missingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('missing')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      previewFilter === 'missing'
                        ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Ausentes da Lista ({reconciliation.counts.missingCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewFilter('all')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    previewFilter === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Todos ({reconciliation.items.length})
                </button>
              </div>

              {/* Missing from CSV interactive review panel */}
              {(previewFilter === 'missing' || (previewFilter === 'changes' && reconciliation.missingFromCsv.length > 0)) && (
                <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Archive className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>
                          Estudantes ativos em {resolvedTurmaName} que não constam neste CSV ({reconciliation.missingFromCsv.length})
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Marque apenas quem deve ir para o Arquivo Permanente. Todo o histórico e ocorrências serão preservados.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleAllMissing(true)}
                        className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                      >
                        Marcar todos
                      </button>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                      <button
                        type="button"
                        onClick={() => handleToggleAllMissing(false)}
                        className="text-[11px] font-bold text-slate-500 hover:underline cursor-pointer"
                      >
                        Manter todos ativos
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {reconciliation.missingFromCsv.map(({ student }) => {
                      const checked = archiveMissingIds.has(student.id);
                      const timelineCount = (student.timeline || []).filter((e) => !e.deleted).length;
                      return (
                        <label
                          key={student.id}
                          className={`flex items-center justify-between gap-3 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-white dark:bg-slate-900 border-indigo-400 dark:border-indigo-700'
                              : 'bg-white/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleArchiveMissingStudent(student.id)}
                              className="w-4 h-4 rounded accent-indigo-600"
                            />
                            <div className="min-w-0">
                              <p className="font-bold text-slate-800 dark:text-white truncate">{student.name}</p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                RA {student.ra} · {timelineCount} registro(s) preservados
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold shrink-0 text-slate-600 dark:text-slate-300">
                            {checked ? 'Arquivar na turma' : 'Manter ativo'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Roster Reconciliation List */}
              {previewFilter !== 'missing' && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {filteredPreviewItems.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      Nenhum estudante neste filtro.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                      {filteredPreviewItems.map((item) => {
                        const badge = getKindBadge(item.kind);
                        const existingEvents = (item.existingStudent?.timeline || []).filter((e) => !e.deleted).length;
                        return (
                          <div
                            key={item.key}
                            className="p-3 bg-white dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                {item.csvRow.callNumber !== undefined && (
                                  <span className="font-mono tabular-nums text-xs font-bold text-slate-500 dark:text-slate-400">
                                    #{String(item.csvRow.callNumber).padStart(2, '0')}
                                  </span>
                                )}
                                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {item.csvRow.name}
                                </span>
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  RA {item.csvRow.formattedRa}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                                <span>Nasc.: {item.csvRow.birthDateBr}</span>
                                <span>·</span>
                                <span>SED: {item.csvRow.sedSituation}</span>
                                {item.existingStudent && (
                                  <>
                                    <span>·</span>
                                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                      Histórico preservado ({existingEvents} registro{existingEvents === 1 ? '' : 's'})
                                    </span>
                                  </>
                                )}
                              </div>
                              {item.changesSummary.length > 0 && item.kind !== 'unchanged' && (
                                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                                  {item.changesSummary.join(' · ')}
                                </p>
                              )}
                            </div>

                            <span
                              className={`shrink-0 px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap self-start sm:self-center ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {step === 'preview_diff' && reconciliation && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                <strong className="tabular-nums">{totalActionableChanges}</strong> alteração(ões) pronta(s) para gravar em{' '}
                <strong>{resolvedTurmaName}</strong> (nenhum histórico será apagado).
              </span>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isApplying}
                onClick={handleConfirmImport}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                {isApplying ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Confirmar Importação ({resolvedTurmaName})</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
