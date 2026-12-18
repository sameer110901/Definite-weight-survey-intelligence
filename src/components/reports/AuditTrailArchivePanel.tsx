import React, { useMemo, useState } from 'react';
import type { AuditEvent, GeneratedReport } from '../../types/domain';
import { StatusLabel } from '../InfoTooltip';

interface AuditTrailArchivePanelProps {
  reports: GeneratedReport[];
  events: AuditEvent[];
  totalAuditEventCount: number;
  activeSurveyId: string;
}

function fmtKg(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(2)} kg`;
}

function fmtUtc(iso: string | undefined): string {
  if (!iso) return 'N/A';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return `${new Date(parsed).toISOString().replace('T', ' ').slice(0, 19)}Z`;
}

export const AuditTrailArchivePanel: React.FC<AuditTrailArchivePanelProps> = ({
  reports,
  events,
  totalAuditEventCount,
  activeSurveyId,
}) => {
  const [scope, setScope] = useState<'all' | 'survey'>('all');

  const visibleReports = useMemo(() => {
    const list = scope === 'survey' ? reports.filter((r) => r.surveyId === activeSurveyId) : reports;
    return list.slice().sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  }, [reports, scope, activeSurveyId]);

  const surveyReportCount = useMemo(
    () => reports.filter((r) => r.surveyId === activeSurveyId).length,
    [reports, activeSurveyId]
  );

  return (
    <div className="min-w-0 space-y-6">
      {/* Generated Evidence Package & Report Archive */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Generated Evidence Package &amp; Report Archive
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
              {reports.length} archived artifact{reports.length === 1 ? '' : 's'} total · {surveyReportCount} for
              current survey
            </p>
          </div>

          <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                scope === 'all' ? 'bg-white text-[#10243A] shadow-xs' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              All surveys ({reports.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('survey')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                scope === 'survey' ? 'bg-white text-[#10243A] shadow-xs' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              Current survey ({surveyReportCount})
            </button>
          </div>
        </div>

        {visibleReports.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            No evidence packages or reports have been archived for this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-2.5 pl-5 pr-3">Package / Report ID</th>
                  <th className="py-2.5 pr-3">Type · Survey</th>
                  <th className="py-2.5 pr-3">Population · CI</th>
                  <th className="py-2.5 pr-3 text-right">n · Mean</th>
                  <th className="py-2.5 pr-3">SHA-256</th>
                  <th className="py-2.5 pr-3">Calibration · Exclusions</th>
                  <th className="py-2.5 pr-3">Generated UTC</th>
                  <th className="py-2.5 pl-2 pr-5 text-right">Sufficiency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {visibleReports.map((r) => (
                  <tr
                    key={r.id}
                    className={r.surveyId === activeSurveyId ? 'bg-[#F8FAFC]' : undefined}
                  >
                    <td className="py-2.5 pl-5 pr-3 font-mono font-semibold text-[#10243A] whitespace-nowrap">
                      {r.id}
                      <div className="text-[10px] font-normal text-[#64748B]">v{r.versionNumber}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[#172B3A]">
                        {r.packageType || 'Standard Survey Report'}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {r.surveyReference} · {r.surveyName}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-[#172B3A] whitespace-nowrap">
                      {r.selectedPopulationLabel || 'All adults'} · {r.confidenceLevel || 95}% CI
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono whitespace-nowrap">
                      {r.totalObservations} · {fmtKg(r.meanKg)}
                    </td>
                    <td
                      className="py-2.5 pr-3 font-mono text-[11px] text-[#475569] whitespace-nowrap"
                      title={r.packageIntegrityDigest || 'Legacy report (no digest recorded)'}
                    >
                      {r.packageIntegrityDigest ? `${r.packageIntegrityDigest.slice(0, 12)}…` : 'Legacy'}
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#475569] whitespace-nowrap">
                      {r.calibrationValidationStatus || 'Not recorded'}
                      {typeof r.mappedExclusionCount === 'number'
                        ? ` · ${r.mappedExclusionCount} mapped`
                        : ''}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {fmtUtc(r.generatedAt)}
                    </td>
                    <td className="py-2.5 pl-2 pr-5 text-right whitespace-nowrap">
                      <StatusLabel status={r.sampleSufficiencyLabel} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Immutable Audit Trail & Chain of Custody */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="border-b border-[#E2E8F0] px-5 py-4">
          <h2 className="text-base font-semibold text-[#172B3A]">
            Survey Audit Trail &amp; Chain of Custody
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
            Showing {events.length} most recent of {totalAuditEventCount} recorded event
            {totalAuditEventCount === 1 ? '' : 's'} linked to this survey and its Smart Stations.
          </p>
        </div>

        {events.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            No audit trail events recorded for this survey yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-2.5 pl-5 pr-3">UTC timestamp</th>
                  <th className="py-2.5 pr-3">User &amp; role</th>
                  <th className="py-2.5 pr-3">Action type</th>
                  <th className="py-2.5 pr-3">Entity ID</th>
                  <th className="py-2.5 pr-5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pl-5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {fmtUtc(ev.timestamp)}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <div className="font-medium text-[#172B3A]">{ev.userName}</div>
                      <div className="text-[11px] text-[#64748B]">{ev.userRole}</div>
                    </td>
                    <td className="py-2 pr-3 font-medium text-[#10243A] whitespace-nowrap">
                      {ev.actionType}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {ev.entityId}
                    </td>
                    <td className="py-2 pr-5 text-[#475569]">{ev.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
