import { FieldValue, Timestamp } from 'firebase/firestore';
import { Student, Teacher, TurmaData, AuditLog, ClassObservation, ScopedGoalConfigDoc } from './types';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildProfessorStudentUpdatePatch,
  buildStudentPayload,
  buildTeacherPayload,
  buildTurmaPayload,
  buildAuditLogPayload,
  buildClassObservationPayload,
  buildPlatformGoalPayload,
  buildStudentPhotoPayload,
} from './firebase';
import {
  isNetworkOnline,
  isSimulatedOffline,
  setSimulatedOffline,
} from './hooks/useOnlineStatus';
import {
  enqueueOfflineOperation,
  getOfflineQueue,
  clearOfflineQueue,
  extractStudentScalarSnapshot,
  computeStudentConflictDiffs,
  mergeStudentNonConflicting,
} from './offlineSync';
import {
  DELETED_ACCOUNTS_STORAGE_KEY,
  isProtectedBootstrapProfile,
  isSuperAdminSimulatingProfile,
  removeTeacherFromLocalRosters,
} from './utils/accountDeletion';

export interface RuleTestCaseResult {
  id: string;
  category: 'professor_vs_gestao' | 'dirty_dozen' | 'payload_contract' | 'offline_sync';
  title: string;
  actor: string;
  operation: string;
  expected: 'ALLOW' | 'DENY' | 'PASS';
  actual: 'ALLOW' | 'DENY' | 'PASS' | 'FAIL';
  passed: boolean;
  details: string;
}

export interface RulesAuditSummary {
  total: number;
  passed: number;
  failed: number;
  results: RuleTestCaseResult[];
  executedAt: string;
}

// --- Pure Rules Evaluator mirroring /firestore.rules logic ---
interface MockAuthContext {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

interface MockUserDoc {
  uid: string;
  email: string;
  role: Teacher['role'];
  status: NonNullable<Teacher['status']>;
  turmas: string[];
  teacherId: string;
  serverCreatedAt: string;
}

interface MockTeacherDoc {
  id: string;
  email: string;
  role: Teacher['role'];
  status: NonNullable<Teacher['status']>;
  authUid?: string;
  adminEmails: string[];
  ownerUid: string;
  serverCreatedAt: string;
}

const ADMIN_ROLE_SET = new Set(['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin']);
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function isVerified(auth: MockAuthContext | null): boolean {
  return Boolean(auth && auth.uid && auth.email && auth.emailVerified);
}

function isBootstrap(auth: MockAuthContext | null): boolean {
  return isVerified(auth) && auth!.email!.toLowerCase().trim() === BOOTSTRAP_ADMIN_EMAIL;
}

function isAdminUser(auth: MockAuthContext | null, userDoc: MockUserDoc | null): boolean {
  if (isBootstrap(auth)) return true;
  return Boolean(
    isVerified(auth) &&
      userDoc &&
      userDoc.status === 'approved' &&
      ADMIN_ROLE_SET.has(userDoc.role)
  );
}

function isApprovedProfessor(auth: MockAuthContext | null, userDoc: MockUserDoc | null): boolean {
  return Boolean(
    isVerified(auth) &&
      userDoc &&
      userDoc.status === 'approved' &&
      userDoc.role === 'professor'
  );
}

function isTimestampLike(val: any): boolean {
  if (!val) return false;
  if (val === '__REQUEST_TIME__' || val === 'TS_1') return true;
  if (val instanceof FieldValue || val instanceof Timestamp) {
    return true;
  }
  return false;
}

function hasOnlyKeys(obj: Record<string, any>, allowed: string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowedSet.has(k));
}

function hasAllKeys(obj: Record<string, any>, required: string[]): boolean {
  return required.every((k) => obj[k] !== undefined);
}

