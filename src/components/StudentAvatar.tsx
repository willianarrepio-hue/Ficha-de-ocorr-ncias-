import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import { Student } from '../types';
import {
  compressStudentAvatarImage,
  getStudentInitials,
  getStudentNeonStatus,
} from '../utils/studentAvatar';

export type StudentAvatarSize = 'sm' | 'md' | 'lg' | 'xl';

interface StudentAvatarProps {
  student: Student;
  size?: StudentAvatarSize;
  editable?: boolean;
  isSaving?: boolean;
  onUpdatePhoto?: (dataUrl: string) => Promise<void> | void;
  onRemovePhoto?: () => Promise<void> | void;
  className?: string;
  showStatusTooltip?: boolean;
}

const SIZE_CLASSES: Record<StudentAvatarSize, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-20 h-20 sm:w-24 sm:h-24 text-2xl sm:text-3xl',
};

const TINT_BY_STATUS = {
  ok: 'bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300',
  attention: 'bg-amber-50/90 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
  critical: 'bg-rose-50/90 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300',
  inactive: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
} as const;

export const StudentAvatar: React.FC<StudentAvatarProps> = ({
  student,
  size = 'md',
  editable = false,
  isSaving = false,
  onUpdatePhoto,
  onRemovePhoto,
  className = '',
  showStatusTooltip = true,
}) => {
  const [imgError, setImgError] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgError(false);
  }, [student.photoUrl, student.id]);

  useEffect(() => {
    if (!isPickerOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsPickerOpen(false);
        setErrorMessage(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isPickerOpen]);

  const neonStatus = getStudentNeonStatus(student);
  const initials = getStudentInitials(student.name);
  const hasPhoto = Boolean(student.photoUrl && student.photoUrl.trim().length > 0 && !imgError);
  const busy = isProcessing || isSaving;
  const canEdit = Boolean(editable && onUpdatePhoto);

  const tooltipText = showStatusTooltip
    ? `${student.name} • ${neonStatus.label}${neonStatus.description ? ` — ${neonStatus.description}` : ''}`
    : undefined;

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onUpdatePhoto) return;

    setErrorMessage(null);
    setIsProcessing(true);
    try {
      const compressedDataUrl = await compressStudentAvatarImage(file);
      await onUpdatePhoto(compressedDataUrl);
      setIsPickerOpen(false);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Erro ao processar a foto selecionada.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRemove = async () => {
    if (!onRemovePhoto) return;
    setErrorMessage(null);
    setIsProcessing(true);
    try {
      await onRemovePhoto();
      setIsPickerOpen(false);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Erro ao remover a foto.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative inline-flex shrink-0 ${className}`}>
      {canEdit ? (
        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setIsPickerOpen((prev) => !prev);
          }}
          disabled={busy}
          title={tooltipText ? `${tooltipText} (Clique para alterar foto)` : 'Alterar foto do aluno'}
          aria-label={`Foto de ${student.name}. Situação: ${neonStatus.label}. Clique para atualizar ou remover foto.`}
          className={`group relative rounded-full p-[2px] bg-white dark:bg-slate-900 transition-transform active:scale-95 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40 ${SIZE_CLASSES[size]} ${neonStatus.ringClassName}`}
        >
          <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center relative">
            {hasPhoto ? (
              <img
                src={student.photoUrl}
                alt={student.name}
                onError={() => setImgError(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <span
                className={`w-full h-full flex items-center justify-center font-bold tracking-tight select-none ${TINT_BY_STATUS[neonStatus.level]}`}
              >
                {initials}
              </span>
            )}
            <span className="absolute inset-0 bg-slate-950/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
            </span>
          </span>

          <span
            aria-hidden="true"
            className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-slate-900 dark:bg-blue-600 text-white border-2 border-white dark:border-slate-900 shadow-md flex items-center justify-center group-hover:scale-105 transition-transform"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
          </span>
        </button>
      ) : (
        <div
          title={tooltipText}
          aria-label={`${student.name} — ${neonStatus.label}`}
          className={`rounded-full p-[2px] bg-white dark:bg-slate-900 ${SIZE_CLASSES[size]} ${neonStatus.ringClassName}`}
        >
          <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
            {hasPhoto ? (
              <img
                src={student.photoUrl}
                alt={student.name}
                onError={() => setImgError(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <span
                className={`w-full h-full flex items-center justify-center font-bold tracking-tight select-none ${TINT_BY_STATUS[neonStatus.level]}`}
              >
                {initials}
              </span>
            )}
          </div>
        </div>
      )}

      {canEdit && (
        <>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileSelected}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileSelected}
            className="hidden"
          />
        </>
      )}

      {canEdit && isPickerOpen && (
        <div className="absolute left-0 top-full mt-2 z-50 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-3 space-y-2 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                Foto do Estudante
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {neonStatus.label}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsPickerOpen(false);
                setErrorMessage(null);
              }}
              aria-label="Fechar menu de foto"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {errorMessage && (
            <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-[11px] font-medium text-rose-700 dark:text-rose-300">
              {errorMessage}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => cameraInputRef.current?.click()}
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-2.5 transition-colors disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Camera className="w-4 h-4 shrink-0" />}
            <span>Tirar Foto (Câmera)</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => galleryInputRef.current?.click()}
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-2.5 transition-colors disabled:opacity-60"
          >
            <ImagePlus className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <span>Escolher do Aparelho</span>
          </button>

          {hasPhoto && onRemovePhoto && (
            <button
              type="button"
              disabled={busy}
              onClick={handleRemove}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2.5 transition-colors disabled:opacity-60"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Remover Foto</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const StudentNeonLegend: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 ${className}`}
  >
    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
      Borda de Situação:
    </span>
    <span className="inline-flex items-center gap-1.5">
      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.85)]" />
      Em dia (Plataformas + Freq. ≥85%)
    </span>
    <span className="inline-flex items-center gap-1.5">
      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]" />
      Em atenção / pendência
    </span>
    <span className="inline-flex items-center gap-1.5">
      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)]" />
      Crítico / Busca ativa
    </span>
    <span className="inline-flex items-center gap-1.5">
      <span className="w-2.5 h-2.5 rounded-full bg-slate-400 dark:bg-slate-500" />
      Arquivado / Transferido
    </span>
  </div>
);

export default StudentAvatar;
