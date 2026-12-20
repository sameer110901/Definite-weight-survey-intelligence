import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  computeCategorySufficiency,
  EASA_REGULATORY_CONSTANTS,
  evaluateSamplingPlan,
  getSamplingStatusLabel,
} from '../engine/sampling';
import {
  computeFlightInstanceId,
  evaluateSampleSufficiency,
} from '../engine/statistics';
import type {
  AllAdultRatioMode,
  APrioriEstimateProvenance,
  CalculationMode,
  Direction,
  FlightRatioEvidenceRow,
  PassengerCategory,
  RatioEvidenceSourceKind,
  SamplingAllocationRow,
  SamplingPlan,
  Season,
} from '../types/domain';
import { CollapsiblePanel, InfoTooltip, StatusLabel } from '../components/InfoTooltip';

function fmtInt(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return val.toLocaleString();
}

export const SamplingPlannerPage: React.FC = () => {
  const {
    state,
    activeSurvey,
    permissions,
    qualityBySurvey,
    eligibilityBySurvey,
    saveSamplingPlan,
  } = useAppStore();
  const [savedNotice, setSavedNotice] = useState(false);

  const existingPlan = activeSurvey ? state.samplingPlans[activeSurvey.id] : undefined;
  const activeMethodology = activeSurvey?.methodologySnapshot || state.settings.methodology;

  const [draft, setDraft] = useState<SamplingPlan>(() => {
    if (existingPlan) return existingPlan;
    return {
      id: `SP-${activeSurvey?.id || 'default'}`,
      surveyId: activeSurvey?.id || '',
      seatingCapacity: activeSurvey?.seatingCapacity || 293,
      expectedPassengerCount: Math.round((activeSurvey?.seatingCapacity || 293) * 0.85),
      estimatedMeanKg: 82,
      estimatedStdDevKg: 17,
      confidenceLevel: activeMethodology.defaultConfidenceLevel,
      targetRelativeAccuracy: activeMethodology.defaultAllAdultRelAccuracy,
      genderRelativeAccuracy: activeMethodology.defaultGenderRelAccuracy,
      includeSeparateGenderTargets: activeSurvey?.categoryConfig.requireGenderCollection ?? true,
      maleEstimatedMeanKg: 86,
      maleEstimatedStdDevKg: 16,
      femaleEstimatedMeanKg: 70,
      femaleEstimatedStdDevKg: 14.5,
      surveyPopulation: 'All scheduled adult passengers',
      primaryCategory: 'Adult (All)',
      numberOfRoutes: Math.max(1, activeSurvey?.routes.length || 1),
      expectedFlights: 16,
      expectedPassengersPerFlight: 145,
      baggageEstimatedMeanKg: 19.5,
      baggageEstimatedStdDevKg: 5.0,
      baggageTargetRelAccuracy: activeMethodology.baggageRelAccuracy,
      baggageMinimumSample: activeMethodology.baggageMinSample,
      allocations: [
        {
          id: 'al-1',
          flightGroup: 'Route A',
          routeCode: activeSurvey?.routes[0]?.routeCode || 'MUC-BKK',
          direction: 'Both',
          season: activeSurvey?.operatingSeason || 'Autumn',
          airportLocation: 'MUC Gate H24',
          passengerCategory: 'Adult (All)',
          plannedFlights: 10,
          targetPassengers: 1000,
          dateWindow: '2026-10-01 to 2026-11-30',
        },
        {
          id: 'al-2',
          flightGroup: 'Route B Return',
          routeCode: activeSurvey?.routes[0]?.routeCode || 'MUC-BKK',
          direction: 'Inbound',
          season: activeSurvey?.operatingSeason || 'Autumn',
          airportLocation: 'Outstation Gate',
          passengerCategory: 'Adult (All)',
          plannedFlights: 10,
          targetPassengers: 1000,
          dateWindow: '2026-10-01 to 2026-11-30',
        },
      ],
      updatedAt: new Date().toISOString(),
    };
  });

  useEffect(() => {
    if (existingPlan) {
      setDraft(existingPlan);
    } else if (activeSurvey) {
      setDraft((prev) => ({
        ...prev,
        id: `SP-${activeSurvey.id}`,
        surveyId: activeSurvey.id,
        seatingCapacity: activeSurvey.seatingCapacity,
        numberOfRoutes: Math.max(1, activeSurvey.routes.length),
      }));
    }
  }, [activeSurvey?.id, existingPlan]);

  const calc = useMemo(
    () => evaluateSamplingPlan(draft, activeMethodology),
    [draft, activeMethodology]
  );

  const surveyMeasurements = useMemo(
    () =>
      activeSurvey
        ? state.passengerMeasurements.filter((m) => m.surveyId === activeSurvey.id)
        : [],
    [state.passengerMeasurements, activeSurvey?.id]
  );

  const eligibilityMap = activeSurvey ? eligibilityBySurvey[activeSurvey.id] : undefined;
  const activeQuality = activeSurvey ? qualityBySurvey[activeSurvey.id] : undefined;

  const categoryCounts = useMemo(
    () =>
      computeCategorySufficiency(
        surveyMeasurements,
        calc,
        draft.includeSeparateGenderTargets,
        eligibilityMap
      ),
    [surveyMeasurements, calc, draft.includeSeparateGenderTargets, eligibilityMap]
  );

  const sufficiency = useMemo(() => {
    if (!activeSurvey) return null;
    return evaluateSampleSufficiency(
      activeSurvey,
      surveyMeasurements,
      draft,
      activeMethodology,
      eligibilityMap,
      activeQuality,
      state.representativenessReviews[activeSurvey.id],
      state.baggageMeasurements
    );
  }, [
    activeSurvey,
    surveyMeasurements,
    draft,
    activeMethodology,
    eligibilityMap,
    activeQuality,
    state.representativenessReviews,
    state.baggageMeasurements,
  ]);

  const surveyBagsCount = useMemo(
    () =>
      activeSurvey
        ? state.baggageMeasurements.filter(
            (b) => b.surveyId === activeSurvey.id && !b.isExcluded && b.weightKg > 0
          ).length
        : 0,
    [state.baggageMeasurements, activeSurvey?.id]
  );

  const actualEligibleAdultCount = categoryCounts.allAdult.actual;
  const completionPct =
    calc.finalRequiredSample > 0
      ? Math.min(100, (actualEligibleAdultCount / calc.finalRequiredSample) * 100)
      : 0;
  const remainingObs = Math.max(0, calc.finalRequiredSample - actualEligibleAdultCount);
  const hasCriticalOrHighIssues = activeQuality ? activeQuality.flaggedRecords > 0 : false;
  const isEasaMode = (draft.calculationMode || 'easa_regulatory') === 'easa_regulatory';
  const provenance: APrioriEstimateProvenance = draft.aPrioriProvenance || {
    sourceType: 'unverified_default',
    populationSimilarity: 'Unverified',
    approvedForPlanning: false,
    assumptionsNote: '',
  };
  const ratioConfig = draft.allAdultRatioConfig || {
    mode: 'normal_80_20' as AllAdultRatioMode,
  };
  const statusLabel = getSamplingStatusLabel(
    actualEligibleAdultCount,
    calc.finalRequiredSample,
    hasCriticalOrHighIssues,
    Boolean(existingPlan)
  );

  const handleSave = () => {
    if (!calc.valid) return;
    saveSamplingPlan(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 3000);
  };

  const addAllocationRow = () => {
    const newRow: SamplingAllocationRow = {
      id: `al-${Date.now()}`,
      flightGroup: `Flight Group ${draft.allocations.length + 1}`,
      routeCode: activeSurvey?.routes[0]?.routeCode || 'MUC-BKK',
      direction: 'Both',
      season: activeSurvey?.operatingSeason || 'Autumn',
      airportLocation: 'MUC Terminal 2',
      passengerCategory: 'Adult (All)',
      plannedFlights: 5,
      targetPassengers: 500,
      dateWindow: `${activeSurvey?.startDate || '2026-10-01'} to ${activeSurvey?.endDate || '2026-12-01'}`,
    };
    setDraft((prev) => ({ ...prev, allocations: [...prev.allocations, newRow] }));
  };

  const updateAllocationRow = (id: string, patch: Partial<SamplingAllocationRow>) => {
    setDraft((prev) => ({
      ...prev,
      allocations: prev.allocations.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  };

  if (!activeSurvey) {
    return (
      <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#64748B]">
        Select or create a survey project to configure a sampling plan.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Sampling Planner
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Planning approximation, separate Male/Female targets, survey-eligible progress tracking, and representative flight allocation for{' '}
            <strong className="text-[#172B3A]">{activeSurvey.name}</strong>.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusLabel status={statusLabel} />
          {permissions.canEditSampling && (
            <button
              type="button"
              disabled={!calc.valid}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Sampling Plan</span>
            </button>
          )}
        </div>
      </div>

      {savedNotice && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-[#16845B]">
          <CheckCircle2 className="h-4 w-4" />
          <span>Sampling plan saved to workspace and recorded in the audit log.</span>
        </div>
      )}

      {/* Validation Error Banner (Never silently clamp or substitute invalid inputs) */}
      {!calc.valid && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-4 text-xs text-[#C74646]"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Invalid or missing sampling input(s) — correct before saving plan:</span>
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-6">
            {calc.validationErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
          {isEasaMode && (
            <button
              type="button"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  confidenceLevel: EASA_REGULATORY_CONSTANTS.confidenceLevel,
                  targetRelativeAccuracy: EASA_REGULATORY_CONSTANTS.allAdultRelativeAccuracy,
                  genderRelativeAccuracy: EASA_REGULATORY_CONSTANTS.genderRelativeAccuracy,
                  baggageTargetRelAccuracy: EASA_REGULATORY_CONSTANTS.baggageRelativeAccuracy,
                  baggageMinimumSample: EASA_REGULATORY_CONSTANTS.baggageMinSample,
                }))
              }
              className="mt-2.5 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#C74646] hover:bg-red-50"
            >
              Restore Mandatory EASA Parameters (95% / ≤1% / ≤2% / ≥2,000 bags)
            </button>
          )}
        </div>
      )}

      {/* Output Summary Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs text-[#64748B]">Configured Numerical Min</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
            {calc.regulatoryMinimum.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {draft.seatingCapacity >= activeMethodology.largeAircraftSeatThreshold
              ? `>= ${activeMethodology.largeAircraftSeatThreshold} seats floor`
              : `${activeMethodology.smallAircraftSeatMultiplier} × seats floor`}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs text-[#64748B]">All-Adult Stat. Target</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
            {fmtInt(calc.allAdultStatisticalSample)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            n = ceil((z·s / E)²) planning approx.
          </div>
        </div>

        <div className="rounded-lg border border-[#2463A6] bg-[#EAF2FA]/50 p-4">
          <div className="text-xs font-semibold text-[#10243A]">Total Planned Target</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#2463A6] tabular-nums">
            {calc.finalRequiredSample.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-[#172B3A]">
            Governing adult requirement
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs text-[#64748B]">Survey-Eligible Adults</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#16845B] tabular-nums">
            {actualEligibleAdultCount.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {categoryCounts.excludedOrIneligibleCount} ineligible · {categoryCounts.childCount + categoryCounts.infantCount} child/infant
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs text-[#64748B]">Remaining Observations</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
            {remainingObs.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {completionPct.toFixed(1)}% adult target met
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs text-[#64748B]">EASA GM2 Accuracy (er)</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
            {sufficiency?.easaRelativeAccuracy.achievedRelativeAccuracyPct !== null &&
            sufficiency?.easaRelativeAccuracy.achievedRelativeAccuracyPct !== undefined
              ? `${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
              : 'N/A'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Limit ≤{(draft.targetRelativeAccuracy * 100).toFixed(1)}% · t-CI:{' '}
            {sufficiency?.achievedRelativeMarginPct !== null &&
            sufficiency?.achievedRelativeMarginPct !== undefined
              ? `±${sufficiency.achievedRelativeMarginPct.toFixed(2)}%`
              : 'N/A'}
          </div>
        </div>
      </div>

      {/* Separate Progress Trackers (Part 13C) */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <h2 className="text-base font-semibold text-[#172B3A]">
          Independent Category Progress (Survey-Eligible Records Only)
        </h2>
        <p className="mt-0.5 text-xs text-[#64748B]">
          All-Adult counts never overlap with Male + Female targets, and Child/Infant records never count toward Adult completion.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* All-Adult */}
          <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#10243A]">All Adults</span>
              <StatusLabel status={categoryCounts.allAdult.met ? 'Met' : 'In Progress'} />
            </div>
            <div className="mt-2 font-mono text-base font-bold text-[#172B3A] tabular-nums">
              {categoryCounts.allAdult.actual.toLocaleString()} / {categoryCounts.allAdult.required.toLocaleString()}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#2463A6]"
                style={{
                  width: `${Math.min(
                    100,
                    categoryCounts.allAdult.required > 0
                      ? (categoryCounts.allAdult.actual / categoryCounts.allAdult.required) * 100
                      : 0
                  )}%`,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] text-[#64748B]">
              Remaining: {Math.max(0, categoryCounts.allAdult.required - categoryCounts.allAdult.actual).toLocaleString()}
            </div>
          </div>

          {/* Male Adults */}
          <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#10243A]">Male Adults</span>
              <StatusLabel
                status={
                  !draft.includeSeparateGenderTargets
                    ? 'Not Required'
                    : categoryCounts.male?.met
                    ? 'Met'
                    : 'In Progress'
                }
              />
            </div>
            <div className="mt-2 font-mono text-base font-bold text-[#172B3A] tabular-nums">
              {categoryCounts.male
                ? `${categoryCounts.male.actual.toLocaleString()} / ${categoryCounts.male.required.toLocaleString()}`
                : 'N/A'}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#2463A6]"
                style={{
                  width: `${
                    categoryCounts.male && categoryCounts.male.required > 0
                      ? Math.min(100, (categoryCounts.male.actual / categoryCounts.male.required) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] text-[#64748B]">
              {categoryCounts.male
                ? `Remaining: ${Math.max(0, categoryCounts.male.required - categoryCounts.male.actual).toLocaleString()}`
                : 'Enable separate gender targets to track'}
            </div>
          </div>

          {/* Female Adults */}
          <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#10243A]">Female Adults</span>
              <StatusLabel
                status={
                  !draft.includeSeparateGenderTargets
                    ? 'Not Required'
                    : categoryCounts.female?.met
                    ? 'Met'
                    : 'In Progress'
                }
              />
            </div>
            <div className="mt-2 font-mono text-base font-bold text-[#172B3A] tabular-nums">
              {categoryCounts.female
                ? `${categoryCounts.female.actual.toLocaleString()} / ${categoryCounts.female.required.toLocaleString()}`
                : 'N/A'}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#2463A6]"
                style={{
                  width: `${
                    categoryCounts.female && categoryCounts.female.required > 0
                      ? Math.min(100, (categoryCounts.female.actual / categoryCounts.female.required) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] text-[#64748B]">
              {categoryCounts.female
                ? `Remaining: ${Math.max(0, categoryCounts.female.required - categoryCounts.female.actual).toLocaleString()}`
                : 'Enable separate gender targets to track'}
            </div>
          </div>

          {/* Checked Baggage */}
          <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#10243A]">Checked Baggage</span>
              <StatusLabel
                status={
                  calc.baggageRequiredSample !== null && surveyBagsCount >= calc.baggageRequiredSample
                    ? 'Met'
                    : 'Separate'
                }
              />
            </div>
            <div className="mt-2 font-mono text-base font-bold text-[#172B3A] tabular-nums">
              {surveyBagsCount.toLocaleString()} / {fmtInt(calc.baggageRequiredSample)} pcs
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#16845B]"
                style={{
                  width: `${
                    calc.baggageRequiredSample && calc.baggageRequiredSample > 0
                      ? Math.min(100, (surveyBagsCount / calc.baggageRequiredSample) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] text-[#64748B]">
              Child/Infant pax (separate): {categoryCounts.childCount} Child · {categoryCounts.infantCount} Infant
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Parameters + Transparent Calculation */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* A. Input Parameters */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
          <h2 className="text-base font-semibold text-[#172B3A]">
            A. Sampling Input Parameters
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            All inputs are validated directly without silent substitution
          </p>

          <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="sp-seats" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Aircraft Seating Capacity
              </label>
              <input
                id="sp-seats"
                type="number"
                value={Number.isFinite(draft.seatingCapacity) ? draft.seatingCapacity : ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    seatingCapacity: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-exp-pax" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Expected Passenger Count
              </label>
              <input
                id="sp-exp-pax"
                type="number"
                value={
                  Number.isFinite(draft.expectedPassengerCount) ? draft.expectedPassengerCount : ''
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    expectedPassengerCount: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-mean" className="mb-1 flex items-center text-xs font-medium text-[#172B3A]">
                Estimated Mean Mass (kg)
                <InfoTooltip
                  term="Estimated Average Mass"
                  explanation="Preliminary average adult passenger weight from pilot measurements or historical operational baseline."
                />
              </label>
              <input
                id="sp-mean"
                type="number"
                step="0.5"
                value={Number.isFinite(draft.estimatedMeanKg) ? draft.estimatedMeanKg : ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    estimatedMeanKg: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-sd" className="mb-1 flex items-center text-xs font-medium text-[#172B3A]">
                Estimated Std Deviation (kg)
                <InfoTooltip
                  term="Estimated Standard Deviation (s)"
                  explanation="Expected spread of individual adult passenger weights around the mean."
                />
              </label>
              <input
                id="sp-sd"
                type="number"
                step="0.5"
                value={Number.isFinite(draft.estimatedStdDevKg) ? draft.estimatedStdDevKg : ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    estimatedStdDevKg: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-calc-mode" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Calculation Mode
              </label>
              <select
                id="sp-calc-mode"
                value={draft.calculationMode || 'easa_regulatory'}
                onChange={(e) => {
                  const nextMode = e.target.value as CalculationMode;
                  setDraft({
                    ...draft,
                    calculationMode: nextMode,
                    confidenceLevel: nextMode === 'easa_regulatory' ? 95 : draft.confidenceLevel,
                  });
                }}
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#10243A]"
              >
                <option value="easa_regulatory">EASA Regulatory (95% CI locked)</option>
                <option value="descriptive_general">General Descriptive Analysis</option>
                <option value="sensitivity_internal">Internal Sensitivity Analysis</option>
              </select>
            </div>

            <div>
              <label htmlFor="sp-conf" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Desired Confidence Level
              </label>
              <select
                id="sp-conf"
                disabled={(draft.calculationMode || 'easa_regulatory') === 'easa_regulatory'}
                value={
                  (draft.calculationMode || 'easa_regulatory') === 'easa_regulatory'
                    ? 95
                    : draft.confidenceLevel
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    confidenceLevel: Number(e.target.value) as 90 | 95 | 98 | 99,
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs disabled:bg-[#F1F5F9] disabled:text-[#475569]"
              >
                <option value={90}>90% (z = 1.6449) — Non-regulatory</option>
                <option value={95}>95% (z = 1.9600) — EASA GM2</option>
                <option value={98}>98% (z = 2.3263) — Non-regulatory</option>
                <option value={99}>99% (z = 2.5758) — Non-regulatory</option>
              </select>
              {(draft.calculationMode || 'easa_regulatory') === 'easa_regulatory' && (
                <p className="mt-1 text-[10px] text-[#64748B]">
                  Locked to 95% (z = 1.96) per GM2 CAT.POL.MAB.100(e) Rev 24.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="sp-relacc" className="mb-1 flex items-center text-xs font-medium text-[#172B3A]">
                Target Relative Accuracy (%)
                <InfoTooltip
                  term="Relative Accuracy"
                  explanation="Target margin relative to the estimated mean (configured baseline: 1% for All-Adult, 2% for separate Male/Female)."
                />
              </label>
              <input
                id="sp-relacc"
                type="number"
                step="0.1"
                value={
                  Number.isFinite(draft.targetRelativeAccuracy)
                    ? Number((draft.targetRelativeAccuracy * 100).toFixed(2))
                    : ''
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    targetRelativeAccuracy: e.target.value === '' ? NaN : Number(e.target.value) / 100,
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
              {isEasaMode && (
                <p className="mt-1 text-[10px] text-[#64748B]">
                  EASA mandatory max: 1.0% all-adult.
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="sp-pop" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Declared Survey Population
              </label>
              <input
                id="sp-pop"
                type="text"
                value={draft.surveyPopulation}
                onChange={(e) => setDraft({ ...draft, surveyPopulation: e.target.value })}
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-cat" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Primary Passenger Category
              </label>
              <select
                id="sp-cat"
                value={draft.primaryCategory}
                onChange={(e) =>
                  setDraft({ ...draft, primaryCategory: e.target.value as PassengerCategory })
                }
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
              >
                <option value="Adult (All)">Adult (All)</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Child">Child</option>
              </select>
            </div>

            <div>
              <label htmlFor="sp-routes" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Number of Routes
              </label>
              <input
                id="sp-routes"
                type="number"
                value={Number.isFinite(draft.numberOfRoutes) ? draft.numberOfRoutes : ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    numberOfRoutes: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-flights" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Expected Flights
              </label>
              <input
                id="sp-flights"
                type="number"
                value={Number.isFinite(draft.expectedFlights) ? draft.expectedFlights : ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    expectedFlights: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="sp-paxflight" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Expected Pax / Flight
              </label>
              <input
                id="sp-paxflight"
                type="number"
                value={
                  Number.isFinite(draft.expectedPassengersPerFlight)
                    ? draft.expectedPassengersPerFlight
                    : ''
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    expectedPassengersPerFlight:
                      e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>

          {/* Separate Gender Targets Toggle */}
          <div className="mt-5 border-t border-[#E2E8F0] pt-4">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#172B3A]">
              <input
                type="checkbox"
                checked={draft.includeSeparateGenderTargets}
                onChange={(e) =>
                  setDraft({ ...draft, includeSeparateGenderTargets: e.target.checked })
                }
                className="h-4 w-4 accent-[#2463A6]"
              />
              <span>Calculate separate Male &amp; Female averages (2% target default)</span>
            </label>

            {draft.includeSeparateGenderTargets && (
              <div className="mt-3 grid gap-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] text-[#64748B]">Male Mean (kg)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={Number.isFinite(draft.maleEstimatedMeanKg) ? draft.maleEstimatedMeanKg : ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        maleEstimatedMeanKg: e.target.value === '' ? NaN : Number(e.target.value),
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#64748B]">Male SD (kg)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={
                      Number.isFinite(draft.maleEstimatedStdDevKg) ? draft.maleEstimatedStdDevKg : ''
                    }
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        maleEstimatedStdDevKg: e.target.value === '' ? NaN : Number(e.target.value),
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#64748B]">Gender Rel Acc (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={
                      Number.isFinite(draft.genderRelativeAccuracy)
                        ? Number((draft.genderRelativeAccuracy * 100).toFixed(1))
                        : ''
                    }
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        genderRelativeAccuracy:
                          e.target.value === '' ? NaN : Number(e.target.value) / 100,
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#64748B]">Female Mean (kg)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={
                      Number.isFinite(draft.femaleEstimatedMeanKg) ? draft.femaleEstimatedMeanKg : ''
                    }
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        femaleEstimatedMeanKg: e.target.value === '' ? NaN : Number(e.target.value),
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#64748B]">Female SD (kg)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={
                      Number.isFinite(draft.femaleEstimatedStdDevKg)
                        ? draft.femaleEstimatedStdDevKg
                        : ''
                    }
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        femaleEstimatedStdDevKg:
                          e.target.value === '' ? NaN : Number(e.target.value),
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* B & C. Transparent Calculation & Concepts Explanation */}
        <section className="space-y-5 lg:col-span-7">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <h2 className="text-base font-semibold text-[#172B3A]">
              B. Transparent Formula &amp; Planning Approximation ({activeMethodology.frameworkName})
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Planning approximation assuming independent observations; flight clustering and representativeness require separate operational verification.
            </p>

            <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#0B1726] p-4 font-mono text-xs text-slate-100">
              <div className="text-[#EAF2FA]">
                Statistical formula: n = ceil((z × s / E)²) · where E = r × estimated mean
              </div>
              <div className="mt-2 text-slate-300 tabular-nums">
                E ={' '}
                {Number.isFinite(draft.targetRelativeAccuracy)
                  ? `${(draft.targetRelativeAccuracy * 100).toFixed(2)}%`
                  : 'N/A'}{' '}
                × {Number.isFinite(draft.estimatedMeanKg) ? `${draft.estimatedMeanKg.toFixed(1)} kg` : 'N/A'} ={' '}
                {calc.allAdultAbsoluteMarginKg !== null
                  ? `±${calc.allAdultAbsoluteMarginKg.toFixed(3)} kg`
                  : 'N/A'}
              </div>
              <div className="mt-1 text-slate-300 tabular-nums">
                n = ceil(({calc.zValue.toFixed(4)} ×{' '}
                {Number.isFinite(draft.estimatedStdDevKg) ? draft.estimatedStdDevKg.toFixed(1) : 'N/A'} /{' '}
                {calc.allAdultAbsoluteMarginKg !== null
                  ? calc.allAdultAbsoluteMarginKg.toFixed(3)
                  : 'N/A'}
                )²) ={' '}
                <span className="font-bold text-white">
                  {calc.allAdultStatisticalSample !== null
                    ? `${calc.allAdultStatisticalSample.toLocaleString()} adult passengers`
                    : 'N/A (fix invalid inputs)'}
                </span>
              </div>
              <div className="mt-2 border-t border-white/10 pt-2 text-slate-300">
                Configured numerical floor: {calc.regulatoryFormulaText}
              </div>
            </div>

            <div className="mt-3 rounded-md border border-blue-200 bg-[#EAF2FA] px-3.5 py-2.5 text-xs text-[#10243A]">
              <strong>Binding Determinant:</strong> {calc.determiningFactor}
            </div>

            {/* Distinct Concept Explainer (Part 13C) */}
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs">
                <div className="font-semibold text-[#10243A]">Statistical Sample Target</div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Precision-driven sample count ({fmtInt(calc.allAdultStatisticalSample)}) needed for the desired confidence &amp; relative margin under independent sampling.
                </p>
              </div>
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs">
                <div className="font-semibold text-[#10243A]">Configured Numerical Minimum</div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Configured floor ({calc.regulatoryMinimum.toLocaleString()} for {draft.seatingCapacity} seats) from {activeMethodology.version}; does not prove compliance alone.
                </p>
              </div>
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs">
                <div className="font-semibold text-[#10243A]">Actual Survey-Eligible Sample</div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Verified adult observations ({actualEligibleAdultCount.toLocaleString()}) with valid metadata, device calibration, and confirmed inclusion status.
                </p>
              </div>
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs">
                <div className="font-semibold text-[#10243A]">Representativeness Assessment</div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Separate manager review ({sufficiency?.representativenessReviewedCount ?? 0}/{sufficiency?.representativenessTotalCount ?? 10} verified) of routes, direction, season &amp; selection bias.
                </p>
              </div>
            </div>

            {/* C. Separate Passenger-Category Requirements */}
            <h3 className="mt-5 text-sm font-semibold text-[#172B3A]">
              C. Independent Passenger-Category Breakdown
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2 pr-3">Category Scope</th>
                    <th className="py-2 pr-3 text-right">Rel. Accuracy</th>
                    <th className="py-2 pr-3 text-right">Stat. Req</th>
                    <th className="py-2 pr-3 text-right">Reg. Floor</th>
                    <th className="py-2 pr-3 text-right">Survey-Eligible</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                  <tr>
                    <td className="py-2.5 pr-3 font-medium text-[#172B3A]">All-Adult Sample</td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {Number.isFinite(draft.targetRelativeAccuracy)
                        ? `±${(draft.targetRelativeAccuracy * 100).toFixed(1)}%`
                        : 'N/A'}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {fmtInt(calc.allAdultStatisticalSample)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">
                      {calc.regulatoryMinimum.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono font-semibold">
                      {categoryCounts.allAdult.actual.toLocaleString()}
                    </td>
                    <td className="py-2.5 text-right">
                      <StatusLabel status={categoryCounts.allAdult.met ? 'Met' : 'In Progress'} />
                    </td>
                  </tr>

                  {draft.includeSeparateGenderTargets && (
                    <>
                      <tr>
                        <td className="py-2.5 pr-3 font-medium text-[#172B3A]">Male Adults</td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          {Number.isFinite(draft.genderRelativeAccuracy)
                            ? `±${(draft.genderRelativeAccuracy * 100).toFixed(1)}%`
                            : 'N/A'}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          {fmtInt(calc.maleStatisticalSample)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-[#64748B]">—</td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold">
                          {categoryCounts.male?.actual.toLocaleString() ?? 0}
                        </td>
                        <td className="py-2.5 text-right">
                          <StatusLabel
                            status={categoryCounts.male?.met ? 'Met' : 'In Progress'}
                          />
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-3 font-medium text-[#172B3A]">Female Adults</td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          {Number.isFinite(draft.genderRelativeAccuracy)
                            ? `±${(draft.genderRelativeAccuracy * 100).toFixed(1)}%`
                            : 'N/A'}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          {fmtInt(calc.femaleStatisticalSample)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-[#64748B]">—</td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold">
                          {categoryCounts.female?.actual.toLocaleString() ?? 0}
                        </td>
                        <td className="py-2.5 text-right">
                          <StatusLabel
                            status={categoryCounts.female?.met ? 'Met' : 'In Progress'}
                          />
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Separate Checked Baggage Sampling Control */}
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#172B3A]">
              Checked Baggage Sampling Requirement (Separate Population)
            </h3>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Checked baggage uses an independent sample plan ({surveyBagsCount} valid piece(s) currently collected).
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-[#64748B]">Est. Bag Mean (kg)</label>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(draft.baggageEstimatedMeanKg) ? draft.baggageEstimatedMeanKg : ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      baggageEstimatedMeanKg: e.target.value === '' ? NaN : Number(e.target.value),
                    })
                  }
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#64748B]">Est. Bag SD (kg)</label>
                <input
                  type="number"
                  step="0.5"
                  value={
                    Number.isFinite(draft.baggageEstimatedStdDevKg)
                      ? draft.baggageEstimatedStdDevKg
                      : ''
                  }
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      baggageEstimatedStdDevKg: e.target.value === '' ? NaN : Number(e.target.value),
                    })
                  }
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#64748B]">Bag Rel Acc (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={
                    Number.isFinite(draft.baggageTargetRelAccuracy)
                      ? Number((draft.baggageTargetRelAccuracy * 100).toFixed(1))
                      : ''
                  }
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      baggageTargetRelAccuracy:
                        e.target.value === '' ? NaN : Number(e.target.value) / 100,
                    })
                  }
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-2">
                <div className="text-[11px] text-[#64748B]">Required Baggage Sample</div>
                <div className="font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                  {calc.baggageRequiredSample !== null
                    ? `${calc.baggageRequiredSample.toLocaleString()} pcs`
                    : 'N/A'}
                </div>
                <div className="text-[10px] text-[#64748B]">
                  Stat: {fmtInt(calc.baggageStatisticalSample)} · Min:{' '}
                  {(isEasaMode ? EASA_REGULATORY_CONSTANTS.baggageMinSample : draft.baggageMinimumSample).toLocaleString()}
                </div>
              </div>
            </div>
            {sufficiency && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-2 text-[11px] text-[#172B3A]">
                <span>
                  Baggage GM2 er:{' '}
                  <strong className="font-mono">
                    {sufficiency.baggageSufficiency.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.baggageSufficiency.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}
                  </strong>{' '}
                  (limit ≤{sufficiency.baggageSufficiency.targetRelativeAccuracyPct.toFixed(2)}%) ·{' '}
                  {sufficiency.baggageSufficiency.actualPieces.toLocaleString()} /{' '}
                  {sufficiency.baggageSufficiency.finalRequiredPieces.toLocaleString()} pcs
                  {sufficiency.baggageSufficiency.unroundedMeanKg !== null &&
                    ` · Unrounded mean: ${sufficiency.baggageSufficiency.unroundedMeanKg.toFixed(3)} kg (0.5 kg: ${
                      sufficiency.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg !== null
                        ? `${sufficiency.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg.toFixed(1)} kg`
                        : `${sufficiency.baggageSufficiency.roundedStandardMassKg?.toFixed(1) ?? 'N/A'} kg Prov.`
                    })`}
                </span>
                <StatusLabel status={sufficiency.baggageSufficiency.status} />
              </div>
            )}
          </div>
        </section>
      </div>

      {/* A Priori Estimate Provenance & EASA All-Adult Ratio Assessment (AMC2 / GM3) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">
                A Priori Estimate Provenance
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Document the source, similarity, and approval status of preliminary mean/SD inputs used to size the sample.
              </p>
            </div>
            <StatusLabel
              status={provenance.approvedForPlanning ? 'Verified' : 'Review Required'}
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sp-prov-source" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Source Type
              </label>
              <select
                id="sp-prov-source"
                value={provenance.sourceType}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    aPrioriProvenance: {
                      ...provenance,
                      sourceType: e.target.value as APrioriEstimateProvenance['sourceType'],
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="previous_survey">Previous Operator Survey</option>
                <option value="pilot_survey">Pilot Survey</option>
                <option value="published_reference">Published Aviation Reference</option>
                <option value="expert_judgement">Expert Judgement</option>
                <option value="unverified_default">Unverified Default</option>
              </select>
            </div>
            <div>
              <label htmlFor="sp-prov-sim" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Population Similarity
              </label>
              <select
                id="sp-prov-sim"
                value={provenance.populationSimilarity}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    aPrioriProvenance: {
                      ...provenance,
                      populationSimilarity: e.target.value as APrioriEstimateProvenance['populationSimilarity'],
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="High">High</option>
                <option value="Moderate">Moderate</option>
                <option value="Low">Low</option>
                <option value="Unverified">Unverified</option>
              </select>
            </div>
            <div>
              <label htmlFor="sp-prov-ref" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Source Survey / Reference
              </label>
              <input
                id="sp-prov-ref"
                type="text"
                value={provenance.sourceSurveyRef || ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    aPrioriProvenance: { ...provenance, sourceSurveyRef: e.target.value },
                  })
                }
                placeholder="e.g. SRV-2023-WINT-01"
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="sp-prov-date" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Source Date
                </label>
                <input
                  id="sp-prov-date"
                  type="date"
                  value={provenance.sourceDate || ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      aPrioriProvenance: { ...provenance, sourceDate: e.target.value },
                    })
                  }
                  className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sp-prov-n" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Source n
                </label>
                <input
                  id="sp-prov-n"
                  type="number"
                  min={0}
                  value={provenance.sourceSampleSize ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      aPrioriProvenance: {
                        ...provenance,
                        sourceSampleSize: e.target.value === '' ? undefined : Number(e.target.value),
                      },
                    })
                  }
                  className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 font-mono text-xs"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="sp-prov-note" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Assumptions &amp; Provenance Note
              </label>
              <input
                id="sp-prov-note"
                type="text"
                value={provenance.assumptionsNote || ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    aPrioriProvenance: { ...provenance, assumptionsNote: e.target.value },
                  })
                }
                placeholder="Explain applicability, seasonal adjustment, or limits..."
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172B3A] sm:col-span-2">
              <input
                type="checkbox"
                checked={provenance.approvedForPlanning}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    aPrioriProvenance: { ...provenance, approvedForPlanning: e.target.checked },
                  })
                }
                className="h-4 w-4 accent-[#2463A6]"
              />
              <span>Approved for planning baseline by Survey Manager</span>
            </label>
          </div>
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">
                All-Adult Ratio Assessment (AMC2 / GM3)
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Standard 80/20 (normal ops) and 50/50 (holiday charters) do not trigger the 84% rule. Alternative ratios require ≥100 representative flights and ≥84th percentile conservatism.
              </p>
            </div>
            <StatusLabel
              status={
                sufficiency?.allAdultRatioAssessment.eligibleForAllAdultUse
                  ? 'Verified'
                  : 'Review Required'
              }
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="sp-ratio-mode" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Male / Female Ratio Basis
              </label>
              <select
                id="sp-ratio-mode"
                value={ratioConfig.mode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    allAdultRatioConfig: {
                      ...ratioConfig,
                      mode: e.target.value as AllAdultRatioMode,
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="normal_80_20">Normal Operations — 80% Male / 20% Female (AMC2)</option>
                <option value="holiday_50_50">Holiday Charters — 50% Male / 50% Female (AMC2)</option>
                <option value="alternative_custom">Alternative Operator Ratio — GM3 84% Assessment</option>
              </select>
            </div>

            {ratioConfig.mode === 'alternative_custom' && (
              <>
                <div className="sm:col-span-2">
                  <label htmlFor="sp-ratio-ev-type" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Evidence Classification
                  </label>
                  <select
                    id="sp-ratio-ev-type"
                    value={ratioConfig.evidenceType || 'complete_flight_manifest'}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        allAdultRatioConfig: {
                          ...ratioConfig,
                          evidenceType: e.target.value as RatioEvidenceSourceKind,
                        },
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="complete_flight_manifest">
                      Complete flight manifest / passenger-category census (Eligible for GM3)
                    </option>
                    <option value="verified_full_flight_count">
                      Verified full-flight operational count (Eligible for GM3)
                    </option>
                    <option value="sampled_survey_observations">
                      Sampled survey observations (Diagnostic only — NOT valid GM3 manifest)
                    </option>
                    <option value="manual_estimate">
                      Manually entered estimate (Unverified — NOT valid GM3 manifest)
                    </option>
                    <option value="other_documented_source">
                      Other documented source (Requires authority assessment)
                    </option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sp-ratio-male" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Proposed Male Share (%)
                  </label>
                  <input
                    id="sp-ratio-male"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={ratioConfig.customMaleSharePct ?? 75}
                    onChange={(e) => {
                      const m = Number(e.target.value);
                      setDraft({
                        ...draft,
                        allAdultRatioConfig: {
                          ...ratioConfig,
                          customMaleSharePct: m,
                          customFemaleSharePct: Math.max(0, 100 - m),
                        },
                      });
                    }}
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="sp-ratio-flights" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Representative Flights (min 100)
                  </label>
                  <input
                    id="sp-ratio-flights"
                    type="number"
                    min={0}
                    value={ratioConfig.representativeFlightCount ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        allAdultRatioConfig: {
                          ...ratioConfig,
                          representativeFlightCount:
                            e.target.value === '' ? undefined : Number(e.target.value),
                        },
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="sp-ratio-p84" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Observed 84th-Pct Male Share (%)
                  </label>
                  <input
                    id="sp-ratio-p84"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={ratioConfig.observed84thPercentileMalePct ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        allAdultRatioConfig: {
                          ...ratioConfig,
                          observed84thPercentileMalePct:
                            e.target.value === '' ? undefined : Number(e.target.value),
                        },
                      })
                    }
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="sp-ratio-ev" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Evidence Reference
                  </label>
                  <input
                    id="sp-ratio-ev"
                    type="text"
                    value={ratioConfig.evidenceSourceRef || ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        allAdultRatioConfig: {
                          ...ratioConfig,
                          evidenceSourceRef: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g. DOC-OPS-2026-R84"
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#10243A]">
                      Import Full-Flight Manifest CSV ({ratioConfig.importedFlightRecords?.length || 0} flight record(s) attached)
                    </span>
                    <input
                      id="sp-ratio-manifest-upload"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const text = await file.text();
                        const lines = text
                          .split(/\r?\n/)
                          .map((l) => l.trim())
                          .filter(Boolean);
                        if (lines.length < 2) return;
                        const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
                        const idxOf = (names: string[]) =>
                          header.findIndex((h) => names.includes(h));
                        const iDate = idxOf(['flightdate', 'date']);
                        const iFlt = idxOf(['flightnumber', 'flight']);
                        const iRte = idxOf(['routecode', 'route']);
                        const iDir = idxOf(['direction', 'dir']);
                        const iMale = idxOf(['adultmalecount', 'male', 'malecount']);
                        const iFemale = idxOf(['adultfemalecount', 'female', 'femalecount']);
                        const iTotal = idxOf(['totaladultcount', 'total', 'totalcount']);
                        const iComp = idxOf(['completenessstatus', 'completeness']);
                        const iRef = idxOf(['sourceref', 'source']);
                        const iNotes = idxOf(['coveragenotes', 'notes']);
                        const importedAt = new Date().toISOString();
                        let checksumSha256 = '';
                        try {
                          const buf = await crypto.subtle.digest(
                            'SHA-256',
                            new TextEncoder().encode(text)
                          );
                          checksumSha256 = Array.from(new Uint8Array(buf))
                            .map((b) => b.toString(16).padStart(2, '0'))
                            .join('');
                        } catch {
                          checksumSha256 = '';
                        }
                        const parsed: FlightRatioEvidenceRow[] = [];
                        for (let rowIdx = 1; rowIdx < lines.length; rowIdx++) {
                          const cols = lines[rowIdx].split(',').map((c) => c.trim());
                          const flightDate = iDate >= 0 ? cols[iDate] || '' : '';
                          const flightNumber = iFlt >= 0 ? cols[iFlt] || '' : '';
                          const routeCode = iRte >= 0 ? cols[iRte] || '' : '';
                          const rawDir = iDir >= 0 ? cols[iDir] || 'Unknown' : 'Unknown';
                          const direction: FlightRatioEvidenceRow['direction'] =
                            rawDir === 'Outbound' || rawDir === 'Inbound' ? rawDir : 'Unknown';
                          const adultMaleCount = iMale >= 0 ? Number(cols[iMale]) : NaN;
                          const adultFemaleCount = iFemale >= 0 ? Number(cols[iFemale]) : NaN;
                          const totalAdultCount =
                            iTotal >= 0 && cols[iTotal] !== '' ? Number(cols[iTotal]) : undefined;
                          const rawComp = iComp >= 0 ? cols[iComp] : '';
                          const completenessStatus: FlightRatioEvidenceRow['completenessStatus'] =
                            rawComp === 'Complete' || rawComp === 'Partial' || rawComp === 'Incomplete'
                              ? rawComp
                              : 'Complete';
                          parsed.push({
                            flightInstanceId: computeFlightInstanceId({
                              date: flightDate,
                              flightNumber,
                              routeCode,
                              direction,
                            }),
                            flightDate,
                            flightNumber,
                            routeCode,
                            direction,
                            adultMaleCount,
                            adultFemaleCount,
                            totalAdultCount,
                            sourceRef: (iRef >= 0 ? cols[iRef] : '') || ratioConfig.evidenceSourceRef || file.name,
                            checksumSha256: checksumSha256 || undefined,
                            importedAt,
                            completenessStatus,
                            reviewerValidated: Boolean(ratioConfig.reviewerValidated),
                            coverageNotes: iNotes >= 0 ? cols[iNotes] : undefined,
                          });
                        }
                        setDraft((prev) => ({
                          ...prev,
                          allAdultRatioConfig: {
                            ...(prev.allAdultRatioConfig || { mode: 'alternative_custom' }),
                            mode: 'alternative_custom',
                            importedFlightRecords: parsed,
                            importedSourceName: file.name,
                            importedAt,
                            importedChecksumSha256: checksumSha256 || undefined,
                            reviewerValidated: false,
                          },
                        }));
                      }}
                      className="text-[11px] text-[#475569]"
                    />
                  </div>
                  <div className="text-[10px] text-[#64748B]">
                    Required CSV columns: flightDate, flightNumber, routeCode, direction, adultMaleCount, adultFemaleCount, totalAdultCount, completenessStatus, sourceRef.
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-[#172B3A]">
                      <input
                        type="checkbox"
                        checked={Boolean(ratioConfig.reviewerValidated)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            allAdultRatioConfig: {
                              ...ratioConfig,
                              reviewerValidated: e.target.checked,
                              validatedAt: e.target.checked ? new Date().toISOString() : undefined,
                            },
                          })
                        }
                        className="h-3.5 w-3.5 accent-[#2463A6]"
                      />
                      <span>Reviewer validated complete manifest evidence</span>
                    </label>
                    <input
                      type="text"
                      value={ratioConfig.reviewerName || ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          allAdultRatioConfig: {
                            ...ratioConfig,
                            reviewerName: e.target.value,
                          },
                        })
                      }
                      placeholder="Reviewer name / ref"
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {sufficiency?.allAdultRatioAssessment && (
            <div className="mt-3 space-y-2">
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#10243A]">
                    {sufficiency.allAdultRatioAssessment.ratioLabel} ({sufficiency.allAdultRatioAssessment.regulatoryRef})
                  </span>
                  <span className="text-[11px] text-[#475569]">
                    84% rule: {sufficiency.allAdultRatioAssessment.rule84Applied ? 'Applied (GM3)' : 'Not applied'}
                  </span>
                </div>
                <div className="text-[11px] text-[#475569]">
                  {sufficiency.allAdultRatioAssessment.statusLabel}
                </div>
                <div className="grid gap-1.5 border-t border-[#E2E8F0] pt-2 text-[11px] text-[#334155] sm:grid-cols-2">
                  <div>
                    Ratio-weighted mean:{' '}
                    <span className="font-mono font-semibold text-[#2463A6]">
                      {sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== null &&
                      sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== undefined
                        ? `${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg.toFixed(2)} kg (rounded: ${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanRoundedKg} kg)`
                        : 'Unavailable'}
                    </span>
                    {sufficiency.allAdultRatioAssessment.ratioWeightedStatus && (
                      <span className="ml-1 text-[#64748B]">
                        [{sufficiency.allAdultRatioAssessment.ratioWeightedStatus}]
                      </span>
                    )}
                  </div>
                  <div>
                    Pooled adult mean:{' '}
                    <span className="font-mono">
                      {sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== null &&
                      sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== undefined
                        ? `${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg.toFixed(2)} kg`
                        : 'N/A'}
                    </span>
                    {sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== null &&
                    sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== undefined
                      ? ` (Δ ${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg >= 0 ? '+' : ''}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg.toFixed(2)} kg)`
                      : ''}
                  </div>
                </div>
                {sufficiency.allAdultRatioAssessment.evidenceSourceType && (
                  <div className="text-[11px] text-[#64748B] space-y-0.5">
                    <div>
                      Evidence source: {sufficiency.allAdultRatioAssessment.evidenceSourceType} ·{' '}
                      Distinct flight instances:{' '}
                      {sufficiency.allAdultRatioAssessment.distinctFlightInstanceCount ??
                        sufficiency.allAdultRatioAssessment.representativeFlightCount ??
                        0}
                      {sufficiency.allAdultRatioAssessment.evidenceVerified === false && (
                        <span className="ml-1 font-medium text-[#D98B20]">
                          — Unverified evidence cannot satisfy GM3.
                        </span>
                      )}
                    </div>
                    {sufficiency.allAdultRatioAssessment.percentileMethodology && (
                      <div className="text-[10px]">
                        Quantile method: {sufficiency.allAdultRatioAssessment.percentileMethodology}
                      </div>
                    )}
                    {sufficiency.allAdultRatioAssessment.operatorAuthorityApprovalStatus && (
                      <div className="text-[10px] font-medium text-[#475569]">
                        Reviewer: {sufficiency.allAdultRatioAssessment.reviewerApprovalStatus || 'N/A'} ·{' '}
                        {sufficiency.allAdultRatioAssessment.operatorAuthorityApprovalStatus}
                      </div>
                    )}
                  </div>
                )}
                {sufficiency.allAdultRatioAssessment.warnings.map((w, i) => (
                  <div key={i} className="text-[11px] text-[#D98B20]">
                    • {w}
                  </div>
                ))}
              </div>

              <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[11px] text-[#334155] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#10243A]">
                    Aircraft-Seat Applicability (Distinct from Sample-Size Floor)
                  </span>
                  <StatusLabel
                    status={
                      sufficiency.aircraftApplicability.applicableRuleSet === 'easa_aeroplane'
                        ? 'Verified'
                        : 'Unverified / Source Validation'
                    }
                  />
                </div>
                <div>
                  Category: <strong>{sufficiency.aircraftApplicability.aircraftCategory}</strong> ·{' '}
                  Small-aeroplane band: <strong>{sufficiency.aircraftApplicability.smallAeroplaneBandLabel}</strong>
                </div>
                <div>
                  Revised separate male/female averages:{' '}
                  <strong>{sufficiency.aircraftApplicability.separateMaleFemaleRevisedAllowed ? 'Permitted' : 'Requires source validation'}</strong>
                  {' · '}
                  All-adult revised average (30+ rule):{' '}
                  <strong>{sufficiency.aircraftApplicability.allAdultRevisedAllowed ? 'Permitted' : 'Not permitted'}</strong>
                </div>
                <div>
                  Passenger sample-size floor (40-seat / 50× rule):{' '}
                  <strong>{sufficiency.aircraftApplicability.passengerSampleFloorRule}</strong>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* D. Sample Allocation Table */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              D. Sample Allocation Across Routes, Flights &amp; Seasons
            </h2>
            <p className="text-xs text-[#64748B]">
              Planned operational allocation ({calc.plannedSampleTotal.toLocaleString()} pax across {calc.plannedFlightsTotal} flights; est. {calc.estimatedFlightsNeeded} flights needed at {draft.expectedPassengersPerFlight || 1} pax/flight).
            </p>
          </div>
          <button
            type="button"
            onClick={addAllocationRow}
            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#2463A6] hover:bg-[#EAF2FA]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Flight Group</span>
          </button>
        </div>

        {calc.allocationAlerts.length > 0 && (
          <div className="mt-3 space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {calc.allocationAlerts.map((alert, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D98B20]" />
                <span>{alert}</span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                <th className="py-2 pr-3">Flight Group</th>
                <th className="py-2 pr-3">Route</th>
                <th className="py-2 pr-3">Direction</th>
                <th className="py-2 pr-3">Season</th>
                <th className="py-2 pr-3">Airport / Gate</th>
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3">Date Window</th>
                <th className="py-2 pr-3 text-right">Planned Flights</th>
                <th className="py-2 pr-3 text-right">Target Pax</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {draft.allocations.map((row) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={row.flightGroup}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { flightGroup: e.target.value })
                      }
                      className="w-full rounded border border-[#E2E8F0] px-2 py-1 text-xs"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={row.routeCode}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { routeCode: e.target.value.toUpperCase() })
                      }
                      className="w-24 rounded border border-[#E2E8F0] px-2 py-1 font-mono text-xs"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      value={row.direction}
                      onChange={(e) =>
                        updateAllocationRow(row.id, {
                          direction: e.target.value as 'Both' | Direction,
                        })
                      }
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                    >
                      <option value="Both">Both</option>
                      <option value="Outbound">Outbound</option>
                      <option value="Inbound">Inbound</option>
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      value={row.season}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { season: e.target.value as Season })
                      }
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                    >
                      <option value="Winter">Winter</option>
                      <option value="Spring">Spring</option>
                      <option value="Summer">Summer</option>
                      <option value="Autumn">Autumn</option>
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={row.airportLocation}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { airportLocation: e.target.value })
                      }
                      className="w-28 rounded border border-[#E2E8F0] px-2 py-1 text-xs"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      value={row.passengerCategory}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { passengerCategory: e.target.value })
                      }
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                    >
                      <option value="Adult (All)">Adult (All)</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Child">Child</option>
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={row.dateWindow}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { dateWindow: e.target.value })
                      }
                      className="w-36 rounded border border-[#E2E8F0] px-2 py-1 font-mono text-[11px]"
                    />
                  </td>
                  <td className="py-2 pr-2 text-right">
                    <input
                      type="number"
                      min={1}
                      value={row.plannedFlights}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { plannedFlights: Number(e.target.value) })
                      }
                      className="w-16 rounded border border-[#E2E8F0] px-2 py-1 text-right font-mono text-xs"
                    />
                  </td>
                  <td className="py-2 pr-2 text-right">
                    <input
                      type="number"
                      min={1}
                      value={row.targetPassengers}
                      onChange={(e) =>
                        updateAllocationRow(row.id, { targetPassengers: Number(e.target.value) })
                      }
                      className="w-20 rounded border border-[#E2E8F0] px-2 py-1 text-right font-mono text-xs"
                    />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={draft.allocations.length <= 1}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          allocations: prev.allocations.filter((r) => r.id !== row.id),
                        }))
                      }
                      aria-label={`Remove ${row.flightGroup}`}
                      className="rounded p-1 text-[#64748B] hover:text-[#C74646] disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <CollapsiblePanel
        title="Statistical Assumptions & Methodology Notes"
        subtitle="Expand to inspect sample sizing formulas and cluster-sampling caveats"
        defaultOpen={state.settings.showMethodologyFormulasByDefault}
      >
        <ul className="list-disc space-y-1.5 pl-5 text-xs text-[#64748B]">
          {calc.assumptions.map((a, idx) => (
            <li key={idx}>{a}</li>
          ))}
        </ul>
      </CollapsiblePanel>
    </div>
  );
};
