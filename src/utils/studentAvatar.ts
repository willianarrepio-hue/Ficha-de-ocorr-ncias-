import { Student } from '../types';
import { calculateStudentDropoutRisk } from './pedagogicalIntelligence';

export type StudentNeonStatusLevel = 'ok' | 'attention' | 'critical' | 'inactive';

export interface StudentNeonStatus {
  level: StudentNeonStatusLevel;
  label: string;
  shortLabel: string;
  description: string;
  ringClassName: string;
  badgeClassName: string;
  dotClassName: string;
}

export function getStudentInitials(name?: string): string {
  const cleaned = String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'AL';
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

export function getStudentNeonStatus(student: Student): StudentNeonStatus {
  if (student.status === 'archived' || student.status === 'transferred_school') {
    const isTransferred = student.status === 'transferred_school';
    return {
      level: 'inactive',
      label: isTransferred ? 'Transferido de Escola' : 'Matrícula Arquivada',
      shortLabel: isTransferred ? 'Transferido' : 'Arquivado',
      description: isTransferred
        ? `Transferido${student.destinationSchool ? ` para ${student.destinationSchool}` : ''}`
        : 'Registro histórico arquivado',
      ringClassName:
        'border-2 border-slate-400/75 dark:border-slate-600 ring-1 ring-slate-300/40 dark:ring-slate-700/60',
      badgeClassName:
        'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      dotClassName: 'bg-slate-400 dark:bg-slate-500',
    };
  }

  const risk = calculateStudentDropoutRisk(student);
  const attendance =
    typeof student.attendanceRate === 'number' && !Number.isNaN(student.attendanceRate)
      ? student.attendanceRate
      : 100;
  const platformStatus = student.platformStatus;

  if (risk.level === 'high' || attendance < 75 || platformStatus === 'nao') {
    const reasons: string[] = [];
    if (risk.level === 'high') reasons.push('Risco alto de busca ativa');
    if (attendance < 75) reasons.push(`Frequência ${attendance}% (< 75%)`);
    if (platformStatus === 'nao') reasons.push('Sem acesso às plataformas');
    return {
      level: 'critical',
      label: 'Crítico / Busca Ativa',
      shortLabel: 'Crítico',
      description: reasons.join(' • ') || 'Requer busca ativa imediata',
      ringClassName:
        'border-2 border-rose-500 dark:border-rose-400 ring-2 ring-rose-500/45 dark:ring-rose-400/55 shadow-[0_0_12px_rgba(244,63,94,0.65)] dark:shadow-[0_0_14px_rgba(251,113,133,0.78)]',
      badgeClassName:
        'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
      dotClassName: 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.85)]',
    };
  }

  if (risk.level === 'medium' || attendance < 85 || platformStatus === 'parcial' || !platformStatus) {
    const reasons: string[] = [];
    if (risk.level === 'medium') reasons.push('Risco moderado de evasão');
    if (attendance < 85) reasons.push(`Frequência ${attendance}% (abaixo de 85%)`);
    if (platformStatus === 'parcial') reasons.push('Plataformas parciais');
    else if (!platformStatus) reasons.push('Plataformas não registradas');
    return {
      level: 'attention',
      label: 'Em Atenção / Pendência',
      shortLabel: 'Atenção',
      description: reasons.join(' • ') || 'Acompanhar evolução pedagógica',
      ringClassName:
        'border-2 border-amber-400 dark:border-amber-400 ring-2 ring-amber-400/45 dark:ring-amber-400/55 shadow-[0_0_12px_rgba(245,158,11,0.6)] dark:shadow-[0_0_14px_rgba(251,191,36,0.72)]',
      badgeClassName:
        'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70',
      dotClassName: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]',
    };
  }

  return {
    level: 'ok',
    label: 'Em Dia (Plataformas + Frequência)',
    shortLabel: 'Em Dia',
    description: `Plataformas em dia • Frequência ${attendance}% • Baixo risco`,
    ringClassName:
      'border-2 border-emerald-500 dark:border-emerald-400 ring-2 ring-emerald-500/45 dark:ring-emerald-400/55 shadow-[0_0_12px_rgba(16,185,129,0.65)] dark:shadow-[0_0_14px_rgba(52,211,153,0.78)]',
    badgeClassName:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70',
    dotClassName: 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.85)]',
  };
}

function renderCroppedCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  targetSize: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Não foi possível inicializar o processador de imagem no navegador.');
  }

  const side = Math.min(width, height);
  const sx = Math.max(0, Math.floor((width - side) / 2));
  const sy = Math.max(0, Math.floor((height - side) / 2));

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, side, side, 0, 0, targetSize, targetSize);
  return canvas;
}

function encodeCanvasToBoundedDataUrl(canvas: HTMLCanvasElement, maxLength: number): string {
  const webpCandidates = [0.8, 0.68, 0.55, 0.42];
  for (const q of webpCandidates) {
    const out = canvas.toDataURL('image/webp', q);
    if (out.startsWith('data:image/webp;base64,') && out.length <= maxLength) {
      return out;
    }
  }

  const jpegCandidates = [0.78, 0.65, 0.52, 0.4];
  for (const q of jpegCandidates) {
    const out = canvas.toDataURL('image/jpeg', q);
    if (out.startsWith('data:image/jpeg;base64,') && out.length <= maxLength) {
      return out;
    }
  }

  return canvas.toDataURL('image/jpeg', 0.35);
}

export async function compressStudentAvatarImage(file: File): Promise<string> {
  if (!file || file.size === 0) {
    throw new Error('Arquivo de imagem vazio ou inválido.');
  }

  const isSupportedExt = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
  if (file.type && !file.type.startsWith('image/') && !isSupportedExt) {
    throw new Error('Selecione um arquivo de imagem válido (JPG, PNG ou WebP).');
  }

  const MAX_DATA_URL_CHARS = 75000;

  let source: CanvasImageSource | null = null;
  let width = 0;
  let height = 0;
  let bitmapToClose: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        bitmapToClose = bitmap;
        source = bitmap;
        width = bitmap.width;
        height = bitmap.height;
      } catch {
        // Fallback to HTMLImageElement below
      }
    }

    if (!source) {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Não foi possível abrir esta imagem.'));
        el.src = objectUrl!;
      });
      source = img;
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
    }

    if (!width || !height) {
      throw new Error('Dimensões inválidas da imagem selecionada.');
    }

    const canvas256 = renderCroppedCanvas(source, width, height, 256);
    let dataUrl = encodeCanvasToBoundedDataUrl(canvas256, MAX_DATA_URL_CHARS);

    if (dataUrl.length > MAX_DATA_URL_CHARS) {
      const canvas192 = renderCroppedCanvas(source, width, height, 192);
      dataUrl = encodeCanvasToBoundedDataUrl(canvas192, MAX_DATA_URL_CHARS);
    }

    if (dataUrl.length > 88000) {
      throw new Error('A imagem escolhida ainda ficou muito pesada após compressão. Tente outra foto.');
    }

    return dataUrl;
  } catch (err: any) {
    throw new Error(
      err?.message || 'Não foi possível processar esta imagem. Escolha uma foto JPG, PNG ou WebP válida.'
    );
  } finally {
    if (bitmapToClose) {
      try {
        bitmapToClose.close();
      } catch {
        // ignore
      }
    }
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
  }
}
