import React, { useState, useEffect } from 'react';
import { Teacher, ScopedGoalConfigDoc } from '../types';
import {
  recordAuditLog,
  savePlatformGoalToFirestore,
  isFirebaseReadyForSync,
} from '../firebase';
import { appAlert, appConfirm } from '../utils/appDialogs';
import { saveGoalsToVault, loadGoalsFromVault } from '../utils/offlineDataVault';
import { enqueueOfflineOperation } from '../offlineSync';
import { 
  Target, Sliders, ShieldAlert, Check, HelpCircle, 
  AlertTriangle, Settings, Plus, Trash2, Power, Eye, 
  School as SchoolIcon, GraduationCap, Users as UsersIcon, Calendar, Info
} from 'lucide-react';

interface MetasViewProps {
  teacher: Teacher;
}

export interface PlatformIndicator {
  id: string;
  platform: string;
  name: string;
  unit: string;
  active: boolean;
  redMax: number;
  yellowMax: number;
  target: number;
  isCustom?: boolean;
}

export interface ScopedOverride {
  id: string;
  scopeType: 'escola' | 'serie' | 'turma';
  scopeValue: string;
  anoLetivo: string;
  indicators: PlatformIndicator[];
}

export const DEFAULT_INDICATORS: PlatformIndicator[] = [
  {
    id: "matific_ativos",
    platform: "matific",
    name: "(%) Alunos Ativos no Período",
    unit: "%",
    active: true,
    redMax: 0.50,
    yellowMax: 0.75,
    target: 0.80
  },
  {
    id: "matific_concluidas",
    platform: "matific",
    name: "Índice de Atividades Concluídas por Aluno",
    unit: "atividades",
    active: true,
    redMax: 2,
    yellowMax: 4,
    target: 5
  },
  {
    id: "alura_acessos",
    platform: "alura",
    name: "Índice de Acessos no Período",
    unit: "índice",
    active: true,
    redMax: 0.60,
    yellowMax: 0.80,
    target: 0.90
  },
  {
    id: "alura_avaliacoes",
    platform: "alura",
    name: "Média das Avaliações Mensais",
    unit: "nota",
    active: true,
    redMax: 4.0,
    yellowMax: 6.0,
    target: 7.0
  },
  {
    id: "speak_ativos",
    platform: "speak",
    name: "(%) Alunos Ativos no Período",
    unit: "%",
    active: true,
    redMax: 0.40,
    yellowMax: 0.80,
    target: 0.90
  },
  {
    id: "speak_licoes",
    platform: "speak",
    name: "Índice Semanal de Lições Realizadas por Aluno",
    unit: "lições",
    active: true,
    redMax: 0.20,
    yellowMax: 0.375,
    target: 0.40
  },
  {
    id: "redacao_concluidas",
    platform: "redacaoPaulista",
    name: "Índice de Redações Concluídas",
    unit: "redações",
    active: true,
    redMax: 0.40,
    yellowMax: 0.80,
    target: 0.90
  },
  {
    id: "tarefas_qualidade",
    platform: "tarefaSp",
    name: "Índice de Qualidade (IQ)",
    unit: "IQ",
    active: true,
    redMax: 0.50,
    yellowMax: 0.70,
    target: 0.80
  },
  {
    id: "leia_tempo",
    platform: "leiaSp",
    name: "Tempo Médio de Leitura por Aluno",
    unit: "minutos",
    active: true,
    redMax: 12,
    yellowMax: 25,
    target: 30
  }
];

