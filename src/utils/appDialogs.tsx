import React, { useState, useEffect } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export interface AppDialogOptions {
  title?: string;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  confirmLabel?: string;
  cancelLabel?: string;
}

interface PendingDialog {
  id: string;
  kind: 'alert' | 'confirm';
  title: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  confirmLabel: string;
  cancelLabel: string;
  resolve: (value: boolean) => void;
}

type DialogListener = (dialog: PendingDialog | null) => void;

const queue: PendingDialog[] = [];
let activeDialog: PendingDialog | null = null;
const listeners = new Set<DialogListener>();

function notify() {
  for (const fn of listeners) {
    fn(activeDialog);
  }
}

function advanceQueue() {
  if (!activeDialog && queue.length > 0) {
    activeDialog = queue.shift() || null;
    notify();
  }
}

export function appAlert(message: string, options?: AppDialogOptions): Promise<void> {
  const normalized = message.replace(/\n+/g, '\n').trim();
  const inferredTone =
    options?.tone ||
    (normalized.toLowerCase().includes('erro') || normalized.toLowerCase().includes('inválid')
      ? 'warning'
      : normalized.toLowerCase().includes('sucesso') || normalized.startsWith('✅') || normalized.startsWith('🎉')
        ? 'success'
        : 'info');

  return new Promise((resolve) => {
    queue.push({
      id: `dlg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'alert',
      title: options?.title || 'Aviso do Sistema',
      message: normalized,
      tone: inferredTone,
      confirmLabel: options?.confirmLabel || 'Entendi',
      cancelLabel: '',
      resolve: () => resolve(),
    });
    advanceQueue();
  });
}

export function appConfirm(message: string, options?: AppDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    queue.push({
      id: `dlg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'confirm',
      title: options?.title || 'Confirmar Ação',
      message: message.trim(),
      tone: options?.tone || 'warning',
      confirmLabel: options?.confirmLabel || 'Confirmar',
      cancelLabel: options?.cancelLabel || 'Cancelar',
      resolve,
    });
    advanceQueue();
  });
}

export function AppDialogsHost() {
  const [dialog, setDialog] = useState<PendingDialog | null>(activeDialog);

  useEffect(() => {
    const listener: DialogListener = (d) => setDialog(d);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  if (!dialog) return null;

  const finish = (result: boolean) => {
    const current = activeDialog;
    activeDialog = null;
    notify();
    current?.resolve(result);
    advanceQueue();
  };

  const icon =
    dialog.tone === 'success' ? (
      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
    ) : dialog.tone === 'danger' || dialog.tone === 'warning' ? (
      <AlertTriangle
        className={`w-5 h-5 shrink-0 ${
          dialog.tone === 'danger' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
        }`}
      />
    ) : (
      <Info className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
    );

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-dialog-title"
      onClick={() => finish(false)}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">{icon}</div>
            <div>
              <h3 id="app-dialog-title" className="text-sm font-bold text-slate-900 dark:text-white">
                {dialog.title}
              </h3>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                {dialog.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => finish(false)}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Fechar diálogo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {dialog.kind === 'confirm' && (
            <button
              type="button"
              onClick={() => finish(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              {dialog.cancelLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => finish(true)}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors cursor-pointer ${
              dialog.tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : dialog.tone === 'success'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
