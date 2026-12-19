import type {
  CalculationMode,
  MeasurementEligibilityResult,
  MethodologyConfig,
  PassengerCategory,
  PassengerMeasurement,
  SamplingAllocationRow,
  SamplingPlan,
} from '../types/domain';
import {
  isAdultPassengerCategory,
  RECOGNISABLE_PASSENGER_CATEGORIES,
} from './eligibility';

export interface StatisticalSampleSizeOutput {
  valid: boolean;
  errors: string[];
  nRaw: number | null;
  nCeil: number | null;
  absoluteMarginKg: number | null;
  z: number;
}

export const EASA_REGULATORY_CONSTANTS = {
  confidenceLevel: 95 as const,
  zCritical: 1.96,
  allAdultRelativeAccuracy: 0.01,
  genderRelativeAccuracy: 0.02,
  baggageRelativeAccuracy: 0.01,
  baggageMinSample: 2000,
  largeAircraftSeatThreshold: 40,
  largeAircraftMinSample: 2000,
  smallAircraftSeatMultiplier: 50,
  regulatoryEdition: 'EASA Easy Access Rules for Air Operations — Revision 24 (March 2026)',
  regulatoryRefs: 'AMC2 CAT.POL.MAB.100(e), GM2 CAT.POL.MAB.100(e), GM3 CAT.POL.MAB.100(e)',
} as const;

export function getCalculationModeLabel(mode?: CalculationMode): string {
  switch (mode) {
    case 'descriptive_general':
      return 'General Descriptive Statistical Analysis';
    case 'sensitivity_internal':
      return 'Internal Sensitivity Analysis (Non-Regulatory)';
    case 'easa_regulatory':
    default:
      return 'EASA Regulatory Calculation Mode (95% CI locked)';
  }
}

export function resolveEffectiveConfidenceLevel(
  requestedLevel: 90 | 95 | 98 | 99,
  mode: CalculationMode = 'easa_regulatory'
): 90 | 95 | 98 | 99 {
  if (mode === 'easa_regulatory') {
    return 95;
  }
  return requestedLevel;
}

export interface SamplingCalculationResult {
  valid: boolean;
  validationErrors: string[];
  regulatoryWarnings: string[];
  calculationMode: CalculationMode;
  calculationModeLabel: string;
  effectiveConfidenceLevel: 90 | 95 | 98 | 99;
  zValue: number;
  regulatoryMinimum: number;
  regulatoryFormulaText: string;
  allAdultAbsoluteMarginKg: number | null;
  allAdultStatisticalSample: number | null;
  allAdultRequiredSample: number | null;
  maleAbsoluteMarginKg: number | null;
  maleStatisticalSample: number | null;
  femaleAbsoluteMarginKg: number | null;
  femaleStatisticalSample: number | null;
  separateGenderSumSample: number | null;
  finalRequiredSample: number;
  determiningFactor: string;
  plannedSampleTotal: number;
  plannedFlightsTotal: number;
  estimatedFlightsNeeded: number;
  baggageStatisticalSample: number | null;
  baggageRequiredSample: number | null;
  allocationAlerts: string[];
  assumptions: string[];
  formulaTrace: {
    regulatorySourceRef: string;
    allAdultFormula: string;
    maleFormula: string | null;
    femaleFormula: string | null;
  };
}

export function getZCriticalValue(confidenceLevel: 90 | 95 | 98 | 99): number {
  switch (confidenceLevel) {
    case 90:
      return 1.6449;
    case 95:
      return 1.96;
    case 98:
      return 2.3263;
    case 99:
      return 2.5758;
    default:
      return 1.96;
  }
}

