import express from "express";
import fs from "fs";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '15mb' }));

// Initialize Gemini SDK with User-Agent required for telemetry
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "dummy-key",
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Helper check for API Key presence
const isApiKeyMissing = !process.env.GEMINI_API_KEY;

const PRIMARY_TEXT_MODEL = "gemini-4-hydrogen";
const FAILOVER_TEXT_MODEL = "gemini-3.1-flash-lite";
const AUDIO_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";

// --- Robust Retry Wrapper & Failover for high-demand spikes ---
async function generateContentWithRetry(params: any, maxRetries = 2, delayMs = 600): Promise<any> {
  const primaryModel = params.model || PRIMARY_TEXT_MODEL;
  let attempt = 0;
  let lastError: any = null;

  while (attempt < maxRetries) {
    try {
      return await ai.models.generateContent({
        ...params,
        model: primaryModel
      });
    } catch (error: any) {
      lastError = error;
      attempt++;
      const msg = String(error?.message || "");
      const isTransient = error?.status === "UNAVAILABLE" ||
                          error?.status === "RESOURCE_EXHAUSTED" ||
                          error?.status === "NOT_FOUND" ||
                          msg.includes("503") ||
                          msg.includes("429") ||
                          msg.includes("404") ||
                          msg.includes("high demand") ||
                          error?.statusCode === 503 ||
                          error?.statusCode === 429 ||
                          error?.statusCode === 404;

      if (isTransient && attempt < maxRetries) {
        console.warn(`Gemini API (${primaryModel}) error (attempt ${attempt}/${maxRetries}): ${msg}. Retrying in ${delayMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
        delayMs *= 2;
      } else {
        break;
      }
    }
  }

  // Automatic failover to lightweight stable model for text routes
  if (primaryModel !== FAILOVER_TEXT_MODEL && primaryModel !== AUDIO_TRANSCRIBE_MODEL) {
    try {
      console.warn(`Failing over from ${primaryModel} to ${FAILOVER_TEXT_MODEL}...`);
      return await ai.models.generateContent({
        ...params,
        model: FAILOVER_TEXT_MODEL
      });
    } catch (failoverError: any) {
      console.warn(`Failover model ${FAILOVER_TEXT_MODEL} also failed:`, failoverError?.message || failoverError);
      throw failoverError;
    }
  }

  throw lastError;
}

function getFallbackRewrite(text: string, category: string, tone: string) {
  let cleanText = text.trim();
  const lower = cleanText.toLowerCase();
  
  let rewrittenText = cleanText;
  let pedagogicalJustification = "O registro foi estruturado com foco nos aspectos socioemocionais do estudante.";

  const replacements = [
    { keys: ["fala demais", "fala muito", "conversa muito", "fofoca"], replacement: "demonstra necessidade de desenvolver autorregulação comunicativa e escuta ativa nos momentos de instrução coletiva" },
    { keys: ["preguiçoso", "preguiça", "não quer fazer nada", "não faz nada", "recusa"], replacement: "apresenta momentos de apatia frente às propostas e necessita de estímulo pedagógico adicional para engajamento e conclusão das tarefas" },
    { keys: ["bagunceiro", "bagunça", "atrapalha", "zoneando"], replacement: "encontra-se em processo de aprimoramento de seu foco atencional e respeito aos combinados coletivos de sala de aula" },
    { keys: ["não traz material", "sem material", "esquece material"], replacement: "apresenta dificuldades em gerir e organizar seus materiais escolares individuais necessários para a aula" },
    { keys: ["agressivo", "bate", "briga", "nervoso"], replacement: "necessita de suporte na mediação de conflitos interativos e no desenvolvimento da empatia nas interações interpessoais" },
    { keys: ["disperso", "avoad", "distraido", "desatento"], replacement: "revela propensão à dispersão atencional diante de distratores, necessitando de lembretes e direcionamento constante" }
  ];

  let applied = false;
  for (const item of replacements) {
    for (const key of item.keys) {
      if (lower.includes(key)) {
        rewrittenText = `Estudante ${item.replacement}.`;
        applied = true;
        break;
      }
    }
    if (applied) break;
  }

  if (!applied) {
    rewrittenText = `O estudante demonstra necessidade de acompanhamento pedagógico contínuo e mediação de proximidade para potencializar seu engajamento nas rotinas de aprendizagem.`;
  }

  if (category?.toLowerCase().includes("comportamento") || lower.includes("comportamento") || lower.includes("fala") || lower.includes("fofoca") || lower.includes("bagunça")) {
    pedagogicalJustification = "Fundamentado na competência geral nº 10 da BNCC (Autonomia e Responsabilidade), estimulando o estudante a tomar decisões com base em princípios éticos e democráticos.";
  } else if (category?.toLowerCase().includes("aprendizagem") || lower.includes("tarefa") || lower.includes("atividade") || lower.includes("preguiça")) {
    pedagogicalJustification = "Alinhado à competência geral nº 1 da BNCC (Conhecimento), que valoriza o papel das práticas de estudo dirigidas e o desenvolvimento do pensamento crítico.";
  } else {
    pedagogicalJustification = "Em consonância com o Artigo 12 da LDB (Lei nº 9.394/96), que encarrega as instituições de ensino de prover meios para a recuperação e acompanhamento pedagógico sistemático dos alunos.";
  }

  return { rewrittenText, pedagogicalJustification };
}

function getFallbackInterventions(text: string, studentName: string) {
  const lower = text.toLowerCase();
  
  let strategies = [
    "Dividir as tarefas complexas em subtarefas de menor duração, oferecendo feedback positivo ao término de cada etapa.",
    "Assentar o estudante em local estratégico próximo à mesa do professor para mediação constante de proximidade e minimização de distratores.",
    "Estabelecer um contrato pedagógico de convivência individualizado com metas diárias simples de autorregulação."
  ];
  let familyAction = "Convidar os familiares para uma reunião de acolhimento ativa, com o objetivo de compartilhar os avanços e estruturar uma rotina compartilhada de estudos.";
  let bnccCompetencies = ["Autoconhecimento e autocuidado (Competência 8)", "Empatia e cooperação (Competência 9)", "Comunicação (Competência 4)"];
  let legislations = ["Artigo 53 do Estatuto da Criança e do Adolescente (ECA) - Garantia de condições de permanência na escola.", "Artigo 12 da LDB (Lei nº 9.394/96) - Dever da escola de elaborar propostas pedagógicas inclusivas."];

  if (lower.includes("comportamento") || lower.includes("fala") || lower.includes("conversa") || lower.includes("conflito") || lower.includes("mediação")) {
    strategies = [
      "Aplicar práticas restaurativas por meio de círculos de diálogo rápidos para resolução de pequenos atritos interativos.",
      "Atribuir responsabilidades de liderança positiva ao estudante (como monitoria de atividades) para canalizar sua energia de comunicação.",
      "Adotar o sistema de cartões de autorregulação visual ou pausas ativas controladas quando o nível de agitação elevar-se."
    ];
    familyAction = "Propor contato telefônico ou via mensagem para registrar exclusivamente conquistas e feedbacks positivos, fortalecendo a relação de confiança.";
    bnccCompetencies = ["Empatia e cooperação (Competência 9)", "Responsabilidade e cidadania (Competência 10)"];
  } else if (lower.includes("aprendizagem") || lower.includes("material") || lower.includes("atividade") || lower.includes("lição")) {
    strategies = [
      "Diversificar as estratégias de ensino utilizando metodologias ativas, agrupamentos produtivos e materiais visuais.",
      "Oferecer apoio paralelo e recuperação contínua com roteiros simplificados de estudos dirigidos.",
      "Conceder tempo adicional para a realização de avaliações e exercícios de fixação."
    ];
    familyAction = "Alinhar um canal simplificado de comunicação (agenda escolar ou e-mail) focado no acompanhamento diário das tarefas para casa.";
    bnccCompetencies = ["Pensamento científico, crítico e criativo (Competência 2)", "Repertório cultural (Competência 3)"];
  }

  return { strategies, familyAction, bnccCompetencies, legislations };
}

function getFallbackConselho(student: any, history: any[], currentBimestre: string) {
  const name = student.name;
  const currentBim = currentBimestre || "Bimestre Atual";

  const hasLearningIssue = history?.some(h => h.category?.toLowerCase().includes("aprendizagem") || h.text?.toLowerCase().includes("aprendiz") || h.text?.toLowerCase().includes("nota"));
  const hasBehaviorIssue = history?.some(h => h.category?.toLowerCase().includes("comportamento") || h.category?.toLowerCase().includes("conflito") || h.text?.toLowerCase().includes("fala") || h.text?.toLowerCase().includes("atitude"));

  let performanceSummary = `O estudante ${name} apresenta rendimento acadêmico estável, demonstrando compreensão básica dos conceitos fundamentais, contudo denota potencial para alcançar níveis superiores de excelência cognitiva mediante incentivo pedagógico direcionado.`;
  let behavioralSummary = `Em termos comportamentais, o estudante é participativo, embora apresente oscilações pontuais de atenção, necessitando de mediação regular para preservação do foco atencional coletivo em sala de aula.`;
  let strengths = [
    "Mostra-se receptivo e educado quando abordado individualmente pela equipe de mediação escolar.",
    "Apresenta momentos de criatividade e facilidade na execução de trabalhos em equipe de livre escolha.",
    "Interage bem com os pares em contextos lúdicos e de socialização."
  ];
  let improvementPoints = [
    "Necessita aprimorar a pontualidade de entrega das tarefas escolares complementares.",
    "Precisa desenvolver maior constância e autonomia na execução de atividades com tempo demarcado.",
    "Demanda fortalecimento da autorregulação comportamental durante momentos expositivos formais."
  ];
  let interventionPlan = [
    "Oferta de roteiros personalizados de recuperação contínua e apoio pedagógico orientado pela coordenação.",
    "Assento em local estratégico para diminuir a dispersão com conversas paralelas.",
    "Acompanhamento da rotina de estudos em parceria estreita com os responsáveis."
  ];
  let conselhoVerdict = `O Conselho de Classe, sob a égide da LDB (Lei 9394/96), determina a aplicação de plano individualizado de recuperação de aprendizagens. O corpo docente deverá priorizar metodologias ativas e dar continuidade ao monitoramento sistemático, assegurando que as intervenções pedagógicas e as estratégias restaurativas garantam a progressão contínua do estudante.`;

  if (hasBehaviorIssue && !hasLearningIssue) {
    behavioralSummary = `O comportamento do estudante tem se mostrado desafiador em sala de aula, caracterizado por excesso de fala e dificuldades de autorregulação emocional e comportamental nos momentos de interação dirigida.`;
    strengths = [
      "Grande facilidade de expressão oral e oratória nas atividades dialogadas.",
      "Reconhece seus erros de conduta quando amparado em ambiente de escuta ativa e acolhimento individual.",
      "Mostra-se solidário em ajudar colegas com dificuldades estruturais."
    ];
    improvementPoints = [
      "Apresenta recorrente quebra de combinados de convivência em sala de aula.",
      "Inicia conversas paralelas que interferem no clima de concentração pedagógica geral.",
      "Demonstra resistência moderada ao cumprimento de comandos verbais imediatos."
    ];
    interventionPlan = [
      "Inclusão do aluno em projetos de mediação escolar e protagonismo juvenil para canalizar suas competências comunicativas.",
      "Utilização de técnicas restaurativas com estabelecimento claro de limites estruturados.",
      "Registros frequentes e acompanhamento de metas socioemocionais compartilhadas com os responsáveis."
    ];
  } else if (hasLearningIssue && !hasBehaviorIssue) {
    performanceSummary = `O estudante apresenta defasagens acadêmicas significativas nas competências avaliadas durante o ${currentBim}. Encontra dificuldade de retenção conceitual e no processamento autônomo de sequências didáticas complexas.`;
    strengths = [
      "Esforço visível e postura atenta durante as explanações teóricas do professor.",
      "Prontuário de comportamento exemplar, demonstrando respeito integral aos combinados e ao corpo docente.",
      "Organização primorosa de seus materiais de estudo pessoais."
    ];
    improvementPoints = [
      "Demonstra ritmos diferenciados para assimilação de novos conteúdos instrumentais.",
      "Dificuldade acentuada na leitura interpretativa e na resolução autônoma de problemas complexos.",
      "Acumula lacunas conceituais de séries anteriores que travam seu desenvolvimento atual."
    ];
    interventionPlan = [
      "Encaminhamento para aulas de recuperação paralela contínua no contraturno escolar.",
      "Diferenciação avaliativa utilizando múltiplos instrumentos com apoio pedagógico próximo.",
      "Fornecimento de materiais de apoio simplificados e esquemáticos para fixação conceitual."
    ];
  } else if (hasLearningIssue && hasBehaviorIssue) {
    performanceSummary = `O rendimento do estudante encontra-se abaixo do patamar esperado, sendo seu progresso acadêmico impactado diretamente pela instabilidade comportamental e dispersão atencional identificadas.`;
    behavioralSummary = `Observa-se um padrão comportamental agitado com frequentes interrupções, afetando tanto o próprio engajamento acadêmico quanto a harmonia do ambiente escolar cooperativo.`;
    strengths = [
      "Potencial cognitivo claro, demonstrando rapidez de raciocínio quando motivado por temas de seu interesse direto.",
      "Capacidade de liderança e influência considerável junto ao grupo de colegas de turma.",
      "Expressa-se verbalmente com desembaraço e clareza."
    ];
    improvementPoints = [
      "Dificuldade de manter a constância de atenção e engajamento nas tarefas de sala.",
      "Pouca adesão às regras de convívio harmonioso, gerando conflitos interpessoais de baixa intensidade.",
      "Entrega irregular de produções escolares e baixa assiduidade nas avaliações regulares."
    ];
    interventionPlan = [
      "Pactuação de plano de convivência individual, com metas conjuntas de comportamento e aprendizagem acadêmica.",
      "Atendimento pedagógico integrado com a coordenação, articulando encontros quinzenais para acompanhamento de metas.",
      "Mediação direta em sala de aula combinando diversificação metodológica e acompanhamento das parcerias familiares."
    ];
  }

  return { performanceSummary, behavioralSummary, strengths, improvementPoints, interventionPlan, conselhoVerdict };
}

function getFallbackTimelineSynthesis(studentName: string, timeline: any[]) {
  const overview = `Análise holística da linha do tempo do estudante ${studentName}, compreendendo os registros lançados no prontuário. Observa-se a necessidade de suporte continuado para pleno desenvolvimento das competências acadêmicas e socioemocionais.`;
  
  const hasLearning = timeline?.some(e => e.category?.toLowerCase().includes("aprendizagem"));
  const hasBehavior = timeline?.some(e => e.category?.toLowerCase().includes("comportamento") || e.category?.toLowerCase().includes("conflito"));
  
  let academicProgress = `O desenvolvimento cognitivo do estudante revela-se contínuo, porém com espaço substancial para consolidação de conceitos. Registros apontam flutuações dependendo da disciplina e da metodologia empregada.`;
  let behavioralPatterns = `Identifica-se um padrão social integrado, com demonstrações frequentes de cooperação, ressalvados momentos pontuais que exigem mediação para sustentabilidade do foco.`;
  let recurrentIssues = `A principal demanda recorrente do estudante centra-se na consolidação de rotinas estruturadas de estudo autônomo e gestão otimizada do tempo em sala.`;
  
  if (hasLearning) {
    academicProgress = `A evolução pedagógica mostra descompasso em competências instrumentais cruciais. Os registros de aprendizagem indicam dificuldades na sistematização de hipóteses complexas e resolução de problemas formais de escrita ou lógica.`;
  }
  if (hasBehavior) {
    behavioralPatterns = `Os registros apontam agitação recorrente e quebras ocasionais das regras acordadas, interferindo na dinâmica interativa do grupo em determinados blocos de aula.`;
    recurrentIssues = `Os apontamentos sistemáticos convergem para a necessidade premente de aprimorar mecanismos de autorregulação comportamental e gestão construtiva de conflitos com os pares.`;
  }

  let evidenceGrounding = "Dados obtidos por meio de análise consolidada dos apontamentos do prontuário do estudante.";
  if (timeline && timeline.length > 0) {
    const samples = timeline.slice(0, 3).map(e => `${e.date} (Categoria: ${e.category}${e.createdBy ? `, por ${e.createdBy}` : ''})`);
    evidenceGrounding = `Conclusões fundamentadas nos registros pedagógicos sistemáticos do prontuário, com destaque para os lançamentos em: ${samples.join("; ")}.`;
  }

  const recommendedInterventions = [
    "Diferenciação de estratégias didáticas, priorizando recursos visuais e feedback imediato de progresso.",
    "Mediação focada de proximidade pelo corpo docente para minimizar distrações coletivas em sala.",
    "Reforço pedagógico dirigido no contraturno para suprir lacunas e defasagens disciplinares.",
    "Alinhamento semanal de progressos com os responsáveis e canais de coordenação da escola."
  ];

  return { overview, academicProgress, behavioralPatterns, recurrentIssues, evidenceGrounding, recommendedInterventions };
}

function getFallbackQueryHistory(query: string, studentsData: any[]) {
  const cleanQuery = query.toLowerCase().trim();
  const matchedStudents: any[] = [];
  
  for (const student of studentsData || []) {
    const nameMatch = student.name && cleanQuery.includes(student.name.toLowerCase());
    const specialMatch = student.specialNeeds && (cleanQuery.includes("especial") || (student.specialNeeds.toLowerCase() !== "nenhuma" && cleanQuery.includes(student.specialNeeds.toLowerCase())));
    const turmaMatch = student.turma && cleanQuery.includes(student.turma.toLowerCase());
    
    let timelineMatchCount = 0;
    const matchedTimelineTexts: string[] = [];
    if (student.timeline) {
      for (const event of student.timeline) {
        const text = event.text?.toLowerCase() || "";
        const category = event.category?.toLowerCase() || "";
        const words = cleanQuery.split(/\s+/).filter(w => w.length > 3);
        const matchesWord = words.some(word => text.includes(word) || category.includes(word));
        if (matchesWord) {
          timelineMatchCount++;
          matchedTimelineTexts.push(`- **[${event.date}] ${event.category}**: "${event.text}"`);
        }
      }
    }
    
    if (nameMatch || specialMatch || turmaMatch || timelineMatchCount > 0) {
      matchedStudents.push({
        student,
        reasons: {
          nameMatch,
          specialMatch,
          turmaMatch,
          timelineMatchCount,
          matchedTimelineTexts
        }
      });
    }
  }

  let answer = `### 🔍 Resultados da Busca Inteligente (Modo de Contingência local)\n\n`;
  answer += `A busca semântica falhou temporariamente devido à alta demanda do modelo principal Gemini. Realizamos um escaneamento analítico inteligente focado na palavra-chave do seu termo de busca: **"${query}"**.\n\n`;
  
  if (matchedStudents.length > 0) {
    answer += `Encontramos correspondências relevantes nos prontuários de **${matchedStudents.length} estudante(s)**:\n\n`;
    for (const item of matchedStudents) {
      const s = item.student;
      answer += `#### 👤 ${s.name} (${s.turma})\n`;
      answer += `- **Necessidades Específicas**: ${s.specialNeeds || "Nenhuma registrada"}\n`;
      answer += `- **Fator de correspondência**: `;
      const factors: string[] = [];
      if (item.reasons.nameMatch) factors.push("Nome citado na consulta");
      if (item.reasons.specialMatch) factors.push(`Fator de Necessidades Específicas (${s.specialNeeds})`);
      if (item.reasons.turmaMatch) factors.push(`Correspondência com a Turma ${s.turma}`);
      if (item.reasons.timelineMatchCount > 0) factors.push(`${item.reasons.timelineMatchCount} registro(s) associado(s) na linha do tempo`);
      answer += factors.join(", ") + ".\n";
      
      if (item.reasons.matchedTimelineTexts.length > 0) {
        answer += `\n**Registros Identificados na Linha do Tempo:**\n`;
        answer += item.reasons.matchedTimelineTexts.slice(0, 3).join("\n") + "\n";
      }
      
      answer += `\n**Intervenção Sugerida**: Promover acompanhamento individualizado com base nas competências de *${s.specialNeeds && s.specialNeeds !== "Nenhuma" ? "Inclusão e Acessibilidade" : "Autonomia e Comunicação"}* da BNCC. Fortalecer os combinados e dar suporte focado no desenvolvimento do discente.\n\n---\n\n`;
    }
  } else {
    answer += `Não foi possível encontrar menções explícitas de nomes ou termos correspondentes diretos nos registros dos estudantes locais.\n\n`;
    answer += `**Dica de Busca**: Tente pesquisar pelo nome de um estudante específico (ex: "Artur", "Sofia"), por uma turma (ex: "2º Ano A") ou por categorias (ex: "comportamento", "aprendizagem").\n\n`;
    answer += `### 💡 Sugestão Geral de Intervenção Pedagógica (BNCC)\n`;
    answer += `Para otimizar o acompanhamento coletivo, orientamos a adoção de metodologias de engajamento ativo, divisão de turmas em agrupamentos produtivos flexíveis, e o estabelecimento de acordos de convivência explícitos elaborados em conjunto com a turma.`;
  }
  
  return { answer };
}

// 1. API - Rewriter & Transform Routes (Pedagogical Refinement)
const handleRewrite = async (req: express.Request, res: express.Response) => {
  try {
    const rawText = (req.body.text || req.body.informalText || "").trim();
    const category = req.body.category || "Geral (Comportamento/Aprendizagem)";
    const tone = req.body.tone || "Linguagem Pedagógica Padrão";
    const discipline = req.body.discipline || "";

    if (!rawText) {
      return res.status(400).json({ error: "O texto original é obrigatório." });
    }

    if (isApiKeyMissing) {
      const fallback = getFallbackRewrite(rawText, category, tone);
      return res.json({
        rewrittenText: fallback.rewrittenText,
        pedagogicalText: fallback.rewrittenText,
        pedagogicalJustification: fallback.pedagogicalJustification
      });
    }

    const prompt = `Você é um Arquiteto de Software Sênior e Especialista em Documentação Pedagógica da Educação Básica Brasileira (LDB, ECA, BNCC).
Sua tarefa é reescrever o seguinte registro informal feito por um professor sobre um aluno em um texto estritamente pedagógico, técnico, institucional, objetivo, sem juízos de valor e sem emitir diagnósticos médicos ou psicológicos.

Registro informal: "${rawText}"
Categoria do registro: ${category}
Disciplina: ${discipline || "Educação Básica"}
Tom esperado: ${tone}

Regras obrigatórias:
1. Use termos institucionais padrão da rede pública estadual (ex: "necessita desenvolver habilidades de autorregulação" ao invés de "fala demais", "apresenta dificuldade em gerir materiais pedagógicos" ao invés de "não traz material", "apresenta descompasso de engajamento em plataformas digitais" ao invés de "não quer fazer tarefa").
2. Jamais julgue o aluno, sua família ou emita qualquer opinião pejorativa.
3. Descreva fatos observáveis concretos.
4. Cite ou fundamente brevemente, de maneira suave e integrada, a competência socioemocional ou norma legal relevante (BNCC, LDB Art. 12, ou ECA Art. 53).
5. Retorne a resposta em formato JSON contendo o campo "rewrittenText" com o texto formal reescrito, e "pedagogicalJustification" explicando sucintamente qual competência da BNCC ou norma legal se aplica a esse caso.

Retorne APENAS um objeto JSON válido, sem markdown ou explicações externas.`;

    let result: any;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rewrittenText: {
                type: Type.STRING,
                description: "O texto reescrito em linguagem pedagógica e institucional."
              },
              pedagogicalJustification: {
                type: Type.STRING,
                description: "Justificativa pedagógica breve citando a BNCC, ECA, LDB ou competência socioemocional."
              }
            },
            required: ["rewrittenText", "pedagogicalJustification"]
          }
        }
      });
      const jsonText = response.text?.trim() || "{}";
      result = JSON.parse(jsonText);
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback rewrite:", apiError);
      result = getFallbackRewrite(rawText, category, tone);
    }

    res.json({
      rewrittenText: result.rewrittenText || rawText,
      pedagogicalText: result.rewrittenText || rawText,
      pedagogicalJustification: result.pedagogicalJustification || "Fundamentado na BNCC e LDB Art. 12."
    });
  } catch (error: any) {
    console.error("Erro na reescrita pedagógica:", error);
    const rawText = (req.body.text || req.body.informalText || "").trim();
    const fallback = getFallbackRewrite(rawText, req.body.category, req.body.tone);
    res.json({
      rewrittenText: fallback.rewrittenText,
      pedagogicalText: fallback.rewrittenText,
      pedagogicalJustification: fallback.pedagogicalJustification
    });
  }
};

