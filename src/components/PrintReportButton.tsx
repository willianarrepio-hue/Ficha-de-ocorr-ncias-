import React from 'react';
import { Printer } from 'lucide-react';
import { Student, Teacher } from '../types';
import { getStudentNeonStatus as getStudentAvatarStatusRing } from '../utils/studentAvatar';
import { calculateStudentDropoutRisk } from '../utils/pedagogicalIntelligence';
import { isStudentActiveInTurma } from '../utils/sedCsvImporter';
import { appAlert } from '../utils/appDialogs';

interface PrintReportButtonProps {
  targetElementId: string;
  reportTitle: string;
  student?: Student | null;
  teacher?: Teacher | null;
  className?: string;
  id?: string;
  showText?: boolean;
  buttonText?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeImageSrc(src?: string): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  return (
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function formatBrDate(iso?: string): string {
  if (!iso) return 'Não informada';
  const clean = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    const [y, m, d] = clean.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(clean);
  return Number.isNaN(dt.getTime()) ? clean : dt.toLocaleDateString('pt-BR');
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function openHtmlInNewTabAndPrint(
  htmlContent: string,
  docTitle: string,
  fallbackElementId?: string
): boolean {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    if (fallbackElementId && triggerInDomA4Print(fallbackElementId, docTitle)) {
      return true;
    }
    void appAlert(
      'O navegador bloqueou a abertura da nova aba de impressão. Permita pop-ups para este site e clique novamente.',
      { title: 'Pop-up Bloqueado', tone: 'warning' }
    );
    return false;
  }

  try {
    printWindow.opener = null;
  } catch {
    // ignore readonly opener
  }

  printWindow.document.open();
  printWindow.document.write(htmlContent);
  printWindow.document.close();

  const triggerWhenReady = () => {
    try {
      const imgs = Array.from(printWindow.document.images || []);
      const pending = imgs.filter((img) => !img.complete);
      const runPrint = () => {
        try {
          printWindow.focus();
          printWindow.print();
        } catch {
          // ignore user abort
        }
      };
      if (pending.length === 0) {
        setTimeout(runPrint, 220);
      } else {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          setTimeout(runPrint, 180);
        };
        let remaining = pending.length;
        pending.forEach((img) => {
          const onDone = () => {
            remaining -= 1;
            if (remaining <= 0) finish();
          };
          img.addEventListener('load', onDone, { once: true });
          img.addEventListener('error', onDone, { once: true });
        });
        setTimeout(finish, 1800);
      }
    } catch {
      // ignore print initialization errors
    }
  };

  if (printWindow.document.readyState === 'complete') {
    triggerWhenReady();
  } else {
    printWindow.addEventListener('load', triggerWhenReady, { once: true });
    setTimeout(triggerWhenReady, 450);
  }
  return true;
}

export function printStudentDossierInNewTab(student: Student, teacher: Teacher): boolean {
  const schoolName = student.schoolName || teacher.school?.name || 'Unidade Escolar SEDUC-SP';
  const statusRing = getStudentAvatarStatusRing(student);
  const risk = calculateStudentDropoutRisk(student);
  const isArchived = !isStudentActiveInTurma(student);
  const safePhoto = isSafeImageSrc(student.photoUrl) ? student.photoUrl!.trim() : '';

  const ringHex =
    statusRing.level === 'ok'
      ? '#10b981'
      : statusRing.level === 'attention'
        ? '#f59e0b'
        : '#f43f5e';

  const platformBadgeText =
    student.platformStatus === 'sim'
      ? 'Em dia (Realizando)'
      : student.platformStatus === 'nao'
        ? 'Não Realizando'
        : 'Parcial / Atenção';

  const metrics = student.metrics || {
    alura: 0,
    leiaSp: 0,
    tarefaSp: 0,
    matific: 0,
    speak: 0,
    redacaoPaulista: 0,
  };

  const metricRows = [
    { label: 'Alura', val: metrics.alura },
    { label: 'Leia SP', val: metrics.leiaSp },
    { label: 'Tarefa SP', val: metrics.tarefaSp },
    { label: 'Matific', val: metrics.matific },
    { label: 'Speak', val: metrics.speak },
    { label: 'Redação Paulista', val: metrics.redacaoPaulista },
  ];

  const activeTimeline = (student.timeline || [])
    .filter((ev) => !ev.deleted)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const transferHistory = student.transferHistory || [];
  const aee = student.aeeProfile;
  const hasAeeData = Boolean(
    student.specialNeeds ||
      aee?.hasPei ||
      aee?.learningProfile ||
      aee?.adaptations ||
      aee?.allergies ||
      aee?.medications ||
      aee?.emergencyContact
  );

  const nowStr = new Date().toLocaleString('pt-BR');
  const docTitle = `Prontuario_Completo_${student.ra || student.name}`;

  const responsiblesHtml =
    student.responsibles && student.responsibles.length > 0
      ? student.responsibles
          .map(
            (r) => `
          <div class="info-cell">
            <div class="cell-label">${escapeHtml(r.relationship || 'Responsável')}</div>
            <div class="cell-val"><strong>${escapeHtml(r.name)}</strong>${
              r.phone ? ` • Tel: ${escapeHtml(r.phone)}` : ''
            }${r.email ? ` • ${escapeHtml(r.email)}` : ''}</div>
          </div>`
          )
          .join('')
      : `<div class="empty-note">Nenhum responsável familiar cadastrado até o momento.</div>`;

  const timelineHtml =
    activeTimeline.length > 0
      ? activeTimeline
          .map((ev) => {
            const tagsHtml =
              ev.tags && ev.tags.length > 0
                ? `<div class="tags">${ev.tags
                    .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
                    .join('')}</div>`
                : '';
            const justHtml = ev.pedagogicalJustification
              ? `<div class="ev-just"><strong>Fundamentação:</strong> ${escapeHtml(ev.pedagogicalJustification)}</div>`
              : '';
            const wasRectified = (ev.versionHistory && ev.versionHistory.length > 0) || Boolean(ev.updatedAt);
            return `
            <div class="ev-card">
              <div class="ev-head">
                <div>
                  <span class="ev-cat">${escapeHtml(ev.category || 'Registro')}</span>
                  ${ev.discipline ? `<span class="ev-disc">• ${escapeHtml(ev.discipline)}</span>` : ''}
                  ${ev.eventType === 'ocorrencia' || ev.type === 'ocorrencia' ? '<span class="ev-alert">OCORRÊNCIA</span>' : ''}
                </div>
                <div class="ev-date">${escapeHtml(formatBrDate(ev.date))}${ev.time ? ` às ${escapeHtml(ev.time)}` : ''}</div>
              </div>
              <div class="ev-text">${escapeHtml(ev.text)}</div>
              ${justHtml}
              ${tagsHtml}
              <div class="ev-meta">Emitido por: <strong>${escapeHtml(ev.createdBy || ev.teacher || 'Docente')}</strong>${
                wasRectified ? ' • (Registro retificado)' : ''
              }</div>
            </div>`;
          })
          .join('')
      : `<div class="empty-note">Nenhum registro pedagógico ativo na linha do tempo deste estudante.</div>`;

  const transferHtml =
    transferHistory.length > 0
      ? `<section class="section">
          <h2 class="sec-title">Histórico de Movimentação e Matrícula</h2>
          <div class="stack">
            ${transferHistory
              .map(
                (tr) => `
              <div class="tr-row">
                <div>
                  <strong>${escapeHtml(formatBrDate(tr.date))}</strong>
                  ${tr.schoolYear ? ` (${escapeHtml(tr.schoolYear)})` : ''} —
                  <span>${escapeHtml(
                    [tr.fromTurma, tr.toTurma].filter(Boolean).join(' -> ') || tr.destinationSchool || tr.type
                  )}${tr.fromSchool ? ` • Origem: ${escapeHtml(tr.fromSchool)}` : ''}</span>
                </div>
                <div class="tr-just">${escapeHtml(tr.justification)} <em>(${escapeHtml(tr.processedBy)})</em></div>
              </div>`
              )
              .join('')}
          </div>
        </section>`
      : '';

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      background: #f1f5f9;
      margin: 0;
      padding: 20px;
      line-height: 1.45;
    }
    .toolbar {
      max-width: 210mm;
      margin: 0 auto 14px;
      background: #0f172a;
      color: #fff;
      padding: 10px 16px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .toolbar-title { font-size: 13px; font-weight: 700; }
    .toolbar-actions { display: flex; gap: 8px; }
    .btn {
      border: 0;
      border-radius: 8px;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary { background: #2563eb; color: #fff; }
    .btn-secondary { background: #334155; color: #f8fafc; }
    .sheet {
      max-width: 210mm;
      margin: 0 auto;
      background: #ffffff;
      padding: 18mm 16mm;
      border-radius: 8px;
      box-shadow: 0 4px 24px rgba(15, 23, 42, 0.08);
    }
    .header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .header-sub { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; font-weight: 700; }
    .header-school { font-size: 16px; font-weight: 800; color: #0f172a; margin: 2px 0; }
    .header-doc { font-size: 11px; font-weight: 700; color: #1e40af; text-transform: uppercase; }
    .header-right { text-align: right; font-size: 10px; color: #475569; font-variant-numeric: tabular-nums; }
    .hero {
      display: flex;
      gap: 16px;
      align-items: center;
      padding: 12px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #f8fafc;
      margin-bottom: 14px;
    }
    .avatar-wrap {
      width: 68px;
      height: 68px;
      border-radius: 50%;
      border: 3px solid ${ringHex};
      overflow: hidden;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #e2e8f0;
      color: #1e293b;
      font-weight: 800;
      font-size: 20px;
    }
    .avatar-wrap img { width: 100%; height: 100%; object-fit: cover; }
    .hero-main { flex: 1; min-width: 0; }
    .student-name { font-size: 17px; font-weight: 800; color: #0f172a; margin: 0 0 4px; }
    .hero-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: #334155; font-variant-numeric: tabular-nums; }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      border: 1px solid #cbd5e1;
      background: #fff;
    }
    .section { margin-bottom: 14px; page-break-inside: avoid; }
    .sec-title {
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #1e293b;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin: 0 0 8px;
    }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
    .info-cell {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 8px;
      background: #fff;
    }
    .cell-label { font-size: 9px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .cell-val { font-size: 11px; font-weight: 600; color: #0f172a; margin-top: 1px; word-break: break-word; }
    .metrics-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
    .metric-box {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 4px;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
    .metric-num { font-size: 14px; font-weight: 800; color: #0f172a; }
    .metric-lbl { font-size: 9px; font-weight: 700; color: #475569; text-transform: uppercase; }
    .aee-box {
      border: 1px solid #fcd34d;
      background: #fffbeb;
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 11px;
    }
    .stack { display: flex; flex-direction: column; gap: 6px; }
    .tr-row {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 8px;
      font-size: 11px;
    }
    .tr-just { font-size: 10px; color: #475569; margin-top: 2px; }
    .ev-card {
      border: 1px solid #cbd5e1;
      border-left: 3px solid #2563eb;
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 8px;
      page-break-inside: avoid;
    }
    .ev-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; }
    .ev-cat { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #1e40af; }
    .ev-disc { font-size: 10px; font-weight: 600; color: #475569; margin-left: 4px; }
    .ev-alert { font-size: 9px; font-weight: 800; background: #fee2e2; color: #b91c1c; padding: 1px 6px; border-radius: 4px; margin-left: 6px; }
    .ev-date { font-size: 10px; font-weight: 700; color: #475569; font-variant-numeric: tabular-nums; }
    .ev-text { font-size: 11px; color: #0f172a; white-space: pre-wrap; }
    .ev-just { font-size: 10px; color: #334155; background: #f8fafc; padding: 4px 6px; border-radius: 4px; margin-top: 4px; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .tag { font-size: 9px; background: #e2e8f0; color: #1e293b; padding: 1px 5px; border-radius: 4px; font-weight: 600; }
    .ev-meta { font-size: 9px; color: #64748b; margin-top: 4px; }
    .empty-note { font-size: 11px; color: #64748b; font-style: italic; padding: 6px 0; }
    .signatures {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      margin-top: 26px;
      text-align: center;
      font-size: 10px;
      page-break-inside: avoid;
    }
    .sig-line { border-top: 1px solid #0f172a; padding-top: 5px; margin-top: 28px; }
    .footer {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px dashed #cbd5e1;
      font-size: 9px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .no-print { display: none !important; }
      .sheet { box-shadow: none; padding: 0; border-radius: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div class="toolbar-title">Visualização de Impressão Oficial • ${escapeHtml(student.name)}</div>
    <div class="toolbar-actions">
      <button type="button" class="btn btn-primary" onclick="window.print()">Imprimir / Salvar PDF</button>
      <button type="button" class="btn btn-secondary" onclick="window.close()">Fechar Aba</button>
    </div>
  </div>

  <main class="sheet">
    <header class="header">
      <div>
        <div class="header-sub">Governo do Estado de São Paulo • Secretaria da Educação (SEDUC-SP)</div>
        <div class="header-school">${escapeHtml(schoolName)}</div>
        <div class="header-doc">Prontuário Pedagógico Completo do Estudante</div>
      </div>
      <div class="header-right">
        <div>Emitido em: ${escapeHtml(nowStr)}</div>
        <div>Emitente: ${escapeHtml(teacher.name)}</div>
      </div>
    </header>

    <section class="hero">
      <div class="avatar-wrap">
        ${
          safePhoto
            ? `<img src="${escapeHtml(safePhoto)}" alt="Foto de ${escapeHtml(student.name)}" />`
            : escapeHtml(getInitials(student.name))
        }
      </div>
      <div class="hero-main">
        <h1 class="student-name">${escapeHtml(student.name)}</h1>
        <div class="hero-meta">
          <span><strong>RA:</strong> ${escapeHtml(student.ra || 'S/RA')}</span>
          <span><strong>Turma:</strong> ${escapeHtml(student.turma)}</span>
          ${student.callNumber !== undefined ? `<span><strong>Nº Chamada:</strong> ${escapeHtml(student.callNumber)}</span>` : ''}
          <span><strong>Nascimento:</strong> ${escapeHtml(formatBrDate(student.birthDate))}</span>
          <span class="pill">${isArchived ? 'Arquivado / Transferido' : 'Matrícula Ativa'}</span>
          <span class="pill">${escapeHtml(statusRing.label)}</span>
          ${risk.level !== 'low' ? `<span class="pill">${escapeHtml(risk.label)}</span>` : ''}
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="sec-title">Identificação e Contatos Institucionais</h2>
      <div class="grid-3">
        <div class="info-cell">
          <div class="cell-label">Situação SED</div>
          <div class="cell-val">${escapeHtml(student.sedSituation || (isArchived ? 'Arquivado' : 'Ativo'))}</div>
        </div>
        <div class="info-cell">
          <div class="cell-label">E-mail Google</div>
          <div class="cell-val">${escapeHtml(student.googleEmail || 'Não informado')}</div>
        </div>
        <div class="info-cell">
          <div class="cell-label">E-mail Microsoft</div>
          <div class="cell-val">${escapeHtml(student.microsoftEmail || 'Não informado')}</div>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="sec-title">Responsáveis Familiares</h2>
      <div class="grid-2">${responsiblesHtml}</div>
    </section>

    <section class="section">
      <h2 class="sec-title">Frequência e Adesão às Plataformas Seduc-SP (${escapeHtml(platformBadgeText)})</h2>
      <div class="metrics-grid">
        <div class="metric-box">
          <div class="metric-num">${escapeHtml(student.attendanceRate ?? 100)}%</div>
          <div class="metric-lbl">Frequência</div>
        </div>
        ${metricRows
          .map(
            (m) => `
          <div class="metric-box">
            <div class="metric-num">${escapeHtml(m.val ?? 0)}%</div>
            <div class="metric-lbl">${escapeHtml(m.label)}</div>
          </div>`
          )
          .join('')}
      </div>
    </section>

    ${
      hasAeeData
        ? `<section class="section">
            <h2 class="sec-title">AEE / PEI e Cuidados Essenciais</h2>
            <div class="aee-box">
              <div><strong>PEI Ativo:</strong> ${aee?.hasPei ? 'Sim' : 'Não'}${
                student.specialNeeds ? ` • <strong>Necessidades:</strong> ${escapeHtml(student.specialNeeds)}` : ''
              }</div>
              ${aee?.learningProfile ? `<div><strong>Perfil de Aprendizagem:</strong> ${escapeHtml(aee.learningProfile)}</div>` : ''}
              ${aee?.adaptations ? `<div><strong>Adaptações:</strong> ${escapeHtml(aee.adaptations)}</div>` : ''}
              ${aee?.allergies ? `<div><strong>Alergias:</strong> ${escapeHtml(aee.allergies)}</div>` : ''}
              ${aee?.medications ? `<div><strong>Medicações:</strong> ${escapeHtml(aee.medications)}</div>` : ''}
              ${aee?.emergencyContact ? `<div><strong>Contato de Emergência:</strong> ${escapeHtml(aee.emergencyContact)}</div>` : ''}
            </div>
          </section>`
        : ''
    }

    ${
      student.generalObservations
        ? `<section class="section">
            <h2 class="sec-title">Observações Gerais</h2>
            <div class="info-cell"><div class="cell-val">${escapeHtml(student.generalObservations)}</div></div>
          </section>`
        : ''
    }

    ${transferHtml}

    <section>
      <h2 class="sec-title">Linha do Tempo Pedagógica (${activeTimeline.length} registros)</h2>
      ${timelineHtml}
    </section>

    <div class="signatures">
      <div><div class="sig-line"><strong>${escapeHtml(teacher.name)}</strong><br />Emitente / Docente</div></div>
      <div><div class="sig-line"><strong>Coordenação Pedagógica</strong><br />Visto Escolar</div></div>
      <div><div class="sig-line"><strong>${escapeHtml(student.responsibles?.[0]?.name || 'Responsável Legal')}</strong><br />Ciência da Família</div></div>
    </div>

    <footer class="footer">
      <span>EduGestor IA • Prontuário Escolar Permanente</span>
      <span>ID: ${escapeHtml(student.id)} • ${escapeHtml(nowStr)}</span>
    </footer>
  </main>
</body>
</html>`;

  return openHtmlInNewTabAndPrint(html, docTitle, 'prontuario-container');
}

/**
 * Legacy DOM container fallback (used only if pop-ups are blocked or for raw element reports).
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
  student,
  teacher,
  className = 'p-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer flex items-center space-x-1.5',
  id,
  showText = false,
  buttonText = 'Imprimir Relatório'
}) => {
  const handlePrint = () => {
    if (student && teacher) {
      printStudentDossierInNewTab(student, teacher);
      return;
    }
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
