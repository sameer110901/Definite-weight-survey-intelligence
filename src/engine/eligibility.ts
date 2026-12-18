import type {
  AnalysisPopulation,
  DataQualityIssue,
  IssueOverrideRecord,
  MeasurementDevice,
  MeasurementEligibilityResult,
  PassengerCategory,
  PassengerMeasurement,
  QualityThresholds,
  Survey,
} from '../types/domain';

export const RECOGNISABLE_PASSENGER_CATEGORIES: ReadonlySet<PassengerCategory> = new Set([
  'Adult (All)',
  'Male',
  'Female',
  'Child',
  'Infant',
  'Other',
]);

export function isAdultPassengerCategory(category: PassengerCategory): boolean {
  // 'Adult (All)' represents an individual adult whose sex was not recorded,
  // never a pre-aggregated sum. Never overlaps with Male or Female at row level.
  return category === 'Male' || category === 'Female' || category === 'Adult (All)';
}

export function matchesAnalysisPopulation(
  category: PassengerCategory,
  population: AnalysisPopulation
): boolean {
  switch (population) {
    case 'all_adults':
      return isAdultPassengerCategory(category);
    case 'male':
      return category === 'Male';
    case 'female':
      return category === 'Female';
    case 'children':
      return category === 'Child';
    case 'infants':
      return category === 'Infant';
    case 'all_recorded':
      return RECOGNISABLE_PASSENGER_CATEGORIES.has(category);
    default:
      return isAdultPassengerCategory(category);
  }
}

export function getPopulationLabel(population: AnalysisPopulation): string {
  switch (population) {
    case 'all_adults':
      return 'Adult passengers (Male, Female, Adult (All))';
    case 'male':
      return 'Male adults';
    case 'female':
      return 'Female adults';
    case 'children':
      return 'Children';
    case 'infants':
      return 'Infants';
    case 'all_recorded':
      return 'All recorded passengers (mixed categories)';
    default:
      return 'Adult passengers';
  }
}

export interface EligibilityContext {
  survey?: Survey;
  devicesByDeviceId: Map<string, MeasurementDevice>;
  thresholds: QualityThresholds;
  issueOverrides?: Record<string, IssueOverrideRecord>;
  duplicateMeasurementIds?: Set<string>;
  issuesByMeasurementId?: Map<string, DataQualityIssue[]>;
}

function getMassBoundsForCategory(
  category: PassengerCategory,
  thresholds: QualityThresholds
): { min: number; max: number } {
  if (category === 'Child') {
    return { min: thresholds.minChildMassKg, max: thresholds.maxChildMassKg };
  }
  if (category === 'Infant') {
    return { min: thresholds.minInfantMassKg, max: thresholds.maxInfantMassKg };
  }
  return { min: thresholds.minAdultMassKg, max: thresholds.maxAdultMassKg };
}

function isIssueExcusedByReviewer(
  issueId: string,
  overrides?: Record<string, IssueOverrideRecord>
): IssueOverrideRecord | undefined {
  if (!overrides) return undefined;
  const ov = overrides[issueId];
  if (!ov) return undefined;
  if (ov.status === 'Accepted Exception' || ov.status === 'Resolved') {
    return ov;
  }
  return undefined;
}

function isIssueExcludedByReviewer(
  issueId: string,
  overrides?: Record<string, IssueOverrideRecord>
): IssueOverrideRecord | undefined {
  if (!overrides) return undefined;
  const ov = overrides[issueId];
  if (ov && ov.status === 'Excluded') {
    return ov;
  }
  return undefined;
}