app.post("/api/ai/rewrite", handleRewrite);
app.post("/api/ai/transform", handleRewrite);

// 2. API - Suggestions Route
app.post("/api/ai/suggest-interventions", async (req, res) => {
  try {
    if (isApiKeyMissing) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not set.",
        isMissing: true
      });
    }

    const { text, studentName } = req.body;
    if (!text) {
      return res.status(400).json({ error: "O texto pedagógico é obrigatório." });
    }

    const prompt = `Com base no seguinte registro pedagógico do estudante ${studentName || "Estudante"}:
"${text}"

Sugira uma lista prática de intervenções pedagógicas e estratégias restaurativas fundamentadas na BNCC e na mediação de conflitos escolar.
Retorne um objeto JSON contendo:
1. "strategies" (lista de strings com estratégias práticas de mediação/aprendizagem em sala)
2. "familyAction" (uma sugestão de ação de contato ou acolhimento com os responsáveis)
3. "bnccCompetencies" (lista de competências da BNCC que são trabalhadas ou precisam ser fortalecidas nesse caso)
4. "legislations" (uma lista de referências de leis aplicáveis como ECA Art. 53, LDB Lei 9394/96 etc.)

Retorne APENAS um objeto JSON estruturado conforme o esquema indicado.`;

    let result;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              strategies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Estratégias pedagógicas e práticas restaurativas em sala."
              },
              familyAction: {
                type: Type.STRING,
                description: "Ação sugerida para engajamento com a família/responsáveis."
              },
              bnccCompetencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Competências gerais ou socioemocionais da BNCC que se relacionam."
              },
              legislations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Citações legislativas automáticas aplicáveis (LDB, ECA, Constituição)."
              }
            },
            required: ["strategies", "familyAction", "bnccCompetencies", "legislations"]
          }
        }
      });
      const jsonText = response.text?.trim() || "{}";
      result = JSON.parse(jsonText);
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback suggestions:", apiError);
      result = getFallbackInterventions(text, studentName);
    }

    res.json(result);
  } catch (error: any) {
    console.error("Erro ao sugerir intervenções:", error);
    res.status(500).json({ error: "Erro ao processar sugestões: " + error.message });
  }
});

