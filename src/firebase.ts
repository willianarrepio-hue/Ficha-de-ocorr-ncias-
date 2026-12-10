import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  enableIndexedDbPersistence,
  serverTimestamp,
  FieldValue,
  Timestamp,
  Firestore,
  limit
} from 'firebase/firestore';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  OAuthProvider,
  onAuthStateChanged,
  User,
  UserCredential,
  signOut as firebaseSignOut,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import { Student, Teacher, TurmaData, AuditLog, ClassObservation, ScopedGoalConfigDoc } from './types';
import { mockAllTeachers } from './mockData';
import { isNetworkOnline } from './hooks/useOnlineStatus';

// Initialize Firebase App
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with configured databaseId if available
export const db: Firestore = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);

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

// Enable offline persistence in browser if supported
if (typeof window !== 'undefined') {
  try {
    enableIndexedDbPersistence(db).catch((err) => {
      if (err.code === 'failed-precondition') {
        console.warn('Firestore persistence warning: Multiple tabs open');
      } else if (err.code === 'unimplemented') {
        console.warn('Firestore persistence not supported by browser');
      }
    });
  } catch {
    // Ignore persistence setup errors
  }
}

// --- OAuth Providers & Persistence ---
export async function setAuthPersistenceMode(keepConnected: boolean): Promise<void> {
  try {
    await setPersistence(auth, keepConnected ? browserLocalPersistence : browserSessionPersistence);
  } catch (err) {
    console.warn('Aviso ao configurar persistência da sessão Firebase:', err);
  }
}

