import React, { useState } from 'react';
import {
  Download,
  CheckCircle,
  Smartphone,
  X,
  ExternalLink,
  Copy,
  Check,
  AlertTriangle
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  collapsed?: boolean;
}

export default function PWAInstallButton({ collapsed = false }: PWAInstallButtonProps) {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isInsideIframe,
    directAppUrl,
    isDevPreviewOrigin,
    installApp,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCopyLink = async () => {
    if (!directAppUrl) return;
    try {
      await navigator.clipboard.writeText(directAppUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard fallback not needed in UI
    }
  };

  const handleClick = async () => {
    if (isInstalled) return;

    if (isInsideIframe) {
      setShowGuide(true);
      return;
    }

    if (isInstallable) {
      const ok = await installApp();
      if (!ok) setShowGuide(true);
    } else {
      setShowGuide(true);
    }
  };

  if (isInstalled) {
    if (collapsed) return null;
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl">
        <CheckCircle className="w-4 h-4 shrink-0" />
        <span>Instalado no Dispositivo</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="Instalar EduGestor IA como Aplicativo"
        className={`w-full min-h-[44px] flex items-center ${
          collapsed ? 'justify-center p-2' : 'justify-between px-3 py-2.5'
        } rounded-xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-sm transition-all cursor-pointer`}
      >
        <div className="flex items-center gap-2">
          <Download className="w-4 h-4 shrink-0" />
          {!collapsed && (
            <span>{isInsideIframe ? 'Atalho / App no Celular' : 'Instalar App Offline'}</span>
          )}
        </div>
        {!collapsed && (
          <span className="text-[10px] bg-white/20 px-1.5 py-0.5 rounded uppercase font-bold tracking-wider">
            PWA
          </span>
        )}
      </button>

      {/* Install & Direct Project Link Modal */}
      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 shadow-2xl relative space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 pr-8">
              <div className="w-11 h-11 rounded-xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                  Instalar o EduGestor IA no Celular
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Atalho direto para este sistema escolar
                </p>
              </div>
            </div>

            {isInsideIframe ? (
              <div className="space-y-3">
                <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Você está vendo o app dentro do painel do <strong>AI Studio</strong>. Se criar o atalho pelo menu do navegador aqui dentro, o celular salvará o link do AI Studio em vez do <strong>EduGestor IA</strong>.
                  </p>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Como criar o atalho direto em 2 passos:
                  </p>
                  <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal list-inside leading-relaxed">
                    <li>
                      Toque em <strong>Abrir App em Aba Própria</strong> abaixo para sair do painel do AI Studio.
                    </li>
                    <li>
                      Na nova aba aberta, toque em <strong>Instalar App Offline</strong> (Android) ou em <strong>Compartilhar &gt; Adicionar à Tela de Início</strong> (iPhone).
                    </li>
                  </ol>
                </div>

                {directAppUrl && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate flex-1">
                        {directAppUrl}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedLink ? 'Copiado!' : 'Copiar'}</span>
                      </button>
                    </div>

                    <a
                      href={directAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[44px] py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>Abrir EduGestor em Aba Própria</span>
                    </a>
                  </div>
                )}

                {isDevPreviewOrigin && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    <strong>Dica para equipe escolar:</strong> este endereço é o link de visualização do editor. Para criar um atalho permanente para professores sem precisar do editor aberto, use o link público de compartilhamento do aplicativo.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {isIOS
                    ? 'No iPhone/iPad (Safari), adicione o EduGestor IA direto na tela inicial:'
                    : 'Adicione o EduGestor IA na tela inicial do seu aparelho com o endereço direto deste projeto:'}
                </p>

                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  {isIOS ? (
                    <>
                      <li>
                        Toque no botão <strong>Compartilhar</strong> na barra inferior do Safari.
                      </li>
                      <li>
                        Role para baixo e escolha <strong>"Adicionar à Tela de Início"</strong>.
                      </li>
                      <li>
                        Confirme em <strong>Adicionar</strong> para abrir em tela cheia como aplicativo.
                      </li>
                    </>
                  ) : (
                    <>
                      <li>
                        Abra o menu de <strong>3 pontinhos</strong> do navegador.
                      </li>
                      <li>
                        Toque em <strong>"Instalar aplicativo"</strong> ou <strong>"Adicionar à tela inicial"</strong>.
                      </li>
                      <li>
                        O ícone do <strong>EduGestor IA</strong> abrirá direto neste projeto e funcionará offline.
                      </li>
                    </>
                  )}
                </ol>

                {directAppUrl && (
                  <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
                    <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate flex-1">
                      {directAppUrl}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLink ? 'Copiado!' : 'Copiar'}</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="w-full min-h-[44px] py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  Entendi
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