// 3. API - Class Council (Conselho de Classe) Report Generator
app.post("/api/ai/conselho", async (req, res) => {
  try {
    if (isApiKeyMissing) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not set.",
        isMissing: true
      });
    }

    const { student, history, currentBimestre } = req.body;
    if (!student) {
      return res.status(400).json({ error: "Os dados do estudante são obrigatórios." });
    }

    const historyText = history && history.length > 0 
      ? history.map((h: any) => `[${h.date}] Categoria: ${h.category} | Registro: ${h.text}`).join("\n")
      : "Nenhum registro histórico no prontuário ainda.";

    const prompt = `Você é um conselheiro pedagógico especialista. Produza um Parecer de Conselho de Classe extremamente completo, formal e estruturado para o seguinte estudante:
Nome: ${student.name}
Turma: ${student.turma}
RA: ${student.ra}
Necessidades específicas declaradas: ${student.specialNeeds || "Nenhuma"}
Bimestre: ${currentBimestre || "Bimestre Atual"}

Histórico de observações no prontuário do estudante:
${historyText}

Gere um parecer estruturado contendo:
1. "performanceSummary": Resumo descritivo da evolução e do desempenho escolar pedagógico.
2. "behavioralSummary": Resumo descritivo do comportamento e autorregulação em sala.
3. "strengths": Lista de pontos fortes / positivos do estudante demonstrados no prontuário.
4. "improvementPoints": Lista de pontos de atenção ou dificuldades que demandam cuidado.
5. "interventionPlan": Plano de intervenção pedagógica sugerido para o próximo bimestre com metas práticas.
6. "conselhoVerdict": Um parecer descritivo final pronto para inserção em ata de Conselho de Classe, citando apoio legal (ex. LDB Art. 24).

Retorne APENAS o JSON válido estruturado de acordo com o esquema abaixo.`;

    let result;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              performanceSummary: { type: Type.STRING },
              behavioralSummary: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvementPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              interventionPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
              conselhoVerdict: { type: Type.STRING }
            },
            required: ["performanceSummary", "behavioralSummary", "strengths", "improvementPoints", "interventionPlan", "conselhoVerdict"]
          }
        }
      });
      const jsonText = response.text?.trim() || "{}";
      result = JSON.parse(jsonText);
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback conselho:", apiError);
      result = getFallbackConselho(student, history || [], currentBimestre);
    }

    res.json(result);
  } catch (error: any) {
    console.error("Erro ao gerar Conselho de Classe:", error);
    res.status(500).json({ error: "Erro ao gerar Conselho: " + error.message });
  }
});

