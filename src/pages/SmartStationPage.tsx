import React, { useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  LayoutGrid,
  Plane,
  ScanLine,
  Sliders,
  Wrench,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { StationSimulatorPanel } from '../components/smartStation/StationSimulatorPanel';
import { FlightIntelligencePanel } from '../components/smartStation/FlightIntelligencePanel';
import { StationManagementDiagnosticsPanel } from '../components/smartStation/StationManagementDiagnosticsPanel';
import { SyncAndIntegrationPanel } from '../components/smartStation/SyncAndIntegrationPanel';
import { TelemetryPulseDot } from '../components/smartStation/TelemetryPulseDot';

type StationSubTab =
  | 'overview'
  | 'monitor'
  | 'flights'
  | 'management'
  | 'sync';

const SUB_TABS: {
  id: StationSubTab;
  label: string;
  sectionsHint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'overview',
    label: 'Station Overview',
    sectionsHint: 'Network KPIs & Live Stations',
    icon: LayoutGrid,
  },
  {
    id: 'monitor',
    label: 'Live Monitor & Capture',
    sectionsHint: 'Digital Twin · Auto-Capture · Validation',
    icon: ScanLine,
  },
  {
    id: 'flights',
    label: 'Flight Config & Intelligence',
    sectionsHint: 'Bindings · Distributions · Cohorts',
    icon: Plane,
  },
  {
    id: 'management',
    label: 'Management & Diagnostics',
    sectionsHint: 'Lifecycle · Calibration · Self-Test',
    icon: Wrench,
  },
  {
    id: 'sync',
    label: 'Live Sync & Integration',
    sectionsHint: 'Queue · API Contracts · Security',
    icon: ArrowRightLeft,
  },
];

export const SmartStationPage: React.FC<{ initialSubTab?: StationSubTab }> = ({
  initialSubTab = 'overview',
}) => {
  const { state, serverReadiness } = useAppStore();
  const [subTab, setSubTab] = useState<StationSubTab>(initialSubTab);
  const [selectedStationId, setSelectedStationId] = useState<string>(
    state.smartStations[0]?.stationId || ''
  );

  const activeStation =
    state.smartStations.find((s) => s.stationId === selectedStationId) ||
    state.smartStations[0];

  const onlineCount = state.smartStations.filter(
    (s) => s.connectivityStatus === 'Online'
  ).length;
  const pendingQueueCount = state.stationQueue.filter(
    (q) => q.status === 'Pending' || q.status === 'Retrying'
  ).length;

  return (
    <div className="min-w-0 space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl font-bold tracking-tight text-[#172B3A]">
              Smart Measurement Station
            </h1>
            <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-800">
              {state.stationIntegrationSettings.defaultOperatingMode === 'SIMULATOR'
                ? 'SIMULATOR MODE (MODE A)'
                : 'HARDWARE MODE (MODE B)'}
            </span>
          </div>
          <p className="mt-1 text-xs text-[#64748B]">
            Integrated gate weighing platform, BCBP PII-stripping scanner, 8-gate automated validation, offline queue sync, and flight mass intelligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-2 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5">
            <TelemetryPulseDot
              tone={
                onlineCount === 0
                  ? 'offline'
                  : serverReadiness?.inbound.configured &&
                    state.stationIntegrationSettings.defaultOperatingMode !== 'SIMULATOR'
                  ? 'live'
                  : 'simulator'
              }
            />
            <Activity className="h-3.5 w-3.5 text-emerald-600" />
            <span className="font-mono font-semibold tabular-nums text-[#172B3A]">
              {onlineCount}/{state.smartStations.length}
            </span>
            <span className="text-[#64748B]">Online</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5">
            <Sliders className="h-3.5 w-3.5 text-[#2463A6]" />
            <span className="font-mono font-semibold tabular-nums text-[#172B3A]">
              {pendingQueueCount}
            </span>
            <span className="text-[#64748B]">Queued Offline</span>
          </div>
        </div>
      </div>

      {/* Sub-Navigation Bar */}
      <div
        role="tablist"
        aria-label="Smart Station Sections"
        className="flex flex-wrap gap-1.5 rounded-lg border border-[#E2E8F0] bg-white p-1.5"
      >
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors ${
                active
                  ? 'bg-[#10243A] text-white'
                  : 'text-[#475569] hover:bg-[#F5F7FA] hover:text-[#172B3A]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold whitespace-nowrap">
                  <span>{t.label}</span>
                  {t.id === 'monitor' && onlineCount > 0 && (
                    <TelemetryPulseDot
                      tone={
                        state.smartStations.some((s) => s.operationalStatus === 'MEASURING')
                          ? 'measuring'
                          : serverReadiness?.inbound.configured &&
                            state.stationIntegrationSettings.defaultOperatingMode !== 'SIMULATOR'
                          ? 'live'
                          : 'simulator'
                      }
                    />
                  )}
                </div>
                <div
                  className={`text-[10px] whitespace-nowrap ${
                    active ? 'text-slate-300' : 'text-[#64748B]'
                  }`}
                >
                  {t.sectionsHint}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Sub-Tab Body */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          <StationManagementDiagnosticsPanel
            selectedStationId={activeStation?.stationId || ''}
            onSelectStationId={(id) => setSelectedStationId(id)}
            viewFilter="overview"
          />
          <StationManagementDiagnosticsPanel
            selectedStationId={activeStation?.stationId || ''}
            onSelectStationId={(id) => setSelectedStationId(id)}
            viewFilter="management"
          />
        </div>
      )}

      {subTab === 'monitor' && activeStation && (
        <StationSimulatorPanel
          selectedStationId={activeStation.stationId}
          onSelectStationId={(id) => setSelectedStationId(id)}
        />
      )}

      {subTab === 'flights' && <FlightIntelligencePanel />}

      {subTab === 'management' && (
        <StationManagementDiagnosticsPanel
          selectedStationId={activeStation?.stationId || ''}
          onSelectStationId={(id) => setSelectedStationId(id)}
          viewFilter="all"
        />
      )}

      {subTab === 'sync' && <SyncAndIntegrationPanel viewFilter="all" />}
    </div>
  );
};
