import React, { Suspense, lazy, useState } from 'react';
import { AlertTriangle, FolderPlus, Loader2, RefreshCw, Settings, Upload } from 'lucide-react';
import { AppProvider, useAppStore } from './store/useAppStore';
import type { NavSection } from './types/domain';
import { Layout } from './components/Layout';
import { CreateSurveyWizard } from './components/CreateSurveyWizard';
import { OverviewPage } from './pages/OverviewPage';

const SurveyProjectsPage = lazy(() =>
  import('./pages/SurveyProjectsPage').then((m) => ({ default: m.SurveyProjectsPage }))
);
const SamplingPlannerPage = lazy(() =>
  import('./pages/SamplingPlannerPage').then((m) => ({ default: m.SamplingPlannerPage }))
);
const DataCollectionPage = lazy(() =>
  import('./pages/DataCollectionPage').then((m) => ({ default: m.DataCollectionPage }))
);
const DataQualityPage = lazy(() =>
  import('./pages/DataQualityPage').then((m) => ({ default: m.DataQualityPage }))
);
const StatisticalAnalysisPage = lazy(() =>
  import('./pages/StatisticalAnalysisPage').then((m) => ({ default: m.StatisticalAnalysisPage }))
);
const ComplianceEvidencePage = lazy(() =>
  import('./pages/ComplianceEvidencePage').then((m) => ({ default: m.ComplianceEvidencePage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const SmartStationPage = lazy(() =>
  import('./pages/SmartStationPage').then((m) => ({ default: m.SmartStationPage }))
);

function WorkspaceShell() {
  const {
    storageMode,
    workspaceViewState,
    selectedOrganisationId,
    authOrganisations,
    cloudError,
    canInitializeEmptyWorkspace,
    initializeCloudWorkspace,
    reloadCloudWorkspace,
  } = useAppStore();
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [collectionTab, setCollectionTab] = useState<'records' | 'add' | 'csv' | 'baggage'>('records');
  const [smartStationTab, setSmartStationTab] = useState<'overview' | 'monitor' | 'flights' | 'management' | 'sync'>('overview');
  const [smartStationTabSeq, setSmartStationTabSeq] = useState(0);
  const [initializingEmpty, setInitializingEmpty] = useState(false);

  const handleOpenImport = () => {
    setCollectionTab('csv');
    setActiveNav('collection');
  };

  const handleNavigate = (nav: NavSection) => {
    if (nav === 'collection') {
      setCollectionTab('records');
    }
    if (nav === 'smart-station') {
      setSmartStationTab('overview');
    }
    setActiveNav(nav);
  };

  const handleOpenSmartStationIntegration = () => {
    setSmartStationTab('sync');
    setSmartStationTabSeq((n) => n + 1);
    setActiveNav('smart-station');
  };

  const activeOrgMembership = selectedOrganisationId
    ? authOrganisations.find((m) => m.organisationId === selectedOrganisationId) || null
    : null;
  const activeOrgLabel = activeOrgMembership?.organisationName || selectedOrganisationId || 'Organisation';
  const showIsolationGate =
    storageMode === 'production' &&
    activeNav !== 'settings' &&
    (workspaceViewState === 'loading' ||
      workspaceViewState === 'empty_org' ||
      workspaceViewState === 'error');

  return (
    <Layout
      activeNav={activeNav}
      onNavigate={handleNavigate}
      onOpenCreateWizard={() => setWizardOpen(true)}
    >
      {showIsolationGate ? (
        <section className="mx-auto max-w-2xl rounded-lg border border-[#E2E8F0] bg-white p-8 text-center shadow-sm">
          {workspaceViewState === 'loading' && (
            <div className="space-y-3">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#2463A6]" />
              <h1 className="text-lg font-semibold text-[#10243A]">
                Loading workspace for {activeOrgLabel}
              </h1>
              <p className="text-xs text-[#64748B]">
                Previous organisation data has been cleared while verifying membership and fetching the authorised cloud snapshot.
              </p>
            </div>
          )}

          {workspaceViewState === 'empty_org' && (
            <div className="space-y-4">
              <FolderPlus className="mx-auto h-8 w-8 text-[#2463A6]" />
              <h1 className="text-lg font-semibold text-[#10243A]">
                No cloud workspace exists yet for {activeOrgLabel}
              </h1>
              <p className="text-xs leading-relaxed text-[#64748B]">
                This organisation is currently empty. Previous organisation records and local demo data are intentionally not loaded or uploaded automatically.
              </p>
              {cloudError && (
                <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {cloudError}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {canInitializeEmptyWorkspace ? (
                  <button
                    type="button"
                    disabled={initializingEmpty}
                    onClick={async () => {
                      setInitializingEmpty(true);
                      await initializeCloudWorkspace();
                      setInitializingEmpty(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A] disabled:opacity-60"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>{initializingEmpty ? 'Creating…' : 'Create Empty Workspace'}</span>
                  </button>
                ) : (
                  <span className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    An Administrator or Survey Manager must initialise this organisation workspace.
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleNavigate('settings')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#172B3A] hover:bg-[#EAF2FA]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import / Manage in Settings</span>
                </button>
              </div>
            </div>
          )}

          {workspaceViewState === 'error' && (
            <div className="space-y-4">
              <AlertTriangle className="mx-auto h-8 w-8 text-[#C74646]" />
              <h1 className="text-lg font-semibold text-[#10243A]">
                Unable to load workspace for {activeOrgLabel}
              </h1>
              <p className="text-xs leading-relaxed text-[#64748B]">
                {cloudError || 'Cloud workspace loading failed. Autosave is disabled and previous organisation data remains hidden.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    void reloadCloudWorkspace();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry Loading</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigate('settings')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#172B3A] hover:bg-[#EAF2FA]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>Open Settings</span>
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <Suspense
          fallback={
            <div className="flex min-h-[240px] items-center justify-center rounded-lg border border-[#E2E8F0] bg-white p-8 text-xs text-[#64748B]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2463A6]" />
              Loading module…
            </div>
          }
        >
          {activeNav === 'overview' && (
            <OverviewPage
              onNavigate={handleNavigate}
              onOpenCreateWizard={() => setWizardOpen(true)}
              onOpenImport={handleOpenImport}
            />
          )}
          {activeNav === 'projects' && (
            <SurveyProjectsPage
              onNavigate={handleNavigate}
              onOpenCreateWizard={() => setWizardOpen(true)}
            />
          )}
          {activeNav === 'sampling' && <SamplingPlannerPage />}
          {activeNav === 'collection' && (
            <DataCollectionPage key={collectionTab} initialTab={collectionTab} />
          )}
          {activeNav === 'smart-station' && (
            <SmartStationPage
              key={`${smartStationTab}-${smartStationTabSeq}`}
              initialSubTab={smartStationTab}
            />
          )}
          {activeNav === 'quality' && <DataQualityPage />}
          {activeNav === 'analysis' && <StatisticalAnalysisPage />}
          {activeNav === 'compliance' && <ComplianceEvidencePage onNavigate={handleNavigate} />}
          {activeNav === 'reports' && (
            <ReportsPage
              onNavigate={handleNavigate}
              onOpenStationIntegration={handleOpenSmartStationIntegration}
            />
          )}
          {activeNav === 'settings' && <SettingsPage />}
        </Suspense>
      )}

      <CreateSurveyWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onComplete={() => setActiveNav('projects')}
      />
    </Layout>
  );
}

export default function App() {
  return (
    <AppProvider>
      <WorkspaceShell />
    </AppProvider>
  );
}