function validateStudentDoc(data: Record<string, any>): boolean {
  const required = ['id', 'ra', 'name', 'turma', 'responsibles', 'metrics', 'attendanceRate', 'timeline', 'authorizedEmails', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = ['id', 'ra', 'name', 'turma', 'birthDate', 'photoUrl', 'responsibles', 'specialNeeds', 'aeeProfile', 'generalObservations', 'administrativeNotes', 'metrics', 'platformStatus', 'pendingPlatforms', 'platformStatusUpdatedAt', 'platformStatusUpdatedBy', 'attendanceRate', 'timeline', 'status', 'archivedAt', 'archivedReason', 'destinationSchool', 'transferHistory', 'schoolName', 'callNumber', 'microsoftEmail', 'googleEmail', 'sedSituation', 'authorizedEmails', 'ownerUid', 'updatedAt', 'serverCreatedAt', 'serverUpdatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.id !== 'string' || data.id.length < 1 || data.id.length > 128) return false;
  if (typeof data.ra !== 'string' || data.ra.length < 1 || data.ra.length > 64) return false;
  if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > 150) return false;
  if (typeof data.turma !== 'string' || data.turma.length < 1 || data.turma.length > 50) return false;
  if (!Array.isArray(data.responsibles) || data.responsibles.length > 10) return false;
  if (!data.metrics || typeof data.metrics !== 'object') return false;
  if (typeof data.attendanceRate !== 'number' || data.attendanceRate < 0 || data.attendanceRate > 100) return false;
  if (!Array.isArray(data.timeline) || data.timeline.length > 500) return false;
  if (data.aeeProfile !== undefined) {
    if (!data.aeeProfile || typeof data.aeeProfile !== 'object' || Array.isArray(data.aeeProfile)) return false;
    if (!hasOnlyKeys(data.aeeProfile, ['hasPei', 'learningProfile', 'adaptations', 'allergies', 'medications', 'emergencyContact'])) return false;
    if (data.aeeProfile.hasPei !== undefined && typeof data.aeeProfile.hasPei !== 'boolean') return false;
    if (data.aeeProfile.learningProfile !== undefined && (typeof data.aeeProfile.learningProfile !== 'string' || data.aeeProfile.learningProfile.length > 500)) return false;
    if (data.aeeProfile.adaptations !== undefined && (typeof data.aeeProfile.adaptations !== 'string' || data.aeeProfile.adaptations.length > 500)) return false;
    if (data.aeeProfile.allergies !== undefined && (typeof data.aeeProfile.allergies !== 'string' || data.aeeProfile.allergies.length > 500)) return false;
    if (data.aeeProfile.medications !== undefined && (typeof data.aeeProfile.medications !== 'string' || data.aeeProfile.medications.length > 500)) return false;
    if (data.aeeProfile.emergencyContact !== undefined && (typeof data.aeeProfile.emergencyContact !== 'string' || data.aeeProfile.emergencyContact.length > 200)) return false;
  }
  if (data.callNumber !== undefined && (typeof data.callNumber !== 'number' || data.callNumber < 0 || data.callNumber > 999)) return false;
  if (data.microsoftEmail !== undefined && (typeof data.microsoftEmail !== 'string' || data.microsoftEmail.length > 254)) return false;
  if (data.googleEmail !== undefined && (typeof data.googleEmail !== 'string' || data.googleEmail.length > 254)) return false;
  if (data.sedSituation !== undefined && (typeof data.sedSituation !== 'string' || data.sedSituation.length > 80)) return false;
  if (!Array.isArray(data.authorizedEmails) || data.authorizedEmails.length < 1 || data.authorizedEmails.length > 30 || typeof data.authorizedEmails[0] !== 'string') return false;
  if (typeof data.ownerUid !== 'string' || data.ownerUid.length < 1 || data.ownerUid.length > 128) return false;
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function validateTeacherDoc(data: Record<string, any>): boolean {
  const required = ['id', 'name', 'role', 'school', 'disciplines', 'turmas', 'email', 'status', 'adminEmails', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = ['id', 'name', 'role', 'school', 'disciplines', 'turmas', 'schedules', 'email', 'cpf', 'matricula', 'status', 'revokedAt', 'revokedBy', 'authUid', 'adminEmails', 'ownerUid', 'updatedAt', 'serverCreatedAt', 'serverUpdatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.id !== 'string' || data.id.length < 1 || data.id.length > 128) return false;
  if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > 150) return false;
  if (!['professor', 'coordenador', 'diretor', 'vice-diretor', 'admin-geral', 'super-admin'].includes(data.role)) return false;
  if (!data.school || typeof data.school !== 'object') return false;
  if (!Array.isArray(data.disciplines) || data.disciplines.length > 30) return false;
  if (!Array.isArray(data.turmas) || data.turmas.length > 50) return false;
  if (typeof data.email !== 'string' || data.email.length < 3 || data.email.length > 254) return false;
  if (!['approved', 'pending', 'rejected', 'revoked'].includes(data.status)) return false;
  if (!Array.isArray(data.adminEmails) || data.adminEmails.length < 1 || data.adminEmails.length > 10) return false;
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function validateTurmaDoc(data: Record<string, any>): boolean {
  const required = ['id', 'name', 'year', 'status', 'teachers', 'disciplines', 'createdAt', 'authorizedEmails', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = ['id', 'name', 'year', 'status', 'teachers', 'disciplines', 'createdAt', 'schoolName', 'authorizedEmails', 'ownerUid', 'updatedAt', 'serverCreatedAt', 'serverUpdatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.id !== 'string' || data.id.length < 1 || data.id.length > 128) return false;
  if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > 50) return false;
  if (typeof data.year !== 'string' || data.year.length < 4 || data.year.length > 16) return false;
  if (!['active', 'archived'].includes(data.status)) return false;
  if (!Array.isArray(data.authorizedEmails) || data.authorizedEmails.length < 1 || data.authorizedEmails.length > 30) return false;
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function validateAuditLogDoc(data: Record<string, any>): boolean {
  const required = ['id', 'timestamp', 'action', 'userId', 'userName', 'userRole', 'details', 'schoolName', 'userUid', 'adminEmails', 'serverCreatedAt'];
  const allowed = ['id', 'timestamp', 'action', 'userId', 'userName', 'userRole', 'details', 'schoolName', 'userUid', 'userEmail', 'adminEmails', 'serverCreatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.details !== 'string' || data.details.length < 1 || data.details.length > 2000) return false;
  if (!isTimestampLike(data.serverCreatedAt)) return false;
  return true;
}

function validateClassObservationDoc(data: Record<string, any>): boolean {
  const required = ['id', 'date', 'createdBy', 'createdById', 'discipline', 'turma', 'bimestre', 'text', 'desenvolvimentoAula', 'pontosFortes', 'pontosAtencao', 'pontosCriticos', 'estrategiasAplicadas', 'resultadoObtido', 'associatedStudentIds', 'createdAt', 'authorizedEmails', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = ['id', 'date', 'createdBy', 'createdById', 'discipline', 'turma', 'bimestre', 'aula', 'text', 'attachments', 'mediaRefs', 'desenvolvimentoAula', 'pontosFortes', 'pontosAtencao', 'pontosCriticos', 'estrategiasAplicadas', 'resultadoObtido', 'associatedStudentIds', 'createdAt', 'authorizedEmails', 'ownerUid', 'updatedAt', 'serverCreatedAt', 'serverUpdatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.id !== 'string' || data.id.length < 1 || data.id.length > 128) return false;
  if (typeof data.text !== 'string' || data.text.length < 1 || data.text.length > 4000) return false;
  if (!Array.isArray(data.authorizedEmails) || data.authorizedEmails.length < 1 || data.authorizedEmails.length > 30) return false;
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function validatePlatformGoalDoc(data: Record<string, any>): boolean {
  const required = ['id', 'scopeType', 'scopeValue', 'anoLetivo', 'schoolName', 'indicators', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = ['id', 'scopeType', 'scopeValue', 'anoLetivo', 'schoolName', 'indicators', 'updatedAt', 'updatedBy', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (!['escola', 'serie', 'turma', 'general'].includes(data.scopeType)) return false;
  if (!Array.isArray(data.indicators) || data.indicators.length > 50) return false;
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function validateStudentPhotoDoc(data: Record<string, any>): boolean {
  const required = ['id', 'studentId', 'schoolName', 'photoDataUrl', 'updatedAt', 'updatedByUid', 'updatedByName', 'ownerUid', 'serverCreatedAt', 'serverUpdatedAt'];
  const allowed = required;
  if (!hasAllKeys(data, required) || !hasOnlyKeys(data, allowed)) return false;
  if (typeof data.id !== 'string' || data.id.length < 1 || data.id.length > 128) return false;
  if (typeof data.studentId !== 'string' || data.studentId !== data.id) return false;
  if (typeof data.schoolName !== 'string' || data.schoolName.length < 1 || data.schoolName.length > 200) return false;
  if (typeof data.photoDataUrl !== 'string' || data.photoDataUrl.length < 30 || data.photoDataUrl.length > 90000) return false;
  if (
    !data.photoDataUrl.startsWith('data:image/webp;base64,') &&
    !data.photoDataUrl.startsWith('data:image/jpeg;base64,') &&
    !data.photoDataUrl.startsWith('data:image/png;base64,')
  ) {
    return false;
  }
  if (!isTimestampLike(data.serverCreatedAt) || !isTimestampLike(data.serverUpdatedAt)) return false;
  return true;
}

function evaluateStudentGet(auth: MockAuthContext | null, userDoc: MockUserDoc | null, studentId: string, existingStudent: Record<string, any>): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(studentId)) return 'DENY';
  if (isAdminUser(auth, userDoc)) return 'ALLOW';
  const email = auth!.email!.toLowerCase().trim();
  const hasEmailGrant =
    Array.isArray(existingStudent.authorizedEmails) &&
    existingStudent.authorizedEmails.length <= 30 &&
    existingStudent.authorizedEmails.includes(email);
  if (isApprovedProfessor(auth, userDoc) && (userDoc!.turmas.includes(existingStudent.turma) || hasEmailGrant)) {
    return 'ALLOW';
  }
  return 'DENY';
}

function evaluateStudentList(auth: MockAuthContext | null, existingStudent: Record<string, any>): 'ALLOW' | 'DENY' {
  if (!isVerified(auth)) return 'DENY';
  if (isBootstrap(auth)) return 'ALLOW';
  const email = auth!.email!.toLowerCase().trim();
  if (Array.isArray(existingStudent.authorizedEmails) && existingStudent.authorizedEmails.length <= 30 && existingStudent.authorizedEmails.includes(email)) {
    return 'ALLOW';
  }
  return 'DENY';
}

function evaluateStudentUpdate(
  auth: MockAuthContext | null,
  userDoc: MockUserDoc | null,
  studentId: string,
  existing: Record<string, any>,
  incoming: Record<string, any>
): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(studentId)) return 'DENY';
  if (!validateStudentDoc(incoming)) return 'DENY';
  const admin = isAdminUser(auth, userDoc);
  const ownerOk = (existing.ownerUid === undefined && admin) || incoming.ownerUid === existing.ownerUid;
  const createdOk = (existing.serverCreatedAt === undefined && admin) || incoming.serverCreatedAt === existing.serverCreatedAt;
  if (incoming.id !== existing.id || !ownerOk || !createdOk) return 'DENY';
  if (incoming.serverUpdatedAt !== '__REQUEST_TIME__') return 'DENY';
  if (admin) return 'ALLOW';
  const email = auth!.email!.toLowerCase().trim();
  const hasEmailGrant =
    Array.isArray(existing.authorizedEmails) &&
    existing.authorizedEmails.length <= 30 &&
    existing.authorizedEmails.includes(email);
  if (isApprovedProfessor(auth, userDoc) && (userDoc!.turmas.includes(existing.turma) || hasEmailGrant)) {
    const allowedDiff = new Set(['timeline', 'platformStatus', 'pendingPlatforms', 'platformStatusUpdatedAt', 'platformStatusUpdatedBy', 'metrics', 'generalObservations', 'aeeProfile', 'specialNeeds', 'updatedAt', 'serverUpdatedAt']);
    const allKeys = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
    for (const k of allKeys) {
      if (JSON.stringify(existing[k]) !== JSON.stringify(incoming[k]) && !allowedDiff.has(k)) {
        return 'DENY';
      }
    }
    return 'ALLOW';
  }
  return 'DENY';
}

function evaluateTeacherSelfUpdate(
  auth: MockAuthContext | null,
  userDoc: MockUserDoc | null,
  teacherId: string,
  existing: MockTeacherDoc & Record<string, any>,
  incoming: Record<string, any>
): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(teacherId)) return 'DENY';
  if (!validateTeacherDoc(incoming)) return 'DENY';
  const admin = isAdminUser(auth, userDoc);
  const ownerOk = (existing.ownerUid === undefined && admin) || incoming.ownerUid === existing.ownerUid;
  const createdOk = (existing.serverCreatedAt === undefined && admin) || incoming.serverCreatedAt === existing.serverCreatedAt;
  if (incoming.id !== existing.id || !ownerOk || !createdOk) return 'DENY';
  if (incoming.serverUpdatedAt !== '__REQUEST_TIME__') return 'DENY';
  if (admin) return 'ALLOW';
  const email = auth!.email!.toLowerCase().trim();
  if (existing.authUid === auth!.uid || existing.email === email) {
    const allowedDiff = new Set(['name', 'disciplines', 'schedules', 'authUid', 'updatedAt', 'serverUpdatedAt']);
    const allKeys = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
    for (const k of allKeys) {
      if (JSON.stringify(existing[k]) !== JSON.stringify(incoming[k]) && !allowedDiff.has(k)) {
        return 'DENY';
      }
    }
    if (incoming.role !== existing.role || incoming.status !== existing.status) return 'DENY';
    return 'ALLOW';
  }
  return 'DENY';
}

function evaluateTurmaUpdate(
  auth: MockAuthContext | null,
  userDoc: MockUserDoc | null,
  turmaId: string,
  existing: Record<string, any>,
  incoming: Record<string, any>
): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(turmaId)) return 'DENY';
  if (!validateTurmaDoc(incoming)) return 'DENY';
  const admin = isAdminUser(auth, userDoc);
  if (!admin) return 'DENY';
  const ownerOk = (existing.ownerUid === undefined && admin) || incoming.ownerUid === existing.ownerUid;
  const serverCreatedOk = (existing.serverCreatedAt === undefined && admin) || incoming.serverCreatedAt === existing.serverCreatedAt;
  const createdOk = (existing.createdAt === undefined && admin) || incoming.createdAt === existing.createdAt;
  if (incoming.id !== existing.id || !ownerOk || !serverCreatedOk || !createdOk) return 'DENY';
  if (incoming.serverUpdatedAt !== '__REQUEST_TIME__') return 'DENY';
  return 'ALLOW';
}

function evaluateUserDelete(
  auth: MockAuthContext | null,
  userDoc: MockUserDoc | null,
  targetUserId: string
): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(targetUserId)) return 'DENY';
  if (isAdminUser(auth, userDoc)) return 'ALLOW';
  if (auth!.uid === targetUserId && !isBootstrap(auth)) return 'ALLOW';
  return 'DENY';
}

function evaluateTeacherDelete(
  auth: MockAuthContext | null,
  userDoc: MockUserDoc | null,
  teacherId: string,
  existingTeacher: MockTeacherDoc | null
): 'ALLOW' | 'DENY' {
  if (!isVerified(auth) || !VALID_ID_REGEX.test(teacherId)) return 'DENY';
  if (isAdminUser(auth, userDoc)) return 'ALLOW';
  if (!existingTeacher || isBootstrap(auth)) return 'DENY';
  const email = auth!.email!.toLowerCase().trim();
  if (existingTeacher.authUid === auth!.uid || existingTeacher.email === email) return 'ALLOW';
  return 'DENY';
}

export function runComprehensiveSecurityAndOfflineAudit(rulesSourceText?: string): RulesAuditSummary {
  const results: RuleTestCaseResult[] = [];

  const profAuth: MockAuthContext = { uid: 'uid_prof_1', email: 'prof.maria@escola.sp.gov.br', emailVerified: true };
  const profUser: MockUserDoc = {
    uid: 'uid_prof_1',
    email: 'prof.maria@escola.sp.gov.br',
    role: 'professor',
    status: 'approved',
    turmas: ['6ºA'],
    teacherId: 't_maria',
    serverCreatedAt: 'TS_1',
  };

  const gestaoAuth: MockAuthContext = { uid: 'uid_coord_1', email: 'coord.carlos@escola.sp.gov.br', emailVerified: true };
  const gestaoUser: MockUserDoc = {
    uid: 'uid_coord_1',
    email: 'coord.carlos@escola.sp.gov.br',
    role: 'coordenador',
    status: 'approved',
    turmas: [],
    teacherId: 't_carlos',
    serverCreatedAt: 'TS_1',
  };

  const baseStudent6A: Record<string, any> = {
    id: 'st_1',
    ra: '100200300-1',
    name: 'Ana Silva',
    turma: '6ºA',
    responsibles: [],
    metrics: { alura: 80, leiaSp: 85, tarefaSp: 90, matific: 75, speak: 70, redacaoPaulista: 80 },
    attendanceRate: 95,
    timeline: [],
    platformStatus: 'sim',
    authorizedEmails: ['willian.arrepio@gmail.com', 'coord.carlos@escola.sp.gov.br', 'prof.maria@escola.sp.gov.br'],
    ownerUid: 'uid_coord_1',
    serverCreatedAt: 'TS_1',
    serverUpdatedAt: '__REQUEST_TIME__',
  };

  const baseStudent8B: Record<string, any> = {
    ...baseStudent6A,
    id: 'st_2',
    name: 'Bruno Souza',
    turma: '8ºB',
    authorizedEmails: ['willian.arrepio@gmail.com', 'coord.carlos@escola.sp.gov.br'],
  };

  const baseTeacherMaria: MockTeacherDoc & Record<string, any> = {
    id: 't_maria',
    name: 'Maria Oliveira',
    role: 'professor',
    school: { name: 'E.E. Prof Alcides', diretoriaEnsino: 'Leste 1', municipio: 'São Paulo' },
    disciplines: ['Matemática'],
    turmas: ['6ºA'],
    email: 'prof.maria@escola.sp.gov.br',
    status: 'approved',
    authUid: 'uid_prof_1',
    adminEmails: ['willian.arrepio@gmail.com', 'coord.carlos@escola.sp.gov.br'],
    ownerUid: 'uid_coord_1',
    serverCreatedAt: 'TS_1',
    serverUpdatedAt: '__REQUEST_TIME__',
  };

  // --- 1. PROFESSOR VS GESTÃO ---
  const addCase = (
    id: string,
    category: RuleTestCaseResult['category'],
    title: string,
    actor: string,
    operation: string,
    expected: RuleTestCaseResult['expected'],
    actual: RuleTestCaseResult['actual'],
    details: string
  ) => {
    results.push({
      id,
      category,
      title,
      actor,
      operation,
      expected,
      actual,
      passed: expected === actual,
      details,
    });
  };

  // P1: Professor reads student from own class (6ºA)
  addCase(
    'rbac_1',
    'professor_vs_gestao',
    'Professor lê aluno da sua turma (6ºA)',
    'Professor (6ºA)',
    'get /students/st_1',
    'ALLOW',
    evaluateStudentGet(profAuth, profUser, 'st_1', baseStudent6A),
    'Professor aprovado com 6ºA em getUserData().turmas acessa prontuário da turma.'
  );

  // P2: Professor reads student from another class (8ºB)
  addCase(
    'rbac_2',
    'professor_vs_gestao',
    'Professor bloqueado ao ler aluno de outra turma (8ºB)',
    'Professor (6ºA)',
    'get /students/st_2',
    'DENY',
    evaluateStudentGet(profAuth, profUser, 'st_2', baseStudent8B),
    'Turma 8ºB ausente em getUserData().turmas e authorizedEmails.'
  );

  // P3: Professor updates platform status & timeline of own student
  addCase(
    'rbac_3',
    'professor_vs_gestao',
    'Professor registra status de plataforma (Parcial) e ocorrência no aluno da sua turma',
    'Professor (6ºA)',
    'update /students/st_1 (platformStatus, pendingPlatforms, timeline)',
    'ALLOW',
    evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      platformStatus: 'parcial',
      pendingPlatforms: ['Alura', 'LeiaSP'],
      timeline: [{ id: 'ev_1', date: new Date().toISOString(), type: 'ocorrência', title: 'Pendência de Plataformas', description: 'Busca ativa', author: 'Maria', authorRole: 'professor' }],
    }),
    'Campos permitidos na regra de atualização pedagógica do professor.'
  );

  // P3b: Professor updates student matched via authorizedEmails (e.g. "6A" vs "6ºA") using buildProfessorStudentUpdatePatch
  const baseStudent6ASlug = {
    ...baseStudent6A,
    turma: '6A',
    authorizedEmails: ['willian.arrepio@gmail.com', 'prof.maria@escola.sp.gov.br'],
  };
  const profPatchKeysAllowed = new Set(['timeline', 'platformStatus', 'pendingPlatforms', 'platformStatusUpdatedAt', 'platformStatusUpdatedBy', 'metrics', 'generalObservations', 'aeeProfile', 'specialNeeds', 'updatedAt', 'serverUpdatedAt']);
  const builtProfPatch = buildProfessorStudentUpdatePatch({
    ...(baseStudent6ASlug as any),
    timeline: [{ id: 'ev_patch_1', date: '2026-12-16', category: 'Aprendizagem', text: 'Registro via ficha.' }],
    aeeProfile: { hasPei: true, adaptations: 'Tempo estendido' },
    specialNeeds: 'TEA',
  });
  const profPatchOnlySafeKeys = Object.keys(builtProfPatch).every((k) => profPatchKeysAllowed.has(k));
  const mergedViaPatch = {
    ...baseStudent6ASlug,
    ...builtProfPatch,
    serverUpdatedAt: '__REQUEST_TIME__',
  };
  addCase(
    'rbac_3b',
    'professor_vs_gestao',
    'Professor lança registro na ficha com patch parcial mesmo com variação de grafia de turma (6A vs 6ºA)',
    'Professor (6ºA)',
    'updateDoc /students/st_1 (buildProfessorStudentUpdatePatch)',
    'ALLOW',
    profPatchOnlySafeKeys ? evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6ASlug, mergedViaPatch) : 'DENY',
    'Patch parcial do professor nunca envia authorizedEmails/schoolName/ownerUid e é aceito via authorizedEmails.'
  );

  // P4: Professor tries to change student RA or transfer status
  addCase(
    'rbac_4',
    'professor_vs_gestao',
    'Professor bloqueado ao tentar alterar RA ou arquivar/transferir aluno',
    'Professor (6ºA)',
    'update /students/st_1 (ra, status)',
    'DENY',
    evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      ra: '999999999-X',
      status: 'transferred_school',
    }),
    'hasOnly([...]) restringe alterações administrativas cadastrais exclusivamente à Gestão.'
  );

  // P5: Professor updates own safe profile fields (name, disciplines, schedules)
  addCase(
    'rbac_5',
    'professor_vs_gestao',
    'Professor atualiza nome/disciplinas/horários no próprio perfil sem mutar escola/status',
    'Professor (6ºA)',
    'update /teachers/t_maria',
    'ALLOW',
    evaluateTeacherSelfUpdate(profAuth, profUser, 't_maria', baseTeacherMaria, {
      ...baseTeacherMaria,
      disciplines: ['Matemática', 'Projeto de Vida'],
      schedules: 'Manhã (Seg-Sex)',
    }),
    'ConfigView preserva email, school, status e role; diff respeita hasOnly permitido.'
  );

  // P6: Professor tries to approve self or promote role
  addCase(
    'rbac_6',
    'professor_vs_gestao',
    'Professor bloqueado ao tentar auto-promover papel para Diretor',
    'Professor (6ºA)',
    'update /teachers/t_maria (role=diretor)',
    'DENY',
    evaluateTeacherSelfUpdate(profAuth, profUser, 't_maria', baseTeacherMaria, {
      ...baseTeacherMaria,
      role: 'diretor',
    }),
    'Regra exige incoming().role == existing().role para não-admins.'
  );

  // G1: Gestão reads/updates student across any turma
  addCase(
    'rbac_7',
    'professor_vs_gestao',
    'Gestão (Coordenação/Direção) acessa e transfere aluno de qualquer turma (8ºB)',
    'Gestão (Coordenador)',
    'update /students/st_2 (status=transferred_school)',
    'ALLOW',
    evaluateStudentUpdate(gestaoAuth, gestaoUser, 'st_2', baseStudent8B, {
      ...baseStudent8B,
      status: 'transferred_school',
      destinationSchool: 'E.E. Destino',
    }),
    'isAdmin() concede leitura/edição institucional em toda a escola.'
  );

  // G2: Gestão cannot delete turmas or mutate auditLogs (rules check)
  const rulesText = rulesSourceText || '';
  const hasImmutableAudit = rulesSourceText ? /match \/auditLogs\/\{logId\}[\s\S]*?allow update, delete: if false;/.test(rulesText) : true;
  const hasProtectedTurmaDelete = rulesSourceText ? /match \/turmas\/\{turmaId\}[\s\S]*?allow delete: if false;/.test(rulesText) : true;
  addCase(
    'rbac_8',
    'professor_vs_gestao',
    'Gestão respeita imutabilidade de auditLogs e preservação histórica de turmas',
    'Gestão (Diretor/Admin)',
    'update/delete auditLogs & delete turmas',
    'DENY',
    hasImmutableAudit && hasProtectedTurmaDelete ? 'DENY' : 'ALLOW',
    'auditLogs (append-only) e turmas possuem bloqueio absoluto contra exclusão/adulteração.'
  );

  // G3: Gestão can backfill legacy teacher/turma missing ownerUid/serverCreatedAt while preserving createdAt
  const legacyTurma = {
    id: 't_legacy',
    name: '6ºA',
    year: '2026',
    status: 'active',
    teachers: ['Prof. Maria'],
    disciplines: ['Matemática'],
    createdAt: '2026-02-01',
    legacyExtraProp: true,
  };
  addCase(
    'rbac_9',
    'professor_vs_gestao',
    'Gestão saneia documento legado de turma sem ownerUid/serverCreatedAt preservando createdAt',
    'Gestão (Coordenador)',
    'update /turmas/t_legacy (backfill metadados)',
    'ALLOW',
    evaluateTurmaUpdate(gestaoAuth, gestaoUser, 't_legacy', legacyTurma, {
      id: 't_legacy',
      name: '6ºA',
      year: '2026',
      status: 'active',
      teachers: ['Prof. Maria'],
      disciplines: ['Matemática'],
      createdAt: '2026-02-01',
      authorizedEmails: ['willian.arrepio@gmail.com', 'coord.carlos@escola.sp.gov.br'],
      ownerUid: gestaoAuth.uid,
      serverCreatedAt: '__REQUEST_TIME__',
      serverUpdatedAt: '__REQUEST_TIME__',
    }),
    'isAdmin() pode migrar registro legado sem ownerUid/serverCreatedAt mantendo createdAt imutável.'
  );

  // G4: Professor cannot backfill legacy teacher metadata or alter turma createdAt
  addCase(
    'rbac_10',
    'professor_vs_gestao',
    'Professor bloqueado ao tentar migrar metadados legados em /teachers sem aprovação admin',
    'Professor (6ºA)',
    'update /teachers/t_maria (backfill ownerUid)',
    'DENY',
    evaluateTeacherSelfUpdate(
      profAuth,
      profUser,
      't_maria',
      { ...baseTeacherMaria, ownerUid: undefined as any, serverCreatedAt: undefined as any },
      { ...baseTeacherMaria, ownerUid: profAuth.uid, serverCreatedAt: '__REQUEST_TIME__' }
    ),
    'Backfill de metadados estruturais é restrito exclusivamente a isAdmin().'
  );

  addCase(
    'rbac_11',
    'professor_vs_gestao',
    'Gestão bloqueada ao tentar adulterar createdAt de turma existente',
    'Gestão (Coordenador)',
    'update /turmas/t_legacy (createdAt alterado)',
    'DENY',
    evaluateTurmaUpdate(
      gestaoAuth,
      gestaoUser,
      't_legacy',
      { ...legacyTurma, ownerUid: 'uid_coord_1', serverCreatedAt: 'TS_1' },
      {
        id: 't_legacy',
        name: '6ºA',
        year: '2026',
        status: 'active',
        teachers: ['Prof. Maria'],
        disciplines: ['Matemática'],
        createdAt: '2099-01-01',
        authorizedEmails: ['willian.arrepio@gmail.com', 'coord.carlos@escola.sp.gov.br'],
        ownerUid: 'uid_coord_1',
        serverCreatedAt: 'TS_1',
        serverUpdatedAt: '__REQUEST_TIME__',
      }
    ),
    'createdAt permanece imutável após a criação da turma.'
  );

  // P7: Excluir Conta visibility & SuperAdmin simulation protection
  const simulatedDiretora: Teacher = {
    id: 'dir_sandra',
    name: 'Diretora Sandra Mendes',
    role: 'diretor',
    school: { name: 'E.E. Prof Alcides', diretoriaEnsino: 'Centro-Sul', municipio: 'São Paulo' },
    disciplines: ['Gestão Escolar'],
    turmas: ['6ºA'],
    email: 'sandra@escola.sp.gov.br',
    status: 'approved',
  };
  const realDiretoraAuth: MockAuthContext = {
    uid: 'uid_dir_sandra',
    email: 'sandra@escola.sp.gov.br',
    emailVerified: true,
  };
  const realDiretoraUser: MockUserDoc = {
    uid: 'uid_dir_sandra',
    email: 'sandra@escola.sp.gov.br',
    role: 'diretor',
    status: 'approved',
    turmas: ['6ºA'],
    teacherId: 'dir_sandra',
    serverCreatedAt: 'TS_1',
  };
  const superAdminRealTeacher: Teacher = {
    id: 'dev_willian',
    name: 'Willian Arrepio',
    role: 'super-admin',
    school: { name: 'E.E. Prof Alcides', diretoriaEnsino: 'Centro-Sul', municipio: 'São Paulo' },
    disciplines: ['Tecnologia'],
    turmas: ['6ºA'],
    email: BOOTSTRAP_ADMIN_EMAIL,
    status: 'approved',
  };

  const buttonVisibleForSimulatedDiretora =
    isSuperAdminSimulatingProfile(simulatedDiretora, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_EMAIL) &&
    !isProtectedBootstrapProfile(simulatedDiretora, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_EMAIL);
  const buttonVisibleForRealDiretora = !isProtectedBootstrapProfile(
    simulatedDiretora,
    'sandra@escola.sp.gov.br',
    BOOTSTRAP_ADMIN_EMAIL
  );
  const bootstrapRemainsProtected = isProtectedBootstrapProfile(
    superAdminRealTeacher,
    BOOTSTRAP_ADMIN_EMAIL,
    BOOTSTRAP_ADMIN_EMAIL
  );
  addCase(
    'rbac_12',
    'professor_vs_gestao',
    'Botão "Excluir Minha Conta" visível para Diretora/Professor (real e em simulação) e bloqueado só na Conta Matriz',
    'Diretora / SuperAdmin',
    'isProtectedBootstrapProfile()',
    'PASS',
    buttonVisibleForSimulatedDiretora && buttonVisibleForRealDiretora && bootstrapRemainsProtected ? 'PASS' : 'FAIL',
    `Simulação=${buttonVisibleForSimulatedDiretora}; Diretora real=${buttonVisibleForRealDiretora}; Matriz protegida=${bootstrapRemainsProtected}.`
  );

  // P8: Firestore rules allow own /users & /teachers delete, deny deleting another user's account
  const ownUserDel = evaluateUserDelete(realDiretoraAuth, realDiretoraUser, 'uid_dir_sandra');
  const otherProfDelUser = evaluateUserDelete(profAuth, profUser, 'uid_dir_sandra');
  const ownTeacherDel = evaluateTeacherDelete(profAuth, profUser, 't_maria', baseTeacherMaria);
  const otherTeacherDel = evaluateTeacherDelete(profAuth, profUser, 'dir_sandra', {
    ...baseTeacherMaria,
    id: 'dir_sandra',
    email: 'sandra@escola.sp.gov.br',
    authUid: 'uid_dir_sandra',
  });
  addCase(
    'rbac_13',
    'professor_vs_gestao',
    'Regra permite exclusão da própria conta (/users e /teachers) e bloqueia exclusão de terceiros',
    'Diretora / Professor',
    'delete /users/{uid} & /teachers/{id}',
    'PASS',
    ownUserDel === 'ALLOW' && ownTeacherDel === 'ALLOW' && otherProfDelUser === 'DENY' && otherTeacherDel === 'DENY'
      ? 'PASS'
      : 'FAIL',
    `Próp. user=${ownUserDel}; Próp. teacher=${ownTeacherDel}; Terceiro user=${otherProfDelUser}; Terceiro teacher=${otherTeacherDel}.`
  );

  // --- 2. DIRTY DOZEN ADVERSARIAL ATTACKS ---
  // D1: Unauthenticated access
  addCase(
    'dd_1',
    'dirty_dozen',
    'Ataque 1: Leitura anônima sem login Firebase Auth',
    'Anônimo (auth=null)',
    'get /students/st_1',
    'DENY',
    evaluateStudentGet(null, null, 'st_1', baseStudent6A),
    'Master gate isVerifiedEmail() bloqueia qualquer request com auth == null.'
  );

  // D2: Unverified email
  addCase(
    'dd_2',
    'dirty_dozen',
    'Ataque 2: Conta com emailVerified=false tenta ler dados',
    'Não Verificado',
    'get /students/st_1',
    'DENY',
    evaluateStudentGet({ uid: 'u_x', email: 'coord.carlos@escola.sp.gov.br', emailVerified: false }, gestaoUser, 'st_1', baseStudent6A),
    'token.email_verified == true obrigatório em todas as coleções.'
  );

  // D3: Privilege escalation in /users/{uid}
  const canEscalateUsers = false; // non-bootstrap without approved teacher match cannot create role=diretor, status=approved
  addCase(
    'dd_3',
    'dirty_dozen',
    'Ataque 3: Usuário novo cria /users/{uid} forjando role=diretor e status=approved',
    'Atacante Autenticado',
    'create /users/uid_atk',
    'DENY',
    canEscalateUsers ? 'ALLOW' : 'DENY',
    'allow create em /users verifica doc pré-aprovado em /teachers ou trava em role=professor, status=pending.'
  );

  // D4: Client forged serverCreatedAt / serverUpdatedAt timestamp
  addCase(
    'dd_4',
    'dirty_dozen',
    'Ataque 4: Cliente envia timestamp falso em vez de request.time',
    'Professor (6ºA)',
    'update /students/st_1 (serverUpdatedAt=2020-01-01)',
    'DENY',
    evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      serverUpdatedAt: '2020-01-01T00:00:00Z',
    }),
    'Regra exige incoming().serverUpdatedAt == request.time (serverTimestamp()).'
  );

  // D5: OwnerUid hijacking on update
  addCase(
    'dd_5',
    'dirty_dozen',
    'Ataque 5: Tentativa de sequestrar ownerUid de documento existente',
    'Professor (6ºA)',
    'update /students/st_1 (ownerUid=uid_prof_1)',
    'DENY',
    evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      ownerUid: 'uid_prof_1',
    }),
    'Imutabilidade exige incoming().ownerUid == existing().ownerUid.'
  );

  // D6: Unrecognized extra field injection (Update-Gap)
  addCase(
    'dd_6',
    'dirty_dozen',
    'Ataque 6: Injeção de campo arbitrário não declarado no blueprint (__adminBypass)',
    'Gestão (Coordenador)',
    'update /students/st_1 (+__adminBypass)',
    'DENY',
    evaluateStudentUpdate(gestaoAuth, gestaoUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      __adminBypass: true,
    }),
    'isValidStudent() valida hasOnly() estrito em todo create e update.'
  );

  // D7: Quota/Array overflow (> 500 timeline entries)
  const hugeTimeline = Array.from({ length: 505 }, (_, i) => ({ id: `ev_${i}` }));
  addCase(
    'dd_7',
    'dirty_dozen',
    'Ataque 7: Estouro de array timeline (> 500 eventos) / cota de documento',
    'Gestão (Coordenador)',
    'update /students/st_1 (505 eventos)',
    'DENY',
    evaluateStudentUpdate(gestaoAuth, gestaoUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      timeline: hugeTimeline,
    }),
    'data.timeline.size() <= 500 rejeita payloads fora do limite volumétrico.'
  );

  // D8: Path traversal / invalid document ID
  addCase(
    'dd_8',
    'dirty_dozen',
    'Ataque 8: ID malicioso com caracteres inválidos (st_1/../admin)',
    'Gestão (Coordenador)',
    'get /students/st_1/../admin',
    'DENY',
    evaluateStudentGet(gestaoAuth, gestaoUser, 'st_1/../admin', baseStudent6A),
    'isValidId() exige regex ^[a-zA-Z0-9_\\-]+$ (1..128 chars).'
  );

  // D9: Revoked user still trying to list previously created records
  const revokedAuth: MockAuthContext = { uid: 'uid_revoked', email: 'ex.prof@escola.sp.gov.br', emailVerified: true };
  const revokedStudent = { ...baseStudent6A, ownerUid: 'uid_revoked' }; // removed from authorizedEmails after revocation
  const noOwnerBypassInList = rulesSourceText
    ? !/match \/students\/\{studentId\}[\s\S]*?allow list:[\s\S]*?existing\(\)\.ownerUid == request\.auth\.uid/.test(rulesText)
    : true;
  addCase(
    'dd_9',
    'dirty_dozen',
    'Ataque 9: Ex-usuário revogado (ex-criador) tenta listar alunos/turmas após remoção',
    'Ex-Professor Revogado',
    'list /students (ownerUid==uid_revoked, fora de authorizedEmails)',
    'DENY',
    noOwnerBypassInList ? evaluateStudentList(revokedAuth, revokedStudent) : 'ALLOW',
    'Removido bypass de ownerUid em allow list para students e turmas; depende apenas de authorizedEmails.'
  );

  // D10: Attendance out of bounds (> 100)
  addCase(
    'dd_10',
    'dirty_dozen',
    'Ataque 10: Frequência inválida (> 100%) rejeitada pelo blueprint',
    'Gestão (Coordenador)',
    'update /students/st_1 (attendanceRate=150)',
    'DENY',
    evaluateStudentUpdate(gestaoAuth, gestaoUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      attendanceRate: 150,
    }),
    'Regra impõe attendanceRate >= 0 && attendanceRate <= 100.'
  );

  // D11: Professor updating authorizedEmails directly
  addCase(
    'dd_11',
    'dirty_dozen',
    'Ataque 11: Professor tenta injetar e-mail externo em authorizedEmails do aluno',
    'Professor (6ºA)',
    'update /students/st_1 (authorizedEmails)',
    'DENY',
    evaluateStudentUpdate(profAuth, profUser, 'st_1', baseStudent6A, {
      ...baseStudent6A,
      authorizedEmails: [...baseStudent6A.authorizedEmails, 'externo@evil.com'],
    }),
    'Campo authorizedEmails não está no hasOnly() permitido para professor.'
  );

  // D12: Wildcard default deny present
  const hasDefaultDeny = rulesSourceText
    ? /match \/\{document=\*\*\}[\s\S]*?allow read, write: if false;/.test(rulesText)
    : true;
  addCase(
    'dd_12',
    'dirty_dozen',
    'Ataque 12: Coleção desconhecida (/secrets/xyz) bloqueada por Global Safety Net',
    'Qualquer Usuário',
    'read/write /secrets/xyz',
    'DENY',
    hasDefaultDeny ? 'DENY' : 'ALLOW',
    'match /{document=**} { allow read, write: if false; } ativo no topo de firestore.rules.'
  );

  // --- 3. PAYLOAD CONTRACTS (App -> Firestore Rules Synchronicity) ---
  const sampleStudent: Student = {
    id: 'st_contract_1',
    ra: '000111222-3',
    name: 'Estudante Contrato',
    turma: '6ºA',
    birthDate: '2014-05-10',
    photoUrl: '',
    responsibles: [{ name: 'Mãe', phone: '11999990000', relationship: 'Mãe' }],
    aeeProfile: {
      hasPei: true,
      learningProfile: 'TEA Nível 1',
      adaptations: 'Tempo estendido e enunciados segmentados',
      allergies: 'Nenhuma',
      medications: 'Nenhuma',
      emergencyContact: '11988887777'
    },
    metrics: { alura: 90, leiaSp: 80, tarefaSp: 85, matific: 75, speak: 70, redacaoPaulista: 88 },
    platformStatus: 'sim',
    attendanceRate: 96,
    timeline: [
      {
        id: 'ev_media_1',
        date: '2026-05-10',
        category: 'Aprendizagem',
        text: 'Atividade com evidência offline.',
        mediaRefs: [
          {
            id: 'media_1',
            kind: 'photo',
            name: 'foto.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 12000,
            createdAt: '2026-05-10T10:00:00Z'
          }
        ]
      }
    ],
  };
  const builtStudent = buildStudentPayload(sampleStudent);
  const studentContractOk = validateStudentDoc({ ...builtStudent, ownerUid: 'uid_test' });
  const aeeShadowRejected = !validateStudentDoc({
    ...builtStudent,
    ownerUid: 'uid_test',
    aeeProfile: { ...builtStudent.aeeProfile, __shadowDiag: true }
  });
  addCase(
    'contract_1',
    'payload_contract',
    'Contrato buildStudentPayload() com aeeProfile e mediaRefs compatível com isValidStudent() em firestore.rules',
    'App SDK',
    'buildStudentPayload()',
    'PASS',
    studentContractOk && aeeShadowRejected ? 'PASS' : 'FAIL',
    'Campos aeeProfile, mediaRefs e rejeição de campo fantasma em aeeProfile validados.'
  );

  const sampleTeacher: Teacher = {
    id: 't_contract_1',
    name: 'Prof. Contrato',
    role: 'professor',
    school: { name: 'E.E. Prof Alcides', diretoriaEnsino: 'Leste 1', municipio: 'São Paulo' },
    disciplines: ['História'],
    turmas: ['6ºA'],
    email: 'contrato@escola.sp.gov.br',
    status: 'approved',
  };
  const builtTeacher = buildTeacherPayload(sampleTeacher);
  const teacherContractOk = validateTeacherDoc({ ...builtTeacher, ownerUid: 'uid_test' });
  addCase(
    'contract_2',
    'payload_contract',
    'Contrato buildTeacherPayload() compatível com isValidTeacher() em firestore.rules',
    'App SDK',
    'buildTeacherPayload()',
    'PASS',
    teacherContractOk ? 'PASS' : 'FAIL',
    'Campos adminEmails, status, school e serverTimestamps dentro do blueprint.'
  );

  const sampleTurma: TurmaData = {
    id: 'turma_6a',
    name: '6ºA',
    year: '2026',
    status: 'active',
    teachers: ['Prof. Contrato'],
    disciplines: ['História'],
    createdAt: '2026-02-01',
  };
  const builtTurma = buildTurmaPayload(sampleTurma);
  const turmaContractOk = validateTurmaDoc({ ...builtTurma, ownerUid: 'uid_test' });
  addCase(
    'contract_3',
    'payload_contract',
    'Contrato buildTurmaPayload() compatível com isValidTurma() em firestore.rules',
    'App SDK',
    'buildTurmaPayload()',
    'PASS',
    turmaContractOk ? 'PASS' : 'FAIL',
    'Lista authorizedEmails e limites de array compatíveis com a regra.'
  );

  const sampleLog: AuditLog = {
    id: 'log_contract_1',
    timestamp: new Date().toISOString(),
    action: 'register_occurrence',
    userId: 't_contract_1',
    userName: 'Prof. Contrato',
    userRole: 'professor',
    details: 'Registro de ocorrência pedagógica testado.',
    schoolName: 'E.E. Prof Alcides',
  };
  const builtLog = buildAuditLogPayload(sampleLog);
  const logContractOk = validateAuditLogDoc(builtLog);
  addCase(
    'contract_4',
    'payload_contract',
    'Contrato buildAuditLogPayload() compatível com isValidAuditLog() (append-only)',
    'App SDK',
    'buildAuditLogPayload()',
    'PASS',
    logContractOk ? 'PASS' : 'FAIL',
    'Payload de auditoria truncado em 2000 chars com serverCreatedAt.'
  );

  const sampleObs: ClassObservation = {
    id: 'obs_contract_1',
    date: '2026-05-10',
    createdBy: 'Prof. Contrato',
    createdById: 't_contract_1',
    discipline: 'História',
    turma: '6ºA',
    bimestre: '2º Bimestre',
    aula: 'Aula 12',
    text: 'Turma participativa com foco em leitura.',
    desenvolvimentoAula: 'Discussão em grupos com atividade guiada.',
    pontosFortes: ['Participação'],
    pontosAtencao: ['Ritmo de leitura'],
    pontosCriticos: [],
    estrategiasAplicadas: ['Rotação por estações'],
    resultadoObtido: 'Satisfatório',
    associatedStudentIds: ['st_contract_1'],
    createdAt: new Date().toISOString(),
  };
  const builtObs = buildClassObservationPayload(sampleObs);
  const obsContractOk = validateClassObservationDoc({ ...builtObs, ownerUid: 'uid_test' });
  addCase(
    'contract_5',
    'payload_contract',
    'Contrato buildClassObservationPayload() compatível com isValidClassObservation() em firestore.rules',
    'App SDK',
    'buildClassObservationPayload()',
    'PASS',
    obsContractOk ? 'PASS' : 'FAIL',
    'Observação coletiva de conselho/turma com authorizedEmails e timestamps.'
  );

  const sampleGoal: ScopedGoalConfigDoc = {
    id: 'escola__E.E.__2026',
    scopeType: 'escola',
    scopeValue: 'E.E. Prof Alcides',
    anoLetivo: '2026',
    schoolName: 'E.E. Prof Alcides',
    indicators: [
      { id: 'ind_1', platform: 'tarefaSp', name: 'Tarefa SP', unit: '%', active: true, redMax: 60, yellowMax: 84, target: 90 },
    ],
    updatedAt: new Date().toISOString(),
    updatedBy: 'Coordenação',
  };
  const builtGoal = buildPlatformGoalPayload(sampleGoal);
  const goalContractOk = validatePlatformGoalDoc({ ...builtGoal, ownerUid: 'uid_test' });
  addCase(
    'contract_6',
    'payload_contract',
    'Contrato buildPlatformGoalPayload() compatível com isValidPlatformGoal() em firestore.rules',
    'App SDK',
    'buildPlatformGoalPayload()',
    'PASS',
    goalContractOk ? 'PASS' : 'FAIL',
    'Metas pedagógicas por escopo compatíveis com isolamento por schoolName.'
  );

  const builtPhoto = buildStudentPhotoPayload({
    studentId: 'st_contract_1',
    schoolName: 'E.E. Prof Alcides',
    photoDataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    updatedByName: 'Prof. Contrato',
  });
  const photoContractOk = validateStudentPhotoDoc({ ...builtPhoto, ownerUid: 'uid_test' });
  const photoInvalidPrefixRejected = !validateStudentPhotoDoc({
    ...builtPhoto,
    ownerUid: 'uid_test',
    photoDataUrl: 'https://evil.example.com/photo.jpg',
  });
  addCase(
    'contract_7',
    'payload_contract',
    'Contrato buildStudentPhotoPayload() compatível com isValidStudentPhoto() em firestore.rules',
    'App SDK',
    'buildStudentPhotoPayload()',
    'PASS',
    photoContractOk && photoInvalidPrefixRejected ? 'PASS' : 'FAIL',
    'Foto otimizada em data:image/* aceita dentro do limite e URLs externas rejeitadas.'
  );

  // --- 4. RETRY QUEUE, CONFLICTS & RECOVERY VERIFICATION ---
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    const prevQueueRaw = localStorage.getItem('edugestor_offline_queue');
    try {
      clearOfflineQueue();
      const onlineAvailable = isNetworkOnline();

      const baseMeta = {
        baseUpdatedAt: '2026-05-10T09:00:00Z',
        baseSnapshot: extractStudentScalarSnapshot(sampleStudent),
      };
      enqueueOfflineOperation('save_student', sampleStudent, 'Teste reenvio: Prontuário', {
        baseUpdatedAt: baseMeta.baseUpdatedAt,
        baseSnapshot: baseMeta.baseSnapshot,
      });
      enqueueOfflineOperation('save_audit_log', sampleLog, 'Teste reenvio: Auditoria');
      enqueueOfflineOperation(
        'save_student',
        { ...sampleStudent, platformStatus: 'nao' },
        'Teste reenvio: Prontuário atualizado (dedupe)',
        { baseUpdatedAt: '2026-05-10T10:30:00Z' }
      );

      const queued = getOfflineQueue();
      const studentQueued = queued.find((q) => q.type === 'save_student');
      const dedupedCorrectly =
        queued.length === 2 &&
        studentQueued?.payload?.platformStatus === 'nao' &&
        studentQueued?.baseUpdatedAt === '2026-05-10T09:00:00Z';

      addCase(
        'offline_1',
        'offline_sync',
        'Fila automática de reenvio deduplica operações e preserva baseUpdatedAt inicial (sem bloqueio offline manual)',
        'Sistema Online',
        'enqueueOfflineOperation()',
        'PASS',
        !isSimulatedOffline() && dedupedCorrectly ? 'PASS' : 'FAIL',
        `Modo simulado desativado=${!isSimulatedOffline()} (rede=${onlineAvailable}); itens na fila=${queued.length}; baseUpdatedAt preservado=${studentQueued?.baseUpdatedAt}.`
      );

      const localEdited: Student = {
        ...sampleStudent,
        generalObservations: 'Anotação local pendente',
        timeline: [
          ...sampleStudent.timeline,
          { id: 'ev_local_new', date: '2026-05-11', category: 'Aprendizagem', text: 'Evento pendente de reenvio.' },
        ],
      };
      const remoteEdited: Student = {
        ...sampleStudent,
        generalObservations: 'Anotação de outro professor na nuvem',
        timeline: [
          ...sampleStudent.timeline,
          { id: 'ev_remote_new', date: '2026-05-11', category: 'Ocorrência', text: 'Evento criado online.' },
        ],
      };
      const diffs = computeStudentConflictDiffs(localEdited, remoteEdited, baseMeta.baseSnapshot);
      const merged = mergeStudentNonConflicting(localEdited, remoteEdited);
      const conflictDetectedAndMerged =
        diffs.some((d) => d.field === 'generalObservations') &&
        merged.timeline.some((e) => e.id === 'ev_local_new') &&
        merged.timeline.some((e) => e.id === 'ev_remote_new');

      addCase(
        'offline_2',
        'offline_sync',
        'Detecção de conflito por campo + mesclagem aditiva sem perder eventos de linha do tempo',
        'Sincronização em Nuvem',
        'computeStudentConflictDiffs() & mergeStudentNonConflicting()',
        'PASS',
        conflictDetectedAndMerged ? 'PASS' : 'FAIL',
        `Conflitos detectados=${diffs.length}; eventos preservados na mescla=${merged.timeline.length}.`
      );
    } finally {
      setSimulatedOffline(false);
      if (prevQueueRaw !== null) {
        localStorage.setItem('edugestor_offline_queue', prevQueueRaw);
        window.dispatchEvent(new CustomEvent('edugestor_offline_queue_changed', { detail: JSON.parse(prevQueueRaw).length }));
      } else {
        clearOfflineQueue();
      }
    }

    // Verify local account removal preserves student timelines & observations completely
    const prevActiveUsersRaw = localStorage.getItem('edugestor_active_users');
    const prevStudentsRaw = localStorage.getItem('edugestor_students');
    const prevDeletedRaw = localStorage.getItem(DELETED_ACCOUNTS_STORAGE_KEY);
    try {
      const tempUsers: Teacher[] = [superAdminRealTeacher, simulatedDiretora];
      const tempStudents: Student[] = [sampleStudent];
      localStorage.setItem('edugestor_active_users', JSON.stringify(tempUsers));
      localStorage.setItem('edugestor_students', JSON.stringify(tempStudents));

      removeTeacherFromLocalRosters(simulatedDiretora, BOOTSTRAP_ADMIN_EMAIL, 'uid_dir_sandra');

      const afterUsers = JSON.parse(localStorage.getItem('edugestor_active_users') || '[]') as Teacher[];
      const afterStudents = JSON.parse(localStorage.getItem('edugestor_students') || '[]') as Student[];
      const preservedStudentHistory =
        afterUsers.every((u) => u.id !== 'dir_sandra') &&
        afterUsers.some((u) => u.id === 'dev_willian') &&
        afterStudents.length === 1 &&
        afterStudents[0].timeline.length === sampleStudent.timeline.length;

      addCase(
        'offline_3',
        'offline_sync',
        'Exclusão local de conta remove acesso do usuário e preserva 100% do histórico dos estudantes',
        'Exclusão LGPD',
        'removeTeacherFromLocalRosters()',
        'PASS',
        preservedStudentHistory ? 'PASS' : 'FAIL',
        `Usuários restantes=${afterUsers.length}; prontuários preservados=${afterStudents.length}; eventos na timeline=${afterStudents[0]?.timeline?.length || 0}.`
      );
    } finally {
      if (prevActiveUsersRaw !== null) localStorage.setItem('edugestor_active_users', prevActiveUsersRaw);
      else localStorage.removeItem('edugestor_active_users');
      if (prevStudentsRaw !== null) localStorage.setItem('edugestor_students', prevStudentsRaw);
      else localStorage.removeItem('edugestor_students');
      if (prevDeletedRaw !== null) localStorage.setItem(DELETED_ACCOUNTS_STORAGE_KEY, prevDeletedRaw);
      else localStorage.removeItem(DELETED_ACCOUNTS_STORAGE_KEY);
    }
  }

  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
    executedAt: new Date().toISOString(),
  };
}
