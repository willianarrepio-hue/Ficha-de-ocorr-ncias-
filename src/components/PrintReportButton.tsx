import React from 'react';
import { Printer } from 'lucide-react';

interface PrintReportButtonProps {
  targetElementId: string;
  reportTitle: string;
  className?: string;
  id?: string;
  showText?: boolean;
  buttonText?: string;
}

/**
 * Prints a specific DOM container cleanly inside iframes and desktop/mobile browsers
 * without triggering pop-up blockers (no window.open).
 */
export function triggerInDomA4Print(targetElementId: string, reportTitle: string): boolean {
  const container = document.getElementById(targetElementId);
  if (!container) {
    console.warn(`[EduGestor Print] Elemento '#${targetElementId}' não encontrado.`);
    return false;
  }

  let portalRoot = document.getElementById('a4-print-portal-root');
  if (!portalRoot) {
    portalRoot = document.createElement('div');
    portalRoot.id = 'a4-print-portal-root';
    portalRoot.className = 'hidden print:block';
    document.body.appendChild(portalRoot);
  }

  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('button, select, input, textarea, .no-print, [id^="print-hide"]').forEach((el) => el.remove());

  portalRoot.innerHTML = '';
  portalRoot.appendChild(clone);

  const prevTitle = document.title;
  document.title = reportTitle;
  document.body.classList.add('printing-a4-portal');

  const cleanup = () => {
    document.body.classList.remove('printing-a4-portal');
    document.title = prevTitle;
    if (portalRoot) portalRoot.innerHTML = '';
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 80);

  return true;
}

export const PrintReportButton: React.FC<PrintReportButtonProps> = ({
  targetElementId,
  reportTitle,
  className = 'p-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer flex items-center space-x-1.5',
  id,
  showText = false,
  buttonText = 'Imprimir Relatório'
}) => {
  const handlePrint = () => {
    const ok = triggerInDomA4Print(targetElementId, reportTitle);
    if (!ok) {
      window.print();
    }
  };

  return (
    <button
      id={id}
      onClick={handlePrint}
      className={className}
      title={`Imprimir ${reportTitle}`}
      type="button"
    >
      <Printer className="w-4 h-4 shrink-0" />
      {showText && <span className="font-medium text-xs md:text-sm whitespace-nowrap">{buttonText}</span>}
    </button>
  );
};