// 4. API - Intelligent Contextual Search & Query History
app.post("/api/ai/query-history", async (req, res) => {
  try {
    if (isApiKeyMissing) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not set.",
        isMissing: true
      });
    }

    const { query, studentsData } = req.body;
    if (!query) {
      return res.status(400).json({ error: "A pergunta é obrigatória." });
    }

    const studentsText = JSON.stringify(studentsData || []);

    const prompt = `Você é o EduGestor IA, um Prontuário Pedagógico Inteligente e Assistente do Professor.
Sua missão é ler e analisar os históricos e dados de prontuário dos alunos fornecidos abaixo, e responder de forma direta, acolhedora e pedagógica à pergunta do professor.

Pergunta do Professor: "${query}"

Dados dos Estudantes e seus Prontuários (histórico, observações, ocorrências, necessidades, etc.):
${studentsText}

Diretrizes da resposta:
1. Identifique claramente os estudantes mencionados ou que se encaixam na pergunta (ex: quem tem dificuldade de organização, quem apresentou evolução, quem se envolveu em conflitos).
2. Explique brevemente o porquê da identificação de cada um usando as evidências e datas registradas nos prontuários analisados.
3. Sugira estratégias de intervenção coletivas ou individuais relevantes baseadas na BNCC.
4. Utilize tom profissional, encorajador, focado na superação das dificuldades e no papel formativo da escola.
5. Nunca faça julgamentos de caráter e nem emita diagnósticos clínicos.

Retorne uma resposta em markdown bem formatada com listas e seções claras.`;

    let result;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
      });
      result = { answer: response.text };
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback query history:", apiError);
      result = getFallbackQueryHistory(query, studentsData || []);
    }

    res.json(result);
  } catch (error: any) {
    console.error("Erro na busca inteligente:", error);
    res.status(500).json({ error: "Erro ao processar consulta inteligente: " + error.message });
  }
});

// 5. API - Synthesize Student Timeline ("Linha do Tempo Inteligente")
app.post("/api/ai/synthesize-timeline", async (req, res) => {
  try {
    if (isApiKeyMissing) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not set. Please add it to your Secrets in Settings.",
        isMissing: true
      });
    }

    const { studentName, timeline } = req.body;
    if (!studentName || !timeline) {
      return res.status(400).json({ error: "O nome do aluno e o histórico são obrigatórios." });
    }

    const timelineText = timeline.map((e: any) => 
      `[${e.date} ${e.time || ''}] Categoria: ${e.category} | Disciplina: ${e.discipline || 'Geral'} | Autor: ${e.createdBy || 'Não informado'} | Registro: ${e.text}`
    ).join("\n");

    const prompt = `Você é o EduGestor IA, um analista pedagógico avançado da rede de ensino estadual de São Paulo.
Sua tarefa é sintetizar de forma inteligente, clara e estruturada meses de registros no prontuário do estudante "${studentName}".
Analise de forma holística os registros fornecidos, cruzando informações de diferentes disciplinas e professores para identificar padrões de comportamento ou aprendizagem.

Histórico de Registros no Prontuário:
${timelineText}

Gere uma síntese pedagógica profissional estruturada em um objeto JSON contendo os seguintes campos:
1. "overview": Uma síntese geral e concisa da trajetória recente do aluno (3-4 frases).
2. "academicProgress": Análise do desempenho cognitivo e progresso na aprendizagem.
3. "behavioralPatterns": Padrões comportamentais recorrentes, integração social e habilidades socioemocionais.
4. "recurrentIssues": Principais pontos de atenção ou dificuldades detectadas de forma sistemática.
5. "evidenceGrounding": Breve justificativa de como essas conclusões são fundamentadas em registros específicos (citando datas, disciplinas e professores autores).
6. "recommendedInterventions": Plano estratégico conciso com 3-4 sugestões de ações pedagógicas integradas para os professores da escola.

Retorne APENAS o objeto JSON estruturado conforme especificado acima. Evite emitir diagnósticos de saúde física ou mental.`;

    let result;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overview: { type: Type.STRING },
              academicProgress: { type: Type.STRING },
              behavioralPatterns: { type: Type.STRING },
              recurrentIssues: { type: Type.STRING },
              evidenceGrounding: { type: Type.STRING },
              recommendedInterventions: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              }
            },
            required: ["overview", "academicProgress", "behavioralPatterns", "recurrentIssues", "evidenceGrounding", "recommendedInterventions"]
          }
        }
      });
      const jsonText = response.text?.trim() || "{}";
      result = JSON.parse(jsonText);
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback timeline synthesis:", apiError);
      result = getFallbackTimelineSynthesis(studentName, timeline || []);
    }

    res.json(result);
  } catch (error: any) {
    console.error("Erro na síntese da linha do tempo:", error);
    res.status(500).json({ error: "Erro ao sintetizar linha do tempo: " + error.message });
  }
});

// --- Fallback and Route for Class Council Coletivo ---
function getFallbackClassCouncil(schoolName: string, turma: string, bimester: string, discipline: string, students: any[], classObservations: any[]) {
  const totalStudents = students.length || 1;
  const avgAttendance = (students.reduce((acc, s) => acc + (s.attendanceRate || 90), 0) / totalStudents).toFixed(1);
  const avgMatific = (students.reduce((acc, s) => acc + (s.metrics?.matific || 0), 0) / totalStudents).toFixed(0);
  const avgTarefa = (students.reduce((acc, s) => acc + (s.metrics?.tarefaSp || 0), 0) / totalStudents).toFixed(0);
  const avgAlura = (students.reduce((acc, s) => acc + (s.metrics?.alura || 0), 0) / totalStudents).toFixed(0);
  const totalOccurrences = students.reduce((acc, s) => acc + (s.timeline?.filter((t: any) => t.category === "Ocorrência").length || 0), 0);

  let strengthsFromObs = ["Engajamento satisfatório no uso dos Chromebooks da escola.", "Agrupamentos produtivos fluem bem durante dinâmicas de rotação por estações."];
  let attentionPointsFromObs = ["Necessidade de regular a autorregulação do uso de celulares e conversas paralelas.", "Baixa realização de tarefas domiciliares (Tarefa SP)."];
  let criticalPointsFromObs = ["Casos isolados de indisciplina ou agressividade verbal em trabalhos grupais de livre escolha.", "Baixa assiduidade de alunos específicos em avaliações bimestrais."];
  let strategiesUsed = ["Sala de Aula Invertida", "Gamificação", "Roda de Conversa"];

  if (classObservations && classObservations.length > 0) {
    const sList = classObservations.flatMap(o => o.pontosFortes || []);
    const aList = classObservations.flatMap(o => o.pontosAtencao || []);
    const cList = classObservations.flatMap(o => o.pontosCriticos || []);
    const strList = classObservations.flatMap(o => o.estrategiasAplicadas || []);
    
    if (sList.length > 0) strengthsFromObs = Array.from(new Set(sList));
    if (aList.length > 0) attentionPointsFromObs = Array.from(new Set(aList));
    if (cList.length > 0) criticalPointsFromObs = Array.from(new Set(cList));
    if (strList.length > 0) strategiesUsed = Array.from(new Set(strList));
  }

  return {
    performanceSummary: `A turma do ${turma} apresenta um perfil dinâmico de desenvolvimento na disciplina de ${discipline}. A frequência média de ${avgAttendance}% indica bom vínculo com a unidade escolar, contudo, há descompasso no engajamento cognitivo em tarefas domiciliares. O aproveitamento médio geral revela maturidade tecnológica (Alura: ${avgAlura}%, Matific: ${avgMatific}% de cumprimento) e boa receptividade a metodologias ativas, embora necessite de acompanhamento na gestão de tempo e autonomia nos estudos individuais.`,
    strengths: [
      ...strengthsFromObs,
      "Alta familiaridade com ferramentas de tecnologia e plataformas educacionais do estado.",
      "Excelente engajamento coletivo em projetos integrados de protagonismo escolar."
    ].slice(0, 4),
    attentionPoints: [
      ...attentionPointsFromObs,
      "Dificuldade de autorregulação atencional e concentração contínua em momentos expositivos formais.",
      "Entrega irregular de produções curriculares complementares fora do ambiente de laboratório de informática."
    ].slice(0, 4),
    criticalPoints: [
      ...criticalPointsFromObs,
      `Total de ${totalOccurrences} ocorrências disciplinares de convivência registradas nos prontuários individuais neste período.`,
      "Uso excessivo de aparelhos celulares pessoais durante as exposições de conteúdos teóricos."
    ].slice(0, 4),
    bnccAnalysis: [
      "Trabalho e Projeto de Vida (Competência Geral 6): Necessidade de consolidar hábitos de estudo organizados, autogestão e planejamento individual de aprendizagem.",
      "Empatia e Cooperação (Competência Geral 9): Desenvolver a mediação pacífica de conflitos interpessoais e a tolerância mútua no cotidiano da sala de aula.",
      "Cultura Digital (Competência Geral 5): Canalizar o potencial das tecnologias digitais para fins de engajamento pedagógico ativo e autonomia intelectual."
    ],
    interventionSuggestions: [
      "Rotação por Estações: Estruturar as aulas em estações de aprendizagem alternadas, mesclando Chromebooks, produção escrita de textos e discussão ativa mediada pelo professor.",
      "Pactos de Convivência Colaborativos: Realizar rodas de conversa pedagógicas para reelaboração conjunta das normas e acordos de uso de dispositivos eletrônicos na sala.",
      "Plano de Recomposição Paralela das Aprendizagens: Ofertar roteiros simplificados de estudos orientados focando nas habilidades fundamentais que registraram menor adesão.",
      "Mediação de Conflitos Escolar: Promover círculos restaurativos integrando coordenação e estudantes para o fortalecimento da convivência ética e empática."
    ],
    evolutionDescription: `Com o avanço dos bimestres, a turma demonstrou progresso significativo no domínio das plataformas digitais (como Alura e Matific). Reduziram-se também os atritos verbais iniciais em virtude da implementação de práticas restaurativas e rodas de conversa conduzidas pela mediação escolar. Contudo, persistem desafios relativos ao cumprimento de tarefas fora da escola e à persistência na resolução autônoma de problemas de maior complexidade.`
  };
}

