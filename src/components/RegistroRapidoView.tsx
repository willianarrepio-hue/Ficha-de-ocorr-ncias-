import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Student, TimelineEvent, Teacher, MediaAttachmentRef } from '../types';
import { recordAuditLog } from '../firebase';
import {
  Sparkles,
  Save,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  Check,
  History,
  Clock,
  Tag,
  ShieldAlert,
  Search,
  Mic,
  MicOff,
  Users,
  User,
  Square,
  X
} from 'lucide-react';
import {
  PEDAGOGICAL_TAGS,
  QUICK_TEXT_GROUPS,
  calculateStudentDropoutRisk,
  inferBimesterFromDate,
  getTagToneClasses
} from '../utils/pedagogicalIntelligence';
import { postAiWithTimeout } from '../utils/aiClient';
import { blobToBase64, saveMediaBlob } from '../utils/offlineMediaVault';
import { MediaCaptureToolbar } from './OfflineMediaGallery';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import StudentAvatar from './StudentAvatar';
import {
  areSameTurma,
  dedupeTurmaNames,
  getArchivedOnlyTurmaKeys,
  normalizeTurmaText,
} from '../utils/schoolDirectory';

interface RegistroRapidoViewProps {
  students: Student[];
  setStudents: (updatedListOrFn: Student[] | ((prev: Student[]) => Student[])) => void;
  preSelectedStudent: Student | null;
  setView: (view: string) => void;
  teacher: Teacher;
}

