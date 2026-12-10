import React, { useState, useEffect } from 'react';
import { Student, Teacher } from '../types';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  LineChart, Line, ComposedChart, Area, AreaChart
} from 'recharts';
import { 
  Activity, Sliders, Filter, BarChart2, TrendingUp, Award, CheckCircle, 
  AlertTriangle, HelpCircle, Eye, EyeOff, Sparkles, BookOpen, Users,
  School, GraduationCap, ChevronRight, User, TrendingDown, Minus
} from 'lucide-react';
import { DEFAULT_INDICATORS, PlatformIndicator, ScopedOverride } from './MetasView';

const PLATFORM_LABELS: Record<string, string> = {
  matific: 'Matific',
  alura: 'Alura',
  speak: 'Speak',
  redacaoPaulista: 'Redação Paulista',
  tarefaSp: 'Tarefas SP',
  leiaSp: 'Leia SP'
};

interface EngajamentoViewProps {
  students: Student[];
  teacher: Teacher;
}

// Helpers to get current and previous values of indicators for a student
export function getStudentIndicatorValue(student: Student, id: string): number {
  switch (id) {
    case 'matific_ativos':
      return (student.metrics.matific || 0) / 100;
    case 'matific_concluidas':
      return Number(((student.metrics.matific || 0) / 15).toFixed(2));
    case 'alura_acessos':
      return (student.metrics.alura || 0) / 100;
    case 'alura_avaliacoes':
      return Number(((student.metrics.alura || 0) / 10 * 0.8).toFixed(1));
    case 'speak_ativos':
      return (student.metrics.speak || 0) / 100;
    case 'speak_licoes':
      return Number(((student.metrics.speak || 0) / 200).toFixed(3));
    case 'redacao_concluidas':
      return Number(((student.metrics.redacaoPaulista || 0) / 3).toFixed(2));
    case 'tarefas_qualidade':
      return (student.metrics.tarefaSp || 0) / 100;
    case 'leia_tempo':
      return (student.metrics.leiaSp || 0) * 5;
    default:
      return (student.metrics.tarefaSp || 50) / 100;
  }
}

export function getStudentPreviousIndicatorValue(student: Student, id: string): number {
  const current = getStudentIndicatorValue(student, id);
  // deterministic slightly different previous value based on student id and indicator
  const seed = (Number(student.id) || 1) * id.length;
  const delta = ((seed % 5) - 2) * 0.04 * current; // -8% to +8%
  return Math.max(0, Number((current - delta).toFixed(3)));
}

