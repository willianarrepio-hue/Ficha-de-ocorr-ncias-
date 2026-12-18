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
  AlertTriangle,
} from 'lucide-react';
import {
  useOnlineStatus,
  NETWORK_STATUS_EVENT,
} from '../hooks/useOnlineStatus';
import {
  getOfflineQueue,
  getOfflineQueueCount,
  getSyncConflictsCount,
  flushOfflineQueue,
  OfflineOperation,
} from '../offlineSync';
import { auth } from '../firebase';
import { OfflinePreloadStatus } from '../types';

interface OfflineIndicatorProps {
  onForceSync?: () => void;
  onPreloadOffline?: () => Promise<void>;
  onOpenConflictsModal?: () => void;
  onLinkCloudAuth?: () => void;
  onApplyAppUpdate?: () => void;
  onCheckAppUpdate?: () => Promise<boolean>;
  updateAvailable?: boolean;
  preloadStatus?: OfflinePreloadStatus | null;
  isPreloading?: boolean;
  isSyncing?: boolean;
  hasCloudAuth?: boolean;
  authReady?: boolean;
}

export default function OfflineIndicator({
  onForceSync,
  onOpenConflictsModal,
  onLinkCloudAuth,
  onApplyAppUpdate,
  onCheckAppUpdate,
  updateAvailable = false,
  isSyncing = false,
  hasCloudAuth,
  authReady = true,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();
  const [justSynced, setJustSynced] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [queue, setQueue] = useState<OfflineOperation[]>(() => getOfflineQueue());
  const [conflictsCount, setConflictsCount] = useState<number>(() => getSyncConflictsCount());
  const [localSyncing, setLocalSyncing] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const pendingCount = queue.length;
  const cloudConnected =
    typeof hasCloudAuth === 'boolean'
      ? hasCloudAuth
      : Boolean(auth.currentUser && auth.currentUser.emailVerified);

  useEffect(() => {
    const refreshQueue = () => {
      setQueue(getOfflineQueue());
      setConflictsCount(getSyncConflictsCount());
    };
    const handleConflictsChange = () => {
      setConflictsCount(getSyncConflictsCount());
    };
    const handleSyncCompleted = (e: Event) => {
      const detail = (
        e as CustomEvent<{ processed: number; errors: number; conflictsDetected?: number; remaining: number }>
      ).detail;
      refreshQueue();
      if (detail && detail.conflictsDetected && detail.conflictsDetected > 0) {
        setSyncMessage('Há alterações que precisam da sua confirmação antes de atualizar a nuvem.');
      } else if (detail && detail.processed > 0) {
        setJustSynced(true);
        setSyncMessage('Registros sincronizados na nuvem!');
        setTimeout(() => {
          setJustSynced(false);
          setSyncMessage(null);
        }, 3500);
      }
    };

    window.addEventListener('edugestor_offline_queue_changed', refreshQueue);
    window.addEventListener('edugestor_sync_conflicts_changed', handleConflictsChange);
    window.addEventListener(NETWORK_STATUS_EVENT, refreshQueue);
    window.addEventListener('edugestor_offline_queue_synced', handleSyncCompleted);
    return () => {
      window.removeEventListener('edugestor_offline_queue_changed', refreshQueue);
      window.removeEventListener('edugestor_sync_conflicts_changed', handleConflictsChange);
      window.removeEventListener(NETWORK_STATUS_EVENT, refreshQueue);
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
      setSyncMessage('Sem conexão detectada pelo navegador no momento.');
      setTimeout(() => setSyncMessage(null), 3500);
      return;
    }
    if (!cloudConnected && onLinkCloudAuth) {
      setIsOpen(false);
      onLinkCloudAuth();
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
        setSyncMessage('Há conflitos aguardando revisão antes de atualizar a nuvem.');
      } else if (res.processed > 0 || getOfflineQueueCount() === 0) {
        setJustSynced(true);
        setSyncMessage('Tudo sincronizado com a nuvem.');
        setTimeout(() => {
          setJustSynced(false);
          setSyncMessage(null);
        }, 3000);
      }
    } catch (err) {
      console.warn('Erro ao sincronizar:', err);
    } finally {
      setTimeout(() => setLocalSyncing(false), 500);
    }
  };

  const handleCheckUpdateClick = async () => {
    if (!isOnline || !onCheckAppUpdate || checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const hasUpdate = await onCheckAppUpdate();
      if (!hasUpdate) {
        setSyncMessage('Você já está usando a versão mais recente do aplicativo.');
        setTimeout(() => setSyncMessage(null), 3500);
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const busy = isSyncing || localSyncing;
  const needsCloudConnect = authReady && isOnline && !cloudConnected;

  const badgeStyles =
    conflictsCount > 0
      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800'
      : !isOnline || needsCloudConnect
        ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800/70'
        : 'bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300 border-slate-200 dark:border-slate-700';

  const statusLabel =
    conflictsCount > 0
      ? `Revisar (${conflictsCount})`
      : !isOnline
        ? 'Sem Sinal'
        : needsCloudConnect
          ? 'Conectar nuvem'
          : busy
            ? 'Sincronizando...'
            : pendingCount > 0
              ? `Enviando (${pendingCount})`
              : justSynced
                ? 'Sincronizado'
                : 'Sincronizado';

  return (
    <div className="relative inline-flex items-center" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          setQueue(getOfflineQueue());
          setConflictsCount(getSyncConflictsCount());
          setIsOpen((prev) => !prev);
        }}
        title="Status da nuvem"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${badgeStyles}`}
      >
        {conflictsCount > 0 ? (
          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
        ) : !isOnline || needsCloudConnect ? (
          <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        ) : busy ? (
          <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />
        ) : pendingCount > 0 ? (
          <ArrowUpCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        ) : justSynced ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        ) : (
          <Cloud className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        )}
        <span className={needsCloudConnect || !isOnline || conflictsCount > 0 ? 'inline' : 'hidden sm:inline'}>
          {statusLabel}
        </span>
        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-10 w-72 sm:w-80 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-4 z-50 space-y-3 text-xs">
          <div className="flex items-start gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div
              className={`p-1.5 rounded-lg shrink-0 ${
                isOnline && cloudConnected
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h4 className="font-bold text-slate-900 dark:text-white">
                {!isOnline
                  ? 'Conexão instável ou sem sinal'
                  : needsCloudConnect
                    ? 'Nuvem aguardando conexão'
                    : 'Nuvem Conectada'}
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {!isOnline
                  ? 'Aguardando o sinal estabilizar para continuar o envio automático para a nuvem.'
                  : needsCloudConnect
                    ? 'Entre com sua conta Google para manter seus registros sincronizados na nuvem.'
                    : 'Todos os lançamentos são salvos diretamente no Cloud Firestore em tempo real.'}
              </p>
            </div>
          </div>

          {needsCloudConnect && onLinkCloudAuth && (
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onLinkCloudAuth();
              }}
              className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer transition-colors"
            >
              Conectar à Nuvem (1 clique)
            </button>
          )}

          {conflictsCount > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2">
              <p className="text-[11px] text-rose-800 dark:text-rose-200 leading-relaxed">
                <strong>{conflictsCount}</strong> {conflictsCount === 1 ? 'registro precisa' : 'registros precisam'} de revisão antes de atualizar a nuvem.
              </p>
              {onOpenConflictsModal && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    onOpenConflictsModal();
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer transition-colors"
                >
                  Revisar alterações
                </button>
              )}
            </div>
          )}

          {syncMessage && (
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 text-[11px] font-medium">
              {syncMessage}
            </div>
          )}

          {pendingCount > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/50 space-y-1.5">
              <p className="font-bold text-amber-900 dark:text-amber-200 text-[11px]">
                {pendingCount} {pendingCount === 1 ? 'registro aguardando reenvio' : 'registros aguardando reenvio'}
              </p>
              <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                {queue
                  .slice(-4)
                  .reverse()
                  .map((op) => (
                    <div
                      key={op.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-300"
                    >
                      <span className="truncate">{op.description}</span>
                      <span className="text-[10px] text-slate-400 shrink-0 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {new Date(op.timestamp).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {isOnline && cloudConnected && pendingCount > 0 && (
            <button
              type="button"
              onClick={handleSyncClick}
              disabled={busy}
              className="w-full py-2 px-3 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>{busy ? 'Enviando...' : 'Reenviar pendentes agora'}</span>
            </button>
          )}

          {updateAvailable && onApplyAppUpdate ? (
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onApplyAppUpdate();
              }}
              className="min-h-[44px] w-full py-2.5 px-3 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Nova versão disponível — Atualizar</span>
            </button>
          ) : isOnline && onCheckAppUpdate ? (
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdateClick()}
              className="w-full py-2 px-3 rounded-xl font-semibold text-[11px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${checkingUpdate ? 'animate-spin' : ''}`} />
              <span>{checkingUpdate ? 'Verificando versão...' : 'Verificar atualização do app'}</span>
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
