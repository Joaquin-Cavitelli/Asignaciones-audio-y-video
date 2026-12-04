import React, { useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  ClipboardList,
  LogIn,
  LogOut,
  Menu,
  Mic,
  Settings,
  Sliders,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';

export type NavTab =
  | 'schedule'
  | 'generator'
  | 'pdf'
  | 'people'
  | 'microfonistas'
  | 'stats'
  | 'settings';

interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  orgName: string;
  user: User | null;
  isAdmin: boolean;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: 'schedule', label: 'Cronograma', shortLabel: 'Agenda', icon: CalendarDays },
  { id: 'generator', label: 'Generador', shortLabel: 'Generar', icon: Sparkles, adminOnly: true },
  { id: 'pdf', label: 'Asignaciones', shortLabel: 'Asignar', icon: ClipboardList, adminOnly: true },
  { id: 'people', label: 'Equipo', shortLabel: 'Equipo', icon: Users },
  { id: 'microfonistas', label: 'Microfonistas', shortLabel: 'Micros', icon: Mic },
  { id: 'stats', label: 'Estadísticas', shortLabel: 'Datos', icon: BarChart3 },
  { id: 'settings', label: 'Configuración', shortLabel: 'Ajustes', icon: Settings, adminOnly: true },
];

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  orgName,
  user,
  isAdmin,
  authLoading,
  onSignIn,
  onSignOut,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-16 px-5 flex items-center border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 truncate">
            {orgName || 'Gestor de Reuniones'}
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {(isAdmin
            ? NAV_ITEMS
            : NAV_ITEMS.filter(
                (i) => i.id === 'schedule' || i.id === 'microfonistas'
              )
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const disabledForViewer = item.adminOnly && !isAdmin;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : disabledForViewer
                    ? 'text-slate-400 hover:bg-slate-50 hover:text-slate-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.id === 'schedule' && !isAdmin ? 'Agenda' : item.label}</span>
                </span>
                {item.adminOnly && !isAdmin && (
                  <span className="text-[11px] font-normal text-slate-400">Admin</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200">
          {user ? (
            <div className="space-y-2.5">
              <div className="text-xs text-slate-500 truncate">
                <div className="font-semibold text-slate-900 truncate">
                  {user.displayName || user.email}
                </div>
                <div className="text-slate-500 truncate">
                  {isAdmin ? 'Administrador verificado' : 'Modo solo lectura'}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Cerrar sesión
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={authLoading}
              onClick={onSignIn}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              Acceso Admin
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Compact Top Header (admin only) */}
      {isAdmin && (
        <header className="lg:hidden sticky top-0 z-30 h-12 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-bold text-slate-900 truncate">
              {currentNav?.label || orgName}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Menú de cuenta y opciones"
                className="min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Sliders className="w-4 h-4" />
                <span>Admin</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={authLoading}
                onClick={onSignIn}
                className="min-h-[40px] px-3 flex items-center gap-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                Admin
              </button>
            )}
          </div>
        </header>
      )}

      {/* Main Content Area */}
      <div className={`flex-1 lg:pl-64 flex flex-col min-w-0 ${isAdmin ? 'pb-18' : 'pb-24'} lg:pb-8`}>
        {/* Desktop Top Breadcrumb Bar */}
        <div className="hidden lg:flex h-16 px-8 bg-white border-b border-slate-200 items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0">
            <span className="truncate">{orgName}</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900 whitespace-nowrap">
              {currentNav?.label}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isAdmin && (
              <button
                type="button"
                disabled={authLoading}
                onClick={onSignIn}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {user ? 'Cambiar cuenta Admin' : 'Iniciar sesión Admin'}
              </button>
            )}
            {isAdmin && (
              <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
                {user?.email} · Administrador
              </span>
            )}
          </div>
        </div>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (h-14 = 56px) */}
      {isAdmin ? (
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 items-center">
          {(['schedule', 'generator', 'pdf', 'people'] as NavTab[]).map((tabId) => {
            const item = NAV_ITEMS.find((i) => i.id === tabId)!;
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  isActive ? 'text-slate-900 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] leading-none">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'microfonistas' || activeTab === 'stats' || activeTab === 'settings'
                ? 'text-slate-900 font-semibold'
                : 'text-slate-500'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] leading-none">Más</span>
          </button>
        </nav>
      ) : (
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-20 bg-slate-900 border-t border-slate-800 shadow-[0_-4px_18px_rgba(15,23,42,0.12)] grid grid-cols-2 gap-2 px-2.5 py-2 items-center">
          {(['schedule', 'microfonistas'] as NavTab[]).map((tabId) => {
            const item = NAV_ITEMS.find((i) => i.id === tabId)!;
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const label = tabId === 'schedule' ? 'Agenda' : 'Microfonistas';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`h-full w-full rounded-xl flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white font-medium'
                }`}
              >
                <Icon className="w-6 h-6" />
                <span className="text-xs leading-none">{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Mobile Action Sheet for Stats, Settings & Account */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-3xl p-5 pb-7 space-y-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto mb-2" />
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <span className="text-sm font-bold text-slate-900">{orgName}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onSelectTab('microfonistas');
                setMobileMenuOpen(false);
              }}
              className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <Mic className="w-5 h-5 text-slate-600" />
              Microfonistas disponibles
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectTab('stats');
                setMobileMenuOpen(false);
              }}
              className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <BarChart3 className="w-5 h-5 text-slate-600" />
              Estadísticas e Historial
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectTab('settings');
                setMobileMenuOpen(false);
              }}
              className="w-full min-h-[48px] px-4 rounded-xl flex items-center justify-between text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Settings className="w-5 h-5 text-slate-600" />
                Configuración de Reuniones y Tareas
              </span>
              {!isAdmin && <span className="text-xs text-slate-400">Admin</span>}
            </button>

            <div className="pt-2 border-t border-slate-100">
              {user ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {user.email}
                    </div>
                    <div className="text-xs text-slate-500">
                      {isAdmin ? 'Administrador autorizado' : 'Sin permisos de edición'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSignOut();
                      setMobileMenuOpen(false);
                    }}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    Salir
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onSignIn();
                    setMobileMenuOpen(false);
                  }}
                  className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <LogIn className="w-4 h-4" />
                  Iniciar sesión como Administrador
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