export default function EngajamentoView({ students, teacher }: EngajamentoViewProps) {
  // Query / Analysis Levels: 'escola' | 'serie' | 'turma' | 'individual'
  const [analysisLevel, setAnalysisLevel] = useState<'escola' | 'serie' | 'turma' | 'individual'>('turma');

  // Filters state
  const [selectedTurma, setSelectedTurma] = useState<string>('6ºA');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(students[0]?.id || '1');
  const [selectedBimester, setSelectedBimester] = useState<string>('2º Bimestre');
  const [anoLetivo, setAnoLetivo] = useState<string>('2026');

  // Sync / Auto-correct selected class to always point to a valid available class
  useEffect(() => {
    const available = Array.from(new Set(students.map(s => s.turma))).sort();
    if (available.length > 0 && !available.includes(selectedTurma)) {
      setSelectedTurma(available[0]);
    }
  }, [students, selectedTurma]);

  const [goalsVersion, setGoalsVersion] = useState(0);

  useEffect(() => {
    const handleGoals = () => setGoalsVersion((v) => v + 1);
    window.addEventListener('edugestor_goals_updated', handleGoals);
    return () => window.removeEventListener('edugestor_goals_updated', handleGoals);
  }, []);

  // Load configured goals helper
  const getActiveIndicators = (scopeType: 'escola' | 'serie' | 'turma', scopeValue: string): PlatformIndicator[] => {
    void goalsVersion;
    const savedOverrides = localStorage.getItem('edugestor_scoped_goals_v2');
    if (savedOverrides) {
      try {
        const overrides: ScopedOverride[] = JSON.parse(savedOverrides);
        const matched = overrides.find(o => 
          o.scopeType === scopeType && 
          o.scopeValue === scopeValue && 
          o.anoLetivo === anoLetivo
        );
        if (matched) return matched.indicators;
      } catch (e) {
        console.error(e);
      }
    }
    
    const savedDefaults = localStorage.getItem('edugestor_general_indicators_v2');
    if (savedDefaults) {
      try {
        return JSON.parse(savedDefaults);
      } catch (e) {}
    }
    return DEFAULT_INDICATORS;
  };

  const getStudentGrade = (turma: string) => {
    if (turma.includes('6º')) return '6º Ano';
    if (turma.includes('7º')) return '7º Ano';
    if (turma.includes('8º')) return '8º Ano';
    if (turma.includes('9º')) return '9º Ano';
    return '6º Ano';
  };

  const formatIndicatorValue = (value: number, unit: string) => {
    if (unit === '%') {
      return `${Math.round(value * 100)}%`;
    }
    return `${value.toFixed(1)} ${unit}`;
  };

  const getStatusColor = (value: number, redMax: number, yellowMax: number): 'red' | 'yellow' | 'green' => {
    if (value < redMax) return 'red';
    if (value > yellowMax) return 'green';
    return 'yellow';
  };

  // List of available turmas
  const availableTurmas = Array.from(new Set(students.map(s => s.turma))).sort();

  // Active student object helper
  const activeStudent = students.find(s => s.id === selectedStudentId) || students[0];

  // -------------------------------------------------------------
  // DATA PREPARATION FOR EACH OF THE 4 LEVELS
  // -------------------------------------------------------------

  // -- 1. INDIVIDUAL LEVEL CALCULATIONS
  const getIndividualData = () => {
    if (!activeStudent) return [];
    const grade = getStudentGrade(activeStudent.turma);
    const indicatorsList = getActiveIndicators('turma', activeStudent.turma).filter(ind => ind.active);

    return indicatorsList.map(ind => {
      const current = getStudentIndicatorValue(activeStudent, ind.id);
      const previous = getStudentPreviousIndicatorValue(activeStudent, ind.id);
      const status = getStatusColor(current, ind.redMax, ind.yellowMax);

      let trend: 'up' | 'stable' | 'down' = 'stable';
      if (current > previous * 1.02) trend = 'up';
      else if (current < previous * 0.98) trend = 'down';

      return {
        ...ind,
        current,
        previous,
        status,
        trend
      };
    });
  };

  // -- 2. TURMA LEVEL CALCULATIONS
  const getTurmaData = () => {
    const turmaStudents = students.filter(s => s.turma === selectedTurma);
    if (turmaStudents.length === 0) return [];

    const indicatorsList = getActiveIndicators('turma', selectedTurma).filter(ind => ind.active);

    return indicatorsList.map(ind => {
      let currentSum = 0;
      let previousSum = 0;
      let redCount = 0;
      let yellowCount = 0;
      let greenCount = 0;
      const redStudents: string[] = [];

      turmaStudents.forEach(s => {
        const val = getStudentIndicatorValue(s, ind.id);
        const prevVal = getStudentPreviousIndicatorValue(s, ind.id);
        currentSum += val;
        previousSum += prevVal;

        const stat = getStatusColor(val, ind.redMax, ind.yellowMax);
        if (stat === 'red') {
          redCount++;
          redStudents.push(s.name);
        } else if (stat === 'yellow') {
          yellowCount++;
        } else {
          greenCount++;
        }
      });

      const currentAvg = currentSum / turmaStudents.length;
      const previousAvg = previousSum / turmaStudents.length;
      const status = getStatusColor(currentAvg, ind.redMax, ind.yellowMax);

      let trend: 'up' | 'stable' | 'down' = 'stable';
      if (currentAvg > previousAvg * 1.01) trend = 'up';
      else if (currentAvg < previousAvg * 0.99) trend = 'down';

      return {
        ...ind,
        currentAvg,
        previousAvg,
        status,
        trend,
        distribution: { red: redCount, yellow: yellowCount, green: greenCount },
        redStudents
      };
    });
  };

  // -- 3. SÉRIE LEVEL CALCULATIONS
  const getSerieData = () => {
    const grade = getStudentGrade(selectedTurma); // derived grade from active selectedTurma, e.g. "6º Ano"
    const gradeStudents = students.filter(s => getStudentGrade(s.turma) === grade);
    const gradeIndicators = getActiveIndicators('serie', grade).filter(ind => ind.active);

    // Group by classes of this grade
    const gradeClasses = Array.from(new Set(gradeStudents.map(s => s.turma))).sort();

    return gradeIndicators.map(ind => {
      let totalSum = 0;
      let totalPrevSum = 0;
      
      const classAverages = gradeClasses.map(c => {
        const classSts = gradeStudents.filter(s => s.turma === c);
        const avg = classSts.reduce((acc, s) => acc + getStudentIndicatorValue(s, ind.id), 0) / (classSts.length || 1);
        return {
          class: c,
          value: avg
        };
      });

      gradeStudents.forEach(s => {
        totalSum += getStudentIndicatorValue(s, ind.id);
        totalPrevSum += getStudentPreviousIndicatorValue(s, ind.id);
      });

      const overallAvg = totalSum / (gradeStudents.length || 1);
      const overallPrevAvg = totalPrevSum / (gradeStudents.length || 1);
      const status = getStatusColor(overallAvg, ind.redMax, ind.yellowMax);

      let trend: 'up' | 'stable' | 'down' = 'stable';
      if (overallAvg > overallPrevAvg * 1.01) trend = 'up';
      else if (overallAvg < overallPrevAvg * 0.99) trend = 'down';

      return {
        ...ind,
        overallAvg,
        overallPrevAvg,
        status,
        trend,
        classAverages
      };
    });
  };

  // -- 4. ESCOLA LEVEL CALCULATIONS (General matrices)
  const getEscolaData = () => {
    const schoolIndicators = getActiveIndicators('escola', teacher.school.name).filter(ind => ind.active);
    
    // We will calculate a matrix: Classes x Indicators status
    const matrix = availableTurmas.map(t => {
      const classStudents = students.filter(s => s.turma === t);
      const rowIndicators = schoolIndicators.map(ind => {
        const avg = classStudents.reduce((acc, s) => acc + getStudentIndicatorValue(s, ind.id), 0) / (classStudents.length || 1);
        const status = getStatusColor(avg, ind.redMax, ind.yellowMax);
        return {
          id: ind.id,
          platform: ind.platform,
          name: ind.name,
          avg,
          status
        };
      });

      return {
        turma: t,
        grade: getStudentGrade(t),
        rowIndicators,
        totalStudents: classStudents.length
      };
    });

    // Summary of platform scores schoolwide
    const platformSummaries = ['matific', 'alura', 'speak', 'redacaoPaulista', 'tarefaSp', 'leiaSp'].map(plat => {
      const platInds = schoolIndicators.filter(i => i.platform === plat);
      let sumCurrent = 0;
      let count = 0;

      students.forEach(s => {
        platInds.forEach(ind => {
          sumCurrent += getStudentIndicatorValue(s, ind.id);
          count++;
        });
      });

      const average = count > 0 ? sumCurrent / count : 0;
      // Define status based on general default indicators
      const template = DEFAULT_INDICATORS.find(i => i.platform === plat) || DEFAULT_INDICATORS[0];
      const status = getStatusColor(average, template.redMax, template.yellowMax);

      return {
        platform: plat,
        label: plat === 'redacaoPaulista' ? 'Redação Paulista' : plat === 'tarefaSp' ? 'Tarefas SP' : plat === 'leiaSp' ? 'Leia SP' : plat.charAt(0).toUpperCase() + plat.slice(1),
        average,
        status,
        unit: template.unit
      };
    });

    return { matrix, platformSummaries };
  };

  // Render trend icon helper
  const renderTrendBadge = (trend: 'up' | 'stable' | 'down') => {
    if (trend === 'up') {
      return (
        <span className="inline-flex items-center space-x-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/40 text-[10px] font-black px-2 py-0.5 rounded-full" title="Evolução: Em Crescimento">
          <TrendingUp className="w-3.5 h-3.5" />
          <span>Crescimento</span>
        </span>
      );
    }
    if (trend === 'down') {
      return (
        <span className="inline-flex items-center space-x-1 bg-rose-50 text-rose-700 dark:bg-rose-950/20 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40 text-[10px] font-black px-2 py-0.5 rounded-full" title="Evolução: Em Queda">
          <TrendingDown className="w-3.5 h-3.5" />
          <span>Em Queda</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center space-x-1 bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400 border border-slate-200 dark:border-slate-800 text-[10px] font-black px-2 py-0.5 rounded-full" title="Evolução: Estável">
        <Minus className="w-3.5 h-3.5" />
        <span>Estável</span>
      </span>
    );
  };

  // Render Farol light helper
  const renderFarolLight = (status: 'red' | 'yellow' | 'green') => {
    if (status === 'red') {
      return (
        <div className="flex items-center space-x-1.5 bg-rose-50 dark:bg-rose-950/20 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-900/50">
          <div className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse"></div>
          <span className="text-[9px] font-extrabold uppercase text-rose-600 dark:text-rose-400">Crítico</span>
        </div>
      );
    }
    if (status === 'yellow') {
      return (
        <div className="flex items-center space-x-1.5 bg-amber-50 dark:bg-amber-950/20 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-900/50">
          <div className="w-2.5 h-2.5 rounded-full bg-amber-500"></div>
          <span className="text-[9px] font-extrabold uppercase text-amber-600 dark:text-amber-400">Atenção</span>
        </div>
      );
    }
    return (
      <div className="flex items-center space-x-1.5 bg-emerald-50 dark:bg-emerald-950/20 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-900/50">
        <div className="w-2.5 h-2.5 rounded-full bg-emerald-600"></div>
        <span className="text-[9px] font-extrabold uppercase text-emerald-600 dark:text-emerald-400">Atingido</span>
      </div>
    );
  };

  // Load level-specific datasets
  const individualData = getIndividualData();
  const turmaData = getTurmaData();
  const competenceData = getSerieData();
  const { matrix, platformSummaries } = getEscolaData();

  return (
    <div className="space-y-6" id="engajamento-v2">
      {/* Title */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white flex items-center">
            <Activity className="w-5 h-5 mr-2 text-blue-600" /> Engajamento nas Plataformas Educacionais
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanhamento integrado de indicadores oficiais por escola, série, turma ou discente em formato Farol.
          </p>
        </div>

        {/* Level Selector Buttons */}
        <div className="bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800 flex self-start md:self-auto overflow-x-auto shrink-0">
          <button
            onClick={() => setAnalysisLevel('escola')}
            className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              analysisLevel === 'escola' ? 'bg-white dark:bg-slate-850 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
            }`}
          >
            <School className="w-3.5 h-3.5" />
            <span>Escola</span>
          </button>
          <button
            onClick={() => setAnalysisLevel('serie')}
            className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              analysisLevel === 'serie' ? 'bg-white dark:bg-slate-850 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Série</span>
          </button>
          <button
            onClick={() => setAnalysisLevel('turma')}
            className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              analysisLevel === 'turma' ? 'bg-white dark:bg-slate-850 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Turma</span>
          </button>
          <button
            onClick={() => setAnalysisLevel('individual')}
            className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              analysisLevel === 'individual' ? 'bg-white dark:bg-slate-850 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Individual</span>
          </button>
        </div>
      </div>

      {/* Global Filter bar depends on Level */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs flex flex-wrap gap-4 items-center">
        <div className="flex items-center text-xs font-bold text-slate-700 dark:text-slate-300 mr-2 shrink-0">
          <Filter className="w-4 h-4 mr-1.5 text-blue-600" /> Filtros do Escopo
        </div>

        {/* School name (read-only info) */}
        <div className="space-y-0.5">
          <span className="text-[9px] text-slate-400 font-bold uppercase">Unidade de Ensino</span>
          <div className="text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
            {teacher.school.name}
          </div>
        </div>

        {/* Selection dependency based on level */}
        {(analysisLevel === 'turma' || analysisLevel === 'serie' || analysisLevel === 'individual') && (
          <div className="space-y-0.5">
            <span className="text-[9px] text-slate-400 font-bold uppercase">Turma de Referência</span>
            <select
              value={selectedTurma}
              onChange={(e) => setSelectedTurma(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-bold focus:outline-hidden cursor-pointer"
            >
              {availableTurmas.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
        )}

        {analysisLevel === 'individual' && (
          <div className="space-y-0.5">
            <span className="text-[9px] text-slate-400 font-bold uppercase">Estudante</span>
            <select
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-bold focus:outline-hidden cursor-pointer max-w-[200px]"
            >
              {students
                .filter(s => s.turma === selectedTurma)
                .map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
            </select>
          </div>
        )}

        <div className="space-y-0.5">
          <span className="text-[9px] text-slate-400 font-bold uppercase">Ano Letivo</span>
          <select
            value={anoLetivo}
            onChange={(e) => setAnoLetivo(e.target.value)}
            className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-bold focus:outline-hidden cursor-pointer"
          >
            <option value="2026">2026 Letivo</option>
            <option value="2027">2027 Letivo</option>
          </select>
        </div>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* 1. ESCOLA LEVEL RENDER */}
      {/* ---------------------------------------------------------------------- */}
      {analysisLevel === 'escola' && (
        <div className="space-y-6" id="level-escola-container">
          {/* Executive Overview Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-3">
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Cumprimento de Metas</h4>
              <p className="text-2xl font-black text-slate-800 dark:text-white font-mono">
                83.3%
              </p>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                <div className="bg-emerald-500 h-full rounded-full" style={{ width: '83.3%' }}></div>
              </div>
              <p className="text-[10px] text-slate-400">5 de 6 plataformas governamentais estão em zona verde ou amarela de conformidade média da escola.</p>
            </div>

            <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-3">
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Adesão Escolar Total</h4>
              <p className="text-2xl font-black text-slate-800 dark:text-white font-mono">
                {students.length} <span className="text-xs text-slate-400 font-normal">Estudantes</span>
              </p>
              <div className="flex items-center space-x-1.5 text-xs text-emerald-600 font-semibold">
                <TrendingUp className="w-4 h-4" />
                <span>+4.2% em relação ao período letivo anterior</span>
              </div>
              <p className="text-[10px] text-slate-400">Total de discentes ativamente matriculados e acompanhados no ecossistema EduGestor.</p>
            </div>

            <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-3">
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pontos Críticos Governamentais</h4>
              <p className="text-2xl font-black text-rose-600 dark:text-rose-400 font-mono">
                1 <span className="text-xs text-slate-400 font-normal">Plataforma em Vermelho</span>
              </p>
              <span className="inline-flex items-center bg-rose-50 dark:bg-rose-950/20 text-rose-700 dark:text-rose-400 px-2 py-0.5 rounded-full text-[9px] font-extrabold border border-rose-100 dark:border-rose-900/40">
                Redação Paulista (IQ: 0.33)
              </span>
              <p className="text-[10px] text-slate-400">Indica prioridade urgente de planejamento e recomposição nas disciplinas vinculadas.</p>
            </div>
          </div>

          {/* General platform summaries cards */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center">
              <Award className="w-4 h-4 text-blue-600 mr-1.5" /> Consolidados Médios Escolares por Plataforma
            </h3>
            
            <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
              {platformSummaries.map(p => (
                <div key={p.platform} className="bg-slate-50 dark:bg-slate-900 p-3.5 rounded-xl border border-slate-100 dark:border-slate-800 text-center space-y-2">
                  <p className="text-[10px] font-bold text-slate-400 uppercase truncate">{p.label}</p>
                  <p className="text-lg font-black text-slate-800 dark:text-white font-mono">
                    {formatIndicatorValue(p.average, p.unit)}
                  </p>
                  <div className="flex justify-center">
                    {renderFarolLight(p.status)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Matrix of Classes x Platforms (Crucial Executive Requirement) */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center">
                  <Sliders className="w-4 h-4 text-blue-600 mr-1.5" /> Matriz Geral de Farol da Unidade de Ensino
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">Visão matricial executiva de turmas versus desempenho consolidado nas plataformas governamentais.</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600 dark:text-slate-400 border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                    <th className="py-3 px-3">Série / Turma</th>
                    <th className="py-3 px-3">Nº Alunos</th>
                    <th className="py-3 px-3 text-center">Matific</th>
                    <th className="py-3 px-3 text-center">Alura</th>
                    <th className="py-3 px-3 text-center">Speak</th>
                    <th className="py-3 px-3 text-center">Redação Paulista</th>
                    <th className="py-3 px-3 text-center">Tarefas SP</th>
                    <th className="py-3 px-3 text-center">Leia SP</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.map((row) => (
                    <tr key={row.turma} className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50/50 dark:hover:bg-slate-900/30">
                      <td className="py-3.5 px-3">
                        <div className="font-bold text-slate-800 dark:text-white flex items-center">
                          <span className="w-2 h-2 rounded-full bg-blue-600 mr-2"></span>
                          {row.turma}
                          <span className="ml-1.5 text-[9px] bg-slate-100 dark:bg-slate-700 font-semibold text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded">
                            {row.grade}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-slate-500 font-semibold">{row.totalStudents}</td>
                      
                      {/* Platform cell checks */}
                      {['matific', 'alura', 'speak', 'redacaoPaulista', 'tarefaSp', 'leiaSp'].map(pKey => {
                        const cell = row.rowIndicators.find(cell => cell.platform === pKey);
                        const status = cell?.status || 'green';
                        const val = cell?.avg || 0;
                        const template = DEFAULT_INDICATORS.find(i => i.platform === pKey) || DEFAULT_INDICATORS[0];

                        let dotColor = "bg-emerald-500";
                        if (status === 'red') dotColor = "bg-red-500";
                        if (status === 'yellow') dotColor = "bg-amber-500";

                        return (
                          <td key={pKey} className="py-3.5 px-3 text-center">
                            <div className="flex flex-col items-center justify-center space-y-1">
                              <div className={`w-3.5 h-3.5 rounded-full ${dotColor} border border-white dark:border-slate-900 shadow-xs`} title={`Status: ${status.toUpperCase()} (${formatIndicatorValue(val, template.unit)})`}></div>
                              <span className="text-[9px] font-mono font-bold text-slate-400">{formatIndicatorValue(val, template.unit)}</span>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* 2. SÉRIE LEVEL RENDER */}
      {/* ---------------------------------------------------------------------- */}
      {analysisLevel === 'serie' && (
        <div className="space-y-6" id="level-serie-container">
          {/* Header description */}
          <div className="bg-slate-50 dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Análise comparativa das médias consolidadas de todas as turmas que compõem a série de referência: <strong>{getStudentGrade(selectedTurma)}</strong>.
            </p>
            <span className="bg-blue-600 text-white font-extrabold text-[10px] px-2.5 py-1 rounded-md uppercase">
              {getStudentGrade(selectedTurma)} Letivo
            </span>
          </div>

          {/* Series comparison cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {competenceData.map((ind) => {
              const template = DEFAULT_INDICATORS.find(i => i.id === ind.id) || ind;
              return (
                <div key={ind.id} className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
                  {/* Top description */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-md">
                        {PLATFORM_LABELS[ind.platform]}
                      </span>
                      <h4 className="text-xs font-bold text-slate-800 dark:text-white mt-1">
                        {ind.name}
                      </h4>
                    </div>

                    <div className="flex items-center space-x-1.5 shrink-0">
                      {renderFarolLight(ind.status)}
                      {renderTrendBadge(ind.trend)}
                    </div>
                  </div>

                  {/* Comparativo de Barras */}
                  <div className="h-44 pt-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={ind.classAverages.map(c => ({
                          "Turma": c.class,
                          "Média": Number(c.value.toFixed(2)),
                          "Meta": ind.target
                        }))}
                        margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" className="stroke-slate-100 dark:stroke-slate-700/50" />
                        <XAxis dataKey="Turma" stroke="#94a3b8" fontSize={9} />
                        <YAxis stroke="#94a3b8" fontSize={9} />
                        <Tooltip contentStyle={{ backgroundColor: '#1e293b', border: 'none', borderRadius: '6px', fontSize: '10px', color: '#fff' }} />
                        <Bar dataKey="Média" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Meta" fill="#cbd5e1" opacity={0.5} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Info table of averages */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-750 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 font-bold uppercase">Média Geral da Série</span>
                    <span className="font-extrabold text-slate-800 dark:text-slate-200">
                      {formatIndicatorValue(ind.overallAvg, ind.unit)} <span className="font-medium text-slate-400">(Meta: {formatIndicatorValue(ind.target, ind.unit)})</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* 3. TURMA LEVEL RENDER */}
      {/* ---------------------------------------------------------------------- */}
      {analysisLevel === 'turma' && (
        <div className="space-y-6" id="level-turma-container">
          {/* Main indicators grid of selected Turma */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {turmaData.map((ind) => {
              const isMatPercent = ind.unit === '%';
              return (
                <div key={ind.id} className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
                  {/* Header */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-md">
                        {PLATFORM_LABELS[ind.platform]}
                      </span>
                      <h4 className="text-xs font-bold text-slate-800 dark:text-white mt-1.5 truncate max-w-[180px]">
                        {ind.name}
                      </h4>
                    </div>

                    <div className="flex items-center space-x-1.5 shrink-0">
                      {renderFarolLight(ind.status)}
                      {renderTrendBadge(ind.trend)}
                    </div>
                  </div>

                  {/* Big Number and Target */}
                  <div className="flex items-baseline justify-between py-1">
                    <div className="space-y-0.5">
                      <p className="text-[10px] text-slate-400 font-bold uppercase">Média da Classe</p>
                      <p className="text-2xl font-black text-slate-800 dark:text-white font-mono">
                        {formatIndicatorValue(ind.currentAvg, ind.unit)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-slate-400 font-bold uppercase">Meta do Período</p>
                      <p className="text-sm font-bold text-slate-500 font-mono">
                        {formatIndicatorValue(ind.target, ind.unit)}
                      </p>
                    </div>
                  </div>

                  {/* Distribution breakdown chart/visualizer */}
                  <div className="space-y-1.5">
                    <p className="text-[10px] text-slate-400 font-bold uppercase">Farol de Alunos (Distribuição)</p>
                    <div className="flex h-3 rounded-full overflow-hidden border border-white dark:border-slate-800 shadow-xs">
                      {ind.distribution.green > 0 && (
                        <div 
                          className="bg-emerald-500 h-full cursor-help" 
                          style={{ width: `${(ind.distribution.green / (ind.distribution.green + ind.distribution.yellow + ind.distribution.red)) * 100}%` }}
                          title={`Verde (Atingido): ${ind.distribution.green} aluno(s)`}
                        ></div>
                      )}
                      {ind.distribution.yellow > 0 && (
                        <div 
                          className="bg-amber-500 h-full cursor-help" 
                          style={{ width: `${(ind.distribution.yellow / (ind.distribution.green + ind.distribution.yellow + ind.distribution.red)) * 100}%` }}
                          title={`Amarelo (Apoio): ${ind.distribution.yellow} aluno(s)`}
                        ></div>
                      )}
                      {ind.distribution.red > 0 && (
                        <div 
                          className="bg-rose-500 h-full cursor-help" 
                          style={{ width: `${(ind.distribution.red / (ind.distribution.green + ind.distribution.yellow + ind.distribution.red)) * 100}%` }}
                          title={`Vermelho (Crítico): ${ind.distribution.red} aluno(s)`}
                        ></div>
                      )}
                    </div>
                    <div className="flex justify-between text-[9px] text-slate-400 font-bold">
                      <span className="text-emerald-600 flex items-center">● {ind.distribution.green} Atingido</span>
                      <span className="text-amber-500 flex items-center">● {ind.distribution.yellow} Apoio</span>
                      <span className="text-rose-600 flex items-center">● {ind.distribution.red} Crítico</span>
                    </div>
                  </div>

                  {/* Red Alert Attention List */}
                  {ind.redStudents.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-750/50">
                      <p className="text-[9px] text-rose-600 font-extrabold uppercase flex items-center">
                        <AlertTriangle className="w-3 h-3 mr-1 shrink-0" /> Alunos em Atenção Urgente:
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-snug truncate">
                        {ind.redStudents.join(', ')}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* 4. INDIVIDUAL LEVEL RENDER */}
      {/* ---------------------------------------------------------------------- */}
      {analysisLevel === 'individual' && (
        <div className="space-y-6" id="level-individual-container">
          {/* Student Header Summary Card */}
          {activeStudent && (
            <div className="bg-slate-900 text-white p-5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4 border border-slate-800 shadow-md">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 rounded-full bg-blue-600 border-2 border-white flex items-center justify-center text-lg font-black shrink-0">
                  {activeStudent.name.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-black">{activeStudent.name}</h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-300">
                    <span>Turma: <strong>{activeStudent.turma}</strong></span>
                    <span>•</span>
                    <span>RA: <strong>{activeStudent.ra}</strong></span>
                    <span>•</span>
                    <span>Frequência Escolar: <strong className={activeStudent.attendanceRate < 75 ? 'text-rose-400' : 'text-emerald-400'}>{activeStudent.attendanceRate}%</strong></span>
                  </div>
                </div>
              </div>

              <div className="bg-slate-800 p-2.5 rounded-xl border border-slate-700 text-right shrink-0">
                <p className="text-[10px] text-slate-400 font-bold uppercase">Situação de Adesão</p>
                {activeStudent.platformStatus === 'sim' ? (
                  <p className="text-xs font-black text-emerald-400 mt-0.5 flex items-center justify-end">
                    <CheckCircle className="w-3.5 h-3.5 mr-1" /> Realizando (100%)
                  </p>
                ) : activeStudent.platformStatus === 'nao' ? (
                  <p className="text-xs font-black text-rose-400 mt-0.5 flex items-center justify-end">
                    <AlertTriangle className="w-3.5 h-3.5 mr-1" /> Não Realiza ({activeStudent.pendingPlatforms?.length || 0} pendentes)
                  </p>
                ) : (
                  <p className="text-xs font-black text-amber-400 mt-0.5 flex items-center justify-end">
                    <AlertTriangle className="w-3.5 h-3.5 mr-1" /> Parcial ({activeStudent.pendingPlatforms?.length || 0} pendentes)
                  </p>
                )}
                {activeStudent.pendingPlatforms && activeStudent.pendingPlatforms.length > 0 && (
                  <p className="text-[9px] text-slate-300 mt-1 max-w-[200px] truncate">
                    Pendências: {activeStudent.pendingPlatforms.map(p => PLATFORM_LABELS[p] || p).join(', ')}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Indicators grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {individualData.map((ind) => {
              return (
                <div key={ind.id} className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
                  {/* Top Bar */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-md">
                        {PLATFORM_LABELS[ind.platform]}
                      </span>
                      <h4 className="text-xs font-bold text-slate-800 dark:text-white mt-1.5 truncate max-w-[180px]">
                        {ind.name}
                      </h4>
                    </div>

                    <div className="flex items-center space-x-1.5 shrink-0">
                      {renderFarolLight(ind.status)}
                      {renderTrendBadge(ind.trend)}
                    </div>
                  </div>

                  {/* Indicator metric and comparatives */}
                  <div className="flex items-center justify-between py-2.5 border-t border-b border-slate-100 dark:border-slate-750/50 font-mono">
                    <div className="space-y-0.5">
                      <p className="text-[10px] text-slate-400 font-bold uppercase">Rendimento Atual</p>
                      <p className="text-xl font-black text-slate-800 dark:text-white">
                        {formatIndicatorValue(ind.current, ind.unit)}
                      </p>
                    </div>

                    <div className="text-right space-y-0.5">
                      <p className="text-[10px] text-slate-400 font-bold uppercase">Anterior</p>
                      <p className="text-sm font-bold text-slate-400">
                        {formatIndicatorValue(ind.previous, ind.unit)}
                      </p>
                    </div>

                    <div className="text-right space-y-0.5">
                      <p className="text-[10px] text-slate-400 font-bold uppercase">Meta Oficial</p>
                      <p className="text-sm font-bold text-slate-500">
                        {formatIndicatorValue(ind.target, ind.unit)}
                      </p>
                    </div>
                  </div>

                  {/* Visual gauge or descriptive summary */}
                  <div className="space-y-1">
                    <p className="text-[10px] text-slate-400 font-bold uppercase">Comparação Percentual</p>
                    <div className="flex justify-between items-center text-[11px] font-semibold">
                      <span className="text-slate-500">Progresso versus Meta:</span>
                      <span className={ind.current >= ind.target ? 'text-emerald-600' : 'text-rose-500'}>
                        {Math.round((ind.current / (ind.target || 1)) * 100)}%
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
