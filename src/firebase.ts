import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
  FieldValue,
  Timestamp,
  Firestore,
  limit,
  deleteField
} from 'firebase/firestore';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
  UserCredential,
  signOut as firebaseSignOut,
  deleteUser,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import { Student, StudentPhotoDoc, Teacher, TurmaData, AuditLog, ClassObservation, ScopedGoalConfigDoc, SchoolDirectoryEntry } from './types';
import { mockAllTeachers, deduplicateTeachers } from './mockData';
import { isNetworkOnline, isNetworkFailureError, reportNetworkReachability } from './hooks/useOnlineStatus';
import {
  applyLocalSchoolCatalogChanges,
  areSameTurma,
  BASELINE_SCHOOL_DIRECTORY,
  belongsToSchool,
  canonicalizeDiretoriaInput,
  canonicalizeSchoolName,
  canonicalizeTeacherTurmasForSchool,
  canonicalizeTurmaLabel,
  consolidateDuplicateTurmas,
  deduplicateTurmaDisciplines,
  deduplicateTurmas,
  deduplicateTurmaTeacherNames,
  DEFAULT_SCHOOL_NAME,
  findCanonicalSchoolByIdOrName,
  findSchoolInDirectory,
  getSchoolDirectory,
  normalizeLegacySchoolFields,
  normalizeSchoolText,
  syncSchoolDirectoryFromRemote,
  teacherHasTurma,
  toSchoolSlug,
} from './utils/schoolDirectory';
import { loadStudentsFromOfflineVault, saveStudentsToOfflineVault } from './utils/offlineDataVault';
import {
  isSuperAdminSimulatingProfile,
  normalizeEmailLower,
  removeTeacherFromLocalRosters,
} from './utils/accountDeletion';

// Initialize Firebase App
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with multi-tab persistent cache and configured databaseId
function createFirestoreInstance(): Firestore {
  try {
    const cacheConfig = {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    };
    return firebaseConfig.firestoreDatabaseId
      ? initializeFirestore(app, cacheConfig, firebaseConfig.firestoreDatabaseId)
      : initializeFirestore(app, cacheConfig);
  } catch {
    return firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app);
  }
}

export const db: Firestore = createFirestoreInstance();

export const auth = getAuth(app);

export const BOOTSTRAP_ADMIN_EMAIL = 'willian.arrepio@gmail.com';
const ADMIN_ROLES = new Set(['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin']);

// --- Structured Error Handling (Required by Firebase Skill) ---
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// --- Connection Validation on Boot ---
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return false;
    }
    // Any server response (even permission-denied on /test/connection) confirms live connectivity
    return true;
  }
}

if (typeof window !== 'undefined') {
  testConnection();
}

if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('edugestor_local_auth_hashes');
    localStorage.removeItem('edugestor_user_passwords');
  } catch {
    // Ignore storage access errors
  }
}

export function formatFirebaseAuthError(err: unknown): { code: string; message: string } {
  const code = String((err as any)?.code || '').toLowerCase();
  const rawMessage = String((err as any)?.message || err || '');

  if (code === 'auth/network-request-failed' || isNetworkFailureError(err)) {
    reportNetworkReachability(false, 'firebase_auth_network_error');
    return {
      code: code || 'auth/network-request-failed',
      message: 'Sem conexão com a internet no momento. Seus dados continuam salvos localmente e serão sincronizados assim que a rede voltar.',
    };
  }
  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      message: 'O provedor de acesso Google precisa estar habilitado no projeto Firebase para concluir o login.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return { code, message: 'Muitas tentativas seguidas. Aguarde alguns instantes antes de tentar novamente.' };
  }
  if (code === 'auth/popup-closed-by-user') {
    return { code, message: 'A janela de login do Google foi fechada antes de concluir.' };
  }
  if (code === 'auth/cancelled-popup-request') {
    return { code, message: 'Já existe uma janela de login do Google aberta. Conclua ou feche a janela anterior.' };
  }
  if (code === 'auth/popup-blocked') {
    return { code, message: 'O navegador bloqueou o pop-up do Google. Permita pop-ups para este site e tente novamente.' };
  }
  if (code === 'auth/unauthorized-domain') {
    return { code, message: 'Este domínio ainda não está autorizado no painel de Autenticação do Firebase.' };
  }
  return { code: code || 'auth/unknown', message: rawMessage || 'Falha ao autenticar com o Google.' };
}

export function emitCloudAuthReady(user: User | null): void {
  if (typeof window === 'undefined') return;
  if (user && user.emailVerified) {
    window.dispatchEvent(new CustomEvent('edugestor_cloud_auth_ready', { detail: { uid: user.uid, email: user.email } }));
  }
}

export async function waitForAuthReady(): Promise<User | null> {
  if (typeof (auth as any).authStateReady === 'function') {
    await (auth as any).authStateReady();
  }
  return auth.currentUser;
}

// --- Google OAuth Provider & Persistence ---
export async function setAuthPersistenceMode(keepConnected: boolean): Promise<void> {
  try {
    await setPersistence(auth, keepConnected ? browserLocalPersistence : browserSessionPersistence);
  } catch (err) {
    console.warn('Aviso ao configurar persistência da sessão Firebase:', err);
  }
}

export async function signInWithGoogle(keepConnected = true): Promise<UserCredential> {
  await setAuthPersistenceMode(keepConnected);
  auth.languageCode = 'pt-BR';
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  reportNetworkReachability(true, 'auth_google_ok');
  if (cred.user.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL && cred.user.emailVerified) {
    lastSyncedRbacUid = cred.user.uid;
    lastSyncedRbacStatus = 'approved';
    emitCloudAuthReady(cred.user);
  }
  return cred;
}

export async function signOutFirebase(): Promise<void> {
  isSigningOut = true;
  try {
    await firebaseSignOut(auth);
  } finally {
    lastSyncedRbacStatus = null;
    lastSyncedRbacRole = null;
    lastSyncedRbacUid = null;
    lastSyncedRbacSchoolName = null;
    lastSyncedRbacTurmas = [];
    lastRbacSyncError = null;
    remoteTeachersCache = [];
    hasLoadedRemoteTeachers = false;
    isSigningOut = false;
  }
}

export function subscribeToAuthState(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      isSigningOut = false;
      if (user.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
        lastSyncedRbacUid = user.uid;
        lastSyncedRbacStatus = 'approved';
        lastSyncedRbacRole = 'super-admin';
        lastSyncedRbacSchoolName = null;
        lastSyncedRbacTurmas = [];
        lastRbacSyncError = null;
        emitCloudAuthReady(user);
      } else if (lastSyncedRbacUid !== user.uid) {
        lastSyncedRbacStatus = null;
        lastSyncedRbacRole = null;
        lastSyncedRbacUid = null;
        lastSyncedRbacSchoolName = null;
        lastSyncedRbacTurmas = [];
        lastRbacSyncError = null;
        remoteTeachersCache = [];
        hasLoadedRemoteTeachers = false;
      }
    } else {
      lastSyncedRbacStatus = null;
      lastSyncedRbacRole = null;
      lastSyncedRbacUid = null;
      lastSyncedRbacSchoolName = null;
      lastSyncedRbacTurmas = [];
      lastRbacSyncError = null;
      remoteTeachersCache = [];
      hasLoadedRemoteTeachers = false;
    }
    callback(user);
  });
}

// --- Metadata caches to preserve immutable ownerUid & serverCreatedAt across updates ---
interface RemoteMeta {
  ownerUid?: string;
  serverCreatedAt?: any;
  authorizedEmails?: string[];
  adminEmails?: string[];
  createdAt?: string;
  authUid?: string;
  cpf?: string;
  matricula?: string;
  revokedAt?: string;
  revokedBy?: string;
  updatedAt?: string;
  hasCompleteMeta?: boolean;
}
const remoteStudentMeta = new Map<string, RemoteMeta>();
const remoteTeacherMeta = new Map<string, RemoteMeta>();
const remoteTurmaMeta = new Map<string, RemoteMeta>();
const remoteObsMeta = new Map<string, RemoteMeta>();
const remoteGoalMeta = new Map<string, RemoteMeta>();
const remoteStudentPhotoMeta = new Map<string, RemoteMeta>();
const remoteAuditIds = new Set<string>();
let remoteTeachersCache: Teacher[] = [];
let hasLoadedRemoteTeachers = false;

function updateRemoteTeachersCache(teachers: Teacher[]): void {
  if (!Array.isArray(teachers)) return;
  const byKey = new Map<string, Teacher>();
  for (const prev of remoteTeachersCache) {
    const k = prev.email ? `e:${prev.email.toLowerCase().trim()}` : `id:${prev.id}`;
    byKey.set(k, prev);
  }
  for (const next of teachers) {
    const k = next.email ? `e:${next.email.toLowerCase().trim()}` : `id:${next.id}`;
    byKey.set(k, next);
  }
  remoteTeachersCache = Array.from(byKey.values());
  hasLoadedRemoteTeachers = true;
}

function getKnownRevokedEmails(teachersContext?: Teacher[]): Set<string> {
  const revoked = new Set<string>();
  const collectRevoked = (list: Teacher[]) => {
    for (const t of list) {
      const email = t.email?.toLowerCase().trim();
      if (!email) continue;
      if (t.status === 'revoked' || t.status === 'rejected') {
        revoked.add(email);
      }
    }
  };
  if (teachersContext) collectRevoked(teachersContext);
  collectRevoked(remoteTeachersCache);
  if (typeof window !== 'undefined') {
    try {
      const rawRevoked = localStorage.getItem('edugestor_revoked_users');
      if (rawRevoked) {
        const parsed = JSON.parse(rawRevoked);
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            const email = String(t?.email || '').toLowerCase().trim();
            if (email) revoked.add(email);
          }
        }
      }
    } catch {
      // ignore storage error
    }
  }
  return revoked;
}

export function getKnownRemoteStudentUpdatedAt(studentId: string): string | undefined {
  return remoteStudentMeta.get(toValidDocId(studentId, 'st'))?.updatedAt;
}

// --- Sanitization & Authorization Helpers ---
function isFirestoreSpecialValue(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  if (input instanceof FieldValue || input instanceof Timestamp || input instanceof Date) return true;
  const anyVal = input as Record<string, any>;
  return typeof anyVal._methodName === 'string' || typeof anyVal.toDate === 'function' || typeof anyVal.isEqual === 'function';
}

function toValidDocId(rawId: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeForFirestore<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (isFirestoreSpecialValue(input)) return input;
  if (Array.isArray(input)) {
    return input
      .filter((v) => v !== undefined)
      .map((v) => sanitizeForFirestore(v)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = sanitizeForFirestore(v);
      }
    }
    return out as T;
  }
  return input;
}

function mergeTeachersRosterSafely(teachersContext?: Teacher[]): Teacher[] {
  const localUsers: Teacher[] = [];
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('edugestor_active_users');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) localUsers.push(...parsed);
      }
    } catch {
      // ignore parse error
    }
  }
  const merged = new Map<string, Teacher>();
  const mockEmails = new Set(
    mockAllTeachers.map((m) => String(m.email || '').toLowerCase().trim()).filter(Boolean)
  );
  const seed = localUsers.length > 0 ? localUsers : mockAllTeachers;
  for (const t of seed) {
    const k = t.email ? `e:${t.email.toLowerCase().trim()}` : `id:${t.id}`;
    merged.set(k, t);
  }
  if (teachersContext && teachersContext.length > 0) {
    for (const ct of teachersContext) {
      const k = ct.email ? `e:${ct.email.toLowerCase().trim()}` : `id:${ct.id}`;
      merged.set(k, ct);
    }
  }
  // Always ensure live Firestore remote teachers are never erased by stale localStorage/mock contexts
  for (const rt of remoteTeachersCache) {
    const k = rt.email ? `e:${rt.email.toLowerCase().trim()}` : `id:${rt.id}`;
    const existing = merged.get(k);
    if (!existing) {
      merged.set(k, rt);
    } else {
      const rtTs = Date.parse(String((rt as any).updatedAt || '')) || 0;
      const exTs = Date.parse(String((existing as any).updatedAt || '')) || 0;
      if (rtTs > exTs) {
        merged.set(k, rt);
      }
    }
  }
  const all = Array.from(merged.values());
  const revoked = getKnownRevokedEmails(teachersContext);
  const activeRealUsers = all.filter((t) => {
    const email = String(t.email || '').toLowerCase().trim();
    if (!email || revoked.has(email)) return false;
    if (t.status === 'revoked' || t.status === 'rejected' || t.status === 'pending') return false;
    return !mockEmails.has(email) || email === BOOTSTRAP_ADMIN_EMAIL || Boolean(t.authUid);
  });
  if (hasLoadedRemoteTeachers && activeRealUsers.length > 0) {
    // Keep non-revoked real users first and omit unlinked mock placeholders so the 30-email cap is never wasted
    return all.filter((t) => {
      const email = String(t.email || '').toLowerCase().trim();
      if (!email || revoked.has(email)) return false;
      if (t.status === 'revoked' || t.status === 'rejected') return false;
      return !mockEmails.has(email) || email === BOOTSTRAP_ADMIN_EMAIL || Boolean(t.authUid);
    });
  }
  return all.filter((t) => {
    const email = String(t.email || '').toLowerCase().trim();
    return !email || !revoked.has(email);
  });
}

function getKnownTeachers(): Teacher[] {
  return mergeTeachersRosterSafely();
}

function getCurrentAuthenticatedSchoolName(): string | undefined {
  if (!isBootstrapAdminAuth() && lastSyncedRbacSchoolName) {
    return canonicalizeSchoolName(lastSyncedRbacSchoolName) || lastSyncedRbacSchoolName;
  }
  const email = auth.currentUser?.email?.toLowerCase().trim();
  if (email) {
    const self = getKnownTeachers().find((t) => t.email?.toLowerCase().trim() === email);
    if (self?.school?.name) {
      return canonicalizeSchoolName(self.school.name) || self.school.name;
    }
  }
  if (typeof window !== 'undefined') {
    for (const storage of [localStorage, sessionStorage]) {
      try {
        const raw = storage.getItem('edugestor_teacher');
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Teacher;
        if (parsed?.school?.name) {
          return canonicalizeSchoolName(parsed.school.name) || parsed.school.name;
        }
      } catch {
        // ignore storage parse failure
      }
    }
  }
  return undefined;
}

let isSigningOut = false;
let lastSyncedRbacStatus: Teacher['status'] | null = null;
let lastSyncedRbacRole: Teacher['role'] | null = null;
let lastSyncedRbacUid: string | null = null;
let lastSyncedRbacSchoolName: string | null = null;
let lastSyncedRbacTurmas: string[] = [];
let lastRbacSyncError: string | null = null;

export interface RbacSyncDiagnostics {
  uid: string | null;
  status: Teacher['status'] | null;
  role: Teacher['role'] | null;
  schoolName: string | null;
  turmas: string[];
  error: string | null;
  hasLoadedRemoteTeachers: boolean;
}

export function getRbacSyncDiagnostics(): RbacSyncDiagnostics {
  return {
    uid: lastSyncedRbacUid,
    status: lastSyncedRbacStatus,
    role: lastSyncedRbacRole,
    schoolName: lastSyncedRbacSchoolName,
    turmas: [...lastSyncedRbacTurmas],
    error: lastRbacSyncError,
    hasLoadedRemoteTeachers,
  };
}

export function setSigningOutState(value: boolean): void {
  isSigningOut = value;
}

export function isFirebaseReadyForSync(): boolean {
  if (isSigningOut || !isNetworkOnline()) return false;
  if (!auth.currentUser || !auth.currentUser.email || !auth.currentUser.emailVerified) return false;
  if (isBootstrapAdminAuth()) return true;
  return (
    lastSyncedRbacUid === auth.currentUser.uid &&
    lastSyncedRbacStatus === 'approved'
  );
}

export function isBootstrapAdminAuth(): boolean {
  const email = auth.currentUser?.email?.toLowerCase().trim();
  return Boolean(auth.currentUser?.emailVerified && email === BOOTSTRAP_ADMIN_EMAIL);
}

export function computeAdminEmails(teachersList?: Teacher[], targetSchoolName?: string): string[] {
  const source = teachersList && teachersList.length > 0 ? teachersList : getKnownTeachers();
  const canonicalTarget = canonicalizeSchoolName(targetSchoolName);
  const matchesSchoolOrGlobalAdmin = (t: Teacher): boolean => {
    if (t.role === 'super-admin' || t.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) return true;
    if (!canonicalTarget) return true;
    return belongsToSchool(t.school?.name, canonicalTarget);
  };

  const emails = new Set<string>([BOOTSTRAP_ADMIN_EMAIL]);
  const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (currentEmail) {
    // Include current verified admin email if applicable
    const matched = source.find((t) => t.email?.toLowerCase().trim() === currentEmail);
    if (
      matched &&
      ADMIN_ROLES.has(matched.role) &&
      matched.status !== 'revoked' &&
      matched.status !== 'rejected' &&
      matchesSchoolOrGlobalAdmin(matched)
    ) {
      emails.add(currentEmail);
    }
  }
  // Ensure super-admins are prioritized before school-scoped admins (max 10)
  for (const t of source) {
    if (!t.email) continue;
    if (t.role === 'super-admin' && (t.status === 'approved' || !t.status)) {
      emails.add(t.email.toLowerCase().trim());
    }
  }
  for (const t of source) {
    if (!t.email) continue;
    if (ADMIN_ROLES.has(t.role) && (t.status === 'approved' || !t.status) && matchesSchoolOrGlobalAdmin(t)) {
      emails.add(t.email.toLowerCase().trim());
    }
  }
  return Array.from(emails).slice(0, 10);
}

export function computeAuthorizedEmailsForTurma(
  turmaName: string,
  teachersList?: Teacher[],
  targetSchoolName?: string,
  turmaTeacherNames?: string[]
): string[] {
  const source = mergeTeachersRosterSafely(teachersList);
  const canonicalTarget = canonicalizeSchoolName(targetSchoolName);
  const teacherNamesSet = new Set(
    (turmaTeacherNames || []).map((n) => String(n || '').trim().toLowerCase()).filter(Boolean)
  );
  const matchesSchool = (t: Teacher): boolean => {
    if (t.role === 'super-admin' || t.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) return true;
    if (!canonicalTarget) return true;
    return belongsToSchool(t.school?.name, canonicalTarget);
  };
  const matchesTurmaForTeacher = (t: Teacher): boolean =>
    teacherHasTurma(t.turmas, turmaName) ||
    (teacherNamesSet.size > 0 && teacherNamesSet.has(String(t.name || '').trim().toLowerCase()));

  // Prioritize bootstrap/super-admin + active teachers assigned to this turma BEFORE general admins
  // so an assigned professor is never pushed past the 30-email cap when a school has many admins.
  const emails = new Set<string>([BOOTSTRAP_ADMIN_EMAIL]);
  for (const t of source) {
    if (!t.email) continue;
    if (t.role === 'super-admin' && (t.status === 'approved' || !t.status)) {
      emails.add(t.email.toLowerCase().trim());
    }
  }

  const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (currentEmail) {
    const self = source.find((t) => t.email?.toLowerCase().trim() === currentEmail);
    if (
      self &&
      self.status !== 'revoked' &&
      self.status !== 'rejected' &&
      matchesSchool(self) &&
      (matchesTurmaForTeacher(self) || ADMIN_ROLES.has(self.role) || self.independentSchool)
    ) {
      emails.add(currentEmail);
    }
  }

  for (const t of source) {
    if (!t.email) continue;
    if (
      t.status !== 'revoked' &&
      t.status !== 'rejected' &&
      t.status !== 'pending' &&
      matchesSchool(t) &&
      matchesTurmaForTeacher(t)
    ) {
      emails.add(t.email.toLowerCase().trim());
    }
  }

  for (const adminEmail of computeAdminEmails(source, canonicalTarget)) {
    emails.add(adminEmail);
  }

  return Array.from(emails).slice(0, 30);
}

function stripSecurityFields<T extends Record<string, any>>(data: T): T {
  const copy = { ...data };
  delete copy.authorizedEmails;
  delete copy.adminEmails;
  delete copy.ownerUid;
  delete copy.serverCreatedAt;
  delete copy.serverUpdatedAt;
  delete copy.userUid;
  delete copy.userEmail;
  return copy;
}

function normalizeStudentRecord(raw: Record<string, any>): Student {
  const st = stripSecurityFields(raw) as Student;
  const canonicalSchool = st.schoolName ? canonicalizeSchoolName(st.schoolName) : '';
  const canonicalTurma = st.turma ? canonicalizeTurmaLabel(st.turma) : '';
  if ((canonicalSchool && canonicalSchool !== st.schoolName) || (canonicalTurma && canonicalTurma !== st.turma)) {
    return {
      ...st,
      ...(canonicalSchool ? { schoolName: canonicalSchool } : {}),
      ...(canonicalTurma ? { turma: canonicalTurma } : {}),
    };
  }
  return st;
}

function normalizeTurmaRecord(raw: Record<string, any>): TurmaData {
  const tm = stripSecurityFields(raw) as TurmaData;
  const canonical = tm.schoolName ? canonicalizeSchoolName(tm.schoolName) : '';
  const canonicalTurma = tm.name ? canonicalizeTurmaLabel(tm.name) : '';
  return {
    ...tm,
    name: canonicalTurma || tm.name,
    schoolName: canonical || tm.schoolName,
    teachers: deduplicateTurmaTeacherNames(Array.isArray(tm.teachers) ? tm.teachers : []),
    disciplines: deduplicateTurmaDisciplines(Array.isArray(tm.disciplines) ? tm.disciplines : []),
  };
}

function normalizeTeacherRecord(raw: Record<string, any>): Teacher {
  const t = stripSecurityFields(raw) as Teacher;
  if (t.school && typeof t.school === 'object') {
    const norm = normalizeLegacySchoolFields(t.school);
    if (norm.changed) {
      return {
        ...t,
        school: {
          name: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
          municipio: norm.municipio,
        },
        schoolId: toSchoolSlug(norm.diretoriaEnsino, norm.name),
      };
    }
  }
  return t;
}

function haveSameStringSet(a: unknown, b: string[]): boolean {
  const arrA = Array.isArray(a)
    ? Array.from(new Set(a.map((v) => String(v || '').toLowerCase().trim()).filter(Boolean))).sort()
    : [];
  const arrB = Array.from(new Set(b.map((v) => String(v || '').toLowerCase().trim()).filter(Boolean))).sort();
  if (arrA.length !== arrB.length) return false;
  return arrA.every((val, idx) => val === arrB[idx]);
}

// --- /users/{uid} RBAC Account Synchronization ---
export interface FirestoreUserAccount {
  uid: string;
  email: string;
  displayName: string;
  role: Teacher['role'];
  status: NonNullable<Teacher['status']>;
  teacherId: string;
  schoolName: string;
  schoolId?: string;
  independentSchool?: boolean;
  turmas: string[];
  serverCreatedAt?: any;
  serverUpdatedAt?: any;
}

async function findTeacherInFirestore(
  emailLower: string,
  uid?: string,
  preferredTeacherId?: string
): Promise<{ id: string; data: any; status: NonNullable<Teacher['status']> } | null> {
  const candidates: Array<{ id: string; data: any }> = [];
  const seenIds = new Set<string>();

  const pushCandidate = (id: string, data: any) => {
    if (!id || !data || seenIds.has(id)) return;
    const docEmail = String(data.email || '').toLowerCase().trim();
    const docAuthUid = String(data.authUid || '').trim();
    if (docEmail === emailLower || (uid && docAuthUid === uid)) {
      seenIds.add(id);
      candidates.push({ id, data });
    }
  };

  if (preferredTeacherId) {
    try {
      const directSnap = await getDoc(doc(db, 'teachers', preferredTeacherId));
      if (directSnap.exists()) {
        pushCandidate(directSnap.id, directSnap.data());
      }
    } catch {
      // Ignore permission/read error and fall back to indexed queries
    }
  }

  if (uid) {
    try {
      const uidSnap = await getDocs(
        query(collection(db, 'teachers'), where('authUid', '==', uid), limit(5))
      );
      uidSnap.forEach((dSnap) => pushCandidate(dSnap.id, dSnap.data()));
    } catch {
      // Fall back to email query
    }
  }

  try {
    const emailSnap = await getDocs(
      query(collection(db, 'teachers'), where('email', '==', emailLower), limit(10))
    );
    emailSnap.forEach((dSnap) => pushCandidate(dSnap.id, dSnap.data()));
  } catch {
    // Ignore read/query fallback error
  }

  if (candidates.length === 0) return null;

  const getCandidateTimestampMs = (c: { data: any }): number => {
    const serverUpdated = c.data?.serverUpdatedAt;
    if (serverUpdated && typeof serverUpdated.toMillis === 'function') {
      return serverUpdated.toMillis();
    }
    if (serverUpdated && typeof serverUpdated.seconds === 'number') {
      return serverUpdated.seconds * 1000;
    }
    const iso = String(c.data?.updatedAt || '');
    const parsed = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const approvedCandidates = candidates.filter((c) => c.data?.status === 'approved');
  if (approvedCandidates.length > 0) {
    if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
      const bootstrapDoc = approvedCandidates.find((c) => c.id === 'dev_willian');
      if (bootstrapDoc) return { ...bootstrapDoc, status: 'approved' };
    }
    const scoreTieBreak = (c: { id: string; data: any }) => {
      let score = 0;
      if (uid && c.data?.authUid === uid) score += 20;
      if (preferredTeacherId && c.id === preferredTeacherId) score += 15;
      if (c.data?.role && c.data.role !== 'professor') score += 5;
      if (Array.isArray(c.data?.turmas) && c.data.turmas.length > 0) score += 2;
      return score;
    };
    const sorted = [...approvedCandidates].sort((a, b) => {
      // Prioritize most recently updated approved document so updated turmas/school transfers never lose to stale duplicates
      const tsDiff = getCandidateTimestampMs(b) - getCandidateTimestampMs(a);
      if (tsDiff !== 0) return tsDiff;
      const tieDiff = scoreTieBreak(b) - scoreTieBreak(a);
      if (tieDiff !== 0) return tieDiff;
      const lenB = Array.isArray(b.data?.turmas) ? b.data.turmas.length : 0;
      const lenA = Array.isArray(a.data?.turmas) ? a.data.turmas.length : 0;
      return lenB - lenA;
    });
    return { ...sorted[0], status: 'approved' };
  }

  const revoked = [...candidates]
    .filter((c) => c.data?.status === 'revoked' || c.data?.status === 'rejected')
    .sort((a, b) => getCandidateTimestampMs(b) - getCandidateTimestampMs(a))[0];
  if (revoked) {
    return {
      ...revoked,
      status: revoked.data?.status === 'rejected' ? 'rejected' : 'revoked',
    };
  }

  const pending = [...candidates].sort((a, b) => getCandidateTimestampMs(b) - getCandidateTimestampMs(a))[0];
  return { ...pending, status: 'pending' };
}

