import type {
  AircraftApplicabilityResult,
  AircraftCategory,
  AllAdultRatioAssessment,
  AllAdultRatioConfig,
  AnalysisPopulation,
  BaggageMeasurement,
  BaggageSufficiencyResult,
  BaggageSufficiencyStatus,
  CategoryBreakdownRow,
  ClusterAssessment,
  ConfidenceIntervalResult,
  DataQualitySummary,
  Direction,
  EasaRelativeAccuracyResult,
  FlightRatioDistribution,
  FlightRatioEvidenceRow,
  MeasurementEligibilityResult,
  MethodologyConfig,
  PassengerMeasurement,
  RatioEvidenceSourceKind,
  RepresentativenessReviewState,
  RevisedStandardMassEligibilityReport,
  RouteComparisonRow,
  SamplingPlan,
  SamplingProbabilityDisclosure,
  SamplingSelectionMethod,
  Season,
  StandardMassCategoryEligibility,
  StatisticalAnalysis,
  StatisticalSufficiencyOutcome,
  Survey,
} from '../types/domain';
import {
  getPopulationLabel,
  isAdultPassengerCategory,
  matchesAnalysisPopulation,
} from './eligibility';
import {
  computeCategorySufficiency,
  EASA_REGULATORY_CONSTANTS,
  evaluateAircraftSeatApplicability,
  evaluateSamplingPlan,
  roundCheckedBaggageMassKg,
  roundStandardPassengerMassKg,
  type CategorySufficiencyBreakdown,
} from './sampling';

/**
 * Computes two-sided Student's t critical value for confidenceLevel in {90, 95, 98, 99}
 * using exact small-df values and Cornish-Fisher expansion for larger df.
 */
export function getTCritical(df: number, confidenceLevel: 90 | 95 | 98 | 99): number {
  if (df <= 0) return 0;

  const zMap: Record<number, number> = {
    90: 1.6448536269514722,
    95: 1.959963984540054,
    98: 2.3263478740408408,
    99: 2.5758293035489004,
  };

  // Exact common small-df table for precision at df 1..10
  const smallDfTable: Record<number, Record<number, number>> = {
    90: { 1: 6.314, 2: 2.920, 3: 2.353, 4: 2.132, 5: 2.015, 6: 1.943, 7: 1.895, 8: 1.860, 9: 1.833, 10: 1.812 },
    95: { 1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228 },
    98: { 1: 31.821, 2: 6.965, 3: 4.541, 4: 3.747, 5: 3.365, 6: 3.143, 7: 2.998, 8: 2.896, 9: 2.821, 10: 2.764 },
    99: { 1: 63.657, 2: 9.925, 3: 5.841, 4: 4.604, 5: 4.032, 6: 3.707, 7: 3.499, 8: 3.355, 9: 3.250, 10: 3.169 },
  };

  if (df <= 10 && smallDfTable[confidenceLevel]?.[df]) {
    return smallDfTable[confidenceLevel][df];
  }

  const z = zMap[confidenceLevel] ?? 1.959964;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const z9 = z7 * z2;

  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;

  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df) + g4 / (df * df * df * df);
}

function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

export interface ClusterObservationRow {
  id?: string;
  flightId?: string;
  flightNumber?: string;
  date?: string;
  flightDate?: string;
  routeCode?: string;
  direction?: string;
}

export function getCanonicalFlightInstanceKey(row: ClusterObservationRow): {
  key: string | null;
  hasFlightIdentifier: boolean;
  hasDate: boolean;
  flightLabel: string | null;
} {
  const flightPart = (row.flightId || row.flightNumber || '').trim();
  const datePart = (row.date || row.flightDate || '').trim();
  const routePart = (row.routeCode || '').trim();
  const dirPart = (row.direction || '').trim();

  if (!flightPart) {
    return {
      key: null,
      hasFlightIdentifier: false,
      hasDate: Boolean(datePart),
      flightLabel: null,
    };
  }

  const key = computeFlightInstanceId({
    flightId: row.flightId,
    flightNumber: row.flightNumber,
    date: datePart,
    routeCode: routePart,
    direction: dirPart,
  });

  const detailParts = [datePart || 'no-date', routePart || 'no-route', dirPart || 'no-dir'];
  return {
    key,
    hasFlightIdentifier: true,
    hasDate: Boolean(datePart),
    flightLabel: `${flightPart} (${detailParts.join(' · ')})`,
  };
}

export function countDistinctFlightInstances(rows: ClusterObservationRow[]): {
  distinctFlightCount: number;
  missingFlightIdentifierCount: number;
  missingFlightDateCount: number;
} {
  const keys = new Set<string>();
  let missingFlightIdentifierCount = 0;
  let missingFlightDateCount = 0;
  for (const row of rows) {
    const resolved = getCanonicalFlightInstanceKey(row);
    if (!resolved.hasFlightIdentifier || !resolved.key) {
      missingFlightIdentifierCount++;
      continue;
    }
    if (!resolved.hasDate) {
      missingFlightDateCount++;
    }
    keys.add(resolved.key);
  }
  return {
    distinctFlightCount: keys.size,
    missingFlightIdentifierCount,
    missingFlightDateCount,
  };
}

export function buildClusterAssessment(
  rows: ClusterObservationRow[],
  fallbackDistinctFlights?: number
): ClusterAssessment {
  const observationCount = rows.length;
  if (observationCount === 0) {
    return {
      distinctFlightCount: fallbackDistinctFlights ?? 0,
      observationCount: 0,
      missingFlightIdentifierCount: 0,
      missingFlightDateCount: 0,
      meanObservationsPerFlight: 0,
      maxFlightSharePct: 0,
      maxFlightNumber: null,
      maxFlightInstanceId: null,
      flightInstanceKeyFormat: 'date::flightIdOrNumber::routeCode::direction',
      concentrationLevel: 'None',
      inferenceMethod: 'Unadjusted (assumes independent observations)',
      clusterAdjustedComputed: false,
      limitations: ['No eligible observations available to assess flight-level clustering.'],
    };
  }

  const byFlight = new Map<string, { count: number; label: string }>();
  let missingFlightIdentifierCount = 0;
  let missingFlightDateCount = 0;

  for (const r of rows) {
    const resolved = getCanonicalFlightInstanceKey(r);
    if (!resolved.hasFlightIdentifier || !resolved.key) {
      missingFlightIdentifierCount++;
      continue;
    }
    if (!resolved.hasDate) {
      missingFlightDateCount++;
    }
    const existing = byFlight.get(resolved.key) || {
      count: 0,
      label: resolved.flightLabel || resolved.key,
    };
    existing.count += 1;
    byFlight.set(resolved.key, existing);
  }

  const distinctFlightCount =
    byFlight.size > 0
      ? byFlight.size
      : missingFlightIdentifierCount > 0
      ? 0
      : fallbackDistinctFlights ?? 0;

  let maxFlightInstanceId: string | null = null;
  let maxFlightNumber: string | null = null;
  let maxFlightCount = 0;
  for (const [key, entry] of byFlight.entries()) {
    if (entry.count > maxFlightCount) {
      maxFlightCount = entry.count;
      maxFlightInstanceId = key;
      maxFlightNumber = entry.label;
    }
  }

  const maxFlightSharePct =
    observationCount > 0 && maxFlightCount > 0 ? (maxFlightCount / observationCount) * 100 : 0;
  const identifiableCount = Math.max(0, observationCount - missingFlightIdentifierCount);
  const meanObservationsPerFlight =
    distinctFlightCount > 0 ? identifiableCount / distinctFlightCount : identifiableCount;

  let concentrationLevel: ClusterAssessment['concentrationLevel'] = 'Low';
  if (distinctFlightCount === 0) {
    concentrationLevel = 'None';
  } else if (distinctFlightCount === 1) {
    concentrationLevel = 'Single Flight';
  } else if (maxFlightSharePct >= 40 || (distinctFlightCount < 5 && observationCount >= 30)) {
    concentrationLevel = 'High';
  } else if (maxFlightSharePct >= 20 || distinctFlightCount < 10) {
    concentrationLevel = 'Moderate';
  }

  const limitations: string[] = [
    'Standard error (SE = SD / √n) and Student’s t confidence interval are UNADJUSTED and assume independent observations; no cluster-adjusted confidence interval has been computed.',
  ];
  if (distinctFlightCount === 0 && missingFlightIdentifierCount > 0) {
    limitations.push(
      `All ${missingFlightIdentifierCount} observation(s) lack a flight identifier and were NOT merged into an artificial shared flight; flight-level clustering cannot be established.`
    );
  } else if (distinctFlightCount === 1 && observationCount > 1) {
    limitations.push(
      `All ${identifiableCount} flight-identified observation(s) originate from a single flight instance${maxFlightNumber ? ` (${maxFlightNumber})` : ''}; flight-level clustering prevents claiming general fleet representativeness from sample size alone.`
    );
  } else if (concentrationLevel === 'High') {
    limitations.push(
      `High flight concentration detected across ${distinctFlightCount} distinct flight instances${maxFlightNumber ? ` (${maxFlightNumber} holds ${maxFlightSharePct.toFixed(1)}% of observations)` : ''}.`
    );
  } else if (identifiableCount > distinctFlightCount && distinctFlightCount > 0) {
    limitations.push(
      `${identifiableCount} flight-identified observations span ${distinctFlightCount} distinct flight instances (avg ${meanObservationsPerFlight.toFixed(1)} obs/flight); intra-flight correlation should be reviewed externally.`
    );
  }
  if (missingFlightIdentifierCount > 0 && distinctFlightCount > 0) {
    limitations.push(
      `${missingFlightIdentifierCount} observation(s) lack a flight identifier and are tracked separately without collapsing into a shared flight.`
    );
  }
  if (missingFlightDateCount > 0) {
    limitations.push(
      `${missingFlightDateCount} observation(s) lack a flight date; date-level separation could not be verified for those rows.`
    );
  }

  return {
    distinctFlightCount,
    observationCount,
    missingFlightIdentifierCount,
    missingFlightDateCount,
    meanObservationsPerFlight,
    maxFlightSharePct,
    maxFlightNumber,
    maxFlightInstanceId,
    flightInstanceKeyFormat: 'date::flightIdOrNumber::routeCode::direction',
    concentrationLevel,
    inferenceMethod: 'Unadjusted (assumes independent observations)',
    clusterAdjustedComputed: false,
    limitations,
  };
}

export function assessSamplingProbabilityDisclosure(
  measurements: PassengerMeasurement[]
): SamplingProbabilityDisclosure {
  const byMethod: Record<SamplingSelectionMethod, number> = {
    simple_random: 0,
    systematic_interval: 0,
    stratified: 0,
    convenience: 0,
    all_passengers: 0,
    unknown: 0,
  };
  let knownProbabilityCount = 0;
  let unavailableProbabilityCount = 0;

  for (const m of measurements) {
    const method: SamplingSelectionMethod = m.selectionMethod || 'unknown';
    byMethod[method] = (byMethod[method] || 0) + 1;
    if (
      typeof m.selectionProbability === 'number' &&
      Number.isFinite(m.selectionProbability) &&
      m.selectionProbability > 0 &&
      m.selectionProbability <= 1
    ) {
      knownProbabilityCount++;
    } else {
      unavailableProbabilityCount++;
    }
  }

  const classifiedAsSimpleRandom =
    measurements.length > 0 &&
    byMethod.simple_random === measurements.length &&
    unavailableProbabilityCount === 0;

  let disclosureNote = '';
  if (measurements.length === 0) {
    disclosureNote = 'No measurements available to assess inclusion probabilities.';
  } else if (classifiedAsSimpleRandom) {
    disclosureNote =
      'All measurements record simple random selection with known inclusion probabilities.';
  } else if (knownProbabilityCount === 0) {
    disclosureNote =
      'Selection/inclusion probabilities are unavailable for this dataset. Observations are NOT classified as a simple random sample and no probability weights are applied.';
  } else {
    disclosureNote = `Inclusion probabilities are recorded for ${knownProbabilityCount} of ${measurements.length} observation(s); ${unavailableProbabilityCount} observation(s) have unavailable probability metadata. No unvalidated statistical weights are applied.`;
  }

  return {
    knownProbabilityCount,
    unavailableProbabilityCount,
    byMethod,
    classifiedAsSimpleRandom,
    disclosureNote,
  };
}

