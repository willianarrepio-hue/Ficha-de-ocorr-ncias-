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
  isStudentActiveInTurma,
  parseSedCsvText,
  reconcileSedRoster,
  ReconciliationItem,
  SedCsvParseResult,
  SedReconciliationSummary,
} from '../utils/sedCsvImporter';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  isFirebaseReadyForSync,
  reconcileSchoolAccessInFirestore,
  recordAuditLog,
  saveTurmaToFirestore,
} from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';
import {
  areSameTurma,
  belongsToSchool,
  canonicalizeSchoolName,
  dedupeTurmaNames,
  deduplicateTurmas,
  DEFAULT_SCHOOL_NAME,
  findCanonicalSchoolByIdOrName,
  getArchivedOnlyTurmaKeys,
  getSchoolDirectory,
  normalizeSchoolText,
  normalizeTurmaText,
} from '../utils/schoolDirectory';

interface ImportSedModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: Teacher;
  students: Student[];
  onApplyImport: (nextStudents: Student[], changedStudents: Student[], summaryText: string) => void;
  defaultTurma?: string;
}

type WizardStep = 'select_turma' | 'upload_csv' | 'preview_diff';
type PreviewFilter = 'changes' | 'promocoes' | 'nao_comparecimento' | 'transferred' | 'missing' | 'all';

