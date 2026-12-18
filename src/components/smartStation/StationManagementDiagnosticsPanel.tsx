import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { SmartStation } from '../../types/domain';
import { StationStatusBadge } from './StationStatusBadge';

export const StationManagementDiagnosticsPanel: React.FC<{
  selectedStationId: string;
  onSelectStationId: (id: string) => void;
  viewFilter?: 'overview' | 'management' | 'diagnostics' | 'all';
}> = ({ selectedStationId, onSelectStationId, viewFilter = 'all' }) => {
  const {
    state,
    registerSmartStation,
    updateSmartStation,
    sendStationHeartbeat,
    runStationDiagnostics,
    permissions,
  } = useAppStore();

  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [newStationId, setNewStationId] = useState('STN-MUC-H12-04');
  const [newStationName, setNewStationName] = useState('MUC T2 Gate H12 Smart Station');
  const [newAirport, setNewAirport] = useState('MUC');
  const [newGate, setNewGate] = useState('H12');
  const [newDeviceId, setNewDeviceId] = useState(state.devices[0]?.deviceId || 'DW-SC-01');
  const [newSurveyId, setNewSurveyId] = useState(state.activeSurveyId || state.surveys[0]?.id || '');
  const [newFlightId, setNewFlightId] = useState(state.flights[0]?.id || '');
  const [diagResult, setDiagResult] = useState<{ ok: boolean; summary: string; issues: string[] } | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const selectedStation =
    state.smartStations.find((s) => s.stationId === selectedStationId) || state.smartStations[0];

  // Overview KPIs (all 10 required metrics)
  const kpis = useMemo(() => {
    const stations = state.smartStations;
    const totalStations = stations.length;
    const onlineStations = stations.filter((s) => s.connectivityStatus === 'Online').length;
    const offlineStations = stations.filter((s) => s.connectivityStatus === 'Offline').length;
    const measuringStations = stations.filter((s) => s.operationalStatus === 'MEASURING').length;

    const smartMeas = state.passengerMeasurements.filter(
      (m) =>
        m.captureSource === 'smart-station-simulated' ||
        m.captureSource === 'smart-station-hardware'
    );
    const todayStr = new Date().toISOString().slice(0, 10);
    const capturesToday = smartMeas.filter(
      (m) => m.date === todayStr || m.measurementTimestamp?.startsWith(todayStr)
    ).length;

    const syncedLogsCount = state.stationIngestionLogs.filter(
      (l) => l.outcome === 'Accepted' || l.outcome === 'Synced'
    ).length;
    const pendingOffline = state.stationQueue.filter(
      (q) => q.status === 'Pending' || q.status === 'Retrying'
    ).length;
    const rejectedCount = state.stationIngestionLogs.filter(
      (l) => l.outcome === 'Rejected'
    ).length;
    const activeSurveyFlightIds = new Set(
      stations.map((s) => s.currentFlightId).filter(Boolean)
    );

    return {
      totalStations,
      onlineStations,
      offlineStations,
      measuringStations,
      capturesToday,
      successfullySynced: smartMeas.filter((m) => m.synchronisationStatus === 'Synced').length + syncedLogsCount,
      pendingOffline,
      rejectedCount,
      activeSurveyFlights: activeSurveyFlightIds.size,
      totalAccepted: smartMeas.filter((m) => m.validationStatus !== 'Rejected').length,
    };
  }, [state.smartStations, state.passengerMeasurements, state.stationIngestionLogs, state.stationQueue]);

  const stationMeasurements = useMemo(() => {
    if (!selectedStation) return [];
    return state.passengerMeasurements.filter((m) => m.stationId === selectedStation.stationId);
  }, [state.passengerMeasurements, selectedStation]);

  const stationSamplingEvents = useMemo(() => {
    if (!selectedStation) return [];
    return state.stationSamplingEvents.filter((e) => e.stationId === selectedStation.stationId);
  }, [state.stationSamplingEvents, selectedStation]);

  const linkedDevice = state.devices.find((d) => d.deviceId === selectedStation?.deviceId);
  const pendingForSelected = state.stationQueue.filter(
    (q) =>
      q.stationId === selectedStation?.stationId &&
      (q.status === 'Pending' || q.status === 'Retrying')
  ).length;

  const handleRegisterStation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStationId.trim()) return;
    if (state.smartStations.some((s) => s.stationId === newStationId.trim().toUpperCase())) {
      setActionError(`Station ID '${newStationId.trim().toUpperCase()}' already exists.`);
      return;
    }
    const created: SmartStation = {
      stationId: newStationId.trim().toUpperCase(),
      stationName: newStationName.trim() || newStationId.trim().toUpperCase(),
      airport: newAirport.trim().toUpperCase(),
      boardingGate: newGate.trim().toUpperCase(),
      deviceId: newDeviceId,
      hardwareModel: 'Definite Weight Gate Platform Mk I (Provisional)',
      hardwareVersion: 'DW-HW-1.0-PROV',
      firmwareVersion: '1.4.2-sim',
      softwareVersion: '2.1.0',
      connectivityStatus: 'Online',
      operationalStatus: 'WAITING FOR PASSENGER',
      maintenanceStatus: 'Operational',
      operatingMode: 'SIMULATOR',
      currentSurveyId: newSurveyId,
      currentFlightId: newFlightId,
      samplingRule: {
        method: 'interval',
        mode: 'SAMPLE_ONLY',
        probability: 0.35,
        intervalN: 3,
        randomStartOffset: 1,
      },
      stabilityConfig: {
        windowMs: 2200,
        maxSpreadKg: 0.3,
        minLoadKg: 10.0,
        overloadKg: 250.0,
        zeroToleranceKg: 0.3,
        samplingRateHz: 10,
      },
      lastHeartbeat: new Date().toISOString(),
      lastSuccessfulSync: new Date().toISOString(),
      lastError: null,
      zeroOffsetKg: 0.0,
      currentRawWeightKg: 0.0,
      sensorConnected: true,
      scannerConnected: true,
      cpuHealthy: true,
      simulated: true,
    };
    registerSmartStation(created);
    onSelectStationId(created.stationId);
    setShowRegisterModal(false);
    setActionError(null);
  };

  const handleExportDiagnostics = () => {
    if (!selectedStation) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      station: selectedStation,
      linkedDevice,
      pendingQueueRecords: pendingForSelected,
      recentLogs: state.stationIngestionLogs.filter((l) => l.stationId === selectedStation.stationId).slice(0, 30),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `diagnostics_${selectedStation.stationId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const showOverview = viewFilter === 'all' || viewFilter === 'overview';
  const showManagement = viewFilter === 'all' || viewFilter === 'management';
  const showDiagnostics = viewFilter === 'all' || viewFilter === 'diagnostics';

  return (
    <div className="space-y-5">
      {/* Section 1: Station Overview Dashboard (10 KPIs + Live Multi-Station Table) */}
      {showOverview && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: 'Registered Stations', val: kpis.totalStations },
              { label: 'Online Stations', val: kpis.onlineStations },
              { label: 'Offline Stations', val: kpis.offlineStations },
              { label: 'Currently Measuring', val: kpis.measuringStations },
              { label: 'Captures Today', val: kpis.capturesToday },
              { label: 'Successfully Synced', val: kpis.successfullySynced },
              { label: 'Pending Offline Records', val: kpis.pendingOffline },
              { label: 'Rejected Measurements', val: kpis.rejectedCount },
              { label: 'Active Survey Flights', val: kpis.activeSurveyFlights },
              { label: 'Total Accepted (Smart)', val: kpis.totalAccepted },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3"
              >
                <div className="text-[11px] font-medium text-[#64748B]">{card.label}</div>
                <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#172B3A]">
                  {card.val}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div>
                <h3 className="font-display text-sm font-bold text-[#172B3A]">
                  Live Smart Station Network
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Click any station row to inspect status, measurement history, sampling counts, and hardware diagnostics.
                </p>
              </div>
              {permissions.canManageSettings && (
                <button
                  type="button"
                  onClick={() => setShowRegisterModal((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B1726]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Register Station</span>
                </button>
              )}
            </div>

            {actionError && (
              <div className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {actionError}
              </div>
            )}

            {showRegisterModal && (
              <form
                onSubmit={handleRegisterStation}
                className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-4"
              >
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Station ID
                  </label>
                  <input
                    type="text"
                    value={newStationId}
                    onChange={(e) => setNewStationId(e.target.value)}
                    className="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Station Name
                  </label>
                  <input
                    type="text"
                    value={newStationName}
                    onChange={(e) => setNewStationName(e.target.value)}
                    className="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Airport & Gate
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={3}
                      value={newAirport}
                      onChange={(e) => setNewAirport(e.target.value)}
                      className="w-1/2 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                    />
                    <input
                      type="text"
                      value={newGate}
                      onChange={(e) => setNewGate(e.target.value)}
                      className="w-1/2 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Linked Scale Device
                  </label>
                  <select
                    value={newDeviceId}
                    onChange={(e) => setNewDeviceId(e.target.value)}
                    className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                  >
                    {state.devices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.deviceId} · {d.model}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Assigned Survey
                  </label>
                  <select
                    value={newSurveyId}
                    onChange={(e) => setNewSurveyId(e.target.value)}
                    className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                  >
                    {state.surveys.map((sv) => (
                      <option key={sv.id} value={sv.id}>
                        {sv.referenceId}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                    Assigned Flight
                  </label>
                  <select
                    value={newFlightId}
                    onChange={(e) => setNewFlightId(e.target.value)}
                    className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                  >
                    {state.flights.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.flightNumber} ({f.routeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 flex items-end justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRegisterModal(false)}
                    className="rounded border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#475569]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-[#2463A6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D518A]"
                  >
                    Register Station
                  </button>
                </div>
              </form>
            )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                    <th className="py-2 pr-3">Station ID</th>
                    <th className="py-2 pr-3">Airport</th>
                    <th className="py-2 pr-3">Boarding Gate</th>
                    <th className="py-2 pr-3">Flight</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Last Sync</th>
                    <th className="py-2 text-right">Measurements</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {state.smartStations.map((st) => {
                    const flight = state.flights.find((f) => f.id === st.currentFlightId);
                    const count = state.passengerMeasurements.filter(
                      (m) => m.stationId === st.stationId
                    ).length;
                    const isSelected = st.stationId === selectedStation?.stationId;
                    return (
                      <tr
                        key={st.stationId}
                        onClick={() => onSelectStationId(st.stationId)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-sky-50/70' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#172B3A]">
                          {st.stationId}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[#475569]">{st.airport}</td>
                        <td className="py-2.5 pr-3 font-mono text-[#475569]">{st.boardingGate}</td>
                        <td className="py-2.5 pr-3 font-mono text-[#172B3A]">
                          {flight ? `${flight.flightNumber} (${flight.routeCode})` : 'Unassigned'}
                        </td>
                        <td className="py-2.5 pr-3">
                          <StationStatusBadge status={st.operationalStatus} />
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B]">
                          {st.lastSuccessfulSync.replace('T', ' ').slice(0, 19)}
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold tabular-nums text-[#172B3A]">
                          {count}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Individual Station Inspector & Station Management (Section 8) */}
      {selectedStation && showManagement && (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <div className="flex items-center gap-2.5">
                <Server className="h-4 w-4 text-[#2463A6]" />
                <h3 className="font-display text-sm font-bold text-[#172B3A]">
                  Station Inspector & Lifecycle Management · {selectedStation.stationId}
                </h3>
                <StationStatusBadge status={selectedStation.operationalStatus} />
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                {selectedStation.stationName} · Device {selectedStation.deviceId} · Firmware {selectedStation.firmwareVersion}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const nextOnline = selectedStation.connectivityStatus === 'Offline';
                  updateSmartStation(
                    selectedStation.stationId,
                    {
                      connectivityStatus: nextOnline ? 'Online' : 'Offline',
                      operationalStatus:
                        selectedStation.maintenanceStatus !== 'Operational'
                          ? 'MAINTENANCE'
                          : nextOnline
                          ? 'WAITING FOR PASSENGER'
                          : 'OFFLINE',
                    },
                    `Toggled ${selectedStation.stationId} connectivity to ${nextOnline ? 'Online' : 'Offline'}`
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
              >
                {selectedStation.connectivityStatus === 'Online' ? (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-slate-600" />
                    <span>Set Offline</span>
                  </>
                ) : (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Set Online</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMaint =
                    selectedStation.maintenanceStatus === 'Operational'
                      ? 'Maintenance'
                      : 'Operational';
                  updateSmartStation(
                    selectedStation.stationId,
                    {
                      maintenanceStatus: nextMaint,
                      operationalStatus:
                        nextMaint === 'Maintenance'
                          ? 'MAINTENANCE'
                          : selectedStation.connectivityStatus === 'Online'
                          ? 'WAITING FOR PASSENGER'
                          : 'OFFLINE',
                    },
                    `Switched ${selectedStation.stationId} maintenance state to ${nextMaint}`
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
              >
                <Wrench className="h-3.5 w-3.5 text-amber-600" />
                <span>
                  {selectedStation.maintenanceStatus === 'Operational'
                    ? 'Enter Maintenance'
                    : 'Exit Maintenance'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => sendStationHeartbeat(selectedStation.stationId)}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
              >
                <Activity className="h-3.5 w-3.5 text-[#2463A6]" />
                <span>Send Heartbeat</span>
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Station Measurement History */}
            <div className="lg:col-span-7">
              <div className="mb-2 text-xs font-semibold text-[#172B3A]">
                Station Measurement History ({stationMeasurements.length} records)
              </div>
              {stationMeasurements.length === 0 ? (
                <div className="rounded border border-dashed border-[#CBD5E1] p-4 text-xs text-[#64748B]">
                  No measurements synced directly from {selectedStation.stationId} yet. Use Live Station Monitor to simulate captures.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded border border-[#E2E8F0]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-[#F8FAFC]">
                      <tr className="border-b border-[#E2E8F0] text-[10px] font-semibold uppercase text-[#64748B]">
                        <th className="px-2.5 py-1.5">ID</th>
                        <th className="px-2.5 py-1.5">Flight</th>
                        <th className="px-2.5 py-1.5">Category</th>
                        <th className="px-2.5 py-1.5 text-right">Combined Mass</th>
                        <th className="px-2.5 py-1.5">Sync</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {stationMeasurements.map((m) => (
                        <tr key={m.id}>
                          <td className="px-2.5 py-1.5 font-mono text-[11px]">{m.id}</td>
                          <td className="px-2.5 py-1.5 font-mono text-[11px]">{m.flightNumber}</td>
                          <td className="px-2.5 py-1.5">{m.passengerCategory}</td>
                          <td className="px-2.5 py-1.5 text-right font-mono tabular-nums font-medium">
                            {m.measuredMassKg.toFixed(1)} kg
                          </td>
                          <td className="px-2.5 py-1.5 text-[11px] text-emerald-700">
                            {m.synchronisationStatus || 'Synced'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Station Sampling Non-Replacement Events */}
            <div className="lg:col-span-5">
              <div className="mb-2 text-xs font-semibold text-[#172B3A]">
                Sampling Audit Counters (No Replacement on Decline)
              </div>
              {stationSamplingEvents.length === 0 ? (
                <div className="rounded border border-dashed border-[#CBD5E1] p-4 text-xs text-[#64748B]">
                  No sampling tallies logged on this station yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {stationSamplingEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold text-[#172B3A]">
                        <span>{ev.flightId} · {ev.selectionMethod}</span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          Eligible: {ev.eligibleCount}
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-1 font-mono text-[11px] text-[#475569]">
                        <div>Selected: {ev.selectedCount}</div>
                        <div>Measured: {ev.measuredCount}</div>
                        <div>Declined: {ev.declinedCount}</div>
                        <div>Unavail: {ev.unavailableCount}</div>
                        <div>Not Sel: {ev.notSelectedCount}</div>
                        <div>Excl: {ev.excludedCount}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Section 9: Hardware Diagnostics */}
      {selectedStation && showDiagnostics && (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <h3 className="font-display text-sm font-bold text-[#172B3A]">
                Hardware Diagnostics & Calibration Telemetry · {selectedStation.stationId}
              </h3>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Real-time telemetry snapshot. Simulator units report synthetic sensor checks; real hardware drivers are checked separately in Integration Settings.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  updateSmartStation(
                    selectedStation.stationId,
                    { zeroOffsetKg: 0.0, lastError: null },
                    `Zeroed tare offset on ${selectedStation.stationId}`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Re-Zero Tare</span>
              </button>
              <button
                type="button"
                onClick={() => setDiagResult(runStationDiagnostics(selectedStation.stationId))}
                className="inline-flex items-center gap-1.5 rounded bg-[#10243A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B1726]"
              >
                <Activity className="h-3.5 w-3.5" />
                <span>Run Self-Test</span>
              </button>
              <button
                type="button"
                onClick={handleExportDiagnostics}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Log</span>
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              {
                label: 'Load-Cell Status',
                val: selectedStation.sensorConnected ? 'Connected (4-Cell)' : 'Disconnected',
                ok: selectedStation.sensorConnected,
              },
              {
                label: 'BCBP Scanner Status',
                val: selectedStation.scannerConnected ? 'Optical Ready' : 'Offline',
                ok: selectedStation.scannerConnected,
              },
              {
                label: 'Edge CPU Health',
                val: selectedStation.cpuHealthy ? 'Nominal' : 'Fault',
                ok: selectedStation.cpuHealthy,
              },
              {
                label: 'Network & API Link',
                val:
                  selectedStation.connectivityStatus === 'Online'
                    ? 'Online (Sync Ready)'
                    : 'Offline (Queueing)',
                ok: selectedStation.connectivityStatus === 'Online',
              },
              {
                label: 'Zero Drift / Tare',
                val: `${selectedStation.zeroOffsetKg >= 0 ? '+' : ''}${selectedStation.zeroOffsetKg.toFixed(2)} kg`,
                ok: Math.abs(selectedStation.zeroOffsetKg) <= selectedStation.stabilityConfig.zeroToleranceKg,
              },
              {
                label: 'Raw Deck Weight',
                val: `${selectedStation.currentRawWeightKg.toFixed(1)} kg`,
                ok: true,
              },
              {
                label: 'Calibration Expiry',
                val: linkedDevice?.calibrationExpiryDate || 'Missing Cert',
                ok: Boolean(linkedDevice?.calibrationCertRef) && (!linkedDevice?.calibrationExpiryDate || new Date().toISOString().slice(0, 10) <= linkedDevice.calibrationExpiryDate),
              },
              {
                label: 'Pending Offline Queue',
                val: `${pendingForSelected} record(s)`,
                ok: pendingForSelected === 0,
              },
            ].map((item) => (
              <div key={item.label} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                <div className="text-[11px] text-[#64748B]">{item.label}</div>
                <div className="mt-1 flex items-center gap-1.5 font-mono font-semibold text-[#172B3A]">
                  {item.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                  )}
                  <span className="truncate">{item.val}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs">
            <div>
              <span className="font-semibold text-[#172B3A]">Last Error Message: </span>
              <span className="text-[#475569]">{selectedStation.lastError || 'None reported'}</span>
            </div>
            <div className="font-mono text-[11px] text-[#64748B]">
              Last Heartbeat: {selectedStation.lastHeartbeat.replace('T', ' ').slice(0, 19)}
            </div>
          </div>

          {diagResult && (
            <div
              className={`mt-3 rounded border p-3 text-xs ${
                diagResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <div className="font-semibold">{diagResult.summary}</div>
              {diagResult.issues.length > 0 && (
                <ul className="mt-1 list-disc pl-4">
                  {diagResult.issues.map((iss) => (
                    <li key={iss}>{iss}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
