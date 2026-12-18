import React from 'react';
import {
  Sun,
  Moon,
  School,
  LogOut,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { Teacher } from '../types';
import PWAInstallButton from './PWAInstallButton';
import { getNavigationItemsForTeacher, isManagementProfile } from '../utils/navigationConfig';

interface SidebarProps {
  currentView: string;
  setView: (view: string) => void;
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  teacher: Teacher;
  onLogout: () => void;
}

export default function Sidebar({
  currentView,
  setView,
  darkMode,
  setDarkMode,
  collapsed,
  setCollapsed,
  teacher,
  onLogout
}: SidebarProps) {
  const isAdmin = isManagementProfile(teacher);
  const menuItems = getNavigationItemsForTeacher(teacher);
  const pedagogicalItems = menuItems.filter((item) => item.section === 'pedagogico');
  const managementItems = menuItems.filter((item) => item.section === 'gestao');

  const renderItemButton = (item: (typeof menuItems)[number]) => {
    const Icon = item.icon;
    const isActive = currentView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setView(item.id)}
        className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-hidden ${
          isActive
            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 shadow-2xs font-bold'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
        } ${collapsed ? 'justify-center px-2' : ''}`}
        id={`sidebar-item-${item.id}`}
        title={collapsed ? item.label : undefined}
        aria-current={isActive ? 'page' : undefined}
      >
        <Icon
          className={`w-4 h-4 shrink-0 transition-colors ${
            isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
          }`}
        />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  return (
    <aside
      className={`hidden lg:flex bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex-col justify-between transition-all duration-300 relative shrink-0 ${
        collapsed ? 'w-16' : 'w-64'
      }`}
      id="main-sidebar"
    >
      {/* Toggle collapse button */}
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="absolute top-1/2 -right-3 -translate-y-1/2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1 rounded-full text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 z-50 cursor-pointer shadow-xs"
        id="btn-collapse-sidebar"
        aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
      >
        {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
      </button>

      <div className="flex-1 flex flex-col min-h-0">
        {/* App Branding */}
        <div
          className={`p-5 flex items-center space-x-3 border-b border-slate-200 dark:border-slate-800/60 shrink-0 ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          <div className="p-2 bg-blue-600 text-white rounded-lg flex items-center justify-center shadow-xs shrink-0">
            <School className="w-5 h-5" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-slate-950 dark:text-white leading-none tracking-tight truncate">
                EduGestor IA
              </h1>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold tracking-wider uppercase mt-1 inline-block">
                {isAdmin ? 'Gestão Escolar' : 'Docência Diária'}
              </span>
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="p-3 space-y-4 overflow-y-auto flex-1">
          <div className="space-y-1">
            {!collapsed && (
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {isAdmin ? 'Pedagógico' : 'Menu Principal'}
              </p>
            )}
            {pedagogicalItems.map(renderItemButton)}
          </div>

          {managementItems.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800/70">
              {!collapsed && (
                <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {isAdmin ? 'Gestão & Rede' : 'Minha Escola'}
                </p>
              )}
              {managementItems.map(renderItemButton)}
            </div>
          )}
        </nav>
      </div>

      {/* Footer Controls */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800/60 space-y-2 shrink-0">
        <PWAInstallButton collapsed={collapsed} />

        <button
          type="button"
          onClick={() => setDarkMode(!darkMode)}
          className={`w-full flex items-center space-x-3 p-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer ${
            collapsed ? 'justify-center' : ''
          }`}
          id="btn-toggle-theme"
          title="Alternar Tema"
        >
          {darkMode ? (
            <>
              <Sun className="w-4 h-4 text-amber-500 shrink-0" />
              {!collapsed && <span>Tema Claro</span>}
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-slate-400 shrink-0" />
              {!collapsed && <span>Tema Escuro</span>}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onLogout}
          className={`w-full flex items-center space-x-3 p-2.5 rounded-lg text-xs font-bold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 hover:text-rose-600 transition-colors cursor-pointer ${
            collapsed ? 'justify-center' : ''
          }`}
          id="btn-logout"
          title="Sair da Conta"
        >
          <LogOut className="w-4 h-4 text-rose-500 shrink-0" />
          {!collapsed && <span>Sair do Sistema</span>}
        </button>

        {!collapsed && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg flex items-center space-x-2 border border-slate-200 dark:border-slate-700">
            <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-950 flex items-center justify-center font-bold text-xs text-blue-700 dark:text-blue-400 shrink-0">
              {teacher.name.charAt(0).toUpperCase()}
            </div>
            <div className="truncate text-[10px]">
              <p className="font-bold text-slate-700 dark:text-slate-200 truncate">{teacher.name}</p>
              <p className="text-slate-400 truncate uppercase tracking-wider font-extrabold">{teacher.role}</p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
