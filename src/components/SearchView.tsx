import React, { useState } from 'react';
import { Student } from '../types';
import { Sparkles, RefreshCw, Send, MessageSquare, AlertCircle } from 'lucide-react';
import { postAiWithTimeout } from '../utils/aiClient';
import { appAlert } from '../utils/appDialogs';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';

interface SearchViewProps {
  students: Student[];
}

export default function SearchView({ students }: SearchViewProps) {
  const [query, setQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);

  // Default suggested smart queries from the teacher's guidelines
  const suggestedQueries = [
    "Quem possui dificuldade de organização?",
    "Quem tem mais ocorrências ou conflitos?",
    "Quem apresentou evolução pedagógica neste bimestre?",
    "Quais alunos precisam de intervenção urgente baseada nas ausências?",
    "Quais competências da BNCC precisam ser fortalecidas de forma geral?"
  ];

  // Dynamic contextual analyzer reading directly from live app state (including SED CSV imports)
  const buildLocalContextualReport = (finalQuery: string): string => {
    const activeStudents = students.filter(isStudentActiveInTurma);
    if (activeStudents.length === 0) {
      return `### Pesquisa Contextual Local\n\nNão há estudantes ativos carregados no momento para responder à pergunta *"${finalQuery}"*. Importe uma turma da SED ou cadastre estudantes na aba Alunos.`;
    }

    const q = finalQuery.toLowerCase();
    const tokenize = (txt: string) =>
      txt
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3);

    const queryTokens = tokenize(finalQuery);

    // Specific intent: attendance / absences / busca ativa
    if (q.includes('ausênc') || q.includes('ausenc') || q.includes('falta') || q.includes('infrequ') || q.includes('evas')) {
      const lowAttendance = activeStudents
        .filter((s) => s.attendanceRate < 85 || s.sedSituation === 'NAO COMPARECIMENTO')
        .sort((a, b) => a.attendanceRate - b.attendanceRate);

      if (lowAttendance.length === 0) {
        const lowest = [...activeStudents].sort((a, b) => a.attendanceRate - b.attendanceRate).slice(0, 3);
        const list = lowest
          .map((s) => `- **${s.name} (${s.turma})**: Frequência atual de **${s.attendanceRate}%** (${s.timeline.length} registros no prontuário).`)
          .join('\n');
        return `### Alerta de Infrequência e Acompanhamento Coletivo\n\nTodos os ${activeStudents.length} estudantes ativos estão atualmente com frequência igual ou superior a 85%.\n\n**Menores frequências observadas para acompanhamento preventivo:**\n${list}\n\n---\n\n### Encaminhamento Recomendado (LDB Art. 12 / ECA Art. 56)\n- Manter o registro contínuo de presença e acionar a família preventivamente diante de qualquer sequência de faltas.`;
      }

      const items = lowAttendance.slice(0, 8).map((s, idx) => {
        const lastEv = s.timeline.find((e) => !e.deleted);
        const sedFlag = s.sedSituation === 'NAO COMPARECIMENTO' ? ' | ⚠️ Alerta SED: Não Comparecimento' : '';
        return `${idx + 1}. **${s.name} (${s.turma})**\n   - **Frequência Atual:** **${s.attendanceRate}%**${sedFlag}\n   - **Última Evidência:** ${lastEv ? `(${lastEv.date}) ${lastEv.text.slice(0, 140)}` : 'Sem ocorrências recentes registradas.'}`;
      });

      return `### Alerta de Infrequência e Busca Ativa (${lowAttendance.length} estudante(s) em atenção)\n\nCruzando os registros reais da turma e situações da SED, identificamos os seguintes estudantes:\n\n${items.join('\n\n')}\n\n---\n\n### Encaminhamento Recomendado (LDB Art. 12 / ECA Art. 56)\n- **Busca Ativa Escolar:** Priorizar contato imediato com os responsáveis e formalizar encaminhamento caso persista risco de evasão.`;
    }

    // Specific intent: occurrences / conflicts
    if (q.includes('ocorrênc') || q.includes('ocorrenc') || q.includes('conflit') || q.includes('comport')) {
      const ranked = activeStudents
        .map((s) => {
          const occs = s.timeline.filter(
            (e) =>
              !e.deleted &&
              (e.category === 'Ocorrência' ||
                e.eventType === 'ocorrencia' ||
                e.category === 'Comportamento' ||
                e.text.toLowerCase().includes('conflito'))
          );
          return { student: s, occs };
        })
        .filter((x) => x.occs.length > 0)
        .sort((a, b) => b.occs.length - a.occs.length);

      if (ranked.length === 0) {
        return `### Mapeamento de Ocorrências e Clima Escolar\n\nNão constam ocorrências ou registros comportamentais críticos nos prontuários dos ${activeStudents.length} estudantes ativos consultados.`;
      }

      const lines = ranked.slice(0, 8).map((item, idx) => {
        const latest = item.occs[0];
        return `${idx + 1}. **${item.student.name} (${item.student.turma})** — ${item.occs.length} registro(s)\n   - **Registro recente (${latest.date}):** ${latest.text.slice(0, 160)}`;
      });

      return `### Mapeamento de Clima Escolar e Ocorrências\n\nCom base nos prontuários reais carregados no sistema:\n\n${lines.join('\n\n')}\n\n---\n\n### Plano de Ação Recomendado (BNCC Competência 9 - Empatia e Cooperação)\n- Realizar mediação restaurativa com acompanhamento dos responsáveis quando houver recorrência.`;
    }

    // Specific intent: progress / evolution
    if (q.includes('evoluç') || q.includes('evoluc') || q.includes('melhor') || q.includes('avanç') || q.includes('destaque')) {
      const progressRanked = activeStudents
        .map((s) => {
          const positives = s.timeline.filter(
            (e) =>
              !e.deleted &&
              (e.category === 'Aprendizagem' ||
                e.tags?.some((t) => t.toLowerCase().includes('evolu') || t.toLowerCase().includes('destaque')) ||
                /evolu|avanç|melhor|destaque|protagon/i.test(e.text))
          );
          const avgPlat = ((s.metrics?.alura || 0) + (s.metrics?.matific || 0) + (s.metrics?.tarefaSp || 0)) / 3;
          return { student: s, positives, avgPlat };
        })
        .sort((a, b) => b.positives.length * 20 + b.avgPlat - (a.positives.length * 20 + a.avgPlat));

      const lines = progressRanked.slice(0, 6).map((item, idx) => {
        const ev = item.positives[0];
        return `${idx + 1}. **${item.student.name} (${item.student.turma})**\n   - **Plataformas:** Alura ${item.student.metrics?.alura || 0}% · Tarefa SP ${item.student.metrics?.tarefaSp || 0}% · Matific ${item.student.metrics?.matific || 0}%\n   - **Evidência:** ${ev ? `(${ev.date}) ${ev.text.slice(0, 150)}` : 'Engajamento regular sem intercorrências.'}`;
      });

      return `### Relatório de Evolução Pedagógica e Destaques\n\nDestaques identificados diretamente nos registros atuais da escola:\n\n${lines.join('\n\n')}`;
    }

    // Specific intent: AEE / organização / custom keyword scan across real student records
    const scored = activeStudents
      .map((s) => {
        const aeeText = s.aeeProfile
          ? `${s.aeeProfile.learningProfile || ''} ${s.aeeProfile.adaptations || ''} ${s.aeeProfile.allergies || ''} ${s.aeeProfile.medications || ''}`
          : '';
        const searchable = [
          s.name,
          s.ra,
          s.turma,
          s.specialNeeds || '',
          s.generalObservations || '',
          s.sedSituation || '',
          aeeText,
          ...s.timeline.filter((e) => !e.deleted).map((e) => `${e.category} ${e.text} ${(e.tags || []).join(' ')}`),
        ]
          .join(' ')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');

        let score = 0;
        const matchedEvents: string[] = [];
        for (const token of queryTokens) {
          if (searchable.includes(token)) score += 2;
        }
        for (const ev of s.timeline.filter((e) => !e.deleted)) {
          const evNorm = `${ev.category} ${ev.text} ${(ev.tags || []).join(' ')}`
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
          if (queryTokens.some((tk) => evNorm.includes(tk))) {
            matchedEvents.push(`(${ev.date} · ${ev.category}) ${ev.text.slice(0, 140)}`);
          }
        }
        return { student: s, score, matchedEvents };
      })
      .filter((x) => x.score > 0 || x.matchedEvents.length > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const details = scored.slice(0, 8).map((item, idx) => {
        const s = item.student;
        const evText = item.matchedEvents[0] || s.generalObservations || 'Correspondência nos dados cadastrais do prontuário.';
        return `${idx + 1}. **${s.name} (${s.turma})** — Freq. ${s.attendanceRate}%\n   - ${evText}`;
      });
      return `### Análise Contextual dos Prontuários Reais\n\nConsulta: *"${finalQuery}"*\n\nEstudantes encontrados nos dados da escola (${scored.length} correspondência(s)):\n\n${details.join('\n\n')}`;
    }

    // General overview across real active students
    const avgAttendance = (
      activeStudents.reduce((acc, s) => acc + (s.attendanceRate || 0), 0) / activeStudents.length
    ).toFixed(1);
    const avgAlura = Math.round(
      activeStudents.reduce((acc, s) => acc + (s.metrics?.alura || 0), 0) / activeStudents.length
    );
    const avgTarefa = Math.round(
      activeStudents.reduce((acc, s) => acc + (s.metrics?.tarefaSp || 0), 0) / activeStudents.length
    );
    const totalEvents = activeStudents.reduce((acc, s) => acc + s.timeline.filter((e) => !e.deleted).length, 0);
    const alertStudents = activeStudents.filter(
      (s) => s.attendanceRate < 85 || s.sedSituation === 'NAO COMPARECIMENTO'
    );

    return `### Síntese Geral dos Estudantes Carregados\n\nConsulta: *"${finalQuery}"*\n\n- **Total de estudantes ativos:** ${activeStudents.length}\n- **Frequência média geral:** ${avgAttendance}%\n- **Engajamento médio em plataformas:** Alura ${avgAlura}% · Tarefa SP ${avgTarefa}%\n- **Registros cronológicos ativos:** ${totalEvents}\n- **Estudantes em alerta de frequência / SED:** ${alertStudents.length > 0 ? alertStudents.map((s) => `${s.name} (${s.turma})`).join(', ') : 'Nenhum no momento'}`;
  };

  const handleQueryAI = async (selectedQuery?: string) => {
    const finalQuery = selectedQuery || query;
    if (!finalQuery.trim()) {
      await appAlert('Por favor, escreva ou selecione uma pergunta.', { title: 'Pesquisa Inteligente', tone: 'warning' });
      return;
    }

    setQuery(finalQuery);
    setLoading(true);
    setAnswer(null);
    setApiKeyError(null);

    const res = await postAiWithTimeout<{ answer?: string }>('/api/ai/query-history', {
      query: finalQuery,
      studentsData: students.map((s) => ({
        id: s.id,
        name: s.name,
        ra: s.ra,
        turma: s.turma,
        sedSituation: s.sedSituation,
        specialNeeds: s.specialNeeds || 'Nenhuma',
        aeeProfile: s.aeeProfile,
        generalObservations: s.generalObservations || '',
        attendanceRate: s.attendanceRate,
        metrics: s.metrics,
        timeline: s.timeline.map((e) => ({
          date: e.date,
          category: e.category,
          text: e.text,
          originalText: e.originalText,
          tags: e.tags,
        })),
      })),
    }, 12000);

    if (res.ok && res.data?.answer) {
      setAnswer(res.data.answer);
      setLoading(false);
      return;
    }

    // Automatic dynamic local fallback using real student state
    setApiKeyError(res.error || 'IA indisponível no momento; exibindo análise local dos prontuários reais.');
    setAnswer(buildLocalContextualReport(finalQuery));
    setLoading(false);
  };

  // Local Contextual Analyzer over live students state
  const handleOfflineSimulation = (selectedQuery?: string) => {
    const finalQuery = selectedQuery || query || 'Panorama geral da turma';
    setLoading(true);
    setApiKeyError(null);
    setAnswer(null);

    setTimeout(() => {
      setAnswer(buildLocalContextualReport(finalQuery));
      setLoading(false);
    }, 250);
  };

  return (
    <div className="space-y-6" id="pesquisa-inteligente-container">
      {/* Intro Header */}
      <div>
        <h2 className="text-xl font-bold text-slate-800 dark:text-white">Pesquisa Inteligente & Diagnóstico Contextual</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Faça perguntas complexas sobre o histórico dos seus estudantes. O sistema analisa os prontuários reais da escola e responde cruzando evidências.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Esquerda: Perguntas e Digitação (1 Coluna) */}
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px] pb-2 border-b border-slate-200 dark:border-slate-700">Sugestões de Perguntas</h3>
            
            <div className="space-y-2">
              {suggestedQueries.map((sQuery, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setQuery(sQuery);
                    handleQueryAI(sQuery);
                  }}
                  disabled={loading}
                  className="w-full text-left p-2.5 bg-slate-50 hover:bg-blue-50/50 dark:bg-slate-900 dark:hover:bg-blue-950/20 text-slate-700 dark:text-slate-300 rounded-lg border border-slate-100 dark:border-slate-800 text-[11px] font-semibold leading-normal transition-all cursor-pointer block hover:border-blue-100 dark:hover:border-blue-900"
                >
                  🔍 {sQuery}
                </button>
              ))}
            </div>
          </div>

          {/* Ask custom input */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-3">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">Faça sua Pergunta</h3>
            
            <div className="relative">
              <textarea
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex: Qual estudante apresentou o melhor progresso ou precisa de busca ativa?"
                className="w-full h-24 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden focus:border-blue-500"
              />
            </div>

            <button
              onClick={() => handleQueryAI()}
              disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold text-xs py-2.5 rounded-lg flex items-center justify-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Analisando Históricos...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Consultar Assistente</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Direita: Resposta do Assistente (2 Colunas) */}
        <div className="lg:col-span-2 space-y-4">
          {answer ? (
            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4" id="ai-search-answer">
              <div className="flex justify-between items-center pb-3 border-b border-slate-200 dark:border-slate-700">
                <div className="flex items-center space-x-2">
                  <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400 fill-amber-300" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">Análise Contextual do EduGestor IA</h4>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">
                  {apiKeyError ? 'Análise Local Real' : 'EduGestor IA'}
                </span>
              </div>

              {/* Secure Markdown Styled Output */}
              <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed space-y-4 prose prose-blue dark:prose-invert max-w-none">
                {answer.split('\n\n').map((paragraph, index) => {
                  if (paragraph.startsWith('###')) {
                    return <h3 key={index} className="text-sm font-bold text-blue-700 dark:text-blue-400 mt-4 mb-2">{paragraph.replace('###', '').trim()}</h3>;
                  }
                  if (paragraph.startsWith('-') || paragraph.startsWith('*')) {
                    return (
                      <ul key={index} className="list-disc list-inside space-y-1.5 pl-2">
                        {paragraph.split('\n').map((li, idx) => (
                          <li key={idx} className="pl-1">{li.replace(/^[\s-*]+/, '')}</li>
                        ))}
                      </ul>
                    );
                  }
                  return <p key={index} className="whitespace-pre-line">{paragraph}</p>;
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-12 text-center text-slate-400 dark:text-slate-500 flex flex-col items-center justify-center space-y-3 shadow-sm">
              <MessageSquare className="w-12 h-12 text-slate-300 dark:text-slate-600 animate-pulse" />
              <p className="text-sm">O assistente está pronto. Escolha uma sugestão ou escreva uma dúvida para processar os prontuários reais dos estudantes carregados.</p>
            </div>
          )}

          {/* Missing API Key / Offline Fallback Notice */}
          {apiKeyError && (
            <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg text-amber-800 dark:text-amber-400 text-xs space-y-2">
              <div className="flex items-start space-x-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Análise Local Ativa com Dados Reais</p>
                  <p>{apiKeyError} O sistema compilou automaticamente os registros reais dos {students.length} estudantes carregados (incluindo listas importadas da SED).</p>
                </div>
              </div>
              <div className="pt-1">
                <button
                  onClick={() => handleOfflineSimulation()}
                  className="bg-amber-100 dark:bg-amber-900 text-amber-900 dark:text-amber-200 font-semibold px-4 py-2 rounded-md hover:bg-amber-200 cursor-pointer transition-colors"
                >
                  Reprocessar Busca Local nos Prontuários
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
