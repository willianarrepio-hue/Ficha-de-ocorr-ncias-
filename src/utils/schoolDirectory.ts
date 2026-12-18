import { SchoolDirectoryEntry, Student, Teacher, TurmaData } from '../types';

const STORAGE_KEY = 'edugestor_school_directory';
const SYNCED_FLAG_KEY = 'edugestor_school_directory_remote_synced';

export const DEFAULT_SCHOOL_NAME = 'E.E. Professor Alcides dos Santos';

export const BASELINE_SCHOOL_DIRECTORY: SchoolDirectoryEntry[] = [
  {
    id: 'esc_centro_sul_e_e_professor_alcides_dos_santos',
    name: 'E.E. Professor Alcides dos Santos',
    diretoriaEnsino: 'Centro-Sul',
    municipio: 'São Paulo',
  },
  {
    id: 'esc_leste_1_e_e_pei_irene_branco_da_silva',
    name: 'E.E. PEI Irene Branco da Silva',
    diretoriaEnsino: 'Leste 1',
    municipio: 'São Paulo',
  },
];

const LEGACY_DIRETORIA_ALIASES: Record<string, string> = {
  'l,este 1': 'Leste 1',
  'l,este 1 (sao paulo)': 'Leste 1',
  'de l,este 1': 'Leste 1',
  'de l,este 1 (sao paulo)': 'Leste 1',
  'de leste 1': 'Leste 1',
  'de leste 1 (sao paulo)': 'Leste 1',
  'leste 1 (sao paulo)': 'Leste 1',
  'leste 1': 'Leste 1',
  'centro-sul': 'Centro-Sul',
  'centro sul': 'Centro-Sul',
  'de centro-sul': 'Centro-Sul',
  'de centro-sul (sao paulo)': 'Centro-Sul',
  'centro-sul (sao paulo)': 'Centro-Sul',
};

const LEGACY_SCHOOL_ALIASES: Record<string, string> = {
  'e.e. professora irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'e e professora irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'ee professora irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'professora irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'e.e. profa. irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'e.e. profª irene branco da silva pei': 'E.E. PEI Irene Branco da Silva',
  'e.e. pei irene branco da silva': 'E.E. PEI Irene Branco da Silva',
  'e e pei irene branco da silva': 'E.E. PEI Irene Branco da Silva',
  'ee pei irene branco da silva': 'E.E. PEI Irene Branco da Silva',
  'e.e. professor alcides dos santos': 'E.E. Professor Alcides dos Santos',
  'e e professor alcides dos santos': 'E.E. Professor Alcides dos Santos',
  'ee professor alcides dos santos': 'E.E. Professor Alcides dos Santos',
};

/**
 * Canonical school-to-diretoria anchoring rules.
 * Ensures conflicting historical records (e.g. Irene Branco accidentally paired with Centro-Sul)
 * always resolve to their verified institutional Diretoria de Ensino.
 */
const CANONICAL_UNIT_RULES: Record<
  string,
  { name: string; diretoriaEnsino: string; municipio: string }
> = {
  'e.e. pei irene branco da silva': {
    name: 'E.E. PEI Irene Branco da Silva',
    diretoriaEnsino: 'Leste 1',
    municipio: 'São Paulo',
  },
  'e.e. professor alcides dos santos': {
    name: 'E.E. Professor Alcides dos Santos',
    diretoriaEnsino: 'Centro-Sul',
    municipio: 'São Paulo',
  },
};

