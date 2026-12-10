import React, { useState, useEffect, useMemo } from 'react';
import { Student, Teacher, TimelineEvent } from '../types';
import {
  Sparkles,
  RefreshCw,
  Printer,
  Download,
  Save,
  CheckCircle2,
  AlertTriangle,
  FileText,
  ShieldAlert,
  Plus,
  Trash2,
  Wand2,
  FileDown
} from 'lucide-react';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  AlignmentType
} from 'docx';
import {
  BIMESTERS,
  BimesterParecerData,
  calculateStudentDropoutRisk,
  getCurrentBimester,
  getParecerDraftKey,
  inferBimesterFromDate,
  loadParecerDrafts,
  saveParecerDraft
} from '../utils/pedagogicalIntelligence';
import { postAiWithTimeout } from '../utils/aiClient';
import { triggerInDomA4Print } from './PrintReportButton';

interface ParecerBimestralPanelProps {
  student: Student;
  teacher: Teacher;
  onRegisterInTimeline: (event: TimelineEvent) => void;
}

const REFINEMENT_CHIPS = [
  'Tornar mais acolhedor',
  'Enfatizar evolução na leitura',
  'Incluir orientações de AEE',
  'Mais objetivo para ata'
];

function buildEmptyParecer(student: Student, bimester: string, teacherName: string): BimesterParecerData {
  return {
    studentId: student.id,
    studentName: student.name,
    studentRa: student.ra,
    studentTurma: student.turma,
    bimester,
    schoolYear: String(new Date().getFullYear()),
    learningSummary: '',
    socioemotionalSummary: '',
    attendanceAndPlatforms: `Frequência registrada: ${student.attendanceRate}%. Status geral nas plataformas digitais Seduc-SP: ${
      student.platformStatus === 'sim'
        ? 'Realizando regularmente'
        : student.platformStatus === 'parcial'
          ? 'Realização parcial'
          : 'Pendência de acesso/entrega'
    }.`,
    pedagogicalRecommendations: [
      'Manter acompanhamento contínuo das entregas em sala e plataformas digitais.',
      'Fortalecer o diálogo com os responsáveis para consolidação da rotina de estudos.'
    ],
    bnccReferences: [
      'Competência Geral 1 (Conhecimento) e Competência Geral 10 (Responsabilidade e Cidadania) — BNCC',
      'LDB Art. 12 e Art. 24 — Acompanhamento da progressão contínua'
    ],
    consolidatedParecerText: '',
    authorName: teacherName,
    updatedAt: new Date().toISOString(),
    generatedWithAI: false
  };
}

