import React from 'react';
import { ArrowRight, CheckCircle2, ShieldAlert, Clock, AlertTriangle } from 'lucide-react';
import type { ReportDataBundle } from '../../engine/reporting';
import type { AutomatedCheckStatus, CalibrationValidationStatus } from '../../types/domain';
import { WeightHistogramChart } from '../Charts';

export type ReportsTabId =
  | 'overview'
  | 'checklist'
  | 'telemetry'
  | 'calibration'
  | 'exclusions'
  | 'audit';

interface EvidenceDocumentPreviewProps {
  bundle: ReportDataBundle;
  onJumpToTab?: (tab: ReportsTabId) => void;
}

function fmtKg(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)} kg`;
}

function fmtUtc(iso: string | undefined): string {
  if (!iso) return 'N/A';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return `${new Date(parsed).toISOString().replace('T', ' ').slice(0, 19)}Z`;
}

function calStatusTone(status: CalibrationValidationStatus): string {
  if (status === 'Valid') return 'text-[#16845B]';
  if (status === 'Expiring Soon' || status === 'Unverified Log') return 'text-[#D98B20]';
  return 'text-[#C74646]';
}

function autoStatusLabel(status: AutomatedCheckStatus): { text: string; tone: string; icon: React.ReactNode } {
  switch (status) {
    case 'Satisfied':
      return {
        text: 'Satisfied',
        tone: 'text-[#16845B]',
        icon: <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />,
      };
    case 'Action Required':
      return {
        text: 'Action required',
        tone: 'text-[#C74646]',
        icon: <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />,
      };
    case 'Partial / In Progress':
      return {
        text: 'In progress',
        tone: 'text-[#D98B20]',
        icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
      };
    case 'Manual Attestation Required':
      return {
        text: 'Manual sign-off',
        tone: 'text-[#2463A6]',
        icon: <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />,
      };
    default:
      return {
        text: 'Not applicable',
        tone: 'text-[#64748B]',
        icon: null,
      };
  }
}

export const EvidenceDocumentPreview: React.FC<EvidenceDocumentPreviewProps> = ({
  bundle,
  onJumpToTab,
}) => {
  const {
    survey,
    reportMeta,
    selectedPopulationLabel,
    eligibilityBasis,
    confidenceLevel,
    methodologySnapshot,
    datasetSnapshotRef,
    stats,
    bagStats,
    baggageCount,
    categoryBreakdown,
    populationCounts,
    samplingCalc,
    sufficiency,
    routeComparison,
    routeComparisonWarnings,
    dirComparison,
    quality,
    linkedDevices,
    limitations,
    includeDemoBanner,
    evidencePackage: pkg,
  } = bundle;

  const { telemetry, calibrationAudit, exclusionMapping, dynamicChecklist, checklistSummary: cs } = pkg;
  const hasBaggage = baggageCount > 0;
  const secLimitations = hasBaggage ? 10 : 9;
  const secChecklist = hasBaggage ? 11 : 10;
  const secAudit = hasBaggage ? 12 : 11;
  const secAttestation = hasBaggage ? 13 : 12;

  const readinessTone = pkg.readinessTier.startsWith('Blocked')
    ? 'text-[#C74646]'
    : pkg.readinessTier.startsWith('Action Required')
    ? 'text-[#D98B20]'
    : pkg.readinessTier.startsWith('Manual Sign-Off')
    ? 'text-[#2463A6]'
    : 'text-[#16845B]';

  const unresolvedCritHigh = quality.issues.filter(
    (i) =>
      (i.severity === 'Critical' || i.severity === 'High') &&
      (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
  ).length;

  return (
    <article
      aria-label="Structured EASA CAT.POL.MAB.100(e) evidence package preview"
      className="space-y-8 rounded-lg border border-[#E2E8F0] bg-white p-6 sm:p-8"
    >
      {/* Cover Header & Integrity Manifest */}
      <header className="space-y-5 border-b border-[#E2E8F0] pb-6">
        <div className="rounded-md bg-[#0B1726] px-6 py-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span className="font-semibold tracking-wide text-[#EAF2FA]">
              Definite Weight · {pkg.standard} Evidence Package
            </span>
            <span className="font-mono text-[11px] tabular-nums">{pkg.packageId}</span>
          </div>
          <h2 className="mt-2.5 font-display text-2xl font-bold tracking-tight text-white">
            {survey.name}
          </h2>
          <p className="mt-1.5 text-xs text-slate-300">
            {pkg.organisationName} · AOC {pkg.aocReference} · Reference {survey.referenceId} · Population:{' '}
            {selectedPopulationLabel}
          </p>
        </div>

        {includeDemoBanner && (
          <div className="rounded border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
            Demo data notice — Synthetic demonstration evidence package. Figures do not represent actual airline passenger measurements.
          </div>
        )}

        <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="py-3 sm:pr-4">
            <div className="text-[#64748B]">Reporting period</div>
            <div className="mt-0.5 font-mono font-medium text-[#172B3A] tabular-nums">
              {survey.startDate} to {survey.endDate}
            </div>
          </div>
          <div className="py-3 sm:px-4">
            <div className="text-[#64748B]">Basis &amp; confidence</div>
            <div className="mt-0.5 font-mono font-medium text-[#172B3A] tabular-nums">
              {eligibilityBasis === 'survey' ? 'Survey-eligible' : 'Descriptive'} · {confidenceLevel}% CI
            </div>
          </div>
          <div className="py-3 sm:px-4">
            <div className="text-[#64748B]">Version &amp; assembled UTC</div>
            <div className="mt-0.5 font-mono font-medium text-[#172B3A] tabular-nums">
              v{reportMeta.versionNumber} · {fmtUtc(pkg.assembledAt)}
            </div>
          </div>
          <div className="py-3 sm:pl-4">
            <div className="text-[#64748B]">Authority status</div>
            <div className={`mt-0.5 font-semibold ${readinessTone}`}>{pkg.authorityStatusNotice}</div>
          </div>
        </div>

        {/* Cryptographic Integrity Strip */}
        <div className="rounded bg-[#F5F7FA] px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#10243A]">
              Package integrity digest ({pkg.integrityAlgorithm})
            </span>
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
              Canonical payload: {pkg.canonicalPayloadBytes.toLocaleString()} bytes · Snapshot {datasetSnapshotRef}
            </span>
          </div>
          <div className="mt-1 break-all font-mono text-[11px] text-[#172B3A] select-all">
            {pkg.integrityDigest}
          </div>
          <p className="mt-1.5 text-[11px] text-[#64748B]">
            Deterministic fingerprint computed over canonicalised statistics, gate telemetry snapshot, calibration audit rows, exclusion register entries, 15-point checklist evaluations, and chain-of-custody audit head.
          </p>
        </div>

        {/* Package Contents Manifest */}
        <div>
          <h3 className="text-xs font-semibold text-[#172B3A]">Package contents manifest</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-1.5 pr-3 w-16">Ref</th>
                  <th className="py-1.5 pr-3">Section title</th>
                  <th className="py-1.5 text-right w-28">Records / items</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {pkg.sectionsIncluded.map((sec) => (
                  <tr key={sec.id}>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-[#64748B]">{sec.id}</td>
                    <td className="py-1.5 pr-3 text-[#172B3A]">{sec.title}</td>
                    <td className="py-1.5 text-right font-mono text-[#172B3A]">{sec.recordCount.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#64748B]">
          <strong className="text-[#172B3A]">Regulatory notice:</strong> {pkg.mandatoryDisclaimer}
        </p>
      </header>

      {/* Section 1: Executive Summary */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-[#10243A]">1. Executive summary &amp; readiness</h3>
        <p className="text-xs leading-relaxed text-[#64748B]">{survey.description}</p>
        <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] rounded bg-[#F5F7FA] text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="px-4 py-3">
            <div className="text-[#64748B]">Eligible sample (n)</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#172B3A]">
              {stats.n.toLocaleString()}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[#64748B]">Observed mean ({selectedPopulationLabel})</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#2463A6]">
              {fmtKg(stats.mean)}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[#64748B]">All-adult sufficiency</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#172B3A]">
              {sufficiency.completionPct.toFixed(1)}% ({sufficiency.actualValidSample.toLocaleString()} /{' '}
              {sufficiency.requiredSample.toLocaleString()})
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[#64748B]">Package readiness tier</div>
            <div className={`mt-0.5 text-xs font-semibold leading-snug ${readinessTone}`}>
              {pkg.readinessTier}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Population & Eligibility Breakdown */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">2. Population &amp; eligibility breakdown</h3>
        <div className="grid grid-cols-2 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] text-xs sm:grid-cols-5 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="py-2.5 sm:pr-3">
            <div className="text-[#64748B]">Total recorded</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">
              {populationCounts.totalRecorded.toLocaleString()}
            </div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Descriptive-eligible</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">
              {populationCounts.descriptiveEligible.toLocaleString()}
            </div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Survey-eligible</div>
            <div className="mt-0.5 font-mono font-semibold text-[#16845B]">
              {populationCounts.surveyEligible.toLocaleString()}
            </div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">All-adult eligible</div>
            <div className="mt-0.5 font-mono font-semibold text-[#2463A6]">
              {populationCounts.allAdultEligible.toLocaleString()}
            </div>
          </div>
          <div className="py-2.5 sm:pl-3">
            <div className="text-[#64748B]">Excluded / flagged</div>
            <div className="mt-0.5 font-mono font-semibold text-[#C74646]">
              {populationCounts.excluded} / {populationCounts.flagged}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3 text-right">n</th>
                <th className="py-2 pr-3 text-right">Mean (kg)</th>
                <th className="py-2 pr-3 text-right">SD (kg)</th>
                <th className="py-2 text-right">{confidenceLevel}% CI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {categoryBreakdown.map((row) => (
                <tr key={row.population}>
                  <td className="py-2 pr-3 font-medium text-[#172B3A]">{row.label}</td>
                  <td className="py-2 pr-3 text-right font-mono">{row.n}</td>
                  <td className="py-2 pr-3 text-right font-mono">{fmtKg(row.mean)}</td>
                  <td className="py-2 pr-3 text-right font-mono">{fmtKg(row.stdDev)}</td>
                  <td className="py-2 text-right font-mono">
                    {row.ciLower !== null && row.ciUpper !== null
                      ? `${row.ciLower.toFixed(2)}–${row.ciUpper.toFixed(2)} kg`
                      : 'N/A'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Methodology & Sampling Design */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">3. Methodology &amp; sampling design</h3>
        <div className="grid gap-4 text-xs sm:grid-cols-3">
          <div>
            <div className="text-[#64748B]">Regulatory source &amp; revision</div>
            <div className="mt-0.5 font-medium text-[#172B3A]">
              {methodologySnapshot.regulatorySource} · {methodologySnapshot.regulatoryRevision} (checked{' '}
              {methodologySnapshot.dateChecked})
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Sample targets</div>
            <div className="mt-0.5 font-mono text-[#172B3A] tabular-nums">
              Stat {samplingCalc?.allAdultStatisticalSample?.toLocaleString() ?? 'N/A'} vs min{' '}
              {samplingCalc?.regulatoryMinimum.toLocaleString() ?? 'N/A'}
              {samplingCalc?.maleStatisticalSample !== null &&
              samplingCalc?.femaleStatisticalSample !== null
                ? ` · Male ${samplingCalc?.maleStatisticalSample} / Female ${samplingCalc?.femaleStatisticalSample}`
                : ''}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Method &amp; registered devices</div>
            <div className="mt-0.5 text-[#172B3A]">
              {survey.primaryMethod} ({linkedDevices.map((d) => d.deviceId).join(', ') || 'None'})
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Smart Mat Gate Telemetry */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#10243A]">
            4. Smart Mat gate telemetry &amp; ingestion summary
          </h3>
          {onJumpToTab && (
            <button
              type="button"
              onClick={() => onJumpToTab('telemetry')}
              className="no-print inline-flex items-center gap-1 text-xs font-medium text-[#2463A6] hover:underline whitespace-nowrap"
            >
              <span>Inspect live telemetry</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        <p className="text-xs text-[#64748B] tabular-nums">
          Provenance: <strong className="text-[#172B3A]">{telemetry.provenance}</strong> · Transport:{' '}
          {telemetry.transportMode} · Stations: {telemetry.onlineStationsCount}/{telemetry.linkedStationsCount} online ·
          Synced captures: {telemetry.totalSyncedMeasurements} · Pending offline queue: {telemetry.totalPendingQueue} ·
          Gate rejections (HTTP 422): {telemetry.totalRejectedAtGate} · Duplicates blocked:{' '}
          {telemetry.totalDuplicatesBlocked}
          {telemetry.nonResponseRatePct !== null
            ? ` · Non-response: ${telemetry.nonResponseRatePct.toFixed(1)}% (${telemetry.totalDeclinedNoReplacement + telemetry.totalUnavailableNoReplacement}/${telemetry.totalSelectedForSampling}, no replacement)`
            : ''}
          .
        </p>

        {telemetry.stations.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-1.5 pr-3">Station · Gate</th>
                  <th className="py-1.5 pr-3">Device</th>
                  <th className="py-1.5 pr-3">Mode</th>
                  <th className="py-1.5 pr-3">Zero offset</th>
                  <th className="py-1.5 pr-3">Firmware</th>
                  <th className="py-1.5 pr-3 text-right">Synced / Q / Rej</th>
                  <th className="py-1.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {telemetry.stations.map((st) => (
                  <tr key={st.stationId}>
                    <td className="py-1.5 pr-3 font-medium text-[#172B3A]">
                      <span className="font-mono">{st.stationId}</span> · {st.airport} {st.boardingGate}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[#475569]">{st.deviceId}</td>
                    <td className="py-1.5 pr-3 text-[#475569]">
                      {st.simulated ? 'Simulator' : 'Hardware'}
                    </td>
                    <td className="py-1.5 pr-3 font-mono">
                      <span className={st.zeroDriftWithinTolerance ? 'text-[#172B3A]' : 'font-semibold text-[#C74646]'}>
                        {st.zeroOffsetKg >= 0 ? '+' : ''}
                        {st.zeroOffsetKg.toFixed(2)} kg
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-[#64748B]">{st.firmwareVersion}</td>
                    <td className="py-1.5 pr-3 text-right font-mono">
                      {st.syncedMeasurementsCount} / {st.pendingQueueCount + st.retryingQueueCount} /{' '}
                      {st.rejectedLogCount}
                    </td>
                    <td className="py-1.5 text-right font-medium">
                      <span
                        className={
                          st.telemetryStatus === 'Nominal'
                            ? 'text-[#16845B]'
                            : st.telemetryStatus === 'Attention'
                            ? 'text-[#D98B20]'
                            : 'text-[#C74646]'
                        }
                      >
                        {st.telemetryStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#64748B]">No Smart Measurement Stations are linked to this survey.</p>
        )}
        <p className="text-[11px] text-[#64748B]">Privacy control: {telemetry.privacyProtocolSummary}</p>
      </section>

      {/* Section 5: Calibration Log Validation */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#10243A]">
            5. Device registry &amp; calibration log validation
          </h3>
          {onJumpToTab && (
            <button
              type="button"
              onClick={() => onJumpToTab('calibration')}
              className="no-print inline-flex items-center gap-1 text-xs font-medium text-[#2463A6] hover:underline whitespace-nowrap"
            >
              <span>Inspect calibration log</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        <p className="text-xs text-[#64748B] tabular-nums">
          Reference date {calibrationAudit.referenceDate} · Overall:{' '}
          <strong className="text-[#172B3A]">{calibrationAudit.overallStatus}</strong> ·{' '}
          {calibrationAudit.validCount} valid · {calibrationAudit.warningCount} warnings ·{' '}
          {calibrationAudit.defectCount} defects · {calibrationAudit.blockedByCalibrationCount} passenger record(s)
          blocked by calibration defects.
        </p>

        {calibrationAudit.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-1.5 pr-3">Device ID</th>
                  <th className="py-1.5 pr-3">Certificate</th>
                  <th className="py-1.5 pr-3">Expiry</th>
                  <th className="py-1.5 pr-3 text-right">Max dev / spec</th>
                  <th className="py-1.5 pr-3 text-right">Pax / OOW</th>
                  <th className="py-1.5 text-right">Validation status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {calibrationAudit.rows.map((row) => (
                  <tr key={row.deviceId}>
                    <td className="py-1.5 pr-3 font-mono font-semibold text-[#172B3A]">{row.deviceId}</td>
                    <td className="py-1.5 pr-3 font-mono text-[#475569]">
                      {row.certificateRef || 'Missing'}
                      {row.verifiedLogRecord ? ' · verified' : ''}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[#475569]">{row.expiryDate || 'Missing'}</td>
                    <td className="py-1.5 pr-3 text-right font-mono">
                      {row.maxDeviationKg !== null ? `${row.maxDeviationKg.toFixed(2)} kg` : 'N/A'} /{' '}
                      {row.accuracySpecKg !== null ? `±${row.accuracySpecKg.toFixed(2)} kg` : 'N/A'}
                    </td>
                    <td className="py-1.5 pr-3 text-right font-mono">
                      {row.affectedPassengerCount} / {row.outOfWindowMeasurementCount}
                    </td>
                    <td className={`py-1.5 text-right font-semibold ${calStatusTone(row.status)}`}>
                      {row.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#64748B]">No weighing devices are linked to or referenced by this survey.</p>
        )}
      </section>

      {/* Section 6: Data Quality Summary */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">6. Data quality summary</h3>
        <div className="grid grid-cols-2 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] text-xs sm:grid-cols-6 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="py-2.5 sm:pr-3">
            <div className="text-[#64748B]">Total records</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">{quality.totalRecords}</div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Valid</div>
            <div className="mt-0.5 font-mono font-semibold text-[#16845B]">{quality.validRecords}</div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Excluded</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">{quality.excludedRecords}</div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Duplicates</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">{quality.duplicateCount}</div>
          </div>
          <div className="py-2.5 sm:px-3">
            <div className="text-[#64748B]">Calibration flags</div>
            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">{quality.calibrationIssueCount}</div>
          </div>
          <div className="py-2.5 sm:pl-3">
            <div className="text-[#64748B]">Quality indicator</div>
            <div className="mt-0.5 font-mono font-semibold text-[#2463A6]">{quality.overallScore} / 100</div>
          </div>
        </div>
        {unresolvedCritHigh > 0 && (
          <p className="text-xs text-[#C74646] tabular-nums">
            {unresolvedCritHigh} Critical or High data-quality issue(s) remain Open or Under Review and are excluded from survey-eligible sufficiency.
          </p>
        )}
      </section>

      {/* Section 7: Exclusion Register & Regulatory Mapping */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#10243A]">
            7. Exclusion register &amp; regulatory mapping
          </h3>
          {onJumpToTab && (
            <button
              type="button"
              onClick={() => onJumpToTab('exclusions')}
              className="no-print inline-flex items-center gap-1 text-xs font-medium text-[#2463A6] hover:underline whitespace-nowrap"
            >
              <span>Inspect full register ({exclusionMapping.totalEntries})</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        <p className="text-xs text-[#475569] tabular-nums">
          <strong className="text-[#10243A]">Outlier retention proof:</strong>{' '}
          {exclusionMapping.retainedOutlierCount > 0
            ? `${exclusionMapping.retainedOutlierCount} plausible 1.5×IQR outlier(s) retained for sensitivity review and never automatically deleted (${exclusionMapping.retainedOutlierRecordIds.join(', ')}).`
            : 'Zero 1.5×IQR statistical outliers detected among survey-eligible records. Flagged outliers are never automatically deleted.'}
        </p>

        {exclusionMapping.rollups.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-1.5 pr-3">Disposition class</th>
                  <th className="py-1.5 pr-3">Category</th>
                  <th className="py-1.5 pr-3">Checklist mapping</th>
                  <th className="py-1.5 pr-3">Regulatory ref</th>
                  <th className="py-1.5 text-right">Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {exclusionMapping.rollups.map((ru) => (
                  <tr key={`${ru.exclusionClass}-${ru.categoryCode}`}>
                    <td className="py-1.5 pr-3 font-medium text-[#172B3A]">{ru.exclusionClass}</td>
                    <td className="py-1.5 pr-3 text-[#475569]">{ru.categoryLabel}</td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-[#2463A6]">
                      {ru.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', ')}
                    </td>
                    <td className="py-1.5 pr-3 text-[11px] text-[#64748B]">{ru.regulatoryRef}</td>
                    <td className="py-1.5 text-right font-mono font-semibold text-[#172B3A]">{ru.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#64748B]">No exclusions, gate rejections, or non-response events recorded.</p>
        )}
      </section>

      {/* Section 8: Statistical Results & Cohort-Isolated Route Comparison */}
      <section className="space-y-4 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">
          8. Statistical results — {selectedPopulationLabel}
        </h3>
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="divide-y divide-[#E2E8F0] text-xs lg:col-span-5 tabular-nums">
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">Eligible sample size (n)</span>
              <span className="font-mono font-semibold text-[#172B3A]">{stats.n.toLocaleString()}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">Mean mass</span>
              <span className="font-mono font-semibold text-[#172B3A]">{fmtKg(stats.mean)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">Median mass</span>
              <span className="font-mono font-semibold text-[#172B3A]">{fmtKg(stats.median)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">Standard deviation</span>
              <span className="font-mono font-semibold text-[#172B3A]">{fmtKg(stats.stdDev)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">{confidenceLevel}% confidence interval</span>
              <span className="font-mono font-semibold text-[#2463A6]">
                {stats.confidenceInterval.lowerBound !== null &&
                stats.confidenceInterval.upperBound !== null
                  ? `${stats.confidenceInterval.lowerBound.toFixed(2)}–${stats.confidenceInterval.upperBound.toFixed(2)} kg`
                  : 'N/A'}
              </span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">Outbound / inbound mean</span>
              <span className="font-mono text-[#172B3A]">
                {dirComparison.Outbound.n > 0 ? fmtKg(dirComparison.Outbound.mean, 1) : 'N/A'} /{' '}
                {dirComparison.Inbound.n > 0 ? fmtKg(dirComparison.Inbound.mean, 1) : 'N/A'}
              </span>
            </div>
          </div>
          <div className="lg:col-span-7">
            <WeightHistogramChart stats={stats} height={180} />
          </div>
        </div>

        {routeComparison.length > 0 && (
          <div className="pt-2">
            <h4 className="mb-2 text-xs font-semibold text-[#172B3A]">
              Cohort-isolated route comparison (unrelated surveys never pooled)
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                    <th className="py-1.5 pr-3">Survey cohort</th>
                    <th className="py-1.5 pr-3">Route</th>
                    <th className="py-1.5 pr-3">Aircraft</th>
                    <th className="py-1.5 pr-3 text-right">n</th>
                    <th className="py-1.5 pr-3 text-right">Mean</th>
                    <th className="py-1.5 text-right">{confidenceLevel}% CI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {routeComparison.map((rc) => (
                    <tr key={rc.cohortKey}>
                      <td className="py-1.5 pr-3 font-mono text-[#10243A]">{rc.surveyReference}</td>
                      <td className="py-1.5 pr-3 font-mono">{rc.routeCode}</td>
                      <td className="py-1.5 pr-3">{rc.aircraftType}</td>
                      <td className="py-1.5 pr-3 text-right font-mono">{rc.n}</td>
                      <td className="py-1.5 pr-3 text-right font-mono">{fmtKg(rc.mean)}</td>
                      <td className="py-1.5 text-right font-mono">
                        {rc.ciLower !== null && rc.ciUpper !== null
                          ? `${rc.ciLower.toFixed(2)}–${rc.ciUpper.toFixed(2)} kg`
                          : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {routeComparisonWarnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-[11px] text-[#64748B]">
                {routeComparisonWarnings.slice(0, 3).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Section 9: Checked Baggage (Strictly Separate) */}
      {hasBaggage && (
        <section className="space-y-2 border-t border-[#E2E8F0] pt-6">
          <h3 className="text-base font-bold text-[#10243A]">
            9. Checked baggage survey results (separate population)
          </h3>
          <p className="text-xs text-[#64748B] tabular-nums">
            Valid pieces: {bagStats.n} · Mean: {fmtKg(bagStats.mean)} · Median: {fmtKg(bagStats.median)} · SD:{' '}
            {fmtKg(bagStats.stdDev)} · {confidenceLevel}% CI:{' '}
            {bagStats.confidenceInterval.lowerBound !== null &&
            bagStats.confidenceInterval.upperBound !== null
              ? `${bagStats.confidenceInterval.lowerBound.toFixed(2)}–${bagStats.confidenceInterval.upperBound.toFixed(2)} kg`
              : 'N/A'}
            . Checked baggage is analysed strictly separately from passenger mass.
          </p>
        </section>
      )}

      {/* Limitations */}
      <section className="space-y-2 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">
          {secLimitations}. Survey limitations, assumptions &amp; quality caveats
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-[#64748B]">
          {limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </section>

      {/* Dynamic 15-Point Checklist Summary */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#10243A]">
            {secChecklist}. Dynamic 15-point CAT.POL.MAB.100(e) checklist
          </h3>
          {onJumpToTab && (
            <button
              type="button"
              onClick={() => onJumpToTab('checklist')}
              className="no-print inline-flex items-center gap-1 text-xs font-medium text-[#2463A6] hover:underline whitespace-nowrap"
            >
              <span>Manage checklist ({cs.satisfied}/{cs.total})</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                <th className="py-1.5 pr-2 w-10">#</th>
                <th className="py-1.5 pr-3">Requirement</th>
                <th className="py-1.5 pr-3">Automated check</th>
                <th className="py-1.5 pr-3">Manual status</th>
                <th className="py-1.5 pr-3 text-right">Mapped items</th>
                <th className="py-1.5">Flag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {dynamicChecklist.map((item) => {
                const auto = autoStatusLabel(item.automatedStatus);
                return (
                  <tr key={item.itemId}>
                    <td className="py-1.5 pr-2 font-mono text-[#64748B]">
                      {String(item.order).padStart(2, '0')}
                    </td>
                    <td className="py-1.5 pr-3 font-medium text-[#172B3A]">
                      {item.title}{' '}
                      <span className="text-[11px] font-normal text-[#64748B]">· {item.regulatoryRef}</span>
                    </td>
                    <td className="py-1.5 pr-3">
                      <span className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${auto.tone}`}>
                        {auto.icon}
                        <span>{auto.text}</span>
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 text-[#475569] whitespace-nowrap">{item.manualStatus}</td>
                    <td className="py-1.5 pr-3 text-right font-mono text-[#475569]">
                      {item.mappedExclusionCount + item.mappedCalibrationDefects}
                    </td>
                    <td className="py-1.5 text-[11px]">
                      {item.discrepancyWarning ? (
                        <span className="font-medium text-[#C74646]">Discrepancy flagged</span>
                      ) : (
                        <span className="text-[#64748B]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Audit Trail Snapshot */}
      <section className="space-y-3 border-t border-[#E2E8F0] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#10243A]">
            {secAudit}. Audit trail &amp; chain of custody
          </h3>
          {onJumpToTab && (
            <button
              type="button"
              onClick={() => onJumpToTab('audit')}
              className="no-print inline-flex items-center gap-1 text-xs font-medium text-[#2463A6] hover:underline whitespace-nowrap"
            >
              <span>View full audit trail ({pkg.totalAuditEventCount})</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        {pkg.chainOfCustodyEvents.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-1.5 pr-3">UTC timestamp</th>
                  <th className="py-1.5 pr-3">Actor</th>
                  <th className="py-1.5 pr-3">Action</th>
                  <th className="py-1.5 pr-3">Entity</th>
                  <th className="py-1.5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {pkg.chainOfCustodyEvents.slice(0, 15).map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {fmtUtc(ev.timestamp)}
                    </td>
                    <td className="py-1.5 pr-3 text-[#172B3A] whitespace-nowrap">{ev.userName}</td>
                    <td className="py-1.5 pr-3 font-medium text-[#10243A] whitespace-nowrap">{ev.actionType}</td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {ev.entityId}
                    </td>
                    <td className="py-1.5 text-[#475569]">{ev.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#64748B]">No audit events recorded for this survey yet.</p>
        )}
      </section>

      {/* Factual Summary, Attestation & Sign-Off Block */}
      <section className="space-y-4 border-t border-[#E2E8F0] pt-6">
        <h3 className="text-base font-bold text-[#10243A]">
          {secAttestation}. Factual summary, integrity attestation &amp; sign-off
        </h3>
        <p className="rounded bg-[#F5F7FA] p-4 text-xs leading-relaxed text-[#172B3A]">
          Based on {stats.n.toLocaleString()}{' '}
          {eligibilityBasis === 'survey' ? 'survey-eligible' : 'descriptive-eligible'} observations for population{' '}
          <strong>{selectedPopulationLabel}</strong> ({survey.referenceId}, snapshot {datasetSnapshotRef}), the
          observed mean mass is {fmtKg(stats.mean)} ({confidenceLevel}% CI) and all-adult sample sufficiency is{' '}
          {sufficiency.completionPct.toFixed(1)}%. Automated checklist verification satisfies {cs.satisfied} of{' '}
          {cs.total} items with {cs.discrepancies} manual-versus-automated discrepancy flag(s). Package integrity
          SHA-256: <span className="font-mono break-all">{pkg.integrityDigest}</span>. {pkg.mandatoryDisclaimer}
        </p>

        <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {pkg.signOffBlocks.map((block) => (
            <div key={block.role} className="py-4 sm:px-4 first:sm:pl-0 last:sm:pr-0">
              <div className="font-semibold text-[#10243A]">{block.role}</div>
              <div className="mt-0.5 text-[11px] text-[#64748B]">{block.department}</div>
              <div className="mt-1 text-xs text-[#172B3A]">{block.nominatedPerson}</div>
              <div className="mt-6 border-b border-dashed border-[#CBD5E1]" />
              <div className="mt-1 flex items-center justify-between text-[11px] text-[#64748B]">
                <span>Signature &amp; date</span>
                <span>{block.status}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </article>
  );
};