export function normalizeSchoolText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalizeDiretoriaInput(rawDiretoria?: string): string {
  const raw = String(rawDiretoria || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';

  const directAlias = LEGACY_DIRETORIA_ALIASES[normalizeSchoolText(raw)];
  if (directAlias) return directAlias;

  // Strip redundant "DE " / "D.E. " / "Diretoria de Ensino " prefixes and trailing "(Municipio)"
  let cleaned = raw
    .replace(/^(?:diretoria\s+de\s+ensino|diretoria|d\.?\s*e\.?)\s*[:\-–]?\s*/i, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s*,\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) cleaned = raw;

  const cleanedAlias = LEGACY_DIRETORIA_ALIASES[normalizeSchoolText(cleaned)];
  if (cleanedAlias) return cleanedAlias;

  return cleaned;
}

export function formatDiretoriaLabel(diretoriaEnsino?: string, municipio?: string): string {
  const cleanDir = canonicalizeDiretoriaInput(diretoriaEnsino);
  const cleanMun = String(municipio || '').trim() || 'São Paulo';
  if (!cleanDir) return `DE N/I (${cleanMun})`;
  return `DE ${cleanDir} (${cleanMun})`;
}

export function normalizeLegacySchoolFields(params: {
  name?: string;
  diretoriaEnsino?: string;
  municipio?: string;
}): {
  name: string;
  diretoriaEnsino: string;
  municipio: string;
  changed: boolean;
} {
  const rawName = String(params.name || '').replace(/\s+/g, ' ').trim();
  const rawDir = String(params.diretoriaEnsino || '').replace(/\s+/g, ' ').trim();
  const rawMun = String(params.municipio || '').replace(/\s+/g, ' ').trim() || 'São Paulo';

  const normNameKey = normalizeSchoolText(rawName);
  const canonicalName = LEGACY_SCHOOL_ALIASES[normNameKey] || rawName;
  const canonicalUnit = CANONICAL_UNIT_RULES[normalizeSchoolText(canonicalName)];

  if (canonicalUnit) {
    const changed =
      canonicalUnit.name !== rawName ||
      (rawDir !== '' && canonicalUnit.diretoriaEnsino !== rawDir) ||
      canonicalUnit.municipio !== rawMun;
    return {
      name: canonicalUnit.name,
      diretoriaEnsino: rawDir === '' && !params.diretoriaEnsino ? '' : canonicalUnit.diretoriaEnsino,
      municipio: canonicalUnit.municipio,
      changed,
    };
  }

  const canonicalDir = rawDir ? canonicalizeDiretoriaInput(rawDir) : '';
  const changed = canonicalDir !== rawDir || canonicalName !== rawName;

  return {
    name: canonicalName,
    diretoriaEnsino: canonicalDir,
    municipio: rawMun,
    changed,
  };
}

export function canonicalizeSchoolName(name?: string): string {
  const raw = String(name || '').trim();
  if (!raw) return '';
  return normalizeLegacySchoolFields({ name: raw }).name;
}

export function canonicalizeDiretoriaName(diretoriaEnsino?: string): string {
  const raw = String(diretoriaEnsino || '').trim();
  if (!raw) return '';
  return canonicalizeDiretoriaInput(raw);
}

export function belongsToSchool(
  recordSchoolName: string | undefined,
  targetSchoolName: string | undefined
): boolean {
  const targetCanonical = canonicalizeSchoolName(targetSchoolName);
  if (!targetCanonical) return true;
  const targetNorm = normalizeSchoolText(targetCanonical);
  const recordCanonical = canonicalizeSchoolName(recordSchoolName);
  if (!recordCanonical) {
    return targetNorm === normalizeSchoolText(DEFAULT_SCHOOL_NAME);
  }
  return normalizeSchoolText(recordCanonical) === targetNorm;
}

export function normalizeTurmaText(turma?: string): string {
  return String(turma || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[º°ª]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function areSameTurma(a?: string, b?: string): boolean {
  const normA = normalizeTurmaText(a);
  const normB = normalizeTurmaText(b);
  return Boolean(normA && normB && normA === normB);
}

export function canonicalizeTurmaLabel(turma?: string): string {
  let clean = String(turma || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';

  // Unify masculine degree/ordinal markers (8°C, 8º C -> 8ºC)
  clean = clean.replace(/(\d+)\s*[°º]\s*([A-Za-z])(?![A-Za-z])/g, (_, num: string, letter: string) => `${num}º${letter.toUpperCase()}`);
  clean = clean.replace(/(\d+)\s*[°º]\s*/g, '$1º');

  // Unify feminine ordinal spacing when followed by single section letter (1ª a -> 1ªA)
  clean = clean.replace(/(\d+)\s*ª\s*([A-Za-z])(?![A-Za-z])/g, (_, num: string, letter: string) => `${num}ª${letter.toUpperCase()}`);
  clean = clean.replace(/(\d+)\s*ª\s*/g, '$1ª ');
  clean = clean.replace(/(\d+ª)\s+([A-Z])(?![A-Za-z])/g, '$1$2');

  return clean.replace(/\s+/g, ' ').trim();
}

function parseTurmaSortDescriptor(rawLabel: string): { tier: number; grade: number; rest: string; normalized: string } {
  const clean = canonicalizeTurmaLabel(rawLabel)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const isEja = /\b(?:EJA|TERMO)\b/.test(clean);
  const isEm = !isEja && (/\bEM\b|\bMEDIO\b|\bSERIE\b/.test(clean) || /^[1-4]\s*ª/.test(clean));

  const numMatch = clean.match(/(\d+)/);
  const grade = numMatch ? Number.parseInt(numMatch[1], 10) : 99;

  // Tier 1: Ensino Fundamental (1º..9º), Tier 2: Ensino Médio (1ª..4ª), Tier 3: EJA/Termos, Tier 4: Outros
  const tier = isEja ? 3 : isEm ? 2 : numMatch ? 1 : 4;
  const rest = clean
    .replace(/(\d+)\s*[º°ª]?\s*/, '')
    .replace(/\b(?:SERIE|ANO|ENSINO|MEDIO|FUNDAMENTAL|EM|EF|EJA|TERMO)\b/g, ' ')
    .replace(/[^A-Z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { tier, grade, rest, normalized: clean };
}

export function compareTurmaNames(a: string, b: string): number {
  const pa = parseTurmaSortDescriptor(a);
  const pb = parseTurmaSortDescriptor(b);
  if (pa.tier !== pb.tier) return pa.tier - pb.tier;
  if (pa.grade !== pb.grade) return pa.grade - pb.grade;
  const restCmp = pa.rest.localeCompare(pb.rest, 'pt-BR', { numeric: true, sensitivity: 'base' });
  if (restCmp !== 0) return restCmp;
  return pa.normalized.localeCompare(pb.normalized, 'pt-BR', { numeric: true, sensitivity: 'base' });
}

function scoreTurmaDisplayLabel(label: string): number {
  let score = 0;
  if (label.includes('º')) score += 4;
  else if (label.includes('°')) score += 3;
  if (/^[0-9]+[º°ª][A-Z]/.test(label)) score += 2;
  if (!/\s/.test(label)) score += 1;
  return score;
}

export function dedupeTurmaNames(turmas: string[]): string[] {
  const map = new Map<string, string>();
  for (const item of turmas) {
    const clean = canonicalizeTurmaLabel(item);
    if (!clean) continue;
    const key = normalizeTurmaText(clean);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing || scoreTurmaDisplayLabel(clean) > scoreTurmaDisplayLabel(existing)) {
      map.set(key, clean);
    }
  }
  return Array.from(map.values()).sort(compareTurmaNames);
}

function scoreDisciplineDisplayLabel(label: string): number {
  const upperCount = (label.match(/[A-ZÀ-ÖØ-Ý]/g) || []).length;
  const titleWords = label
    .split(/\s+/)
    .filter((w) => w.length > 2 && /^[A-ZÀ-ÖØ-Ý]/.test(w)).length;
  return titleWords * 10 + upperCount;
}

export function deduplicateTurmaDisciplines(disciplines: string[] = []): string[] {
  const map = new Map<string, string>();
  for (const raw of disciplines) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = normalizeSchoolText(clean);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing || scoreDisciplineDisplayLabel(clean) > scoreDisciplineDisplayLabel(existing)) {
      map.set(key, clean);
    }
  }
  return Array.from(map.values());
}

export function deduplicateTurmaTeacherNames(teachers: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of teachers) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = normalizeSchoolText(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function consolidateDuplicateTurmas(list: TurmaData[]): {
  turmas: TurmaData[];
  duplicateIds: string[];
  mergedWinners: TurmaData[];
  removedAny: boolean;
} {
  const buckets = new Map<string, TurmaData[]>();
  for (const item of list || []) {
    if (!item || !item.name) continue;
    const turmaKey = normalizeTurmaText(item.name);
    if (!turmaKey) continue;
    const canonSchool = canonicalizeSchoolName(item.schoolName) || DEFAULT_SCHOOL_NAME;
    const schoolKey = normalizeSchoolText(canonSchool);
    const status = item.status === 'archived' ? 'archived' : 'active';
    const yearPart = String(item.year || '').trim();
    const bucketKey =
      status === 'active'
        ? `active::${schoolKey}::${turmaKey}`
        : `archived::${schoolKey}::${turmaKey}::${yearPart}`;
    const existing = buckets.get(bucketKey);
    if (existing) existing.push(item);
    else buckets.set(bucketKey, [item]);
  }

  const turmas: TurmaData[] = [];
  const duplicateIds: string[] = [];
  const mergedWinners: TurmaData[] = [];
  let removedAny = false;

  for (const items of buckets.values()) {
    if (items.length === 1) {
      const only = items[0];
      const canonSchool = canonicalizeSchoolName(only.schoolName) || DEFAULT_SCHOOL_NAME;
      const cleanTeachers = deduplicateTurmaTeacherNames(only.teachers || []);
      const cleanDisciplines = deduplicateTurmaDisciplines(only.disciplines || []);
      turmas.push({
        ...only,
        name: canonicalizeTurmaLabel(only.name) || String(only.name || '').trim(),
        schoolName: canonSchool,
        teachers: cleanTeachers,
        disciplines: cleanDisciplines,
      });
      continue;
    }

    removedAny = true;
    const sortedForWinner = [...items].sort((a, b) => {
      const aVirtual = String(a.id || '').startsWith('t_virtual_') ? 1 : 0;
      const bVirtual = String(b.id || '').startsWith('t_virtual_') ? 1 : 0;
      if (aVirtual !== bVirtual) return aVirtual - bVirtual;
      const aScore =
        scoreTurmaDisplayLabel(a.name) * 10 +
        (a.teachers?.length || 0) * 2 +
        (a.disciplines?.length || 0);
      const bScore =
        scoreTurmaDisplayLabel(b.name) * 10 +
        (b.teachers?.length || 0) * 2 +
        (b.disciplines?.length || 0);
      return bScore - aScore;
    });

    const winner = sortedForWinner[0];
    const canonSchool = canonicalizeSchoolName(winner.schoolName) || DEFAULT_SCHOOL_NAME;
    const bestName =
      [...items]
        .map((x) => canonicalizeTurmaLabel(x.name))
        .filter(Boolean)
        .sort((a, b) => scoreTurmaDisplayLabel(b) - scoreTurmaDisplayLabel(a))[0] ||
      canonicalizeTurmaLabel(winner.name) ||
      winner.name;
    const bestYear =
      [...items]
        .map((x) => String(x.year || '').trim())
        .filter(Boolean)
        .sort((a, b) => (Number(b) || 0) - (Number(a) || 0))[0] ||
      winner.year ||
      '2026';
    const earliestCreatedAt =
      [...items]
        .map((x) => String(x.createdAt || '').trim())
        .filter(Boolean)
        .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] ||
      winner.createdAt ||
      new Date().toISOString();

    const mergedTurma: TurmaData = {
      ...winner,
      name: bestName,
      year: bestYear,
      status: winner.status === 'archived' ? 'archived' : 'active',
      schoolName: canonSchool,
      teachers: deduplicateTurmaTeacherNames(items.flatMap((x) => x.teachers || [])),
      disciplines: deduplicateTurmaDisciplines(items.flatMap((x) => x.disciplines || [])),
      createdAt: earliestCreatedAt,
    };

    for (const item of items) {
      if (item.id && item.id !== winner.id && !item.id.startsWith('t_virtual_')) {
        duplicateIds.push(item.id);
      }
    }
    if (!String(winner.id || '').startsWith('t_virtual_')) {
      mergedWinners.push(mergedTurma);
    }
    turmas.push(mergedTurma);
  }

  return { turmas, duplicateIds, mergedWinners, removedAny };
}

export function deduplicateTurmas(list: TurmaData[]): TurmaData[] {
  return consolidateDuplicateTurmas(list).turmas;
}

export function getArchivedOnlyTurmaKeys(
  schoolName?: string,
  isSuperAdmin = false
): Set<string> {
  const activeKeys = new Set<string>();
  const archivedKeys = new Set<string>();
  try {
    const raw = localStorage.getItem('edugestor_turmas');
    if (!raw) return archivedKeys;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return archivedKeys;

    for (const t of parsed) {
      if (!t?.name) continue;
      const sameScope =
        isSuperAdmin || !schoolName || belongsToSchool(t.schoolName, schoolName);
      if (!sameScope) continue;
      const key = normalizeTurmaText(t.name);
      if (!key) continue;
      if (t.status === 'archived') {
        archivedKeys.add(key);
      } else {
        activeKeys.add(key);
      }
    }
  } catch {
    // ignore storage parse failure
  }
  for (const k of activeKeys) {
    archivedKeys.delete(k);
  }
  return archivedKeys;
}

export function teacherHasTurma(
  teacherTurmas: string[] | undefined,
  turmaName: string | undefined
): boolean {
  if (!Array.isArray(teacherTurmas) || !turmaName) return false;
  return teacherTurmas.some((tm) => areSameTurma(tm, turmaName));
}

export function canonicalizeTeacherTurmasForSchool(
  turmas: string[] | undefined,
  knownTurmaLabels: string[] = [],
  schoolName?: string
): string[] {
  if (!Array.isArray(turmas) || turmas.length === 0) return [];
  const labelByKey = new Map<string, string>();
  const registerLabel = (rawLabel: string) => {
    const clean = canonicalizeTurmaLabel(rawLabel);
    if (!clean) return;
    const key = normalizeTurmaText(clean);
    if (!key) return;
    const existing = labelByKey.get(key);
    if (!existing || scoreTurmaDisplayLabel(clean) > scoreTurmaDisplayLabel(existing)) {
      labelByKey.set(key, clean);
    }
  };

  for (const label of knownTurmaLabels) {
    registerLabel(label);
  }

  if (typeof window !== 'undefined') {
    try {
      const rawTurmas = localStorage.getItem('edugestor_turmas');
      if (rawTurmas) {
        const parsed = JSON.parse(rawTurmas);
        if (Array.isArray(parsed)) {
          for (const tm of parsed) {
            if (!tm?.name) continue;
            if (!schoolName || belongsToSchool(tm.schoolName, schoolName)) {
              registerLabel(tm.name);
            }
          }
        }
      }
      const rawStudents = localStorage.getItem('edugestor_students');
      if (rawStudents) {
        const parsed = JSON.parse(rawStudents);
        if (Array.isArray(parsed)) {
          for (const st of parsed) {
            if (!st?.turma) continue;
            if (!schoolName || belongsToSchool(st.schoolName, schoolName)) {
              registerLabel(st.turma);
            }
          }
        }
      }
    } catch {
      // ignore storage read failure
    }
  }

  const mapped = turmas
    .map((tm) => {
      const clean = canonicalizeTurmaLabel(tm);
      if (!clean) return '';
      const key = normalizeTurmaText(clean);
      return (key && labelByKey.get(key)) || clean;
    })
    .filter(Boolean);

  return dedupeTurmaNames(mapped);
}

export function toSchoolSlug(diretoriaEnsino: string, name: string): string {
  const normalized = normalizeLegacySchoolFields({ diretoriaEnsino, name });
  const dirPart = normalizeSchoolText(normalized.diretoriaEnsino)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const namePart = normalizeSchoolText(normalized.name)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 68);
  const slug = `esc_${dirPart || 'de'}_${namePart || 'escola'}`;
  return slug.slice(0, 120);
}

function addEntryToMap(
  map: Map<string, SchoolDirectoryEntry>,
  raw: Partial<SchoolDirectoryEntry> | null | undefined
) {
  const rawName = String(raw?.name || '').trim();
  const rawDir = String(raw?.diretoriaEnsino || '').trim();
  const rawMun = String(raw?.municipio || '').trim() || 'São Paulo';
  if (!rawName || !rawDir) return;

  const normalized = normalizeLegacySchoolFields({
    name: rawName,
    diretoriaEnsino: rawDir,
    municipio: rawMun,
  });

  if (!normalized.name || !normalized.diretoriaEnsino) return;

  const canonicalSlug = toSchoolSlug(normalized.diretoriaEnsino, normalized.name);
  const hasValidRawId = Boolean(raw?.id && /^[a-zA-Z0-9_-]{3,128}$/.test(raw.id));
  const slug = !normalized.changed && hasValidRawId ? String(raw!.id) : canonicalSlug;

  const pairKey = `${normalizeSchoolText(normalized.diretoriaEnsino)}::${normalizeSchoolText(normalized.name)}`;
  let existingKey = map.has(slug) ? slug : undefined;
  if (!existingKey) {
    for (const [k, v] of map.entries()) {
      const vPairKey = `${normalizeSchoolText(v.diretoriaEnsino)}::${normalizeSchoolText(v.name)}`;
      if (vPairKey === pairKey) {
        existingKey = k;
        break;
      }
    }
  }

  if (!existingKey) {
    map.set(slug, {
      id: slug,
      name: normalized.name,
      diretoriaEnsino: normalized.diretoriaEnsino,
      municipio: normalized.municipio,
      createdByUid: raw?.createdByUid,
      createdByEmail: raw?.createdByEmail,
      createdAt: raw?.createdAt || new Date().toISOString(),
    });
  } else {
    const existing = map.get(existingKey)!;
    map.set(existingKey, {
      ...existing,
      name: existing.name || normalized.name,
      diretoriaEnsino: existing.diretoriaEnsino || normalized.diretoriaEnsino,
      municipio: existing.municipio || normalized.municipio,
      createdByUid: existing.createdByUid || raw?.createdByUid,
      createdByEmail: existing.createdByEmail || raw?.createdByEmail,
      createdAt: existing.createdAt || raw?.createdAt,
    });
  }
}

export function findCanonicalSchoolByIdOrName(params: {
  schoolId?: string;
  schoolName?: string;
  diretoriaEnsino?: string;
  catalog?: SchoolDirectoryEntry[];
}): SchoolDirectoryEntry | undefined {
  const catalog = params.catalog && params.catalog.length > 0 ? params.catalog : getSchoolDirectory();
  const cleanName = canonicalizeSchoolName(params.schoolName);
  const cleanDir = canonicalizeDiretoriaInput(params.diretoriaEnsino);
  const normName = normalizeSchoolText(cleanName);
  const normDir = normalizeSchoolText(cleanDir);

  if (normName && CANONICAL_UNIT_RULES[normName]) {
    const rule = CANONICAL_UNIT_RULES[normName];
    const fromCat = catalog.find(
      (e) =>
        normalizeSchoolText(e.name) === normalizeSchoolText(rule.name) &&
        normalizeSchoolText(e.diretoriaEnsino) === normalizeSchoolText(rule.diretoriaEnsino)
    );
    return (
      fromCat || {
        id: toSchoolSlug(rule.diretoriaEnsino, rule.name),
        name: rule.name,
        diretoriaEnsino: rule.diretoriaEnsino,
        municipio: rule.municipio,
      }
    );
  }

  if (params.schoolId) {
    const byId = catalog.find((e) => e.id === params.schoolId);
    if (byId) {
      if (!normName || normalizeSchoolText(byId.name) === normName) {
        return byId;
      }
    }
  }

  if (normName && normDir) {
    const exactPair = catalog.find(
      (e) =>
        normalizeSchoolText(e.diretoriaEnsino) === normDir &&
        normalizeSchoolText(e.name) === normName
    );
    if (exactPair) return exactPair;
  }

  if (normName) {
    const byNameMatches = catalog.filter((e) => normalizeSchoolText(e.name) === normName);
    if (byNameMatches.length === 1) return byNameMatches[0];
    if (byNameMatches.length > 1) {
      return (
        (normDir
          ? byNameMatches.find((e) => normalizeSchoolText(e.diretoriaEnsino) === normDir)
          : undefined) || byNameMatches[0]
      );
    }
  }

  return undefined;
}

export function getSchoolDirectory(): SchoolDirectoryEntry[] {
  const map = new Map<string, SchoolDirectoryEntry>();

  // Always include baseline institutional schools
  for (const base of BASELINE_SCHOOL_DIRECTORY) {
    addEntryToMap(map, base);
  }

  let savedDirHadLegacy = false;
  if (typeof window !== 'undefined') {
    try {
      const savedDir = localStorage.getItem(STORAGE_KEY);
      if (savedDir) {
        const parsed = JSON.parse(savedDir);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.name && item?.diretoriaEnsino) {
              const check = normalizeLegacySchoolFields(item);
              if (check.changed) savedDirHadLegacy = true;
            }
            addEntryToMap(map, item);
          }
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  const sorted = Array.from(map.values()).sort((a, b) =>
    `${a.diretoriaEnsino} ${a.name}`.localeCompare(`${b.diretoriaEnsino} ${b.name}`, 'pt-BR')
  );

  if (savedDirHadLegacy && typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sorted));
    } catch {
      // ignore quota errors
    }
  }

  return sorted;
}

