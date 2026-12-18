import React, { useState, useEffect } from 'react';
import { Student, Teacher, ClassObservation, TimelineEvent } from '../types';
import { 
  FileText, Sparkles, BarChart2, List, Plus, Calendar, 
  User, CheckCircle, HelpCircle, ShieldCheck, Award, RefreshCw
} from 'lucide-react';
import { motion } from 'motion/react';

// Import subcomponents
import ClassObservationForm from './ClassObservationForm';
import ClassDashboard from './ClassDashboard';
import ClassCouncilColetivo from './ClassCouncilColetivo';
import { PrintReportButton } from './PrintReportButton';
import PedagogicalIntelligencePanel from './PedagogicalIntelligencePanel';
import ParecerBimestralPanel from './ParecerBimestralPanel';
import { appAlert, appConfirm } from '../utils/appDialogs';
import { postAiWithTimeout } from '../utils/aiClient';
import { MediaRefsViewer } from './OfflineMediaGallery';
import {
  saveClassObservationsToVault,
  loadClassObservationsFromVault,
} from '../utils/offlineDataVault';
import {
  saveClassObservationToFirestore,
  deleteClassObservationFromFirestore,
  isFirebaseReadyForSync,
} from '../firebase';
import { enqueueOfflineOperation } from '../offlineSync';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';

interface ConselhoViewProps {
  students: Student[];
  teacher: Teacher;
  setStudents?: (students: Student[]) => void;
}

