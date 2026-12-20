import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  GitCompare,
  Luggage,
  SlidersHorizontal,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { getPopulationLabel } from '../engine/eligibility';
import {
  analyzeBaggageMeasurements,
  analyzePassengerMeasurements,
  compareByDirection,
  compareBySeason,
  compareSurveyCohorts,
  computeCategoryBreakdown,
  computeOutlierSensitivity,
  evaluateSampleSufficiency,
  filterEligiblePassengerRows,
} from '../engine/statistics';
import { roundCheckedBaggageMassKg } from '../engine/sampling';
import {
  BoxPlotChart,
  CumulativeAndDensityChart,
  HorizontalBarComparison,
  WeightHistogramChart,
} from '../components/Charts';
import { CollapsiblePanel, InfoTooltip, StatusLabel } from '../components/InfoTooltip';
import type { AnalysisPopulation } from '../types/domain';

function fmtKg(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)} kg`;
}

function fmtNum(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)}${suffix}`;
}

const STATISTICAL_GLOSSARY: { term: string; explanation: string }[] = [
  {
    term: 'Mean',
    explanation:
      'Arithmetic average weight of the eligible observations in the selected population (sum of weights divided by sample size n).',
  },
  {
    term: 'Standard deviation',
    explanation:
      'Sample standard deviation (s) measuring how widely individual passenger weights vary around the mean, using n − 1 degrees of freedom.',
  },
  {
    term: 'Standard error',
    explanation:
      'Estimated uncertainty of the sample mean (SE = s / √n), showing how much the sample mean would vary across repeated samples of size n.',
  },
  {
    term: 'Confidence interval',
    explanation:
      'Two-sided Student’s t interval around the sample mean at the chosen confidence level (90%, 95%, 98%, or 99%), assuming independent observations.',
  },
  {
    term: 'Relative margin of error',
    explanation:
      'Half-width of the confidence interval divided by the sample mean ((t · SE / x̄) × 100%). EASA planning references use ±1% for all-adult averages and ±2% for separate male/female averages.',
  },
  {
    term: 'Sample sufficiency',
    explanation:
      'Separate check comparing survey-eligible adult counts against both the configured numerical minimum and the statistical precision target, alongside representativeness review.',
  },
  {
    term: 'Outlier',
    explanation:
      'Observation outside the 1.5 × IQR box-plot fences. Outliers are flagged for operational verification and never auto-deleted from baseline statistics.',
  },
  {
    term: 'Flight clustering',
    explanation:
      'Passengers sampled on the same flight share route, cabin, and seasonal factors and may not be fully independent; cluster-adjusted variance should be considered during review.',
  },
];