export function saveSchoolDirectory(entries: SchoolDirectoryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    const map = new Map<string, SchoolDirectoryEntry>();
    for (const entry of entries) addEntryToMap(map, entry);
    const clean = Array.from(map.values()).sort((a, b) =>
      `${a.diretoriaEnsino} ${a.name}`.localeCompare(`${b.diretoriaEnsino} ${b.name}`, 'pt-BR')
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('edugestor_school_directory_updated', { detail: clean }));
  } catch {
    // ignore quota errors
  }
}

/**
 * Authoritatively replaces the local catalog with the Firestore /schools catalog
 * (retaining baseline anchors until Firestore seeds them), pruning any stale or
 * merged duplicate entries that previously lived in localStorage.
 */
export function syncSchoolDirectoryFromRemote(remoteEntries: SchoolDirectoryEntry[]): SchoolDirectoryEntry[] {
  const map = new Map<string, SchoolDirectoryEntry>();
  for (const base of BASELINE_SCHOOL_DIRECTORY) {
    addEntryToMap(map, base);
  }
  for (const remote of remoteEntries) {
    addEntryToMap(map, remote);
  }
  const clean = Array.from(map.values()).sort((a, b) =>
    `${a.diretoriaEnsino} ${a.name}`.localeCompare(`${b.diretoriaEnsino} ${b.name}`, 'pt-BR')
  );
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SYNCED_FLAG_KEY, 'true');
    } catch {
      // ignore
    }
  }
  saveSchoolDirectory(clean);
  return clean;
}

