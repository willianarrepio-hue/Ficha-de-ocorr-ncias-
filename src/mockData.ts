import { Teacher, Student, CategoryPhrase } from './types';

const getTeacherUpdatedMs = (t: Teacher): number => {
  const raw = (t as Teacher & { updatedAt?: string }).updatedAt;
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

const scoreTeacherRecord = (t: Teacher): number => {
  let score = 0;
  const emailLower = (t.email || '').toLowerCase().trim();
  if (emailLower === 'willian.arrepio@gmail.com' && t.id === 'dev_willian') score += 1000;
  if (t.status === 'approved') score += 100;
  else if (t.status === 'pending') score += 40;
  if (t.authUid) score += 50;
  if (t.role === 'super-admin') score += 25;
  if (getTeacherUpdatedMs(t) > 0) score += 5;
  return score;
};

const isBetterTeacherRecord = (candidate: Teacher, current: Teacher): boolean => {
  const candidateScore = scoreTeacherRecord(candidate);
  const currentScore = scoreTeacherRecord(current);
  if (candidateScore !== currentScore) {
    return candidateScore > currentScore;
  }
  const candidateUpdated = getTeacherUpdatedMs(candidate);
  const currentUpdated = getTeacherUpdatedMs(current);
  if (candidateUpdated !== currentUpdated) {
    return candidateUpdated > currentUpdated;
  }
  const candidateTurmas = Array.isArray(candidate.turmas) ? candidate.turmas.length : 0;
  const currentTurmas = Array.isArray(current.turmas) ? current.turmas.length : 0;
  return candidateTurmas > currentTurmas;
};

export const deduplicateTeachers = (teachers: Teacher[]): Teacher[] => {
  if (!Array.isArray(teachers)) return [];
  const byKey = new Map<string, Teacher>();
  const keyOrder: string[] = [];

  for (const t of teachers) {
    if (!t || !t.id) continue;
    const emailKey = t.email ? t.email.toLowerCase().trim() : '';
    const dedupKey = emailKey ? `email:${emailKey}` : t.authUid ? `uid:${t.authUid}` : `id:${t.id}`;
    const existing = byKey.get(dedupKey);
    if (!existing) {
      byKey.set(dedupKey, t);
      keyOrder.push(dedupKey);
    } else if (isBetterTeacherRecord(t, existing)) {
      byKey.set(dedupKey, t);
    }
  }

  return keyOrder.map((k) => byKey.get(k)!).filter(Boolean);
};

export const mockTeacher: Teacher = {
  id: "prof_leandro",
  name: "Prof. Leandro Souza",
  role: "professor",
  school: {
    name: "E.E. Professor Alcides dos Santos",
    diretoriaEnsino: "Centro-Sul",
    municipio: "São Paulo"
  },
  disciplines: ["Língua Portuguesa", "Projeto de Vida", "Tecnologia e Inovação"],
  turmas: ["6ºA", "6ºB", "7ºA", "8ºA", "9ºA"],
  schedules: "Segundas, Terças e Quintas - Período Matutino (PEI)",
  email: "leandro@escola.sp.gov.br",
  cpf: "123.456.789-01",
  matricula: "7712345",
  status: "approved"
};

export const mockAllTeachers: Teacher[] = [
  mockTeacher,
  {
    id: "prof_joao",
    name: "Prof. João Silva",
    role: "professor",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Matemática", "Ciências"],
    turmas: ["6ºA", "6ºB", "7ºA"],
    schedules: "Quartas e Sextas - Período Matutino",
    email: "joao@escola.sp.gov.br",
    cpf: "234.567.890-12",
    matricula: "7723456",
    status: "approved"
  },
  {
    id: "prof_ana",
    name: "Prof. Ana Oliveira",
    role: "professor",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Língua Portuguesa", "História"],
    turmas: ["6ºA", "7ºA", "8ºA"],
    schedules: "Terças, Quartas e Sextas - Período Matutino",
    email: "ana@escola.sp.gov.br",
    cpf: "345.678.901-23",
    matricula: "7734567",
    status: "approved"
  },
  {
    id: "prof_carlos",
    name: "Prof. Carlos Santos",
    role: "professor",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Projeto de Vida", "Arte"],
    turmas: ["6ºA", "6ºB", "9ºA"],
    schedules: "Segundas e Quintas - Período Matutino",
    email: "carlos@escola.sp.gov.br",
    cpf: "456.789.012-34",
    matricula: "7745678",
    status: "approved"
  },
  {
    id: "prof_marina",
    name: "Prof. Marina Souza",
    role: "professor",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Tecnologia e Inovação", "Inglês"],
    turmas: ["6ºA", "6ºB", "8ºA"],
    schedules: "Terças e Quintas - Período Matutino",
    email: "marina@escola.sp.gov.br",
    cpf: "567.890.123-45",
    matricula: "7756789",
    status: "approved"
  },
  {
    id: "coord_reginaldo",
    name: "Coordenador Reginaldo Lima",
    role: "coordenador",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Coordenação Pedagógica"],
    turmas: ["6ºA", "6ºB", "7ºA", "8ºA", "9ºA"],
    schedules: "Segunda a Sexta - Período Integral",
    email: "reginaldo@escola.sp.gov.br",
    cpf: "678.901.234-56",
    matricula: "7767890",
    status: "approved"
  },
  {
    id: "dir_sandra",
    name: "Diretora Sandra Mendes",
    role: "diretor",
    school: {
      name: "E.E. Professor Alcides dos Santos",
      diretoriaEnsino: "Centro-Sul",
      municipio: "São Paulo"
    },
    disciplines: ["Gestão Escolar"],
    turmas: ["6ºA", "6ºB", "7ºA", "8ºA", "9ºA"],
    schedules: "Segunda a Sexta - Período Integral",
    email: "sandra@escola.sp.gov.br",
    cpf: "789.012.345-67",
    matricula: "7778901",
    status: "approved"
  }
];

export const mockPhrases: CategoryPhrase[] = [
  {
    category: "Aprendizagem",
    phrases: [
      {
        informal: "Não aprendeu a matéria.",
        pedagogical: "Apresenta necessidade de maior tempo de processamento e estratégias alternativas para apropriação dos conceitos abordados.",
        justification: "BNCC Competência 1 (Conhecimento) - Valorizar e utilizar os conhecimentos historicamente construídos."
      },
      {
        informal: "Não sabe escrever direito.",
        pedagogical: "Encontra-se em processo de consolidação de suas habilidades de produção textual escrita, necessitando de mediação pedagógica focada na coesão e ortografia.",
        justification: "BNCC Campo de Atuação Artístico-Literário - Habilidades de escrita e leitura crítica."
      },
      {
        informal: "Melhorou muito na matéria.",
        pedagogical: "Apresentou notável evolução pedagógica na apropriação dos conteúdos curriculares, demonstrando autonomia e aprofundamento teórico.",
        justification: "BNCC Avaliação Formativa - Acompanhamento contínuo da evolução da aprendizagem."
      }
    ]
  },
  {
    category: "Comportamento & Autorregulação",
    phrases: [
      {
        informal: "Ficou bagunçando na sala.",
        pedagogical: "Apresenta dificuldades temporárias para manter o foco nas orientações pedagógicas, dispersando-se e necessitando de estímulo verbal para retomar a atividade.",
        justification: "BNCC Competência 8 (Autoconhecimento e Autocuidado) e habilidades de foco e persistência."
      },
      {
        informal: "Falou demais.",
        pedagogical: "Demonstra comportamento comunicativo expansivo que interfere na dinâmica de concentração do grupo, necessitando desenvolver habilidades de autorregulação.",
        justification: "BNCC Competência 10 (Responsabilidade e Cidadania) - Tomada de decisões com autonomia e responsabilidade."
      },
      {
        informal: "Dorme na aula direto.",
        pedagogical: "Demonstra sinais de cansaço excessivo e sonolência recorrente durante as explanações, o que impacta diretamente em seu desempenho pedagógico cotidiano.",
        justification: "ECA Art. 53 - Direito ao pleno desenvolvimento escolar; necessidade de investigação da rotina do estudante."
      }
    ]
  },
  {
    category: "Organização",
    phrases: [
      {
        informal: "Não trouxe material.",
        pedagogical: "Observa-se recorrência quanto à organização dos materiais pedagógicos necessários para a aula, impactando o início de suas produções.",
        justification: "Competência socioemocional de Organização e Determinação - Empenho na preparação das rotinas escolares."
      },
      {
        informal: "Perdeu a lição de casa.",
        pedagogical: "Apresenta episódios frequentes de não entrega das produções extraclasse, demandando estabelecimento de rotina escolar estruturada.",
        justification: "LDB Art. 129 - Dever de responsabilidade compartilhada entre escola e família no desenvolvimento de hábitos."
      }
    ]
  },
  {
    category: "Convivência",
    phrases: [
      {
        informal: "Brigou com colega.",
        pedagogical: "Envolveu-se em conflito de ordem interpessoal com colega, requerendo mediação escolar ativa para o restabelecimento da convivência harmoniosa.",
        justification: "BNCC Competência 9 (Empatia e Cooperação) - Exercitar a empatia, o diálogo, a resolução de conflitos e a cooperação."
      },
      {
        informal: "Xingou o professor.",
        pedagogical: "Apresentou atitude de insubordinação verbal direcionada ao corpo docente, infringindo as normas de conduta mútua do Regimento Escolar.",
        justification: "Regimento Escolar Paulista e ECA Art. 56 - Necessidade de diálogo restaurativo e comunicação familiar."
      }
    ]
  },
  {
    category: "Participação & Autonomia",
    phrases: [
      {
        informal: "Não faz nada sozinho.",
        pedagogical: "Encontra-se em processo de transição para o desenvolvimento de maior autonomia, requisitando suporte constante para dar início às tarefas curriculares.",
        justification: "BNCC Competência 7 (Argumentação) e desenvolvimento de protagonismo juvenil."
      },
      {
        informal: "Participou muito da aula.",
        pedagogical: "Demonstra excelente engajamento nas discussões propostas, contribuindo positivamente com questionamentos pertinentes e exercitando seu protagonismo.",
        justification: "BNCC Protagonismo Juvenil - Estimular a postura ativa do estudante na construção do saber."
      }
    ]
  },
  {
    category: "PEI / Educação Especial",
    phrases: [
      {
        informal: "Aluno especial não acompanha.",
        pedagogical: "Estudante com atendimento educacional especializado (AEE) que requer adequação curricular e material pedagógico com forte apoio visual e divisão de tarefas em etapas.",
        justification: "LDB Art. 58 - Atendimento Educacional Especializado e adaptação curricular razoável."
      },
      {
        informal: "Ficou nervoso por causa do barulho.",
        pedagogical: "Apresentou sobrecarga sensorial frente a ruídos na sala, necessitando de espaço de autorregulação e acolhimento para sua estabilização emocional.",
        justification: "Constituição Federal Art. 206 (Igualdade de condições de acesso e permanência) e inclusão escolar."
      }
    ]
  }
];

export const mockStudents: Student[] = [
  {
    id: "1",
    ra: "112.345.678-9",
    name: "Gabriel Silva Santos",
    turma: "6ºA",
    birthDate: "2014-04-15",
    photoUrl: "https://images.unsplash.com/photo-1544717305-2782549b5136?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Sonia Regina Silva", relationship: "Mãe", phone: "(11) 98765-4321", email: "sonia.silva@example.com" }
    ],
    specialNeeds: "Nenhuma declarada",
    generalObservations: "Gabriel é comunicativo e possui excelente facilidade em ferramentas digitais. Apresenta picos de dispersão.",
    metrics: { alura: 85, leiaSp: 4, tarefaSp: 90, matific: 72, speak: 64, redacaoPaulista: 1 },
    platformStatus: "sim",
    attendanceRate: 94.5,
    timeline: [
      {
        id: "ev1",
        date: "2026-03-15",
        time: "08:15",
        eventType: "registro_diario",
        platformStatus: "nao",
        category: "Aprendizagem",
        text: "O estudante não apresentou as atividades propostas para a data, demandando intervenção para incentivo ao engajamento pedagógico.",
        originalText: "Não realizou atividade.",
        pedagogicalJustification: "BNCC Competência 1 - Responsabilidade e organização nas entregas curriculares.",
        suggestedInterventions: ["Oferecer acompanhamento na sala de estudos.", "Definir um cronograma visual de entrega."],
        createdBy: "Prof. Leandro Souza",
        createdById: "prof_leandro",
        discipline: "Língua Portuguesa"
      },
      {
        id: "ev2",
        date: "2026-03-18",
        time: "09:40",
        eventType: "ocorrencia",
        platformStatus: "sim",
        category: "Ocorrência",
        text: "Durante a aula, o estudante envolveu-se em conflito interpessoal com colega, sendo necessária intervenção docente para mediação da situação e restabelecimento da convivência saudável.",
        originalText: "Discussão com colega por causa de borracha.",
        pedagogicalJustification: "BNCC Competência 9 - Empatia e Cooperação; Práticas Restaurativas escolares.",
        suggestedInterventions: ["Aplicação de mediação de conflitos restaurativa.", "Alocação em grupos de convivência orientada."],
        createdBy: "Prof. João Silva",
        createdById: "prof_joao",
        discipline: "Matemática"
      },
      {
        id: "ev3",
        date: "2026-03-20",
        time: "10:30",
        eventType: "registro_diario",
        platformStatus: "sim",
        category: "Comportamento",
        text: "O estudante participou com protagonismo e envolvimento positivo nas atividades colaborativas, auxiliando os colegas e demonstrando grande interesse pelo conteúdo de Projeto de Vida.",
        originalText: "Participou ativamente hoje e ajudou os colegas.",
        pedagogicalJustification: "BNCC Competência 5 - Cultura Digital e colaboração ativa.",
        suggestedInterventions: [],
        createdBy: "Prof. Carlos Santos",
        createdById: "prof_carlos",
        discipline: "Projeto de Vida"
      },
      {
        id: "ev4",
        date: "2026-03-25",
        time: "11:15",
        category: "Intervenção",
        text: "Apresentou evolução significativa na apropriação dos conceitos trabalhados e melhora notória na organização individual de seus registros pedagógicos em sala de aula de tecnologia.",
        originalText: "Apresentou boa evolução.",
        pedagogicalJustification: "BNCC Avaliação Formativa de acompanhamento individual.",
        suggestedInterventions: ["Elogio público e incentivo à manutenção do ritmo."],
        createdBy: "Prof. Marina Souza",
        createdById: "prof_marina",
        discipline: "Tecnologia e Inovação"
      }
    ]
  },
  {
    id: "2",
    ra: "987.654.321-0",
    name: "Beatriz Oliveira Rezende",
    turma: "6ºA",
    birthDate: "2014-08-22",
    photoUrl: "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Roberto Rezende", relationship: "Pai", phone: "(11) 91234-5678", email: "roberto.rezende@example.com" }
    ],
    specialNeeds: "Nenhuma declarada",
    generalObservations: "Estudante extremamente caprichosa, líder de grupo natural. Ocasionalmente se cobra excessivamente.",
    metrics: { alura: 98, leiaSp: 8, tarefaSp: 100, matific: 95, speak: 92, redacaoPaulista: 3 },
    platformStatus: "sim",
    attendanceRate: 98.2,
    timeline: [
      {
        id: "ev5",
        date: "2026-03-10",
        eventType: "ocorrencia",
        platformStatus: "sim",
        category: "Comportamento",
        text: "Foi observado que o estudante apresenta recorrência quanto à organização dos materiais escolares, esquecendo o caderno de Língua Portuguesa.",
        originalText: "Não trouxe material de escrita.",
        pedagogicalJustification: "Desenvolvimento de habilidades de planejamento e responsabilidade.",
        createdBy: "Prof. Leandro Souza"
      },
      {
        id: "ev6",
        date: "2026-03-28",
        eventType: "registro_diario",
        platformStatus: "sim",
        category: "Aprendizagem",
        text: "Excelente participação e postura de liderança ativa na elaboração e apresentação do seminário sobre variedades linguísticas regionais.",
        originalText: "Seminário excelente de Português.",
        pedagogicalJustification: "BNCC Competência 4 - Comunicação verbal e valorização estética.",
        createdBy: "Prof. Leandro Souza"
      }
    ]
  },
  {
    id: "3",
    ra: "456.789.012-3",
    name: "Lucas de Souza Lima",
    turma: "7ºA",
    birthDate: "2013-11-03",
    photoUrl: "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Carla de Souza", relationship: "Mãe", phone: "(11) 94567-8901" }
    ],
    specialNeeds: "TDAH em acompanhamento terapêutico e AEE na escola",
    generalObservations: "Estudante com alta criatividade artística. Apresenta dificuldades de retenção de foco em instruções puramente expositivas.",
    metrics: { alura: 70, leiaSp: 3, tarefaSp: 75, matific: 84, speak: 50, redacaoPaulista: 2 },
    platformStatus: "nao",
    attendanceRate: 92.0,
    timeline: [
      {
        id: "ev7",
        date: "2026-03-05",
        eventType: "registro_diario",
        platformStatus: "nao",
        category: "Aprendizagem",
        text: "Demonstra necessidade de maior fracionamento das tarefas complexas e estímulos visuais adicionais para manutenção de seu foco e completude curricular.",
        originalText: "Não consegue focar e se dispersa.",
        pedagogicalJustification: "Inclusão escolar (LDB Art. 58) e adequações pedagógicas atitudinais.",
        suggestedInterventions: ["Dividir as tarefas longas em pequenos blocos de 10 min.", "Usar organizador visual na mesa."],
        createdBy: "Prof. Leandro Souza"
      },
      {
        id: "ev8",
        date: "2026-03-12",
        category: "Intervenção",
        text: "Estudante apresentou excelente desempenho e engajamento após a adoção de jogos e suporte ilustrado adaptado para a produção de roteiro literário.",
        originalText: "Se deu muito bem com o material visual de HQ.",
        pedagogicalJustification: "BNCC Competência 5 (Cultura Digital) e diversificação metodológica.",
        createdBy: "Prof. Leandro Souza"
      }
    ]
  },
  {
    id: "4",
    ra: "234.567.890-1",
    name: "Enzo Gabriel Fernandes",
    turma: "6ºA",
    birthDate: "2014-01-30",
    photoUrl: "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Luciana Fernandes", relationship: "Mãe", phone: "(11) 99999-8888", email: "luciana.f@example.com" }
    ],
    specialNeeds: "Nenhuma declarada",
    generalObservations: "Enzo é reservado e introvertido. Costuma faltar às aulas nas terças-feiras recorrentemente.",
    metrics: { alura: 40, leiaSp: 1, tarefaSp: 45, matific: 35, speak: 30, redacaoPaulista: 0 },
    attendanceRate: 81.4,
    timeline: [
      {
        id: "ev9",
        date: "2026-03-02",
        category: "Ocorrência",
        text: "Constatou-se índice elevado de ausências injustificadas que comprometem o acompanhamento sequencial das unidades didáticas propostas.",
        originalText: "Faltando muito às terças-feiras.",
        pedagogicalJustification: "LDB Art. 12 - Controle de frequência e comunicação à coordenação/Conselho Tutelar.",
        suggestedInterventions: ["Contato telefônico imediato com os responsáveis.", "Ficha FICAI caso persista."],
        createdBy: "Prof. Leandro Souza"
      },
      {
        id: "ev10",
        date: "2026-03-15",
        category: "Contato Família",
        text: "Realizado atendimento individual aos responsáveis para alinhamento sobre a frequência escolar e repactuação de entregas das plataformas digitais.",
        originalText: "Mãe veio e prometeu ajudar com o cronograma em casa.",
        pedagogicalJustification: "Parceria Escola-Família e ECA Art. 129.",
        createdBy: "Prof. Leandro Souza"
      }
    ]
  },
  {
    id: "5",
    ra: "567.890.123-4",
    name: "Mariana Costa Dias",
    turma: "6ºB",
    birthDate: "2014-06-11",
    photoUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Estela Costa", relationship: "Mãe", phone: "(11) 98122-3344" }
    ],
    specialNeeds: "Nenhuma declarada",
    generalObservations: "Mariana é uma aluna engajada, ótima oradora de sala de aula e líder do clube juvenil.",
    metrics: { alura: 90, leiaSp: 6, tarefaSp: 95, matific: 88, speak: 95, redacaoPaulista: 2 },
    attendanceRate: 97.0,
    timeline: [
      {
        id: "ev11",
        date: "2026-03-18",
        category: "Projeto de Vida",
        text: "Demonstra alto nível de protagonismo e autonomia na elaboração de seu varal de sonhos e no planejamento de suas metas de médio prazo.",
        originalText: "Fez um projeto de vida lindo no varal de sonhos.",
        pedagogicalJustification: "BNCC Competência 6 - Trabalho e Projeto de Vida.",
        createdBy: "Prof. Leandro Souza"
      }
    ]
  },
  {
    id: "6",
    ra: "345.678.901-2",
    name: "Larissa Nogueira Melo",
    turma: "7ºA",
    birthDate: "2013-09-15",
    photoUrl: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&q=80&w=200",
    responsibles: [
      { name: "Patricia Nogueira", relationship: "Mãe", phone: "(11) 97000-6000" }
    ],
    specialNeeds: "Nenhuma",
    generalObservations: "Destaque nas olimpíadas de matemática e excelente desempenho nas plataformas Matific e Leia SP.",
    metrics: { alura: 95, leiaSp: 9, tarefaSp: 98, matific: 100, speak: 88, redacaoPaulista: 4 },
    attendanceRate: 99.0,
    timeline: [
      {
        id: "ev12",
        date: "2026-03-14",
        category: "Aprendizagem",
        text: "Demonstra proficiência matemática excepcional com a conquista de pontuação máxima no bloco de álgebra da plataforma Matific.",
        originalText: "Gabaritou a Matific de álgebra.",
        pedagogicalJustification: "Aprofundamento curricular e incentivo ao pensamento lógico-científico.",
        createdBy: "Prof. Leandro Souza"
      }
    ]
  }
];
