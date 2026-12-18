export type EventCategory = 
  | 'Comportamento' 
  | 'Aprendizagem' 
  | 'Ocorrência' 
  | 'Intervenção' 
  | 'Contato Família' 
  | 'Reunião' 
  | 'Conselho de Classe'
  | 'Tutoria'
  | 'Projeto de Vida'
  | 'Tecnologia'
  | 'Outro';

export interface EventVersion {
  version: number;
  updatedAt: string;
  updatedBy: string;
  text: string;
  category: EventCategory;
  discipline?: string;
}

export interface MediaAttachmentRef {
  id: string;
  kind: 'photo' | 'audio';
  name: string;
  mimeType: string;
  durationSec?: number;
  sizeBytes?: number;
  createdAt: string;
}

export interface StudentAeeProfile {
  hasPei?: boolean;
  learningProfile?: string;
  adaptations?: string;
  allergies?: string;
  medications?: string;
  emergencyContact?: string;
}

export interface TimelineEvent {
  id: string;
  date: string;
  time?: string; // HH:MM
  category: EventCategory;
  text: string;
  originalText?: string;
  pedagogicalJustification?: string;
  legislations?: string[];
  suggestedInterventions?: string[];
  createdBy?: string; // Teacher/Coordenador name
  createdById?: string; // ID of the teacher/user
  teacher?: string;
  teacherId?: string;
  discipline?: string; // e.g. "Matemática", "Língua Portuguesa"
  attachments?: string[]; // list of attachment filenames
  mediaRefs?: MediaAttachmentRef[]; // offline IndexedDB media references (photos & audio)
  createdAt?: string; // ISO string
  updatedAt?: string; // ISO string
  updatedBy?: string; // Name of user who updated
  versionHistory?: EventVersion[];
  versionNumber?: number;
  version?: number;
  schoolYear?: string;
  bimester?: string;
  tags?: string[];
  platformEngagement?: PlatformEngagementRecord[];
  deleted?: boolean;
  deletedBy?: string;
  deletedAt?: string;
  deletedReason?: string;
  eventType?: 'registro_diario' | 'ocorrencia';
  type?: 'registro_diario' | 'ocorrencia';
  platformStatus?: 'sim' | 'nao' | 'parcial';
  deliveryStatus?: 'created' | 'printed' | 'sent' | 'returned' | 'acknowledged' | 'archived';
  printHistory?: {
    timestamp: string;
    printedBy: string;
    version: number;
  }[];
}

export interface StudentContact {
  name: string;
  relationship: string;
  phone: string;
  email?: string;
}

export interface PlatformMetrics {
  alura: number;      // percentage or completed tasks
  leiaSp: number;     // books read
  tarefaSp: number;   // completed homework
  matific: number;    // medal count / score
  speak: number;      // oral english points
  redacaoPaulista: number; // completed productions
}

export interface PlatformGoal {
  tarefaSp: number;
  matific: number;
  redacaoPaulista: number;
  leiaSp: number;
  alura: number;
  speak: number;
}

export interface PlatformGoalsConfig {
  id: string; // grade
  grade: string; // e.g. "6º Ano", "7º Ano", etc.
  goals: PlatformGoal;
  yellowThreshold: number; // e.g. 85 (meaning yellow is [85% of goal, goal) and red is <85% of goal)
}

export interface PlatformEngagementRecord {
  id: string;
  date: string;
  platform: 'tarefaSp' | 'matific' | 'redacaoPaulista' | 'leiaSp' | 'alura' | 'speak';
  value: number;
  note?: string;
  status: 'green' | 'yellow' | 'red';
  target: number;
  discipline?: string;
  recordedBy: string;
}

export interface StudentTransferRecord {
  id: string;
  date: string;
  type: 'promocao_serie' | 'remanejamento_turma' | 'reclassificacao' | 'transferencia_escola' | 'reativacao';
  fromTurma: string;
  toTurma?: string;
  schoolYear?: string;
  fromSchool?: string;
  destinationSchool?: string;
  justification: string;
  processedBy: string;
  processedById: string;
}

export interface Student {
  id: string;
  ra: string;
  name: string;
  turma: string;
  birthDate: string;
  photoUrl: string;
  responsibles: StudentContact[];
  specialNeeds?: string;
  aeeProfile?: StudentAeeProfile;
  generalObservations?: string;
  administrativeNotes?: string;
  metrics: PlatformMetrics;
  platformStatus?: 'sim' | 'nao' | 'parcial';
  pendingPlatforms?: ('tarefaSp' | 'matific' | 'redacaoPaulista' | 'leiaSp' | 'alura' | 'speak')[];
  platformStatusUpdatedAt?: string;
  platformStatusUpdatedBy?: string;
  attendanceRate: number; // e.g. 94%
  timeline: TimelineEvent[];
  status?: 'active' | 'archived' | 'transferred_school';
  archivedAt?: string;
  archivedReason?: string;
  destinationSchool?: string;
  transferHistory?: StudentTransferRecord[];
  schoolName?: string;
  callNumber?: number;
  microsoftEmail?: string;
  googleEmail?: string;
  sedSituation?: string;
  updatedAt?: string;
}

