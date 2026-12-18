import React, { useState } from 'react';
import { AppProvider } from './store/useAppStore';
import type { NavSection } from './types/domain';
import { Layout } from './components/Layout';
import { CreateSurveyWizard } from './components/CreateSurveyWizard';
import { OverviewPage } from './pages/OverviewPage';
import { SurveyProjectsPage } from './pages/SurveyProjectsPage';
import { SamplingPlannerPage } from './pages/SamplingPlannerPage';
import { DataCollectionPage } from './pages/DataCollectionPage';
import { DataQualityPage } from './pages/DataQualityPage';
import { StatisticalAnalysisPage } from './pages/StatisticalAnalysisPage';
import { ComplianceEvidencePage } from './pages/ComplianceEvidencePage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SmartStationPage } from './pages/SmartStationPage';

function WorkspaceShell() {
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [collectionTab, setCollectionTab] = useState<'records' | 'add' | 'csv' | 'baggage'>('records');
  const [smartStationTab, setSmartStationTab] = useState<'overview' | 'monitor' | 'flights' | 'management' | 'sync'>('overview');
  const [smartStationTabSeq, setSmartStationTabSeq] = useState(0);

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

  return (
    <Layout
      activeNav={activeNav}
      onNavigate={handleNavigate}
      onOpenCreateWizard={() => setWizardOpen(true)}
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