export default function ConselhoView({ students, teacher, setStudents }: ConselhoViewProps) {
  // Main tabs: 'individual' | 'observacoes-turma' | 'conselho-coletivo'
  const [activeTab, setActiveTab] = useState<'individual' | 'observacoes-turma' | 'conselho-coletivo'>('observacoes-turma');
  
  // Sub-tabs inside "Observações da Turma": 'lista' | 'novo' | 'dashboard' | 'inteligencia'
  const [obsSubTab, setObsSubTab] = useState<'lista' | 'novo' | 'dashboard' | 'inteligencia'>('dashboard');

  // Observations State
  const [observations, setObservations] = useState<ClassObservation[]>([]);

  const activeStudents = React.useMemo(
    () => students.filter(isStudentActiveInTurma),
    [students]
  );

  // Individual Council report state (existing feature)
  const [selectedStudentId, setSelectedStudentId] = useState<string>(activeStudents[0]?.id || '');
  const [bimestre, setBimestre] = useState<string>('1º Bimestre');
  const [disciplina, setDisciplina] = useState<string>(teacher.disciplines[0] || 'Língua Portuguesa');
  const [loadingIndividual, setLoadingIndividual] = useState<boolean>(false);
  const [individualReport, setIndividualReport] = useState<any | null>(null);
  const [apiKeyErrorIndividual, setApiKeyErrorIndividual] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const selectedStudent = activeStudents.find(s => s.id === selectedStudentId) || activeStudents[0];

  // Initialize and load class observations from IndexedDB + localStorage + cloud events
  useEffect(() => {
    let active = true;
    const seedDefaults = async () => {
      const saved = localStorage.getItem('edugestor_class_observations');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (active) setObservations(parsed);
          return;
        } catch (err) {
          console.error('Erro ao ler observações salvas:', err);
        }
      }
      const fromIdb = await loadClassObservationsFromVault();
      if (fromIdb && fromIdb.length > 0) {
        if (active) setObservations(fromIdb);
        return;
      }

      const initialObservations: ClassObservation[] = [
        {
          id: 'obs_seed_1',
          date: '2026-05-15',
          createdBy: 'Prof. Leandro Souza',
          createdById: 'prof_leandro',
          discipline: 'Língua Portuguesa',
          turma: '6ºA',
          bimestre: '1º Bimestre',
          aula: 'Práticas de Leitura e Escrita Colaborativa',
          text: 'A maioria dos estudantes trabalhou em equipes produtivas para construir um painel sobre gêneros textuais. Utilizaram os Chromebooks com extrema desenvoltura, pesquisando de forma autônoma no acervo online Leia SP.',
          desenvolvimentoAula: 'A atividade transcorreu de forma muito fluida. Os agrupamentos produtivos facilitaram o debate de ideias, embora conversas paralelas tenham demandado breves intervenções de foco.',
          pontosFortes: ['Boa participação', 'Cooperação entre os estudantes', 'Resolução colaborativa de problemas', 'Engajamento nas plataformas'],
          pontosAtencao: ['Conversas paralelas'],
          pontosCriticos: [],
          estrategiasAplicadas: ['Aprendizagem colaborativa', 'Rotação por estações'],
          resultadoObtido: 'Houve melhora',
          associatedStudentIds: ['1', '2'],
          createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
        },
        {
          id: 'obs_seed_2',
          date: '2026-06-12',
          createdBy: 'Prof. Leandro Souza',
          createdById: 'prof_leandro',
          discipline: 'Tecnologia e Inovação',
          turma: '6ºA',
          bimestre: '2º Bimestre',
          aula: 'Desenho Lógico e Bloco Algorítmico',
          text: 'Os alunos realizaram a trilha de lógica programada na plataforma Alura. Demonstraram altíssimo índice de foco e apoiaram-se mutuamente na resolução de bugs lógicos.',
          desenvolvimentoAula: 'Destaque para o engajamento na Alura. Estudantes mais avançados atuaram voluntariamente como mentores para colegas com dúvidas na estruturação das condicionais.',
          pontosFortes: ['Engajamento nas plataformas', 'Cooperação entre os estudantes', 'Evolução na aprendizagem'],
          pontosAtencao: ['Dificuldade de concentração'],
          pontosCriticos: [],
          estrategiasAplicadas: ['Gamificação', 'Aprendizagem colaborativa'],
          resultadoObtido: 'Houve melhora',
          associatedStudentIds: ['3'],
          createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString(),
        },
      ];
      if (active) setObservations(initialObservations);
      await saveClassObservationsToVault(initialObservations);
    };

    void seedDefaults();

    const handleUpdated = (e: Event) => {
      const detail = (e as CustomEvent<ClassObservation[]>).detail;
      if (Array.isArray(detail)) {
        setObservations(detail);
      }
    };
    window.addEventListener('edugestor_class_observations_updated', handleUpdated);
    return () => {
      active = false;
      window.removeEventListener('edugestor_class_observations_updated', handleUpdated);
    };
  }, []);

  // Save new Class Observation and run Student Association
  const handleSaveObservation = (newObs: ClassObservation) => {
    const obsWithSchool: ClassObservation = {
      ...newObs,
      schoolName: newObs.schoolName || teacher.school.name,
    };
    const updatedObservations = [obsWithSchool, ...observations];
    setObservations(updatedObservations);
    void saveClassObservationsToVault(updatedObservations);

    let activeTeachersCtx: Teacher[] | undefined;
    try {
      const raw = localStorage.getItem('edugestor_active_users');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) activeTeachersCtx = parsed;
      }
    } catch {
      // ignore active users read error
    }

    if (isFirebaseReadyForSync()) {
      saveClassObservationToFirestore(obsWithSchool, activeTeachersCtx).catch(() => {
        enqueueOfflineOperation('save_class_observation', obsWithSchool, `Observação de turma ${obsWithSchool.turma}`);
      });
    } else {
      enqueueOfflineOperation('save_class_observation', obsWithSchool, `Observação de turma ${obsWithSchool.turma}`);
    }

    // LGPD-aligned Individual Student Association!
    if (newObs.associatedStudentIds.length > 0 && setStudents) {
      const updatedStudents = students.map(student => {
        if (newObs.associatedStudentIds.includes(student.id)) {
          const strengthText = newObs.pontosFortes.length > 0 ? `\n• Pontos Fortes: ${newObs.pontosFortes.join(', ')}` : '';
          const attentionText = newObs.pontosAtencao.length > 0 ? `\n• Atenção: ${newObs.pontosAtencao.join(', ')}` : '';
          const criticalText = newObs.pontosCriticos.length > 0 ? `\n• Crítico: ${newObs.pontosCriticos.join(', ')}` : '';
          
          const assocEvent: TimelineEvent = {
            id: `ev_assoc_${Date.now()}_${student.id}`,
            date: newObs.date,
            category: newObs.pontosCriticos.length > 0 ? 'Ocorrência' : 'Aprendizagem',
            text: `[Observação de Turma] Aula: ${newObs.aula || 'Sem especificação'}. ${newObs.text}${strengthText}${attentionText}${criticalText}\nEstratégia: ${newObs.estrategiasAplicadas.join(', ')} - Resultado: ${newObs.resultadoObtido}`,
            createdBy: newObs.createdBy,
            createdById: newObs.createdById,
            discipline: newObs.discipline,
            mediaRefs: newObs.mediaRefs,
            createdAt: new Date().toISOString()
          };

          return {
            ...student,
            timeline: [assocEvent, ...student.timeline]
          };
        }
        return student;
      });

      setStudents(updatedStudents);
    }

    setObsSubTab('lista');
  };

  // Delete observation
  const handleDeleteObservation = async (id: string) => {
    const confirmed = await appConfirm("Deseja realmente remover esta observação do banco de dados?", {
      title: 'Excluir Observação Coletiva',
      tone: 'danger',
      confirmLabel: 'Excluir',
    });
    if (confirmed) {
      const filtered = observations.filter(o => o.id !== id);
      setObservations(filtered);
      void saveClassObservationsToVault(filtered);
      if (isFirebaseReadyForSync()) {
        deleteClassObservationFromFirestore(id).catch(() => {
          enqueueOfflineOperation('delete_class_observation', id, 'Exclusão de observação coletiva');
        });
      } else {
        enqueueOfflineOperation('delete_class_observation', id, 'Exclusão de observação coletiva');
      }
    }
  };

  // Trigger Gemini Council Report (Individual student report - existing feature)
  const handleGenerateIndividualReport = async () => {
    if (!selectedStudentId) {
      await appAlert('Por favor, selecione um estudante.', { title: 'Seleção Necessária', tone: 'warning' });
      return;
    }

    setLoadingIndividual(true);
    setApiKeyErrorIndividual(null);
    setIndividualReport(null);

    try {
      const res = await postAiWithTimeout('/api/ai/conselho', {
        student: {
          name: selectedStudent?.name,
          turma: selectedStudent?.turma,
          ra: selectedStudent?.ra,
          specialNeeds: selectedStudent?.specialNeeds || 'Nenhuma'
        },
        history: selectedStudent?.timeline || [],
        currentBimestre: bimestre
      }, 12000);

      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Erro ao gerar parecer.');
      }

      setIndividualReport(res.data);
    } catch (err: any) {
      console.warn(err);
      setApiKeyErrorIndividual(err.message || 'Erro ao conectar ao servidor. Gerado parecer local offline.');
      handleIndividualOfflineSimulation();
    } finally {
      setLoadingIndividual(false);
    }
  };

  const handleIndividualOfflineSimulation = () => {
    if (!selectedStudent) return;
    
    const reportData = {
      performanceSummary: `O estudante ${selectedStudent.name} apresenta engajamento médio de ${selectedStudent.metrics.alura}% nas plataformas digitais da Alura e participa ativamente das interações curriculares em sala de aula de ${disciplina}. Demonstra evolução cognitiva contínua, necessitando de incentivos para cumprimento das tarefas domiciliares (Tarefa SP).`,
      behavioralSummary: selectedStudent.timeline.some(e => e.category === 'Ocorrência')
        ? `Apresenta episódios isolados de dispersão comportamental ou dificuldades de autorregulação atencional, demandando pactos verbais constantes de foco conforme as diretrizes escolares.`
        : `Demonstra excelente postura socioemocional, convivência cordial e conduta cooperativa com seus pares e corpo docente.`,
      strengths: [
        "Apropriação autônoma de conceitos lógicos e plataformas digitais.",
        "Protagonismo evidente em dinâmicas curriculares de aprendizagem.",
        "Frequência assídua com taxa de " + selectedStudent.attendanceRate + "%."
      ],
      improvementPoints: selectedStudent.timeline.some(e => e.category === 'Ocorrência')
        ? ["Habilidades de autorregulação emocional em trabalhos grupais.", "Diligência na entrega de atividades fora de sala."]
        : ["Necessidade de regularidade na devolução das atividades do caderno de apoio."],
      interventionPlan: [
        "Inserção em monitoria ou suporte tecnológico aos pares durante aulas práticas.",
        "Pactos individuais semanais com acompanhamento e feedbacks de aprendizagem.",
        "Parceria escolar ativa com a família para regulação da rotina extraclasse."
      ],
      conselhoVerdict: `Parecer Pedagógico Bimetral - Estudante ${selectedStudent.name} (RA: ${selectedStudent.ra}): Constata-se aproveitamento pedagógico satisfatório e frequência alinhada às exigências da LDB. Aluno integrado à rotina coletiva da turma. Recomenda-se a adoção de estratégias de incentivo de autogestão previstas no plano de intervenção, em sinergia com as competências socioemocionais BNCC.`
    };

    setIndividualReport(reportData);
    setApiKeyErrorIndividual(null);
  };

  const handleCopyVerdict = () => {
    if (!individualReport?.conselhoVerdict) return;
    navigator.clipboard.writeText(individualReport.conselhoVerdict);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6" id="conselho-classe-hub">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-slate-850 dark:text-white">Módulo de Observações Coletivas e Conselho de Classe</h2>
          <p className="text-xs text-slate-500">Acompanhe o engajamento das turmas, registre observações e gere pareceres automatizados com IA.</p>
        </div>
      </div>

      {/* Main Tabs Navigation */}
      <div className="flex border-b border-slate-200 dark:border-slate-850 no-print" id="conselho-tabs">
        <button
          onClick={() => setActiveTab('observacoes-turma')}
          className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'observacoes-turma'
              ? 'border-blue-600 text-blue-650 dark:text-blue-400 font-extrabold'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <BarChart2 className="w-4 h-4" /> Observações e Dashboard da Turma
        </button>

        <button
          onClick={() => setActiveTab('individual')}
          className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'individual'
              ? 'border-blue-600 text-blue-650 dark:text-blue-400 font-extrabold'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <User className="w-4 h-4" /> Parecer Individual do Aluno
        </button>

        <button
          onClick={() => setActiveTab('conselho-coletivo')}
          className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'conselho-coletivo'
              ? 'border-blue-600 text-blue-650 dark:text-blue-400 font-extrabold'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Sparkles className="w-4 h-4 text-amber-500 fill-amber-500/20" /> Conselho Coletivo (IA)
        </button>
      </div>

      {/* Render Content Based on Active Main Tab */}
      <div className="mt-4">
        {activeTab === 'observacoes-turma' && (
          <div className="space-y-6">
            {/* Sub-navigation inside Observacoes Turma */}
            <div className="flex justify-between items-center bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl border border-slate-200/60 dark:border-slate-850 no-print">
              <div className="flex gap-1.5">
                <button
                  onClick={() => setObsSubTab('dashboard')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    obsSubTab === 'dashboard'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  Dashboard da Turma
                </button>
                <button
                  onClick={() => setObsSubTab('inteligencia')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                    obsSubTab === 'inteligencia'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-yellow-500 fill-yellow-500/20" /> Painel de Inteligência
                </button>
                <button
                  onClick={() => setObsSubTab('lista')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    obsSubTab === 'lista'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  Histórico de Registros ({observations.length})
                </button>
              </div>

              {obsSubTab !== 'novo' && (
                <button
                  onClick={() => setObsSubTab('novo')}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center gap-1 transition-colors cursor-pointer text-xs"
                >
                  <Plus className="w-3.5 h-3.5" /> Nova Observação Coletiva
                </button>
              )}
            </div>

            {/* Sub-tab view render */}
            {obsSubTab === 'dashboard' && (
              <ClassDashboard 
                students={activeStudents} 
                teacher={teacher} 
                observations={observations} 
                onViewIntelligence={() => setObsSubTab('inteligencia')}
              />
            )}

            {obsSubTab === 'inteligencia' && (
              <PedagogicalIntelligencePanel
                students={activeStudents}
                teacher={teacher}
                observations={observations}
              />
            )}

            {obsSubTab === 'novo' && (
              <ClassObservationForm 
                students={activeStudents} 
                teacher={teacher} 
                onSave={handleSaveObservation} 
                onCancel={() => setObsSubTab('dashboard')} 
              />
            )}

            {obsSubTab === 'lista' && (
              <div className="space-y-4" id="observacoes-timeline">
                {observations.length === 0 ? (
                  <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-12 text-center text-slate-400 flex flex-col items-center justify-center space-y-3 shadow-xs">
                    <List className="w-12 h-12 text-slate-300" />
                    <p className="text-sm">Nenhum registro de observação coletiva salvo. Clique em "Nova Observação Coletiva" para iniciar.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {observations.map(obs => (
                      <div key={obs.id} className="bg-white dark:bg-slate-800 p-5 rounded-xl border border-slate-200 dark:border-slate-750 shadow-xs flex flex-col justify-between space-y-3">
                        <div className="space-y-2">
                          <div className="flex justify-between items-start">
                            <span className="bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded text-[10px] font-bold uppercase">
                              {obs.turma} | {obs.bimestre}
                            </span>
                            <div className="flex items-center space-x-1.5 text-[10px] text-slate-400">
                              <Calendar className="w-3.5 h-3.5" />
                              <span>{obs.date}</span>
                            </div>
                          </div>

                          <div className="text-xs">
                            <h4 className="font-bold text-slate-900 dark:text-white">
                              Aula: {obs.aula || 'Prática de Desenvolvimento'}
                            </h4>
                            <p className="text-[10px] text-slate-400">Regente: {obs.createdBy} ({obs.discipline})</p>
                          </div>

                          <p className="text-slate-600 dark:text-slate-350 text-xs text-justify line-clamp-3 leading-normal">
                            {obs.text}
                          </p>

                          {/* Qualitativos list */}
                          <div className="flex flex-wrap gap-1.5 pt-1 text-[9px]">
                            {obs.pontosFortes.slice(0, 2).map(f => (
                              <span key={f} className="px-1.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-150 rounded">
                                {f}
                              </span>
                            ))}
                            {obs.pontosAtencao.slice(0, 2).map(a => (
                              <span key={a} className="px-1.5 py-0.5 bg-amber-50 text-amber-800 border border-amber-150 rounded">
                                {a}
                              </span>
                            ))}
                            {obs.pontosCriticos.slice(0, 1).map(c => (
                              <span key={c} className="px-1.5 py-0.5 bg-rose-50 text-rose-800 border border-rose-150 rounded">
                                {c}
                              </span>
                            ))}
                          </div>

                          <MediaRefsViewer mediaRefs={obs.mediaRefs} compact />
                        </div>

                        <div className="flex justify-between items-center pt-3 border-t border-slate-100 dark:border-slate-700 text-[10px]">
                          <span className="font-semibold text-slate-500">
                            Resultado: <strong className="text-indigo-650">{obs.resultadoObtido}</strong>
                          </span>
                          <button
                            onClick={() => handleDeleteObservation(obs.id)}
                            className="text-rose-500 hover:text-rose-600 font-bold hover:underline cursor-pointer"
                          >
                            Excluir
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'individual' && (
          <div className="space-y-5">
            <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Selecionar Estudante para Parecer Bimestral Individual
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gere parecer descritivo com IA, registre no prontuário e exporte em A4.
                </p>
              </div>
              <select
                value={selectedStudent?.id || ''}
                onChange={(e) => {
                  setSelectedStudentId(e.target.value);
                  setIndividualReport(null);
                  setApiKeyErrorIndividual(null);
                }}
                className="min-h-[42px] sm:w-80 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold focus:outline-hidden"
              >
                {activeStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.turma} · Freq. {s.attendanceRate}%)
                  </option>
                ))}
              </select>
            </div>

            {selectedStudent ? (
              <div className="bg-white dark:bg-slate-800 p-4 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
                <ParecerBimestralPanel
                  student={selectedStudent}
                  teacher={teacher}
                  onRegisterInTimeline={(newEvent) => {
                    if (!setStudents) return;
                    const updated = students.map((s) =>
                      s.id === selectedStudent.id
                        ? { ...s, timeline: [newEvent, ...(s.timeline || [])] }
                        : s
                    );
                    setStudents(updated);
                  }}
                />
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-10 text-center text-slate-400 text-xs">
                Nenhum estudante ativo disponível para emissão de parecer.
              </div>
            )}
          </div>
        )}

        {activeTab === 'conselho-coletivo' && (
          <ClassCouncilColetivo 
            students={activeStudents} 
            teacher={teacher} 
            observations={observations} 
          />
        )}
      </div>
    </div>
  );
}