function loadSavedTurmas(): TurmaData[] {
  try {
    const raw = localStorage.getItem('edugestor_turmas');
    if (raw) return deduplicateTurmas(JSON.parse(raw));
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
        label: 'Arquivo · Não Comparecimento',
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
    case 'promocao_serie':
      return {
        label: 'Promovido de Série',
        cls: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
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
  const [targetSchoolYear, setTargetSchoolYear] = useState<string>('2026');
  const [targetSchoolName, setTargetSchoolName] = useState<string>(
    () => teacher.school?.name || 'E.E. Professor Alcides dos Santos'
  );
  const [recordTimelineMilestone, setRecordTimelineMilestone] = useState<boolean>(true);

  const [fileName, setFileName] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<SedCsvParseResult | null>(null);
  const [reconciliation, setReconciliation] = useState<SedReconciliationSummary | null>(null);
  const [archiveMissingIds, setArchiveMissingIds] = useState<Set<string>>(new Set());
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('changes');
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;

  const availableSchools = useMemo(() => {
    const map = new Map<string, { id: string; name: string; diretoriaEnsino: string; label: string }>();
    const directory = getSchoolDirectory();

    const registerCatalogEntry = (entry: { id: string; name: string; diretoriaEnsino: string }) => {
      if (!entry?.id || !entry?.name) return;
      if (!map.has(entry.id)) {
        map.set(entry.id, {
          id: entry.id,
          name: entry.name,
          diretoriaEnsino: entry.diretoriaEnsino,
          label: entry.diretoriaEnsino
            ? `${entry.name} (DE ${entry.diretoriaEnsino})`
            : entry.name,
        });
      }
    };

    for (const entry of directory) {
      registerCatalogEntry(entry);
    }

    const ensureSchoolNameIncluded = (rawName?: string, rawDir?: string, rawId?: string) => {
      const clean = canonicalizeSchoolName(rawName);
      if (!clean) return;
      const matched = findCanonicalSchoolByIdOrName({
        schoolId: rawId,
        schoolName: clean,
        diretoriaEnsino: rawDir,
        catalog: directory,
      });
      if (matched) {
        registerCatalogEntry(matched);
      } else {
        const fallbackId = rawId || `unlisted_${normalizeSchoolText(clean).replace(/[^a-z0-9]+/g, '_')}`;
        if (!Array.from(map.values()).some((m) => normalizeSchoolText(m.name) === normalizeSchoolText(clean))) {
          registerCatalogEntry({
            id: fallbackId,
            name: clean,
            diretoriaEnsino: rawDir || '',
          });
        }
      }
    };

    for (const t of loadSavedTurmas()) ensureSchoolNameIncluded(t.schoolName);
    for (const st of students) ensureSchoolNameIncluded(st.schoolName);
    ensureSchoolNameIncluded(teacher.school?.name, teacher.school?.diretoriaEnsino, teacher.schoolId);

    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [students, teacher.school?.name, teacher.school?.diretoriaEnsino, teacher.schoolId, isOpen]);

  const selectedSchoolOption = useMemo(() => {
    const candidateName = isSuperAdmin ? targetSchoolName : teacher.school?.name || targetSchoolName;
    const canonicalCandidate = canonicalizeSchoolName(candidateName) || DEFAULT_SCHOOL_NAME;
    return (
      availableSchools.find((sc) => normalizeSchoolText(sc.name) === normalizeSchoolText(canonicalCandidate)) ||
      availableSchools[0]
    );
  }, [availableSchools, isSuperAdmin, targetSchoolName, teacher.school?.name]);

  const resolvedTargetSchool =
    selectedSchoolOption?.name ||
    canonicalizeSchoolName(isSuperAdmin ? targetSchoolName : teacher.school?.name || targetSchoolName) ||
    DEFAULT_SCHOOL_NAME;

  const isRecordInTargetSchool = (recordSchoolName?: string) =>
    belongsToSchool(recordSchoolName, resolvedTargetSchool);

  const getTurmasForSchool = (schoolNameCandidate: string) => {
    const matchesSchool = (rs?: string) => belongsToSchool(rs, schoolNameCandidate);
    const archivedKeys = getArchivedOnlyTurmaKeys(schoolNameCandidate, false);
    const activeNames = loadSavedTurmas()
      .filter((t) => t.status === 'active' && matchesSchool(t.schoolName))
      .map((t) => t.name);
    const fromStudents = students
      .filter(
        (s) =>
          matchesSchool(s.schoolName) &&
          isStudentActiveInTurma(s) &&
          s.turma &&
          !archivedKeys.has(normalizeTurmaText(s.turma))
      )
      .map((s) => s.turma)
      .filter(Boolean);
    return dedupeTurmaNames([...activeNames, ...fromStudents]);
  };

  const availableTurmas = useMemo(() => {
    return getTurmasForSchool(resolvedTargetSchool);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students, isOpen, resolvedTargetSchool]);

  const handleSelectTargetSchool = (nextSchoolIdOrName: string) => {
    const matchedOpt = availableSchools.find(
      (sc) => sc.id === nextSchoolIdOrName || normalizeSchoolText(sc.name) === normalizeSchoolText(nextSchoolIdOrName)
    );
    const canonicalNext = matchedOpt?.name || canonicalizeSchoolName(nextSchoolIdOrName) || nextSchoolIdOrName;
    setTargetSchoolName(canonicalNext);
    const nextTurmas = getTurmasForSchool(canonicalNext);
    if (nextTurmas.length > 0) {
      setTurmaMode('existing');
      setSelectedTurma(nextTurmas[0]);
    } else {
      setTurmaMode('new');
      setSelectedTurma('');
    }
  };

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
    setRecordTimelineMilestone(true);

    const matchedTeacherCatalog = findCanonicalSchoolByIdOrName({
      schoolId: teacher.schoolId,
      schoolName: teacher.school?.name,
      diretoriaEnsino: teacher.school?.diretoriaEnsino,
    });
    const initialSchool = matchedTeacherCatalog?.name || canonicalizeSchoolName(teacher.school?.name) || DEFAULT_SCHOOL_NAME;
    setTargetSchoolName(initialSchool);
    const initialTurmas = getTurmasForSchool(initialSchool);

    const savedTurmas = loadSavedTurmas();
    let initialTurma = '';
    if (defaultTurma && defaultTurma !== 'Todas' && defaultTurma !== 'todas') {
      setTurmaMode('existing');
      setSelectedTurma(defaultTurma);
      initialTurma = defaultTurma;
    } else if (initialTurmas.length > 0) {
      setTurmaMode('existing');
      setSelectedTurma(initialTurmas[0]);
      initialTurma = initialTurmas[0];
    } else {
      setTurmaMode('new');
      setSelectedTurma('');
    }
    const matchedT = savedTurmas.find(
      (t) => areSameTurma(t.name, initialTurma) && belongsToSchool(t.schoolName, initialSchool)
    );
    const baseYear = matchedT?.year || String(new Date().getFullYear());
    setTargetSchoolYear(baseYear);
    setNewTurmaYear(baseYear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultTurma]);

  const filteredPreviewItems = useMemo(() => {
    if (!reconciliation) return [];
    switch (previewFilter) {
      case 'changes':
        return reconciliation.items.filter((i) => i.kind !== 'unchanged');
      case 'promocoes':
        return reconciliation.items.filter(
          (i) => i.kind === 'promocao_serie' || i.kind === 'remanejamento'
        );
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
    (s) =>
      areSameTurma(s.turma, resolvedTurmaName) &&
      isRecordInTargetSchool(s.schoolName) &&
      isStudentActiveInTurma(s)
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
      const effectiveYear =
        (turmaMode === 'new' ? newTurmaYear : targetSchoolYear).trim() || parsed.schoolYear || '2026';
      const summary = reconcileSedRoster(parsed.rows, students, resolvedTurmaName, teacher, {
        targetSchoolYear: effectiveYear,
        recordTimelineMilestone,
        targetSchoolName: resolvedTargetSchool,
      });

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
          summary.counts.promocoesSerie +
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
      // Ensure new turma exists in localStorage & Firestore if created on the fly, or update target ano letivo
      const savedTurmas = loadSavedTurmas();
      const resolvedYear =
        (turmaMode === 'new' ? newTurmaYear : targetSchoolYear).trim() ||
        parseResult.schoolYear ||
        '2026';
      let activeTeachersList: Teacher[] = [];
      try {
        const rawActive = localStorage.getItem('edugestor_active_users');
        if (rawActive) activeTeachersList = JSON.parse(rawActive);
      } catch {
        // ignore active users read error
      }

      const existingTurmaIdx = savedTurmas.findIndex(
        (t) =>
          areSameTurma(t.name, resolvedTurmaName) &&
          isRecordInTargetSchool(t.schoolName)
      );

      if (existingTurmaIdx === -1) {
        const createdTurma: TurmaData = {
          id: `t_${Date.now()}`,
          name: resolvedTurmaName,
          year: resolvedYear,
          status: 'active',
          teachers: teacher.role === 'professor' ? [teacher.name] : [],
          disciplines: [],
          createdAt: new Date().toISOString(),
          schoolName: resolvedTargetSchool,
        };
        const updatedTurmas = [...savedTurmas, createdTurma];
        localStorage.setItem('edugestor_turmas', JSON.stringify(updatedTurmas));
        window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: updatedTurmas }));

        if (isFirebaseReadyForSync()) {
          saveTurmaToFirestore(createdTurma, activeTeachersList).catch(() => {
            enqueueOfflineOperation('save_turma', createdTurma, `Turma ${createdTurma.name}`);
          });
        } else {
          enqueueOfflineOperation('save_turma', createdTurma, `Turma ${createdTurma.name}`);
        }
      } else {
        const currentTurma = savedTurmas[existingTurmaIdx];
        const canonExistingSchool = canonicalizeSchoolName(currentTurma.schoolName);
        if (
          currentTurma.status !== 'active' ||
          currentTurma.year !== resolvedYear ||
          !currentTurma.schoolName ||
          canonExistingSchool !== currentTurma.schoolName
        ) {
          const updatedExisting: TurmaData = {
            ...currentTurma,
            year: resolvedYear,
            status: 'active',
            schoolName: canonExistingSchool || resolvedTargetSchool,
          };
          const updatedTurmas = savedTurmas.map((t, idx) => (idx === existingTurmaIdx ? updatedExisting : t));
          localStorage.setItem('edugestor_turmas', JSON.stringify(updatedTurmas));
          window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: updatedTurmas }));

          if (isFirebaseReadyForSync()) {
            saveTurmaToFirestore(updatedExisting, activeTeachersList).catch(() => {
              enqueueOfflineOperation('save_turma', updatedExisting, `Ano letivo da turma ${updatedExisting.name}`);
            });
          } else {
            enqueueOfflineOperation('save_turma', updatedExisting, `Ano letivo da turma ${updatedExisting.name}`);
          }
        }
      }

      const result = applySedReconciliation(reconciliation, students, archiveMissingIds, teacher);

      const totalNew =
        reconciliation.counts.newActive +
        reconciliation.counts.newNaoComparecimento +
        reconciliation.counts.newTransferred;
      const totalPromoted = reconciliation.counts.promocoesSerie;
      const totalUpdated =
        reconciliation.counts.updated +
        reconciliation.counts.naoComparecimentoAlerts +
        reconciliation.counts.reactivated +
        reconciliation.counts.remanejamentos +
        reconciliation.counts.transferredOut;

      const summaryText =
        `Importação SED (${resolvedTurmaName} · ${resolvedTargetSchool} · ${resolvedYear}) concluída: ` +
        `${totalPromoted} promovido(s) de série, ${totalNew} novo(s), ${totalUpdated} atualizado(s)/remanejado(s), ` +
        `${result.archivedMissingCount} ausente(s) arquivado(s). Histórico preservado.`;

      recordAuditLog({
        action: 'sed_csv_import',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `${summaryText} Arquivo: ${fileName}. Duplicidades resolvidas: ${parseResult.duplicatesResolved.length}.`,
        schoolName: resolvedTargetSchool,
      });

      onApplyImport(result.nextStudents, result.changedStudents, summaryText);
      if (isFirebaseReadyForSync()) {
        const teachersCtx = activeTeachersList.length > 0 ? activeTeachersList : undefined;
        setTimeout(() => {
          void reconcileSchoolAccessInFirestore({
            targetSchoolName: resolvedTargetSchool,
            affectedTurmas: [resolvedTurmaName],
            teachersContext: teachersCtx,
            syncUsersDocs: false,
          }).catch(() => {});
        }, 500);
      }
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

              {isSuperAdmin && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                  <label
                    htmlFor="import-sed-target-school"
                    className="block text-xs font-bold text-slate-800 dark:text-slate-100"
                  >
                    Escola de Destino (SuperAdmin)
                  </label>
                  <select
                    id="import-sed-target-school"
                    value={selectedSchoolOption?.id || ''}
                    onChange={(e) => handleSelectTargetSchool(e.target.value)}
                    className="w-full min-h-[42px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer"
                  >
                    {availableSchools.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Os estudantes e a turma criados ou atualizados neste envio ficarão vinculados diretamente à unidade selecionada acima.
                  </p>
                </div>
              )}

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
                    Escolha a turma de {resolvedTargetSchool}
                  </label>
                  {availableTurmas.length === 0 ? (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
                      Ainda não há turmas cadastradas em <strong>{resolvedTargetSchool}</strong>. Use a aba{' '}
                      <strong>Nova Turma</strong> ao lado para criar e importar a primeira turma dessa escola.
                    </div>
                  ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {availableTurmas.map((tName) => {
                      const activeCount = students.filter(
                        (s) =>
                          areSameTurma(s.turma, tName) &&
                          isRecordInTargetSchool(s.schoolName) &&
                          isStudentActiveInTurma(s)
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
                  )}

                  {resolvedTurmaName && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Ao enviar o CSV para <strong className="text-slate-800 dark:text-slate-200">{resolvedTurmaName}</strong>, estudantes vindos de turmas/séries anteriores (ex.: 6ºA → 7ºA, 7ºB ou 6ºB) serão identificados pelo RA e promovidos ou reenturmados com todo o prontuário preservado. Atualmente há{' '}
                      <strong className="tabular-nums">{existingInSelectedTurma}</strong> prontuário(s) ativo(s) nesta turma.
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Ano Letivo de Destino (Virada de Ano)
                      </label>
                      <select
                        value={targetSchoolYear}
                        onChange={(e) => setTargetSchoolYear(e.target.value)}
                        className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 text-xs font-mono font-bold text-slate-900 dark:text-white cursor-pointer"
                      >
                        <option value="2025">2025</option>
                        <option value="2026">2026</option>
                        <option value="2027">2027</option>
                        <option value="2028">2028</option>
                      </select>
                    </div>
                    <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 cursor-pointer self-end min-h-[42px]">
                      <input
                        type="checkbox"
                        checked={recordTimelineMilestone}
                        onChange={(e) => setRecordTimelineMilestone(e.target.checked)}
                        className="w-4 h-4 rounded accent-blue-600 mt-0.5 shrink-0"
                      />
                      <span className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                        Registrar marco de promoção/reenturmação na linha do tempo do aluno
                      </span>
                    </label>
                  </div>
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
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
                <div className="p-3 rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20">
                  <p className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">Promovidos Série</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-teal-700 dark:text-teal-300">
                    {reconciliation.counts.promocoesSerie}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Novos Ativos</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {reconciliation.counts.newActive}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Remanej. / Atual.</p>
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
                {reconciliation.counts.promocoesSerie + reconciliation.counts.remanejamentos > 0 && (
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('promocoes')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      previewFilter === 'promocoes'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Promovidos / Reenturmados ({reconciliation.counts.promocoesSerie + reconciliation.counts.remanejamentos})
                  </button>
                )}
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
                        Se você estiver fazendo a virada de ano e ainda for importar os CSVs das séries seguintes, mantenha os alunos ativos até concluir as turmas de destino. Marque apenas quem já saiu da escola.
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
