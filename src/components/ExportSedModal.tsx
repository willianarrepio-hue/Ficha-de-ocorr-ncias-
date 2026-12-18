import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Student } from '../types';
import { Download, FileSpreadsheet, FileText, CheckCircle2, X, Filter } from 'lucide-react';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import { areSameTurma, dedupeTurmaNames } from '../utils/schoolDirectory';

interface ExportSedModalProps {
  students: Student[];
  isOpen: boolean;
  onClose: () => void;
  defaultTurma?: string;
}

export default function ExportSedModal({
  students,
  isOpen,
  onClose,
  defaultTurma = 'todas'
}: ExportSedModalProps) {
  const [selectedTurma, setSelectedTurma] = useState<string>(defaultTurma);
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [includeMetrics, setIncludeMetrics] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTurma(defaultTurma || 'todas');
    }
  }, [isOpen, defaultTurma]);

  if (!isOpen) return null;

  const activeStudents = students.filter(isStudentActiveInTurma);

  // Extract unique deduplicated active turmas
  const turmas = dedupeTurmaNames(activeStudents.map(s => s.turma));

  // Filter active students based on selection
  const filteredStudents = selectedTurma === 'todas'
    ? activeStudents
    : activeStudents.filter(s => areSameTurma(s.turma, selectedTurma));

  const generateDataRows = () => {
    return filteredStudents.map(student => {
      // Calculate daily records vs occurrences
      const dailyRecordsCount = (student.timeline || []).filter(e => !e.deleted && e.eventType !== 'ocorrencia').length;
      const occurrencesCount = (student.timeline || []).filter(e => !e.deleted && e.eventType === 'ocorrencia').length;
      
      // Latest remark
      const latestEvent = (student.timeline || [])
        .filter(e => !e.deleted)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
      
      const latestRemark = latestEvent 
        ? `[${latestEvent.date}] ${latestEvent.text}` 
        : student.generalObservations || 'Sem registros no período';

      const baseRow: Record<string, string | number> = {
        'RA': student.ra,
        'Nome Completo do Aluno': student.name,
        'Turma': student.turma,
        'Frequência (%)': `${student.attendanceRate}%`,
        'Engajamento Plataformas (SED)': student.platformStatus === 'sim' 
          ? 'Realizando' 
          : student.platformStatus === 'parcial' 
          ? 'Parcial' 
          : 'Não Realizando',
        'Total Registros Diários': dailyRecordsCount,
        'Total Ocorrências': occurrencesCount,
        'Atendimento AEE': student.specialNeeds ? `Sim (${student.specialNeeds})` : 'Não',
        'Último Parecer Pedagógico': latestRemark,
        'Telefone Responsável': student.responsibles?.[0]?.phone || 'Não informado',
        'Nome Responsável': student.responsibles?.[0]?.name || 'Não informado'
      };

      if (includeMetrics && student.metrics) {
        baseRow['Tarefa SP'] = student.metrics.tarefaSp ?? 0;
        baseRow['Redação Paulista'] = student.metrics.redacaoPaulista ?? 0;
        baseRow['Leia SP (Livros)'] = student.metrics.leiaSp ?? 0;
        baseRow['Matific'] = student.metrics.matific ?? 0;
        baseRow['Alura (%)'] = `${student.metrics.alura ?? 0}%`;
      }

      return baseRow;
    });
  };

  const handleExport = () => {
    try {
      setIsExporting(true);
      const rows = generateDataRows();
      const dateStr = new Date().toISOString().split('T')[0];
      const turmaSuffix = selectedTurma === 'todas' ? 'Todas_Turmas' : `Turma_${selectedTurma.replace(/\s+/g, '_')}`;
      const fileName = `Exportacao_SEDUC_${turmaSuffix}_${dateStr}`;

      if (format === 'xlsx') {
        const worksheet = XLSX.utils.json_to_sheet(rows);
        
        // Auto-fit column widths
        const colWidths = Object.keys(rows[0] || {}).map(key => ({
          wch: Math.max(key.length, 14)
        }));
        worksheet['!cols'] = colWidths;

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Relatório SEDUC');
        XLSX.writeFile(workbook, `${fileName}.xlsx`);
      } else {
        // CSV with UTF-8 BOM for Excel compatibility
        const worksheet = XLSX.utils.json_to_sheet(rows);
        const csvContent = XLSX.utils.sheet_to_csv(worksheet, { FS: ';' });
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `${fileName}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }

      setSuccessMessage(`Arquivo exportado com sucesso (${rows.length} alunos)!`);
      setTimeout(() => {
        setSuccessMessage(null);
        onClose();
      }, 1800);
    } catch (err) {
      console.error('Erro ao exportar planilha:', err);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Exportação em Lote para SED / SEDUC
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Gere planilhas formatadas com os campos oficiais exigidos pelo conselho e diretoria
            </p>
          </div>
        </div>

        {/* Options */}
        <div className="space-y-4 mb-6">
          {/* Turma filter */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5" />
              Filtrar por Turma
            </label>
            <select
              value={selectedTurma}
              onChange={(e) => setSelectedTurma(e.target.value)}
              className="w-full text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="todas">Todas as Turmas ({students.length} estudantes)</option>
              {turmas.map(t => (
                <option key={t} value={t}>
                  Turma {t} ({students.filter(s => s.turma === t).length} estudantes)
                </option>
              ))}
            </select>
          </div>

          {/* Format selection */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Formato do Arquivo
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFormat('xlsx')}
                className={`flex items-center gap-2.5 p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  format === 'xlsx'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 ring-2 ring-emerald-500/30'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                }`}
              >
                <FileSpreadsheet className={`w-5 h-5 ${format === 'xlsx' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-bold">Excel (.xlsx)</div>
                  <div className="text-[10px] text-slate-500">Padrão Microsoft & LibreOffice</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormat('csv')}
                className={`flex items-center gap-2.5 p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  format === 'csv'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 ring-2 ring-emerald-500/30'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                }`}
              >
                <FileText className={`w-5 h-5 ${format === 'csv' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-bold">CSV (.csv)</div>
                  <div className="text-[10px] text-slate-500">Separador ponto e vírgula</div>
                </div>
              </button>
            </div>
          </div>

          {/* Toggle Metrics */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Incluir Métricas Individuais das Plataformas
              </div>
              <div className="text-[10px] text-slate-500">
                Adiciona colunas detalhadas: Tarefa SP, Redação Paulista, Leia SP, Matific e Alura
              </div>
            </div>
            <input
              type="checkbox"
              checked={includeMetrics}
              onChange={(e) => setIncludeMetrics(e.target.checked)}
              className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
            />
          </div>

          {/* Data Summary box */}
          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-800/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
            <span>Alunos selecionados para o lote:</span>
            <span className="font-bold text-sm">{filteredStudents.length} alunos</span>
          </div>
        </div>

        {successMessage && (
          <div className="mb-4 p-3 bg-emerald-100 dark:bg-emerald-950 border border-emerald-300 dark:border-emerald-700 rounded-xl flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isExporting || filteredStudents.length === 0}
            onClick={handleExport}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition-all disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{isExporting ? 'Exportando...' : `Baixar Planilha (${format.toUpperCase()})`}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
