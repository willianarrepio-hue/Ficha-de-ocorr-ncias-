import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Sparkles,
  Menu,
  X,
  Sun,
  Moon,
  LogOut,
  CloudOff,
  UserCheck
} from 'lucide-react';
import { Teacher } from '../types';
import { getNavigationItemsForTeacher, isManagementProfile } from '../utils/navigationConfig';
import PWAInstallButton from './PWAInstallButton';

interface MobileNavigationProps {
  currentView: string;
  setView: (view: string) => void;
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  teacher: Teacher;
  onLogout: () => void;
  activeTeachers: Teacher[];
  onSwitchTeacher: (teacherId: string) => void;
  hasCloudAuth: boolean;
  onLinkCloudAuth: () => void;
  canSwitchProfile?: boolean;
}

export default function MobileNavigation({
  currentView,
  setView,
  darkMode,
  setDarkMode,
  teacher,
  onLogout,
  activeTeachers,
  onSwitchTeacher,
  hasCloudAuth,
  onLinkCloudAuth,
  canSwitchProfile = false
}: MobileNavigationProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isAdmin = isManagementProfile(teacher);
  const allItems = getNavigationItemsForTeacher(teacher);
  const pedagogicalItems = allItems.filter((item) => item.section === 'pedagogico');
  const managementItems = allItems.filter((item) => item.section === 'gestao');

  const handleNavigate = (viewId: string) => {
    setView(viewId);
    setDrawerOpen(false);
  };

  const primaryTabs = [
    { id: 'dashboard', label: 'Início', icon: LayoutDashboard },
    { id: 'alunos', label: 'Alunos', icon: Users },
    { id: 'registro-rapido', label: 'Lançar', icon: Sparkles, isPrimary: true },
  ];

  const isSecondaryView = !primaryTabs.some((t) => t.id === currentView);

  return (
    <>
      {/* Bottom Tab Bar (Thumb-zone ergonomic bar, mobile & tablet < lg) */}
      <nav
        id="mobile-bottom-nav"
        aria-label="Navegação móvel principal"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)] no-print"
      >
        <div className="grid grid-cols-4 h-14 max-w-lg mx-auto px-1">
          {primaryTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = currentView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNavigate(tab.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer whitespace-nowrap ${
                  tab.isPrimary
                    ? isActive
                      ? 'text-blue-600 dark:text-blue-400 font-bold'
                      : 'text-blue-600 dark:text-blue-400 font-semibold'
                    : isActive
                      ? 'text-blue-600 dark:text-blue-400 font-bold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <span
                  className={`flex items-center justify-center rounded-xl transition-colors ${
                    tab.isPrimary
                      ? isActive
                        ? 'bg-blue-600 text-white px-3.5 py-1 shadow-xs'
                        : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 px-3.5 py-1'
                      : isActive
                        ? 'bg-blue-50 dark:bg-blue-950/50 px-3 py-1'
                        : 'px-3 py-1'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                </span>
                <span className="text-[10px] leading-none">{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer whitespace-nowrap ${
              drawerOpen || isSecondaryView
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'
            }`}
            aria-expanded={drawerOpen}
          >
            <span
              className={`flex items-center justify-center rounded-xl px-3 py-1 ${
                drawerOpen || isSecondaryView ? 'bg-blue-50 dark:bg-blue-950/50' : ''
              }`}
            >
              <Menu className="w-4 h-4 shrink-0" />
            </span>
            <span className="text-[10px] leading-none">Mais</span>
          </button>
        </div>
      </nav>

      {/* Slide-up Mobile Navigation Drawer */}
      {drawerOpen && (
        <div
          id="mobile-nav-drawer"
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-xs no-print"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 max-h-[85vh] overflow-y-auto p-5 pb-8 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet handle + header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  {isAdmin ? 'Perfil Gestão Escolar' : 'Perfil Docência Diária'}
                </p>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {teacher.name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {teacher.school.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                aria-label="Fechar menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Pedagogical Group */}
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
                {isAdmin ? 'Acompanhamento Pedagógico' : 'Menu do Professor'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {pedagogicalItems.map((item) => {
                  const Icon = item.icon;
                  const active = currentView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-left border transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}`} />
                      <span className="truncate">{item.shortLabel || item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Management / Autonomous School Group */}
            {managementItems.length > 0 && (
              <div className="space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
                  {isAdmin ? 'Gestão & Rede' : 'Minha Escola'}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {managementItems.map((item) => {
                    const Icon = item.icon;
                    const active = currentView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-left border transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}`} />
                        <span className="truncate">{item.shortLabel || item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Profile Switcher (Restricted to Super Administrator during tests) */}
            {canSwitchProfile && (
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 px-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Alternar Perfil / Equipe (Super Admin)</span>
                </label>
                <select
                  value={teacher.id}
                  onChange={(e) => {
                    onSwitchTeacher(e.target.value);
                    setDrawerOpen(false);
                  }}
                  className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {activeTeachers.map((t, idx) => (
                    <option key={`${t.id}-${idx}`} value={t.id}>
                      {t.name} ({t.role === 'professor' ? t.disciplines.join('/') : t.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Utilities */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {!hasCloudAuth && (
                <button
                  type="button"
                  onClick={() => {
                    onLinkCloudAuth();
                    setDrawerOpen(false);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold cursor-pointer"
                >
                  <CloudOff className="w-4 h-4" />
                  <span>Conectar Conta à Nuvem (1 clique)</span>
                </button>
              )}

              <PWAInstallButton collapsed={false} />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDarkMode(!darkMode)}
                  className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
                >
                  {darkMode ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-slate-500" />}
                  <span>{darkMode ? 'Tema Claro' : 'Tema Escuro'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onLogout();
                  }}
                  className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-xs font-bold cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sair</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
