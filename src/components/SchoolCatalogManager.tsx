import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Check,
  Edit,
  GitMerge,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { SchoolDirectoryEntry, Student, Teacher, TurmaData } from '../types';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  fetchSchoolsFromFirestore,
  isFirebaseReadyForSync,
  mergeSchoolsInFirestore,
  recordAuditLog,
  registerSchoolToFirestore,
  updateSchoolInFirestore,
} from '../firebase';
import { appAlert } from '../utils/appDialogs';
import {
  applyLocalSchoolCatalogChanges,
  belongsToSchool,
  canonicalizeDiretoriaInput,
  canonicalizeSchoolName,
  findCanonicalSchoolByIdOrName,
  findSchoolInDirectory,
  getSchoolDirectory,
  getUniqueDiretorias,
  normalizeLegacySchoolFields,
  normalizeSchoolText,
  registerSchoolInDirectory,
  removeSchoolFromDirectory,
  syncSchoolDirectoryFromRemote,
  toSchoolSlug,
  updateSchoolInDirectory,
} from '../utils/schoolDirectory';
import { deleteDoc, doc } from 'firebase/firestore';
import { db } from '../firebase';

interface SchoolCatalogManagerProps {
  teacher: Teacher;
  activeUsers: Teacher[];
  pendingUsers: Teacher[];
  students: Student[];
  onCatalogMutated?: () => void;
}

interface DetectedConflict {
  key: string;
  kind: 'duplicate_name' | 'uncatalogued_reference';
  title: string;
  description: string;
  entries: SchoolDirectoryEntry[];
  suggestedTarget?: SchoolDirectoryEntry;
}