export function computeStatisticsFromValues(
  values: number[],
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  flightClusterCount = 0,
  binWidth = 5,
  clusterRows?: ClusterObservationRow[]
): StatisticalAnalysis {
  const clean = values.filter((v) => Number.isFinite(v) && v > 0);
  const n = clean.length;

  if (n === 0) {
    return {
      n: 0,
      mean: null,
      median: null,
      mode: null,
      min: null,
      max: null,
      range: null,
      stdDev: null,
      variance: null,
      standardError: null,
      cvPct: null,
      q1: null,
      q3: null,
      iqr: null,
      lowerWhisker: null,
      upperWhisker: null,
      outliers: [],
      confidenceInterval: {
        n: 0,
        mean: null,
        stdDev: null,
        standardError: null,
        confidenceLevel,
        tCritical: null,
        marginOfError: null,
        relativeMarginOfErrorPct: null,
        lowerBound: null,
        upperBound: null,
        clusterWarning: false,
        flightClusterCount: 0,
      },
      histogramBins: [],
    };
  }

  const sorted = [...clean].sort((a, b) => a - b);
  const sum = clean.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const median = quantileSorted(sorted, 0.5);
  const min = sorted[0];
  const max = sorted[n - 1];
  const range = max - min;

  // Mode rounded to nearest 0.5 kg when meaningful (count >= 2)
  const freq = new Map<number, number>();
  let bestVal: number | null = null;
  let bestCount = 0;
  for (const val of clean) {
    const rounded = Math.round(val * 2) / 2;
    const c = (freq.get(rounded) || 0) + 1;
    freq.set(rounded, c);
    if (c > bestCount) {
      bestCount = c;
      bestVal = rounded;
    }
  }
  const mode = bestCount >= 2 ? bestVal : null;

  const q1 = quantileSorted(sorted, 0.25);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const nonOutliers = sorted.filter((v) => v >= lowerFence && v <= upperFence);
  const lowerWhisker = nonOutliers.length > 0 ? nonOutliers[0] : min;
  const upperWhisker = nonOutliers.length > 0 ? nonOutliers[nonOutliers.length - 1] : max;
  // Detect statistical outliers without removing them from analysis
  const outliers = n >= 4 ? sorted.filter((v) => v < lowerFence || v > upperFence) : [];

  // Variance / SD / CI require n >= 2; return null when n === 1
  const variance =
    n > 1
      ? clean.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (n - 1)
      : null;
  const stdDev = variance !== null ? Math.sqrt(variance) : null;
  const standardError = stdDev !== null ? stdDev / Math.sqrt(n) : null;
  const cvPct = stdDev !== null && mean > 0 ? (stdDev / mean) * 100 : null;

  const tCritical = n > 1 ? getTCritical(n - 1, confidenceLevel) : null;
  const marginOfError =
    tCritical !== null && standardError !== null ? tCritical * standardError : null;
  const relativeMarginOfErrorPct =
    marginOfError !== null && mean > 0 ? (marginOfError / mean) * 100 : null;

  const clusterAssessment: ClusterAssessment = clusterRows
    ? buildClusterAssessment(clusterRows, flightClusterCount)
    : {
        distinctFlightCount: flightClusterCount,
        observationCount: n,
        missingFlightIdentifierCount: 0,
        missingFlightDateCount: 0,
        meanObservationsPerFlight:
          flightClusterCount > 0 ? n / flightClusterCount : n,
        maxFlightSharePct: 0,
        maxFlightNumber: null,
        maxFlightInstanceId: null,
        flightInstanceKeyFormat: 'date::flightIdOrNumber::routeCode::direction',
        concentrationLevel:
          flightClusterCount === 0
            ? 'None'
            : flightClusterCount === 1
            ? 'Single Flight'
            : flightClusterCount < 10
            ? 'Moderate'
            : 'Low',
        inferenceMethod: 'Unadjusted (assumes independent observations)',
        clusterAdjustedComputed: false,
        limitations: [
          'Standard error (SE = SD / √n) and Student’s t confidence interval are UNADJUSTED and assume independent observations; no cluster-adjusted confidence interval has been computed.',
          'Row-level flight-instance metadata was not supplied to computeStatisticsFromValues(); only aggregate count was provided.',
        ],
      };

  const effectiveFlightClusterCount = clusterRows
    ? clusterAssessment.distinctFlightCount
    : flightClusterCount;

  const confidenceInterval: ConfidenceIntervalResult = {
    n,
    mean,
    stdDev,
    standardError,
    confidenceLevel,
    tCritical,
    marginOfError,
    relativeMarginOfErrorPct,
    lowerBound: marginOfError !== null ? mean - marginOfError : null,
    upperBound: marginOfError !== null ? mean + marginOfError : null,
    clusterWarning: effectiveFlightClusterCount > 0 && n > effectiveFlightClusterCount,
    flightClusterCount: effectiveFlightClusterCount,
    clusterAssessment,
  };

  // Histogram bins
  const safeBinWidth = Math.max(1, binWidth);
  const startEdge = Math.floor(min / safeBinWidth) * safeBinWidth;
  const endEdge = Math.max(
    startEdge + safeBinWidth,
    Math.ceil((max + 0.0001) / safeBinWidth) * safeBinWidth
  );
  const binCount = Math.max(1, Math.round((endEdge - startEdge) / safeBinWidth));

  const counts = new Array(binCount).fill(0);
  for (const v of sorted) {
    let idx = Math.floor((v - startEdge) / safeBinWidth);
    if (idx < 0) idx = 0;
    if (idx >= binCount) idx = binCount - 1;
    counts[idx] += 1;
  }

  let running = 0;
  const histogramBins = counts.map((count, idx) => {
    const bMin = startEdge + idx * safeBinWidth;
    const bMax = bMin + safeBinWidth;
    running += count;
    return {
      label: `${bMin}–${bMax}`,
      min: bMin,
      max: bMax,
      count,
      density: n > 0 ? count / (n * safeBinWidth) : 0,
      cumulativePct: n > 0 ? (running / n) * 100 : 0,
    };
  });

  return {
    n,
    mean,
    median,
    mode,
    min,
    max,
    range,
    stdDev,
    variance,
    standardError,
    cvPct,
    q1,
    q3,
    iqr,
    lowerWhisker,
    upperWhisker,
    outliers,
    confidenceInterval,
    histogramBins,
  };
}

export interface AnalyzePassengerOptions {
  eligibilityMap?: Map<string, MeasurementEligibilityResult>;
  population?: AnalysisPopulation;
  basis?: 'survey' | 'descriptive';
  excludeMeasurementIds?: Set<string>;
}

export function filterEligiblePassengerRows(
  measurements: PassengerMeasurement[],
  options: AnalyzePassengerOptions = {}
): PassengerMeasurement[] {
  const { eligibilityMap, population, basis = 'survey', excludeMeasurementIds } = options;

  return measurements.filter((m) => {
    if (excludeMeasurementIds?.has(m.id)) return false;
    if (eligibilityMap) {
      const res = eligibilityMap.get(m.id);
      if (!res) return false;
      const baseOk = basis === 'survey' ? res.surveyEligible : res.descriptiveEligible;
      if (!baseOk) return false;
    } else {
      if (m.isExcluded || !Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) {
        return false;
      }
    }
    if (population) {
      return matchesAnalysisPopulation(m.passengerCategory, population);
    }
    return true;
  });
}

export function analyzePassengerMeasurements(
  measurements: PassengerMeasurement[],
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  binWidth = 5,
  options: AnalyzePassengerOptions = {}
): StatisticalAnalysis {
  const eligible = filterEligiblePassengerRows(measurements, options);
  const flightInfo = countDistinctFlightInstances(eligible);
  return computeStatisticsFromValues(
    eligible.map((m) => m.measuredMassKg),
    confidenceLevel,
    flightInfo.distinctFlightCount,
    binWidth,
    eligible
  );
}

export function analyzeBaggageMeasurements(
  measurements: BaggageMeasurement[],
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  binWidth = 3
): StatisticalAnalysis {
  const valid = measurements.filter(
    (m) => !m.isExcluded && Number.isFinite(m.weightKg) && m.weightKg > 0
  );
  const flightInfo = countDistinctFlightInstances(valid);
  return computeStatisticsFromValues(
    valid.map((m) => m.weightKg),
    confidenceLevel,
    flightInfo.distinctFlightCount,
    binWidth,
    valid
  );
}

export function computeCategoryBreakdown(
  measurements: PassengerMeasurement[],
  eligibilityMap: Map<string, MeasurementEligibilityResult> | undefined,
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  basis: 'survey' | 'descriptive' = 'survey'
): CategoryBreakdownRow[] {
  const populations: { key: AnalysisPopulation; label: string }[] = [
    { key: 'all_adults', label: 'All adults' },
    { key: 'male', label: 'Male adults' },
    { key: 'female', label: 'Female adults' },
    { key: 'children', label: 'Children' },
    { key: 'infants', label: 'Infants' },
  ];

  return populations.map(({ key, label }) => {
    const stats = analyzePassengerMeasurements(measurements, confidenceLevel, 5, {
      eligibilityMap,
      population: key,
      basis,
    });
    return {
      population: key,
      label,
      n: stats.n,
      mean: stats.mean,
      stdDev: stats.stdDev,
      ciLower: stats.confidenceInterval.lowerBound,
      ciUpper: stats.confidenceInterval.upperBound,
    };
  });
}

export interface OutlierSensitivityResult {
  baseline: StatisticalAnalysis;
  excludingOutliers: StatisticalAnalysis;
  outlierRecords: {
    id: string;
    flightNumber: string;
    date: string;
    direction: Direction;
    passengerCategory: string;
    measuredMassKg: number;
  }[];
  meanDeltaKg: number | null;
}

export function computeOutlierSensitivity(
  measurements: PassengerMeasurement[],
  eligibilityMap: Map<string, MeasurementEligibilityResult> | undefined,
  population: AnalysisPopulation,
  confidenceLevel: 90 | 95 | 98 | 99,
  basis: 'survey' | 'descriptive',
  excludedOutlierIds?: Set<string>
): OutlierSensitivityResult {
  const eligible = filterEligiblePassengerRows(measurements, {
    eligibilityMap,
    population,
    basis,
  });
  const baseFlightInfo = countDistinctFlightInstances(eligible);
  const baseline = computeStatisticsFromValues(
    eligible.map((m) => m.measuredMassKg),
    confidenceLevel,
    baseFlightInfo.distinctFlightCount,
    5,
    eligible
  );

  const outlierRecords: OutlierSensitivityResult['outlierRecords'] = [];
  if (baseline.q1 !== null && baseline.q3 !== null && baseline.iqr !== null && eligible.length >= 4) {
    const lowFence = baseline.q1 - 1.5 * baseline.iqr;
    const highFence = baseline.q3 + 1.5 * baseline.iqr;
    for (const m of eligible) {
      if (m.measuredMassKg < lowFence || m.measuredMassKg > highFence) {
        outlierRecords.push({
          id: m.id,
          flightNumber: m.flightNumber,
          date: m.date,
          direction: m.direction,
          passengerCategory: m.passengerCategory,
          measuredMassKg: m.measuredMassKg,
        });
      }
    }
  }

  const idsToExclude =
    excludedOutlierIds && excludedOutlierIds.size > 0
      ? excludedOutlierIds
      : new Set(outlierRecords.map((r) => r.id));

  const withoutOutliers = eligible.filter((m) => !idsToExclude.has(m.id));
  const withoutFlightInfo = countDistinctFlightInstances(withoutOutliers);
  const excludingOutliers = computeStatisticsFromValues(
    withoutOutliers.map((m) => m.measuredMassKg),
    confidenceLevel,
    withoutFlightInfo.distinctFlightCount,
    5,
    withoutOutliers
  );

  const meanDeltaKg =
    baseline.mean !== null && excludingOutliers.mean !== null
      ? excludingOutliers.mean - baseline.mean
      : null;

  return {
    baseline,
    excludingOutliers,
    outlierRecords,
    meanDeltaKg,
  };
}

export interface CompareCohortsOptions {
  eligibilityBySurvey?: Record<string, Map<string, MeasurementEligibilityResult>>;
  population?: AnalysisPopulation;
  basis?: 'survey' | 'descriptive';
  selectedSurveyIds?: string[];
  selectedRoutes?: string[];
  directionFilter?: 'ALL' | Direction;
  confidenceLevel?: 90 | 95 | 98 | 99;
}

export function compareSurveyCohorts(
  surveys: Survey[],
  measurements: PassengerMeasurement[],
  samplingPlans: Record<string, SamplingPlan>,
  methodology: MethodologyConfig,
  options: CompareCohortsOptions = {}
): { rows: RouteComparisonRow[]; warnings: string[] } {
  const {
    eligibilityBySurvey,
    population = 'all_adults',
    basis = 'survey',
    selectedSurveyIds,
    selectedRoutes,
    directionFilter = 'ALL',
    confidenceLevel = 95,
  } = options;

  const surveyMap = new Map(surveys.map((s) => [s.id, s]));
  const populationLabel = getPopulationLabel(population);

  // Group strictly by (surveyId, routeCode) cohort so unrelated surveys are NEVER pooled
  const byCohort = new Map<string, { surveyId: string; routeCode: string; items: PassengerMeasurement[] }>();

  for (const m of measurements) {
    if (selectedSurveyIds && selectedSurveyIds.length > 0 && !selectedSurveyIds.includes(m.surveyId)) {
      continue;
    }
    const routeCode = m.routeCode || 'Unassigned';
    if (selectedRoutes && selectedRoutes.length > 0 && !selectedRoutes.includes(routeCode)) {
      continue;
    }
    if (directionFilter !== 'ALL' && m.direction !== directionFilter) {
      continue;
    }

    const surveyEligMap = eligibilityBySurvey?.[m.surveyId];
    if (surveyEligMap) {
      const res = surveyEligMap.get(m.id);
      if (!res) continue;
      const baseOk = basis === 'survey' ? res.surveyEligible : res.descriptiveEligible;
      if (!baseOk) continue;
    } else if (m.isExcluded || !Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) {
      continue;
    }

    if (!matchesAnalysisPopulation(m.passengerCategory, population)) {
      continue;
    }

    const cohortKey = `${m.surveyId}::${routeCode}`;
    const existing = byCohort.get(cohortKey) || {
      surveyId: m.surveyId,
      routeCode,
      items: [],
    };
    existing.items.push(m);
    byCohort.set(cohortKey, existing);
  }

  const rows: RouteComparisonRow[] = [];
  const cohortSurveysUsed: Survey[] = [];

  for (const [cohortKey, group] of byCohort.entries()) {
    const survey = surveyMap.get(group.surveyId);
    if (survey) cohortSurveysUsed.push(survey);

    const plan = samplingPlans[group.surveyId];
    const effectiveMethodology = survey?.methodologySnapshot || methodology;
    const targetSample = plan
      ? evaluateSamplingPlan(plan, effectiveMethodology).finalRequiredSample
      : effectiveMethodology.largeAircraftMinSample;

    const cohortFlightInfo = countDistinctFlightInstances(group.items);
    const stats = computeStatisticsFromValues(
      group.items.map((i) => i.measuredMassKg),
      confidenceLevel,
      cohortFlightInfo.distinctFlightCount,
      5,
      group.items
    );

    rows.push({
      cohortKey,
      surveyId: group.surveyId,
      surveyReference: survey?.referenceId || group.surveyId,
      surveyName: survey?.name || 'Unregistered Survey Cohort',
      organisation: survey?.organisation || 'Unknown Organisation',
      routeCode: group.routeCode,
      aircraftType: survey?.aircraftType || group.items[0]?.aircraftType || 'Unknown',
      cabinConfiguration: survey?.cabinConfiguration || 'Not specified',
      seatingCapacity: survey?.seatingCapacity || 0,
      period: survey ? `${survey.startDate} to ${survey.endDate}` : 'Unspecified',
      seasons: Array.from(new Set(group.items.map((i) => i.season))).sort(),
      directions: Array.from(new Set(group.items.map((i) => i.direction))).sort(),
      method: survey?.primaryMethod || 'Unspecified',
      population,
      populationLabel,
      methodologyVersion: survey?.methodologyVersion || effectiveMethodology.version,
      n: stats.n,
      mean: stats.mean,
      stdDev: stats.stdDev,
      ciLower: stats.confidenceInterval.lowerBound,
      ciUpper: stats.confidenceInterval.upperBound,
      relMarginPct: stats.confidenceInterval.relativeMarginOfErrorPct,
      targetSample,
      coveragePct: targetSample > 0 ? Math.min(100, (stats.n / targetSample) * 100) : 0,
    });
  }

  rows.sort((a, b) => {
    const rCmp = a.routeCode.localeCompare(b.routeCode);
    return rCmp !== 0 ? rCmp : a.surveyReference.localeCompare(b.surveyReference);
  });

  const warnings: string[] = [];
  if (rows.length >= 2) {
    const aircraftTypes = new Set(rows.map((r) => r.aircraftType));
    if (aircraftTypes.size > 1) {
      warnings.push(
        `Aircraft types differ across compared cohorts (${Array.from(aircraftTypes).join(', ')}); cabin mix and operational loads may not be directly comparable.`
      );
    }

    const cabinConfigs = new Set(rows.map((r) => `${r.seatingCapacity} seats / ${r.cabinConfiguration}`));
    if (cabinConfigs.size > 1) {
      warnings.push(
        'Seating configurations differ across cohorts; seat class mix (Business/Economy) can influence average passenger weight.'
      );
    }

    const periods = new Set(rows.map((r) => r.period));
    if (periods.size > 1) {
      warnings.push(
        `Survey operating periods differ across cohorts (${Array.from(periods).join(' vs ')}).`
      );
    }

    const seasonSets = new Set(rows.map((r) => r.seasons.join(',')));
    if (seasonSets.size > 1) {
      warnings.push(
        'Compared cohorts were surveyed in different operating seasons; seasonal clothing and travel patterns may account for observed differences.'
      );
    }

    const methods = new Set(rows.map((r) => r.method));
    if (methods.size > 1) {
      warnings.push(
        `Measurement methods differ across cohorts (${Array.from(methods).join(' vs ')}).`
      );
    }

    const calRequirements = new Set(
      cohortSurveysUsed.map((s) => String(s.requireVerifiedCalibration ?? true))
    );
    if (calRequirements.size > 1) {
      warnings.push(
        'Calibration verification protocol differs across compared surveys.'
      );
    }

    const incompleteDirection = rows.filter((r) => r.directions.length < 2);
    if (incompleteDirection.length > 0) {
      warnings.push(
        `Cohort(s) ${incompleteDirection.map((r) => `${r.surveyReference}/${r.routeCode}`).join(', ')} only include one flight direction (${incompleteDirection.map((r) => r.directions.join('/')).join(', ')}).`
      );
    }

    const counts = rows.map((r) => r.n);
    const maxN = Math.max(...counts);
    const minN = Math.min(...counts);
    if (minN > 0 && maxN > minN * 2) {
      warnings.push(
        `Sample sizes differ substantially across compared cohorts (from ${minN} to ${maxN} eligible observations).`
      );
    }
    if (minN < 30) {
      warnings.push(
        `At least one cohort has a small sample size (n = ${minN}); confidence bounds remain wide.`
      );
    }
  }

  warnings.push(
    'Observed differences between route or survey cohorts do not by themselves establish suitability for route-specific standard passenger masses; regulatory eligibility, operational stability, and representativeness must be evaluated.'
  );

  return { rows, warnings };
}