export function evaluateMeasurementEligibility(
  measurement: PassengerMeasurement,
  context: EligibilityContext
): MeasurementEligibilityResult {
  const { survey, devicesByDeviceId, thresholds, issueOverrides, duplicateMeasurementIds, issuesByMeasurementId } =
    context;

  const descriptiveBlocking: string[] = [];
  const surveyBlocking: string[] = [];
  const warningIssues: string[] = [];
  const overrideRecords: IssueOverrideRecord[] = [];

  const linkedIssues = issuesByMeasurementId?.get(measurement.id) || [];
  let explicitlyExcludedByIssue = false;

  for (const iss of linkedIssues) {
    const ov = issueOverrides?.[iss.id];
    if (ov) {
      overrideRecords.push(ov);
      if (ov.status === 'Excluded') {
        explicitlyExcludedByIssue = true;
      }
    }
  }

  // 1. Explicit exclusion
  if (measurement.isExcluded || explicitlyExcludedByIssue) {
    descriptiveBlocking.push('Measurement is explicitly excluded from analysis.');
  }

  // 2. Numeric, finite, positive, kg-normalised mass
  const hasValidMassNumber =
    typeof measurement.measuredMassKg === 'number' &&
    Number.isFinite(measurement.measuredMassKg) &&
    measurement.measuredMassKg > 0;

  if (!hasValidMassNumber) {
    descriptiveBlocking.push(
      `Invalid or non-positive measured mass (${String(measurement.measuredMassKg)}).`
    );
  }

  if (measurement.unit !== 'kg') {
    const unitOv = isIssueExcusedByReviewer(`ISS-VAL-UNIT-${measurement.id}`, issueOverrides);
    if (unitOv) {
      warningIssues.push(`Unit '${measurement.unit}' accepted by reviewer (${unitOv.reviewerName}).`);
    } else {
      descriptiveBlocking.push(`Mass unit '${measurement.unit}' is not normalised to kg.`);
    }
  }

  // 3. Recognisable passenger category
  const hasRecognisableCategory = RECOGNISABLE_PASSENGER_CATEGORIES.has(
    measurement.passengerCategory
  );
  if (!hasRecognisableCategory) {
    descriptiveBlocking.push(
      `Unrecognised passenger category ('${String(measurement.passengerCategory)}').`
    );
  }

  // 4. Configured plausibility range
  if (hasValidMassNumber && hasRecognisableCategory) {
    const { min, max } = getMassBoundsForCategory(measurement.passengerCategory, thresholds);
    if (measurement.measuredMassKg < min || measurement.measuredMassKg > max) {
      const limOv = isIssueExcusedByReviewer(`ISS-VAL-LIM-${measurement.id}`, issueOverrides);
      if (limOv) {
        warningIssues.push(
          `Mass ${measurement.measuredMassKg.toFixed(1)} kg outside bounds (${min}–${max} kg) but approved under Accepted Exception by ${limOv.reviewerName}.`
        );
      } else {
        descriptiveBlocking.push(
          `Measured mass (${measurement.measuredMassKg.toFixed(1)} kg) is outside plausibility range (${min}–${max} kg for ${measurement.passengerCategory}).`
        );
      }
    }
  }

  // Duplicate IDs block descriptive & survey eligibility unless resolved
  if (duplicateMeasurementIds?.has(measurement.id)) {
    const dupIdOv = isIssueExcusedByReviewer(`ISS-DUP-ID-${measurement.id}`, issueOverrides);
    if (!dupIdOv) {
      descriptiveBlocking.push(`Duplicate Measurement ID '${measurement.id}' requires resolution.`);
    }
  }

  const descriptiveEligible = descriptiveBlocking.length === 0;

  // --- LEVEL 2: SURVEY ELIGIBILITY ---
  if (!measurement.surveyId?.trim()) {
    surveyBlocking.push('Survey ID is missing.');
  } else if (survey && measurement.surveyId !== survey.id) {
    surveyBlocking.push(`Measurement belongs to survey '${measurement.surveyId}', not '${survey.id}'.`);
  }

  if (!measurement.date?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(measurement.date.trim())) {
    const ov = isIssueExcusedByReviewer(`ISS-MIS-DAT-${measurement.id}`, issueOverrides);
    if (!ov) surveyBlocking.push('Valid measurement date (YYYY-MM-DD) is missing.');
  }

  if (!measurement.flightNumber?.trim()) {
    const ov = isIssueExcusedByReviewer(`ISS-MIS-FLT-${measurement.id}`, issueOverrides);
    if (!ov) surveyBlocking.push('Flight number is missing.');
  }

  if (
    !measurement.originAirport?.trim() ||
    !measurement.destinationAirport?.trim() ||
    !measurement.routeCode?.trim()
  ) {
    const ov = isIssueExcusedByReviewer(`ISS-MIS-RTE-${measurement.id}`, issueOverrides);
    if (!ov) surveyBlocking.push('Origin, destination, or route code is incomplete.');
  }

  if (!measurement.direction) {
    surveyBlocking.push('Flight direction (Outbound/Inbound) is missing.');
  } else if (survey && survey.routes.length > 0 && measurement.routeCode) {
    const matchedRoute = survey.routes.find((r) => r.routeCode === measurement.routeCode);
    if (
      matchedRoute &&
      matchedRoute.directionScope !== 'Both' &&
      matchedRoute.directionScope !== measurement.direction
    ) {
      surveyBlocking.push(
        `Route ${matchedRoute.routeCode} scope requires ${matchedRoute.directionScope} direction, found ${measurement.direction}.`
      );
    }
  }

  // Device & calibration checks
  const device = measurement.deviceId ? devicesByDeviceId.get(measurement.deviceId) : undefined;
  let effectiveCalibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified' =
    measurement.calibrationStatus || 'Unverified';

  if (!measurement.deviceId?.trim()) {
    const ov = isIssueExcusedByReviewer(`ISS-MIS-DEV-${measurement.id}`, issueOverrides);
    if (!ov) surveyBlocking.push('Measurement device ID is missing.');
    effectiveCalibrationStatus = 'Missing';
  } else if (!device) {
    const ov = isIssueExcusedByReviewer(`ISS-CAL-UNREG-${measurement.id}`, issueOverrides);
    if (!ov) {
      surveyBlocking.push(`Device '${measurement.deviceId}' is not registered in device inventory.`);
    }
    if (effectiveCalibrationStatus === 'Verified') {
      effectiveCalibrationStatus = 'Unverified';
    }
  } else {
    const expiredByDate =
      Boolean(device.calibrationExpiryDate) &&
      Boolean(measurement.date) &&
      measurement.date > device.calibrationExpiryDate;

    if (expiredByDate || measurement.calibrationStatus === 'Expired') {
      effectiveCalibrationStatus = 'Expired';
    } else if (!device.calibrationCertRef?.trim() || measurement.calibrationStatus === 'Missing') {
      effectiveCalibrationStatus = 'Missing';
    }

    if (measurement.measuredMassKg > device.maxCapacityKg) {
      const ov = isIssueExcusedByReviewer(`ISS-VAL-CAP-${measurement.id}`, issueOverrides);
      if (!ov) {
        surveyBlocking.push(
          `Measured mass (${measurement.measuredMassKg.toFixed(1)} kg) exceeds device ${device.deviceId} capacity (${device.maxCapacityKg} kg).`
        );
      }
    }
  }

  const requireVerifiedCalibration = survey?.requireVerifiedCalibration ?? true;
  if (requireVerifiedCalibration && effectiveCalibrationStatus !== 'Verified') {
    const certOv = isIssueExcusedByReviewer(`ISS-CAL-CERT-${measurement.id}`, issueOverrides);
    const expOv = isIssueExcusedByReviewer(`ISS-CAL-EXP-${measurement.id}`, issueOverrides);
    const unregOv = isIssueExcusedByReviewer(`ISS-CAL-UNREG-${measurement.id}`, issueOverrides);
    if (!certOv && !expOv && !unregOv) {
      surveyBlocking.push(
        `Device calibration status is '${effectiveCalibrationStatus}' (verified calibration required).`
      );
    } else {
      warningIssues.push(
        `Calibration status '${effectiveCalibrationStatus}' accepted via documented reviewer override.`
      );
    }
  }

  // Personal belongings & hand baggage inclusion checks (never assume Unknown === Yes)
  const personalBelongings = measurement.personalBelongingsIncluded ?? 'Unknown';
  const handBaggage = measurement.handBaggageIncluded ?? 'Unknown';
  const inclusionSource = measurement.inclusionSource ?? 'explicit';
  const protocolVerified = personalBelongings === 'Yes' && handBaggage === 'Yes';

  if (personalBelongings === 'Unknown' || handBaggage === 'Unknown') {
    const ov = isIssueExcusedByReviewer(`ISS-MIS-PROT-${measurement.id}`, issueOverrides);
    if (ov) {
      warningIssues.push(
        `Unknown baggage/belongings inclusion accepted under reviewer exception (${ov.reviewerName}).`
      );
    } else {
      surveyBlocking.push(
        `Baggage/personal-belongings inclusion is Unknown (personal: ${personalBelongings}, hand baggage: ${handBaggage}). Cannot assume affirmative protocol compliance.`
      );
    }
  } else if (personalBelongings === 'No' || handBaggage === 'No') {
    const ov = isIssueExcusedByReviewer(`ISS-VAL-PROT-${measurement.id}`, issueOverrides);
    if (ov) {
      warningIssues.push(
        `Non-standard inclusion protocol (personal: ${personalBelongings}, hand baggage: ${handBaggage}) accepted via exception (${ov.reviewerName}).`
      );
    } else {
      surveyBlocking.push(
        `Measurement protocol incomplete: personal belongings (${personalBelongings}) or hand baggage (${handBaggage}) excluded.`
      );
    }
  }

  if (inclusionSource === 'legacy-unverified') {
    warningIssues.push(
      'Inclusion values migrated from legacy workspace without original affirmative proof (legacy/unverified).'
    );
  }

  // Any remaining unresolved Critical or High data quality issues linked to this record
  for (const iss of linkedIssues) {
    const effectiveStatus = issueOverrides?.[iss.id]?.status || iss.reviewStatus;
    if (
      (iss.severity === 'Critical' || (iss.severity === 'High' && iss.category === 'Duplicate Detection')) &&
      (effectiveStatus === 'Open' || effectiveStatus === 'Under Review')
    ) {
      if (!surveyBlocking.includes(iss.description)) {
        surveyBlocking.push(`Unresolved ${iss.severity} issue (${iss.id}): ${iss.description}`);
      }
    } else if (
      (iss.severity === 'Medium' || iss.severity === 'Low') &&
      (effectiveStatus === 'Open' || effectiveStatus === 'Under Review')
    ) {
      warningIssues.push(`${iss.severity} QA warning (${iss.id}): ${iss.description}`);
    }
  }

  // Manual flagging warning when no specific issue exists
  if (measurement.isFlagged && linkedIssues.length === 0) {
    warningIssues.push('Record was manually flagged for review.');
  }

  if (!measurement.notes?.trim()) {
    warningIssues.push('No operator notes attached.');
  }

  const allBlockingIssues = [...descriptiveBlocking, ...surveyBlocking];
  const surveyEligible = descriptiveEligible && surveyBlocking.length === 0;
  const allAdultEligible =
    surveyEligible &&
    hasRecognisableCategory &&
    isAdultPassengerCategory(measurement.passengerCategory);

  const hasReviewerOverride = overrideRecords.length > 0;

  let explanation = '';
  if (allAdultEligible) {
    explanation = hasReviewerOverride
      ? 'Survey-eligible and All-Adult eligible (includes documented reviewer override).'
      : 'Passes all descriptive, protocol, calibration, and survey-eligibility checks; included in All-Adult statistics.';
  } else if (surveyEligible) {
    explanation = `Passes survey-eligibility checks for category '${measurement.passengerCategory}', but excluded from All-Adult adult-only averages.`;
  } else if (descriptiveEligible) {
    explanation = `Descriptive-eligible only (exploratory analysis). Excluded from formal survey sufficiency due to: ${surveyBlocking.join(' ')}`;
  } else {
    explanation = `Ineligible for descriptive and survey analysis: ${allBlockingIssues.join(' ')}`;
  }

  return {
    measurementId: measurement.id,
    descriptiveEligible,
    surveyEligible,
    allAdultEligible,
    baggageInclusionStatus: {
      personalBelongings,
      handBaggage,
      source: inclusionSource,
      protocolVerified,
    },
    calibrationStatus: effectiveCalibrationStatus,
    blockingIssues: allBlockingIssues,
    warningIssues,
    explanation,
    hasReviewerOverride,
    overrideRecords,
  };
}

