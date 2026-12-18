import React, { useEffect, useState } from 'react';
import { Student, StudentAeeProfile, TimelineEvent, EventCategory, Teacher, EventVersion } from '../types';
import { ResponsiveContainer, LineChart, Line, Tooltip as RechartsTooltip } from 'recharts';
import { recordAuditLog } from '../firebase';
import { 
  Search, 
  UserPlus, 
  Phone, 
  Mail, 
  Calendar, 
  FileText, 
  Bookmark, 
  Trash2, 
  Sparkles, 
  Plus, 
  Printer, 
  ArrowLeft,
  GraduationCap,
  Scale,
  BrainCircuit,
  MessageSquare,
  AlertOctagon,
  Award,
  Lock,
  Edit,
  History,
  Paperclip,
  Check,
  CheckCircle,
  X,
  Download,
  RefreshCw,
  AlertCircle,
  Eye,
  BookOpen,
  Save,
  FileSpreadsheet,
  ArrowRightLeft,
  Building2,
  RotateCcw,
  Archive,
  Users,
  AlertTriangle,
  ShieldAlert,
  Tag,
  Upload,
  ChevronDown,
  ChevronUp,
  HeartPulse
} from 'lucide-react';
import { PrintReportButton, openHtmlInNewTabAndPrint, triggerInDomA4Print } from './PrintReportButton';
import ExportSedModal from './ExportSedModal';
import ImportSedModal from './ImportSedModal';
import { canImportSedRoster, isStudentActiveInTurma } from '../utils/sedCsvImporter';
import WhatsAppNotificationModal from './WhatsAppNotificationModal';
import TransferStudentModal from './TransferStudentModal';
import ParecerBimestralPanel from './ParecerBimestralPanel';
import {
  PEDAGOGICAL_TAGS,
  BIMESTERS,
  calculateStudentDropoutRisk,
  getTagToneClasses,
  inferBimesterFromDate,
  isAbsenceOrBuscaAtivaEvent
} from '../utils/pedagogicalIntelligence';
import { postAiWithTimeout } from '../utils/aiClient';
import { appAlert, appConfirm } from '../utils/appDialogs';
import { MediaRefsViewer } from './OfflineMediaGallery';
import {
  areSameTurma,
  belongsToSchool,
  canonicalizeSchoolName,
  canonicalizeTurmaLabel,
  compareTurmaNames,
  dedupeTurmaNames,
  DEFAULT_SCHOOL_NAME,
  getArchivedOnlyTurmaKeys,
  normalizeTurmaText,
} from '../utils/schoolDirectory';
import { isManagementProfile } from '../utils/navigationConfig';
import StudentAvatar, { StudentNeonLegend } from './StudentAvatar';
import { getStudentNeonStatus } from '../utils/studentAvatar';



interface AlunosViewProps {
  students: Student[];
  setStudents: React.Dispatch<React.SetStateAction<Student[]>>;
  selectedStudent: Student | null;
  setSelectedStudent: (student: Student | null) => void;
  onOpenFastObserve: (student: Student) => void;
  teacher: Teacher;
  savingStudentPhotoId?: string | null;
  onUpdateStudentPhoto?: (student: Student, dataUrl: string) => Promise<void>;
  onRemoveStudentPhoto?: (student: Student) => Promise<void>;
}

export type SeducPlatformKey = 'tarefaSp' | 'matific' | 'redacaoPaulista' | 'leiaSp' | 'alura' | 'speak';

export const SEDUC_PLATFORMS_CATALOG: { id: SeducPlatformKey; label: string; desc: string; icon: string }[] = [
  { id: 'tarefaSp', label: 'Tarefas SP', desc: 'Atividades e tarefas de casa no CMSP', icon: '📝' },
  { id: 'matific', label: 'Matific', desc: 'Trilhas de matemática e cálculo mental', icon: '🔢' },
  { id: 'redacaoPaulista', label: 'Redação Paulista', desc: 'Produções textuais e dissertações', icon: '✍️' },
  { id: 'leiaSp', label: 'Leia SP', desc: 'Leitura de livros digitais e acervo literário', icon: '📚' },
  { id: 'alura', label: 'Alura / Robótica', desc: 'Pensamento computacional e programação', icon: '💻' },
  { id: 'speak', label: 'Speak (Inglês)', desc: 'Oralidade e exercícios de língua inglesa', icon: '🗣️' },
];

export const generateDefaultPlatformText = (
  status: 'nao' | 'parcial', 
  platforms: SeducPlatformKey[], 
  studentName: string
) => {
  const names = platforms.map(p => {
    const f = SEDUC_PLATFORMS_CATALOG.find(x => x.id === p);
    return f ? f.label : p;
  });
  const listStr = names.length > 0 ? names.join(', ') : 'todas as plataformas';
  const statusStr = status === 'nao' ? 'Não Realização (ausência de engajamento)' : 'Realização Parcial / Pendência de entrega';
  return `Apontamento pedagógico de ${statusStr} nas plataformas digitais da Secretaria da Educação: ${listStr}. Registrada busca ativa pedagógica para recuperação das tarefas, conscientização do estudante e alinhamento institucional com os responsáveis pelo(a) estudante ${studentName}.`;
};

export const getDynamicTurmas = (
  teacher?: Teacher,
  studentsList?: Student[],
  includeArchivedTabTurmas = false
): string[] => {
  const isSuperAdmin =
    teacher?.role === 'super-admin' ||
    teacher?.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com';
  const archivedOnlyKeys = getArchivedOnlyTurmaKeys(teacher?.school?.name, isSuperAdmin);
  const saved = localStorage.getItem('edugestor_turmas');
  let activeFromStorage: string[] = [];
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      activeFromStorage = parsed
        .filter(
          (t: any) =>
            t.status === 'active' &&
            (isSuperAdmin ||
              !teacher?.school?.name ||
              belongsToSchool(t.schoolName, teacher.school.name))
        )
        .map((t: any) => t.name)
        .filter(Boolean);
    } catch (e) {
      console.error(e);
    }
  }

  const fromStudents = Array.isArray(studentsList)
    ? studentsList
        .filter((s) => {
          if (!s?.turma) return false;
          const sameSchool =
            isSuperAdmin ||
            !teacher?.school?.name ||
            belongsToSchool(s.schoolName, teacher.school.name);
          if (!sameSchool) return false;
          if (includeArchivedTabTurmas) {
            return !isStudentActiveInTurma(s);
          }
          return (
            isStudentActiveInTurma(s) &&
            !archivedOnlyKeys.has(normalizeTurmaText(s.turma))
          );
        })
        .map((s) => s.turma)
    : [];

  if (teacher?.role === 'professor' && !isSuperAdmin) {
    let teacherTurmasSource = Array.isArray(teacher.turmas) ? teacher.turmas : [];
    try {
      const rawUsers = localStorage.getItem('edugestor_active_users');
      if (rawUsers) {
        const parsedUsers = JSON.parse(rawUsers);
        if (Array.isArray(parsedUsers)) {
          const emailLower = teacher.email?.toLowerCase().trim() || '';
          const freshUser = parsedUsers.find(
            (u: any) =>
              (teacher.id && u?.id === teacher.id) ||
              (emailLower && String(u?.email || '').toLowerCase().trim() === emailLower)
          );
          if (freshUser && Array.isArray(freshUser.turmas) && freshUser.turmas.length > 0) {
            teacherTurmasSource = freshUser.turmas;
          }
        }
      }
    } catch {
      // ignore local active users read error
    }

    const profActiveTurmas = teacherTurmasSource.filter(
      (tm) => includeArchivedTabTurmas || !archivedOnlyKeys.has(normalizeTurmaText(tm))
    );
    if (teacher.independentSchool) {
      return dedupeTurmaNames([...activeFromStorage, ...profActiveTurmas, ...fromStudents]);
    }
    return dedupeTurmaNames([...profActiveTurmas, ...fromStudents]);
  }

  const mergedAll = dedupeTurmaNames(
    includeArchivedTabTurmas ? [...fromStudents] : [...activeFromStorage, ...fromStudents]
  );
  if (mergedAll.length > 0) return mergedAll;
  if (includeArchivedTabTurmas) return [];
  if (teacher?.school?.name && !belongsToSchool(teacher.school.name, DEFAULT_SCHOOL_NAME)) {
    return Array.isArray(teacher.turmas)
      ? dedupeTurmaNames(
          teacher.turmas.filter((tm) => !archivedOnlyKeys.has(normalizeTurmaText(tm)))
        )
      : [];
  }
  return ['6ºA', '6ºB', '7ºA', '8ºA', '9ºA'];
};