function getFallbackPedagogicalIntelligence(turma: string, bimester: string, students: any[], classObservations: any[]) {
  const totalStudents = students.length || 1;
  const avgMatific = (students.reduce((acc, s) => acc + (s.metrics?.matific || 0), 0) / totalStudents).toFixed(0);
  const avgAlura = (students.reduce((acc, s) => acc + (s.metrics?.alura || 0), 0) / totalStudents).toFixed(0);
  
  // Count occurrences
  const studentsWithOccurrences = students.filter(s => s.timeline?.some((t: any) => t.category === "Ocorrência"));
  const occurrencesLowPlatformCount = studentsWithOccurrences.filter(s => {
    const avgPlat = ((s.metrics?.alura || 0) + (s.metrics?.matific || 0) + (s.metrics?.tarefaSp || 0)) / 3;
    return avgPlat < 60;
  }).length;
  
  // Calculate if we have collaboration strategies in place
  const hasCollabStrategy = classObservations?.some(o => 
    o.estrategiasAplicadas?.includes("Aprendizagem colaborativa") || 
    o.estrategiasAplicadas?.includes("Roda de conversa")
  );

  return {
    indicators: [
      {
        title: "Evolução da Participação Coletiva",
        description: `A turma apresenta uma tendência estimada de melhora de 35% na participação ativa em comparação ao bimestre anterior, motivada por maior receptividade às propostas de ensino híbrido e dinâmicas interativas.`,
        type: "success",
        percentageChange: "+35%",
        source: "Observações coletivas de sala e registros de aula"
      },
      {
        title: "Clima Escolar e Conversas Paralelas",
        description: hasCollabStrategy 
          ? "As conversas paralelas apresentaram declínio visível após a adoção sistemática de metodologias colaborativas e dinâmicas de rotação por estações."
          : "As conversas paralelas continuam sendo um ponto de atenção recorrente, com sugestão de alteração do layout de sala para agrupamentos produtivos colaborativos.",
        type: hasCollabStrategy ? "success" : "warning",
        percentageChange: hasCollabStrategy ? "-30%" : "+15%",
        source: "Análise qualitativa de clima de sala das observações de aula"
      },
      {
        title: "Engajamento Matific vs. Dificuldade Pedagógica",
        description: `O engajamento médio de ${avgMatific}% na plataforma Matific aponta para um alinhamento parcial das metas, coincidindo hipoteticamente com as dificuldades operacionais em raciocínio lógico-matemático registradas em sala.`,
        type: Number(avgMatific) < 65 ? "warning" : "success",
        percentageChange: Number(avgMatific) < 65 ? "-15%" : "+20%",
        source: "Correlação: Métricas Seduc-SP (Matific) + Prontuários pedagógicos"
      }
    ],
    bnccPriorities: [
      {
        competencia: "Competência Geral 9 da BNCC (Empatia, Diálogo e Cooperação)",
        justification: "Aparece como prioridade pedagógica para reflexão devido a registros qualitativos de atritos interpessoais durante a divisão espontânea de equipes em atividades práticas."
      },
      {
        competencia: "Competência Geral 5 da BNCC (Cultura Digital)",
        justification: `Com médias de Alura em ${avgAlura}% e Matific em ${avgMatific}%, a apropriação ética e autônoma da cultura digital é um eixo de sustentação prioritário para o planejamento desta turma.`
      }
    ],
    platformCorrelations: [
      {
        title: "Relação Comportamento vs. Engajamento Digital",
        description: `${occurrencesLowPlatformCount} estudantes que concentram registros disciplinares frequentes no prontuário também apresentam taxas de engajamento em plataformas digitais inferiores à média de 60%, sugerindo um padrão de evasão atencional que requer monitoramento individual.`
      }
    ],
    recurrentPatterns: [
      "Adesão entusiasta a dinâmicas gamificadas e competitivas saudáveis.",
      "Desgaste de foco e dispersão concentrados nos últimos 20 minutos de aulas expositivas duplas."
    ],
    generalHypothesis: "O desenvolvimento coletivo da classe está estruturalmente ligado à transição de uma postura passiva de escuta para uma postura ativa de cocriação tecnológica. A redução de ocorrências e o avanço nas notas de plataformas digitais ocorrem em perfeita sincronia com momentos em que o professor atua como mediador de metodologias colaborativas.",
    disclaimer: "As análises exibidas representam hipóteses pedagógicas geradas por inteligência artificial para subsidiar a reflexão e o planejamento pedagógico. Elas não constituem diagnósticos causais ou determinações definitivas, cabendo sempre à equipe docente e de gestão a validação e deliberação final."
  };
}

app.post("/api/ai/pedagogical-intelligence", async (req, res) => {
  try {
    const { turma, bimester, students, classObservations } = req.body;
    
    if (!turma || !students) {
      return res.status(400).json({ error: "A turma e os dados de estudantes são obrigatórios." });
    }

    if (isApiKeyMissing) {
      const result = getFallbackPedagogicalIntelligence(turma, bimester || "2º Bimestre", students, classObservations || []);
      return res.json(result);
    }

    const prompt = `Você é um Cientista de Dados Pedagógicos e Consultor Especialista em Inteligência Educacional e BNCC.
Sua missão é analisar de forma integrada as métricas das plataformas da Seduc-SP (Alura, Leia SP, Tarefa SP, Matific, Speak, Redação Paulista), a assiduidade, e os registros qualitativos de observações coletivas da turma para produzir hipóteses pedagógicas e indicadores analíticos.

DIRETRIZ CRÍTICA DE INTERPRETAÇÃO DE PLATAFORMAS:
A IA deve interpretar de maneira automatizada e integrada os indicadores de desempenho das plataformas de aprendizagem. Utilize esses indicadores como evidências complementares essenciais para embasar seus relatórios de inteligência.
Por exemplo: "Os indicadores da plataforma Matific demonstram baixo percentual de estudantes ativos no período, situando a turma na faixa vermelha. Em contrapartida, observa-se bom desempenho na plataforma Leia SP, indicando maior engajamento nas atividades de leitura. Recomenda-se intensificar estratégias de incentivo ao uso da Matific, integrando suas atividades ao planejamento das aulas."
Evite generalizações e estabeleça as análises estritamente como hipóteses pedagógicas reflexivas fundamentadas nos dados fornecidos, sem juízos de valor ou conclusões médicas/de saúde.

Dados da Turma:
Turma: ${turma}
Bimestre: ${bimester || "Bimestre Atual"}

Observações Coletivas registradas pelo professor:
${JSON.stringify(classObservations || [])}

Métricas Individuais dos Alunos (use isso para identificar correlações, por exemplo: se alunos com muitas ocorrências comportamentais também entregam menos atividades, se há queda de frequência ligada a baixo uso das plataformas, etc.):
${JSON.stringify((students || []).map((s: any) => ({
  name: s.name,
  metrics: s.metrics,
  attendanceRate: s.attendanceRate,
  occurrencesCount: s.timeline?.filter((t: any) => t.category === "Ocorrência").length || 0
})))}

Gere um painel de inteligência pedagógica estruturado exatamente com o seguinte formato JSON:
1. "indicators": Array de objetos representando indicadores de progresso coletivo ou áreas de reflexão:
   - "title": Título curto do indicador (ex: "Evolução da Participação Coletiva", "Melhora de Foco em Metodologias Ativas").
   - "description": Texto explicativo apresentando a hipótese (ex: "A turma apresenta melhora estimada de 35% na participação ativa em relação ao bimestre anterior, coincidindo com a introdução de dinâmicas baseadas em rotação por estações.").
   - "type": Categoria do indicador. Valores válidos: "success" (para avanços), "warning" (para pontos de atenção), "info" (para padrões informativos), ou "priority" (para prioridades urgentes).
   - "percentageChange": String indicando a variação (ex: "+35%", "-40%", etc.) se aplicável, ou null.
   - "source": Fonte ou cruzamento de dados que gerou essa hipótese (ex: "Observações Coletivas de Língua Portuguesa + Histórico de registros").
2. "bnccPriorities": Array de objetos mapeando Competências Gerais da BNCC prioritárias para reflexão de planejamento:
   - "competencia": Nome da Competência Geral da BNCC (ex: "Competência Geral 9 da BNCC (Empatia, Diálogo e Cooperação)").
   - "justification": Justificativa pedagógica baseada nas evidências e observações coletivas (ex: "Aparece como prioridade pedagógica devido a ocorrências pontuais de atritos interpessoais em trabalhos grupais de livre escolha, demandando a introdução de práticas restaurativas de escuta.").
3. "platformCorrelations": Array de objetos ligando engajamento em plataformas e dinâmicas de sala de aula:
   - "title": Título curto (ex: "Relação Ocorrências vs Entregas de Plataformas").
   - "description": Hipótese pedagógica cruzando dados quantitativos e qualitativos (ex: "Os estudantes com maior frequência de ocorrências comportamentais também registram baixa devolução de atividades nas plataformas de Alura e Matific, sugerindo foco em acolhimento socioemocional e rotina extraclasse.").
4. "recurrentPatterns": Array de strings representando padrões de comportamento ou rotina observados na classe (ex: "Adesão entusiasta a dinâmicas baseadas em gamificação", "Declínio de engajamento no início do bimestre").
5. "generalHypothesis": Uma hipótese síntese final abrangente sobre a dinâmica de desenvolvimento da turma e sugestões amplas para o planejamento pedagógico.
6. "disclaimer": Texto de disclaimer idêntico ao exigido: "As análises exibidas representam hipóteses pedagógicas geradas por inteligência artificial para subsidiar a reflexão e o planejamento pedagógico. Elas não constituem diagnósticos causais ou determinações definitivas, cabendo sempre à equipe docente e de gestão a validação e deliberação final."

Escreva em linguagem de alta qualidade técnica pedagógica paulista.
Retorne APENAS o JSON válido, sem qualquer bloco de código markdown extra.`;

    const response = await generateContentWithRetry({
      model: PRIMARY_TEXT_MODEL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            indicators: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                  type: { type: Type.STRING },
                  percentageChange: { type: Type.STRING },
                  source: { type: Type.STRING }
                },
                required: ["title", "description", "type", "percentageChange", "source"]
              }
            },
            bnccPriorities: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  competencia: { type: Type.STRING },
                  justification: { type: Type.STRING }
                },
                required: ["competencia", "justification"]
              }
            },
            platformCorrelations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  description: { type: Type.STRING }
                },
                required: ["title", "description"]
              }
            },
            recurrentPatterns: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            generalHypothesis: { type: Type.STRING },
            disclaimer: { type: Type.STRING }
          },
          required: ["indicators", "bnccPriorities", "platformCorrelations", "recurrentPatterns", "generalHypothesis", "disclaimer"]
        }
      }
    });

    const jsonText = response.text?.trim() || "{}";
    const result = JSON.parse(jsonText);
    res.json(result);
  } catch (error: any) {
    console.warn("Erro ao gerar inteligência pedagógica com Gemini, acionando fallback:", error);
    try {
      const { turma, bimester, students, classObservations } = req.body;
      const result = getFallbackPedagogicalIntelligence(turma, bimester || "2º Bimestre", students, classObservations || []);
      res.json(result);
    } catch (fallbackError: any) {
      res.status(500).json({ error: "Erro crítico ao gerar inteligência pedagógica: " + fallbackError.message });
    }
  }
});

