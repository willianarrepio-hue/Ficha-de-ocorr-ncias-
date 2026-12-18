import { Teacher } from '../types';

export const DELETED_ACCOUNTS_STORAGE_KEY = 'edugestor_deleted_accounts';

export interface DeletedAccountTombstone {
  id: string;
  email: string;
  deletedAt: string;
}

export function normalizeEmailLower(email?: string | null): string {
  return String(email || '').toLowerCase().trim();
}

export function isSuperAdminSimulatingProfile(
  teacher: Pick<Teacher, 'id' | 'email'> | null | undefined,
  authEmail: string | null | undefined,
  bootstrapEmail: string
): boolean {
  if (!teacher) return false;
  const authLower = normalizeEmailLower(authEmail);
  const bootstrapLower = normalizeEmailLower(bootstrapEmail);
  if (!authLower || authLower !== bootstrapLower) return false;
  const teacherEmailLower = normalizeEmailLower(teacher.email);
  return teacher.id !== 'dev_willian' && teacherEmailLower !== bootstrapLower;
}

/**
 * Only the real bootstrap SuperAdmin profile itself is protected from deletion.
 * If SuperAdmin is simulating another user (e.g., Diretora, Coordenador, Professor),
 * or if a regular user is logged in, the "Excluir Minha Conta" button MUST be available.
 */
export function isProtectedBootstrapProfile(
  teacher: Pick<Teacher, 'id' | 'email'> | null | undefined,
  authEmail: string | null | undefined,
  bootstrapEmail: string
): boolean {
  if (!teacher) return false;
  const bootstrapLower = normalizeEmailLower(bootstrapEmail);
  const teacherEmailLower = normalizeEmailLower(teacher.email);
  if (teacher.id === 'dev_willian' || teacherEmailLower === bootstrapLower) {
    return true;
  }
  const authLower = normalizeEmailLower(authEmail);
  if (authLower === bootstrapLower && !isSuperAdminSimulatingProfile(teacher, authEmail, bootstrapEmail)) {
    return true;
  }
  return false;
}

export function getDeletedAccountTombstones(): DeletedAccountTombstone[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DELETED_ACCOUNTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isTeacherTombstoned(
  teacher: Pick<Teacher, 'id' | 'email'> | null | undefined,
  tombstones?: DeletedAccountTombstone[]
): boolean {
  if (!teacher) return false;
  const list = tombstones ?? getDeletedAccountTombstones();
  if (list.length === 0) return false;
  const emailLower = normalizeEmailLower(teacher.email);
  return list.some(
    (item) =>
      (teacher.id && item.id === teacher.id) ||
      (emailLower && normalizeEmailLower(item.email) === emailLower)
  );
}

export function recordDeletedAccountTombstone(teacher: Pick<Teacher, 'id' | 'email'>): DeletedAccountTombstone[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  const emailLower = normalizeEmailLower(teacher.email);
  const existing = getDeletedAccountTombstones();
  const next = existing.filter(
    (item) =>
      !(teacher.id && item.id === teacher.id) &&
      !(emailLower && normalizeEmailLower(item.email) === emailLower)
  );
  next.unshift({
    id: teacher.id || '',
    email: emailLower,
    deletedAt: new Date().toISOString(),
  });
  const trimmed = next.slice(0, 100);
  try {
    localStorage.setItem(DELETED_ACCOUNTS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage limits
  }
  return trimmed;
}

export function clearDeletedAccountTombstone(emailOrId: { id?: string; email?: string | null }): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const emailLower = normalizeEmailLower(emailOrId.email);
  const existing = getDeletedAccountTombstones();
  if (existing.length === 0) return;
  const next = existing.filter(
    (item) =>
      !(emailOrId.id && item.id === emailOrId.id) &&
      !(emailLower && normalizeEmailLower(item.email) === emailLower)
  );
  if (next.length !== existing.length) {
    try {
      localStorage.setItem(DELETED_ACCOUNTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  }
}

/**
 * Removes ONLY the target user's login/roster records from local storage while keeping
 * all student records (edugestor_students), turmas, class observations, and audit logs intact.
 */
export function removeTeacherFromLocalRosters(
  targetTeacher: Teacher,
  bootstrapEmail: string,
  targetAuthUid?: string
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const bootstrapLower = normalizeEmailLower(bootstrapEmail);
  const targetEmailLower = normalizeEmailLower(targetTeacher.email);
  if (targetTeacher.id === 'dev_willian' || targetEmailLower === bootstrapLower) {
    throw new Error('A conta institucional matriz (SuperAdmin) não pode ser excluída.');
  }

  const matchesTargetUser = (u: Teacher): boolean => {
    const uEmail = normalizeEmailLower(u.email);
    if (u.id === 'dev_willian' || uEmail === bootstrapLower) return false;
    return Boolean(
      (targetTeacher.id && u.id === targetTeacher.id) ||
      (targetAuthUid && u.authUid === targetAuthUid) ||
      (targetEmailLower && uEmail === targetEmailLower)
    );
  };

  for (const [key, eventName] of [
    ['edugestor_active_users', 'edugestor_active_users_updated'],
    ['edugestor_pending_users', 'edugestor_pending_users_updated'],
    ['edugestor_revoked_users', 'edugestor_revoked_users_updated'],
  ] as const) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Teacher[];
        const filtered = parsed.filter((u) => !matchesTargetUser(u));
        localStorage.setItem(key, JSON.stringify(filtered));
        window.dispatchEvent(new CustomEvent(eventName, { detail: filtered }));
      }
    } catch {
      // ignore storage errors
    }
  }

  recordDeletedAccountTombstone(targetTeacher);
}
