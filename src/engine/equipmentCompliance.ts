import type {
  CalibrationRecord,
  EquipmentComplianceResult,
  EquipmentCriterionCheck,
  MeasurementDevice,
  QualityThresholds,
} from '../types/domain';

export const EASA_EQUIPMENT_CRITERIA = {
  regulatorySource: 'AMC2 CAT.POL.MAB.100(e) — Weighing machine criteria',
  regulatoryEdition: 'EASA Easy Access Rules for Air Operations — Revision 24 (March 2026)',
  minCapacityKg: 150,
  maxResolutionKg: 0.5, // 500 g or finer
  accuracyRelativeFraction: 0.005, // 0.5%
  accuracyMinAbsoluteKg: 0.2, // 200 g
  defaultReferenceLoadKg: 80, // representative adult weighing point for spec reporting
  toleranceFormula: 'max(0.200 kg, 0.005 × load_kg)',
} as const;

/**
 * Computes the EASA AMC2 CAT.POL.MAB.100(e) maximum permissible error for a given load:
 * 0.5% of the mass or 200 g (0.2 kg), whichever is greater.
 * Crossover point: 0.005 × m = 0.200 => m = 40 kg.
 */
export function computeEasaAllowedAccuracyKg(loadKg: number): number {
  const safeLoad = Number.isFinite(loadKg) && loadKg > 0 ? loadKg : 0;
  return Math.max(
    EASA_EQUIPMENT_CRITERIA.accuracyMinAbsoluteKg,
    safeLoad * EASA_EQUIPMENT_CRITERIA.accuracyRelativeFraction
  );
}

/**
 * Determines whether passenger weighing-machine capacity/accuracy criteria apply.
 * Checked-baggage scales (e.g., DW-BAG-* or baggage-only locations) are evaluated for
 * calibration validity and configured QA thresholds without failing the 150 kg
 * passenger-scale floor.
 */
export function isPassengerWeighingDevice(device: MeasurementDevice): boolean {
  const idUpper = (device.deviceId || '').toUpperCase();
  const modelLower = (device.model || '').toLowerCase();
  const locLower = (device.location || '').toLowerCase();
  if (idUpper.includes('BAG') || modelLower.includes('baggage') || locLower.includes('baggage belt')) {
    return false;
  }
  return true;
}

/**
 * Evaluates a single weighing device against EASA AMC2 CAT.POL.MAB.100(e) (Rev 24, Mar 2026)
 * criteria separately from user-configurable quality thresholds.
 */
