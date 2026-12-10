import { Student, TimelineEvent } from '../types';

export interface PedagogicalTagMeta {
  id: string;
  label: string;
  shortDesc: string;
  tone: 'emerald' | 'blue' | 'amber' | 'rose' | 'indigo' | 'slate';
}

export const PEDAGOGICAL_TAGS: PedagogicalTagMeta[] = [
  { id: '#Avanço', label: '#Avanço', shortDesc: 'Evolução de aprendizagem ou autonomia', tone: 'emerald' },
  { id: '#ApoioPedagógico', label: '#ApoioPedagógico', shortDesc: 'Necessita mediação ou recomposição', tone: 'blue' },
  { id: '#BuscaAtiva', label: '#BuscaAtiva', shortDesc: 'Contato e acompanhamento de vínculo', tone: 'amber' },
  { id: '#FaltasSeguidas', label: '#FaltasSeguidas', shortDesc: 'Ausências consecutivas ou baixa frequência', tone: 'rose' },
  { id: '#Mediação', label: '#Mediação', shortDesc: 'Mediação de convivência / combinados', tone: 'indigo' },
  { id: '#Protagonismo', label: '#Protagonismo', shortDesc: 'Colaboração, liderança ou monitoria', tone: 'emerald' },
  { id: '#Plataformas', label: '#Plataformas', shortDesc: 'Tarefa SP, Matific, Leia SP, Alura ou Speak', tone: 'blue' },
  { id: '#ParecerBimestral', label: '#ParecerBimestral', shortDesc: 'Consolidação oficial de bimestre', tone: 'indigo' },
];

export interface QuickTextGroup {
  id: string;
  title: string;
  entryType: 'registro_diario' | 'ocorrencia';
  defaultTag: string;
  phrases: string[];
}

export const QUICK_TEXT_GROUPS: QuickTextGroup[] = [
  {
    id: 'participacao_avanco',
    title: 'Participação & Avanço',
    entryType: 'registro_diario',
    defaultTag: '#Avanço',
    phrases: [
      'Participou ativamente das discussões em aula e concluiu todas as propostas com autonomia.',
      'Demonstrou evolução expressiva na compreensão dos conceitos trabalhados hoje.',
      'Atuou com protagonismo e colaboração positiva nas atividades em dupla/grupo.',
      'Realizou leitura e registros escritos com organização e atenção às orientações.',
    ],
  },
  {
    id: 'aprendizagem_apoio',
    title: 'Aprendizagem & Recomposição',
    entryType: 'registro_diario',
    defaultTag: '#ApoioPedagógico',
    phrases: [
      'Apresentou dúvidas pontuais na resolução da atividade; recebeu mediação individualizada em sala.',
      'Necessita de roteiro estruturado e acompanhamento próximo para iniciar e concluir as tarefas.',
      'Realizou parcialmente as entregas propostas em sala e nas plataformas digitais da Seduc-SP.',
      'Compareceu sem o material pedagógico básico (caderno/livro), sendo acolhido com cópia de apoio.',
    ],
  },
  {
    id: 'faltas_busca_ativa',
    title: 'Faltas Seguidas & Busca Ativa',
    entryType: 'ocorrencia',
    defaultTag: '#FaltasSeguidas',
    phrases: [
      'Apresenta ausências consecutivas nesta semana, demandando acionamento imediato de Busca Ativa Escolar.',
      'Retornou após período de faltas seguidas; orientado sobre a reposição das atividades e plataformas pendentes.',
      'Realizado contato com a família/responsável para verificar motivos das ausências e pactuar retorno regular.',
      'Baixa adesão às plataformas digitais associada à frequência irregular nas últimas aulas.',
    ],
  },
  {
    id: 'convivencia_mediacao',
    title: 'Convivência & Autorregulação',
    entryType: 'ocorrencia',
    defaultTag: '#Mediação',
    phrases: [
      'Conversas paralelas recorrentes durante as instruções coletivas, sendo necessária mediação de foco.',
      'Uso de dispositivo celular sem autorização pedagógica durante a explicação; orientado conforme combinados.',
      'Atraso recorrente no retorno do intervalo/início da aula, impactando a rotina inicial da turma.',
      'Desentendimento pontual com colega em atividade coletiva; realizada escuta ativa e mediação restaurativa.',
      'Recusa temporária em realizar a atividade proposta; dialogado individualmente para retomada do vínculo.',
    ],
  },
  {
    id: 'contato_familiar',
    title: 'Contato & Alinhamento Familiar',
    entryType: 'registro_diario',
    defaultTag: '#BuscaAtiva',
    phrases: [
      'Contato realizado com o responsável legal para compartilhar avanços e alinhar rotina de estudos.',
      'Responsável ciente das pendências em plataformas digitais e comprometido com o acompanhamento diário.',
      'Reunião de acolhimento com a família para pactuação de metas de frequência e entrega de tarefas.',
    ],
  },
];

export const BIMESTERS = ['1º Bimestre', '2º Bimestre', '3º Bimestre', '4º Bimestre'] as const;
export type BimesterOption = (typeof BIMESTERS)[number];