export async function findApprovedTeacherInFirestore(
  emailLower: string,
  preferredTeacherId?: string,
  uid?: string
): Promise<{ id: string; data: any } | null> {
  const found = await findTeacherInFirestore(emailLower, uid, preferredTeacherId);
  if (found && found.status === 'approved') {
    return { id: found.id, data: found.data };
  }
  return null;
}

function buildTeacherFromUserDoc(uid: string, userDoc: FirestoreUserAccount): Teacher {
  const normDocSchool = normalizeLegacySchoolFields({ name: userDoc.schoolName });
  const dir = getSchoolDirectory();
  const matchedDir = findCanonicalSchoolByIdOrName({
    schoolId: userDoc.schoolId,
    schoolName: normDocSchool.name,
    diretoriaEnsino: normDocSchool.diretoriaEnsino,
    catalog: dir,
  });

  const schoolName = matchedDir?.name || normDocSchool.name || DEFAULT_SCHOOL_NAME;
  const diretoriaEnsino =
    matchedDir?.diretoriaEnsino ||
    normDocSchool.diretoriaEnsino ||
    (normalizeSchoolText(schoolName) === normalizeSchoolText(DEFAULT_SCHOOL_NAME) ? 'Centro-Sul' : '');
  const municipio = matchedDir?.municipio || normDocSchool.municipio || 'São Paulo';

  return {
    id: userDoc.teacherId || `prof_${uid}`,
    authUid: uid,
    name: userDoc.displayName || userDoc.email.split('@')[0],
    role: userDoc.role || 'professor',
    school: {
      name: schoolName,
      diretoriaEnsino,
      municipio,
    },
    schoolId:
      matchedDir?.id ||
      userDoc.schoolId ||
      (diretoriaEnsino ? toSchoolSlug(diretoriaEnsino, schoolName) : undefined),
    independentSchool: userDoc.independentSchool,
    disciplines: ['Educação Básica'],
    turmas: Array.isArray(userDoc.turmas) ? userDoc.turmas : [],
    email: userDoc.email,
    status: userDoc.status || 'approved',
  };
}

export async function fetchExistingCloudTeacherProfile(firebaseUser: User): Promise<{
  status: 'approved' | 'pending' | 'revoked' | 'rejected' | 'not_found';
  teacher?: Teacher;
  rbac?: FirestoreUserAccount | null;
}> {
  if (!firebaseUser?.uid || !firebaseUser.email || !firebaseUser.emailVerified) {
    return { status: 'not_found' };
  }
  const uid = firebaseUser.uid;
  const emailLower = firebaseUser.email.toLowerCase().trim();

  let userDoc: FirestoreUserAccount | null = null;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      userDoc = userSnap.data() as FirestoreUserAccount;
    }
  } catch {
    // Ignore transient user doc fetch errors
  }

  const cloudTeacher = await findTeacherInFirestore(emailLower, uid, userDoc?.teacherId);

  if (cloudTeacher?.status === 'revoked' || userDoc?.status === 'revoked') {
    return { status: 'revoked', rbac: userDoc };
  }
  if (cloudTeacher?.status === 'rejected' || userDoc?.status === 'rejected') {
    return { status: 'rejected', rbac: userDoc };
  }

  if (cloudTeacher && cloudTeacher.status === 'approved') {
    const raw = normalizeTeacherRecord(cloudTeacher.data);
    const matchedDir = findCanonicalSchoolByIdOrName({
      schoolId: raw.schoolId || userDoc?.schoolId,
      schoolName: raw.school?.name || userDoc?.schoolName,
      diretoriaEnsino: raw.school?.diretoriaEnsino,
    });
    const fallbackSchool = buildTeacherFromUserDoc(uid, {
      uid,
      email: emailLower,
      displayName: raw.name || '',
      role: raw.role || 'professor',
      status: 'approved',
      teacherId: cloudTeacher.id,
      schoolName: raw.school?.name || userDoc?.schoolName || DEFAULT_SCHOOL_NAME,
      schoolId: matchedDir?.id || raw.schoolId || userDoc?.schoolId,
      turmas: [],
    }).school;
    const resolvedSchool = matchedDir
      ? {
          name: matchedDir.name,
          diretoriaEnsino: matchedDir.diretoriaEnsino,
          municipio: matchedDir.municipio,
        }
      : raw.school?.name
        ? raw.school
        : fallbackSchool;
    const restored: Teacher = {
      ...raw,
      id: cloudTeacher.id,
      authUid: uid,
      email: emailLower,
      name: raw.name || userDoc?.displayName || firebaseUser.displayName || emailLower.split('@')[0],
      role: raw.role || userDoc?.role || 'professor',
      school: resolvedSchool,
      schoolId:
        matchedDir?.id ||
        (resolvedSchool.diretoriaEnsino
          ? toSchoolSlug(resolvedSchool.diretoriaEnsino, resolvedSchool.name)
          : raw.schoolId || userDoc?.schoolId),
      independentSchool: raw.independentSchool ?? userDoc?.independentSchool,
      disciplines: Array.isArray(raw.disciplines) ? raw.disciplines : [],
      turmas: Array.isArray(raw.turmas) ? raw.turmas : Array.isArray(userDoc?.turmas) ? userDoc.turmas : [],
      status: 'approved',
    };
    return { status: 'approved', teacher: restored, rbac: userDoc };
  }

  if (userDoc && userDoc.status === 'approved') {
    return {
      status: 'approved',
      teacher: buildTeacherFromUserDoc(uid, userDoc),
      rbac: userDoc,
    };
  }

  if (cloudTeacher && cloudTeacher.status === 'pending') {
    const raw = stripSecurityFields(cloudTeacher.data) as Teacher;
    return {
      status: 'pending',
      teacher: { ...raw, id: cloudTeacher.id, authUid: uid, email: emailLower, status: 'pending' },
      rbac: userDoc,
    };
  }

  if (userDoc && userDoc.status === 'pending') {
    return {
      status: 'pending',
      teacher: buildTeacherFromUserDoc(uid, userDoc),
      rbac: userDoc,
    };
  }

  return { status: 'not_found', rbac: userDoc };
}