/**
 * Backward-compatible wrapper delegating strictly to cohort-isolated compareSurveyCohorts.
 */
export function compareRoutes(
  surveys: Survey[],
  measurements: PassengerMeasurement[],
  samplingPlans: Record<string, SamplingPlan>,
  methodology: MethodologyConfig,
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  eligibilityBySurvey?: Record<string, Map<string, MeasurementEligibilityResult>>,
  population: AnalysisPopulation = 'all_adults',
  basis: 'survey' | 'descriptive' = 'survey'
): { rows: RouteComparisonRow[]; warnings: string[] } {
  return compareSurveyCohorts(surveys, measurements, samplingPlans, methodology, {
    eligibilityBySurvey,
    population,
    basis,
    confidenceLevel,
  });
}

export function compareByDirection(
  measurements: PassengerMeasurement[],
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  options: AnalyzePassengerOptions = {}
): Record<Direction, StatisticalAnalysis & { maleSharePct: number; femaleSharePct: number }> {
  const eligible = filterEligiblePassengerRows(measurements, options);
  return (['Outbound', 'Inbound'] as Direction[]).reduce((acc, dir) => {
    const subset = eligible.filter((m) => m.direction === dir);
    const dirFlightInfo = countDistinctFlightInstances(subset);
    const stats = computeStatisticsFromValues(
      subset.map((m) => m.measuredMassKg),
      confidenceLevel,
      dirFlightInfo.distinctFlightCount,
      5,
      subset
    );
    const maleSharePct =
      subset.length > 0
        ? (subset.filter((m) => m.passengerCategory === 'Male').length / subset.length) * 100
        : 0;
    const femaleSharePct =
      subset.length > 0
        ? (subset.filter((m) => m.passengerCategory === 'Female').length / subset.length) * 100
        : 0;
    acc[dir] = { ...stats, maleSharePct, femaleSharePct };
    return acc;
  }, {} as Record<Direction, StatisticalAnalysis & { maleSharePct: number; femaleSharePct: number }>);
}

export function compareBySeason(
  measurements: PassengerMeasurement[],
  confidenceLevel: 90 | 95 | 98 | 99 = 95,
  options: AnalyzePassengerOptions = {}
): Record<Season, StatisticalAnalysis> {
  const eligible = filterEligiblePassengerRows(measurements, options);
  const seasons: Season[] = ['Winter', 'Spring', 'Summer', 'Autumn'];
  return seasons.reduce((acc, season) => {
    const subset = eligible.filter((m) => m.season === season);
    const seasonFlightInfo = countDistinctFlightInstances(subset);
    acc[season] = computeStatisticsFromValues(
      subset.map((m) => m.measuredMassKg),
      confidenceLevel,
      seasonFlightInfo.distinctFlightCount,
      5,
      subset
    );
    return acc;
  }, {} as Record<Season, StatisticalAnalysis>);
}

/**
 * EASA GM2 CAT.POL.MAB.100(e) achieved relative accuracy formula:
 *   er = (1.96 × sampleStandardDeviation × 100) / (sqrt(n) × sampleMean)
 * Used strictly for EASA regulatory sample-sufficiency evaluation, distinct from
 * Student's t descriptive confidence intervals.
 */
export function computeEasaGm2RelativeAccuracy(
  values: number[],
  targetRelativeAccuracyPct: number = EASA_REGULATORY_CONSTANTS.allAdultRelativeAccuracy * 100
): EasaRelativeAccuracyResult {
  const clean = values.filter((v) => Number.isFinite(v) && v > 0);
  const n = clean.length;
  const clusterLimitationNote =
    'Unadjusted flight-cluster limitation: GM2 er treats passenger observations as independent (SE = s / √n); intra-flight clustering is not mathematically adjusted.';

  if (n < 2) {
    return {
      formula: 'er = (1.96 × s × 100) / (√n × mean)',
      zCritical: 1.96,
      n,
      mean: n === 1 ? clean[0] : null,
      stdDev: null,
      achievedRelativeAccuracyPct: null,
      targetRelativeAccuracyPct,
      thresholdMet: false,
      basisLabel: 'EASA GM2 CAT.POL.MAB.100(e) Normal Approximation (z = 1.96)',
      clusterLimitationNote,
    };
  }

  const mean = clean.reduce((sum, v) => sum + v, 0) / n;
  const variance = clean.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / (n - 1);
  const stdDev = Math.sqrt(variance);
  const achievedRelativeAccuracyPct =
    mean > 0 ? (1.96 * stdDev * 100) / (Math.sqrt(n) * mean) : null;

  return {
    formula: 'er = (1.96 × s × 100) / (√n × mean)',
    zCritical: 1.96,
    n,
    mean,
    stdDev,
    achievedRelativeAccuracyPct,
    targetRelativeAccuracyPct,
    thresholdMet:
      achievedRelativeAccuracyPct !== null &&
      achievedRelativeAccuracyPct <= targetRelativeAccuracyPct + 1e-9,
    basisLabel: 'EASA GM2 CAT.POL.MAB.100(e) Normal Approximation (z = 1.96)',
    clusterLimitationNote,
  };
}

/**
 * Generates a unique flight-instance identifier combining date, flight ID/number,
 * route, and direction so the same flight number on different dates is never collapsed.
 */
export function computeFlightInstanceId(m: {
  flightId?: string;
  flightNumber?: string;
  date?: string;
  flightDate?: string;
  routeCode?: string;
  direction?: string;
}): string {
  const datePart = (m.date || m.flightDate || 'unknown-date').trim();
  const idPart = (m.flightId || m.flightNumber || 'unknown-flight').trim();
  const routePart = (m.routeCode || 'unknown-route').trim();
  const dirPart = (m.direction || 'unknown-dir').trim();
  return `${datePart}::${idPart}::${routePart}::${dirPart}`;
}

export function computeRatioWeightedAllAdultMean(params: {
  maleMeanKg: number | null;
  femaleMeanKg: number | null;
  maleSharePct: number;
  femaleSharePct: number;
  pooledAdultMeanKg?: number | null;
  maleSufficient?: boolean;
  femaleSufficient?: boolean;
}): {
  unroundedKg: number | null;
  roundedKg: number | null;
  pooledVsRatioDeltaKg: number | null;
  status: 'Valid' | 'Provisional' | 'Unavailable';
  note: string;
} {
  const {
    maleMeanKg,
    femaleMeanKg,
    maleSharePct,
    femaleSharePct,
    pooledAdultMeanKg = null,
    maleSufficient = false,
    femaleSufficient = false,
  } = params;

  if (
    maleMeanKg === null ||
    femaleMeanKg === null ||
    !Number.isFinite(maleMeanKg) ||
    !Number.isFinite(femaleMeanKg) ||
    maleMeanKg <= 0 ||
    femaleMeanKg <= 0
  ) {
    return {
      unroundedKg: null,
      roundedKg: null,
      pooledVsRatioDeltaKg: null,
      status: 'Unavailable',
      note: 'Ratio-standardised all-adult average is unavailable because eligible Male and/or Female sample means are missing.',
    };
  }

  const shareTotal = maleSharePct + femaleSharePct;
  const wMale = shareTotal > 0 ? maleSharePct / shareTotal : 0.8;
  const wFemale = shareTotal > 0 ? femaleSharePct / shareTotal : 0.2;
  const unroundedKg = wMale * maleMeanKg + wFemale * femaleMeanKg;
  const roundedKg = roundStandardPassengerMassKg(unroundedKg);
  const pooledVsRatioDeltaKg =
    pooledAdultMeanKg !== null && Number.isFinite(pooledAdultMeanKg)
      ? unroundedKg - pooledAdultMeanKg
      : null;

  if (maleSufficient && femaleSufficient) {
    return {
      unroundedKg,
      roundedKg,
      pooledVsRatioDeltaKg,
      status: 'Valid',
      note: `Ratio-standardised average computed from Male (${maleMeanKg.toFixed(2)} kg × ${(wMale * 100).toFixed(1)}%) + Female (${femaleMeanKg.toFixed(2)} kg × ${(wFemale * 100).toFixed(1)}%) = ${unroundedKg.toFixed(3)} kg (rounded ${roundedKg} kg).`,
    };
  }

  return {
    unroundedKg,
    roundedKg,
    pooledVsRatioDeltaKg,
    status: 'Provisional',
    note: `Provisional estimate: Male and/or Female sample count or GM2 ≤2% precision is not yet met. Computed as ${unroundedKg.toFixed(3)} kg (rounded ${roundedKg} kg).`,
  };
}

export const GM3_PERCENTILE_METHODOLOGY =
  'Empirical 84th percentile via linear interpolation quantileSorted(sortedFlightMaleShares, 0.84) with unrounded comparison (appliedMaleSharePct >= p84MalePct - 1e-9).';

export interface FlightRatioDerivationResult {
  distinctFlightCount: number;
  distribution: FlightRatioDistribution | null;
  warnings: string[];
  integrityErrors: string[];
  duplicateFlightInstanceIds: string[];
  incompleteFlightCount: number;
  missingIdentifierFlightCount: number;
  populationMismatchCount: number;
  allRecordsCompleteAndValid: boolean;
  percentileMethodology: string;
}