export default function RegistroRapidoView({
  students,
  setStudents,
  preSelectedStudent,
  setView,
  teacher
}: RegistroRapidoViewProps) {
  const activeStudents = useMemo(
    () => students.filter(isStudentActiveInTurma),
    [students]
  );

  const isSuperAdmin =
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com';

  const [turmasSyncTick, setTurmasSyncTick] = useState(0);

  useEffect(() => {
    const handleTurmasUpdated = () => setTurmasSyncTick((v) => v + 1);
    window.addEventListener('edugestor_turmas_updated', handleTurmasUpdated);
    window.addEventListener('edugestor_active_users_updated', handleTurmasUpdated);
    return () => {
      window.removeEventListener('edugestor_turmas_updated', handleTurmasUpdated);
      window.removeEventListener('edugestor_active_users_updated', handleTurmasUpdated);
    };
  }, []);

  const allTurmas = useMemo(() => {
    const archivedKeys = getArchivedOnlyTurmaKeys(teacher.school?.name, isSuperAdmin);
    const assignedTurmaNames = (teacher.turmas || []).filter(
      (t) => Boolean(t) && !archivedKeys.has(normalizeTurmaText(t))
    );
    const activeTurmaNames = activeStudents
      .map((s) => s.turma)
      .filter((t) => Boolean(t) && !archivedKeys.has(normalizeTurmaText(t)));
    return dedupeTurmaNames([...assignedTurmaNames, ...activeTurmaNames]);
  }, [activeStudents, teacher.school?.name, JSON.stringify(teacher.turmas || []), isSuperAdmin, turmasSyncTick]);

  const [selectedTurma, setSelectedTurma] = useState<string>(() => {
    if (preSelectedStudent && isStudentActiveInTurma(preSelectedStudent)) {
      return preSelectedStudent.turma;
    }
    return allTurmas[0] || activeStudents[0]?.turma || teacher.turmas?.[0] || '6ºA';
  });

  useEffect(() => {
    if (allTurmas.length > 0 && !allTurmas.some((t) => areSameTurma(t, selectedTurma))) {
      setSelectedTurma(allTurmas[0]);
    }
  }, [allTurmas, selectedTurma]);

  const [studentFilterText, setStudentFilterText] = useState<string>('');
  const [batchMode, setBatchMode] = useState<boolean>(false);
  const [batchStudentIds, setBatchStudentIds] = useState<string[]>([]);

  const turmaCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    allTurmas.forEach((t) => {
      counts[t] = activeStudents.filter((s) => areSameTurma(s.turma, t)).length;
    });
    return counts;
  }, [activeStudents, allTurmas]);

  const filteredStudents = useMemo(() => {
    const q = studentFilterText.trim().toLowerCase();
    const qDigits = q.replace(/^[#ºn°.\s]+/i, '');
    return activeStudents
      .filter((s) => {
        const matchesTurma = !selectedTurma || areSameTurma(s.turma, selectedTurma);
        if (!matchesTurma) return false;
        if (!q) return true;
        const matchesName = s.name.toLowerCase().includes(q);
        const matchesRa = (s.ra || '').toLowerCase().includes(q);
        const callStr = s.callNumber != null ? String(s.callNumber) : '';
        const paddedCall = s.callNumber != null ? String(s.callNumber).padStart(2, '0') : '';
        const matchesCall =
          qDigits.length > 0 &&
          (callStr === qDigits || paddedCall === qDigits || callStr.startsWith(qDigits));
        return matchesName || matchesRa || matchesCall;
      })
      .sort((a, b) => {
        const ca = a.callNumber ?? 9999;
        const cb = b.callNumber ?? 9999;
        if (ca !== cb) return ca - cb;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [activeStudents, selectedTurma, studentFilterText]);

  const [selectedStudentId, setSelectedStudentId] = useState<string>(() => {
    if (preSelectedStudent && isStudentActiveInTurma(preSelectedStudent)) {
      return preSelectedStudent.id;
    }
    return filteredStudents[0]?.id || activeStudents[0]?.id || '';
  });

  const selectedStudent = activeStudents.find((s) => s.id === selectedStudentId);
  const selectedDropoutRisk = useMemo(
    () => (selectedStudent ? calculateStudentDropoutRisk(selectedStudent) : null),
    [selectedStudent]
  );

  const [entryType, setEntryType] = useState<'registro_diario' | 'ocorrencia'>('registro_diario');
  const [platformStatus, setPlatformStatus] = useState<'sim' | 'nao' | 'parcial'>('sim');
  const [entryDate, setEntryDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [entryTime, setEntryTime] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [discipline, setDiscipline] = useState<string>(() => teacher.disciplines[0] || 'Língua Portuguesa');
  const [entryText, setEntryText] = useState<string>('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['#Avanço']);
  const [activePhraseGroupId, setActivePhraseGroupId] = useState<string>('participacao_avanco');
  const [showMoreDetails, setShowMoreDetails] = useState<boolean>(false);
  const [mediaRefs, setMediaRefs] = useState<MediaAttachmentRef[]>([]);

  // Voice Dictation (Web Speech API + MediaRecorder fallback)
  const [isDictating, setIsDictating] = useState<boolean>(false);
  const [dictationMode, setDictationMode] = useState<'speech' | 'recorder' | null>(null);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [isTranscribingDictation, setIsTranscribingDictation] = useState<boolean>(false);

  const speechRecognitionRef = useRef<any>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceDurationRef = useRef<number>(0);
  const voiceTimerRef = useRef<number | null>(null);

  const [isRefining, setIsRefining] = useState<boolean>(false);
  const [inlineNotice, setInlineNotice] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const [savedSuccessMessage, setSavedSuccessMessage] = useState<string | null>(null);

  const [learnedOccurrences, setLearnedOccurrences] = useState<string[]>(() => {
    const saved = localStorage.getItem('edugestor_custom_occurrences');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error(e);
      }
    }
    return [
      'Conversas paralelas excessivas prejudicando a explicação.',
      'Uso indevido de celular/fone durante a aula sem autorização.',
      'Conflito interpessoal com colega, necessária mediação do professor.',
      'Atraso recorrente para entrada em sala após o sinal.',
      'Recusa a realizar a atividade pedagógica proposta.'
    ];
  });

  useEffect(() => {
    if ((!preSelectedStudent || !isStudentActiveInTurma(preSelectedStudent)) && allTurmas.length > 0 && !allTurmas.some((t) => areSameTurma(t, selectedTurma))) {
      setSelectedTurma(allTurmas[0]);
    }
  }, [allTurmas, selectedTurma, preSelectedStudent]);

  useEffect(() => {
    if (preSelectedStudent && isStudentActiveInTurma(preSelectedStudent)) {
      setBatchMode(false);
      const canonicalTurma = allTurmas.find((t) => areSameTurma(t, preSelectedStudent.turma)) || preSelectedStudent.turma;
      setSelectedTurma(canonicalTurma);
      setSelectedStudentId(preSelectedStudent.id);
      if (preSelectedStudent.platformStatus) {
        setPlatformStatus(preSelectedStudent.platformStatus);
      }
    }
  }, [preSelectedStudent]);

  useEffect(() => {
    if (!batchMode && selectedStudent?.platformStatus) {
      setPlatformStatus(selectedStudent.platformStatus);
    }
  }, [selectedStudentId, batchMode]);

  useEffect(() => {
    if (entryType === 'registro_diario') {
      setActivePhraseGroupId('participacao_avanco');
    } else {
      setActivePhraseGroupId('faltas_busca_ativa');
    }
  }, [entryType]);

  // Cleanup dictation resources on unmount
  useEffect(() => {
    return () => {
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        // ignore
      }
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (voiceStreamRef.current) {
        voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleTurmaChange = (turma: string) => {
    setSelectedTurma(turma);
    const inTurma = activeStudents.filter((s) => areSameTurma(s.turma, turma));
    if (inTurma.length > 0) {
      setSelectedStudentId(inTurma[0].id);
    }
    setBatchStudentIds([]);
  };

  const toggleBatchStudent = (studentId: string) => {
    setBatchStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const handleSelectAllTurma = () => {
    setBatchStudentIds(filteredStudents.map((s) => s.id));
  };

  const handleClearBatchSelection = () => {
    setBatchStudentIds([]);
  };

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((t) => t !== tagId) : [...prev, tagId]
    );
  };

  const availablePhraseGroups = useMemo(
    () => QUICK_TEXT_GROUPS.filter((g) => g.entryType === entryType),
    [entryType]
  );

  const activeGroup =
    availablePhraseGroups.find((g) => g.id === activePhraseGroupId) || availablePhraseGroups[0];

  const handleAddQuickPhrase = (phrase: string, suggestedTag?: string) => {
    setInlineNotice(null);
    setEntryText((prev) => {
      const current = prev.trim();
      if (!current) return phrase;
      if (current.includes(phrase)) return current; // Evita duplicar se ja foi clicado
      return `${current} ${phrase}`;
    });
    if (suggestedTag && !selectedTags.includes(suggestedTag)) {
      setSelectedTags((prev) => [...prev, suggestedTag]);
    }
  };

  const handleRemoveLearnedOccurrence = (phrase: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = learnedOccurrences.filter((p) => p !== phrase);
    setLearnedOccurrences(updated);
    localStorage.setItem('edugestor_custom_occurrences', JSON.stringify(updated));
  };

  const appendSpokenText = (spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) return;
    setEntryText((prev) => (!prev.trim() ? cleaned : `${prev.trim()} ${cleaned}`));
  };

  const startRecorderDictationFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setInlineNotice({
        type: 'error',
        message: 'Ditado por voz não está disponível neste navegador/aparelho.'
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];
      voiceDurationRef.current = 0;

      const recorder = new MediaRecorder(stream);
      voiceRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (voiceTimerRef.current) {
          window.clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;

        const mimeType = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];

        if (audioBlob.size > 0) {
          const secs = Math.max(1, voiceDurationRef.current);
          const id = `med_dict_${Date.now()}`;
          const ref = await saveMediaBlob(id, audioBlob, `Ditado_de_voz_${secs}s`, 'audio', secs);
          setMediaRefs((prev) => [...prev, ref]);

          if (navigator.onLine) {
            setIsTranscribingDictation(true);
            try {
              const audioBase64 = await blobToBase64(audioBlob);
              const res = await postAiWithTimeout<{ text?: string }>(
                '/api/ai/transcribe-audio',
                { audioBase64, mimeType },
                12000
              );
              if (res.ok && res.data?.text) {
                appendSpokenText(res.data.text);
                setInlineNotice({
                  type: 'info',
                  message: 'Áudio gravado offline e transcrito para o campo de texto.'
                });
              } else if (res.staticHost) {
                setInlineNotice({
                  type: 'info',
                  message: 'Áudio salvo offline no registro. Nesta versão estática (GitHub Pages), a reprodução local funciona normalmente e o ditado por voz ao vivo está disponível no microfone.'
                });
              } else {
                setInlineNotice({
                  type: 'info',
                  message: 'Áudio salvo offline no aparelho. Você pode transcrevê-lo ou reproduzi-lo abaixo.'
                });
              }
            } catch {
              setInlineNotice({
                type: 'info',
                message: 'Áudio salvo offline no registro.'
              });
            } finally {
              setIsTranscribingDictation(false);
            }
          } else {
            setInlineNotice({
              type: 'info',
              message: 'Áudio de ditado salvo offline no registro. Transcreva quando estiver conectado.'
            });
          }
        }
      };

      recorder.start();
      setDictationMode('recorder');
      setIsDictating(true);
      voiceTimerRef.current = window.setInterval(() => {
        voiceDurationRef.current += 1;
      }, 1000);
    } catch {
      setInlineNotice({
        type: 'error',
        message: 'Permissão de microfone negada ou dispositivo de áudio indisponível.'
      });
    }
  };

  const handleToggleDictation = () => {
    setInlineNotice(null);

    if (isDictating) {
      if (dictationMode === 'speech') {
        try {
          speechRecognitionRef.current?.stop();
        } catch {
          // ignore
        }
      } else if (dictationMode === 'recorder') {
        if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
          voiceRecorderRef.current.stop();
        }
      }
      setIsDictating(false);
      setDictationMode(null);
      setInterimTranscript('');
      return;
    }

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const recognition = new SpeechRec();
        recognition.lang = 'pt-BR';
        recognition.continuous = true;
        recognition.interimResults = true;

        recognition.onresult = (event: any) => {
          let finalChunk = '';
          let interimChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalChunk += transcript + ' ';
            } else {
              interimChunk += transcript;
            }
          }
          if (finalChunk.trim()) {
            appendSpokenText(finalChunk);
          }
          setInterimTranscript(interimChunk);
        };

        recognition.onerror = () => {
          setIsDictating(false);
          setDictationMode(null);
          setInterimTranscript('');
          void startRecorderDictationFallback();
        };

        recognition.onend = () => {
          setIsDictating(false);
          setDictationMode(null);
          setInterimTranscript('');
        };

        speechRecognitionRef.current = recognition;
        recognition.start();
        setDictationMode('speech');
        setIsDictating(true);
        return;
      } catch {
        // Fall back to MediaRecorder below
      }
    }

    void startRecorderDictationFallback();
  };

  const handleRefineWithAI = async () => {
    if (!entryText.trim()) {
      setInlineNotice({
        type: 'info',
        message: 'Fale no microfone, selecione uma frase rápida ou escreva algumas palavras antes de refinar com IA.'
      });
      return;
    }
    setInlineNotice(null);
    setIsRefining(true);
    try {
      const res = await postAiWithTimeout<{ pedagogicalText?: string; rewrittenText?: string }>(
        '/api/ai/transform',
        {
          informalText: entryText,
          text: entryText,
          category: entryType === 'registro_diario' ? 'Aprendizagem' : 'Ocorrência',
          discipline
        },
        12000
      );

      if (res.ok && res.data) {
        const refined = res.data.pedagogicalText || res.data.rewrittenText;
        if (refined && refined.trim()) {
          setEntryText(refined.trim());
          return;
        }
      }

      const cleaned = entryText.trim().replace(/^["']|["']$/g, '');
      const prefix =
        entryType === 'registro_diario'
          ? `No componente curricular de ${discipline}, observou-se que o estudante: `
          : `Constatou-se apontamento pedagógico em ${discipline}: `;
      const suffix =
        entryType === 'registro_diario'
          ? ' Registrado para acompanhamento da progressão contínua alinhada à BNCC.'
          : ' Mediação orientadora realizada em conformidade com o regimento escolar e a LDB.';
      setEntryText(`${prefix}${cleaned}.${suffix}`);
    } catch {
      const cleaned = entryText.trim().replace(/^["']|["']$/g, '');
      setEntryText(
        `No componente de ${discipline}, verificou-se: ${cleaned}. Registrado no prontuário para acompanhamento pedagógico.`
      );
    } finally {
      setIsRefining(false);
    }
  };

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineNotice(null);

    const targetStudents = batchMode
      ? activeStudents.filter((s) => batchStudentIds.includes(s.id))
      : selectedStudent
        ? [selectedStudent]
        : [];

    if (targetStudents.length === 0) {
      setInlineNotice({
        type: 'error',
        message: batchMode
          ? 'Selecione ao menos 1 estudante da turma para aplicar o registro em lote.'
          : 'Selecione um estudante antes de salvar.'
      });
      return;
    }

    if (!entryText.trim()) {
      setInlineNotice({
        type: 'error',
        message: 'Fale no microfone, toque em uma frase rápida ou descreva o registro para salvar.'
      });
      return;
    }

    const inferredBimester = inferBimesterFromDate(entryDate);
    const cleanedTags = Array.from(
      new Set([
        ...selectedTags,
        ...(platformStatus !== 'sim' ? ['#Plataformas'] : []),
        ...(batchMode && targetStudents.length > 1 ? ['#RegistroEmLote'] : [])
      ])
    );

    const baseNow = Date.now();
    const targetMap = new Map<string, TimelineEvent>();

    targetStudents.forEach((st, idx) => {
      const newTimelineEvent: TimelineEvent = {
        id: `ev_${baseNow}_${idx}_${st.id}`,
        date: entryDate,
        time: entryTime,
        eventType: entryType,
        platformStatus,
        category: entryType === 'registro_diario' ? 'Aprendizagem' : 'Ocorrência',
        text: entryText.trim(),
        createdBy: teacher.name,
        createdById: teacher.id,
        discipline,
        bimester: inferredBimester,
        tags: cleanedTags,
        mediaRefs: mediaRefs.length > 0 ? [...mediaRefs] : undefined,
        createdAt: new Date().toISOString()
      };
      targetMap.set(st.id, newTimelineEvent);
    });

    setStudents((prevList) => {
      const updated = prevList.map((s) => {
        const ev = targetMap.get(s.id);
        if (!ev) return s;
        return {
          ...s,
          platformStatus,
          timeline: [ev, ...(s.timeline || [])]
        };
      });
      localStorage.setItem('edugestor_students', JSON.stringify(updated));

      try {
        const vaultRaw = localStorage.getItem('edugestor_prontuarios_vault');
        const vault: Record<string, TimelineEvent[]> = vaultRaw ? JSON.parse(vaultRaw) : {};
        targetMap.forEach((ev, stId) => {
          const existing = vault[stId] || [];
          vault[stId] = [ev, ...existing.filter((item) => item.id !== ev.id)];
        });
        localStorage.setItem('edugestor_prontuarios_vault', JSON.stringify(vault));
      } catch (err) {
        console.warn('Vault save warning:', err);
      }

      return updated;
    });

    recordAuditLog({
      action: batchMode && targetStudents.length > 1 ? 'create_record_batch' : 'create_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details:
        batchMode && targetStudents.length > 1
          ? `Lançado ${entryType === 'registro_diario' ? 'Registro Diário' : 'Ocorrência'} em lote para ${targetStudents.length} estudante(s) da turma ${selectedTurma} (${inferredBimester}).`
          : `Lançado ${entryType === 'registro_diario' ? 'Registro Diário' : 'Ocorrência'} para ${targetStudents[0].name} (${inferredBimester}). Tags: ${cleanedTags.join(', ')}.`,
      schoolName: teacher.school.name
    });

    if (entryType === 'ocorrencia') {
      const trimmedText = entryText.trim();
      if (trimmedText.length >= 10 && trimmedText.length <= 150) {
        setLearnedOccurrences((prev) => {
          if (!prev.includes(trimmedText)) {
            const updated = [trimmedText, ...prev.slice(0, 9)];
            localStorage.setItem('edugestor_custom_occurrences', JSON.stringify(updated));
            return updated;
          }
          return prev;
        });
      }
    }

    setSavedSuccessMessage(
      batchMode && targetStudents.length > 1
        ? `Registro aplicado em lote para ${targetStudents.length} estudante(s) da turma ${selectedTurma} (${inferredBimester})!`
        : `Registro salvo no prontuário de ${targetStudents[0].name} (${inferredBimester})!`
    );
    setEntryText('');
    setMediaRefs([]);
    if (batchMode) setBatchStudentIds([]);
  };

  return (
    <div className="space-y-4 sm:space-y-5 max-w-4xl mx-auto" id="registro-rapido-container">
      {/* Compact Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Lançamento Rápido em Sala
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Fale, fotografe ou toque em frases pedagógicas para registrar um aluno ou toda a turma — mesmo offline.
          </p>
        </div>

        {/* Mode Toggle: Individual vs Em Lote */}
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
          <button
            type="button"
            onClick={() => setBatchMode(false)}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              !batchMode
                ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Individual</span>
          </button>
          <button
            type="button"
            onClick={() => setBatchMode(true)}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              batchMode
                ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Em Lote (Turma)</span>
          </button>
        </div>
      </div>

      {/* Success Banner */}
      {savedSuccessMessage && (
        <div className="bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3.5 sm:p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                {savedSuccessMessage}
              </p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                Já integrado à linha do tempo dos estudantes e fila de sincronização.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSavedSuccessMessage(null);
                setView('alunos');
              }}
              className="min-h-[40px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              <span>Ver Prontuário</span>
            </button>
            <button
              type="button"
              onClick={() => setSavedSuccessMessage(null)}
              className="min-h-[40px] px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* Inline validation / info banner */}
      {inlineNotice && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            inlineNotice.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{inlineNotice.message}</span>
        </div>
      )}

      <form
        onSubmit={handleSaveEntry}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 shadow-sm space-y-5"
      >
        {/* TOQUE 1: Turma & Estudante(s) */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
              {batchMode ? '1º Toque · Turma e Alunos em Lote' : '1º Toque · Turma e Estudante'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {batchMode && (
                <>
                  <button
                    type="button"
                    onClick={handleSelectAllTurma}
                    className="min-h-[36px] px-2.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                  >
                    Selecionar todos ({filteredStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleClearBatchSelection}
                    className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold cursor-pointer"
                  >
                    Limpar
                  </button>
                </>
              )}
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={studentFilterText}
                  onChange={(e) => setStudentFilterText(e.target.value)}
                  placeholder="Nome, nº chamada ou RA..."
                  className="w-full min-h-[38px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-8 text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
                {studentFilterText.trim() && (
                  <button
                    type="button"
                    onClick={() => setStudentFilterText('')}
                    title="Limpar busca"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Ascending Clickable Turma Card Grid */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Selecione a Turma ({allTurmas.length})
              </span>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                Exibindo {filteredStudents.length} de {turmaCounts[selectedTurma] || 0} aluno(s)
              </span>
            </div>

            {allTurmas.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                Nenhuma turma ativa atribuída até o momento.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {allTurmas.map((turma) => {
                  const active = selectedTurma === turma || areSameTurma(selectedTurma, turma);
                  const count = turmaCounts[turma] || 0;
                  return (
                    <button
                      key={turma}
                      type="button"
                      onClick={() => handleTurmaChange(turma)}
                      aria-pressed={active}
                      className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-500/25 shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700/80 hover:border-blue-300 dark:hover:border-blue-700'
                      }`}
                    >
                      <span className="text-sm font-extrabold tracking-tight truncate">
                        {turma}
                      </span>
                      <span
                        className={`text-[11px] font-bold tabular-nums shrink-0 ${
                          active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {count} {count === 1 ? 'aluno' : 'alunos'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Scrollable Vertical Student Grid (Single or Multi-select in Batch Mode) */}
          {filteredStudents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-5 text-center space-y-2">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Nenhum estudante encontrado {studentFilterText.trim() ? `para "${studentFilterText}"` : `na turma ${selectedTurma}`}.
              </p>
              {studentFilterText.trim() && (
                <button
                  type="button"
                  onClick={() => setStudentFilterText('')}
                  className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-slate-50 cursor-pointer"
                >
                  Limpar filtro
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto pr-1">
              {filteredStudents.map((s) => {
                const isSelected = batchMode
                  ? batchStudentIds.includes(s.id)
                  : s.id === selectedStudentId;
                const risk = calculateStudentDropoutRisk(s);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => (batchMode ? toggleBatchStudent(s.id) : setSelectedStudentId(s.id))}
                    className={`min-h-[58px] w-full p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      isSelected
                        ? batchMode
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 ring-2 ring-indigo-500/20'
                          : 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 ring-2 ring-blue-500/20'
                        : 'bg-slate-50/80 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {batchMode && (
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    )}
                    <StudentAvatar student={s} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate leading-tight">
                        {s.callNumber ? `${s.callNumber}. ` : ''}
                        {s.name}
                      </p>
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 font-mono tabular-nums truncate">
                        <span>{s.attendanceRate}%</span>
                        {s.ra && <span>· RA {s.ra}</span>}
                        {risk.level !== 'low' && (
                          <span
                            className={`inline-flex items-center gap-0.5 font-sans font-bold ${
                              risk.level === 'high'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            · <ShieldAlert className="w-3 h-3" /> {risk.level === 'high' ? 'Risco' : 'Alerta'}
                          </span>
                        )}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Selected Context Bar */}
          {batchMode ? (
            <div className="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-bold text-indigo-900 dark:text-indigo-200">
                <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>
                  {batchStudentIds.length} estudante(s) selecionado(s) na turma {selectedTurma} para registro pedagógico em lote
                </span>
              </div>
              <span className="text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold">
                Preserva históricos individuais
              </span>
            </div>
          ) : (
            selectedStudent &&
            selectedDropoutRisk && (
              <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <StudentAvatar student={selectedStudent} size="md" />
                  <div className="min-w-0">
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {selectedStudent.name}
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Turma {selectedStudent.turma} · Freq. {selectedStudent.attendanceRate}% ·{' '}
                      {selectedStudent.timeline?.length || 0} registros
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedDropoutRisk.level !== 'low' && (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                        selectedDropoutRisk.level === 'high'
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>{selectedDropoutRisk.label}</span>
                    </span>
                  )}
                </div>
              </div>
            )
          )}
        </div>

        {/* TOQUE 2: Tipo, Ditado por Voz, Frase Rápida & Mídia */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
              2º Toque · Tipo, Acompanhamento e Texto Rápido
            </span>
            <button
              type="button"
              onClick={() => setShowMoreDetails((v) => !v)}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {showMoreDetails ? 'Ocultar data/disciplina' : 'Ajustar data/disciplina'}
            </button>
          </div>

          {/* Tipo de Lançamento */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setEntryType('registro_diario')}
              className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                entryType === 'registro_diario'
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-500 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20'
                  : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <BookOpen
                className={`w-4 h-4 shrink-0 ${
                  entryType === 'registro_diario' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                }`}
              />
              <div>
                <p className="text-xs font-bold leading-tight">Registro Diário</p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 hidden sm:block">
                  Avanço, tarefas e rotina
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setEntryType('ocorrencia')}
              className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                entryType === 'ocorrencia'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 text-amber-950 dark:text-amber-200 ring-2 ring-amber-500/20'
                  : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  entryType === 'ocorrencia' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                }`}
              />
              <div>
                <p className="text-xs font-bold leading-tight">Ocorrência / Busca Ativa</p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 hidden sm:block">
                  Faltas seguidas, mediação
                </p>
              </div>
            </button>
          </div>

          {/* Plataformas Digitais */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
              Adesão às Plataformas Seduc (Tarefa SP, Matific, Leia SP, Alura):
            </span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPlatformStatus('sim')}
                className={`min-h-[44px] px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  platformStatus === 'sim'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Sim</span>
              </button>

              <button
                type="button"
                onClick={() => setPlatformStatus('parcial')}
                className={`min-h-[44px] px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  platformStatus === 'parcial'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>Parcial</span>
              </button>

              <button
                type="button"
                onClick={() => setPlatformStatus('nao')}
                className={`min-h-[44px] px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  platformStatus === 'nao'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Não realiza</span>
              </button>
            </div>
          </div>

          {/* Optional Details Accordion */}
          {showMoreDetails && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Data</label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 text-xs font-semibold text-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Horário</label>
                <input
                  type="time"
                  value={entryTime}
                  onChange={(e) => setEntryTime(e.target.value)}
                  className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 text-xs font-semibold text-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Disciplina</label>
                <select
                  value={discipline}
                  onChange={(e) => setDiscipline(e.target.value)}
                  className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {teacher.disciplines.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                  <option value="Acompanhamento Geral">Acompanhamento Geral</option>
                </select>
              </div>
            </div>
          )}

          {/* Categorized Quick Phrases */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                Frases rápidas por situação (1 toque adiciona ao texto):
              </span>
            </div>

            {/* Category Group Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {availablePhraseGroups.map((group) => {
                const isActive = activeGroup?.id === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setActivePhraseGroupId(group.id)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-bold shrink-0 whitespace-nowrap border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:border-slate-300'
                    }`}
                  >
                    {group.title}
                  </button>
                );
              })}
            </div>

            {/* Phrase Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {activeGroup?.phrases.map((phrase, idx) => {
                const isSelected = entryText.includes(phrase);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleAddQuickPhrase(phrase, activeGroup.defaultTag)}
                    className={`min-h-[44px] p-2.5 rounded-xl border text-left text-xs font-semibold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-500/30 shadow-xs'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span>{isSelected ? '✓ ' : '+ '}{phrase}</span>
                  </button>
                );
              })}
            </div>

            {/* Learned Occurrences */}
            {entryType === 'ocorrencia' && learnedOccurrences.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Histórico frequente da equipe:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {learnedOccurrences.map((phrase, idx) => {
                    const isSelected = entryText.includes(phrase);
                    return (
                      <div
                        key={idx}
                        className={`inline-flex items-center rounded-lg border overflow-hidden transition-all ${
                          isSelected
                            ? 'bg-amber-600 text-white border-amber-600 shadow-xs ring-1 ring-amber-400'
                            : 'bg-amber-50/60 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-800/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleAddQuickPhrase(phrase, '#Mediação')}
                          className="min-h-[36px] text-[11px] px-2.5 py-1 cursor-pointer text-left font-bold flex items-center gap-1"
                        >
                          <span>{isSelected ? '✓' : '+'}</span>
                          <span>{phrase}</span>
                        </button>
                        {learnedOccurrences.length > 2 && (
                          <button
                            type="button"
                            onClick={(e) => handleRemoveLearnedOccurrence(phrase, e)}
                            className={`min-h-[36px] px-2 border-l text-xs cursor-pointer ${
                              isSelected
                                ? 'text-white/80 hover:text-white border-amber-500'
                                : 'text-amber-600 hover:text-rose-600 border-amber-200 dark:border-amber-800/60'
                            }`}
                            title="Remover sugestão"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Textarea + Voice Dictation + AI Refine */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Texto do Registro ({discipline})
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleDictation}
                  disabled={isTranscribingDictation}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                    isDictating
                      ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600 animate-pulse'
                      : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isDictating ? (
                    <>
                      {dictationMode === 'recorder' ? (
                        <Square className="w-3.5 h-3.5 fill-white" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5" />
                      )}
                      <span>Parar Ditado</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                      <span>
                        {isTranscribingDictation ? 'Transcrevendo...' : 'Ditar por Voz'}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleRefineWithAI}
                  disabled={isRefining || !entryText.trim()}
                  className="min-h-[38px] px-3 rounded-xl text-xs bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 flex items-center gap-1.5 cursor-pointer font-bold disabled:opacity-40"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isRefining ? 'Refinando...' : 'Refinar com IA (BNCC)'}</span>
                </button>
              </div>
            </div>

            {isDictating && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping shrink-0" />
                <span className="font-semibold">
                  {dictationMode === 'speech'
                    ? interimTranscript
                      ? `Ouvindo: "${interimTranscript}"`
                      : 'Pode falar naturalmente em português (pt-BR)...'
                    : 'Gravando voz offline no aparelho; ao parar, o áudio será salvo e transcrito.'}
                </span>
              </div>
            )}

            <textarea
              value={entryText}
              onChange={(e) => setEntryText(e.target.value)}
              rows={4}
              placeholder={
                entryType === 'registro_diario'
                  ? 'Dite por voz, toque em uma frase rápida acima ou registre o desenvolvimento observado hoje...'
                  : 'Dite por voz, toque em uma frase rápida acima ou descreva o ocorrido e a mediação realizada...'
              }
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-sm sm:text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
            />
          </div>

          {/* Real Compressed Photo & Offline Audio Capture */}
          <MediaCaptureToolbar
            mediaRefs={mediaRefs}
            onChange={setMediaRefs}
            onTranscribeText={(txt) => appendSpokenText(txt)}
          />

          {/* Quick Pedagogical Tags */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1">
              <Tag className="w-3.5 h-3.5" />
              <span>Tags rápidas para filtro na linha do tempo:</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {PEDAGOGICAL_TAGS.filter((t) => t.id !== '#ParecerBimestral').map((tag) => {
                const selected = selectedTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    title={tag.shortDesc}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                      selected
                        ? getTagToneClasses(tag.id) + ' ring-2 ring-blue-500/20'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {selected ? `✓ ${tag.label}` : tag.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Save Actions */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => {
              setEntryText('');
              setMediaRefs([]);
              setSelectedTags(entryType === 'registro_diario' ? ['#Avanço'] : ['#BuscaAtiva']);
            }}
            className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 cursor-pointer"
          >
            Limpar campos
          </button>

          <button
            type="submit"
            className="min-h-[48px] w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white text-sm sm:text-xs font-bold px-6 py-3 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
            id="btn-save-unified-entry"
          >
            <Save className="w-4 h-4" />
            <span>
              {batchMode
                ? `Salvar em Lote (${batchStudentIds.length} aluno${batchStudentIds.length === 1 ? '' : 's'})`
                : 'Salvar no Prontuário'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