export function validateSamplingPlanInputs(plan: SamplingPlan): string[] {
  const errors: string[] = [];
  if (!Number.isFinite(plan.seatingCapacity) || plan.seatingCapacity < 1) {
    errors.push('Aircraft seating capacity must be a positive integer (>= 1).');
  }
  if (!Number.isFinite(plan.estimatedMeanKg) || plan.estimatedMeanKg <= 0) {
    errors.push('Estimated All-Adult mean mass must be positive (> 0 kg).');
  }
  if (!Number.isFinite(plan.estimatedStdDevKg) || plan.estimatedStdDevKg < 0) {
    errors.push('Estimated All-Adult standard deviation must be non-negative (>= 0 kg).');
  }
  if (![90, 95, 98, 99].includes(plan.confidenceLevel)) {
    errors.push('Confidence level must be 90%, 95%, 98%, or 99%.');
  }
  if (
    !Number.isFinite(plan.targetRelativeAccuracy) ||
    plan.targetRelativeAccuracy <= 0 ||
    plan.targetRelativeAccuracy > 0.5
  ) {
    errors.push('All-Adult target relative accuracy must be > 0% and <= 50%.');
  }
  if (!Number.isFinite(plan.expectedPassengersPerFlight) || plan.expectedPassengersPerFlight < 1) {
    errors.push('Expected passengers per flight must be at least 1.');
  }

  if (plan.includeSeparateGenderTargets) {
    if (!Number.isFinite(plan.maleEstimatedMeanKg) || plan.maleEstimatedMeanKg <= 0) {
      errors.push('Estimated Male mean mass must be positive (> 0 kg).');
    }
    if (!Number.isFinite(plan.maleEstimatedStdDevKg) || plan.maleEstimatedStdDevKg < 0) {
      errors.push('Estimated Male standard deviation must be non-negative.');
    }
    if (!Number.isFinite(plan.femaleEstimatedMeanKg) || plan.femaleEstimatedMeanKg <= 0) {
      errors.push('Estimated Female mean mass must be positive (> 0 kg).');
    }
    if (!Number.isFinite(plan.femaleEstimatedStdDevKg) || plan.femaleEstimatedStdDevKg < 0) {
      errors.push('Estimated Female standard deviation must be non-negative.');
    }
    if (
      !Number.isFinite(plan.genderRelativeAccuracy) ||
      plan.genderRelativeAccuracy <= 0 ||
      plan.genderRelativeAccuracy > 0.5
    ) {
      errors.push('Gender target relative accuracy must be > 0% and <= 50%.');
    }
  }

  if (!Number.isFinite(plan.baggageEstimatedMeanKg) || plan.baggageEstimatedMeanKg <= 0) {
    errors.push('Estimated checked baggage mean mass must be positive (> 0 kg).');
  }
  if (!Number.isFinite(plan.baggageEstimatedStdDevKg) || plan.baggageEstimatedStdDevKg < 0) {
    errors.push('Estimated checked baggage standard deviation must be non-negative.');
  }
  if (
    !Number.isFinite(plan.baggageTargetRelAccuracy) ||
    plan.baggageTargetRelAccuracy <= 0 ||
    plan.baggageTargetRelAccuracy > 0.5
  ) {
    errors.push('Checked baggage target relative accuracy must be > 0% and <= 50%.');
  }

  return errors;
}

export function calculateRegulatoryMinimum(
  seatingCapacity: number,
  methodology: MethodologyConfig,
  calculationMode: CalculationMode = 'easa_regulatory'
): { minimum: number; formulaText: string } {
  const safeSeats = Number.isFinite(seatingCapacity) && seatingCapacity >= 1 ? Math.round(seatingCapacity) : 1;
  const seatThreshold =
    calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.largeAircraftSeatThreshold
      : methodology.largeAircraftSeatThreshold;
  const largeMinSample =
    calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.largeAircraftMinSample
      : methodology.largeAircraftMinSample;
  const smallMultiplier =
    calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.smallAircraftSeatMultiplier
      : methodology.smallAircraftSeatMultiplier;
  const labelPrefix =
    calculationMode === 'easa_regulatory'
      ? 'immutable EASA AMC2 CAT.POL.MAB.100(e) rule'
      : 'configured methodology rule';

  if (safeSeats >= seatThreshold) {
    return {
      minimum: largeMinSample,
      formulaText: `Aircraft seating capacity (${safeSeats}) >= ${seatThreshold} seats -> ${largeMinSample.toLocaleString()} passengers (${labelPrefix}).`,
    };
  }
  const minVal = safeSeats * smallMultiplier;
  return {
    minimum: minVal,
    formulaText: `Aircraft seating capacity (${safeSeats}) < ${seatThreshold} seats -> ${smallMultiplier} × ${safeSeats} = ${minVal.toLocaleString()} passengers (${labelPrefix}).`,
  };
}