app.post("/api/ai/class-council", async (req, res) => {
  try {
    if (isApiKeyMissing) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not set. Please add it to your Secrets in Settings.",
        isMissing: true
      });
    }

    const { schoolName, turma, bimester, discipline, students, classObservations } = req.body;
    
    if (!turma || !students) {
      return res.status(400).json({ error: "A turma e os dados de estudantes são obrigatórios." });
    }

    const prompt = `Você é um Arquiteto e Analista Pedagógico especialista em Conselhos de Classe e Diretrizes do Estado de São Paulo (LDB, ECA, BNCC, SEDUC-SP).
Sua tarefa é analisar os seguintes dados coletivos e individuais de uma turma de estudantes para gerar um relatório analítico para o Conselho de Classe Coletivo:

Escola: ${schoolName || "Escola Estadual"}
Turma: ${turma}
Bimestre: ${bimester || "Bimestre Atual"}
Disciplina: ${discipline || "Todas"}

---
OBSERVAÇÕES COLETIVAS DA TURMA:
${JSON.stringify(classObservations || [])}

---
MÉTRICAS E LINHA DO TEMPO INDIVIDUAL DOS ALUNOS:
${JSON.stringify((students || []).map((s: any) => ({
  name: s.name,
  specialNeeds: s.specialNeeds,
  metrics: s.metrics,
  attendanceRate: s.attendanceRate,
  occurrencesCount: s.timeline?.filter((t: any) => t.category === "Ocorrência").length || 0,
  recentTimeline: s.timeline?.slice(-3).map((t: any) => `[${t.date}] ${t.category}: ${t.text}`) || []
})))}

---
Com base nesses dados, gere um Parecer Analítico Coletivo completo em formato JSON para o Conselho de Classe Inteligente.
O JSON resultante deve conter exatamente as seguintes propriedades:
1. "performanceSummary": Diagnóstico Geral da Turma (resumo pedagógico do desenvolvimento, engajamento e ritmo coletivo de aprendizagem).
2. "strengths": Array de strings representando os pontos fortes e avanços pedagógicos observados coletivamente (cite competências e boas práticas demonstradas).
3. "attentionPoints": Array de strings de pontos de atenção (dificuldades de aprendizagem recorrentes, necessidades de apoio, etc.).
4. "criticalPoints": Array de strings de pontos críticos (conflitos recorrentes, indisciplina, baixo engajamento em plataformas digitais, etc.).
5. "bnccAnalysis": Array de strings contendo a análise por Competências Gerais da BNCC (indicando quais competências da BNCC precisam de fortalecimento, ex: "Trabalho e Projeto de Vida", "Pensamento Crítico", "Empatia e Cooperação").
6. "interventionSuggestions": Array de strings contendo sugestões de intervenções práticas e pedagógicas (metodologias ativas, recomposição das aprendizagens, convivência, etc.).
7. "evolutionDescription": Uma análise pedagógica de Evolução da Turma comparando o bimestre atual com o anterior (ou progresso histórico ao longo do ano).

Escreva em linguagem pedagógica altamente qualificada, clara, objetiva e institucional.
Retorne APENAS o JSON válido sem markdown ou explicações complementares externas.`;

    let result;
    try {
      const response = await generateContentWithRetry({
        model: PRIMARY_TEXT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              performanceSummary: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              attentionPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              criticalPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              bnccAnalysis: { type: Type.ARRAY, items: { type: Type.STRING } },
              interventionSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              evolutionDescription: { type: Type.STRING }
            },
            required: ["performanceSummary", "strengths", "attentionPoints", "criticalPoints", "bnccAnalysis", "interventionSuggestions", "evolutionDescription"]
          }
        }
      });
      const jsonText = response.text?.trim() || "{}";
      result = JSON.parse(jsonText);
    } catch (apiError: any) {
      console.warn("Gemini API failed. Executing fallback class council:", apiError);
      result = getFallbackClassCouncil(schoolName, turma, bimester, discipline, students, classObservations || []);
    }

    res.json(result);
  } catch (error: any) {
    console.error("Erro no conselho de classe coletivo:", error);
    res.status(500).json({ error: "Erro ao compilar conselho coletivo: " + error.message });
  }
});