export default function ParecerBimestralPanel({
  student,
  teacher,
  onRegisterInTimeline
}: ParecerBimestralPanelProps) {
  const [bimester, setBimester] = useState<string>(() => getCurrentBimester());
  const [parecer, setParecer] = useState<BimesterParecerData>(() => {
    const drafts = loadParecerDrafts();
    const key = getParecerDraftKey(student.id, getCurrentBimester());
    return drafts[key] || buildEmptyParecer(student, getCurrentBimester(), teacher.name);
  });
  const [loadingAI, setLoadingAI] = useState(false);
  const [refiningAI, setRefiningAI] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [newRecText, setNewRecText] = useState('');
  const [refinementInstruction, setRefinementInstruction] = useState('');

  const dropoutRisk = useMemo(() => calculateStudentDropoutRisk(student), [student]);

  const bimesterEvents = useMemo(() => {
    const active = (student.timeline || []).filter((e) => !e.deleted);
    const matching = active.filter((e) => {
      const evBim = e.bimester || inferBimesterFromDate(e.date);
      return evBim === bimester;
    });
    return matching.length > 0 ? matching : active;
  }, [student.timeline, bimester]);

  // Reload draft whenever student or bimester changes
  useEffect(() => {
    const drafts = loadParecerDrafts();
    const key = getParecerDraftKey(student.id, bimester);
    setParecer(drafts[key] || buildEmptyParecer(student, bimester, teacher.name));
    setAiError(null);
    setFallbackNotice(null);
    setFeedback(null);
  }, [student.id, bimester, teacher.name]);

  const updateField = <K extends keyof BimesterParecerData>(field: K, value: BimesterParecerData[K]) => {
    setParecer((prev) => {
      const next = {
        ...prev,
        [field]: value,
        authorName: teacher.name,
        updatedAt: new Date().toISOString()
      };
      saveParecerDraft(next);
      return next;
    });
  };

  const applyParecerApiResponse = (data: any, successMessage: string) => {
    const isFallback = Boolean(data?.offlineFallback);
    const next: BimesterParecerData = {
      studentId: student.id,
      studentName: student.name,
      studentRa: student.ra,
      studentTurma: student.turma,
      bimester,
      schoolYear: String(new Date().getFullYear()),
      learningSummary: data?.learningSummary || '',
      socioemotionalSummary: data?.socioemotionalSummary || '',
      attendanceAndPlatforms: data?.attendanceAndPlatforms || '',
      pedagogicalRecommendations: Array.isArray(data?.pedagogicalRecommendations)
        ? data.pedagogicalRecommendations
        : [],
      bnccReferences: Array.isArray(data?.bnccReferences) ? data.bnccReferences : [],
      consolidatedParecerText: data?.consolidatedParecerText || '',
      authorName: teacher.name,
      updatedAt: new Date().toISOString(),
      generatedWithAI: !isFallback
    };

    setParecer(next);
    saveParecerDraft(next);
    if (isFallback) {
      setFallbackNotice(
        data?.fallbackReason ||
          'Rascunho compilado automaticamente com os registros reais do prontuário.'
      );
      setFeedback('Rascunho estruturado preenchido. Revise e personalize como desejar.');
    } else {
      setFallbackNotice(null);
      setFeedback(successMessage);
    }
  };

  const buildStudentPayloadForAi = () => ({
    id: student.id,
    name: student.name,
    ra: student.ra,
    turma: student.turma,
    attendanceRate: student.attendanceRate,
    platformStatus: student.platformStatus,
    metrics: student.metrics,
    specialNeeds: student.specialNeeds,
    aeeProfile: student.aeeProfile,
    generalObservations: student.generalObservations
  });

  const buildLocalStructuredParecer = (
    reason: string,
    instruction?: string
  ) => {
    const occurrences = bimesterEvents.filter(
      (ev) => ev.category === 'Ocorrência' || ev.eventType === 'ocorrencia'
    );
    const learningEvents = bimesterEvents.filter(
      (ev) => ev.category === 'Aprendizagem' || ev.eventType === 'registro_diario'
    );
    const avgPlat = Math.round(
      ((student.metrics?.alura || 0) +
        (student.metrics?.tarefaSp || 0) +
        (student.metrics?.matific || 0)) /
        3
    );

    const aeeNotes = [
      student.specialNeeds,
      student.aeeProfile?.learningProfile,
      student.aeeProfile?.adaptations,
    ]
      .filter(Boolean)
      .join(' · ');

    const learningSummary =
      parecer.learningSummary.trim() ||
      (learningEvents.length > 0
        ? `Durante o ${bimester}, ${student.name} acumulou ${learningEvents.length} registro(s) pedagógico(s) de acompanhamento, com destaque para: ${learningEvents[0].text.slice(0, 180)}.`
        : `No ${bimester}, o(a) estudante ${student.name} acompanha as propostas curriculares da turma ${student.turma}, mantendo engajamento médio de ${avgPlat}% nas plataformas digitais da Seduc-SP.`);

    const socioemotionalSummary =
      parecer.socioemotionalSummary.trim() ||
      (occurrences.length > 0
        ? `Foram formalizados ${occurrences.length} registro(s) de mediação comportamental ou atenção socioemocional neste período (${occurrences[0].text.slice(0, 140)}), recomendando acompanhamento contínuo de autorregulação e diálogo restaurativo.`
        : `Apresenta postura respeitosa, integração cordial com colegas e docentes e adesão às combinadas de convivência escolar no ${bimester}.`);

    const attendanceAndPlatforms =
      parecer.attendanceAndPlatforms.trim() ||
      `Frequência escolar acumulada de ${student.attendanceRate}% (${dropoutRisk.label}). Plataformas Seduc-SP: Alura ${student.metrics?.alura || 0}%, Tarefa SP ${student.metrics?.tarefaSp || 0}% e Matific ${student.metrics?.matific || 0}%.`;

    const recs =
      parecer.pedagogicalRecommendations.length > 0
        ? [...parecer.pedagogicalRecommendations]
        : [
            student.attendanceRate < 85
              ? 'Priorizar contato de Busca Ativa Escolar com os responsáveis (LDB Art. 12).'
              : 'Manter incentivo à assiduidade e rotina regular de entregas.',
            avgPlat < 60
              ? 'Organizar trilha assistida para recomposição nas plataformas Tarefa SP, Alura e Matific.'
              : 'Consolidar autonomia nos estudos digitais e tutoria entre pares.',
            ...(aeeNotes
              ? [`Assegurar adaptações previstas em AEE/PEI (${aeeNotes.slice(0, 120)}).`]
              : []),
          ];

    const bnccRefs =
      parecer.bnccReferences.length > 0
        ? parecer.bnccReferences
        : [
            'BNCC Competência 1 (Conhecimento)',
            'BNCC Competência 5 (Cultura Digital)',
            'BNCC Competência 9 (Empatia e Cooperação)',
          ];

    const baseConsolidated =
      parecer.consolidatedParecerText.trim() ||
      `No ${bimester}, o(a) estudante ${student.name} (${student.turma}) apresentou frequência de ${student.attendanceRate}% e média de ${avgPlat}% nas plataformas digitais. ${learningSummary} ${socioemotionalSummary}${aeeNotes ? ` Observações de inclusão/AEE: ${aeeNotes}.` : ''}`;

    const adjustedConsolidated = instruction
      ? `${baseConsolidated}\n\n[Diretriz docente aplicada: ${instruction}]`
      : baseConsolidated;

    return {
      learningSummary,
      socioemotionalSummary,
      attendanceAndPlatforms,
      pedagogicalRecommendations: recs,
      bnccReferences: bnccRefs,
      consolidatedParecerText: adjustedConsolidated,
      offlineFallback: true,
      fallbackReason: reason,
    };
  };

  const handleGenerateWithAI = async () => {
    setLoadingAI(true);
    setAiError(null);
    setFallbackNotice(null);
    setFeedback(null);

    try {
      const res = await postAiWithTimeout<any>(
        '/api/ai/parecer-bimestral',
        {
          student: buildStudentPayloadForAi(),
          bimester,
          timelineEvents: bimesterEvents.slice(0, 30),
          dropoutRisk,
          teacherName: teacher.name
        },
        12000
      );

      if (!res.ok || !res.data) {
        const localParecer = buildLocalStructuredParecer(
          res.error ||
            'Servidor de IA indisponível; parecer pré-preenchido com os registros reais do prontuário.'
        );
        applyParecerApiResponse(
          localParecer,
          'Parecer estruturado localmente com os registros reais do prontuário.'
        );
        return;
      }

      applyParecerApiResponse(
        res.data,
        'Parecer bimestral compilado com IA. Revise e edite livremente antes de registrar ou exportar.'
      );
    } catch (err: any) {
      const localParecer = buildLocalStructuredParecer(
        err?.message ||
          'Conexão indisponível; parecer compilado localmente com os dados do estudante.'
      );
      applyParecerApiResponse(
        localParecer,
        'Parecer estruturado localmente com os dados do estudante.'
      );
    } finally {
      setLoadingAI(false);
    }
  };

  const handleRefineWithAI = async (overrideInstruction?: string) => {
    const instruction = (overrideInstruction ?? refinementInstruction).trim();
    if (!instruction) {
      setAiError('Digite ou escolha uma instrução rápida para ajustar o parecer.');
      return;
    }

    setRefiningAI(true);
    setAiError(null);
    setFallbackNotice(null);
    setFeedback(null);

    try {
      const res = await postAiWithTimeout<any>(
        '/api/ai/parecer-bimestral',
        {
          student: buildStudentPayloadForAi(),
          bimester,
          timelineEvents: bimesterEvents.slice(0, 30),
          dropoutRisk,
          teacherName: teacher.name,
          currentParecer: parecer,
          refinementInstruction: instruction
        },
        12000
      );

      if (!res.ok || !res.data) {
        const localAdjusted = buildLocalStructuredParecer(
          res.error ||
            'Servidor de IA indisponível; diretriz registrada localmente para edição manual.',
          instruction
        );
        applyParecerApiResponse(
          localAdjusted,
          `Diretriz ("${instruction}") adicionada localmente ao rascunho.`
        );
        if (!overrideInstruction) {
          setRefinementInstruction('');
        }
        return;
      }

      applyParecerApiResponse(
        res.data,
        `Parecer ajustado conforme orientação ("${instruction}").`
      );
      if (!overrideInstruction) {
        setRefinementInstruction('');
      }
    } catch (err: any) {
      setAiError(
        err?.message ||
          'Não foi possível aplicar o ajuste automático agora. Edite os campos diretamente abaixo.'
      );
    } finally {
      setRefiningAI(false);
    }
  };

  const handleSaveToProntuario = () => {
    const textToSave =
      parecer.consolidatedParecerText.trim() ||
      [parecer.learningSummary, parecer.socioemotionalSummary, parecer.attendanceAndPlatforms]
        .filter(Boolean)
        .join(' ');

    if (!textToSave.trim()) {
      setAiError('Preencha o texto do parecer ou gere com IA antes de registrar no prontuário.');
      return;
    }

    const now = new Date();
    const newEvent: TimelineEvent = {
      id: `ev_parecer_${Date.now()}`,
      date: now.toISOString().split('T')[0],
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      eventType: 'registro_diario',
      category: 'Conselho de Classe',
      bimester,
      tags: [
        '#ParecerBimestral',
        ...(dropoutRisk.level !== 'low' ? ['#BuscaAtiva'] : ['#Avanço'])
      ],
      text: `[Parecer Descritivo · ${bimester}] ${textToSave}`,
      pedagogicalJustification: parecer.bnccReferences.join(' | ') || undefined,
      suggestedInterventions: parecer.pedagogicalRecommendations,
      createdBy: teacher.name,
      createdById: teacher.id,
      discipline: 'Conselho de Classe',
      createdAt: now.toISOString()
    };

    saveParecerDraft(parecer);
    onRegisterInTimeline(newEvent);
    setFeedback(`Parecer do ${bimester} registrado permanentemente no prontuário de ${student.name}!`);
  };

  const handlePrintA4 = () => {
    triggerInDomA4Print(
      'a4-parecer-print-sheet',
      `Parecer_${bimester.replace(/\s+/g, '_')}_${student.name.replace(/\s+/g, '_')}`
    );
  };

  const handleDownloadHtmlDoc = () => {
    const sheet = document.getElementById('a4-parecer-print-sheet');
    if (!sheet) return;
    const htmlContent = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>Parecer Descritivo - ${student.name} (${bimester})</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 24px; line-height: 1.5; font-size: 12px; }
  h1, h2, h3, h4 { margin: 0 0 6px 0; }
  .box { border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; margin-bottom: 12px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @page { size: A4; margin: 1.5cm; }
</style>
</head>
<body>
${sheet.innerHTML}
</body>
</html>`;
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Parecer_${bimester.replace(/\s+/g, '_')}_${student.ra || student.id}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadDocx = async () => {
    setExportingDocx(true);
    setAiError(null);
    try {
      const aeeLabel = student.aeeProfile?.hasPei
        ? `PEI Ativo (${student.aeeProfile.learningProfile || student.specialNeeds || 'AEE'})`
        : student.specialNeeds || 'Não declaradas';

      const tableBorders = {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
      };

      const makeHeading = (text: string) =>
        new Paragraph({
          spacing: { before: 240, after: 100 },
          children: [
            new TextRun({
              text: text.toUpperCase(),
              bold: true,
              size: 22,
              color: '1E293B'
            })
          ]
        });

      const makeBodyParagraphs = (text: string, fallbackText = 'Não preenchido.') => {
        const blocks = (text || fallbackText)
          .split(/\n+/)
          .map((t) => t.trim())
          .filter(Boolean);
        return blocks.map(
          (line) =>
            new Paragraph({
              spacing: { after: 120 },
              alignment: AlignmentType.JUSTIFIED,
              children: [new TextRun({ text: line, size: 22, color: '334155' })]
            })
        );
      };

      const children: (Paragraph | Table)[] = [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 40 },
          children: [
            new TextRun({
              text: 'SECRETARIA DA EDUCAÇÃO DO ESTADO DE SÃO PAULO · SEDUC-SP',
              bold: true,
              size: 18,
              color: '475569'
            })
          ]
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: teacher.school.name.toUpperCase(),
              bold: true,
              size: 26,
              color: '0F172A'
            })
          ]
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 240 },
          children: [
            new TextRun({
              text: `Parecer Descritivo Bimestral Individual · ${bimester} (${parecer.schoolYear})`,
              bold: true,
              size: 22,
              color: '1E293B'
            })
          ]
        }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  borders: tableBorders,
                  width: { size: 50, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      spacing: { after: 60 },
                      children: [
                        new TextRun({ text: 'Estudante: ', bold: true, size: 20 }),
                        new TextRun({ text: student.name, size: 20 })
                      ]
                    }),
                    new Paragraph({
                      spacing: { after: 60 },
                      children: [
                        new TextRun({ text: 'RA Escolar: ', bold: true, size: 20 }),
                        new TextRun({ text: student.ra, size: 20 })
                      ]
                    }),
                    new Paragraph({
                      children: [
                        new TextRun({ text: 'Turma: ', bold: true, size: 20 }),
                        new TextRun({ text: student.turma, size: 20 })
                      ]
                    })
                  ]
                }),
                new TableCell({
                  borders: tableBorders,
                  width: { size: 50, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      spacing: { after: 60 },
                      children: [
                        new TextRun({ text: 'Frequência Acumulada: ', bold: true, size: 20 }),
                        new TextRun({ text: `${student.attendanceRate}%`, size: 20 })
                      ]
                    }),
                    new Paragraph({
                      spacing: { after: 60 },
                      children: [
                        new TextRun({ text: 'AEE / Necessidades: ', bold: true, size: 20 }),
                        new TextRun({ text: aeeLabel, size: 20 })
                      ]
                    }),
                    new Paragraph({
                      children: [
                        new TextRun({ text: 'Responsável Emitente: ', bold: true, size: 20 }),
                        new TextRun({ text: parecer.authorName || teacher.name, size: 20 })
                      ]
                    })
                  ]
                })
              ]
            })
          ]
        }),
        makeHeading('Síntese Pedagógica Consolidada'),
        ...makeBodyParagraphs(
          parecer.consolidatedParecerText,
          'Parecer em elaboração. Preencha o texto consolidado no sistema antes de emitir.'
        )
      ];

      if (parecer.learningSummary.trim()) {
        children.push(
          makeHeading('1. Desenvolvimento Cognitivo & Aprendizagem'),
          ...makeBodyParagraphs(parecer.learningSummary)
        );
      }

      if (parecer.socioemotionalSummary.trim()) {
        children.push(
          makeHeading('2. Convivência & Aspectos Socioemocionais'),
          ...makeBodyParagraphs(parecer.socioemotionalSummary)
        );
      }

      if (parecer.attendanceAndPlatforms.trim()) {
        children.push(
          makeHeading('3. Frequência Escolar & Plataformas Seduc-SP'),
          ...makeBodyParagraphs(parecer.attendanceAndPlatforms)
        );
      }

      if (parecer.pedagogicalRecommendations.length > 0) {
        children.push(makeHeading('4. Encaminhamentos e Recomendações'));
        parecer.pedagogicalRecommendations.forEach((rec) => {
          children.push(
            new Paragraph({
              spacing: { after: 80 },
              children: [new TextRun({ text: `• ${rec}`, size: 22, color: '334155' })]
            })
          );
        });
      }

      if (parecer.bnccReferences.length > 0) {
        children.push(
          makeHeading('5. Fundamentação BNCC / LDB'),
          new Paragraph({
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: parecer.bnccReferences.join(' · '),
                size: 20,
                italics: true,
                color: '475569'
              })
            ]
          })
        );
      }

      const noBorders = {
        top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
      };

      children.push(
        new Paragraph({ spacing: { before: 420 }, children: [] }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  borders: noBorders,
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: '______________________________', size: 20 })]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [
                        new TextRun({ text: parecer.authorName || teacher.name, bold: true, size: 18 })
                      ]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: 'Docente / Responsável', size: 16, color: '64748B' })]
                    })
                  ]
                }),
                new TableCell({
                  borders: noBorders,
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: '______________________________', size: 20 })]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: 'Coordenação Pedagógica', bold: true, size: 18 })]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: 'Visto Institucional', size: 16, color: '64748B' })]
                    })
                  ]
                }),
                new TableCell({
                  borders: noBorders,
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: '______________________________', size: 20 })]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [
                        new TextRun({
                          text: student.responsibles[0]?.name || 'Responsável Legal',
                          bold: true,
                          size: 18
                        })
                      ]
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: 'Ciente da Família', size: 16, color: '64748B' })]
                    })
                  ]
                })
              ]
            })
          ]
        })
      );

      const doc = new Document({
        sections: [{ properties: {}, children }]
      });

      const blob = await Packer.toBlob(doc);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeRa = (student.ra || student.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      a.download = `Parecer_${bimester.replace(/\s+/g, '_')}_${safeRa}.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback('Documento Word (.docx) editável exportado com sucesso!');
    } catch (err: any) {
      setAiError(err?.message || 'Não foi possível gerar o arquivo Word (.docx). Tente novamente.');
    } finally {
      setExportingDocx(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in" id="parecer-bimestral-panel">
      {/* Control Header */}
      <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Parecer Descritivo Bimestral & Boletim A4</span>
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Consolida os registros do prontuário, frequência e plataformas Seduc em um relatório individual oficial.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bimester}
              onChange={(e) => setBimester(e.target.value)}
              className="min-h-[40px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {BIMESTERS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleGenerateWithAI}
              disabled={loadingAI || refiningAI}
              className="min-h-[40px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              {loadingAI ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{loadingAI ? 'Gerando Parecer...' : 'Gerar Parecer com IA'}</span>
            </button>
          </div>
        </div>

        {/* Context strip */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200/70 dark:border-slate-800">
          <span className="font-mono tabular-nums">
            Base analisada: <strong>{bimesterEvents.length}</strong> registro(s)
          </span>
          <span>·</span>
          <span className="font-mono tabular-nums">
            Frequência: <strong>{student.attendanceRate}%</strong>
          </span>
          <span>·</span>
          <span
            className={`inline-flex items-center gap-1 font-bold ${
              dropoutRisk.level === 'high'
                ? 'text-rose-600 dark:text-rose-400'
                : dropoutRisk.level === 'medium'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{dropoutRisk.label}</span>
          </span>
        </div>
      </div>

      {/* Honest Error / Fallback Banners */}
      {aiError && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Aviso da Geração Automática</p>
            <p className="mt-0.5 leading-relaxed">{aiError}</p>
          </div>
        </div>
      )}

      {fallbackNotice && (
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl p-3.5 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Modo Estruturado Local Ativado</p>
            <p className="mt-0.5 leading-relaxed">{fallbackNotice}</p>
          </div>
        </div>
      )}

      {feedback && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">{feedback}</span>
        </div>
      )}

      {/* Ajuste Fino com IA */}
      <div className="bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/50 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h5 className="text-xs font-extrabold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
            <Wand2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Ajustar parecer com IA</span>
          </h5>
          {refiningAI && (
            <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>Aplicando ajuste...</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {REFINEMENT_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={loadingAI || refiningAI}
              onClick={() => handleRefineWithAI(chip)}
              className="min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {chip}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={refinementInstruction}
            onChange={(e) => setRefinementInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleRefineWithAI();
              }
            }}
            placeholder="Ex: destacar participação nas aulas práticas, sugerir reforço em leitura..."
            className="flex-1 min-h-[40px] bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            disabled={loadingAI || refiningAI || !refinementInstruction.trim()}
            onClick={() => void handleRefineWithAI()}
            className="min-h-[40px] bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Aplicar Ajuste</span>
          </button>
        </div>
      </div>

      {/* Editable Form Fields */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              1. Desenvolvimento Cognitivo & Aprendizagem
            </label>
            <textarea
              rows={4}
              value={parecer.learningSummary}
              onChange={(e) => updateField('learningSummary', e.target.value)}
              placeholder="Descreva os avanços acadêmicos, apropriação de conteúdos e participação..."
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              2. Convivência & Aspectos Socioemocionais
            </label>
            <textarea
              rows={4}
              value={parecer.socioemotionalSummary}
              onChange={(e) => updateField('socioemotionalSummary', e.target.value)}
              placeholder="Descreva a autorregulação, colaboração com colegas e postura em sala..."
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            3. Assiduidade & Engajamento em Plataformas Seduc-SP
          </label>
          <textarea
            rows={2}
            value={parecer.attendanceAndPlatforms}
            onChange={(e) => updateField('attendanceAndPlatforms', e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            4. Texto Oficial Consolidado (Ata de Conselho & Boletim A4)
          </label>
          <textarea
            rows={5}
            value={parecer.consolidatedParecerText}
            onChange={(e) => updateField('consolidatedParecerText', e.target.value)}
            placeholder="Clique em 'Gerar Parecer com IA' ou redija aqui o texto final consolidado para impressão em A4..."
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-xs leading-relaxed text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
          />
        </div>

        {/* Recommendations editor */}
        <div className="space-y-2 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
            5. Encaminhamentos & Recomendações para o Próximo Bimestre
          </label>
          <div className="space-y-1.5">
            {parecer.pedagogicalRecommendations.map((rec, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 bg-white dark:bg-slate-800 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                <span className="text-slate-700 dark:text-slate-200">• {rec}</span>
                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'pedagogicalRecommendations',
                      parecer.pedagogicalRecommendations.filter((_, i) => i !== idx)
                    )
                  }
                  className="text-slate-400 hover:text-rose-500 p-1 cursor-pointer shrink-0"
                  title="Remover recomendação"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-1">
            <input
              type="text"
              value={newRecText}
              onChange={(e) => setNewRecText(e.target.value)}
              placeholder="Adicionar encaminhamento pedagógico..."
              className="flex-1 min-h-[38px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 text-xs text-slate-800 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                if (!newRecText.trim()) return;
                updateField('pedagogicalRecommendations', [
                  ...parecer.pedagogicalRecommendations,
                  newRecText.trim()
                ]);
                setNewRecText('');
              }}
              className="min-h-[38px] px-3 bg-slate-800 dark:bg-slate-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Incluir</span>
            </button>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={handleSaveToProntuario}
          className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>Registrar Parecer no Prontuário</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadDocx}
            disabled={exportingDocx}
            className="min-h-[44px] flex-1 sm:flex-none bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200 text-xs font-bold px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <FileDown className="w-4 h-4" />
            <span>{exportingDocx ? 'Gerando .docx...' : 'Exportar Word (.docx)'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadHtmlDoc}
            className="min-h-[44px] flex-1 sm:flex-none bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Baixar Ficha (.html)</span>
          </button>

          <button
            type="button"
            onClick={handlePrintA4}
            className="min-h-[44px] flex-1 sm:flex-none bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir / PDF A4</span>
          </button>
        </div>
      </div>

      {/* Formatted A4 Print Sheet (Clean preview + isolated portal source) */}
      <div className="pt-4 border-t border-dashed border-slate-200 dark:border-slate-800">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
          Pré-visualização do Documento A4 Oficial
        </p>
        <div
          id="a4-parecer-print-sheet"
          className="bg-white text-slate-900 border border-slate-300 rounded-xl p-6 sm:p-8 space-y-5 text-xs leading-relaxed"
        >
          {/* Institutional Header */}
          <div className="text-center border-b-2 border-slate-800 pb-3 space-y-0.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-600">
              Secretaria da Educação do Estado de São Paulo · SEDUC-SP
            </p>
            <h2 className="text-sm font-extrabold uppercase text-slate-900">
              {teacher.school.name}
            </h2>
            <p className="text-[11px] font-semibold text-slate-700">
              Parecer Descritivo Bimestral Individual · {bimester} ({parecer.schoolYear})
            </p>
          </div>

          {/* Student Identification Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border border-slate-300 bg-slate-50 p-3 rounded">
            <div className="space-y-1">
              <p>
                <strong>Estudante:</strong> {student.name}
              </p>
              <p>
                <strong>RA Escolar:</strong> {student.ra}
              </p>
              <p>
                <strong>Turma:</strong> {student.turma}
              </p>
            </div>
            <div className="space-y-1">
              <p>
                <strong>Frequência Acumulada:</strong> {student.attendanceRate}%
              </p>
              <p>
                <strong>AEE / Necessidades Específicas:</strong>{' '}
                {student.aeeProfile?.hasPei
                  ? `PEI Ativo (${student.aeeProfile.learningProfile || student.specialNeeds || 'AEE'})`
                  : student.specialNeeds || 'Não declaradas'}
              </p>
              <p>
                <strong>Responsável Emitente:</strong> {parecer.authorName || teacher.name}
              </p>
            </div>
          </div>

          {/* Consolidated Text */}
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 border-b border-slate-200 pb-1">
              Síntese Pedagógica Consolidada
            </h3>
            <p className="whitespace-pre-wrap text-slate-800 text-justify">
              {parecer.consolidatedParecerText ||
                'Parecer em elaboração. Utilize a geração com IA ou preencha o texto consolidado acima.'}
            </p>
          </div>

          {/* Analytical Breakdown */}
          {(parecer.learningSummary || parecer.socioemotionalSummary) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {parecer.learningSummary && (
                <div className="border border-slate-200 p-3 rounded">
                  <h4 className="text-[10px] font-extrabold uppercase text-slate-700 mb-1">
                    Aprendizagem & Cognitivo
                  </h4>
                  <p className="text-slate-700">{parecer.learningSummary}</p>
                </div>
              )}
              {parecer.socioemotionalSummary && (
                <div className="border border-slate-200 p-3 rounded">
                  <h4 className="text-[10px] font-extrabold uppercase text-slate-700 mb-1">
                    Socioemocional & Convivência
                  </h4>
                  <p className="text-slate-700">{parecer.socioemotionalSummary}</p>
                </div>
              )}
            </div>
          )}

          {parecer.attendanceAndPlatforms && (
            <div className="border border-slate-200 p-3 rounded">
              <h4 className="text-[10px] font-extrabold uppercase text-slate-700 mb-1">
                Frequência & Plataformas Digitais
              </h4>
              <p className="text-slate-700">{parecer.attendanceAndPlatforms}</p>
            </div>
          )}

          {parecer.pedagogicalRecommendations.length > 0 && (
            <div className="border border-slate-200 p-3 rounded">
              <h4 className="text-[10px] font-extrabold uppercase text-slate-700 mb-1">
                Encaminhamentos e Plano de Apoio
              </h4>
              <ul className="list-disc list-inside space-y-1 text-slate-700">
                {parecer.pedagogicalRecommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {parecer.bnccReferences.length > 0 && (
            <p className="text-[10px] text-slate-500">
              <strong>Fundamentação BNCC / LDB:</strong> {parecer.bnccReferences.join(' · ')}
            </p>
          )}

          {/* Signatures */}
          <div className="pt-8 grid grid-cols-3 gap-4 text-center text-[10px] text-slate-800">
            <div className="border-t border-slate-700 pt-1.5">
              <p className="font-bold">{parecer.authorName || teacher.name}</p>
              <p className="text-slate-500">Docente / Responsável</p>
            </div>
            <div className="border-t border-slate-700 pt-1.5">
              <p className="font-bold">Coordenação Pedagógica</p>
              <p className="text-slate-500">Visto Institucional</p>
            </div>
            <div className="border-t border-slate-700 pt-1.5">
              <p className="font-bold">{student.responsibles[0]?.name || 'Responsável Legal'}</p>
              <p className="text-slate-500">Ciente da Família</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