export function calculateStatisticalSampleSize(
  meanKg: number,
  stdDevKg: number,
  confidenceLevel: 90 | 95 | 98 | 99,
  relativeAccuracy: number
): StatisticalSampleSizeOutput {
  const errors: string[] = [];
  if (!Number.isFinite(meanKg) || meanKg <= 0) {
    errors.push('Estimated mean must be positive (> 0 kg).');
  }
  if (!Number.isFinite(stdDevKg) || stdDevKg < 0) {
    errors.push('Estimated standard deviation must be non-negative (>= 0 kg).');
  }
  if (![90, 95, 98, 99].includes(confidenceLevel)) {
    errors.push('Confidence level must be 90, 95, 98, or 99.');
  }
  if (!Number.isFinite(relativeAccuracy) || relativeAccuracy <= 0 || relativeAccuracy > 0.5) {
    errors.push('Relative accuracy must be between 0 and 0.5 (0%–50%).');
  }

  const z = getZCriticalValue(confidenceLevel);
  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      nRaw: null,
      nCeil: null,
      absoluteMarginKg: null,
      z,
    };
  }

  const absoluteMarginKg = relativeAccuracy * meanKg;
  const ratio = (z * stdDevKg) / absoluteMarginKg;
  const nRaw = ratio * ratio;
  const nCeil = Math.ceil(nRaw);

  if (!Number.isFinite(nRaw) || !Number.isFinite(nCeil)) {
    return {
      valid: false,
      errors: ['Calculated sample size is not finite.'],
      nRaw: null,
      nCeil: null,
      absoluteMarginKg,
      z,
    };
  }

  return {
    valid: true,
    errors: [],
    nRaw,
    nCeil,
    absoluteMarginKg,
    z,
  };
}