export function mergeSchoolDirectoryFromRemote(remoteEntries: SchoolDirectoryEntry[]): SchoolDirectoryEntry[] {
  return syncSchoolDirectoryFromRemote(remoteEntries);
}

export function getUniqueDiretorias(): { diretoriaEnsino: string; municipio: string }[] {
  const entries = getSchoolDirectory();
  const seen = new Map<string, { diretoriaEnsino: string; municipio: string }>();
  for (const e of entries) {
    const key = normalizeSchoolText(e.diretoriaEnsino);
    if (!key) continue;
    if (!seen.has(key)) {
      seen.set(key, { diretoriaEnsino: e.diretoriaEnsino, municipio: e.municipio });
    }
  }
  return Array.from(seen.values()).sort((a, b) =>
    a.diretoriaEnsino.localeCompare(b.diretoriaEnsino, 'pt-BR')
  );
}

export function getSchoolsForDiretoria(diretoriaEnsino: string): SchoolDirectoryEntry[] {
  const normalized = normalizeLegacySchoolFields({ diretoriaEnsino });
  const target = normalizeSchoolText(normalized.diretoriaEnsino);
  if (!target) return [];
  return getSchoolDirectory().filter(
    (entry) => normalizeSchoolText(entry.diretoriaEnsino) === target
  );
}

