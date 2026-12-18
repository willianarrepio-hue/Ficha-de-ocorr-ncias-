import { Student, StudentTransferRecord, Teacher, TimelineEvent } from '../types';
import { areSameTurma, belongsToSchool, canonicalizeSchoolName } from './schoolDirectory';

export type SedSituationCategory = 'ativo' | 'transferido' | 'nao_comparecimento';

export interface ParsedSedRow {
  rowIndex: number;
  callNumber?: number;
  name: string;
  raRaw: string;
  digRa: string;
  formattedRa: string;
  raMatchKeys: string[];
  birthDate: string; // YYYY-MM-DD
  birthDateBr: string; // DD/MM/YYYY
  microsoftEmail?: string;
  googleEmail?: string;
  sedSituation: string;
  situationCategory: SedSituationCategory;
}

export interface DuplicateResolutionInfo {
  formattedRa: string;
  name: string;
  keptRowIndex: number;
  keptCallNumber?: number;
  keptSituation: string;
  supersededRowIndex: number;
  supersededCallNumber?: number;
  supersededSituation: string;
}

export interface SedCsvParseResult {
  rows: ParsedSedRow[];
  duplicatesResolved: DuplicateResolutionInfo[];
  schoolYear?: string;
  exportedAt?: string;
  totalRawRows: number;
  skippedInvalidRows: number;
}

export type ReconciliationActionKind =
  | 'new_active'
  | 'new_nao_comparecimento'
  | 'new_transferred'
  | 'update_active'
  | 'alert_nao_comparecimento'
  | 'reactivated'
  | 'promocao_serie'
  | 'remanejamento'
  | 'transferred_out'
  | 'unchanged';

export interface ReconciliationItem {
  key: string;
  kind: ReconciliationActionKind;
  csvRow: ParsedSedRow;
  existingStudent?: Student;
  changesSummary: string[];
  nextStudentPreview: Student;
}

export interface MissingFromCsvStudent {
  student: Student;
  archiveByDefault: boolean;
}

export interface SedReconcileOptions {
  targetSchoolYear?: string;
  recordTimelineMilestone?: boolean;
  targetSchoolName?: string;
}

export interface SedReconciliationSummary {
  turmaName: string;
  targetSchoolYear?: string;
  targetSchoolName?: string;
  items: ReconciliationItem[];
  missingFromCsv: MissingFromCsvStudent[];
  counts: {
    newActive: number;
    newNaoComparecimento: number;
    newTransferred: number;
    updated: number;
    naoComparecimentoAlerts: number;
    reactivated: number;
    promocoesSerie: number;
    remanejamentos: number;
    transferredOut: number;
    unchanged: number;
    missingCount: number;
  };
}

export function canImportSedRoster(teacher?: Teacher | null): boolean {
  if (!teacher) return false;
  const emailLower = teacher.email?.toLowerCase().trim() || '';
  return (
    teacher.role === 'coordenador' ||
    teacher.role === 'vice-diretor' ||
    teacher.role === 'diretor' ||
    teacher.role === 'admin-geral' ||
    teacher.role === 'super-admin' ||
    Boolean(teacher.independentSchool) ||
    emailLower === 'willian.arrepio@gmail.com'
  );
}

export async function decodeSedCsvFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return utf8Text.replace(/^\uFEFF/, '');
  } catch {
    const win1252Text = new TextDecoder('windows-1252').decode(buffer);
    return win1252Text.replace(/^\uFEFF/, '');
  }
}

function normalizeHeaderText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[º°]/g, 'o')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function buildFormattedRa(raRaw: string, digRaw: string): string {
  const cleanRa = raRaw.replace(/\s+/g, '').trim();
  const cleanDig = digRaw.replace(/\s+/g, '').toUpperCase().trim();
  if (!cleanRa) return '';
  if (cleanRa.includes('-')) {
    const [base, existingDig] = cleanRa.split('-');
    const resolvedDig = (cleanDig || existingDig || '').toUpperCase();
    return resolvedDig ? `${base}-${resolvedDig}` : base;
  }
  return cleanDig ? `${cleanRa}-${cleanDig}` : cleanRa;
}