export async function signInWithGoogle(keepConnected = true): Promise<UserCredential> {
  await setAuthPersistenceMode(keepConnected);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signInWithMicrosoft(keepConnected = true): Promise<UserCredential> {
  await setAuthPersistenceMode(keepConnected);
  const provider = new OAuthProvider('microsoft.com');
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signOutFirebase(): Promise<void> {
  isSigningOut = true;
  try {
    await firebaseSignOut(auth);
  } finally {
    isSigningOut = false;
  }
}

export function subscribeToAuthState(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      isSigningOut = false;
    } else {
      lastSyncedRbacStatus = null;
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
const remoteAuditIds = new Set<string>();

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

function getKnownTeachers(): Teacher[] {
  if (typeof window === 'undefined') return mockAllTeachers;
  try {
    const saved = localStorage.getItem('edugestor_active_users');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore parse error
  }
  return mockAllTeachers;
}

let isSigningOut = false;
let lastSyncedRbacStatus: Teacher['status'] | null = null;

export function setSigningOutState(value: boolean): void {
  isSigningOut = value;
}

export function isFirebaseReadyForSync(): boolean {
  if (isSigningOut || !isNetworkOnline()) return false;
  if (!auth.currentUser || !auth.currentUser.email || !auth.currentUser.emailVerified) return false;
  if (
    !isBootstrapAdminAuth() &&
    (lastSyncedRbacStatus === 'pending' ||
      lastSyncedRbacStatus === 'rejected' ||
      lastSyncedRbacStatus === 'revoked')
  ) {
    return false;
  }
  return true;
}

export function isBootstrapAdminAuth(): boolean {
  const email = auth.currentUser?.email?.toLowerCase().trim();
  return Boolean(auth.currentUser?.emailVerified && email === BOOTSTRAP_ADMIN_EMAIL);
}

export function computeAdminEmails(teachersList?: Teacher[]): string[] {
  const source = teachersList && teachersList.length > 0 ? teachersList : getKnownTeachers();
  const emails = new Set<string>([BOOTSTRAP_ADMIN_EMAIL]);
  const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (currentEmail) {
    // Include current verified admin email if applicable
    const matched = source.find((t) => t.email?.toLowerCase().trim() === currentEmail);
    if (matched && ADMIN_ROLES.has(matched.role) && matched.status !== 'revoked' && matched.status !== 'rejected') {
      emails.add(currentEmail);
    }
  }
  for (const t of source) {
    if (!t.email) continue;
    if (ADMIN_ROLES.has(t.role) && (t.status === 'approved' || !t.status)) {
      emails.add(t.email.toLowerCase().trim());
    }
  }
  return Array.from(emails).slice(0, 10);
}

export function computeAuthorizedEmailsForTurma(turmaName: string, teachersList?: Teacher[]): string[] {
  const source = teachersList && teachersList.length > 0 ? teachersList : getKnownTeachers();
  const emails = new Set<string>(computeAdminEmails(source));
  const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (currentEmail) {
    const self = source.find((t) => t.email?.toLowerCase().trim() === currentEmail);
    if (self && self.status !== 'revoked' && self.status !== 'rejected' && self.turmas?.includes(turmaName)) {
      emails.add(currentEmail);
    }
  }
  for (const t of source) {
    if (!t.email) continue;
    if (t.status !== 'revoked' && t.status !== 'rejected' && t.status !== 'pending' && t.turmas?.includes(turmaName)) {
      emails.add(t.email.toLowerCase().trim());
    }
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

// --- /users/{uid} RBAC Account Synchronization ---
export interface FirestoreUserAccount {
  uid: string;
  email: string;
  displayName: string;
  role: Teacher['role'];
  status: NonNullable<Teacher['status']>;
  teacherId: string;
  schoolName: string;
  turmas: string[];
  serverCreatedAt?: any;
  serverUpdatedAt?: any;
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
      if (isBootstrap && (data.role !== 'super-admin' || data.status !== 'approved')) {
        await setDoc(
          userRef,
          {
            role: 'super-admin',
            status: 'approved',
            displayName: (teacherProfile?.name || firebaseUser.displayName || 'Willian Arrepio').slice(0, 150),
            serverUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        lastSyncedRbacStatus = 'approved';
        return { ...data, role: 'super-admin', status: 'approved' };
      }
      lastSyncedRbacStatus = data.status;
      return data;
    }

    // Create initial RBAC mapping in /users/{uid} respecting firestore.rules anti-escalation rules
    const candidateTeacherId = (isBootstrap ? 'dev_willian' : teacherProfile?.id || `prof_${uid}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);

    let role: Teacher['role'] = isBootstrap ? 'super-admin' : 'professor';
    let status: NonNullable<Teacher['status']> = isBootstrap ? 'approved' : 'pending';
    let resolvedTurmas: string[] = Array.isArray(teacherProfile?.turmas)
      ? teacherProfile!.turmas.slice(0, 50)
      : [];

    if (!isBootstrap) {
      try {
        const teacherSnap = await getDoc(doc(db, 'teachers', candidateTeacherId));
        if (teacherSnap.exists()) {
          const td = teacherSnap.data();
          if (td?.email?.toLowerCase().trim() === emailLower && td?.status === 'approved') {
            role = (td.role as Teacher['role']) || 'professor';
            status = 'approved';
            if (Array.isArray(td.turmas)) {
              resolvedTurmas = td.turmas.slice(0, 50);
            }
          }
        }
      } catch {
        // Fallback cleanly to self-registered pending professor account
      }
    }

    const teacherId = candidateTeacherId;
    const schoolName = (teacherProfile?.school?.name || 'E.E. Professor Alcides dos Santos').slice(0, 200);
    const displayName = (teacherProfile?.name || firebaseUser.displayName || emailLower.split('@')[0]).slice(0, 150);

    const payload: FirestoreUserAccount = {
      uid,
      email: emailLower,
      displayName,
      role,
      status,
      teacherId,
      schoolName,
      turmas: resolvedTurmas,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp(),
    };

    await setDoc(userRef, payload);
    lastSyncedRbacStatus = payload.status;
    return payload;
  } catch (error) {
    console.warn('Aviso ao sincronizar perfil RBAC em /users:', error);
    return null;
  }
}

export async function updateAuthUserAccountByAdmin(
  authUid: string,
  updates: Partial<Pick<FirestoreUserAccount, 'role' | 'status' | 'turmas' | 'schoolName' | 'displayName' | 'teacherId' | 'email'>>
): Promise<void> {
  if (!isFirebaseReadyForSync() || !authUid) return;
  const userRef = doc(db, 'users', authUid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      await setDoc(
        userRef,
        sanitizeForFirestore({
          ...updates,
          serverUpdatedAt: serverTimestamp(),
        }),
        { merge: true }
      );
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

// --- STUDENTS COLLECTION ---
function isCurrentUserAdminInLocal(): boolean {
  if (isBootstrapAdminAuth()) return true;
  const email = auth.currentUser?.email?.toLowerCase().trim();
  if (!email) return false;
  const matched = getKnownTeachers().find((t) => t.email?.toLowerCase().trim() === email);
  return Boolean(matched && ADMIN_ROLES.has(matched.role) && matched.status !== 'revoked' && matched.status !== 'rejected');
}

export function buildStudentPayload(student: Student, existingMeta?: RemoteMeta) {
  const uid = auth.currentUser?.uid || 'system';
  const isAdmin = isCurrentUserAdminInLocal();
  const safeId = toValidDocId(student.id, 'st');
  const authorizedEmails =
    !isAdmin && existingMeta?.authorizedEmails && existingMeta.authorizedEmails.length > 0
      ? existingMeta.authorizedEmails
      : computeAuthorizedEmailsForTurma(student.turma);

  const safeAttendance =
    typeof student.attendanceRate === 'number' && !Number.isNaN(student.attendanceRate)
      ? Math.min(100, Math.max(0, student.attendanceRate))
      : 100;

  let sanitizedAeeProfile: Record<string, any> | undefined;
  if (student.aeeProfile && typeof student.aeeProfile === 'object') {
    const candidate: Record<string, any> = {};
    if (typeof student.aeeProfile.hasPei === 'boolean') candidate.hasPei = student.aeeProfile.hasPei;
    if (student.aeeProfile.learningProfile) candidate.learningProfile = String(student.aeeProfile.learningProfile).trim().slice(0, 500);
    if (student.aeeProfile.adaptations) candidate.adaptations = String(student.aeeProfile.adaptations).trim().slice(0, 500);
    if (student.aeeProfile.allergies) candidate.allergies = String(student.aeeProfile.allergies).trim().slice(0, 500);
    if (student.aeeProfile.medications) candidate.medications = String(student.aeeProfile.medications).trim().slice(0, 500);
    if (student.aeeProfile.emergencyContact) candidate.emergencyContact = String(student.aeeProfile.emergencyContact).trim().slice(0, 200);
    if (Object.keys(candidate).length > 0) {
      sanitizedAeeProfile = candidate;
    }
  }

  const sanitizedTimeline = Array.isArray(student.timeline)
    ? student.timeline.slice(0, 500).map((ev) => {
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

  const rawPayload: Record<string, any> = {
    id: safeId,
    ra: (String(student.ra || '').trim() || 'S/RA').slice(0, 64),
    name: (String(student.name || '').trim() || 'Estudante').slice(0, 150),
    turma: (String(student.turma || '').trim() || 'Sem Turma').slice(0, 50),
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
    schoolName: student.schoolName ? String(student.schoolName).slice(0, 200) : undefined,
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

export async function saveStudentToFirestore(student: Student): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(student.id, 'st');
  const path = `students/${safeId}`;
  try {
    const studentRef = doc(db, 'students', safeId);
    let meta = remoteStudentMeta.get(safeId);
    if (!meta) {
      const snap = await getDoc(studentRef);
      if (snap.exists()) {
        const d = snap.data();
        meta = {
          ownerUid: d.ownerUid || auth.currentUser!.uid,
          serverCreatedAt: d.serverCreatedAt,
          authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
          hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
        };
        remoteStudentMeta.set(safeId, meta);
      }
    }
    const payload = buildStudentPayload({ ...student, id: safeId }, meta);
    const shouldOverwriteCleanly = isCurrentUserAdminInLocal() && meta && !meta.hasCompleteMeta;
    if (shouldOverwriteCleanly) {
      await setDoc(studentRef, payload);
    } else {
      await setDoc(studentRef, payload, { merge: true });
    }
  } catch (error) {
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

export async function batchSyncStudents(studentsList: Student[]): Promise<void> {
  if (!studentsList || studentsList.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const batch = writeBatch(db);
    const seenIds = new Set<string>();
    const adminLocal = isCurrentUserAdminInLocal();
    for (const student of studentsList) {
      if (!student?.id) continue;
      const safeId = toValidDocId(student.id, 'st');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const studentRef = doc(db, 'students', safeId);
      let meta = remoteStudentMeta.get(safeId);
      if (!meta) {
        const snap = await getDoc(studentRef);
        if (snap.exists()) {
          const d = snap.data();
          meta = {
            ownerUid: d.ownerUid || auth.currentUser!.uid,
            serverCreatedAt: d.serverCreatedAt,
            authorizedEmails: Array.isArray(d.authorizedEmails) ? d.authorizedEmails : undefined,
            hasCompleteMeta: Boolean(d.ownerUid && d.serverCreatedAt),
          };
          remoteStudentMeta.set(safeId, meta);
        }
      }
      const payload = buildStudentPayload({ ...student, id: safeId }, meta);
      if (adminLocal && meta && !meta.hasCompleteMeta) {
        batch.set(studentRef, payload);
      } else {
        batch.set(studentRef, payload, { merge: true });
      }
    }
    if (seenIds.size > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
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
    return stripSecurityFields(raw) as Student;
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
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'students';
  try {
    const q = isBootstrapAdminAuth()
      ? query(collection(db, 'students'), limit(1500))
      : query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500));

    return onSnapshot(
      q,
      (snapshot) => {
        const remoteStudents: Student[] = [];
        snapshot.forEach((docSnap) => {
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
          remoteStudents.push(stripSecurityFields(raw) as Student);
        });
        onUpdate(remoteStudents);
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

  const schoolObj =
    t.school && typeof t.school === 'object'
      ? {
          name: (String((t.school as any).name || '').trim() || 'E.E. Professor Alcides dos Santos').slice(0, 200),
          diretoriaEnsino: (String((t.school as any).diretoriaEnsino || '').trim() || 'Centro-Sul').slice(0, 120),
          municipio: (String((t.school as any).municipio || '').trim() || 'São Paulo').slice(0, 120),
        }
      : { name: 'E.E. Professor Alcides dos Santos', diretoriaEnsino: 'Centro-Sul', municipio: 'São Paulo' };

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
    const adminEmails = computeAdminEmails(allTeachersContext);
    const payload = buildTeacherPayload({ ...t, id: safeId }, meta, adminEmails);
    if (isCurrentUserAdminInLocal()) {
      await setDoc(ref, payload);
    } else {
      await setDoc(ref, payload, { merge: true });
    }

    // If this teacher has an authUid and current user is an admin, also sync their RBAC /users/{authUid} doc
    if (t.authUid && (isBootstrapAdminAuth() || computeAdminEmails(allTeachersContext).includes(auth.currentUser!.email!.toLowerCase().trim()))) {
      await updateAuthUserAccountByAdmin(t.authUid, {
        role: t.role,
        status: t.status || 'approved',
        turmas: t.turmas,
        schoolName: t.school?.name,
        displayName: t.name,
        teacherId: safeId,
        email: t.email,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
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
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'teachers';
  try {
    const q = isBootstrapAdminAuth()
      ? collection(db, 'teachers')
      : isAdminUser
        ? query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower))
        : query(collection(db, 'teachers'), where('email', '==', emailLower));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: Teacher[] = [];
        snapshot.forEach((docSnap) => {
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
          list.push(stripSecurityFields(raw) as Teacher);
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

// --- TURMAS COLLECTION ---
export function buildTurmaPayload(turma: TurmaData, existingMeta?: RemoteMeta, teachersContext?: Teacher[]) {
  const uid = auth.currentUser?.uid || 'system';
  const safeId = toValidDocId(turma.id, 'turma');
  const authorizedEmails = computeAuthorizedEmailsForTurma(turma.name, teachersContext)
    .map((e) => String(e || '').toLowerCase().trim())
    .filter(Boolean)
    .slice(0, 30);
  const yearStr = (String(turma.year || '2026').trim() || '2026').slice(0, 16);
  const rawCreatedAt = existingMeta?.createdAt || turma.createdAt || new Date().toISOString();
  const createdStr = (String(rawCreatedAt).trim() || new Date().toISOString()).slice(0, 64);

  return sanitizeForFirestore({
    id: safeId,
    name: (String(turma.name || '').trim() || 'Turma').slice(0, 50),
    year: yearStr.length >= 4 ? yearStr : '2026',
    status: turma.status === 'archived' ? 'archived' : 'active',
    teachers: Array.isArray(turma.teachers)
      ? turma.teachers.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 30)
      : [],
    disciplines: Array.isArray(turma.disciplines)
      ? turma.disciplines.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 30)
      : [],
    createdAt: createdStr.length >= 4 ? createdStr : new Date().toISOString(),
    schoolName: turma.schoolName ? String(turma.schoolName).slice(0, 200) : undefined,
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

export function subscribeToTurmas(
  onUpdate: (turmas: TurmaData[]) => void,
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'turmas';
  try {
    const q = isBootstrapAdminAuth()
      ? collection(db, 'turmas')
      : query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: TurmaData[] = [];
        snapshot.forEach((docSnap) => {
          const raw = docSnap.data();
          const prev = remoteTurmaMeta.get(docSnap.id);
          const ownerUid = raw.ownerUid || prev?.ownerUid;
          const serverCreatedAt = raw.serverCreatedAt || prev?.serverCreatedAt;
          const createdAt =
            typeof raw.createdAt === 'string' && raw.createdAt.length >= 4 ? raw.createdAt : prev?.createdAt;
          remoteTurmaMeta.set(docSnap.id, {
            ownerUid,
            serverCreatedAt,
            createdAt,
            hasCompleteMeta: Boolean(ownerUid && serverCreatedAt && createdAt),
          });
          list.push(stripSecurityFields(raw) as TurmaData);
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
export function buildClassObservationPayload(obs: ClassObservation, existingMeta?: RemoteMeta) {
  const uid = auth.currentUser?.uid || 'system';
  const isAdmin = isCurrentUserAdminInLocal();
  const safeId = toValidDocId(obs.id, 'obs');
  const authorizedEmails =
    !isAdmin && existingMeta?.authorizedEmails && existingMeta.authorizedEmails.length > 0
      ? existingMeta.authorizedEmails
      : computeAuthorizedEmailsForTurma(obs.turma);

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
    createdAt: (String(obs.createdAt || existingMeta?.createdAt || new Date().toISOString())).slice(0, 64),
    authorizedEmails: authorizedEmails.length > 0 ? authorizedEmails.slice(0, 30) : [BOOTSTRAP_ADMIN_EMAIL],
    ownerUid: existingMeta?.ownerUid || uid,
    updatedAt: new Date().toISOString(),
    serverCreatedAt: existingMeta?.serverCreatedAt || serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
}

export async function saveClassObservationToFirestore(obs: ClassObservation): Promise<void> {
  if (!isFirebaseReadyForSync()) return;
  const safeId = toValidDocId(obs.id, 'obs');
  const path = `classObservations/${safeId}`;
  try {
    const ref = doc(db, 'classObservations', safeId);
    let meta = remoteObsMeta.get(safeId);
    if (!meta) {
      const snap = await getDoc(ref);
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
    const payload = buildClassObservationPayload({ ...obs, id: safeId }, meta);
    await setDoc(ref, payload, { merge: true });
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

export async function batchSyncClassObservations(list: ClassObservation[]): Promise<void> {
  if (!list || list.length === 0 || !isFirebaseReadyForSync()) return;
  try {
    const batch = writeBatch(db);
    const seenIds = new Set<string>();
    for (const obs of list.slice(0, 100)) {
      if (!obs?.id) continue;
      const safeId = toValidDocId(obs.id, 'obs');
      if (seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const ref = doc(db, 'classObservations', safeId);
      const meta = remoteObsMeta.get(safeId);
      batch.set(ref, buildClassObservationPayload({ ...obs, id: safeId }, meta), { merge: true });
    }
    if (seenIds.size > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'classObservations');
  }
}

export function subscribeToClassObservations(
  onUpdate: (observations: ClassObservation[]) => void,
  onError?: (err: Error) => void
) {
  if (!isFirebaseReadyForSync()) return () => {};
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const path = 'classObservations';
  try {
    const q = isBootstrapAdminAuth()
      ? query(collection(db, 'classObservations'), limit(500))
      : query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: ClassObservation[] = [];
        snapshot.forEach((docSnap) => {
          const raw = docSnap.data();
          const prev = remoteObsMeta.get(docSnap.id);
          remoteObsMeta.set(docSnap.id, {
            ownerUid: raw.ownerUid || prev?.ownerUid,
            serverCreatedAt: raw.serverCreatedAt || prev?.serverCreatedAt,
            createdAt: raw.createdAt || prev?.createdAt,
            authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : prev?.authorizedEmails,
            hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
          });
          list.push(stripSecurityFields(raw) as ClassObservation);
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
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
  return sanitizeForFirestore({
    id: safeId,
    scopeType: ['escola', 'serie', 'turma', 'general'].includes(goal.scopeType) ? goal.scopeType : 'general',
    scopeValue: (String(goal.scopeValue || '').trim() || 'Geral').slice(0, 200),
    anoLetivo: (String(goal.anoLetivo || '2026').trim() || '2026').slice(0, 16),
    schoolName: (String(goal.schoolName || 'E.E. Professor Alcides dos Santos').trim()).slice(0, 200),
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
  try {
    const q = isBootstrapAdminAuth()
      ? query(collection(db, 'platformGoals'), limit(100))
      : query(collection(db, 'platformGoals'), where('schoolName', '==', schoolName), limit(100));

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

// --- EXPLICIT OFFLINE PRELOAD WARM-UP ---
export async function preloadAllAllowedCollectionsFromFirestore(
  isAdminUser: boolean,
  schoolName: string
): Promise<{
  students: Student[];
  turmas: TurmaData[];
  teachers: Teacher[];
  observations: ClassObservation[];
  goals: ScopedGoalConfigDoc[];
  auditLogs: AuditLog[];
}> {
  if (!isFirebaseReadyForSync()) {
    throw new Error('Sessão em nuvem indisponível para pré-carregamento.');
  }
  const emailLower = auth.currentUser!.email!.toLowerCase().trim();
  const uid = auth.currentUser!.uid;

  const studentsQ = isBootstrapAdminAuth()
    ? query(collection(db, 'students'), limit(1500))
    : query(collection(db, 'students'), where('authorizedEmails', 'array-contains', emailLower), limit(1500));

  const turmasQ = isBootstrapAdminAuth()
    ? query(collection(db, 'turmas'), limit(200))
    : query(collection(db, 'turmas'), where('authorizedEmails', 'array-contains', emailLower), limit(200));

  const teachersQ = isBootstrapAdminAuth()
    ? query(collection(db, 'teachers'), limit(200))
    : isAdminUser
      ? query(collection(db, 'teachers'), where('adminEmails', 'array-contains', emailLower), limit(200))
      : query(collection(db, 'teachers'), where('email', '==', emailLower), limit(20));

  const obsQ = isBootstrapAdminAuth()
    ? query(collection(db, 'classObservations'), limit(500))
    : query(collection(db, 'classObservations'), where('authorizedEmails', 'array-contains', emailLower), limit(500));

  const goalsQ = isBootstrapAdminAuth()
    ? query(collection(db, 'platformGoals'), limit(100))
    : query(collection(db, 'platformGoals'), where('schoolName', '==', schoolName), limit(100));

  const auditQ = isBootstrapAdminAuth()
    ? query(collection(db, 'auditLogs'), limit(500))
    : isAdminUser
      ? query(collection(db, 'auditLogs'), where('adminEmails', 'array-contains', emailLower), limit(500))
      : query(collection(db, 'auditLogs'), where('userUid', '==', uid), limit(200));

  const [studentsSnap, turmasSnap, teachersSnap, obsSnap, goalsSnap, auditSnap] = await Promise.all([
    getDocs(studentsQ),
    getDocs(turmasQ),
    getDocs(teachersQ),
    getDocs(obsQ).catch(() => null),
    getDocs(goalsQ).catch(() => null),
    getDocs(auditQ).catch(() => null),
  ]);

  const students: Student[] = [];
  studentsSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    remoteStudentMeta.set(docSnap.id, {
      ownerUid: raw.ownerUid,
      serverCreatedAt: raw.serverCreatedAt,
      authorizedEmails: Array.isArray(raw.authorizedEmails) ? raw.authorizedEmails : undefined,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      hasCompleteMeta: Boolean(raw.ownerUid && raw.serverCreatedAt),
    });
    students.push(stripSecurityFields(raw) as Student);
  });

  const turmas: TurmaData[] = [];
  turmasSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    turmas.push(stripSecurityFields(raw) as TurmaData);
  });

  const teachers: Teacher[] = [];
  teachersSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    teachers.push(stripSecurityFields(raw) as Teacher);
  });

  const observations: ClassObservation[] = [];
  obsSnap?.forEach((docSnap) => {
    const raw = docSnap.data();
    observations.push(stripSecurityFields(raw) as ClassObservation);
  });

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

  return { students, turmas, teachers, observations, goals, auditLogs };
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
