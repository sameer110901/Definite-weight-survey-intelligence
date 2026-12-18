import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type {
  DataQualityIssue,
  IssueReviewStatus,
  IssueSeverity,
} from '../types/domain';
import { StatusLabel } from '../components/InfoTooltip';

type DispositionFilter =
  | 'ALL'
  | 'Critical'
  | 'High'
  | 'Warnings'
  | 'Resolved'
  | 'Accepted Exceptions'
  | 'Excluded';

export const DataQualityPage: React.FC = () => {
  const {
    state,
    activeSurvey,
    currentUser,
    permissions,
    qualityBySurvey,
    eligibilityBySurvey,
    setIssueReviewStatus,
    setRepresentativenessReview,
    updateSettings,
  } = useAppStore();

  const [dispositionFilter, setDispositionFilter] = useState<DispositionFilter>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | IssueSeverity>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [showThresholds, setShowThresholds] = useState(false);

  // Structured Override Confirmation Modal
  const [pendingOverride, setPendingOverride] = useState<{
    issue: DataQualityIssue;
    nextStatus: IssueReviewStatus;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideDecision, setOverrideDecision] = useState('');
  const [overrideError, setOverrideError] = useState('');

  // Eligibility Inspection Modal
  const [inspectedRecordId, setInspectedRecordId] = useState<string | null>(null);

  const summary = activeSurvey ? qualityBySurvey[activeSurvey.id] : undefined;
  const eligibilityMap = activeSurvey ? eligibilityBySurvey[activeSurvey.id] : undefined;
  const thresholds = state.settings.qualityThresholds;

  const filteredIssues = useMemo(() => {
    if (!summary) return [];
    return summary.issues.filter((iss) => {
      if (dispositionFilter === 'Critical' && iss.severity !== 'Critical') return false;
      if (dispositionFilter === 'High' && iss.severity !== 'High') return false;
      if (
        dispositionFilter === 'Warnings' &&
        iss.severity !== 'Medium' &&
        iss.severity !== 'Low'
      ) {
        return false;
      }
      if (dispositionFilter === 'Resolved' && iss.reviewStatus !== 'Resolved') return false;
      if (
        dispositionFilter === 'Accepted Exceptions' &&
        iss.reviewStatus !== 'Accepted Exception'
      ) {
        return false;
      }
      if (dispositionFilter === 'Excluded' && iss.reviewStatus !== 'Excluded') return false;

      if (severityFilter !== 'ALL' && iss.severity !== severityFilter) return false;
      if (categoryFilter !== 'ALL' && iss.category !== categoryFilter) return false;
      return true;
    });
  }, [summary, dispositionFilter, severityFilter, categoryFilter]);

  if (!activeSurvey || !summary) {
    return (
      <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#64748B]">
        Select or create a survey to evaluate data quality.
      </div>
    );
  }

  const componentList = [
    { label: 'Completeness', score: summary.componentScores.completeness, weight: thresholds.weights.completeness },
    { label: 'Validity', score: summary.componentScores.validity, weight: thresholds.weights.validity },
    { label: 'Uniqueness', score: summary.componentScores.uniqueness, weight: thresholds.weights.uniqueness },
    { label: 'Calibration Status', score: summary.componentScores.calibration, weight: thresholds.weights.calibration },
    { label: 'Survey Coverage', score: summary.componentScores.coverage, weight: thresholds.weights.coverage },
  ];

  const handleStatusChange = (iss: DataQualityIssue, nextStatus: IssueReviewStatus) => {
    if (nextStatus === 'Accepted Exception' || nextStatus === 'Excluded') {
      setPendingOverride({ issue: iss, nextStatus });
      setOverrideReason(iss.overrideRecord?.reason || '');
      setOverrideDecision(
        nextStatus === 'Accepted Exception'
          ? 'Accept record for analysis with documented rationale'
          : 'Exclude record from survey-eligible & descriptive calculations'
      );
      setOverrideError('');
      return;
    }
    setIssueReviewStatus(iss.id, nextStatus, {
      originalIssue: iss.description,
      surveyId: activeSurvey.id,
    });
  };

  const confirmOverrideSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOverride) return;
    if (overrideReason.trim().length < 5) {
      setOverrideError('Please enter a documented reviewer reason (at least 5 characters).');
      return;
    }
    if (!overrideDecision.trim()) {
      setOverrideError('Please enter a resolution decision.');
      return;
    }
    setIssueReviewStatus(pendingOverride.issue.id, pendingOverride.nextStatus, {
      reason: overrideReason.trim(),
      resolutionDecision: overrideDecision.trim(),
      originalIssue: pendingOverride.issue.description,
      surveyId: activeSurvey.id,
    });
    setPendingOverride(null);
  };

  const inspectedElig = inspectedRecordId ? eligibilityMap?.get(inspectedRecordId) : undefined;
  const inspectedPax = inspectedRecordId
    ? state.passengerMeasurements.find((m) => m.id === inspectedRecordId && m.surveyId === activeSurvey.id)
    : undefined;

  const dispositionTabs: { key: DispositionFilter; label: string; count: number }[] = [
    { key: 'ALL', label: 'All', count: summary.issues.length },
    {
      key: 'Critical',
      label: 'Critical',
      count: summary.issues.filter((i) => i.severity === 'Critical').length,
    },
    {
      key: 'High',
      label: 'High',
      count: summary.issues.filter((i) => i.severity === 'High').length,
    },
    {
      key: 'Warnings',
      label: 'Warnings',
      count: summary.issues.filter((i) => i.severity === 'Medium' || i.severity === 'Low').length,
    },
    {
      key: 'Resolved',
      label: 'Resolved',
      count: summary.issues.filter((i) => i.reviewStatus === 'Resolved').length,
    },
    {
      key: 'Accepted Exceptions',
      label: 'Accepted Exceptions',
      count: summary.issues.filter((i) => i.reviewStatus === 'Accepted Exception').length,
    },
    {
      key: 'Excluded',
      label: 'Excluded',
      count: summary.issues.filter((i) => i.reviewStatus === 'Excluded').length,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Data Quality Engine
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Automated validation of completeness, plausibility, inclusion protocol, duplicate records, device calibration, and sample representativeness for{' '}
            <strong className="text-[#172B3A]">{activeSurvey.name}</strong>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowThresholds((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap"
        >
          <Sliders className="h-3.5 w-3.5 text-[#2463A6]" />
          <span>{showThresholds ? 'Hide Thresholds' : 'Configure Plausibility Limits'}</span>
        </button>
      </div>

      {/* Explicit Governance Separation Notice */}
      <div className="rounded-md border border-[#2463A6]/25 bg-[#EAF2FA]/60 px-4 py-3 text-xs text-[#10243A]">
        <strong>Governance Separation:</strong> The Data Quality Score ({summary.overallScore}/100) is an administrative record-integrity indicator. It is kept strictly separate from <strong>Measurement Eligibility</strong> (unresolved Critical records never enter survey-eligible completion), <strong>Sample Sufficiency</strong>, <strong>Representativeness Review</strong>, and <strong>Competent Authority Review</strong>.
      </div>

      {/* Configurable Plausibility Panel */}
      {showThresholds && (
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#172B3A]">
            Configurable Validation Thresholds
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Out-of-range measurements and 1.5×IQR outliers are flagged for manual review and never auto-deleted solely for being unusual.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-[#64748B]">Min Adult Mass (kg)</label>
              <input
                type="number"
                value={thresholds.minAdultMassKg}
                onChange={(e) =>
                  updateSettings({
                    ...state.settings,
                    qualityThresholds: { ...thresholds, minAdultMassKg: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#64748B]">Max Adult Mass (kg)</label>
              <input
                type="number"
                value={thresholds.maxAdultMassKg}
                onChange={(e) =>
                  updateSettings({
                    ...state.settings,
                    qualityThresholds: { ...thresholds, maxAdultMassKg: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#64748B]">Dup. Window (minutes)</label>
              <input
                type="number"
                value={thresholds.duplicateWindowMinutes}
                onChange={(e) =>
                  updateSettings({
                    ...state.settings,
                    qualityThresholds: {
                      ...thresholds,
                      duplicateWindowMinutes: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#64748B]">Max Device Res (kg)</label>
              <input
                type="number"
                step="0.1"
                value={thresholds.requiredResolutionKg}
                onChange={(e) =>
                  updateSettings({
                    ...state.settings,
                    qualityThresholds: {
                      ...thresholds,
                      requiredResolutionKg: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>
        </section>
      )}

      {/* Score & Component Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#172B3A]">Data Quality Indicator</h2>
            <ShieldAlert className="h-4 w-4 text-[#2463A6]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-4xl font-bold text-[#10243A] tabular-nums">
              {summary.overallScore}
            </span>
            <span className="text-sm text-[#64748B]">/ 100</span>
          </div>
          <p className="mt-2 text-xs text-[#64748B]">
            Reflects completeness, validity, uniqueness, calibration, and coverage indicators. Does not certify regulatory compliance.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#E2E8F0] pt-3 text-xs tabular-nums">
            <div>
              <span className="text-[#64748B]">Valid:</span>{' '}
              <strong className="font-mono text-[#16845B]">{summary.validRecords}</strong>
            </div>
            <div>
              <span className="text-[#64748B]">Flagged:</span>{' '}
              <strong className="font-mono text-[#C74646]">{summary.flaggedRecords}</strong>
            </div>
            <div>
              <span className="text-[#64748B]">Warnings:</span>{' '}
              <strong className="font-mono text-[#D98B20]">{summary.warningRecords}</strong>
            </div>
            <div>
              <span className="text-[#64748B]">Excluded:</span>{' '}
              <strong className="font-mono text-[#64748B]">{summary.excludedRecords}</strong>
            </div>
            <div>
              <span className="text-[#64748B]">Protocol Flags:</span>{' '}
              <strong className="font-mono text-[#D98B20]">{summary.protocolIssueCount}</strong>
            </div>
            <div>
              <span className="text-[#64748B]">Cal Flags:</span>{' '}
              <strong className="font-mono text-[#C74646]">{summary.calibrationIssueCount}</strong>
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-8">
          <h2 className="text-base font-semibold text-[#172B3A]">
            Weighted Quality Components
          </h2>
          <div className="mt-4 space-y-3">
            {componentList.map((comp) => (
              <div key={comp.label}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#172B3A]">
                    {comp.label}{' '}
                    <span className="text-[#64748B]">(Weight: {comp.weight}%)</span>
                  </span>
                  <span className="font-mono font-semibold text-[#172B3A] tabular-nums">
                    {comp.score} / 100
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5F7FA]">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${comp.score}%`,
                      backgroundColor:
                        comp.score >= 90 ? '#16845B' : comp.score >= 70 ? '#D98B20' : '#C74646',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Failed Rules & Recommended Actions */}
      {(summary.failedRules.length > 0 || summary.warnings.length > 0) && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#C74646]">
              <AlertTriangle className="h-4 w-4" />
              <span>Failed Validation Rules &amp; Warnings</span>
            </h3>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs text-[#172B3A]">
              {summary.failedRules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
              {summary.warnings.map((w, i) => (
                <li key={`w-${i}`} className="text-[#64748B]">
                  {w}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#10243A]">
              <CheckCircle2 className="h-4 w-4 text-[#2463A6]" />
              <span>Recommended Corrective Actions</span>
            </h3>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs text-[#64748B]">
              {summary.recommendedActions.map((act, i) => (
                <li key={i}>{act}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Representativeness Assessment Review (10 dimensions) */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              Representativeness Assessment Review ({summary.representativenessItems.filter((i) => i.reviewed).length} / {summary.representativenessItems.length} verified)
            </h2>
            <p className="text-xs text-[#64748B]">
              A numerical quality score never guarantees operational representativeness. Survey managers must verify route, directional, seasonal, and sampling dimensions below.
            </p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {summary.representativenessItems.map((item) => {
            const riskCls =
              item.riskLevel === 'High'
                ? 'border-red-200 bg-red-50 text-[#C74646]'
                : item.riskLevel === 'Moderate'
                ? 'border-amber-200 bg-amber-50 text-[#D98B20]'
                : 'border-emerald-200 bg-emerald-50 text-[#16845B]';
            return (
              <div
                key={item.key}
                className="flex flex-col justify-between gap-2 rounded-md border border-[#E2E8F0] bg-[#F5F7FA]/60 p-3 text-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#172B3A]">{item.label}</div>
                      <div className="font-mono text-[11px] text-[#2463A6]">{item.metricSummary}</div>
                    </div>
                    <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${riskCls}`}>
                      {item.riskLevel} Risk
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#64748B]">{item.detail}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                  <label className="inline-flex items-center gap-2 font-medium text-[#172B3A]">
                    <input
                      type="checkbox"
                      aria-label={`Mark ${item.label} reviewed`}
                      disabled={!permissions.canResolveQuality}
                      checked={item.reviewed}
                      onChange={(e) =>
                        setRepresentativenessReview(
                          activeSurvey.id,
                          item.key,
                          e.target.checked,
                          item.notes || ''
                        )
                      }
                      className="h-3.5 w-3.5 accent-[#2463A6]"
                    />
                    <span>{item.reviewed ? `Reviewed by ${item.reviewerName || currentUser.name}` : 'Mark Reviewed'}</span>
                  </label>
                  <input
                    type="text"
                    aria-label={`Notes for ${item.label}`}
                    disabled={!permissions.canResolveQuality}
                    defaultValue={item.notes || ''}
                    placeholder="Reviewer notes..."
                    onBlur={(e) => {
                      if (e.target.value !== (item.notes || '')) {
                        setRepresentativenessReview(
                          activeSurvey.id,
                          item.key,
                          item.reviewed,
                          e.target.value
                        );
                      }
                    }}
                    className="w-44 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Detailed Quality Issues Table */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              Quality Issue Log ({filteredIssues.length})
            </h2>
            <p className="text-xs text-[#64748B]">
              Documented QA dispositions preserve the original finding and require reason + decision for Accepted Exception or Excluded status.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | IssueSeverity)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <select
              aria-label="Filter by issue category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Categories</option>
              <option value="Missing Information">Missing Information</option>
              <option value="Measurement Validation">Measurement Validation</option>
              <option value="Duplicate Detection">Duplicate Detection</option>
              <option value="Calibration Check">Calibration Check</option>
              <option value="Survey Representativeness">Survey Representativeness</option>
            </select>
          </div>
        </div>

        {/* Review Disposition Filter Tabs */}
        <div className="mb-4 flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-3">
          {dispositionTabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setDispositionFilter(t.key)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                dispositionFilter === t.key
                  ? 'bg-[#10243A] text-white'
                  : 'border border-[#E2E8F0] bg-[#F5F7FA] text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>

        {filteredIssues.length === 0 ? (
          <div className="rounded border border-emerald-200 bg-emerald-50 p-6 text-center text-xs text-[#16845B]">
            No data-quality issues detected for the selected filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-2 pr-3">Issue ID</th>
                  <th className="py-2 pr-3">Record / Ref</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">Description &amp; Override Audit</th>
                  <th className="py-2 pr-3">Recommended Action</th>
                  <th className="py-2 text-right">Review Disposition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredIssues.map((iss) => (
                  <tr key={iss.id}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B]">{iss.id}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-mono font-semibold text-[#10243A]">
                        {iss.measurementId}
                      </div>
                      {iss.recordType === 'Passenger' && eligibilityMap?.has(iss.measurementId) && (
                        <button
                          type="button"
                          onClick={() => setInspectedRecordId(iss.measurementId)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#2463A6] hover:underline"
                        >
                          <Eye className="h-3 w-3" /> Inspect Eligibility
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-[#172B3A]">{iss.category}</td>
                    <td className="py-2.5 pr-3">
                      <StatusLabel status={iss.severity} />
                    </td>
                    <td className="max-w-sm py-2.5 pr-3 text-[#172B3A]">
                      <div>{iss.description}</div>
                      {iss.overrideRecord && (
                        <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-950">
                          <div>
                            <strong>{iss.overrideRecord.status}</strong> by{' '}
                            {iss.overrideRecord.reviewerName} (
                            {new Date(iss.overrideRecord.timestamp).toLocaleDateString('en-GB')})
                          </div>
                          <div>Reason: {iss.overrideRecord.reason}</div>
                          <div>Decision: {iss.overrideRecord.resolutionDecision}</div>
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs py-2.5 pr-3 text-[#64748B]">{iss.recommendedAction}</td>
                    <td className="py-2.5 text-right">
                      <select
                        aria-label={`Review status for ${iss.id}`}
                        disabled={!permissions.canResolveQuality}
                        value={iss.reviewStatus}
                        onChange={(e) =>
                          handleStatusChange(iss, e.target.value as IssueReviewStatus)
                        }
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                      >
                        <option value="Open">Open</option>
                        <option value="Under Review">Under Review</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Accepted Exception">Accepted Exception</option>
                        <option value="Excluded">Excluded</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Structured Override Confirmation Modal */}
      {pendingOverride && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="override-modal-title"
        >
          <form
            onSubmit={confirmOverrideSubmit}
            className="w-full max-w-lg space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="override-modal-title" className="text-base font-semibold text-[#172B3A]">
                  Confirm QA Disposition · {pendingOverride.nextStatus}
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Issue {pendingOverride.issue.id} ({pendingOverride.issue.measurementId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingOverride(null)}
                aria-label="Cancel disposition"
                className="rounded p-1 text-[#64748B] hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs">
              <div className="text-[#64748B]">Original Issue (Preserved):</div>
              <div className="mt-0.5 font-medium text-[#172B3A]">
                {pendingOverride.issue.description}
              </div>
              <div className="mt-2 text-[11px] text-[#64748B]">
                Reviewer: <strong className="text-[#172B3A]">{currentUser.name}</strong> ({currentUser.role})
              </div>
            </div>

            {overrideError && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#C74646]">
                {overrideError}
              </div>
            )}

            <div>
              <label htmlFor="override-reason" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Reviewer Reason *
              </label>
              <textarea
                id="override-reason"
                rows={2}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Document technical justification or gate verification log..."
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="override-decision" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Resolution Decision *
              </label>
              <input
                id="override-decision"
                type="text"
                value={overrideDecision}
                onChange={(e) => setOverrideDecision(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] pt-3">
              <button
                type="button"
                onClick={() => setPendingOverride(null)}
                className="rounded border border-[#E2E8F0] px-3.5 py-1.5 text-xs font-medium text-[#172B3A]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-[#2463A6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A]"
              >
                Save {pendingOverride.nextStatus}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Eligibility Inspection Modal */}
      {inspectedRecordId && inspectedElig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="elig-modal-title"
        >
          <div className="w-full max-w-lg space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-6 shadow-xl text-xs">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#2463A6]" />
                <div>
                  <h3 id="elig-modal-title" className="text-base font-semibold text-[#172B3A]">
                    Eligibility Breakdown · {inspectedRecordId}
                  </h3>
                  {inspectedPax && (
                    <p className="text-[11px] text-[#64748B]">
                      {inspectedPax.passengerCategory} · {inspectedPax.measuredMassKg} {inspectedPax.unit} · Flight {inspectedPax.flightNumber || '—'}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedRecordId(null)}
                aria-label="Close eligibility inspection"
                className="rounded p-1 text-[#64748B] hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-center">
              <div>
                <div className="text-[11px] text-[#64748B]">Descriptive</div>
                <div className="font-semibold text-[#172B3A]">
                  {inspectedElig.descriptiveEligible ? 'Eligible' : 'Blocked'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Survey-Eligible</div>
                <div className="font-semibold text-[#172B3A]">
                  {inspectedElig.surveyEligible ? 'Eligible' : 'Blocked'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">All-Adult Target</div>
                <div className="font-semibold text-[#172B3A]">
                  {inspectedElig.allAdultEligible ? 'Included' : 'Excluded'}
                </div>
              </div>
            </div>

            <div className="rounded border border-[#E2E8F0] p-3">
              <div className="font-semibold text-[#172B3A]">Summary</div>
              <p className="mt-1 text-[#64748B]">{inspectedElig.explanation}</p>
              <div className="mt-2 font-mono text-[11px] text-[#10243A]">
                Inclusion: PB={inspectedElig.baggageInclusionStatus.personalBelongings} · HB={inspectedElig.baggageInclusionStatus.handBaggage} ({inspectedElig.baggageInclusionStatus.source}) · Calibration: {inspectedElig.calibrationStatus}
              </div>
            </div>

            {inspectedElig.blockingIssues.length > 0 && (
              <div className="rounded border border-red-200 bg-red-50 p-3 text-[#C74646]">
                <div className="font-semibold">Blocking Issues</div>
                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                  {inspectedElig.blockingIssues.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectedRecordId(null)}
                className="rounded border border-[#E2E8F0] px-4 py-1.5 font-medium text-[#172B3A]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
