import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  DownloadCloud,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import type { GateTelemetrySnapshot, ServerReadinessReport } from '../../types/domain';

export type TelemetrySimScenario = 'normal' | 'unstable' | 'overload' | 'bag_overhang';

interface GateTelemetryPanelProps {
  telemetry: GateTelemetrySnapshot;
  lastLiveEventLabel: string | null;
  canCollectData: boolean;
  serverReadiness: ServerReadinessReport | null;
  serverReadinessLoading: boolean;
  verifyingEndpoints: boolean;
  pullingUpstream: boolean;
  onVerifyEndpoints: () => void;
  onPullUpstreamTelemetry: () => void;
  onPollHeartbeats: () => void;
  onFlushOfflineQueue: () => void;
  onRunSimulatedCapture: (scenario: TelemetrySimScenario) => void;
  onOpenSmartStation?: () => void;
  onOpenIntegrationSettings?: () => void;
}

function fmtUtc(iso: string | undefined): string {
  if (!iso) return 'N/A';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

export const GateTelemetryPanel: React.FC<GateTelemetryPanelProps> = ({
  telemetry,
  lastLiveEventLabel,
  canCollectData,
  serverReadiness,
  serverReadinessLoading,
  verifyingEndpoints,
  pullingUpstream,
  onVerifyEndpoints,
  onPullUpstreamTelemetry,
  onPollHeartbeats,
  onFlushOfflineQueue,
  onRunSimulatedCapture,
  onOpenSmartStation,
  onOpenIntegrationSettings,
}) => {
  const [simScenario, setSimScenario] = useState<TelemetrySimScenario>('normal');
  const hasSimulatableStation = telemetry.stations.some(
    (s) => s.simulated && s.maintenanceStatus === 'Operational' && s.connectivityStatus === 'Online'
  );
  const displayTransport = serverReadiness?.inbound.configured
    ? 'Express SSE + /api/v1 Gateway'
    : telemetry.transportMode;

  return (
    <div className="min-w-0 space-y-6">
      {/* Live Telemetry Ingestion Header & Controls */}
      <section className="min-w-0 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4 lg:flex-nowrap lg:items-center">
          <div className="min-w-0 basis-full lg:basis-auto lg:flex-1">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Real-Time Smart Mat Gate Telemetry
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
              Provenance: <strong className="text-[#172B3A]">{telemetry.provenance}</strong> · Transport:{' '}
              {displayTransport} · Snapshot synced {fmtUtc(telemetry.ingestedAt)}
              {lastLiveEventLabel ? ` · ${lastLiveEventLabel}` : ''}
            </p>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 lg:shrink-0">
            <button
              type="button"
              onClick={onPollHeartbeats}
              disabled={telemetry.linkedStationsCount === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
              <span>Poll heartbeats</span>
            </button>

            {telemetry.totalPendingQueue > 0 && canCollectData && (
              <button
                type="button"
                onClick={onFlushOfflineQueue}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Flush offline queue ({telemetry.totalPendingQueue})</span>
              </button>
            )}

            {onOpenSmartStation && (
              <button
                type="button"
                onClick={onOpenSmartStation}
                className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#2463A6] hover:bg-[#EAF2FA] whitespace-nowrap shrink-0"
              >
                <span>Open Smart Station</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip (flat grid with hairline dividers) */}
        <div className="grid grid-cols-2 divide-y divide-[#E2E8F0] border-b border-[#E2E8F0] text-xs sm:grid-cols-5 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="px-5 py-3">
            <div className="text-[#64748B]">Linked stations</div>
            <div className="mt-0.5 font-mono text-base font-bold text-[#172B3A]">
              {telemetry.onlineStationsCount} / {telemetry.linkedStationsCount}
            </div>
            <div className="text-[11px] text-[#64748B]">
              {telemetry.offlineStationsCount} offline · {telemetry.faultOrMaintenanceCount} fault/maint.
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[#64748B]">Synced mat captures</div>
            <div className="mt-0.5 font-mono text-base font-bold text-[#16845B]">
              {telemetry.totalSyncedMeasurements}
            </div>
            <div className="text-[11px] text-[#64748B]">Passed 8-gate check</div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[#64748B]">Pending offline queue</div>
            <div
              className={`mt-0.5 font-mono text-base font-bold ${
                telemetry.totalPendingQueue > 0 ? 'text-[#D98B20]' : 'text-[#172B3A]'
              }`}
            >
              {telemetry.totalPendingQueue}
            </div>
            <div className="text-[11px] text-[#64748B]">Excluded until synced</div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[#64748B]">Gate rejections</div>
            <div
              className={`mt-0.5 font-mono text-base font-bold ${
                telemetry.totalRejectedAtGate > 0 ? 'text-[#C74646]' : 'text-[#172B3A]'
              }`}
            >
              {telemetry.totalRejectedAtGate}
            </div>
            <div className="text-[11px] text-[#64748B]">
              {telemetry.totalDuplicatesBlocked} duplicate blocked
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[#64748B]">Non-response (no sub.)</div>
            <div className="mt-0.5 font-mono text-base font-bold text-[#172B3A]">
              {telemetry.totalDeclinedNoReplacement + telemetry.totalUnavailableNoReplacement}
            </div>
            <div className="text-[11px] text-[#64748B]">
              {telemetry.nonResponseRatePct !== null
                ? `${telemetry.nonResponseRatePct.toFixed(1)}% of ${telemetry.totalSelectedForSampling} selected`
                : 'No sampling events yet'}
            </div>
          </div>
        </div>

        {/* Server Backend Credentials & Endpoint Verification Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-5 py-2.5 text-xs lg:flex-nowrap">
          <div className="min-w-0 basis-full lg:basis-auto lg:flex-1">
            <div className="flex items-center gap-1.5 font-medium text-[#10243A]">
              {serverReadiness?.readyForHardwareIngestion ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16845B]" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D98B20]" aria-hidden="true" />
              )}
              <span>
                {serverReadinessLoading && !serverReadiness
                  ? 'Checking backend credentials & telemetry endpoints…'
                  : serverReadiness?.readyForHardwareIngestion
                  ? `Hardware gateway ready (${serverReadiness.activeTopology})`
                  : 'Hardware gateway not configured — simulator streams only'}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
              Inbound token:{' '}
              <strong className="text-[#172B3A]">
                {serverReadiness?.inbound.configured ? 'Configured' : 'Not configured'}
              </strong>{' '}
              · Upstream endpoint:{' '}
              <strong className="text-[#172B3A]">
                {serverReadiness?.outbound.baseUrlValid && serverReadiness.outbound.baseUrlOrigin
                  ? serverReadiness.outbound.baseUrlOrigin
                  : 'Not configured'}
              </strong>{' '}
              · Probe:{' '}
              <strong className="text-[#172B3A]">
                {serverReadiness?.outbound.probe.httpStatus !== null &&
                serverReadiness?.outbound.probe.httpStatus !== undefined
                  ? `HTTP ${serverReadiness.outbound.probe.httpStatus}`
                  : serverReadiness?.outbound.probe.status.replace('_', ' ') || 'Pending'}
              </strong>
            </div>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 lg:shrink-0">
            <button
              type="button"
              onClick={onVerifyEndpoints}
              disabled={verifyingEndpoints}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
              <span>{verifyingEndpoints ? 'Verifying…' : 'Verify endpoints'}</span>
            </button>
            <button
              type="button"
              onClick={onPullUpstreamTelemetry}
              disabled={pullingUpstream || !serverReadiness?.outbound.configured}
              title={
                serverReadiness?.outbound.configured
                  ? 'Fetch live measurements from the configured upstream telemetry backend'
                  : 'Configure SMART_STATION_API_BASE_URL and SMART_STATION_API_KEY in server Secrets first'
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <DownloadCloud className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
              <span>{pullingUpstream ? 'Pulling…' : 'Pull live telemetry'}</span>
            </button>
            {onOpenIntegrationSettings && (
              <button
                type="button"
                onClick={onOpenIntegrationSettings}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-[#2463A6] hover:bg-[#EAF2FA] whitespace-nowrap shrink-0"
              >
                <span>Integration settings</span>
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Simulator Test Capture Bar (explicitly labeled as Simulator — never pretends hardware) */}
        {canCollectData && hasSimulatableStation && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2.5 text-xs lg:flex-nowrap">
            <div className="min-w-0 basis-full text-[#475569] lg:basis-auto lg:flex-1">
              <strong className="text-[#10243A]">Simulator ingestion check:</strong> Push a synthetic 10 Hz Smart Mat capture through the 8-gate pipeline to verify live updates.
            </div>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 lg:shrink-0">
              <label htmlFor="sim-telemetry-scenario" className="sr-only">
                Simulated gate capture scenario
              </label>
              <select
                id="sim-telemetry-scenario"
                value={simScenario}
                onChange={(e) => setSimScenario(e.target.value as TelemetrySimScenario)}
                className="min-w-0 max-w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A]"
              >
                <option value="normal">Valid weighing (Accept · HTTP 201)</option>
                <option value="unstable">Unstable reading (Reject · HTTP 422)</option>
                <option value="overload">Overload &gt;250 kg (Reject · HTTP 422)</option>
                <option value="bag_overhang">Carry-on overhang (Reject · HTTP 422)</option>
              </select>
              <button
                type="button"
                onClick={() => onRunSimulatedCapture(simScenario)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] whitespace-nowrap shrink-0"
              >
                <Play className="h-3 w-3" aria-hidden="true" />
                <span>Run simulated capture</span>
              </button>
            </div>
          </div>
        )}

        {/* Linked Stations Table */}
        <div className="overflow-x-auto">
          {telemetry.stations.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-[#64748B]">
              No Smart Measurement Stations are assigned to this survey. Assign a station in the Smart Station module to ingest gate telemetry into this evidence package.
            </div>
          ) : (
            <table className="w-full min-w-[880px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                  <th className="px-5 py-2.5">Station &amp; gate</th>
                  <th className="px-3 py-2.5">Device &amp; mode</th>
                  <th className="px-3 py-2.5">Flight &amp; sampling rule</th>
                  <th className="px-3 py-2.5">Stability window</th>
                  <th className="px-3 py-2.5 text-right">Zero offset</th>
                  <th className="px-3 py-2.5 text-right">Sync / Queue / Rej</th>
                  <th className="px-3 py-2.5">Last heartbeat</th>
                  <th className="px-5 py-2.5 text-right">Health</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {telemetry.stations.map((st) => (
                  <tr key={st.stationId} className="hover:bg-[#FAFBFD]">
                    <td className="px-5 py-3">
                      <div className="font-mono font-semibold text-[#10243A]">{st.stationId}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {st.airport} Gate {st.boardingGate} · FW {st.firmwareVersion}
                      </div>
                      {st.lastError && (
                        <div className="mt-1 text-[11px] text-[#C74646]">{st.lastError}</div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-mono font-medium text-[#172B3A]">{st.deviceId}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {st.simulated ? 'Simulator (non-hardware)' : 'Real hardware'}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-[#172B3A]">{st.currentFlightNumber}</div>
                      <div className="text-[11px] text-[#64748B]">{st.samplingRuleSummary}</div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-[#172B3A]">
                      {st.stabilityWindowMs} ms · ≤{st.maxSpreadKg.toFixed(1)} kg
                      <div className="text-[#64748B]">{st.samplingRateHz} Hz · max {st.overloadKg} kg</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono">
                      <span
                        className={
                          st.zeroDriftWithinTolerance
                            ? 'font-medium text-[#172B3A]'
                            : 'font-semibold text-[#C74646]'
                        }
                      >
                        {st.zeroOffsetKg >= 0 ? '+' : ''}
                        {st.zeroOffsetKg.toFixed(2)} kg
                      </span>
                      <div className="text-[11px] text-[#64748B]">
                        ±{st.zeroToleranceKg.toFixed(2)} kg tol
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-[#172B3A]">
                      {st.syncedMeasurementsCount} / {st.pendingQueueCount + st.retryingQueueCount} /{' '}
                      <span className={st.rejectedLogCount > 0 ? 'font-semibold text-[#C74646]' : ''}>
                        {st.rejectedLogCount}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-[#64748B]">
                      {fmtUtc(st.lastHeartbeat)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {st.telemetryStatus === 'Nominal' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#16845B] whitespace-nowrap">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Nominal</span>
                        </span>
                      ) : st.telemetryStatus === 'Attention' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#D98B20] whitespace-nowrap">
                          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Attention</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#C74646] whitespace-nowrap">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Fault / Maint.</span>
                        </span>
                      )}
                      <div className="text-[11px] text-[#64748B]">{st.operationalStatus}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Sampling Non-Response & Ingestion Logs */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="min-w-0 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white lg:col-span-5">
          <div className="border-b border-[#E2E8F0] px-5 py-3.5">
            <h3 className="text-sm font-semibold text-[#172B3A]">
              Non-Replacement Sampling Log
            </h3>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Declined and unavailable passengers logged without substitution (mapped to Checklist #03 &amp; #12).
            </p>
          </div>
          {telemetry.samplingEvents.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[#64748B]">
              No station sampling events recorded for this survey yet.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0] text-xs tabular-nums">
              {telemetry.samplingEvents.map((ev) => (
                <div key={ev.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#10243A]">{ev.stationId}</span>
                    <span className="font-mono text-[11px] text-[#64748B]">{fmtUtc(ev.timestamp)}</span>
                  </div>
                  <div className="mt-1 text-[#475569]">
                    Flight {ev.flightId} · Method: {ev.selectionMethod}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-[#172B3A]">
                    Eligible {ev.eligibleCount} · Selected {ev.selectedCount} · Measured {ev.measuredCount} · Declined{' '}
                    <span className={ev.declinedCount > 0 ? 'font-semibold text-[#D98B20]' : ''}>
                      {ev.declinedCount}
                    </span>{' '}
                    · Unavailable {ev.unavailableCount}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="min-w-0 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white lg:col-span-7">
          <div className="border-b border-[#E2E8F0] px-5 py-3.5">
            <h3 className="text-sm font-semibold text-[#172B3A]">
              Recent Telemetry Ingestion Trail
            </h3>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Idempotent HTTP ingestion outcomes for stations linked to this survey.
            </p>
          </div>
          {telemetry.recentLogs.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[#64748B]">
              No telemetry ingestion logs recorded yet.
            </div>
          ) : (
            <div className="max-h-80 w-full overflow-auto">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs tabular-nums">
                <thead className="sticky top-0 bg-[#F8FAFC]">
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                    <th className="px-4 py-2">UTC time</th>
                    <th className="px-3 py-2">Station</th>
                    <th className="px-3 py-2">Outcome</th>
                    <th className="px-4 py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {telemetry.recentLogs.slice(0, 25).map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAFBFD]">
                      <td className="px-4 py-2 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                        {fmtUtc(log.timestamp)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] font-medium text-[#10243A] whitespace-nowrap">
                        {log.stationId}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            log.outcome === 'Accepted' || log.outcome === 'Synced' || log.outcome === 'Heartbeat'
                              ? 'text-[#16845B]'
                              : log.outcome === 'Rejected' || log.outcome === 'Error'
                              ? 'text-[#C74646]'
                              : 'text-[#D98B20]'
                          }`}
                        >
                          {log.outcome} ({log.httpStatus})
                        </span>
                      </td>
                      <td className="px-4 py-2 text-[#475569]">{log.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