function readLocalTurmas(): TurmaData[] {
  try {
    const raw = localStorage.getItem('edugestor_turmas');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function SchoolCatalogManager({
  teacher,
  activeUsers,
  pendingUsers,
  students,
  onCatalogMutated,
}: SchoolCatalogManagerProps) {
  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
  const isApprovedManager =
    isSuperAdmin ||
    (['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) &&
      teacher.status === 'approved');

  const [catalog, setCatalog] = useState<SchoolDirectoryEntry[]>(() => getSchoolDirectory());
  const [turmasList, setTurmasList] = useState<TurmaData[]>(() => readLocalTurmas());
  const [searchQuery, setSearchQuery] = useState('');
  const [diretoriaFilter, setDiretoriaFilter] = useState('all');

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<SchoolDirectoryEntry | null>(null);
  const [formDiretoria, setFormDiretoria] = useState('');
  const [formMunicipio, setFormMunicipio] = useState('São Paulo');
  const [formName, setFormName] = useState('');
  const [formCascadeRename, setFormCascadeRename] = useState(true);
  const [formSaving, setFormSaving] = useState(false);

  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeSourceIds, setMergeSourceIds] = useState<string[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [mergeExecuting, setMergeExecuting] = useState(false);

  const refreshLocalViews = () => {
    setCatalog(getSchoolDirectory());
    setTurmasList(readLocalTurmas());
    onCatalogMutated?.();
  };

  useEffect(() => {
    fetchSchoolsFromFirestore()
      .then((remote) => {
        if (remote.length > 0) {
          syncSchoolDirectoryFromRemote(remote);
          setCatalog(getSchoolDirectory());
        }
      })
      .catch(() => {});

    const onDirUpdated = () => setCatalog(getSchoolDirectory());
    const onTurmasUpdated = () => setTurmasList(readLocalTurmas());
    window.addEventListener('edugestor_school_directory_updated', onDirUpdated);
    window.addEventListener('edugestor_turmas_updated', onTurmasUpdated);
    return () => {
      window.removeEventListener('edugestor_school_directory_updated', onDirUpdated);
      window.removeEventListener('edugestor_turmas_updated', onTurmasUpdated);
    };
  }, []);

  const allRosterUsers = useMemo(
    () => [...activeUsers, ...pendingUsers],
    [activeUsers, pendingUsers]
  );

  const countLinksForEntry = (entry: SchoolDirectoryEntry) => {
    const usersCount = allRosterUsers.filter((u) => {
      if (u.schoolId && entry.id && u.schoolId === entry.id) return true;
      const uNorm = normalizeLegacySchoolFields(u.school || {});
      return (
        belongsToSchool(uNorm.name, entry.name) &&
        (!uNorm.diretoriaEnsino ||
          normalizeSchoolText(uNorm.diretoriaEnsino) === normalizeSchoolText(entry.diretoriaEnsino))
      );
    }).length;

    const turmasCount = turmasList.filter(
      (t) => t.status === 'active' && belongsToSchool(t.schoolName, entry.name)
    ).length;

    const studentsCount = students.filter((s) => belongsToSchool(s.schoolName, entry.name)).length;

    return { usersCount, turmasCount, studentsCount };
  };

  const ghostEntries = useMemo<SchoolDirectoryEntry[]>(() => {
    const map = new Map<string, SchoolDirectoryEntry>();

    const registerIfGhost = (rawName?: string, rawDir?: string, rawMun?: string) => {
      const cleanRawName = (rawName || '').trim();
      if (!cleanRawName) return;
      const exactMatch = catalog.find(
        (c) =>
          normalizeSchoolText(c.name) === normalizeSchoolText(cleanRawName) &&
          (!rawDir || normalizeSchoolText(c.diretoriaEnsino) === normalizeSchoolText(canonicalizeDiretoriaInput(rawDir)))
      );
      if (exactMatch) return;

      const canonicalMatch = findCanonicalSchoolByIdOrName({
        schoolName: cleanRawName,
        diretoriaEnsino: rawDir,
      });

      const resolvedDir =
        canonicalizeDiretoriaInput(rawDir) ||
        canonicalMatch?.diretoriaEnsino ||
        'Não informada';
      const ghostId = `ghost_${toSchoolSlug(resolvedDir, cleanRawName)}`;
      if (catalog.some((c) => c.id === ghostId)) return;
      if (!map.has(ghostId)) {
        map.set(ghostId, {
          id: ghostId,
          name: cleanRawName,
          diretoriaEnsino: resolvedDir,
          municipio: (rawMun || canonicalMatch?.municipio || 'São Paulo').trim(),
        });
      }
    };

    for (const u of allRosterUsers) {
      registerIfGhost(u.school?.name, u.school?.diretoriaEnsino, u.school?.municipio);
    }
    for (const t of turmasList) {
      registerIfGhost(t.schoolName);
    }
    for (const s of students) {
      registerIfGhost(s.schoolName);
    }

    return Array.from(map.values());
  }, [allRosterUsers, turmasList, students, catalog]);

  const detectedConflicts = useMemo<DetectedConflict[]>(() => {
    const conflicts: DetectedConflict[] = [];
    const byCanonicalName = new Map<string, SchoolDirectoryEntry[]>();

    for (const entry of catalog) {
      const canon = canonicalizeSchoolName(entry.name) || entry.name;
      const key = normalizeSchoolText(canon);
      const list = byCanonicalName.get(key) || [];
      list.push(entry);
      byCanonicalName.set(key, list);
    }

    for (const [key, list] of byCanonicalName.entries()) {
      if (list.length > 1) {
        const canonicalRuleTarget = findCanonicalSchoolByIdOrName({
          schoolName: list[0].name,
        });
        const preferred =
          list.find((item) => item.id === canonicalRuleTarget?.id) || list[0];
        conflicts.push({
          key: `dup_${key}`,
          kind: 'duplicate_name',
          title: `Unidade duplicada entre diretorias: ${preferred.name}`,
          description: `Encontrados ${list.length} cadastros concorrentes (${list
            .map((e) => `DE ${e.diretoriaEnsino}`)
            .join(', ')}). Unifique para evitar divisão de turmas e alunos.`,
          entries: list.filter((e) => e.id !== preferred.id),
          suggestedTarget: preferred,
        });
      }
    }

    for (const ghost of ghostEntries) {
      const targetMatch = findCanonicalSchoolByIdOrName({
        schoolName: ghost.name,
        diretoriaEnsino: ghost.diretoriaEnsino === 'Não informada' ? undefined : ghost.diretoriaEnsino,
      });
      conflicts.push({
        key: ghost.id,
        kind: 'uncatalogued_reference',
        title: `Referência fora do catálogo oficial: "${ghost.name}"`,
        description: targetMatch
          ? `Registros locais/nuvem ainda citam "${ghost.name}" (${ghost.diretoriaEnsino}). Pode ser consolidado em "${targetMatch.name}" (DE ${targetMatch.diretoriaEnsino}).`
          : `Nomenclatura legada ou divergente encontrada em vínculos existentes (${ghost.diretoriaEnsino}).`,
        entries: [ghost],
        suggestedTarget: targetMatch,
      });
    }

    return conflicts;
  }, [catalog, ghostEntries]);

  const uniqueDiretorias = useMemo(() => getUniqueDiretorias(), [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = normalizeSchoolText(searchQuery);
    return catalog.filter((entry) => {
      if (
        diretoriaFilter !== 'all' &&
        normalizeSchoolText(entry.diretoriaEnsino) !== normalizeSchoolText(diretoriaFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        normalizeSchoolText(entry.name).includes(q) ||
        normalizeSchoolText(entry.diretoriaEnsino).includes(q) ||
        normalizeSchoolText(entry.municipio).includes(q)
      );
    });
  }, [catalog, searchQuery, diretoriaFilter]);

  const mergeableOptions = useMemo(() => {
    return [...catalog, ...ghostEntries];
  }, [catalog, ghostEntries]);

  const mergePreviewStats = useMemo(() => {
    const selectedSources = mergeableOptions.filter((m) => mergeSourceIds.includes(m.id));
    if (selectedSources.length === 0) {
      return { users: 0, turmas: 0, students: 0 };
    }
    const sourceNames = selectedSources.map((s) => s.name);
    const matchesAnySource = (name?: string, schoolId?: string) => {
      if (schoolId && mergeSourceIds.includes(schoolId)) return true;
      if (!name) return false;
      return sourceNames.some((sn) => belongsToSchool(name, sn));
    };

    const users = allRosterUsers.filter((u) => matchesAnySource(u.school?.name, u.schoolId)).length;
    const turmas = turmasList.filter(
      (t) => t.status === 'active' && matchesAnySource(t.schoolName)
    ).length;
    const studentsCount = students.filter((s) => matchesAnySource(s.schoolName)).length;
    return { users, turmas, students: studentsCount };
  }, [mergeableOptions, mergeSourceIds, allRosterUsers, turmasList, students]);

  const openCreateModal = () => {
    setEditingEntry(null);
    setFormDiretoria(diretoriaFilter !== 'all' ? diretoriaFilter : uniqueDiretorias[0]?.diretoriaEnsino || 'Leste 1');
    setFormMunicipio('São Paulo');
    setFormName('');
    setFormCascadeRename(true);
    setFormModalOpen(true);
  };

  const openEditModal = (entry: SchoolDirectoryEntry) => {
    setEditingEntry(entry);
    setFormDiretoria(entry.diretoriaEnsino);
    setFormMunicipio(entry.municipio || 'São Paulo');
    setFormName(entry.name);
    setFormCascadeRename(true);
    setFormModalOpen(true);
  };

  const openMergeModalWith = (sourceIds: string[], targetId?: string) => {
    const fallbackTarget =
      targetId ||
      catalog.find((c) => !sourceIds.includes(c.id))?.id ||
      catalog[0]?.id ||
      '';
    setMergeSourceIds(sourceIds.filter((id) => id !== fallbackTarget));
    setMergeTargetId(fallbackTarget);
    setMergeModalOpen(true);
  };

  const handleSaveSchoolForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isApprovedManager) return;

    const cleanDir = canonicalizeDiretoriaInput(formDiretoria);
    const cleanName = canonicalizeSchoolName(formName);
    const cleanMun = formMunicipio.trim() || 'São Paulo';

    if (!cleanDir || !cleanName) {
      void appAlert('Informe a Diretoria de Ensino e o nome oficial da escola.', {
        title: 'Campos Obrigatórios',
        tone: 'warning',
      });
      return;
    }

    setFormSaving(true);
    try {
      if (!editingEntry) {
        const existingInSameDir = findSchoolInDirectory(cleanDir, cleanName);
        if (existingInSameDir) {
          void appAlert(
            `A escola "${existingInSameDir.name}" já está cadastrada na DE ${existingInSameDir.diretoriaEnsino}.`,
            { title: 'Unidade Já Cadastrada', tone: 'warning' }
          );
          return;
        }

        const crossDirDuplicate = catalog.find(
          (c) =>
            normalizeSchoolText(canonicalizeSchoolName(c.name)) === normalizeSchoolText(cleanName) &&
            normalizeSchoolText(c.diretoriaEnsino) !== normalizeSchoolText(cleanDir)
        );
        if (crossDirDuplicate) {
          void appAlert(
            `A unidade "${crossDirDuplicate.name}" já existe vinculada à DE ${crossDirDuplicate.diretoriaEnsino}. Para mover de diretoria sem criar duplicidade, edite a unidade existente ou faça a mesclagem.`,
            { title: 'Duplicidade Detectada', tone: 'warning' }
          );
          return;
        }

        const created = registerSchoolInDirectory({
          name: cleanName,
          diretoriaEnsino: cleanDir,
          municipio: cleanMun,
          createdByUid: auth.currentUser?.uid || teacher.authUid,
          createdByEmail: teacher.email,
        });

        if (isFirebaseReadyForSync()) {
          await registerSchoolToFirestore(created);
        }

        recordAuditLog({
          action: 'create_school_catalog',
          userId: teacher.id,
          userName: teacher.name,
          userRole: teacher.role,
          details: `Cadastrada nova unidade no catálogo oficial: ${created.name} (DE ${created.diretoriaEnsino} · ${created.municipio}).`,
          schoolName: created.name,
        });

        refreshLocalViews();
        setFormModalOpen(false);
        void appAlert(
          `Unidade "${created.name}" cadastrada na DE ${created.diretoriaEnsino} com sucesso.`,
          { title: 'Escola Cadastrada', tone: 'success' }
        );
        return;
      }

      const normFields = normalizeLegacySchoolFields({
        name: cleanName,
        diretoriaEnsino: cleanDir,
        municipio: cleanMun,
      });
      const canonicalNextId = toSchoolSlug(normFields.diretoriaEnsino, normFields.name);
      const nextEntry: SchoolDirectoryEntry = {
        ...editingEntry,
        id: isSuperAdmin && formCascadeRename ? canonicalNextId : editingEntry.id,
        name: normFields.name,
        diretoriaEnsino: normFields.diretoriaEnsino,
        municipio: normFields.municipio || cleanMun,
        updatedAt: new Date().toISOString(),
        updatedByUid: auth.currentUser?.uid || teacher.authUid,
      };

      const changedIdentity =
        nextEntry.name !== editingEntry.name ||
        nextEntry.diretoriaEnsino !== editingEntry.diretoriaEnsino ||
        nextEntry.id !== editingEntry.id;

      if (isSuperAdmin && formCascadeRename && changedIdentity && isFirebaseReadyForSync()) {
        const result = await mergeSchoolsInFirestore({
          sourceEntries: [editingEntry],
          targetEntry: nextEntry,
          auditActor: teacher,
        });
        refreshLocalViews();
        setFormModalOpen(false);
        void appAlert(
          `Unidade atualizada para "${nextEntry.name}" (DE ${nextEntry.diretoriaEnsino}). Replicação em cascata concluída: ${result.updatedTeachers} usuário(s), ${result.updatedTurmas} turma(s) e ${result.updatedStudents} aluno(s) sincronizados.`,
          { title: 'Unidade Atualizada', tone: 'success' }
        );
        return;
      }

      if (isFirebaseReadyForSync()) {
        await updateSchoolInFirestore({
          ...nextEntry,
          id: editingEntry.id,
        });
      }

      if (editingEntry.id === nextEntry.id) {
        updateSchoolInDirectory(nextEntry);
      }
      applyLocalSchoolCatalogChanges({
        sourceIds: [editingEntry.id],
        sourceNames: [editingEntry.name],
        target: nextEntry,
        removeSourcesFromCatalog: editingEntry.id !== nextEntry.id,
      });

      recordAuditLog({
        action: 'update_school_catalog',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Atualizados dados da unidade "${editingEntry.name}" -> "${nextEntry.name}" (DE ${nextEntry.diretoriaEnsino}).`,
        schoolName: nextEntry.name,
      });

      refreshLocalViews();
      setFormModalOpen(false);
      void appAlert(`Dados da unidade "${nextEntry.name}" atualizados com sucesso.`, {
        title: 'Unidade Atualizada',
        tone: 'success',
      });
    } catch (err: any) {
      void appAlert(err?.message || 'Não foi possível salvar os dados da unidade.', {
        title: 'Erro ao Salvar Unidade',
        tone: 'danger',
      });
    } finally {
      setFormSaving(false);
    }
  };

  const handleDeleteCatalogEntry = async (entry: SchoolDirectoryEntry) => {
    if (!isSuperAdmin) return;
    const links = countLinksForEntry(entry);
    if (links.usersCount > 0 || links.turmasCount > 0 || links.studentsCount > 0) {
      void appAlert(
        `Esta unidade possui vínculos ativos (${links.usersCount} usuário(s), ${links.turmasCount} turma(s), ${links.studentsCount} aluno(s)). Use a opção "Mesclar" para transferir todos os históricos para a escola oficial antes de removê-la.`,
        { title: 'Unidade com Vínculos Ativos', tone: 'warning' }
      );
      return;
    }

    try {
      if (isFirebaseReadyForSync()) {
        await deleteDoc(doc(db, 'schools', entry.id));
      }
      removeSchoolFromDirectory(entry.id);
      recordAuditLog({
        action: 'delete_school_catalog',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Removida unidade sem vínculos do catálogo: ${entry.name} (DE ${entry.diretoriaEnsino}).`,
        schoolName: teacher.school.name,
      });
      refreshLocalViews();
      void appAlert(`Unidade "${entry.name}" removida do catálogo.`, {
        title: 'Unidade Removida',
        tone: 'info',
      });
    } catch (err: any) {
      void appAlert(err?.message || 'Não foi possível excluir a unidade na nuvem.', {
        title: 'Erro ao Excluir',
        tone: 'danger',
      });
    }
  };

  const handleExecuteMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;

    const targetEntry = catalog.find((c) => c.id === mergeTargetId);
    const sourceEntries = mergeableOptions.filter(
      (m) => mergeSourceIds.includes(m.id) && m.id !== mergeTargetId
    );

    if (!targetEntry || sourceEntries.length === 0) {
      void appAlert('Selecione pelo menos uma unidade de origem e uma unidade oficial de destino.', {
        title: 'Seleção Incompleta',
        tone: 'warning',
      });
      return;
    }

    setMergeExecuting(true);
    try {
      const result = await mergeSchoolsInFirestore({
        sourceEntries,
        targetEntry,
        auditActor: teacher,
      });
      refreshLocalViews();
      setMergeModalOpen(false);
      setMergeSourceIds([]);
      void appAlert(
        `Consolidação concluída em "${targetEntry.name}" (DE ${targetEntry.diretoriaEnsino}):\n` +
          `• ${result.updatedTeachers} usuário(s) atualizado(s)\n` +
          `• ${result.updatedTurmas} turma(s) sincronizada(s)\n` +
          `• ${result.updatedStudents} prontuário(s) vinculado(s)\n` +
          `• ${result.removedSchools} cadastro(s) duplicado(s) removido(s)`,
        { title: 'Mesclagem Concluída', tone: 'success' }
      );
    } catch (err: any) {
      void appAlert(err?.message || 'Erro ao executar a mesclagem na nuvem.', {
        title: 'Falha na Mesclagem',
        tone: 'danger',
      });
    } finally {
      setMergeExecuting(false);
    }
  };

  const toggleMergeSource = (id: string) => {
    if (id === mergeTargetId) return;
    setMergeSourceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Unidades no Catálogo
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {catalog.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Fonte oficial de seleção
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Diretorias de Ensino
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {uniqueDiretorias.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Regionais padronizadas
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Conflitos / Divergências
          </div>
          <div
            className={`text-2xl font-bold tabular-nums mt-1 ${
              detectedConflicts.length > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {detectedConflicts.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {detectedConflicts.length > 0
              ? 'Requer revisão ou mesclagem'
              : 'Catálogo íntegro e unificado'}
          </div>
        </div>
      </div>

      {detectedConflicts.length > 0 && (
        <div className="bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Divergências detectadas entre cadastros e vínculos
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Unifique registros duplicados ou nomes legados para que professores, turmas e prontuários permaneçam alinhados.
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50 bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/50 rounded-lg">
            {detectedConflicts.map((c) => (
              <div
                key={c.key}
                className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-900 dark:text-slate-100">{c.title}</div>
                  <div className="text-slate-600 dark:text-slate-400">{c.description}</div>
                </div>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      openMergeModalWith(
                        c.entries.map((e) => e.id),
                        c.suggestedTarget?.id
                      )
                    }
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <GitMerge className="w-3.5 h-3.5" />
                    <span>Resolver e Mesclar</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Catálogo Oficial de Diretorias e Unidades Escolares
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Apenas SuperAdmin e gestores aprovados podem incluir ou ajustar unidades neste catálogo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && catalog.length > 0 && (
              <button
                type="button"
                onClick={() => openMergeModalWith([])}
                className="px-3 py-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Mesclar Unidades</span>
              </button>
            )}

            {isApprovedManager && (
              <button
                type="button"
                onClick={openCreateModal}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova Escola</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar escola, diretoria ou município..."
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-indigo-500"
            />
          </div>

          <select
            value={diretoriaFilter}
            onChange={(e) => setDiretoriaFilter(e.target.value)}
            aria-label="Filtrar unidades por Diretoria de Ensino"
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <option value="all">Todas as Diretorias ({uniqueDiretorias.length})</option>
            {uniqueDiretorias.map((d) => (
              <option key={d.diretoriaEnsino} value={d.diretoriaEnsino}>
                DE {d.diretoriaEnsino} ({d.municipio})
              </option>
            ))}
          </select>
        </div>

        {filteredCatalog.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhuma unidade encontrada para os filtros aplicados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider font-bold text-[11px]">
                  <th className="py-2.5 px-2">Unidade Escolar</th>
                  <th className="py-2.5 px-2">Diretoria de Ensino</th>
                  <th className="py-2.5 px-2">Município</th>
                  <th className="py-2.5 px-2">Vínculos</th>
                  <th className="py-2.5 px-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredCatalog.map((entry) => {
                  const links = countLinksForEntry(entry);
                  const canEditEntry =
                    isSuperAdmin ||
                    (isApprovedManager && belongsToSchool(entry.name, teacher.school.name));
                  const hasAnyLink =
                    links.usersCount > 0 || links.turmasCount > 0 || links.studentsCount > 0;

                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="py-3 px-2">
                        <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{entry.name}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 mt-0.5 pl-5">
                          {entry.id}
                        </div>
                      </td>
                      <td className="py-3 px-2 font-semibold text-slate-700 dark:text-slate-200">
                        DE {entry.diretoriaEnsino}
                      </td>
                      <td className="py-3 px-2 text-slate-600 dark:text-slate-300">
                        {entry.municipio || 'São Paulo'}
                      </td>
                      <td className="py-3 px-2 text-slate-600 dark:text-slate-300 tabular-nums">
                        {links.usersCount} usuários · {links.turmasCount} turmas ·{' '}
                        {links.studentsCount} alunos
                      </td>
                      <td className="py-3 px-2 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEditEntry && (
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit className="w-3 h-3" />
                              <span>Editar</span>
                            </button>
                          )}

                          {isSuperAdmin && catalog.length > 1 && (
                            <button
                              type="button"
                              onClick={() => openMergeModalWith([entry.id])}
                              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <GitMerge className="w-3 h-3" />
                              <span>Mesclar</span>
                            </button>
                          )}

                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteCatalogEntry(entry)}
                              disabled={hasAnyLink}
                              title={
                                hasAnyLink
                                  ? 'Unidade com registros vinculados (use Mesclar primeiro)'
                                  : 'Excluir unidade sem vínculos'
                              }
                              className="p-1.5 border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {formModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/85 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {editingEntry ? 'Editar Unidade Escolar' : 'Cadastrar Nova Escola no Catálogo'}
              </h3>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSchoolForm} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Diretoria de Ensino
                </label>
                <input
                  type="text"
                  required
                  value={formDiretoria}
                  onChange={(e) => setFormDiretoria(e.target.value)}
                  placeholder="Ex: Leste 1, Centro-Sul, Sul 1"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100"
                />
                {formDiretoria.trim() && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Padrão exibido: DE {canonicalizeDiretoriaInput(formDiretoria)}
                  </p>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Município
                </label>
                <input
                  type="text"
                  required
                  value={formMunicipio}
                  onChange={(e) => setFormMunicipio(e.target.value)}
                  placeholder="São Paulo"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nome Oficial da Escola
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ex: E.E. PEI Irene Branco da Silva"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100"
                />
                {formName.trim() && formDiretoria.trim() && (
                  <p className="text-[11px] font-mono text-slate-400 mt-1">
                    ID canônico:{' '}
                    {toSchoolSlug(
                      canonicalizeDiretoriaInput(formDiretoria),
                      canonicalizeSchoolName(formName)
                    )}
                  </p>
                )}
              </div>

              {editingEntry && isSuperAdmin && (
                <label className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formCascadeRename}
                    onChange={(e) => setFormCascadeRename(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    Atualizar automaticamente usuários, turmas e prontuários vinculados a esta unidade na nuvem.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  className="px-3.5 py-2 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-lg font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{formSaving ? 'Salvando...' : 'Salvar Unidade'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {mergeModalOpen && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/85 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Consolidar e Mesclar Unidades Escolares
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Transfere todos os vínculos para a unidade oficial preservando integralmente os registros dos alunos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMergeModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleExecuteMerge} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  1. Unidades de Origem (serão mescladas e removidas)
                </label>
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-950">
                  {mergeableOptions.map((item) => {
                    const isTarget = item.id === mergeTargetId;
                    const checked = mergeSourceIds.includes(item.id);
                    const isGhost = item.id.startsWith('ghost_');
                    return (
                      <label
                        key={item.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer ${
                          isTarget ? 'opacity-45 cursor-not-allowed' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            disabled={isTarget}
                            checked={checked}
                            onChange={() => toggleMergeSource(item.id)}
                          />
                          <div className="truncate">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {item.name}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 ml-1.5">
                              · DE {item.diretoriaEnsino}
                              {isGhost ? ' · Fora do catálogo' : ''}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  2. Unidade Oficial de Destino (mantida como canônica)
                </label>
                <select
                  value={mergeTargetId}
                  onChange={(e) => {
                    const nextTarget = e.target.value;
                    setMergeTargetId(nextTarget);
                    setMergeSourceIds((prev) => prev.filter((id) => id !== nextTarget));
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · DE {c.diretoriaEnsino} ({c.municipio})
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold text-slate-700 dark:text-slate-200">
                  Impacto estimado na consolidação
                </div>
                <div className="text-slate-600 dark:text-slate-400 tabular-nums">
                  {mergePreviewStats.users} usuário(s) · {mergePreviewStats.turmas} turma(s) ·{' '}
                  {mergePreviewStats.students} prontuário(s) serão unificados sem perda de histórico.
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setMergeModalOpen(false)}
                  className="px-3.5 py-2 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-lg font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mergeExecuting || mergeSourceIds.length === 0 || !mergeTargetId}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>{mergeExecuting ? 'Mesclando...' : 'Confirmar Mesclagem'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