export function evaluateSamplingPlan(
  plan: SamplingPlan,
  methodology: MethodologyConfig
): SamplingCalculationResult {
  const calculationMode: CalculationMode =
    plan.calculationMode || methodology.calculationMode || 'easa_regulatory';
  const calculationModeLabel = getCalculationModeLabel(calculationMode);
  const effectiveConfidenceLevel = resolveEffectiveConfidenceLevel(
    plan.confidenceLevel,
    calculationMode
  );

  const validationErrors = validateSamplingPlanInputs(plan);
  const regulatoryWarnings: string[] = [];

  if (calculationMode === 'easa_regulatory') {
    if (plan.confidenceLevel !== EASA_REGULATORY_CONSTANTS.confidenceLevel) {
      validationErrors.push(
        `EASA regulatory mode requires 95% confidence (z = 1.96 per GM2 CAT.POL.MAB.100(e)); received ${plan.confidenceLevel}%. Switch to Internal Sensitivity Analysis to evaluate non-95% intervals.`
      );
    }
    if (plan.targetRelativeAccuracy > EASA_REGULATORY_CONSTANTS.allAdultRelativeAccuracy + 1e-9) {
      const msg = `All-Adult relative accuracy target (${(plan.targetRelativeAccuracy * 100).toFixed(2)}%) exceeds the mandatory EASA AMC2 CAT.POL.MAB.100(e) limit of 1.00%.`;
      validationErrors.push(msg);
      regulatoryWarnings.push(msg);
    }
    if (
      plan.includeSeparateGenderTargets &&
      plan.genderRelativeAccuracy > EASA_REGULATORY_CONSTANTS.genderRelativeAccuracy + 1e-9
    ) {
      const msg = `Separate Male/Female relative accuracy target (${(plan.genderRelativeAccuracy * 100).toFixed(2)}%) exceeds the mandatory EASA AMC2 CAT.POL.MAB.100(e) limit of 2.00%.`;
      validationErrors.push(msg);
      regulatoryWarnings.push(msg);
    }
    if (plan.baggageTargetRelAccuracy > EASA_REGULATORY_CONSTANTS.baggageRelativeAccuracy + 1e-9) {
      const msg = `Checked-baggage relative accuracy target (${(plan.baggageTargetRelAccuracy * 100).toFixed(2)}%) exceeds the mandatory EASA AMC2 CAT.POL.MAB.100(e) limit of 1.00%.`;
      validationErrors.push(msg);
      regulatoryWarnings.push(msg);
    }
    if (plan.baggageMinimumSample < EASA_REGULATORY_CONSTANTS.baggageMinSample) {
      const msg = `Checked-baggage minimum sample (${plan.baggageMinimumSample.toLocaleString()} pieces) is below the mandatory EASA AMC2 CAT.POL.MAB.100(e) minimum of ${EASA_REGULATORY_CONSTANTS.baggageMinSample.toLocaleString()} pieces.`;
      validationErrors.push(msg);
      regulatoryWarnings.push(msg);
    }
  }

  const reg = calculateRegulatoryMinimum(plan.seatingCapacity, methodology, calculationMode);

  const allAdultCalc = calculateStatisticalSampleSize(
    plan.estimatedMeanKg,
    plan.estimatedStdDevKg,
    effectiveConfidenceLevel,
    plan.targetRelativeAccuracy
  );

  const allAdultRequiredSample =
    allAdultCalc.nCeil !== null ? Math.max(allAdultCalc.nCeil, reg.minimum) : null;

  let maleAbsoluteMarginKg: number | null = null;
  let maleStatisticalSample: number | null = null;
  let femaleAbsoluteMarginKg: number | null = null;
  let femaleStatisticalSample: number | null = null;
  let separateGenderSumSample: number | null = null;
  let maleFormula: string | null = null;
  let femaleFormula: string | null = null;

  if (plan.includeSeparateGenderTargets) {
    const maleCalc = calculateStatisticalSampleSize(
      plan.maleEstimatedMeanKg,
      plan.maleEstimatedStdDevKg,
      effectiveConfidenceLevel,
      plan.genderRelativeAccuracy
    );
    const femaleCalc = calculateStatisticalSampleSize(
      plan.femaleEstimatedMeanKg,
      plan.femaleEstimatedStdDevKg,
      effectiveConfidenceLevel,
      plan.genderRelativeAccuracy
    );
    maleAbsoluteMarginKg = maleCalc.absoluteMarginKg;
    maleStatisticalSample = maleCalc.nCeil;
    femaleAbsoluteMarginKg = femaleCalc.absoluteMarginKg;
    femaleStatisticalSample = femaleCalc.nCeil;
    if (maleCalc.nCeil !== null && femaleCalc.nCeil !== null) {
      // Mutually exclusive sex-stratified adult cohorts (Male + Female)
      separateGenderSumSample = maleCalc.nCeil + femaleCalc.nCeil;
    }
    if (maleCalc.nCeil !== null && maleCalc.absoluteMarginKg !== null) {
      maleFormula = `ceil((${maleCalc.z} × ${plan.maleEstimatedStdDevKg} / (${plan.genderRelativeAccuracy} × ${plan.maleEstimatedMeanKg}))²) = ${maleCalc.nCeil}`;
    }
    if (femaleCalc.nCeil !== null && femaleCalc.absoluteMarginKg !== null) {
      femaleFormula = `ceil((${femaleCalc.z} × ${plan.femaleEstimatedStdDevKg} / (${plan.genderRelativeAccuracy} × ${plan.femaleEstimatedMeanKg}))²) = ${femaleCalc.nCeil}`;
    }
  }

  let finalRequiredSample = allAdultRequiredSample ?? reg.minimum;
  let determiningFactor =
    allAdultCalc.nCeil === null
      ? `Configured Numerical Minimum (${reg.minimum.toLocaleString()} pax) — statistical inputs incomplete`
      : allAdultCalc.nCeil >= reg.minimum
      ? `All-Adult Statistical Requirement (${allAdultCalc.nCeil.toLocaleString()} pax at ${(plan.targetRelativeAccuracy * 100).toFixed(1)}% relative accuracy)`
      : `Configured Numerical Minimum (${reg.minimum.toLocaleString()} pax under ${methodology.frameworkName})`;

  if (
    plan.includeSeparateGenderTargets &&
    separateGenderSumSample !== null &&
    separateGenderSumSample > finalRequiredSample
  ) {
    finalRequiredSample = separateGenderSumSample;
    determiningFactor = `Separate Mutually Exclusive Male + Female Targets (${maleStatisticalSample?.toLocaleString()} Male + ${femaleStatisticalSample?.toLocaleString()} Female at ${(plan.genderRelativeAccuracy * 100).toFixed(1)}% relative accuracy)`;
  }

  const plannedSampleTotal = plan.allocations.reduce(
    (sum, row) => sum + Math.max(0, Number(row.targetPassengers) || 0),
    0
  );
  const plannedFlightsTotal = plan.allocations.reduce(
    (sum, row) => sum + Math.max(0, Number(row.plannedFlights) || 0),
    0
  );
  const safePaxPerFlight =
    Number.isFinite(plan.expectedPassengersPerFlight) && plan.expectedPassengersPerFlight >= 1
      ? plan.expectedPassengersPerFlight
      : 1;
  const estimatedFlightsNeeded = Math.ceil(finalRequiredSample / safePaxPerFlight);

  const bagCalc = calculateStatisticalSampleSize(
    plan.baggageEstimatedMeanKg,
    plan.baggageEstimatedStdDevKg,
    effectiveConfidenceLevel,
    plan.baggageTargetRelAccuracy
  );
  const effectiveBaggageMinimum =
    calculationMode === 'easa_regulatory'
      ? EASA_REGULATORY_CONSTANTS.baggageMinSample
      : plan.baggageMinimumSample;
  const baggageRequiredSample =
    bagCalc.nCeil !== null ? Math.max(bagCalc.nCeil, effectiveBaggageMinimum) : null;

  const allocationAlerts = validateSampleAllocation(
    plan.allocations,
    finalRequiredSample,
    plan.numberOfRoutes,
    plan.includeSeparateGenderTargets
  );

  const assumptions = [
    `Calculation mode: ${calculationModeLabel}.`,
    `Regulatory source: ${EASA_REGULATORY_CONSTANTS.regulatoryEdition} (${EASA_REGULATORY_CONSTANTS.regulatoryRefs}).`,
    `Planning approximation assumes simple random / independent observations: n = ceil((z × s / E)²), where E = r × estimated mean.`,
    `Effective confidence level ${effectiveConfidenceLevel}% corresponds to normal critical value z = ${allAdultCalc.z.toFixed(4)}.`,
    `If passengers are sampled in flight clusters rather than independently, intra-flight correlation may increase the required sample size.`,
    `All-Adult total is never added to Male + Female subgroup targets because Male and Female passengers are subsets of the adult population.`,
    `Separate Male and Female targets are assessed independently using actual survey-eligible Male and Female observations.`,
    `Numerical sample calculations support survey design only and do not establish regulatory approval or representativeness on their own.`,
  ];

  const allAdultFormula =
    allAdultCalc.nCeil !== null
      ? `ceil((${allAdultCalc.z} × ${plan.estimatedStdDevKg} / (${plan.targetRelativeAccuracy} × ${plan.estimatedMeanKg}))²) = ${allAdultCalc.nCeil}`
      : 'Statistical inputs invalid or incomplete';

  return {
    valid: validationErrors.length === 0,
    validationErrors,
    regulatoryWarnings,
    calculationMode,
    calculationModeLabel,
    effectiveConfidenceLevel,
    zValue: allAdultCalc.z,
    regulatoryMinimum: reg.minimum,
    regulatoryFormulaText: reg.formulaText,
    allAdultAbsoluteMarginKg: allAdultCalc.absoluteMarginKg,
    allAdultStatisticalSample: allAdultCalc.nCeil,
    allAdultRequiredSample,
    maleAbsoluteMarginKg,
    maleStatisticalSample,
    femaleAbsoluteMarginKg,
    femaleStatisticalSample,
    separateGenderSumSample,
    finalRequiredSample,
    determiningFactor,
    plannedSampleTotal,
    plannedFlightsTotal,
    estimatedFlightsNeeded,
    baggageStatisticalSample: bagCalc.nCeil,
    baggageRequiredSample,
    allocationAlerts,
    assumptions,
    formulaTrace: {
      regulatorySourceRef: `${EASA_REGULATORY_CONSTANTS.regulatoryEdition} · ${EASA_REGULATORY_CONSTANTS.regulatoryRefs}`,
      allAdultFormula,
      maleFormula,
      femaleFormula,
    },
  };
}

