import React, { useState, useEffect } from 'react';
import type { User } from 'firebase/auth';
import {
  X,
  Cloud,
  AlertTriangle,
  Loader2,
  WifiOff,
} from 'lucide-react';
import { Teacher } from '../types';
import {
  signInWithGoogle,
  syncAuthUserAccount,
  formatFirebaseAuthError,
} from '../firebase';
import { flushOfflineQueue, getOfflineQueueCount } from '../offlineSync';
import { useOnlineStatus, isNetworkOnline, probeRealConnectivity } from '../hooks/useOnlineStatus';

const GoogleIcon = () => (
  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
  </svg>
);

interface CloudAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: Teacher;
  firebaseUser: User | null;
  onAuthenticated: (user: User) => void;
}

export default function CloudAuthModal({
  isOpen,
  onClose,
  teacher,
  firebaseUser,
  onAuthenticated,
}: CloudAuthModalProps) {
  const isOnline = useOnlineStatus();
  const [keepConnected, setKeepConnected] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const queueCount = getOfflineQueueCount();

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
  }, [isOpen, firebaseUser]);

  if (!isOpen) return null;

  const handleGoogleConnect = async () => {
    setError(null);
    setLoading(true);
    try {
      const reachable = await probeRealConnectivity(true);
      if (!reachable || !isNetworkOnline()) {
        setError(
          'Aparelho sem internet no momento. Seus registros continuam protegidos no celular e serão enviados automaticamente assim que a conexão voltar.'
        );
        return;
      }

      const cred = await signInWithGoogle(keepConnected);
      if (cred.user) {
        await syncAuthUserAccount(cred.user, teacher).catch(() => {});
        await flushOfflineQueue().catch(() => {});
        onAuthenticated(cred.user);
        onClose();
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs no-print"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-unlock-title"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3.5">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <div>
              <h3 id="cloud-unlock-title" className="text-sm font-bold text-slate-900 dark:text-white">
                Conectar Conta à Nuvem
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {queueCount > 0
                  ? `Você tem ${queueCount} ${queueCount === 1 ? 'registro salvo no aparelho aguardando' : 'registros salvos no aparelho aguardando'} envio automático.`
                  : 'Entre com sua conta Google para manter seus registros sincronizados em tempo real.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!isOnline && (
          <div
            role="status"
            className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 flex items-start gap-2.5"
          >
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span className="leading-relaxed">
              Sem internet no momento. Seus lançamentos permanecem seguros no celular e subirão assim que você reconectar.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleConnect}
            className="w-full min-h-[48px] py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60 transition-all shadow-sm"
          >
            {loading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-white" />
                <span>Conectando ao Google...</span>
              </>
            ) : (
              <>
                <span className="w-6 h-6 rounded-lg bg-white flex items-center justify-center shrink-0 shadow-xs">
                  <GoogleIcon />
                </span>
                <span>Continuar com Google</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-relaxed">
            Use sua conta Google ou <span className="font-semibold">@prof.educacao.sp.gov.br</span> para liberar o envio imediato sem precisar digitar senha.
          </p>

          <label className="min-h-[36px] flex items-center justify-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 font-medium cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={keepConnected}
              onChange={(e) => setKeepConnected(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
            />
            <span>Manter sessão da nuvem ativa neste aparelho</span>
          </label>
        </div>
      </div>
    </div>
  );
}
