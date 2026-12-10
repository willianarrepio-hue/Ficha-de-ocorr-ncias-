import React, { useState, useMemo } from 'react';
import { Student, Teacher, ClassObservation } from '../types';
import { 
  BarChart2, Users, AlertTriangle, ShieldAlert, CheckCircle, 
  TrendingUp, Award, Activity, Star, Calendar, MessageSquare 
} from 'lucide-react';

interface ClassDashboardProps {
  students: Student[];
  teacher: Teacher;
  observations: ClassObservation[];
  onViewIntelligence?: () => void;
}

export default function ClassDashboard({ 
  students, 
  teacher, 
  observations,
  onViewIntelligence
}: ClassDashboardProps) {
  const [selectedTurma, setSelectedTurma] = useState<string>(teacher.turmas[0] || '6ºA');
  const [selectedBimestre, setSelectedBimestre] = useState<string>('Todos');

  // Filter observations and students by chosen Turma
  const classStudents = useMemo(() => {
    return students.filter(s => s.turma === selectedTurma);
  }, [students, selectedTurma]);

  const classObservations = useMemo(() => {
    return observations.filter(o => {
      const matchTurma = o.turma === selectedTurma;
      const matchBimestre = selectedBimestre === 'Todos' || o.bimestre === selectedBimestre;
      return matchTurma && matchBimestre;
    });
  }, [observations, selectedTurma, selectedBimestre]);

  // Aggregate stats from class observations
  const aggregates = useMemo(() => {
    const strengthsCount: Record<string, number> = {};
    const attentionCount: Record<string, number> = {};
    const criticalCount: Record<string, number> = {};
    const strategyCount: Record<string, number> = {};
    const resultCount: Record<string, number> = {};

    classObservations.forEach(obs => {
      obs.pontosFortes?.forEach(item => {
        strengthsCount[item] = (strengthsCount[item] || 0) + 1;
      });
      obs.pontosAtencao?.forEach(item => {
        attentionCount[item] = (attentionCount[item] || 0) + 1;
      });
      obs.pontosCriticos?.forEach(item => {
        criticalCount[item] = (criticalCount[item] || 0) + 1;
      });
      obs.estrategiasAplicadas?.forEach(item => {
        strategyCount[item] = (strategyCount[item] || 0) + 1;
      });
      if (obs.resultadoObtido) {
        resultCount[obs.resultadoObtido] = (resultCount[obs.resultadoObtido] || 0) + 1;
      }
    });

    const sortMap = (map: Record<string, number>) => {
      return Object.entries(map)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);
    };

    return {
      topStrengths: sortMap(strengthsCount),
      topAttentionPoints: sortMap(attentionCount),
      topCriticalPoints: sortMap(criticalCount),
      topStrategies: sortMap(strategyCount),
      results: resultCount
    };
  }, [classObservations]);

  // Aggregate platforms engagement metrics from student list
  const platformsAverages = useMemo(() => {
    const total = classStudents.length || 1;
    let alura = 0;
    let leiaSp = 0;
    let tarefaSp = 0;
    let matific = 0;
    let speak = 0;
    let redacao = 0;

    classStudents.forEach(s => {
      alura += s.metrics?.alura || 0;
      leiaSp += s.metrics?.leiaSp || 0;
      tarefaSp += s.metrics?.tarefaSp || 0;
      matific += s.metrics?.matific || 0;
      speak += s.metrics?.speak || 0;
      redacao += s.metrics?.redacaoPaulista || 0;
    });

    return {
      alura: Math.round(alura / total),
      leiaSp: Number((leiaSp / total).toFixed(1)),
      tarefaSp: Math.round(tarefaSp / total),
      matific: Math.round(matific / total),
      speak: Math.round(speak / total),
      redacao: Number((redacao / total).toFixed(1))
    };
  }, [classStudents]);

  // Coexistence summary: individual student timeline count
  const coexistenceMetrics = useMemo(() => {
    let totalOccurrences = 0;
    let totalInterventions = 0;
    let totalComportamento = 0;

    classStudents.forEach(s => {
      s.timeline?.forEach(ev => {
        if (ev.category === 'Ocorrência') totalOccurrences++;
        if (ev.category === 'Intervenção') totalInterventions++;
        if (ev.category === 'Comportamento') totalComportamento++;
      });
    });

    return {
      totalOccurrences,
      totalInterventions,
      totalComportamento,
      climaScore: Math.max(10, Math.min(100, 100 - (totalOccurrences * 6) + (totalInterventions * 3)))
    };
  }, [classStudents]);

  // Seduc goals context
  const goals = {
    alura: 80, // %
    leiaSp: 5.0, // books
    tarefaSp: 85, // %
    matific: 70, // medal count/progress
    speak: 60, // points
    redacao: 3.0 // publications
  };

  return (
    <div className="space-y-6 text-xs" id="class-dashboard-container">
      {/* Header Filtros */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
            <BarChart2 className="w-4 h-4 text-blue-600" /> Dashboard Analítico Coletivo
          </h3>
          <p className="text-[10px] text-slate-500">Métricas consolidadas a partir de observações ativas e prontuários da classe.</p>
        </div>

        <div className="flex gap-2">
          <div className="flex items-center space-x-1.5">
            <span className="font-semibold text-slate-600 dark:text-slate-400">Turma:</span>
            <select 
              value={selectedTurma}
              onChange={(e) => setSelectedTurma(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden font-bold"
            >
              {teacher.turmas.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center space-x-1.5">
            <span className="font-semibold text-slate-600 dark:text-slate-400">Bimestre:</span>
            <select 
              value={selectedBimestre}
              onChange={(e) => setSelectedBimestre(e.target.value)}
              className="bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden font-bold"
            >
              <option value="Todos">Todos os Períodos</option>
              <option value="1º Bimestre">1º Bimestre</option>
              <option value="2º Bimestre">2º Bimestre</option>
              <option value="3º Bimestre">3º Bimestre</option>
              <option value="4º Bimestre">4º Bimestre</option>
            </select>
          </div>
        </div>
      </div>

      {/* Grid Indicadores Principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Observações */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex items-center space-x-3.5">
          <div className="p-3 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-lg">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400">Total de Observações</p>
            <h4 className="text-xl font-black text-slate-800 dark:text-white">{classObservations.length}</h4>
            <p className="text-[9px] text-slate-500 mt-0.5">neste período escolar</p>
          </div>
        </div>

        {/* Alunos na Classe */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex items-center space-x-3.5">
          <div className="p-3 bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 rounded-lg">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400">Alunos Monitorados</p>
            <h4 className="text-xl font-black text-slate-800 dark:text-white">{classStudents.length}</h4>
            <p className="text-[9px] text-slate-500 mt-0.5">com prontuário ativo</p>
          </div>
        </div>

        {/* Convivência Escolar */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex items-center space-x-3.5">
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-lg">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400">Clima de Convivência</p>
            <h4 className="text-xl font-black text-slate-800 dark:text-white">{coexistenceMetrics.climaScore}%</h4>
            <p className="text-[9px] text-slate-500 mt-0.5">{coexistenceMetrics.totalOccurrences} ocorrências identificadas</p>
          </div>
        </div>

        {/* Intervenções Realizadas */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex items-center space-x-3.5">
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-lg">
            <CheckCircle className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400">Intervenções Individuais</p>
            <h4 className="text-xl font-black text-slate-800 dark:text-white">{coexistenceMetrics.totalInterventions}</h4>
            <p className="text-[9px] text-slate-500 mt-0.5">pactos de apoio estabelecidos</p>
          </div>
        </div>
      </div>

      {/* Grid Detalhado: Rendimento das Plataformas e Análise Qualitativa */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Plataformas Educacionais (Rendimento das Plataformas) */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
          <div>
            <h4 className="font-bold text-slate-800 dark:text-white text-xs flex items-center gap-1">
              <Award className="w-4 h-4 text-emerald-600" /> Rendimento e Metas das Plataformas Educacionais
            </h4>
            <p className="text-[10px] text-slate-500">Média de engajamento dos estudantes comparada às metas oficiais estabelecidas pela SEDUC-SP.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Alura */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Alura (Cursos & Projetos)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.alura}% / {goals.alura}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.alura >= goals.alura ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.alura / goals.alura) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Meta bimetral de adesão aos módulos básicos de pensamento lógico.</p>
            </div>

            {/* Matific */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Matific (Gamificação Matemática)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.matific}% / {goals.matific}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.matific >= goals.matific ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.matific / goals.matific) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Resolução de episódios didáticos e conquista de medalhas de bronze/prata.</p>
            </div>

            {/* Redação Paulista */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Redação Paulista (Textos)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.redacao} / {goals.redacao} red.</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.redacao >= goals.redacao ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.redacao / goals.redacao) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Meta de produções dissertativas escritas entregues e avaliadas por bimestre.</p>
            </div>

            {/* Leia SP */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Leia SP (Livros Lidos)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.leiaSp} / {goals.leiaSp} liv.</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.leiaSp >= goals.leiaSp ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.leiaSp / goals.leiaSp) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Contagem de obras literárias concluídas no acervo digital escolar.</p>
            </div>

            {/* Speak */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Speak (Prática de Inglês Oral)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.speak}% / {goals.speak}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.speak >= goals.speak ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.speak / goals.speak) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Nível de pronúncia e completude de missões conversacionais em inglês.</p>
            </div>

            {/* Tarefas SP */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-[10px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">Tarefa SP (Atividades de Apoio)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{platformsAverages.tarefaSp}% / {goals.tarefaSp}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all duration-550 ${platformsAverages.tarefaSp >= goals.tarefaSp ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                  style={{ width: `${Math.min(100, (platformsAverages.tarefaSp / goals.tarefaSp) * 100)}%` }}
                ></div>
              </div>
              <p className="text-[9px] text-slate-550">Índice de resolução das atividades domiciliares postadas na central.</p>
            </div>
          </div>
        </div>

        {/* Análises Qualitativas das Observações */}
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
          <div>
            <h4 className="font-bold text-slate-800 dark:text-white text-xs flex items-center gap-1">
              <Star className="w-4 h-4 text-amber-500" /> Padrões Comportamentais Recorrentes
            </h4>
            <p className="text-[10px] text-slate-500">Resultados qualitativos inferidos das observações pedagógicas salvas.</p>
          </div>

          <div className="space-y-3">
            {/* Pontos Fortes Mais Recorrentes */}
            <div>
              <span className="font-bold text-emerald-800 dark:text-emerald-400 uppercase tracking-wider text-[9px]">Pontos Fortes Comuns</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {aggregates.topStrengths.length === 0 ? (
                  <span className="text-slate-400 italic text-[10px]">Aguardando dados...</span>
                ) : (
                  aggregates.topStrengths.map(([item, count]) => (
                    <span key={item} className="px-2 py-1 bg-emerald-50 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300 rounded-md font-semibold border border-emerald-200/40">
                      {item} ({count}x)
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Pontos de Atenção Mais Recorrentes */}
            <div>
              <span className="font-bold text-amber-800 dark:text-amber-400 uppercase tracking-wider text-[9px]">Dificuldades & Atenção</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {aggregates.topAttentionPoints.length === 0 ? (
                  <span className="text-slate-400 italic text-[10px]">Aguardando dados...</span>
                ) : (
                  aggregates.topAttentionPoints.map(([item, count]) => (
                    <span key={item} className="px-2 py-1 bg-amber-50 dark:bg-amber-950/20 text-amber-950 dark:text-amber-300 rounded-md font-semibold border border-amber-200/40">
                      {item} ({count}x)
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Pontos Críticos Mais Recorrentes */}
            <div>
              <span className="font-bold text-rose-800 dark:text-rose-400 uppercase tracking-wider text-[9px]">Pontos Críticos Registrados</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {aggregates.topCriticalPoints.length === 0 ? (
                  <span className="text-slate-400 italic text-[10px]">Nenhum ponto crítico recorrente</span>
                ) : (
                  aggregates.topCriticalPoints.map(([item, count]) => (
                    <span key={item} className="px-2 py-1 bg-rose-50 dark:bg-rose-950/20 text-rose-900 dark:text-rose-450 rounded-md font-semibold border border-rose-200/40">
                      {item} ({count}x)
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Estratégias Mais Utilizadas */}
            <div>
              <span className="font-bold text-blue-800 dark:text-blue-400 uppercase tracking-wider text-[9px]">Metodologias & Estratégias Eficazes</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {aggregates.topStrategies.length === 0 ? (
                  <span className="text-slate-400 italic text-[10px]">Aguardando registros...</span>
                ) : (
                  aggregates.topStrategies.map(([item, count]) => (
                    <span key={item} className="px-2 py-1 bg-blue-50 dark:bg-blue-950/20 text-blue-900 dark:text-blue-300 rounded-md font-semibold border border-blue-200/40">
                      {item} ({count}x)
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Resultados Obtidos & Evolução Pedagógica */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-xs space-y-4">
        <div>
          <h4 className="font-bold text-slate-800 dark:text-white text-xs flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-blue-600" /> Resultados de Intervenções e Evolução ao Longo do Ano
          </h4>
          <p className="text-[10px] text-slate-500">Monitoramento da efetividade das metodologias e da curva de engajamento escolar coletivo.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Resultados das Estratégias */}
          <div className="space-y-3">
            <span className="font-bold text-slate-600 dark:text-slate-400">Taxa de Eficácia das Abordagens Aplicadas</span>
            <div className="space-y-2">
              {['Houve melhora', 'Participação parcial', 'Necessita continuidade', 'Não apresentou evolução'].map(resType => {
                const count = aggregates.results[resType] || 0;
                const totalObs = classObservations.length || 1;
                const pct = Math.round((count / totalObs) * 100);
                
                let colorClass = 'bg-slate-500';
                if (resType === 'Houve melhora') colorClass = 'bg-emerald-500';
                if (resType === 'Participação parcial') colorClass = 'bg-blue-500';
                if (resType === 'Necessita continuidade') colorClass = 'bg-amber-500';
                if (resType === 'Não apresentou evolução') colorClass = 'bg-rose-500';

                return (
                  <div key={resType} className="space-y-1">
                    <div className="flex justify-between items-center text-[10px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">{resType}</span>
                      <span className="font-bold text-slate-900 dark:text-white">{count} observações ({pct}%)</span>
                    </div>
                    <div className="w-full h-2 bg-slate-150 dark:bg-slate-900 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${colorClass}`} style={{ width: `${pct}%` }}></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Curva de Evolução Qualitativa Bimestral */}
          <div className="space-y-3">
            <span className="font-bold text-slate-600 dark:text-slate-400">Evolução Cognitiva & Social Bimestral (Simulador de Tendência)</span>
            <div className="p-4 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-4">
              <div className="flex justify-between items-center text-[10px]">
                <div className="text-center">
                  <p className="font-extrabold text-slate-400">1º BIMESTRE</p>
                  <p className="text-sm font-black text-blue-600">Regular</p>
                  <p className="text-[9px] text-slate-500">Adaptação à PEI</p>
                </div>
                <div className="h-8 w-[1px] bg-slate-200 dark:bg-slate-800"></div>
                <div className="text-center">
                  <p className="font-extrabold text-slate-400">2º BIMESTRE</p>
                  <p className="text-sm font-black text-emerald-600">Evolução</p>
                  <p className="text-[9px] text-slate-500">Ganho de Autonomia</p>
                </div>
                <div className="h-8 w-[1px] bg-slate-200 dark:bg-slate-800"></div>
                <div className="text-center">
                  <p className="font-extrabold text-slate-400">3º BIMESTRE</p>
                  <p className="text-sm font-black text-indigo-600">Alinhamento</p>
                  <p className="text-[9px] text-slate-500">Foco em Plataformas</p>
                </div>
              </div>

              <div className="text-[10px] text-slate-600 dark:text-slate-350 leading-relaxed border-t border-slate-200 dark:border-slate-800 pt-3">
                <strong>Análise de Tendência:</strong> Com o avanço das intervenções estruturadas (Rodas de Conversa e Rotação por Estações), a classe {selectedTurma} apresenta redução progressiva de atritos interpessoais e elevação na curva de produtividade intelectual, notadamente no uso autônomo do Matific e Alura.
              </div>
            </div>
          </div>
        </div>

        {/* AI Intelligence Teaser Banner */}
        {onViewIntelligence && (
          <div className="mt-6 bg-linear-to-r from-indigo-50 to-blue-50 dark:from-indigo-950/20 dark:to-slate-900/40 p-5 rounded-2xl border border-indigo-150/40 dark:border-indigo-900/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="font-extrabold text-[9px] uppercase tracking-wider text-indigo-700 dark:text-indigo-400 block font-mono">Próxima Geração de Análise Pedagógica</span>
              <h4 className="font-bold text-slate-900 dark:text-white text-xs">Acessar o Painel de Inteligência Pedagógica (Gemini IA)</h4>
              <p className="text-[10px] text-slate-600 dark:text-slate-400">Analise cruzamentos de indisciplina com o uso de plataformas da Seduc, mapeie prioridades da BNCC e receba hipóteses de planejamento para a turma {selectedTurma}.</p>
            </div>
            <button
              onClick={onViewIntelligence}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-2 rounded-xl flex items-center justify-center gap-1.5 transition-all text-xs cursor-pointer shadow-xs shrink-0 self-start md:self-auto"
            >
              <span>Abrir Inteligência</span>
              <Star className="w-3.5 h-3.5 text-yellow-300 fill-yellow-300" />
            </button>
          </div>
        )}

      </div>
    </div>
  );
}