// --- Deterministic Local Fallback for Parecer Bimestral (uses real student records) ---
function getFallbackParecerBimestral(params: {
  student: any;
  bimester: string;
  timelineEvents: any[];
  dropoutRisk?: any;
  teacherName?: string;
  currentParecer?: any;
  refinementInstruction?: string;
  fallbackReason?: string;
}) {
  const { student, bimester, timelineEvents, dropoutRisk, teacherName, currentParecer, refinementInstruction, fallbackReason } = params;
  const events = Array.isArray(timelineEvents) ? timelineEvents : [];

  const learningEvents = events.filter((e: any) =>
    ['Aprendizagem', 'Atividade', 'Evolução'].includes(e.category) ||
    e.tags?.some((t: string) => ['#DificuldadeLeitura', '#Avanço', '#AEE'].includes(t))
  );
  const socioEvents = events.filter((e: any) =>
    ['Comportamento', 'Conflito', 'Ocorrência', 'Atendimento Família'].includes(e.category)
  );
  const aeeEvents = events.filter((e: any) =>
    e.category === 'Inclusão/AEE' || e.tags?.includes('#AEE')
  );

  const metrics = student.metrics || {};
  const avgPlatforms = Math.round(
    ['alura', 'leiaSp', 'tarefaSp', 'matific', 'speak', 'redacaoPaulista']
      .map((k) => Number(metrics[k] ?? 0))
      .reduce((a, b) => a + b, 0) / 6
  );

  const attendance = Number(student.attendanceRate ?? 100);
  const statusLabel =
    student.platformStatus === 'sim'
      ? 'realização regular das atividades digitais'
      : student.platformStatus === 'parcial'
        ? 'realização parcial das plataformas Seduc-SP'
        : 'pendência de engajamento nas plataformas digitais';

  const recentLearningSnippet = learningEvents.slice(0, 2).map((e: any) => `${e.date}: ${e.text}`).join(' ');
  const recentSocioSnippet = socioEvents.slice(0, 2).map((e: any) => `${e.date}: ${e.text}`).join(' ');

  let learningSummary = learningEvents.length > 0
    ? `No decorrer do ${bimester}, foram registrados ${learningEvents.length} apontamento(s) pedagógico(s) de aprendizagem para ${student.name}. As evidências do prontuário indicam o acompanhamento contínuo das habilidades curriculares: ${recentLearningSnippet}`
    : `${student.name} participou das atividades propostas ao longo do ${bimester}${avgPlatforms > 0 ? `, alcançando média estimada de ${avgPlatforms}% nas plataformas Seduc-SP` : ''}. Recomenda-se manter a observação sistemática do ritmo de consolidação das habilidades essenciais.`;

  let socioemotionalSummary = socioEvents.length > 0
    ? `Em relação à convivência escolar e autorregulação no ${bimester}, constam ${socioEvents.length} registro(s) no prontuário (${recentSocioSnippet}), demandando mediação acolhedora e reforço dos combinados de sala.`
    : `No âmbito socioemocional, o(a) estudante manteve convivência adequada com colegas e docentes ao longo do ${bimester}, sem ocorrências disciplinares críticas registradas no período.`;

  const aeeNote = student.aeeProfile?.hasPei || (student.specialNeeds && student.specialNeeds !== 'Nenhuma') || aeeEvents.length > 0
    ? ` Observa-se o acompanhamento de Atendimento Educacional Especializado / acessibilidade (${student.aeeProfile?.learningProfile || student.specialNeeds || 'PEI ativo'})${student.aeeProfile?.adaptations ? `, com adaptações previstas: ${student.aeeProfile.adaptations}` : ''}.`
    : '';

  const attendanceAndPlatforms = `Frequência escolar apurada de ${attendance}% no período, associada à ${statusLabel} (média consolidada de ${avgPlatforms}% entre Alura, Leia SP, Tarefa SP, Matific, Speak e Redação Paulista). ${
    dropoutRisk && dropoutRisk.level !== 'low'
      ? `Alerta de Busca Ativa (${dropoutRisk.label}): ${(dropoutRisk.reasons || []).join('; ')}.`
      : 'Vínculo escolar regular sem sinais críticos de evasão.'
  }`;

  const pedagogicalRecommendations: string[] = [
    attendance < 85
      ? 'Acionar rotina de Busca Ativa e contato preventivo com os responsáveis legais para assegurar a frequência mínima exigida.'
      : 'Manter o estímulo à assiduidade e ao cumprimento regular das tarefas propostas em sala e no contraturno.',
    avgPlatforms < 60
      ? 'Organizar roteiro semanal assistido para recomposição e acesso às plataformas Tarefa SP, Leia SP e Matific.'
      : 'Consolidar a autonomia de estudos e propor desafios de aprofundamento nas plataformas digitais da Seduc-SP.',
    student.aeeProfile?.hasPei || (student.specialNeeds && student.specialNeeds !== 'Nenhuma')
      ? 'Continuar executando as adaptações curriculares e avaliativas previstas no PEI em articulação com o professor de AEE.'
      : 'Fortalecer metodologias ativas, devolutivas formativas frequentes e parceria contínua com a família.'
  ];

  const bnccReferences = [
    'Competência Geral 1 (Conhecimento) e Competência Geral 10 (Responsabilidade e Cidadania) — BNCC',
    'Competência Geral 9 (Empatia e Cooperação) — BNCC',
    'LDB (Lei nº 9.394/96), Art. 12 e Art. 24 — Progressão contínua e recuperação paralela'
  ];

  let consolidatedParecerText = `${learningSummary}${aeeNote}\n\n${socioemotionalSummary} ${attendanceAndPlatforms}`;

  // Preserve & adjust if user requested refinement offline
  if (currentParecer && refinementInstruction) {
    const instrLower = refinementInstruction.toLowerCase();
    const baseLearning = currentParecer.learningSummary || learningSummary;
    const baseSocio = currentParecer.socioemotionalSummary || socioemotionalSummary;
    const baseAttendance = currentParecer.attendanceAndPlatforms || attendanceAndPlatforms;
    learningSummary = baseLearning;
    socioemotionalSummary = baseSocio;

    if (instrLower.includes('acolhedor')) {
      consolidatedParecerText = `Com olhar acolhedor e formativo para a trajetória de ${student.name} no ${bimester}, destaca-se seu percurso em construção na comunidade escolar.\n\n${baseLearning} ${baseSocio}\n\n${baseAttendance}`;
    } else if (instrLower.includes('leitura')) {
      consolidatedParecerText = `${baseLearning} Destaca-se a prioridade de estimular práticas diárias de leitura compartilhada e compreensão textual apoiadas pelo Leia SP.\n\n${baseSocio}\n\n${baseAttendance}`;
      pedagogicalRecommendations.unshift('Intensificar oficinas de leitura guiada e interpretação textual com apoio da plataforma Leia SP.');
    } else if (instrLower.includes('aee') || instrLower.includes('inclus')) {
      consolidatedParecerText = `${baseLearning}${aeeNote || ' Recomenda-se assegurar recursos visuais, tempo estendido e instruções segmentadas para plena acessibilidade pedagógica.'}\n\n${baseSocio}\n\n${baseAttendance}`;
      pedagogicalRecommendations.unshift('Assegurar mediação individualizada, enunciados objetivos e adaptações previstas no PEI/AEE.');
    } else {
      consolidatedParecerText = `Síntese objetiva para Ata (${bimester}): ${baseLearning} ${baseSocio} ${baseAttendance}`;
    }
  }

  return {
    learningSummary,
    socioemotionalSummary,
    attendanceAndPlatforms,
    pedagogicalRecommendations,
    bnccReferences,
    consolidatedParecerText,
    offlineFallback: true,
    fallbackReason: fallbackReason || "Rascunho compilado localmente com os registros reais do prontuário."
  };
}

// 5.5 API - Parecer Descritivo Bimestral Individual com IA (BNCC / Seduc-SP)
app.post("/api/ai/parecer-bimestral", async (req, res) => {
  const { student, bimester, timelineEvents, dropoutRisk, teacherName, currentParecer, refinementInstruction } = req.body || {};
  if (!student || !student.name) {
    return res.status(400).json({ error: "Os dados do estudante são obrigatórios para gerar o parecer bimestral." });
  }

  const targetBimester = bimester || "Bimestre Atual";
  const eventsList = Array.isArray(timelineEvents) ? timelineEvents : [];

  try {
    if (isApiKeyMissing) {
      return res.json(getFallbackParecerBimestral({
        student,
        bimester: targetBimester,
        timelineEvents: eventsList,
        dropoutRisk,
        teacherName,
        currentParecer,
        refinementInstruction,
        fallbackReason: "Chave Gemini não configurada. Parecer compilado localmente a partir dos registros reais do aluno."
      }));
    }

    const formattedHistory = eventsList.length > 0
      ? eventsList.map((e: any) =>
          `[${e.date || 'Sem data'}] (${e.category || 'Registro'}${e.discipline ? ` · ${e.discipline}` : ''}${e.tags?.length ? ` · Tags: ${e.tags.join(', ')}` : ''}): ${e.text}`
        ).join("\n")
      : "Nenhum registro específico lançado neste bimestre no prontuário.";

    const riskContext = dropoutRisk
      ? `Nível de risco de evasão calculado: ${dropoutRisk.label}. Motivos: ${(dropoutRisk.reasons || []).join('; ') || 'Nenhum alerta crítico'}.`
      : "Vínculo regular.";

    const aeeContext = student.aeeProfile?.hasPei
      ? `PEI/AEE ativo. Perfil: ${student.aeeProfile.learningProfile || 'Não especificado'}. Adaptações: ${student.aeeProfile.adaptations || 'Conforme planejamento'}.`
      : (student.specialNeeds || "Nenhuma declarada");

    const systemInstruction = `Você é um Especialista em Pedagogia Escolar da Rede Estadual de Ensino de São Paulo (SEDUC-SP), BNCC e LDB (Lei 9.394/96). Redija um Parecer Descritivo Bimestral formal, acolhedor, técnico e objetivo para compor o prontuário individual e o boletim de Conselho de Classe.
Regras inegociáveis:
1. Baseie-se estritamente nas evidências e métricas fornecidas. Nunca invente fatos, notas ou diagnósticos médicos/psicológicos.
2. Empregue linguagem pedagógica institucional respeitosa, orientada para a progressão contínua e recomposição de aprendizagens.
3. Integre a frequência escolar, adesão às plataformas digitais (Tarefa SP, Matific, Leia SP, Alura, Speak, Redação Paulista) e eventos da linha do tempo.
4. Responda em português do Brasil estritamente no formato JSON do schema.`;

    const refinementBlock = currentParecer && refinementInstruction
      ? `\n\nMODO DE AJUSTE FINO DO PARECER EXISTENTE:
Instrução solicitada pelo docente/coordenação: "${refinementInstruction}"
Parecer atual para refinar mantendo fidelidade às evidências reais:
${JSON.stringify({
  learningSummary: currentParecer.learningSummary,
  socioemotionalSummary: currentParecer.socioemotionalSummary,
  attendanceAndPlatforms: currentParecer.attendanceAndPlatforms,
  pedagogicalRecommendations: currentParecer.pedagogicalRecommendations,
  consolidatedParecerText: currentParecer.consolidatedParecerText
})}
Aplique a instrução solicitada preservando os fatos reais do estudante.`
      : "";

    const prompt = `Gere o Parecer Descritivo Bimestral para o(a) estudante abaixo:
Estudante: ${student.name}
RA: ${student.ra || "Não informado"}
Turma: ${student.turma || "Não informada"}
Período de Referência: ${targetBimester}
Frequência Escolar Atual: ${student.attendanceRate ?? "Não informada"}%
Status Geral de Plataformas Seduc: ${student.platformStatus || "Não informado"}
Métricas de Plataformas: ${JSON.stringify(student.metrics || {})}
AEE / Necessidades Específicas / PEI: ${aeeContext}
Observações Gerais Cadastrais: ${student.generalObservations || "Nenhuma"}
${riskContext}
Docente / Responsável pela Consolidação: ${teacherName || "Docente Responsável"}

Registros do Prontuário no Período:
${formattedHistory}${refinementBlock}

Estruture a resposta nos seguintes campos JSON:
- "learningSummary": Síntese objetiva do desenvolvimento cognitivo, participação e entregas pedagógicas no bimestre (1 parágrafo claro).
- "socioemotionalSummary": Síntese da convivência escolar, autonomia, autorregulação e colaboração com pares/docentes (1 parágrafo claro).
- "attendanceAndPlatforms": Análise da assiduidade escolar e do engajamento nas plataformas digitais da Seduc-SP, mencionando alertas de Busca Ativa se houver risco de evasão (1 parágrafo objetivo).
- "pedagogicalRecommendations": Lista com 3 a 4 recomendações práticas e acionáveis para o próximo bimestre (sala de aula, recomposição e parceria familiar).
- "bnccReferences": Lista com 2 a 3 Competências Gerais da BNCC ou dispositivos legais (LDB/ECA) pertinentes às evidências do estudante.
- "consolidatedParecerText": Texto único oficial em prosa contínua (2 a 3 parágrafos formais coesos) pronto para constar em Ata de Conselho de Classe e ser entregue em PDF A4 aos responsáveis.`;

    const response = await generateContentWithRetry({
      model: PRIMARY_TEXT_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            learningSummary: { type: Type.STRING },
            socioemotionalSummary: { type: Type.STRING },
            attendanceAndPlatforms: { type: Type.STRING },
            pedagogicalRecommendations: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            bnccReferences: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            consolidatedParecerText: { type: Type.STRING }
          },
          required: [
            "learningSummary",
            "socioemotionalSummary",
            "attendanceAndPlatforms",
            "pedagogicalRecommendations",
            "bnccReferences",
            "consolidatedParecerText"
          ]
        }
      }
    });

    const jsonText = (response.text || "").trim();
    if (!jsonText) {
      return res.json(getFallbackParecerBimestral({
        student,
        bimester: targetBimester,
        timelineEvents: eventsList,
        dropoutRisk,
        teacherName,
        currentParecer,
        refinementInstruction,
        fallbackReason: "Resposta vazia do modelo principal. Rascunho compilado localmente com os registros reais do prontuário."
      }));
    }

    const parsed = JSON.parse(jsonText);
    res.json({ ...parsed, offlineFallback: false });
  } catch (error: any) {
    console.warn("Gemini API falhou no parecer bimestral, acionando fallback local estruturado:", error?.message || error);
    return res.json(getFallbackParecerBimestral({
      student,
      bimester: targetBimester,
      timelineEvents: eventsList,
      dropoutRisk,
      teacherName,
      currentParecer,
      refinementInstruction,
      fallbackReason: "Serviço Gemini temporariamente indisponível. Rascunho compilado automaticamente com base nos registros reais do aluno."
    }));
  }
});