export interface StudentPhotoDoc {
  id: string;
  studentId: string;
  schoolName: string;
  photoDataUrl: string;
  updatedAt: string;
  updatedByUid: string;
  updatedByName: string;
}

export interface School {
  name: string;
  diretoriaEnsino: string;
  municipio: string;
}

export interface SchoolDirectoryEntry {
  id: string;
  name: string;
  diretoriaEnsino: string;
  municipio: string;
  createdByUid?: string;
  createdByEmail?: string;
  createdAt?: string;
  updatedAt?: string;
  updatedByUid?: string;
}

export interface Teacher {
  id: string;
  name: string;
  role: 'professor' | 'coordenador' | 'diretor' | 'vice-diretor' | 'admin-geral' | 'super-admin';
  school: School;
  schoolId?: string;
  independentSchool?: boolean;
  disciplines: string[];
  turmas: string[];
  schedules?: string;
  email?: string;
  cpf?: string;
  matricula?: string;
  status?: 'approved' | 'pending' | 'rejected' | 'revoked';
  revokedAt?: string;
  revokedBy?: string;
  authUid?: string;
}

export interface TurmaData {
  id: string;
  name: string;
  year: string;
  status: 'active' | 'archived';
  teachers: string[];
  disciplines: string[];
  createdAt: string;
  schoolName?: string;
  updatedAt?: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  action: string;
  userId: string;
  userName: string;
  userRole: string;
  details: string;
  schoolName: string;
  userUid?: string;
  userEmail?: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: 'professor' | 'coordenador' | 'diretor' | 'vice-diretor';
  disciplines: string[];
  turmas: string[];
  school?: School;
  invitedBy: string;
  createdAt: string;
  status: 'created' | 'processing' | 'sent' | 'delivered' | 'opened' | 'register_started' | 'register_completed' | 'waiting_approval' | 'approved' | 'rejected' | 'expired' | 'failed' | 'email_sent' | 'email_delivered' | 'waiting_register';
  deliveryError?: string;
  updatedAt?: string;
}

export interface SystemNotification {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  type: 'access_request' | 'invite' | 'approval' | 'rejection' | 'pending_records' | 'signing' | 'comments' | 'update' | 'system_alert';
  userId?: string; // target user, or null/undefined if broadcast/role-based
  targetRole?: string; // e.g. "diretor"
  emailSent?: boolean;
  emailStatus?: 'pending' | 'sent' | 'delivered' | 'failed';
  emailError?: string;
}

export interface TechnicalLog {
  id: string;
  timestamp: string;
  user: string;
  action: string;
  module: string;
  result: 'success' | 'failure';
  errorMessage?: string;
  details: string;
}

export interface CategoryPhrase {
  category: string;
  phrases: {
    informal: string;
    pedagogical: string;
    justification: string;
  }[];
}

export interface ClassObservation {
  id: string;
  date: string;
  createdBy: string;
  createdById: string;
  discipline: string;
  turma: string;
  bimestre: string;
  aula?: string; // topic of the lesson
  text: string; // free text description
  attachments?: string[];
  photos?: string[];
  audios?: string[];
  mediaRefs?: MediaAttachmentRef[];
  desenvolvimentoAula: string;
  pontosFortes: string[];
  pontosAtencao: string[];
  pontosCriticos: string[];
  estrategiasAplicadas: string[];
  resultadoObtido: string;
  associatedStudentIds: string[]; // students referenced in the observation
  schoolName?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface PlatformGoalIndicatorItem {
  id: string;
  platform: string;
  name: string;
  unit: string;
  active: boolean;
  redMax: number;
  yellowMax: number;
  target: number;
  isCustom?: boolean;
}

export interface ScopedGoalConfigDoc {
  id: string;
  scopeType: 'escola' | 'serie' | 'turma' | 'general';
  scopeValue: string;
  anoLetivo: string;
  schoolName?: string;
  indicators: PlatformGoalIndicatorItem[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface SyncConflictFieldDiff {
  field: string;
  label: string;
  localValue: string;
  remoteValue: string;
}

export interface SyncConflict {
  id: string;
  entityType: 'student' | 'turma' | 'class_observation' | 'platform_goals';
  entityId: string;
  entityLabel: string;
  reason: 'version_mismatch' | 'permission_denied';
  detectedAt: string;
  baseUpdatedAt?: string;
  remoteUpdatedAt?: string;
  remoteUpdatedBy?: string;
  localTimestamp: string;
  localData: any;
  remoteData?: any;
  diffs: SyncConflictFieldDiff[];
  errorMessage?: string;
}

export interface OfflinePreloadStatus {
  lastSyncedAt: string | null;
  studentsCount: number;
  turmasCount: number;
  observationsCount: number;
  goalsCount: number;
  mediaCount: number;
  estimatedBytes?: number;
  quotaBytes?: number;
  swReady: boolean;
  complete: boolean;
}