export function inferBimesterFromDate(dateStr?: string): BimesterOption {
  if (!dateStr) return getCurrentBimester();
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return getCurrentBimester();
  const month = parsed.getMonth() + 1; // 1..12
  if (month <= 4) return '1º Bimestre';
  if (month <= 7) return '2º Bimestre';
  if (month <= 9) return '3º Bimestre';
  return '4º Bimestre';
}

export function getCurrentBimester(): BimesterOption {
  const month = new Date().getMonth() + 1;
  if (month <= 4) return '1º Bimestre';
  if (month <= 7) return '2º Bimestre';
  if (month <= 9) return '3º Bimestre';
  return '4º Bimestre';
}

export interface DropoutRiskResult {
  level: 'high' | 'medium' | 'low';
  score: number;
  label: string;
  reasons: string[];
  consecutiveAbsenceSignals: number;
}

const ABSENCE_KEYWORDS = [
  'falta seguid',
  'faltas seguid',
  'ausência',
  'ausências',
  'evasão',
  'busca ativa',
  'não compareceu',
  'faltando muito',
  'faltas consecutivas',
];

export function isAbsenceOrBuscaAtivaEvent(event: TimelineEvent): boolean {
  if (event.deleted) return false;
  const tags = (event.tags || []).map((t) => t.toLowerCase());
  if (tags.includes('#faltasseguidas') || tags.includes('#buscaativa') || tags.includes('busca ativa')) {
    return true;
  }
  const lower = (event.text || '').toLowerCase();
  return ABSENCE_KEYWORDS.some((kw) => lower.includes(kw));
}

export function calculateStudentDropoutRisk(student: Student): DropoutRiskResult {
  const reasons: string[] = [];
  let score = 0;

  if ((student.sedSituation || '').toLowerCase().includes('comparecimento')) {
    score += 35;
    reasons.push('Situação oficial na SED: Não Comparecimento (requer Busca Ativa)');
  }

  const attendance = typeof student.attendanceRate === 'number' ? student.attendanceRate : 100;
  if (attendance < 75) {
    score += 55;
    reasons.push(`Frequência crítica de ${attendance}% (abaixo dos 75% exigidos pela LDB)`);
  } else if (attendance < 85) {
    score += 28;
    reasons.push(`Frequência em alerta de ${attendance}% (próxima ao limite mínimo)`);
  }

  const activeEvents = (student.timeline || []).filter((e) => !e.deleted);
  const recentAbsenceEvents = activeEvents.filter((e) => isAbsenceOrBuscaAtivaEvent(e));
  if (recentAbsenceEvents.length >= 2) {
    score += 30;
    reasons.push(`${recentAbsenceEvents.length} registros de faltas seguidas / Busca Ativa`);
  } else if (recentAbsenceEvents.length === 1) {
    score += 18;
    reasons.push('1 registro recente de faltas ou Busca Ativa no prontuário');
  }

  if (student.platformStatus === 'nao') {
    score += 22;
    reasons.push('Não realiza as plataformas digitais da Secretaria');
  } else if (student.platformStatus === 'parcial') {
    score += 10;
    reasons.push('Realização parcial das plataformas digitais');
  }

  const recentOccurrences = activeEvents.filter(
    (e) => e.eventType === 'ocorrencia' || e.category === 'Ocorrência'
  ).length;
  if (recentOccurrences >= 3) {
    score += 12;
    reasons.push(`${recentOccurrences} ocorrências acumuladas exigindo mediação`);
  }

  let level: 'high' | 'medium' | 'low' = 'low';
  let label = 'Vínculo Estável';

  if (score >= 50 || attendance < 75) {
    level = 'high';
    label = 'Risco Alto · Busca Ativa';
  } else if (score >= 25 || attendance < 85) {
    level = 'medium';
    label = 'Atenção · Monitorar';
  }

  return {
    level,
    score,
    label,
    reasons,
    consecutiveAbsenceSignals: recentAbsenceEvents.length,
  };
}

export interface BimesterParecerData {
  studentId: string;
  studentName: string;
  studentRa: string;
  studentTurma: string;
  bimester: string;
  schoolYear: string;
  learningSummary: string;
  socioemotionalSummary: string;
  attendanceAndPlatforms: string;
  pedagogicalRecommendations: string[];
  bnccReferences: string[];
  consolidatedParecerText: string;
  authorName: string;
  updatedAt: string;
  generatedWithAI?: boolean;
}

const PARECER_DRAFTS_KEY = 'edugestor_parecer_bimestral_drafts';

export function getParecerDraftKey(studentId: string, bimester: string): string {
  return `${studentId}::${bimester}`;
}

export function loadParecerDrafts(): Record<string, BimesterParecerData> {
  try {
    const raw = localStorage.getItem(PARECER_DRAFTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveParecerDraft(data: BimesterParecerData): void {
  try {
    const all = loadParecerDrafts();
    all[getParecerDraftKey(data.studentId, data.bimester)] = data;
    localStorage.setItem(PARECER_DRAFTS_KEY, JSON.stringify(all));
  } catch (e) {
    console.warn('Falha ao salvar rascunho de parecer:', e);
  }
}

export function getTagToneClasses(tag: string): string {
  const found = PEDAGOGICAL_TAGS.find((t) => t.id.toLowerCase() === tag.toLowerCase());
  const tone = found?.tone || 'slate';
  switch (tone) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60';
    case 'blue':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60';
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60';
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60';
    case 'indigo':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}