export const StatisticalAnalysisPage: React.FC = () => {
  const { state, activeSurvey, qualityBySurvey, eligibilityBySurvey } = useAppStore();

  const [subTab, setSubTab] = useState<'passenger' | 'comparisons' | 'baggage'>('passenger');
  const [chartType, setChartType] = useState<'histogram' | 'boxplot' | 'density' | 'cdf'>(
    'histogram'
  );

  const activePlan = activeSurvey ? state.samplingPlans[activeSurvey.id] : undefined;
  const activeMethodology = activeSurvey?.methodologySnapshot || state.settings.methodology;
  const [confidenceLevel, setConfidenceLevel] = useState<90 | 95 | 98 | 99>(
    activePlan?.confidenceLevel || activeMethodology.defaultConfidenceLevel || 95
  );

  // Sync default confidence level when active survey changes
  useEffect(() => {
    const targetConf =
      activePlan?.confidenceLevel || activeMethodology.defaultConfidenceLevel || 95;
    setConfidenceLevel(targetConf);
  }, [activeSurvey?.id, activePlan?.confidenceLevel, activeMethodology.defaultConfidenceLevel]);

  // Population & Eligibility Basis (Default: Adult passengers + Survey-eligible)
  const [population, setPopulation] = useState<AnalysisPopulation>('all_adults');
  const [eligibilityBasis, setEligibilityBasis] = useState<'survey' | 'descriptive'>('survey');

  // Additional Slice Filters
  const [routeFilter, setRouteFilter] = useState('ALL');
  const [flightFilter, setFlightFilter] = useState('ALL');
  const [dirFilter, setDirFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [seasonFilter, setSeasonFilter] = useState('ALL');

  // Outlier sensitivity toggle state
  const [excludedOutlierIds, setExcludedOutlierIds] = useState<Set<string>>(new Set());
  const [showGlossary, setShowGlossary] = useState(false);

  // Route & Cohort comparison filters
  const allAvailableRoutes = useMemo(
    () =>
      Array.from(
        new Set(state.passengerMeasurements.map((m) => m.routeCode).filter(Boolean))
      ).sort(),
    [state.passengerMeasurements]
  );
  const [selectedCompareSurveys, setSelectedCompareSurveys] = useState<string[]>(() =>
    state.surveys.map((s) => s.id)
  );
  const [selectedCompareRoutes, setSelectedCompareRoutes] = useState<string[]>(() =>
    ['MUC-BKK', 'MUC-PVG', 'MUC-PEK'].filter((r) => allAvailableRoutes.includes(r))
  );
  const [compareDirection, setCompareDirection] = useState<'ALL' | 'Outbound' | 'Inbound'>('ALL');

  useEffect(() => {
    setExcludedOutlierIds(new Set());
    setRouteFilter('ALL');
    setFlightFilter('ALL');
  }, [activeSurvey?.id, population, eligibilityBasis]);

  const surveyPax = useMemo(
    () =>
      activeSurvey
        ? state.passengerMeasurements.filter((m) => m.surveyId === activeSurvey.id)
        : [],
    [state.passengerMeasurements, activeSurvey?.id]
  );

  const eligibilityMap = activeSurvey ? eligibilityBySurvey[activeSurvey.id] : undefined;

  // Apply dimension slice filters first
  const slicedPax = useMemo(() => {
    return surveyPax.filter((m) => {
      if (routeFilter !== 'ALL' && m.routeCode !== routeFilter) return false;
      if (flightFilter !== 'ALL' && m.flightNumber !== flightFilter) return false;
      if (dirFilter !== 'ALL' && m.direction !== dirFilter) return false;
      if (dateFilter && m.date !== dateFilter) return false;
      if (seasonFilter !== 'ALL' && m.season !== seasonFilter) return false;
      return true;
    });
  }, [surveyPax, routeFilter, flightFilter, dirFilter, dateFilter, seasonFilter]);

  const eligiblePax = useMemo(
    () =>
      filterEligiblePassengerRows(slicedPax, {
        eligibilityMap,
        population,
        basis: eligibilityBasis,
      }),
    [slicedPax, eligibilityMap, population, eligibilityBasis]
  );

  const stats = useMemo(
    () =>
      analyzePassengerMeasurements(slicedPax, confidenceLevel, 5, {
        eligibilityMap,
        population,
        basis: eligibilityBasis,
      }),
    [slicedPax, confidenceLevel, eligibilityMap, population, eligibilityBasis]
  );

  const categoryBreakdown = useMemo(
    () => computeCategoryBreakdown(slicedPax, eligibilityMap, confidenceLevel, eligibilityBasis),
    [slicedPax, eligibilityMap, confidenceLevel, eligibilityBasis]
  );

  const outlierSensitivity = useMemo(
    () =>
      computeOutlierSensitivity(
        slicedPax,
        eligibilityMap,
        population,
        confidenceLevel,
        eligibilityBasis,
        excludedOutlierIds
      ),
    [slicedPax, eligibilityMap, population, confidenceLevel, eligibilityBasis, excludedOutlierIds]
  );

  const excludedOrIneligibleCount = Math.max(0, slicedPax.length - eligiblePax.length);
  const activeQuality = activeSurvey ? qualityBySurvey[activeSurvey.id] : undefined;

  const sufficiency = useMemo(() => {
    if (!activeSurvey) return null;
    return evaluateSampleSufficiency(
      activeSurvey,
      surveyPax,
      activePlan,
      activeMethodology,
      eligibilityMap,
      activeQuality,
      state.representativenessReviews[activeSurvey.id],
      state.baggageMeasurements
    );
  }, [
    activeSurvey,
    surveyPax,
    activePlan,
    activeMethodology,
    eligibilityMap,
    activeQuality,
    state.representativenessReviews,
    state.baggageMeasurements,
  ]);

  // Cohort-isolated route comparisons (surveys NEVER pooled together)
  const routeComparison = useMemo(() => {
    return compareSurveyCohorts(
      state.surveys,
      state.passengerMeasurements,
      state.samplingPlans,
      activeMethodology,
      {
        eligibilityBySurvey,
        population,
        basis: eligibilityBasis,
        selectedSurveyIds: selectedCompareSurveys,
        selectedRoutes: selectedCompareRoutes,
        directionFilter: compareDirection,
        confidenceLevel,
      }
    );
  }, [
    state.surveys,
    state.passengerMeasurements,
    state.samplingPlans,
    activeMethodology,
    eligibilityBySurvey,
    population,
    eligibilityBasis,
    selectedCompareSurveys,
    selectedCompareRoutes,
    compareDirection,
    confidenceLevel,
  ]);

  const directionComp = useMemo(
    () =>
      compareByDirection(slicedPax, confidenceLevel, {
        eligibilityMap,
        population,
        basis: eligibilityBasis,
      }),
    [slicedPax, confidenceLevel, eligibilityMap, population, eligibilityBasis]
  );

  const seasonComp = useMemo(
    () =>
      compareBySeason(slicedPax, confidenceLevel, {
        eligibilityMap,
        population,
        basis: eligibilityBasis,
      }),
    [slicedPax, confidenceLevel, eligibilityMap, population, eligibilityBasis]
  );

  // Checked Baggage Separate Module
  const [bagSurveyScope, setBagSurveyScope] = useState<'active' | 'all'>('active');
  const relevantBags = useMemo(() => {
    const base =
      bagSurveyScope === 'active' && activeSurvey
        ? state.baggageMeasurements.filter((b) => b.surveyId === activeSurvey.id)
        : state.baggageMeasurements;
    return base.filter((b) => !b.isExcluded && Number.isFinite(b.weightKg) && b.weightKg > 0);
  }, [state.baggageMeasurements, bagSurveyScope, activeSurvey?.id]);

  const bagStats = useMemo(
    () => analyzeBaggageMeasurements(relevantBags, confidenceLevel, 3),
    [relevantBags, confidenceLevel]
  );

  const bagDepStats = useMemo(
    () =>
      analyzeBaggageMeasurements(
        relevantBags.filter((b) => b.locationType === 'Departure'),
        confidenceLevel,
        3
      ),
    [relevantBags, confidenceLevel]
  );

  const bagArrStats = useMemo(
    () =>
      analyzeBaggageMeasurements(
        relevantBags.filter((b) => b.locationType === 'Arrival'),
        confidenceLevel,
        3
      ),
    [relevantBags, confidenceLevel]
  );

  const uniqueFlights = Array.from(new Set(surveyPax.map((m) => m.flightNumber).filter(Boolean)));
  const uniqueRoutes = Array.from(new Set(surveyPax.map((m) => m.routeCode).filter(Boolean)));

  const toggleRouteSelection = (route: string) => {
    setSelectedCompareRoutes((prev) =>
      prev.includes(route) ? prev.filter((r) => r !== route) : [...prev, route]
    );
  };

  const toggleSurveySelection = (surveyId: string) => {
    setSelectedCompareSurveys((prev) =>
      prev.includes(surveyId) ? prev.filter((id) => id !== surveyId) : [...prev, surveyId]
    );
  };

  const toggleOutlierInSensitivity = (id: string) => {
    setExcludedOutlierIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!activeSurvey) {
    return (
      <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#64748B]">
        No active survey selected. Create or select a survey project to run statistical analysis.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Statistical Analysis Engine
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Eligibility-controlled population statistics, t-based confidence intervals, outlier sensitivity, cohort-isolated route comparisons, and separate checked-baggage analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white p-1">
            <button
              type="button"
              onClick={() => setSubTab('passenger')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                subTab === 'passenger' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Passenger Analysis</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('comparisons')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                subTab === 'comparisons' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span>Cohort &amp; Route Comparison</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('baggage')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                subTab === 'baggage' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              <Luggage className="h-3.5 w-3.5" />
              <span>Checked Baggage ({relevantBags.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Prominent Context Banner (Part 13A) */}
      <section
        aria-label="Analysis context summary"
        className="grid gap-3 rounded-lg border border-[#2463A6]/30 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div>
          <div className="text-[11px] font-medium text-[#64748B]">Active Survey</div>
          <div className="mt-0.5 truncate text-xs font-bold text-[#10243A]" title={activeSurvey.name}>
            {activeSurvey.referenceId}
          </div>
          <div className="truncate text-[11px] text-[#64748B]">{activeSurvey.aircraftType}</div>
        </div>

        <div>
          <label htmlFor="stat-population-select" className="block text-[11px] font-medium text-[#64748B]">
            Selected Population
          </label>
          <select
            id="stat-population-select"
            aria-label="Selected population"
            value={population}
            onChange={(e) => setPopulation(e.target.value as AnalysisPopulation)}
            className="mt-1 w-full rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2 py-1 text-xs font-semibold text-[#10243A]"
          >
            <option value="all_adults">Adult passengers (All-Adult)</option>
            <option value="male">Male adults</option>
            <option value="female">Female adults</option>
            <option value="children">Children</option>
            <option value="infants">Infants</option>
            <option value="all_recorded">All recorded passengers</option>
          </select>
        </div>

        <div>
          <label htmlFor="stat-basis-select" className="block text-[11px] font-medium text-[#64748B]">
            Eligibility Basis
          </label>
          <select
            id="stat-basis-select"
            aria-label="Measurement eligibility basis"
            value={eligibilityBasis}
            onChange={(e) => setEligibilityBasis(e.target.value as 'survey' | 'descriptive')}
            className="mt-1 w-full rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2 py-1 text-xs font-semibold text-[#10243A]"
          >
            <option value="survey">Survey-Eligible Only</option>
            <option value="descriptive">Descriptive-Eligible (Exploratory)</option>
          </select>
        </div>

        <div>
          <label htmlFor="stat-confidence-select" className="block text-[11px] font-medium text-[#64748B]">
            Confidence Level
          </label>
          <select
            id="stat-confidence-select"
            aria-label="Confidence level"
            value={confidenceLevel}
            onChange={(e) => setConfidenceLevel(Number(e.target.value) as 90 | 95 | 98 | 99)}
            className="mt-1 w-full rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2 py-1 text-xs font-semibold text-[#10243A]"
          >
            <option value={90}>90% Confidence (Descriptive / Sensitivity)</option>
            <option value={95}>95% Confidence (EASA Regulatory Basis)</option>
            <option value={98}>98% Confidence (Descriptive / Sensitivity)</option>
            <option value={99}>99% Confidence (Descriptive / Sensitivity)</option>
          </select>
          <div className="mt-1 text-[10px] text-[#64748B]">
            {confidenceLevel === 95 ? 'EASA Rev 24 basis (unadjusted)' : 'Internal sensitivity mode'}
          </div>
        </div>

        <div>
          <div className="text-[11px] font-medium text-[#64748B]">Eligible Observations (n)</div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#16845B] tabular-nums">
            {stats.n.toLocaleString()}
          </div>
          <div className="text-[11px] text-[#64748B]">
            {stats.confidenceInterval.flightClusterCount} distinct flight(s)
          </div>
        </div>

        <div>
          <div className="text-[11px] font-medium text-[#64748B]">Excluded / Ineligible</div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#C74646] tabular-nums">
            {excludedOrIneligibleCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-[#64748B]">Out of {slicedPax.length} sliced</div>
        </div>
      </section>

      {population === 'all_recorded' && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D98B20]" />
          <span>
            <strong>Mixed Population Mode Active:</strong> "All recorded passengers" combines Adults, Children, and Infants. Switch to <strong>Adult passengers</strong> before comparing against all-adult regulatory baselines.
          </span>
        </div>
      )}

      {/* SUBTAB 1: PASSENGER ANALYSIS */}
      {subTab === 'passenger' && (
        <div className="space-y-6">
          {/* Slice Filters */}
          <div className="grid gap-2.5 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:grid-cols-3 lg:grid-cols-5">
            <select
              aria-label="Filter analysis by route"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Survey Routes ({activeSurvey.referenceId})</option>
              {uniqueRoutes.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter analysis by flight"
              value={flightFilter}
              onChange={(e) => setFlightFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Flights</option>
              {uniqueFlights.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter analysis by direction"
              value={dirFilter}
              onChange={(e) => setDirFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">Both Directions</option>
              <option value="Outbound">Outbound</option>
              <option value="Inbound">Inbound</option>
            </select>
            <input
              type="date"
              aria-label="Filter analysis by date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
            />
            <select
              aria-label="Filter analysis by season"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Seasons</option>
              <option value="Winter">Winter</option>
              <option value="Spring">Spring</option>
              <option value="Summer">Summer</option>
              <option value="Autumn">Autumn</option>
            </select>
          </div>

          {/* Descriptive Statistics Grid (null-safe N/A) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="text-[11px] text-[#64748B]">Eligible Observations (n)</div>
              <div className="mt-1 font-mono text-lg font-bold text-[#172B3A] tabular-nums">
                {stats.n.toLocaleString()}
              </div>
              <div className="mt-0.5 truncate text-[10px] text-[#64748B]">
                {getPopulationLabel(population)}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="text-[11px] text-[#64748B]">Mean Mass</div>
              <div className="mt-1 font-mono text-lg font-bold text-[#2463A6] tabular-nums">
                {fmtKg(stats.mean)}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="text-[11px] text-[#64748B]">Median · Mode</div>
              <div className="mt-1 font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                {fmtKg(stats.median)} · {stats.mode !== null ? `${stats.mode.toFixed(1)} kg` : 'N/A'}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="text-[11px] text-[#64748B]">Min – Max (Range)</div>
              <div className="mt-1 font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                {stats.min !== null && stats.max !== null && stats.range !== null
                  ? `${stats.min.toFixed(1)}–${stats.max.toFixed(1)} (${stats.range.toFixed(1)})`
                  : 'N/A'}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="flex items-center text-[11px] text-[#64748B]">
                Std Dev (s) · CV
                <InfoTooltip
                  term="Coefficient of Variation"
                  explanation="Sample standard deviation divided by the mean, showing relative dispersion across passengers."
                />
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                {fmtKg(stats.stdDev)} · {fmtNum(stats.cvPct, 1, '%')}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3.5">
              <div className="flex items-center text-[11px] text-[#64748B]">
                Standard Error (SE)
                <InfoTooltip
                  term="Standard Error"
                  explanation="An estimate of how much the calculated sample mean may vary across repeated samples (s / √n)."
                />
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#172B3A] tabular-nums">
                {stats.standardError !== null ? `±${stats.standardError.toFixed(3)} kg` : 'N/A'}
              </div>
            </div>
          </div>

          {/* Charts + Confidence Interval */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#172B3A]">
                    Weight Distribution — {getPopulationLabel(population)}
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    {activeSurvey.referenceId} · {eligibilityBasis === 'survey' ? 'Survey-eligible' : 'Descriptive-eligible'} observations only (n = {stats.n})
                  </p>
                </div>
                <div className="flex items-center gap-1 rounded bg-[#F5F7FA] p-1">
                  {(
                    [
                      ['histogram', 'Histogram'],
                      ['boxplot', 'Box Plot'],
                      ['density', 'Density'],
                      ['cdf', 'Cumulative CDF'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setChartType(id)}
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        chartType === id
                          ? 'bg-white text-[#10243A] shadow-xs'
                          : 'text-[#64748B] hover:text-[#172B3A]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {chartType === 'histogram' && <WeightHistogramChart stats={stats} />}
              {chartType === 'boxplot' && <BoxPlotChart stats={stats} />}
              {chartType === 'density' && <CumulativeAndDensityChart stats={stats} mode="density" />}
              {chartType === 'cdf' && <CumulativeAndDensityChart stats={stats} mode="cdf" />}
            </section>

            {/* Statistical Confidence Panel */}
            <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-4">
              <h2 className="text-base font-semibold text-[#172B3A]">
                Statistical Confidence ({confidenceLevel}%)
              </h2>

              <div className="space-y-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Eligible Sample (n)</span>
                  <span className="font-mono font-semibold">{stats.n.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Mean ± Margin (t-based)</span>
                  <span className="font-mono font-semibold">
                    {stats.mean !== null && stats.confidenceInterval.marginOfError !== null
                      ? `${stats.mean.toFixed(2)} ± ${stats.confidenceInterval.marginOfError.toFixed(2)} kg`
                      : stats.mean !== null
                      ? `${stats.mean.toFixed(2)} kg (margin N/A)`
                      : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{confidenceLevel}% Confidence Interval</span>
                  <span className="font-mono font-bold text-[#2463A6]">
                    {stats.confidenceInterval.lowerBound !== null &&
                    stats.confidenceInterval.upperBound !== null
                      ? `[${stats.confidenceInterval.lowerBound.toFixed(2)}, ${stats.confidenceInterval.upperBound.toFixed(2)}] kg`
                      : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Relative Margin of Error</span>
                  <span className="font-mono font-semibold">
                    {stats.confidenceInterval.relativeMarginOfErrorPct !== null
                      ? `±${stats.confidenceInterval.relativeMarginOfErrorPct.toFixed(2)}%`
                      : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Variance / t-critical</span>
                  <span className="font-mono">
                    {stats.variance !== null ? `${stats.variance.toFixed(2)} kg²` : 'N/A'} /{' '}
                    {stats.confidenceInterval.tCritical !== null
                      ? stats.confidenceInterval.tCritical.toFixed(3)
                      : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">SE / CI Method</span>
                  <span className="font-mono text-[10px] font-medium text-[#475569]">
                    Unadjusted (no cluster CI)
                  </span>
                </div>
              </div>

              {stats.confidenceInterval.clusterWarning ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="flex items-start gap-1.5 font-semibold">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D98B20]" />
                    <span>
                      Flight Clustering Caveat ({stats.confidenceInterval.flightClusterCount} distinct flight instance(s) · {stats.confidenceInterval.clusterAssessment?.concentrationLevel || 'Clustered'})
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed">
                    Standard t-intervals assume independent passenger observations. Because passengers span {stats.confidenceInterval.flightClusterCount} distinct flight instance(s) (avg {stats.confidenceInterval.clusterAssessment?.meanObservationsPerFlight.toFixed(1) ?? 'N/A'} obs/flight{stats.confidenceInterval.clusterAssessment?.maxFlightNumber ? `; peak: ${stats.confidenceInterval.clusterAssessment.maxFlightNumber} at ${stats.confidenceInterval.clusterAssessment.maxFlightSharePct.toFixed(1)}%` : ''}), intra-flight correlation may narrow nominal SE; no cluster-adjusted CI is invented.
                  </p>
                  {(stats.confidenceInterval.clusterAssessment?.missingFlightIdentifierCount ?? 0) > 0 && (
                    <p className="mt-1 text-[11px] font-medium text-red-900">
                      {stats.confidenceInterval.clusterAssessment?.missingFlightIdentifierCount} observation(s) lack flight identifiers and are tracked separately without collapsing.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-[#64748B]">
                  {stats.n < 2
                    ? 'At least 2 eligible observations are required to calculate sample variance and t-based confidence bounds.'
                    : `Confidence bounds reflect ${stats.confidenceInterval.flightClusterCount} distinct flight instance(s) assuming independent observations.${(stats.confidenceInterval.clusterAssessment?.missingFlightIdentifierCount ?? 0) > 0 ? ` ${stats.confidenceInterval.clusterAssessment?.missingFlightIdentifierCount} record(s) lack flight identifiers.` : ''}`}
                </p>
              )}
            </section>
          </div>

          {/* EASA GM2 Relative Accuracy vs. Descriptive t-CI, Ratio & Baggage Sufficiency */}
          {sufficiency && (
            <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#172B3A]">
                    Regulatory Sample Sufficiency &amp; EASA GM2 Assessment
                  </h2>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Clearly separates general descriptive Student’s <em>t</em> confidence intervals from EASA GM2 achieved relative accuracy for All-Adult, Male, Female, and Checked Baggage.
                  </p>
                </div>
                <StatusLabel
                  status={
                    sufficiency.easaAllConditionsMet
                      ? 'Met'
                      : 'In Progress'
                  }
                />
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                  <div className="font-semibold text-[#10243A]">General Descriptive CI (t-based)</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#2463A6] tabular-nums">
                    {stats.confidenceInterval.lowerBound !== null &&
                    stats.confidenceInterval.upperBound !== null
                      ? `[${stats.confidenceInterval.lowerBound.toFixed(2)}, ${stats.confidenceInterval.upperBound.toFixed(2)}] kg`
                      : 'N/A'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    Rel. margin: ±
                    {stats.confidenceInterval.relativeMarginOfErrorPct !== null
                      ? `${stats.confidenceInterval.relativeMarginOfErrorPct.toFixed(2)}%`
                      : 'N/A'}{' '}
                    ({confidenceLevel}% CI, descriptive only)
                  </div>
                </div>

                <div className="rounded-md border border-[#2463A6]/40 bg-[#EAF2FA]/40 p-3.5">
                  <div className="flex items-center justify-between gap-1 font-semibold text-[#10243A]">
                    <span>All-Adult GM2 Relative Accuracy</span>
                    <StatusLabel
                      status={sufficiency.easaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met'}
                    />
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#10243A] tabular-nums">
                    er ={' '}
                    {sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#475569]">
                    n = {sufficiency.easaRelativeAccuracy.n.toLocaleString()} / {sufficiency.requiredSample.toLocaleString()} ·
                    Limit ≤{sufficiency.easaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
                    Mean: {sufficiency.easaRelativeAccuracy.mean !== null ? `${sufficiency.easaRelativeAccuracy.mean.toFixed(2)} kg` : 'N/A'} ·
                    SD: {sufficiency.easaRelativeAccuracy.stdDev !== null ? `${sufficiency.easaRelativeAccuracy.stdDev.toFixed(2)} kg` : 'N/A'}
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                  <div className="flex items-center justify-between gap-1 font-semibold text-[#10243A]">
                    <span>Male GM2 Relative Accuracy</span>
                    <StatusLabel
                      status={sufficiency.maleEasaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met'}
                    />
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#10243A] tabular-nums">
                    er ={' '}
                    {sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#475569]">
                    n = {sufficiency.maleEasaRelativeAccuracy.n.toLocaleString()} /{' '}
                    {sufficiency.categorySufficiency.male?.required.toLocaleString() ?? 'N/A'} ·
                    Limit ≤{sufficiency.maleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
                    Mean: {sufficiency.maleEasaRelativeAccuracy.mean !== null ? `${sufficiency.maleEasaRelativeAccuracy.mean.toFixed(2)} kg` : 'N/A'} ·
                    SD: {sufficiency.maleEasaRelativeAccuracy.stdDev !== null ? `${sufficiency.maleEasaRelativeAccuracy.stdDev.toFixed(2)} kg` : 'N/A'}
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                  <div className="flex items-center justify-between gap-1 font-semibold text-[#10243A]">
                    <span>Female GM2 Relative Accuracy</span>
                    <StatusLabel
                      status={sufficiency.femaleEasaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met'}
                    />
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#10243A] tabular-nums">
                    er ={' '}
                    {sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#475569]">
                    n = {sufficiency.femaleEasaRelativeAccuracy.n.toLocaleString()} /{' '}
                    {sufficiency.categorySufficiency.female?.required.toLocaleString() ?? 'N/A'} ·
                    Limit ≤{sufficiency.femaleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
                    Mean: {sufficiency.femaleEasaRelativeAccuracy.mean !== null ? `${sufficiency.femaleEasaRelativeAccuracy.mean.toFixed(2)} kg` : 'N/A'} ·
                    SD: {sufficiency.femaleEasaRelativeAccuracy.stdDev !== null ? `${sufficiency.femaleEasaRelativeAccuracy.stdDev.toFixed(2)} kg` : 'N/A'}
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                  <div className="flex items-center justify-between gap-1 font-semibold text-[#10243A]">
                    <span>All-Adult Ratio (AMC2/GM3)</span>
                    <StatusLabel
                      status={
                        sufficiency.allAdultRatioAssessment.eligibleForAllAdultUse
                          ? 'Verified'
                          : 'Review Required'
                      }
                    />
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#172B3A]">
                    {sufficiency.allAdultRatioAssessment.ratioLabel}
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    {sufficiency.allAdultRatioAssessment.regulatoryRef} · 84% rule:{' '}
                    {sufficiency.allAdultRatioAssessment.rule84Applied ? 'Applied' : 'Not applied'}
                  </div>
                  {sufficiency.allAdultRatioAssessment.distinctFlightInstanceCount !== undefined && (
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                      Distinct flights: {sufficiency.allAdultRatioAssessment.distinctFlightInstanceCount} ·{' '}
                      {sufficiency.allAdultRatioAssessment.evidenceVerified ? 'Verified source' : 'Unverified manual entry'}
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                  <div className="flex items-center justify-between gap-1 font-semibold text-[#10243A]">
                    <span>Checked-Baggage Sufficiency</span>
                    <StatusLabel status={sufficiency.baggageSufficiency.status} />
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                    {sufficiency.baggageSufficiency.actualPieces.toLocaleString()} / {sufficiency.baggageSufficiency.finalRequiredPieces.toLocaleString()} pcs
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    GM2 er:{' '}
                    {sufficiency.baggageSufficiency.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.baggageSufficiency.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}{' '}
                    (limit ≤{sufficiency.baggageSufficiency.targetRelativeAccuracyPct.toFixed(2)}%)
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#475569]">
                    {sufficiency.baggageSufficiency.rationale}
                  </div>
                </div>
              </div>

              {/* A. Statistical Sufficiency vs B. Revised Standard-Mass Eligibility (Never Conflated) */}
              <div className="mt-4 grid gap-3 lg:grid-cols-12 text-xs">
                <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 lg:col-span-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#10243A]">
                      A. Survey Statistical Sufficiency
                    </span>
                    <StatusLabel status={sufficiency.statisticalSufficiency.status} />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#334155]">
                    {sufficiency.statisticalSufficiency.summary}
                  </p>
                  {sufficiency.statisticalSufficiency.outstandingStatisticalRequirements.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-[#64748B]">
                      {sufficiency.statisticalSufficiency.outstandingStatisticalRequirements.map(
                        (item, idx) => (
                          <li key={idx}>{item}</li>
                        )
                      )}
                    </ul>
                  )}
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 lg:col-span-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#10243A]">
                      B. Revised Standard-Mass Eligibility (Separate Per Output)
                    </span>
                    <StatusLabel
                      status={
                        sufficiency.standardMassEligibility.anyRevisedMassEligible
                          ? 'Candidates Eligible (Authority Pending)'
                          : 'No Final Revised Mass Eligible'
                      }
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {sufficiency.standardMassEligibility.authorityNotice}
                  </p>
                  <div className="mt-2.5 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                          <th className="py-1.5 pr-2 font-semibold">Output</th>
                          <th className="py-1.5 pr-2 text-right font-semibold">Unrounded</th>
                          <th className="py-1.5 pr-2 text-right font-semibold">Proposed / Prov.</th>
                          <th className="py-1.5 pr-2 font-semibold">Eligibility</th>
                          <th className="py-1.5 font-semibold">Rounding &amp; Missing Conditions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                        {[
                          sufficiency.standardMassEligibility.allAdultMean,
                          sufficiency.standardMassEligibility.maleMean,
                          sufficiency.standardMassEligibility.femaleMean,
                          sufficiency.standardMassEligibility.checkedBaggageMean,
                          sufficiency.standardMassEligibility.ratioWeightedAllAdultMean,
                        ].map((row) => (
                          <tr key={row.key}>
                            <td className="py-1.5 pr-2 font-medium text-[#10243A]">{row.label}</td>
                            <td className="py-1.5 pr-2 text-right font-mono">
                              {row.unroundedMeanKg !== null ? `${row.unroundedMeanKg.toFixed(3)} kg` : 'N/A'}
                            </td>
                            <td className="py-1.5 pr-2 text-right font-mono font-semibold text-[#2463A6]">
                              {row.proposedStandardMassKg !== null
                                ? `${row.key === 'checkedBaggageMean' ? row.proposedStandardMassKg.toFixed(1) : row.proposedStandardMassKg} kg`
                                : row.provisionalEstimateKg !== null
                                ? `${row.key === 'checkedBaggageMean' ? row.provisionalEstimateKg.toFixed(1) : row.provisionalEstimateKg} kg (Prov.)`
                                : 'Unavailable'}
                            </td>
                            <td className="py-1.5 pr-2">
                              <StatusLabel status={row.eligibilityStatus} />
                            </td>
                            <td className="py-1.5 text-[#475569]">
                              <div>{row.roundingMethodology} · {row.regulatoryRef}</div>
                              {row.missingConditions.length > 0 && (
                                <div className="text-[10px] text-[#C74646]">
                                  {row.missingConditions.join(' ')}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Ratio-Standardised All-Adult Average vs Pooled Sample Mean */}
              <div className="mt-3 grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#10243A]">
                      Ratio-Weighted All-Adult Average ({sufficiency.allAdultRatioAssessment.ratioLabel})
                    </span>
                    <StatusLabel
                      status={sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus}
                    />
                  </div>
                  <div className="mt-1.5 font-mono text-sm font-bold text-[#2463A6] tabular-nums">
                    {sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== null &&
                    sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== undefined
                      ? sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.proposedStandardMassKg !== null
                        ? `${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg.toFixed(2)} kg (proposed: ${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.proposedStandardMassKg} kg)`
                        : `${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg.toFixed(2)} kg (Provisional only — gender/ratio conditions incomplete)`
                      : 'Unavailable'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B] tabular-nums">
                    Pooled sample mean (never substituted):{' '}
                    {sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== null &&
                    sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== undefined
                      ? `${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg.toFixed(2)} kg`
                      : 'N/A'}
                    {sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== null &&
                    sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== undefined
                      ? ` · Δ ${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg >= 0 ? '+' : ''}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg.toFixed(2)} kg`
                      : ''}
                  </div>
                  {sufficiency.allAdultRatioAssessment.ratioWeightedNote && (
                    <div className="mt-1 text-[11px] text-[#475569]">
                      {sufficiency.allAdultRatioAssessment.ratioWeightedNote}
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#10243A]">
                      Aircraft-Seat Applicability &amp; Floor
                    </span>
                    <StatusLabel
                      status={
                        sufficiency.aircraftApplicability.applicableRuleSet === 'easa_aeroplane'
                          ? 'Verified'
                          : 'Unverified / Source Validation'
                      }
                    />
                  </div>
                  <div className="mt-1.5 text-[11px] font-medium text-[#172B3A]">
                    Category: <strong>{sufficiency.aircraftApplicability.aircraftCategory}</strong> ·{' '}
                    {sufficiency.aircraftApplicability.smallAeroplaneBandLabel}
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    All-adult revised average (30+ rule):{' '}
                    <strong>{sufficiency.aircraftApplicability.allAdultRevisedAllowed ? 'Permitted' : 'Not permitted'}</strong>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">
                    Sample floor (separate 40-seat / 50× rule):{' '}
                    <strong>{sufficiency.aircraftApplicability.passengerSampleFloorRule}</strong>
                  </div>
                </div>
              </div>

              {!sufficiency.easaAllConditionsMet &&
                (sufficiency.categorySufficiency.male || sufficiency.categorySufficiency.female) &&
                (!sufficiency.maleEasaRelativeAccuracy.thresholdMet ||
                  !sufficiency.femaleEasaRelativeAccuracy.thresholdMet) && (
                  <div className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-900">
                    <strong>Separate Gender Accuracy Not Yet Met:</strong>{' '}
                    Male GM2 er ={' '}
                    {sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}{' '}
                    / Female GM2 er ={' '}
                    {sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
                      ? `${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%`
                      : 'N/A'}{' '}
                    (both must be ≤{sufficiency.genderTargetRelativeAccuracyPct.toFixed(2)}% when separate gender targets apply).
                  </div>
                )}

              <div className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <strong>Unadjusted Flight-Cluster Limitation:</strong>{' '}
                {sufficiency.unadjustedClusterLimitation}
              </div>
            </section>
          )}

          {/* Category-Specific Breakdown Table (Part 3D) */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Category-Specific Statistical Summary ({eligibilityBasis === 'survey' ? 'Survey-Eligible' : 'Descriptive-Eligible'})
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Mutually exclusive population breakdowns. Children and infants are never combined into All-Adult averages; empty categories display N/A.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2 pr-3">Population</th>
                    <th className="py-2 pr-3 text-right">Sample Size (n)</th>
                    <th className="py-2 pr-3 text-right">Mean (kg)</th>
                    <th className="py-2 pr-3 text-right">Standard Deviation (kg)</th>
                    <th className="py-2 text-right">{confidenceLevel}% CI (kg)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                  {categoryBreakdown.map((row) => (
                    <tr key={row.population}>
                      <td className="py-2.5 pr-3 font-medium text-[#172B3A]">{row.label}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{row.n.toLocaleString()}</td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#2463A6]">
                        {fmtKg(row.mean)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono">{fmtKg(row.stdDev)}</td>
                      <td className="py-2.5 text-right font-mono text-[#64748B]">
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

          {/* Outlier Sensitivity Review Panel (Part 7D) */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-[#172B3A]">
                  <SlidersHorizontal className="h-4 w-4 text-[#2463A6]" />
                  <span>Outlier Sensitivity Review (1.5 × IQR Fences)</span>
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Statistical outliers are flagged for inspection and retained in baseline results. Toggle specific flagged outliers below to inspect their impact on mean and {confidenceLevel}% CI without altering stored data.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-[#10243A]">
                {outlierSensitivity.outlierRecords.length} IQR outlier(s) in current population
              </span>
            </div>

            {outlierSensitivity.outlierRecords.length === 0 ? (
              <div className="mt-3 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-4 py-3 text-xs text-[#64748B]">
                No 1.5 × IQR statistical outliers detected within the currently filtered eligible observations.
              </div>
            ) : (
              <div className="mt-4 grid gap-4 lg:grid-cols-12">
                <div className="overflow-x-auto rounded border border-[#E2E8F0] lg:col-span-7">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F5F7FA] text-[11px] text-[#64748B]">
                        <th className="px-3 py-2">Omit in Sensitivity</th>
                        <th className="px-3 py-2">Record ID</th>
                        <th className="px-3 py-2">Flight · Date</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Mass (kg)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                      {outlierSensitivity.outlierRecords.map((out) => {
                        const checked =
                          excludedOutlierIds.size === 0 || excludedOutlierIds.has(out.id);
                        return (
                          <tr key={out.id}>
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                aria-label={`Exclude outlier ${out.id} in sensitivity comparison`}
                                checked={checked}
                                onChange={() => toggleOutlierInSensitivity(out.id)}
                                className="h-4 w-4 accent-[#2463A6]"
                              />
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-[#10243A]">
                              {out.id}
                            </td>
                            <td className="px-3 py-2 font-mono text-[#64748B]">
                              {out.flightNumber} · {out.date}
                            </td>
                            <td className="px-3 py-2">{out.passengerCategory}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-[#D98B20]">
                              {out.measuredMassKg.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-4 text-xs lg:col-span-5 tabular-nums">
                  <div className="font-semibold text-[#10243A]">Sensitivity Comparison</div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">All Eligible (n = {outlierSensitivity.baseline.n}):</span>
                    <span className="font-mono font-semibold">
                      {fmtKg(outlierSensitivity.baseline.mean)}
                      {outlierSensitivity.baseline.confidenceInterval.lowerBound !== null &&
                        outlierSensitivity.baseline.confidenceInterval.upperBound !== null &&
                        ` [${outlierSensitivity.baseline.confidenceInterval.lowerBound.toFixed(2)}–${outlierSensitivity.baseline.confidenceInterval.upperBound.toFixed(2)}]`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">
                      Without Selected Outliers (n = {outlierSensitivity.excludingOutliers.n}):
                    </span>
                    <span className="font-mono font-semibold text-[#2463A6]">
                      {fmtKg(outlierSensitivity.excludingOutliers.mean)}
                      {outlierSensitivity.excludingOutliers.confidenceInterval.lowerBound !== null &&
                        outlierSensitivity.excludingOutliers.confidenceInterval.upperBound !== null &&
                        ` [${outlierSensitivity.excludingOutliers.confidenceInterval.lowerBound.toFixed(2)}–${outlierSensitivity.excludingOutliers.confidenceInterval.upperBound.toFixed(2)}]`}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-[#E2E8F0] pt-2">
                    <span className="text-[#64748B]">Observed Mean Shift:</span>
                    <span className="font-mono font-bold">
                      {outlierSensitivity.meanDeltaKg !== null
                        ? `${outlierSensitivity.meanDeltaKg >= 0 ? '+' : ''}${outlierSensitivity.meanDeltaKg.toFixed(3)} kg`
                        : 'N/A'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Sample Sufficiency Panel */}
          {sufficiency && (
            <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#172B3A]">
                    All-Adult Sample Sufficiency &amp; Governance Gates ({activeSurvey.referenceId})
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Computed strictly from survey-eligible adult records (Children and unresolved records excluded)
                  </p>
                </div>
                <StatusLabel status="Competent Authority Review Pending" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-md border border-[#E2E8F0] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#64748B]">Statistical Target</span>
                    <StatusLabel
                      status={
                        sufficiency.statisticalTargetReached
                          ? 'Target Reached'
                          : 'Target Not Reached'
                      }
                    />
                  </div>
                  <div className="mt-2 font-mono text-sm font-semibold tabular-nums">
                    {sufficiency.achievedRelativeMarginPct !== null
                      ? `±${sufficiency.achievedRelativeMarginPct.toFixed(2)}%`
                      : 'N/A'}{' '}
                    achieved vs ±{sufficiency.targetRelativeAccuracyPct.toFixed(1)}% target
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#64748B]">Configured Minimum</span>
                    <StatusLabel
                      status={
                        sufficiency.regulatoryMinimumReached
                          ? 'Threshold Reached'
                          : 'Not Reached'
                      }
                    />
                  </div>
                  <div className="mt-2 font-mono text-sm font-semibold tabular-nums">
                    {sufficiency.actualValidSample.toLocaleString()} / {sufficiency.regulatoryMinimum.toLocaleString()} adults ({sufficiency.completionPct.toFixed(1)}%)
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#64748B]">Representativeness Review</span>
                    <StatusLabel
                      status={sufficiency.coverageReviewCompleted ? 'Completed' : 'Pending Review'}
                    />
                  </div>
                  <div className="mt-2 text-xs text-[#64748B]">
                    {sufficiency.representativenessReviewedCount}/{sufficiency.representativenessTotalCount} dimensions verified
                    {sufficiency.categorySufficiency.male &&
                      ` · M: ${sufficiency.categorySufficiency.male.actual}/${sufficiency.categorySufficiency.male.required}`}
                    {sufficiency.categorySufficiency.female &&
                      ` · F: ${sufficiency.categorySufficiency.female.actual}/${sufficiency.categorySufficiency.female.required}`}
                  </div>
                </div>

                <div className="rounded-md border border-[#E2E8F0] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#64748B]">Regulatory Acceptance</span>
                    <StatusLabel status="Review Pending" />
                  </div>
                  <div className="mt-2 text-xs text-[#64748B]">
                    Subject to operator approved procedures &amp; competent authority review.
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-[#E2E8F0] pt-3">
                <div className="text-xs font-semibold text-[#172B3A]">Outstanding Requirements:</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-[#64748B]">
                  {sufficiency.outstandingRequirements.map((req, i) => (
                    <li key={i}>{req}</li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {/* Expandable Plain-Language Statistical Definitions (Part 7E) */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white">
            <button
              type="button"
              aria-expanded={showGlossary}
              onClick={() => setShowGlossary((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left"
            >
              <div>
                <div className="text-sm font-semibold text-[#172B3A]">
                  Statistical Definitions &amp; Aviation Interpretation Guide
                </div>
                <div className="text-xs text-[#64748B]">
                  Plain-language explanations of Mean, SD, SE, Confidence Interval, Relative Margin of Error, Sample Sufficiency, Outliers, and Flight Clustering
                </div>
              </div>
              {showGlossary ? (
                <ChevronUp className="h-4 w-4 text-[#64748B]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#64748B]" />
              )}
            </button>
            {showGlossary && (
              <div className="grid gap-3 border-t border-[#E2E8F0] p-5 sm:grid-cols-2">
                {STATISTICAL_GLOSSARY.map((item) => (
                  <div key={item.term} className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
                    <div className="text-xs font-bold text-[#10243A]">{item.term}</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{item.explanation}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <CollapsiblePanel
            title="Statistical Formulas & Methodology Assumptions"
            subtitle="Student's t-interval, sample variance, and configured precision definitions"
            defaultOpen={state.settings.showMethodologyFormulasByDefault}
          >
            <div className="grid gap-3 font-mono text-xs text-[#172B3A] sm:grid-cols-2">
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
                <div>Mean: x̄ = (1 / n) · Σ xᵢ</div>
                <div className="mt-1">Sample Variance: s² = Σ(xᵢ - x̄)² / (n - 1)</div>
                <div className="mt-1">Std Deviation: s = √s²</div>
              </div>
              <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
                <div>Standard Error: SE = s / √n</div>
                <div className="mt-1">Confidence Interval: x̄ ± t_(α/2, n-1) · SE</div>
                <div className="mt-1">Relative Margin (%): (t · SE / x̄) × 100</div>
              </div>
            </div>
          </CollapsiblePanel>
        </div>
      )}

      {/* SUBTAB 2: COHORT & ROUTE COMPARISON (NEVER POOLED) */}
      {subTab === 'comparisons' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#172B3A]">
                  Cohort-Isolated Route &amp; Survey Comparison ({getPopulationLabel(population)})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Each cohort is grouped strictly by Survey ID and Route so unrelated surveys, aircraft configurations, or operating periods are never pooled together.
                </p>
              </div>
              <select
                aria-label="Filter route comparison by direction"
                value={compareDirection}
                onChange={(e) =>
                  setCompareDirection(e.target.value as 'ALL' | 'Outbound' | 'Inbound')
                }
                className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Both Directions</option>
                <option value="Outbound">Outbound Only</option>
                <option value="Inbound">Inbound Only</option>
              </select>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-[#64748B]">Survey Cohorts</div>
                <div className="flex flex-wrap gap-1.5">
                  {state.surveys.map((srv) => {
                    const selected = selectedCompareSurveys.includes(srv.id);
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => toggleSurveySelection(srv.id)}
                        className={`rounded border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[#10243A] bg-[#10243A] text-white'
                            : 'border-[#E2E8F0] bg-[#F5F7FA] text-[#64748B]'
                        }`}
                      >
                        {srv.referenceId}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-[#64748B]">Route Filter</div>
                <div className="flex flex-wrap gap-1.5">
                  {allAvailableRoutes.map((route) => {
                    const selected = selectedCompareRoutes.includes(route);
                    return (
                      <button
                        key={route}
                        type="button"
                        onClick={() => toggleRouteSelection(route)}
                        className={`rounded border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[#2463A6] bg-[#2463A6] text-white'
                            : 'border-[#E2E8F0] bg-[#F5F7FA] text-[#64748B]'
                        }`}
                      >
                        {route}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {routeComparison.warnings.length > 0 && (
              <div className="mt-4 space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {routeComparison.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D98B20]" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {routeComparison.rows.length === 0 ? (
              <div className="mt-4 rounded border border-dashed border-[#E2E8F0] bg-[#F5F7FA] p-8 text-center text-xs text-[#64748B]">
                No survey cohorts match the current survey, route, direction, and population filters.
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[940px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                      <th className="py-2 pr-3">Route / Cohort</th>
                      <th className="py-2 pr-3">Survey ID</th>
                      <th className="py-2 pr-3">Aircraft &amp; Cabin</th>
                      <th className="py-2 pr-3">Period · Season</th>
                      <th className="py-2 pr-3 text-right">Eligible n</th>
                      <th className="py-2 pr-3 text-right">Mean (kg)</th>
                      <th className="py-2 pr-3 text-right">SD</th>
                      <th className="py-2 pr-3 text-right">{confidenceLevel}% CI (kg)</th>
                      <th className="py-2 pr-3 text-right">Diff vs Lowest</th>
                      <th className="py-2 text-right">Target Coverage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {(() => {
                      const validMeans = routeComparison.rows
                        .map((r) => r.mean)
                        .filter((v): v is number => v !== null);
                      const minMean = validMeans.length > 0 ? Math.min(...validMeans) : null;
                      return routeComparison.rows.map((row) => (
                        <tr key={row.cohortKey}>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono font-bold text-[#10243A]">{row.routeCode}</div>
                            <div className="text-[11px] text-[#64748B]">
                              {row.directions.join('/')} · {row.method}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono font-semibold text-[#172B3A]">
                              {row.surveyReference}
                            </div>
                            <div className="text-[11px] text-[#64748B]">{row.organisation}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-[#172B3A]">
                            <div>{row.aircraftType} ({row.seatingCapacity} seats)</div>
                            <div className="text-[11px] text-[#64748B]">{row.cabinConfiguration}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-[#64748B]">
                            <div className="font-mono text-[11px]">{row.period}</div>
                            <div>{row.seasons.join(', ')}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono">{row.n}</td>
                          <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#2463A6]">
                            {fmtKg(row.mean)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono">{fmtKg(row.stdDev)}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">
                            {row.ciLower !== null && row.ciUpper !== null
                              ? `${row.ciLower.toFixed(2)}–${row.ciUpper.toFixed(2)}`
                              : 'N/A'}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono">
                            {row.mean !== null && minMean !== null
                              ? `+${(row.mean - minMean).toFixed(2)} kg`
                              : 'N/A'}
                          </td>
                          <td className="py-2.5 text-right font-mono font-semibold">
                            {row.coveragePct.toFixed(1)}%
                          </td>
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Directional and Seasonal Comparisons */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
              <h2 className="text-base font-semibold text-[#172B3A]">
                Directional Comparison (Active Survey: {activeSurvey.referenceId})
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Compares eligible observations for "{getPopulationLabel(population)}" between outbound and return legs.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {(['Outbound', 'Inbound'] as const).map((dir) => {
                  const d = directionComp[dir];
                  return (
                    <div key={dir} className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5 text-xs">
                      <div className="font-semibold text-[#10243A]">{dir} Flights</div>
                      <div className="mt-2 space-y-1 font-mono tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-[#64748B]">Eligible n:</span>
                          <span>{d.n}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#64748B]">Mean:</span>
                          <span className="font-bold text-[#2463A6]">{fmtKg(d.mean)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#64748B]">Std Dev:</span>
                          <span>{fmtKg(d.stdDev)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#64748B]">Male / Female:</span>
                          <span>{d.maleSharePct.toFixed(0)}% / {d.femaleSharePct.toFixed(0)}%</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
              <h2 className="text-base font-semibold text-[#172B3A]">
                Seasonal Breakdown (Active Survey: {activeSurvey.referenceId})
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Compares observed eligible averages within the selected survey across seasons without pooling external surveys.
              </p>
              <div className="mt-4">
                <HorizontalBarComparison
                  items={(['Winter', 'Spring', 'Summer', 'Autumn'] as const).map((season) => ({
                    label: season,
                    value: seasonComp[season].mean !== null ? Number(seasonComp[season].mean!.toFixed(2)) : null,
                    subLabel: `n=${seasonComp[season].n}`,
                    color: seasonComp[season].n > 0 ? '#2463A6' : '#CBD5E1',
                  }))}
                  unit=" kg mean"
                />
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SUBTAB 3: CHECKED BAGGAGE SURVEY MODULE */}
      {subTab === 'baggage' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#EAF2FA]/60 px-4 py-3 text-xs text-[#10243A]">
            <div>
              <strong>Checked Baggage Isolation Rule:</strong> Checked baggage records are analysed as a strictly separate population and never added to passenger + hand-baggage mass.
            </div>
            <div className="flex items-center gap-1 rounded bg-white p-1">
              <button
                type="button"
                onClick={() => setBagSurveyScope('active')}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  bagSurveyScope === 'active' ? 'bg-[#10243A] text-white' : 'text-[#64748B]'
                }`}
              >
                Active Survey ({activeSurvey.referenceId})
              </button>
              <button
                type="button"
                onClick={() => setBagSurveyScope('all')}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  bagSurveyScope === 'all' ? 'bg-[#10243A] text-white' : 'text-[#64748B]'
                }`}
              >
                All Surveys ({state.baggageMeasurements.length})
              </button>
            </div>
          </div>

          {relevantBags.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-xs text-[#64748B]">
              No checked-baggage records exist for <strong>{activeSurvey.name}</strong>. Select "All Surveys" or record checked baggage pieces on the Data Collection page.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">Sample Size (Pieces)</div>
                  <div className="mt-1 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
                    {bagStats.n.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">Unrounded Mean</div>
                  <div className="mt-1 font-mono text-xl font-bold text-[#2463A6] tabular-nums">
                    {fmtKg(bagStats.mean, 3)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">Proposed Std Mass (0.5 kg)</div>
                  <div className="mt-1 font-mono text-xl font-bold text-[#10243A] tabular-nums">
                    {bagStats.mean !== null
                      ? bagSurveyScope === 'active' &&
                        sufficiency?.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg !== null
                        ? `${sufficiency!.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg!.toFixed(1)} kg`
                        : `${roundCheckedBaggageMassKg(bagStats.mean).toFixed(1)} kg (Prov.)`
                      : 'N/A'}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#64748B]">AMC2 nearest 0.5 kg</div>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">Median Weight</div>
                  <div className="mt-1 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
                    {fmtKg(bagStats.median)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">Std Deviation</div>
                  <div className="mt-1 font-mono text-xl font-bold text-[#172B3A] tabular-nums">
                    {fmtKg(bagStats.stdDev)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <div className="text-xs text-[#64748B]">{confidenceLevel}% CI</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#172B3A] tabular-nums">
                    {bagStats.confidenceInterval.lowerBound !== null &&
                    bagStats.confidenceInterval.upperBound !== null
                      ? `${bagStats.confidenceInterval.lowerBound.toFixed(2)}–${bagStats.confidenceInterval.upperBound.toFixed(2)} kg`
                      : 'N/A'}
                  </div>
                </div>
              </div>

              {bagSurveyScope === 'active' && sufficiency && (
                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#334155]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#10243A]">
                      Checked-Baggage Rounding &amp; Regulatory Provenance
                    </span>
                    <StatusLabel status={sufficiency.baggageSufficiency.status} />
                  </div>
                  <div className="mt-1.5 grid gap-2 sm:grid-cols-3 text-[11px]">
                    <div>
                      <span className="text-[#64748B]">Rounding Methodology:</span>{' '}
                      {sufficiency.baggageSufficiency.roundingMethodology}
                    </div>
                    <div>
                      <span className="text-[#64748B]">Calculation Source:</span>{' '}
                      {sufficiency.baggageSufficiency.calculationSource}
                    </div>
                    <div>
                      <span className="text-[#64748B]">Regulatory Reference:</span>{' '}
                      {sufficiency.baggageSufficiency.regulatoryRef}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid gap-6 lg:grid-cols-12">
                <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-7">
                  <h2 className="mb-3 text-base font-semibold text-[#172B3A]">
                    Checked Baggage Weight Distribution
                  </h2>
                  <WeightHistogramChart stats={bagStats} unitLabel="kg" height={220} />
                </section>

                <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
                  <h2 className="mb-3 text-base font-semibold text-[#172B3A]">
                    Departure vs Arrival Comparison
                  </h2>
                  <div className="space-y-3 text-xs">
                    <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                      <div className="font-semibold text-[#10243A]">Departure Check-In</div>
                      <div className="mt-1.5 flex justify-between font-mono tabular-nums">
                        <span>n = {bagDepStats.n}</span>
                        <span>Mean: {fmtKg(bagDepStats.mean)}</span>
                        <span>SD: {fmtKg(bagDepStats.stdDev)}</span>
                      </div>
                    </div>
                    <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                      <div className="font-semibold text-[#10243A]">Arrival Baggage Claim</div>
                      <div className="mt-1.5 flex justify-between font-mono tabular-nums">
                        <span>n = {bagArrStats.n}</span>
                        <span>Mean: {fmtKg(bagArrStats.mean)}</span>
                        <span>SD: {fmtKg(bagArrStats.stdDev)}</span>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
