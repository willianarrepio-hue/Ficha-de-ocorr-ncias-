import React, { useState, useEffect, useRef } from 'react';
import {
  Cloud,
  CloudOff,
  RefreshCw,
  CheckCircle2,
  ArrowUpCircle,
  WifiOff,
  Wifi,
  Clock,
  ChevronDown,
  ShieldCheck,
  Trash2,
  AlertTriangle,
  HardDriveDownload,
  Database,
} from 'lucide-react';
import {
  useOnlineStatus,
  isSimulatedOffline,
  setSimulatedOffline,
  NETWORK_STATUS_EVENT,
} from '../hooks/useOnlineStatus';
import {
  getOfflineQueue,
  getOfflineQueueCount,
  getSyncConflictsCount,
  flushOfflineQueue,
  clearOfflineQueue,
  OfflineOperation,
} from '../offlineSync';
import { isFirebaseReadyForSync, auth } from '../firebase';
import { OfflinePreloadStatus } from '../types';
import { isSharedDeviceMode } from '../utils/offlineDataVault';

interface OfflineIndicatorProps {
  onForceSync?: () => void;
  onPreloadOffline?: () => Promise<void>;
  onOpenConflictsModal?: () => void;
  preloadStatus?: OfflinePreloadStatus | null;
  isPreloading?: boolean;
  isSyncing?: boolean;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function OfflineIndicator({
  onForceSync,
  onPreloadOffline,
  onOpenConflictsModal,
  preloadStatus,
  isPreloading = false,
  isSyncing = false,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();
  const [simulated, setSimulated] = useState<boolean>(() => isSimulatedOffline());
  const [justSynced, setJustSynced] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [queue, setQueue] = useState<OfflineOperation[]>(() => getOfflineQueue());
  const [conflictsCount, setConflictsCount] = useState<number>(() => getSyncConflictsCount());
  const [localSyncing, setLocalSyncing] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const pendingCount = queue.length;
  const sharedDevice = isSharedDeviceMode();

  useEffect(() => {
    const refreshQueue = () => {
      setQueue(getOfflineQueue());
      setConflictsCount(getSyncConflictsCount());
    };
    const handleConflictsChange = () => {
      setConflictsCount(getSyncConflictsCount());
    };
    const handleNetworkChange = () => {
      setSimulated(isSimulatedOffline());
      refreshQueue();
    };
    const handleSyncCompleted = (e: Event) => {
      const detail = (
        e as CustomEvent<{ processed: number; errors: number; conflictsDetected?: number; remaining: number }>
      ).detail;
      refreshQueue();
      if (detail && detail.conflictsDetected && detail.conflictsDetected > 0) {
        setSyncMessage(
          `${detail.conflictsDetected} conflito(s) detectado(s) antes de sobrescrever a nuvem. Revise antes de confirmar.`
        );
      } else if (detail && detail.processed > 0) {
        setJustSynced(true);
        setSyncMessage(`${detail.processed} registro(s) offline sincronizado(s) com a nuvem!`);
        setTimeout(() => {
          setJustSynced(false);
          setSyncMessage(null);
        }, 4000);
      }
    };

    window.addEventListener('edugestor_offline_queue_changed', refreshQueue);
    window.addEventListener('edugestor_sync_conflicts_changed', handleConflictsChange);
    window.addEventListener(NETWORK_STATUS_EVENT, handleNetworkChange);
    window.addEventListener('edugestor_offline_queue_synced', handleSyncCompleted);
    return () => {
      window.removeEventListener('edugestor_offline_queue_changed', refreshQueue);
      window.removeEventListener('edugestor_sync_conflicts_changed', handleConflictsChange);
      window.removeEventListener(NETWORK_STATUS_EVENT, handleNetworkChange);
      window.removeEventListener('edugestor_offline_queue_synced', handleSyncCompleted);
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  const handleSyncClick = async () => {
    if (!isOnline) {
      setSyncMessage('Sem conexão ativa. Os dados continuam protegidos no armazenamento local.');
      setTimeout(() => setSyncMessage(null), 3500);
      return;
    }
    setLocalSyncing(true);
    try {
      const res = await flushOfflineQueue();
      if (onForceSync) {
        onForceSync();
      }
      setQueue(getOfflineQueue());
      setConflictsCount(getSyncConflictsCount());
      if (res.conflictsDetected > 0) {
        setSyncMessage(
          `${res.conflictsDetected} conflito(s) pausado(s) aguardando sua revisão antes de sobrescrever a nuvem.`
        );
      } else if (res.processed > 0 || getOfflineQueueCount() === 0) {
        setJustSynced(true);
        setSyncMessage(
          res.processed > 0
            ? `${res.processed} pendência(s) enviada(s) para o Cloud Firestore!`
            : 'Nuvem e aparelho estão 100% sincronizados.'
        );
        setTimeout(() => {
          setJustSynced(false);
          setSyncMessage(null);
        }, 3500);
      }
    } catch (err) {
      console.warn('Erro ao sincronizar manualmente:', err);
    } finally {
      setTimeout(() => setLocalSyncing(false), 600);
    }
  };

  const handlePreloadClick = async () => {
    if (!isOnline || !onPreloadOffline) return;
    await onPreloadOffline();
    setSyncMessage('Todos os dados permitidos foram baixados no IndexedDB para uso 100% offline.');
    setTimeout(() => setSyncMessage(null), 4000);
  };

  const handleToggleSimulatedOffline = () => {
    const nextSimulated = !simulated;
    setSimulatedOffline(nextSimulated);
    setSimulated(nextSimulated);
    if (!nextSimulated) {
      setSyncMessage('Conexão restaurada! Verificando conflitos e sincronizando fila...');
      setTimeout(() => setSyncMessage(null), 3500);
    } else {
      setSyncMessage('Modo Offline simulado ativo. Novos lançamentos serão salvos localmente.');
      setTimeout(() => setSyncMessage(null), 3500);
    }
  };

  const busy = isSyncing || localSyncing || isPreloading;
  const hasCloudSession = Boolean(auth.currentUser && auth.currentUser.emailVerified);

  return (
    <div className="relative inline-flex items-center gap-1.5" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          setQueue(getOfflineQueue());
          setConflictsCount(getSyncConflictsCount());
          setIsOpen((prev) => !prev);
        }}
        title="Abrir Central de Sincronização Offline, Pré-carregamento e Conflitos"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
          conflictsCount > 0
            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border-rose-300 dark:border-rose-700/60 shadow-xs'
            : !isOnline
              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-300 dark:border-amber-700/60 shadow-xs'
              : pendingCount > 0
                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
        }`}
      >
        {conflictsCount > 0 ? (
          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 animate-pulse" />
        ) : !isOnline ? (
          <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        ) : busy ? (
          <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />
        ) : pendingCount > 0 ? (
          <ArrowUpCircle className="w-3.5 h-3.5 text-amber-500 animate-bounce" />
        ) : justSynced ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
        ) : (
          <Cloud className="w-3.5 h-3.5 text-emerald-500" />
        )}
        <span className="hidden sm:inline">
          {conflictsCount > 0
            ? `Conflito (${conflictsCount})`
            : !isOnline
              ? pendingCount > 0
                ? `Offline (${pendingCount} ${pendingCount === 1 ? 'pendência' : 'pendências'})`
                : simulated
                  ? 'Offline (Simulado)'
                  : 'Modo Offline'
              : busy
                ? isPreloading
                  ? 'Baixando Tudo...'
                  : 'Sincronizando...'
                : pendingCount > 0
                  ? `Fila (${pendingCount})`
                  : justSynced
                    ? 'Atualizado!'
                    : 'Nuvem Conectada'}
        </span>
        <ChevronDown className="w-3 h-3 opacity-60" />
      </button>

      {isOnline && (
        <button
          type="button"
          onClick={handleSyncClick}
          disabled={busy}
          title="Sincronizar agora com o Cloud Firestore"
          className="p-1 rounded-full text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin text-blue-600' : ''}`} />
        </button>
      )}