export function findSchoolInDirectory(
  diretoriaEnsino: string,
  schoolName: string
): SchoolDirectoryEntry | undefined {
  const normalized = normalizeLegacySchoolFields({ diretoriaEnsino, name: schoolName });
  const targetDir = normalizeSchoolText(normalized.diretoriaEnsino);
  const targetName = normalizeSchoolText(normalized.name);
  if (!targetDir || !targetName) return undefined;
  return getSchoolDirectory().find(
    (entry) =>
      normalizeSchoolText(entry.diretoriaEnsino) === targetDir &&
      normalizeSchoolText(entry.name) === targetName
  );
}

export function registerSchoolInDirectory(params: {
  id?: string;
  name: string;
  diretoriaEnsino: string;
  municipio: string;
  createdByUid?: string;
  createdByEmail?: string;
}): SchoolDirectoryEntry {
  const normalized = normalizeLegacySchoolFields(params);
  const existing =
    (params.id ? getSchoolDirectory().find((e) => e.id === params.id) : undefined) ||
    findSchoolInDirectory(normalized.diretoriaEnsino, normalized.name);
  if (existing) return existing;

  const entry: SchoolDirectoryEntry = {
    id: params.id || toSchoolSlug(normalized.diretoriaEnsino, normalized.name),
    name: normalized.name,
    diretoriaEnsino: normalized.diretoriaEnsino,
    municipio: normalized.municipio || 'São Paulo',
    createdByUid: params.createdByUid,
    createdByEmail: params.createdByEmail?.toLowerCase().trim(),
    createdAt: new Date().toISOString(),
  };

  const current = getSchoolDirectory();
  const next = [...current.filter((item) => item.id !== entry.id), entry].sort((a, b) =>
    `${a.diretoriaEnsino} ${a.name}`.localeCompare(`${b.diretoriaEnsino} ${b.name}`, 'pt-BR')
  );
  saveSchoolDirectory(next);
  return entry;
}