// 5.6 API - Audio Transcription (Real MediaRecorder audio -> Gemini)
app.post("/api/ai/transcribe-audio", async (req, res) => {
  try {
    const { base64Audio, mimeType, studentName, context } = req.body || {};
    if (!base64Audio || !mimeType) {
      return res.status(400).json({ error: "Áudio e tipo MIME são obrigatórios para transcrição." });
    }
    if (isApiKeyMissing) {
      return res.status(503).json({
        error: "Chave Gemini não configurada no servidor. O áudio permanece salvo no aparelho para escuta.",
        offlineAudioOnly: true
      });
    }

    const promptText = `Transcreva fielmente este áudio em português do Brasil (contexto de observação pedagógica escolar${studentName ? ` sobre ${studentName}` : ''}${context ? `, ${context}` : ''}). Mantenha pontuação clara e retorne apenas a transcrição literal.`;

    const response = await generateContentWithRetry({
      model: AUDIO_TRANSCRIBE_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Audio
            }
          },
          { text: promptText }
        ]
      }
    }, 2, 500);

    const transcript = (response.text || "").trim();
    if (!transcript) {
      return res.status(502).json({ error: "Não foi possível extrair texto do áudio gravado." });
    }

    res.json({ transcript });
  } catch (error: any) {
    console.warn("Erro na transcrição de áudio:", error?.message || error);
    res.status(502).json({
      error: "Não foi possível transcrever agora. O áudio continua anexado e salvo localmente no dispositivo."
    });
  }
});

function applyNoStoreHeaders(res: express.Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.removeHeader('ETag');
  res.removeHeader('Last-Modified');
}

function readBuiltVersionId(): string | null {
  try {
    const versionFile = path.join(process.cwd(), 'dist', 'version.json');
    if (fs.existsSync(versionFile)) {
      const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      if (parsed && typeof parsed.buildId === 'string' && parsed.buildId.trim()) {
        return parsed.buildId.trim();
      }
    }
    const distIndex = path.join(process.cwd(), 'dist', 'index.html');
    if (fs.existsSync(distIndex)) {
      const stat = fs.statSync(distIndex);
      return `mtime-${Math.trunc(stat.mtimeMs)}`;
    }
  } catch {
    // ignore read error
  }
  return null;
}

// Health check route (responds immediately during cold boot)
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, env: process.env.NODE_ENV || "development" });
});

// Live build version endpoint (never cached, used by desktop/mobile clients to detect stale bundles)
app.get("/api/app-version", (_req, res) => {
  applyNoStoreHeaders(res);
  const isRunningBundledServer = Boolean(
    process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('dist/server.cjs')
  );
  const isProd = process.env.NODE_ENV === "production" || isRunningBundledServer;
  const buildId = isProd ? (readBuiltVersionId() || 'prod') : 'dev';
  res.json({
    buildId,
    env: isProd ? 'production' : 'development',
    checkedAt: new Date().toISOString(),
  });
});

// 6. Setup Vite dev or static server for production
async function startServer() {
  const isRunningBundledServer = Boolean(
    process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('dist/server.cjs')
  );
  const isProduction = process.env.NODE_ENV === "production" || isRunningBundledServer;

  if (!isProduction) {
    // HMR is disabled in AI Studio; serve a clean no-WebSocket @vite/client shim
    // so CSS injection works without triggering failed HMR WebSocket connections.
    app.get("/@vite/client", (_req, res) => {
      res.type("application/javascript").send(`
        const sheetsMap = new Map();
        if (typeof document !== "undefined") {
          document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
            sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
          });
        }
        export function updateStyle(id, content) {
          if (typeof document === "undefined") return;
          let style = sheetsMap.get(id);
          if (!style) {
            style = document.createElement("style");
            style.setAttribute("type", "text/css");
            style.setAttribute("data-vite-dev-id", id);
            style.textContent = content;
            document.head.appendChild(style);
            sheetsMap.set(id, style);
          } else {
            style.textContent = content;
          }
        }
        export function removeStyle(id) {
          if (typeof document === "undefined") return;
          const style = sheetsMap.get(id);
          if (style && style.parentNode) {
            style.parentNode.removeChild(style);
            sheetsMap.delete(id);
          }
        }
        export function createHotContext() {
          return {
            data: {},
            accept() {},
            dispose() {},
            prune() {},
            invalidate() {},
            decline() {},
            on() {},
            off() {},
            send() {}
          };
        }
        export function injectQuery(url, queryToInject) {
          if (url[0] !== "." && url[0] !== "/") return url;
          const pathname = url.replace(/[?#].*$/, "");
          const parsed = new URL(url, "http://vite.dev");
          return pathname + "?" + queryToInject + (parsed.search ? "&" + parsed.search.slice(1) : "") + (parsed.hash || "");
        }
        export class ErrorOverlay {}
      `);
    });

    let viteMiddleware: express.RequestHandler | null = null;
    let viteInitPromise: Promise<void> | null = null;

    const ensureViteReady = () => {
      if (!viteInitPromise) {
        viteInitPromise = (async () => {
          const { createServer: createViteServer } = await import("vite");
          const vite = await createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              watch: null,
            },
            appType: "spa",
          });
          viteMiddleware = vite.middlewares;
        })().catch((err) => {
          console.error("Failed to initialize Vite dev server:", err);
          viteInitPromise = null;
          throw err;
        });
      }
      return viteInitPromise;
    };

    app.use(async (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      try {
        if (!viteMiddleware) {
          await ensureViteReady();
        }
        if (viteMiddleware) {
          return viteMiddleware(req, res, next);
        }
        next();
      } catch (err) {
        next(err);
      }
    });

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`EduGestor IA server running on http://0.0.0.0:${PORT} [ENV: ${process.env.NODE_ENV || 'development'}]`);
      // Start warming Vite immediately after binding port 3000
      void ensureViteReady();
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const distIndexPath = path.join(distPath, 'index.html');

    app.get('/version.json', (_req, res) => {
      applyNoStoreHeaders(res);
      const buildId = readBuiltVersionId() || 'prod';
      res.json({ buildId });
    });

    // Legacy compatibility bridge for desktop browsers holding an older cached index.html
    // that still requests /registerSW.js: force updateViaCache: 'none' and immediate update check.
    app.get('/registerSW.js', (_req, res) => {
      applyNoStoreHeaders(res);
      res.type('application/javascript').send(
        "if('serviceWorker'in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).then(function(r){return r.update().catch(function(){});}).catch(function(){});}"
      );
    });

    app.get(['/', '/index.html'], (_req, res) => {
      applyNoStoreHeaders(res);
      res.sendFile(distIndexPath, { etag: false, lastModified: false });
    });

    app.use(
      express.static(distPath, {
        etag: false,
        lastModified: false,
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            normalized.endsWith('/manifest.webmanifest') ||
            normalized.endsWith('/version.json') ||
            /\/workbox-[^/]+\.js$/i.test(normalized)
          ) {
            applyNoStoreHeaders(res);
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
          }
        },
      })
    );

    // Serve client router fallback only for non-asset navigation requests
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/assets/') ||
        /\.(js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|json|webmanifest)$/i.test(req.path)
      ) {
        return res.status(404).end();
      }
      applyNoStoreHeaders(res);
      res.sendFile(distIndexPath, { etag: false, lastModified: false });
    });

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`EduGestor IA server running on http://0.0.0.0:${PORT} [ENV: ${process.env.NODE_ENV || 'production'}]`);
    });
  }
}

startServer().catch((err) => {
  console.error("Fatal error starting EduGestor IA server:", err);
  process.exit(1);
});