      {isOpen && (
        <div className="absolute right-0 top-10 w-80 sm:w-96 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-4 z-50 space-y-3 text-xs">
          <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
            <div>
              <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                {isOnline ? (
                  <Wifi className="w-4 h-4 text-emerald-500" />
                ) : (
                  <WifiOff className="w-4 h-4 text-amber-500" />
                )}
                <span>Sincronização & Modo Offline</span>
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isOnline
                  ? hasCloudSession
                    ? `Sessão persistente ativa${sharedDevice ? ' (PC compartilhado)' : ' até clicar em Sair'}.`
                    : 'Rede ativa (autentique com Google para enviar à nuvem).'
                  : 'Sem internet: alterações ficam salvas em IndexedDB no aparelho.'}
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                isFirebaseReadyForSync()
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
              }`}
            >
              {isOnline ? (hasCloudSession ? 'Online' : 'Local') : 'Offline'}
            </span>
          </div>

          {conflictsCount > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2">
              <div className="flex items-start gap-2 text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div>
                  <p className="font-bold">
                    {conflictsCount} {conflictsCount === 1 ? 'conflito detectado' : 'conflitos detectados'}
                  </p>
                  <p className="text-[11px] opacity-90">
                    Dados foram alterados na nuvem enquanto você estava offline. Nada foi sobrescrito ainda.
                  </p>
                </div>
              </div>
              {onOpenConflictsModal && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    onOpenConflictsModal();
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer transition-colors"
                >
                  Revisar e Resolver Conflitos
                </button>
              )}
            </div>
          )}

          {syncMessage && (
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 text-[11px] font-medium">
              {syncMessage}
            </div>
          )}

          {/* Offline Preload Cache Status */}
          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/50 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Pré-carregamento Offline (Tudo)</span>
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                {preloadStatus?.complete ? 'Pronto' : 'IndexedDB'}
              </span>
            </div>
            {preloadStatus ? (
              <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                <p>
                  <strong>{preloadStatus.studentsCount}</strong> alunos •{' '}
                  <strong>{preloadStatus.turmasCount}</strong> turmas •{' '}
                  <strong>{preloadStatus.observationsCount}</strong> conselhos •{' '}
                  <strong>{preloadStatus.goalsCount}</strong> metas •{' '}
                  <strong>{preloadStatus.mediaCount}</strong> mídias
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>
                    Uso local: {formatBytes(preloadStatus.estimatedBytes)}
                    {preloadStatus.swReady ? ' • PWA offline ativo' : ''}
                  </span>
                  {preloadStatus.lastSyncedAt && (
                    <span>
                      {new Date(preloadStatus.lastSyncedAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Toque abaixo antes de ir para sala sem sinal para garantir todos os dados no aparelho.
              </p>
            )}
            {onPreloadOffline && (
              <button
                type="button"
                disabled={!isOnline || isPreloading || !hasCloudSession}
                onClick={handlePreloadClick}
                className="w-full py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <HardDriveDownload className={`w-3.5 h-3.5 ${isPreloading ? 'animate-bounce' : ''}`} />
                <span>{isPreloading ? 'Baixando tudo para o aparelho...' : 'Baixar Tudo para Uso Offline'}</span>
              </button>
            )}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
                <span>Fila de Lançamentos Offline ({pendingCount})</span>
              </span>
              {pendingCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearOfflineQueue();
                    setQueue([]);
                  }}
                  className="text-[10px] text-slate-400 hover:text-rose-500 flex items-center gap-1 cursor-pointer"
                  title="Limpar fila local"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Limpar</span>
                </button>
              )}
            </div>

            {pendingCount === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
                Nenhuma operação pendente. Tudo já foi salvo e sincronizado.
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {queue
                  .slice()
                  .reverse()
                  .map((op) => (
                    <div
                      key={op.id}
                      className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {op.description}
                        </p>
                        <p className="text-[10px] text-slate-400 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          <span>{new Date(op.timestamp).toLocaleTimeString('pt-BR')}</span>
                          <span>•</span>
                          <span className="font-mono">{op.type}</span>
                        </p>
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[9px] font-bold shrink-0">
                        Na fila
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={handleToggleSimulatedOffline}
              className={`w-full py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                simulated
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                  : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:hover:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
              }`}
            >
              {simulated ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>
                {simulated
                  ? 'Restaurar Conexão e Sincronizar Fila'
                  : 'Simular Sem Conexão (Testar Offline)'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSyncClick}
              disabled={busy || !isOnline}
              className="w-full py-2 px-3 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>{busy ? 'Sincronizando...' : 'Sincronizar Agora'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