export function updateSchoolInDirectory(entry: SchoolDirectoryEntry): void {
  const current = getSchoolDirectory().filter((item) => item.id !== entry.id);
  saveSchoolDirectory([...current, entry]);
}

export function removeSchoolFromDirectory(schoolId: string): void {
  const current = getSchoolDirectory().filter((item) => item.id !== schoolId);
  saveSchoolDirectory(current);
}

/**
 * Applies a catalog rename or consolidation across localStorage rosters, turmas, goals and cached students.
 */
export function applyLocalSchoolCatalogChanges(params: {
  sourceIds: string[];
  sourceNames: string[];
  target: SchoolDirectoryEntry;
  removeSourcesFromCatalog?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  const sourceIdSet = new Set(params.sourceIds.filter(Boolean));
  const sourceNameNormSet = new Set(params.sourceNames.map((n) => normalizeSchoolText(n)).filter(Boolean));
  sourceNameNormSet.add(normalizeSchoolText(params.target.name));

  const matchesSourceTeacher = (t: Teacher): boolean => {
    if (t.schoolId && sourceIdSet.has(t.schoolId)) return true;
    const normName = normalizeSchoolText(canonicalizeSchoolName(t.school?.name));
    if (normName && sourceNameNormSet.has(normName)) {
      if (sourceIdSet.size === 0) return true;
      const tSlug = t.school?.diretoriaEnsino ? toSchoolSlug(t.school.diretoriaEnsino, t.school.name) : '';
      if (!t.schoolId || sourceIdSet.has(tSlug) || normName === normalizeSchoolText(params.target.name)) {
        return true;
      }
      return sourceNameNormSet.has(normalizeSchoolText(t.school?.name || ''));
    }
    return false;
  };

  const matchesSourceSchoolName = (name?: string): boolean => {
    if (!name) return false;
    const rawNorm = normalizeSchoolText(name);
    const canonNorm = normalizeSchoolText(canonicalizeSchoolName(name));
    return sourceNameNormSet.has(rawNorm) || sourceNameNormSet.has(canonNorm);
  };

  // 1. Update catalog
  const currentCatalog = getSchoolDirectory().filter(
    (entry) => !(params.removeSourcesFromCatalog && sourceIdSet.has(entry.id) && entry.id !== params.target.id)
  );
  const nextCatalog = [...currentCatalog.filter((e) => e.id !== params.target.id), params.target];
  saveSchoolDirectory(nextCatalog);

  // 2. Update cached teacher rosters
  for (const [key, eventName] of [
    ['edugestor_active_users', 'edugestor_active_users_updated'],
    ['edugestor_pending_users', 'edugestor_pending_users_updated'],
    ['edugestor_revoked_users', 'edugestor_revoked_users_updated'],
  ] as const) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Teacher[];
      let changed = false;
      const next = parsed.map((u) => {
        if (!matchesSourceTeacher(u)) return u;
        const alreadyExact =
          u.schoolId === params.target.id &&
          u.school?.name === params.target.name &&
          u.school?.diretoriaEnsino === params.target.diretoriaEnsino &&
          u.school?.municipio === params.target.municipio;
        if (alreadyExact) return u;
        changed = true;
        return {
          ...u,
          schoolId: params.target.id,
          school: {
            name: params.target.name,
            diretoriaEnsino: params.target.diretoriaEnsino,
            municipio: params.target.municipio,
          },
        };
      });
      if (changed) {
        localStorage.setItem(key, JSON.stringify(next));
        window.dispatchEvent(new CustomEvent(eventName, { detail: next }));
      }
    } catch {
      // ignore localStorage error
    }
  }

  // 3. Update active session teacher in localStorage/sessionStorage
  for (const storage of [localStorage, sessionStorage]) {
    try {
      const rawSelf = storage.getItem('edugestor_teacher');
      if (!rawSelf) continue;
      const parsedSelf = JSON.parse(rawSelf) as Teacher;
      if (matchesSourceTeacher(parsedSelf)) {
        const updatedSelf: Teacher = {
          ...parsedSelf,
          schoolId: params.target.id,
          school: {
            name: params.target.name,
            diretoriaEnsino: params.target.diretoriaEnsino,
            municipio: params.target.municipio,
          },
        };
        storage.setItem('edugestor_teacher', JSON.stringify(updatedSelf));
      }
    } catch {
      // ignore
    }
  }

  // 4. Update turmas & goals
  for (const [key, eventName] of [
    ['edugestor_turmas', 'edugestor_turmas_updated'],
    ['edugestor_scoped_goals_v2', 'edugestor_goals_updated'],
  ] as const) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Array<{ schoolName?: string }>;
      let changed = false;
      const next = parsed.map((item) => {
        if (!matchesSourceSchoolName(item?.schoolName)) return item;
        if (item.schoolName === params.target.name) return item;
        changed = true;
        return { ...item, schoolName: params.target.name };
      });
      if (changed) {
        localStorage.setItem(key, JSON.stringify(next));
        window.dispatchEvent(new CustomEvent(eventName, { detail: next }));
      }
    } catch {
      // ignore
    }
  }

  // 5. Update cached student lists
  for (const sKey of ['edugestor_students', 'edugestor_students_backup']) {
    try {
      const raw = localStorage.getItem(sKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Student[];
      let changed = false;
      const next = parsed.map((st) => {
        if (!matchesSourceSchoolName(st?.schoolName)) return st;
        if (st.schoolName === params.target.name) return st;
        changed = true;
        return { ...st, schoolName: params.target.name };
      });
      if (changed) {
        localStorage.setItem(sKey, JSON.stringify(next));
      }
    } catch {
      // ignore
    }
  }
}
