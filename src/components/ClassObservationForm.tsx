import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Student, Teacher, ClassObservation, MediaAttachmentRef } from '../types';
import {
  BookOpen, Trash2, Paperclip,
  AlertCircle, Check, Users, ShieldAlert
} from 'lucide-react';
import { MediaCaptureToolbar } from './OfflineMediaGallery';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import {
  areSameTurma,
  dedupeTurmaNames,
  getArchivedOnlyTurmaKeys,
  normalizeTurmaText,
} from '../utils/schoolDirectory';

interface ClassObservationFormProps {
  students: Student[];
  teacher: Teacher;
  onSave: (obs: ClassObservation) => void;
  onCancel: () => void;
}

export default function ClassObservationForm({ 
  students, 
  teacher, 
  onSave, 
  onCancel 
}: ClassObservationFormProps) {
  const [turmasSyncTick, setTurmasSyncTick] = useState(0);

  useEffect(() => {
    const handleTurmasUpdated = () => setTurmasSyncTick((v) => v + 1);
    window.addEventListener('edugestor_turmas_updated', handleTurmasUpdated);
    return () => window.removeEventListener('edugestor_turmas_updated', handleTurmasUpdated);
  }, []);

  const turmaOptions = useMemo(() => {
    const archivedKeys = getArchivedOnlyTurmaKeys(
      teacher.school?.name,
      teacher.role === 'super-admin'
    );
    return dedupeTurmaNames([
      ...(teacher.turmas || []).filter((tm) => !archivedKeys.has(normalizeTurmaText(tm))),
      ...students
        .filter((s) => isStudentActiveInTurma(s) && s.turma && !archivedKeys.has(normalizeTurmaText(s.turma)))
        .map((s) => s.turma),
    ]);
  }, [teacher.school?.name, teacher.role, JSON.stringify(teacher.turmas || []), students, turmasSyncTick]);

  // Form fields state
  const [turma, setTurma] = useState<string>(turmaOptions[0] || teacher.turmas[0] || '6ºA');

  useEffect(() => {
    if (turmaOptions.length > 0 && !turmaOptions.some((t) => areSameTurma(t, turma))) {
      setTurma(turmaOptions[0]);
    }
  }, [turmaOptions, turma]);
  const [discipline, setDiscipline] = useState<string>(teacher.disciplines[0] || 'Língua Portuguesa');
  const [bimestre, setBimestre] = useState<string>('1º Bimestre');
  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [aula, setAula] = useState<string>('');
  const [text, setText] = useState<string>('');
  const [desenvolvimentoAula, setDesenvolvimentoAula] = useState<string>('');
  
  // Multiple choice arrays
  const [selectedStrengths, setSelectedStrengths] = useState<string[]>([]);
  const [selectedAttentionPoints, setSelectedAttentionPoints] = useState<string[]>([]);
  const [selectedCriticalPoints, setSelectedCriticalPoints] = useState<string[]>([]);
  const [selectedStrategies, setSelectedStrategies] = useState<string[]>([]);
  const [resultadoObtido, setResultadoObtido] = useState<string>('Houve melhora');
  const [associatedStudentIds, setAssociatedStudentIds] = useState<string[]>([]);

  // Real attachments & offline IndexedDB media state
  const [attachments, setAttachments] = useState<string[]>([]);
  const [mediaRefs, setMediaRefs] = useState<MediaAttachmentRef[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const fileAttachmentInputRef = useRef<HTMLInputElement | null>(null);

  // Filter active students by selected class (turma)
  const classStudents = students.filter(
    (s) => isStudentActiveInTurma(s) && areSameTurma(s.turma, turma)
  );

  // Predefined options from pedagogical adendo
  const strengthOptions = [
    "Boa participação", "Cooperação entre os estudantes", 
    "Evolução na aprendizagem", "Cumprimento das atividades", 
    "Engajamento nas plataformas", "Resolução colaborativa de problemas"
  ];

  const attentionOptions = [
    "Conversas paralelas", "Baixa participação", 
    "Falta de organização", "Dificuldade de concentração", 
    "Pouca autonomia", "Baixo engajamento nas plataformas"
  ];

  const criticalOptions = [
    "Conflitos recorrentes", "Indisciplina", "Agressões verbais/físicas", 
    "Desrespeito às normas", "Baixa realização das atividades", "Uso inadequado de tecnologias"
  ];

  const strategyOptions = [
    "Gamificação", "Aprendizagem colaborativa", 
    "Rotação por estações", "Sala invertida", 
    "Roda de conversa", "Resolução de problemas", 
    "Mediação de conflitos", "Práticas restaurativas"
  ];

  const resultOptions = [
    "Houve melhora", "Participação parcial", "Necessita continuidade", 
    "Não apresentou evolução", "Estratégia deverá ser revista"
  ];

  // Helper toggle functions
  const toggleItem = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, item: string) => {
    if (list.includes(item)) {
      setList(list.filter(x => x !== item));
    } else {
      setList([...list, item]);
    }
  };

  const toggleStudent = (id: string) => {
    if (associatedStudentIds.includes(id)) {
      setAssociatedStudentIds(associatedStudentIds.filter(x => x !== id));
    } else {
      setAssociatedStudentIds([...associatedStudentIds, id]);
    }
  };

  const handleFileAttachmentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files: File[] = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (files.length === 0) return;
    setAttachments((prev) => {
      const next = [...prev];
      for (const f of files) {
        if (!next.includes(f.name)) next.push(f.name);
      }
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    if (!text.trim()) {
      setValidationError('Por favor, digite a descrição livre da observação.');
      return;
    }

    const newObservation: ClassObservation = {
      id: `class_obs_${Date.now()}`,
      date,
      createdBy: teacher.name,
      createdById: teacher.id,
      discipline,
      turma,
      bimestre,
      aula: aula.trim() || undefined,
      text: text.trim(),
      desenvolvimentoAula: desenvolvimentoAula.trim() || text.trim(),
      pontosFortes: selectedStrengths,
      pontosAtencao: selectedAttentionPoints,
      pontosCriticos: selectedCriticalPoints,
      estrategiasAplicadas: selectedStrategies,
      resultadoObtido,
      associatedStudentIds,
      attachments,
      mediaRefs: mediaRefs.length > 0 ? mediaRefs : undefined,
      createdAt: new Date().toISOString()
    };

    onSave(newObservation);
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-750 rounded-2xl shadow-sm p-6 space-y-6 text-xs" id="novo-registro-form">
      <div className="flex justify-between items-center pb-4 border-b border-slate-100 dark:border-slate-700">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Nova Observação Pedagógica Coletiva</h3>
          <p className="text-[10px] text-slate-500">Registre ocorrências, comportamento e progresso do desenvolvimento coletivo da turma.</p>
        </div>
        <button 
          type="button" 
          onClick={onCancel}
          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-650 text-slate-700 dark:text-slate-200 font-semibold rounded-lg transition-colors cursor-pointer"
        >
          Voltar à Lista
        </button>
      </div>

      {validationError && (
        <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold">
          {validationError}
        </div>
      )}

      {/* Grid Parâmetros Básicos */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Turma</label>
          <select 
            value={turma}
            onChange={(e) => {
              setTurma(e.target.value);
              setAssociatedStudentIds([]);
            }}
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          >
            {turmaOptions.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Disciplina</label>
          <select 
            value={discipline}
            onChange={(e) => setDiscipline(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          >
            {teacher.disciplines.map(d => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Bimestre</label>
          <select 
            value={bimestre}
            onChange={(e) => setBimestre(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          >
            <option value="1º Bimestre">1º Bimestre</option>
            <option value="2º Bimestre">2º Bimestre</option>
            <option value="3º Bimestre">3º Bimestre</option>
            <option value="4º Bimestre">4º Bimestre</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Data do Registro</label>
          <input 
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          />
        </div>

        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Aula / Tópico (Opcional)</label>
          <input 
            type="text"
            value={aula}
            onChange={(e) => setAula(e.target.value)}
            placeholder="Ex: Frações, Coesão Textual..."
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          />
        </div>
      </div>

      {/* Free Text Descriptions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1">
            <span>Desenvolvimento Coletivo da Aula</span>
            <span className="text-red-500">*</span>
          </label>
          <textarea 
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder="Descreva as dinâmicas, comportamento coletivo, engajamento e a fluidez da aula."
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          />
        </div>

        <div className="space-y-1">
          <label className="font-bold text-slate-600 dark:text-slate-400">Organização, Participação e Clima Social</label>
          <textarea 
            value={desenvolvimentoAula}
            onChange={(e) => setDesenvolvimentoAula(e.target.value)}
            rows={4}
            placeholder="Detalhes adicionais sobre como a sala lidou com as regras, conflitos ou trabalhos colaborativos."
            className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
          />
        </div>
      </div>

      {/* Checkboxes Sections (Bento Grid Style) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-4 bg-slate-50/50 dark:bg-slate-900/30 border border-slate-250/40 dark:border-slate-800/60 rounded-xl">
        {/* Pontos Fortes */}
        <div className="space-y-2">
          <h4 className="font-bold text-emerald-800 dark:text-emerald-400 uppercase tracking-wider text-[10px] flex items-center gap-1">
            <Check className="w-3 h-3" /> Pontos Fortes e Avanços Coletivos
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {strengthOptions.map(opt => {
              const active = selectedStrengths.includes(opt);
              return (
                <button
                  type="button" key={opt}
                  onClick={() => toggleItem(selectedStrengths, setSelectedStrengths, opt)}
                  className={`px-2.5 py-1.5 text-left rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                    active 
                      ? 'bg-emerald-50 border-emerald-350 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300' 
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pontos de Atenção */}
        <div className="space-y-2">
          <h4 className="font-bold text-amber-800 dark:text-amber-400 uppercase tracking-wider text-[10px] flex items-center gap-1">
            <AlertCircle className="w-3 h-3" /> Pontos de Atenção (Dificuldades Recorrentes)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {attentionOptions.map(opt => {
              const active = selectedAttentionPoints.includes(opt);
              return (
                <button
                  type="button" key={opt}
                  onClick={() => toggleItem(selectedAttentionPoints, setSelectedAttentionPoints, opt)}
                  className={`px-2.5 py-1.5 text-left rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                    active 
                      ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-300' 
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pontos Críticos */}
        <div className="space-y-2">
          <h4 className="font-bold text-rose-800 dark:text-rose-400 uppercase tracking-wider text-[10px] flex items-center gap-1">
            <ShieldAlert className="w-3 h-3" /> Pontos Críticos (Atritos ou Indisciplina)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {criticalOptions.map(opt => {
              const active = selectedCriticalPoints.includes(opt);
              return (
                <button
                  type="button" key={opt}
                  onClick={() => toggleItem(selectedCriticalPoints, setSelectedCriticalPoints, opt)}
                  className={`px-2.5 py-1.5 text-left rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                    active 
                      ? 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/30 dark:border-rose-900 dark:text-rose-350' 
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Estratégias Aplicadas */}
        <div className="space-y-2">
          <h4 className="font-bold text-blue-800 dark:text-blue-400 uppercase tracking-wider text-[10px] flex items-center gap-1">
            <BookOpen className="w-3 h-3" /> Estratégias Pedagógicas Aplicadas
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {strategyOptions.map(opt => {
              const active = selectedStrategies.includes(opt);
              return (
                <button
                  type="button" key={opt}
                  onClick={() => toggleItem(selectedStrategies, setSelectedStrategies, opt)}
                  className={`px-2.5 py-1.5 text-left rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                    active 
                      ? 'bg-blue-50 border-blue-300 text-blue-950 dark:bg-blue-950/30 dark:border-blue-900 dark:text-blue-300' 
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Resultado Obtido e Associação com Histórico */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Resultado */}
        <div className="space-y-2">
          <label className="font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[10px]">Resultado das Estratégias</label>
          <div className="flex flex-wrap gap-2">
            {resultOptions.map(opt => {
              const active = resultadoObtido === opt;
              return (
                <button
                  type="button" key={opt}
                  onClick={() => setResultadoObtido(opt)}
                  className={`px-3 py-1.5 rounded-lg border text-[10px] font-bold transition-all cursor-pointer ${
                    active 
                      ? 'bg-indigo-650 border-indigo-650 text-white shadow-xs' 
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Alunos associados (Histórico Individual) */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <label className="font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[10px] flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> Vincular Prontuário dos Estudantes (Associação Individual)
            </label>
            <span className="text-[9px] text-slate-400 italic">LGPD em vigor</span>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-h-36 overflow-y-auto space-y-1.5">
            {classStudents.length === 0 ? (
              <p className="text-slate-450 dark:text-slate-500 italic p-2 text-center">Nenhum aluno nesta turma.</p>
            ) : (
              classStudents.map(student => {
                const checked = associatedStudentIds.includes(student.id);
                return (
                  <label key={student.id} className="flex items-center space-x-2 p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors">
                    <input 
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStudent(student.id)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-3.5 h-3.5 cursor-pointer"
                    />
                    <div className="flex flex-col text-[10px]">
                      <span className="font-bold text-slate-800 dark:text-slate-100">{student.name}</span>
                      <span className="text-[9px] text-slate-400">RA: {student.ra} | Presença: {student.attendanceRate}%</span>
                    </div>
                  </label>
                );
              })
            )}
          </div>
          <p className="text-[9px] text-slate-400 mt-1 leading-normal">
            💡 Os alunos selecionados receberão automaticamente este registro em suas linhas do tempo individuais.
          </p>
        </div>
      </div>

      {/* Seção de Mídia Real e Anexos (Offline-first) */}
      <div className="p-4 border border-slate-200 dark:border-slate-700 rounded-xl space-y-4 bg-slate-50/20 dark:bg-slate-900/10">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
          <h4 className="font-bold text-slate-800 dark:text-slate-300 text-[10px] uppercase tracking-wider">
            Evidências Pedagógicas Reais (Câmera, Áudio e Documentos)
          </h4>
          <div>
            <input
              ref={fileAttachmentInputRef}
              type="file"
              multiple
              onChange={handleFileAttachmentChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileAttachmentInputRef.current?.click()}
              className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 rounded-lg font-semibold flex items-center gap-1 transition-colors border border-blue-200/40 cursor-pointer"
            >
              <Paperclip className="w-3 h-3" /> Anexar Documento
            </button>
          </div>
        </div>

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map((file, i) => (
              <div
                key={i}
                className="flex items-center gap-2 bg-white dark:bg-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate max-w-[180px] text-[10px] font-mono text-slate-700 dark:text-slate-200">
                  {file}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((f) => f !== file))}
                  className="text-rose-500 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <MediaCaptureToolbar
          mediaRefs={mediaRefs}
          onChange={setMediaRefs}
          onTranscribeText={(spoken) =>
            setText((prev) => (!prev.trim() ? spoken.trim() : `${prev.trim()} ${spoken.trim()}`))
          }
        />
      </div>

      {/* Ações Finais */}
      <div className="flex justify-end space-x-3 pt-4 border-t border-slate-100 dark:border-slate-700">
        <button 
          type="button" 
          onClick={onCancel}
          className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-650 text-slate-700 dark:text-slate-200 font-semibold rounded-lg transition-colors cursor-pointer"
        >
          Cancelar
        </button>
        <button 
          type="submit"
          className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors cursor-pointer shadow-xs"
        >
          Salvar Observação Pedagógica
        </button>
      </div>
    </form>
  );
}
