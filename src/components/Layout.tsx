import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Calculator,
  ClipboardCheck,
  Database,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Menu,
  Plus,
  ScanLine,
  Settings,
  ShieldAlert,
  UserCircle,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { NavSection } from '../types/domain';
import { HelpModal } from './HelpModal';
import { StorageStatusBadge } from './StorageStatusBadge';

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'projects', label: 'Survey Projects', icon: FolderKanban },
  { id: 'sampling', label: 'Sampling Planner', icon: Calculator },
  { id: 'collection', label: 'Data Collection', icon: Database },
  { id: 'smart-station', label: 'Smart Station', icon: ScanLine },
  { id: 'quality', label: 'Data Quality', icon: ShieldAlert },
  { id: 'analysis', label: 'Statistical Analysis', icon: BarChart3 },
  { id: 'compliance', label: 'Compliance & Evidence', icon: ClipboardCheck },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Layout: React.FC<{
  activeNav: NavSection;
  onNavigate: (nav: NavSection) => void;
  onOpenCreateWizard: () => void;
  children: React.ReactNode;
}> = ({ activeNav, onNavigate, onOpenCreateWizard, children }) => {
  const {
    state,
    currentUser,
    permissions,
    activeSurvey,
    setActiveSurveyId,
    setCurrentUserId,
    storageMode,
    workspaceViewState,
    selectedOrganisationId,
    authOrganisations,
    appEnv,
    supabaseProjectRef,
  } = useAppStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const activeCloudOrg = selectedOrganisationId
    ? authOrganisations.find((m) => m.organisationId === selectedOrganisationId) || null
    : null;
  const sidebarOrgLabel =
    storageMode === 'production'
      ? activeCloudOrg?.organisationName || selectedOrganisationId || 'Cloud Organisation'
      : 'Definite Weight';
  const sidebarEnvLabel =
    appEnv === 'staging'
      ? storageMode === 'production'
        ? 'STAGING · Cloud'
        : 'STAGING Environment'
      : storageMode === 'production'
      ? 'Cloud Workspace'
      : 'Demo Workspace';
  const workspaceLoadedForActions =
    storageMode === 'demo' || workspaceViewState === 'loaded';

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label || 'Overview';

  const SidebarContent = () => (
    <div className="flex h-full flex-col bg-[#0B1726] text-slate-200">
      {/* Brand Mark */}
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div className="min-w-0">
          <div className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Definite Weight™
          </div>
          <div className="text-[11px] text-slate-400 whitespace-nowrap">
            Survey Intelligence Engine
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Main navigation" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#2463A6] text-white'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom Workspace Block */}
      <div className="border-t border-white/10 px-4 py-3.5 text-xs">
        <div className="space-y-1 text-[11px] text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span>Organisation:</span>
            <span className="truncate font-medium text-slate-200">{sidebarOrgLabel}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Environment:</span>
            <span
              className={`font-medium ${
                appEnv === 'staging'
                  ? 'text-amber-300'
                  : storageMode === 'production'
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }`}
              title={supabaseProjectRef ? `Project ref: ${supabaseProjectRef}` : undefined}
            >
              {sidebarEnvLabel}
            </span>
          </div>
        </div>

        <div className="mt-3 border-t border-white/10 pt-3">
          <label htmlFor="sidebar-user-select" className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-400">
            <UserCircle className="h-3.5 w-3.5" />
            <span>Active Profile & Role</span>
          </label>
          <select
            id="sidebar-user-select"
            value={currentUser.id}
            onChange={(e) => setCurrentUserId(e.target.value)}
            className="w-full rounded border border-white/15 bg-[#10243A] px-2 py-1.5 text-xs text-white focus-visible:outline-2 focus-visible:outline-[#2463A6]"
          >
            {state.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          className="mt-2.5 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-slate-300 transition-colors hover:bg-white/8 hover:text-white"
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" />
          <span>Help & Documentation</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#172B3A]">
      {/* Desktop Fixed Sidebar (250px) */}
      <aside className="no-print hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[250px]">
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[260px] max-w-[85vw]">
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main Content Wrapper */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[250px]">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 border-b border-[#E2E8F0] bg-white px-4 py-2.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-md border border-[#E2E8F0] p-2 text-[#172B3A] hover:bg-[#F5F7FA] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Breadcrumb */}
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#64748B]">
                <button
                  type="button"
                  onClick={() => onNavigate('overview')}
                  className="hover:text-[#172B3A] whitespace-nowrap"
                >
                  Definite Weight
                </button>
                <span aria-hidden="true">/</span>
                <span className="font-semibold text-[#172B3A] whitespace-nowrap">
                  {currentNavLabel}
                </span>
              </nav>

              {storageMode === 'demo' && (
                <>
                  <span className="hidden text-xs text-[#64748B] xl:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="hidden text-xs font-medium text-[#D98B20] xl:inline whitespace-nowrap">
                    DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS
                  </span>
                </>
              )}

              {appEnv === 'staging' && (
                <span
                  className="hidden rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-amber-900 xl:inline whitespace-nowrap"
                  title={
                    supabaseProjectRef
                      ? `Staging environment connected to ${supabaseProjectRef}`
                      : 'Staging environment active'
                  }
                >
                  STAGING{supabaseProjectRef ? ` · ${supabaseProjectRef}` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden md:flex">
                <StorageStatusBadge compact onClick={() => onNavigate('settings')} />
              </div>
              {workspaceLoadedForActions && (
                <div className="hidden items-center gap-2 sm:flex">
                  <label htmlFor="global-survey-selector" className="text-xs text-[#64748B] whitespace-nowrap">
                    Active Survey:
                  </label>
                  <select
                    id="global-survey-selector"
                    value={activeSurvey?.id || ''}
                    onChange={(e) => setActiveSurveyId(e.target.value)}
                    disabled={state.surveys.length === 0}
                    className="max-w-[230px] rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] focus-visible:outline-2 focus-visible:outline-[#2463A6] disabled:opacity-50"
                  >
                    {state.surveys.length === 0 ? (
                      <option value="">No surveys yet</option>
                    ) : (
                      state.surveys.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.referenceId} · {s.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {workspaceLoadedForActions && permissions.canManageSurveys && activeNav !== 'overview' && activeNav !== 'projects' && (
                <button
                  type="button"
                  onClick={onOpenCreateWizard}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0B1726] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create New Survey</span>
                </button>
              )}
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#D98B20] xl:hidden">
            <span>
              {storageMode === 'demo'
                ? 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS'
                : `${sidebarOrgLabel} · ${sidebarEnvLabel}`}
            </span>
            <span className="md:hidden">
              <StorageStatusBadge compact onClick={() => onNavigate('settings')} />
            </span>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1360px]">{children}</div>
        </main>
      </div>

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
};
