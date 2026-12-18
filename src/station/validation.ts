import type {
  CalibrationRecord,
  Flight,
  MeasurementDevice,
  PassengerMeasurement,
  QualityThresholds,
  SmartStation,
  StationQueuedRecord,
  Survey,
} from '../types/domain';
import type { StabilityEvaluationResult } from './loadCell';

export interface ValidationGateResult {
  gateNumber: number;
  gateName: string;
  passed: boolean;
  detail: string;
}

export interface StationMeasurementValidationResult {
  valid: boolean;
  gates: ValidationGateResult[];
  rejectionReasons: string[];
  calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified';
}

/**
 * 8-Gate Automated Measurement Validation Service for Smart Measurement Stations.
 * Rejects invalid, unstable, uncalibrated, duplicate, overload, or mismatched captures
 * prior to ingestion into the Statistical Engine.
 */
export function validateStationMeasurementCapture(params: {
  measurement: PassengerMeasurement;
  station: SmartStation;
  device?: MeasurementDevice;
  calibrationRecords: CalibrationRecord[];
  stability: StabilityEvaluationResult;
  flight?: Flight;
  survey?: Survey;
  thresholds: QualityThresholds;
  existingMeasurements: PassengerMeasurement[];
  existingQueue?: StationQueuedRecord[];
}): StationMeasurementValidationResult {
  const {
    measurement,
    station,
    device,
    calibrationRecords,
    stability,
    flight,
    survey,
    thresholds,
    existingMeasurements,
    existingQueue = [],
  } = params;

  const gates: ValidationGateResult[] = [];

  // Gate 1: Sensor & Hardware Health
  const zeroDriftOk = Math.abs(station.zeroOffsetKg) <= station.stabilityConfig.zeroToleranceKg;
  const gate1Passed =
    station.sensorConnected &&
    station.maintenanceStatus === 'Operational' &&
    station.cpuHealthy &&
    zeroDriftOk &&
    !stability.sensorDisconnected &&
    !stability.zeroDriftError;

  gates.push({
    gateNumber: 1,
    gateName: 'Sensor & Zero-Drift Health',
    passed: gate1Passed,
    detail: gate1Passed
      ? `4-point load cell bridge online; zero offset ${station.zeroOffsetKg.toFixed(2)} kg within ±${station.stabilityConfig.zeroToleranceKg.toFixed(2)} kg.`
      : !station.sensorConnected || stability.sensorDisconnected
      ? 'Load-cell sensor disconnected.'
      : station.maintenanceStatus !== 'Operational'
      ? `Station status is ${station.maintenanceStatus}; operational mode required.`
      : `Zero drift (${station.zeroOffsetKg.toFixed(2)} kg) exceeds tare tolerance.`,
  });

  // Gate 2: Device Registration & Calibration Validity
  const matchingCal = calibrationRecords.find(
    (c) => c.deviceId === (device?.deviceId || station.deviceId) && c.verified
  );
  const certRef = device?.calibrationCertRef?.trim() || matchingCal?.certificateRef?.trim() || '';
  const expiryDate = device?.calibrationExpiryDate || matchingCal?.expiryDate || '';
  const isExpired = Boolean(expiryDate) && Boolean(measurement.date) && measurement.date > expiryDate;
  let calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified' = 'Verified';

  if (!device) {
    calibrationStatus = 'Unverified';
  } else if (isExpired) {
    calibrationStatus = 'Expired';
  } else if (!certRef) {
    calibrationStatus = 'Missing';
  }

  const gate2Passed = Boolean(device) && calibrationStatus === 'Verified';
  gates.push({
    gateNumber: 2,
    gateName: 'Device & Calibration Certificate',
    passed: gate2Passed,
    detail: gate2Passed
      ? `Device ${device!.deviceId} cert ${certRef} valid until ${expiryDate || 'unspecified'}.`
      : !device
      ? `Device '${station.deviceId}' is not registered in inventory.`
      : isExpired
      ? `Calibration certificate for ${device.deviceId} expired on ${expiryDate}.`
      : `Missing verified calibration certificate for ${device.deviceId}.`,
  });

  // Gate 3: Stability & Deck Perimeter Proof
  const gate3Passed =
    stability.stable &&
    stability.status === 'Stable' &&
    !stability.bagOverhang &&
    stability.elapsedMs >= station.stabilityConfig.windowMs * 0.85 &&
    stability.spreadKg <= station.stabilityConfig.maxSpreadKg;

  gates.push({
    gateNumber: 3,
    gateName: 'Stability Window & Deck Perimeter',
    passed: gate3Passed,
    detail: gate3Passed
      ? `Stable over ${stability.elapsedMs} ms (${stability.sampleCount} samples, spread ${stability.spreadKg.toFixed(2)} kg).`
      : stability.reason,
  });

  // Gate 4: Mass Plausibility & 250 kg Platform Capacity
  const maxPlatformCap = Math.min(
    station.stabilityConfig.overloadKg,
    device?.maxCapacityKg ?? station.stabilityConfig.overloadKg
  );
  const mass = measurement.measuredMassKg;
  const minBound =
    measurement.passengerCategory === 'Child'
      ? thresholds.minChildMassKg
      : measurement.passengerCategory === 'Infant'
      ? thresholds.minInfantMassKg
      : thresholds.minAdultMassKg;
  const maxBound =
    measurement.passengerCategory === 'Child'
      ? thresholds.maxChildMassKg
      : measurement.passengerCategory === 'Infant'
      ? thresholds.maxInfantMassKg
      : thresholds.maxAdultMassKg;

  const gate4Passed =
    typeof mass === 'number' &&
    Number.isFinite(mass) &&
    mass >= station.stabilityConfig.minLoadKg &&
    mass <= maxPlatformCap &&
    mass >= minBound &&
    mass <= maxBound &&
    !stability.overload;

  gates.push({
    gateNumber: 4,
    gateName: 'Mass Plausibility & 250 kg Limit',
    passed: gate4Passed,
    detail: gate4Passed
      ? `Combined mass ${mass.toFixed(1)} kg within plausibility (${minBound}–${maxBound} kg) and ≤ ${maxPlatformCap} kg capacity.`
      : !Number.isFinite(mass) || mass <= 0
      ? 'Combined mass is zero or non-numeric.'
      : mass > maxPlatformCap || stability.overload
      ? `Overload: ${mass.toFixed(1)} kg exceeds ${maxPlatformCap} kg platform/device limit.`
      : `Mass ${mass.toFixed(1)} kg outside configured ${measurement.passengerCategory} plausibility bounds (${minBound}–${maxBound} kg).`,
  });

  // Gate 5: Active Flight & Survey Isolation Match
  const gate5Passed =
    Boolean(flight) &&
    Boolean(survey) &&
    survey!.status !== 'Archived' &&
    flight!.surveyId === survey!.id &&
    (!station.currentSurveyId || flight!.surveyId === station.currentSurveyId) &&
    (!station.currentFlightId || flight!.id === station.currentFlightId);

  gates.push({
    gateNumber: 5,
    gateName: 'Flight & Survey Binding',
    passed: gate5Passed,
    detail: gate5Passed
      ? `Verified match: ${flight!.flightNumber} (${flight!.routeCode}) -> Survey ${survey!.referenceId}.`
      : !flight || !survey
      ? 'Measurement has no matched active survey flight.'
      : survey.status === 'Archived'
      ? `Target survey ${survey.referenceId} is Archived.`
      : 'Flight does not match station-assigned survey or gate flight.',
  });

  // Gate 6: Sampling Eligibility
  const gate6Passed = measurement.samplingStatus === 'Selected';
  gates.push({
    gateNumber: 6,
    gateName: 'Sampling Eligibility Protocol',
    passed: gate6Passed,
    detail: gate6Passed
      ? 'Passenger selected under active station sampling rule.'
      : `Sampling status '${measurement.samplingStatus || 'Unknown'}' is not eligible for capture.`,
  });

  // Gate 7: Duplicate Session & Measurement ID Prevention
  const dupId = existingMeasurements.some((m) => m.id === measurement.id);
  const dupSession =
    Boolean(measurement.sessionId) &&
    (existingMeasurements.some((m) => m.sessionId === measurement.sessionId) ||
      existingQueue.some(
        (q) =>
          q.sessionId === measurement.sessionId &&
          q.measurementId !== measurement.id &&
          q.status !== 'Rejected'
      ));
  const gate7Passed = !dupId && !dupSession;

  gates.push({
    gateNumber: 7,
    gateName: 'Duplicate Session & ID Prevention',
    passed: gate7Passed,
    detail: gate7Passed
      ? `Unique session (${measurement.sessionId}) and measurement ID (${measurement.id}).`
      : dupSession
      ? `Duplicate session ID '${measurement.sessionId}' rejected.`
      : `Duplicate measurement ID '${measurement.id}' rejected.`,
  });

  // Gate 8: Timestamp, Units & Carry-on Inclusion Proof
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(measurement.date);
  const validIsoTs = Boolean(measurement.measurementTimestamp) && !Number.isNaN(Date.parse(measurement.measurementTimestamp!));
  const gate8Passed =
    validDate &&
    validIsoTs &&
    measurement.unit === 'kg' &&
    measurement.personalBelongingsIncluded === 'Yes' &&
    measurement.handBaggageIncluded === 'Yes';

  gates.push({
    gateNumber: 8,
    gateName: 'Timestamp, kg Unit & Carry-on Proof',
    passed: gate8Passed,
    detail: gate8Passed
      ? `ISO timestamp valid; unit kg; carry-on & personal belongings explicitly included.`
      : 'Missing valid timestamp, kg unit normalisation, or explicit carry-on inclusion proof.',
  });

  const rejectionReasons = gates.filter((g) => !g.passed).map((g) => `Gate ${g.gateNumber} (${g.gateName}): ${g.detail}`);
  return {
    valid: rejectionReasons.length === 0,
    gates,
    rejectionReasons,
    calibrationStatus,
  };
}