export function buildEligibilityMap(
  measurements: PassengerMeasurement[],
  context: Omit<EligibilityContext, 'duplicateMeasurementIds'>
): Map<string, MeasurementEligibilityResult> {
  const idCounts = new Map<string, number>();
  for (const m of measurements) {
    idCounts.set(m.id, (idCounts.get(m.id) || 0) + 1);
  }
  const duplicateMeasurementIds = new Set<string>();
  for (const [id, count] of idCounts.entries()) {
    if (count > 1) duplicateMeasurementIds.add(id);
  }

  const fullContext: EligibilityContext = {
    ...context,
    duplicateMeasurementIds,
  };

  const results = new Map<string, MeasurementEligibilityResult>();
  for (const m of measurements) {
    // Preserve last or keyed carefully if duplicate ID exists
    results.set(m.id, evaluateMeasurementEligibility(m, fullContext));
  }
  return results;
}

export function getDescriptiveEligibleMeasurements(
  measurements: PassengerMeasurement[],
  context: Omit<EligibilityContext, 'duplicateMeasurementIds'>
): PassengerMeasurement[] {
  const map = buildEligibilityMap(measurements, context);
  return measurements.filter((m) => map.get(m.id)?.descriptiveEligible);
}

export function getSurveyEligibleMeasurements(
  measurements: PassengerMeasurement[],
  context: Omit<EligibilityContext, 'duplicateMeasurementIds'>
): PassengerMeasurement[] {
  const map = buildEligibilityMap(measurements, context);
  return measurements.filter((m) => map.get(m.id)?.surveyEligible);
}

export function getAllAdultEligibleMeasurements(
  measurements: PassengerMeasurement[],
  context: Omit<EligibilityContext, 'duplicateMeasurementIds'>,
  basis: 'survey' | 'descriptive' = 'survey'
): PassengerMeasurement[] {
  const map = buildEligibilityMap(measurements, context);
  return measurements.filter((m) => {
    const res = map.get(m.id);
    if (!res) return false;
    const baseOk = basis === 'survey' ? res.surveyEligible : res.descriptiveEligible;
    return baseOk && isAdultPassengerCategory(m.passengerCategory);
  });
}

export function getCategoryEligibleMeasurements(
  measurements: PassengerMeasurement[],
  population: AnalysisPopulation,
  context: Omit<EligibilityContext, 'duplicateMeasurementIds'>,
  basis: 'survey' | 'descriptive' = 'survey'
): PassengerMeasurement[] {
  const map = buildEligibilityMap(measurements, context);
  return measurements.filter((m) => {
    const res = map.get(m.id);
    if (!res) return false;
    const baseOk = basis === 'survey' ? res.surveyEligible : res.descriptiveEligible;
    return baseOk && matchesAnalysisPopulation(m.passengerCategory, population);
  });
}