export function buildRaMatchKeys(ra: string, dig?: string): string[] {
  const formatted = buildFormattedRa(ra, dig || '');
  const compact = formatted.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const rawCompact = (ra || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const strippedLeadingZeros = compact.replace(/^0+/, '') || compact;
  const rawStripped = rawCompact.replace(/^0+/, '') || rawCompact;
  return Array.from(new Set([compact, strippedLeadingZeros, rawCompact, rawStripped].filter(Boolean)));
}

export function convertBrDateToIso(brDate: string): string {
  const trimmed = (brDate || '').trim();
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${yyyy}-${mm}-${dd}`;
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    return trimmed;
  }
  return '2014-01-01';
}

export function formatIsoToBrDate(isoDate?: string): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return isoDate;
}

export function classifySedSituation(rawSituation: string): SedSituationCategory {
  const norm = normalizeHeaderText(rawSituation || '');
  if (!norm) {
    return 'ativo';
  }
  if (
    norm.includes('comparecimento') ||
    norm.includes('evasao') ||
    norm.includes('abandon') ||
    norm.includes('ausente')
  ) {
    return 'nao_comparecimento';
  }
  if (
    norm.includes('transfer') ||
    norm.includes('baixa') ||
    norm.includes('remanej') ||
    norm.includes('desist') ||
    norm.includes('conclu') ||
    norm.includes('encerr') ||
    norm.includes('inativo') ||
    norm.includes('cessad')
  ) {
    return 'transferido';
  }
  if (norm === 'ativo' || norm === 'matriculado' || norm.includes('ativo')) {
    return 'ativo';
  }
  return 'ativo';
}

export function isInactiveSedSituation(sedSituation?: string): boolean {
  if (!sedSituation || !sedSituation.trim()) return false;
  return classifySedSituation(sedSituation) !== 'ativo';
}

export function isStudentActiveInTurma(
  student?: Pick<Student, 'status' | 'sedSituation'> | null
): boolean {
  if (!student) return false;
  if (student.status === 'archived' || student.status === 'transferred_school') {
    return false;
  }
  if (isInactiveSedSituation(student.sedSituation)) {
    return false;
  }
  return true;
}

function getSituationPriority(category: SedSituationCategory): number {
  switch (category) {
    case 'ativo':
      return 3;
    case 'nao_comparecimento':
      return 2;
    case 'transferido':
      return 1;
  }
}

export function parseSedCsvText(csvText: string): SedCsvParseResult {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/);

  let delimiter = ';';
  let headerLineIndex = -1;
  let schoolYear: string | undefined;
  let exportedAt: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    if (i === 0 && rawLine.toLowerCase().startsWith('alunos')) {
      const firstParts = rawLine.split(';');
      if (firstParts[1]) exportedAt = firstParts[1].trim();
    }
    if (normalizeHeaderText(rawLine).startsWith('ano letivo')) {
      const yearParts = rawLine.split(/[;,]/);
      if (yearParts[1]) schoolYear = yearParts[1].trim();
    }

    const semiCols = splitCsvLine(rawLine, ';').map(normalizeHeaderText);
    const commaCols = splitCsvLine(rawLine, ',').map(normalizeHeaderText);

    const isSemiHeader =
      semiCols.some((c) => c.includes('nome do aluno') || c === 'nome') &&
      semiCols.some((c) => c === 'ra' || c.startsWith('ra'));
    const isCommaHeader =
      commaCols.some((c) => c.includes('nome do aluno') || c === 'nome') &&
      commaCols.some((c) => c === 'ra' || c.startsWith('ra'));

    if (isSemiHeader) {
      delimiter = ';';
      headerLineIndex = i;
      break;
    }
    if (isCommaHeader) {
      delimiter = ',';
      headerLineIndex = i;
      break;
    }
  }

  if (headerLineIndex === -1) {
    throw new Error(
      'Cabeçalho oficial da SED não encontrado. Verifique se o arquivo CSV contém as colunas "Nome do Aluno", "RA" e "Situação do Aluno".'
    );
  }

  const headerCols = splitCsvLine(lines[headerLineIndex], delimiter).map(normalizeHeaderText);
  const findCol = (predicates: ((h: string) => boolean)[]): number => {
    for (const pred of predicates) {
      const idx = headerCols.findIndex(pred);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const idxCall = findCol([
    (h) => h.includes('chamada'),
    (h) => h === 'no' || h === 'n' || h === 'numero',
  ]);
  const idxName = findCol([(h) => h.includes('nome do aluno'), (h) => h === 'nome' || h === 'aluno']);
  const idxRa = findCol([(h) => h === 'ra']);
  const idxDig = findCol([(h) => h.includes('dig'), (h) => h === 'dv']);
  const idxBirth = findCol([(h) => h.includes('nascimento'), (h) => h.includes('data nasc')]);
  const idxMsEmail = findCol([(h) => h.includes('microsoft')]);
  const idxGoogleEmail = findCol([(h) => h.includes('google')]);
  const idxSituation = findCol([(h) => h.includes('situacao')]);

  if (idxName === -1 || idxRa === -1) {
    throw new Error('Colunas obrigatórias "Nome do Aluno" ou "RA" ausentes no CSV.');
  }

  const parsedRaw: ParsedSedRow[] = [];
  let skippedInvalidRows = 0;

  for (let i = headerLineIndex + 1; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    const cols = splitCsvLine(rawLine, delimiter);
    const name = (cols[idxName] || '').replace(/\s+/g, ' ').trim();
    const raRaw = (cols[idxRa] || '').trim();
    if (!name || !raRaw) {
      skippedInvalidRows++;
      continue;
    }

    const digRa = idxDig >= 0 ? (cols[idxDig] || '').trim() : '';
    const callRaw = idxCall >= 0 ? (cols[idxCall] || '').trim() : '';
    const callParsed = callRaw ? Number.parseInt(callRaw, 10) : NaN;
    const callNumber = Number.isFinite(callParsed) && callParsed >= 0 && callParsed <= 999 ? callParsed : undefined;

    const birthDateBr = idxBirth >= 0 ? (cols[idxBirth] || '').trim() : '';
    const birthDate = convertBrDateToIso(birthDateBr);
    const microsoftEmail = idxMsEmail >= 0 ? (cols[idxMsEmail] || '').trim() || undefined : undefined;
    const googleEmail = idxGoogleEmail >= 0 ? (cols[idxGoogleEmail] || '').trim() || undefined : undefined;
    const sedSituation = idxSituation >= 0 ? (cols[idxSituation] || '').trim() || 'Ativo' : 'Ativo';
    const situationCategory = classifySedSituation(sedSituation);

    const formattedRa = buildFormattedRa(raRaw, digRa);
    const raMatchKeys = buildRaMatchKeys(raRaw, digRa);

    parsedRaw.push({
      rowIndex: i + 1,
      callNumber,
      name: name.slice(0, 150),
      raRaw,
      digRa,
      formattedRa: formattedRa.slice(0, 64),
      raMatchKeys,
      birthDate,
      birthDateBr: birthDateBr || formatIsoToBrDate(birthDate),
      microsoftEmail: microsoftEmail?.slice(0, 254),
      googleEmail: googleEmail?.slice(0, 254),
      sedSituation: sedSituation.slice(0, 80),
      situationCategory,
    });
  }

  if (parsedRaw.length === 0) {
    throw new Error('Nenhum registro válido de estudante foi encontrado após o cabeçalho da SED.');
  }

  // Deduplicate duplicate RAs inside the same CSV (e.g., remanejamento/reativação no mesmo arquivo)
  const byRaKey = new Map<string, ParsedSedRow>();
  const duplicatesResolved: DuplicateResolutionInfo[] = [];

  for (const row of parsedRaw) {
    const primaryKey = row.raMatchKeys[0] || row.formattedRa.toLowerCase();
    const existing = byRaKey.get(primaryKey);
    if (!existing) {
      byRaKey.set(primaryKey, row);
      continue;
    }

    const newPrio = getSituationPriority(row.situationCategory);
    const oldPrio = getSituationPriority(existing.situationCategory);
    const shouldReplace =
      newPrio > oldPrio ||
      (newPrio === oldPrio && (row.callNumber ?? 0) >= (existing.callNumber ?? 0));

    if (shouldReplace) {
      duplicatesResolved.push({
        formattedRa: row.formattedRa,
        name: row.name,
        keptRowIndex: row.rowIndex,
        keptCallNumber: row.callNumber,
        keptSituation: row.sedSituation,
        supersededRowIndex: existing.rowIndex,
        supersededCallNumber: existing.callNumber,
        supersededSituation: existing.sedSituation,
      });
      byRaKey.set(primaryKey, row);
    } else {
      duplicatesResolved.push({
        formattedRa: existing.formattedRa,
        name: existing.name,
        keptRowIndex: existing.rowIndex,
        keptCallNumber: existing.callNumber,
        keptSituation: existing.sedSituation,
        supersededRowIndex: row.rowIndex,
        supersededCallNumber: row.callNumber,
        supersededSituation: row.sedSituation,
      });
    }
  }

  const dedupedRows = Array.from(byRaKey.values()).sort((a, b) => {
    const ca = a.callNumber ?? 9999;
    const cb = b.callNumber ?? 9999;
    if (ca !== cb) return ca - cb;
    return a.name.localeCompare(b.name, 'pt-BR');
  });

  return {
    rows: dedupedRows,
    duplicatesResolved,
    schoolYear,
    exportedAt,
    totalRawRows: parsedRaw.length,
    skippedInvalidRows,
  };
}

function normalizeEmailForCompare(val?: string): string {
  return (val || '').trim().toLowerCase();
}

export function parseGradeProgressionScore(turmaName: string): number | null {
  const norm = normalizeHeaderText(turmaName || '');
  if (!norm) return null;

  const emMatch = /(\d{1,2})\s*(?:o|a)?\s*(?:serie\s*)?(?:em|medio|m\b)/.exec(norm);
  if (emMatch) {
    const num = Number.parseInt(emMatch[1], 10);
    if (num >= 1 && num <= 4) return 9 + num;
  }

  const termoMatch = /(\d{1,2})\s*(?:o|a)?\s*termo/.exec(norm);
  if (termoMatch) {
    const num = Number.parseInt(termoMatch[1], 10);
    if (num >= 1 && num <= 8) return 20 + num;
  }

  const leadingMatch = /^(\d{1,2})/.exec(norm);
  if (leadingMatch) {
    const num = Number.parseInt(leadingMatch[1], 10);
    if (num >= 1 && num <= 9) return num;
  }

  return null;
}

export function reconcileSedRoster(
  parsedRows: ParsedSedRow[],
  existingStudents: Student[],
  targetTurmaName: string,
  actor: Teacher,
  options?: SedReconcileOptions
): SedReconciliationSummary {
  const normalizedTurma = targetTurmaName.trim();
  const targetSchoolYear = options?.targetSchoolYear?.trim() || undefined;
  const recordTimelineMilestone = Boolean(options?.recordTimelineMilestone);
  const resolvedSchoolName =
    canonicalizeSchoolName(options?.targetSchoolName || actor.school?.name || 'E.E. Professor Alcides dos Santos') ||
    'E.E. Professor Alcides dos Santos';
  const isStudentInTargetSchool = (st: Student) => belongsToSchool(st.schoolName, resolvedSchoolName);
  const raLookup = new Map<string, Student>();

  // Prioritize same-school students first so multi-school admins don't cross-match identical RAs from other units
  const orderedStudents = [...existingStudents].sort((a, b) => {
    const aSame = isStudentInTargetSchool(a) ? 0 : 1;
    const bSame = isStudentInTargetSchool(b) ? 0 : 1;
    return aSame - bSame;
  });

  for (const st of orderedStudents) {
    const keys = buildRaMatchKeys(st.ra);
    for (const k of keys) {
      if (!raLookup.has(k)) {
        raLookup.set(k, st);
      }
    }
  }

  const matchedStudentIds = new Set<string>();
  const items: ReconciliationItem[] = [];
  const nowIso = new Date().toISOString();
  const todayDate = nowIso.split('T')[0];
  const nowTime = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;

  const counts = {
    newActive: 0,
    newNaoComparecimento: 0,
    newTransferred: 0,
    updated: 0,
    naoComparecimentoAlerts: 0,
    reactivated: 0,
    promocoesSerie: 0,
    remanejamentos: 0,
    transferredOut: 0,
    unchanged: 0,
    missingCount: 0,
  };

  for (const row of parsedRows) {
    let matched: Student | undefined;
    for (const k of row.raMatchKeys) {
      const found = raLookup.get(k);
      if (found) {
        matched = found;
        break;
      }
    }

    if (!matched) {
      // Brand new student record
      const alnumRa = row.formattedRa.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      const deterministicId = `st_sed_${alnumRa || Date.now()}`.slice(0, 128);
      const isTransfer = row.situationCategory === 'transferido';
      const isNaoComp = row.situationCategory === 'nao_comparecimento';
      const isInactive = isTransfer || isNaoComp;

      const newStudent: Student = {
        id: deterministicId,
        ra: row.formattedRa,
        name: row.name,
        turma: normalizedTurma,
        birthDate: row.birthDate,
        photoUrl: '',
        responsibles: [],
        metrics: {
          alura: 0,
          leiaSp: 0,
          tarefaSp: 0,
          matific: 0,
          speak: 0,
          redacaoPaulista: 0,
        },
        platformStatus: 'parcial',
        attendanceRate: isNaoComp ? 65 : 100,
        timeline: [],
        status: isTransfer ? 'transferred_school' : isNaoComp ? 'archived' : 'active',
        archivedAt: isInactive ? nowIso : undefined,
        archivedReason: isInactive ? `Importado da SED como "${row.sedSituation}".` : undefined,
        schoolName: resolvedSchoolName,
        callNumber: row.callNumber,
        microsoftEmail: row.microsoftEmail,
        googleEmail: row.googleEmail,
        sedSituation: row.sedSituation,
      };

      const kind: ReconciliationActionKind = isTransfer
        ? 'new_transferred'
        : isNaoComp
          ? 'new_nao_comparecimento'
          : 'new_active';

      if (kind === 'new_active') counts.newActive++;
      if (kind === 'new_nao_comparecimento') counts.newNaoComparecimento++;
      if (kind === 'new_transferred') counts.newTransferred++;

      items.push({
        key: deterministicId,
        kind,
        csvRow: row,
        changesSummary: isInactive
          ? [
              `Encaminhado ao Arquivo Permanente (${normalizedTurma})`,
              `Situação SED: ${row.sedSituation} (fora da lista ativa)`,
              ...(row.callNumber !== undefined ? [`Nº ${row.callNumber}`] : []),
            ]
          : [
              `Novo cadastro na turma ${normalizedTurma}`,
              `Situação SED: ${row.sedSituation}`,
              ...(row.callNumber !== undefined ? [`Nº ${row.callNumber}`] : []),
            ],
        nextStudentPreview: newStudent,
      });
      continue;
    }

    matchedStudentIds.add(matched.id);

    const wasArchived = matched.status === 'archived' || matched.status === 'transferred_school';
    const wasDifferentTurma = !areSameTurma(matched.turma, normalizedTurma);
    const targetIsTransfer = row.situationCategory === 'transferido';
    const targetIsNaoComp = row.situationCategory === 'nao_comparecimento';
    const targetIsInactive = targetIsTransfer || targetIsNaoComp;
    const nextStatus: Student['status'] = targetIsTransfer
      ? 'transferred_school'
      : targetIsNaoComp
        ? 'archived'
        : 'active';

    const changesSummary: string[] = [];

    if (matched.name !== row.name) {
      changesSummary.push(`Nome: ${matched.name} -> ${row.name}`);
    }
    if (matched.ra !== row.formattedRa) {
      changesSummary.push(`RA: ${matched.ra} -> ${row.formattedRa}`);
    }
    if (row.birthDate && matched.birthDate !== row.birthDate) {
      changesSummary.push(`Nascimento: ${formatIsoToBrDate(matched.birthDate)} -> ${row.birthDateBr}`);
    }
    if (row.callNumber !== undefined && matched.callNumber !== row.callNumber) {
      changesSummary.push(
        `Nº chamada: ${matched.callNumber !== undefined ? matched.callNumber : '—'} -> ${row.callNumber}`
      );
    }
    if (
      row.microsoftEmail &&
      normalizeEmailForCompare(matched.microsoftEmail) !== normalizeEmailForCompare(row.microsoftEmail)
    ) {
      changesSummary.push('E-mail Microsoft atualizado');
    }
    if (
      row.googleEmail &&
      normalizeEmailForCompare(matched.googleEmail) !== normalizeEmailForCompare(row.googleEmail)
    ) {
      changesSummary.push('E-mail Google atualizado');
    }
    if ((matched.sedSituation || 'Ativo') !== row.sedSituation) {
      changesSummary.push(`Situação SED: ${matched.sedSituation || 'Ativo'} -> ${row.sedSituation}`);
    }

    const nextTransferHistory: StudentTransferRecord[] = [...(matched.transferHistory || [])];
    const nextTimeline: TimelineEvent[] = [...(matched.timeline || [])];
    let kind: ReconciliationActionKind = 'unchanged';
    const yearSuffix = targetSchoolYear ? ` (${targetSchoolYear})` : '';

    if (targetIsInactive) {
      if (!wasArchived) {
        kind = targetIsTransfer ? 'transferred_out' : 'alert_nao_comparecimento';
        changesSummary.push(`Movido para Arquivo Permanente (${row.sedSituation})`);
        nextTransferHistory.unshift({
          id: `tr_sed_${Date.now()}_${matched.id.slice(-6)}`,
          date: todayDate,
          type: 'transferencia_escola',
          fromTurma: matched.turma,
          schoolYear: targetSchoolYear,
          justification: `Atualização via lista CSV da SED${yearSuffix}: ${row.sedSituation}. Histórico integral preservado.`,
          processedBy: actor.name,
          processedById: actor.id,
        });
      } else {
        if (wasDifferentTurma) {
          changesSummary.push(`Turma de origem atualizada (${matched.turma} -> ${normalizedTurma})`);
        }
        if (wasDifferentTurma || matched.status !== nextStatus) {
          kind = targetIsTransfer ? 'transferred_out' : 'alert_nao_comparecimento';
        }
      }
    } else if (wasArchived) {
      kind = 'reactivated';
      changesSummary.push(`Matrícula reativada na turma ${normalizedTurma}${yearSuffix} (histórico preservado)`);
      nextTransferHistory.unshift({
        id: `tr_sed_${Date.now()}_${matched.id.slice(-6)}`,
        date: todayDate,
        type: 'reativacao',
        fromTurma: matched.turma,
        toTurma: normalizedTurma,
        schoolYear: targetSchoolYear,
        justification: `Retorno/reativação identificado na importação CSV da SED${yearSuffix} (${row.sedSituation}).`,
        processedBy: actor.name,
        processedById: actor.id,
      });
    } else if (wasDifferentTurma) {
      const fromScore = parseGradeProgressionScore(matched.turma);
      const toScore = parseGradeProgressionScore(normalizedTurma);
      const isGradePromotion = fromScore !== null && toScore !== null && toScore > fromScore;

      if (isGradePromotion) {
        kind = 'promocao_serie';
        changesSummary.push(`Promovido de série/turma: ${matched.turma} -> ${normalizedTurma}${yearSuffix}`);
        nextTransferHistory.unshift({
          id: `tr_sed_${Date.now()}_${matched.id.slice(-6)}`,
          date: todayDate,
          type: 'promocao_serie',
          fromTurma: matched.turma,
          toTurma: normalizedTurma,
          schoolYear: targetSchoolYear,
          justification: `Promoção de ano/série via planilha CSV da SED${yearSuffix} (${row.sedSituation}). Histórico anterior preservado.`,
          processedBy: actor.name,
          processedById: actor.id,
        });
        if (recordTimelineMilestone) {
          nextTimeline.unshift({
            id: `ev_sed_prom_${Date.now()}_${matched.id.slice(-6)}`,
            date: todayDate,
            time: nowTime,
            category: 'Intervenção',
            eventType: 'registro_diario',
            schoolYear: targetSchoolYear,
            text: `[PROMOÇÃO DE SÉRIE] Estudante avançou de ${matched.turma} para ${normalizedTurma}${yearSuffix} via importação oficial da SED. Prontuário histórico preservado.`,
            pedagogicalJustification: `Encaminhamento automático de virada de ano homologado por ${actor.name}.`,
            createdBy: actor.name,
            createdById: actor.id,
            createdAt: nowIso,
          });
        }
      } else {
        kind = 'remanejamento';
        changesSummary.push(`Remanejado / reenturmado: ${matched.turma} -> ${normalizedTurma}${yearSuffix}`);
        nextTransferHistory.unshift({
          id: `tr_sed_${Date.now()}_${matched.id.slice(-6)}`,
          date: todayDate,
          type: 'remanejamento_turma',
          fromTurma: matched.turma,
          toTurma: normalizedTurma,
          schoolYear: targetSchoolYear,
          justification: `Alteração/reenturmação de turma detectada na importação CSV da SED${yearSuffix} (${row.sedSituation}).`,
          processedBy: actor.name,
          processedById: actor.id,
        });
        if (recordTimelineMilestone) {
          nextTimeline.unshift({
            id: `ev_sed_rem_${Date.now()}_${matched.id.slice(-6)}`,
            date: todayDate,
            time: nowTime,
            category: 'Intervenção',
            eventType: 'registro_diario',
            schoolYear: targetSchoolYear,
            text: `[REENTURMAÇÃO] Estudante encaminhado de ${matched.turma} para ${normalizedTurma}${yearSuffix} via importação oficial da SED. Prontuário histórico preservado.`,
            pedagogicalJustification: `Reenturmação registrada por ${actor.name}.`,
            createdBy: actor.name,
            createdById: actor.id,
            createdAt: nowIso,
          });
        }
      }
    }

    if (kind === 'unchanged' && targetIsNaoComp && (matched.sedSituation !== row.sedSituation || matched.status !== 'archived')) {
      kind = 'alert_nao_comparecimento';
    } else if (kind === 'unchanged' && changesSummary.length > 0) {
      kind = targetIsTransfer ? 'transferred_out' : targetIsNaoComp ? 'alert_nao_comparecimento' : 'update_active';
    }

    // Preserve ALL existing pedagogical data (timeline, responsibles, specialNeeds, notes, metrics, platformStatus)
    const nextStudent: Student = {
      ...matched,
      ra: row.formattedRa,
      name: row.name,
      turma: normalizedTurma,
      birthDate: row.birthDate || matched.birthDate,
      schoolName: canonicalizeSchoolName(resolvedSchoolName || matched.schoolName || actor.school?.name) || 'E.E. Professor Alcides dos Santos',
      callNumber: row.callNumber !== undefined ? row.callNumber : matched.callNumber,
      microsoftEmail: row.microsoftEmail || matched.microsoftEmail,
      googleEmail: row.googleEmail || matched.googleEmail,
      sedSituation: row.sedSituation,
      status: nextStatus,
      archivedAt: targetIsInactive ? matched.archivedAt || nowIso : undefined,
      archivedReason: targetIsInactive
        ? matched.archivedReason || `Importado da SED como "${row.sedSituation}".`
        : undefined,
      transferHistory: nextTransferHistory.length > 0 ? nextTransferHistory.slice(0, 50) : undefined,
      timeline: nextTimeline,
      updatedAt: nowIso,
    };

    if (kind === 'update_active') counts.updated++;
    if (kind === 'alert_nao_comparecimento') counts.naoComparecimentoAlerts++;
    if (kind === 'reactivated') counts.reactivated++;
    if (kind === 'promocao_serie') counts.promocoesSerie++;
    if (kind === 'remanejamento') counts.remanejamentos++;
    if (kind === 'transferred_out') counts.transferredOut++;
    if (kind === 'unchanged') counts.unchanged++;

    items.push({
      key: matched.id,
      kind,
      csvRow: row,
      existingStudent: matched,
      changesSummary,
      nextStudentPreview: nextStudent,
    });
  }

  // Detect students currently active in targetTurmaName + targetSchoolName that did NOT appear in the CSV
  const missingFromCsv: MissingFromCsvStudent[] = existingStudents
    .filter(
      (st) =>
        areSameTurma(st.turma, normalizedTurma) &&
        isStudentInTargetSchool(st) &&
        isStudentActiveInTurma(st) &&
        !matchedStudentIds.has(st.id)
    )
    .sort((a, b) => (a.callNumber ?? 9999) - (b.callNumber ?? 9999) || a.name.localeCompare(b.name, 'pt-BR'))
    .map((st) => ({
      student: st,
      archiveByDefault: false,
    }));

  counts.missingCount = missingFromCsv.length;

  return {
    turmaName: normalizedTurma,
    targetSchoolYear,
    targetSchoolName: resolvedSchoolName,
    items,
    missingFromCsv,
    counts,
  };
}

export function applySedReconciliation(
  summary: SedReconciliationSummary,
  existingStudents: Student[],
  archiveStudentIds: Set<string>,
  actor: Teacher
): {
  nextStudents: Student[];
  changedStudents: Student[];
  archivedMissingCount: number;
  appliedUpdatesCount: number;
} {
  const updatedById = new Map<string, Student>();
  const changedStudents: Student[] = [];
  const nowIso = new Date().toISOString();
  const todayDate = nowIso.split('T')[0];

  for (const item of summary.items) {
    if (item.kind === 'unchanged') {
      continue;
    }
    updatedById.set(item.nextStudentPreview.id, item.nextStudentPreview);
    changedStudents.push(item.nextStudentPreview);
  }

  let archivedMissingCount = 0;
  for (const missing of summary.missingFromCsv) {
    if (!archiveStudentIds.has(missing.student.id)) continue;
    const prev = missing.student;
    const transferEntry: StudentTransferRecord = {
      id: `tr_sed_abs_${Date.now()}_${prev.id.slice(-6)}`,
      date: todayDate,
      type: 'transferencia_escola',
      fromTurma: prev.turma,
      justification: `Arquivado após conferência do reenvio CSV da SED (${summary.turmaName}): estudante não consta mais na lista atual.`,
      processedBy: actor.name,
      processedById: actor.id,
    };
    const nextTransferHistory: StudentTransferRecord[] = [
      transferEntry,
      ...(prev.transferHistory || []),
    ].slice(0, 50);

    const archivedStudent: Student = {
      ...prev,
      status: 'archived',
      archivedAt: nowIso,
      archivedReason: `Não consta na lista atualizada da SED (${summary.turmaName}) em ${formatIsoToBrDate(todayDate)}.`,
      sedSituation: 'Ausente da lista SED',
      transferHistory: nextTransferHistory,
      timeline: [...(prev.timeline || [])],
      updatedAt: nowIso,
    };

    updatedById.set(archivedStudent.id, archivedStudent);
    changedStudents.push(archivedStudent);
    archivedMissingCount++;
  }

  const nextStudentsMap = new Map<string, Student>();
  for (const st of existingStudents) {
    nextStudentsMap.set(st.id, updatedById.get(st.id) || st);
  }
  for (const [id, st] of updatedById.entries()) {
    if (!nextStudentsMap.has(id)) {
      nextStudentsMap.set(id, st);
    }
  }

  const nextStudents = Array.from(nextStudentsMap.values()).sort((a, b) => {
    if (a.turma !== b.turma) return a.turma.localeCompare(b.turma, 'pt-BR');
    const ca = a.callNumber ?? 9999;
    const cb = b.callNumber ?? 9999;
    if (ca !== cb) return ca - cb;
    return a.name.localeCompare(b.name, 'pt-BR');
  });

  return {
    nextStudents,
    changedStudents,
    archivedMissingCount,
    appliedUpdatesCount: changedStudents.length,
  };
}
