import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  CheckCircle2,
  FolderOpen,
  Plus,
  ShieldAlert,
  Upload,
  Users,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { NavSection } from '../types/domain';
import { evaluateSamplingPlan } from '../engine/sampling';
import { analyzePassengerMeasurements } from '../engine/statistics';
import { isAdultPassengerCategory } from '../engine/eligibility';
import { HorizontalBarComparison, WeightHistogramChart } from '../components/Charts';
import { StatusLabel } from '../components/InfoTooltip';

export const OverviewPage: React.FC<{
  onNavigate: (nav: NavSection) => void;
  onOpenCreateWizard: () => void;
  onOpenImport: () => void;
}> = ({ onNavigate, onOpenCreateWizard, onOpenImport }) => {
  const {
    state,
    permissions,
    qualityBySurvey,
    eligibilityBySurvey,
    setActiveSurveyId,
  } = useAppStore();
  const [coverageDimension, setCoverageDimension] = useState<
    'route' | 'flight' | 'date' | 'direction' | 'category'
  >('route');

  const nonArchivedSurveys = useMemo(
    () => state.surveys.filter((s) => s.status !== 'Archived'),
    [state.surveys]
  );

  const nonArchivedIds = useMemo(
    () => new Set(nonArchivedSurveys.map((s) => s.id)),
    [nonArchivedSurveys]
  );

  const activeSurveysCount = nonArchivedSurveys.length;

  const workspaceBreakdown = useMemo(() => {
    const activePax = state.passengerMeasurements.filter((m) => nonArchivedIds.has(m.surveyId));
    let descriptiveEligibleCount = 0;
    let surveyEligibleCount = 0;
    let allAdultEligibleCount = 0;
    let childInfantCount = 0;
    let excludedOrIneligibleCount = 0;

    const allAdultEligibleRows = [] as typeof activePax;
    const surveyEligibleRows = [] as typeof activePax;

    for (const m of activePax) {
      const elig = eligibilityBySurvey[m.surveyId]?.get(m.id);
      if (elig?.descriptiveEligible) descriptiveEligibleCount++;
      if (elig?.surveyEligible) {
        surveyEligibleCount++;
        surveyEligibleRows.push(m);
        if (m.passengerCategory === 'Child' || m.passengerCategory === 'Infant') {
          childInfantCount++;
        }
      } else {
        excludedOrIneligibleCount++;
      }
      if (elig?.allAdultEligible && isAdultPassengerCategory(m.passengerCategory)) {
        allAdultEligibleCount++;
        allAdultEligibleRows.push(m);
      }
    }

    return {
      totalRecorded: activePax.length,
      descriptiveEligibleCount,
      surveyEligibleCount,
      allAdultEligibleCount,
      childInfantCount,
      excludedOrIneligibleCount,
      allAdultEligibleRows,
      surveyEligibleRows,
    };
  }, [state.passengerMeasurements, nonArchivedIds, eligibilityBySurvey]);

  const progressRows = useMemo(() => {
    return nonArchivedSurveys.map((srv) => {
      const plan = state.samplingPlans[srv.id];
      const meth = srv.methodologySnapshot || state.settings.methodology;
      const target = plan
        ? evaluateSamplingPlan(plan, meth).finalRequiredSample
        : srv.seatingCapacity >= meth.largeAircraftSeatThreshold
        ? meth.largeAircraftMinSample
        : srv.seatingCapacity * meth.smallAircraftSeatMultiplier;

      const eligMap = eligibilityBySurvey[srv.id];
      const srvPax = state.passengerMeasurements.filter((m) => m.surveyId === srv.id);
      const actualAllAdult = srvPax.filter((m) => eligMap?.get(m.id)?.allAdultEligible).length;
      const childInfantSeparate = srvPax.filter(
        (m) =>
          eligMap?.get(m.id)?.surveyEligible &&
          (m.passengerCategory === 'Child' || m.passengerCategory === 'Infant')
      ).length;
      const pct = target > 0 ? Math.min(100, (actualAllAdult / target) * 100) : 0;
      return {
        survey: srv,
        routeText: srv.routes.map((r) => r.routeCode).join(', ') || 'No routes',
        target,
        actual: actualAllAdult,
        childInfantSeparate,
        pct,
      };
    });
  }, [
    nonArchivedSurveys,
    state.samplingPlans,
    state.settings.methodology,
    state.passengerMeasurements,
    eligibilityBySurvey,
  ]);

  const totalTargetAll = progressRows.reduce((s, r) => s + r.target, 0);
  const overallCompletionPct =
    totalTargetAll > 0
      ? Math.min(100, (workspaceBreakdown.allAdultEligibleCount / totalTargetAll) * 100)
      : 0;

  const openQualityIssuesCount = useMemo(() => {
    return nonArchivedSurveys.reduce((sum, s) => {
      const q = qualityBySurvey[s.id];
      if (!q) return sum;
      return (
        sum +
        q.issues.filter((i) => i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review').length
      );
    }, 0);
  }, [nonArchivedSurveys, qualityBySurvey]);

  const attentionWarnings = useMemo(() => {
    const warnings: {
      id: string;
      surveyId: string;
      surveyRef: string;
      title: string;
      detail: string;
      severity: 'Critical' | 'High' | 'Medium';
      targetNav: NavSection;
    }[] = [];

    for (const row of progressRows) {
      const q = qualityBySurvey[row.survey.id];
      if (row.actual < row.target) {
        warnings.push({
          id: `att-sample-${row.survey.id}`,
          surveyId: row.survey.id,
          surveyRef: row.survey.referenceId,
          title: `Adult sample below target (${row.actual.toLocaleString()} / ${row.target.toLocaleString()})`,
          detail: `${row.survey.name} requires ${(row.target - row.actual).toLocaleString()} additional survey-eligible adult observations.`,
          severity: row.actual < row.target * 0.1 ? 'High' : 'Medium',
          targetNav: 'sampling',
        });
      }
      if (q) {
        for (const iss of q.issues.filter(
          (i) =>
            (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review') &&
            (i.severity === 'Critical' || i.severity === 'High')
        )) {
          if (warnings.filter((w) => w.surveyId === row.survey.id).length >= 3) break;
          warnings.push({
            id: iss.id,
            surveyId: row.survey.id,
            surveyRef: row.survey.referenceId,
            title: `${iss.category} (${iss.measurementId})`,
            detail: iss.description,
            severity: iss.severity === 'Critical' ? 'Critical' : 'High',
            targetNav: 'quality',
          });
        }
      }
    }
    return warnings.slice(0, 8);
  }, [progressRows, qualityBySurvey]);

  const surveysNeedingAttention = useMemo(() => {
    const ids = new Set(attentionWarnings.filter((w) => w.severity !== 'Medium').map((w) => w.surveyId));
    nonArchivedSurveys.forEach((s) => {
      if (s.status === 'Review Required') ids.add(s.id);
    });
    return ids.size;
  }, [attentionWarnings, nonArchivedSurveys]);

  // All-Adult Survey-Eligible statistics ONLY (never mix Children/Infants with Adult averages)
  const adultOverallStats = useMemo(
    () =>
      analyzePassengerMeasurements(workspaceBreakdown.allAdultEligibleRows, 95, 5),
    [workspaceBreakdown.allAdultEligibleRows]
  );

  const coverageBars = useMemo(() => {
    const counts = new Map<string, number>();
    const totalElig = workspaceBreakdown.surveyEligibleRows.length;
    for (const m of workspaceBreakdown.surveyEligibleRows) {
      let key = '';
      if (coverageDimension === 'route') key = m.routeCode || 'Unassigned';
      else if (coverageDimension === 'flight') key = m.flightNumber || 'Missing Flight';
      else if (coverageDimension === 'date') key = m.date || 'Missing Date';
      else if (coverageDimension === 'direction') key = m.direction;
      else key = m.passengerCategory;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, value]) => ({
        label,
        value,
        subLabel: `${((value / Math.max(1, totalElig)) * 100).toFixed(1)}%`,
      }));
  }, [workspaceBreakdown.surveyEligibleRows, coverageDimension]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Survey Intelligence
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage passenger-weight surveys, validate measurement eligibility and generate statistical evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.canCollectData && (
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#172B3A] transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-[#2463A6]" />
              <span>Import Data</span>
            </button>
          )}
          {permissions.canManageSurveys && (
            <button
              type="button"
              onClick={onOpenCreateWizard}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#10243A] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create New Survey</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Row — Separated Population & Quality Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Active Surveys</span>
            <FolderOpen className="h-4 w-4 text-[#2463A6]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#172B3A] tabular-nums">
            {activeSurveysCount}
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-[#64748B]">
            <span>Non-archived projects</span>
            <StatusLabel status="Active" />
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Total Records · Survey-Eligible</span>
            <Users className="h-4 w-4 text-[#2463A6]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#172B3A] tabular-nums">
            {workspaceBreakdown.totalRecorded.toLocaleString()}{' '}
            <span className="text-sm font-semibold text-[#2463A6]">
              / {workspaceBreakdown.surveyEligibleCount.toLocaleString()}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] tabular-nums">
            Descr. eligible: {workspaceBreakdown.descriptiveEligibleCount.toLocaleString()} · Excluded:{' '}
            {workspaceBreakdown.excludedOrIneligibleCount.toLocaleString()}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Adult Sample &amp; Completion</span>
            <BarChart2 className="h-4 w-4 text-[#2463A6]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#172B3A] tabular-nums">
            {workspaceBreakdown.allAdultEligibleCount.toLocaleString()}{' '}
            <span className="text-sm font-semibold text-[#64748B]">
              ({overallCompletionPct.toFixed(1)}%)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] tabular-nums">
            Target: {totalTargetAll.toLocaleString()} adults · Child/Infant (sep):{' '}
            {workspaceBreakdown.childInfantCount}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Open Data-Quality Issues</span>
            <ShieldAlert className="h-4 w-4 text-[#D98B20]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#172B3A] tabular-nums">
            {openQualityIssuesCount}
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-[#64748B]">
            <span>Require QA review</span>
            <StatusLabel status={openQualityIssuesCount > 0 ? 'Warning' : 'Valid'} />
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Surveys Requiring Review</span>
            <AlertTriangle className="h-4 w-4 text-[#D98B20]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#172B3A] tabular-nums">
            {surveysNeedingAttention}
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-[#64748B]">
            <span>QA or sample alerts</span>
            <StatusLabel status={surveysNeedingAttention > 0 ? 'Review Required' : 'Completed'} />
          </div>
        </div>
      </div>

      {/* Main Grid: Survey Progress + Adult Weight Distribution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* A. Survey Progress */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-[#172B3A]">Adult Sample Progress</h2>
              <p className="text-xs text-[#64748B]">
                Survey-eligible adult counts vs target (children &amp; unresolved records excluded)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="shrink-0 whitespace-nowrap text-xs font-medium text-[#2463A6] hover:underline"
            >
              Manage all
            </button>
          </div>

          {progressRows.length === 0 ? (
            <div className="rounded border border-dashed border-[#E2E8F0] p-6 text-center text-xs text-[#64748B]">
              No active surveys. Create a survey to begin tracking progress.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {progressRows.map((row) => (
                <div key={row.survey.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSurveyId(row.survey.id);
                          onNavigate('analysis');
                        }}
                        title={row.survey.name}
                        className="block w-full truncate text-left text-sm font-semibold text-[#172B3A] hover:text-[#2463A6]"
                      >
                        {row.survey.name}
                      </button>
                      <div className="mt-0.5 truncate text-xs text-[#64748B]">
                        {row.routeText} · {row.survey.aircraftType} · {row.survey.surveyType}
                      </div>
                    </div>
                    <div className="shrink-0">
                      <StatusLabel status={row.survey.status} />
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="text-[#64748B]">
                      {row.actual.toLocaleString()} / {row.target.toLocaleString()} adult pax
                      {row.childInfantSeparate > 0 ? ` (+${row.childInfantSeparate} child/inf sep.)` : ''}
                    </span>
                    <span className="font-semibold text-[#172B3A]">
                      {row.pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-[#2463A6] transition-all"
                      style={{ width: `${row.actual > 0 ? Math.max(2, row.pct) : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* B. All-Adult Passenger Weight Distribution */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">
                All-Adult Survey-Eligible Weight Distribution (Active Surveys)
              </h2>
              <p className="text-xs text-[#64748B]">
                Adult-only (n={adultOverallStats.n.toLocaleString()}; Male, Female, Adult All). Children/Infants ({workspaceBreakdown.childInfantCount}) &amp; Excluded/Ineligible ({workspaceBreakdown.excludedOrIneligibleCount}) tracked separately.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analysis')}
              className="text-xs font-medium text-[#2463A6] hover:underline"
            >
              Full statistical analysis
            </button>
          </div>

          <WeightHistogramChart stats={adultOverallStats} unitLabel="kg" height={220} />

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#E2E8F0] pt-3.5 sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-[#64748B]">Adult Eligible (n)</div>
              <div className="font-mono text-sm font-semibold text-[#172B3A] tabular-nums">
                {adultOverallStats.n.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Adult Mean Mass</div>
              <div className="font-mono text-sm font-semibold text-[#172B3A] tabular-nums">
                {adultOverallStats.mean !== null ? `${adultOverallStats.mean.toFixed(2)} kg` : 'N/A'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Adult Median Mass</div>
              <div className="font-mono text-sm font-semibold text-[#172B3A] tabular-nums">
                {adultOverallStats.median !== null ? `${adultOverallStats.median.toFixed(2)} kg` : 'N/A'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Adult Std Dev (s)</div>
              <div className="font-mono text-sm font-semibold text-[#172B3A] tabular-nums">
                {adultOverallStats.stdDev !== null ? `${adultOverallStats.stdDev.toFixed(2)} kg` : 'N/A'}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Grid: Survey Coverage + Recent Activity + Attention Required */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* C. Survey Coverage (Survey-Eligible) */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">Survey-Eligible Coverage</h2>
              <p className="text-[11px] text-[#64748B]">All eligible categories (n={workspaceBreakdown.surveyEligibleCount})</p>
            </div>
            <div className="flex items-center gap-1 rounded-md bg-[#F5F7FA] p-1">
              {(
                [
                  ['route', 'Route'],
                  ['flight', 'Flight'],
                  ['date', 'Date'],
                  ['direction', 'Dir'],
                  ['category', 'Cat'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCoverageDimension(id)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    coverageDimension === id
                      ? 'bg-white text-[#10243A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#172B3A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <HorizontalBarComparison items={coverageBars} unit=" pax" />
        </section>

        {/* D. Recent Activity */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#172B3A]">Recent Activity</h2>
            <Activity className="h-4 w-4 text-[#64748B]" />
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {state.auditEvents.slice(0, 5).map((evt) => (
              <div key={evt.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#10243A]">{evt.actionType}</span>
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                    {new Date(evt.timestamp).toLocaleDateString('en-GB')}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">{evt.summary}</p>
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  {evt.userName} · {evt.userRole}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* E. Attention Required */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#172B3A]">Attention Required</h2>
            <button
              type="button"
              onClick={() => onNavigate('quality')}
              className="text-xs font-medium text-[#2463A6] hover:underline"
            >
              Open QA Engine
            </button>
          </div>
          {attentionWarnings.length === 0 ? (
            <div className="flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-[#16845B]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>No active critical or high-severity issues detected.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {attentionWarnings.slice(0, 5).map((w) => (
                <div key={w.id} className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#10243A]">
                      {w.surveyRef}
                    </span>
                    <StatusLabel status={w.severity} />
                  </div>
                  <div className="mt-1 text-xs font-medium text-[#172B3A]">{w.title}</div>
                  <p className="mt-0.5 text-[11px] text-[#64748B] line-clamp-2">{w.detail}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSurveyId(w.surveyId);
                      onNavigate(w.targetNav);
                    }}
                    className="mt-1.5 text-[11px] font-semibold text-[#2463A6] hover:underline"
                  >
                    Inspect & resolve →
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