export function evaluateDeviceRegulatoryCompliance(
  device: MeasurementDevice,
  calibrationRecords: CalibrationRecord[],
  options: {
    referenceDate?: string;
    referenceLoadKg?: number;
    thresholds?: Pick<QualityThresholds, 'requiredResolutionKg' | 'requiredAccuracyKg'>;
    forcePassengerCriteria?: boolean;
  } = {}
): EquipmentComplianceResult {
  const referenceDate =
    options.referenceDate?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const referenceLoadKg =
    options.referenceLoadKg && options.referenceLoadKg > 0
      ? options.referenceLoadKg
      : EASA_EQUIPMENT_CRITERIA.defaultReferenceLoadKg;

  const appliesPassengerCriteria =
    options.forcePassengerCriteria ?? isPassengerWeighingDevice(device);

  const allowedToleranceAtMinLoadKg = computeEasaAllowedAccuracyKg(0); // 0.200 kg
  const allowedToleranceAtRefLoadKg = computeEasaAllowedAccuracyKg(referenceLoadKg); // 0.400 kg at 80 kg

  const checks: EquipmentCriterionCheck[] = [];
  const findings: string[] = [];
  const warnings: string[] = [];

  // 1. Minimum capacity (>= 150 kg for passenger weighing machines)
  if (appliesPassengerCriteria) {
    const capOk =
      Number.isFinite(device.maxCapacityKg) &&
      device.maxCapacityKg >= EASA_EQUIPMENT_CRITERIA.minCapacityKg;
    checks.push({
      criterion: 'Capacity',
      required: `>= ${EASA_EQUIPMENT_CRITERIA.minCapacityKg} kg`,
      actual: `${Number.isFinite(device.maxCapacityKg) ? device.maxCapacityKg : 'N/A'} kg`,
      passed: capOk,
      severity: capOk ? 'info' : 'equipment_compliance',
      detail: capOk
        ? `Capacity meets AMC2 CAT.POL.MAB.100(e) floor of ${EASA_EQUIPMENT_CRITERIA.minCapacityKg} kg.`
        : `Capacity (${device.maxCapacityKg} kg) is below the EASA AMC2 CAT.POL.MAB.100(e) minimum of ${EASA_EQUIPMENT_CRITERIA.minCapacityKg} kg.`,
    });
    if (!capOk) {
      findings.push(
        `Equipment compliance failure: capacity ${device.maxCapacityKg} kg < ${EASA_EQUIPMENT_CRITERIA.minCapacityKg} kg minimum.`
      );
    }
  } else {
    checks.push({
      criterion: 'Capacity',
      required: 'Checked baggage scope (150 kg pax rule N/A)',
      actual: `${Number.isFinite(device.maxCapacityKg) ? device.maxCapacityKg : 'N/A'} kg`,
      passed: Number.isFinite(device.maxCapacityKg) && device.maxCapacityKg > 0,
      severity: 'info',
      detail: 'Identified as checked-baggage equipment; passenger 150 kg capacity minimum does not apply.',
    });
  }

  // 2. Display graduations / resolution (<= 500 g = 0.5 kg)
  const resOk =
    Number.isFinite(device.resolutionKg) &&
    device.resolutionKg > 0 &&
    device.resolutionKg <= EASA_EQUIPMENT_CRITERIA.maxResolutionKg + 1e-9;
  checks.push({
    criterion: 'Resolution',
    required: `<= ${EASA_EQUIPMENT_CRITERIA.maxResolutionKg} kg (500 g or finer)`,
    actual: `${Number.isFinite(device.resolutionKg) ? device.resolutionKg : 'N/A'} kg`,
    passed: resOk,
    severity: resOk ? 'info' : 'equipment_compliance',
    detail: resOk
      ? `Display graduation (${device.resolutionKg} kg) is 500 g or finer.`
      : `Display graduation (${device.resolutionKg} kg) exceeds the 500 g (0.5 kg) maximum.`,
  });
  if (!resOk) {
    findings.push(
      `Equipment compliance failure: resolution ${device.resolutionKg} kg exceeds 0.5 kg (500 g) maximum.`
    );
  }

  // 3. Accuracy specification vs 0.5% or 200 g, whichever is greater
  const accSpec = Number.isFinite(device.accuracySpecKg) ? device.accuracySpecKg : Infinity;
  const accOkAtRef = accSpec <= allowedToleranceAtRefLoadKg + 1e-9;
  const accOkAcrossFullRange = accSpec <= allowedToleranceAtMinLoadKg + 1e-9;
  checks.push({
    criterion: 'Accuracy Specification',
    required: `<= max(0.20 kg, 0.5% of mass) -> ±${allowedToleranceAtRefLoadKg.toFixed(2)} kg at ${referenceLoadKg} kg`,
    actual: Number.isFinite(accSpec) ? `±${accSpec.toFixed(2)} kg` : 'N/A',
    passed: accOkAtRef,
    severity: !accOkAtRef
      ? 'equipment_compliance'
      : !accOkAcrossFullRange
      ? 'measurement_quality_warning'
      : 'info',
    detail: !accOkAtRef
      ? `Rated accuracy (±${accSpec.toFixed(2)} kg) exceeds ±${allowedToleranceAtRefLoadKg.toFixed(2)} kg allowed at ${referenceLoadKg} kg.`
      : accOkAcrossFullRange
      ? `Rated accuracy (±${accSpec.toFixed(2)} kg) meets the ±0.20 kg floor across all positive loads.`
      : `Rated accuracy (±${accSpec.toFixed(2)} kg) meets the ${referenceLoadKg} kg tolerance (±${allowedToleranceAtRefLoadKg.toFixed(2)} kg) but exceeds ±0.20 kg for loads below ${(accSpec / 0.005).toFixed(1)} kg.`,
  });
  if (!accOkAtRef) {
    findings.push(
      `Equipment compliance failure: accuracy spec ±${accSpec.toFixed(2)} kg exceeds ±${allowedToleranceAtRefLoadKg.toFixed(2)} kg tolerance at ${referenceLoadKg} kg.`
    );
  } else if (!accOkAcrossFullRange) {
    warnings.push(
      `Accuracy spec ±${accSpec.toFixed(2)} kg exceeds the 200 g floor for light loads below ${(accSpec / 0.005).toFixed(1)} kg (e.g., unaccompanied children).`
    );
  }

  // Separate user-configured QA threshold warning (never conflated with mandatory regulatory criteria)
  if (options.thresholds) {
    if (device.resolutionKg > options.thresholds.requiredResolutionKg + 1e-9) {
      warnings.push(
        `Configured QA threshold warning: resolution ${device.resolutionKg} kg exceeds operator threshold ${options.thresholds.requiredResolutionKg} kg.`
      );
    }
    if (device.accuracySpecKg > options.thresholds.requiredAccuracyKg + 1e-9) {
      warnings.push(
        `Configured QA threshold warning: accuracy ±${device.accuracySpecKg} kg exceeds operator threshold ±${options.thresholds.requiredAccuracyKg} kg.`
      );
    }
  }

  // 4. Calibration validity on referenceDate
  const matchingRecords = calibrationRecords
    .filter((r) => r.deviceId === device.deviceId)
    .sort((a, b) => (b.expiryDate || '').localeCompare(a.expiryDate || ''));

  const validRecordOnDate = matchingRecords.find((r) => {
    const startOk = !r.calibrationDate || r.calibrationDate <= referenceDate;
    const endOk = Boolean(r.expiryDate) && referenceDate <= r.expiryDate;
    return r.verified && startOk && endOk;
  });

  const deviceProfileValidOnDate =
    Boolean(device.calibrationCertRef?.trim()) &&
    Boolean(device.calibrationExpiryDate) &&
    (!device.calibrationDate || device.calibrationDate <= referenceDate) &&
    referenceDate <= device.calibrationExpiryDate;

  const latestRecord = matchingRecords[0];
  const calibrationValidOnDate = Boolean(validRecordOnDate) || (matchingRecords.length === 0 && deviceProfileValidOnDate);

  const calMissing = !device.calibrationCertRef?.trim() && matchingRecords.length === 0;
  checks.push({
    criterion: 'Calibration Validity',
    required: `Verified certificate covering ${referenceDate}`,
    actual: validRecordOnDate
      ? `${validRecordOnDate.certificateRef} (valid until ${validRecordOnDate.expiryDate})`
      : latestRecord
      ? `${latestRecord.certificateRef} (${latestRecord.verified ? 'verified' : 'unverified'}, exp ${latestRecord.expiryDate || 'N/A'})`
      : device.calibrationCertRef
      ? `${device.calibrationCertRef} (exp ${device.calibrationExpiryDate || 'N/A'}, no lab log)`
      : 'Missing certificate',
    passed: calibrationValidOnDate,
    severity: calibrationValidOnDate ? 'info' : 'equipment_compliance',
    detail: calibrationValidOnDate
      ? validRecordOnDate
        ? `Verified calibration record covers ${referenceDate}.`
        : `Device certificate covers ${referenceDate} (lab log entry verification recommended).`
      : calMissing
      ? 'No calibration certificate recorded.'
      : `No verified calibration certificate covers measurement date ${referenceDate}.`,
  });

  if (!calibrationValidOnDate) {
    findings.push(
      calMissing
        ? 'Equipment compliance failure: calibration certificate missing.'
        : `Equipment compliance failure: calibration not valid/verified on ${referenceDate}.`
    );
  }

  // 5. Recorded calibration deviation vs EASA tolerance
  const devSource = validRecordOnDate || latestRecord;
  if (devSource && Number.isFinite(devSource.maxDeviationKg)) {
    const devOkEasa = devSource.maxDeviationKg <= allowedToleranceAtRefLoadKg + 1e-9;
    const devOkSpec = devSource.maxDeviationKg <= device.accuracySpecKg + 1e-9;
    checks.push({
      criterion: 'Calibration Deviation',
      required: `<= ±${Math.min(allowedToleranceAtRefLoadKg, Number.isFinite(device.accuracySpecKg) ? device.accuracySpecKg : allowedToleranceAtRefLoadKg).toFixed(2)} kg`,
      actual: `±${devSource.maxDeviationKg.toFixed(2)} kg`,
      passed: devOkEasa && devOkSpec,
      severity: devOkEasa && devOkSpec ? 'info' : 'equipment_compliance',
      detail:
        devOkEasa && devOkSpec
          ? `Observed lab deviation (±${devSource.maxDeviationKg.toFixed(2)} kg) is within both device spec and EASA tolerance at ${referenceLoadKg} kg.`
          : `Observed lab deviation (±${devSource.maxDeviationKg.toFixed(2)} kg) exceeds allowed tolerance.`,
    });
    if (!devOkEasa || !devOkSpec) {
      findings.push(
        `Equipment compliance failure: lab deviation ±${devSource.maxDeviationKg.toFixed(2)} kg exceeds tolerance.`
      );
    }
  }

  const hasComplianceFailure = checks.some(
    (c) => !c.passed && c.severity === 'equipment_compliance'
  );
  const failureLevel: EquipmentComplianceResult['failureLevel'] = hasComplianceFailure
    ? 'equipment_compliance'
    : warnings.length > 0
    ? 'measurement_quality_warning'
    : 'none';

  return {
    deviceId: device.deviceId,
    appliesPassengerCriteria,
    compliant: !hasComplianceFailure,
    failureLevel,
    regulatorySource: EASA_EQUIPMENT_CRITERIA.regulatorySource,
    regulatoryEdition: EASA_EQUIPMENT_CRITERIA.regulatoryEdition,
    toleranceFormula: EASA_EQUIPMENT_CRITERIA.toleranceFormula,
    referenceLoadKg,
    allowedToleranceAtRefLoadKg,
    allowedToleranceAtMinLoadKg,
    calibrationValidOnDate,
    referenceDateUsed: referenceDate,
    checks,
    findings,
    warnings,
  };
}
