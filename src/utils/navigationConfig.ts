import {
  LayoutDashboard,
  Users,
  Sparkles,
  FileText,
  Search,
  BarChart2,
  Settings,
  School,
  ShieldAlert,
  Target,
  Activity,
  Database,
  type LucideIcon
} from 'lucide-react';
import { Teacher } from '../types';

export interface NavItem {
  id: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  section: 'pedagogico' | 'gestao';
}

export function isManagementProfile(teacher: Teacher): boolean {
  return (
    teacher.role === 'diretor' ||
    teacher.role === 'vice-diretor' ||
    teacher.role === 'coordenador' ||
    teacher.role === 'admin-geral' ||
    teacher.role === 'super-admin' ||
    teacher.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com'
  );
}

export function getNavigationItemsForTeacher(teacher: Teacher): NavItem[] {
  const isAdmin = isManagementProfile(teacher);

  if (!isAdmin) {
    // Menu simplificado e focado na rotina diária do Professor (6 itens essenciais)
    return [
      { id: 'registro-rapido', label: 'Lançamento Rápido', shortLabel: 'Lançar', icon: Sparkles, section: 'pedagogico' },
      { id: 'alunos', label: 'Prontuários dos Alunos', shortLabel: 'Alunos', icon: Users, section: 'pedagogico' },
      { id: 'conselho', label: 'Parecer & Conselho', shortLabel: 'Parecer', icon: FileText, section: 'pedagogico' },
      { id: 'dashboard', label: 'Visão Geral', shortLabel: 'Início', icon: LayoutDashboard, section: 'pedagogico' },
      { id: 'pesquisa-inteligente', label: 'Busca Rápida', shortLabel: 'Busca', icon: Search, section: 'pedagogico' },
      { id: 'configuracoes', label: 'Configurações', shortLabel: 'Ajustes', icon: Settings, section: 'pedagogico' },
    ];
  }

  // Menu completo estruturado para Gestão (Coordenação / Direção)
  return [
    { id: 'dashboard', label: 'Visão Geral', shortLabel: 'Início', icon: LayoutDashboard, section: 'pedagogico' },
    { id: 'alunos', label: 'Prontuários dos Alunos', shortLabel: 'Alunos', icon: Users, section: 'pedagogico' },
    { id: 'registro-rapido', label: 'Lançamento Rápido', shortLabel: 'Lançar', icon: Sparkles, section: 'pedagogico' },
    { id: 'conselho', label: 'Parecer & Conselho', shortLabel: 'Parecer', icon: FileText, section: 'pedagogico' },
    { id: 'pesquisa-inteligente', label: 'Busca Rápida', shortLabel: 'Busca', icon: Search, section: 'pedagogico' },
    { id: 'turmas', label: 'Turmas & Salas', shortLabel: 'Turmas', icon: School, section: 'gestao' },
    { id: 'engajamento', label: 'Engajamento Seduc', shortLabel: 'Plataformas', icon: Activity, section: 'gestao' },
    { id: 'metas', label: 'Metas & Farol', shortLabel: 'Metas', icon: Target, section: 'gestao' },
    { id: 'estatisticas', label: 'Métricas & Dados', shortLabel: 'Métricas', icon: BarChart2, section: 'gestao' },
    { id: 'controle-acesso', label: 'Controle de Acesso', shortLabel: 'Acessos', icon: ShieldAlert, section: 'gestao' },
    { id: 'monitor-integridade', label: 'Auditoria & Backup', shortLabel: 'Auditoria', icon: Database, section: 'gestao' },
    { id: 'configuracoes', label: 'Configurações', shortLabel: 'Ajustes', icon: Settings, section: 'gestao' },
  ];
}
