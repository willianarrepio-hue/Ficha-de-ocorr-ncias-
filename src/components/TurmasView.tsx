import React, { useState, useEffect } from 'react';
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
  Upload
} from 'lucide-react';
import { Student, Teacher, TurmaData } from '../types';
import { mockAllTeachers, deduplicateTeachers } from '../mockData';
import ExportSedModal from './ExportSedModal';
import ImportSedModal from './ImportSedModal';
import { canImportSedRoster } from '../utils/sedCsvImporter';
import {
  saveTurmaToFirestore,
  saveTeacherToFirestore,
  batchSyncStudents,
  recordAuditLog,
  isFirebaseReadyForSync
} from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';
import { appAlert, appConfirm } from '../utils/appDialogs';

interface TurmasViewProps {
  teacher: Teacher;
  students?: Student[];
  setStudents?: React.Dispatch<React.SetStateAction<Student[]>>;
}

export default function TurmasView({ teacher, students, setStudents }: TurmasViewProps) {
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
  const allowSedImport = canImportSedRoster(teacher);

  // Load from localstorage or initialize
  const [turmas, setTurmas] = useState<TurmaData[]>(() => {
    const saved = localStorage.getItem('edugestor_turmas');
    if (saved) return JSON.parse(saved);
    
    // Initial mock list
    const initial: TurmaData[] = [
      {
        id: 't_1',
        name: '6ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. João Silva', 'Prof. Ana Oliveira'],
        disciplines: ['Língua Portuguesa', 'Matemática', 'Projeto de Vida'],
        createdAt: new Date().toISOString()
      },
      {
        id: 't_2',
        name: '6ºB',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. João Silva', 'Prof. Carlos Santos'],
        disciplines: ['Língua Portuguesa', 'Matemática', 'Arte'],
        createdAt: new Date().toISOString()
      },
      {
        id: 't_3',
        name: '7ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. João Silva', 'Prof. Ana Oliveira', 'Prof. Marina Souza'],
        disciplines: ['Matemática', 'História', 'Inglês'],
        createdAt: new Date().toISOString()
      },
      {
        id: 't_4',
        name: '8ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. Ana Oliveira', 'Prof. Marina Souza'],
        disciplines: ['Língua Portuguesa', 'História', 'Tecnologia e Inovação'],
        createdAt: new Date().toISOString()
      },
      {
        id: 't_5',
        name: '9ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Leandro Souza', 'Prof. Carlos Santos', 'Prof. Marina Souza'],
        disciplines: ['Língua Portuguesa', 'Arte', 'Inglês'],
        createdAt: new Date().toISOString()
      },
      {
        id: 't_6',
        name: '9ºB',
        year: '2025',
        status: 'archived',
        teachers: ['Prof. Carlos Santos'],
        disciplines: ['Arte'],
        createdAt: new Date().toISOString()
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
        setTurmas(detail);
      } else {
        const saved = localStorage.getItem('edugestor_turmas');
        if (saved) setTurmas(JSON.parse(saved));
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

  // Form State
  const [formName, setFormName] = useState('');
  const [formYear, setFormYear] = useState('2026');
  const [selectedTeachers, setSelectedTeachers] = useState<string[]>([]);
  const [formDisciplines, setFormDisciplines] = useState('');

  const syncTurmaAndRelatedAuth = (targetTurma: TurmaData, updatedTeachersList?: Teacher[]) => {
    const teachersCtx = updatedTeachersList || registeredTeachers;
    const affectedStudents = studentsList.filter((s) => s.turma === targetTurma.name);
    if (isFirebaseReadyForSync()) {
      saveTurmaToFirestore(targetTurma, teachersCtx).catch(() => {
        enqueueOfflineOperation('save_turma', targetTurma, `Turma ${targetTurma.name}`);
      });
      if (affectedStudents.length > 0) {
        batchSyncStudents(affectedStudents).catch(() => {
          enqueueOfflineOperation('batch_sync', affectedStudents, `Permissões da turma ${targetTurma.name}`);
        });
      }
    } else {
      enqueueOfflineOperation('save_turma', targetTurma, `Turma ${targetTurma.name}`);
      if (affectedStudents.length > 0) {
        enqueueOfflineOperation('batch_sync', affectedStudents, `Permissões da turma ${targetTurma.name}`);
      }
    }
  };

  const syncLinkedTeachersForTurma = (turmaName: string, linkedTeacherNames: string[]): Teacher[] => {
    const selectedSet = new Set(linkedTeacherNames);
    const changedTeachers: Teacher[] = [];
    const nextTeachers = registeredTeachers.map((t) => {
      const hasTurma = (t.turmas || []).includes(turmaName);
      const shouldHave = selectedSet.has(t.name);
      if (shouldHave && !hasTurma) {
        const updatedT = { ...t, turmas: [...(t.turmas || []), turmaName] };
        changedTeachers.push(updatedT);
        return updatedT;
      }
      if (!shouldHave && hasTurma && t.role === 'professor') {
        const updatedT = { ...t, turmas: (t.turmas || []).filter((tm) => tm !== turmaName) };
        changedTeachers.push(updatedT);
        return updatedT;
      }
      return t;
    });

    if (changedTeachers.length > 0) {
      setRegisteredTeachers(nextTeachers);
      localStorage.setItem('edugestor_active_users', JSON.stringify(nextTeachers));
      window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: nextTeachers }));
      for (const ct of changedTeachers) {
        if (isFirebaseReadyForSync()) {
          saveTeacherToFirestore(ct, nextTeachers).catch(() => {
            enqueueOfflineOperation('save_teacher', ct, `Vínculo de ${ct.name} à turma ${turmaName}`);
          });
        } else {
          enqueueOfflineOperation('save_teacher', ct, `Vínculo de ${ct.name} à turma ${turmaName}`);
        }
      }
    }
    return nextTeachers;
  };

  const saveToLocalStorage = (updatedTurmas: TurmaData[]) => {
    setTurmas(updatedTurmas);
    localStorage.setItem('edugestor_turmas', JSON.stringify(updatedTurmas));
    window.dispatchEvent(new CustomEvent('edugestor_turmas_updated', { detail: updatedTurmas }));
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
    setSelectedTeachers([]);
    setFormDisciplines('');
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

  const handleCreateTurma = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      void appAlert('O nome da turma é obrigatório.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    const newTurma: TurmaData = {
      id: 't_' + Date.now(),
      name: formName.trim().toUpperCase(),
      year: formYear,
      status: 'active',
      teachers: selectedTeachers,
      disciplines: formDisciplines.split(',').map(d => d.trim()).filter(Boolean),
      createdAt: new Date().toISOString()
    };

    const updated = [...turmas, newTurma];
    saveToLocalStorage(updated);
    const updatedTeachers = syncLinkedTeachersForTurma(newTurma.name, selectedTeachers);
    syncTurmaAndRelatedAuth(newTurma, updatedTeachers);
    logAudit('create_turma', `Criou nova turma "${newTurma.name}" com ${selectedTeachers.length} professores vinculados para o ano letivo ${newTurma.year}.`);
    setShowAddModal(false);
    resetForm();
  };

  const handleStartEdit = (t: TurmaData) => {
    setEditingTurma(t);
    setFormName(t.name);
    setFormYear(t.year);
    setSelectedTeachers(t.teachers || []);
    setFormDisciplines(t.disciplines.join(', '));
    setShowAddModal(true);
  };

  const handleUpdateTurma = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTurma) return;

    let editedObj: TurmaData | null = null;
    const updated = turmas.map(t => {
      if (t.id === editingTurma.id) {
        editedObj = {
          ...t,
          name: formName.trim().toUpperCase(),
          year: formYear,
          teachers: selectedTeachers,
          disciplines: formDisciplines.split(',').map(d => d.trim()).filter(Boolean)
        };
        return editedObj;
      }
      return t;
    });

    saveToLocalStorage(updated);
    if (editedObj) {
      const updatedTeachers = syncLinkedTeachersForTurma((editedObj as TurmaData).name, selectedTeachers);
      syncTurmaAndRelatedAuth(editedObj, updatedTeachers);
    }
    logAudit('edit_turma', `Editou dados cadastrais da turma "${editingTurma.name}" (${selectedTeachers.length} professores vinculados).`);
    setShowAddModal(false);
    resetForm();
  };

  const handleArchiveTurma = async (t: TurmaData) => {
    const confirmed = await appConfirm(`Tem certeza de que deseja arquivar a turma ${t.name} (${t.year})?`, {
      title: 'Arquivar Turma',
      tone: 'warning',
      confirmLabel: 'Arquivar',
    });
    if (!confirmed) return;

    const archivedTurma: TurmaData = { ...t, status: 'archived' };
    const updated = turmas.map(item => (item.id === t.id ? archivedTurma : item));

    saveToLocalStorage(updated);
    syncTurmaAndRelatedAuth(archivedTurma);
    logAudit('archive_turma', `Arquivou a turma escolar "${t.name}" (${t.year}).`);
  };

  const handleReactivateTurma = async (t: TurmaData) => {
    const confirmed = await appConfirm(`Tem certeza de que deseja reativar a turma ${t.name} (${t.year})?`, {
      title: 'Reativar Turma',
      tone: 'info',
      confirmLabel: 'Reativar',
    });
    if (!confirmed) return;

    const reactivatedTurma: TurmaData = { ...t, status: 'active' };
    const updated = turmas.map(item => (item.id === t.id ? reactivatedTurma : item));

    saveToLocalStorage(updated);
    syncTurmaAndRelatedAuth(reactivatedTurma);
    logAudit('reactivate_turma', `Reativou e homologou a turma escolar "${t.name}" (${t.year}).`);
  };

  const filteredTurmas = turmas.filter(t => {
    const matchesTab = t.status === tab;
    const matchesSearch = t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          t.teachers.some(tch => tch.toLowerCase().includes(searchQuery.toLowerCase())) ||
                          t.disciplines.some(d => d.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesTab && matchesSearch;
  });

  return (
    <div className="space-y-6" id="gestao-turmas-view">
      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white flex items-center">
            <School className="w-5 h-5 mr-2 text-blue-600 dark:text-blue-400" /> Gestão de Turmas
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            Gerencie as turmas, atribua ano letivo, vincule professores e organize componentes curriculares.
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
              title="Importar ou atualizar lista de turma a partir de arquivo CSV da SED"
            >
              <Upload className="w-4 h-4" />
              <span>Importar CSV (SED)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelectedExportTurma('todas');
              setShowExportModal(true);
            }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs px-3.5 py-2.5 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
            title="Exportar planilhas bimestrais de turmas para a SEDUC"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Exportar SED (.xlsx / .csv)</span>
          </button>

          <button
            onClick={() => {
              resetForm();
              setShowAddModal(true);
            }}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-4 py-2.5 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Criar Nova Turma</span>
          </button>
        </div>
      </div>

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

      {/* Navigation Tabs and Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-850 shadow-xs">
        <div className="flex space-x-2">
          <button
            onClick={() => setTab('active')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              tab === 'active'
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 border border-blue-200 dark:border-blue-900/50'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
            }`}
          >
            Turmas Ativas ({turmas.filter(t => t.status === 'active').length})
          </button>
          <button
            onClick={() => setTab('archived')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              tab === 'archived'
                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
            }`}
          >
            Turmas Arquivadas ({turmas.filter(t => t.status === 'archived').length})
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
            Não há turmas correspondentes na lista de {tab === 'active' ? 'ativas' : 'arquivadas'}. Crie uma nova para começar.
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
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center font-mono">
                      Turma {t.name}
                    </h3>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider flex items-center mt-0.5">
                      <Calendar className="w-3 h-3 mr-1 text-slate-400" /> Ano Letivo: {t.year}
                    </p>
                  </div>

                  <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                    t.status === 'active'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/40'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/20 dark:text-amber-400 border border-amber-200 dark:border-amber-900/40'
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

                <button
                  onClick={() => handleStartEdit(t)}
                  className="p-2 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 rounded-lg cursor-pointer transition-colors"
                  title="Editar Turma"
                >
                  <Edit className="w-4 h-4" />
                </button>

                {t.status === 'active' ? (
                  <button
                    onClick={() => handleArchiveTurma(t)}
                    className="p-2 text-slate-500 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400 bg-slate-50 dark:bg-slate-800 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 rounded-lg cursor-pointer transition-colors"
                    title="Arquivar Turma"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={() => handleReactivateTurma(t)}
                    className="p-2 text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 rounded-lg cursor-pointer transition-colors"
                    title="Reativar Turma"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Creation / Editing Modal */}
      {showAddModal && (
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
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 focus:outline-hidden text-xs cursor-pointer"
                >
                  <option value="2026">2026</option>
                  <option value="2025">2025</option>
                  <option value="2024">2024</option>
                </select>
              </div>

              {/* Multi-select Checklist de Professores Cadastrados na Base */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="font-bold text-slate-700 dark:text-slate-300">
                    Professores Vinculados que Lecionam na Turma
                  </label>
                  <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded-full border border-blue-200 dark:border-blue-900">
                    {selectedTeachers.length} selecionado(s)
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Selecione abaixo os professores cadastrados na base de dados da escola para lecionar nesta turma:
                </p>
                <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                  {registeredTeachers.map((prof, idx) => {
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
                        <div className="flex items-center space-x-2.5">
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
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 uppercase font-mono shrink-0 ml-2">
                          {prof.role}
                        </span>
                      </button>
                    );
                  })}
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
                  onClick={() => setShowAddModal(false)}
                  className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold px-4 py-2 rounded-lg cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-4 py-2 rounded-lg cursor-pointer transition-colors flex items-center space-x-1"
                >
                  <Check className="w-4 h-4" />
                  <span>{editingTurma ? 'Salvar Alterações' : 'Criar Turma'}</span>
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