export default function MetasView({ teacher }: MetasViewProps) {
  const isAdmin = 
    teacher.role === 'diretor' || 
    teacher.role === 'vice-diretor' || 
    teacher.role === 'coordenador' || 
    teacher.role === 'admin-geral' ||
    teacher.email === 'willian.arrepio@gmail.com';

  const PLATFORM_LABELS: Record<string, string> = {
    matific: 'Matific',
    alura: 'Alura',
    speak: 'Speak',
    redacaoPaulista: 'Redação Paulista',
    tarefaSp: 'Tarefas SP',
    leiaSp: 'Leia SP'
  };

  // Scopes options
  const schools = [teacher.school.name, "Todas as Escolas", "E.E. Dr. José de Alencar"];
  const grades = ["6º Ano", "7º Ano", "8º Ano", "9º Ano"];
  
  const getDynamicClasses = (): string[] => {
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
    return ["6ºA", "6ºB", "7ºA", "8ºA", "9ºA"];
  };

  const classes = getDynamicClasses();
  const yearsList = ["2026", "2027"];

  // State
  const [scopeType, setScopeType] = useState<'escola' | 'serie' | 'turma'>('serie');
  const [scopeValue, setScopeValue] = useState<string>('6º Ano');
  const [anoLetivo, setAnoLetivo] = useState<string>('2026');
  const [activePlatformFilter, setActivePlatformFilter] = useState<string>('Todas');

  const [indicators, setIndicators] = useState<PlatformIndicator[]>([]);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // New Indicator state
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newPlatform, setNewPlatform] = useState<string>('matific');
  const [newName, setNewName] = useState<string>('');
  const [newUnit, setNewUnit] = useState<string>('%');
  const [newRedMax, setNewRedMax] = useState<number>(0.50);
  const [newYellowMax, setNewYellowMax] = useState<number>(0.75);
  const [newTarget, setNewTarget] = useState<number>(0.80);

  // Set default scope value when scope type changes
  useEffect(() => {
    if (scopeType === 'escola') {
      setScopeValue(teacher.school.name);
    } else if (scopeType === 'serie') {
      setScopeValue('6º Ano');
    } else {
      setScopeValue('6ºA');
    }
  }, [scopeType, teacher]);

  // Load and merge config
  useEffect(() => {
    const applyLoadedGoals = (overrides: ScopedOverride[], defaults?: PlatformIndicator[] | null) => {
      const matched = overrides.find(
        (o) => o.scopeType === scopeType && o.scopeValue === scopeValue && o.anoLetivo === anoLetivo
      );
      if (matched) {
        setIndicators(matched.indicators);
      } else if (defaults && defaults.length > 0) {
        setIndicators(defaults);
      } else {
        setIndicators(JSON.parse(JSON.stringify(DEFAULT_INDICATORS)));
      }
    };

    const loadAll = async () => {
      const savedOverrides = localStorage.getItem('edugestor_scoped_goals_v2');
      const savedDefaults = localStorage.getItem('edugestor_general_indicators_v2');
      if (savedOverrides || savedDefaults) {
        applyLoadedGoals(
          savedOverrides ? JSON.parse(savedOverrides) : [],
          savedDefaults ? JSON.parse(savedDefaults) : null
        );
      } else {
        const fromIdb = await loadGoalsFromVault();
        applyLoadedGoals(
          (fromIdb.scopedOverrides as ScopedOverride[]) || [],
          (fromIdb.generalIndicators as PlatformIndicator[]) || null
        );
      }
    };

    void loadAll();

    const savedLogs = localStorage.getItem('edugestor_audit_logs');
    if (savedLogs) {
      setAuditLogs(JSON.parse(savedLogs));
    }

    const handleGoalsUpdated = () => {
      void loadAll();
    };
    window.addEventListener('edugestor_goals_updated', handleGoalsUpdated);
    return () => window.removeEventListener('edugestor_goals_updated', handleGoalsUpdated);
  }, [scopeType, scopeValue, anoLetivo]);

  // Save current configuration for scope
  const handleSaveConfig = () => {
    if (!isAdmin) {
      void appAlert('Apenas usuários autorizados (Direção, Coordenação) podem alterar as metas.', {
        title: 'Acesso Restrito',
        tone: 'warning',
      });
      return;
    }

    const savedOverrides = localStorage.getItem('edugestor_scoped_goals_v2');
    const overrides: ScopedOverride[] = savedOverrides ? JSON.parse(savedOverrides) : [];

    const existingIndex = overrides.findIndex(
      (o) => o.scopeType === scopeType && o.scopeValue === scopeValue && o.anoLetivo === anoLetivo
    );

    const newOverride: ScopedOverride = {
      id: `override_${scopeType}_${scopeValue.replace(/\s+/g, '_')}_${anoLetivo}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      scopeType,
      scopeValue,
      anoLetivo,
      indicators: indicators,
    };

    if (existingIndex >= 0) {
      overrides[existingIndex] = newOverride;
    } else {
      overrides.push(newOverride);
    }

    const cloudDocs: ScopedGoalConfigDoc[] = overrides.map((o) => ({
      ...o,
      schoolName: teacher.school.name,
      updatedAt: new Date().toISOString(),
      updatedBy: teacher.name,
    }));
    void saveGoalsToVault(cloudDocs, indicators);

    const cloudDoc: ScopedGoalConfigDoc = {
      ...newOverride,
      schoolName: teacher.school.name,
      updatedAt: new Date().toISOString(),
      updatedBy: teacher.name,
    };

    if (isFirebaseReadyForSync()) {
      savePlatformGoalToFirestore(cloudDoc).catch(() => {
        enqueueOfflineOperation('save_platform_goal', cloudDoc, `Metas ${scopeType}: ${scopeValue}`);
      });
    } else {
      enqueueOfflineOperation('save_platform_goal', cloudDoc, `Metas ${scopeType}: ${scopeValue}`);
    }

    const newLog = recordAuditLog({
      action: 'change_permission',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Metas alteradas no painel. Âmbito: ${scopeType.toUpperCase()} (${scopeValue}), Ano Letivo: ${anoLetivo}. Configurados ${indicators.length} indicadores.`,
      schoolName: teacher.school.name,
    });
    setAuditLogs((prev) => [newLog, ...prev.filter((l) => l.id !== newLog.id)].slice(0, 500));

    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const updateIndicatorField = (id: string, field: keyof PlatformIndicator, value: any) => {
    setIndicators(prev => prev.map(ind => {
      if (ind.id === id) {
        return { ...ind, [field]: value };
      }
      return ind;
    }));
  };

  const handleAddNewIndicator = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    const newInd: PlatformIndicator = {
      id: `custom_${newPlatform}_${Date.now()}`,
      platform: newPlatform,
      name: newName,
      unit: newUnit,
      active: true,
      redMax: Number(newRedMax),
      yellowMax: Number(newYellowMax),
      target: Number(newTarget),
      isCustom: true
    };

    setIndicators(prev => [...prev, newInd]);
    setShowAddForm(false);
    setNewName('');
    
    const newLog = recordAuditLog({
      action: 'create_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Novo indicador criado: "${newName}" para plataforma ${PLATFORM_LABELS[newPlatform]}.`,
      schoolName: teacher.school.name
    });
    setAuditLogs((prev) => [newLog, ...prev.filter((l) => l.id !== newLog.id)].slice(0, 500));
  };

  const handleDeleteIndicator = async (id: string, name: string) => {
    const confirmed = await appConfirm(`Deseja realmente remover o indicador "${name}"?`, {
      title: 'Remover Indicador',
      tone: 'danger',
      confirmLabel: 'Remover'
    });
    if (!confirmed) return;

    setIndicators(prev => prev.filter(ind => ind.id !== id));

    const newLog = recordAuditLog({
      action: 'soft_delete',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Indicador removido: "${name}".`,
      schoolName: teacher.school.name
    });
    setAuditLogs((prev) => [newLog, ...prev.filter((l) => l.id !== newLog.id)].slice(0, 500));
  };

  const filteredIndicators = activePlatformFilter === 'Todas'
    ? indicators
    : indicators.filter(ind => ind.platform === activePlatformFilter);

  return (
    <div className="space-y-6" id="metas-view-v2">
      {/* Title */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white flex items-center">
            <Target className="w-5 h-5 mr-2 text-blue-600" /> Metas das Plataformas Educacionais
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Cadastro, limites de farol pedagógico e customização de metas por Escola, Série, Turma e Ano Letivo.
          </p>
        </div>

        {isAdmin && (
          <div className="flex items-center space-x-2">
            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold px-3 py-2 rounded-lg flex items-center space-x-1 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Criar Novo Indicador</span>
            </button>

            <button
              onClick={handleSaveConfig}
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-lg flex items-center space-x-1.5 cursor-pointer shadow-xs transition-all"
              id="btn-save-meta-config"
            >
              {saveSuccess ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Configuração Salva!</span>
                </>
              ) : (
                <>
                  <Settings className="w-4 h-4" />
                  <span>Salvar Alterações</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Role Notice */}
      {!isAdmin && (
        <div className="bg-amber-50 dark:bg-amber-950/20 p-4 rounded-xl border border-amber-200 dark:border-amber-900/50 flex items-start space-x-3 text-xs text-amber-800 dark:text-amber-400">
          <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Aviso de Permissão (Visualização Somente Leitura)</p>
            <p>Seu perfil de <strong>Professor</strong> não permite alterar as metas oficiais cadastradas. Apenas usuários com perfil de <strong>Direção</strong>, <strong>Vice-Direção</strong> ou <strong>Coordenação Pedagógica</strong> possuem credenciais para editar e salvar novos alvos.</p>
          </div>
        </div>
      )}

      {/* Scope Settings Selector Panel */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center">
          <Sliders className="w-4 h-4 text-blue-600 mr-1.5" /> Escopo de Aplicação da Meta
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-1">
          {/* Scope Type */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase">Âmbito / Nível</label>
            <div className="flex bg-slate-50 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setScopeType('escola')}
                className={`flex-1 flex items-center justify-center space-x-1 py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition-all ${
                  scopeType === 'escola' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
                }`}
              >
                <SchoolIcon className="w-3.5 h-3.5" />
                <span>Escola</span>
              </button>
              <button
                type="button"
                onClick={() => setScopeType('serie')}
                className={`flex-1 flex items-center justify-center space-x-1 py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition-all ${
                  scopeType === 'serie' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Série</span>
              </button>
              <button
                type="button"
                onClick={() => setScopeType('turma')}
                className={`flex-1 flex items-center justify-center space-x-1 py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition-all ${
                  scopeType === 'turma' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
                }`}
              >
                <UsersIcon className="w-3.5 h-3.5" />
                <span>Turma</span>
              </button>
            </div>
          </div>

          {/* Scope Value */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase">Especificação</label>
            {scopeType === 'escola' && (
              <select
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden cursor-pointer"
              >
                {schools.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
            {scopeType === 'serie' && (
              <select
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden cursor-pointer"
              >
                {grades.map(g => <option key={g} value={g}>{g}</option>)}
              </select>
            )}
            {scopeType === 'turma' && (
              <select
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden cursor-pointer"
              >
                {classes.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
          </div>

          {/* Ano Letivo */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase">Ano Letivo</label>
            <select
              value={anoLetivo}
              onChange={(e) => setAnoLetivo(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden cursor-pointer"
            >
              {yearsList.map(y => <option key={y} value={y}>{y} Letivo</option>)}
            </select>
          </div>

          {/* Informative description */}
          <div className="bg-blue-50/50 dark:bg-blue-950/20 p-2.5 rounded-lg border border-blue-100 dark:border-blue-900/40 text-[10px] text-blue-700 dark:text-blue-300 flex items-start space-x-1.5 leading-snug">
            <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <span>As configurações efetuadas serão aplicadas ao âmbito selecionado. Caso não existam configurações específicas por Turma ou Escola, o sistema herda os parâmetros gerais definidos por Ano/Série como valor padrão.</span>
          </div>
        </div>
      </div>

      {/* Add New Indicator Form (Collapsible Card) */}
      {showAddForm && isAdmin && (
        <form onSubmit={handleAddNewIndicator} className="bg-slate-50 dark:bg-slate-900 p-5 rounded-2xl border border-blue-200 dark:border-blue-900/50 shadow-md space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
            <h4 className="text-xs font-bold text-slate-800 dark:text-white uppercase tracking-wider flex items-center">
              <Plus className="w-4 h-4 text-blue-600 mr-1.5" /> Cadastrar Novo Indicador Customizado
            </h4>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Plataforma Alvo</label>
              <select
                value={newPlatform}
                onChange={(e) => setNewPlatform(e.target.value)}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden cursor-pointer"
              >
                {Object.entries(PLATFORM_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 md:col-span-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Nome do Indicador</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ex: (%) Taxa de Frequência das Lições"
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Unidade de Medida</label>
              <input
                type="text"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                placeholder="Ex: %, livros, redações"
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Limite Vermelho (Menor que)</label>
              <input
                type="number"
                step="0.01"
                value={newRedMax}
                onChange={(e) => setNewRedMax(Number(e.target.value))}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden font-mono"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Limite Amarelo (Até)</label>
              <input
                type="number"
                step="0.01"
                value={newYellowMax}
                onChange={(e) => setNewYellowMax(Number(e.target.value))}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden font-mono"
                required
              />
            </div>

            <div className="space-y-1 md:col-span-3">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Valor Meta Ideal (Alvo)</label>
              <input
                type="number"
                step="0.01"
                value={newTarget}
                onChange={(e) => setNewTarget(Number(e.target.value))}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold focus:outline-hidden font-mono"
                required
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-lg flex items-center space-x-1 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Adicionar Indicador</span>
            </button>
          </div>
        </form>
      )}

      {/* Platform Indicators Config List */}
      <div className="space-y-4">
        {/* Platform Selection Tabs */}
        <div className="flex items-center space-x-2 overflow-x-auto pb-1 scrollbar-thin">
          {['Todas', 'matific', 'alura', 'speak', 'redacaoPaulista', 'tarefaSp', 'leiaSp'].map(platform => (
            <button
              key={platform}
              onClick={() => setActivePlatformFilter(platform)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold shrink-0 transition-all cursor-pointer ${
                activePlatformFilter === platform
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 shadow-xs'
                  : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-750'
              }`}
            >
              {platform === 'Todas' ? 'Todas as Plataformas' : PLATFORM_LABELS[platform]}
            </button>
          ))}
        </div>

        {/* Indicators Cards List */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredIndicators.map((ind) => {
            const isMatPercent = ind.unit === '%';
            return (
              <div 
                key={ind.id} 
                className={`bg-white dark:bg-slate-800 p-5 rounded-2xl border transition-all duration-300 space-y-4 shadow-xs relative ${
                  !ind.active ? 'opacity-50 border-slate-200 dark:border-slate-800' : 'border-slate-200 dark:border-slate-750 hover:border-blue-500/50'
                }`}
              >
                {/* Header */}
                <div className="flex justify-between items-start">
                  <div>
                    <span className="bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-md">
                      {PLATFORM_LABELS[ind.platform]}
                    </span>
                    <h4 className="text-xs font-bold text-slate-800 dark:text-white mt-1.5 flex items-center">
                      {ind.name}
                      {ind.isCustom && (
                        <span className="ml-1.5 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 text-[8px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded">
                          Personalizado
                        </span>
                      )}
                    </h4>
                  </div>

                  <div className="flex items-center space-x-1.5 shrink-0">
                    {/* Active Switch */}
                    <button
                      type="button"
                      onClick={() => updateIndicatorField(ind.id, 'active', !ind.active)}
                      disabled={!isAdmin}
                      className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                        ind.active ? 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/50'
                      }`}
                      title={ind.active ? "Desativar Indicador" : "Ativar Indicador"}
                    >
                      <Power className="w-4 h-4" />
                    </button>

                    {/* Delete Custom Indicator */}
                    {ind.isCustom && isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeleteIndicator(ind.id, ind.name)}
                        className="p-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer transition-colors"
                        title="Excluir Indicador"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Range thresholds inputs */}
                <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-750/50">
                  {/* Red Farol limits */}
                  <div className="space-y-1">
                    <div className="flex items-center space-x-1">
                      <div className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0"></div>
                      <span className="text-[10px] text-slate-400 font-bold uppercase">Vermelho</span>
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!ind.active || !isAdmin}
                        value={ind.redMax}
                        onChange={(e) => updateIndicatorField(ind.id, 'redMax', Number(e.target.value))}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 px-2 py-1.5 rounded-lg text-xs font-bold focus:outline-hidden font-mono"
                      />
                      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-slate-400">
                        {isMatPercent ? 'x100' : ind.unit}
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-400 font-medium">Menor que {ind.redMax}</p>
                  </div>

                  {/* Yellow Farol limits */}
                  <div className="space-y-1">
                    <div className="flex items-center space-x-1">
                      <div className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0"></div>
                      <span className="text-[10px] text-slate-400 font-bold uppercase">Amarelo</span>
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!ind.active || !isAdmin}
                        value={ind.yellowMax}
                        onChange={(e) => updateIndicatorField(ind.id, 'yellowMax', Number(e.target.value))}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 px-2 py-1.5 rounded-lg text-xs font-bold focus:outline-hidden font-mono"
                      />
                      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-slate-400">
                        {isMatPercent ? 'x100' : ind.unit}
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-400 font-medium">Entre {ind.redMax} e {ind.yellowMax}</p>
                  </div>

                  {/* Green Farol limits */}
                  <div className="space-y-1">
                    <div className="flex items-center space-x-1">
                      <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0"></div>
                      <span className="text-[10px] text-slate-400 font-bold uppercase">Verde</span>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 px-2 py-1.5 rounded-lg text-xs font-black text-center font-mono">
                      &gt; {ind.yellowMax}
                    </div>
                    <p className="text-[9px] text-slate-400 font-medium">Acima de {ind.yellowMax}</p>
                  </div>
                </div>

                {/* Meta Target Ideal */}
                <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 dark:border-slate-750/50">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Valor Alvo do Período (Meta)</span>
                  <div className="relative w-36">
                    <input
                      type="number"
                      step="0.01"
                      disabled={!ind.active || !isAdmin}
                      value={ind.target}
                      onChange={(e) => updateIndicatorField(ind.id, 'target', Number(e.target.value))}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 px-2 py-1 rounded-lg text-xs font-bold focus:outline-hidden text-right font-mono pr-8"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-bold text-slate-400">
                      {ind.unit}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Audit Log (Only visible in this view) */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center">
          <Calendar className="w-4 h-4 text-blue-600 mr-1.5" /> Auditoria de Metas Recentes
        </h3>
        
        <div className="space-y-2.5 max-h-[160px] overflow-y-auto pr-1">
          {auditLogs
            .filter(log => log.details.includes('meta') || log.details.includes('Meta') || log.action?.includes('goals') || log.details.includes('indicador'))
            .map((log) => (
              <div key={log.id} className="text-[11px] p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 flex justify-between items-start gap-4">
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-700 dark:text-slate-300">
                    {log.details}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Por: <strong>{log.userName}</strong> ({log.userRole})
                  </p>
                </div>
                <span className="text-[10px] text-slate-400 font-mono shrink-0">
                  {new Date(log.timestamp).toLocaleString('pt-BR')}
                </span>
              </div>
            ))}
          {auditLogs.filter(log => log.details.includes('meta') || log.details.includes('Meta') || log.action?.includes('goals') || log.details.includes('indicador')).length === 0 && (
            <p className="text-xs text-slate-400 dark:text-slate-500 py-3 text-center">Nenhuma alteração de metas ou indicadores registrada nesta sessão.</p>
          )}
        </div>
      </div>
    </div>
  );
}