export function computeAlternativeRatioFromFlights(
  rows: FlightRatioEvidenceRow[]
): FlightRatioDerivationResult {
  const byInstance = new Map<string, { male: number; female: number }>();
  const duplicateIds = new Set<string>();
  const warnings: string[] = [];
  const integrityErrors: string[] = [];
  let incompleteFlightCount = 0;
  let missingIdentifierFlightCount = 0;
  let populationMismatchCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const hasDate = Boolean(row.flightDate?.trim());
    const hasNumber = Boolean(row.flightNumber?.trim());
    const hasRoute = Boolean(row.routeCode?.trim());
    const hasDir = Boolean(row.direction?.trim() && row.direction !== 'Unknown');
    const explicitId = row.flightInstanceId?.trim();

    if (!explicitId || !hasDate || !hasNumber || !hasRoute || !hasDir) {
      missingIdentifierFlightCount++;
    }

    const key =
      explicitId && hasDate && hasNumber
        ? explicitId
        : hasNumber
        ? computeFlightInstanceId({
            flightNumber: row.flightNumber,
            date: row.flightDate,
            routeCode: row.routeCode,
            direction: row.direction,
          })
        : `MISSING-ID-ROW-${i}`;

    if (row.completenessStatus && row.completenessStatus !== 'Complete') {
      incompleteFlightCount++;
    }

    const maleValid =
      typeof row.adultMaleCount === 'number' &&
      Number.isFinite(row.adultMaleCount) &&
      row.adultMaleCount >= 0 &&
      Number.isInteger(row.adultMaleCount);
    const femaleValid =
      typeof row.adultFemaleCount === 'number' &&
      Number.isFinite(row.adultFemaleCount) &&
      row.adultFemaleCount >= 0 &&
      Number.isInteger(row.adultFemaleCount);
    const sexedTotal = (maleValid ? row.adultMaleCount : 0) + (femaleValid ? row.adultFemaleCount : 0);

    if (!maleValid || !femaleValid || sexedTotal <= 0) {
      populationMismatchCount++;
    } else if (
      row.totalAdultCount !== undefined &&
      (!Number.isFinite(row.totalAdultCount) ||
        !Number.isInteger(row.totalAdultCount) ||
        row.totalAdultCount <= 0 ||
        sexedTotal !== row.totalAdultCount)
    ) {
      populationMismatchCount++;
    }

    if (row.checksumSha256 !== undefined && row.checksumSha256.trim() !== '') {
      if (!/^[a-f0-9]{16,64}$/i.test(row.checksumSha256.trim())) {
        integrityErrors.push(
          `Flight ${key} has malformed SHA-256 import checksum '${row.checksumSha256}'.`
        );
      }
    }

    if (byInstance.has(key)) {
      duplicateIds.add(key);
      continue;
    }

    if (hasNumber && maleValid && femaleValid && sexedTotal > 0) {
      byInstance.set(key, { male: row.adultMaleCount, female: row.adultFemaleCount });
    }
  }

  const duplicateFlightInstanceIds = Array.from(duplicateIds);
  if (duplicateFlightInstanceIds.length > 0) {
    const msg = `Duplicate flight-instance ID(s) detected (${duplicateFlightInstanceIds.slice(0, 5).join(', ')}${duplicateFlightInstanceIds.length > 5 ? ', …' : ''}); each flight instance must appear once.`;
    integrityErrors.push(msg);
    warnings.push(msg);
  }
  if (missingIdentifierFlightCount > 0) {
    const msg = `${missingIdentifierFlightCount} flight ratio record(s) are missing required flightInstanceId, date, flightNumber, route, or valid direction.`;
    integrityErrors.push(msg);
    warnings.push(msg);
  }
  if (incompleteFlightCount > 0) {
    const msg = `${incompleteFlightCount} flight ratio record(s) are marked Incomplete or Partial and cannot establish complete-flight ratio evidence.`;
    integrityErrors.push(msg);
    warnings.push(msg);
  }
  if (populationMismatchCount > 0) {
    const msg = `${populationMismatchCount} flight ratio record(s) failed adultMaleCount + adultFemaleCount === totalAdultCount validation.`;
    integrityErrors.push(msg);
    warnings.push(msg);
  }

  const shares: number[] = [];
  for (const agg of byInstance.values()) {
    const total = agg.male + agg.female;
    if (total > 0) {
      shares.push((agg.male / total) * 100);
    }
  }

  if (shares.length === 0) {
    warnings.push(
      'No valid flight-level sexed adult counts available to derive an empirical male-share distribution.'
    );
    return {
      distinctFlightCount: byInstance.size,
      distribution: null,
      warnings,
      integrityErrors,
      duplicateFlightInstanceIds,
      incompleteFlightCount,
      missingIdentifierFlightCount,
      populationMismatchCount,
      allRecordsCompleteAndValid: false,
      percentileMethodology: GM3_PERCENTILE_METHODOLOGY,
    };
  }

  shares.sort((a, b) => a - b);
  const allRecordsCompleteAndValid =
    integrityErrors.length === 0 &&
    duplicateFlightInstanceIds.length === 0 &&
    incompleteFlightCount === 0 &&
    missingIdentifierFlightCount === 0 &&
    populationMismatchCount === 0;

  return {
    distinctFlightCount: shares.length,
    distribution: {
      distinctFlightCount: shares.length,
      minMalePct: shares[0],
      medianMalePct: quantileSorted(shares, 0.5),
      p84MalePct: quantileSorted(shares, 0.84),
      maxMalePct: shares[shares.length - 1],
    },
    warnings,
    integrityErrors,
    duplicateFlightInstanceIds,
    incompleteFlightCount,
    missingIdentifierFlightCount,
    populationMismatchCount,
    allRecordsCompleteAndValid,
    percentileMethodology: GM3_PERCENTILE_METHODOLOGY,
  };
}

function dedupeEligibleAdultValues(
  measurements: PassengerMeasurement[],
  predicate: (m: PassengerMeasurement) => boolean,
  eligibilityMap?: Map<string, MeasurementEligibilityResult>
): number[] {
  const seenIds = new Set<string>();
  const values: number[] = [];
  for (const m of measurements) {
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    if (!predicate(m)) continue;
    if (eligibilityMap) {
      if (!eligibilityMap.get(m.id)?.surveyEligible) continue;
    } else if (m.isExcluded || !Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) {
      continue;
    }
    if (!Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) continue;
    values.push(m.measuredMassKg);
  }
  return values;
}

export function computeMaleEasaGm2Accuracy(
  measurements: PassengerMeasurement[],
  eligibilityMap?: Map<string, MeasurementEligibilityResult>,
  targetRelativeAccuracyPct: number = EASA_REGULATORY_CONSTANTS.genderRelativeAccuracy * 100
): EasaRelativeAccuracyResult {
  const maleValues = dedupeEligibleAdultValues(
    measurements,
    (m) => m.passengerCategory === 'Male',
    eligibilityMap
  );
  return computeEasaGm2RelativeAccuracy(maleValues, targetRelativeAccuracyPct);
}

export function computeFemaleEasaGm2Accuracy(
  measurements: PassengerMeasurement[],
  eligibilityMap?: Map<string, MeasurementEligibilityResult>,
  targetRelativeAccuracyPct: number = EASA_REGULATORY_CONSTANTS.genderRelativeAccuracy * 100
): EasaRelativeAccuracyResult {
  const femaleValues = dedupeEligibleAdultValues(
    measurements,
    (m) => m.passengerCategory === 'Female',
    eligibilityMap
  );
  return computeEasaGm2RelativeAccuracy(femaleValues, targetRelativeAccuracyPct);
}

export function computeBaggageEasaGm2Accuracy(
  baggageMeasurements: BaggageMeasurement[],
  targetRelativeAccuracyPct: number = EASA_REGULATORY_CONSTANTS.baggageRelativeAccuracy * 100
): EasaRelativeAccuracyResult {
  const seenIds = new Set<string>();
  const values: number[] = [];
  for (const b of baggageMeasurements) {
    if (seenIds.has(b.id)) continue;
    seenIds.add(b.id);
    if (b.isExcluded || !Number.isFinite(b.weightKg) || b.weightKg <= 0) continue;
    values.push(b.weightKg);
  }
  return computeEasaGm2RelativeAccuracy(values, targetRelativeAccuracyPct);
}

export interface EvaluateRatioOptions {
  maleMeanKg?: number | null;
  femaleMeanKg?: number | null;
  pooledAdultMeanKg?: number | null;
  maleSufficient?: boolean;
  femaleSufficient?: boolean;
  flightObservations?: PassengerMeasurement[];
}

/**
 * Evaluates EASA AMC2 / GM3 CAT.POL.MAB.100(e) all-adult male/female ratio assumptions:
 * - normal_80_20: Standard all-adult ratio for normal operations (80/20). 84% rule does NOT apply.
 * - holiday_50_50: Standard all-adult ratio for holiday charters (50/50). 84% rule does NOT apply.
 * - alternative_custom: Operator-proposed alternative ratio requiring representative data
 *   covering at least 100 distinct flight instances and meeting the 84% conservative threshold (GM3).
 *
 * Also computes the ratio-standardised all-adult average transparently from Male & Female means
 * without substituting the simple pooled sample mean.
 */
