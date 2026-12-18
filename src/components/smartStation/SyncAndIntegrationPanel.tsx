import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  DownloadCloud,
  Lock,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  evaluateRealHardwareReadiness,
  STATION_API_CONTRACTS,
} from '../../station/syncService';

export const SyncAndIntegrationPanel: React.FC<{
  viewFilter?: 'sync' | 'integration' | 'all';
}> = ({ viewFilter = 'all' }) => {
  const {
    state,
    syncStationQueue,
    updateStationIntegrationSettings,
    purgeExpiredStationData,
    permissions,
    serverReadiness,
    serverReadinessLoading,
    serverReadinessError,
    verifyingEndpoints,
    pullingUpstream,
    verifyStationBackend,
    pullUpstreamHardwareTelemetry,
  } = useAppStore();

  const [syncSummary, setSyncSummary] = useState<string | null>(null);
  const [purgeSummary, setPurgeSummary] = useState<string | null>(null);
  const [verifyNotice, setVerifyNotice] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [selectedEndpoint, setSelectedEndpoint] = useState(STATION_API_CONTRACTS[2].path);
  const [hardwareAttemptError, setHardwareAttemptError] = useState<string | null>(null);

  const settings = state.stationIntegrationSettings;
  const readiness = evaluateRealHardwareReadiness(settings, serverReadiness);

  const publicOrigin =
    serverReadiness?.inbound.publicOrigin ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const inboundMeasurementsUrl = publicOrigin
    ? `${publicOrigin}/api/v1/stations/measurements`
    : '/api/v1/stations/measurements';

  const handleVerifyBackend = async () => {
    setVerifyNotice(null);
    const report = await verifyStationBackend();
    if (!report) {
      setVerifyNotice({
        tone: 'error',
        text: serverReadinessError || 'Could not reach the server verification endpoint.',
      });
      return;
    }
    if (report.readyForHardwareIngestion) {
      const modeLabel =
        report.activeTopology === 'bidirectional'
          ? 'Inbound gateway and verified outbound telemetry API are both ready.'
          : report.activeTopology === 'inbound'
          ? 'Inbound /api/v1/stations/* gateway is armed with Bearer authentication.'
          : 'Outbound telemetry API endpoint verified and reachable.';
      setVerifyNotice({ tone: 'success', text: modeLabel });
    } else {
      setVerifyNotice({
        tone: 'warning',
        text:
          'Hardware ingestion is not configured yet. Configure the required server Secrets below and re-run verification.',
      });
    }
  };

  const handlePullUpstream = async () => {
    setVerifyNotice(null);
    const res = await pullUpstreamHardwareTelemetry();
    if (!res) {
      setVerifyNotice({
        tone: 'error',
        text: serverReadinessError || 'Upstream telemetry pull failed.',
      });
      return;
    }
    setVerifyNotice({
      tone: res.rejectedCount > 0 ? 'warning' : 'success',
      text: res.message,
    });
  };

  const handleCopyInboundUrl = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inboundMeasurementsUrl);
      }
      setCopiedEndpoint(true);
      window.setTimeout(() => setCopiedEndpoint(false), 2000);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleFlushQueue = () => {
    const res = syncStationQueue();
    setSyncSummary(
      `Queue flush complete: ${res.accepted} accepted, ${res.duplicateIgnored} duplicate ignored (409), ${res.rejected} rejected (422), ${res.remainingOffline} remaining offline.`
    );
  };

  const handlePurge = () => {
    const res = purgeExpiredStationData(settings.retentionDays);
    setPurgeSummary(
      `Retention purge (${settings.retentionDays} days) removed ${res.purgedLogs} telemetry log(s) and ${res.purgedQueue} resolved queue item(s). Survey datasets preserved.`
    );
  };

  const handleModeChange = (mode: 'SIMULATOR' | 'REAL_HARDWARE') => {
    if (mode === 'REAL_HARDWARE') {
      const check = evaluateRealHardwareReadiness(settings, serverReadiness);
      if (!check.allowed) {
        setHardwareAttemptError(
          `Blocked: Real Hardware Mode requires ${check.missingRequirements.join(' ')}`
        );
        return;
      }
    }
    setHardwareAttemptError(null);
    updateStationIntegrationSettings({
      ...settings,
      defaultOperatingMode: mode,
    });
  };

  const activeContract =
    STATION_API_CONTRACTS.find((c) => c.path === selectedEndpoint) || STATION_API_CONTRACTS[0];

  const showSync = viewFilter === 'all' || viewFilter === 'sync';
  const showIntegration = viewFilter === 'all' || viewFilter === 'integration';

  return (
    <div className="min-w-0 space-y-5">
      {/* Section 6: Live Data Synchronisation & Offline Queue */}
      {showSync && (
        <div className="space-y-5">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="h-4 w-4 text-[#2463A6]" />
                  <h3 className="font-display text-sm font-bold text-[#172B3A]">
                    Live Data Synchronisation & Offline Queue Manager
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Idempotent ingestion pipeline with 409 duplicate rejection, exponential backoff retry, and {settings.realTimeTransport}.
                </p>
              </div>
              <button
                type="button"
                onClick={handleFlushQueue}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0B1726]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Flush Offline Queue</span>
              </button>
            </div>

            {syncSummary && (
              <div className="mt-3 rounded border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                {syncSummary}
              </div>
            )}

            {/* Offline Queue Table */}
            <div className="mt-4">
              <div className="mb-2 text-xs font-semibold text-[#172B3A]">
                Offline Sync Queue ({state.stationQueue.length} item(s))
              </div>
              {state.stationQueue.length === 0 ? (
                <div className="rounded border border-dashed border-[#CBD5E1] p-4 text-xs text-[#64748B]">
                  Offline queue is empty. Enable "Simulate Offline" on the Live Station Monitor to test offline queueing, exponential backoff, and batch sync.
                </div>
              ) : (
                <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-[#F8FAFC]">
                      <tr className="border-b border-[#E2E8F0] text-[10px] font-semibold uppercase text-[#64748B]">
                        <th className="px-3 py-2">Idempotency Key</th>
                        <th className="px-3 py-2">Station</th>
                        <th className="px-3 py-2">Flight</th>
                        <th className="px-3 py-2 text-right">Mass</th>
                        <th className="px-3 py-2">Attempts</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {state.stationQueue.map((q) => (
                        <tr key={q.idempotencyKey}>
                          <td className="px-3 py-2 font-mono text-[11px]">{q.idempotencyKey}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{q.stationId}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{q.payload.flightNumber}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {q.payload.measuredMassKg.toFixed(1)} kg
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums">{q.attempts}</td>
                          <td className="px-3 py-2 font-semibold">{q.status}</td>
                          <td className="px-3 py-2 text-[11px] text-[#64748B]">
                            {q.lastError || 'Synced'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Ingestion Audit Log */}
            <div className="mt-5">
              <div className="mb-2 text-xs font-semibold text-[#172B3A]">
                Recent Ingestion & Telemetry Events ({state.stationIngestionLogs.length})
              </div>
              <div className="max-h-64 overflow-x-auto overflow-y-auto rounded border border-[#E2E8F0]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[#F8FAFC]">
                    <tr className="border-b border-[#E2E8F0] text-[10px] font-semibold uppercase text-[#64748B]">
                      <th className="px-3 py-2">Time</th>
                      <th className="px-3 py-2">Station</th>
                      <th className="px-3 py-2">Endpoint</th>
                      <th className="px-3 py-2">HTTP</th>
                      <th className="px-3 py-2">Outcome</th>
                      <th className="px-3 py-2">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {state.stationIngestionLogs.slice(0, 40).map((log) => (
                      <tr key={log.id}>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                          {log.timestamp.replace('T', ' ').slice(0, 19)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">{log.stationId}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#475569]">{log.endpoint}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{log.httpStatus}</td>
                        <td className="px-3 py-2 font-semibold">{log.outcome}</td>
                        <td className="px-3 py-2 text-[11px] text-[#475569]">{log.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Section 10: Integration Settings, Privacy Governance & API Contracts */}
      {showIntegration && (
        <div className="min-w-0 space-y-5">
          {/* Server-Verified Credentials & Hardware Telemetry Endpoints */}
          <section
            aria-label="Server credential and hardware telemetry endpoint verification"
            className="min-w-0 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4 lg:flex-nowrap lg:items-center">
              <div className="min-w-0 basis-full lg:basis-auto lg:flex-1">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 shrink-0 text-[#2463A6]" aria-hidden="true" />
                  <h3 className="font-display text-sm font-bold text-[#172B3A]">
                    Server Credentials &amp; Hardware Telemetry Endpoints
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Live check against server environment variables (Settings → Secrets). API keys stay strictly on the server and are never entered in or returned to the browser.
                </p>
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 lg:shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePullUpstream()}
                  disabled={pullingUpstream || !serverReadiness?.outbound.configured}
                  title={
                    serverReadiness?.outbound.configured
                      ? 'Pull recent records from the configured upstream telemetry backend'
                      : 'Configure SMART_STATION_API_BASE_URL and SMART_STATION_API_KEY in server Secrets to enable upstream pulls'
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <DownloadCloud className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
                  <span>{pullingUpstream ? 'Pulling…' : 'Pull upstream telemetry'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleVerifyBackend()}
                  disabled={verifyingEndpoints}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {verifyingEndpoints ? 'Verifying…' : 'Verify credentials & endpoints'}
                  </span>
                </button>
              </div>
            </div>

            {/* Readiness Summary Banner */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-5 py-2.5 text-xs ${
                serverReadiness?.readyForHardwareIngestion
                  ? 'bg-emerald-50/70 text-[#16845B]'
                  : 'bg-[#F8FAFC] text-[#475569]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2 font-medium">
                {serverReadinessLoading && !serverReadiness ? (
                  <span>Checking server environment…</span>
                ) : serverReadiness?.readyForHardwareIngestion ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16845B]" aria-hidden="true" />
                    <span className="text-[#10243A]">
                      Ready for hardware ingestion · Active topology:{' '}
                      <strong className="uppercase">{serverReadiness.activeTopology}</strong>
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#D98B20]" aria-hidden="true" />
                    <span className="text-[#10243A]">
                      <strong>Simulator only</strong> — no server-side hardware credentials are verified yet. Mode B stays locked until configured.
                    </span>
                  </>
                )}
              </div>
              {serverReadiness && (
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  Checked {serverReadiness.checkedAt.replace('T', ' ').slice(0, 19)}Z
                </span>
              )}
            </div>

            {(verifyNotice || serverReadinessError) && (
              <div
                role="status"
                className={`border-b border-[#E2E8F0] px-5 py-2 text-xs ${
                  verifyNotice?.tone === 'success'
                    ? 'bg-emerald-50 text-[#16845B]'
                    : verifyNotice?.tone === 'error' || serverReadinessError
                    ? 'bg-rose-50 text-[#C74646]'
                    : 'bg-amber-50 text-amber-900'
                }`}
              >
                {verifyNotice?.text || serverReadinessError}
              </div>
            )}

            {/* Inbound Push vs Outbound Proxy Configuration Grid */}
            <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] text-xs lg:grid-cols-2 lg:divide-x lg:divide-y-0">
              {/* Inbound Hardware Push */}
              <div className="min-w-0 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-[#172B3A]">
                    Option 1 · Direct Inbound Gateway Push
                  </h4>
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      serverReadiness?.inbound.configured ? 'text-[#16845B]' : 'text-[#D98B20]'
                    }`}
                  >
                    {serverReadiness?.inbound.configured ? 'Armed' : 'Not configured'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Physical Smart Mat gateways POST heartbeats and measurements directly to this server. Unconfigured endpoints fail closed with HTTP 503.
                </p>

                <dl className="mt-3 divide-y divide-[#E2E8F0] rounded border border-[#E2E8F0] bg-[#FAFBFD] text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <dt className="font-mono text-[#475569]">SMART_STATION_INGEST_API_KEY</dt>
                    <dd className="flex items-center gap-1 font-medium text-[#172B3A]">
                      {serverReadiness?.inbound.configured ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#16845B]" aria-hidden="true" />
                          <span>Set ({serverReadiness.inbound.keyLength} chars)</span>
                        </>
                      ) : serverReadiness && serverReadiness.inbound.keyLength > 0 ? (
                        <>
                          <XCircle className="h-3.5 w-3.5 text-[#C74646]" aria-hidden="true" />
                          <span className="text-[#C74646]">
                            Too short (min {serverReadiness.inbound.minKeyLength} chars)
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3.5 w-3.5 text-[#D98B20]" aria-hidden="true" />
                          <span>Not configured</span>
                        </>
                      )}
                    </dd>
                  </div>
                  <div className="px-3 py-2">
                    <dt className="text-[#64748B]">Measurements endpoint (POST)</dt>
                    <dd className="mt-1 flex min-w-0 items-center justify-between gap-2">
                      <code className="min-w-0 truncate font-mono text-[#10243A]" title={inboundMeasurementsUrl}>
                        {inboundMeasurementsUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyInboundUrl()}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-[#2463A6] hover:bg-[#EAF2FA]"
                      >
                        {copiedEndpoint ? (
                          <>
                            <Check className="h-3 w-3 text-[#16845B]" aria-hidden="true" />
                            <span className="text-[#16845B]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <dt className="text-[#64748B]">Auth header &amp; deduplication</dt>
                    <dd className="font-mono text-[#172B3A]">
                      Bearer token · X-Idempotency-Key
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Outbound Upstream Telemetry API */}
              <div className="min-w-0 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-[#172B3A]">
                    Option 2 · External Telemetry Backend (Proxy)
                  </h4>
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      serverReadiness?.outbound.probe.ok
                        ? 'text-[#16845B]'
                        : serverReadiness?.outbound.configured
                        ? 'text-[#2463A6]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {serverReadiness?.outbound.probe.ok
                      ? 'Verified'
                      : serverReadiness?.outbound.configured
                      ? 'Configured · unverified'
                      : 'Not configured'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Optional: connect to an existing airline or airport HTTPS telemetry service. Only public HTTPS hosts are permitted; credentials are attached server-side.
                </p>

                <dl className="mt-3 divide-y divide-[#E2E8F0] rounded border border-[#E2E8F0] bg-[#FAFBFD] text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <dt className="font-mono text-[#475569]">SMART_STATION_API_BASE_URL</dt>
                    <dd className="min-w-0 truncate font-mono font-medium text-[#172B3A]">
                      {serverReadiness?.outbound.baseUrlValid && serverReadiness.outbound.baseUrlOrigin
                        ? serverReadiness.outbound.baseUrlOrigin
                        : serverReadiness?.outbound.baseUrlError
                        ? 'Invalid / blocked host'
                        : 'Not configured'}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <dt className="font-mono text-[#475569]">SMART_STATION_API_KEY</dt>
                    <dd className="flex items-center gap-1 font-medium text-[#172B3A]">
                      {serverReadiness?.outbound.apiKeyConfigured &&
                      serverReadiness.outbound.apiKeyMeetsMinLength ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#16845B]" aria-hidden="true" />
                          <span>Set (server-side)</span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
                          <span>Not configured</span>
                        </>
                      )}
                    </dd>
                  </div>
                  <div className="px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="text-[#64748B]">Live probe ({serverReadiness?.outbound.healthPath || '/api/v1/health'})</dt>
                      <dd className="font-mono text-[#172B3A] tabular-nums">
                        {serverReadiness?.outbound.probe.httpStatus !== null &&
                        serverReadiness?.outbound.probe.httpStatus !== undefined
                          ? `HTTP ${serverReadiness.outbound.probe.httpStatus}${
                              serverReadiness.outbound.probe.latencyMs !== null
                                ? ` · ${serverReadiness.outbound.probe.latencyMs} ms`
                                : ''
                            }`
                          : serverReadiness?.outbound.probe.status.replace('_', ' ') || 'pending'}
                      </dd>
                    </div>
                    {serverReadiness?.outbound.probe.message && (
                      <p className="mt-1 text-[11px] text-[#475569]">
                        {serverReadiness.outbound.probe.message}
                      </p>
                    )}
                  </div>
                </dl>
              </div>
            </div>
          </section>

        <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
            <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
              <Lock className="h-4 w-4 text-[#2463A6]" />
              <h3 className="font-display text-sm font-bold text-[#172B3A]">
                Hardware Mode Guard, Security & Privacy Settings
              </h3>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {/* Operating Mode Guard */}
              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="flex items-center justify-between font-semibold text-[#172B3A]">
                  <span>Station Operating Mode</span>
                  <span className="font-mono text-[11px] text-[#2463A6]">
                    {settings.defaultOperatingMode}
                  </span>
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={!permissions.canManageSettings}
                    onClick={() => handleModeChange('SIMULATOR')}
                    className={`flex-1 rounded border px-3 py-1.5 font-semibold ${
                      settings.defaultOperatingMode === 'SIMULATOR'
                        ? 'border-[#2463A6] bg-[#2463A6] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#172B3A]'
                    }`}
                  >
                    Mode A · Built-in Simulator
                  </button>
                  <button
                    type="button"
                    disabled={!permissions.canManageSettings}
                    onClick={() => handleModeChange('REAL_HARDWARE')}
                    className={`flex-1 rounded border px-3 py-1.5 font-semibold ${
                      settings.defaultOperatingMode === 'REAL_HARDWARE'
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-[#CBD5E1] bg-white text-[#172B3A]'
                    }`}
                  >
                    Mode B · Real Hardware
                  </button>
                </div>

                {hardwareAttemptError && (
                  <div className="mt-2 rounded border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
                    {hardwareAttemptError}
                  </div>
                )}

                <div className="mt-2.5 flex items-start gap-2 text-[11px]">
                  {readiness.allowed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  )}
                  <div className="text-[#475569]">
                    {readiness.allowed
                      ? 'Hardware backend URL, credentials, and driver bridges verified.'
                      : `Mode B requires external backend & device drivers: ${readiness.missingRequirements.join(' ')}`}
                  </div>
                </div>
              </div>

              {/* Endpoint & Driver Readiness Fields */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <div className="mb-1 font-medium text-[#475569]">
                    Upstream Endpoint (Server Env)
                  </div>
                  <div
                    className="truncate rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-xs text-[#475569]"
                    title={
                      serverReadiness?.outbound.baseUrlOrigin ||
                      'Set SMART_STATION_API_BASE_URL in Settings → Secrets'
                    }
                  >
                    {serverReadiness?.outbound.baseUrlOrigin || 'Not set in server Secrets'}
                  </div>
                </div>
                <div>
                  <label htmlFor="sync-polling-interval" className="mb-1 block font-medium text-[#475569]">
                    Sync Polling Fallback (ms)
                  </label>
                  <input
                    id="sync-polling-interval"
                    type="number"
                    min={1000}
                    step={500}
                    value={settings.pollingIntervalMs}
                    disabled={!permissions.canManageSettings}
                    onChange={(e) =>
                      updateStationIntegrationSettings({
                        ...settings,
                        pollingIntervalMs: parseInt(e.target.value, 10) || 5000,
                      })
                    }
                    className="w-full rounded border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-[#172B3A]">
                  <input
                    type="checkbox"
                    checked={settings.requireTls}
                    disabled={!permissions.canManageSettings}
                    onChange={(e) =>
                      updateStationIntegrationSettings({
                        ...settings,
                        requireTls: e.target.checked,
                      })
                    }
                  />
                  <span>Require HTTPS / TLS Transport</span>
                </label>
                <div
                  className="flex items-center gap-2 text-[#172B3A]"
                  aria-label="Server API credential status"
                >
                  {serverReadiness?.inbound.configured ||
                  serverReadiness?.outbound.apiKeyConfigured ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16845B]" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#64748B]" aria-hidden="true" />
                  )}
                  <span className="text-[#475569]">
                    Server API Token:{' '}
                    <strong className="text-[#172B3A]">
                      {serverReadiness?.inbound.configured ||
                      serverReadiness?.outbound.apiKeyConfigured
                        ? 'Provisioned'
                        : 'Not set'}
                    </strong>
                  </span>
                </div>
                <label className="flex items-center gap-2 text-[#172B3A]">
                  <input
                    type="checkbox"
                    checked={settings.scannerDriverConfigured}
                    disabled={!permissions.canManageSettings}
                    onChange={(e) =>
                      updateStationIntegrationSettings({
                        ...settings,
                        scannerDriverConfigured: e.target.checked,
                      })
                    }
                  />
                  <span>BCBP Hardware Bridge Configured</span>
                </label>
                <label className="flex items-center gap-2 text-[#172B3A]">
                  <input
                    type="checkbox"
                    checked={settings.loadCellDriverConfigured}
                    disabled={!permissions.canManageSettings}
                    onChange={(e) =>
                      updateStationIntegrationSettings({
                        ...settings,
                        loadCellDriverConfigured: e.target.checked,
                      })
                    }
                  />
                  <span>Load-Cell Hardware Driver Configured</span>
                </label>
              </div>

              {/* Privacy & Retention */}
              <div className="border-t border-[#E2E8F0] pt-3">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[#172B3A]">
                  <Shield className="h-3.5 w-3.5 text-[#2463A6]" />
                  <span>Privacy-by-Design & Data Retention</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-[#475569]">
                      Telemetry Retention (Days)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={settings.retentionDays}
                      disabled={!permissions.canManageSettings}
                      onChange={(e) =>
                        updateStationIntegrationSettings({
                          ...settings,
                          retentionDays: parseInt(e.target.value, 10) || 90,
                        })
                      }
                      className="w-full rounded border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={handlePurge}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 py-1.5 font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      <span>Purge Expired Logs</span>
                    </button>
                  </div>
                </div>
                {purgeSummary && (
                  <div className="mt-2 rounded border border-emerald-200 bg-emerald-50 p-2 text-[11px] text-emerald-800">
                    {purgeSummary}
                  </div>
                )}

                <div className="mt-3">
                  <label className="mb-1 block font-medium text-[#475569]">
                    Kiosk Passenger Privacy Notice
                  </label>
                  <textarea
                    rows={2}
                    value={settings.privacyNoticeText}
                    disabled={!permissions.canManageSettings}
                    onChange={(e) =>
                      updateStationIntegrationSettings({
                        ...settings,
                        privacyNoticeText: e.target.value,
                      })
                    }
                    className="w-full rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Versioned /api/v1/* Backend Contract Explorer */}
          <div className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
            <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
              <Code2 className="h-4 w-4 text-[#2463A6]" />
              <h3 className="font-display text-sm font-bold text-[#172B3A]">
                Versioned Smart Station Ingestion API Contracts (/api/v1)
              </h3>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">
              Hosted live on this server&apos;s Express backend with constant-time Bearer token authentication, PII stripping, and idempotency checks. Endpoints return HTTP 503 until <code className="font-mono text-[#10243A]">SMART_STATION_INGEST_API_KEY</code> is configured.
            </p>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {STATION_API_CONTRACTS.map((c) => (
                <button
                  key={c.path}
                  type="button"
                  onClick={() => setSelectedEndpoint(c.path)}
                  className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                    c.path === activeContract.path
                      ? 'border-[#10243A] bg-[#10243A] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#172B3A] hover:bg-slate-100'
                  }`}
                >
                  {c.method} {c.path.replace('/api/v1/stations', '').replace('/api/v1', '')}
                </button>
              ))}
            </div>

            <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#172B3A]">{activeContract.title}</span>
                {activeContract.idempotencyRequired && (
                  <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-800">
                    X-Idempotency-Key Required
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[#2463A6]">
                {activeContract.method} {activeContract.path}
              </div>
              <p className="mt-1 text-[11px] text-[#475569]">{activeContract.purpose}</p>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Request Payload
                  </div>
                  <pre className="max-h-44 overflow-auto rounded border border-[#E2E8F0] bg-[#0B1726] p-2.5 font-mono text-[10px] text-slate-200">
                    {activeContract.sampleRequest}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Response Payload
                  </div>
                  <pre className="max-h-44 overflow-auto rounded border border-[#E2E8F0] bg-[#0B1726] p-2.5 font-mono text-[10px] text-emerald-300">
                    {activeContract.sampleResponse}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>
      )}
    </div>
  );
};
