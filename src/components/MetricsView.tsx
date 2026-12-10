import React from 'react';
import { Student } from '../types';
import { TrendingUp, Users, AlertTriangle, BookOpen, BarChart2, Star, Percent } from 'lucide-react';

interface MetricsViewProps {
  students: Student[];
}

export default function MetricsView({ students }: MetricsViewProps) {
  const totalStudents = students.length;
  
  // Averages
  const avgAttendance = (students.reduce((acc, s) => acc + s.attendanceRate, 0) / totalStudents).toFixed(1);
  const avgAlura = (students.reduce((acc, s) => acc + s.metrics.alura, 0) / totalStudents).toFixed(0);
  const avgLeiaSp = (students.reduce((acc, s) => acc + s.metrics.leiaSp, 0) / totalStudents).toFixed(1);
  const avgTarefaSp = (students.reduce((acc, s) => acc + s.metrics.tarefaSp, 0) / totalStudents).toFixed(0);
  const avgMatific = (students.reduce((acc, s) => acc + s.metrics.matific, 0) / totalStudents).toFixed(0);
  const avgSpeak = (students.reduce((acc, s) => acc + s.metrics.speak, 0) / totalStudents).toFixed(0);
  const avgRedacaoPaulista = (students.reduce((acc, s) => acc + (s.metrics.redacaoPaulista || 0), 0) / totalStudents).toFixed(1);

  // Event statistics
  const categoriesCount = {
    Comportamento: 0,
    Aprendizagem: 0,
    Ocorrência: 0,
    Intervenção: 0,
    'Contato Família': 0
  };

  students.forEach(s => {
    s.timeline.forEach(e => {
      const cat = e.category as keyof typeof categoriesCount;
      if (categoriesCount[cat] !== undefined) {
        categoriesCount[cat]++;
      }
    });
  });

  return (
    <div className="space-y-6" id="metrics-view">
      {/* Title */}
      <div>
        <h2 className="text-xl font-bold text-slate-800 dark:text-white">Análise de Dados & Estatísticas da Turma</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Visão integrada das plataformas digitais da Seduc-SP e distribuição de registros no prontuário.</p>
      </div>

      {/* Grid Bento de Métricas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Card 1: Comparativo de Plataformas */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <BarChart2 className="w-4 h-4 mr-1.5 text-blue-600" /> Engajamento nas Plataformas
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Meta governamental paulista para engajamento bimestral (mínimo 75%).</p>

          <div className="space-y-4 pt-2">
            {/* Alura */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Alura (Programação)</span>
                <span className="font-bold text-slate-800 dark:text-white">{avgAlura}%</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-3 rounded-full overflow-hidden">
                <div 
                  className="bg-blue-500 h-full rounded-full transition-all"
                  style={{ width: `${avgAlura}%` }}
                ></div>
              </div>
            </div>

            {/* Tarefa SP */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Tarefa SP (Exercícios)</span>
                <span className="font-bold text-slate-800 dark:text-white">{avgTarefaSp}%</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-3 rounded-full overflow-hidden">
                <div 
                  className="bg-purple-500 h-full rounded-full transition-all"
                  style={{ width: `${avgTarefaSp}%` }}
                ></div>
              </div>
            </div>

            {/* Matific */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Matific (Matemática)</span>
                <span className="font-bold text-slate-800 dark:text-white">{avgMatific}%</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-3 rounded-full overflow-hidden">
                <div 
                  className="bg-amber-500 h-full rounded-full transition-all"
                  style={{ width: `${avgMatific}%` }}
                ></div>
              </div>
            </div>

            {/* Speak */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Speak (Língua Inglesa)</span>
                <span className="font-bold text-slate-800 dark:text-white">{avgSpeak}%</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-3 rounded-full overflow-hidden">
                <div 
                  className="bg-sky-500 h-full rounded-full transition-all"
                  style={{ width: `${avgSpeak}%` }}
                ></div>
              </div>
            </div>

            {/* Redação Paulista */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Redação Paulista (Produção)</span>
                <span className="font-bold text-slate-800 dark:text-white">{avgRedacaoPaulista} red.</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-700 h-3 rounded-full overflow-hidden">
                <div 
                  className="bg-rose-500 h-full rounded-full transition-all"
                  style={{ width: `${Math.min(100, (parseFloat(avgRedacaoPaulista) / 5) * 100)}%` }}
                ></div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Volumetria de Registros no Prontuário */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <TrendingUp className="w-4 h-4 mr-1.5 text-blue-600" /> Distribuição de Ocorrências e Elogios
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Total de eventos ativos salvos nos prontuários cronológicos.</p>

          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900 rounded-lg">
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center">
                <span className="w-2.5 h-2.5 bg-emerald-500 rounded-full mr-2"></span>
                Evolução & Aprendizagem
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-white font-mono">{categoriesCount.Aprendizagem}</span>
            </div>

            <div className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900 rounded-lg">
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center">
                <span className="w-2.5 h-2.5 bg-blue-500 rounded-full mr-2"></span>
                Comportamento & Foco
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-white font-mono">{categoriesCount.Comportamento}</span>
            </div>

            <div className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900 rounded-lg">
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center">
                <span className="w-2.5 h-2.5 bg-rose-500 rounded-full mr-2"></span>
                Ocorrências Disciplinares
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-white font-mono">{categoriesCount.Ocorrência}</span>
            </div>

            <div className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900 rounded-lg">
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center">
                <span className="w-2.5 h-2.5 bg-blue-500 rounded-full mr-2"></span>
                Intervenções Efetuadas
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-white font-mono">{categoriesCount.Intervenção}</span>
            </div>

            <div className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900 rounded-lg">
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center">
                <span className="w-2.5 h-2.5 bg-amber-500 rounded-full mr-2"></span>
                Contatos com Famílias
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-white font-mono">{categoriesCount['Contato Família']}</span>
            </div>
          </div>
        </div>

        {/* Card 3: Visão de Frequência e Leitura */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Star className="w-4 h-4 mr-1.5 text-blue-600" /> Leitura & Frequência
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Sinalizadores fundamentais de desempenho geral de ensino.</p>

          <div className="grid grid-cols-2 gap-4 pt-2">
            <div className="p-4 bg-slate-50 dark:bg-slate-900 rounded-2xl text-center space-y-1">
              <Percent className="w-6 h-6 text-emerald-500 mx-auto" />
              <p className="text-[10px] text-slate-500 uppercase font-bold">Frequência Geral</p>
              <h4 className="text-lg font-bold text-slate-800 dark:text-white">{avgAttendance}%</h4>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-900 rounded-2xl text-center space-y-1">
              <BookOpen className="w-6 h-6 text-blue-500 mx-auto" />
              <p className="text-[10px] text-slate-500 uppercase font-bold">Leia SP Médio</p>
              <h4 className="text-lg font-bold text-slate-800 dark:text-white">{avgLeiaSp} Livros</h4>
            </div>
          </div>

          <div className="p-3.5 bg-blue-50/50 dark:bg-blue-950/20 rounded-lg border border-blue-100/40 dark:border-blue-900/40 text-[11px] text-blue-850 dark:text-blue-300 leading-relaxed">
            💡 <strong>Insight da IA:</strong> A frequência média de <strong>{avgAttendance}%</strong> é excelente, mas o aluno Enzo Fernandes encontra-se abaixo da linha crítica regulamentar de 75%. Recomenda-se acionar o plano de intervenção escolar ativa.
          </div>
        </div>
      </div>
    </div>
  );
}
