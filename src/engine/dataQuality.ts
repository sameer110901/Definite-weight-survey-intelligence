import type {
  BaggageMeasurement,
  CalibrationRecord,
  DataQualityIssue,
  DataQualitySummary,
  IssueOverrideRecord,
  IssueReviewStatus,
  MeasurementDevice,
  PassengerMeasurement,
  QualityThresholds,
  RepresentativenessAssessmentItem,
  RepresentativenessReviewState,
  Survey,
} from '../types/domain';
import { classifyWeighingUnit, RECOGNISABLE_PASSENGER_CATEGORIES } from './eligibility';
import {
  evaluateDeviceRegulatoryCompliance,
  isPassengerWeighingDevice,
} from './equipmentCompliance';
import {
  countDistinctFlightInstances,
  getCanonicalFlightInstanceKey,
} from './statistics';

function countDecimalPlaces(num: number): number {
  if (!Number.isFinite(num)) return 0;
  const str = num.toString();
  const dot = str.indexOf('.');
  return dot === -1 ? 0 : str.length - dot - 1;
}

function parseTimeMinutes(timeStr: string): number | null {
  if (!timeStr || !/^\d{1,2}:\d{2}/.test(timeStr)) return null;
  const [h, m] = timeStr.split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function quantileSimple(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

/**
 * Identifies record IDs whose positive numeric mass lies outside 1.5 * IQR
 * within their category group. Never auto-deletes or auto-excludes them.
 */
export function detectStatisticalOutlierRecordIds(
  measurements: PassengerMeasurement[]
): Map<string, { fenceLow: number; fenceHigh: number; mass: number }> {
  const result = new Map<string, { fenceLow: number; fenceHigh: number; mass: number }>();
  const byGroup = new Map<string, PassengerMeasurement[]>();

  for (const m of measurements) {
    if (m.isExcluded || !Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) continue;
    const grp = m.passengerCategory === 'Child' ? 'Child' : m.passengerCategory === 'Infant' ? 'Infant' : 'Adult';
    const arr = byGroup.get(grp) || [];
    arr.push(m);
    byGroup.set(grp, arr);
  }

  for (const [, rows] of byGroup.entries()) {
    if (rows.length < 8) continue;
    const sorted = rows.map((r) => r.measuredMassKg).sort((a, b) => a - b);
    const q1 = quantileSimple(sorted, 0.25);
    const q3 = quantileSimple(sorted, 0.75);
    const iqr = q3 - q1;
    const fenceLow = q1 - 1.5 * iqr;
    const fenceHigh = q3 + 1.5 * iqr;
    for (const r of rows) {
      if (r.measuredMassKg < fenceLow || r.measuredMassKg > fenceHigh) {
        result.set(r.id, { fenceLow, fenceHigh, mass: r.measuredMassKg });
      }
    }
  }

  return result;
}

export function evaluateSurveyDataQuality(
  survey: Survey,
  passengerMeasurements: PassengerMeasurement[],
  baggageMeasurements: BaggageMeasurement[],
  devices: MeasurementDevice[],
  calibrationRecords: CalibrationRecord[],
  thresholds: QualityThresholds,
  issueOverrides: Record<string, IssueOverrideRecord | IssueReviewStatus> = {},
  representativenessReviews: Record<string, RepresentativenessReviewState> = {}
): DataQualitySummary {
  const paxRows = passengerMeasurements.filter((m) => m.surveyId === survey.id);
  const bagRows = baggageMeasurements.filter((b) => b.surveyId === survey.id);
  const issues: DataQualityIssue[] = [];

  const deviceMap = new Map(devices.map((d) => [d.deviceId, d]));
  const calByDevice = new Map<string, CalibrationRecord[]>();
  for (const rec of calibrationRecords) {
    const arr = calByDevice.get(rec.deviceId) || [];
    arr.push(rec);
    calByDevice.set(rec.deviceId, arr);
  }

  const getOverride = (id: string): { status: IssueReviewStatus; record?: IssueOverrideRecord } => {
    const raw = issueOverrides[id];
    if (!raw) return { status: 'Open' };
    if (typeof raw === 'string') {
      return { status: raw };
    }
    return { status: raw.status, record: raw };
  };

  let missingFieldCells = 0;
  let totalCheckedFieldCells = 0;
  let invalidMeasurementCount = 0;
  let duplicateIssueCount = 0;
  let calibrationIssueRecordCount = 0;
  let protocolIssueCount = 0;

  const seenIds = new Map<string, number>();
  const exactSignatures = new Map<string, string>();
  const timeWindowGroups = new Map<string, { id: string; minutes: number; mass: number; cat: string }[]>();

  for (const m of paxRows) {
    seenIds.set(m.id, (seenIds.get(m.id) || 0) + 1);
  }

  const outlierMap = detectStatisticalOutlierRecordIds(paxRows);

  for (const m of paxRows) {
    totalCheckedFieldCells += 9; // flight, date, route, category, mass, device, calibration, personalBelongings, handBaggage

    // 1. Missing Information
    if (!m.flightNumber?.trim()) {
      missingFieldCells++;
      const id = `ISS-MIS-FLT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: 'Flight number is missing on this passenger measurement record.',
        recommendedAction: 'Assign the operating flight number from the gate log or exclude from survey-eligible calculations.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (!m.date?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(m.date.trim())) {
      missingFieldCells++;
      const id = `ISS-MIS-DAT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: 'Measurement date is missing or malformed.',
        recommendedAction: 'Populate the flight departure/arrival date (YYYY-MM-DD) from the collection manifest.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (!m.routeCode?.trim() || !m.originAirport?.trim() || !m.destinationAirport?.trim()) {
      missingFieldCells++;
      const id = `ISS-MIS-RTE-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: 'Origin, destination, or route code is incomplete.',
        recommendedAction: 'Verify city-pair origin and destination IATA codes.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (!RECOGNISABLE_PASSENGER_CATEGORIES.has(m.passengerCategory)) {
      missingFieldCells++;
      const id = `ISS-MIS-CATINV-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: `Unrecognised passenger category '${String(m.passengerCategory)}'.`,
        recommendedAction: 'Assign Male, Female, Adult (All), Child, or Infant.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else if (
      survey.categoryConfig.requireGenderCollection &&
      m.passengerCategory === 'Adult (All)'
    ) {
      missingFieldCells++;
      const id = `ISS-MIS-CAT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Medium',
        description: 'Survey requires Male/Female classification, but record is logged as Adult (All).',
        recommendedAction: 'Verify category entry or evaluate under All-Adult scope only.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    const unitClassification = classifyWeighingUnit(m);
    if (unitClassification.requiresInfantMethodReview) {
      const id = `ISS-INF-LEG-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Measurement Validation',
        severity: 'Medium',
        description: unitClassification.explanation,
        recommendedAction:
          'Confirm whether this infant occupied a separate seat or should be logged as part of a paired adult-infant weighing unit in future surveys. Do not invent or subtract an assumed infant mass.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (!m.deviceId?.trim()) {
      missingFieldCells++;
      const id = `ISS-MIS-DEV-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: 'Measurement device ID is missing.',
        recommendedAction: 'Link record to a registered weighing device.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    // 8. Missing / Non-compliant Measurement Protocol Information (never assume Unknown == Yes)
    const pb = m.personalBelongingsIncluded ?? 'Unknown';
    const hb = m.handBaggageIncluded ?? 'Unknown';
    if (pb === 'Unknown' || hb === 'Unknown') {
      missingFieldCells++;
      protocolIssueCount++;
      const id = `ISS-MIS-PROT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Critical',
        description: `Measurement protocol status is Unknown (personal belongings: ${pb}, hand baggage: ${hb}). Unknown inclusion cannot be assumed to be Yes.`,
        recommendedAction: 'Verify gate log protocol adherence or keep excluded from formal survey-eligible statistics.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else if (pb === 'No' || hb === 'No') {
      protocolIssueCount++;
      const id = `ISS-VAL-PROT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Measurement Validation',
        severity: 'High',
        description: `Record excludes ${pb === 'No' ? 'personal belongings' : ''}${pb === 'No' && hb === 'No' ? ' and ' : ''}${hb === 'No' ? 'hand baggage' : ''}. Standard passenger mass surveys normally include clothing, personal belongings, and hand baggage.`,
        recommendedAction: 'Review whether measurement protocol adjustment or exclusion applies.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (m.inclusionSource === 'legacy-unverified') {
      const id = `ISS-LEG-PROT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Missing Information',
        severity: 'Low',
        description: 'Inclusion fields originated from legacy storage migration and were marked legacy/unverified.',
        recommendedAction: 'Confirm original gate protocol sheets during compliance review.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    // 2 & 3. Invalid & Implausible mass
    if (!Number.isFinite(m.measuredMassKg) || m.measuredMassKg <= 0) {
      missingFieldCells++;
      invalidMeasurementCount++;
      const id = `ISS-VAL-ZERO-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Measurement Validation',
        severity: 'Critical',
        description: `Measured passenger mass is zero, negative, or invalid (${m.measuredMassKg} kg).`,
        recommendedAction: 'Inspect raw scale log, correct with audit note or exclude record from statistical calculations.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else {
      const minLimit =
        m.passengerCategory === 'Child'
          ? thresholds.minChildMassKg
          : m.passengerCategory === 'Infant'
          ? thresholds.minInfantMassKg
          : thresholds.minAdultMassKg;
      const maxLimit =
        m.passengerCategory === 'Child'
          ? thresholds.maxChildMassKg
          : m.passengerCategory === 'Infant'
          ? thresholds.maxInfantMassKg
          : thresholds.maxAdultMassKg;

      if (m.measuredMassKg < minLimit || m.measuredMassKg > maxLimit) {
        invalidMeasurementCount++;
        const id = `ISS-VAL-LIM-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Measurement Validation',
          severity: 'Critical',
          description: `Observed mass (${m.measuredMassKg.toFixed(1)} kg) is outside configured plausibility bounds (${minLimit}–${maxLimit} kg for ${m.passengerCategory}). Do not delete solely because it is unusual.`,
          recommendedAction: 'Confirm whether unit conversion error occurred (lb vs kg) or luggage was inadvertently included.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      if (m.unit !== 'kg') {
        invalidMeasurementCount++;
        const id = `ISS-VAL-UNIT-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Measurement Validation',
          severity: 'Critical',
          description: `Record unit logged as '${m.unit}' instead of normalised standard unit 'kg'.`,
          recommendedAction: 'Convert raw value to kg (1 lb = 0.45359237 kg) while preserving original reading.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      if (countDecimalPlaces(m.measuredMassKg) > thresholds.maxDecimalPlaces) {
        invalidMeasurementCount++;
        const id = `ISS-VAL-DEC-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Measurement Validation',
          severity: 'Low',
          description: `Mass value (${m.measuredMassKg}) exceeds configured decimal precision (${thresholds.maxDecimalPlaces} decimal places).`,
          recommendedAction: 'Verify device graduation or import rounding.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      // Statistical 1.5*IQR outlier warning (NEVER auto-excluded)
      const outInfo = outlierMap.get(m.id);
      if (outInfo && m.measuredMassKg >= minLimit && m.measuredMassKg <= maxLimit) {
        const id = `ISS-OUT-IQR-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Measurement Validation',
          severity: 'Low',
          description: `Statistical outlier (${m.measuredMassKg.toFixed(1)} kg outside 1.5×IQR fence ${outInfo.fenceLow.toFixed(1)}–${outInfo.fenceHigh.toFixed(1)} kg). Retained in analysis unless explicitly excluded after review.`,
          recommendedAction: 'Review sensitivity analysis with and without statistical outliers.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }
    }

    // 4 & 5. Duplicate detection
    if ((seenIds.get(m.id) || 0) > 1) {
      duplicateIssueCount++;
      const id = `ISS-DUP-ID-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Duplicate Detection',
        severity: 'Critical',
        description: `Duplicate Measurement ID detected (${m.id}).`,
        recommendedAction: 'Review duplicate entry and exclude redundant copy while retaining audit trail.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    const sig = `${m.flightNumber}|${m.date}|${m.time}|${m.passengerCategory}|${m.measuredMassKg.toFixed(2)}`;
    const firstSigId = exactSignatures.get(sig);
    if (firstSigId && firstSigId !== m.id) {
      duplicateIssueCount++;
      const id = `ISS-DUP-EXACT-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Duplicate Detection',
        severity: 'High',
        description: `Exact duplicate measurement attributes match record ${firstSigId} (${m.flightNumber}, ${m.time}, ${m.measuredMassKg.toFixed(1)} kg).`,
        recommendedAction: 'Verify operator tally sheet for double-recorded passenger.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else if (!firstSigId) {
      exactSignatures.set(sig, m.id);
    }

    const mins = parseTimeMinutes(m.time);
    if (mins !== null && m.flightNumber) {
      const flightKey = `${m.flightNumber}|${m.date}`;
      const existing = timeWindowGroups.get(flightKey) || [];
      const nearDup = existing.find(
        (e) =>
          e.id !== m.id &&
          Math.abs(e.minutes - mins) <= thresholds.duplicateWindowMinutes &&
          Math.abs(e.mass - m.measuredMassKg) < 0.05 &&
          e.cat === m.passengerCategory
      );
      if (nearDup && (!firstSigId || firstSigId === m.id)) {
        duplicateIssueCount++;
        const id = `ISS-DUP-WIN-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Duplicate Detection',
          severity: 'Medium',
          description: `Potential duplicate within ${thresholds.duplicateWindowMinutes} min window on ${m.flightNumber} matching ${nearDup.id} (${m.measuredMassKg.toFixed(1)} kg).`,
          recommendedAction: 'Mark for manual review; do not auto-delete without operator verification.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }
      existing.push({ id: m.id, minutes: mins, mass: m.measuredMassKg, cat: m.passengerCategory });
      timeWindowGroups.set(flightKey, existing);
    }

    // 6 & 7. Calibration & Device specification checks
    const device = m.deviceId ? deviceMap.get(m.deviceId) : undefined;
    if (m.deviceId && !device) {
      missingFieldCells++;
      calibrationIssueRecordCount++;
      const id = `ISS-CAL-UNREG-${m.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: m.id,
        recordType: 'Passenger',
        category: 'Calibration Check',
        severity: 'Critical',
        description: `Device '${m.deviceId}' is not registered in the survey device inventory.`,
        recommendedAction: 'Register the weighing device and attach calibration certificate evidence.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else if (device) {
      if (m.measuredMassKg > device.maxCapacityKg) {
        invalidMeasurementCount++;
        const id = `ISS-VAL-CAP-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Measurement Validation',
          severity: 'High',
          description: `Measured mass (${m.measuredMassKg.toFixed(1)} kg) exceeds device capacity (${device.maxCapacityKg} kg).`,
          recommendedAction: 'Verify scale specification or exclude invalid overload reading.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      if (
        device.resolutionKg > thresholds.requiredResolutionKg ||
        device.accuracySpecKg > thresholds.requiredAccuracyKg
      ) {
        calibrationIssueRecordCount++;
        const id = `ISS-CAL-SPEC-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Calibration Check',
          severity: 'Medium',
          description: `Device ${device.deviceId} resolution/accuracy (${device.resolutionKg} kg / ±${device.accuracySpecKg} kg) does not meet configured requirements (${thresholds.requiredResolutionKg} kg / ±${thresholds.requiredAccuracyKg} kg).`,
          recommendedAction: 'Review device suitability or reclassify dataset sensitivity.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      if (isPassengerWeighingDevice(device) && Number.isFinite(m.measuredMassKg) && m.measuredMassKg > 0) {
        const calRecsForEq = calByDevice.get(device.deviceId) || [];
        const eqRes = evaluateDeviceRegulatoryCompliance(device, calRecsForEq, {
          referenceDate: m.date || undefined,
          referenceLoadKg: m.measuredMassKg,
          thresholds,
        });
        const nonCalFailures = eqRes.checks.filter(
          (c) =>
            !c.passed &&
            c.severity === 'equipment_compliance' &&
            c.criterion !== 'Calibration Validity'
        );
        if (nonCalFailures.length > 0) {
          calibrationIssueRecordCount++;
          const id = `ISS-CAL-EQ-${m.id}`;
          const ov = getOverride(id);
          issues.push({
            id,
            surveyId: survey.id,
            measurementId: m.id,
            recordType: 'Passenger',
            category: 'Calibration Check',
            severity: 'Critical',
            description: `Equipment compliance failure on ${device.deviceId} at ${m.measuredMassKg.toFixed(1)} kg load (AMC2 CAT.POL.MAB.100(e)): ${nonCalFailures.map((c) => c.detail).join(' ')}`,
            recommendedAction:
              'Exclude raw reading from regulatory sample or verify compliant scale certificate/specifications. Raw measurement is preserved for audit.',
            reviewStatus: ov.status,
            overrideRecord: ov.record,
          });
        }
      }

      const calRecs = calByDevice.get(device.deviceId) || [];
      const hasCert =
        Boolean(device.calibrationCertRef?.trim()) ||
        calRecs.some((c) => Boolean(c.certificateRef));
      if (!hasCert || m.calibrationStatus === 'Missing') {
        missingFieldCells++;
        calibrationIssueRecordCount++;
        const id = `ISS-CAL-CERT-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Calibration Check',
          severity: 'Critical',
          description: `Missing calibration certificate for device ${device.deviceId}.`,
          recommendedAction: 'Upload valid calibration certificate before using data for formal evidence.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }

      const expiredByDate =
        device.calibrationExpiryDate && m.date && m.date > device.calibrationExpiryDate;
      if (expiredByDate || m.calibrationStatus === 'Expired') {
        calibrationIssueRecordCount++;
        const id = `ISS-CAL-EXP-${m.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: m.id,
          recordType: 'Passenger',
          category: 'Calibration Check',
          severity: 'Critical',
          description: `Calibration for device ${device.deviceId} expired on ${device.calibrationExpiryDate} prior to measurement (${m.date}).`,
          recommendedAction: 'Verify re-calibration status or quarantine affected flight batch.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }
    }
  }

  // Checked Baggage checks (strictly separate from passengers)
  for (const b of bagRows) {
    totalCheckedFieldCells += 4;
    if (!b.flightNumber?.trim() || !b.date?.trim() || !b.routeCode?.trim()) {
      missingFieldCells++;
      const id = `ISS-BAG-MIS-${b.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: b.baggageId,
        recordType: 'Baggage',
        category: 'Missing Information',
        severity: 'High',
        description: 'Checked baggage record is missing flight number, date, or route.',
        recommendedAction: 'Update baggage record from DCS/baggage belt log.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }
    if (
      !Number.isFinite(b.weightKg) ||
      b.weightKg <= 0 ||
      b.weightKg < thresholds.minBaggageMassKg ||
      b.weightKg > thresholds.maxBaggageMassKg
    ) {
      invalidMeasurementCount++;
      const id = `ISS-BAG-VAL-${b.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: b.baggageId,
        recordType: 'Baggage',
        category: 'Measurement Validation',
        severity: 'High',
        description: `Checked baggage weight (${b.weightKg} kg) is outside configured limits (${thresholds.minBaggageMassKg}–${thresholds.maxBaggageMassKg} kg).`,
        recommendedAction: 'Verify baggage scale unit and tare setting.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }
    if (b.calibrationStatus === 'Expired' || b.calibrationStatus === 'Missing') {
      calibrationIssueRecordCount++;
      const id = `ISS-BAG-CAL-${b.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: b.baggageId,
        recordType: 'Baggage',
        category: 'Calibration Check',
        severity: 'High',
        description: `Baggage device ${b.deviceId} has ${b.calibrationStatus.toLowerCase()} calibration status.`,
        recommendedAction: 'Attach verified baggage scale calibration record.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }
  }

  // 9–12. Survey Representativeness & Coverage checks
  const activePax = paxRows.filter((m) => !m.isExcluded);
  let coveragePenalties = 0;

  if (survey.primaryMethod === 'Validated dynamic weighing system') {
    const id = `ISS-REP-DYN-${survey.id}`;
    const ov = getOverride(id);
    issues.push({
      id,
      surveyId: survey.id,
      measurementId: survey.referenceId,
      recordType: 'Survey',
      category: 'Calibration Check',
      severity: 'Medium',
      description:
        'Survey uses a validated dynamic weighing system. A dynamic weighing mat is not automatically equivalent to an approved static weighing scale.',
      recommendedAction: 'Document dynamic system validation tolerance and competent authority acceptance.',
      reviewStatus: ov.status,
      overrideRecord: ov.record,
    });
  }

  const distinctRoutes = Array.from(new Set(activePax.map((m) => m.routeCode).filter(Boolean)));
  const flightInstanceCounts = countDistinctFlightInstances(activePax);
  const distinctFlightInstances = Array.from(
    new Set(
      activePax
        .map((m) => getCanonicalFlightInstanceKey(m).flightLabel)
        .filter((x): x is string => Boolean(x))
    )
  );
  const distinctFlights = distinctFlightInstances;
  const distinctDates = Array.from(new Set(activePax.map((m) => m.date).filter(Boolean))).sort();
  const distinctSeasons = Array.from(new Set(activePax.map((m) => m.season).filter(Boolean)));
  const outboundCount = activePax.filter((m) => m.direction === 'Outbound').length;
  const inboundCount = activePax.filter((m) => m.direction === 'Inbound').length;
  const adultCount = activePax.filter(
    (m) => m.passengerCategory === 'Male' || m.passengerCategory === 'Female' || m.passengerCategory === 'Adult (All)'
  ).length;
  const childInfantCount = activePax.filter(
    (m) => m.passengerCategory === 'Child' || m.passengerCategory === 'Infant'
  ).length;

  // Route share calculation
  const routeShares = new Map<string, number>();
  for (const m of activePax) {
    const rk = m.routeCode || 'Unassigned';
    routeShares.set(rk, (routeShares.get(rk) || 0) + 1);
  }
  const routeShareText =
    activePax.length > 0
      ? Array.from(routeShares.entries())
          .map(([r, c]) => `${r}: ${((c / activePax.length) * 100).toFixed(1)}% (${c})`)
          .join(' · ')
      : 'No records';

  if (activePax.length > 0) {
    if (outboundCount === 0 || inboundCount === 0) {
      coveragePenalties += 25;
      const missingDir = outboundCount === 0 ? 'Outbound' : 'Inbound';
      const id = `ISS-REP-DIR-${survey.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: survey.referenceId,
        recordType: 'Survey',
        category: 'Survey Representativeness',
        severity: 'High',
        description: `Missing ${missingDir} flight coverage. Only ${outboundCount === 0 ? 'Inbound' : 'Outbound'} measurements are recorded.`,
        recommendedAction: `Schedule ${missingDir} data collection flights to avoid directional bias.`,
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    } else {
      const ratio = Math.min(outboundCount, inboundCount) / activePax.length;
      if (ratio < 0.25) {
        coveragePenalties += 15;
        const id = `ISS-REP-DIRBAL-${survey.id}`;
        const ov = getOverride(id);
        issues.push({
          id,
          surveyId: survey.id,
          measurementId: survey.referenceId,
          recordType: 'Survey',
          category: 'Survey Representativeness',
          severity: 'Medium',
          description: `Directional imbalance detected (${outboundCount} Outbound vs ${inboundCount} Inbound).`,
          recommendedAction: 'Balance return leg observations in upcoming survey flights.',
          reviewStatus: ov.status,
          overrideRecord: ov.record,
        });
      }
    }

    if (distinctFlights.length < 3 && activePax.length >= 20) {
      coveragePenalties += 15;
      const id = `ISS-REP-FLT-${survey.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: survey.referenceId,
        recordType: 'Survey',
        category: 'Survey Representativeness',
        severity: 'Medium',
        description: `Measurements span only ${distinctFlights.length} distinct flight(s), increasing flight-cluster bias risk.`,
        recommendedAction: 'Spread observations across additional operating dates and flight numbers.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (distinctDates.length < 2 && activePax.length >= 15) {
      coveragePenalties += 10;
      const id = `ISS-REP-DATE-${survey.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: survey.referenceId,
        recordType: 'Survey',
        category: 'Survey Representativeness',
        severity: 'Low',
        description: `Survey records cover only ${distinctDates.length} calendar date(s).`,
        recommendedAction: 'Expand collection across multiple days of week.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (distinctSeasons.length === 1) {
      const id = `ISS-REP-SEAS-${survey.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: survey.referenceId,
        recordType: 'Survey',
        category: 'Survey Representativeness',
        severity: 'Low',
        description: `Observed data currently represents a single season (${distinctSeasons[0]}). Seasonal clothing differences may limit cross-season applicability.`,
        recommendedAction: 'Confirm whether seasonal scope aligns with the declared survey period or collect multi-season strata.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }

    if (childInfantCount > 0) {
      const id = `ISS-REP-CAT-${survey.id}`;
      const ov = getOverride(id);
      issues.push({
        id,
        surveyId: survey.id,
        measurementId: survey.referenceId,
        recordType: 'Survey',
        category: 'Survey Representativeness',
        severity: 'Low',
        description: `Dataset contains ${childInfantCount} child/infant record(s). These are automatically isolated from all-adult standard-mass calculations.`,
        recommendedAction: 'Verify child/infant sample counts separately if non-adult estimates are planned.',
        reviewStatus: ov.status,
        overrideRecord: ov.record,
      });
    }
  } else if (bagRows.length === 0) {
    coveragePenalties = 100;
  }

  // Transparent Representativeness Assessment dimensions (numeric score NEVER certifies representativeness)
  const makeRepItem = (
    key: string,
    label: string,
    metricSummary: string,
    riskLevel: 'Low' | 'Moderate' | 'High',
    detail: string
  ): RepresentativenessAssessmentItem => {
    const rev = representativenessReviews[key];
    return {
      key,
      label,
      metricSummary,
      riskLevel,
      detail,
      reviewed: Boolean(rev?.reviewed),
      reviewerName: rev?.reviewerName,
      reviewedAt: rev?.reviewedAt,
      notes: rev?.notes,
    };
  };

  const avgPaxPerFlight =
    flightInstanceCounts.distinctFlightCount > 0
      ? Math.max(0, activePax.length - flightInstanceCounts.missingFlightIdentifierCount) /
        flightInstanceCounts.distinctFlightCount
      : 0;

  const representativenessItems: RepresentativenessAssessmentItem[] = [
    makeRepItem(
      'routes',
      'Number of routes',
      `${distinctRoutes.length} observed vs ${survey.routes.length} configured`,
      distinctRoutes.length < survey.routes.length || distinctRoutes.length === 0 ? 'High' : 'Low',
      distinctRoutes.length > 0
        ? `Observed routes: ${distinctRoutes.join(', ')}.`
        : 'No active route measurements recorded yet.'
    ),
    makeRepItem(
      'flights_per_route',
      'Flights per route',
      `${flightInstanceCounts.distinctFlightCount} distinct flight instance(s) across ${Math.max(1, distinctRoutes.length)} route(s)`,
      flightInstanceCounts.distinctFlightCount < 3 ? 'High' : flightInstanceCounts.distinctFlightCount < 8 ? 'Moderate' : 'Low',
      distinctFlights.length > 0
        ? `Distinct flight instances observed (${distinctFlights.length}): ${distinctFlights.slice(0, 12).join(', ')}${distinctFlights.length > 12 ? ', …' : ''}.${flightInstanceCounts.missingFlightIdentifierCount > 0 ? ` ${flightInstanceCounts.missingFlightIdentifierCount} row(s) missing flight identifiers tracked separately.` : ''}`
        : 'No flight identifiers logged.'
    ),
    makeRepItem(
      'direction_coverage',
      'Outbound and inbound coverage',
      `${outboundCount} Outbound · ${inboundCount} Inbound`,
      outboundCount === 0 || inboundCount === 0
        ? 'High'
        : Math.min(outboundCount, inboundCount) / Math.max(1, activePax.length) < 0.25
        ? 'Moderate'
        : 'Low',
      'Both outbound and inbound directions should be balanced to avoid market-leg skew.'
    ),
    makeRepItem(
      'dates_periods',
      'Dates and operating periods',
      distinctDates.length > 0
        ? `${distinctDates[0]} to ${distinctDates[distinctDates.length - 1]} (${distinctDates.length} day(s))`
        : 'No operating dates',
      distinctDates.length < 2 ? 'High' : distinctDates.length < 5 ? 'Moderate' : 'Low',
      `Configured survey window: ${survey.startDate} to ${survey.endDate}.`
    ),
    makeRepItem(
      'seasonal_coverage',
      'Seasonal coverage',
      distinctSeasons.join(', ') || survey.operatingSeason,
      distinctSeasons.length <= 1 ? 'Moderate' : 'Low',
      'Verify whether observed season matches year-round or seasonal operational scope.'
    ),
    makeRepItem(
      'category_distribution',
      'Passenger category distribution',
      `${adultCount} Adults · ${childInfantCount} Child/Infant`,
      adultCount === 0 ? 'High' : 'Low',
      'Adults (Male/Female/Adult All) are evaluated separately from Child and Infant observations.'
    ),
    makeRepItem(
      'flight_frequency',
      'Flight frequency & cluster density',
      `${avgPaxPerFlight.toFixed(1)} pax / flight avg`,
      distinctFlights.length > 0 && avgPaxPerFlight > 40 ? 'Moderate' : 'Low',
      'High passengers per flight relative to distinct flight count increases intra-flight clustering.'
    ),
    makeRepItem(
      'route_share',
      'Route share of total sample',
      routeShareText,
      distinctRoutes.length <= 1 && survey.routes.length > 1 ? 'High' : 'Low',
      'Inspect whether sample proportions match operational passenger volume across routes.'
    ),
    makeRepItem(
      'sampling_procedure',
      'Sampling procedure',
      survey.primaryMethod,
      survey.primaryMethod === 'Validated dynamic weighing system' || survey.primaryMethod === 'Manual data entry'
        ? 'Moderate'
        : 'Low',
      'Confirm random/stratified gate selection SOP was followed without convenience bias.'
    ),
    makeRepItem(
      'selection_bias',
      'Selection bias & non-response risks',
      'Manual engineering verification required',
      'Moderate',
      'Evaluate passenger refusal rates, carry-on avoidance, and peak/off-peak time-of-day coverage.'
    ),
  ];

  // Weighted Data Quality Score (strictly an administrative data-management indicator)
  const totalRecords = paxRows.length + bagRows.length;
  const completeness =
    totalCheckedFieldCells > 0
      ? Math.max(0, Math.round((1 - missingFieldCells / totalCheckedFieldCells) * 100))
      : 0;
  const validity =
    totalRecords > 0
      ? Math.max(0, Math.round((1 - Math.min(totalRecords, invalidMeasurementCount) / totalRecords) * 100))
      : 0;
  const uniqueness =
    totalRecords > 0
      ? Math.max(0, Math.round((1 - Math.min(totalRecords, duplicateIssueCount) / totalRecords) * 100))
      : 0;
  const calibration =
    totalRecords > 0
      ? Math.max(0, Math.round((1 - Math.min(totalRecords, calibrationIssueRecordCount) / totalRecords) * 100))
      : 0;
  const coverage = totalRecords > 0 ? Math.max(0, 100 - coveragePenalties) : 0;

  const w = thresholds.weights;
  const weightSum = w.completeness + w.validity + w.uniqueness + w.calibration + w.coverage || 100;
  const overallScore =
    totalRecords > 0
      ? Math.round(
          (completeness * w.completeness +
            validity * w.validity +
            uniqueness * w.uniqueness +
            calibration * w.calibration +
            coverage * w.coverage) /
            weightSum
        )
      : 0;

  const unresolvedIssues = issues.filter(
    (i) => i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review'
  );
  const flaggedMeasurementIds = new Set(
    unresolvedIssues
      .filter((i) => i.severity === 'Critical' || i.severity === 'High')
      .map((i) => i.measurementId)
  );
  const warningMeasurementIds = new Set(
    unresolvedIssues
      .filter((i) => i.severity === 'Medium' || i.severity === 'Low')
      .map((i) => i.measurementId)
  );

  const excludedByReviewIds = new Set(
    issues.filter((i) => i.reviewStatus === 'Excluded').map((i) => i.measurementId)
  );

  const excludedRecords =
    paxRows.filter((m) => m.isExcluded || excludedByReviewIds.has(m.id)).length +
    bagRows.filter((b) => b.isExcluded).length;
  const flaggedRecords = flaggedMeasurementIds.size;
  const warningRecords = Array.from(warningMeasurementIds).filter(
    (id) => !flaggedMeasurementIds.has(id)
  ).length;
  const validRecords = Math.max(0, totalRecords - excludedRecords - flaggedRecords);

  const failedRules = Array.from(
    new Set(
      unresolvedIssues
        .filter((i) => i.severity === 'Critical' || i.severity === 'High')
        .map((i) => `${i.category}: ${i.description}`)
    )
  ).slice(0, 6);

  const warnings = Array.from(
    new Set(
      unresolvedIssues
        .filter((i) => i.severity === 'Medium' || i.severity === 'Low')
        .map((i) => i.description)
    )
  ).slice(0, 6);

  const recommendedActions = Array.from(
    new Set(unresolvedIssues.map((i) => i.recommendedAction))
  ).slice(0, 6);

  return {
    overallScore,
    componentScores: {
      completeness,
      validity,
      uniqueness,
      calibration,
      coverage,
    },
    totalRecords,
    validRecords,
    warningRecords,
    flaggedRecords,
    excludedRecords,
    duplicateCount: duplicateIssueCount,
    missingDataCount: missingFieldCells,
    calibrationIssueCount: calibrationIssueRecordCount,
    protocolIssueCount,
    failedRules,
    warnings,
    recommendedActions,
    issues,
    representativenessItems,
  };
}
