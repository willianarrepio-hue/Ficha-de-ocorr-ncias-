import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Cloud,
  Smartphone,
  GitMerge,
  X,
  Check,
  Copy,
  Trash2,
  ShieldAlert,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Student, SyncConflict } from '../types';
import {
  getSyncConflicts,
  resolveStudentSyncConflict,
  dismissSyncConflict,
} from '../offlineSync';
import { recordAuditLog } from '../firebase';

interface SyncConflictModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacherId: string;
  teacherName: string;
  teacherRole: string;
  schoolName: string;
  onStudentResolved: (resolvedStudent: Student) => void;
}

export default function SyncConflictModal({
  isOpen,
  onClose,
  teacherId,
  teacherName,
  teacherRole,
  schoolName,
  onStudentResolved,
}: SyncConflictModalProps) {
  const [conflicts, setConflicts] = useState<SyncConflict[]>(() => getSyncConflicts());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setConflicts(getSyncConflicts());
    refresh();
    window.addEventListener('edugestor_sync_conflicts_changed', refresh);
    return () => window.removeEventListener('edugestor_sync_conflicts_changed', refresh);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleResolve = async (
    conflict: SyncConflict,
    resolution: 'local' | 'remote' | 'merge'
  ) => {
    setBusyId(conflict.id);
    setErrorMsg(null);
    const res = await resolveStudentSyncConflict(conflict.id, resolution, teacherName);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error || 'Não foi possível concluir a resolução do conflito.');
      return;
    }
    if (res.resolvedStudent) {
      onStudentResolved(res.resolvedStudent);
    }
    recordAuditLog({
      action: 'sync_conflict_resolved',
      userId: teacherId,
      userName: teacherName,
      userRole: teacherRole,
      schoolName,
      details: `Conflito de sincronização offline resolvido (${resolution}) para ${conflict.entityLabel}.`,
    });
    const updated = getSyncConflicts();
    setConflicts(updated);
    if (updated.length === 0) {
      onClose();
    }
  };

  const handleCopyPayload = async (conflict: SyncConflict) => {
    try {
      const targetData = Array.isArray(conflict.localData)
        ? conflict.localData[0]
        : conflict.localData;
      const latestTimelineText =
        Array.isArray(targetData?.timeline) && targetData.timeline.length > 0
          ? (targetData.timeline.find((e: any) => !e?.deleted) || targetData.timeline[0])?.text || ''
          : '';
      const textSummary = [
        `Registro Offline Bloqueado: ${conflict.entityLabel}`,
        `Data local: ${new Date(conflict.localTimestamp).toLocaleString('pt-BR')}`,
        targetData?.generalObservations
          ? `Observações Gerais: ${targetData.generalObservations}`
          : '',
        targetData?.text ? `Texto: ${targetData.text}` : '',
        latestTimelineText ? `Último registro: ${latestTimelineText}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      await navigator.clipboard.writeText(textSummary || JSON.stringify(conflict.localData, null, 2));
      setCopiedId(conflict.id);
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      setErrorMsg('Não foi possível copiar automaticamente. Verifique as permissões do navegador.');
    }
  };

  const handleDismissPermissionConflict = (conflict: SyncConflict) => {
    const remaining = dismissSyncConflict(conflict.id);
    setConflicts(remaining);
    if (remaining.length === 0) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-conflict-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-amber-50/70 dark:bg-amber-950/30">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 id="sync-conflict-modal-title" className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Conflitos de Sincronização Offline ({conflicts.length})
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Alterações simultâneas foram detectadas na nuvem. Escolha o que preservar antes de gravar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Fechar janela de conflitos"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-medium">
              {errorMsg}
            </div>
          )}

          {conflicts.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Check className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Todos os conflitos foram resolvidos!
              </p>
            </div>
          ) : (
            conflicts.map((conflict) => {
              const isBusy = busyId === conflict.id;
              return (
                <div
                  key={conflict.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                    <div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          conflict.reason === 'permission_denied'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {conflict.reason === 'permission_denied' ? (
                          <ShieldAlert className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        <span>
                          {conflict.reason === 'permission_denied'
                            ? 'Permissão Alterada na Nuvem'
                            : 'Edição Concorrente Detectada'}
                        </span>
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                        {conflict.entityLabel}
                      </h4>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 text-right">
                      <div>Sua edição offline: {new Date(conflict.localTimestamp).toLocaleString('pt-BR')}</div>
                      {conflict.remoteUpdatedAt && (
                        <div>Nuvem: {new Date(conflict.remoteUpdatedAt).toLocaleString('pt-BR')}</div>
                      )}
                    </div>
                  </div>

                  {conflict.reason === 'permission_denied' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                        {conflict.errorMessage}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {conflict.entityType === 'student' && !Array.isArray(conflict.localData) && conflict.localData?.id && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleResolve(conflict, 'local')}
                            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                            <span>Tentar Reenviar Agora</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyPayload(conflict)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedId === conflict.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === conflict.id ? 'Copiado!' : 'Copiar Anotações Offline'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismissPermissionConflict(conflict)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Descartar Pendência</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2">
                        {conflict.diffs.map((diff) => (
                          <div
                            key={diff.field}
                            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2"
                          >
                            <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wide">
                              {diff.label}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                              <div className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60">
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300 uppercase mb-1">
                                  <Cloud className="w-3 h-3" /> Versão na Nuvem
                                </span>
                                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                                  {diff.remoteValue}
                                </p>
                              </div>
                              <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60">
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 uppercase mb-1">
                                  <Smartphone className="w-3 h-3" /> Sua Edição Offline
                                </span>
                                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                                  {diff.localValue}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResolve(conflict, 'remote')}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Cloud className="w-3.5 h-3.5 text-blue-500" />
                          <span>Aceitar da Nuvem</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResolve(conflict, 'merge')}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitMerge className="w-3.5 h-3.5" />}
                          <span>Mesclar Textos e Histórico</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResolve(conflict, 'local')}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Smartphone className="w-3.5 h-3.5" />}
                          <span>Manter Minha Versão</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