export function validateSampleAllocation(
  allocations: SamplingAllocationRow[],
  finalRequiredSample: number,
  declaredRoutes: number,
  includeSeparateGenderTargets: boolean
): string[] {
  const alerts: string[] = [];
  if (allocations.length === 0) {
    alerts.push('No flight groups or routes have been allocated in the sampling plan.');
    return alerts;
  }

  const totalTarget = allocations.reduce((s, r) => s + (r.targetPassengers || 0), 0);
  if (totalTarget < finalRequiredSample) {
    alerts.push(
      `Planned allocation (${totalTarget.toLocaleString()} pax) is below the required target (${finalRequiredSample.toLocaleString()} pax) by ${(finalRequiredSample - totalTarget).toLocaleString()} observations.`
    );
  }

  const distinctRoutes = new Set(allocations.map((a) => a.routeCode.trim()).filter(Boolean));
  if (distinctRoutes.size < declaredRoutes) {
    alerts.push(
      `Only ${distinctRoutes.size} route(s) are represented in the allocation table, compared with ${declaredRoutes} declared survey route(s).`
    );
  }

  if (totalTarget > 0 && distinctRoutes.size > 1) {
    const byRoute = new Map<string, number>();
    for (const row of allocations) {
      byRoute.set(row.routeCode, (byRoute.get(row.routeCode) || 0) + row.targetPassengers);
    }
    for (const [route, count] of byRoute.entries()) {
      const share = count / totalTarget;
      if (share > 0.75) {
        alerts.push(
          `Route ${route} accounts for ${(share * 100).toFixed(0)}% of the planned sample, risking overrepresentation of a single market.`
        );
      }
    }
  }

  const directions = new Set(allocations.map((a) => a.direction));
  if (!directions.has('Both') && (!directions.has('Outbound') || !directions.has('Inbound'))) {
    alerts.push(
      'Allocation only covers one flight direction. Include both Outbound and Inbound flights unless the survey scope is strictly one-way.'
    );
  }

  if (includeSeparateGenderTargets) {
    const categories = new Set(allocations.map((a) => a.passengerCategory));
    const hasSpecificSplit = categories.has('Male') && categories.has('Female');
    const hasAll = categories.has('All') || categories.has('Adult (All)');
    if (!hasSpecificSplit && !hasAll) {
      alerts.push('Separate gender targets are enabled, but Male/Female allocation coverage is incomplete.');
    }
  }

  return alerts;
}