export function evaluateAllAdultRatioAssessment(
  config: AllAdultRatioConfig | undefined,
  observedFlights: number,
  observedAdultMaleCount: number,
  observedAdultFemaleCount: number,
  options: EvaluateRatioOptions = {}
): AllAdultRatioAssessment {
  const mode = config?.mode || 'normal_80_20';
  const minRequiredFlights = 100;
  const totalSexedAdults = observedAdultMaleCount + observedAdultFemaleCount;
  const observedMaleSharePct =
    totalSexedAdults > 0 ? (observedAdultMaleCount / totalSexedAdults) * 100 : null;
  const assumptions: string[] = [];
  const warnings: string[] = [];

  const attachWeighted = (
    appliedMalePct: number,
    appliedFemalePct: number
  ) => {
    const rw = computeRatioWeightedAllAdultMean({
      maleMeanKg: options.maleMeanKg ?? null,
      femaleMeanKg: options.femaleMeanKg ?? null,
      maleSharePct: appliedMalePct,
      femaleSharePct: appliedFemalePct,
      pooledAdultMeanKg: options.pooledAdultMeanKg ?? null,
      maleSufficient: options.maleSufficient ?? false,
      femaleSufficient: options.femaleSufficient ?? false,
    });
    return {
      pooledAdultMeanKg: options.pooledAdultMeanKg ?? null,
      maleMeanKg: options.maleMeanKg ?? null,
      femaleMeanKg: options.femaleMeanKg ?? null,
      ratioWeightedAllAdultMeanUnroundedKg: rw.unroundedKg,
      ratioWeightedAllAdultMeanRoundedKg: rw.roundedKg,
      pooledVsRatioDeltaKg: rw.pooledVsRatioDeltaKg,
      ratioWeightedStatus: rw.status,
      ratioWeightedNote: rw.note,
    };
  };

  const operatorAuthorityApprovalStatus =
    'Operator & Competent Authority Approval Pending (Never Automated)';

  if (mode === 'normal_80_20') {
    assumptions.push(
      'AMC2 CAT.POL.MAB.100(e) default all-adult ratio for normal scheduled/non-holiday operations: 80% male / 20% female.'
    );
    assumptions.push(
      'The 84% conservative-ratio rule applies only to alternative operator ratios under GM3 and is NOT applied to standard 80/20 operations.'
    );
    if (observedMaleSharePct !== null && Math.abs(observedMaleSharePct - 80) > 10) {
      warnings.push(
        `Observed sexed-adult male share (${observedMaleSharePct.toFixed(1)}%) differs by more than 10 percentage points from the assumed 80/20 normal-operations ratio.`
      );
    }
    const repFlights = Math.max(0, Math.round(config?.representativeFlightCount ?? observedFlights));
    return {
      mode,
      modeLabel: 'Normal Operations (80/20 Male/Female)',
      regulatoryRef: 'AMC2 CAT.POL.MAB.100(e)',
      appliedMaleSharePct: 80,
      appliedFemaleSharePct: 20,
      ratioLabel: '80% M / 20% F',
      rule84Applied: false,
      rule84Required: false,
      representativeFlightCount: repFlights,
      minRequiredFlightsForAlternative: minRequiredFlights,
      flightCountRequirementMet: null,
      observed84thPercentileMalePct: null,
      conservative84RequirementMet: null,
      eligibleForAllAdultUse: true,
      statusLabel: 'Standard 80/20 Ratio Applicable (84% rule not applied)',
      assumptions,
      warnings,
      distinctFlightInstanceCount: repFlights,
      evidenceCategory: 'standard_reference',
      evidenceSourceType: 'standard_reference',
      evidenceVerified: true,
      reviewerValidated: true,
      reviewerApprovalStatus: 'Not Required',
      operatorAuthorityApprovalStatus,
      percentileMethodology: 'Not applicable to standard AMC2 80/20 ratio.',
      flightRatioDistribution: null,
      ...attachWeighted(80, 20),
    };
  }

  if (mode === 'holiday_50_50') {
    assumptions.push(
      'AMC2 CAT.POL.MAB.100(e) default all-adult ratio for holiday charters: 50% male / 50% female.'
    );
    assumptions.push(
      'The 84% conservative-ratio rule applies only to alternative operator ratios under GM3 and is NOT applied to standard 50/50 holiday charters.'
    );
    if (observedMaleSharePct !== null && Math.abs(observedMaleSharePct - 50) > 10) {
      warnings.push(
        `Observed sexed-adult male share (${observedMaleSharePct.toFixed(1)}%) differs by more than 10 percentage points from the assumed 50/50 holiday-charter ratio.`
      );
    }
    const repFlights = Math.max(0, Math.round(config?.representativeFlightCount ?? observedFlights));
    return {
      mode,
      modeLabel: 'Holiday Charters (50/50 Male/Female)',
      regulatoryRef: 'AMC2 CAT.POL.MAB.100(e)',
      appliedMaleSharePct: 50,
      appliedFemaleSharePct: 50,
      ratioLabel: '50% M / 50% F',
      rule84Applied: false,
      rule84Required: false,
      representativeFlightCount: repFlights,
      minRequiredFlightsForAlternative: minRequiredFlights,
      flightCountRequirementMet: null,
      observed84thPercentileMalePct: null,
      conservative84RequirementMet: null,
      eligibleForAllAdultUse: true,
      statusLabel: 'Standard 50/50 Holiday Charter Ratio Applicable (84% rule not applied)',
      assumptions,
      warnings,
      distinctFlightInstanceCount: repFlights,
      evidenceCategory: 'standard_reference',
      evidenceSourceType: 'standard_reference',
      evidenceVerified: true,
      reviewerValidated: true,
      reviewerApprovalStatus: 'Not Required',
      operatorAuthorityApprovalStatus,
      percentileMethodology: 'Not applicable to standard AMC2 50/50 holiday charter ratio.',
      flightRatioDistribution: null,
      ...attachWeighted(50, 50),
    };
  }

  // Alternative ratio — GM3 CAT.POL.MAB.100(e)
  const rawMale = Number.isFinite(config?.customMaleSharePct)
    ? Math.max(0, Math.min(100, config!.customMaleSharePct!))
    : 80;
  const rawFemale = Number.isFinite(config?.customFemaleSharePct)
    ? Math.max(0, Math.min(100, config!.customFemaleSharePct!))
    : 100 - rawMale;
  const shareSum = rawMale + rawFemale;
  const appliedMale = shareSum > 0 ? (rawMale / shareSum) * 100 : 80;
  const appliedFemale = 100 - appliedMale;

  const eligibleManifestKinds = new Set<RatioEvidenceSourceKind>([
    'complete_flight_manifest',
    'verified_full_flight_count',
  ]);

  let evidenceSourceType: AllAdultRatioAssessment['evidenceSourceType'] = 'manual_entry_unverified';
  let evidenceCategory: AllAdultRatioAssessment['evidenceCategory'] =
    config?.evidenceType || 'manual_estimate';
  let evidenceVerified = false;
  let reviewerValidated = false;
  let flightRatioDistribution: FlightRatioDistribution | null = null;
  let distinctFlightInstanceCount = Math.max(
    0,
    Math.round(config?.representativeFlightCount ?? observedFlights)
  );
  let p84: number | null =
    typeof config?.observed84thPercentileMalePct === 'number' &&
    Number.isFinite(config.observed84thPercentileMalePct)
      ? config.observed84thPercentileMalePct
      : null;
  let integrityErrors: string[] = [];
  let duplicateFlightInstanceIds: string[] = [];
  let incompleteFlightCount = 0;
  let missingIdentifierFlightCount = 0;
  let populationMismatchCount = 0;

  if (config?.importedFlightRecords && config.importedFlightRecords.length > 0) {
    const declaredKind: RatioEvidenceSourceKind =
      config.evidenceType || 'complete_flight_manifest';
    evidenceCategory = declaredKind;
    evidenceSourceType = config.evidenceType ? config.evidenceType : 'imported_flight_summary';

    const derived = computeAlternativeRatioFromFlights(config.importedFlightRecords);
    distinctFlightInstanceCount = derived.distinctFlightCount;
    flightRatioDistribution = derived.distribution;
    integrityErrors = derived.integrityErrors;
    duplicateFlightInstanceIds = derived.duplicateFlightInstanceIds;
    incompleteFlightCount = derived.incompleteFlightCount;
    missingIdentifierFlightCount = derived.missingIdentifierFlightCount;
    populationMismatchCount = derived.populationMismatchCount;
    warnings.push(...derived.warnings);

    const anyRowUnreviewed = config.importedFlightRecords.some((r) => r.reviewerValidated === false);
    const hasTraceableSource = Boolean(
      config.evidenceSourceRef?.trim() ||
        config.importedChecksumSha256?.trim() ||
        config.importedFlightRecords.every(
          (r) => Boolean(r.sourceRef?.trim() || r.checksumSha256?.trim())
        )
    );
    reviewerValidated = config.reviewerValidated !== false && !anyRowUnreviewed;

    if (derived.distribution) {
      // Unrounded quantile value preserved prior to conservative comparison
      p84 = derived.distribution.p84MalePct;
      if (!eligibleManifestKinds.has(declaredKind)) {
        evidenceVerified = false;
        warnings.push(
          `Evidence classification '${declaredKind}' cannot verify full-flight GM3 alternative ratio; only complete_flight_manifest or verified_full_flight_count qualifies.`
        );
      } else if (!derived.allRecordsCompleteAndValid) {
        evidenceVerified = false;
        warnings.push(
          'Imported flight-level ratio records failed integrity validation (duplicates, incomplete flights, missing identifiers, or male+female != total); GM3 evidence remains UNVERIFIED.'
        );
      } else if (!hasTraceableSource) {
        evidenceVerified = false;
        warnings.push(
          'Imported flight records lack a documentary evidence reference or SHA-256 import checksum.'
        );
      } else if (!reviewerValidated) {
        evidenceVerified = false;
        warnings.push(
          'Reviewer validation of complete flight-manifest evidence is pending and required before GM3 use.'
        );
      } else {
        evidenceVerified = true;
      }
    }
  } else if (options.flightObservations && options.flightObservations.length > 0) {
    // Sampled survey passenger weighings are NEVER full-flight census evidence; diagnostics only!
    const grouped = new Map<string, FlightRatioEvidenceRow>();
    for (const m of options.flightObservations) {
      if (m.passengerCategory !== 'Male' && m.passengerCategory !== 'Female') continue;
      const resolved = getCanonicalFlightInstanceKey(m);
      if (!resolved.hasFlightIdentifier || !resolved.key) continue;
      const row = grouped.get(resolved.key) || {
        flightInstanceId: resolved.key,
        flightNumber: m.flightNumber,
        flightDate: m.date,
        routeCode: m.routeCode,
        direction: m.direction,
        adultMaleCount: 0,
        adultFemaleCount: 0,
      };
      if (m.passengerCategory === 'Male') row.adultMaleCount += 1;
      if (m.passengerCategory === 'Female') row.adultFemaleCount += 1;
      grouped.set(resolved.key, row);
    }
    if (grouped.size > 0) {
      const derived = computeAlternativeRatioFromFlights(Array.from(grouped.values()));
      distinctFlightInstanceCount = derived.distinctFlightCount;
      flightRatioDistribution = derived.distribution;
      evidenceCategory = 'sampled_survey_observations';
      evidenceSourceType = 'sampled_survey_observations';
      evidenceVerified = false;
      reviewerValidated = false;
      if (derived.distribution) {
        p84 = derived.distribution.p84MalePct;
      }
      warnings.push(
        'Diagnostic only: sampled passenger survey observations do NOT constitute complete full-flight passenger manifests and CANNOT establish GM3 alternative-ratio evidence.'
      );
      warnings.push(...derived.warnings);
    }
  } else {
    evidenceCategory = config?.evidenceType || 'manual_estimate';
    evidenceSourceType =
      config?.evidenceType && config.evidenceType !== 'manual_estimate'
        ? config.evidenceType
        : 'manual_entry_unverified';
    evidenceVerified = false;
    reviewerValidated = false;
    warnings.push(
      'Manually entered representative flight counts and 84th-percentile figures are NOT independently verified evidence; upload a complete flight manifest or verified full-flight count.'
    );
  }

  const flightCountMet = distinctFlightInstanceCount >= minRequiredFlights;
  // Compare exact unrounded empirical p84 against appliedMaleSharePct (no silent pre-rounding)
  const conservative84Met = p84 !== null ? appliedMale >= p84 - 1e-9 : null;
  const eligible = flightCountMet && conservative84Met === true && evidenceVerified && reviewerValidated;

  assumptions.push(
    'GM3 CAT.POL.MAB.100(e): An alternative all-adult male/female ratio must be supported by representative full-flight data covering at least 100 distinct flight instances.'
  );
  assumptions.push(
    `Percentile calculation method: ${GM3_PERCENTILE_METHODOLOGY}`
  );
  assumptions.push(
    'Operator and competent authority retain approval responsibility; custom ratios are never automatically approved.'
  );

  if (!flightCountMet) {
    warnings.push(
      `Alternative ratio lacks required representative flight volume (${distinctFlightInstanceCount} / ${minRequiredFlights} distinct flight instances minimum).`
    );
  }
  if (p84 === null) {
    warnings.push(
      '84th-percentile male share from representative flights is not recorded; cannot confirm the GM3 84% conservative-ratio requirement.'
    );
  } else if (conservative84Met === false) {
    warnings.push(
      `Proposed alternative male share (${appliedMale.toFixed(2)}%) is below the exact 84th-percentile benchmark (${p84.toFixed(4)}%) — not conservative under GM3.`
    );
  }
  if (!config?.evidenceSourceRef?.trim() && evidenceCategory !== 'sampled_survey_observations') {
    warnings.push('No documentary evidence reference is attached for the alternative ratio.');
  }

  return {
    mode,
    modeLabel: 'Alternative Operator Ratio (GM3 Assessment)',
    regulatoryRef: 'GM3 CAT.POL.MAB.100(e)',
    appliedMaleSharePct: appliedMale,
    appliedFemaleSharePct: appliedFemale,
    ratioLabel: `${appliedMale.toFixed(1)}% M / ${appliedFemale.toFixed(1)}% F`,
    rule84Applied: true,
    rule84Required: true,
    representativeFlightCount: distinctFlightInstanceCount,
    minRequiredFlightsForAlternative: minRequiredFlights,
    flightCountRequirementMet: flightCountMet,
    observed84thPercentileMalePct: p84,
    conservative84RequirementMet: conservative84Met,
    eligibleForAllAdultUse: eligible,
    statusLabel: eligible
      ? 'Alternative Ratio Meets GM3 Criteria (verified ≥100 flights & ≥84% conservative — operator & competent authority approval pending)'
      : 'Alternative Ratio Unverified / Incomplete / Non-Conservative — Operator & Authority Review Required',
    assumptions,
    warnings,
    distinctFlightInstanceCount,
    evidenceCategory,
    evidenceSourceType,
    evidenceVerified,
    reviewerValidated,
    reviewerApprovalStatus: reviewerValidated ? 'Approved' : 'Pending Reviewer Validation',
    operatorAuthorityApprovalStatus,
    percentileMethodology: GM3_PERCENTILE_METHODOLOGY,
    integrityErrors,
    duplicateFlightInstanceIds,
    incompleteFlightCount,
    missingIdentifierFlightCount,
    populationMismatchCount,
    flightRatioDistribution,
    ...attachWeighted(appliedMale, appliedFemale),
  };
}

export interface SampleSufficiencyReport {
  requiredSample: number;
  regulatoryMinimum: number;
  statisticalSample: number | null;
  actualValidSample: number;
  completionPct: number;
  remainingObservations: number;
  achievedRelativeMarginPct: number | null;
  easaRelativeAccuracy: EasaRelativeAccuracyResult;
  maleEasaRelativeAccuracy: EasaRelativeAccuracyResult;
  femaleEasaRelativeAccuracy: EasaRelativeAccuracyResult;
  targetRelativeAccuracyPct: number;
  genderTargetRelativeAccuracyPct: number;
  statisticalTargetReached: boolean;
  regulatoryMinimumReached: boolean;
  easaAllConditionsMet: boolean;
  categorySufficiency: CategorySufficiencyBreakdown;
  baggageSufficiency: BaggageSufficiencyResult;
  allAdultRatioAssessment: AllAdultRatioAssessment;
  aircraftApplicability: AircraftApplicabilityResult;
  statisticalSufficiency: StatisticalSufficiencyOutcome;
  standardMassEligibility: RevisedStandardMassEligibilityReport;
  unadjustedClusterLimitation: string;
  representativenessReviewedCount: number;
  representativenessTotalCount: number;
  coverageReviewCompleted: boolean;
  finalReviewPending: boolean;
  outstandingRequirements: string[];
}