export default function AlunosView({
  students,
  setStudents,
  selectedStudent,
  setSelectedStudent,
  onOpenFastObserve,
  teacher,
  savingStudentPhotoId,
  onUpdateStudentPhoto,
  onRemoveStudentPhoto,
}: AlunosViewProps) {
  const [turmasSyncTick, setTurmasSyncTick] = useState(0);
  const [selectedTurma, setSelectedTurma] = useState<string>(() => {
    const dynamic = getDynamicTurmas(teacher, students, false);
    if (dynamic.length === 0) return 'Todas';
    return dynamic.find((t) => areSameTurma(t, '6ºA')) || dynamic[0];
  });
  const [searchQuery, setSearchQuery] = useState<string>('');
  const studentTurmasSignature = students
    .map((s) => `${s.id}:${canonicalizeTurmaLabel(s.turma)}:${s.status || ''}`)
    .join('|');

  useEffect(() => {
    const handleTurmasUpdated = () => setTurmasSyncTick((v) => v + 1);
    window.addEventListener('edugestor_turmas_updated', handleTurmasUpdated);
    window.addEventListener('edugestor_active_users_updated', handleTurmasUpdated);
    return () => {
      window.removeEventListener('edugestor_turmas_updated', handleTurmasUpdated);
      window.removeEventListener('edugestor_active_users_updated', handleTurmasUpdated);
    };
  }, []);

  useEffect(() => {
    const dynamic = getDynamicTurmas(teacher, students, false);
    if (selectedTurma !== 'Todas' && !dynamic.some((t) => areSameTurma(t, selectedTurma))) {
      setSelectedTurma(dynamic.length > 0 ? (dynamic.find((t) => areSameTurma(t, '6ºA')) || dynamic[0]) : 'Todas');
    }
  }, [teacher?.id, teacher?.role, teacher?.school?.name, JSON.stringify(teacher?.turmas || []), studentTurmasSignature, turmasSyncTick]);

  // Rectification/Editing states
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editEventText, setEditEventText] = useState<string>('');
  const [editEventCategory, setEditEventCategory] = useState<EventCategory>('Comportamento');
  const [editEventDiscipline, setEditEventDiscipline] = useState<string>('');

  // Audit trail list display state
  const [showAuditHistoryId, setShowAuditHistoryId] = useState<string | null>(null);

  // Smart Timeline Summary states (cached in localStorage)
  const [smartSummaries, setSmartSummaries] = useState<Record<string, any>>(() => {
    const saved = localStorage.getItem('edugestor_smart_summaries');
    return saved ? JSON.parse(saved) : {};
  });
  const [loadingSmart, setLoadingSmart] = useState<boolean>(false);
  const [smartError, setSmartError] = useState<string | null>(null);

  const [activeDetailTab, setActiveDetailTab] = useState<'timeline' | 'engagement' | 'parecer'>('timeline');

  // Timeline Filter & Search states
  const [timelineFilter, setTimelineFilter] = useState<'todos' | 'registro_diario' | 'ocorrencia' | 'busca_ativa' | 'parecer'>('todos');
  const [timelineBimesterFilter, setTimelineBimesterFilter] = useState<string>('todos');
  const [timelineTagFilter, setTimelineTagFilter] = useState<string>('todos');
  const [timelineSearch, setTimelineSearch] = useState<string>('');
  const [onlyRiskFilter, setOnlyRiskFilter] = useState<boolean>(false);

  // Direct modal to add entry to student timeline
  const [showDirectAddModal, setShowDirectAddModal] = useState<boolean>(false);
  const [directEventType, setDirectEventType] = useState<'registro_diario' | 'ocorrencia'>('registro_diario');
  const [directPlatformStatus, setDirectPlatformStatus] = useState<'sim' | 'nao' | 'parcial'>('sim');
  const [directDate, setDirectDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [directTime, setDirectTime] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [directDiscipline, setDirectDiscipline] = useState<string>(() => teacher.disciplines[0] || 'Língua Portuguesa');
  const [directText, setDirectText] = useState<string>('');
  const [directTags, setDirectTags] = useState<string[]>([]);

  // Deletion states (Soft Delete)
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState<string>('');
  const [confirmDeleteStep, setConfirmDeleteStep] = useState<1 | 2>(1);

  // Student Profile Editing & Archiving states
  const [isEditingStudent, setIsEditingStudent] = useState(false);
  const [studentToArchive, setStudentToArchive] = useState<{ id: string; name: string; ra: string; turma?: string } | null>(null);
  const [archiveReasonInput, setArchiveReasonInput] = useState<string>('');
  const [showSuccessToast, setShowSuccessToast] = useState<string | null>(null);
  
  // Print & Document Management states
  const [selectedPrintEvent, setSelectedPrintEvent] = useState<TimelineEvent | null>(null);
  const [showPrintModal, setShowPrintModal] = useState<boolean>(false);

  // SED Batch Export / Import & WhatsApp notification states
  const [showExportSedModal, setShowExportSedModal] = useState<boolean>(false);
  const [showImportSedModal, setShowImportSedModal] = useState<boolean>(false);
  const [whatsAppTargetStudent, setWhatsAppTargetStudent] = useState<Student | null>(null);
  const [whatsAppTargetEvent, setWhatsAppTargetEvent] = useState<TimelineEvent | undefined>(undefined);
  const allowSedImport = canImportSedRoster(teacher);
  const canManageStudents = isManagementProfile(teacher) || Boolean(teacher.independentSchool);

  // Active vs Archived / Transferred Students tab
  const [studentStatusTab, setStudentStatusTab] = useState<'active' | 'archived'>('active');
  const [transferModalStudent, setTransferModalStudent] = useState<Student | null>(null);

  // Plataformas da Secretaria & Ocorrência Direcionada states
  const [showPlatformOccurrenceModal, setShowPlatformOccurrenceModal] = useState<boolean>(false);
  const [platformTargetStatus, setPlatformTargetStatus] = useState<'nao' | 'parcial'>('nao');
  const [selectedPendingPlatforms, setSelectedPendingPlatforms] = useState<SeducPlatformKey[]>([]);
  const [platformOccurrenceDiscipline, setPlatformOccurrenceDiscipline] = useState<string>(() => teacher.disciplines[0] || 'Língua Portuguesa');
  const [platformOccurrenceText, setPlatformOccurrenceText] = useState<string>('');
  const [isRefiningPlatformAI, setIsRefiningPlatformAI] = useState<boolean>(false);

  const [isAeeSectionOpen, setIsAeeSectionOpen] = useState<boolean>(false);
  const [isEditingAeeQuick, setIsEditingAeeQuick] = useState<boolean>(false);
  const [aeeQuickForm, setAeeQuickForm] = useState<StudentAeeProfile>({
    hasPei: false,
    learningProfile: '',
    adaptations: '',
    allergies: '',
    medications: '',
    emergencyContact: ''
  });

  const [editStudentForm, setEditStudentForm] = useState({
    name: '',
    ra: '',
    turma: '',
    birthDate: '',
    specialNeeds: '',
    aeeHasPei: false,
    aeeLearningProfile: '',
    aeeAdaptations: '',
    aeeAllergies: '',
    aeeMedications: '',
    aeeEmergencyContact: '',
    generalObservations: '',
    administrativeNotes: '',
    responsibleName: '',
    responsiblePhone: '',
    responsibleEmail: '',
    responsibleRelationship: 'Mãe'
  });

  const buildAeeProfileFromValues = (vals: {
    hasPei?: boolean;
    learningProfile?: string;
    adaptations?: string;
    allergies?: string;
    medications?: string;
    emergencyContact?: string;
  }): StudentAeeProfile | undefined => {
    const profile: StudentAeeProfile = {};
    if (vals.hasPei) profile.hasPei = true;
    if (vals.learningProfile?.trim()) profile.learningProfile = vals.learningProfile.trim();
    if (vals.adaptations?.trim()) profile.adaptations = vals.adaptations.trim();
    if (vals.allergies?.trim()) profile.allergies = vals.allergies.trim();
    if (vals.medications?.trim()) profile.medications = vals.medications.trim();
    if (vals.emergencyContact?.trim()) profile.emergencyContact = vals.emergencyContact.trim();
    return Object.keys(profile).length > 0 ? profile : undefined;
  };

  const getStudentGrade = (turma: string) => {
    if (turma.includes('6º')) return '6º Ano';
    if (turma.includes('7º')) return '7º Ano';
    if (turma.includes('8º')) return '8º Ano';
    if (turma.includes('9º')) return '9º Ano';
    return '6º Ano';
  };

  const getPlatformMeta = (grade: string, platform: string) => {
    const savedGoals = localStorage.getItem('edugestor_platform_goals');
    const goals = savedGoals ? JSON.parse(savedGoals) : {
      "6º Ano": { "tarefaSp": 90, "matific": 85, "redacaoPaulista": 2, "leiaSp": 3, "alura": 4, "speak": 80 },
      "7º Ano": { "tarefaSp": 90, "matific": 85, "redacaoPaulista": 2, "leiaSp": 3, "alura": 4, "speak": 80 },
      "8º Ano": { "tarefaSp": 90, "matific": 85, "redacaoPaulista": 2, "leiaSp": 3, "alura": 4, "speak": 80 },
      "9º Ano": { "tarefaSp": 90, "matific": 85, "redacaoPaulista": 2, "leiaSp": 3, "alura": 4, "speak": 80 }
    };
    const gradeGoals = goals[grade] || goals["6º Ano"];
    return gradeGoals[platform] ?? 0;
  };

  const getStatus = (value: number, target: number) => {
    const savedThreshold = localStorage.getItem('edugestor_yellow_threshold');
    const thresholdPct = savedThreshold ? Number(savedThreshold) : 85;
    
    if (value >= target) return 'green';
    if (value >= target * (thresholdPct / 100)) return 'yellow';
    return 'red';
  };

  // Trigger Seduc warning modal when delete clicked
  const handleAlertSeducProhibition = () => {
    void appAlert(
      "DIRETRIZ LEGAL - PORTARIA SEDUC-SP & LDB:\n\n" +
      "Os registros inseridos no Prontuário Cronológico Permanente funcionam como documentos públicos oficiais de acompanhamento.\n\n" +
      "Para garantir a integridade histórica do estudante, nenhum registro pode ser excluído fisicamente da plataforma.\n\n" +
      "Caso haja erro material, utilize a opção 'Retificar' (disponível para o autor do registro ou coordenação) para registrar uma correção que manterá o histórico auditável de versões.",
      { title: 'Diretriz de Preservação Histórica', tone: 'info' }
    );
  };

  // Start editing mode
  const handleStartEditing = (event: TimelineEvent) => {
    setEditingEventId(event.id);
    setEditEventText(event.text);
    setEditEventCategory(event.category);
    setEditEventDiscipline(event.discipline || '');
  };

  // Save edited/rectified event
  const handleSaveRectification = (eventId: string) => {
    if (!selectedStudent) return;
    if (!editEventText.trim()) {
      void appAlert('O texto do registro não pode estar vazio.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    const originalEvent = selectedStudent.timeline.find(e => e.id === eventId);
    const originalText = originalEvent ? originalEvent.text : '';

    const updatedTimeline = selectedStudent.timeline.map(event => {
      if (event.id === eventId) {
        // Create an audit log of the current state before replacing
        const previousVersion: EventVersion = {
          version: (event.versionHistory?.length || 0) + 1,
          updatedAt: event.updatedAt || new Date().toISOString(),
          updatedBy: event.updatedBy || event.createdBy,
          text: event.text,
          category: event.category,
          discipline: event.discipline
        };

        const existingHistory = event.versionHistory || [];

        return {
          ...event,
          text: editEventText,
          category: editEventCategory,
          discipline: editEventDiscipline || undefined,
          updatedAt: new Date().toISOString(),
          updatedBy: teacher.name,
          versionHistory: [...existingHistory, previousVersion]
        };
      }
      return event;
    });

    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return { ...s, timeline: updatedTimeline };
      }
      return s;
    });

    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });
    setEditingEventId(null);

    recordAuditLog({
      action: 'edit_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Retificado registro de ${selectedStudent.name}. Texto corrigido de "${originalText.substring(0, 50)}..." para "${editEventText.substring(0, 50)}...".`,
      schoolName: teacher.school.name
    });
  };

  // Direct platform status update for current student with automatic pedagogical occurrence prompt
  const handleUpdateStudentPlatformStatus = (status: 'sim' | 'nao' | 'parcial') => {
    if (!selectedStudent) return;

    if (status === 'sim') {
      const updatedMetrics = { ...selectedStudent.metrics };
      // Restore engagement metrics when student is marked as "Realizando"
      if (updatedMetrics.tarefaSp < 75) updatedMetrics.tarefaSp = 85;
      if (updatedMetrics.matific < 70) updatedMetrics.matific = 80;
      if ((updatedMetrics.redacaoPaulista || 0) < 60) updatedMetrics.redacaoPaulista = 70;
      if (updatedMetrics.leiaSp < 70) updatedMetrics.leiaSp = 75;
      if (updatedMetrics.alura < 60) updatedMetrics.alura = 65;
      if ((updatedMetrics.speak || 0) < 60) updatedMetrics.speak = 65;

      const updatedStudent: Student = {
        ...selectedStudent,
        platformStatus: 'sim',
        pendingPlatforms: [],
        platformStatusUpdatedAt: new Date().toISOString(),
        platformStatusUpdatedBy: teacher.name,
        metrics: updatedMetrics
      };
      setStudents(prev => prev.map(s => s.id === selectedStudent.id ? updatedStudent : s));
      setSelectedStudent(updatedStudent);

      recordAuditLog({
        action: 'update_platform_status',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Status de plataformas do estudante ${selectedStudent.name} alterado para REALIZANDO (100% de adesão).`,
        schoolName: teacher.school.name
      });

      setShowSuccessToast(`Status de plataformas de ${selectedStudent.name} atualizado para Realizando ✅!`);
      setTimeout(() => setShowSuccessToast(null), 3500);
    } else {
      // For 'nao' or 'parcial', open dedicated pedagogical modal
      setPlatformTargetStatus(status);
      const initialPlatforms: SeducPlatformKey[] =
        selectedStudent.pendingPlatforms && selectedStudent.pendingPlatforms.length > 0
          ? [...selectedStudent.pendingPlatforms]
          : status === 'nao'
            ? ['tarefaSp', 'matific', 'redacaoPaulista', 'leiaSp', 'alura', 'speak']
            : ['tarefaSp', 'matific'];
      setSelectedPendingPlatforms(initialPlatforms);
      const defaultDiscipline = teacher.disciplines[0] || 'Língua Portuguesa';
      setPlatformOccurrenceDiscipline(defaultDiscipline);
      setPlatformOccurrenceText(generateDefaultPlatformText(status, initialPlatforms, selectedStudent.name));
      setShowPlatformOccurrenceModal(true);
    }
  };

  const togglePlatform = (platformId: SeducPlatformKey) => {
    setSelectedPendingPlatforms(prev => {
      const exists = prev.includes(platformId);
      const next = exists ? prev.filter(p => p !== platformId) : [...prev, platformId];
      if (selectedStudent) {
        setPlatformOccurrenceText(generateDefaultPlatformText(platformTargetStatus, next, selectedStudent.name));
      }
      return next;
    });
  };

  const handleSelectAllPlatforms = () => {
    const all = SEDUC_PLATFORMS_CATALOG.map(p => p.id);
    setSelectedPendingPlatforms(all);
    if (selectedStudent) {
      setPlatformOccurrenceText(generateDefaultPlatformText(platformTargetStatus, all, selectedStudent.name));
    }
  };

  const handleClearPlatforms = () => {
    setSelectedPendingPlatforms([]);
    if (selectedStudent) {
      setPlatformOccurrenceText(generateDefaultPlatformText(platformTargetStatus, [], selectedStudent.name));
    }
  };

  const handleRefinePlatformOccurrenceAI = async () => {
    if (!platformOccurrenceText.trim()) return;
    setIsRefiningPlatformAI(true);
    try {
      const res = await postAiWithTimeout<{ pedagogicalText?: string; rewrittenText?: string }>(
        '/api/ai/transform',
        {
          informalText: platformOccurrenceText,
          text: platformOccurrenceText,
          category: 'Ocorrência',
          discipline: platformOccurrenceDiscipline
        },
        12000
      );
      if (res.ok && res.data) {
        const refined = res.data.pedagogicalText || res.data.rewrittenText;
        if (refined && refined.trim()) {
          setPlatformOccurrenceText(refined.trim());
          return;
        }
      }
      // Robust BNCC pedagogical fallback
      const cleaned = platformOccurrenceText.trim().replace(/^["']|["']$/g, '');
      setPlatformOccurrenceText(`No âmbito do acompanhamento pedagógico do componente de ${platformOccurrenceDiscipline}, constatou-se: ${cleaned}. Registrada busca ativa institucional para recomposição de aprendizagens e cumprimento das metas Seduc-SP.`);
    } catch {
      const cleaned = platformOccurrenceText.trim().replace(/^["']|["']$/g, '');
      setPlatformOccurrenceText(`Acompanhamento pedagógico em ${platformOccurrenceDiscipline}: ${cleaned}. Registrado no prontuário oficial para busca ativa pedagógica.`);
    } finally {
      setIsRefiningPlatformAI(false);
    }
  };

  const handleSavePlatformOccurrence = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    if (selectedPendingPlatforms.length === 0) {
      void appAlert('Selecione ao menos uma plataforma pendente ou atualize o status para Realizando.', { title: 'Seleção Necessária', tone: 'warning' });
      return;
    }

    const now = new Date();
    const eventId = 'ev_plat_' + Date.now();
    const newEvent: TimelineEvent = {
      id: eventId,
      date: now.toISOString().split('T')[0],
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      type: 'ocorrencia',
      category: 'Ocorrência',
      teacher: teacher.name,
      teacherId: teacher.id,
      text: platformOccurrenceText,
      platformStatus: platformTargetStatus,
      discipline: platformOccurrenceDiscipline,
      schoolYear: '2026',
      bimester: '2º Bimestre',
      tags: ['Busca Ativa', 'Plataformas Seduc'],
      versionNumber: 1,
      createdAt: now.toISOString()
    };

    // Calculate updated metrics: penalize pending platforms
    const updatedMetrics = { ...selectedStudent.metrics };
    for (const p of selectedPendingPlatforms) {
      if (platformTargetStatus === 'nao') {
        updatedMetrics[p] = 0;
      } else {
        updatedMetrics[p] = Math.min(updatedMetrics[p] || 40, 30);
      }
    }

    const updatedStudent: Student = {
      ...selectedStudent,
      platformStatus: platformTargetStatus,
      pendingPlatforms: selectedPendingPlatforms,
      platformStatusUpdatedAt: now.toISOString(),
      platformStatusUpdatedBy: teacher.name,
      metrics: updatedMetrics,
      timeline: [newEvent, ...selectedStudent.timeline]
    };

    setStudents(prev => prev.map(s => s.id === selectedStudent.id ? updatedStudent : s));
    setSelectedStudent(updatedStudent);

    // Save to immutable vault
    try {
      const vaultRaw = localStorage.getItem('edugestor_prontuarios_vault');
      const vault: Record<string, TimelineEvent[]> = vaultRaw ? JSON.parse(vaultRaw) : {};
      vault[selectedStudent.id] = updatedStudent.timeline;
      localStorage.setItem('edugestor_prontuarios_vault', JSON.stringify(vault));
    } catch (err) {
      console.warn('Vault save error:', err);
    }

    recordAuditLog({
      action: 'platform_directed_occurrence',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Ocorrência direcionada formalizada para ${selectedStudent.name}. Status: ${platformTargetStatus.toUpperCase()}. Plataformas: ${selectedPendingPlatforms.join(', ')}.`,
      schoolName: teacher.school.name
    });

    setShowPlatformOccurrenceModal(false);
    setShowSuccessToast(`Ocorrência direcionada formalizada no prontuário de ${selectedStudent.name}! Busca ativa iniciada 📋`);
    setTimeout(() => setShowSuccessToast(null), 4000);
  };

  // Direct Entry Save to Student Timeline
  const handleSaveDirectEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    if (!directText.trim()) {
      void appAlert('Por favor, digite o conteúdo do registro ou ocorrência.', { title: 'Campo Obrigatório', tone: 'warning' });
      return;
    }

    const inferredBimester = inferBimesterFromDate(directDate);
    const newEvent: TimelineEvent = {
      id: 'ev_' + Date.now(),
      date: directDate,
      time: directTime,
      eventType: directEventType,
      platformStatus: directPlatformStatus,
      category: directEventType === 'registro_diario' ? 'Aprendizagem' : 'Ocorrência',
      bimester: inferredBimester,
      tags: directTags.length > 0 ? directTags : undefined,
      text: directText.trim(),
      createdBy: teacher.name,
      createdById: teacher.id,
      discipline: directDiscipline,
      createdAt: new Date().toISOString()
    };

    const updatedTimeline = [newEvent, ...(selectedStudent.timeline || [])];
    const updatedStudent: Student = {
      ...selectedStudent,
      platformStatus: directPlatformStatus,
      timeline: updatedTimeline
    };

    setStudents(prev => prev.map(s => s.id === selectedStudent.id ? updatedStudent : s));
    setSelectedStudent(updatedStudent);
    setShowDirectAddModal(false);
    setDirectText('');
    setDirectTags([]);

    recordAuditLog({
      action: 'create_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Adicionado ${directEventType === 'registro_diario' ? 'Registro Diário' : 'Ocorrência'} ao histórico de ${selectedStudent.name}.`,
      schoolName: teacher.school.name
    });

    setShowSuccessToast(`Lançamento adicionado ao histórico de ${selectedStudent.name}!`);
    setTimeout(() => setShowSuccessToast(null), 3500);
  };

  // Synthesize student history using Gemini ("Linha do Tempo Inteligente") with local static fallback
  const handleSynthesizeTimeline = async () => {
    if (!selectedStudent) return;
    setLoadingSmart(true);
    setSmartError(null);

    const buildLocalSummary = () => {
      const activeEvents = selectedStudent.timeline.filter((e) => !e.deleted);
      const occs = activeEvents.filter(
        (e) => e.category === 'Ocorrência' || e.eventType === 'ocorrencia'
      );
      const learnings = activeEvents.filter(
        (e) => e.category === 'Aprendizagem' || e.eventType === 'registro_diario'
      );
      const latest = activeEvents[0];
      const avgPlat = Math.round(
        ((selectedStudent.metrics?.alura || 0) +
          (selectedStudent.metrics?.tarefaSp || 0) +
          (selectedStudent.metrics?.matific || 0)) /
          3
      );

      return {
        overview: `Síntese local de ${selectedStudent.name} (${selectedStudent.turma}): ${activeEvents.length} registro(s) no prontuário, frequência atual de ${selectedStudent.attendanceRate}% e engajamento médio de ${avgPlat}% nas plataformas.`,
        academicProgress:
          learnings.length > 0
            ? `Constam ${learnings.length} registro(s) de acompanhamento pedagógico. Destaque recente (${learnings[0].date}): ${learnings[0].text.slice(0, 160)}.`
            : `Sem registros específicos de aprendizagem lançados recentemente; médias digitais atuais: Alura ${selectedStudent.metrics?.alura || 0}%, Tarefa SP ${selectedStudent.metrics?.tarefaSp || 0}% e Matific ${selectedStudent.metrics?.matific || 0}%.`,
        behavioralPatterns:
          occs.length > 0
            ? `Foram registradas ${occs.length} ocorrência(s) ou mediação(ões) comportamental(is). Recomenda-se acompanhamento contínuo e diálogo preventivo.`
            : 'Não há ocorrências comportamentais registradas até o momento; convivência escolar regular.',
        recurrentIssues:
          selectedStudent.attendanceRate < 85
            ? `Atenção prioritária à frequência escolar (${selectedStudent.attendanceRate}%) e regularidade de entregas.`
            : occs.length > 0
              ? `Última ocorrência (${occs[0].date}): ${occs[0].text.slice(0, 140)}`
              : 'Sem recorrências críticas identificadas no histórico atual.',
        evidenceGrounding: latest
          ? `Baseado em ${activeEvents.length} evento(s) reais do prontuário; registro mais recente em ${latest.date} (${latest.category}).`
          : 'Baseado nos indicadores cadastrais e frequência atuais do estudante.',
        recommendedInterventions: [
          selectedStudent.attendanceRate < 85
            ? 'Acionar Busca Ativa Escolar e contato com responsáveis (LDB Art. 12).'
            : 'Manter acompanhamento preventivo da assiduidade semanal.',
          avgPlat < 60
            ? 'Incentivar retomada guiada das trilhas nas plataformas Tarefa SP, Alura e Matific.'
            : 'Valorizar protagonismo e cooperação em atividades em grupo.',
        ],
        generatedAt: new Date().toLocaleDateString('pt-BR'),
      };
    };

    try {
      const res = await postAiWithTimeout('/api/ai/synthesize-timeline', {
        studentName: selectedStudent.name,
        timeline: selectedStudent.timeline
      }, 12000);

      if (res.ok && res.data) {
        const updatedSummaries = {
          ...smartSummaries,
          [selectedStudent.id]: {
            ...res.data,
            generatedAt: new Date().toLocaleDateString('pt-BR')
          }
        };
        setSmartSummaries(updatedSummaries);
        localStorage.setItem('edugestor_smart_summaries', JSON.stringify(updatedSummaries));
      } else {
        const localSummary = buildLocalSummary();
        const updatedSummaries = {
          ...smartSummaries,
          [selectedStudent.id]: localSummary
        };
        setSmartSummaries(updatedSummaries);
        localStorage.setItem('edugestor_smart_summaries', JSON.stringify(updatedSummaries));
      }
    } catch {
      const localSummary = buildLocalSummary();
      const updatedSummaries = {
        ...smartSummaries,
        [selectedStudent.id]: localSummary
      };
      setSmartSummaries(updatedSummaries);
      localStorage.setItem('edugestor_smart_summaries', JSON.stringify(updatedSummaries));
    } finally {
      setLoadingSmart(false);
    }
  };
  
  // Create student state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newStudent, setNewStudent] = useState({
    name: '',
    ra: '',
    turma: getDynamicTurmas(teacher, students)[0] || '',
    birthDate: '',
    specialNeeds: '',
    aeeHasPei: false,
    aeeLearningProfile: '',
    aeeAdaptations: '',
    aeeAllergies: '',
    aeeMedications: '',
    aeeEmergencyContact: '',
    generalObservations: '',
    responsibleName: '',
    responsiblePhone: '',
    responsibleEmail: '',
    responsibleRelationship: 'Mãe'
  });

  // Separate active vs archived/transferred/inactive SED students
  const activeStudentsList = students.filter(isStudentActiveInTurma);
  const archivedStudentsList = students.filter((s) => !isStudentActiveInTurma(s));

  // Filter list (ordered by call number when available, then alphabetically)
  const filteredStudents = students
    .filter(s => {
      const isStudentArchived = !isStudentActiveInTurma(s);
      const matchesTab = studentStatusTab === 'archived' ? isStudentArchived : !isStudentArchived;
      const matchesTurma = selectedTurma === 'Todas' || areSameTurma(s.turma, selectedTurma);
      const matchesSearch = s.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            s.ra.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesRisk = !onlyRiskFilter || calculateStudentDropoutRisk(s).level !== 'low';
      return matchesTab && matchesTurma && matchesSearch && matchesRisk;
    })
    .sort((a, b) => {
      if (!areSameTurma(a.turma, b.turma)) return compareTurmaNames(a.turma, b.turma);
      const ca = a.callNumber ?? 9999;
      const cb = b.callNumber ?? 9999;
      if (ca !== cb) return ca - cb;
      return a.name.localeCompare(b.name, 'pt-BR');
    });

  // Get distinct classes (turmas) excluding archived classes on active tab & deduplicated
  const turmas = [
    'Todas',
    ...getDynamicTurmas(teacher, students, studentStatusTab === 'archived'),
  ];

  // Handle adding new student
  const handleAddStudent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudent.name || !newStudent.ra) {
      void appAlert('Nome e RA são obrigatórios!', { title: 'Campos Obrigatórios', tone: 'warning' });
      return;
    }

    const aeeProfile = buildAeeProfileFromValues({
      hasPei: newStudent.aeeHasPei,
      learningProfile: newStudent.aeeLearningProfile,
      adaptations: newStudent.aeeAdaptations,
      allergies: newStudent.aeeAllergies,
      medications: newStudent.aeeMedications,
      emergencyContact: newStudent.aeeEmergencyContact
    });

    const created: Student = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: newStudent.name,
      ra: newStudent.ra,
      turma: canonicalizeTurmaLabel(newStudent.turma || getDynamicTurmas(teacher, students)[0] || '6ºA'),
      schoolName: canonicalizeSchoolName(teacher?.school?.name) || teacher?.school?.name,
      birthDate: newStudent.birthDate || '2014-01-01',
      photoUrl: '',
      responsibles: [
        {
          name: newStudent.responsibleName || 'Responsável não cadastrado',
          relationship: newStudent.responsibleRelationship,
          phone: newStudent.responsiblePhone || '(11) 99999-9999',
          email: newStudent.responsibleEmail || undefined
        }
      ],
      specialNeeds: newStudent.specialNeeds.trim() || newStudent.aeeLearningProfile.trim() || undefined,
      aeeProfile,
      generalObservations: newStudent.generalObservations || undefined,
      metrics: { alura: 0, leiaSp: 0, tarefaSp: 0, matific: 0, speak: 0, redacaoPaulista: 0 },
      attendanceRate: 100,
      timeline: []
    };

    const updated = [created, ...students];
    setStudents(updated);
    setShowAddForm(false);
    setSelectedStudent(created);
    setNewStudent({
      name: '',
      ra: '',
      turma: getDynamicTurmas(teacher)[0] || '',
      birthDate: '',
      specialNeeds: '',
      aeeHasPei: false,
      aeeLearningProfile: '',
      aeeAdaptations: '',
      aeeAllergies: '',
      aeeMedications: '',
      aeeEmergencyContact: '',
      generalObservations: '',
      responsibleName: '',
      responsiblePhone: '',
      responsibleEmail: '',
      responsibleRelationship: 'Mãe'
    });
  };

  const handleStartSoftDelete = (eventId: string) => {
    const canDelete = teacher.role === 'coordenador' || 
                      teacher.role === 'diretor' || 
                      teacher.role === 'vice-diretor' || 
                      teacher.role === 'super-admin' || 
                      teacher.email === 'willian.arrepio@gmail.com';

    if (!canDelete) {
      handleAlertSeducProhibition();
      return;
    }

    setDeletingEventId(eventId);
    setDeleteReason('');
    setConfirmDeleteStep(1);
  };

  const confirmSoftDelete = (eventId: string, reason: string) => {
    if (!selectedStudent) return;
    if (reason.trim().length < 15) {
      void appAlert('A justificativa deve conter no mínimo 15 caracteres.', { title: 'Justificativa Insuficiente', tone: 'warning' });
      return;
    }

    const updatedTimeline = selectedStudent.timeline.map(event => {
      if (event.id === eventId) {
        return {
          ...event,
          deleted: true,
          deletedBy: teacher.name,
          deletedAt: new Date().toISOString(),
          deletedReason: reason
        };
      }
      return event;
    });

    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return { ...s, timeline: updatedTimeline };
      }
      return s;
    });

    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });
    setDeletingEventId(null);
    setDeleteReason('');

    recordAuditLog({
      action: 'delete_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Excluído registro de prontuário (Soft Delete) do aluno ${selectedStudent.name}. Justificativa: ${reason}`,
      schoolName: teacher.school.name
    });
  };

  const handleRestoreTimelineEvent = async (eventId: string) => {
    if (!selectedStudent) return;
    const confirmed = await appConfirm('Deseja reativar este registro de prontuário e torná-lo ativo novamente?', {
      title: 'Reativar Registro',
      tone: 'info',
      confirmLabel: 'Reativar',
    });
    if (!confirmed) return;

    const updatedTimeline = selectedStudent.timeline.map(event => {
      if (event.id === eventId) {
        // Clear deleted metadata
        return {
          ...event,
          deleted: false,
          deletedBy: undefined,
          deletedAt: undefined,
          deletedReason: undefined
        };
      }
      return event;
    });

    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return { ...s, timeline: updatedTimeline };
      }
      return s;
    });

    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });

    recordAuditLog({
      action: 'restore_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Reativado registro de prontuário anteriormente excluído do aluno ${selectedStudent.name}.`,
      schoolName: teacher.school.name
    });
    void appAlert('Registro reativado com sucesso!', { title: 'Registro Reativado', tone: 'success' });
  };

  const handleOpenPrintModalForEvent = (event: TimelineEvent) => {
    setSelectedPrintEvent(event);
    setShowPrintModal(true);
  };

  const openNativePrintTab = (elementId: string, docTitle: string) => {
    const sourceEl = document.getElementById(elementId);
    if (!sourceEl) {
      return triggerInDomA4Print(elementId, docTitle);
    }

    const clone = sourceEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.no-print').forEach((el) => el.remove());

    const headStylesHtml = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map((node) => node.outerHTML)
      .join('\n');

    const safeTitle = String(docTitle || 'Documento_Oficial')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    const standaloneHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  ${headStylesHtml}
  <style>
    @page { size: A4; margin: 12mm; }
    body { background: #f1f5f9 !important; color: #0f172a !important; padding: 20px; margin: 0; }
    .print-tab-toolbar {
      max-width: 780px;
      margin: 0 auto 14px;
      background: #0f172a;
      color: #fff;
      padding: 10px 16px;
      border-radius: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .print-tab-toolbar button {
      border: 0;
      border-radius: 8px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .print-tab-sheet { max-width: 780px; margin: 0 auto; }
    @media print {
      body { background: #fff !important; padding: 0 !important; }
      .print-tab-toolbar { display: none !important; }
      .print-tab-sheet { max-width: 100% !important; margin: 0 !important; }
      .print-tab-sheet > div { box-shadow: none !important; border: none !important; }
    }
  </style>
</head>
<body>
  <div class="print-tab-toolbar">
    <span style="font-size:13px;font-weight:700;">${safeTitle}</span>
    <div style="display:flex;gap:8px;">
      <button type="button" onclick="window.print()" style="background:#2563eb;color:#fff;">Imprimir / Salvar PDF</button>
      <button type="button" onclick="window.close()" style="background:#334155;color:#f8fafc;">Fechar Aba</button>
    </div>
  </div>
  <div class="print-tab-sheet">${clone.outerHTML}</div>
</body>
</html>`;

    return openHtmlInNewTabAndPrint(standaloneHtml, docTitle, elementId);
  };

  const handlePrintDocument = () => {
    if (!selectedPrintEvent || !selectedStudent) return;
    
    const nowStr = new Date().toISOString();
    const updatedPrintHistory = [
      ...(selectedPrintEvent.printHistory || []),
      { printedAt: nowStr, printedBy: teacher.name, version: 1 }
    ];
    
    const newStatus = 'impresso';
    const updatedEvent = {
      ...selectedPrintEvent,
      deliveryStatus: newStatus as any,
      printHistory: updatedPrintHistory
    };
    setSelectedPrintEvent(updatedEvent);
    
    const updatedTimeline = selectedStudent.timeline.map(ev => ev.id === selectedPrintEvent.id ? updatedEvent : ev);
    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return {
          ...s,
          timeline: updatedTimeline
        };
      }
      return s;
    });
    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });
    
    recordAuditLog({
      action: 'print_record',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Impresso documento de prontuário pedagógico oficial para o estudante ${selectedStudent.name}.`,
      schoolName: teacher.school.name
    });
    
    openNativePrintTab('printable-historic-document', `Prontuario_Oficial_${selectedStudent.ra || selectedStudent.name}`);
  };

  const handleGeneratePDF = () => {
    if (!selectedPrintEvent || !selectedStudent) return;
    
    const nowStr = new Date().toISOString();
    const updatedPrintHistory = [
      ...(selectedPrintEvent.printHistory || []),
      { printedAt: nowStr, printedBy: `${teacher.name} (Geração PDF)`, version: 1 }
    ];
    
    const newStatus = 'impresso';
    const updatedEvent = {
      ...selectedPrintEvent,
      deliveryStatus: newStatus as any,
      printHistory: updatedPrintHistory
    };
    setSelectedPrintEvent(updatedEvent);
    
    const updatedTimeline = selectedStudent.timeline.map(ev => ev.id === selectedPrintEvent.id ? updatedEvent : ev);
    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return {
          ...s,
          timeline: updatedTimeline
        };
      }
      return s;
    });
    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });
    
    recordAuditLog({
      action: 'generate_pdf',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Gerado PDF do prontuário pedagógico oficial para o estudante ${selectedStudent.name}.`,
      schoolName: teacher.school.name
    });
    
    openNativePrintTab('printable-historic-document', `Prontuario_Oficial_${selectedStudent.ra || selectedStudent.name}`);
  };

  const handleShareDocument = (method: 'whatsapp' | 'email' | 'clipboard') => {
    if (!selectedPrintEvent || !selectedStudent) return;
    
    const shareText = `*EduGestor IA - Prontuário Escolar Oficial de SGP*\n\n` +
      `Estudante: ${selectedStudent.name}\n` +
      `RA: ${selectedStudent.ra} | Turma: ${selectedStudent.turma}\n` +
      `Registro Pedagógico Oficial (${selectedPrintEvent.category}):\n` +
      `"${selectedPrintEvent.text}"\n\n` +
      `Emitido por: Prof(a). ${teacher.name} em ${new Date(selectedPrintEvent.createdAt || '').toLocaleString('pt-BR')}\n` +
      `Cód. Validação: ${selectedPrintEvent.id}`;
      
    if (method === 'clipboard') {
      navigator.clipboard.writeText(shareText);
      void appAlert('Texto de prontuário oficial copiado para a área de transferência!', { title: 'Copiado', tone: 'success' });
    } else if (method === 'whatsapp') {
      const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`;
      window.open(url, '_blank');
    } else if (method === 'email') {
      const mailto = `mailto:?subject=${encodeURIComponent(`Prontuário Oficial Permanente - ${selectedStudent.name}`)}&body=${encodeURIComponent(shareText)}`;
      window.open(mailto, '_blank');
    }
  };

  const handleUpdateDeliveryStatusInModal = (status: 'criado' | 'impresso' | 'assinado' | 'entregue') => {
    if (!selectedPrintEvent || !selectedStudent) return;
    
    const updatedEvent = {
      ...selectedPrintEvent,
      deliveryStatus: status
    };
    setSelectedPrintEvent(updatedEvent);
    
    const updatedTimeline = selectedStudent.timeline.map(ev => ev.id === selectedPrintEvent.id ? updatedEvent : ev);
    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return {
          ...s,
          timeline: updatedTimeline
        };
      }
      return s;
    });
    setStudents(updatedStudents);
    setSelectedStudent({ ...selectedStudent, timeline: updatedTimeline });
    
    recordAuditLog({
      action: 'update_delivery_status',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Atualizado status de entrega do prontuário para '${status}' (Estudante: ${selectedStudent.name}).`,
      schoolName: teacher.school.name
    });
  };

  const handleSaveStudentEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;

    if (!editStudentForm.name.trim() || !editStudentForm.ra.trim()) {
      void appAlert('Nome e RA são obrigatórios!', { title: 'Campos Obrigatórios', tone: 'warning' });
      return;
    }

    const updatedAeeProfile = buildAeeProfileFromValues({
      hasPei: editStudentForm.aeeHasPei,
      learningProfile: editStudentForm.aeeLearningProfile,
      adaptations: editStudentForm.aeeAdaptations,
      allergies: editStudentForm.aeeAllergies,
      medications: editStudentForm.aeeMedications,
      emergencyContact: editStudentForm.aeeEmergencyContact
    });

    const updatedStudent: Student = {
      ...selectedStudent,
      name: editStudentForm.name,
      ra: editStudentForm.ra,
      turma: canonicalizeTurmaLabel(editStudentForm.turma),
      birthDate: editStudentForm.birthDate,
      specialNeeds: editStudentForm.specialNeeds.trim() || editStudentForm.aeeLearningProfile.trim() || undefined,
      aeeProfile: updatedAeeProfile,
      generalObservations: editStudentForm.generalObservations ? editStudentForm.generalObservations : undefined,
      administrativeNotes: editStudentForm.administrativeNotes ? editStudentForm.administrativeNotes : undefined,
      responsibles: [
        {
          name: editStudentForm.responsibleName || 'Responsável não cadastrado',
          relationship: editStudentForm.responsibleRelationship,
          phone: editStudentForm.responsiblePhone || '(11) 99999-9999',
          email: editStudentForm.responsibleEmail || undefined
        }
      ]
    };

    const updatedStudents = students.map(s => {
      if (s.id === selectedStudent.id) {
        return updatedStudent;
      }
      return s;
    });

    setStudents(updatedStudents);
    setSelectedStudent(updatedStudent);
    setIsEditingStudent(false);

    recordAuditLog({
      action: 'edit_student_profile',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Editou dados cadastrais do aluno ${updatedStudent.name} (RA: ${updatedStudent.ra}, Turma: ${updatedStudent.turma}).`,
      schoolName: teacher.school.name
    });
    void appAlert('Dados cadastrais do estudante atualizados com sucesso!', { title: 'Cadastro Atualizado', tone: 'success' });
  };

  const handleSaveAeeQuick = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    const nextAee = buildAeeProfileFromValues(aeeQuickForm);
    const updatedStudent: Student = {
      ...selectedStudent,
      aeeProfile: nextAee,
      specialNeeds: aeeQuickForm.learningProfile?.trim() || selectedStudent.specialNeeds
    };
    setStudents(prev => prev.map(s => (s.id === selectedStudent.id ? updatedStudent : s)));
    setSelectedStudent(updatedStudent);
    setIsEditingAeeQuick(false);
    recordAuditLog({
      action: 'update_aee_profile',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Atualizou bloco estruturado de AEE/PEI e Cuidados de ${updatedStudent.name}.`,
      schoolName: teacher.school.name
    });
    setShowSuccessToast(`AEE e Cuidados de ${updatedStudent.name} salvos!`);
    setTimeout(() => setShowSuccessToast(null), 3500);
  };

  // Get color for categories
  const getCategoryBadgeClass = (category: EventCategory) => {
    switch (category) {
      case 'Comportamento':
        return 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 border border-blue-200 dark:border-blue-800';
      case 'Aprendizagem':
        return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800';
      case 'Ocorrência':
        return 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border border-rose-200 dark:border-rose-800';
      case 'Intervenção':
        return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800';
      case 'Contato Família':
        return 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800';
      case 'Reunião':
        return 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-400 border border-purple-200 dark:border-purple-800';
      case 'Conselho de Classe':
        return 'bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-950/40 dark:text-fuchsia-400 border border-fuchsia-200 dark:border-fuchsia-800';
      default:
        return 'bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-400 border border-slate-200 dark:border-slate-800';
    }
  };

  const renderIndividualEngagement = () => {
    if (!selectedStudent) return null;
    const grade = getStudentGrade(selectedStudent.turma);
    const platformsList = [
      { key: 'tarefaSp', label: 'Tarefas SP', unit: '%' },
      { key: 'matific', label: 'Matific', unit: '%' },
      { key: 'redacaoPaulista', label: 'Redação Paulista', unit: ' prod.' },
      { key: 'leiaSp', label: 'Leia SP', unit: ' livros' },
      { key: 'alura', label: 'Alura', unit: ' ativ.' },
      { key: 'speak', label: 'Speak', unit: '%' }
    ];

    // Extract history
    const historyRecords = selectedStudent.timeline.flatMap(event => {
      if (event.platformEngagement) {
        return event.platformEngagement.map(eng => ({
          ...eng,
          date: event.date,
          recordedBy: event.createdBy,
          discipline: event.discipline
        }));
      }
      return [];
    }).reverse(); // chronological order

    return (
      <div className="space-y-6 pt-2 animate-fade-in" id="individual-platform-engagement">
        <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200/60 dark:border-slate-800 text-xs">
          <p className="font-bold text-slate-800 dark:text-slate-200">Acompanhamento de Metas Governamentais (Farol)</p>
          <p className="text-slate-500 mt-1">Série: {grade}. Os faróis indicam se o estudante atingiu (Verde), está em acompanhamento (Amarelo), ou necessita de intervenções imediatas (Vermelho) conforme as metas pedagógicas estipuladas no sistema.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {platformsList.map(p => {
            const target = getPlatformMeta(grade, p.key);
            const currentVal = selectedStudent.metrics[p.key as keyof typeof selectedStudent.metrics] ?? 0;
            
            // Filter history for this specific platform
            const platformHistory = historyRecords.filter(h => h.platform === p.key);
            
            const status = getStatus(currentVal, target);
            let badgeColor = "bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/20 dark:text-rose-400 dark:border-rose-900";
            let badgeLabel = "Abaixo da Meta";
            if (status === 'green') {
              badgeColor = "bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900";
              badgeLabel = "Meta Atingida";
            } else if (status === 'yellow') {
              badgeColor = "bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900";
              badgeLabel = "Em Acompanhamento";
            }

            return (
              <div key={p.key} className="bg-slate-50/50 dark:bg-slate-900/20 border border-slate-200 dark:border-slate-750 p-4 rounded-xl space-y-3 shadow-xs">
                <div className="flex justify-between items-center pb-2 border-b border-slate-100 dark:border-slate-800">
                  <span className="font-bold text-slate-800 dark:text-slate-200 text-xs">{p.label}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${badgeColor}`}>
                    {badgeLabel}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs">
                  <div>
                    <p className="text-slate-400 text-[10px]">Resultado Atual</p>
                    <p className="text-base font-extrabold text-slate-800 dark:text-white font-mono">{currentVal}{p.unit}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-slate-400 text-[10px]">Meta da Série</p>
                    <p className="text-base font-extrabold text-slate-500 font-mono">{target}{p.unit}</p>
                  </div>
                </div>

                {/* Sparkline / Evolution Chart */}
                {platformHistory.length > 1 && (
                  <div className="h-20 pt-1 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-100 dark:border-slate-800">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={platformHistory.map(h => ({ data: h.date, valor: h.value }))}>
                        <RechartsTooltip contentStyle={{ fontSize: '9px', backgroundColor: '#1e293b', border: 'none', color: '#fff', borderRadius: '4px' }} />
                        <Line type="monotone" dataKey="valor" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {/* History registered by teachers */}
                <div className="space-y-1.5">
                  <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Histórico de Registros & Observações</p>
                  {platformHistory.length === 0 ? (
                    <p className="text-[10px] text-slate-400 italic">Nenhum registro histórico individual cadastrado.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-24 overflow-y-auto pr-1">
                      {platformHistory.map((h, i) => (
                        <div key={i} className="bg-white dark:bg-slate-800/80 border border-slate-100 dark:border-slate-800 p-2 rounded text-[10px] space-y-1">
                          <div className="flex justify-between font-semibold text-slate-400">
                            <span>{h.date}</span>
                            <span>Prof. {h.recordedBy}</span>
                          </div>
                          <p className="font-bold text-slate-700 dark:text-slate-300">
                            Resultado: {h.value}{p.unit}
                          </p>
                          {h.note && (
                            <p className="text-slate-500 italic bg-slate-50 dark:bg-slate-900 p-1.5 rounded">
                              "{h.note}"
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const handleArchiveStudent = (e: React.MouseEvent, studentId: string, studentName: string) => {
    e.stopPropagation();
    const st = students.find(s => s.id === studentId);
    setArchiveReasonInput('');
    setStudentToArchive({
      id: studentId,
      name: studentName,
      ra: st?.ra || '',
      turma: st?.turma
    });
  };

  const confirmStudentArchive = () => {
    if (!studentToArchive) return;

    const { id: studentId, name: studentName } = studentToArchive;
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.split('T')[0];
    const reasonText =
      archiveReasonInput.trim() ||
      'Movido para Arquivo Permanente mantendo todo o histórico preservado.';

    setStudents((prev) =>
      prev.map((s) => {
        if (s.id !== studentId) return s;
        const transferEntry = {
          id: `tr_arch_${Date.now()}_${studentId.slice(-6)}`,
          date: todayDate,
          type: 'transferencia_escola' as const,
          fromTurma: s.turma,
          justification: reasonText,
          processedBy: teacher.name,
          processedById: teacher.id,
        };
        return {
          ...s,
          status: 'archived',
          archivedAt: nowIso,
          archivedReason: reasonText,
          sedSituation: !s.sedSituation || s.sedSituation === 'Ativo' ? 'Arquivado' : s.sedSituation,
          updatedAt: nowIso,
          transferHistory: [transferEntry, ...(s.transferHistory || [])].slice(0, 50),
        };
      })
    );

    if (selectedStudent?.id === studentId) {
      setSelectedStudent(null);
    }

    recordAuditLog({
      action: 'archive_student',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Arquivou o prontuário do estudante ${studentName} (ID: ${studentId}) preservando o histórico no Arquivo Permanente. Motivo: ${reasonText}`,
      schoolName: teacher.school.name
    });

    setStudentToArchive(null);
    setArchiveReasonInput('');
    setShowSuccessToast(`Prontuário de "${studentName}" movido para Arquivo Permanente com histórico preservado.`);
    setTimeout(() => setShowSuccessToast(null), 4000);
  };

  return (
    <div className="space-y-6" id="alunos-view">
      {selectedStudent ? (
        // Detalhes do Aluno - Prontuário Completo
        <div className="space-y-6" id="prontuario-container">
          {/* Header de Navegação */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800" id="print-hide-header">
            <button 
              onClick={() => setSelectedStudent(null)}
              className="flex items-center space-x-2 text-sm text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer font-bold"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar para lista de alunos</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {canManageStudents && (
                <button
                  type="button"
                  onClick={() => setTransferModalStudent(selectedStudent)}
                  className={`font-medium text-xs md:text-sm px-3.5 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs ${
                    !isStudentActiveInTurma(selectedStudent)
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                  }`}
                  title="Remanejar turma ou transferir/arquivar na matriz escolar"
                >
                  {!isStudentActiveInTurma(selectedStudent) ? (
                    <>
                      <RotateCcw className="w-4 h-4" />
                      <span>Reativar Matrícula</span>
                    </>
                  ) : (
                    <>
                      <ArrowRightLeft className="w-4 h-4" />
                      <span>Movimentar / Transferir</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setWhatsAppTargetStudent(selectedStudent);
                  setWhatsAppTargetEvent(undefined);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-xs md:text-sm px-3.5 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
                title="Disparar comunicado oficial para o responsável via WhatsApp"
              >
                <MessageSquare className="w-4 h-4" />
                <span>WhatsApp Familiar</span>
              </button>

              <button
                type="button"
                onClick={() => setShowExportSedModal(true)}
                className="bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-medium text-xs md:text-sm px-3 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer"
                title="Exportar dados para SEDUC"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Exportar SED</span>
              </button>

              {isStudentActiveInTurma(selectedStudent) && (
                <button
                  onClick={() => onOpenFastObserve(selectedStudent)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs md:text-sm px-4 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
                  id="btn-fast-obs-inner"
                  title="Lançar registro diário ou ocorrência para este estudante"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Lançar Registro</span>
                </button>
              )}
              <PrintReportButton
                targetElementId="prontuario-container"
                reportTitle={`Prontuário - ${selectedStudent.name}`}
                student={selectedStudent}
                teacher={teacher}
                id="btn-print-prontuario"
                className="bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-medium text-xs md:text-sm px-4 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer"
                showText={true}
                buttonText="Imprimir Prontuário"
              />
            </div>
          </div>

          {/* Ficha Cadastral e Métricas */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" id="prontuario-detalhado">
            {isEditingStudent ? (
              /* FORM: Edit Student Profile */
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-6 space-y-5 shadow-sm">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700">
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center">
                    <Edit className="w-4 h-4 mr-1.5 text-blue-600" /> Editar Ficha do Aluno
                  </h3>
                  <button
                    onClick={() => setIsEditingStudent(false)}
                    className="text-slate-450 hover:text-slate-650 text-xs font-bold cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>

                <form onSubmit={handleSaveStudentEdit} className="space-y-4 text-xs">
                  {/* Basic Info Group */}
                  <div className="space-y-3">
                    <p className="font-extrabold text-[10px] uppercase tracking-wider text-slate-400">Identificação Básica</p>
                    
                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Nome Completo</label>
                      <input
                        type="text"
                        required
                        value={editStudentForm.name}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, name: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">R.A. do Aluno</label>
                        <input
                          type="text"
                          required
                          value={editStudentForm.ra}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, ra: e.target.value })}
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Turma Ativa</label>
                        <select
                          value={editStudentForm.turma}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, turma: e.target.value })}
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 cursor-pointer"
                        >
                          {getDynamicTurmas(teacher, students).map(t => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Data de Nascimento</label>
                      <input
                        type="date"
                        required
                        value={editStudentForm.birthDate}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, birthDate: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {/* Responsible contact info */}
                  <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-700">
                    <p className="font-extrabold text-[10px] uppercase tracking-wider text-slate-400">Responsável Legal</p>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Nome do Responsável</label>
                        <input
                          type="text"
                          required
                          value={editStudentForm.responsibleName}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, responsibleName: e.target.value })}
                          placeholder="Ex: Maria de Souza"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Parentesco</label>
                        <select
                          value={editStudentForm.responsibleRelationship}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, responsibleRelationship: e.target.value })}
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 cursor-pointer"
                        >
                          <option value="Mãe">Mãe</option>
                          <option value="Pai">Pai</option>
                          <option value="Avó">Avó</option>
                          <option value="Avô">Avô</option>
                          <option value="Tio(a)">Tio(a)</option>
                          <option value="Irmão/Irmã">Irmão/Irmã</option>
                          <option value="Outro">Outro</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Telefone / WhatsApp</label>
                        <input
                          type="text"
                          required
                          value={editStudentForm.responsiblePhone}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, responsiblePhone: e.target.value })}
                          placeholder="(11) 99999-9999"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">E-mail (Opcional)</label>
                        <input
                          type="email"
                          value={editStudentForm.responsibleEmail}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, responsibleEmail: e.target.value })}
                          placeholder="responsavel@email.com"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Special needs & observations */}
                  <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-700">
                    <p className="font-extrabold text-[10px] uppercase tracking-wider text-slate-400">Observações Pedagógicas, AEE & Cuidados</p>

                    <label className="flex items-center space-x-2 cursor-pointer bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 p-2 rounded-lg">
                      <input
                        type="checkbox"
                        checked={editStudentForm.aeeHasPei}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeHasPei: e.target.checked })}
                        className="rounded text-amber-600 focus:ring-amber-500"
                      />
                      <span className="font-bold text-amber-900 dark:text-amber-300">Possui PEI / AEE Ativo</span>
                    </label>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Perfil de Aprendizagem / AEE</label>
                      <input
                        type="text"
                        value={editStudentForm.aeeLearningProfile}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeLearningProfile: e.target.value })}
                        placeholder="Ex: TEA nível 1, TDAH, Dislexia..."
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Adaptações Curriculares / Recursos</label>
                      <textarea
                        value={editStudentForm.aeeAdaptations}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeAdaptations: e.target.value })}
                        placeholder="Ex: Tempo estendido, fonte ampliada, enunciados segmentados..."
                        className="w-full h-14 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 resize-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Alergias</label>
                        <input
                          type="text"
                          value={editStudentForm.aeeAllergies}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeAllergies: e.target.value })}
                          placeholder="Ex: Lactose, Amendoim"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-650 dark:text-slate-400">Medicações / Cuidados</label>
                        <input
                          type="text"
                          value={editStudentForm.aeeMedications}
                          onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeMedications: e.target.value })}
                          placeholder="Ex: Uso contínuo 14h"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Contato de Emergência</label>
                      <input
                        type="text"
                        value={editStudentForm.aeeEmergencyContact}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, aeeEmergencyContact: e.target.value })}
                        placeholder="Nome e telefone alternativo de urgência"
                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Resumo Geral AEE (Legado / Lista)</label>
                      <textarea
                        value={editStudentForm.specialNeeds}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, specialNeeds: e.target.value })}
                        placeholder="Ex: Transtorno do Espectro Autista (TEA), TDAH..."
                        className="w-full h-12 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 resize-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-650 dark:text-slate-400">Visão Geral Pedagógica</label>
                      <textarea
                        value={editStudentForm.generalObservations}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, generalObservations: e.target.value })}
                        placeholder="Comentários sobre rendimento..."
                        className="w-full h-14 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 resize-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-rose-600 dark:text-rose-400">Observações Administrativas (Restrito)</label>
                      <textarea
                        value={editStudentForm.administrativeNotes}
                        onChange={(e) => setEditStudentForm({ ...editStudentForm, administrativeNotes: e.target.value })}
                        placeholder="Anotações internas de auditoria corporativa..."
                        className="w-full h-14 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-750 p-2 rounded-lg focus:outline-hidden text-slate-800 dark:text-slate-100 resize-none font-medium"
                      />
                    </div>
                  </div>

                  <div className="flex space-x-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsEditingStudent(false)}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold py-2 rounded-lg transition-all cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 rounded-lg transition-all cursor-pointer shadow-xs"
                    >
                      Salvar Alterações
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              /* Esquerda: Identidade e Contatos */
              <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-6 space-y-6 shadow-sm">
                <div className="flex flex-col items-center text-center">
                  <StudentAvatar
                    student={selectedStudent}
                    size="xl"
                    editable={Boolean(onUpdateStudentPhoto)}
                    isSaving={savingStudentPhotoId === selectedStudent.id}
                    onUpdatePhoto={
                      onUpdateStudentPhoto
                        ? (dataUrl) => onUpdateStudentPhoto(selectedStudent, dataUrl)
                        : undefined
                    }
                    onRemovePhoto={
                      onRemoveStudentPhoto
                        ? () => onRemoveStudentPhoto(selectedStudent)
                        : undefined
                    }
                  />
                  {(() => {
                    const neon = getStudentNeonStatus(selectedStudent);
                    return (
                      <span
                        title={neon.description}
                        className={`mt-3 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${neon.badgeClassName}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${neon.dotClassName}`} />
                        <span>{neon.label}</span>
                      </span>
                    );
                  })()}
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-3 tracking-tight">{selectedStudent.name}</h2>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 mt-1">
                    {selectedStudent.callNumber !== undefined && (
                      <span className="bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-2.5 py-0.5 rounded-full font-mono tabular-nums text-xs font-bold">
                        Nº {String(selectedStudent.callNumber).padStart(2, '0')}
                      </span>
                    )}
                    <span className="bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2.5 py-0.5 rounded-full font-mono text-xs font-bold">
                      RA: {selectedStudent.ra}
                    </span>
                    <span className="bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400 px-2.5 py-0.5 rounded-full text-xs font-bold">
                      Turma {selectedStudent.turma}
                    </span>
                    {selectedStudent.sedSituation && selectedStudent.sedSituation !== 'Ativo' && (
                      <span className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 px-2.5 py-0.5 rounded-full text-xs font-bold border border-amber-300 dark:border-amber-800">
                        SED: {selectedStudent.sedSituation}
                      </span>
                    )}
                    {!isStudentActiveInTurma(selectedStudent) && (
                      <span className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 px-2.5 py-0.5 rounded-full text-xs font-bold border border-amber-300 dark:border-amber-800">
                        {selectedStudent.status === 'transferred_school' ? 'Transferido de Escola' : 'Arquivado · Fora da Turma'}
                      </span>
                    )}
                  </div>

                  {/* Alerta Automático de Risco de Evasão & Busca Ativa */}
                  {(() => {
                    const risk = calculateStudentDropoutRisk(selectedStudent);
                    if (risk.level === 'low') return null;
                    return (
                      <div
                        className={`w-full mt-3 p-3 rounded-xl border text-left text-xs space-y-1.5 ${
                          risk.level === 'high'
                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-bold">
                          <span className="flex items-center gap-1.5">
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>{risk.label}</span>
                          </span>
                          <span className="font-mono tabular-nums text-[11px]">{selectedStudent.attendanceRate}% freq.</span>
                        </div>
                        <ul className="space-y-0.5 text-[11px] opacity-90">
                          {risk.reasons.map((r, i) => (
                            <li key={i}>• {r}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}

                  {/* Detalhes de arquivamento institucional caso transferido */}
                  {!isStudentActiveInTurma(selectedStudent) && (
                    <div className="w-full mt-3 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-left text-xs space-y-1">
                      <div className="flex items-center space-x-1.5 font-bold text-amber-800 dark:text-amber-300">
                        <Archive className="w-3.5 h-3.5" />
                        <span>Arquivo Permanente da Matriz Escolar</span>
                      </div>
                      {selectedStudent.destinationSchool && (
                        <p className="text-amber-800 dark:text-amber-300/90 text-[11px]">
                          <strong>Destino:</strong> {selectedStudent.destinationSchool}
                        </p>
                      )}
                      {selectedStudent.archivedReason && (
                        <p className="text-amber-800 dark:text-amber-300/90 text-[11px]">
                          <strong>Motivo:</strong> {selectedStudent.archivedReason}
                        </p>
                      )}
                      {selectedStudent.archivedAt && (
                        <p className="text-amber-700 dark:text-amber-400 text-[10px]">
                          Arquivado em {new Date(selectedStudent.archivedAt).toLocaleDateString('pt-BR')}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Action buttons: Movimentar, Editar & Excluir (exclusivo da Gestão / Matriz) */}
                  {canManageStudents && (
                    <div className="flex flex-col gap-2 w-full mt-3.5">
                      <button
                        type="button"
                        onClick={() => setTransferModalStudent(selectedStudent)}
                        className={`w-full text-xs font-bold py-2 px-3 rounded-lg flex items-center justify-center space-x-1.5 transition-all cursor-pointer border ${
                          !isStudentActiveInTurma(selectedStudent)
                            ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600 shadow-xs'
                            : 'bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                        }`}
                      >
                        {!isStudentActiveInTurma(selectedStudent) ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reativar Matrícula do Aluno</span>
                          </>
                        ) : (
                          <>
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>Remanejar Turma / Transferir</span>
                          </>
                        )}
                      </button>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditStudentForm({
                              name: selectedStudent.name,
                              ra: selectedStudent.ra,
                              turma: selectedStudent.turma,
                              birthDate: selectedStudent.birthDate,
                              specialNeeds: selectedStudent.specialNeeds || '',
                              aeeHasPei: Boolean(selectedStudent.aeeProfile?.hasPei),
                              aeeLearningProfile: selectedStudent.aeeProfile?.learningProfile || selectedStudent.specialNeeds || '',
                              aeeAdaptations: selectedStudent.aeeProfile?.adaptations || '',
                              aeeAllergies: selectedStudent.aeeProfile?.allergies || '',
                              aeeMedications: selectedStudent.aeeProfile?.medications || '',
                              aeeEmergencyContact: selectedStudent.aeeProfile?.emergencyContact || '',
                              generalObservations: selectedStudent.generalObservations || '',
                              administrativeNotes: selectedStudent.administrativeNotes || '',
                              responsibleName: selectedStudent.responsibles[0]?.name || '',
                              responsiblePhone: selectedStudent.responsibles[0]?.phone || '',
                              responsibleEmail: selectedStudent.responsibles[0]?.email || '',
                              responsibleRelationship: selectedStudent.responsibles[0]?.relationship || 'Mãe'
                            });
                            setIsEditingStudent(true);
                          }}
                          className="flex-1 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold py-2 px-3 rounded-lg flex items-center justify-center space-x-1.5 transition-all cursor-pointer border border-slate-200 dark:border-slate-750"
                        >
                          <Edit className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          <span>Editar</span>
                        </button>
                        {isStudentActiveInTurma(selectedStudent) && (
                          <button
                            type="button"
                            onClick={() => {
                              setArchiveReasonInput('');
                              setStudentToArchive({
                                id: selectedStudent.id,
                                name: selectedStudent.name,
                                ra: selectedStudent.ra,
                                turma: selectedStudent.turma
                              });
                            }}
                            className="bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-xs font-bold py-2 px-3 rounded-lg flex items-center justify-center space-x-1.5 transition-all cursor-pointer border border-amber-200 dark:border-amber-900/50"
                            title="Mover prontuário para Arquivo Permanente mantendo o histórico"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Arquivar</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Status Plataformas Digitais (Seduc) - Simples e Direto */}
                <div className="bg-slate-50 dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px]">
                      Plataformas Digitais
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      selectedStudent.platformStatus === 'sim'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                        : selectedStudent.platformStatus === 'nao'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                    }`}>
                      {selectedStudent.platformStatus === 'sim' ? '🟢 Realizando' : selectedStudent.platformStatus === 'nao' ? '🔴 Não Realizando' : '🟡 Parcial'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Clique para alternar o status do estudante:
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleUpdateStudentPlatformStatus('sim')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center space-x-1 ${
                        selectedStudent.platformStatus === 'sim'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                      }`}
                      title="Estudante está realizando as atividades nas plataformas"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Realizando</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateStudentPlatformStatus('nao')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center space-x-1 ${
                        selectedStudent.platformStatus === 'nao'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                      }`}
                      title="Estudante não está realizando (abrirá ocorrência de busca ativa)"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Não Realiza</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateStudentPlatformStatus('parcial')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center space-x-1 ${
                        selectedStudent.platformStatus === 'parcial'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                      }`}
                      title="Estudante com pendências nas plataformas (abrirá ocorrência direcionada)"
                    >
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>Parcial</span>
                    </button>
                  </div>

                  {/* Lista de plataformas pendentes com botão de ação rápida */}
                  {selectedStudent.platformStatus !== 'sim' && selectedStudent.pendingPlatforms && selectedStudent.pendingPlatforms.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold text-amber-800 dark:text-amber-400 uppercase tracking-wider flex items-center">
                          <AlertTriangle className="w-3 h-3 mr-1 text-amber-600" />
                          Pendentes ({selectedStudent.pendingPlatforms.length}):
                        </span>
                        <button
                          type="button"
                          onClick={() => handleUpdateStudentPlatformStatus(selectedStudent.platformStatus || 'nao')}
                          className="text-[9px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          Atualizar Ocorrência
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedStudent.pendingPlatforms.map(p => {
                          const item = SEDUC_PLATFORMS_CATALOG.find(x => x.id === p);
                          return (
                            <span
                              key={p}
                              className="px-2 py-0.5 bg-white dark:bg-slate-800 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-md text-[10px] font-bold flex items-center space-x-1 shadow-2xs"
                            >
                              <span>{item?.icon || '⚠️'}</span>
                              <span>{item?.label || p}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Informações Básicas */}
                <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-700 text-xs">
                  <div>
                    <h3 className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] mb-2">Informações Básicas</h3>
                    <div className="space-y-2">
                      <div className="flex items-center text-slate-600 dark:text-slate-400">
                        <Calendar className="w-4 h-4 mr-2 text-slate-400" />
                        <span><strong>Nascimento:</strong> {selectedStudent.birthDate.split('-').reverse().join('/')}</span>
                      </div>
                      <div className="flex items-center text-slate-600 dark:text-slate-400">
                        <GraduationCap className="w-4 h-4 mr-2 text-slate-400" />
                        <span><strong>Presença:</strong> {selectedStudent.attendanceRate}% das aulas</span>
                      </div>
                      {selectedStudent.microsoftEmail && (
                        <div className="flex items-start text-slate-600 dark:text-slate-400 gap-2">
                          <Mail className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">E-mail Microsoft (SED)</span>
                            <span className="font-mono text-[11px] break-all select-all">{selectedStudent.microsoftEmail}</span>
                          </div>
                        </div>
                      )}
                      {selectedStudent.googleEmail && (
                        <div className="flex items-start text-slate-600 dark:text-slate-400 gap-2">
                          <Mail className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">E-mail Google (SED)</span>
                            <span className="font-mono text-[11px] break-all select-all">{selectedStudent.googleEmail}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] mb-2">Responsáveis</h3>
                    {selectedStudent.responsibles.map((resp, i) => (
                      <div key={i} className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded-lg space-y-1">
                        <div className="flex justify-between font-bold text-slate-800 dark:text-white">
                          <span>{resp.name}</span>
                          <span className="text-indigo-600 dark:text-indigo-400 text-[10px]">{resp.relationship}</span>
                        </div>
                        <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 mt-1">
                          <div className="flex items-center">
                            <Phone className="w-3 h-3 mr-1.5 text-slate-400" />
                            <span>{resp.phone}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setWhatsAppTargetStudent(selectedStudent);
                              setWhatsAppTargetEvent(undefined);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 px-2 py-0.5 rounded cursor-pointer transition-colors"
                            title="Disparar notificação no WhatsApp deste responsável"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>WhatsApp</span>
                          </button>
                        </div>
                        {resp.email && (
                          <div className="flex items-center text-slate-600 dark:text-slate-400">
                            <Mail className="w-3 h-3 mr-1.5 text-slate-400" />
                            <span className="truncate">{resp.email}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Bloco Estruturado Recolhível de AEE, PEI e Cuidados de Saúde */}
                  {(() => {
                    const aee = selectedStudent.aeeProfile;
                    const hasPei = Boolean(aee?.hasPei);
                    const learningProfile = aee?.learningProfile || selectedStudent.specialNeeds || '';
                    const adaptations = aee?.adaptations || '';
                    const allergies = aee?.allergies || '';
                    const medications = aee?.medications || '';
                    const emergencyContact = aee?.emergencyContact || '';

                    const summaryItems: string[] = [];
                    if (hasPei) summaryItems.push('PEI Ativo');
                    if (learningProfile) summaryItems.push(learningProfile);
                    if (allergies) summaryItems.push(`Alergia: ${allergies}`);
                    if (medications) summaryItems.push(`Medicação: ${medications}`);
                    if (emergencyContact) summaryItems.push(`Emergência: ${emergencyContact}`);

                    const hasAlerts = hasPei || Boolean(learningProfile || adaptations || allergies || medications || emergencyContact);

                    return (
                      <div
                        className={`rounded-xl border transition-colors ${
                          hasAlerts
                            ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900'
                            : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-750'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setIsAeeSectionOpen((prev) => !prev);
                            setIsEditingAeeQuick(false);
                          }}
                          className="w-full p-3 flex items-start justify-between gap-2 text-left cursor-pointer"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <HeartPulse
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  hasAlerts ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                                }`}
                              />
                              <span
                                className={`font-bold text-[11px] uppercase tracking-wider ${
                                  hasAlerts ? 'text-amber-900 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                AEE, PEI & Cuidados
                              </span>
                              {hasPei && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 text-[9px] font-extrabold">
                                  PEI
                                </span>
                              )}
                            </div>
                            <p
                              className={`text-[11px] leading-snug line-clamp-2 ${
                                hasAlerts ? 'text-amber-800 dark:text-amber-400 font-medium' : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {summaryItems.length > 0
                                ? summaryItems.join(' · ')
                                : adaptations
                                  ? `Adaptações: ${adaptations}`
                                  : 'Nenhum alerta AEE ou cuidado médico informado.'}
                            </p>
                          </div>
                          {isAeeSectionOpen ? (
                            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                          )}
                        </button>

                        {isAeeSectionOpen && (
                          <div className="px-3 pb-3 pt-2 border-t border-amber-200/60 dark:border-slate-700/70 space-y-2.5 text-[11px]">
                            {isEditingAeeQuick ? (
                              <form onSubmit={handleSaveAeeQuick} className="space-y-2">
                                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 dark:text-slate-200">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(aeeQuickForm.hasPei)}
                                    onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, hasPei: e.target.checked })}
                                    className="rounded text-amber-600"
                                  />
                                  <span>Possui PEI / AEE Ativo</span>
                                </label>
                                <input
                                  type="text"
                                  value={aeeQuickForm.learningProfile || ''}
                                  onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, learningProfile: e.target.value })}
                                  placeholder="Perfil / Necessidade (ex: TEA, TDAH, Baixa Visão)"
                                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 text-[11px] text-slate-800 dark:text-slate-100"
                                />
                                <textarea
                                  rows={2}
                                  value={aeeQuickForm.adaptations || ''}
                                  onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, adaptations: e.target.value })}
                                  placeholder="Adaptações em sala / provas..."
                                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 text-[11px] text-slate-800 dark:text-slate-100 resize-none"
                                />
                                <input
                                  type="text"
                                  value={aeeQuickForm.allergies || ''}
                                  onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, allergies: e.target.value })}
                                  placeholder="Alergias alimentares / medicamentosas"
                                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 text-[11px] text-slate-800 dark:text-slate-100"
                                />
                                <input
                                  type="text"
                                  value={aeeQuickForm.medications || ''}
                                  onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, medications: e.target.value })}
                                  placeholder="Medicações e cuidados de saúde"
                                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 text-[11px] text-slate-800 dark:text-slate-100"
                                />
                                <input
                                  type="text"
                                  value={aeeQuickForm.emergencyContact || ''}
                                  onChange={(e) => setAeeQuickForm({ ...aeeQuickForm, emergencyContact: e.target.value })}
                                  placeholder="Contato de emergência"
                                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 text-[11px] text-slate-800 dark:text-slate-100"
                                />
                                <div className="flex gap-1.5 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => setIsEditingAeeQuick(false)}
                                    className="flex-1 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    type="submit"
                                    className="flex-1 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                                  >
                                    Salvar
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <div className="space-y-1.5 text-slate-700 dark:text-slate-300">
                                  <p>
                                    <strong>PEI Ativo:</strong> {hasPei ? 'Sim' : 'Não informado'}
                                  </p>
                                  {learningProfile && (
                                    <p>
                                      <strong>Perfil / AEE:</strong> {learningProfile}
                                    </p>
                                  )}
                                  {adaptations && (
                                    <p>
                                      <strong>Adaptações Pedagógicas:</strong> {adaptations}
                                    </p>
                                  )}
                                  {allergies && (
                                    <p className="text-rose-700 dark:text-rose-300 font-semibold">
                                      <strong>Alergias:</strong> {allergies}
                                    </p>
                                  )}
                                  {medications && (
                                    <p>
                                      <strong>Medicações / Cuidados:</strong> {medications}
                                    </p>
                                  )}
                                  {emergencyContact && (
                                    <p>
                                      <strong>Contato de Emergência:</strong> {emergencyContact}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAeeQuickForm({
                                      hasPei,
                                      learningProfile,
                                      adaptations,
                                      allergies,
                                      medications,
                                      emergencyContact
                                    });
                                    setIsEditingAeeQuick(true);
                                  }}
                                  className="w-full py-1.5 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300/70 dark:border-slate-700 text-amber-800 dark:text-amber-300 font-bold hover:bg-amber-100/60 dark:hover:bg-slate-700 transition-colors cursor-pointer flex items-center justify-center gap-1"
                                >
                                  <Edit className="w-3 h-3" />
                                  <span>Atualizar AEE e Cuidados</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {selectedStudent.generalObservations && (
                    <div>
                      <h3 className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] mb-1">Visão Geral Pedagógica</h3>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed italic">
                        "{selectedStudent.generalObservations}"
                      </p>
                    </div>
                  )}

                  {selectedStudent.administrativeNotes && (
                    <div className="p-3 bg-rose-50/45 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-900 rounded-lg">
                      <h4 className="font-bold text-rose-800 dark:text-rose-450 flex items-center mb-1 text-[11px]">
                        🔒 Observações Administrativas (Restrito)
                      </h4>
                      <p className="text-slate-700 dark:text-slate-350 leading-relaxed font-medium">
                        {selectedStudent.administrativeNotes}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Direita: Linha do Tempo, Engajamento e Parecer Bimestral */}
            <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-4 sm:p-6 space-y-5 shadow-sm flex flex-col justify-between animate-fade-in" id="prontuario-linha-tempo">
              <div>
                {/* Detail View Sub-Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-3 mb-4 border-b border-slate-200 dark:border-slate-700 no-print">
                  <button
                    type="button"
                    onClick={() => setActiveDetailTab('timeline')}
                    className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                      activeDetailTab === 'timeline'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    Linha do Tempo ({selectedStudent.timeline.filter((e) => !e.deleted).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveDetailTab('parecer')}
                    className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer ${
                      activeDetailTab === 'parecer'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Parecer Bimestral & PDF</span>
                  </button>
                </div>

                {activeDetailTab === 'engagement' ? (
                  renderIndividualEngagement()
                ) : activeDetailTab === 'parecer' ? (
                  <ParecerBimestralPanel
                    student={selectedStudent}
                    teacher={teacher}
                    onRegisterInTimeline={(newEvent) => {
                      const updatedTimeline = [newEvent, ...(selectedStudent.timeline || [])];
                      const updatedStudent: Student = { ...selectedStudent, timeline: updatedTimeline };
                      setStudents((prev) => prev.map((s) => (s.id === selectedStudent.id ? updatedStudent : s)));
                      setSelectedStudent(updatedStudent);
                      recordAuditLog({
                        action: 'create_parecer',
                        userId: teacher.id,
                        userName: teacher.name,
                        userRole: teacher.role,
                        details: `Parecer Bimestral (${newEvent.bimester}) registrado no prontuário de ${selectedStudent.name}.`,
                        schoolName: teacher.school.name
                      });
                    }}
                  />
                ) : (
                  <>
                {/* Header do Histórico Unificado com Ações Rápidas */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-700">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
                      <FileText className="w-5 h-5 mr-1.5 text-blue-600 dark:text-blue-400" /> Histórico Unificado do Estudante
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Registros diários, ocorrências, busca ativa e pareceres organizados cronologicamente.
                    </p>
                  </div>

                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => setShowDirectAddModal(true)}
                      className="min-h-[40px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer"
                      id="btn-direct-add-event"
                    >
                      <Plus className="w-4 h-4" />
                      <span>+ Lançamento</span>
                    </button>

                    <button
                      onClick={handleSynthesizeTimeline}
                      disabled={loadingSmart || selectedStudent.timeline.length === 0}
                      className="min-h-[40px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold px-3 py-2 rounded-xl flex items-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                      title="Síntese pedagógica do histórico com IA"
                    >
                      {loadingSmart ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      )}
                      <span className="hidden sm:inline">Síntese IA</span>
                    </button>
                  </div>
                </div>

                {/* Filtros Avançados do Histórico: Tipo, Bimestre, Tags e Busca */}
                {(() => {
                  const activeBase = selectedStudent.timeline.filter((e) => !e.deleted);
                  const total = activeBase.length;
                  const countDiarios = activeBase.filter(e => e.eventType === 'registro_diario' || (!e.eventType && e.category !== 'Ocorrência' && e.category !== 'Conselho de Classe')).length;
                  const countOcorrencias = activeBase.filter(e => e.eventType === 'ocorrencia' || e.category === 'Ocorrência').length;
                  const countBuscaAtiva = activeBase.filter(e => isAbsenceOrBuscaAtivaEvent(e)).length;
                  const countParecer = activeBase.filter(e => e.category === 'Conselho de Classe' || e.tags?.includes('#ParecerBimestral')).length;

                  const hasActiveFilters =
                    timelineFilter !== 'todos' ||
                    timelineBimesterFilter !== 'todos' ||
                    timelineTagFilter !== 'todos' ||
                    timelineSearch.trim().length > 0;

                  return (
                    <div className="space-y-3 pt-3 no-print">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-slate-100 dark:bg-slate-900 p-1 rounded-xl">
                          {[
                            { id: 'todos', label: `Todos (${total})` },
                            { id: 'registro_diario', label: `Diários (${countDiarios})` },
                            { id: 'ocorrencia', label: `Ocorrências (${countOcorrencias})` },
                            { id: 'busca_ativa', label: `Busca Ativa (${countBuscaAtiva})` },
                            { id: 'parecer', label: `Pareceres (${countParecer})` }
                          ].map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setTimelineFilter(tab.id as any)}
                              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer ${
                                timelineFilter === tab.id
                                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            value={timelineBimesterFilter}
                            onChange={(e) => setTimelineBimesterFilter(e.target.value)}
                            className="min-h-[38px] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <option value="todos">Todos os bimestres</option>
                            {BIMESTERS.map((b) => (
                              <option key={b} value={b}>{b}</option>
                            ))}
                          </select>

                          <div className="relative flex-1 sm:flex-none">
                            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              placeholder="Buscar..."
                              value={timelineSearch}
                              onChange={(e) => setTimelineSearch(e.target.value)}
                              className="min-h-[38px] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500 w-full sm:w-44"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Quick Tag Filter Strip */}
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 shrink-0 flex items-center gap-1 mr-1">
                          <Tag className="w-3 h-3" /> Tags:
                        </span>
                        <button
                          type="button"
                          onClick={() => setTimelineTagFilter('todos')}
                          className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold shrink-0 border cursor-pointer transition-colors ${
                            timelineTagFilter === 'todos'
                              ? 'bg-slate-800 text-white border-slate-800 dark:bg-slate-100 dark:text-slate-900'
                              : 'bg-slate-50 dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          Todas
                        </button>
                        {PEDAGOGICAL_TAGS.map((tag) => {
                          const active = timelineTagFilter === tag.id;
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              onClick={() => setTimelineTagFilter(active ? 'todos' : tag.id)}
                              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold shrink-0 border cursor-pointer transition-colors ${
                                active
                                  ? getTagToneClasses(tag.id) + ' ring-1 ring-blue-500/30'
                                  : 'bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {tag.label}
                            </button>
                          );
                        })}

                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={() => {
                              setTimelineFilter('todos');
                              setTimelineBimesterFilter('todos');
                              setTimelineTagFilter('todos');
                              setTimelineSearch('');
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline shrink-0 cursor-pointer"
                          >
                            Limpar filtros
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                    {/* Linha do Tempo Inteligente Synthetic Panel */}
                    {smartSummaries[selectedStudent.id] && (
                      <div className="mt-4 bg-indigo-50/45 dark:bg-indigo-950/20 border border-indigo-100/40 dark:border-indigo-900/40 p-4 rounded-xl space-y-3 shadow-xs">
                        <div className="flex justify-between items-center pb-2 border-b border-indigo-100/50 dark:border-indigo-900/30">
                          <div className="flex items-center space-x-1.5">
                            <Sparkles className="w-4 h-4 text-indigo-500" />
                            <span className="text-xs font-extrabold text-indigo-900 dark:text-indigo-300 uppercase tracking-wider">Linha do Tempo Inteligente (IA)</span>
                          </div>
                          <span className="text-[9px] text-indigo-500 dark:text-indigo-400 font-mono">Atualizado: {smartSummaries[selectedStudent.id].generatedAt}</span>
                        </div>

                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed italic">
                          "{smartSummaries[selectedStudent.id].overview}"
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-[11px]">
                          <div className="space-y-1 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                            <p className="font-extrabold text-indigo-800 dark:text-indigo-400 uppercase text-[9px] tracking-wider">Aprendizagem & Cognitivo</p>
                            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{smartSummaries[selectedStudent.id].academicProgress}</p>
                          </div>
                          <div className="space-y-1 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                            <p className="font-extrabold text-indigo-800 dark:text-indigo-400 uppercase text-[9px] tracking-wider">Comportamental & Socioemocional</p>
                            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{smartSummaries[selectedStudent.id].behavioralPatterns}</p>
                          </div>
                        </div>

                        <div className="bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 text-[11px] space-y-1">
                          <p className="font-extrabold text-indigo-800 dark:text-indigo-400 uppercase text-[9px] tracking-wider">Problemas Sistemáticos & Evidências</p>
                          <p className="text-slate-600 dark:text-slate-400 leading-relaxed font-medium mb-1">{smartSummaries[selectedStudent.id].recurrentIssues}</p>
                          <p className="text-[10px] text-indigo-600 dark:text-indigo-400 italic bg-slate-50 dark:bg-slate-950 p-1.5 rounded-md"><strong>Fundamentação por Prontuário:</strong> {smartSummaries[selectedStudent.id].evidenceGrounding}</p>
                        </div>

                        <div className="space-y-1 bg-indigo-500/5 dark:bg-indigo-500/10 p-3 rounded-lg border border-indigo-500/10 text-[11px]">
                          <p className="font-extrabold text-indigo-900 dark:text-indigo-300 uppercase text-[9px] tracking-wider">Plano de Ações Pedagógicas Integradas</p>
                          <ul className="list-disc list-inside pl-1 space-y-1 text-slate-700 dark:text-slate-300">
                            {smartSummaries[selectedStudent.id].recommendedInterventions?.map((item: string, idx: number) => (
                              <li key={idx} className="leading-relaxed">{item}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}

                    {smartError && (
                      <div className="mt-2 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-3 rounded-lg text-xs text-rose-700 dark:text-rose-300 flex items-center space-x-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{smartError}</span>
                      </div>
                    )}

                    <div className="space-y-6 mt-6 max-h-[540px] overflow-y-auto pr-2 relative before:absolute before:left-3 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-100 dark:before:bg-slate-700">
                      {(() => {
                        const canDelete = teacher.role === 'coordenador' || 
                                          teacher.role === 'diretor' || 
                                          teacher.role === 'vice-diretor' || 
                                          teacher.role === 'super-admin' || 
                                          teacher.email === 'willian.arrepio@gmail.com';
                        
                        const baseTimeline = selectedStudent.timeline.filter(e => !e.deleted || canDelete);
                        
                        const visibleTimeline = baseTimeline.filter(e => {
                          if (timelineFilter === 'registro_diario') {
                            const isDiario = e.eventType === 'registro_diario' || (!e.eventType && e.category !== 'Ocorrência' && e.category !== 'Conselho de Classe');
                            if (!isDiario) return false;
                          } else if (timelineFilter === 'ocorrencia') {
                            const isOcc = e.eventType === 'ocorrencia' || e.category === 'Ocorrência';
                            if (!isOcc) return false;
                          } else if (timelineFilter === 'busca_ativa') {
                            if (!isAbsenceOrBuscaAtivaEvent(e)) return false;
                          } else if (timelineFilter === 'parecer') {
                            const isPar = e.category === 'Conselho de Classe' || e.tags?.includes('#ParecerBimestral');
                            if (!isPar) return false;
                          }

                          if (timelineBimesterFilter !== 'todos') {
                            const evBim = e.bimester || inferBimesterFromDate(e.date);
                            if (evBim !== timelineBimesterFilter) return false;
                          }

                          if (timelineTagFilter !== 'todos') {
                            const hasTag = (e.tags || []).some(
                              (t) => t.toLowerCase() === timelineTagFilter.toLowerCase()
                            );
                            if (!hasTag) return false;
                          }

                          if (timelineSearch.trim()) {
                            const q = timelineSearch.toLowerCase();
                            const matchText = (e.text || '').toLowerCase().includes(q);
                            const matchDisc = (e.discipline || '').toLowerCase().includes(q);
                            const matchAuthor = (e.createdBy || '').toLowerCase().includes(q);
                            const matchDate = (e.date || '').includes(q);
                            const matchTags = (e.tags || []).some((t) => t.toLowerCase().includes(q));
                            if (!matchText && !matchDisc && !matchAuthor && !matchDate && !matchTags) return false;
                          }
                          return true;
                        });

                        if (visibleTimeline.length === 0) {
                          return (
                            <div className="text-center py-10 bg-slate-50 dark:bg-slate-900/40 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 text-xs">
                              <p className="font-semibold">Nenhum lançamento encontrado com os filtros atuais.</p>
                              <button 
                                onClick={() => setShowDirectAddModal(true)}
                                className="mt-3 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer inline-flex items-center space-x-1.5 transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Acrescentar Novo Registro</span>
                              </button>
                            </div>
                          );
                        }

                        return visibleTimeline.map((event) => {
                          const isDeveloper = teacher.email === 'willian.arrepio@gmail.com';
                          const isAuthor = event.createdById === teacher.id;
                          const hasEditPermission = 
                            teacher.role === 'coordenador' || 
                            teacher.role === 'diretor' || 
                            teacher.role === 'vice-diretor' || 
                            teacher.role === 'admin-geral' || 
                            isAuthor ||
                            isDeveloper;

                          return (
                            <div key={event.id} className="relative pl-8 group animate-fade-in" id={`event-${event.id}`}>
                              {/* Dot */}
                              <div className={`absolute left-[7px] top-1.5 w-3 h-3 rounded-full border-2 border-white dark:border-slate-800 z-10 group-hover:scale-125 transition-transform ${event.deleted ? 'bg-rose-500' : 'bg-indigo-500'}`}></div>

                              {event.deleted ? (
                                /* Soft-Deleted Display for Authorized Roles */
                                <div className="space-y-2 p-4 bg-rose-50/50 dark:bg-rose-950/15 border border-rose-150/45 dark:border-rose-900/30 rounded-lg relative">
                                  <div className="absolute top-3 right-3">
                                    <button
                                      onClick={() => handleRestoreTimelineEvent(event.id)}
                                      className="bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/55 dark:hover:bg-rose-900 text-rose-850 dark:text-rose-200 text-[10px] font-bold px-2.5 py-1 rounded-md transition-colors cursor-pointer flex items-center space-x-1 border border-rose-200/50 dark:border-rose-900/30"
                                      title="Reativar registro de prontuário"
                                    >
                                      <RefreshCw className="w-3 h-3 animate-spin-reverse" />
                                      <span>Reativar Registro</span>
                                    </button>
                                  </div>

                                  <div className="flex flex-wrap gap-2 items-center text-[10px]">
                                    <span className="bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-300 px-2 py-0.5 rounded font-bold uppercase tracking-wider">
                                      Registro Excluído (Soft-Delete)
                                    </span>
                                    <span className="text-slate-400 dark:text-slate-550 font-mono">
                                      Excluído em: {new Date(event.deletedAt || '').toLocaleString('pt-BR')}
                                    </span>
                                    <span className="text-slate-400 dark:text-slate-550 italic">Por: {event.deletedBy}</span>
                                  </div>

                                  <div className="text-xs text-rose-800 dark:text-rose-300 font-medium bg-rose-50 dark:bg-rose-950/20 p-2.5 rounded-md border border-rose-100/40 dark:border-rose-900/10">
                                    <strong>Justificativa Pedagógica/Técnica de Exclusão:</strong>
                                    <p className="mt-1 font-semibold italic">"{event.deletedReason}"</p>
                                  </div>

                                  <div className="opacity-50 text-[11px] text-slate-500 dark:text-slate-450 pt-2 border-t border-dashed border-rose-200/40 dark:border-rose-900/20">
                                    <p className="font-bold">Conteúdo Original:</p>
                                    <p className="mt-0.5">"{event.text}"</p>
                                    <p className="text-[10px] mt-1">Autor: {event.createdBy} • Data: {event.date.split('-').reverse().join('/')}</p>
                                  </div>
                                </div>
                              ) : deletingEventId === event.id ? (
                                /* 2-Step Soft Delete Form Container */
                                <div className="space-y-3 p-4 bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900 rounded-lg">
                                  {confirmDeleteStep === 1 ? (
                                    <div className="space-y-3">
                                      <h4 className="text-xs font-extrabold text-rose-750 dark:text-rose-400 uppercase tracking-wider flex items-center">
                                        ⚠️ CONFIRMAÇÃO DE EXCLUSÃO (Passo 1 de 2)
                                      </h4>
                                      <p className="text-[11px] text-slate-700 dark:text-slate-350 leading-relaxed font-semibold">
                                        De acordo com as diretrizes de integridade da SEDUC-SP e a LDB, registros permanentes de prontuários não são apagados fisicamente. Esta ação marcará o documento como "Excluído" (Soft Delete), ocultando-o de professores comuns e mantendo o histórico nos registros de auditoria escolar.
                                      </p>
                                      <div className="flex space-x-2 pt-1">
                                        <button
                                          type="button"
                                          onClick={() => setDeletingEventId(null)}
                                          className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold px-3 py-1.5 rounded-md cursor-pointer"
                                        >
                                          Cancelar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteStep(2)}
                                          className="bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold px-3 py-1.5 rounded-md cursor-pointer"
                                        >
                                          Prosseguir para Justificativa
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="space-y-3">
                                      <h4 className="text-xs font-extrabold text-rose-750 dark:text-rose-400 uppercase tracking-wider flex items-center">
                                        ⚠️ REGISTRO DE JUSTIFICATIVA (Passo 2 de 2)
                                      </h4>
                                      <div className="space-y-1.5">
                                        <label className="text-[10px] font-bold text-slate-600 dark:text-slate-400">
                                          Informe o motivo pedagógico ou técnico para a exclusão deste registro (Mínimo 15 caracteres):
                                        </label>
                                        <textarea
                                          value={deleteReason}
                                          onChange={(e) => setDeleteReason(e.target.value)}
                                          placeholder="Ex: Registro inserido na pasta do aluno incorreto por equívoco de digitação..."
                                          className="w-full h-20 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 p-2 rounded-lg border border-rose-200 dark:border-rose-900 text-xs focus:outline-hidden resize-none font-medium"
                                        />
                                        <p className="text-[9px] text-slate-400">
                                          {deleteReason.length < 15 ? (
                                            <span className="text-rose-500">Mínimo necessário: mais {15 - deleteReason.length} caracteres</span>
                                          ) : (
                                            <span className="text-emerald-500 font-bold">✓ Justificativa válida</span>
                                          )}
                                        </p>
                                      </div>
                                      <div className="flex space-x-2 pt-1">
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteStep(1)}
                                          className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold px-3 py-1.5 rounded-md cursor-pointer"
                                        >
                                          Voltar
                                        </button>
                                        <button
                                          type="button"
                                          disabled={deleteReason.trim().length < 15}
                                          onClick={() => confirmSoftDelete(event.id, deleteReason)}
                                          className="bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                          Confirmar Exclusão Segura
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                /* Standard Event Rendering Card */
                                <div className="space-y-2 p-4 bg-slate-50 dark:bg-slate-900 rounded-lg hover:shadow-xs transition-all relative">
                                  {/* Actions overlay */}
                                  <div className="absolute top-3 right-3 flex items-center space-x-1">
                                    {hasEditPermission ? (
                                      <button
                                        onClick={() => handleStartEditing(event)}
                                        className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-1 rounded transition-colors cursor-pointer"
                                        title="Retificar Registro (Editar)"
                                      >
                                        <Edit className="w-3.5 h-3.5" />
                                      </button>
                                    ) : (
                                      <div className="text-slate-300 dark:text-slate-700 p-1" title="Somente autor ou coordenação podem retificar">
                                        <Lock className="w-3.5 h-3.5" />
                                      </div>
                                    )}

                                    <button 
                                      onClick={() => handleOpenPrintModalForEvent(event)}
                                      className="text-slate-400 hover:text-emerald-500 dark:hover:text-emerald-400 p-1 transition-colors rounded cursor-pointer"
                                      title="Visualizar, Imprimir ou Gerar PDF Oficial"
                                    >
                                      <Printer className="w-3.5 h-3.5" />
                                    </button>

                                    <button 
                                      onClick={() => {
                                        setWhatsAppTargetStudent(selectedStudent);
                                        setWhatsAppTargetEvent(event);
                                      }}
                                      className="text-slate-400 hover:text-emerald-500 dark:hover:text-emerald-400 p-1 transition-colors rounded cursor-pointer"
                                      title="Notificar Responsável via WhatsApp sobre este registro"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                    </button>

                                    <button 
                                      onClick={() => handleStartSoftDelete(event.id)}
                                      className="text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 p-1 transition-colors rounded cursor-pointer"
                                      title="Exclusão de Prontuário (Soft-Delete com Justificativa)"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  {editingEventId === event.id ? (
                                    /* Inline Editing Mode */
                                    <div className="space-y-3 p-1">
                                      <p className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center">
                                        <Edit className="w-3 h-3 mr-1" /> Retificar Registro Oficial
                                      </p>

                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <div className="space-y-0.5">
                                          <label className="text-[10px] font-bold text-slate-500 dark:text-slate-450">Categoria</label>
                                          <select
                                            value={editEventCategory}
                                            onChange={(e) => setEditEventCategory(e.target.value as EventCategory)}
                                            className="w-full bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs focus:outline-hidden cursor-pointer"
                                          >
                                            <option value="Comportamento">Comportamento</option>
                                            <option value="Aprendizagem">Aprendizagem</option>
                                            <option value="Ocorrência">Ocorrência</option>
                                            <option value="Intervenção">Intervenção</option>
                                            <option value="Contato Família">Contato Família</option>
                                            <option value="Tutoria">Tutoria</option>
                                            <option value="Projeto de Vida">Projeto de Vida</option>
                                            <option value="Tecnologia">Tecnologia</option>
                                            <option value="Reunião">Reunião</option>
                                            <option value="Conselho de Classe">Conselho de Classe</option>
                                          </select>
                                        </div>
                                        <div className="space-y-0.5">
                                          <label className="text-[10px] font-bold text-slate-500 dark:text-slate-450">Disciplina</label>
                                          <input
                                            type="text"
                                            value={editEventDiscipline}
                                            onChange={(e) => setEditEventDiscipline(e.target.value)}
                                            placeholder="Ex: Matemática"
                                            className="w-full bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs focus:outline-hidden"
                                          />
                                        </div>
                                      </div>

                                      <div className="space-y-0.5">
                                        <label className="text-[10px] font-bold text-slate-500 dark:text-slate-450">Texto Corrigido</label>
                                        <textarea
                                          value={editEventText}
                                          onChange={(e) => setEditEventText(e.target.value)}
                                          className="w-full h-24 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 p-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs focus:outline-hidden"
                                        />
                                      </div>

                                      <div className="flex space-x-2 justify-end pt-1">
                                        <button
                                          type="button"
                                          onClick={() => setEditingEventId(null)}
                                          className="bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                                        >
                                          Cancelar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleSaveRectification(event.id)}
                                          className="bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                                        >
                                          Salvar Retificação
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    /* Standard Display Mode */
                                    <>
                                      <div className="flex flex-wrap gap-x-2 gap-y-1 items-center text-[11px] pr-20">
                                        <span
                                          className={`font-bold uppercase tracking-wider text-[10px] ${
                                            event.category === 'Conselho de Classe'
                                              ? 'text-indigo-700 dark:text-indigo-300'
                                              : event.eventType === 'ocorrencia' || event.category === 'Ocorrência'
                                                ? 'text-amber-700 dark:text-amber-300'
                                                : 'text-blue-700 dark:text-blue-300'
                                          }`}
                                        >
                                          {event.category === 'Conselho de Classe'
                                            ? 'Parecer Bimestral'
                                            : event.eventType === 'ocorrencia' || event.category === 'Ocorrência'
                                              ? 'Ocorrência'
                                              : 'Registro Diário'}
                                        </span>
                                        <span className="text-slate-300 dark:text-slate-700">·</span>
                                        <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                          {event.date.split('-').reverse().join('/')}
                                          {event.time ? ` ${event.time}` : ''}
                                        </span>
                                        {(event.bimester || inferBimesterFromDate(event.date)) && (
                                          <>
                                            <span className="text-slate-300 dark:text-slate-700">·</span>
                                            <span className="text-slate-500 dark:text-slate-400 font-medium">
                                              {event.bimester || inferBimesterFromDate(event.date)}
                                            </span>
                                          </>
                                        )}
                                        {event.discipline && (
                                          <>
                                            <span className="text-slate-300 dark:text-slate-700">·</span>
                                            <span className="text-slate-600 dark:text-slate-300 font-semibold">
                                              {event.discipline}
                                            </span>
                                          </>
                                        )}
                                        {event.createdBy && (
                                          <>
                                            <span className="text-slate-300 dark:text-slate-700">·</span>
                                            <span className="text-slate-400 dark:text-slate-500">
                                              {event.createdBy}
                                            </span>
                                          </>
                                        )}
                                      </div>

                                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                                        {event.text}
                                      </p>

                                      {event.tags && event.tags.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                                          {event.tags.map((tag, tIdx) => (
                                            <button
                                              key={tIdx}
                                              type="button"
                                              onClick={() => setTimelineTagFilter(tag)}
                                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-opacity hover:opacity-80 ${getTagToneClasses(tag)}`}
                                              title={`Filtrar linha do tempo por ${tag}`}
                                            >
                                              {tag}
                                            </button>
                                          ))}
                                        </div>
                                      )}

                                      {/* Original Text comparison */}
                                      {event.originalText && (
                                        <div className="text-[11px] text-slate-500 bg-white dark:bg-slate-850 p-2 rounded border border-slate-100 dark:border-slate-800/80 space-y-0.5">
                                          <span className="text-[9px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Anotação rápida original:</span>
                                          <p className="italic">"{event.originalText}"</p>
                                        </div>
                                      )}

                                      {/* Attachments */}
                                      {event.attachments && event.attachments.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/40 dark:border-slate-800/40 mt-1">
                                          {event.attachments.map((file, idx) => (
                                            <button
                                              key={idx}
                                              onClick={() => {
                                                void appAlert(`Anexo nominal registrado no histórico: ${file}\nPara fotos e áudios capturados pelo dispositivo, utilize os cartões de mídia offline logo abaixo.`, { title: 'Anexo do Registro', tone: 'info' });
                                              }}
                                              className="flex items-center space-x-1 bg-white dark:bg-slate-850 text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 text-[10px] px-2 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-800/80 transition-all cursor-pointer"
                                            >
                                              <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
                                              <span className="truncate max-w-[120px] font-medium">{file}</span>
                                              <Download className="w-2.5 h-2.5 opacity-60" />
                                            </button>
                                          ))}
                                        </div>
                                      )}

                                      <MediaRefsViewer mediaRefs={event.mediaRefs} compact />

                                      {/* Extra info collapsible style */}
                                      {(event.pedagogicalJustification || (event.suggestedInterventions && event.suggestedInterventions.length > 0)) && (
                                        <div className="pt-2 border-t border-slate-200/50 dark:border-slate-800/50 space-y-2 text-[11px]">
                                          {event.pedagogicalJustification && (
                                            <p className="text-slate-600 dark:text-slate-400 flex items-start">
                                              <Scale className="w-3.5 h-3.5 mr-1.5 text-slate-400 shrink-0 mt-0.5" />
                                              <span><strong>Justificativa Pedagógica:</strong> {event.pedagogicalJustification}</span>
                                            </p>
                                          )}
                                          {event.suggestedInterventions && event.suggestedInterventions.length > 0 && (
                                            <div className="text-slate-600 dark:text-slate-400 flex items-start">
                                              <BrainCircuit className="w-3.5 h-3.5 mr-1.5 text-indigo-500 shrink-0 mt-0.5" />
                                              <div className="space-y-0.5">
                                                <strong>Estratégias Sugeridas:</strong>
                                                <ul className="list-disc list-inside pl-1 space-y-0.5">
                                                  {event.suggestedInterventions.map((inte, ind) => (
                                                    <li key={ind}>{inte}</li>
                                                  ))}
                                                </ul>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      )}

                                      {/* Audit History Triggers */}
                                      {event.versionHistory && event.versionHistory.length > 0 && (
                                        <div className="pt-1 border-t border-slate-200/30 dark:border-slate-800/20">
                                          <button
                                            onClick={() => setShowAuditHistoryId(showAuditHistoryId === event.id ? null : event.id)}
                                            className="text-[10px] font-extrabold text-indigo-600 hover:text-indigo-850 dark:text-indigo-400 dark:hover:text-indigo-300 flex items-center space-x-1 cursor-pointer"
                                          >
                                            <History className="w-3.5 h-3.5" />
                                            <span>{showAuditHistoryId === event.id ? 'Ocultar Auditoria de Alterações' : `Retificado (${event.versionHistory.length}x) - Ver Auditoria`}</span>
                                          </button>

                                          {showAuditHistoryId === event.id && (
                                            <div className="mt-2 bg-indigo-50/10 dark:bg-indigo-950/20 border border-indigo-100/40 dark:border-indigo-900/20 p-2.5 rounded-lg space-y-2 text-[10px] max-h-48 overflow-y-auto">
                                              <p className="font-extrabold text-indigo-800 dark:text-indigo-400 uppercase text-[9px] tracking-wider border-b border-indigo-100/30 dark:border-indigo-900/10 pb-1">Trilha de Auditoria do Registro</p>
                                              {event.versionHistory.map((version, vIdx) => (
                                                <div key={vIdx} className="space-y-1 pb-2 border-b border-indigo-100/10 dark:border-indigo-950/20 last:border-0 last:pb-0">
                                                  <div className="flex justify-between items-center text-[8px] uppercase font-bold text-indigo-500">
                                                    <span>Versão {version.version}</span>
                                                    <span>{new Date(version.updatedAt).toLocaleString('pt-BR')}</span>
                                                  </div>
                                                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed font-semibold">"{version.text}"</p>
                                                  <div className="flex items-center space-x-2 text-[9px] text-slate-400 italic">
                                                    <span>Retificado por: {version.updatedBy}</span>
                                                    {version.discipline && <span>• Disciplina: {version.discipline}</span>}
                                                    <span>• Categoria: {version.category}</span>
                                                  </div>
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>

              {/* Resumo Direto de Plataformas e Frequência */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center space-x-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Status Geral Seduc:</span>
                  <span className={`font-bold px-2.5 py-0.5 rounded-full text-[11px] ${
                    selectedStudent.platformStatus === 'sim'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : selectedStudent.platformStatus === 'nao'
                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}>
                    {selectedStudent.platformStatus === 'sim' ? '🟢 Realizando Plataformas' : selectedStudent.platformStatus === 'nao' ? '🔴 Não Realizando' : '🟡 Parcial'}
                  </span>
                </div>

                <div className="flex items-center space-x-3 text-[11px]">
                  <span>Frequência Escolar: <strong>{selectedStudent.attendanceRate}%</strong></span>
                  <span>•</span>
                  <span>Total de Lançamentos: <strong>{selectedStudent.timeline.length}</strong></span>
                </div>
              </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        // Listagem de Alunos
        <div className="space-y-6">
          {/* Top Actions & Filters */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-5 space-y-4 shadow-sm" id="list-filters-header">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">Gerenciamento de Prontuários</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Busque estudantes, filtre por turmas e gerencie perfis individuais permanentes.</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {allowSedImport && (
                  <button
                    type="button"
                    onClick={() => setShowImportSedModal(true)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs md:text-sm px-3.5 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
                    title="Importar ou atualizar lista da turma via CSV oficial da SED"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Importar CSV (SED)</span>
                  </button>
                )}

                <button 
                  onClick={() => setShowExportSedModal(true)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs md:text-sm px-3.5 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
                  title="Exportar planilha formatada para SEDUC em Excel (.xlsx) ou CSV"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Exportar SED (.xlsx / .csv)</span>
                </button>

                <button 
                  onClick={() => setShowAddForm(!showAddForm)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs md:text-sm px-4 py-2 rounded-lg flex items-center space-x-1.5 transition-colors cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Cadastrar Estudante</span>
                </button>
              </div>
            </div>

            {/* Active vs Archived Subtabs */}
            <div className="flex border-b border-slate-200 dark:border-slate-700 space-x-2 pt-1">
              <button
                type="button"
                onClick={() => setStudentStatusTab('active')}
                className={`pb-2.5 px-3 text-xs md:text-sm font-bold flex items-center space-x-2 transition-colors cursor-pointer border-b-2 ${
                  studentStatusTab === 'active'
                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>Estudantes Ativos ({activeStudentsList.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setStudentStatusTab('archived')}
                className={`pb-2.5 px-3 text-xs md:text-sm font-bold flex items-center space-x-2 transition-colors cursor-pointer border-b-2 ${
                  studentStatusTab === 'archived'
                    ? 'border-amber-600 text-amber-600 dark:text-amber-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Archive className="w-4 h-4" />
                <span>Arquivo Permanente / Transferidos ({archivedStudentsList.length})</span>
              </button>
            </div>

            {studentStatusTab === 'archived' && (
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-xl p-3 text-xs flex items-start space-x-2.5 text-amber-900 dark:text-amber-200">
                <Building2 className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Custódia Institucional da Matriz Escolar ({teacher.school.name})</p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300/90 mt-0.5">
                    Estudantes transferidos de escola têm seu histórico, ocorrências e prontuário salvaguardados de forma perpétua na matriz escolar. Se o aluno retornar à instituição em qualquer período letivo, clique em <strong>"Reativar Matrícula"</strong> para reatribuir sua turma sem nenhuma perda de dados anteriores.
                  </p>
                </div>
              </div>
            )}

            {/* Filters Bar */}
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              {/* Search Bar */}
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="Pesquise por nome do aluno ou RA..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 pl-10 pr-4 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              {/* Class Filters & Dropout Risk Toggle */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyRiskFilter((v) => !v)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 cursor-pointer transition-colors ${
                    onlyRiskFilter
                      ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-rose-300'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  <span>Em Risco / Busca Ativa</span>
                </button>

                <div className="flex flex-wrap gap-1 bg-slate-50 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                  {turmas.map(turma => {
                    const isChipSelected =
                      turma === 'Todas'
                        ? selectedTurma === 'Todas'
                        : selectedTurma === turma || areSameTurma(selectedTurma, turma);
                    return (
                      <button
                        key={turma}
                        onClick={() => setSelectedTurma(turma)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                          isChipSelected
                            ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {turma}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <StudentNeonLegend className="pt-2 border-t border-slate-100 dark:border-slate-700/70" />
          </div>

          {/* Add Student Form */}
          {showAddForm && (
            <form onSubmit={handleAddStudent} className="bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-6 space-y-4 shadow-sm" id="add-student-form">
              <h3 className="text-base font-bold text-slate-800 dark:text-white">Novo Cadastro de Estudante</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Nome Completo</label>
                  <input 
                    type="text"
                    required
                    value={newStudent.name}
                    onChange={(e) => setNewStudent({...newStudent, name: e.target.value})}
                    placeholder="Nome do Aluno"
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">RA (Registro do Aluno)</label>
                  <input 
                    type="text"
                    required
                    value={newStudent.ra}
                    onChange={(e) => setNewStudent({...newStudent, ra: e.target.value})}
                    placeholder="Ex: 123.456.789-X"
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Turma</label>
                  <select 
                    value={newStudent.turma}
                    onChange={(e) => setNewStudent({...newStudent, turma: e.target.value})}
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                  >
                    {getDynamicTurmas(teacher, students).map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Data de Nascimento</label>
                  <input 
                    type="date"
                    value={newStudent.birthDate}
                    onChange={(e) => setNewStudent({...newStudent, birthDate: e.target.value})}
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">AEE / Necessidades Específicas</label>
                  <input 
                    type="text"
                    value={newStudent.specialNeeds}
                    onChange={(e) => setNewStudent({...newStudent, specialNeeds: e.target.value})}
                    placeholder="Ex: TDAH, Baixa Visão, nenhuma..."
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Observações Gerais</label>
                  <input 
                    type="text"
                    value={newStudent.generalObservations}
                    onChange={(e) => setNewStudent({...newStudent, generalObservations: e.target.value})}
                    placeholder="Aptidões ou características de liderança..."
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                  />
                </div>
              </div>

              {/* AEE, PEI e Cuidados Essenciais */}
              <div className="border-t border-slate-100 dark:border-slate-700 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                    <HeartPulse className="w-3.5 h-3.5 text-amber-600" />
                    <span>AEE, PEI & Cuidados de Saúde (Opcional)</span>
                  </h4>
                  <label className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStudent.aeeHasPei}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeHasPei: e.target.checked })}
                      className="rounded text-amber-600"
                    />
                    <span>Possui PEI / AEE Ativo</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Perfil / Necessidade AEE</label>
                    <input
                      type="text"
                      value={newStudent.aeeLearningProfile}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeLearningProfile: e.target.value })}
                      placeholder="Ex: TEA, TDAH, Dislexia..."
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Adaptações / Recursos</label>
                    <input
                      type="text"
                      value={newStudent.aeeAdaptations}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeAdaptations: e.target.value })}
                      placeholder="Tempo estendido, material ampliado..."
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Alergias</label>
                    <input
                      type="text"
                      value={newStudent.aeeAllergies}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeAllergies: e.target.value })}
                      placeholder="Alimentos, medicamentos..."
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Medicações / Cuidados</label>
                    <input
                      type="text"
                      value={newStudent.aeeMedications}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeMedications: e.target.value })}
                      placeholder="Horário, cuidados contínuos..."
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1 md:col-span-2">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Contato de Emergência</label>
                    <input
                      type="text"
                      value={newStudent.aeeEmergencyContact}
                      onChange={(e) => setNewStudent({ ...newStudent, aeeEmergencyContact: e.target.value })}
                      placeholder="Nome e telefone alternativo para urgências"
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                </div>
              </div>

              {/* Responsável */}
              <div className="border-t border-slate-100 dark:border-slate-700 pt-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-800 dark:text-white uppercase tracking-wider">Dados do Responsável Familiar</h4>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Nome do Familiar</label>
                    <input 
                      type="text"
                      value={newStudent.responsibleName}
                      onChange={(e) => setNewStudent({...newStudent, responsibleName: e.target.value})}
                      placeholder="Mãe/Pai ou Tutor"
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Parentesco</label>
                    <select 
                      value={newStudent.responsibleRelationship}
                      onChange={(e) => setNewStudent({...newStudent, responsibleRelationship: e.target.value})}
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    >
                      <option value="Mãe">Mãe</option>
                      <option value="Pai">Pai</option>
                      <option value="Avó/Avô">Avó/Avô</option>
                      <option value="Tio/Tia">Tio/Tia</option>
                      <option value="Outro">Outro Responsável</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">Telefone de Contato</label>
                    <input 
                      type="text"
                      value={newStudent.responsiblePhone}
                      onChange={(e) => setNewStudent({...newStudent, responsiblePhone: e.target.value})}
                      placeholder="Ex: (11) 99999-9999"
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-400">E-mail</label>
                    <input 
                      type="email"
                      value={newStudent.responsibleEmail}
                      onChange={(e) => setNewStudent({...newStudent, responsibleEmail: e.target.value})}
                      placeholder="email@example.com"
                      className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-2">
                <button 
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-200"
                >
                  Cancelar
                </button>
                <button 
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  Confirmar Cadastro
                </button>
              </div>
            </form>
          )}

          {/* Student Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" id="students-grid">
            {filteredStudents.length === 0 ? (
              <div className="col-span-full text-center py-12 bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl text-slate-400">
                <p className="text-sm">Nenhum estudante encontrado com os filtros atuais.</p>
              </div>
            ) : (
              filteredStudents.map((student) => (
                <div 
                  key={student.id}
                  onClick={() => setSelectedStudent(student)}
                  className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-750 p-5 space-y-4 hover:shadow-md transition-all cursor-pointer group hover:border-blue-200 dark:hover:border-blue-900"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center space-x-3 min-w-0">
                      <StudentAvatar student={student} size="lg" />
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-800 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                          {student.name}
                        </h3>
                        <p className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {student.callNumber !== undefined ? `Nº ${String(student.callNumber).padStart(2, '0')} · ` : ''}
                          RA: {student.ra}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end space-y-2 shrink-0">
                      <span className="bg-blue-50 dark:bg-blue-950/45 text-blue-700 dark:text-blue-400 text-[10px] font-bold px-2.5 py-0.5 rounded-full">
                        {student.turma}
                      </span>
                      {canManageStudents && isStudentActiveInTurma(student) && (
                        <button
                          onClick={(e) => handleArchiveStudent(e, student.id, student.name)}
                          className="p-1.5 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-all cursor-pointer"
                          title="Arquivar Prontuário (Preservar Histórico)"
                        >
                          <Archive className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Status das Plataformas Digitais, Risco de Evasão & AEE */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {(() => {
                      const risk = calculateStudentDropoutRisk(student);
                      if (risk.level === 'low') return null;
                      return (
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border flex items-center gap-1 ${
                            risk.level === 'high'
                              ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                              : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                          }`}
                        >
                          <ShieldAlert className="w-3 h-3 shrink-0" />
                          <span>{risk.label} ({student.attendanceRate}%)</span>
                        </span>
                      );
                    })()}

                    {student.sedSituation && student.sedSituation !== 'Ativo' && (
                      <span className="text-[10px] px-2 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded-lg font-bold border border-amber-300 dark:border-amber-800 flex items-center space-x-1">
                        <AlertTriangle className="w-3 h-3 text-amber-600" />
                        <span>SED: {student.sedSituation}</span>
                      </span>
                    )}

                    {!isStudentActiveInTurma(student) && (
                      <span className="text-[10px] px-2 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded-full font-bold border border-amber-300 dark:border-amber-800 flex items-center space-x-1">
                        <Building2 className="w-3 h-3 text-amber-600" />
                        <span>
                          {student.status === 'transferred_school'
                            ? `Transferido: ${student.destinationSchool || student.sedSituation || 'Outra Escola'}`
                            : 'Arquivado · Fora da Turma'}
                        </span>
                      </span>
                    )}

                    {student.platformStatus === 'sim' ? (
                      <span className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center space-x-1">
                        <span>🟢 Realizando</span>
                      </span>
                    ) : student.platformStatus === 'nao' ? (
                      <span className="bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center space-x-1">
                        <span>🔴 Não Realiza {student.pendingPlatforms && student.pendingPlatforms.length > 0 ? `(${student.pendingPlatforms.length} pendentes)` : ''}</span>
                      </span>
                    ) : (
                      <span className="bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center space-x-1">
                        <span>🟡 Parcial {student.pendingPlatforms && student.pendingPlatforms.length > 0 ? `(${student.pendingPlatforms.length} pendentes)` : ''}</span>
                      </span>
                    )}

                    {student.platformStatus !== 'sim' && student.pendingPlatforms && student.pendingPlatforms.length > 0 && (
                      <div className="w-full flex flex-wrap gap-1 mt-0.5">
                        {student.pendingPlatforms.slice(0, 3).map(p => {
                          const item = SEDUC_PLATFORMS_CATALOG.find(x => x.id === p);
                          return (
                            <span key={p} className="text-[9px] bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 px-1.5 py-0.2 rounded border border-rose-200/80 dark:border-rose-900/40 font-semibold">
                              {item?.label || p}
                            </span>
                          );
                        })}
                        {student.pendingPlatforms.length > 3 && (
                          <span className="text-[9px] text-slate-400 font-bold">+{student.pendingPlatforms.length - 3}</span>
                        )}
                      </div>
                    )}

                    {student.specialNeeds && (
                      <span className="text-[10px] px-2 py-0.5 bg-amber-50 dark:bg-amber-950/20 text-amber-700 dark:text-amber-400 rounded-full truncate border border-amber-200 dark:border-amber-900">
                        ♿ {student.specialNeeds}
                      </span>
                    )}
                  </div>

                  {/* Summary of activity counts & Quick Action Buttons */}
                  <div className="flex justify-between items-center text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      📋 {student.timeline.length} {student.timeline.length === 1 ? 'registro' : 'registros'}
                    </span>
                    
                    <div className="flex items-center space-x-1.5" onClick={(e) => e.stopPropagation()}>
                      {canManageStudents && (
                        <button
                          type="button"
                          onClick={() => setTransferModalStudent(student)}
                          className={`text-[11px] font-bold px-2 py-1 rounded-lg flex items-center space-x-1 transition-colors cursor-pointer border ${
                            !isStudentActiveInTurma(student)
                              ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              : 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                          }`}
                          title={!isStudentActiveInTurma(student) ? 'Reativar matrícula do estudante' : 'Remanejar turma ou transferir'}
                        >
                          {!isStudentActiveInTurma(student) ? (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              <span>Reativar</span>
                            </>
                          ) : (
                            <>
                              <ArrowRightLeft className="w-3 h-3" />
                              <span>Mover</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setWhatsAppTargetStudent(student);
                          setWhatsAppTargetEvent(undefined);
                        }}
                        className="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold p-1.5 rounded-lg flex items-center transition-colors cursor-pointer"
                        title="Enviar comunicado para o responsável via WhatsApp"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>

                      {isStudentActiveInTurma(student) && (
                        <button
                          onClick={() => onOpenFastObserve(student)}
                          className="bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center space-x-1 transition-colors cursor-pointer"
                          title="Fazer lançamento rápido para este aluno"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Lançar</span>
                        </button>
                      )}

                      <button
                        onClick={() => setSelectedStudent(student)}
                        className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center space-x-1 transition-colors cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Histórico</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* HISTORIC RECORD PRINT MODAL & INSTITUTIONAL TEMPLATE */}
      {showPrintModal && selectedStudent && selectedPrintEvent && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto animate-fade-in no-print">
          <style>{`
            @media print {
              body * {
                visibility: hidden !important;
                background: none !important;
              }
              #printable-historic-document, #printable-historic-document * {
                visibility: visible !important;
              }
              #printable-historic-document {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                padding: 40px !important;
                margin: 0 !important;
                background: white !important;
                color: black !important;
                box-shadow: none !important;
                border: none !important;
              }
              .no-print {
                display: none !important;
              }
            }
          `}</style>

          <div className="bg-slate-50 dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-5xl w-full flex flex-col md:flex-row h-[90vh] md:h-[80vh] overflow-hidden">
            
            {/* Left controls */}
            <div className="w-full md:w-80 bg-white dark:bg-slate-850 p-6 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between overflow-y-auto">
              <div className="space-y-6">
                <div>
                  <div className="flex items-center space-x-2 text-indigo-600 dark:text-indigo-400">
                    <Printer className="w-5 h-5 shrink-0" />
                    <h3 className="text-sm font-extrabold uppercase tracking-wider">Ações do Documento</h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">Gerencie a impressão física, exportação e acompanhamento deste registro permanente.</p>
                </div>

                {/* Delivery Status selector */}
                <div className="space-y-2">
                  <label className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Status de Entrega ao Responsável</label>
                  <select
                    value={selectedPrintEvent.deliveryStatus || 'criado'}
                    onChange={(e) => handleUpdateDeliveryStatusInModal(e.target.value as any)}
                    className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold cursor-pointer"
                  >
                    <option value="criado">📝 Criado (Pronto para Assinatura)</option>
                    <option value="impresso">🖨️ Impresso (Físico Pronto)</option>
                    <option value="assinado">🖋️ Assinado pelo Responsável</option>
                    <option value="entregue">✅ Entregue e Concluído</option>
                  </select>
                </div>

                {/* Print History summary */}
                <div className="bg-slate-50 dark:bg-slate-900 p-3.5 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                  <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block">Histórico de Impressões</span>
                  <div className="space-y-1 max-h-24 overflow-y-auto">
                    {!selectedPrintEvent.printHistory || selectedPrintEvent.printHistory.length === 0 ? (
                      <p className="text-[10px] text-slate-400 italic">Nenhuma via impressa até o momento.</p>
                    ) : (
                      selectedPrintEvent.printHistory.map((item, idx) => (
                        <div key={idx} className="text-[10px] text-slate-600 dark:text-slate-400 flex justify-between font-medium">
                          <span>{item.printedBy.split(' ')[0]}</span>
                          <span>{new Date(item.printedAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="text-[10px] font-bold text-slate-500 pt-1 border-t border-slate-200/50 dark:border-slate-800/50 flex justify-between">
                    <span>Total de Impressões:</span>
                    <span className="text-blue-600">{selectedPrintEvent.printHistory?.length || 0}</span>
                  </div>
                </div>

                {/* Primary buttons */}
                <div className="space-y-2">
                  <button
                    onClick={handlePrintDocument}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir Documento</span>
                  </button>

                  <button
                    onClick={handleGeneratePDF}
                    className="w-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-300 text-xs font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                  >
                    <Download className="w-4 h-4 text-indigo-500" />
                    <span>Exportar PDF</span>
                  </button>
                </div>

                {/* Share */}
                <div className="space-y-1.5 pt-2">
                  <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">Compartilhamento Seguro</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      onClick={() => handleShareDocument('whatsapp')}
                      className="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:hover:bg-emerald-950 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold p-2 rounded-lg text-center cursor-pointer transition-colors"
                    >
                      WhatsApp
                    </button>
                    <button
                      onClick={() => handleShareDocument('email')}
                      className="bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/20 dark:hover:bg-indigo-950 text-indigo-700 dark:text-indigo-400 text-[10px] font-bold p-2 rounded-lg text-center cursor-pointer transition-colors"
                    >
                      E-mail
                    </button>
                    <button
                      onClick={() => handleShareDocument('clipboard')}
                      className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-750 text-slate-600 dark:text-slate-400 text-[10px] font-bold p-2 rounded-lg text-center cursor-pointer transition-colors"
                    >
                      Copiar
                    </button>
                  </div>
                </div>
              </div>

              {/* Close */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 mt-4 md:mt-0">
                <button
                  onClick={() => {
                    setShowPrintModal(false);
                    setSelectedPrintEvent(null);
                  }}
                  className="w-full bg-slate-600 hover:bg-slate-700 text-white text-xs font-bold py-2.5 rounded-xl cursor-pointer transition-colors"
                >
                  Fechar Visualização
                </button>
              </div>
            </div>

            {/* Right: PDF Representation */}
            <div className="flex-1 bg-slate-200/60 dark:bg-slate-950/40 p-6 overflow-y-auto flex items-start justify-center">
              <div 
                id="printable-historic-document" 
                className="bg-white text-slate-900 p-8 md:p-12 rounded-lg shadow-lg border border-slate-300 w-full max-w-2xl font-serif space-y-6 relative"
              >
                {/* Government Header */}
                <div className="text-center border-b-2 border-slate-800 pb-4 space-y-1">
                  <span className="text-[10px] uppercase font-bold tracking-widest block text-slate-500">Estado de São Paulo</span>
                  <h1 className="text-sm font-extrabold uppercase tracking-wider text-slate-900">Secretaria de Estado da Educação - SEDUC-SP</h1>
                  <h2 className="text-xs font-bold text-slate-800 uppercase">{teacher.school.name}</h2>
                  <p className="text-[9px] text-slate-500 uppercase font-bold font-mono">CIE: '24.901-2' • SGP - Sistema de Gestão Pedagógica</p>
                </div>

                {/* Title */}
                <div className="text-center space-y-1">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-900">ATA DE REGISTRO DE PRONTUÁRIO PEDAGÓGICO</h3>
                  <div className="flex justify-between items-center text-[10px] text-slate-500 uppercase font-mono px-4 pt-1">
                    <span>DOCUMENTO OFICIAL permanente</span>
                    <span>CÓD: REG-{selectedPrintEvent.id.split('_')[1]}</span>
                  </div>
                </div>

                {/* Context */}
                <div className="grid grid-cols-2 gap-4 border border-slate-800 p-3 text-xs bg-slate-50/50">
                  <div className="space-y-1.5">
                    <p><strong>Estudante:</strong> {selectedStudent.name}</p>
                    <p><strong>RA Escolar:</strong> {selectedStudent.ra}</p>
                    <p><strong>Série / Turma:</strong> {selectedStudent.turma}</p>
                  </div>
                  <div className="space-y-1.5">
                    <p><strong>Docente Emitente:</strong> Prof(a). {selectedPrintEvent.createdBy}</p>
                    <p><strong>Ano Letivo:</strong> 2026</p>
                    <p><strong>Responsável Legal:</strong> {selectedStudent.responsibles[0]?.name || "Não informado"} ({selectedStudent.responsibles[0]?.relationship || "N/A"})</p>
                  </div>
                </div>

                {/* Facts / Information Metadata */}
                <div className="flex justify-between text-[10px] font-mono text-slate-500 border-b border-dashed border-slate-300 pb-2">
                  <span>DATA DA OCORRÊNCIA: {selectedPrintEvent.date.split('-').reverse().join('/')} {selectedPrintEvent.time ? `às ${selectedPrintEvent.time}` : ''}</span>
                  <span>CATEGORIA: {selectedPrintEvent.category.toUpperCase()}</span>
                </div>

                {/* Body */}
                <div className="space-y-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-850">Teor do Registro:</p>
                  <p className="text-xs leading-relaxed text-slate-800 whitespace-pre-wrap pl-3 border-l-2 border-slate-700 font-medium italic bg-slate-50/30 py-1">
                    "{selectedPrintEvent.text}"
                  </p>
                </div>

                {/* Grounding */}
                <div className="bg-slate-50 p-3 rounded border border-slate-250 text-[10px] leading-relaxed text-slate-600 space-y-1">
                  <p className="font-bold uppercase tracking-wide text-[8px] text-slate-700">Amparo Legal e Fundamentação Técnica:</p>
                  <p>
                    Em consonância com o Artigo 12, Inciso VI, e Artigo 13 da Lei de Diretrizes e Bases da Educação Nacional (LDB nº 9.394/96) e as diretrizes do Conselho Estadual de Educação de São Paulo (CEE).
                  </p>
                  {selectedPrintEvent.pedagogicalJustification && (
                    <p className="border-t border-slate-200/60 pt-1 mt-1">
                      <strong>Fundamentação Pedagógica:</strong> {selectedPrintEvent.pedagogicalJustification}
                    </p>
                  )}
                </div>

                {/* Delivery Status */}
                <div className="no-print flex justify-between items-center text-[10px] bg-indigo-50 border border-indigo-150 text-indigo-850 p-2 rounded">
                  <span>Situação Atual da Entrega:</span>
                  <span className="font-bold uppercase text-indigo-700">{selectedPrintEvent.deliveryStatus || 'CRIADO'}</span>
                </div>

                {/* Signatures */}
                <div className="pt-8 grid grid-cols-3 gap-4 text-center text-[9px] text-slate-800">
                  <div className="space-y-12">
                    <div className="border-t border-slate-800 pt-2">
                      <p className="font-bold font-sans">Prof(a). {selectedPrintEvent.createdBy}</p>
                      <p className="text-slate-500">Docente Autor</p>
                    </div>
                  </div>
                  <div className="space-y-12">
                    <div className="border-t border-slate-800 pt-2">
                      <p className="font-bold font-sans">Coordenação Pedagógica</p>
                      <p className="text-slate-500">Assinatura Digital SGP</p>
                    </div>
                  </div>
                  <div className="space-y-12">
                    <div className="border-t border-slate-800 pt-2">
                      <p className="font-bold font-sans">{selectedStudent.responsibles[0]?.name || '__________________________'}</p>
                      <p className="text-slate-500">Responsável Legal</p>
                    </div>
                  </div>
                </div>

                {/* Footer Stamp */}
                <div className="pt-4 border-t border-slate-200 text-center text-[8px] text-slate-400 space-y-0.5">
                  <p>SGP-IA • Este documento oficial integra a pasta física permanente do prontuário escolar do educando.</p>
                  <p className="font-mono">Código de Validação Digital: {selectedPrintEvent.id.toUpperCase()}</p>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Toast Notification */}
      {showSuccessToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center space-x-2 animate-fade-in">
          <CheckCircle className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{showSuccessToast}</span>
        </div>
      )}

      {/* ARCHIVE STUDENT CONFIRMATION MODAL */}
      {studentToArchive && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fade-in no-print">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-5 border border-slate-200 dark:border-slate-700 shadow-xl">
            <div className="flex items-start space-x-3.5 text-amber-700 dark:text-amber-400">
              <div className="p-3 bg-amber-100 dark:bg-amber-950/50 rounded-xl shrink-0">
                <Archive className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Arquivar Prontuário do Estudante</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  O estudante sairá da lista ativa e será movido para <strong>Arquivo Permanente / Transferidos</strong> em todos os dispositivos, preservando todo o histórico, AEE e registros para consultas futuras ou reativação.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-750 text-xs space-y-1">
              <p className="font-bold text-slate-800 dark:text-slate-200">{studentToArchive.name}</p>
              <p className="text-slate-500 dark:text-slate-400 font-mono text-[11px] tabular-nums">
                {studentToArchive.turma ? `${studentToArchive.turma} • ` : ''}
                {studentToArchive.ra ? `R.A.: ${studentToArchive.ra}` : ''}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                Motivo do Arquivamento (opcional)
              </label>
              <textarea
                rows={2}
                value={archiveReasonInput}
                onChange={(e) => setArchiveReasonInput(e.target.value)}
                placeholder="Ex: Transferência escolar, remanejamento ou conclusão de etapa..."
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs focus:outline-hidden focus:border-amber-500 resize-none"
              />
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setStudentToArchive(null);
                  setArchiveReasonInput('');
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmStudentArchive}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer shadow-sm flex items-center space-x-1.5"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Confirmar Arquivamento</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Acrescentar Lançamento Diretamente no Histórico do Aluno */}
      {showDirectAddModal && selectedStudent && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center">
                  <Plus className="w-4 h-4 mr-1.5 text-blue-600" /> Acrescentar Lançamento Unificado
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Estudante: <strong>{selectedStudent.name}</strong> • Turma {selectedStudent.turma}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDirectAddModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveDirectEntry} className="space-y-4">
              {/* Tipo de Lançamento */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Tipo de Lançamento
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDirectEventType('registro_diario')}
                    className={`p-2.5 rounded-xl border text-left text-xs font-bold transition-all cursor-pointer flex items-center space-x-2 ${
                      directEventType === 'registro_diario'
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-500 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500/20'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span>📝 Registro Diário</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectEventType('ocorrencia')}
                    className={`p-2.5 rounded-xl border text-left text-xs font-bold transition-all cursor-pointer flex items-center space-x-2 ${
                      directEventType === 'ocorrencia'
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 text-amber-700 dark:text-amber-300 ring-2 ring-amber-500/20'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span>⚠️ Ocorrência Escolar</span>
                  </button>
                </div>
              </div>

              {/* Status Plataformas */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  O aluno está realizando as plataformas da Seduc?
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDirectPlatformStatus('sim')}
                    className={`p-2 rounded-xl border text-center text-xs font-bold transition-all cursor-pointer ${
                      directPlatformStatus === 'sim'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    ✅ Sim
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectPlatformStatus('nao')}
                    className={`p-2 rounded-xl border text-center text-xs font-bold transition-all cursor-pointer ${
                      directPlatformStatus === 'nao'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    ❌ Não
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectPlatformStatus('parcial')}
                    className={`p-2 rounded-xl border text-center text-xs font-bold transition-all cursor-pointer ${
                      directPlatformStatus === 'parcial'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    🟡 Parcial
                  </button>
                </div>
              </div>

              {/* Data, Horário & Disciplina */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="block text-[10px] font-bold text-slate-500 mb-1">Data:</span>
                  <input
                    type="date"
                    value={directDate}
                    onChange={(e) => setDirectDate(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-slate-500 mb-1">Horário:</span>
                  <input
                    type="time"
                    value={directTime}
                    onChange={(e) => setDirectTime(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-slate-500 mb-1">Disciplina:</span>
                  <select
                    value={directDiscipline}
                    onChange={(e) => setDirectDiscipline(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    {teacher.disciplines.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                    <option value="Acompanhamento Geral">Acompanhamento Geral</option>
                  </select>
                </div>
              </div>

              {/* Descrição */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Conteúdo do Registro
                </label>
                <textarea
                  rows={3}
                  value={directText}
                  onChange={(e) => setDirectText(e.target.value)}
                  placeholder={
                    directEventType === 'registro_diario'
                      ? "Descreva a rotina da aula, tarefas entregues, participação ou observações pedagógicas..."
                      : "Descreva a ocorrência observada (atraso, indisciplina, atrito, falta de material...)"
                  }
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
                />

                {/* Quick chip buttons */}
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {(directEventType === 'registro_diario'
                    ? ["Participou ativamente da aula.", "Entregou as tarefas propostas.", "Necessita de apoio pedagógico na atividade.", "Compareceu sem material escolar."]
                    : ["Conversas paralelas excessivas.", "Uso indevido de celular.", "Faltas seguidas — acionar Busca Ativa.", "Conflito com colega — realizada mediação."]
                  ).map((chip, idx) => {
                    const isSelected = directText.includes(chip);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setDirectText(prev => {
                            if (!prev) return chip;
                            if (prev.includes(chip)) return prev; // nao duplica se ja contiver
                            return `${prev} ${chip}`;
                          });
                        }}
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-md border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-600 ring-1 ring-blue-400'
                            : 'bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {isSelected ? '✓ ' : '+ '}{chip}
                      </button>
                    );
                  })}
                </div>

                {/* Quick Tags Selector */}
                <div className="mt-3 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Tags rápidas (opcional):</span>
                  <div className="flex flex-wrap gap-1.5">
                    {PEDAGOGICAL_TAGS.filter((t) => t.id !== '#ParecerBimestral').map((tag) => {
                      const active = directTags.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() =>
                            setDirectTags((prev) =>
                              prev.includes(tag.id) ? prev.filter((x) => x !== tag.id) : [...prev, tag.id]
                            )
                          }
                          className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                            active
                              ? getTagToneClasses(tag.id)
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {active ? `✓ ${tag.label}` : tag.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowDirectAddModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer flex items-center space-x-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar no Histórico</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Exportação em Lote SED / SEDUC */}
      <ExportSedModal
        students={students}
        isOpen={showExportSedModal}
        onClose={() => setShowExportSedModal(false)}
        defaultTurma={selectedTurma}
      />

      {/* Modal de Importação de CSV da SED */}
      <ImportSedModal
        isOpen={showImportSedModal}
        onClose={() => setShowImportSedModal(false)}
        teacher={teacher}
        students={students}
        defaultTurma={selectedTurma !== 'Todas' ? selectedTurma : undefined}
        onApplyImport={(nextStudents, changedStudents, summaryText) => {
          setStudents(nextStudents);
          const importedTurma = changedStudents[0]?.turma;
          if (importedTurma) {
            setSelectedTurma(importedTurma);
          }
          setShowSuccessToast(summaryText);
          setTimeout(() => setShowSuccessToast(null), 6000);
        }}
      />

      {/* Modal de Notificação Oficial WhatsApp */}
      {whatsAppTargetStudent && (
        <WhatsAppNotificationModal
          student={whatsAppTargetStudent}
          event={whatsAppTargetEvent}
          isOpen={!!whatsAppTargetStudent}
          onClose={() => {
            setWhatsAppTargetStudent(null);
            setWhatsAppTargetEvent(undefined);
          }}
          teacherName={teacher.name}
          schoolName={teacher.school.name}
        />
      )}

      {/* Modal de Movimentação, Remanejamento e Transferência de Escola */}
      {transferModalStudent && (
        <TransferStudentModal
          student={transferModalStudent}
          isOpen={!!transferModalStudent}
          onClose={() => setTransferModalStudent(null)}
          onTransferSuccess={(updatedStudent) => {
            setStudents(prev => prev.map(s => s.id === updatedStudent.id ? updatedStudent : s));
            if (selectedStudent && selectedStudent.id === updatedStudent.id) {
              setSelectedStudent(updatedStudent);
            }
            setTransferModalStudent(null);
            setShowSuccessToast(`Movimentação de "${updatedStudent.name}" realizada com sucesso!`);
            setTimeout(() => setShowSuccessToast(null), 4000);
          }}
          teacher={teacher}
          availableTurmas={getDynamicTurmas(teacher, students, false)}
        />
      )}

      {/* MODAL: Ocorrência Direcionada & Busca Ativa de Plataformas */}
      {showPlatformOccurrenceModal && selectedStudent && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-2xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="flex items-center space-x-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    platformTargetStatus === 'nao'
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}>
                    {platformTargetStatus === 'nao' ? '🔴 Não Realiza' : '🟡 Parcial / Pendente'}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Busca Ativa: Plataformas da Secretaria
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Estudante: <strong className="text-slate-800 dark:text-slate-200">{selectedStudent.name}</strong> • Turma <strong>{selectedStudent.turma}</strong> • RA: <span className="font-mono">{selectedStudent.ra}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPlatformOccurrenceModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm font-bold cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSavePlatformOccurrence} className="space-y-4">
              {/* Situação Geral */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Situação de Realização
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPlatformTargetStatus('nao');
                      setPlatformOccurrenceText(generateDefaultPlatformText('nao', selectedPendingPlatforms, selectedStudent.name));
                    }}
                    className={`p-3 rounded-xl border text-left text-xs font-bold transition-all cursor-pointer flex items-center justify-between ${
                      platformTargetStatus === 'nao'
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-500 text-rose-700 dark:text-rose-300 ring-2 ring-rose-500/20'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div>
                      <span className="block font-bold">🔴 Não Realiza</span>
                      <span className="text-[10px] font-normal opacity-80">Sem engajamento nas plataformas selecionadas</span>
                    </div>
                    {platformTargetStatus === 'nao' && <Check className="w-4 h-4 text-rose-600" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPlatformTargetStatus('parcial');
                      setPlatformOccurrenceText(generateDefaultPlatformText('parcial', selectedPendingPlatforms, selectedStudent.name));
                    }}
                    className={`p-3 rounded-xl border text-left text-xs font-bold transition-all cursor-pointer flex items-center justify-between ${
                      platformTargetStatus === 'parcial'
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 text-amber-700 dark:text-amber-300 ring-2 ring-amber-500/20'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div>
                      <span className="block font-bold">🟡 Parcial / Pendente</span>
                      <span className="text-[10px] font-normal opacity-80">Entrega incompleta ou atrasada</span>
                    </div>
                    {platformTargetStatus === 'parcial' && <Check className="w-4 h-4 text-amber-600" />}
                  </button>
                </div>
              </div>

              {/* Seleção de Plataformas com Pendência */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Selecione as plataformas com pendência / não realização:
                  </label>
                  <div className="space-x-2 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={handleSelectAllPlatforms}
                      className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Selecionar Todas
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={handleClearPlatforms}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SEDUC_PLATFORMS_CATALOG.map((plat) => {
                    const isChecked = selectedPendingPlatforms.includes(plat.id);
                    return (
                      <div
                        key={plat.id}
                        onClick={() => togglePlatform(plat.id)}
                        className={`p-2.5 rounded-xl border cursor-pointer transition-all flex items-start space-x-2 select-none ${
                          isChecked
                            ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-400 dark:border-rose-800 text-rose-900 dark:text-rose-200 ring-1 ring-rose-400'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          className="mt-0.5 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate flex items-center space-x-1">
                            <span>{plat.icon}</span>
                            <span>{plat.label}</span>
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-1 leading-tight mt-0.5">
                            {plat.desc}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {selectedPendingPlatforms.length === 0 && (
                  <p className="text-[11px] text-rose-500 font-semibold mt-1">
                    ⚠️ Selecione ao menos 1 plataforma pendente para continuar.
                  </p>
                )}
              </div>

              {/* Componente Curricular Responsável */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Componente Curricular / Responsável pelo Apontamento
                </label>
                <select
                  value={platformOccurrenceDiscipline}
                  onChange={(e) => setPlatformOccurrenceDiscipline(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {teacher.disciplines.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                  <option value="Acompanhamento Pedagógico Geral">Acompanhamento Pedagógico Geral</option>
                  <option value="Tutoria / Orientação de Estudos">Tutoria / Orientação de Estudos</option>
                  <option value="Coordenação Pedagógica">Coordenação Pedagógica</option>
                </select>
              </div>

              {/* Justificativa Pedagógica & Descrição Oficial */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Justificativa e Descrição da Ocorrência Oficial
                  </label>
                  <button
                    type="button"
                    onClick={handleRefinePlatformOccurrenceAI}
                    disabled={isRefiningPlatformAI || !platformOccurrenceText.trim()}
                    className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 flex items-center space-x-1 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isRefiningPlatformAI ? 'Refinando com IA...' : 'Refinar Texto com IA (Gemini)'}</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={platformOccurrenceText}
                  onChange={(e) => setPlatformOccurrenceText(e.target.value)}
                  placeholder="Descreva a situação observada, busca ativa pedagógica, ações de intervenção ou contatos a serem realizados..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500 leading-relaxed"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Esta ocorrência será formalizada no prontuário do estudante, com registro da autoria docente e data/hora oficial.
                </p>
              </div>

              {/* Ações */}
              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowPlatformOccurrenceModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={selectedPendingPlatforms.length === 0}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white shadow-xs cursor-pointer flex items-center space-x-1.5"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Formalizar Ocorrência no Prontuário</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