export async function syncAuthUserAccount(
  firebaseUser: User,
  teacherProfile?: Teacher | null
): Promise<FirestoreUserAccount | null> {
  if (!firebaseUser || !firebaseUser.email || !firebaseUser.emailVerified) return null;
  const uid = firebaseUser.uid;
  const emailLower = firebaseUser.email.toLowerCase().trim();
  const userRef = doc(db, 'users', uid);

  try {
    const existingSnap = await getDoc(userRef);
    const isBootstrap = emailLower === BOOTSTRAP_ADMIN_EMAIL;

    if (existingSnap.exists()) {
      const data = existingSnap.data() as FirestoreUserAccount;
      // Keep server-authoritative role/status unless bootstrap admin
      if (isBootstrap && (data.role !== 'super-admin' || data.status !== 'approved' || data.teacherId !== 'dev_willian')) {
        await setDoc(
          userRef,
          {
            role: 'super-admin',
            status: 'approved',
            teacherId: 'dev_willian',
            displayName: (teacherProfile?.name || firebaseUser.displayName || 'Willian Arrepio').slice(0, 150),
            serverUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        lastSyncedRbacUid = uid;
        lastSyncedRbacStatus = 'approved';
        lastSyncedRbacRole = 'super-admin';
        lastSyncedRbacSchoolName = data.schoolName || null;
        lastSyncedRbacTurmas = Array.isArray(data.turmas) ? data.turmas : [];
        lastRbacSyncError = null;
        emitCloudAuthReady(firebaseUser);
        return { ...data, role: 'super-admin', status: 'approved', teacherId: 'dev_willian' };
      }

      // Immediately seed session RBAC state if user doc is already approved so transient self-sync errors never lock out Firestore listeners
      if (data.status === 'approved') {
        lastSyncedRbacUid = uid;
        lastSyncedRbacStatus = 'approved';
        lastSyncedRbacRole = data.role;
        lastSyncedRbacSchoolName = data.schoolName || null;
        lastSyncedRbacTurmas = Array.isArray(data.turmas) ? data.turmas : [];
        lastRbacSyncError = null;
        emitCloudAuthReady(firebaseUser);
      }

      // Synchronize /users/{uid} with authoritative /teachers doc (handles pending->approved, turma updates, and school transfers)
      if (!isBootstrap) {
        const cloudTeacher = await findTeacherInFirestore(emailLower, uid, data.teacherId);
        if (cloudTeacher && (cloudTeacher.status === 'revoked' || cloudTeacher.status === 'rejected')) {
          lastSyncedRbacUid = uid;
          lastSyncedRbacStatus = cloudTeacher.status;
          lastSyncedRbacRole = data.role;
          lastSyncedRbacSchoolName = data.schoolName || null;
          lastSyncedRbacTurmas = [];
          lastRbacSyncError = null;
          return { ...data, status: cloudTeacher.status };
        }

        if (
          cloudTeacher &&
          (cloudTeacher.status === 'approved' ||
            (cloudTeacher.status === 'pending' && cloudTeacher.data?.role === 'professor' && cloudTeacher.data?.school?.name))
        ) {
          const td = cloudTeacher.data;
          const promotedTurmas = Array.isArray(td.turmas) ? td.turmas.slice(0, 50) : [];
          const promotedRole = (td.role as Teacher['role']) || 'professor';
          const tdExactSchoolName =
            typeof td.school?.name === 'string' && td.school.name.trim()
              ? td.school.name
              : '';
          const normTdSchool = normalizeLegacySchoolFields({
            name: tdExactSchoolName || data.schoolName || DEFAULT_SCHOOL_NAME,
            diretoriaEnsino: td.school?.diretoriaEnsino,
            municipio: td.school?.municipio,
          });
          const canonicalDirEntry = findCanonicalSchoolByIdOrName({
            schoolId: td.schoolId || data.schoolId,
            schoolName: normTdSchool.name,
            diretoriaEnsino: normTdSchool.diretoriaEnsino,
          });
          // Must match /teachers/{id}.data.school.name to satisfy firestore.rules anti-escalation check
          const promotedSchool = (tdExactSchoolName || canonicalDirEntry?.name || normTdSchool.name || DEFAULT_SCHOOL_NAME).slice(0, 200);
          const promotedDir = canonicalDirEntry?.diretoriaEnsino || normTdSchool.diretoriaEnsino;
          const promotedSchoolId = (
            canonicalDirEntry?.id ||
            (promotedDir ? toSchoolSlug(promotedDir, canonicalDirEntry?.name || normTdSchool.name) : td.schoolId ? String(td.schoolId) : '')
          ).slice(0, 128) || undefined;
          const promotedIndependent = td.independentSchool === true;

          // Ensure /teachers doc is approved and linked with authUid
          if (!td.authUid || cloudTeacher.status === 'pending') {
            setDoc(
              doc(db, 'teachers', cloudTeacher.id),
              {
                authUid: uid,
                status: 'approved',
                updatedAt: new Date().toISOString(),
                serverUpdatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => {});
          }

          const needsSync =
            data.status !== 'approved' ||
            data.role !== promotedRole ||
            data.teacherId !== cloudTeacher.id ||
            data.schoolName !== promotedSchool ||
            (promotedSchoolId && data.schoolId !== promotedSchoolId) ||
            Boolean(data.independentSchool) !== promotedIndependent ||
            JSON.stringify(data.turmas || []) !== JSON.stringify(promotedTurmas);

          if (needsSync) {
            const syncPayload: Record<string, any> = sanitizeForFirestore({
              role: promotedRole,
              status: 'approved',
              teacherId: cloudTeacher.id,
              turmas: promotedTurmas,
              schoolName: promotedSchool,
              schoolId: promotedSchoolId,
              displayName: (td.name || teacherProfile?.name || data.displayName || firebaseUser.displayName || emailLower.split('@')[0]).slice(0, 150),
              serverUpdatedAt: serverTimestamp(),
            });
            if (promotedIndependent) {
              syncPayload.independentSchool = true;
            } else if (data.independentSchool) {
              syncPayload.independentSchool = deleteField();
            }

            try {
              await setDoc(userRef, syncPayload, { merge: true });
              lastRbacSyncError = null;
            } catch (syncErr: any) {
              lastRbacSyncError = syncErr?.message || 'Erro ao atualizar /users';
              if (data.status === 'approved') {
                return data;
              }
              throw syncErr;
            }
          }

          const promotedAccount: FirestoreUserAccount = {
            ...data,
            role: promotedRole,
            status: 'approved',
            teacherId: cloudTeacher.id,
            turmas: promotedTurmas,
            schoolName: promotedSchool,
            schoolId: promotedSchoolId ?? data.schoolId,
            independentSchool: promotedIndependent ? true : undefined,
          };
          lastSyncedRbacUid = uid;
          lastSyncedRbacStatus = 'approved';
          lastSyncedRbacRole = promotedRole;
          lastSyncedRbacSchoolName = promotedSchool;
          lastSyncedRbacTurmas = promotedTurmas;
          lastRbacSyncError = null;
          emitCloudAuthReady(firebaseUser);
          return promotedAccount;
        }

        if (
          teacherProfile &&
          teacherProfile.role === 'professor' &&
          teacherProfile.status !== 'revoked' &&
          teacherProfile.status !== 'rejected' &&
          (teacherProfile.school?.name || data.schoolName)
        ) {
          const selfTurmas = Array.isArray(teacherProfile.turmas) ? teacherProfile.turmas.slice(0, 50) : (Array.isArray(data.turmas) ? data.turmas : []);
          const selfSchool = (teacherProfile.school?.name || data.schoolName || DEFAULT_SCHOOL_NAME).slice(0, 200);
          const selfSchoolId = (teacherProfile.schoolId || data.schoolId || '').slice(0, 128) || undefined;
          const selfTeacherId = (cloudTeacher?.id || teacherProfile.id || data.teacherId || `prof_${uid}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
          const needsSelfSync =
            data.status !== 'approved' ||
            data.role !== 'professor' ||
            data.schoolName !== selfSchool ||
            (selfSchoolId && data.schoolId !== selfSchoolId) ||
            JSON.stringify(data.turmas || []) !== JSON.stringify(selfTurmas);

          if (needsSelfSync) {
            const selfPayload = sanitizeForFirestore({
              role: 'professor',
              status: 'approved',
              teacherId: selfTeacherId,
              turmas: selfTurmas,
              schoolName: selfSchool,
              schoolId: selfSchoolId,
              displayName: (teacherProfile.name || data.displayName || firebaseUser.displayName || emailLower.split('@')[0]).slice(0, 150),
              serverUpdatedAt: serverTimestamp(),
            });
            await setDoc(userRef, selfPayload, { merge: true }).catch(() => {});
          }
          const selfAccount: FirestoreUserAccount = {
            ...data,
            role: 'professor',
            status: 'approved',
            teacherId: selfTeacherId,
            turmas: selfTurmas,
            schoolName: selfSchool,
            schoolId: selfSchoolId ?? data.schoolId,
          };
          lastSyncedRbacUid = uid;
          lastSyncedRbacStatus = 'approved';
          lastSyncedRbacRole = 'professor';
          lastSyncedRbacSchoolName = selfSchool;
          lastSyncedRbacTurmas = selfTurmas;
          lastRbacSyncError = null;
          emitCloudAuthReady(firebaseUser);
          return selfAccount;
        }
      }

      lastSyncedRbacUid = uid;
      lastSyncedRbacStatus = data.status;
      lastSyncedRbacRole = data.role;
      lastSyncedRbacSchoolName = data.schoolName || null;
      lastSyncedRbacTurmas = Array.isArray(data.turmas) ? data.turmas : [];
      lastRbacSyncError = null;
      if (data.status === 'approved' || isBootstrap) {
        emitCloudAuthReady(firebaseUser);
      }
      return data;
    }

    // Create initial RBAC mapping in /users/{uid} respecting firestore.rules anti-escalation rules
    let candidateTeacherId = (isBootstrap ? 'dev_willian' : teacherProfile?.id || `prof_${uid}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);

    let role: Teacher['role'] = isBootstrap ? 'super-admin' : 'professor';
    let status: NonNullable<Teacher['status']> =
      isBootstrap ||
      (teacherProfile?.role === 'professor' &&
        teacherProfile?.status !== 'revoked' &&
        teacherProfile?.status !== 'rejected' &&
        Boolean(teacherProfile?.school?.name))
        ? 'approved'
        : 'pending';
    let resolvedTurmas: string[] = Array.isArray(teacherProfile?.turmas)
      ? teacherProfile!.turmas.slice(0, 50)
      : [];
    let resolvedSchoolName = (teacherProfile?.school?.name || 'E.E. Professor Alcides dos Santos').slice(0, 200);
    let resolvedSchoolId = teacherProfile?.schoolId ? String(teacherProfile.schoolId).slice(0, 128) : undefined;
    let isIndependentFounder = Boolean(!isBootstrap && teacherProfile?.independentSchool && teacherProfile?.schoolId);

    if (!isBootstrap && isIndependentFounder) {
      role = 'professor';
      status = 'approved';
    } else if (!isBootstrap) {
      const cloudTeacher = await findTeacherInFirestore(emailLower, uid, candidateTeacherId);
      if (cloudTeacher && (cloudTeacher.status === 'revoked' || cloudTeacher.status === 'rejected')) {
        lastSyncedRbacUid = uid;
        lastSyncedRbacStatus = cloudTeacher.status;
        lastSyncedRbacRole = 'professor';
        lastSyncedRbacSchoolName = null;
        lastSyncedRbacTurmas = [];
        lastRbacSyncError = null;
        return null;
      }
      if (
        cloudTeacher &&
        (cloudTeacher.status === 'approved' ||
          (cloudTeacher.status === 'pending' && cloudTeacher.data?.role === 'professor' && cloudTeacher.data?.school?.name))
      ) {
        const td = cloudTeacher.data;
        candidateTeacherId = cloudTeacher.id;
        role = (td.role as Teacher['role']) || 'professor';
        status = 'approved';
        isIndependentFounder = Boolean(td.independentSchool);
        if (Array.isArray(td.turmas)) {
          resolvedTurmas = td.turmas.slice(0, 50);
        }
        if (td.school?.name) {
          const tdExactSchool = String(td.school.name);
          const matchedCanonical = findCanonicalSchoolByIdOrName({
            schoolId: td.schoolId,
            schoolName: tdExactSchool,
            diretoriaEnsino: td.school.diretoriaEnsino,
          });
          // Match exact school.name on /teachers/{id} to satisfy firestore.rules
          resolvedSchoolName = tdExactSchool.slice(0, 200);
          const resolvedDir = matchedCanonical?.diretoriaEnsino || canonicalizeDiretoriaInput(td.school.diretoriaEnsino);
          resolvedSchoolId = (
            matchedCanonical?.id ||
            (resolvedDir ? toSchoolSlug(resolvedDir, matchedCanonical?.name || tdExactSchool) : td.schoolId ? String(td.schoolId) : '')
          ).slice(0, 128) || undefined;
        } else if (td.schoolId) {
          resolvedSchoolId = String(td.schoolId).slice(0, 128);
        }
        if (!td.authUid || cloudTeacher.status === 'pending') {
          setDoc(
            doc(db, 'teachers', cloudTeacher.id),
            {
              authUid: uid,
              status: 'approved',
              updatedAt: new Date().toISOString(),
              serverUpdatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => {});
        }
      }
    }

    const teacherId = candidateTeacherId;
    const displayName = (teacherProfile?.name || firebaseUser.displayName || emailLower.split('@')[0]).slice(0, 150);

    const payload: FirestoreUserAccount = sanitizeForFirestore({
      uid,
      email: emailLower,
      displayName,
      role,
      status,
      teacherId,
      schoolName: resolvedSchoolName,
      schoolId: resolvedSchoolId,
      independentSchool: isIndependentFounder ? true : undefined,
      turmas: resolvedTurmas,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp(),
    });

    await setDoc(userRef, payload);
    lastSyncedRbacUid = uid;
    lastSyncedRbacStatus = payload.status;
    lastSyncedRbacRole = payload.role;
    lastSyncedRbacSchoolName = payload.schoolName || null;
    lastSyncedRbacTurmas = Array.isArray(payload.turmas) ? payload.turmas : [];
    lastRbacSyncError = null;
    if (payload.status === 'approved' || isBootstrap) {
      emitCloudAuthReady(firebaseUser);
    }
    return payload;
  } catch (error: any) {
    console.warn('Aviso ao sincronizar perfil RBAC em /users:', error);
    lastRbacSyncError = error?.message || 'Erro ao sincronizar perfil de acesso na nuvem.';
    if (lastSyncedRbacUid !== uid || lastSyncedRbacStatus !== 'approved') {
      lastSyncedRbacUid = null;
      lastSyncedRbacStatus = null;
      lastSyncedRbacRole = null;
      lastSyncedRbacSchoolName = null;
      lastSyncedRbacTurmas = [];
    }
    return null;
  }
}

export function subscribeToOwnRbacStatus(
  uid: string,
  emailLower: string,
  onChange: () => void
): () => void {
  if (!uid || !emailLower || !isNetworkOnline()) return () => {};
  const unsubUser = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists() && snap.data()?.status === 'approved') {
        onChange();
      }
    },
    () => {}
  );
  const unsubTeacher = onSnapshot(
    query(collection(db, 'teachers'), where('email', '==', emailLower), limit(5)),
    (snap) => {
      let hasApproved = false;
      snap.forEach((d) => {
        if (d.data()?.status === 'approved') hasApproved = true;
      });
      if (hasApproved) onChange();
    },
    () => {}
  );
  return () => {
    unsubUser();
    unsubTeacher();
  };
}

export function subscribeToApprovedUserDoc(
  uid: string,
  onUpdate: (userDoc: FirestoreUserAccount) => void
): () => void {
  if (!uid || !isNetworkOnline()) return () => {};
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists()) {
        onUpdate(snap.data() as FirestoreUserAccount);
      }
    },
    () => {}
  );
}

export async function updateAuthUserAccountByAdmin(
  authUid: string,
  updates: Partial<Pick<FirestoreUserAccount, 'role' | 'status' | 'turmas' | 'schoolName' | 'schoolId' | 'independentSchool' | 'displayName' | 'teacherId' | 'email'>>
): Promise<void> {
  if (!isFirebaseReadyForSync() || !authUid) return;
  const userRef = doc(db, 'users', authUid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const updatePayload: Record<string, any> = sanitizeForFirestore({
        ...updates,
        independentSchool: updates.independentSchool === true ? true : undefined,
        serverUpdatedAt: serverTimestamp(),
      });
      if (updates.independentSchool === false) {
        updatePayload.independentSchool = deleteField();
      }
      await setDoc(userRef, updatePayload, { merge: true });
    } else if (updates.email) {
      await setDoc(
        userRef,
        sanitizeForFirestore({
          uid: authUid,
          email: updates.email.toLowerCase().trim(),
          displayName: updates.displayName || 'Educador',
          role: updates.role || 'professor',
          status: updates.status || 'approved',
          teacherId: updates.teacherId || `prof_${authUid}`,
          schoolName: updates.schoolName || 'E.E. Professor Alcides dos Santos',
          schoolId: updates.schoolId,
          independentSchool: updates.independentSchool === true ? true : undefined,
          turmas: updates.turmas || [],
          serverCreatedAt: serverTimestamp(),
          serverUpdatedAt: serverTimestamp(),
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${authUid}`);
  }
}

export async function requestSelfSchoolTransferInFirestore(
  firebaseUser: User,
  updatedTeacher: Teacher,
  newSchoolEntry?: SchoolDirectoryEntry | null
): Promise<void> {
  if (!firebaseUser?.uid || !firebaseUser.emailVerified || !isNetworkOnline()) return;
  const uid = firebaseUser.uid;
  const emailLower = firebaseUser.email!.toLowerCase().trim();
  const safeTeacherId = toValidDocId(updatedTeacher.id, `prof_${uid}`);
  const isBootstrap = emailLower === BOOTSTRAP_ADMIN_EMAIL;

  if (newSchoolEntry) {
    await registerSchoolToFirestore(newSchoolEntry);
  }

  const teacherRef = doc(db, 'teachers', safeTeacherId);
  const userRef = doc(db, 'users', uid);

  const teacherSnap = await getDoc(teacherRef).catch(() => null);
  if (teacherSnap && teacherSnap.exists()) {
    const teacherPatch: Record<string, any> = sanitizeForFirestore({
      school: {
        name: updatedTeacher.school.name.slice(0, 200),
        diretoriaEnsino: updatedTeacher.school.diretoriaEnsino.slice(0, 120),
        municipio: updatedTeacher.school.municipio.slice(0, 120),
      },
      schoolId: updatedTeacher.schoolId,
      role: isBootstrap ? updatedTeacher.role : 'professor',
      status: isBootstrap || updatedTeacher.independentSchool ? 'approved' : 'pending',
      turmas: isBootstrap ? updatedTeacher.turmas : [],
      updatedAt: new Date().toISOString(),
      serverUpdatedAt: serverTimestamp(),
    });
    if (updatedTeacher.independentSchool) {
      teacherPatch.independentSchool = true;
    } else if (teacherSnap.data()?.independentSchool) {
      teacherPatch.independentSchool = deleteField();
    }
    await setDoc(teacherRef, teacherPatch, { merge: true });
  } else {
    const payload = buildTeacherPayload({
      ...updatedTeacher,
      id: safeTeacherId,
      authUid: uid,
      email: emailLower,
      role: isBootstrap ? updatedTeacher.role : 'professor',
      status: isBootstrap || updatedTeacher.independentSchool ? 'approved' : 'pending',
      turmas: isBootstrap ? updatedTeacher.turmas : [],
    });
    await setDoc(teacherRef, payload);
  }

  const userSnap = await getDoc(userRef).catch(() => null);
  if (userSnap && userSnap.exists()) {
    const userPatch: Record<string, any> = sanitizeForFirestore({
      schoolName: updatedTeacher.school.name.slice(0, 200),
      schoolId: updatedTeacher.schoolId,
      role: isBootstrap ? updatedTeacher.role : 'professor',
      status: isBootstrap || updatedTeacher.independentSchool ? 'approved' : 'pending',
      turmas: isBootstrap ? updatedTeacher.turmas : [],
      serverUpdatedAt: serverTimestamp(),
    });
    if (updatedTeacher.independentSchool) {
      userPatch.independentSchool = true;
    } else if (userSnap.data()?.independentSchool) {
      userPatch.independentSchool = deleteField();
    }
    await setDoc(userRef, userPatch, { merge: true });
  }

  if (updatedTeacher.status === 'pending') {
    lastSyncedRbacUid = uid;
    lastSyncedRbacStatus = 'pending';
    lastSyncedRbacRole = updatedTeacher.role;
  }
}

export async function consolidateBootstrapAdminDocsInFirestore(
  firebaseUser: User,
  canonicalTeacher?: Teacher
): Promise<void> {
  if (!firebaseUser?.uid || !firebaseUser.emailVerified || !isNetworkOnline()) return;
  const emailLower = firebaseUser.email?.toLowerCase().trim();
  if (emailLower !== BOOTSTRAP_ADMIN_EMAIL) return;

  try {
    const duplicateIds = new Set<string>();
    const byEmailSnap = await getDocs(
      query(collection(db, 'teachers'), where('email', '==', BOOTSTRAP_ADMIN_EMAIL), limit(20))
    ).catch(() => null);
    byEmailSnap?.forEach((dSnap) => {
      if (dSnap.id !== 'dev_willian') duplicateIds.add(dSnap.id);
    });

    const byUidSnap = await getDocs(
      query(collection(db, 'teachers'), where('authUid', '==', firebaseUser.uid), limit(10))
    ).catch(() => null);
    byUidSnap?.forEach((dSnap) => {
      const d = dSnap.data();
      if (dSnap.id !== 'dev_willian' && String(d?.email || '').toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL) {
        duplicateIds.add(dSnap.id);
      }
    });

    if (canonicalTeacher) {
      const canonicalPayloadTeacher: Teacher = {
        ...canonicalTeacher,
        id: 'dev_willian',
        authUid: firebaseUser.uid,
        email: BOOTSTRAP_ADMIN_EMAIL,
        role: 'super-admin',
        status: 'approved',
      };
      await saveTeacherToFirestore(canonicalPayloadTeacher);
    }

    for (const dupId of duplicateIds) {
      await deleteDoc(doc(db, 'teachers', dupId)).catch(() => {});
      remoteTeacherMeta.delete(dupId);
    }

    if (typeof window !== 'undefined') {
      try {
        const savedActive = localStorage.getItem('edugestor_active_users');
        if (savedActive) {
          const parsed = JSON.parse(savedActive) as Teacher[];
          const cleaned = deduplicateTeachers(
            parsed.map((t) =>
              t.email?.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL
                ? { ...t, id: 'dev_willian', role: 'super-admin', status: 'approved' }
                : t
            )
          );
          localStorage.setItem('edugestor_active_users', JSON.stringify(cleaned));
          window.dispatchEvent(new CustomEvent('edugestor_active_users_updated', { detail: cleaned }));
        }
      } catch {
        // Ignore localStorage cleanup error
      }
    }
  } catch (error) {
    console.warn('Aviso ao consolidar perfil SuperAdmin:', error);
  }
}

async function commitMergeWritesWithFallback(
  collectionName: 'students' | 'turmas' | 'classObservations' | 'teachers' | 'users',
  items: Array<{ id: string; patch: Record<string, any> }>
): Promise<{ updated: number; failed: number; lastError?: string }> {
  if (items.length === 0) return { updated: 0, failed: 0 };
  let updated = 0;
  let failed = 0;
  let lastError: string | undefined;
  for (let i = 0; i < items.length; i += 400) {
    const chunk = items.slice(i, i + 400);
    try {
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.set(doc(db, collectionName, item.id), sanitizeForFirestore(item.patch), { merge: true });
      }
      await batch.commit();
      updated += chunk.length;
    } catch (batchErr: any) {
      lastError = batchErr?.message || String(batchErr);
      for (const item of chunk) {
        try {
          await setDoc(doc(db, collectionName, item.id), sanitizeForFirestore(item.patch), { merge: true });
          updated += 1;
        } catch (itemErr: any) {
          failed += 1;
          lastError = itemErr?.message || String(itemErr);
        }
      }
    }
  }
  return { updated, failed, lastError };
}

export async function reconcileLegacySchoolEntriesInFirestore(firebaseUser: User): Promise<void> {
  if (!firebaseUser?.uid || !firebaseUser.emailVerified || !isNetworkOnline()) return;
  const emailLower = firebaseUser.email?.toLowerCase().trim();
  if (emailLower !== BOOTSTRAP_ADMIN_EMAIL) return;

  try {
    const legacySchoolIdsToCanonical = new Map<string, { schoolId: string; name: string; diretoriaEnsino: string; municipio: string }>();
    const canonicalSchoolsById = new Map<string, SchoolDirectoryEntry>();

    // 1. /schools collection: normalize all entries AND remove wrong-Diretoria or duplicate slugs
    const schoolsSnap = await getDocs(query(collection(db, 'schools'), limit(300))).catch(() => null);
    if (schoolsSnap) {
      for (const dSnap of schoolsSnap.docs) {
        const d = dSnap.data();
        const rawName = String(d?.name || '').trim();
        const rawDir = String(d?.diretoriaEnsino || '').trim();
        const rawMun = String(d?.municipio || 'São Paulo').trim() || 'São Paulo';
        if (!rawName || !rawDir) continue;
        const norm = normalizeLegacySchoolFields({ name: rawName, diretoriaEnsino: rawDir, municipio: rawMun });
        const canonicalId = toSchoolSlug(norm.diretoriaEnsino, norm.name);
        const needsWrite = norm.changed || dSnap.id !== canonicalId;

        canonicalSchoolsById.set(canonicalId, {
          id: canonicalId,
          name: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
          municipio: norm.municipio,
          createdByUid: d.createdByUid || firebaseUser.uid,
          createdByEmail: d.createdByEmail || emailLower,
          createdAt: d.createdAt || new Date().toISOString(),
        });

        if (!needsWrite) continue;

        legacySchoolIdsToCanonical.set(dSnap.id, {
          schoolId: canonicalId,
          name: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
          municipio: norm.municipio,
        });

        const canonicalRef = doc(db, 'schools', canonicalId);
        const canonicalExisting = dSnap.id === canonicalId ? dSnap : await getDoc(canonicalRef).catch(() => null);
        if (canonicalExisting && canonicalExisting.exists()) {
          await setDoc(
            canonicalRef,
            sanitizeForFirestore({
              id: canonicalId,
              name: norm.name.slice(0, 200),
              diretoriaEnsino: norm.diretoriaEnsino.slice(0, 120),
              municipio: norm.municipio.slice(0, 120),
              updatedAt: new Date().toISOString(),
              updatedByUid: firebaseUser.uid,
              serverUpdatedAt: serverTimestamp(),
            }),
            { merge: true }
          ).catch(() => {});
        } else {
          await setDoc(
            canonicalRef,
            sanitizeForFirestore({
              id: canonicalId,
              name: norm.name.slice(0, 200),
              diretoriaEnsino: norm.diretoriaEnsino.slice(0, 120),
              municipio: norm.municipio.slice(0, 120),
              createdByUid: firebaseUser.uid,
              createdByEmail: emailLower,
              createdAt: d.createdAt || new Date().toISOString(),
              serverCreatedAt: serverTimestamp(),
            })
          ).catch(() => {});
        }

        if (dSnap.id !== canonicalId) {
          await deleteDoc(doc(db, 'schools', dSnap.id)).catch(() => {});
        }
      }
    }

    // Ensure baseline canonical schools exist in Firestore /schools
    for (const base of BASELINE_SCHOOL_DIRECTORY) {
      if (!canonicalSchoolsById.has(base.id)) {
        const baseRef = doc(db, 'schools', base.id);
        await setDoc(
          baseRef,
          sanitizeForFirestore({
            id: base.id,
            name: base.name,
            diretoriaEnsino: base.diretoriaEnsino,
            municipio: base.municipio,
            createdByUid: firebaseUser.uid,
            createdByEmail: emailLower,
            createdAt: new Date().toISOString(),
            serverCreatedAt: serverTimestamp(),
          }),
          { merge: true }
        ).catch(() => {});
        canonicalSchoolsById.set(base.id, base);
      }
    }

    const remoteCatalogList = Array.from(canonicalSchoolsById.values());
    if (typeof window !== 'undefined' && remoteCatalogList.length > 0) {
      syncSchoolDirectoryFromRemote(remoteCatalogList);
    }

    // 2. /teachers collection: normalize school fields, repair schoolId & recompute adminEmails
    const teachersSnap = await getDocs(query(collection(db, 'teachers'), limit(300))).catch(() => null);
    const rawTeacherDocs: Array<{ id: string; raw: any; normalized: Teacher }> = [];
    if (teachersSnap) {
      for (const dSnap of teachersSnap.docs) {
        const d = dSnap.data();
        const normalizedTeacher = normalizeTeacherRecord(d);
        rawTeacherDocs.push({ id: dSnap.id, raw: d, normalized: normalizedTeacher });
      }
    }

    const reconciledTeachers = deduplicateTeachers(rawTeacherDocs.map((entry) => entry.normalized));
    const teacherById = new Map<string, Teacher>();
    const teacherByEmail = new Map<string, Teacher>();
    for (const rt of reconciledTeachers) {
      if (rt.id) teacherById.set(rt.id, rt);
      if (rt.email) teacherByEmail.set(rt.email.toLowerCase().trim(), rt);
    }

    for (const entry of rawTeacherDocs) {
      const d = entry.raw;
      const s = d?.school;
      if (!s || typeof s !== 'object') continue;
      const norm = normalizeLegacySchoolFields({
        name: s.name,
        diretoriaEnsino: s.diretoriaEnsino,
        municipio: s.municipio,
      });
      const mappedById = d.schoolId ? legacySchoolIdsToCanonical.get(String(d.schoolId)) : undefined;
      const matchedCatalog = findCanonicalSchoolByIdOrName({
        schoolId: mappedById?.schoolId || d.schoolId,
        schoolName: norm.name,
        diretoriaEnsino: norm.diretoriaEnsino,
        catalog: remoteCatalogList,
      });
      const finalName = matchedCatalog?.name || mappedById?.name || norm.name || String(s.name || '');
      const finalDir =
        matchedCatalog?.diretoriaEnsino ||
        mappedById?.diretoriaEnsino ||
        norm.diretoriaEnsino ||
        String(s.diretoriaEnsino || '');
      const finalMun = matchedCatalog?.municipio || mappedById?.municipio || norm.municipio || 'São Paulo';
      const canonicalId =
        matchedCatalog?.id ||
        mappedById?.schoolId ||
        (finalName && finalDir ? toSchoolSlug(finalDir, finalName) : d.schoolId);

      const schoolFieldsChanged =
        norm.changed ||
        Boolean(mappedById) ||
        finalName !== String(s.name || '') ||
        finalDir !== String(s.diretoriaEnsino || '') ||
        finalMun !== String(s.municipio || '');
      const idChanged = Boolean(canonicalId && d.schoolId !== canonicalId);
      const expectedAdminEmails = computeAdminEmails(reconciledTeachers, finalName);
      const adminEmailsChanged = !haveSameStringSet(d.adminEmails, expectedAdminEmails);

      if (!schoolFieldsChanged && !idChanged && !adminEmailsChanged) continue;

      const patch: Record<string, any> = {
        adminEmails: expectedAdminEmails,
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      };
      if (schoolFieldsChanged || idChanged) {
        patch.school = {
          name: finalName.slice(0, 200),
          diretoriaEnsino: finalDir.slice(0, 120),
          municipio: finalMun.slice(0, 120),
        };
        if (canonicalId) {
          patch.schoolId = canonicalId;
        }
      }
      await setDoc(doc(db, 'teachers', entry.id), sanitizeForFirestore(patch), { merge: true }).catch(() => {});
    }

    // 3. /users collection: normalize legacy school names AND align RBAC schoolName/schoolId/turmas with authoritative /teachers doc
    // First load /turmas & /students minimally to gather canonical turma labels per school
    const [turmasSnap, studentsSnap, obsSnap] = await Promise.all([
      getDocs(query(collection(db, 'turmas'), limit(300))).catch(() => null),
      getDocs(query(collection(db, 'students'), limit(1500))).catch(() => null),
      getDocs(query(collection(db, 'classObservations'), limit(500))).catch(() => null),
    ]);

    const turmaLabelsBySchool = new Map<string, string[]>();
    const pushSchoolTurmaLabel = (sName: string | undefined, tLabel: string | undefined) => {
      const cleanTurma = String(tLabel || '').trim();
      if (!cleanTurma) return;
      const key = normalizeSchoolText(canonicalizeSchoolName(sName) || sName || DEFAULT_SCHOOL_NAME);
      const list = turmaLabelsBySchool.get(key) || [];
      list.push(cleanTurma);
      turmaLabelsBySchool.set(key, list);
    };
    turmasSnap?.forEach((dSnap) => {
      const d = dSnap.data();
      pushSchoolTurmaLabel(d?.schoolName, d?.name);
    });
    studentsSnap?.forEach((dSnap) => {
      const d = dSnap.data();
      pushSchoolTurmaLabel(d?.schoolName, d?.turma);
    });

    // Align teacher.turmas formatting (e.g. "6A" -> "6ºA") with canonical school turma labels
    for (const rt of reconciledTeachers) {
      const key = normalizeSchoolText(canonicalizeSchoolName(rt.school?.name) || rt.school?.name || DEFAULT_SCHOOL_NAME);
      const knownLabels = turmaLabelsBySchool.get(key) || [];
      if (knownLabels.length > 0 && Array.isArray(rt.turmas) && rt.turmas.length > 0) {
        const canonTurmas = canonicalizeTeacherTurmasForSchool(rt.turmas, knownLabels, rt.school?.name);
        if (JSON.stringify(canonTurmas) !== JSON.stringify(rt.turmas)) {
          rt.turmas = canonTurmas;
          if (rt.id) {
            await setDoc(
              doc(db, 'teachers', rt.id),
              sanitizeForFirestore({
                turmas: canonTurmas.slice(0, 50),
                updatedAt: new Date().toISOString(),
                serverUpdatedAt: serverTimestamp(),
              }),
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }
    updateRemoteTeachersCache(reconciledTeachers);

    const usersSnap = await getDocs(query(collection(db, 'users'), limit(300))).catch(() => null);
    if (usersSnap) {
      for (const dSnap of usersSnap.docs) {
        const d = dSnap.data();
        const rawSchoolName = String(d?.schoolName || '').trim();
        const norm = normalizeLegacySchoolFields({ name: rawSchoolName });
        const mappedById = d.schoolId ? legacySchoolIdsToCanonical.get(String(d.schoolId)) : undefined;
        const uEmail = String(d?.email || '').toLowerCase().trim();
        const matchedTeacher =
          (d?.teacherId ? teacherById.get(String(d.teacherId)) : undefined) ||
          (uEmail ? teacherByEmail.get(uEmail) : undefined);

        const matchedCatalog = findCanonicalSchoolByIdOrName({
          schoolId: matchedTeacher?.schoolId || mappedById?.schoolId || d.schoolId,
          schoolName: matchedTeacher?.school?.name || norm.name,
          diretoriaEnsino: matchedTeacher?.school?.diretoriaEnsino,
          catalog: remoteCatalogList,
        });

        const nextSchoolName = (
          matchedCatalog?.name ||
          (matchedTeacher?.status === 'approved' && matchedTeacher.school?.name) ||
          mappedById?.name ||
          norm.name
        ).slice(0, 200);
        const nextSchoolId =
          matchedCatalog?.id ||
          (matchedTeacher?.status === 'approved' && matchedTeacher.schoolId) ||
          mappedById?.schoolId ||
          d.schoolId;

        const schoolNameChanged = Boolean(nextSchoolName && nextSchoolName !== rawSchoolName);
        const schoolIdChanged = Boolean(nextSchoolId && nextSchoolId !== d.schoolId);
        const turmasChanged = Boolean(
          matchedTeacher &&
          matchedTeacher.status === 'approved' &&
          uEmail !== BOOTSTRAP_ADMIN_EMAIL &&
          JSON.stringify(matchedTeacher.turmas || []) !== JSON.stringify(Array.isArray(d.turmas) ? d.turmas : [])
        );

        if (!norm.changed && !mappedById && !schoolNameChanged && !schoolIdChanged && !turmasChanged) continue;

        const patch: Record<string, any> = {
          serverUpdatedAt: serverTimestamp(),
        };
        if (nextSchoolName) patch.schoolName = nextSchoolName;
        if (nextSchoolId) patch.schoolId = nextSchoolId;
        if (turmasChanged && matchedTeacher) {
          patch.turmas = matchedTeacher.turmas.slice(0, 50);
        }
        await setDoc(doc(db, 'users', dSnap.id), sanitizeForFirestore(patch), { merge: true }).catch(() => {});
      }
    }

    // 4. /turmas collection: normalize schoolName AND recompute authorizedEmails using reconciled teachers
    if (turmasSnap) {
      const turmaPatches: Array<{ id: string; patch: Record<string, any> }> = [];
      for (const dSnap of turmasSnap.docs) {
        const d = dSnap.data();
        const rawSchoolName = String(d?.schoolName || '').trim();
        const norm = rawSchoolName ? normalizeLegacySchoolFields({ name: rawSchoolName }) : null;
        const resolvedSchool = norm ? norm.name : '';
        const turmaTeacherNames = Array.isArray(d?.teachers) ? d.teachers.map((x: any) => String(x || '')) : [];
        const expectedAuthEmails = computeAuthorizedEmailsForTurma(
          String(d?.name || ''),
          reconciledTeachers,
          resolvedSchool || undefined,
          turmaTeacherNames
        );
        const authChanged = !haveSameStringSet(d?.authorizedEmails, expectedAuthEmails);
        const schoolChanged = Boolean(norm && norm.changed);
        if (!schoolChanged && !authChanged) continue;

        const patch: Record<string, any> = {
          authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
          updatedAt: new Date().toISOString(),
          serverUpdatedAt: serverTimestamp(),
        };
        if (schoolChanged && resolvedSchool) {
          patch.schoolName = resolvedSchool.slice(0, 200);
        }
        turmaPatches.push({ id: dSnap.id, patch });
      }
      await commitMergeWritesWithFallback('turmas', turmaPatches);
    }

    // 5. /students collection: normalize schoolName AND recompute authorizedEmails using reconciled teachers
    if (studentsSnap) {
      const studentPatches: Array<{ id: string; patch: Record<string, any> }> = [];
      for (const dSnap of studentsSnap.docs) {
        const d = dSnap.data();
        const rawSchoolName = String(d?.schoolName || '').trim();
        const norm = rawSchoolName ? normalizeLegacySchoolFields({ name: rawSchoolName }) : null;
        const resolvedSchool = norm ? norm.name : '';
        const expectedAuthEmails = computeAuthorizedEmailsForTurma(
          String(d?.turma || ''),
          reconciledTeachers,
          resolvedSchool || undefined
        );
        const authChanged = !haveSameStringSet(d?.authorizedEmails, expectedAuthEmails);
        const schoolChanged = Boolean(norm && norm.changed);
        if (!schoolChanged && !authChanged) continue;

        const patch: Record<string, any> = {
          authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
          updatedAt: new Date().toISOString(),
          serverUpdatedAt: serverTimestamp(),
        };
        if (schoolChanged && resolvedSchool) {
          patch.schoolName = resolvedSchool.slice(0, 200);
        }
        studentPatches.push({ id: dSnap.id, patch });
      }
      await commitMergeWritesWithFallback('students', studentPatches);
    }

    // 5b. /classObservations collection: backfill schoolName and recompute authorizedEmails
    if (obsSnap) {
      const obsPatches: Array<{ id: string; patch: Record<string, any> }> = [];
      for (const dSnap of obsSnap.docs) {
        const d = dSnap.data();
        const creator =
          (d?.createdById ? teacherById.get(String(d.createdById)) : undefined) ||
          reconciledTeachers.find((t) => t.authUid && t.authUid === d?.ownerUid);
        const rawSchoolName = String(d?.schoolName || creator?.school?.name || '').trim();
        const norm = rawSchoolName ? normalizeLegacySchoolFields({ name: rawSchoolName }) : null;
        const resolvedSchool = norm ? norm.name : '';
        const expectedAuthEmails = computeAuthorizedEmailsForTurma(
          String(d?.turma || ''),
          reconciledTeachers,
          resolvedSchool || undefined
        );
        const authChanged = !haveSameStringSet(d?.authorizedEmails, expectedAuthEmails);
        const schoolChanged = Boolean(resolvedSchool && resolvedSchool !== String(d?.schoolName || '').trim());
        if (!schoolChanged && !authChanged) continue;

        const patch: Record<string, any> = {
          authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
          updatedAt: new Date().toISOString(),
          serverUpdatedAt: serverTimestamp(),
        };
        if (resolvedSchool) {
          patch.schoolName = resolvedSchool.slice(0, 200);
        }
        obsPatches.push({ id: dSnap.id, patch });
      }
      await commitMergeWritesWithFallback('classObservations', obsPatches);
    }

    // 6. /platformGoals collection: normalize schoolName
    const goalsSnap = await getDocs(query(collection(db, 'platformGoals'), limit(200))).catch(() => null);
    if (goalsSnap) {
      for (const dSnap of goalsSnap.docs) {
        const d = dSnap.data();
        const rawSchoolName = String(d?.schoolName || '').trim();
        if (!rawSchoolName) continue;
        const norm = normalizeLegacySchoolFields({ name: rawSchoolName });
        if (!norm.changed) continue;
        await setDoc(
          doc(db, 'platformGoals', dSnap.id),
          sanitizeForFirestore({
            schoolName: norm.name.slice(0, 200),
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: serverTimestamp(),
          }),
          { merge: true }
        ).catch(() => {});
      }
    }

    // 7. Clean localStorage & IndexedDB caches on this device
    if (typeof window !== 'undefined') {
      const normalizeTeacherObj = (t: Teacher): { next: Teacher; changed: boolean } => {
        if (!t?.school) return { next: t, changed: false };
        const norm = normalizeLegacySchoolFields(t.school);
        const matched = findCanonicalSchoolByIdOrName({
          schoolId: t.schoolId,
          schoolName: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
          catalog: remoteCatalogList,
        });
        const finalName = matched?.name || norm.name;
        const finalDir = matched?.diretoriaEnsino || norm.diretoriaEnsino;
        const finalMun = matched?.municipio || norm.municipio;
        const finalId = matched?.id || (finalDir ? toSchoolSlug(finalDir, finalName) : t.schoolId);
        const changed =
          norm.changed ||
          finalName !== t.school.name ||
          finalDir !== t.school.diretoriaEnsino ||
          finalMun !== t.school.municipio ||
          Boolean(finalId && finalId !== t.schoolId);
        if (!changed) return { next: t, changed: false };
        return {
          changed: true,
          next: {
            ...t,
            school: {
              name: finalName,
              diretoriaEnsino: finalDir,
              municipio: finalMun,
            },
            schoolId: finalId,
          },
        };
      };

      for (const [key, eventName] of [
        ['edugestor_active_users', 'edugestor_active_users_updated'],
        ['edugestor_pending_users', 'edugestor_pending_users_updated'],
        ['edugestor_revoked_users', 'edugestor_revoked_users_updated'],
      ] as const) {
        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as Teacher[];
          let anyChanged = false;
          const updated = parsed.map((u) => {
            const res = normalizeTeacherObj(u);
            if (res.changed) anyChanged = true;
            return res.next;
          });
          if (anyChanged) {
            localStorage.setItem(key, JSON.stringify(updated));
            window.dispatchEvent(new CustomEvent(eventName, { detail: updated }));
          }
        } catch {
          // ignore localStorage error
        }
      }

      for (const storage of [localStorage, sessionStorage]) {
        try {
          const rawSelf = storage.getItem('edugestor_teacher');
          if (rawSelf) {
            const parsedSelf = JSON.parse(rawSelf) as Teacher;
            const res = normalizeTeacherObj(parsedSelf);
            if (res.changed) {
              storage.setItem('edugestor_teacher', JSON.stringify(res.next));
            }
          }
        } catch {
          // ignore
        }
      }

      for (const [key, eventName] of [
        ['edugestor_turmas', 'edugestor_turmas_updated'],
        ['edugestor_scoped_goals_v2', 'edugestor_goals_updated'],
      ] as const) {
        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as Array<{ schoolName?: string }>;
          let anyChanged = false;
          const updated = parsed.map((item) => {
            if (!item?.schoolName) return item;
            const norm = normalizeLegacySchoolFields({ name: item.schoolName });
            if (!norm.changed) return item;
            anyChanged = true;
            return { ...item, schoolName: norm.name };
          });
          if (anyChanged) {
            localStorage.setItem(key, JSON.stringify(updated));
            window.dispatchEvent(new CustomEvent(eventName, { detail: updated }));
          }
        } catch {
          // ignore
        }
      }

      for (const sKey of ['edugestor_students', 'edugestor_students_backup']) {
        try {
          const raw = localStorage.getItem(sKey);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as Student[];
          let anyChanged = false;
          const updated = parsed.map((st) => {
            if (!st?.schoolName) return st;
            const canonical = canonicalizeSchoolName(st.schoolName);
            if (!canonical || canonical === st.schoolName) return st;
            anyChanged = true;
            return { ...st, schoolName: canonical };
          });
          if (anyChanged) {
            localStorage.setItem(sKey, JSON.stringify(updated));
          }
        } catch {
          // ignore
        }
      }

      try {
        const vaultData = await loadStudentsFromOfflineVault();
        if (vaultData.students && vaultData.students.length > 0) {
          let vaultChanged = false;
          const updatedVaultStudents = vaultData.students.map((st) => {
            if (!st?.schoolName) return st;
            const canonical = canonicalizeSchoolName(st.schoolName);
            if (!canonical || canonical === st.schoolName) return st;
            vaultChanged = true;
            return { ...st, schoolName: canonical };
          });
          if (vaultChanged) {
            await saveStudentsToOfflineVault(updatedVaultStudents, vaultData.vault || undefined);
          }
        }
      } catch {
        // ignore vault normalization warning
      }
    }
  } catch (error) {
    console.warn('Aviso ao reconciliar escolas legadas:', error);
  }
}

export interface ReconcileSchoolAccessResult {
  updatedTeachers: number;
  updatedUsers: number;
  updatedTurmas: number;
  updatedStudents: number;
  updatedObservations: number;
  failedWrites?: number;
  error?: string;
}

/**
 * Reconciles teacher turma access, /users RBAC turmas, and authorizedEmails across
 * /turmas, /students and /classObservations directly against Firestore for ANY approved
 * school manager (diretor, vice-diretor, coordenador, admin-geral, super-admin) or founder.
 */
export async function reconcileSchoolAccessInFirestore(options?: {
  targetSchoolName?: string;
  affectedTurmas?: string[];
  teachersContext?: Teacher[];
  syncUsersDocs?: boolean;
  preferContextOverRemote?: boolean;
}): Promise<ReconcileSchoolAccessResult> {
  const empty: ReconcileSchoolAccessResult = {
    updatedTeachers: 0,
    updatedUsers: 0,
    updatedTurmas: 0,
    updatedStudents: 0,
    updatedObservations: 0,
    failedWrites: 0,
  };
  if (!isFirebaseReadyForSync()) return { ...empty, error: 'Sessão em nuvem indisponível no momento.' };
  const isBootstrap = isBootstrapAdminAuth();
  const isSuper = isBootstrap || isCurrentUserSuperAdminInLocal();
  const isAdminUser = isCurrentUserAdminInLocal();
  const canReconcile = isSuper || isCurrentUserAdminOrFounderInLocal();
  if (!canReconcile) return empty;

  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const resolvedSchool = canonicalizeSchoolName(
    options?.targetSchoolName || getCurrentAuthenticatedSchoolName() || ''
  );
  const rbacExactSchool = !isSuper ? lastSyncedRbacSchoolName || resolvedSchool : resolvedSchool;
  if (!isSuper && !rbacExactSchool) return empty;

  try {
    // 1. Gather remote teachers scoped to the user's authority
    const remoteTeachersMap = new Map<string, { raw: any; normalized: Teacher }>();
    const collectTeacherSnap = (snap: any) => {
      snap?.forEach((dSnap: any) => {
        const raw = dSnap.data();
        const normalized = normalizeTeacherRecord(raw);
        remoteTeachersMap.set(dSnap.id, { raw, normalized });
      });
    };

    if (isSuper && !resolvedSchool) {
      collectTeacherSnap(await getDocs(query(collection(db, 'teachers'), limit(300))).catch(() => null));
    } else if (isSuper && resolvedSchool) {
      const [bySchoolSnap, byAdminSnap] = await Promise.all([
        getDocs(query(collection(db, 'teachers'), where('school.name', '==', resolvedSchool), limit(300))).catch(() => null),
        getDocs(query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower), limit(300))).catch(() => null),
      ]);
      collectTeacherSnap(bySchoolSnap);
      collectTeacherSnap(byAdminSnap);
    } else if (isAdminUser && rbacExactSchool) {
      const [bySchoolSnap, byAdminSnap] = await Promise.all([
        getDocs(query(collection(db, 'teachers'), where('school.name', '==', rbacExactSchool), limit(300))).catch(() => null),
        getDocs(query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower), limit(300))).catch(() => null),
      ]);
      collectTeacherSnap(bySchoolSnap);
      collectTeacherSnap(byAdminSnap);
    } else {
      collectTeacherSnap(await getDocs(query(collection(db, 'teachers'), where('email', '==', emailLower), limit(20))).catch(() => null));
    }

    // Merge remote teachers with caller-provided context (explicit UI mutations override remote only when preferContextOverRemote is true)
    const rosterByKey = new Map<string, Teacher>();
    for (const { normalized } of remoteTeachersMap.values()) {
      const k = normalized.email ? `e:${normalized.email.toLowerCase().trim()}` : `id:${normalized.id}`;
      rosterByKey.set(k, normalized);
    }
    for (const ct of options?.teachersContext || []) {
      const k = ct.email ? `e:${ct.email.toLowerCase().trim()}` : `id:${ct.id}`;
      if (options?.preferContextOverRemote || !rosterByKey.has(k)) {
        rosterByKey.set(k, ct);
      }
    }
    if (!options?.preferContextOverRemote) {
      for (const lt of getKnownTeachers()) {
        if (resolvedSchool && !belongsToSchool(lt.school?.name, resolvedSchool) && lt.role !== 'super-admin') continue;
        const k = lt.email ? `e:${lt.email.toLowerCase().trim()}` : `id:${lt.id}`;
        if (!rosterByKey.has(k)) rosterByKey.set(k, lt);
      }
    }
    const mergedRoster = Array.from(rosterByKey.values());
    if (mergedRoster.length > 0 && options?.preferContextOverRemote) {
      updateRemoteTeachersCache(mergedRoster);
    }

    // 2. Load remote turmas, students, and classObservations for target scope
    const remoteTurmasMap = new Map<string, any>();
    const remoteStudentsMap = new Map<string, any>();
    const remoteObsMap = new Map<string, any>();

    const collectSnapToMap = (target: Map<string, any>, snap: any) => {
      snap?.forEach((dSnap: any) => {
        target.set(dSnap.id, dSnap.data());
      });
    };

    if (isSuper && !resolvedSchool) {
      const [tS, sS, oS] = await Promise.all([
        getDocs(query(collection(db, 'turmas'), limit(300))).catch(() => null),
        getDocs(query(collection(db, 'students'), limit(1500))).catch(() => null),
        getDocs(query(collection(db, 'classObservations'), limit(500))).catch(() => null),
      ]);
      collectSnapToMap(remoteTurmasMap, tS);
      collectSnapToMap(remoteStudentsMap, sS);
      collectSnapToMap(remoteObsMap, oS);
    } else {
      const scopeQuerySchool = rbacExactSchool || resolvedSchool;
      const [tSchool, tAuth, sSchool, sAuth, oSchool, oAuth] = await Promise.all([
        scopeQuerySchool ? getDocs(query(collection(db, 'turmas'), where('schoolName', '==', scopeQuerySchool), limit(300))).catch(() => null) : Promise.resolve(null),
        getDocs(query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower), limit(300))).catch(() => null),
        scopeQuerySchool ? getDocs(query(collection(db, 'students'), where('schoolName', '==', scopeQuerySchool), limit(1500))).catch(() => null) : Promise.resolve(null),
        getDocs(query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500))).catch(() => null),
        scopeQuerySchool ? getDocs(query(collection(db, 'classObservations'), where('schoolName', '==', scopeQuerySchool), limit(500))).catch(() => null) : Promise.resolve(null),
        getDocs(query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500))).catch(() => null),
      ]);
      collectSnapToMap(remoteTurmasMap, tAuth);
      collectSnapToMap(remoteTurmasMap, tSchool);
      collectSnapToMap(remoteStudentsMap, sAuth);
      collectSnapToMap(remoteStudentsMap, sSchool);
      collectSnapToMap(remoteObsMap, oAuth);
      collectSnapToMap(remoteObsMap, oSchool);
    }

    // Build canonical turma display labels per school from Firestore + local
    const schoolTurmaLabels: string[] = [];
    for (const d of remoteTurmasMap.values()) {
      if (!resolvedSchool || belongsToSchool(d?.schoolName, resolvedSchool)) {
        if (d?.name) schoolTurmaLabels.push(String(d.name));
      }
    }
    for (const d of remoteStudentsMap.values()) {
      if (!resolvedSchool || belongsToSchool(d?.schoolName, resolvedSchool)) {
        if (d?.turma) schoolTurmaLabels.push(String(d.turma));
      }
    }

    // Canonicalize teacher.turmas & repair adminEmails/users docs when school admin executes reconciliation
    let updatedTeachers = 0;
    let updatedUsers = 0;
    let failedWrites = 0;
    let firstWriteError: string | undefined;

    if (isAdminUser) {
      const teacherPatches: Array<{ id: string; patch: Record<string, any> }> = [];
      for (const [docId, entry] of remoteTeachersMap.entries()) {
        const d = entry.raw;
        const schoolName = canonicalizeSchoolName(d?.school?.name) || resolvedSchool;
        if (resolvedSchool && !belongsToSchool(schoolName, resolvedSchool)) continue;

        const rosterMatch = mergedRoster.find(
          (t) =>
            t.id === docId ||
            (t.email && d?.email && t.email.toLowerCase().trim() === String(d.email).toLowerCase().trim())
        );
        const currentTurmas = Array.isArray(rosterMatch?.turmas)
          ? rosterMatch!.turmas
          : Array.isArray(d?.turmas)
            ? d.turmas
            : [];
        const canonTurmas = canonicalizeTeacherTurmasForSchool(currentTurmas, schoolTurmaLabels, schoolName);
        if (rosterMatch) rosterMatch.turmas = canonTurmas;

        const resolvedAuthUid = d?.authUid || rosterMatch?.authUid;
        const authUidMissingOnDoc = Boolean(!d?.authUid && rosterMatch?.authUid);
        const expectedAdmins = computeAdminEmails(mergedRoster, schoolName);
        const turmasChanged = JSON.stringify(canonTurmas) !== JSON.stringify(Array.isArray(d?.turmas) ? d.turmas : []);
        const adminsChanged = !haveSameStringSet(d?.adminEmails, expectedAdmins);
        if (turmasChanged || adminsChanged || authUidMissingOnDoc) {
          const patch: Record<string, any> = {
            turmas: canonTurmas.slice(0, 50),
            adminEmails: expectedAdmins,
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: serverTimestamp(),
          };
          if (authUidMissingOnDoc && rosterMatch?.authUid) {
            patch.authUid = rosterMatch.authUid;
          }
          teacherPatches.push({
            id: docId,
            patch,
          });
        }

        if (options?.syncUsersDocs !== false && resolvedAuthUid && d?.email?.toLowerCase().trim() !== BOOTSTRAP_ADMIN_EMAIL) {
          try {
            const uSnap = await getDoc(doc(db, 'users', String(resolvedAuthUid))).catch(() => null);
            const targetRole = rosterMatch?.role || d.role || 'professor';
            const targetStatus = rosterMatch?.status || d.status || 'approved';
            if (uSnap && uSnap.exists()) {
              const uData = uSnap.data();
              const uTurmasDiff = JSON.stringify(Array.isArray(uData.turmas) ? uData.turmas : []) !== JSON.stringify(canonTurmas);
              const uRoleDiff = targetRole && uData.role !== targetRole;
              const uStatusDiff = targetStatus && uData.status !== targetStatus;
              const uSchoolDiff = schoolName && uData.schoolName !== schoolName;
              const uTeacherDiff = uData.teacherId !== docId;
              if (uTurmasDiff || uRoleDiff || uStatusDiff || uSchoolDiff || uTeacherDiff) {
                await setDoc(
                  doc(db, 'users', String(resolvedAuthUid)),
                  sanitizeForFirestore({
                    role: targetRole,
                    status: targetStatus,
                    teacherId: docId,
                    turmas: canonTurmas.slice(0, 50),
                    schoolName: schoolName || uData.schoolName,
                    serverUpdatedAt: serverTimestamp(),
                  }),
                  { merge: true }
                );
                updatedUsers += 1;
              }
            } else if (d?.email) {
              await updateAuthUserAccountByAdmin(String(resolvedAuthUid), {
                role: targetRole,
                status: targetStatus,
                turmas: canonTurmas.slice(0, 50),
                schoolName: schoolName || d?.school?.name,
                schoolId: d?.schoolId,
                independentSchool: Boolean(d?.independentSchool),
                displayName: rosterMatch?.name || d?.name || 'Educador',
                teacherId: docId,
                email: String(d.email).toLowerCase().trim(),
              });
              updatedUsers += 1;
            }
          } catch (userErr: any) {
            failedWrites += 1;
            if (!firstWriteError) firstWriteError = userErr?.message || 'Falha ao atualizar /users na nuvem.';
          }
        }
      }
      const teacherRes = await commitMergeWritesWithFallback('teachers', teacherPatches);
      updatedTeachers = teacherRes.updated;
      failedWrites += teacherRes.failed;
      if (!firstWriteError && teacherRes.lastError) firstWriteError = teacherRes.lastError;
    }

    const matchesAffectedTurma = (turmaName?: string): boolean => {
      if (!options?.affectedTurmas || options.affectedTurmas.length === 0) return true;
      if (!turmaName) return false;
      return options.affectedTurmas.some((af) => areSameTurma(af, turmaName));
    };

    // 3. Reconcile /turmas authorizedEmails, schoolName, and canonical turma name
    const turmaPatches: Array<{ id: string; patch: Record<string, any> }> = [];
    for (const [docId, d] of remoteTurmasMap.entries()) {
      const tSchool = canonicalizeSchoolName(d?.schoolName) || resolvedSchool;
      if (resolvedSchool && !belongsToSchool(d?.schoolName, resolvedSchool)) continue;
      if (!matchesAffectedTurma(d?.name)) continue;
      const canonTurmaName = canonicalizeTurmaLabel(String(d?.name || '')) || String(d?.name || '').trim();
      const turmaTeacherNames = Array.isArray(d?.teachers) ? d.teachers.map((x: any) => String(x || '')) : [];
      const expectedAuthEmails = computeAuthorizedEmailsForTurma(
        canonTurmaName,
        mergedRoster,
        tSchool || undefined,
        turmaTeacherNames
      );
      const nameChanged = Boolean(canonTurmaName && canonTurmaName !== d?.name);
      if (!nameChanged && haveSameStringSet(d?.authorizedEmails, expectedAuthEmails) && (!tSchool || d?.schoolName === tSchool)) {
        continue;
      }
      const patch: Record<string, any> = {
        authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      };
      if (nameChanged) {
        patch.name = canonTurmaName.slice(0, 50);
      }
      if (tSchool && d?.schoolName !== tSchool) {
        patch.schoolName = tSchool.slice(0, 200);
      }
      turmaPatches.push({ id: docId, patch });
    }
    const turmaRes = await commitMergeWritesWithFallback('turmas', turmaPatches);
    const updatedTurmas = turmaRes.updated;
    failedWrites += turmaRes.failed;
    if (!firstWriteError && turmaRes.lastError) firstWriteError = turmaRes.lastError;

    // 4. Reconcile /students authorizedEmails, canonical schoolName, and canonical turma label
    const studentPatches: Array<{ id: string; patch: Record<string, any> }> = [];
    for (const [docId, d] of remoteStudentsMap.entries()) {
      const rawSchool = String(d?.schoolName || '').trim();
      const sSchool = canonicalizeSchoolName(rawSchool) || resolvedSchool;
      if (resolvedSchool && rawSchool && !belongsToSchool(rawSchool, resolvedSchool)) continue;
      if (!matchesAffectedTurma(d?.turma)) continue;
      const canonStudentTurma = canonicalizeTurmaLabel(String(d?.turma || '')) || String(d?.turma || '').trim();
      const expectedAuthEmails = computeAuthorizedEmailsForTurma(
        canonStudentTurma,
        mergedRoster,
        sSchool || undefined
      );
      const authSame = haveSameStringSet(d?.authorizedEmails, expectedAuthEmails);
      const schoolSame = !sSchool || d?.schoolName === sSchool;
      const turmaSame = !canonStudentTurma || d?.turma === canonStudentTurma;
      if (authSame && schoolSame && turmaSame) continue;
      const patch: Record<string, any> = {
        authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      };
      if (!turmaSame) {
        patch.turma = canonStudentTurma.slice(0, 50);
      }
      if (sSchool && d?.schoolName !== sSchool) {
        patch.schoolName = sSchool.slice(0, 200);
      }
      studentPatches.push({ id: docId, patch });
    }
    const studentRes = await commitMergeWritesWithFallback('students', studentPatches);
    const updatedStudents = studentRes.updated;
    failedWrites += studentRes.failed;
    if (!firstWriteError && studentRes.lastError) firstWriteError = studentRes.lastError;

    // 5. Reconcile /classObservations schoolName & authorizedEmails
    const obsPatches: Array<{ id: string; patch: Record<string, any> }> = [];
    for (const [docId, d] of remoteObsMap.entries()) {
      const creator = mergedRoster.find(
        (t) => t.id === d?.createdById || (t.authUid && t.authUid === d?.ownerUid)
      );
      const rawSchool = String(d?.schoolName || creator?.school?.name || '').trim();
      const oSchool = canonicalizeSchoolName(rawSchool) || resolvedSchool;
      if (resolvedSchool && rawSchool && !belongsToSchool(rawSchool, resolvedSchool)) continue;
      if (!matchesAffectedTurma(d?.turma)) continue;
      const expectedAuthEmails = computeAuthorizedEmailsForTurma(
        String(d?.turma || ''),
        mergedRoster,
        oSchool || undefined
      );
      const authSame = haveSameStringSet(d?.authorizedEmails, expectedAuthEmails);
      const schoolSame = !oSchool || d?.schoolName === oSchool;
      if (authSame && schoolSame) continue;
      const patch: Record<string, any> = {
        authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      };
      if (oSchool && d?.schoolName !== oSchool) {
        patch.schoolName = oSchool.slice(0, 200);
      }
      obsPatches.push({ id: docId, patch });
    }
    const obsRes = await commitMergeWritesWithFallback('classObservations', obsPatches);
    const updatedObservations = obsRes.updated;
    failedWrites += obsRes.failed;
    if (!firstWriteError && obsRes.lastError) firstWriteError = obsRes.lastError;

    return {
      updatedTeachers,
      updatedUsers,
      updatedTurmas,
      updatedStudents,
      updatedObservations,
      failedWrites,
      error: firstWriteError,
    };
  } catch (error: any) {
    console.warn('Aviso ao reconciliar acessos da escola no Firestore:', error);
    return {
      ...empty,
      failedWrites: 1,
      error: error?.message || 'Erro ao reconciliar acessos da escola no Firestore.',
    };
  }
}

export interface DeleteAccountResult {
  mode: 'self_deleted' | 'simulated_profile_deleted';
  deletedTeacherIds: string[];
}

export async function deleteOwnAccountInFirestore(
  firebaseUser: User,
  currentTeacher: Teacher
): Promise<DeleteAccountResult> {
  if (!firebaseUser?.uid || !firebaseUser.email || !firebaseUser.emailVerified) {
    throw new Error('Autentique sua conta Google antes de excluir o cadastro.');
  }
  if (!isNetworkOnline()) {
    throw new Error('Conecte-se à internet para confirmar a exclusão da sua conta na nuvem.');
  }

  const uid = firebaseUser.uid;
  const authEmailLower = normalizeEmailLower(firebaseUser.email);
  const targetEmailLower = normalizeEmailLower(currentTeacher.email);
  const isSimulating = isSuperAdminSimulatingProfile(currentTeacher, authEmailLower, BOOTSTRAP_ADMIN_EMAIL);

  if (!isSimulating && authEmailLower === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('A conta institucional matriz (SuperAdmin) não pode ser excluída.');
  }
  if (currentTeacher.id === 'dev_willian' || targetEmailLower === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('A conta institucional matriz (SuperAdmin) não pode ser excluída.');
  }

  const deletedTeacherIds: string[] = [];

  if (isSimulating) {
    // SuperAdmin deleting a simulated user profile (NEVER touches SuperAdmin's own auth/user doc)
    await recordAuditLogAndSync({
      action: 'delete_account',
      userId: 'dev_willian',
      userName: firebaseUser.displayName || 'Willian Arrepio',
      userRole: 'super-admin',
      details: `SuperAdmin excluiu o cadastro de ${currentTeacher.name}${targetEmailLower ? ` (${targetEmailLower})` : ''} em modo de simulação/gestão. Todos os prontuários, ocorrências, observações e históricos dos estudantes foram preservados integralmente na escola matriz.`,
      schoolName: currentTeacher.school?.name,
    }).catch(() => {});

    const teacherIdsToDelete = new Set<string>();
    if (targetEmailLower) {
      const byEmailSnap = await getDocs(
        query(collection(db, 'teachers'), where('email', '==', targetEmailLower), limit(15))
      ).catch(() => null);
      byEmailSnap?.forEach((dSnap) => {
        if (dSnap.id !== 'dev_willian') teacherIdsToDelete.add(dSnap.id);
      });
    }
    if (currentTeacher.authUid && currentTeacher.authUid !== uid) {
      const byTargetUidSnap = await getDocs(
        query(collection(db, 'teachers'), where('authUid', '==', currentTeacher.authUid), limit(15))
      ).catch(() => null);
      byTargetUidSnap?.forEach((dSnap) => {
        const dEmail = normalizeEmailLower(dSnap.data()?.email);
        if (dSnap.id !== 'dev_willian' && dEmail !== BOOTSTRAP_ADMIN_EMAIL) {
          teacherIdsToDelete.add(dSnap.id);
        }
      });
    }
    if (currentTeacher.id && currentTeacher.id !== 'dev_willian') {
      const safeTargetId = toValidDocId(currentTeacher.id, 'prof');
      if (!teacherIdsToDelete.has(safeTargetId)) {
        const directSnap = await getDoc(doc(db, 'teachers', safeTargetId)).catch(() => null);
        if (directSnap?.exists()) {
          const dEmail = normalizeEmailLower(directSnap.data()?.email);
          if (dEmail !== BOOTSTRAP_ADMIN_EMAIL) {
            teacherIdsToDelete.add(safeTargetId);
          }
        }
      }
    }

    for (const tid of teacherIdsToDelete) {
      await deleteDoc(doc(db, 'teachers', tid)).catch((err) => {
        const code = String((err as any)?.code || '').toLowerCase();
        if (!code.includes('not-found')) throw err;
      });
      remoteTeacherMeta.delete(tid);
      deletedTeacherIds.push(tid);
    }

    if (currentTeacher.authUid && currentTeacher.authUid !== uid) {
      const safeTargetUid = toValidDocId(currentTeacher.authUid, 'usr');
      const targetUserSnap = await getDoc(doc(db, 'users', safeTargetUid)).catch(() => null);
      if (targetUserSnap?.exists()) {
        const uEmail = normalizeEmailLower(targetUserSnap.data()?.email);
        if (uEmail !== BOOTSTRAP_ADMIN_EMAIL) {
          await deleteDoc(doc(db, 'users', safeTargetUid)).catch((err) => {
            const code = String((err as any)?.code || '').toLowerCase();
            if (!code.includes('not-found')) throw err;
          });
        }
      }
    }

    removeTeacherFromLocalRosters(currentTeacher, BOOTSTRAP_ADMIN_EMAIL, currentTeacher.authUid);
    return {
      mode: 'simulated_profile_deleted',
      deletedTeacherIds,
    };
  }

  // Standard user self-deletion
  // 1. Register audit log while RBAC user document is still active (best-effort so pending/unlinked users are never blocked)
  await recordAuditLogAndSync({
    action: 'self_delete_account',
    userId: currentTeacher.id,
    userName: currentTeacher.name,
    userRole: currentTeacher.role,
    details: `Usuário ${currentTeacher.name} (${authEmailLower}) solicitou exclusão da própria conta. Todos os prontuários, ocorrências, observações e históricos dos estudantes foram preservados integralmente na escola matriz.`,
    schoolName: currentTeacher.school.name,
  }).catch(() => {});

  // 2. Delete all existing /teachers documents owned by this user (without touching students, timelines, observations, or auditLogs)
  const teacherIdsToDelete = new Set<string>();
  const byEmailSnap = await getDocs(
    query(collection(db, 'teachers'), where('email', '==', authEmailLower), limit(15))
  ).catch(() => null);
  byEmailSnap?.forEach((dSnap) => teacherIdsToDelete.add(dSnap.id));

  const byUidSnap = await getDocs(
    query(collection(db, 'teachers'), where('authUid', '==', uid), limit(15))
  ).catch(() => null);
  byUidSnap?.forEach((dSnap) => teacherIdsToDelete.add(dSnap.id));

  if (currentTeacher.id) {
    const safeCurrentId = toValidDocId(currentTeacher.id, 'prof');
    if (!teacherIdsToDelete.has(safeCurrentId)) {
      const directSnap = await getDoc(doc(db, 'teachers', safeCurrentId)).catch(() => null);
      if (directSnap?.exists()) {
        const dData = directSnap.data();
        const dEmail = normalizeEmailLower(dData?.email);
        if (dData?.authUid === uid || dEmail === authEmailLower) {
          teacherIdsToDelete.add(safeCurrentId);
        }
      }
    }
  }

  for (const tid of teacherIdsToDelete) {
    await deleteDoc(doc(db, 'teachers', tid)).catch((err) => {
      const code = String((err as any)?.code || '').toLowerCase();
      if (!code.includes('not-found')) throw err;
    });
    remoteTeacherMeta.delete(tid);
    deletedTeacherIds.push(tid);
  }

  // 3. Delete RBAC /users/{uid} document if present
  const userSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
  if (!userSnap || userSnap.exists()) {
    await deleteDoc(doc(db, 'users', uid)).catch((err) => {
      const code = String((err as any)?.code || '').toLowerCase();
      if (!code.includes('not-found') && !code.includes('permission-denied')) throw err;
    });
  }

  // 4. Remove user identity from local rosters/session while preserving student data & logs
  removeTeacherFromLocalRosters(
    { ...currentTeacher, email: currentTeacher.email || authEmailLower },
    BOOTSTRAP_ADMIN_EMAIL,
    uid
  );
  if (typeof window !== 'undefined') {
    localStorage.removeItem('edugestor_teacher');
    sessionStorage.removeItem('edugestor_teacher');
    sessionStorage.removeItem('edugestor_superadmin_session');
  }

  // 5. Delete Firebase Auth user if recent login allows, otherwise sign out cleanly
  setSigningOutState(true);
  try {
    await deleteUser(firebaseUser);
  } catch {
    // requires-recent-login or popup-less deletion fallback: sign out cleanly since Firestore account is already deleted
  } finally {
    await signOutFirebase().catch(() => {});
  }

  return {
    mode: 'self_deleted',
    deletedTeacherIds,
  };
}

// --- SCHOOLS DIRECTORY COLLECTION ---
export async function registerSchoolToFirestore(entry: SchoolDirectoryEntry): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.email || !auth.currentUser.emailVerified || !isNetworkOnline()) return;
  const norm = normalizeLegacySchoolFields({
    name: entry.name,
    diretoriaEnsino: entry.diretoriaEnsino,
    municipio: entry.municipio,
  });
  const canonicalId = toSchoolSlug(norm.diretoriaEnsino, norm.name);
  const safeId = toValidDocId(canonicalId || entry.id, 'esc');
  const ref = doc(db, 'schools', safeId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return;
    await setDoc(
      ref,
      sanitizeForFirestore({
        id: safeId,
        name: norm.name.slice(0, 200),
        diretoriaEnsino: norm.diretoriaEnsino.slice(0, 120),
        municipio: (norm.municipio || 'São Paulo').slice(0, 120),
        createdByUid: auth.currentUser.uid,
        createdByEmail: auth.currentUser.email.toLowerCase().trim(),
        createdAt: entry.createdAt || new Date().toISOString(),
        serverCreatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    console.warn('Aviso ao registrar escola em /schools:', error);
  }
}

export async function updateSchoolInFirestore(entry: SchoolDirectoryEntry): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.email || !auth.currentUser.emailVerified || !isNetworkOnline()) return;
  const norm = normalizeLegacySchoolFields({
    name: entry.name,
    diretoriaEnsino: entry.diretoriaEnsino,
    municipio: entry.municipio,
  });
  const safeId = toValidDocId(entry.id, 'esc');
  const ref = doc(db, 'schools', safeId);
  const snap = await getDoc(ref).catch(() => null);
  if (snap && snap.exists()) {
    await setDoc(
      ref,
      sanitizeForFirestore({
        name: norm.name.slice(0, 200),
        diretoriaEnsino: norm.diretoriaEnsino.slice(0, 120),
        municipio: (norm.municipio || 'São Paulo').slice(0, 120),
        updatedAt: new Date().toISOString(),
        updatedByUid: auth.currentUser.uid,
        serverUpdatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
  } else {
    await setDoc(
      ref,
      sanitizeForFirestore({
        id: safeId,
        name: norm.name.slice(0, 200),
        diretoriaEnsino: norm.diretoriaEnsino.slice(0, 120),
        municipio: (norm.municipio || 'São Paulo').slice(0, 120),
        createdByUid: auth.currentUser.uid,
        createdByEmail: auth.currentUser.email.toLowerCase().trim(),
        createdAt: entry.createdAt || new Date().toISOString(),
        serverCreatedAt: serverTimestamp(),
      })
    );
  }
}

export interface SchoolMergeResult {
  updatedTeachers: number;
  updatedUsers: number;
  updatedTurmas: number;
  updatedStudents: number;
  updatedGoals: number;
  removedSchools: number;
}

export async function mergeSchoolsInFirestore(params: {
  sourceEntries: SchoolDirectoryEntry[];
  targetEntry: SchoolDirectoryEntry;
  auditActor: Teacher;
}): Promise<SchoolMergeResult> {
  if (!auth.currentUser || !auth.currentUser.emailVerified || !isNetworkOnline()) {
    throw new Error('Conecte-se à internet com conta autenticada para mesclar escolas na nuvem.');
  }
  const emailLower = auth.currentUser.email?.toLowerCase().trim() || '';
  const normTarget = normalizeLegacySchoolFields({
    name: params.targetEntry.name,
    diretoriaEnsino: params.targetEntry.diretoriaEnsino,
    municipio: params.targetEntry.municipio,
  });
  const targetId = toValidDocId(
    params.targetEntry.id || toSchoolSlug(normTarget.diretoriaEnsino, normTarget.name),
    'esc'
  );
  const canonicalTarget: SchoolDirectoryEntry = {
    ...params.targetEntry,
    id: targetId,
    name: normTarget.name,
    diretoriaEnsino: normTarget.diretoriaEnsino,
    municipio: normTarget.municipio || 'São Paulo',
  };

  const sourceIds = new Set(params.sourceEntries.map((s) => s.id).filter(Boolean));
  const sourceNames = params.sourceEntries.map((s) => s.name).filter(Boolean);
  const sourceNameNormSet = new Set(sourceNames.map((n) => normalizeSchoolText(canonicalizeSchoolName(n) || n)));
  const sourceDirPairSet = new Set(
    params.sourceEntries.map(
      (s) => `${normalizeSchoolText(s.diretoriaEnsino)}::${normalizeSchoolText(canonicalizeSchoolName(s.name) || s.name)}`
    )
  );

  // 1. Ensure canonical target exists in /schools
  await updateSchoolInFirestore(canonicalTarget);

  // 2. Load teachers, users, turmas, students, platformGoals
  const [teachersSnap, usersSnap, turmasSnap, studentsSnap, goalsSnap] = await Promise.all([
    getDocs(query(collection(db, 'teachers'), limit(300))),
    getDocs(query(collection(db, 'users'), limit(300))),
    getDocs(query(collection(db, 'turmas'), limit(300))),
    getDocs(query(collection(db, 'students'), limit(1500))),
    getDocs(query(collection(db, 'platformGoals'), limit(200))),
  ]);

  const allTeachers: Teacher[] = [];
  const teacherChanges: Array<{ id: string; raw: any; nextTeacher: Teacher }> = [];

  teachersSnap.forEach((dSnap) => {
    const raw = dSnap.data();
    const t = normalizeTeacherRecord(raw);
    const tNameNorm = normalizeSchoolText(canonicalizeSchoolName(t.school?.name) || t.school?.name || '');
    const tPair = `${normalizeSchoolText(t.school?.diretoriaEnsino || '')}::${tNameNorm}`;
    const isMatch =
      (t.schoolId && sourceIds.has(t.schoolId)) ||
      sourceDirPairSet.has(tPair) ||
      (tNameNorm && sourceNameNormSet.has(tNameNorm) && t.schoolId !== targetId && normalizeSchoolText(t.school?.name || '') !== normalizeSchoolText(canonicalTarget.name));

    if (isMatch) {
      const updatedT: Teacher = {
        ...t,
        id: dSnap.id,
        schoolId: targetId,
        school: {
          name: canonicalTarget.name,
          diretoriaEnsino: canonicalTarget.diretoriaEnsino,
          municipio: canonicalTarget.municipio,
        },
      };
      allTeachers.push(updatedT);
      teacherChanges.push({ id: dSnap.id, raw, nextTeacher: updatedT });
    } else {
      allTeachers.push({ ...t, id: dSnap.id });
    }
  });

  const cleanAllTeachers = deduplicateTeachers(allTeachers);
  const teacherById = new Map<string, Teacher>(cleanAllTeachers.map((t) => [t.id, t]));
  const teacherByEmail = new Map<string, Teacher>(
    cleanAllTeachers.filter((t) => t.email).map((t) => [t.email!.toLowerCase().trim(), t])
  );

  // Apply teacher updates
  for (const ch of teacherChanges) {
    const expectedAdminEmails = computeAdminEmails(cleanAllTeachers, canonicalTarget.name);
    await setDoc(
      doc(db, 'teachers', ch.id),
      sanitizeForFirestore({
        school: ch.nextTeacher.school,
        schoolId: targetId,
        adminEmails: expectedAdminEmails,
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
  }

  // Apply user RBAC updates
  let updatedUsers = 0;
  for (const dSnap of usersSnap.docs) {
    const d = dSnap.data();
    const matchedTeacher =
      (d.teacherId ? teacherById.get(String(d.teacherId)) : undefined) ||
      (d.email ? teacherByEmail.get(String(d.email).toLowerCase().trim()) : undefined);
    const uNameNorm = normalizeSchoolText(canonicalizeSchoolName(d.schoolName) || d.schoolName || '');
    const isMatch =
      (d.schoolId && sourceIds.has(String(d.schoolId))) ||
      (matchedTeacher && matchedTeacher.schoolId === targetId) ||
      (uNameNorm && sourceNameNormSet.has(uNameNorm));
    if (!isMatch) continue;
    const needsUpdate = d.schoolName !== canonicalTarget.name || d.schoolId !== targetId;
    if (!needsUpdate) continue;
    await setDoc(
      doc(db, 'users', dSnap.id),
      sanitizeForFirestore({
        schoolName: canonicalTarget.name.slice(0, 200),
        schoolId: targetId,
        serverUpdatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    updatedUsers += 1;
  }

  // Apply turmas updates
  let updatedTurmas = 0;
  const turmaBatchItems: Array<{ id: string; patch: Record<string, any> }> = [];
  turmasSnap.forEach((dSnap) => {
    const d = dSnap.data();
    const sNorm = normalizeSchoolText(canonicalizeSchoolName(d.schoolName) || d.schoolName || '');
    if (!sNorm || (!sourceNameNormSet.has(sNorm) && sNorm !== normalizeSchoolText(canonicalTarget.name))) return;
    const turmaTeacherNames = Array.isArray(d.teachers) ? d.teachers.map((x: any) => String(x || '')) : [];
    const expectedAuthEmails = computeAuthorizedEmailsForTurma(
      String(d.name || ''),
      cleanAllTeachers,
      canonicalTarget.name,
      turmaTeacherNames
    );
    const schoolDiff = d.schoolName !== canonicalTarget.name;
    const authDiff = !haveSameStringSet(d.authorizedEmails, expectedAuthEmails);
    if (!schoolDiff && !authDiff) return;
    turmaBatchItems.push({
      id: dSnap.id,
      patch: {
        schoolName: canonicalTarget.name.slice(0, 200),
        authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      },
    });
  });
  for (let i = 0; i < turmaBatchItems.length; i += 400) {
    const batch = writeBatch(db);
    for (const item of turmaBatchItems.slice(i, i + 400)) {
      batch.set(doc(db, 'turmas', item.id), sanitizeForFirestore(item.patch), { merge: true });
    }
    await batch.commit();
  }
  updatedTurmas = turmaBatchItems.length;

  // Apply students updates
  let updatedStudents = 0;
  const studentBatchItems: Array<{ id: string; patch: Record<string, any> }> = [];
  studentsSnap.forEach((dSnap) => {
    const d = dSnap.data();
    const sNorm = normalizeSchoolText(canonicalizeSchoolName(d.schoolName) || d.schoolName || '');
    if (!sNorm || (!sourceNameNormSet.has(sNorm) && sNorm !== normalizeSchoolText(canonicalTarget.name))) return;
    const expectedAuthEmails = computeAuthorizedEmailsForTurma(
      String(d.turma || ''),
      cleanAllTeachers,
      canonicalTarget.name
    );
    const schoolDiff = d.schoolName !== canonicalTarget.name;
    const authDiff = !haveSameStringSet(d.authorizedEmails, expectedAuthEmails);
    if (!schoolDiff && !authDiff) return;
    studentBatchItems.push({
      id: dSnap.id,
      patch: {
        schoolName: canonicalTarget.name.slice(0, 200),
        authorizedEmails: expectedAuthEmails.length > 0 ? expectedAuthEmails : [BOOTSTRAP_ADMIN_EMAIL],
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      },
    });
  });
  for (let i = 0; i < studentBatchItems.length; i += 400) {
    const batch = writeBatch(db);
    for (const item of studentBatchItems.slice(i, i + 400)) {
      batch.set(doc(db, 'students', item.id), sanitizeForFirestore(item.patch), { merge: true });
    }
    await batch.commit();
  }
  updatedStudents = studentBatchItems.length;

  // Apply platformGoals updates
  let updatedGoals = 0;
  for (const dSnap of goalsSnap.docs) {
    const d = dSnap.data();
    const sNorm = normalizeSchoolText(canonicalizeSchoolName(d.schoolName) || d.schoolName || '');
    if (!sNorm || !sourceNameNormSet.has(sNorm) || d.schoolName === canonicalTarget.name) continue;
    await setDoc(
      doc(db, 'platformGoals', dSnap.id),
      sanitizeForFirestore({
        schoolName: canonicalTarget.name.slice(0, 200),
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    updatedGoals += 1;
  }

  // Delete obsolete duplicate /schools docs
  let removedSchools = 0;
  for (const srcId of sourceIds) {
    if (!srcId || srcId === targetId) continue;
    await deleteDoc(doc(db, 'schools', srcId)).catch(() => {});
    removedSchools += 1;
  }

  // Propagate locally (localStorage + IndexedDB)
  applyLocalSchoolCatalogChanges({
    sourceIds: Array.from(sourceIds),
    sourceNames,
    target: canonicalTarget,
    removeSourcesFromCatalog: true,
  });

  try {
    const vaultData = await loadStudentsFromOfflineVault();
    if (vaultData.students && vaultData.students.length > 0) {
      let vaultChanged = false;
      const updatedVaultStudents = vaultData.students.map((st) => {
        const sNorm = normalizeSchoolText(canonicalizeSchoolName(st.schoolName) || st.schoolName || '');
        if (sNorm && sourceNameNormSet.has(sNorm) && st.schoolName !== canonicalTarget.name) {
          vaultChanged = true;
          return { ...st, schoolName: canonicalTarget.name };
        }
        return st;
      });
      if (vaultChanged) {
        await saveStudentsToOfflineVault(updatedVaultStudents, vaultData.vault || undefined);
      }
    }
  } catch {
    // ignore vault error
  }

  recordAuditLog({
    action: 'merge_school_catalog',
    userId: params.auditActor.id,
    userName: params.auditActor.name,
    userRole: params.auditActor.role,
    details: `Mesclagem no catálogo escolar executada por ${emailLower}: [${params.sourceEntries
      .map((s) => `${s.name} (DE ${s.diretoriaEnsino})`)
      .join(', ')}] -> "${canonicalTarget.name}" (DE ${canonicalTarget.diretoriaEnsino}). Atualizados: ${teacherChanges.length} usuário(s), ${updatedTurmas} turma(s), ${updatedStudents} aluno(s), ${updatedGoals} meta(s).`,
    schoolName: canonicalTarget.name,
  });

  return {
    updatedTeachers: teacherChanges.length,
    updatedUsers,
    updatedTurmas,
    updatedStudents,
    updatedGoals,
    removedSchools,
  };
}

function deduplicateRemoteSchools(rawList: SchoolDirectoryEntry[]): SchoolDirectoryEntry[] {
  const bySlug = new Map<string, SchoolDirectoryEntry>();
  for (const item of rawList) {
    const canonicalId = toSchoolSlug(item.diretoriaEnsino, item.name);
    if (!bySlug.has(canonicalId)) {
      bySlug.set(canonicalId, { ...item, id: canonicalId });
    }
  }
  return Array.from(bySlug.values());
}

export async function fetchSchoolsFromFirestore(): Promise<SchoolDirectoryEntry[]> {
  if (!auth.currentUser || !auth.currentUser.emailVerified || !isNetworkOnline()) return [];
  try {
    const snap = await getDocs(query(collection(db, 'schools'), limit(300)));
    const list: SchoolDirectoryEntry[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d?.name && d?.diretoriaEnsino) {
        const norm = normalizeLegacySchoolFields({
          name: String(d.name),
          diretoriaEnsino: String(d.diretoriaEnsino),
          municipio: String(d.municipio || 'São Paulo'),
        });
        list.push({
          id: norm.changed ? toSchoolSlug(norm.diretoriaEnsino, norm.name) : docSnap.id,
          name: norm.name,
          diretoriaEnsino: norm.diretoriaEnsino,
          municipio: norm.municipio,
          createdByUid: d.createdByUid,
          createdByEmail: d.createdByEmail,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          updatedByUid: d.updatedByUid,
        });
      }
    });
    return deduplicateRemoteSchools(list);
  } catch {
    return [];
  }
}

export function subscribeToSchools(
  onUpdate: (schools: SchoolDirectoryEntry[]) => void,
  onError?: (err: Error) => void
) {
  if (!auth.currentUser || !auth.currentUser.emailVerified || !isNetworkOnline()) return () => {};
  try {
    return onSnapshot(
      query(collection(db, 'schools'), limit(300)),
      (snapshot) => {
        const list: SchoolDirectoryEntry[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          if (d?.name && d?.diretoriaEnsino) {
            const norm = normalizeLegacySchoolFields({
              name: String(d.name),
              diretoriaEnsino: String(d.diretoriaEnsino),
              municipio: String(d.municipio || 'São Paulo'),
            });
            list.push({
              id: norm.changed ? toSchoolSlug(norm.diretoriaEnsino, norm.name) : docSnap.id,
              name: norm.name,
              diretoriaEnsino: norm.diretoriaEnsino,
              municipio: norm.municipio,
              createdByUid: d.createdByUid,
              createdByEmail: d.createdByEmail,
              createdAt: d.createdAt,
              updatedAt: d.updatedAt,
              updatedByUid: d.updatedByUid,
            });
          }
        });
        onUpdate(deduplicateRemoteSchools(list));
      },
      (error) => {
        if (onError) onError(error);
      }
    );
  } catch {
    return () => {};
  }
}

// --- STUDENTS COLLECTION ---
function isCurrentUserAdminInLocal(): boolean {
  if (isBootstrapAdminAuth()) return true;
  const uid = auth.currentUser?.uid;
  if (uid && lastSyncedRbacUid === uid && lastSyncedRbacRole) {
    return lastSyncedRbacStatus === 'approved' && ADMIN_ROLES.has(lastSyncedRbacRole);
  }
  const email = auth.currentUser?.email?.toLowerCase().trim();
  if (!email) return false;
  const matched = getKnownTeachers().find((t) => t.email?.toLowerCase().trim() === email);
  return Boolean(matched && ADMIN_ROLES.has(matched.role) && matched.status !== 'revoked' && matched.status !== 'rejected');
}

function isCurrentUserSuperAdminInLocal(): boolean {
  if (isBootstrapAdminAuth()) return true;
  const uid = auth.currentUser?.uid;
  if (uid && lastSyncedRbacUid === uid && lastSyncedRbacStatus === 'approved' && lastSyncedRbacRole === 'super-admin') {
    return true;
  }
  const email = auth.currentUser?.email?.toLowerCase().trim();
  if (!email) return false;
  const matched = getKnownTeachers().find((t) => t.email?.toLowerCase().trim() === email);
  return Boolean(matched && matched.role === 'super-admin' && matched.status !== 'revoked' && matched.status !== 'rejected');
}

function isCurrentUserAdminOrFounderInLocal(): boolean {
  if (isCurrentUserAdminInLocal()) return true;
  const email = auth.currentUser?.email?.toLowerCase().trim();
  if (!email) return false;
  const matched = getKnownTeachers().find((t) => t.email?.toLowerCase().trim() === email);
  return Boolean(matched && matched.independentSchool && matched.status !== 'revoked' && matched.status !== 'rejected');
}

function sanitizeStudentAeeProfile(aeeProfile?: Student['aeeProfile']): Record<string, any> | undefined {
  if (!aeeProfile || typeof aeeProfile !== 'object') return undefined;
  const candidate: Record<string, any> = {};
  if (typeof aeeProfile.hasPei === 'boolean') candidate.hasPei = aeeProfile.hasPei;
  if (aeeProfile.learningProfile) candidate.learningProfile = String(aeeProfile.learningProfile).trim().slice(0, 500);
  if (aeeProfile.adaptations) candidate.adaptations = String(aeeProfile.adaptations).trim().slice(0, 500);
  if (aeeProfile.allergies) candidate.allergies = String(aeeProfile.allergies).trim().slice(0, 500);
  if (aeeProfile.medications) candidate.medications = String(aeeProfile.medications).trim().slice(0, 500);
  if (aeeProfile.emergencyContact) candidate.emergencyContact = String(aeeProfile.emergencyContact).trim().slice(0, 200);
  return Object.keys(candidate).length > 0 ? candidate : undefined;
}

function sanitizeStudentTimeline(timeline?: Student['timeline']) {
  return Array.isArray(timeline)
    ? timeline.slice(0, 500).map((ev) => {
        if (!ev || typeof ev !== 'object') return ev;
        if (!Array.isArray(ev.mediaRefs)) return ev;
        const safeMediaRefs = ev.mediaRefs.slice(0, 10).map((ref) => ({
          id: String(ref?.id || '').slice(0, 128),
          kind: ref?.kind === 'audio' ? 'audio' : 'photo',
          name: String(ref?.name || 'midia').slice(0, 200),
          mimeType: String(ref?.mimeType || 'application/octet-stream').slice(0, 100),
          durationSec: typeof ref?.durationSec === 'number' && Number.isFinite(ref.durationSec) ? ref.durationSec : undefined,
          sizeBytes: typeof ref?.sizeBytes === 'number' && Number.isFinite(ref.sizeBytes) ? ref.sizeBytes : undefined,
          createdAt: String(ref?.createdAt || new Date().toISOString()).slice(0, 64),
        }));
        return { ...ev, mediaRefs: safeMediaRefs };
      })
    : [];
}

async function getDocPreferServer(docRef: ReturnType<typeof doc>) {
  if (isNetworkOnline()) {
    try {
      return await getDocFromServer(docRef);
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      if (!code.includes('unavailable') && !msg.includes('offline') && !msg.includes('failed to get document')) {
        throw err;
      }
    }
  }
  return await getDoc(docRef);
}

export function buildProfessorStudentUpdatePatch(student: Student): Record<string, any> {
  const patch: Record<string, any> = {
    timeline: sanitizeStudentTimeline(student.timeline),
    metrics: student.metrics || { alura: 0, leiaSp: 0, tarefaSp: 0, matific: 0, speak: 0, redacaoPaulista: 0 },
    updatedAt: new Date().toISOString(),
    serverUpdatedAt: serverTimestamp(),
  };

  if (student.platformStatus === 'sim' || student.platformStatus === 'nao' || student.platformStatus === 'parcial') {
    patch.platformStatus = student.platformStatus;
  }
  if (Array.isArray(student.pendingPlatforms)) {
    patch.pendingPlatforms = student.pendingPlatforms.slice(0, 10);
  }
  if (student.platformStatusUpdatedAt) {
    patch.platformStatusUpdatedAt = String(student.platformStatusUpdatedAt).slice(0, 64);
  }
  if (student.platformStatusUpdatedBy) {
    patch.platformStatusUpdatedBy = String(student.platformStatusUpdatedBy).slice(0, 150);
  }
  if (student.generalObservations !== undefined) {
    patch.generalObservations = student.generalObservations
      ? String(student.generalObservations).slice(0, 2000)
      : deleteField();
  }
  if (student.specialNeeds !== undefined) {
    patch.specialNeeds = student.specialNeeds
      ? String(student.specialNeeds).slice(0, 500)
      : deleteField();
  }
  const sanitizedAeeProfile = sanitizeStudentAeeProfile(student.aeeProfile);
  if (sanitizedAeeProfile) {
    patch.aeeProfile = sanitizedAeeProfile;
  }

  return sanitizeForFirestore(patch);
}

export function buildStudentPayload(student: Student, existingMeta?: RemoteMeta, teachersContext?: Teacher[]) {
  const uid = auth.currentUser?.uid || 'system';
  const canRefreshAuthEmails = isCurrentUserAdminOrFounderInLocal();
  const safeId = toValidDocId(student.id, 'st');
  const fallbackSchool = !isBootstrapAdminAuth() ? getCurrentAuthenticatedSchoolName() : undefined;
  const canonicalSchool = canonicalizeSchoolName(student.schoolName || fallbackSchool || '');
  const mergedRoster = mergeTeachersRosterSafely(teachersContext);
  const canTrustRoster = Boolean(hasLoadedRemoteTeachers || mergedRoster.some((t) => Boolean(t.authUid)));
  const computedEmails = computeAuthorizedEmailsForTurma(
    student.turma,
    mergedRoster,
    canonicalSchool || student.schoolName
  );
  let authorizedEmails: string[];
  if ((!canRefreshAuthEmails || !canTrustRoster) && existingMeta?.authorizedEmails && existingMeta.authorizedEmails.length > 0) {
    const revoked = getKnownRevokedEmails(mergedRoster);
    const merged = new Set<string>(computedEmails);
    for (const prevEmail of existingMeta.authorizedEmails) {
      const clean = String(prevEmail || '').toLowerCase().trim();
      if (clean && !revoked.has(clean)) merged.add(clean);
    }
    authorizedEmails = Array.from(merged).slice(0, 30);
  } else {
    authorizedEmails = computedEmails;
  }

  const safeAttendance =
    typeof student.attendanceRate === 'number' && !Number.isNaN(student.attendanceRate)
      ? Math.min(100, Math.max(0, student.attendanceRate))
      : 100;

  const sanitizedAeeProfile = sanitizeStudentAeeProfile(student.aeeProfile);
  const sanitizedTimeline = sanitizeStudentTimeline(student.timeline);

  const rawPayload: Record<string, any> = {
    id: safeId,
    ra: (String(student.ra || '').trim() || 'S/RA').slice(0, 64),
    name: (String(student.name || '').trim() || 'Estudante').slice(0, 150),
    turma: (canonicalizeTurmaLabel(student.turma) || String(student.turma || '').trim() || 'Sem Turma').slice(0, 50),
    birthDate: student.birthDate ? String(student.birthDate).slice(0, 32) : undefined,
    photoUrl: student.photoUrl && String(student.photoUrl).length <= 500 ? String(student.photoUrl) : undefined,
    responsibles: Array.isArray(student.responsibles) ? student.responsibles.slice(0, 10) : [],
    specialNeeds: student.specialNeeds ? String(student.specialNeeds).slice(0, 500) : undefined,
    aeeProfile: sanitizedAeeProfile,
    generalObservations: student.generalObservations ? String(student.generalObservations).slice(0, 2000) : undefined,
    administrativeNotes: student.administrativeNotes ? String(student.administrativeNotes).slice(0, 2000) : undefined,
    metrics: student.metrics || { alura: 0, leiaSp: 0, tarefaSp: 0, matific: 0, speak: 0, redacaoPaulista: 0 },
    platformStatus:
      student.platformStatus === 'sim' || student.platformStatus === 'nao' || student.platformStatus === 'parcial'
        ? student.platformStatus
        : undefined,
    pendingPlatforms: Array.isArray(student.pendingPlatforms) ? student.pendingPlatforms.slice(0, 10) : undefined,
    platformStatusUpdatedAt: student.platformStatusUpdatedAt
      ? String(student.platformStatusUpdatedAt).slice(0, 64)
      : undefined,
    platformStatusUpdatedBy: student.platformStatusUpdatedBy
      ? String(student.platformStatusUpdatedBy).slice(0, 150)
      : undefined,
    attendanceRate: safeAttendance,
    timeline: sanitizedTimeline,
    status:
      student.status === 'active' || student.status === 'archived' || student.status === 'transferred_school'
        ? student.status
        : undefined,
    archivedAt: student.archivedAt ? String(student.archivedAt).slice(0, 64) : undefined,
    archivedReason: student.archivedReason ? String(student.archivedReason).slice(0, 500) : undefined,
    destinationSchool: student.destinationSchool ? String(student.destinationSchool).slice(0, 200) : undefined,
    transferHistory: Array.isArray(student.transferHistory) ? student.transferHistory.slice(0, 50) : undefined,
    schoolName: canonicalSchool ? canonicalSchool.slice(0, 200) : undefined,
    callNumber:
      typeof student.callNumber === 'number' && Number.isFinite(student.callNumber) && student.callNumber >= 0
        ? Math.min(999, Math.round(student.callNumber))
        : undefined,
    microsoftEmail: student.microsoftEmail ? String(student.microsoftEmail).trim().slice(0, 254) : undefined,
    googleEmail: student.googleEmail ? String(student.googleEmail).trim().slice(0, 254) : undefined,
    sedSituation: student.sedSituation ? String(student.sedSituation).trim().slice(0, 80) : undefined,
    authorizedEmails: authorizedEmails.length > 0 ? authorizedEmails.slice(0, 30) : [BOOTSTRAP_ADMIN_EMAIL],
    ownerUid: existingMeta?.ownerUid || uid,
    updatedAt: new Date().toISOString(),
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  };

  return sanitizeForFirestore(rawPayload);
}

async function trySelfHealAuthenticatedRbac(teachersContext?: Teacher[]): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  try {
    const emailLower = auth.currentUser.email?.toLowerCase().trim();
    const roster = mergeTeachersRosterSafely(teachersContext);
    const localProfile =
      roster.find((t) => t.authUid === auth.currentUser?.uid) ||
      (emailLower ? roster.find((t) => t.email?.toLowerCase().trim() === emailLower) : undefined) ||
      null;
    const account = await syncAuthUserAccount(auth.currentUser, localProfile);
    return Boolean(account && account.status === 'approved');
  } catch {
    return false;
  }
}

export async function saveStudentToFirestore(student: Student, teachersContext?: Teacher[]): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(student.id, 'st');
  const path = `students/${safeId}`;
  const writeStudentInternal = async () => {
    const studentRef = doc(db, 'students', safeId);
    const adminOrFounder = isCurrentUserAdminOrFounderInLocal();
    let meta = remoteStudentMeta.get(safeId);
    if (!meta || !meta.hasCompleteMeta) {
      const snap = await getDocPreferServer(studentRef).catch(() => null);
      if (snap && snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || auth.currentUser!.uid,
          serverCreatedAt: d.serverCreatedAt,
          authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : undefined,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
        };
        remoteStudentMeta.set(safeId, meta);
      }
    }

    if (!adminOrFounder && meta?.hasCompleteMeta) {
      // Non-admin professors send restricted pedagogical updateDoc patches on existing records
      const profPatch = buildProfessorStudentUpdatePatch(student);
      try {
        await updateDoc(studentRef, profPatch);
        return;
      } catch (updateErr: any) {
        const uCode = String(updateErr?.code || '').toLowerCase();
        const uMsg = String(updateErr?.message || '').toLowerCase();
        if (!uCode.includes('not-found') && !uMsg.includes('no document to update') && !uCode.includes('permission-denied')) {
          throw updateErr;
        }
      }
    }

    const payload = buildStudentPayload({ ...student, id: safeId }, meta, teachersContext);
    const shouldOverwriteCleanly = isCurrentUserAdminInLocal() && meta && !meta.hasCompleteMeta;
    if (shouldOverwriteCleanly) {
      await setDoc(studentRef, payload);
    } else if (meta?.hasCompleteMeta) {
      const mergePayload: Record<string, any> = { ...payload };
      delete mergePayload.ownerUid;
      delete mergePayload.serverCreatedAt;
      if (student.photoUrl && String(student.photoUrl).length > 500) {
        mergePayload.photoUrl = deleteField();
      }
      if (student.status === 'active') {
        if (!student.archivedAt) mergePayload.archivedAt = deleteField();
        if (!student.archivedReason) mergePayload.archivedReason = deleteField();
        if (!student.destinationSchool) mergePayload.destinationSchool = deleteField();
      }
      await setDoc(studentRef, mergePayload, { merge: true });
    } else {
      await setDoc(studentRef, payload, { merge: true });
    }
  };

  try {
    await writeStudentInternal();
  } catch (error: any) {
    const code = String(error?.code || '').toLowerCase();
    const msg = String(error?.message || '').toLowerCase();
    if (code.includes('permission-denied') || msg.includes('insufficient permissions')) {
      const healed = await trySelfHealAuthenticatedRbac(teachersContext);
      if (healed) {
        try {
          await writeStudentInternal();
          return;
        } catch (retryError) {
          handleFirestoreError(retryError, OperationType.WRITE, path);
        }
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteStudentFromFirestore(studentId: string): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(studentId, 'st');
  const path = `students/${safeId}`;
  try {
    await deleteDoc(doc(db, 'students', safeId));
    remoteStudentMeta.delete(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchSyncStudents(studentsList: Student[], teachersContext?: Teacher[]): Promise<void> {
  if (!studentsList || studentsList.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const seenIds = new Set<string>();
    const uniqueStudents: Array<{ student: Student; safeId: string }> = [];
    for (const student of studentsList) {
      if (!student?.id) continue;
      const safeId = toValidDocId(student.id, 'st');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      uniqueStudents.push({ student, safeId });
    }
    if (uniqueStudents.length === 0) return;

    const adminLocal = isCurrentUserAdminInLocal();
    const adminOrFounder = isCurrentUserAdminOrFounderInLocal();

    // Non-admin professors with small occurrence updates go straight through saveStudentToFirestore
    // so updateDoc + not-found fallback + RBAC self-heal handle legacy or newly seeded SED docs cleanly.
    if (!adminOrFounder && uniqueStudents.length <= 10) {
      for (const { student } of uniqueStudents) {
        await saveStudentToFirestore(student, teachersContext);
      }
      return;
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < uniqueStudents.length; i += CHUNK_SIZE) {
      const chunk = uniqueStudents.slice(i, i + CHUNK_SIZE);

      await Promise.all(
        chunk.map(async ({ safeId }) => {
          const existing = remoteStudentMeta.get(safeId);
          if (!existing || !existing.hasCompleteMeta) {
            const snap = await getDocPreferServer(doc(db, 'students', safeId)).catch(() => null);
            if (snap && snap.exists()) {
              const d = snap.data();
              remoteStudentMeta.set(safeId, {
                ownerUid: d.ownerUid || auth.currentUser!.uid,
                serverCreatedAt: d.serverCreatedAt,
                authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
                updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : undefined,
                hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
              });
            }
          }
        })
      );

      const batch = writeBatch(db);
      const individualFallbacks: Student[] = [];
      let batchOpsCount = 0;

      for (const { student, safeId } of chunk) {
        const studentRef = doc(db, 'students', safeId);
        const meta = remoteStudentMeta.get(safeId);

        if (!adminOrFounder) {
          if (meta) {
            batch.update(studentRef, buildProfessorStudentUpdatePatch(student));
            batchOpsCount++;
          } else {
            individualFallbacks.push(student);
          }
          continue;
        }

        const payload = buildStudentPayload({ ...student, id: safeId }, meta, teachersContext);
        if (adminLocal && meta && !meta.hasCompleteMeta) {
          batch.set(studentRef, payload);
        } else if (meta?.hasCompleteMeta) {
          const mergePayload: Record<string, any> = { ...payload };
          delete mergePayload.ownerUid;
          delete mergePayload.serverCreatedAt;
          if (student.photoUrl && String(student.photoUrl).length > 500) {
            mergePayload.photoUrl = deleteField();
          }
          if (student.status === 'active') {
            if (!student.archivedAt) mergePayload.archivedAt = deleteField();
            if (!student.archivedReason) mergePayload.archivedReason = deleteField();
            if (!student.destinationSchool) mergePayload.destinationSchool = deleteField();
          }
          batch.set(studentRef, mergePayload, { merge: true });
        } else {
          batch.set(studentRef, payload, { merge: true });
        }
        batchOpsCount++;
      }

      if (batchOpsCount > 0) {
        try {
          await batch.commit();
        } catch (batchErr: any) {
          const bCode = String(batchErr?.code || '').toLowerCase();
          const bMsg = String(batchErr?.message || '').toLowerCase();
          if (
            bCode.includes('permission-denied') ||
            bCode.includes('not-found') ||
            bMsg.includes('insufficient permissions') ||
            bMsg.includes('no document to update')
          ) {
            await trySelfHealAuthenticatedRbac(teachersContext);
            for (const { student } of chunk) {
              await saveStudentToFirestore(student, teachersContext);
            }
            continue;
          }
          throw batchErr;
        }
      }

      for (const fallbackStudent of individualFallbacks) {
        await saveStudentToFirestore(fallbackStudent, teachersContext);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
}

export async function lookupRemoteStudentsByRaKeys(
  raKeysList: string[][],
  knownIds: Set<string> = new Set()
): Promise<Student[]> {
  if (!isFirebaseReadyForSync() || !raKeysList || raKeysList.length === 0) return [];
  const candidateIds = new Set<string>();
  for (const keys of raKeysList) {
    for (const k of keys) {
      const alnum = String(k || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (!alnum) continue;
      const docId = toValidDocId(`st_sed_${alnum}`, 'st');
      if (!knownIds.has(docId)) {
        candidateIds.add(docId);
      }
    }
  }
  if (candidateIds.size === 0) return [];

  const foundStudents = new Map<string, Student>();
  const idList = Array.from(candidateIds);
  const CONCURRENCY = 20;
  for (let i = 0; i < idList.length; i += CONCURRENCY) {
    const batchIds = idList.slice(i, i + CONCURRENCY);
    await Promise.all(
      batchIds.map(async (safeId) => {
        try {
          const snap = await getDoc(doc(db, 'students', safeId));
          if (!snap.exists()) return;
          const raw = snap.data();
          remoteStudentMeta.set(safeId, {
            ownerUid: raw.ownerUid || auth.currentUser?.uid,
            serverCreatedAt: raw.serverCreatedAt,
            authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : undefined,
            updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
            hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
          });
          foundStudents.set(safeId, normalizeStudentRecord(raw));
        } catch {
          // Ignore individual permission or network misses during lookup
        }
      })
    );
  }
  return Array.from(foundStudents.values());
}

export async function fetchStudentFromServer(studentId: string): Promise<Student | null> {
  if (!isFirebaseReadyForSync()) return null;
  const safeId = toValidDocId(studentId, 'st');
  try {
    const snap = await getDocFromServer(doc(db, 'students', safeId));
    if (!snap.exists()) return null;
    const raw = snap.data();
    remoteStudentMeta.set(safeId, {
      ownerUid: raw.ownerUid || auth.currentUser?.uid,
      serverCreatedAt: raw.serverCreatedAt,
      authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : undefined,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
    });
    return stripSecurityFields(raw) && normalizeStudentRecord(raw);
  } catch (error: any) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('offline') || msg.includes('failed to get document')) {
      return null;
    }
    throw error;
  }
}

export function subscribeToStudents(
  onUpdate: (students: Student[]) => void,
  onError?: (err: Error) => void,
  schoolScope?: { isAdminOrFounder?: boolean; isSuperAdmin?: boolean; schoolName?: string; turmas?: string[] }
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'students';
  const isSuper = isBootstrapAdminAuth() || Boolean(schoolScope?.isSuperAdmin) || isCurrentUserSuperAdminInLocal();
  const isAdminOrFounder = Boolean(schoolScope?.isAdminOrFounder) || isCurrentUserAdminOrFounderInLocal();
  const exactSchool = !isSuper
    ? lastSyncedRbacSchoolName || canonicalizeSchoolName(schoolScope?.schoolName) || getCurrentAuthenticatedSchoolName()
    : undefined;

  const parseSnapshot = (snapshot: any, targetMap: Map<string, Student>) => {
    targetMap.clear();
    snapshot.forEach((docSnap: any) => {
      const raw = docSnap.data();
      const prev = remoteStudentMeta.get(docSnap.id);
      const ownerUid = raw.ownerUid || prev?.ownerUid;
      const serverCreatedAt = raw.serverCreatedAt || prev?.serverCreatedAt;
      remoteStudentMeta.set(docSnap.id, {
        ownerUid,
        serverCreatedAt,
        authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : prev?.authorizedEmails,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : prev?.updatedAt,
        hasCompleteMeta: Boolean(ownerUid && serverCreatedAt),
      });
      targetMap.set(docSnap.id, normalizeStudentRecord(raw));
    });
  };

  try {
    if (isSuper) {
      const q = query(collection(db, 'students'), limit(1500));
      return onSnapshot(
        q,
        (snapshot) => {
          const map = new Map<string, Student>();
          parseSnapshot(snapshot, map);
          onUpdate(Array.from(map.values()));
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    }

    if (isAdminOrFounder && exactSchool) {
      const bySchoolMap = new Map<string, Student>();
      const byAuthMap = new Map<string, Student>();
      let schoolFailed = false;
      let authFailed = false;

      const emitMerged = () => {
        const merged = new Map<string, Student>(byAuthMap);
        for (const [id, st] of bySchoolMap.entries()) {
          merged.set(id, st);
        }
        onUpdate(Array.from(merged.values()));
      };

      const unsubSchool = onSnapshot(
        query(collection(db, 'students'), where('schoolName', '==', exactSchool), limit(1500)),
        (snapshot) => {
          parseSnapshot(snapshot, bySchoolMap);
          emitMerged();
        },
        (error) => {
          schoolFailed = true;
          if (authFailed) {
            if (onError) onError(error);
            else handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );

      const unsubAuth = onSnapshot(
        query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500)),
        (snapshot) => {
          parseSnapshot(snapshot, byAuthMap);
          emitMerged();
        },
        (error) => {
          authFailed = true;
          if (schoolFailed) {
            if (onError) onError(error);
            else handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );

      return () => {
        unsubSchool();
        unsubAuth();
      };
    }

    // Approved professors: subscribe to BOTH authorizedEmails AND direct schoolName+turmas (per firestore.rules)
    const rbacTurmas = (
      lastSyncedRbacUid === auth.currentUser?.uid && lastSyncedRbacTurmas.length > 0
        ? lastSyncedRbacTurmas
        : []
    )
      .map((t) => String(t || '').trim())
      .filter(Boolean);

    if (exactSchool && rbacTurmas.length > 0) {
      const byAuthMap = new Map<string, Student>();
      const chunkMaps: Map<string, Student>[] = [];
      const chunks: string[][] = [];
      for (let i = 0; i < rbacTurmas.length; i += 30) {
        chunks.push(rbacTurmas.slice(i, i + 30));
        chunkMaps.push(new Map<string, Student>());
      }
      let authFailed = false;
      let turmaFailures = 0;

      const emitMerged = () => {
        const merged = new Map<string, Student>(byAuthMap);
        for (const cMap of chunkMaps) {
          for (const [id, st] of cMap.entries()) {
            merged.set(id, st);
          }
        }
        onUpdate(Array.from(merged.values()));
      };

      const unsubs: Array<() => void> = [];
      unsubs.push(
        onSnapshot(
          query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500)),
          (snapshot) => {
            parseSnapshot(snapshot, byAuthMap);
            emitMerged();
          },
          (error) => {
            authFailed = true;
            if (turmaFailures >= chunks.length) {
              if (onError) onError(error);
              else handleFirestoreError(error, OperationType.LIST, path);
            }
          }
        )
      );

      chunks.forEach((turmaChunk, idx) => {
        unsubs.push(
          onSnapshot(
            query(
              collection(db, 'students'),
              where('schoolName', '==', exactSchool),
              where('turma', 'in', turmaChunk),
              limit(1500)
            ),
            (snapshot) => {
              parseSnapshot(snapshot, chunkMaps[idx]);
              emitMerged();
            },
            (error) => {
              turmaFailures += 1;
              if (authFailed && turmaFailures >= chunks.length) {
                if (onError) onError(error);
                else handleFirestoreError(error, OperationType.LIST, path);
              }
            }
          )
        );
      });

      return () => {
        unsubs.forEach((fn) => fn());
      };
    }

    const q = query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500));
    return onSnapshot(
      q,
      (snapshot) => {
        const map = new Map<string, Student>();
        parseSnapshot(snapshot, map);
        onUpdate(Array.from(map.values()));
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- TEACHERS COLLECTION ---
export function buildTeacherPayload(t: Teacher, existingMeta?: RemoteMeta, adminEmailsOverride?: string[]) {
  const uid = auth.currentUser?.uid || 'system';
  const isAdmin = isCurrentUserAdminInLocal();
  const safeId = toValidDocId(t.id, 'prof');
  const rawAdminEmails =
    !isAdmin && existingMeta?.adminEmails && existingMeta.adminEmails.length > 0
      ? existingMeta.adminEmails
      : adminEmailsOverride || computeAdminEmails();
  const adminEmails = rawAdminEmails
    .map((e) => String(e || '').toLowerCase().trim())
    .filter(Boolean)
    .slice(0, 10);

  const validRoles = new Set(['professor', 'coordenador', 'diretor', 'vice-diretor', 'admin-geral', 'super-admin']);
  const validStatuses = new Set(['approved', 'pending', 'rejected', 'revoked']);
  const normalizedEmail = (String(t.email || '').trim() || `${safeId}@escola.sp.gov.br`).toLowerCase().slice(0, 254);

  const rawSchool = t.school && typeof t.school === 'object' ? (t.school as any) : null;
  const normSchool = normalizeLegacySchoolFields({
    name: String(rawSchool?.name || '').trim() || 'E.E. Professor Alcides dos Santos',
    diretoriaEnsino: String(rawSchool?.diretoriaEnsino || '').trim() || 'Centro-Sul',
    municipio: String(rawSchool?.municipio || '').trim() || 'São Paulo',
  });
  const schoolObj = {
    name: normSchool.name.slice(0, 200),
    diretoriaEnsino: normSchool.diretoriaEnsino.slice(0, 120),
    municipio: normSchool.municipio.slice(0, 120),
  };

  const cleanDisciplines = Array.isArray(t.disciplines)
    ? t.disciplines.map((d) => String(d || '').trim()).filter(Boolean).slice(0, 30)
    : [];
  const cleanTurmas = Array.isArray(t.turmas)
    ? t.turmas.map((tm) => String(tm || '').trim()).filter(Boolean).slice(0, 50)
    : [];

  const resolvedAuthUid = t.authUid || existingMeta?.authUid;
  const resolvedCpf = t.cpf || existingMeta?.cpf;
  const resolvedMatricula = t.matricula || existingMeta?.matricula;
  const resolvedRevokedAt = t.revokedAt || existingMeta?.revokedAt;
  const resolvedRevokedBy = t.revokedBy || existingMeta?.revokedBy;

  return sanitizeForFirestore({
    id: safeId,
    name: (String(t.name || '').trim() || 'Educador').slice(0, 150),
    role: validRoles.has(t.role) ? t.role : 'professor',
    school: schoolObj,
    schoolId: t.schoolId ? String(t.schoolId).slice(0, 128) : undefined,
    independentSchool: t.independentSchool ? true : undefined,
    disciplines: cleanDisciplines,
    turmas: cleanTurmas,
    schedules: t.schedules ? String(t.schedules).slice(0, 300) : undefined,
    email: normalizedEmail.length >= 3 ? normalizedEmail : `${safeId}@escola.sp.gov.br`,
    cpf: resolvedCpf ? String(resolvedCpf).slice(0, 20) : undefined,
    matricula: resolvedMatricula ? String(resolvedMatricula).slice(0, 40) : undefined,
    status: t.status && validStatuses.has(t.status) ? t.status : 'approved',
    revokedAt: resolvedRevokedAt ? String(resolvedRevokedAt).slice(0, 64) : undefined,
    revokedBy: resolvedRevokedBy ? String(resolvedRevokedBy).slice(0, 150) : undefined,
    authUid: resolvedAuthUid ? String(resolvedAuthUid).slice(0, 128) : undefined,
    adminEmails: adminEmails.length > 0 ? adminEmails : [BOOTSTRAP_ADMIN_EMAIL],
    ownerUid: existingMeta?.ownerUid || uid,
    updatedAt: new Date().toISOString(),
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function saveTeacherToFirestore(t: Teacher, allTeachersContext?: Teacher[]): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(t.id, 'prof');
  const path = `teachers/${safeId}`;
  try {
    const ref = doc(db, 'teachers', safeId);
    const currentUid = auth.currentUser!.uid;
    const currentEmail = auth.currentUser!.email!.toLowerCase().trim();
    const isAdminUser = isCurrentUserAdminInLocal();

    if (!isAdminUser) {
      // Non-admin educators may only update permitted self-editable fields on their own document
      // or create their own initial pending / independent-founder document.
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        const isSelf =
          d.authUid === currentUid ||
          String(d.email || '').toLowerCase().trim() === currentEmail;
        if (!isSelf) {
          return;
        }
        if (!d.ownerUid || !d.serverCreatedAt) {
          console.warn(`Documento ${path} sem metadados imutáveis; atualização ignorada para perfil não-admin.`);
          return;
        }

        const cleanName = (String(t.name || d.name || '').trim() || 'Educador').slice(0, 150);
        const cleanDisciplines = Array.isArray(t.disciplines)
          ? t.disciplines.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 30)
          : Array.isArray(d.disciplines)
            ? d.disciplines
            : [];
        const nextSchedule = t.schedules ? String(t.schedules).trim().slice(0, 300) : '';
        const prevSchedule = typeof d.schedules === 'string' ? d.schedules : '';

        const selfPatch: Record<string, any> = {};
        if (cleanName !== d.name) {
          selfPatch.name = cleanName;
        }
        const prevDisciplines = Array.isArray(d.disciplines) ? d.disciplines : [];
        if (JSON.stringify(cleanDisciplines) !== JSON.stringify(prevDisciplines)) {
          selfPatch.disciplines = cleanDisciplines;
        }
        if (nextSchedule !== prevSchedule) {
          if (nextSchedule) {
            selfPatch.schedules = nextSchedule;
          } else if ('schedules' in d) {
            selfPatch.schedules = deleteField();
          }
        }
        if (d.authUid !== currentUid) {
          selfPatch.authUid = currentUid;
        }

        let rbacSyncNeeded = false;
        let cleanTurmas: string[] = Array.isArray(d.turmas) ? d.turmas : [];
        if (d.status !== 'revoked' && d.status !== 'rejected' && (t.role === 'professor' || d.role === 'professor')) {
          if (t.status === 'approved' && d.status !== 'approved') {
            selfPatch.status = 'approved';
            rbacSyncNeeded = true;
          }
          if (Array.isArray(t.turmas)) {
            const candidateTurmas = t.turmas.map((tm) => String(tm || '').trim()).filter(Boolean).slice(0, 50);
            if (JSON.stringify(candidateTurmas) !== JSON.stringify(cleanTurmas)) {
              cleanTurmas = candidateTurmas;
              selfPatch.turmas = cleanTurmas;
              rbacSyncNeeded = true;
            }
          }
          if (t.school?.name && t.school.name !== d.school?.name) {
            selfPatch.school = {
              name: String(t.school.name).slice(0, 200),
              diretoriaEnsino: String(t.school.diretoriaEnsino || d.school?.diretoriaEnsino || 'Centro-Sul').slice(0, 120),
              municipio: String(t.school.municipio || d.school?.municipio || 'São Paulo').slice(0, 120),
            };
            if (t.schoolId) selfPatch.schoolId = String(t.schoolId).slice(0, 128);
            rbacSyncNeeded = true;
          }
        }

        if (Object.keys(selfPatch).length === 0) {
          return;
        }

        selfPatch.updatedAt = new Date().toISOString();
        selfPatch.serverUpdatedAt = serverTimestamp();
        await setDoc(ref, selfPatch, { merge: true });

        if (rbacSyncNeeded) {
          await setDoc(
            doc(db, 'users', currentUid),
            sanitizeForFirestore({
              status: selfPatch.status || d.status || 'approved',
              turmas: cleanTurmas,
              schoolName: (selfPatch.school?.name || d.school?.name || '').slice(0, 200) || undefined,
              schoolId: (selfPatch.schoolId || d.schoolId || '').slice(0, 128) || undefined,
              serverUpdatedAt: serverTimestamp(),
            }),
            { merge: true }
          ).catch(() => {});
        }
        return;
      }

      const canSelfCreateProfessor =
        (t.status === 'approved' || t.status === 'pending') &&
        t.role === 'professor' &&
        !t.independentSchool &&
        String(t.email || currentEmail).toLowerCase().trim() === currentEmail;
      let canSelfCreateFounder = false;
      if (
        t.status === 'approved' &&
        t.role === 'professor' &&
        t.independentSchool === true &&
        Boolean(t.schoolId) &&
        String(t.email || currentEmail).toLowerCase().trim() === currentEmail
      ) {
        const schoolSnap = await getDoc(doc(db, 'schools', String(t.schoolId))).catch(() => null);
        canSelfCreateFounder = Boolean(
          schoolSnap && schoolSnap.exists() && schoolSnap.data()?.createdByUid === currentUid
        );
      }

      if (!canSelfCreateProfessor && !canSelfCreateFounder) {
        return;
      }

      const adminEmails = computeAdminEmails(allTeachersContext);
      const createPayload = buildTeacherPayload(
        {
          ...t,
          id: safeId,
          authUid: currentUid,
          email: currentEmail,
        },
        undefined,
        adminEmails
      );
      await setDoc(ref, createPayload);
      return;
    }

    let meta = remoteTeacherMeta.get(safeId);
    if (!meta || !meta.authUid) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || currentUid,
          serverCreatedAt: d.serverCreatedAt,
          adminEmails: Array.isArray(d.adminEmails) ? d.adminEmails : meta?.adminEmails,
          authUid: d.authUid || meta?.authUid,
          cpf: d.cpf || meta?.cpf,
          matricula: d.matricula || meta?.matricula,
          revokedAt: d.revokedAt || meta?.revokedAt,
          revokedBy: d.revokedBy || meta?.revokedBy,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
        };
        remoteTeacherMeta.set(safeId, meta);
      }
    }
    const mergedRoster = mergeTeachersRosterSafely(allTeachersContext);
    const adminEmails = computeAdminEmails(mergedRoster, t.school?.name);
    const payload = buildTeacherPayload({ ...t, id: safeId }, meta, adminEmails);
    await setDoc(ref, payload);

    // Resolve authUid across sibling docs with same email if missing on primary doc, and prune duplicate pending docs on approval
    const targetEmailLower = String(t.email || '').toLowerCase().trim();
    let resolvedAuthUid = t.authUid || meta?.authUid;
    if (targetEmailLower && (t.status === 'approved' || !resolvedAuthUid)) {
      const siblingSnap = await getDocs(
        query(collection(db, 'teachers'), where('email', '==', targetEmailLower), limit(10))
      ).catch(() => null);
      if (siblingSnap) {
        for (const sDoc of siblingSnap.docs) {
          if (sDoc.id === safeId) continue;
          const sd = sDoc.data();
          if (!resolvedAuthUid && sd?.authUid) {
            resolvedAuthUid = String(sd.authUid);
          }
          if (t.status === 'approved' && sd?.status === 'pending') {
            await deleteDoc(doc(db, 'teachers', sDoc.id)).catch(() => {});
            remoteTeacherMeta.delete(sDoc.id);
          }
        }
        if (resolvedAuthUid && !payload.authUid) {
          await setDoc(ref, { authUid: resolvedAuthUid }, { merge: true }).catch(() => {});
        }
      }
    }

    // If this teacher has an authUid and current user is an admin, also sync their RBAC /users/{authUid} doc
    if (
      resolvedAuthUid &&
      (isBootstrapAdminAuth() || isCurrentUserAdminInLocal() || adminEmails.includes(currentEmail))
    ) {
      await updateAuthUserAccountByAdmin(resolvedAuthUid, {
        role: t.role,
        status: t.status || 'approved',
        turmas: t.turmas,
        schoolName: t.school?.name,
        schoolId: t.schoolId,
        independentSchool: Boolean(t.independentSchool),
        displayName: t.name,
        teacherId: safeId,
        email: t.email,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitPendingTeacherRequestToFirestore(t: Teacher): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.email || !auth.currentUser.emailVerified || !isNetworkOnline()) return;
  const safeId = toValidDocId(t.id, `prof_${auth.currentUser.uid}`);
  const ref = doc(db, 'teachers', safeId);
  const existingSnap = await getDoc(ref).catch(() => null);
  if (existingSnap && existingSnap.exists()) {
    const existingData = existingSnap.data();
    const currentEmailLower = auth.currentUser.email.toLowerCase().trim();
    if (
      existingData?.email === currentEmailLower &&
      existingData?.status === 'pending' &&
      !existingData?.authUid
    ) {
      await setDoc(
        ref,
        {
          authUid: auth.currentUser.uid,
          updatedAt: new Date().toISOString(),
          serverUpdatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
    return;
  }
  const payload = buildTeacherPayload({
    ...t,
    id: safeId,
    authUid: auth.currentUser.uid,
    email: auth.currentUser.email.toLowerCase().trim(),
    role: 'professor',
    status: 'pending',
    independentSchool: undefined,
  });
  await setDoc(ref, payload);
}

export async function deleteTeacherFromFirestore(teacherId: string): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(teacherId, 'prof');
  const path = `teachers/${safeId}`;
  try {
    await deleteDoc(doc(db, 'teachers', safeId));
    remoteTeacherMeta.delete(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchSyncTeachers(teachersList: Teacher[]): Promise<void> {
  if (!teachersList || teachersList.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const adminEmails = computeAdminEmails(teachersList);
    const batch = writeBatch(db);
    const seenIds = new Set<string>();
    const adminLocal = isCurrentUserAdminInLocal();
    for (const t of teachersList) {
      if (!t?.id) continue;
      const safeId = toValidDocId(t.id, 'prof');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const ref = doc(db, 'teachers', safeId);
      let meta = remoteTeacherMeta.get(safeId);
      if (!meta) {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const d = snap.data();
          meta = {
            ownerUid: d.ownerUid || auth.currentUser!.uid,
            serverCreatedAt: d.serverCreatedAt,
            adminEmails: Array.isArray(d.adminEmails) ? d.adminEmails : undefined,
            authUid: d.authUid,
            cpf: d.cpf,
            matricula: d.matricula,
            revokedAt: d.revokedAt,
            revokedBy: d.revokedBy,
            hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
          };
          remoteTeacherMeta.set(safeId, meta);
        }
      }
      const payload = buildTeacherPayload({ ...t, id: safeId }, meta, adminEmails);
      if (adminLocal) {
        batch.set(ref, payload);
      } else {
        batch.set(ref, payload, { merge: true });
      }
    }
    if (seenIds.size > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'teachers');
  }
}

export function subscribeToTeachers(
  onUpdate: (teachers: Teacher[]) => void,
  isAdminUser: boolean,
  onError?: (err: Error) => void,
  schoolNameOverride?: string
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'teachers';
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const exactSchool = !isSuper
    ? lastSyncedRbacSchoolName || canonicalizeSchoolName(schoolNameOverride) || getCurrentAuthenticatedSchoolName()
    : undefined;

  const parseTeacherSnap = (snapshot: any, targetMap: Map<string, Teacher>) => {
    targetMap.clear();
    snapshot.forEach((docSnap: any) => {
      const raw = docSnap.data();
      const prev = remoteTeacherMeta.get(docSnap.id);
      const ownerUid = raw.ownerUid || prev?.ownerUid;
      const serverCreatedAt = raw.serverCreatedAt || prev?.serverCreatedAt;
      remoteTeacherMeta.set(docSnap.id, {
        ownerUid,
        serverCreatedAt,
        adminEmails: Array.isArray(raw.adminEmails) ? raw.adminEmails : prev?.adminEmails,
        authUid: raw.authUid || prev?.authUid,
        cpf: raw.cpf || prev?.cpf,
        matricula: raw.matricula || prev?.matricula,
        revokedAt: raw.revokedAt || prev?.revokedAt,
        revokedBy: raw.revokedBy || prev?.revokedBy,
        hasCompleteMeta: Boolean(ownerUid && serverCreatedAt),
      });
      targetMap.set(docSnap.id, normalizeTeacherRecord(raw));
    });
  };

  try {
    if (isSuper) {
      return onSnapshot(
        collection(db, 'teachers'),
        (snapshot) => {
          const map = new Map<string, Teacher>();
          parseTeacherSnap(snapshot, map);
          const list = Array.from(map.values());
          updateRemoteTeachersCache(list);
          onUpdate(list);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    }

    if (isAdminUser) {
      const bySchoolMap = new Map<string, Teacher>();
      const byAdminMap = new Map<string, Teacher>();
      const bySelfMap = new Map<string, Teacher>();

      const emitMerged = () => {
        const merged = new Map<string, Teacher>();
        for (const [id, t] of byAdminMap.entries()) merged.set(id, t);
        for (const [id, t] of bySchoolMap.entries()) merged.set(id, t);
        for (const [id, t] of bySelfMap.entries()) merged.set(id, t);
        const list = Array.from(merged.values());
        updateRemoteTeachersCache(list);
        onUpdate(list);
      };

      const unsubs: Array<() => void> = [];
      let activeListeners = 0;
      let failedListeners = 0;
      const handleListenerError = (error: Error) => {
        failedListeners += 1;
        if (failedListeners >= activeListeners) {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      };

      if (exactSchool) {
        activeListeners += 1;
        unsubs.push(
          onSnapshot(
            query(collection(db, 'teachers'), where('school.name', '==', exactSchool)),
            (snapshot) => {
              parseTeacherSnap(snapshot, bySchoolMap);
              emitMerged();
            },
            handleListenerError
          )
        );
      }

      activeListeners += 1;
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower)),
          (snapshot) => {
            parseTeacherSnap(snapshot, byAdminMap);
            emitMerged();
          },
          handleListenerError
        )
      );

      activeListeners += 1;
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), where('email', '==', emailLower)),
          (snapshot) => {
            parseTeacherSnap(snapshot, bySelfMap);
            emitMerged();
          },
          handleListenerError
        )
      );

      return () => {
        for (const unsub of unsubs) {
          try {
            unsub();
          } catch {
            // ignore
          }
        }
      };
    }

    return onSnapshot(
      query(collection(db, 'teachers'), where('email', '==', emailLower)),
      (snapshot) => {
        const map = new Map<string, Teacher>();
        parseTeacherSnap(snapshot, map);
        const list = Array.from(map.values());
        updateRemoteTeachersCache(list);
        onUpdate(list);
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- TURMAS COLLECTION ---
export function buildTurmaPayload(turma: TurmaData, existingMeta?: RemoteMeta, teachersContext?: Teacher[]) {
  const uid = auth.currentUser?.uid || 'system';
  const safeId = toValidDocId(turma.id, 'turma');
  const yearStr = (String(turma.year || '2026').trim() || '2026').slice(0, 16);
  const rawCreatedAt = existingMeta?.createdAt || turma.createdAt || new Date().toISOString();
  const createdStr = (String(rawCreatedAt).trim() || new Date().toISOString()).slice(0, 64);

  const fallbackSchool = getCurrentAuthenticatedSchoolName();
  const resolvedSchoolName = canonicalizeSchoolName(turma.schoolName || (!isBootstrapAdminAuth() ? fallbackSchool : '') || '');
  const turmaTeacherNames = Array.isArray(turma.teachers)
    ? turma.teachers.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 30)
    : [];
  const mergedRoster = mergeTeachersRosterSafely(teachersContext);
  const canTrustRoster = Boolean(hasLoadedRemoteTeachers || mergedRoster.some((t) => Boolean(t.authUid)));
  const computedEmails = computeAuthorizedEmailsForTurma(
    turma.name,
    mergedRoster,
    resolvedSchoolName || turma.schoolName,
    turmaTeacherNames
  )
    .map((e) => String(e || '').toLowerCase().trim())
    .filter(Boolean);
  let authorizedEmails: string[];
  if (!canTrustRoster && existingMeta?.authorizedEmails && existingMeta.authorizedEmails.length > 0) {
    const revoked = getKnownRevokedEmails(mergedRoster);
    const merged = new Set<string>(computedEmails);
    for (const prevEmail of existingMeta.authorizedEmails) {
      const clean = String(prevEmail || '').toLowerCase().trim();
      if (clean && !revoked.has(clean)) merged.add(clean);
    }
    authorizedEmails = Array.from(merged).slice(0, 30);
  } else {
    authorizedEmails = computedEmails.slice(0, 30);
  }

  const cleanTeachers = deduplicateTurmaTeacherNames(
    Array.isArray(turma.teachers) ? turma.teachers : []
  ).slice(0, 30);
  const cleanDisciplines = deduplicateTurmaDisciplines(
    Array.isArray(turma.disciplines) ? turma.disciplines : []
  ).slice(0, 30);

  return sanitizeForFirestore({
    id: safeId,
    name: (String(turma.name || '').trim() || 'Turma').slice(0, 50),
    year: yearStr.length >= 4 ? yearStr : '2026',
    status: turma.status === 'archived' ? 'archived' : 'active',
    teachers: cleanTeachers,
    disciplines: cleanDisciplines,
    createdAt: createdStr.length >= 4 ? createdStr : new Date().toISOString(),
    schoolName: resolvedSchoolName ? resolvedSchoolName.slice(0, 200) : undefined,
    authorizedEmails: authorizedEmails.length > 0 ? authorizedEmails : [BOOTSTRAP_ADMIN_EMAIL],
    ownerUid: existingMeta?.ownerUid || uid,
    updatedAt: new Date().toISOString(),
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function saveTurmaToFirestore(turma: TurmaData, teachersContext?: Teacher[]): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(turma.id, 'turma');
  const path = `turmas/${safeId}`;
  try {
    const ref = doc(db, 'turmas', safeId);
    let meta = remoteTurmaMeta.get(safeId);
    if (!meta) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || auth.currentUser!.uid,
          serverCreatedAt: d.serverCreatedAt,
          authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
          createdAt: typeof d.createdAt === 'string' && d.createdAt.length >= 4 ? d.createdAt : undefined,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt && d.createdAt),
        };
        remoteTurmaMeta.set(safeId, meta);
      }
    }
    const payload = buildTurmaPayload({ ...turma, id: safeId }, meta, teachersContext);
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function batchSyncTurmas(turmasList: TurmaData[], teachersContext?: Teacher[]): Promise<void> {
  if (!turmasList || turmasList.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const batch = writeBatch(db);
    const seenIds = new Set<string>();
    for (const turma of turmasList) {
      if (!turma?.id) continue;
      const safeId = toValidDocId(turma.id, 'turma');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const ref = doc(db, 'turmas', safeId);
      let meta = remoteTurmaMeta.get(safeId);
      if (!meta) {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const d = snap.data();
          meta = {
            ownerUid: d.ownerUid || auth.currentUser!.uid,
            serverCreatedAt: d.serverCreatedAt,
            authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
            createdAt: typeof d.createdAt === 'string' && d.createdAt.length >= 4 ? d.createdAt : undefined,
            hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt && d.createdAt),
          };
          remoteTurmaMeta.set(safeId, meta);
        }
      }
      const payload = buildTurmaPayload({ ...turma, id: safeId }, meta, teachersContext);
      batch.set(ref, payload);
    }
    if (seenIds.size > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'turmas');
  }
}

export async function deleteTurmaFromFirestore(turmaId: string): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(turmaId, 'turma');
  const path = `turmas/${safeId}`;
  try {
    await deleteDoc(doc(db, 'turmas', safeId));
    remoteTurmaMeta.delete(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function consolidateDuplicateTurmasInFirestore(
  turmasList: TurmaData[],
  teachersContext?: Teacher[]
): Promise<{ turmas: TurmaData[]; deletedCount: number; updatedCount: number }> {
  const { turmas, duplicateIds, mergedWinners } = consolidateDuplicateTurmas(turmasList);
  if (duplicateIds.length === 0 && mergedWinners.length === 0) {
    return { turmas, deletedCount: 0, updatedCount: 0 };
  }
  let updatedCount = 0;
  let deletedCount = 0;
  if (isFirebaseReadyForSync()) {
    for (const winner of mergedWinners) {
      try {
        await saveTurmaToFirestore(winner, teachersContext);
        updatedCount += 1;
      } catch (err) {
        console.warn('Aviso ao consolidar turma vencedora na nuvem:', winner.id, err);
      }
    }
    for (const dupId of duplicateIds) {
      try {
        const safeDupId = toValidDocId(dupId, 'turma');
        await deleteDoc(doc(db, 'turmas', safeDupId));
        remoteTurmaMeta.delete(safeDupId);
        deletedCount += 1;
      } catch (err) {
        console.warn('Aviso ao remover turma duplicada na nuvem:', dupId, err);
      }
    }
  }
  return { turmas, deletedCount, updatedCount };
}

export function subscribeToTurmas(
  onUpdate: (turmas: TurmaData[]) => void,
  onError?: (err: Error) => void,
  schoolName?: string
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const normalizedSchool = canonicalizeSchoolName(schoolName);
  const rbacExactSchool = !isSuper ? lastSyncedRbacSchoolName || normalizedSchool : normalizedSchool;
  const path = 'turmas';
  let activeUnsub: (() => void) | null = null;
  let disposed = false;

  const handleSnapshot = (snapshot: any) => {
    if (disposed) return;
    const list: TurmaData[] = [];
    snapshot.forEach((docSnap: any) => {
      const raw = docSnap.data();
      const prev = remoteTurmaMeta.get(docSnap.id);
      const ownerUid = raw.ownerUid || prev?.ownerUid;
      const serverCreatedAt = raw.serverCreatedAt || prev?.serverCreatedAt;
      const createdAt =
        typeof raw.createdAt === 'string' && raw.createdAt.length >= 4 ? raw.createdAt : prev?.createdAt;
      remoteTurmaMeta.set(docSnap.id, {
        ownerUid,
        serverCreatedAt,
        authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : prev?.authorizedEmails,
        createdAt,
        hasCompleteMeta: Boolean(ownerUid && serverCreatedAt && createdAt),
      });
      list.push(normalizeTurmaRecord(raw));
    });
    onUpdate(list);
  };

  try {
    const primaryQ = isSuper
      ? collection(db, 'turmas')
      : rbacExactSchool
        ? query(collection(db, 'turmas'), where('schoolName', '==', rbacExactSchool))
        : query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower));

    activeUnsub = onSnapshot(
      primaryQ,
      handleSnapshot,
      (error) => {
        if (!isBootstrapAdminAuth() && rbacExactSchool) {
          // Fallback cleanly to authorizedEmails-scoped query if schoolName rule fails
          const fallbackQ = query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower));
          activeUnsub = onSnapshot(
            fallbackQ,
            handleSnapshot,
            (fallbackErr) => {
              if (onError) onError(fallbackErr);
              else handleFirestoreError(fallbackErr, OperationType.LIST, path);
            }
          );
          return;
        }
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return () => {
      disposed = true;
      if (activeUnsub) {
        try {
          activeUnsub();
        } catch {
          // ignore unsubscribe error
        }
      }
    };
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- AUDIT LOGS COLLECTION (Append-Only, Immutable) ---
export function buildAuditLogPayload(log: AuditLog) {
  const uid = auth.currentUser?.uid || log.userUid || 'system';
  const email = (auth.currentUser?.email?.toLowerCase().trim() || log.userEmail)?.slice(0, 254);
  const safeId = toValidDocId(log.id, 'log');
  const adminEmails = computeAdminEmails();
  const timestampStr = (String(log.timestamp || '').trim() || new Date().toISOString()).slice(0, 64);

  return sanitizeForFirestore({
    id: safeId,
    timestamp: timestampStr.length >= 4 ? timestampStr : new Date().toISOString(),
    action: (String(log.action || '').trim() || 'system_event').slice(0, 80),
    userId: (String(log.userId || '').trim() || uid).slice(0, 128),
    userName: (String(log.userName || '').trim() || 'Educador').slice(0, 150),
    userRole: (String(log.userRole || '').trim() || 'professor').slice(0, 50),
    details: (String(log.details || '').trim() || '-').slice(0, 2000),
    schoolName: (String(log.schoolName || '').trim() || 'E.E. Professor Alcides dos Santos').slice(0, 200),
    userUid: uid,
    userEmail: email,
    adminEmails: adminEmails.length > 0 ? adminEmails.slice(0, 10) : [BOOTSTRAP_ADMIN_EMAIL],
    serverCreatedAt: serverTimestamp(),
  });
}

export async function saveAuditLogToFirestore(log: AuditLog): Promise<void> {
  if (!isFirebaseReadyForSync() || !log?.id) return;
  const currentUid = auth.currentUser?.uid;
  const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (log.userUid && currentUid && log.userUid !== currentUid) return;
  if (log.userEmail && currentEmail && log.userEmail.toLowerCase().trim() !== currentEmail) return;
  const safeId = toValidDocId(log.id, 'log');
  if (remoteAuditIds.has(safeId)) return; // Append-only: never overwrite existing logs
  const path = `auditLogs/${safeId}`;
  try {
    if (!isFirebaseReadyForSync()) return;
    const ref = doc(db, 'auditLogs', safeId);
    const payload = buildAuditLogPayload({ ...log, id: safeId });
    await setDoc(ref, payload);
    remoteAuditIds.add(safeId);
  } catch (error: any) {
    // Append-only collision on already-synced doc ID should simply mark as synced
    const msg = String(error?.message || '').toLowerCase();
    if (error?.code === 'already-exists' || msg.includes('already exists')) {
      remoteAuditIds.add(safeId);
      return;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function batchSyncAuditLogs(logs: AuditLog[]): Promise<void> {
  if (!logs || logs.length === 0 || !isFirebaseReadyForSync()) return;
  const uid = auth.currentUser!.uid;
  const currentEmail = auth.currentUser!.email!.toLowerCase().trim();

  try {
    if (remoteAuditIds.size === 0) {
      const ownLogsSnap = await getDocs(query(collection(db, 'auditLogs'), where('userUid', '==', uid)));
      ownLogsSnap.forEach((docSnap) => remoteAuditIds.add(docSnap.id));
    }

    const unsynced = logs.filter((l) => l?.id && !remoteAuditIds.has(toValidDocId(l.id, 'log')));
    if (unsynced.length === 0 || !isFirebaseReadyForSync()) return;

    // Only create logs owned by current user (rules enforce incoming().userUid == request.auth.uid)
    const batch = writeBatch(db);
    const stagedIds: string[] = [];
    for (const log of unsynced.slice(0, 50)) {
      if (log.userUid && log.userUid !== uid) continue;
      if (log.userEmail && log.userEmail.toLowerCase().trim() !== currentEmail) continue;
      const safeId = toValidDocId(log.id, 'log');
      if (remoteAuditIds.has(safeId)) continue;
      const ref = doc(db, 'auditLogs', safeId);
      batch.set(ref, buildAuditLogPayload({ ...log, id: safeId, userUid: uid }));
      stagedIds.push(safeId);
    }
    if (stagedIds.length > 0 && isFirebaseReadyForSync()) {
      await batch.commit();
      stagedIds.forEach((id) => remoteAuditIds.add(id));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'auditLogs');
  }
}

export function subscribeToAuditLogs(
  onUpdate: (logs: AuditLog[]) => void,
  isAdminUser: boolean,
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const uid = auth.currentUser!.uid;
  const path = 'auditLogs';
  try {
    const q = isBootstrapAdminAuth()
      ? collection(db, 'auditLogs')
      : isAdminUser
        ? query(collection(db, 'auditLogs'), where('adminEmails', 'array-contains', emailLower))
        : query(collection(db, 'auditLogs'), where('userUid', '==', uid));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: AuditLog[] = [];
        snapshot.forEach((docSnap) => {
          remoteAuditIds.add(docSnap.id);
          const raw = docSnap.data();
          list.push(stripSecurityFields(raw) as AuditLog);
        });
        list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        onUpdate(list);
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

function createLocalAuditEntry(params: {
  action: string;
  details: string;
  userId: string;
  userName: string;
  userRole: string;
  schoolName?: string;
}): AuditLog {
  const uniqueId = `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const newLog: AuditLog = {
    id: uniqueId,
    timestamp: new Date().toISOString(),
    action: params.action,
    userId: params.userId,
    userName: params.userName,
    userRole: params.userRole,
    details: params.details.slice(0, 2000),
    schoolName: params.schoolName || 'E.E. Professor Alcides dos Santos',
    userUid: auth.currentUser?.uid,
    userEmail: auth.currentUser?.email?.toLowerCase().trim() || undefined,
  };

  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('edugestor_audit_logs');
      const existing: AuditLog[] = saved ? JSON.parse(saved) : [];
      const merged = [newLog, ...existing.filter((l) => l.id !== newLog.id)].slice(0, 500);
      localStorage.setItem('edugestor_audit_logs', JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent('edugestor_audit_logs_updated', { detail: merged }));
    } catch (e) {
      console.warn('Erro ao salvar log de auditoria localmente:', e);
    }
  }

  return newLog;
}

// --- CLASS OBSERVATIONS COLLECTION ---
export function buildClassObservationPayload(
  obs: ClassObservation,
  existingMeta?: RemoteMeta,
  teachersContext?: Teacher[]
) {
  const uid = auth.currentUser?.uid || 'system';
  const isAdminOrFounder = isCurrentUserAdminOrFounderInLocal();
  const safeId = toValidDocId(obs.id, 'obs');
  const fallbackSchool = !isBootstrapAdminAuth() ? getCurrentAuthenticatedSchoolName() : undefined;
  const canonicalSchool = canonicalizeSchoolName(obs.schoolName || fallbackSchool || '');
  const mergedRoster = mergeTeachersRosterSafely(teachersContext);
  const canTrustRoster = Boolean(hasLoadedRemoteTeachers || mergedRoster.some((t) => Boolean(t.authUid)));
  const computedEmails = computeAuthorizedEmailsForTurma(
    obs.turma,
    mergedRoster,
    canonicalSchool || obs.schoolName
  );
  let authorizedEmails: string[];
  if ((!isAdminOrFounder || !canTrustRoster) && existingMeta?.authorizedEmails && existingMeta.authorizedEmails.length > 0) {
    const revoked = getKnownRevokedEmails(mergedRoster);
    const merged = new Set<string>(computedEmails);
    for (const prevEmail of existingMeta.authorizedEmails) {
      const clean = String(prevEmail || '').toLowerCase().trim();
      if (clean && !revoked.has(clean)) merged.add(clean);
    }
    authorizedEmails = Array.from(merged).slice(0, 30);
  } else {
    authorizedEmails = computedEmails;
  }

  const safeMediaRefs = Array.isArray(obs.mediaRefs)
    ? obs.mediaRefs.slice(0, 10).map((ref) => ({
        id: String(ref?.id || '').slice(0, 128),
        kind: ref?.kind === 'audio' ? 'audio' : 'photo',
        name: String(ref?.name || 'midia').slice(0, 200),
        mimeType: String(ref?.mimeType || 'application/octet-stream').slice(0, 100),
        durationSec: typeof ref?.durationSec === 'number' && Number.isFinite(ref.durationSec) ? ref.durationSec : undefined,
        sizeBytes: typeof ref?.sizeBytes === 'number' && Number.isFinite(ref.sizeBytes) ? ref.sizeBytes : undefined,
        createdAt: String(ref?.createdAt || new Date().toISOString()).slice(0, 64),
      }))
    : undefined;

  return sanitizeForFirestore({
    id: safeId,
    date: String(obs.date || new Date().toISOString().split('T')[0]).slice(0, 64),
    createdBy: (String(obs.createdBy || '').trim() || 'Educador').slice(0, 150),
    createdById: (String(obs.createdById || '').trim() || uid).slice(0, 128),
    discipline: (String(obs.discipline || '').trim() || 'Geral').slice(0, 120),
    turma: (String(obs.turma || '').trim() || '6ºA').slice(0, 50),
    bimestre: (String(obs.bimestre || '').trim() || '1º Bimestre').slice(0, 50),
    aula: obs.aula ? String(obs.aula).trim().slice(0, 300) : undefined,
    text: (String(obs.text || '').trim() || '-').slice(0, 4000),
    attachments: Array.isArray(obs.attachments) ? obs.attachments.slice(0, 20).map((a) => String(a).slice(0, 200)) : undefined,
    mediaRefs: safeMediaRefs,
    desenvolvimentoAula: String(obs.desenvolvimentoAula || obs.text || '').slice(0, 4000),
    pontosFortes: Array.isArray(obs.pontosFortes) ? obs.pontosFortes.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    pontosAtencao: Array.isArray(obs.pontosAtencao) ? obs.pontosAtencao.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    pontosCriticos: Array.isArray(obs.pontosCriticos) ? obs.pontosCriticos.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    estrategiasAplicadas: Array.isArray(obs.estrategiasAplicadas) ? obs.estrategiasAplicadas.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    resultadoObtido: String(obs.resultadoObtido || 'Em acompanhamento').slice(0, 120),
    associatedStudentIds: Array.isArray(obs.associatedStudentIds) ? obs.associatedStudentIds.slice(0, 100).map((id) => String(id).slice(0, 128)) : [],
    schoolName: canonicalSchool ? canonicalSchool.slice(0, 200) : undefined,
    createdAt: (String(obs.createdAt || existingMeta?.createdAt || new Date().toISOString())).slice(0, 64),
    authorizedEmails: authorizedEmails.length > 0 ? authorizedEmails.slice(0, 30) : [BOOTSTRAP_ADMIN_EMAIL],
    ownerUid: existingMeta?.ownerUid || uid,
    updatedAt: new Date().toISOString(),
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

function buildProfessorObservationUpdatePatch(obs: ClassObservation): Record<string, any> {
  const safeMediaRefs = Array.isArray(obs.mediaRefs)
    ? obs.mediaRefs.slice(0, 10).map((ref) => ({
        id: String(ref?.id || '').slice(0, 128),
        kind: ref?.kind === 'audio' ? 'audio' : 'photo',
        name: String(ref?.name || 'midia').slice(0, 200),
        mimeType: String(ref?.mimeType || 'application/octet-stream').slice(0, 100),
        durationSec: typeof ref?.durationSec === 'number' && Number.isFinite(ref.durationSec) ? ref.durationSec : undefined,
        sizeBytes: typeof ref?.sizeBytes === 'number' && Number.isFinite(ref.sizeBytes) ? ref.sizeBytes : undefined,
        createdAt: String(ref?.createdAt || new Date().toISOString()).slice(0, 64),
      }))
    : undefined;

  return sanitizeForFirestore({
    aula: obs.aula ? String(obs.aula).trim().slice(0, 300) : deleteField(),
    text: (String(obs.text || '').trim() || '-').slice(0, 4000),
    desenvolvimentoAula: String(obs.desenvolvimentoAula || obs.text || '').slice(0, 4000),
    pontosFortes: Array.isArray(obs.pontosFortes) ? obs.pontosFortes.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    pontosAtencao: Array.isArray(obs.pontosAtencao) ? obs.pontosAtencao.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    pontosCriticos: Array.isArray(obs.pontosCriticos) ? obs.pontosCriticos.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    estrategiasAplicadas: Array.isArray(obs.estrategiasAplicadas) ? obs.estrategiasAplicadas.slice(0, 30).map((p) => String(p).slice(0, 150)) : [],
    resultadoObtido: String(obs.resultadoObtido || 'Em acompanhamento').slice(0, 120),
    associatedStudentIds: Array.isArray(obs.associatedStudentIds) ? obs.associatedStudentIds.slice(0, 100).map((id) => String(id).slice(0, 128)) : [],
    attachments: Array.isArray(obs.attachments) ? obs.attachments.slice(0, 20).map((a) => String(a).slice(0, 200)) : undefined,
    mediaRefs: safeMediaRefs,
    updatedAt: new Date().toISOString(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function saveClassObservationToFirestore(obs: ClassObservation, teachersContext?: Teacher[]): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(obs.id, 'obs');
  const path = `classObservations/${safeId}`;
  try {
    const ref = doc(db, 'classObservations', safeId);
    let meta = remoteObsMeta.get(safeId);
    if (!meta || !meta.hasCompleteMeta) {
      const snap = await getDocPreferServer(ref);
      if (snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || auth.currentUser!.uid,
          serverCreatedAt: d.serverCreatedAt,
          createdAt: d.createdAt,
          authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
        };
        remoteObsMeta.set(safeId, meta);
      }
    }

    const adminOrFounder = isCurrentUserAdminOrFounderInLocal();
    if (meta && !adminOrFounder) {
      await updateDoc(ref, buildProfessorObservationUpdatePatch(obs));
      return;
    }

    const payload = buildClassObservationPayload({ ...obs, id: safeId }, meta, teachersContext);
    if (meta?.hasCompleteMeta) {
      const mergePayload: Record<string, any> = { ...payload };
      delete mergePayload.ownerUid;
      delete mergePayload.serverCreatedAt;
      await setDoc(ref, mergePayload, { merge: true });
    } else {
      await setDoc(ref, payload, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteClassObservationFromFirestore(obsId: string): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(obsId, 'obs');
  const path = `classObservations/${safeId}`;
  try {
    await deleteDoc(doc(db, 'classObservations', safeId));
    remoteObsMeta.delete(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchSyncClassObservations(list: ClassObservation[], teachersContext?: Teacher[]): Promise<void> {
  if (!list || list.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const seenIds = new Set<string>();
    const uniqueItems: Array<{ obs: ClassObservation; safeId: string }> = [];
    for (const obs of list.slice(0, 100)) {
      if (!obs?.id) continue;
      const safeId = toValidDocId(obs.id, 'obs');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      uniqueItems.push({ obs, safeId });
    }
    if (uniqueItems.length === 0) return;

    await Promise.all(
      uniqueItems.map(async ({ safeId }) => {
        const existing = remoteObsMeta.get(safeId);
        if (!existing || !existing.hasCompleteMeta) {
          const snap = await getDocPreferServer(doc(db, 'classObservations', safeId));
          if (snap.exists()) {
            const d = snap.data();
            remoteObsMeta.set(safeId, {
              ownerUid: d.ownerUid || auth.currentUser!.uid,
              serverCreatedAt: d.serverCreatedAt,
              createdAt: d.createdAt,
              authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
              hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
            });
          }
        }
      })
    );

    const adminOrFounder = isCurrentUserAdminOrFounderInLocal();
    const batch = writeBatch(db);
    for (const { obs, safeId } of uniqueItems) {
      const ref = doc(db, 'classObservations', safeId);
      const meta = remoteObsMeta.get(safeId);
      if (meta && !adminOrFounder) {
        batch.update(ref, buildProfessorObservationUpdatePatch(obs));
        continue;
      }
      const payload = buildClassObservationPayload({ ...obs, id: safeId }, meta, teachersContext);
      if (meta?.hasCompleteMeta) {
        const mergePayload: Record<string, any> = { ...payload };
        delete mergePayload.ownerUid;
        delete mergePayload.serverCreatedAt;
        batch.set(ref, mergePayload, { merge: true });
      } else {
        batch.set(ref, payload, { merge: true });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'classObservations');
  }
}

export function subscribeToClassObservations(
  onUpdate: (observations: ClassObservation[]) => void,
  onError?: (err: Error) => void,
  schoolScope?: { isAdminOrFounder?: boolean; isSuperAdmin?: boolean; schoolName?: string }
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'classObservations';
  const isSuper = isBootstrapAdminAuth() || Boolean(schoolScope?.isSuperAdmin) || isCurrentUserSuperAdminInLocal();
  const isAdminOrFounder = Boolean(schoolScope?.isAdminOrFounder) || isCurrentUserAdminOrFounderInLocal();
  const exactSchool = !isSuper
    ? lastSyncedRbacSchoolName || canonicalizeSchoolName(schoolScope?.schoolName) || getCurrentAuthenticatedSchoolName()
    : undefined;

  const parseObsSnap = (snapshot: any, targetMap: Map<string, ClassObservation>) => {
    targetMap.clear();
    snapshot.forEach((docSnap: any) => {
      const raw = docSnap.data();
      const prev = remoteObsMeta.get(docSnap.id);
      remoteObsMeta.set(docSnap.id, {
        ownerUid: raw.ownerUid || prev?.ownerUid,
        serverCreatedAt: raw.serverCreatedAt || prev?.serverCreatedAt,
        createdAt: raw.createdAt || prev?.createdAt,
        authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : prev?.authorizedEmails,
        hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
      });
      const clean = stripSecurityFields(raw) as ClassObservation;
      if (clean.schoolName) {
        clean.schoolName = canonicalizeSchoolName(clean.schoolName) || clean.schoolName;
      }
      targetMap.set(docSnap.id, clean);
    });
  };

  try {
    if (isSuper) {
      return onSnapshot(
        query(collection(db, 'classObservations'), limit(500)),
        (snapshot) => {
          const map = new Map<string, ClassObservation>();
          parseObsSnap(snapshot, map);
          const list = Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          onUpdate(list);
        },
        (error) => {
          if (onError) onError(error);
          else handleFirestoreError(error, OperationType.LIST, path);
        }
      );
    }

    if (isAdminOrFounder && exactSchool) {
      const bySchoolMap = new Map<string, ClassObservation>();
      const byAuthMap = new Map<string, ClassObservation>();
      let schoolFailed = false;
      let authFailed = false;

      const emitMerged = () => {
        const merged = new Map<string, ClassObservation>(byAuthMap);
        for (const [id, obs] of bySchoolMap.entries()) {
          merged.set(id, obs);
        }
        const list = Array.from(merged.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        onUpdate(list);
      };

      const unsubSchool = onSnapshot(
        query(collection(db, 'classObservations'), where('schoolName', '==', exactSchool), limit(500)),
        (snapshot) => {
          parseObsSnap(snapshot, bySchoolMap);
          emitMerged();
        },
        (error) => {
          schoolFailed = true;
          if (authFailed) {
            if (onError) onError(error);
            else handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );

      const unsubAuth = onSnapshot(
        query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500)),
        (snapshot) => {
          parseObsSnap(snapshot, byAuthMap);
          emitMerged();
        },
        (error) => {
          authFailed = true;
          if (schoolFailed) {
            if (onError) onError(error);
            else handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );

      return () => {
        unsubSchool();
        unsubAuth();
      };
    }

    // Approved professors: subscribe to BOTH authorizedEmails AND direct schoolName+turmas
    const rbacTurmas = (
      lastSyncedRbacUid === auth.currentUser?.uid && lastSyncedRbacTurmas.length > 0
        ? lastSyncedRbacTurmas
        : []
    )
      .map((t) => String(t || '').trim())
      .filter(Boolean);

    if (exactSchool && rbacTurmas.length > 0) {
      const byAuthMap = new Map<string, ClassObservation>();
      const chunkMaps: Map<string, ClassObservation>[] = [];
      const chunks: string[][] = [];
      for (let i = 0; i < rbacTurmas.length; i += 30) {
        chunks.push(rbacTurmas.slice(i, i + 30));
        chunkMaps.push(new Map<string, ClassObservation>());
      }
      let authFailed = false;
      let turmaFailures = 0;

      const emitMerged = () => {
        const merged = new Map<string, ClassObservation>(byAuthMap);
        for (const cMap of chunkMaps) {
          for (const [id, obs] of cMap.entries()) {
            merged.set(id, obs);
          }
        }
        const list = Array.from(merged.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        onUpdate(list);
      };

      const unsubs: Array<() => void> = [];
      unsubs.push(
        onSnapshot(
          query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500)),
          (snapshot) => {
            parseObsSnap(snapshot, byAuthMap);
            emitMerged();
          },
          (error) => {
            authFailed = true;
            if (turmaFailures >= chunks.length) {
              if (onError) onError(error);
              else handleFirestoreError(error, OperationType.LIST, path);
            }
          }
        )
      );

      chunks.forEach((turmaChunk, idx) => {
        unsubs.push(
          onSnapshot(
            query(
              collection(db, 'classObservations'),
              where('schoolName', '==', exactSchool),
              where('turma', 'in', turmaChunk),
              limit(500)
            ),
            (snapshot) => {
              parseObsSnap(snapshot, chunkMaps[idx]);
              emitMerged();
            },
            (error) => {
              turmaFailures += 1;
              if (authFailed && turmaFailures >= chunks.length) {
                if (onError) onError(error);
                else handleFirestoreError(error, OperationType.LIST, path);
              }
            }
          )
        );
      });

      return () => {
        unsubs.forEach((fn) => fn());
      };
    }

    return onSnapshot(
      query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500)),
      (snapshot) => {
        const map = new Map<string, ClassObservation>();
        parseObsSnap(snapshot, map);
        const list = Array.from(map.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        onUpdate(list);
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- PLATFORM GOALS COLLECTION ---
export function buildPlatformGoalPayload(goal: ScopedGoalConfigDoc, existingMeta?: RemoteMeta) {
  const uid = auth.currentUser?.uid || 'system';
  const safeId = toValidDocId(goal.id, 'goal');
  const resolvedGoalSchool = canonicalizeSchoolName(goal.schoolName) || 'E.E. Professor Alcides dos Santos';
  return sanitizeForFirestore({
    id: safeId,
    scopeType: ['escola', 'serie', 'turma', 'general'].includes(goal.scopeType) ? goal.scopeType : 'general',
    scopeValue: (String(goal.scopeValue || '').trim() || 'Geral').slice(0, 200),
    anoLetivo: (String(goal.anoLetivo || '2026').trim() || '2026').slice(0, 16),
    schoolName: resolvedGoalSchool.slice(0, 200),
    indicators: Array.isArray(goal.indicators) ? goal.indicators.slice(0, 50) : [],
    updatedAt: new Date().toISOString(),
    updatedBy: goal.updatedBy ? String(goal.updatedBy).slice(0, 150) : undefined,
    ownerUid: existingMeta?.ownerUid || uid,
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function savePlatformGoalToFirestore(goal: ScopedGoalConfigDoc): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(goal.id, 'goal');
  const path = `platformGoals/${safeId}`;
  try {
    const ref = doc(db, 'platformGoals', safeId);
    let meta = remoteGoalMeta.get(safeId);
    if (!meta) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || auth.currentUser!.uid,
          serverCreatedAt: d.serverCreatedAt,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
        };
        remoteGoalMeta.set(safeId, meta);
      }
    }
    const payload = buildPlatformGoalPayload({ ...goal, id: safeId }, meta);
    await setDoc(ref, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function batchSyncPlatformGoals(goals: ScopedGoalConfigDoc[]): Promise<void> {
  if (!goals || goals.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const batch = writeBatch(db);
    const seenIds = new Set<string>();
    for (const g of goals.slice(0, 50)) {
      if (!g?.id) continue;
      const safeId = toValidDocId(g.id, 'goal');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const ref = doc(db, 'platformGoals', safeId);
      const meta = remoteGoalMeta.get(safeId);
      batch.set(ref, buildPlatformGoalPayload({ ...g, id: safeId }, meta), { merge: true });
    }
    if (seenIds.size > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'platformGoals');
  }
}

export function subscribeToPlatformGoals(
  schoolName: string,
  onUpdate: (goals: ScopedGoalConfigDoc[]) => void,
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const path = 'platformGoals';
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const canonicalSchool = canonicalizeSchoolName(schoolName) || schoolName;
  try {
    const q = isSuper
      ? query(collection(db, 'platformGoals'), limit(100))
      : query(collection(db, 'platformGoals'), where('schoolName', '==', canonicalSchool), limit(100));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: ScopedGoalConfigDoc[] = [];
        snapshot.forEach((docSnap) => {
          const raw = docSnap.data();
          const prev = remoteGoalMeta.get(docSnap.id);
          remoteGoalMeta.set(docSnap.id, {
            ownerUid: raw.ownerUid || prev?.ownerUid,
            serverCreatedAt: raw.serverCreatedAt || prev?.serverCreatedAt,
            hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
          });
          list.push(stripSecurityFields(raw) as ScopedGoalConfigDoc);
        });
        onUpdate(list);
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- STUDENT PHOTOS COLLECTION ---
export function buildStudentPhotoPayload(
  params: {
    studentId: string;
    schoolName?: string;
    photoDataUrl: string;
    updatedByName?: string;
  },
  existingMeta?: RemoteMeta
) {
  const uid = auth.currentUser?.uid || 'system';
  const safeId = toValidDocId(params.studentId, 'st');
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const resolvedSchool =
    canonicalizeSchoolName(params.schoolName) ||
    (!isSuper && lastSyncedRbacSchoolName ? lastSyncedRbacSchoolName : '') ||
    getCurrentAuthenticatedSchoolName() ||
    DEFAULT_SCHOOL_NAME;

  return sanitizeForFirestore({
    id: safeId,
    studentId: safeId,
    schoolName: resolvedSchool.slice(0, 200),
    photoDataUrl: String(params.photoDataUrl || '').slice(0, 90000),
    updatedAt: new Date().toISOString(),
    updatedByUid: uid,
    updatedByName: (String(params.updatedByName || auth.currentUser?.displayName || auth.currentUser?.email || 'Educador').trim() || 'Educador').slice(0, 150),
    ownerUid: existingMeta?.ownerUid || uid,
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function saveStudentPhotoToFirestore(params: {
  studentId: string;
  schoolName?: string;
  photoDataUrl: string;
  updatedByName?: string;
}): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(params.studentId, 'st');
  const path = `studentPhotos/${safeId}`;
  try {
    const ref = doc(db, 'studentPhotos', safeId);
    const snap = await getDocPreferServer(ref);
    if (snap.exists()) {
      const d = snap.data();
      remoteStudentPhotoMeta.set(safeId, {
        ownerUid: d.ownerUid || auth.currentUser!.uid,
        serverCreatedAt: d.serverCreatedAt,
        hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
      });
      await updateDoc(ref, {
        photoDataUrl: String(params.photoDataUrl || '').slice(0, 90000),
        updatedAt: new Date().toISOString(),
        updatedByUid: auth.currentUser!.uid,
        updatedByName: (String(params.updatedByName || auth.currentUser?.displayName || auth.currentUser?.email || 'Educador').trim() || 'Educador').slice(0, 150),
        serverUpdatedAt: serverTimestamp(),
      });
      return;
    }

    const payload = buildStudentPhotoPayload({ ...params, studentId: safeId });
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function migrateStudentPhotoSchoolInFirestore(
  studentId: string,
  newSchoolName: string
): Promise<string | null> {
  if (!isFirebaseReadyForSync()) return null;
  const safeId = toValidDocId(studentId, 'st');
  const targetSchool = canonicalizeSchoolName(newSchoolName) || newSchoolName.trim();
  if (!targetSchool) return null;
  try {
    const ref = doc(db, 'studentPhotos', safeId);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) return null;
    const d = snap.data();
    const photoUrl = typeof d?.photoDataUrl === 'string' ? d.photoDataUrl : '';
    if (canonicalizeSchoolName(d?.schoolName) !== targetSchool) {
      await updateDoc(ref, {
        schoolName: targetSchool.slice(0, 200),
        updatedAt: new Date().toISOString(),
        updatedByUid: auth.currentUser!.uid,
        updatedByName: (String(auth.currentUser?.displayName || auth.currentUser?.email || 'Educador').trim() || 'Educador').slice(0, 150),
        serverUpdatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    return photoUrl || null;
  } catch {
    return null;
  }
}

export async function deleteStudentPhotoFromFirestore(studentId: string): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(studentId, 'st');
  const path = `studentPhotos/${safeId}`;
  try {
    await deleteDoc(doc(db, 'studentPhotos', safeId));
    remoteStudentPhotoMeta.delete(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToStudentPhotos(
  schoolName: string,
  onUpdate: (photosMap: Record<string, string>) => void,
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const path = 'studentPhotos';
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const canonicalSchool = canonicalizeSchoolName(schoolName) || schoolName;
  const exactSchool = !isSuper ? lastSyncedRbacSchoolName || canonicalSchool : canonicalSchool;

  try {
    const q = isSuper
      ? query(collection(db, 'studentPhotos'), limit(1000))
      : query(collection(db, 'studentPhotos'), where('schoolName', '==', exactSchool), limit(1000));

    return onSnapshot(
      q,
      (snapshot) => {
        const photosMap: Record<string, string> = {};
        snapshot.forEach((docSnap) => {
          const raw = docSnap.data() as StudentPhotoDoc & Record<string, any>;
          const prev = remoteStudentPhotoMeta.get(docSnap.id);
          remoteStudentPhotoMeta.set(docSnap.id, {
            ownerUid: raw.ownerUid || prev?.ownerUid,
            serverCreatedAt: raw.serverCreatedAt || prev?.serverCreatedAt,
            hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
          });
          if (typeof raw.photoDataUrl === 'string' && raw.photoDataUrl.startsWith('data:image/')) {
            const key = String(raw.studentId || docSnap.id);
            photosMap[key] = raw.photoDataUrl;
          }
        });
        onUpdate(photosMap);
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, path);
      }
    );
  } catch (error) {
    if (onError && error instanceof Error) onError(error);
    return () => {};
  }
}

// --- EXPLICIT OFFLINE PRELOAD WARM-UP ---
export async function preloadAllAllowedCollectionsFromFirestore(
  isAdminUser: boolean,
  schoolName: string,
  isIndependentFounder = false
): Promise<{
  students: Student[];
  turmas: TurmaData[];
  teachers: Teacher[];
  observations: ClassObservation[];
  goals: ScopedGoalConfigDoc[];
  auditLogs: AuditLog[];
  studentPhotos: Record<string, string>;
}> {
  if (!isFirebaseReadyForSync()) {
    throw new Error('Sessão em nuvem indisponível para pré-carregamento.');
  }
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const uid = auth.currentUser!.uid;
  const isSuper = isBootstrapAdminAuth() || isCurrentUserSuperAdminInLocal();
  const isAdminOrFounder = isAdminUser || isIndependentFounder || isCurrentUserAdminOrFounderInLocal();
  const canonicalSchool = canonicalizeSchoolName(schoolName);
  const rbacExactSchool = !isSuper ? lastSyncedRbacSchoolName || canonicalSchool : canonicalSchool;

  const rbacTurmasForPreload = (
    lastSyncedRbacUid === uid && lastSyncedRbacTurmas.length > 0 ? lastSyncedRbacTurmas : []
  )
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  const turmaChunksForPreload: string[][] = [];
  for (let i = 0; i < rbacTurmasForPreload.length; i += 30) {
    turmaChunksForPreload.push(rbacTurmasForPreload.slice(i, i + 30));
  }

  const studentDocsPromise = isSuper
    ? getDocs(query(collection(db, 'students'), limit(1500))).then((s) => [s])
    : isAdminOrFounder && rbacExactSchool
      ? Promise.all([
          getDocs(query(collection(db, 'students'), where('schoolName', '==', rbacExactSchool), limit(1500))).catch(() => null),
          getDocs(query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500))).catch(() => null),
        ])
      : Promise.all([
          getDocs(query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500))).catch(() => null),
          ...(rbacExactSchool
            ? turmaChunksForPreload.map((chunk) =>
                getDocs(
                  query(
                    collection(db, 'students'),
                    where('schoolName', '==', rbacExactSchool),
                    where('turma', 'in', chunk),
                    limit(1500)
                  )
                ).catch(() => null)
              )
            : []),
        ]);

  const turmasQ = isSuper
    ? query(collection(db, 'turmas'), limit(200))
    : rbacExactSchool
      ? query(collection(db, 'turmas'), where('schoolName', '==', rbacExactSchool), limit(200))
      : query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower), limit(200));
  const turmasFallbackQ = query(
    collection(db, 'turmas'),
    where('authorizedEmails', 'array-contains', emailLower),
    limit(200)
  );

  const teacherDocsPromise = isSuper
    ? getDocs(query(collection(db, 'teachers'), limit(300))).then((s) => [s])
    : isAdminUser
      ? Promise.all([
          rbacExactSchool
            ? getDocs(query(collection(db, 'teachers'), where('school.name', '==', rbacExactSchool), limit(300))).catch(() => null)
            : Promise.resolve(null),
          getDocs(query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower), limit(300))).catch(() => null),
          getDocs(query(collection(db, 'teachers'), where('email', '==', emailLower), limit(10))).catch(() => null),
        ])
      : getDocs(query(collection(db, 'teachers'), where('email', '==', emailLower), limit(20))).then((s) => [s]);

  const obsDocsPromise = isSuper
    ? getDocs(query(collection(db, 'classObservations'), limit(500))).then((s) => [s]).catch(() => [])
    : isAdminOrFounder && rbacExactSchool
      ? Promise.all([
          getDocs(query(collection(db, 'classObservations'), where('schoolName', '==', rbacExactSchool), limit(500))).catch(() => null),
          getDocs(query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500))).catch(() => null),
        ])
      : Promise.all([
          getDocs(query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500))).catch(() => null),
          ...(rbacExactSchool
            ? turmaChunksForPreload.map((chunk) =>
                getDocs(
                  query(
                    collection(db, 'classObservations'),
                    where('schoolName', '==', rbacExactSchool),
                    where('turma', 'in', chunk),
                    limit(500)
                  )
                ).catch(() => null)
              )
            : []),
        ]);

  const goalsQ = isSuper
    ? query(collection(db, 'platformGoals'), limit(100))
    : query(collection(db, 'platformGoals'), where('schoolName', '==', rbacExactSchool || schoolName), limit(100));

  const auditQ = isBootstrapAdminAuth()
    ? query(collection(db, 'auditLogs'), limit(500))
    : isAdminUser
      ? query(collection(db, 'auditLogs'), where('adminEmails', 'array-contains', emailLower), limit(500))
      : query(collection(db, 'auditLogs'), where('userUid', '==', uid), limit(200));

  const photosQ = isSuper
    ? query(collection(db, 'studentPhotos'), limit(1000))
    : query(collection(db, 'studentPhotos'), where('schoolName', '==', rbacExactSchool || schoolName), limit(1000));

  const [studentSnaps, turmasSnap, teacherSnaps, obsSnaps, goalsSnap, auditSnap, photosSnap] = await Promise.all([
    studentDocsPromise,
    getDocs(turmasQ).catch(() => getDocs(turmasFallbackQ)),
    teacherDocsPromise,
    obsDocsPromise,
    getDocs(goalsQ).catch(() => null),
    getDocs(auditQ).catch(() => null),
    getDocs(photosQ).catch(() => null),
  ]);

  const studentsMap = new Map<string, Student>();
  for (const snap of studentSnaps) {
    snap?.forEach((docSnap) => {
      const raw = docSnap.data();
      remoteStudentMeta.set(docSnap.id, {
        ownerUid: raw.ownerUid,
        serverCreatedAt: raw.serverCreatedAt,
        authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : undefined,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
        hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
      });
      studentsMap.set(docSnap.id, normalizeStudentRecord(raw));
    });
  }
  const students = Array.from(studentsMap.values());

  const turmas: TurmaData[] = [];
  turmasSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    turmas.push(normalizeTurmaRecord(raw));
  });

  const teachersMap = new Map<string, Teacher>();
  for (const snap of teacherSnaps) {
    snap?.forEach((docSnap) => {
      const raw = docSnap.data();
      remoteTeacherMeta.set(docSnap.id, {
        ownerUid: raw.ownerUid,
        serverCreatedAt: raw.serverCreatedAt,
        adminEmails: Array.isArray(raw.adminEmails) ? raw.adminEmails : undefined,
        authUid: raw.authUid,
        cpf: raw.cpf,
        matricula: raw.matricula,
        revokedAt: raw.revokedAt,
        revokedBy: raw.revokedBy,
        hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
      });
      teachersMap.set(docSnap.id, normalizeTeacherRecord(raw));
    });
  }
  const teachers = Array.from(teachersMap.values());
  if (teachers.length > 0) updateRemoteTeachersCache(teachers);

  const obsMap = new Map<string, ClassObservation>();
  for (const snap of obsSnaps) {
    snap?.forEach((docSnap) => {
      const raw = docSnap.data();
      obsMap.set(docSnap.id, stripSecurityFields(raw) as ClassObservation);
    });
  }
  const observations = Array.from(obsMap.values());

  const goals: ScopedGoalConfigDoc[] = [];
  goalsSnap?.forEach((docSnap) => {
    const raw = docSnap.data();
    goals.push(stripSecurityFields(raw) as ScopedGoalConfigDoc);
  });

  const auditLogs: AuditLog[] = [];
  auditSnap?.forEach((docSnap) => {
    const raw = docSnap.data();
    remoteAuditIds.add(docSnap.id);
    auditLogs.push(stripSecurityFields(raw) as AuditLog);
  });

  const studentPhotos: Record<string, string> = {};
  photosSnap?.forEach((docSnap) => {
    const raw = docSnap.data() as StudentPhotoDoc & Record<string, any>;
    remoteStudentPhotoMeta.set(docSnap.id, {
      ownerUid: raw.ownerUid,
      serverCreatedAt: raw.serverCreatedAt,
      hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
    });
    if (typeof raw.photoDataUrl === 'string' && raw.photoDataUrl.startsWith('data:image/')) {
      studentPhotos[String(raw.studentId || docSnap.id)] = raw.photoDataUrl;
    }
  });

  return { students, turmas, teachers, observations, goals, auditLogs, studentPhotos };
}


function enqueueAuditLogOffline(newLog: AuditLog): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('edugestor_enqueue_offline', {
        detail: { type: 'save_audit_log', payload: newLog, description: `Auditoria: ${newLog.action}` },
      })
    );
  }
}

/**
 * Centralized audit logger: writes to localStorage immediately, emits UI update event,
 * and persists append-only to Cloud Firestore when authenticated (or queues offline).
 */
export function recordAuditLog(params: {
  action: string;
  details: string;
  userId: string;
  userName: string;
  userRole: string;
  schoolName?: string;
}): AuditLog {
  const newLog = createLocalAuditEntry(params);

  if (isFirebaseReadyForSync()) {
    saveAuditLogToFirestore(newLog).catch((err) => {
      console.warn('Falha ao enviar auditLog para nuvem (enfileirando offline):', err);
      enqueueAuditLogOffline(newLog);
    });
  } else {
    enqueueAuditLogOffline(newLog);
  }

  return newLog;
}

/**
 * Async audit logger that awaits cloud persistence before returning (safe to call right before signOut).
 */
export async function recordAuditLogAndSync(params: {
  action: string;
  details: string;
  userId: string;
  userName: string;
  userRole: string;
  schoolName?: string;
}): Promise<AuditLog> {
  const newLog = createLocalAuditEntry(params);

  if (isFirebaseReadyForSync()) {
    try {
      await saveAuditLogToFirestore(newLog);
    } catch (err) {
      console.warn('Falha ao enviar auditLog para nuvem (enfileirando offline):', err);
      enqueueAuditLogOffline(newLog);
    }
  } else {
    enqueueAuditLogOffline(newLog);
  }

  return newLog;
}