export function evaluateSampleSufficiency(
  survey: Survey,
  measurements: PassengerMeasurement[],
  plan: SamplingPlan | undefined,
  methodology: MethodologyConfig,
  eligibilityMap?: Map<string, MeasurementEligibilityResult>,
  qualitySummary?: DataQualitySummary,
  representativenessReviews?: Record<string, RepresentativenessReviewState>,
  baggageMeasurements?: BaggageMeasurement[]
): SampleSufficiencyReport {
  const effectiveMethodology = survey.methodologySnapshot || methodology;
  const effectivePlan: SamplingPlan = plan || {
    id: `fallback-${survey.id}`,
    surveyId: survey.id,
    seatingCapacity: survey.seatingCapacity,
    expectedPassengerCount: survey.seatingCapacity * 0.85,
    estimatedMeanKg: 82,
    estimatedStdDevKg: 17,
    confidenceLevel: effectiveMethodology.defaultConfidenceLevel,
    targetRelativeAccuracy: effectiveMethodology.defaultAllAdultRelAccuracy,
    genderRelativeAccuracy: effectiveMethodology.defaultGenderRelAccuracy,
    includeSeparateGenderTargets: survey.categoryConfig.requireGenderCollection,
    maleEstimatedMeanKg: 87,
    maleEstimatedStdDevKg: 16,
    femaleEstimatedMeanKg: 74,
    femaleEstimatedStdDevKg: 15,
    surveyPopulation: 'All adult passengers',
    primaryCategory: 'Adult (All)',
    numberOfRoutes: Math.max(1, survey.routes.length),
    expectedFlights: 20,
    expectedPassengersPerFlight: 150,
    baggageEstimatedMeanKg: 19,
    baggageEstimatedStdDevKg: 5,
    baggageTargetRelAccuracy: effectiveMethodology.baggageRelAccuracy,
    baggageMinimumSample: effectiveMethodology.baggageMinSample,
    allocations: [],
    updatedAt: survey.updatedAt,
  };

  const passengerRequiredForSurvey = survey.surveyType !== 'Checked Baggage Survey';
  const baggageRequiredForSurvey = survey.surveyType !== 'Passenger Weight Survey';

  const calc = evaluateSamplingPlan(effectivePlan, effectiveMethodology);
  const surveyMeasurements = measurements.filter((m) => m.surveyId === survey.id);

  // Strictly count SURVEY-ELIGIBLE ADULT observations for adult/all-adult sufficiency
  const adultStats = analyzePassengerMeasurements(
    surveyMeasurements,
    effectivePlan.confidenceLevel,
    5,
    {
      eligibilityMap,
      population: 'all_adults',
      basis: 'survey',
    }
  );

  const catSuff = computeCategorySufficiency(
    surveyMeasurements,
    calc,
    effectivePlan.includeSeparateGenderTargets,
    eligibilityMap
  );

  const actualValidSample = catSuff.allAdult.actual;
  const completionPct =
    calc.finalRequiredSample > 0
      ? Math.min(100, (actualValidSample / calc.finalRequiredSample) * 100)
      : 0;
  const remainingObservations = Math.max(0, calc.finalRequiredSample - actualValidSample);
  const targetRelAccPct =
    calc.calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.allAdultRelativeAccuracy * 100
      : effectivePlan.targetRelativeAccuracy * 100;
  const genderTargetRelAccPct =
    calc.calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.genderRelativeAccuracy * 100
      : effectivePlan.genderRelativeAccuracy * 100;

  // Descriptive Student's t relative margin (kept strictly separate from EASA GM2 er)
  const achievedRelPct = adultStats.confidenceInterval.relativeMarginOfErrorPct;

  // Compute EASA GM2 relative accuracy independently for All-Adult, Male, and Female
  const eligibleAdultValues = dedupeEligibleAdultValues(
    surveyMeasurements,
    (m) => isAdultPassengerCategory(m.passengerCategory),
    eligibilityMap
  );
  const easaRelativeAccuracy = computeEasaGm2RelativeAccuracy(
    eligibleAdultValues,
    targetRelAccPct
  );
  const maleEasaRelativeAccuracy = computeMaleEasaGm2Accuracy(
    surveyMeasurements,
    eligibilityMap,
    genderTargetRelAccPct
  );
  const femaleEasaRelativeAccuracy = computeFemaleEasaGm2Accuracy(
    surveyMeasurements,
    eligibilityMap,
    genderTargetRelAccPct
  );

  const regulatoryMinimumReached = actualValidSample >= calc.regulatoryMinimum;
  const maleAccuracyRequired =
    passengerRequiredForSurvey &&
    calc.calculationMode !== 'descriptive_general' &&
    effectivePlan.includeSeparateGenderTargets &&
    catSuff.male !== null;
  const femaleAccuracyRequired =
    passengerRequiredForSurvey &&
    calc.calculationMode !== 'descriptive_general' &&
    effectivePlan.includeSeparateGenderTargets &&
    catSuff.female !== null;

  const allAdultStatMet =
    calc.calculationMode === 'easa_regulatory'
      ? calc.valid &&
        calc.allAdultStatisticalSample !== null &&
        actualValidSample >= calc.allAdultStatisticalSample &&
        easaRelativeAccuracy.thresholdMet
      : calc.allAdultStatisticalSample !== null &&
        actualValidSample >= calc.allAdultStatisticalSample &&
        actualValidSample > 1 &&
        achievedRelPct !== null &&
        achievedRelPct <= targetRelAccPct;

  // Use EASA GM2 er for regulatory sufficiency; require ALL applicable categories to pass
  const statisticalTargetReached = passengerRequiredForSurvey
    ? allAdultStatMet &&
      (!maleAccuracyRequired ||
        (Boolean(catSuff.male?.met) && maleEasaRelativeAccuracy.thresholdMet)) &&
      (!femaleAccuracyRequired ||
        (Boolean(catSuff.female?.met) && femaleEasaRelativeAccuracy.thresholdMet))
    : true;

  // Checked-baggage sufficiency assessment — explicit fail-closed contract (never returns null)
  const bagMinPieces =
    calc.calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.baggageMinSample
      : effectivePlan.baggageMinimumSample;
  const bagTargetPct =
    calc.calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.baggageRelativeAccuracy * 100
      : effectivePlan.baggageTargetRelAccuracy * 100;
  const bagReq = Math.max(bagMinPieces, calc.baggageStatisticalSample ?? bagMinPieces);
  const bagRoundingMethodology =
    'Nearest 0.5 kg per AMC2 CAT.POL.MAB.100(e) (Math.round(mean × 2) / 2); descriptive mean & GM2 inputs retained unrounded.';
  const bagCalculationSource =
    'Valid non-excluded checked-baggage observations (Departure + Arrival; strictly separate from passenger mass).';
  const bagRegulatoryRef = 'AMC2 / GM2 CAT.POL.MAB.100(e)';

  let baggageSufficiency: BaggageSufficiencyResult;
  if (baggageMeasurements === undefined) {
    const status: BaggageSufficiencyStatus = baggageRequiredForSurvey
      ? 'NOT PROVIDED'
      : 'NOT REQUIRED';
    const rationale = baggageRequiredForSurvey
      ? `${survey.surveyType} requires checked-baggage measurements (minimum ${bagMinPieces.toLocaleString()} pieces and ≤${bagTargetPct.toFixed(2)}% EASA GM2 accuracy); checked-baggage dataset was not provided (fails closed).`
      : 'Passenger Weight Survey does not mandate checked-baggage measurements; absent optional baggage data does not block passenger sufficiency.';
    baggageSufficiency = {
      requiredForSurveyType: baggageRequiredForSurvey,
      status,
      actualPieces: 0,
      excludedOrInvalidPieces: 0,
      minimumRequiredPieces: bagMinPieces,
      statisticalSamplePieces: calc.baggageStatisticalSample,
      finalRequiredPieces: bagReq,
      unroundedMeanKg: null,
      roundedStandardMassKg: null,
      roundingMethodology: bagRoundingMethodology,
      calculationSource: bagCalculationSource,
      regulatoryRef: bagRegulatoryRef,
      achievedRelativeAccuracyPct: null,
      targetRelativeAccuracyPct: bagTargetPct,
      minimumMet: false,
      accuracyTargetMet: false,
      overallMet: false,
      blocksRegulatorySufficiency: baggageRequiredForSurvey,
      rationale,
      outstandingNote: rationale,
    };
  } else {
    const surveyBags = baggageMeasurements.filter((b) => b.surveyId === survey.id);
    const seenBagIds = new Set<string>();
    const dedupedBags: BaggageMeasurement[] = [];
    for (const b of surveyBags) {
      if (seenBagIds.has(b.id)) continue;
      seenBagIds.add(b.id);
      dedupedBags.push(b);
    }
    const validBags = dedupedBags.filter(
      (b) => !b.isExcluded && Number.isFinite(b.weightKg) && b.weightKg > 0
    );
    const excludedOrInvalidPieces = dedupedBags.length - validBags.length;
    const bagEr = computeBaggageEasaGm2Accuracy(dedupedBags, bagTargetPct);
    const unroundedMeanKg = bagEr.mean;
    const roundedStandardMassKg =
      unroundedMeanKg !== null && Number.isFinite(unroundedMeanKg) && unroundedMeanKg >= 0
        ? roundCheckedBaggageMassKg(unroundedMeanKg)
        : null;
    const bagMinMet = validBags.length >= bagMinPieces;
    const bagAccMet = bagEr.thresholdMet;
    const hasUnverifiedBagCal = validBags.some((b) => b.calibrationStatus !== 'Verified');
    const hasOpenBagQa = Boolean(
      qualitySummary?.issues.some(
        (i) =>
          i.recordType === 'Baggage' &&
          (i.severity === 'Critical' || i.severity === 'High') &&
          (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
      )
    );

    let status: BaggageSufficiencyStatus;
    let rationale: string;
    if (validBags.length === 0) {
      if (!baggageRequiredForSurvey && dedupedBags.length === 0) {
        status = 'NOT REQUIRED';
        rationale =
          'Passenger Weight Survey does not mandate checked-baggage measurements; no optional baggage records were recorded.';
      } else {
        status = 'INCOMPLETE';
        rationale =
          dedupedBags.length === 0
            ? `${survey.surveyType} contains 0 checked-baggage measurements; checked-baggage survey is incomplete and fails closed.`
            : `All ${excludedOrInvalidPieces.toLocaleString()} checked-baggage record(s) in ${survey.surveyType} were excluded or invalid; 0 valid pieces remain.`;
      }
    } else if (!bagMinMet || !bagAccMet) {
      status = 'NOT MET';
      rationale = !bagMinMet
        ? `Checked baggage has ${validBags.length.toLocaleString()} valid piece(s), below the ${bagMinPieces.toLocaleString()}-piece minimum (${bagReq.toLocaleString()} planned target${excludedOrInvalidPieces > 0 ? `; ${excludedOrInvalidPieces} excluded/invalid ignored` : ''}).`
        : `Checked baggage reached ${validBags.length.toLocaleString()} piece(s), but GM2 relative accuracy (er = ${bagEr.achievedRelativeAccuracyPct !== null ? `${bagEr.achievedRelativeAccuracyPct.toFixed(2)}%` : 'N/A'}) exceeds ≤${bagTargetPct.toFixed(2)}%.`;
    } else if (hasUnverifiedBagCal || hasOpenBagQa) {
      status = 'REVIEW REQUIRED';
      rationale = hasUnverifiedBagCal
        ? `Checked baggage meets numerical targets (${validBags.length.toLocaleString()} pcs, er = ${bagEr.achievedRelativeAccuracyPct?.toFixed(2)}%), but one or more records lack Verified device calibration.`
        : `Checked baggage meets numerical targets (${validBags.length.toLocaleString()} pcs, er = ${bagEr.achievedRelativeAccuracyPct?.toFixed(2)}%), but unresolved Critical/High baggage QA issues require review.`;
    } else {
      status = 'MET';
      rationale = `Checked baggage meets ${bagMinPieces.toLocaleString()}-piece floor (${validBags.length.toLocaleString()} valid pcs) and ≤${bagTargetPct.toFixed(2)}% EASA GM2 accuracy (er = ${bagEr.achievedRelativeAccuracyPct?.toFixed(2)}%).`;
    }

    const overallMet = status === 'MET';
    const blocksRegulatorySufficiency = baggageRequiredForSurvey && !overallMet;

    baggageSufficiency = {
      requiredForSurveyType: baggageRequiredForSurvey,
      status,
      actualPieces: validBags.length,
      excludedOrInvalidPieces,
      minimumRequiredPieces: bagMinPieces,
      statisticalSamplePieces: calc.baggageStatisticalSample,
      finalRequiredPieces: bagReq,
      unroundedMeanKg,
      roundedStandardMassKg,
      roundingMethodology: bagRoundingMethodology,
      calculationSource: bagCalculationSource,
      regulatoryRef: bagRegulatoryRef,
      achievedRelativeAccuracyPct: bagEr.achievedRelativeAccuracyPct,
      targetRelativeAccuracyPct: bagTargetPct,
      minimumMet: bagMinMet,
      accuracyTargetMet: bagAccMet,
      overallMet,
      blocksRegulatorySufficiency,
      rationale,
      outstandingNote: rationale,
    };
  }

  // Distinct flight instances (never flightNumber alone!)
  const eligibleAdultRows = surveyMeasurements.filter((m) => {
    if (!isAdultPassengerCategory(m.passengerCategory)) return false;
    if (eligibilityMap) return Boolean(eligibilityMap.get(m.id)?.surveyEligible);
    return !m.isExcluded && Number.isFinite(m.measuredMassKg) && m.measuredMassKg > 0;
  });
  const distinctAdultFlightInstances = countDistinctFlightInstances(eligibleAdultRows).distinctFlightCount;

  const maleSufficient =
    maleEasaRelativeAccuracy.thresholdMet &&
    (!catSuff.male || catSuff.male.met);
  const femaleSufficient =
    femaleEasaRelativeAccuracy.thresholdMet &&
    (!catSuff.female || catSuff.female.met);

  const allAdultRatioAssessment = evaluateAllAdultRatioAssessment(
    effectivePlan.allAdultRatioConfig,
    distinctAdultFlightInstances,
    maleEasaRelativeAccuracy.n,
    femaleEasaRelativeAccuracy.n,
    {
      maleMeanKg: maleEasaRelativeAccuracy.mean,
      femaleMeanKg: femaleEasaRelativeAccuracy.mean,
      pooledAdultMeanKg: adultStats.mean,
      maleSufficient,
      femaleSufficient,
      flightObservations: eligibleAdultRows,
    }
  );

  const resolvedAircraftCategory: AircraftCategory =
    survey.aircraftCategory === 'aeroplane' ||
    survey.aircraftCategory === 'helicopter' ||
    survey.aircraftCategory === 'other' ||
    survey.aircraftCategory === 'unknown'
      ? survey.aircraftCategory
      : 'unknown';

  const aircraftApplicability = evaluateAircraftSeatApplicability(
    effectivePlan.seatingCapacity,
    resolvedAircraftCategory
  );

  const easaAllConditionsMet =
    calc.calculationMode === 'easa_regulatory' &&
    calc.valid &&
    aircraftApplicability.applicableRuleSet === 'easa_aeroplane' &&
    (!passengerRequiredForSurvey ||
      (regulatoryMinimumReached &&
        statisticalTargetReached &&
        (allAdultRatioAssessment.mode !== 'alternative_custom' ||
          allAdultRatioAssessment.eligibleForAllAdultUse))) &&
    (!baggageRequiredForSurvey || baggageSufficiency.overallMet);

  const unadjustedClusterLimitation =
    adultStats.confidenceInterval.clusterAssessment?.limitations.join(' ') ||
    'Unadjusted flight-cluster limitation: confidence intervals and EASA GM2 er assume independent passenger observations; intra-flight correlation is not adjusted.';

  const repItems = qualitySummary?.representativenessItems || [];
  const representativenessTotalCount = repItems.length;
  const representativenessReviewedCount = repItems.filter(
    (item) => item.reviewed || Boolean(representativenessReviews?.[item.key]?.reviewed)
  ).length;
  const hasHighRiskUnreviewed = repItems.some(
    (item) =>
      item.riskLevel === 'High' &&
      !(item.reviewed || Boolean(representativenessReviews?.[item.key]?.reviewed))
  );

  // Numeric score NEVER proves representativeness; manager review of high-risk dimensions is required
  const coverageReviewCompleted =
    (actualValidSample > 0 || baggageSufficiency.actualPieces > 0) &&
    representativenessTotalCount > 0 &&
    representativenessReviewedCount === representativenessTotalCount &&
    !hasHighRiskUnreviewed;

  const outstandingRequirements: string[] = [];
  if (!calc.valid) {
    for (const ve of calc.validationErrors) {
      outstandingRequirements.push(`Mandatory parameter violation: ${ve}`);
    }
  }
  if (aircraftApplicability.applicableRuleSet !== 'easa_aeroplane') {
    outstandingRequirements.push(
      `Aircraft category '${aircraftApplicability.aircraftCategory}' is ${aircraftApplicability.verificationStatus} — CAT.POL.MAB.100(e) aeroplane standard-mass thresholds and revised standard-mass proposals are blocked (general descriptive statistics continue).`
    );
  }
  if (passengerRequiredForSurvey && !regulatoryMinimumReached) {
    outstandingRequirements.push(
      `Collect ${(calc.regulatoryMinimum - actualValidSample).toLocaleString()} additional survey-eligible adult measurements to reach the ${calc.regulatoryMinimum.toLocaleString()} configured minimum.`
    );
  }
  if (passengerRequiredForSurvey && calc.calculationMode === 'easa_regulatory') {
    if (
      actualValidSample < 2 ||
      easaRelativeAccuracy.achievedRelativeAccuracyPct === null ||
      !easaRelativeAccuracy.thresholdMet ||
      (calc.allAdultStatisticalSample !== null && actualValidSample < calc.allAdultStatisticalSample)
    ) {
      outstandingRequirements.push(
        actualValidSample < 2 || easaRelativeAccuracy.achievedRelativeAccuracyPct === null
          ? 'Insufficient survey-eligible adult observations to evaluate EASA GM2 relative accuracy (er).'
          : `All-Adult EASA GM2 achieved relative accuracy (er = ${easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%) exceeds the ≤${targetRelAccPct.toFixed(2)}% threshold or required statistical sample (${calc.allAdultStatisticalSample?.toLocaleString() ?? 'N/A'}) is not yet met.`
      );
    }
  } else if (passengerRequiredForSurvey && !statisticalTargetReached) {
    outstandingRequirements.push(
      actualValidSample < 2 || achievedRelPct === null
        ? 'Insufficient survey-eligible adult observations to evaluate statistical margin of error.'
        : `Achieved relative margin of error (±${achievedRelPct.toFixed(2)}%) exceeds the ±${targetRelAccPct.toFixed(2)}% target or statistical sample count (${calc.allAdultStatisticalSample?.toLocaleString() ?? 'N/A'}) is not yet met.`
    );
  }
  if (passengerRequiredForSurvey && catSuff.male && !catSuff.male.met) {
    outstandingRequirements.push(
      `Male adult sub-sample requires ${(catSuff.male.required - catSuff.male.actual).toLocaleString()} more survey-eligible observations (${catSuff.male.actual}/${catSuff.male.required}).`
    );
  }
  if (maleAccuracyRequired && !maleEasaRelativeAccuracy.thresholdMet) {
    outstandingRequirements.push(
      maleEasaRelativeAccuracy.achievedRelativeAccuracyPct === null
        ? 'Male EASA GM2 achieved relative accuracy (er) cannot be calculated (n < 2 eligible observations).'
        : `Male EASA GM2 achieved relative accuracy (er = ${maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%) exceeds the ≤${genderTargetRelAccPct.toFixed(2)}% threshold.`
    );
  }
  if (passengerRequiredForSurvey && catSuff.female && !catSuff.female.met) {
    outstandingRequirements.push(
      `Female adult sub-sample requires ${(catSuff.female.required - catSuff.female.actual).toLocaleString()} more survey-eligible observations (${catSuff.female.actual}/${catSuff.female.required}).`
    );
  }
  if (femaleAccuracyRequired && !femaleEasaRelativeAccuracy.thresholdMet) {
    outstandingRequirements.push(
      femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct === null
        ? 'Female EASA GM2 achieved relative accuracy (er) cannot be calculated (n < 2 eligible observations).'
        : `Female EASA GM2 achieved relative accuracy (er = ${femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%) exceeds the ≤${genderTargetRelAccPct.toFixed(2)}% threshold.`
    );
  }
  if (baggageSufficiency.blocksRegulatorySufficiency) {
    outstandingRequirements.push(baggageSufficiency.outstandingNote);
  }
  if (
    passengerRequiredForSurvey &&
    allAdultRatioAssessment.mode === 'alternative_custom' &&
    !allAdultRatioAssessment.eligibleForAllAdultUse
  ) {
    outstandingRequirements.push(
      `Alternative all-adult ratio does not yet meet verified GM3 criteria (${allAdultRatioAssessment.representativeFlightCount}/100 distinct flight instances, 84% requirement).`
    );
  }

  const openCriticalCount =
    qualitySummary?.issues.filter(
      (i) => i.severity === 'Critical' && (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
    ).length || 0;
  if (openCriticalCount > 0) {
    outstandingRequirements.push(
      `${openCriticalCount} unresolved Critical data-quality issue(s) are excluded from survey-eligible counts.`
    );
  }

  if (!coverageReviewCompleted) {
    outstandingRequirements.push(
      `Representativeness review incomplete (${representativenessReviewedCount} of ${representativenessTotalCount || 10} dimensions verified by survey manager).`
    );
  }

  outstandingRequirements.push(
    'Competent authority / operator Flight Operations Engineering review remains pending (never automated).'
  );

  // ============================================================================
  // A. SURVEY STATISTICAL SUFFICIENCY (separate from revised mass eligibility)
  // ============================================================================
  const statScope: StatisticalSufficiencyOutcome['scope'] =
    survey.surveyType === 'Checked Baggage Survey'
      ? 'checked_baggage'
      : survey.surveyType === 'Combined Passenger and Baggage Survey'
      ? 'combined'
      : 'passenger';
  const maleStatMet = maleAccuracyRequired
    ? Boolean(catSuff.male?.met) && maleEasaRelativeAccuracy.thresholdMet
    : null;
  const femaleStatMet = femaleAccuracyRequired
    ? Boolean(catSuff.female?.met) && femaleEasaRelativeAccuracy.thresholdMet
    : null;
  const baggageStatMet = baggageRequiredForSurvey
    ? baggageSufficiency.overallMet
    : baggageSufficiency.actualPieces > 0
    ? baggageSufficiency.overallMet
    : null;

  const statOutstanding: string[] = [];
  if (passengerRequiredForSurvey) {
    if (!regulatoryMinimumReached) {
      statOutstanding.push(
        `Adult minimum count not met (${actualValidSample}/${calc.regulatoryMinimum}).`
      );
    }
    if (!allAdultStatMet) {
      statOutstanding.push(
        `All-Adult statistical precision/count not met (er = ${easaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%` : 'N/A'} vs ≤${targetRelAccPct.toFixed(2)}%).`
      );
    }
    if (maleAccuracyRequired && !maleStatMet) {
      statOutstanding.push(
        `Male target not met (${maleEasaRelativeAccuracy.n}/${catSuff.male?.required ?? 'N/A'}, er = ${maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%` : 'N/A'}).`
      );
    }
    if (femaleAccuracyRequired && !femaleStatMet) {
      statOutstanding.push(
        `Female target not met (${femaleEasaRelativeAccuracy.n}/${catSuff.female?.required ?? 'N/A'}, er = ${femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%` : 'N/A'}).`
      );
    }
  }
  if (baggageRequiredForSurvey && !baggageSufficiency.overallMet) {
    statOutstanding.push(baggageSufficiency.rationale);
  }

  let statStatus: StatisticalSufficiencyOutcome['status'] = 'Not Met';
  let statSummary = '';
  if (statScope === 'checked_baggage') {
    if (baggageSufficiency.overallMet) {
      statStatus = 'Met';
      statSummary = `Checked-baggage statistical sufficiency met (${baggageSufficiency.actualPieces.toLocaleString()} pcs, er = ${baggageSufficiency.achievedRelativeAccuracyPct?.toFixed(2)}%).`;
    } else if (baggageSufficiency.actualPieces === 0) {
      statStatus = 'Incomplete';
      statSummary = baggageSufficiency.rationale;
    } else {
      statStatus = 'Not Met';
      statSummary = baggageSufficiency.rationale;
    }
  } else if (statScope === 'combined') {
    const paxOk = regulatoryMinimumReached && statisticalTargetReached;
    const bagOk = baggageSufficiency.overallMet;
    if (paxOk && bagOk) {
      statStatus = 'Met';
      statSummary =
        'Both passenger and checked-baggage statistical sampling and GM2 accuracy targets are met.';
    } else if (actualValidSample === 0 && baggageSufficiency.actualPieces === 0) {
      statStatus = 'Incomplete';
      statSummary = 'Neither passenger nor checked-baggage eligible observations have been collected.';
    } else if (paxOk || bagOk || allAdultStatMet) {
      statStatus = 'Partially Met';
      statSummary = `Combined survey partially met: Passenger ${paxOk ? 'Met' : allAdultStatMet ? 'All-Adult Met / Subgroup Pending' : 'Pending'}; Checked Baggage ${baggageSufficiency.status}.`;
    } else {
      statStatus = 'Not Met';
      statSummary = 'Combined survey passenger and checked-baggage targets are not yet met.';
    }
  } else {
    if (regulatoryMinimumReached && statisticalTargetReached) {
      statStatus = 'Met';
      statSummary = `Passenger statistical sufficiency met (${actualValidSample.toLocaleString()} adults, All-Adult GM2 er = ${easaRelativeAccuracy.achievedRelativeAccuracyPct?.toFixed(2) ?? 'N/A'}%).`;
    } else if (actualValidSample === 0) {
      statStatus = 'Incomplete';
      statSummary = 'No survey-eligible adult passenger observations available.';
    } else if (allAdultStatMet && (!maleStatMet || !femaleStatMet)) {
      statStatus = 'Partially Met';
      statSummary =
        'All-Adult statistical target is met, while one or more gender-specific targets remain incomplete.';
    } else {
      statStatus = 'Not Met';
      statSummary = `Passenger statistical sufficiency not met (${actualValidSample.toLocaleString()} / ${calc.regulatoryMinimum.toLocaleString()} min, All-Adult GM2 er = ${easaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%` : 'N/A'}).`;
    }
  }

  const statisticalSufficiency: StatisticalSufficiencyOutcome = {
    scope: statScope,
    status: statStatus,
    passengerRequired: passengerRequiredForSurvey,
    baggageRequired: baggageRequiredForSurvey,
    allAdultStatMet: passengerRequiredForSurvey ? allAdultStatMet : null,
    maleStatMet,
    femaleStatMet,
    baggageStatMet,
    summary: statSummary,
    outstandingStatisticalRequirements: statOutstanding,
  };

  // ============================================================================
  // B. REVISED STANDARD-MASS ELIGIBILITY (strictly separate per output)
  // ============================================================================
  const authorityNotice =
    'Competent authority review remains pending; software never auto-approves revised standard masses.';
  const paxRoundingMethod = 'Nearest whole kg (AMC2 CAT.POL.MAB.100(e))';
  const paxCalcSource =
    'Survey-eligible adult passenger observations (excluded, non-compliant & child/infant separated).';

  // 1. All-Adult Observed Mean
  const allAdultMissing: string[] = [];
  if (!passengerRequiredForSurvey) {
    allAdultMissing.push('Checked Baggage Survey does not propose passenger standard masses.');
  } else {
    if (calc.calculationMode !== 'easa_regulatory') {
      allAdultMissing.push(`Calculation mode is ${calc.calculationModeLabel}; switch to EASA Regulatory mode (95% CI).`);
    }
    if (!regulatoryMinimumReached) {
      allAdultMissing.push(
        `Adult minimum count not met (${actualValidSample.toLocaleString()} / ${calc.regulatoryMinimum.toLocaleString()}).`
      );
    }
    if (!allAdultStatMet) {
      allAdultMissing.push(
        `All-Adult GM2 ≤${targetRelAccPct.toFixed(2)}% relative accuracy not yet met.`
      );
    }
    if (aircraftApplicability.applicableRuleSet !== 'easa_aeroplane') {
      allAdultMissing.push(
        `Aircraft category '${aircraftApplicability.aircraftCategory}' is ${aircraftApplicability.verificationStatus} — aeroplane revised standard-mass rules are blocked.`
      );
    } else if (!aircraftApplicability.allAdultRevisedAllowed) {
      allAdultMissing.push(
        `All-adult revised standard mass requires aeroplane with ≥30 passenger seats (current: ${aircraftApplicability.seatingCapacity}).`
      );
    }
  }
  const allAdultUnrounded = adultStats.mean;
  const allAdultProvisional =
    allAdultUnrounded !== null && Number.isFinite(allAdultUnrounded) && allAdultUnrounded >= 0
      ? roundStandardPassengerMassKg(allAdultUnrounded)
      : null;
  const allAdultEligibleForProposal =
    passengerRequiredForSurvey && allAdultMissing.length === 0 && allAdultProvisional !== null;
  const allAdultMeanEligibility: StandardMassCategoryEligibility = {
    key: 'allAdultMean',
    label: 'All-Adult Observed Mean',
    eligibilityStatus:
      allAdultUnrounded === null
        ? 'Unavailable'
        : allAdultEligibleForProposal
        ? 'Eligible (Pending Authority Approval)'
        : 'Provisional',
    isEligibleForProposal: allAdultEligibleForProposal,
    authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)',
    unroundedMeanKg: allAdultUnrounded,
    provisionalEstimateKg: allAdultProvisional,
    proposedStandardMassKg: allAdultEligibleForProposal ? allAdultProvisional : null,
    roundingMethodology: paxRoundingMethod,
    calculationSource: paxCalcSource,
    regulatoryRef: 'AMC2 CAT.POL.MAB.100(e)',
    missingConditions: allAdultMissing,
    note:
      allAdultUnrounded === null
        ? 'No eligible all-adult observations recorded.'
        : allAdultEligibleForProposal
        ? `Observed all-adult mean ${allAdultUnrounded.toFixed(2)} kg (rounded ${allAdultProvisional} kg); use Ratio-Weighted All-Adult Mean when M/F ratio applies.`
        : `Descriptive/provisional only (${allAdultUnrounded.toFixed(2)} kg); not eligible as a final revised standard mass until all listed conditions are met.`,
  };

  // 2. Male Mean
  const maleMissing: string[] = [];
  if (!passengerRequiredForSurvey) {
    maleMissing.push('Checked Baggage Survey does not propose passenger standard masses.');
  } else {
    if (calc.calculationMode !== 'easa_regulatory') {
      maleMissing.push(`Calculation mode is ${calc.calculationModeLabel}; switch to EASA Regulatory mode.`);
    }
    if (!regulatoryMinimumReached) {
      maleMissing.push(
        `Survey adult minimum (${calc.regulatoryMinimum.toLocaleString()}) not yet met.`
      );
    }
    if (catSuff.male && !catSuff.male.met) {
      maleMissing.push(
        `Male planned target not met (${catSuff.male.actual}/${catSuff.male.required}).`
      );
    }
    if (!maleEasaRelativeAccuracy.thresholdMet) {
      maleMissing.push(
        maleEasaRelativeAccuracy.achievedRelativeAccuracyPct === null
          ? 'Male sample requires ≥2 eligible observations for GM2 precision.'
          : `Male GM2 er (${maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%) exceeds ≤${genderTargetRelAccPct.toFixed(2)}%.`
      );
    }
    if (!aircraftApplicability.separateMaleFemaleRevisedAllowed) {
      maleMissing.push(
        `Aircraft category '${aircraftApplicability.aircraftCategory}' is ${aircraftApplicability.verificationStatus} — aeroplane revised standard-mass rules are blocked.`
      );
    }
  }
  const maleUnrounded = maleEasaRelativeAccuracy.mean;
  const maleProvisional =
    maleUnrounded !== null && Number.isFinite(maleUnrounded) && maleUnrounded >= 0
      ? roundStandardPassengerMassKg(maleUnrounded) + aircraftApplicability.smallAeroplaneIncrementKg
      : null;
  const maleEligibleForProposal =
    passengerRequiredForSurvey && maleMissing.length === 0 && maleProvisional !== null;
  const maleMeanEligibility: StandardMassCategoryEligibility = {
    key: 'maleMean',
    label: 'Male Adult Mean',
    eligibilityStatus:
      maleUnrounded === null
        ? 'Unavailable'
        : maleEligibleForProposal
        ? 'Eligible (Pending Authority Approval)'
        : 'Provisional',
    isEligibleForProposal: maleEligibleForProposal,
    authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)',
    unroundedMeanKg: maleUnrounded,
    provisionalEstimateKg: maleProvisional,
    proposedStandardMassKg: maleEligibleForProposal ? maleProvisional : null,
    roundingMethodology:
      aircraftApplicability.smallAeroplaneIncrementKg > 0
        ? `${paxRoundingMethod} + ${aircraftApplicability.smallAeroplaneIncrementKg} kg small-aeroplane increment`
        : paxRoundingMethod,
    calculationSource: 'Survey-eligible Male adult passenger observations.',
    regulatoryRef: 'AMC2 / GM2 CAT.POL.MAB.100(e)',
    missingConditions: maleMissing,
    note:
      maleUnrounded === null
        ? 'No eligible Male adult observations recorded.'
        : maleEligibleForProposal
        ? `Male revised candidate ${maleProvisional} kg (unrounded mean ${maleUnrounded.toFixed(2)} kg); competent authority review pending.`
        : `Provisional Male mean ${maleUnrounded.toFixed(2)} kg; cannot be issued as final revised mass until missing conditions pass.`,
  };

  // 3. Female Mean
  const femaleMissing: string[] = [];
  if (!passengerRequiredForSurvey) {
    femaleMissing.push('Checked Baggage Survey does not propose passenger standard masses.');
  } else {
    if (calc.calculationMode !== 'easa_regulatory') {
      femaleMissing.push(`Calculation mode is ${calc.calculationModeLabel}; switch to EASA Regulatory mode.`);
    }
    if (!regulatoryMinimumReached) {
      femaleMissing.push(
        `Survey adult minimum (${calc.regulatoryMinimum.toLocaleString()}) not yet met.`
      );
    }
    if (catSuff.female && !catSuff.female.met) {
      femaleMissing.push(
        `Female planned target not met (${catSuff.female.actual}/${catSuff.female.required}).`
      );
    }
    if (!femaleEasaRelativeAccuracy.thresholdMet) {
      femaleMissing.push(
        femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct === null
          ? 'Female sample requires ≥2 eligible observations for GM2 precision.'
          : `Female GM2 er (${femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(2)}%) exceeds ≤${genderTargetRelAccPct.toFixed(2)}%.`
      );
    }
    if (!aircraftApplicability.separateMaleFemaleRevisedAllowed) {
      femaleMissing.push(
        `Aircraft category '${aircraftApplicability.aircraftCategory}' is ${aircraftApplicability.verificationStatus} — aeroplane revised standard-mass rules are blocked.`
      );
    }
  }
  const femaleUnrounded = femaleEasaRelativeAccuracy.mean;
  const femaleProvisional =
    femaleUnrounded !== null && Number.isFinite(femaleUnrounded) && femaleUnrounded >= 0
      ? roundStandardPassengerMassKg(femaleUnrounded) +
        aircraftApplicability.smallAeroplaneIncrementKg
      : null;
  const femaleEligibleForProposal =
    passengerRequiredForSurvey && femaleMissing.length === 0 && femaleProvisional !== null;
  const femaleMeanEligibility: StandardMassCategoryEligibility = {
    key: 'femaleMean',
    label: 'Female Adult Mean',
    eligibilityStatus:
      femaleUnrounded === null
        ? 'Unavailable'
        : femaleEligibleForProposal
        ? 'Eligible (Pending Authority Approval)'
        : 'Provisional',
    isEligibleForProposal: femaleEligibleForProposal,
    authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)',
    unroundedMeanKg: femaleUnrounded,
    provisionalEstimateKg: femaleProvisional,
    proposedStandardMassKg: femaleEligibleForProposal ? femaleProvisional : null,
    roundingMethodology:
      aircraftApplicability.smallAeroplaneIncrementKg > 0
        ? `${paxRoundingMethod} + ${aircraftApplicability.smallAeroplaneIncrementKg} kg small-aeroplane increment`
        : paxRoundingMethod,
    calculationSource: 'Survey-eligible Female adult passenger observations.',
    regulatoryRef: 'AMC2 / GM2 CAT.POL.MAB.100(e)',
    missingConditions: femaleMissing,
    note:
      femaleUnrounded === null
        ? 'No eligible Female adult observations recorded.'
        : femaleEligibleForProposal
        ? `Female revised candidate ${femaleProvisional} kg (unrounded mean ${femaleUnrounded.toFixed(2)} kg); competent authority review pending.`
        : `Provisional Female mean ${femaleUnrounded.toFixed(2)} kg; cannot be issued as final revised mass until missing conditions pass.`,
  };

  // 4. Checked-Baggage Mean (nearest 0.5 kg)
  const bagMissing: string[] = [];
  if (calc.calculationMode !== 'easa_regulatory') {
    bagMissing.push(`Calculation mode is ${calc.calculationModeLabel}; switch to EASA Regulatory mode.`);
  }
  if (!baggageSufficiency.overallMet) {
    bagMissing.push(baggageSufficiency.rationale);
  }
  const bagEligibleForProposal =
    bagMissing.length === 0 && baggageSufficiency.roundedStandardMassKg !== null;
  const checkedBaggageMeanEligibility: StandardMassCategoryEligibility = {
    key: 'checkedBaggageMean',
    label: 'Checked-Baggage Standard Mass',
    eligibilityStatus:
      baggageSufficiency.unroundedMeanKg === null
        ? 'Unavailable'
        : bagEligibleForProposal
        ? 'Eligible (Pending Authority Approval)'
        : 'Provisional',
    isEligibleForProposal: bagEligibleForProposal,
    authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)',
    unroundedMeanKg: baggageSufficiency.unroundedMeanKg,
    provisionalEstimateKg: baggageSufficiency.roundedStandardMassKg,
    proposedStandardMassKg: bagEligibleForProposal
      ? baggageSufficiency.roundedStandardMassKg
      : null,
    roundingMethodology: bagRoundingMethodology,
    calculationSource: bagCalculationSource,
    regulatoryRef: bagRegulatoryRef,
    missingConditions: bagMissing,
    note:
      baggageSufficiency.unroundedMeanKg === null
        ? baggageSufficiency.rationale
        : bagEligibleForProposal
        ? `Eligible checked-baggage revised candidate: ${baggageSufficiency.roundedStandardMassKg?.toFixed(1)} kg (nearest 0.5 kg from unrounded ${baggageSufficiency.unroundedMeanKg.toFixed(3)} kg); authority review pending.`
        : `Provisional baggage mean ${baggageSufficiency.unroundedMeanKg.toFixed(3)} kg (provisional 0.5-kg estimate ${baggageSufficiency.roundedStandardMassKg?.toFixed(1)} kg); not eligible as final revised mass until ${bagMinPieces.toLocaleString()} pcs & ≤${bagTargetPct.toFixed(2)}% GM2 precision pass.`,
  };

  // 5. Ratio-Weighted All-Adult Mean (strictly requires verified Male + Female sufficiency + ratio)
  const ratioMissing: string[] = [];
  if (!passengerRequiredForSurvey) {
    ratioMissing.push('Checked Baggage Survey does not propose all-adult passenger masses.');
  } else {
    if (calc.calculationMode !== 'easa_regulatory') {
      ratioMissing.push(`Calculation mode is ${calc.calculationModeLabel}; switch to EASA Regulatory mode.`);
    }
    if (!regulatoryMinimumReached) {
      ratioMissing.push(
        `Adult survey minimum (${calc.regulatoryMinimum.toLocaleString()}) not yet met.`
      );
    }
    if (!maleSufficient) {
      ratioMissing.push(
        maleEasaRelativeAccuracy.n < 2
          ? 'Male sample requires ≥2 eligible observations and ≤2.00% GM2 precision.'
          : `Male sample sufficiency/precision not met (n=${maleEasaRelativeAccuracy.n}, er=${maleEasaRelativeAccuracy.achievedRelativeAccuracyPct?.toFixed(2) ?? 'N/A'}% vs ≤${genderTargetRelAccPct.toFixed(2)}%).`
      );
    }
    if (!femaleSufficient) {
      ratioMissing.push(
        femaleEasaRelativeAccuracy.n < 2
          ? 'Female sample requires ≥2 eligible observations and ≤2.00% GM2 precision.'
          : `Female sample sufficiency/precision not met (n=${femaleEasaRelativeAccuracy.n}, er=${femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct?.toFixed(2) ?? 'N/A'}% vs ≤${genderTargetRelAccPct.toFixed(2)}%).`
      );
    }
    if (!allAdultRatioAssessment.eligibleForAllAdultUse) {
      ratioMissing.push(
        `All-adult M/F ratio (${allAdultRatioAssessment.ratioLabel}) is not verified under GM3 (requires ≥100 distinct flight instances & ≥84th-percentile conservative evidence).`
      );
    }
    if (aircraftApplicability.applicableRuleSet !== 'easa_aeroplane') {
      ratioMissing.push(
        `Aircraft category '${aircraftApplicability.aircraftCategory}' is ${aircraftApplicability.verificationStatus} — aeroplane revised standard-mass rules are blocked.`
      );
    } else if (!aircraftApplicability.allAdultRevisedAllowed) {
      ratioMissing.push(
        `All-adult revised standard mass requires aeroplane ≥30 passenger seats (current: ${aircraftApplicability.seatingCapacity}).`
      );
    }
  }
  const rwUnrounded = allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg ?? null;
  const rwProvisional = allAdultRatioAssessment.ratioWeightedAllAdultMeanRoundedKg ?? null;
  const rwEligibleForProposal =
    passengerRequiredForSurvey &&
    ratioMissing.length === 0 &&
    rwProvisional !== null &&
    allAdultRatioAssessment.ratioWeightedStatus === 'Valid';
  const ratioWeightedEligibility: StandardMassCategoryEligibility = {
    key: 'ratioWeightedAllAdultMean',
    label: `Ratio-Weighted All-Adult Mass (${allAdultRatioAssessment.ratioLabel})`,
    eligibilityStatus:
      rwUnrounded === null
        ? 'Unavailable'
        : rwEligibleForProposal
        ? 'Eligible (Pending Authority Approval)'
        : 'Provisional',
    isEligibleForProposal: rwEligibleForProposal,
    authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)',
    unroundedMeanKg: rwUnrounded,
    provisionalEstimateKg: rwProvisional,
    proposedStandardMassKg: rwEligibleForProposal ? rwProvisional : null,
    roundingMethodology: `${paxRoundingMethod} using ${allAdultRatioAssessment.ratioLabel}`,
    calculationSource: `Sex-stratified Male & Female GM2 sample means weighted by ${allAdultRatioAssessment.regulatoryRef} (${allAdultRatioAssessment.modeLabel}).`,
    regulatoryRef: `${allAdultRatioAssessment.regulatoryRef}`,
    missingConditions: ratioMissing,
    note:
      rwUnrounded === null
        ? 'Unavailable: separate eligible Male and Female sample means are both required to derive a ratio-weighted all-adult mass.'
        : rwEligibleForProposal
        ? `Eligible ratio-weighted candidate ${rwProvisional} kg (unrounded ${rwUnrounded.toFixed(3)} kg); competent authority review pending.`
        : `Provisional ratio-weighted estimate (${rwUnrounded.toFixed(2)} kg / ${rwProvisional} kg) is NOT eligible as a final revised standard mass until gender-specific and ratio requirements are satisfied.`,
  };

  const standardMassEligibility: RevisedStandardMassEligibilityReport = {
    anyRevisedMassEligible:
      allAdultMeanEligibility.isEligibleForProposal ||
      maleMeanEligibility.isEligibleForProposal ||
      femaleMeanEligibility.isEligibleForProposal ||
      checkedBaggageMeanEligibility.isEligibleForProposal ||
      ratioWeightedEligibility.isEligibleForProposal,
    authorityApprovalAutomated: false,
    authorityNotice,
    allAdultMean: allAdultMeanEligibility,
    maleMean: maleMeanEligibility,
    femaleMean: femaleMeanEligibility,
    checkedBaggageMean: checkedBaggageMeanEligibility,
    ratioWeightedAllAdultMean: ratioWeightedEligibility,
  };

  return {
    requiredSample: calc.finalRequiredSample,
    regulatoryMinimum: calc.regulatoryMinimum,
    statisticalSample: calc.allAdultStatisticalSample,
    actualValidSample,
    completionPct,
    remainingObservations,
    achievedRelativeMarginPct: achievedRelPct,
    easaRelativeAccuracy,
    maleEasaRelativeAccuracy,
    femaleEasaRelativeAccuracy,
    targetRelativeAccuracyPct: targetRelAccPct,
    genderTargetRelativeAccuracyPct: genderTargetRelAccPct,
    statisticalTargetReached,
    regulatoryMinimumReached,
    easaAllConditionsMet,
    categorySufficiency: catSuff,
    baggageSufficiency,
    allAdultRatioAssessment,
    aircraftApplicability,
    statisticalSufficiency,
    standardMassEligibility,
    unadjustedClusterLimitation,
    representativenessReviewedCount,
    representativenessTotalCount,
    coverageReviewCompleted,
    finalReviewPending: true,
    outstandingRequirements,
  };
}