export function getSamplingStatusLabel(
  actualEligibleAdultCount: number,
  requiredTarget: number,
  hasCriticalOrHighIssues: boolean,
  hasPlan: boolean
): 'Not Started' | 'Planning' | 'In Progress' | 'Target Reached' | 'Review Required' {
  if (!hasPlan && actualEligibleAdultCount === 0) return 'Not Started';
  if (actualEligibleAdultCount === 0) return 'Planning';
  if (hasCriticalOrHighIssues) return 'Review Required';
  if (actualEligibleAdultCount >= requiredTarget && requiredTarget > 0) return 'Target Reached';
  return 'In Progress';
}

export interface CategorySufficiencyBreakdown {
  allAdult: {
    actual: number;
    required: number;
    met: boolean;
  };
  male: {
    actual: number;
    required: number;
    met: boolean;
  } | null;
  female: {
    actual: number;
    required: number;
    met: boolean;
  } | null;
  adultUnspecifiedCount: number;
  childCount: number;
  infantCount: number;
  surveyEligibleTotal: number;
  excludedOrIneligibleCount: number;
}

export function computeCategorySufficiency(
  measurements: PassengerMeasurement[],
  calc: SamplingCalculationResult,
  includeSeparateGenderTargets: boolean,
  eligibilityMap?: Map<string, MeasurementEligibilityResult>
): CategorySufficiencyBreakdown {
  const surveyEligible = measurements.filter((m) => {
    if (eligibilityMap) {
      return Boolean(eligibilityMap.get(m.id)?.surveyEligible);
    }
    return (
      !m.isExcluded &&
      Number.isFinite(m.measuredMassKg) &&
      m.measuredMassKg > 0 &&
      m.unit === 'kg' &&
      RECOGNISABLE_PASSENGER_CATEGORIES.has(m.passengerCategory) &&
      m.personalBelongingsIncluded === 'Yes' &&
      m.handBaggageIncluded === 'Yes' &&
      m.calibrationStatus === 'Verified' &&
      Boolean(m.flightNumber?.trim()) &&
      Boolean(m.date?.trim()) &&
      Boolean(m.routeCode?.trim())
    );
  });

  // Adult passengers only (Male + Female + non-overlapping Adult (All)); Child & Infant excluded
  const allAdultCount = surveyEligible.filter((m) =>
    isAdultPassengerCategory(m.passengerCategory)
  ).length;
  const maleCount = surveyEligible.filter((m) => m.passengerCategory === 'Male').length;
  const femaleCount = surveyEligible.filter((m) => m.passengerCategory === 'Female').length;
  const adultUnspecifiedCount = surveyEligible.filter(
    (m) => m.passengerCategory === 'Adult (All)'
  ).length;
  const childCount = surveyEligible.filter((m) => m.passengerCategory === 'Child').length;
  const infantCount = surveyEligible.filter((m) => m.passengerCategory === 'Infant').length;

  const allAdultTarget = calc.allAdultRequiredSample ?? calc.regulatoryMinimum;

  return {
    allAdult: {
      actual: allAdultCount,
      required: allAdultTarget,
      met: allAdultTarget > 0 && allAdultCount >= allAdultTarget,
    },
    male:
      includeSeparateGenderTargets && calc.maleStatisticalSample !== null
        ? {
            actual: maleCount,
            required: calc.maleStatisticalSample,
            met: maleCount >= calc.maleStatisticalSample,
          }
        : null,
    female:
      includeSeparateGenderTargets && calc.femaleStatisticalSample !== null
        ? {
            actual: femaleCount,
            required: calc.femaleStatisticalSample,
            met: femaleCount >= calc.femaleStatisticalSample,
          }
        : null,
    adultUnspecifiedCount,
    childCount,
    infantCount,
    surveyEligibleTotal: surveyEligible.length,
    excludedOrIneligibleCount: Math.max(0, measurements.length - surveyEligible.length),
  };
}
