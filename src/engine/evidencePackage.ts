import type {
  AnalysisPopulation,
  AuditEvent,
  AutomatedCheckStatus,
  BaggageMeasurement,
  CalibrationAuditSummary,
  CalibrationRecord,
  CalibrationValidationStatus,
  ChecklistStatus,
  ComplianceChecklistItem,
  DataQualitySummary,
  DeviceCalibrationAuditRow,
  DynamicChecklistEvidenceItem,
  EvidencePackageManifest,
  ExclusionAuditEntry,
  ExclusionCategoryCode,
  ExclusionCategoryRollup,
  ExclusionEntryClass,
  ExclusionMappingSummary,
  Flight,
  GateTelemetrySnapshot,
  GeneratedReport,
  MeasurementDevice,
  MeasurementEligibilityResult,
  MethodologyConfig,
  Organisation,
  PackageReadinessTier,
  PassengerMeasurement,
  QualityThresholds,
  RouteComparisonRow,
  SamplingPlan,
  SmartMatTelemetryStationSnapshot,
  SmartStation,
  StationIngestionLog,
  StationIntegrationSettings,
  StationQueuedRecord,
  StationSamplingEvent,
  StatisticalAnalysis,
  Survey,
  TelemetryProvenance,
} from '../types/domain';
import { isAdultPassengerCategory } from './eligibility';
import { evaluateDeviceRegulatoryCompliance } from './equipmentCompliance';
import type { SamplingCalculationResult } from './sampling';
import type { SampleSufficiencyReport } from './statistics';

export const MANDATORY_REGULATORY_DISCLAIMER =
  "Definite Weight provides survey planning, statistical analysis and evidence-management tools. Final acceptance of revised standard masses and operational implementation remain subject to the operator's approved procedures and the applicable competent authority.";

const DEFAULT_THRESHOLDS: Pick<QualityThresholds, 'requiredResolutionKg' | 'requiredAccuracyKg'> = {
  requiredResolutionKg: 0.5,
  requiredAccuracyKg: 0.5,
};

const FALLBACK_15_POINT_TEMPLATE: {
  order: number;
  title: string;
  description: string;
  regulatoryRef: string;
}[] = [
  { order: 1, title: 'Survey objective documented', description: 'Define operational scope, target aircraft fleet, and objective for evaluating passenger/baggage standard masses.', regulatoryRef: 'CAT.POL.MAB.100(e) · AMC1' },
  { order: 2, title: 'Survey population defined', description: 'Specify target passenger population (scheduled/charter, regional market, seasonal profile).', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(a)' },
  { order: 3, title: 'Sampling methodology documented', description: 'Document random or stratified flight/gate sampling procedure and non-bias controls.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)' },
  { order: 4, title: 'Pilot survey completed', description: 'Obtain preliminary mean and standard deviation estimates to inform statistical sample sizing.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(c)' },
  { order: 5, title: 'Sample size calculation recorded', description: 'Verify statistical sample target vs configured numerical minimum (2,000 pax or 50 × seats).', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(c)(2)' },
  { order: 6, title: 'Routes and flights documented', description: 'Record route pairs, outbound/inbound balance, flight numbers, and operating dates.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)' },
  { order: 7, title: 'Measurement devices registered', description: 'Register weighing equipment models, capacity, graduation/resolution, and accuracy specs.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(d)' },
  { order: 8, title: 'Calibration evidence available', description: 'Retain valid calibration certificates covering the complete active survey window.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(d)' },
  { order: 9, title: 'Measurement procedures documented', description: 'Confirm proximity to boarding gate, clothing, personal belongings, and hand baggage inclusion rules.', regulatoryRef: 'GM1 CAT.POL.MAB.100(e)' },
  { order: 10, title: 'Data-quality checks completed', description: 'Review missing fields, plausibility bounds, duplicates, and device calibration logs.', regulatoryRef: 'Internal QA Protocol' },
  { order: 11, title: 'Statistical analysis completed', description: 'Calculate mean, standard deviation, standard error, and confidence intervals on validated records.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(e)' },
  { order: 12, title: 'Survey representativeness assessed', description: 'Evaluate route, directional, seasonal, and category coverage against declared population.', regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)' },
  { order: 13, title: 'Results reviewed', description: 'Independent review by Weight & Balance / Flight Operations Engineering.', regulatoryRef: 'Operator OM-B / Quality' },
  { order: 14, title: 'Responsible person identified', description: 'Assign accountable survey manager and nominated Weight & Balance specialist.', regulatoryRef: 'ORO.GEN.200' },
  { order: 15, title: 'Final evidence report generated', description: 'Compile auditable evidence package for internal governance and authority review.', regulatoryRef: 'CAT.POL.MAB.100(e)' },
];

// ============================================================================
// DETERMINISTIC CRYPTOGRAPHIC INTEGRITY (FIPS 180-4 SHA-256)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Synchronous, zero-dependency FIPS 180-4 SHA-256 hex digest over UTF-8 input.
 * Produces identical output in browser bundles and Node.js runtimes.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Deterministic JSON serialization with recursively sorted object keys.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item === undefined ? null : item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`).join(',')}}`;
}

// ============================================================================
// DATE & CSV HELPERS
// ============================================================================

function parseIsoDateUtc(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate?.trim() || '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Number.isNaN(ms) ? null : ms;
}

function daysBetweenIsoDates(fromDate: string, toDate: string): number | null {
  const a = parseIsoDateUtc(fromDate);
  const b = parseIsoDateUtc(toDate);
  if (a === null || b === null) return null;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

function uniqueStrings(items: string[]): string[] {
  return Array.from(new Set(items.filter(Boolean)));
}

function csvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// ============================================================================
// 1. REAL-TIME SMART MAT GATE TELEMETRY SNAPSHOT
// ============================================================================

function formatSamplingRuleSummary(station: SmartStation): string {
  const r = station.samplingRule;
  if (r.mode === 'ALL_PASSENGERS') {
    return `All passengers (${r.method})`;
  }
  if (r.method === 'interval') {
    return `Every ${r.intervalN} pax (offset ${r.randomStartOffset})`;
  }
  if (r.method === 'random') {
    return `Random ${Math.round(r.probability * 100)}%`;
  }
  return `Stratified ${Math.round(r.probability * 100)}%`;
}

export function buildGateTelemetrySnapshot(params: {
  survey: Survey;
  surveyMeasurements: PassengerMeasurement[];
  flights: Flight[];
  smartStations: SmartStation[];
  stationSamplingEvents: StationSamplingEvent[];
  stationQueue: StationQueuedRecord[];
  stationIngestionLogs: StationIngestionLog[];
  stationIntegrationSettings?: StationIntegrationSettings;
  ingestedAt: string;
}): GateTelemetrySnapshot {
  const {
    survey,
    surveyMeasurements,
    flights,
    smartStations,
    stationSamplingEvents,
    stationQueue,
    stationIngestionLogs,
    stationIntegrationSettings,
    ingestedAt,
  } = params;

  const flightById = new Map(flights.map((f) => [f.id, f]));
  const surveyStationIdsFromMeasurements = new Set(
    surveyMeasurements.map((m) => m.stationId).filter((id): id is string => Boolean(id))
  );
  const surveySamplingEvents = stationSamplingEvents.filter((e) => e.surveyId === survey.id);
  const surveyStationIdsFromSampling = new Set(surveySamplingEvents.map((e) => e.stationId));
  const surveyQueue = stationQueue.filter((q) => q.surveyId === survey.id);
  const surveyStationIdsFromQueue = new Set(surveyQueue.map((q) => q.stationId));

  const linkedStations = smartStations.filter(
    (s) =>
      s.currentSurveyId === survey.id ||
      surveyStationIdsFromMeasurements.has(s.stationId) ||
      surveyStationIdsFromSampling.has(s.stationId) ||
      surveyStationIdsFromQueue.has(s.stationId)
  );
  const linkedStationIdSet = new Set(linkedStations.map((s) => s.stationId));

  const surveyLogs = stationIngestionLogs
    .filter((l) => linkedStationIdSet.has(l.stationId))
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const stationMeasurements = surveyMeasurements.filter(
    (m) =>
      m.captureSource === 'smart-station-simulated' ||
      m.captureSource === 'smart-station-hardware' ||
      Boolean(m.stationId)
  );

  const stationSnapshots: SmartMatTelemetryStationSnapshot[] = linkedStations.map((st) => {
    const stLogs = surveyLogs.filter((l) => l.stationId === st.stationId);
    const stQueue = surveyQueue.filter((q) => q.stationId === st.stationId);
    const stSynced = stationMeasurements.filter(
      (m) => m.stationId === st.stationId && m.synchronisationStatus !== 'Queued-Offline'
    ).length;
    const pendingQueueCount = stQueue.filter((q) => q.status === 'Pending').length;
    const retryingQueueCount = stQueue.filter((q) => q.status === 'Retrying').length;
    const rejectedLogCount = stLogs.filter((l) => l.outcome === 'Rejected').length;
    const duplicateLogCount = stLogs.filter((l) => l.outcome === 'Duplicate').length;
    const zeroDriftWithinTolerance =
      Math.abs(st.zeroOffsetKg) <= st.stabilityConfig.zeroToleranceKg;
    const currentFlight = flightById.get(st.currentFlightId);

    let telemetryStatus: SmartMatTelemetryStationSnapshot['telemetryStatus'] = 'Nominal';
    if (
      st.maintenanceStatus !== 'Operational' ||
      st.operationalStatus === 'ERROR' ||
      !st.sensorConnected ||
      !st.cpuHealthy ||
      !zeroDriftWithinTolerance
    ) {
      telemetryStatus = 'Fault / Maintenance';
    } else if (
      st.connectivityStatus === 'Offline' ||
      !st.scannerConnected ||
      pendingQueueCount > 0 ||
      retryingQueueCount > 0 ||
      Boolean(st.lastError)
    ) {
      telemetryStatus = 'Attention';
    }

    return {
      stationId: st.stationId,
      stationName: st.stationName,
      airport: st.airport,
      boardingGate: st.boardingGate,
      deviceId: st.deviceId,
      hardwareModel: st.hardwareModel,
      hardwareVersion: st.hardwareVersion,
      firmwareVersion: st.firmwareVersion,
      softwareVersion: st.softwareVersion,
      operatingMode: st.operatingMode,
      simulated: st.simulated,
      connectivityStatus: st.connectivityStatus,
      operationalStatus: st.operationalStatus,
      maintenanceStatus: st.maintenanceStatus,
      currentFlightNumber: currentFlight ? `${currentFlight.flightNumber} (${currentFlight.routeCode})` : st.currentFlightId || 'Unassigned',
      samplingRuleSummary: formatSamplingRuleSummary(st),
      stabilityWindowMs: st.stabilityConfig.windowMs,
      maxSpreadKg: st.stabilityConfig.maxSpreadKg,
      overloadKg: st.stabilityConfig.overloadKg,
      samplingRateHz: st.stabilityConfig.samplingRateHz,
      zeroOffsetKg: st.zeroOffsetKg,
      zeroToleranceKg: st.stabilityConfig.zeroToleranceKg,
      zeroDriftWithinTolerance,
      sensorConnected: st.sensorConnected,
      scannerConnected: st.scannerConnected,
      cpuHealthy: st.cpuHealthy,
      lastHeartbeat: st.lastHeartbeat,
      lastSuccessfulSync: st.lastSuccessfulSync,
      lastError: st.lastError,
      syncedMeasurementsCount: stSynced,
      pendingQueueCount,
      retryingQueueCount,
      rejectedLogCount,
      duplicateLogCount,
      telemetryStatus,
    };
  });

  const hasSimulated =
    linkedStations.some((s) => s.simulated || s.operatingMode === 'SIMULATOR') ||
    stationMeasurements.some((m) => m.captureSource === 'smart-station-simulated') ||
    surveyLogs.some((l) => l.simulated);
  const hasHardware =
    linkedStations.some((s) => !s.simulated && s.operatingMode === 'REAL_HARDWARE') ||
    stationMeasurements.some((m) => m.captureSource === 'smart-station-hardware') ||
    surveyLogs.some((l) => !l.simulated);

  let provenance: TelemetryProvenance = 'No Gate Telemetry';
  if (hasSimulated && hasHardware) provenance = 'Mixed (Simulated & Hardware)';
  else if (hasHardware) provenance = 'Hardware Telemetry';
  else if (hasSimulated) provenance = 'Simulated Gate Telemetry';

  const totalPendingQueue = surveyQueue.filter(
    (q) => q.status === 'Pending' || q.status === 'Retrying'
  ).length;
  const totalRejectedAtGate = surveyLogs.filter((l) => l.outcome === 'Rejected').length;
  const totalDuplicatesBlocked = surveyLogs.filter((l) => l.outcome === 'Duplicate').length;

  let totalDeclinedNoReplacement = 0;
  let totalUnavailableNoReplacement = 0;
  let totalSelectedForSampling = 0;
  let totalEligibleObserved = 0;
  for (const evt of surveySamplingEvents) {
    totalDeclinedNoReplacement += evt.declinedCount;
    totalUnavailableNoReplacement += evt.unavailableCount;
    totalSelectedForSampling += evt.selectedCount;
    totalEligibleObserved += evt.eligibleCount;
  }

  const nonResponseTotal = totalDeclinedNoReplacement + totalUnavailableNoReplacement;
  const nonResponseRatePct =
    totalSelectedForSampling > 0
      ? Math.round((nonResponseTotal / totalSelectedForSampling) * 1000) / 10
      : null;

  return {
    ingestedAt,
    transportMode:
      stationIntegrationSettings?.realTimeTransport || 'BroadcastChannel + Store State',
    provenance,
    linkedStationsCount: linkedStations.length,
    onlineStationsCount: linkedStations.filter((s) => s.connectivityStatus === 'Online').length,
    offlineStationsCount: linkedStations.filter((s) => s.connectivityStatus === 'Offline').length,
    faultOrMaintenanceCount: stationSnapshots.filter((s) => s.telemetryStatus === 'Fault / Maintenance').length,
    totalSyncedMeasurements: stationMeasurements.filter(
      (m) => m.synchronisationStatus !== 'Queued-Offline'
    ).length,
    totalPendingQueue,
    totalRejectedAtGate,
    totalDuplicatesBlocked,
    totalDeclinedNoReplacement,
    totalUnavailableNoReplacement,
    totalSelectedForSampling,
    totalEligibleObserved,
    nonResponseRatePct,
    piiStrippingVerified: true,
    privacyProtocolSummary:
      stationIntegrationSettings?.privacyNoticeText ||
      'Passenger names, PNR, ticket numbers, and raw boarding pass barcodes are discarded at the scanner; only anonymous combined mass and flight metadata are retained.',
    stations: stationSnapshots,
    recentLogs: surveyLogs.slice(0, 60),
    queuedRecords: surveyQueue,
    samplingEvents: surveySamplingEvents,
  };
}

// ============================================================================
// 2. CALIBRATION LOG VALIDATION
// ============================================================================

export function validateSurveyCalibrationLogs(params: {
  survey: Survey;
  surveyMeasurements: PassengerMeasurement[];
  surveyBaggage: BaggageMeasurement[];
  devices: MeasurementDevice[];
  calibrationRecords: CalibrationRecord[];
  smartStations: SmartStation[];
  thresholds?: Pick<QualityThresholds, 'requiredResolutionKg' | 'requiredAccuracyKg'>;
  referenceDate: string;
}): CalibrationAuditSummary {
  const {
    survey,
    surveyMeasurements,
    surveyBaggage,
    devices,
    calibrationRecords,
    smartStations,
    thresholds = DEFAULT_THRESHOLDS,
    referenceDate,
  } = params;

  const deviceById = new Map(devices.map((d) => [d.deviceId, d]));
  const stationsByDevice = new Map<string, string[]>();
  for (const st of smartStations) {
    if (st.currentSurveyId === survey.id) {
      const arr = stationsByDevice.get(st.deviceId) || [];
      arr.push(st.stationId);
      stationsByDevice.set(st.deviceId, arr);
    }
  }

  const candidateDeviceIds = new Set<string>(survey.deviceIds);
  for (const m of surveyMeasurements) {
    if (m.deviceId?.trim()) candidateDeviceIds.add(m.deviceId.trim());
  }
  for (const b of surveyBaggage) {
    if (b.deviceId?.trim()) candidateDeviceIds.add(b.deviceId.trim());
  }
  for (const devId of stationsByDevice.keys()) {
    candidateDeviceIds.add(devId);
  }

  const rows: DeviceCalibrationAuditRow[] = [];
  let blockedByCalibrationCount = 0;

  for (const deviceId of Array.from(candidateDeviceIds).sort()) {
    const dev = deviceById.get(deviceId);
    const paxForDev = surveyMeasurements.filter((m) => m.deviceId === deviceId);
    const bagForDev = surveyBaggage.filter((b) => b.deviceId === deviceId);
    const linkedStationIds = stationsByDevice.get(deviceId) || [];
    const calRecs = calibrationRecords
      .filter((c) => c.deviceId === deviceId)
      .slice()
      .sort((a, b) => (b.expiryDate || '').localeCompare(a.expiryDate || ''));

    if (!dev) {
      blockedByCalibrationCount += paxForDev.length;
      rows.push({
        deviceId,
        manufacturer: 'Unknown',
        model: 'Unregistered Device',
        methodType: 'Unregistered',
        location: 'Not in inventory',
        isLinkedToSurvey: survey.deviceIds.includes(deviceId),
        linkedStationIds,
        isDynamicMat: false,
        certificateRef: '',
        calibrationDate: '',
        expiryDate: '',
        calibratedBy: 'Unverified',
        maxDeviationKg: null,
        accuracySpecKg: null,
        resolutionKg: null,
        maxCapacityKg: null,
        verifiedLogRecord: false,
        matchingCalibrationRecordId: null,
        surveyWindowCovered: false,
        daysUntilExpiry: null,
        affectedPassengerCount: paxForDev.length,
        affectedBaggageCount: bagForDev.length,
        outOfWindowMeasurementCount: paxForDev.length,
        status: 'Unregistered',
        findings: [
          `Device '${deviceId}' is referenced by ${paxForDev.length} passenger and ${bagForDev.length} baggage record(s) but is not registered in device inventory.`,
        ],
        mappedChecklistOrders: [7, 8, 10],
      });
      continue;
    }

    const matchingCal =
      calRecs.find((c) => dev.calibrationCertRef && c.certificateRef === dev.calibrationCertRef) ||
      calRecs.find((c) => c.verified) ||
      calRecs[0];

    const certRef = dev.calibrationCertRef?.trim() || matchingCal?.certificateRef?.trim() || '';
    const calDate = dev.calibrationDate?.trim() || matchingCal?.calibrationDate?.trim() || '';
    const expiryDate = dev.calibrationExpiryDate?.trim() || matchingCal?.expiryDate?.trim() || '';
    const calibratedBy = matchingCal?.calibratedBy || (certRef ? 'Certificate ref only (no lab log entry)' : 'Missing');
    const maxDeviationKg = matchingCal ? matchingCal.maxDeviationKg : null;
    const verifiedLogRecord = Boolean(matchingCal?.verified);
    const isDynamicMat = dev.methodType === 'Validated dynamic weighing system';

    const findings: string[] = [];
    const mappedOrders = new Set<number>([7, 8]);

    let outOfWindowMeasurementCount = 0;
    for (const m of paxForDev) {
      if (m.date && expiryDate && m.date > expiryDate) outOfWindowMeasurementCount++;
      else if (m.date && calDate && m.date < calDate) outOfWindowMeasurementCount++;
      else if (!expiryDate || !certRef) outOfWindowMeasurementCount++;
    }
    for (const b of bagForDev) {
      if (b.date && expiryDate && b.date > expiryDate) outOfWindowMeasurementCount++;
      else if (b.date && calDate && b.date < calDate) outOfWindowMeasurementCount++;
      else if (!expiryDate || !certRef) outOfWindowMeasurementCount++;
    }

    const surveyWindowCovered =
      Boolean(certRef && calDate && expiryDate) &&
      (!survey.startDate || calDate <= survey.startDate) &&
      (!survey.endDate || expiryDate >= survey.endDate) &&
      outOfWindowMeasurementCount === 0;

    const daysUntilExpiry = expiryDate ? daysBetweenIsoDates(referenceDate, expiryDate) : null;
    const expiredForActiveSurvey =
      Boolean(expiryDate) &&
      ((survey.endDate && survey.endDate > expiryDate) ||
        (survey.status !== 'Archived' && referenceDate > expiryDate));
    const hasExpiredMeasurements = paxForDev.some((m) => m.date && expiryDate && m.date > expiryDate) ||
      bagForDev.some((b) => b.date && expiryDate && b.date > expiryDate);

    const outOfDeviationTolerance =
      maxDeviationKg !== null && maxDeviationKg > dev.accuracySpecKg;
    const specBelowThreshold =
      dev.resolutionKg > thresholds.requiredResolutionKg ||
      dev.accuracySpecKg > thresholds.requiredAccuracyKg;

    let status: CalibrationValidationStatus = 'Valid';

    if (!certRef || !expiryDate) {
      status = 'Missing Certificate';
      findings.push('Missing calibration certificate reference or expiry date.');
      mappedOrders.add(10);
    } else if (hasExpiredMeasurements || expiredForActiveSurvey) {
      status = 'Expired';
      if (hasExpiredMeasurements) {
        findings.push(
          `Certificate ${certRef} expired on ${expiryDate}; ${outOfWindowMeasurementCount} measurement(s) were recorded outside the valid calibration window.`
        );
      } else {
        findings.push(
          `Certificate ${certRef} expired on ${expiryDate} prior to active survey close (${survey.endDate}).`
        );
      }
      mappedOrders.add(10);
    } else if (outOfDeviationTolerance) {
      status = 'Out of Tolerance';
      findings.push(
        `Recorded max calibration deviation (${maxDeviationKg!.toFixed(2)} kg) exceeds device accuracy specification (±${dev.accuracySpecKg.toFixed(2)} kg).`
      );
      mappedOrders.add(10);
    } else if (!verifiedLogRecord) {
      status = 'Unverified Log';
      findings.push(
        matchingCal
          ? `Calibration log entry ${matchingCal.id} (${certRef}) is not marked verified.`
          : `Certificate ${certRef} is recorded on the device profile without a matching verified calibration log entry.`
      );
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= 30) {
      status = 'Expiring Soon';
      findings.push(`Certificate ${certRef} expires in ${daysUntilExpiry} day(s) (${expiryDate}).`);
    }

    if (specBelowThreshold) {
      findings.push(
        `Device spec (${dev.resolutionKg} kg res / ±${dev.accuracySpecKg} kg acc) exceeds configured threshold (${thresholds.requiredResolutionKg} kg / ±${thresholds.requiredAccuracyKg} kg).`
      );
    }
    if (calDate && survey.startDate && calDate > survey.startDate) {
      findings.push(
        `Calibration date (${calDate}) is after survey start date (${survey.startDate}); verify prior certificate for earlier flights.`
      );
    }
    if (isDynamicMat) {
      findings.push(
        'Dynamic weighing system requires dedicated comparative validation evidence against an approved static reference scale prior to operational acceptance.'
      );
      mappedOrders.add(9);
    }
    if (findings.length === 0) {
      findings.push(
        `Verified certificate ${certRef} (${calibratedBy}) covers the survey window with max deviation ${maxDeviationKg!.toFixed(2)} kg ≤ ±${dev.accuracySpecKg.toFixed(2)} kg.`
      );
    }

    if (
      status === 'Expired' ||
      status === 'Missing Certificate' ||
      status === 'Out of Tolerance'
    ) {
      blockedByCalibrationCount += paxForDev.length;
    }

    const easaEquipmentCompliance = evaluateDeviceRegulatoryCompliance(
      dev,
      calibrationRecords,
      {
        referenceDate,
        thresholds,
      }
    );

    rows.push({
      deviceId: dev.deviceId,
      manufacturer: dev.manufacturer,
      model: dev.model,
      methodType: dev.methodType,
      location: dev.location,
      isLinkedToSurvey: survey.deviceIds.includes(dev.deviceId),
      linkedStationIds,
      isDynamicMat,
      certificateRef: certRef,
      calibrationDate: calDate,
      expiryDate,
      calibratedBy,
      maxDeviationKg,
      accuracySpecKg: dev.accuracySpecKg,
      resolutionKg: dev.resolutionKg,
      maxCapacityKg: dev.maxCapacityKg,
      verifiedLogRecord,
      matchingCalibrationRecordId: matchingCal?.id || null,
      surveyWindowCovered,
      daysUntilExpiry,
      affectedPassengerCount: paxForDev.length,
      affectedBaggageCount: bagForDev.length,
      outOfWindowMeasurementCount,
      status,
      findings,
      mappedChecklistOrders: Array.from(mappedOrders).sort((a, b) => a - b),
      easaEquipmentCompliance,
    });
  }

  const validCount = rows.filter((r) => r.status === 'Valid').length;
  const warningCount = rows.filter(
    (r) => r.status === 'Expiring Soon' || r.status === 'Unverified Log'
  ).length;
  const defectCount = rows.filter(
    (r) =>
      r.status === 'Expired' ||
      r.status === 'Missing Certificate' ||
      r.status === 'Out of Tolerance' ||
      r.status === 'Unregistered'
  ).length;

  let overallStatus: CalibrationAuditSummary['overallStatus'] = 'All Verified';
  if (rows.length === 0) overallStatus = 'No Devices Linked';
  else if (defectCount > 0) overallStatus = 'Defects Detected';
  else if (warningCount > 0) overallStatus = 'Warnings Present';

  const totalAffectedMeasurements = rows.reduce(
    (sum, r) => sum + r.affectedPassengerCount + r.affectedBaggageCount,
    0
  );

  return {
    referenceDate,
    overallStatus,
    totalAuditedDevices: rows.length,
    validCount,
    warningCount,
    defectCount,
    totalAffectedMeasurements,
    blockedByCalibrationCount,
    dynamicMatNoticeRequired: rows.some((r) => r.isDynamicMat),
    rows,
  };
}

// ============================================================================
// 3. EXCLUSION REGISTER & 15-POINT CHECKLIST MAPPING
// ============================================================================

interface CategoryMeta {
  label: string;
  checklistOrders: number[];
  regulatoryRef: string;
}

const EXCLUSION_CATEGORY_META: Record<ExclusionCategoryCode, CategoryMeta> = {
  MANUAL_EXCLUSION: {
    label: 'Explicit Reviewer Exclusion',
    checklistOrders: [10],
    regulatoryRef: 'Internal QA Protocol · Audit Trail',
  },
  CALIBRATION_DEFECT: {
    label: 'Calibration / Unregistered Device',
    checklistOrders: [7, 8, 10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(d)',
  },
  UNKNOWN_INCLUSION: {
    label: 'Unknown Carry-On / Belongings Inclusion',
    checklistOrders: [9, 10],
    regulatoryRef: 'GM1 CAT.POL.MAB.100(e)',
  },
  PROTOCOL_NON_COMPLIANCE: {
    label: 'Excluded Carry-On / Belongings Protocol',
    checklistOrders: [9, 10],
    regulatoryRef: 'GM1 CAT.POL.MAB.100(e)',
  },
  MISSING_METADATA: {
    label: 'Missing Flight / Route / Date Metadata',
    checklistOrders: [6, 10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)',
  },
  IMPLAUSIBLE_OR_ZERO_MASS: {
    label: 'Zero or Implausible Mass Value',
    checklistOrders: [10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(e) · QA',
  },
  UNIT_UNNORMALISED: {
    label: 'Unnormalised Mass Unit (Non-kg)',
    checklistOrders: [10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(d) · QA',
  },
  DUPLICATE_RECORD: {
    label: 'Duplicate Record / ID',
    checklistOrders: [10],
    regulatoryRef: 'Internal QA Protocol · Uniqueness',
  },
  OUT_OF_SCOPE_OR_CAPACITY: {
    label: 'Out-of-Scope Route / Capacity Exceeded',
    checklistOrders: [6, 7, 10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)/(d)',
  },
  GATE_TELEMETRY_REJECTION: {
    label: 'Smart Mat Gate Validation Rejection',
    checklistOrders: [9, 10],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(d) · Gate 1–8',
  },
  SAMPLING_NON_RESPONSE: {
    label: 'Sampling Decline / Unavailable (No Replacement)',
    checklistOrders: [3, 12],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(b)',
  },
  CATEGORY_SEPARATION: {
    label: 'Non-Adult Cohort Separation (Retained)',
    checklistOrders: [2, 11],
    regulatoryRef: 'AMC1 CAT.POL.MAB.100(e)(a)',
  },
  BAG_EXCLUDED: {
    label: 'Excluded Checked Baggage Record',
    checklistOrders: [10],
    regulatoryRef: 'CAT.POL.MAB.100(e) · Baggage QA',
  },
};

function classifyPassengerBlockingIssues(
  m: PassengerMeasurement,
  elig: MeasurementEligibilityResult
): ExclusionCategoryCode {
  if (m.isExcluded) return 'MANUAL_EXCLUSION';
  const joined = elig.blockingIssues.join(' | ').toLowerCase();
  if (joined.includes('explicitly excluded')) return 'MANUAL_EXCLUSION';
  if (
    joined.includes('calibration') ||
    joined.includes('not registered in device inventory') ||
    elig.calibrationStatus === 'Expired' ||
    elig.calibrationStatus === 'Missing' ||
    elig.calibrationStatus === 'Unverified'
  ) {
    return 'CALIBRATION_DEFECT';
  }
  if (
    joined.includes('inclusion is unknown') ||
    m.personalBelongingsIncluded === 'Unknown' ||
    m.handBaggageIncluded === 'Unknown'
  ) {
    return 'UNKNOWN_INCLUSION';
  }
  if (
    joined.includes('protocol incomplete') ||
    m.personalBelongingsIncluded === 'No' ||
    m.handBaggageIncluded === 'No'
  ) {
    return 'PROTOCOL_NON_COMPLIANCE';
  }
  if (joined.includes('not normalised to kg') || m.unit !== 'kg') {
    return 'UNIT_UNNORMALISED';
  }
  if (joined.includes('duplicate')) {
    return 'DUPLICATE_RECORD';
  }
  if (joined.includes('zero') || joined.includes('non-positive') || joined.includes('outside plausibility range')) {
    return 'IMPLAUSIBLE_OR_ZERO_MASS';
  }
  if (joined.includes('exceeds device') || joined.includes('direction, found') || joined.includes('belongs to survey')) {
    return 'OUT_OF_SCOPE_OR_CAPACITY';
  }
  return 'MISSING_METADATA';
}

export function buildExclusionMapping(params: {
  surveyMeasurements: PassengerMeasurement[];
  surveyBaggage: BaggageMeasurement[];
  eligibilityMap: Map<string, MeasurementEligibilityResult>;
  quality: DataQualitySummary;
  telemetry: GateTelemetrySnapshot;
  flights: Flight[];
}): ExclusionMappingSummary {
  const { surveyMeasurements, surveyBaggage, eligibilityMap, quality, telemetry, flights } = params;
  const flightById = new Map(flights.map((f) => [f.id, f]));

  const entries: ExclusionAuditEntry[] = [];
  let ineligiblePassengerCount = 0;
  let explicitlyExcludedCount = 0;
  let reviewerOverrideCount = 0;
  let cohortSeparatedNonAdultCount = 0;

  // 1. Passenger records: ineligible/excluded, reviewer overrides, and cohort-separated non-adults
  for (const m of surveyMeasurements) {
    const elig = eligibilityMap.get(m.id);
    if (!elig) continue;

    if (!elig.surveyEligible) {
      ineligiblePassengerCount++;
      if (m.isExcluded) explicitlyExcludedCount++;
      const categoryCode = classifyPassengerBlockingIssues(m, elig);
      const meta = EXCLUSION_CATEGORY_META[categoryCode];
      const latestCorr = m.correctionHistory[0];
      const latestOv = elig.overrideRecords[0];

      entries.push({
        id: `EXC-PAX-${m.id}`,
        recordType: 'Passenger',
        recordId: m.id,
        flightNumber: m.flightNumber || 'Missing',
        date: m.date || 'Missing',
        stationId: m.stationId,
        deviceId: m.deviceId || 'Missing',
        passengerCategory: m.passengerCategory,
        originalMassKg: Number.isFinite(m.originalMassKg) ? m.originalMassKg : null,
        measuredMassKg: Number.isFinite(m.measuredMassKg) ? m.measuredMassKg : null,
        unit: m.unit,
        exclusionClass: 'Excluded / Ineligible',
        categoryCode,
        categoryLabel: meta.label,
        reasonSummary: m.exclusionReason || elig.blockingIssues[0] || elig.explanation,
        blockingIssues: elig.blockingIssues,
        reviewStatus: m.isExcluded
          ? 'Explicitly Excluded'
          : latestOv?.status === 'Excluded'
          ? 'Excluded via QA Review'
          : 'Unresolved Blocking Issue',
        reviewerName: latestOv?.reviewerName || latestCorr?.userName,
        reviewedAt: latestOv?.timestamp || latestCorr?.timestamp,
        mappedChecklistOrders: meta.checklistOrders,
        regulatoryRef: meta.regulatoryRef,
        auditTrailCount: m.correctionHistory.length + elig.overrideRecords.length,
      });
      continue;
    }

    // Track reviewer overrides on survey-eligible records (audit-critical transparency)
    if (elig.hasReviewerOverride) {
      const excOv = elig.overrideRecords.find(
        (ov) => ov.status === 'Accepted Exception' || ov.status === 'Resolved'
      );
      if (excOv) {
        reviewerOverrideCount++;
        entries.push({
          id: `EXC-OVR-${m.id}`,
          recordType: 'Passenger',
          recordId: m.id,
          flightNumber: m.flightNumber || 'Missing',
          date: m.date || 'Missing',
          stationId: m.stationId,
          deviceId: m.deviceId,
          passengerCategory: m.passengerCategory,
          originalMassKg: Number.isFinite(m.originalMassKg) ? m.originalMassKg : null,
          measuredMassKg: Number.isFinite(m.measuredMassKg) ? m.measuredMassKg : null,
          unit: m.unit,
          exclusionClass: 'Reviewer Override (Accepted)',
          categoryCode: 'MANUAL_EXCLUSION',
          categoryLabel: 'Reviewer Accepted Exception (Retained)',
          reasonSummary: `${excOv.resolutionDecision}: ${excOv.reason}`,
          blockingIssues: elig.warningIssues,
          reviewStatus: excOv.status,
          reviewerName: excOv.reviewerName,
          reviewedAt: excOv.timestamp,
          mappedChecklistOrders: [10, 13],
          regulatoryRef: 'Operator OM-B · Exception Audit Trail',
          auditTrailCount: m.correctionHistory.length + elig.overrideRecords.length,
        });
      }
    }

    // Track non-adult survey-eligible records (Child/Infant/Other) separated from All-Adult
    if (!isAdultPassengerCategory(m.passengerCategory)) {
      cohortSeparatedNonAdultCount++;
      const meta = EXCLUSION_CATEGORY_META.CATEGORY_SEPARATION;
      entries.push({
        id: `EXC-SEP-${m.id}`,
        recordType: 'Passenger',
        recordId: m.id,
        flightNumber: m.flightNumber || 'Missing',
        date: m.date || 'Missing',
        stationId: m.stationId,
        deviceId: m.deviceId,
        passengerCategory: m.passengerCategory,
        originalMassKg: Number.isFinite(m.originalMassKg) ? m.originalMassKg : null,
        measuredMassKg: Number.isFinite(m.measuredMassKg) ? m.measuredMassKg : null,
        unit: m.unit,
        exclusionClass: 'Cohort Separation (Retained)',
        categoryCode: 'CATEGORY_SEPARATION',
        categoryLabel: meta.label,
        reasonSummary: `${m.passengerCategory} record is survey-eligible and retained in its dedicated cohort; excluded from All-Adult averages.`,
        blockingIssues: [],
        reviewStatus: 'Retained Separately',
        mappedChecklistOrders: meta.checklistOrders,
        regulatoryRef: meta.regulatoryRef,
        auditTrailCount: m.correctionHistory.length,
      });
    }
  }

  // 2. Excluded checked baggage records (strictly separate)
  let baggageExcludedCount = 0;
  for (const b of surveyBaggage) {
    if (b.isExcluded || !Number.isFinite(b.weightKg) || b.weightKg <= 0) {
      baggageExcludedCount++;
      const meta = EXCLUSION_CATEGORY_META.BAG_EXCLUDED;
      entries.push({
        id: `EXC-BAG-${b.id}`,
        recordType: 'Baggage',
        recordId: b.baggageId || b.id,
        flightNumber: b.flightNumber || 'Missing',
        date: b.date || 'Missing',
        deviceId: b.deviceId,
        originalMassKg: Number.isFinite(b.originalWeightKg) ? b.originalWeightKg : null,
        measuredMassKg: Number.isFinite(b.weightKg) ? b.weightKg : null,
        unit: 'kg',
        exclusionClass: 'Excluded / Ineligible',
        categoryCode: 'BAG_EXCLUDED',
        categoryLabel: meta.label,
        reasonSummary: b.isExcluded
          ? 'Checked baggage piece explicitly excluded from separate baggage average.'
          : `Invalid or non-positive baggage weight (${b.weightKg} kg).`,
        blockingIssues: [],
        reviewStatus: b.isExcluded ? 'Explicitly Excluded' : 'Invalid Reading',
        mappedChecklistOrders: meta.checklistOrders,
        regulatoryRef: meta.regulatoryRef,
        auditTrailCount: b.correctionHistory.length,
      });
    }
  }

  // 3. Smart Mat gate telemetry rejections (HTTP 422 / 8-gate block)
  const rejectedLogs = telemetry.recentLogs.filter((l) => l.outcome === 'Rejected');
  for (const log of rejectedLogs) {
    const isCal = /gate 2|calibration/i.test(log.message);
    const meta = isCal
      ? EXCLUSION_CATEGORY_META.CALIBRATION_DEFECT
      : EXCLUSION_CATEGORY_META.GATE_TELEMETRY_REJECTION;
    entries.push({
      id: `EXC-GATE-${log.id}`,
      recordType: 'Gate Rejection',
      recordId: log.measurementId || log.id,
      flightNumber: 'Gate Capture',
      date: log.timestamp.slice(0, 10),
      stationId: log.stationId,
      originalMassKg: null,
      measuredMassKg: null,
      exclusionClass: 'Gate Rejected',
      categoryCode: isCal ? 'CALIBRATION_DEFECT' : 'GATE_TELEMETRY_REJECTION',
      categoryLabel: isCal ? 'Gate Calibration Block (HTTP 422)' : meta.label,
      reasonSummary: log.message,
      blockingIssues: [log.message],
      reviewStatus: `Rejected at Gate (HTTP ${log.httpStatus})`,
      mappedChecklistOrders: isCal ? [8, 9, 10] : meta.checklistOrders,
      regulatoryRef: meta.regulatoryRef,
      auditTrailCount: 1,
    });
  }

  // 4. Sampling non-response (declined / unavailable passengers — no replacement)
  for (const evt of telemetry.samplingEvents) {
    const nonResp = evt.declinedCount + evt.unavailableCount;
    if (nonResp <= 0) continue;
    const flt = flightById.get(evt.flightId);
    const meta = EXCLUSION_CATEGORY_META.SAMPLING_NON_RESPONSE;
    entries.push({
      id: `EXC-NR-${evt.id}`,
      recordType: 'Sampling Non-Response',
      recordId: evt.id,
      flightNumber: flt ? `${flt.flightNumber} (${flt.routeCode})` : evt.flightId,
      date: evt.timestamp.slice(0, 10),
      stationId: evt.stationId,
      originalMassKg: null,
      measuredMassKg: null,
      exclusionClass: 'Non-Response (No Replacement)',
      categoryCode: 'SAMPLING_NON_RESPONSE',
      categoryLabel: meta.label,
      reasonSummary: `${evt.declinedCount} declined, ${evt.unavailableCount} unavailable of ${evt.selectedCount} selected (${evt.selectionMethod} rule). Logged strictly without passenger substitution.`,
      blockingIssues: [],
      reviewStatus: 'Logged Without Substitution',
      mappedChecklistOrders: meta.checklistOrders,
      regulatoryRef: meta.regulatoryRef,
      auditTrailCount: 1,
    });
  }

  // 5. Retained 1.5xIQR statistical outliers (audit proof that they are NOT auto-deleted)
  const retainedOutlierRecordIds = uniqueStrings(
    quality.issues
      .filter((i) => i.id.startsWith('ISS-OUT-IQR-'))
      .filter((i) => {
        const elig = eligibilityMap.get(i.measurementId);
        return elig ? elig.surveyEligible : false;
      })
      .map((i) => i.measurementId)
  );

  // Build category rollups
  const rollupMap = new Map<string, ExclusionCategoryRollup>();
  for (const e of entries) {
    const key = `${e.exclusionClass}::${e.categoryCode}`;
    const existing = rollupMap.get(key);
    const increment =
      e.recordType === 'Sampling Non-Response'
        ? (() => {
            const match = telemetry.samplingEvents.find((ev) => ev.id === e.recordId);
            return match ? match.declinedCount + match.unavailableCount : 1;
          })()
        : 1;
    if (existing) {
      existing.count += increment;
      if (existing.sampleRecordIds.length < 5) {
        existing.sampleRecordIds.push(e.recordId);
      }
      existing.mappedChecklistOrders = Array.from(
        new Set([...existing.mappedChecklistOrders, ...e.mappedChecklistOrders])
      ).sort((a, b) => a - b);
    } else {
      rollupMap.set(key, {
        categoryCode: e.categoryCode,
        categoryLabel: e.categoryLabel,
        exclusionClass: e.exclusionClass,
        count: increment,
        mappedChecklistOrders: [...e.mappedChecklistOrders],
        regulatoryRef: e.regulatoryRef,
        sampleRecordIds: [e.recordId],
      });
    }
  }

  // Map by 15-point checklist order (excluding retained cohort separation from defect counts, tracked clearly)
  const byChecklistOrder: Record<number, { count: number; categories: string[]; recordIds: string[] }> = {};
  for (let o = 1; o <= 15; o++) {
    byChecklistOrder[o] = { count: 0, categories: [], recordIds: [] };
  }
  for (const e of entries) {
    for (const order of e.mappedChecklistOrders) {
      const bucket = byChecklistOrder[order];
      if (!bucket) continue;
      bucket.count += 1;
      if (!bucket.categories.includes(e.categoryLabel)) {
        bucket.categories.push(e.categoryLabel);
      }
      bucket.recordIds.push(e.recordId);
    }
  }

  return {
    totalEntries: entries.length,
    ineligiblePassengerCount,
    explicitlyExcludedCount,
    gateRejectedCount: rejectedLogs.length,
    samplingDeclinedCount: telemetry.totalDeclinedNoReplacement,
    samplingUnavailableCount: telemetry.totalUnavailableNoReplacement,
    retainedOutlierCount: retainedOutlierRecordIds.length,
    retainedOutlierRecordIds,
    reviewerOverrideCount,
    baggageExcludedCount,
    cohortSeparatedNonAdultCount,
    entries,
    rollups: Array.from(rollupMap.values()).sort((a, b) => b.count - a.count),
    byChecklistOrder,
  };
}

// ============================================================================
// 4. DYNAMIC 15-POINT REGULATORY EVIDENCE CHECKLIST EVALUATION
// ============================================================================

function computeRecommendedManualStatus(
  automated: AutomatedCheckStatus,
  currentManual: ChecklistStatus
): ChecklistStatus {
  if (automated === 'Not Applicable') return 'Not Applicable';
  if (automated === 'Manual Attestation Required') {
    return currentManual === 'Completed' ? 'Completed' : 'In Progress';
  }
  if (automated === 'Satisfied') return 'Completed';
  if (automated === 'Partial / In Progress') return 'In Progress';
  return 'In Progress';
}

export function evaluateDynamic15PointChecklist(params: {
  survey: Survey;
  organisation?: Organisation;
  plan?: SamplingPlan;
  samplingCalc: SamplingCalculationResult | null;
  sufficiency: SampleSufficiencyReport;
  stats: StatisticalAnalysis;
  bagStats: StatisticalAnalysis;
  baggageCount: number;
  quality: DataQualitySummary;
  routeComparison: RouteComparisonRow[];
  telemetry: GateTelemetrySnapshot;
  calibrationAudit: CalibrationAuditSummary;
  exclusionMapping: ExclusionMappingSummary;
  checklist: ComplianceChecklistItem[];
  flights: Flight[];
  existingReports: GeneratedReport[];
  datasetSnapshotRef: string;
}): DynamicChecklistEvidenceItem[] {
  const {
    survey,
    organisation,
    plan,
    samplingCalc,
    sufficiency,
    stats,
    bagStats,
    baggageCount,
    quality,
    routeComparison,
    telemetry,
    calibrationAudit,
    exclusionMapping,
    checklist,
    flights,
    existingReports,
    datasetSnapshotRef,
  } = params;

  const byOrder = new Map<number, ComplianceChecklistItem>();
  for (const item of checklist) {
    byOrder.set(item.order, item);
  }

  const surveyFlights = flights.filter((f) => f.surveyId === survey.id);
  const unresolvedCritical = quality.issues.filter(
    (i) => i.severity === 'Critical' && (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
  );
  const unresolvedHigh = quality.issues.filter(
    (i) => i.severity === 'High' && (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
  );
  const zeroDriftFailures = telemetry.stations.filter((s) => !s.zeroDriftWithinTolerance);
  const inclusionBlockers = exclusionMapping.entries.filter(
    (e) => e.categoryCode === 'UNKNOWN_INCLUSION' || e.categoryCode === 'PROTOCOL_NON_COMPLIANCE'
  );
  const missingMetaBlockers = exclusionMapping.entries.filter(
    (e) => e.categoryCode === 'MISSING_METADATA'
  );
  const currentSnapshotArchived = existingReports.some(
    (r) =>
      r.surveyId === survey.id &&
      r.datasetSnapshotRef === datasetSnapshotRef &&
      (r.packageType === 'CAT.POL.MAB.100(e) Evidence Package' || Boolean(r.packageIntegrityDigest))
  );
  const anyPriorReport = existingReports.some((r) => r.surveyId === survey.id);

  return FALLBACK_15_POINT_TEMPLATE.map((tpl) => {
    const existing = byOrder.get(tpl.order);
    const manualStatus: ChecklistStatus = existing?.status || 'Not Started';
    const attachedDocuments = existing?.documents || [];
    const mapped = exclusionMapping.byChecklistOrder[tpl.order] || {
      count: 0,
      categories: [],
      recordIds: [],
    };
    const mappedCalibrationDefects =
      tpl.order === 7 || tpl.order === 8 ? calibrationAudit.defectCount : 0;

    let automatedStatus: AutomatedCheckStatus = 'Partial / In Progress';
    let automatedFinding = '';
    let automatedMetrics: { label: string; value: string }[] = [];
    let autoEvidenceRefs: string[] = [];
    let recommendedAction: string | null = null;
    let discrepancyWarning: string | null = null;

    switch (tpl.order) {
      case 1: {
        const hasDesc = Boolean(survey.description?.trim().length >= 20);
        const hasScope = Boolean(
          survey.aircraftType && survey.seatingCapacity > 0 && survey.startDate && survey.endDate
        );
        automatedStatus = hasDesc && hasScope ? 'Satisfied' : 'Action Required';
        automatedFinding = hasDesc && hasScope
          ? `Objective, ${survey.surveyType.toLowerCase()} scope, aircraft (${survey.aircraftType}, ${survey.seatingCapacity} seats), and window (${survey.startDate} to ${survey.endDate}) are defined.`
          : 'Survey description, aircraft specification, or operating window is incomplete.';
        automatedMetrics = [
          { label: 'Reference', value: survey.referenceId },
          { label: 'Aircraft', value: `${survey.aircraftType} (${survey.seatingCapacity} seats)` },
          { label: 'Window', value: `${survey.startDate} to ${survey.endDate}` },
        ];
        autoEvidenceRefs = [survey.referenceId, survey.methodologyVersion];
        if (automatedStatus !== 'Satisfied') {
          recommendedAction = 'Complete survey objective description and schedule dates in Survey Projects.';
        }
        break;
      }
      case 2: {
        const hasPop = Boolean(plan?.surveyPopulation?.trim());
        const cfg = survey.categoryConfig;
        automatedStatus = hasPop && cfg.includeAllAdult ? 'Satisfied' : 'Action Required';
        automatedFinding = hasPop
          ? `Declared population: "${plan!.surveyPopulation}". Season: ${survey.operatingSeason}. Non-adult records (${exclusionMapping.cohortSeparatedNonAdultCount}) are isolated from All-Adult averages.`
          : 'Sampling plan target population description is not yet defined.';
        automatedMetrics = [
          { label: 'Season / Category', value: `${survey.operatingSeason} · ${survey.flightCategory}` },
          { label: 'Gender Stratification', value: cfg.requireGenderCollection ? 'Required' : 'Optional' },
          { label: 'Non-Adult Isolated', value: String(exclusionMapping.cohortSeparatedNonAdultCount) },
        ];
        autoEvidenceRefs = plan ? [plan.id] : [];
        if (automatedStatus !== 'Satisfied') {
          recommendedAction = 'Define target passenger population in the Sampling Planner.';
        }
        break;
      }
      case 3: {
        const hasPlan = Boolean(plan);
        const hasRules = telemetry.stations.length > 0;
        const hasDeclineLog = telemetry.samplingEvents.length > 0;
        if (hasPlan && (hasRules || attachedDocuments.some((d) => d.documentType === 'Procedure'))) {
          automatedStatus = 'Satisfied';
        } else if (hasPlan) {
          automatedStatus = 'Partial / In Progress';
        } else {
          automatedStatus = 'Action Required';
        }
        const nonResp = telemetry.totalDeclinedNoReplacement + telemetry.totalUnavailableNoReplacement;
        automatedFinding = hasPlan
          ? hasRules
            ? `Sampling plan ${plan!.id} paired with ${telemetry.stations.length} Smart Mat rule(s) (${telemetry.stations.map((s) => `${s.stationId}: ${s.samplingRuleSummary}`).join('; ')}). ${nonResp} declined/unavailable passenger(s) tracked without replacement.`
            : `Sampling plan ${plan!.id} saved. No Smart Mat station rules or sampling procedure SOP attached yet.`
          : 'No sampling plan configured for this survey.';
        automatedMetrics = [
          { label: 'Selected / Eligible', value: `${telemetry.totalSelectedForSampling} / ${telemetry.totalEligibleObserved}` },
          { label: 'Declined / Unavail.', value: `${telemetry.totalDeclinedNoReplacement} / ${telemetry.totalUnavailableNoReplacement}` },
          { label: 'Non-Response Rate', value: telemetry.nonResponseRatePct !== null ? `${telemetry.nonResponseRatePct.toFixed(1)}%` : 'N/A' },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...(plan ? [plan.id] : []),
          ...telemetry.stations.map((s) => s.stationId),
          ...(hasDeclineLog ? telemetry.samplingEvents.map((e) => e.id) : []),
        ]);
        if (automatedStatus !== 'Satisfied') {
          recommendedAction = 'Attach the written random/stratified sampling SOP or assign Smart Mat sampling rules.';
        }
        break;
      }
      case 4: {
        const hasPilotDoc = attachedDocuments.some((d) => d.documentType === 'Pilot Report');
        const hasPilotParams = Boolean(plan && plan.estimatedMeanKg > 0 && plan.estimatedStdDevKg > 0);
        if (hasPilotDoc && hasPilotParams) {
          automatedStatus = 'Satisfied';
          automatedFinding = `Pilot report reference attached and preliminary estimates recorded (mean ${plan!.estimatedMeanKg.toFixed(1)} kg, SD ${plan!.estimatedStdDevKg.toFixed(1)} kg).`;
        } else if (hasPilotParams) {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `Preliminary mean (${plan!.estimatedMeanKg.toFixed(1)} kg) and SD (${plan!.estimatedStdDevKg.toFixed(1)} kg) are populated in ${plan!.id}, but no Pilot Report document is attached yet.`;
          recommendedAction = 'Attach the signed Pilot Survey Report reference to verify parameter origin.';
        } else {
          automatedStatus = 'Action Required';
          automatedFinding = 'No preliminary pilot mean/SD parameters or pilot report reference found.';
          recommendedAction = 'Record pilot survey estimates in the Sampling Planner and attach pilot report.';
        }
        automatedMetrics = [
          { label: 'Est. Mean / SD', value: plan ? `${plan.estimatedMeanKg.toFixed(1)} / ${plan.estimatedStdDevKg.toFixed(1)} kg` : 'N/A' },
          { label: 'Pilot Docs', value: String(attachedDocuments.filter((d) => d.documentType === 'Pilot Report').length) },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...(plan ? [plan.id] : []),
          ...attachedDocuments.filter((d) => d.documentType === 'Pilot Report').map((d) => d.referenceCode),
        ]);
        break;
      }
      case 5: {
        const calcValid = Boolean(samplingCalc && samplingCalc.allAdultStatisticalSample !== null);
        const shortfall = Math.max(0, sufficiency.requiredSample - sufficiency.actualValidSample);
        const catSuff = sufficiency.categorySufficiency;
        const allCategoriesMet =
          catSuff.allAdult.met &&
          (catSuff.male ? catSuff.male.met : true) &&
          (catSuff.female ? catSuff.female.met : true);
        if (!calcValid) {
          automatedStatus = 'Action Required';
          automatedFinding = 'Sampling plan calculation is missing or contains invalid parameters.';
          recommendedAction = 'Configure valid mean, SD, and seating capacity in the Sampling Planner.';
        } else if (
          sufficiency.regulatoryMinimumReached &&
          sufficiency.statisticalTargetReached &&
          allCategoriesMet
        ) {
          automatedStatus = 'Satisfied';
          automatedFinding = `Required target met: ${sufficiency.actualValidSample.toLocaleString()} / ${sufficiency.requiredSample.toLocaleString()} survey-eligible adults (${sufficiency.completionPct.toFixed(1)}%).`;
        } else {
          automatedStatus = 'Action Required';
          automatedFinding = `Calculation recorded (target ${sufficiency.requiredSample.toLocaleString()} adults), but survey currently has ${sufficiency.actualValidSample.toLocaleString()} eligible adults (${sufficiency.completionPct.toFixed(1)}%, shortfall ${shortfall.toLocaleString()}).`;
          recommendedAction = `Collect ${shortfall.toLocaleString()} additional survey-eligible adult observation(s) before final submission.`;
        }
        automatedMetrics = [
          { label: 'Required Target', value: sufficiency.requiredSample.toLocaleString() },
          { label: 'Eligible Adults', value: `${sufficiency.actualValidSample.toLocaleString()} (${sufficiency.completionPct.toFixed(1)}%)` },
          {
            label: 'Male / Female',
            value:
              sufficiency.categorySufficiency.male && sufficiency.categorySufficiency.female
                ? `${sufficiency.categorySufficiency.male.actual}/${sufficiency.categorySufficiency.male.required} · ${sufficiency.categorySufficiency.female.actual}/${sufficiency.categorySufficiency.female.required}`
                : 'All-adult scope',
          },
        ];
        autoEvidenceRefs = plan ? [plan.id, datasetSnapshotRef] : [datasetSnapshotRef];
        break;
      }
      case 6: {
        const hasRoutes = survey.routes.length > 0;
        const distinctFlights = stats.confidenceInterval.flightClusterCount;
        if (hasRoutes && missingMetaBlockers.length === 0 && distinctFlights > 0) {
          automatedStatus = 'Satisfied';
          automatedFinding = `${survey.routes.length} route pair(s) (${survey.routes.map((r) => r.routeCode).join(', ')}), ${surveyFlights.length} scheduled flight(s) registered, and ${distinctFlights} distinct flight(s) captured with zero missing route/flight records.`;
        } else if (missingMetaBlockers.length > 0) {
          automatedStatus = 'Action Required';
          automatedFinding = `${missingMetaBlockers.length} measurement(s) are missing flight number, date, or route metadata and are blocked from survey eligibility.`;
          recommendedAction = 'Resolve missing flight/route/date records in Data Quality or explicitly exclude them.';
        } else {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = hasRoutes
            ? 'Routes configured, awaiting linked flight observations.'
            : 'No operating routes linked to this survey.';
          recommendedAction = 'Ensure routes and operating flights are documented.';
        }
        automatedMetrics = [
          { label: 'Routes', value: survey.routes.map((r) => r.routeCode).join(', ') || 'None' },
          { label: 'Registered Flights', value: String(surveyFlights.length) },
          { label: 'Missing Meta', value: String(missingMetaBlockers.length) },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...survey.routes.map((r) => r.routeCode),
          ...surveyFlights.map((f) => f.flightNumber),
        ]);
        break;
      }
      case 7: {
        const unregistered = calibrationAudit.rows.filter((r) => r.status === 'Unregistered');
        if (calibrationAudit.totalAuditedDevices === 0 || unregistered.length > 0) {
          automatedStatus = 'Action Required';
          automatedFinding =
            unregistered.length > 0
              ? `${unregistered.length} device(s) used in measurements are not registered in inventory (${unregistered.map((u) => u.deviceId).join(', ')}).`
              : 'No weighing devices registered for this survey.';
          recommendedAction = 'Register all weighing devices and attach manufacturer specifications in Settings.';
        } else if (calibrationAudit.dynamicMatNoticeRequired) {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `${calibrationAudit.totalAuditedDevices} device(s) registered; includes dynamic weighing system requiring separate static-equivalence validation evidence.`;
          recommendedAction = 'Attach comparative validation report for dynamic weighing system.';
        } else {
          automatedStatus = 'Satisfied';
          automatedFinding = `All ${calibrationAudit.totalAuditedDevices} survey device(s) and ${telemetry.linkedStationsCount} Smart Mat station(s) are registered with capacity, graduation, accuracy, and firmware metadata.`;
        }
        automatedMetrics = [
          { label: 'Devices Audited', value: String(calibrationAudit.totalAuditedDevices) },
          { label: 'Smart Mats', value: String(telemetry.linkedStationsCount) },
          { label: 'Unregistered', value: String(unregistered.length) },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...calibrationAudit.rows.map((r) => r.deviceId),
          ...telemetry.stations.map((s) => `${s.stationId} (FW ${s.firmwareVersion})`),
        ]);
        break;
      }
      case 8: {
        if (calibrationAudit.overallStatus === 'Defects Detected' || calibrationAudit.overallStatus === 'No Devices Linked' || zeroDriftFailures.length > 0) {
          automatedStatus = 'Action Required';
          const badIds = calibrationAudit.rows
            .filter((r) => ['Expired', 'Missing Certificate', 'Out of Tolerance', 'Unregistered'].includes(r.status))
            .map((r) => `${r.deviceId} (${r.status})`);
          automatedFinding = `${calibrationAudit.defectCount} device calibration defect(s) detected${badIds.length > 0 ? `: ${badIds.join(', ')}` : ''}. ${calibrationAudit.blockedByCalibrationCount} passenger record(s) impacted.${zeroDriftFailures.length > 0 ? ` ${zeroDriftFailures.length} Smart Mat(s) exceed zero-drift tolerance.` : ''}`;
          recommendedAction = 'Replace expired/missing calibration certificates or quarantine affected records in the Exclusion Register.';
        } else if (calibrationAudit.overallStatus === 'Warnings Present') {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `No expired certificates, but ${calibrationAudit.warningCount} device(s) require verified lab log confirmation or expire within 30 days.`;
          recommendedAction = 'Verify metrology lab calibration log entries before expiry.';
        } else {
          automatedStatus = 'Satisfied';
          automatedFinding = `All ${calibrationAudit.validCount} audited device(s) hold verified, in-window calibration certificates covering the survey period, and all Smart Mats are within zero-drift tolerance.`;
        }
        automatedMetrics = [
          { label: 'Valid / Warning / Defect', value: `${calibrationAudit.validCount} / ${calibrationAudit.warningCount} / ${calibrationAudit.defectCount}` },
          { label: 'Blocked Records', value: String(calibrationAudit.blockedByCalibrationCount) },
          { label: 'Zero-Drift Alerts', value: String(zeroDriftFailures.length) },
        ];
        autoEvidenceRefs = uniqueStrings(
          calibrationAudit.rows.map((r) => r.certificateRef || `${r.deviceId} (MISSING)`)
        );
        break;
      }
      case 9: {
        const hasProcDoc = attachedDocuments.some((d) => d.documentType === 'Procedure');
        if (inclusionBlockers.length > 0) {
          automatedStatus = 'Action Required';
          automatedFinding = `${inclusionBlockers.length} record(s) have Unknown or excluded carry-on/personal-belongings status (Unknown is never assumed to be Yes). PII stripping at BCBP scanner is enforced.`;
          recommendedAction = 'Verify gate protocol logs for Unknown/No inclusion records or confirm exclusion.';
        } else if (hasProcDoc || telemetry.stations.length > 0) {
          automatedStatus = 'Satisfied';
          automatedFinding = `All eligible records confirm affirmative personal-belongings and hand-baggage inclusion. ${telemetry.stations.length} gate station(s) enforce stability windows (${telemetry.stations[0]?.stabilityWindowMs ?? 2200} ms) and immediate BCBP PII stripping.`;
        } else {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = 'No inclusion protocol defects found in measurements, but no written gate-weighing procedure SOP is attached.';
          recommendedAction = 'Attach the gate-proximity weighing SOP reference.';
        }
        automatedMetrics = [
          { label: 'Inclusion Blockers', value: String(inclusionBlockers.length) },
          { label: 'Gate Rejections', value: String(telemetry.totalRejectedAtGate) },
          { label: 'PII Stripping', value: telemetry.piiStrippingVerified ? 'Enforced' : 'Check' },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...attachedDocuments.map((d) => d.referenceCode),
          ...inclusionBlockers.slice(0, 6).map((e) => e.recordId),
        ]);
        break;
      }
      case 10: {
        const pendingQueue = telemetry.totalPendingQueue;
        const openCritHigh = unresolvedCritical.length + unresolvedHigh.length;
        if (openCritHigh > 0 || pendingQueue > 0) {
          automatedStatus = 'Action Required';
          automatedFinding = `${unresolvedCritical.length} Critical and ${unresolvedHigh.length} High QA issue(s) remain Open/Under Review${pendingQueue > 0 ? `; ${pendingQueue} offline Smart Mat record(s) still pending sync` : ''}. ${exclusionMapping.retainedOutlierCount} plausible 1.5×IQR outlier(s) retained (never auto-deleted).`;
          recommendedAction =
            pendingQueue > 0
              ? 'Flush the pending Smart Mat offline queue and resolve all Critical/High QA issues.'
              : 'Resolve or record documented exceptions for all Open/Under Review Critical and High QA issues.';
        } else {
          automatedStatus = 'Satisfied';
          automatedFinding = `Zero unresolved Critical/High QA issues and zero pending offline Smart Mat records. ${exclusionMapping.explicitlyExcludedCount} explicit exclusion(s) and ${exclusionMapping.retainedOutlierCount} retained 1.5×IQR outlier(s) are audit-logged.`;
        }
        automatedMetrics = [
          { label: 'Open Crit / High', value: `${unresolvedCritical.length} / ${unresolvedHigh.length}` },
          { label: 'Quality Indicator', value: `${quality.overallScore} / 100` },
          { label: 'Offline Queue', value: String(pendingQueue) },
        ];
        autoEvidenceRefs = uniqueStrings([
          ...unresolvedCritical.slice(0, 5).map((i) => i.measurementId),
          ...exclusionMapping.retainedOutlierRecordIds.slice(0, 3).map((id) => `${id} (outlier retained)`),
        ]);
        break;
      }
      case 11: {
        const hasStats = stats.n >= 2 && stats.mean !== null && stats.stdDev !== null;
        const catSuff11 = sufficiency.categorySufficiency;
        const allCategoriesMet11 =
          catSuff11.allAdult.met &&
          (catSuff11.male ? catSuff11.male.met : true) &&
          (catSuff11.female ? catSuff11.female.met : true);
        const accuracyTargetMet =
          sufficiency.achievedRelativeMarginPct !== null &&
          sufficiency.achievedRelativeMarginPct <= sufficiency.targetRelativeAccuracyPct;
        if (!hasStats) {
          automatedStatus = 'Action Required';
          automatedFinding = `Insufficient eligible observations (n=${stats.n}) to compute standard deviation and confidence interval.`;
          recommendedAction = 'Collect at least 2 survey-eligible observations.';
        } else if (accuracyTargetMet && allCategoriesMet11) {
          automatedStatus = 'Satisfied';
          automatedFinding = `Mean ${stats.mean!.toFixed(2)} kg (SD ${stats.stdDev!.toFixed(2)} kg, n=${stats.n}) computed with relative precision target met. ${baggageCount > 0 ? `Checked baggage (${bagStats.n}) analysed strictly separately.` : ''}`;
        } else {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `Interim statistics computed (n=${stats.n}, mean ${stats.mean!.toFixed(2)} kg, ${stats.confidenceInterval.confidenceLevel}% CI), ${routeComparison.length} cohort-isolated comparison row(s). Target sample/precision not yet reached across all required categories.`;
          recommendedAction = 'Re-run final statistical verification once target sample size and relative accuracy are met.';
        }
        automatedMetrics = [
          { label: 'Eligible n / Mean', value: `${stats.n} / ${stats.mean !== null ? `${stats.mean.toFixed(2)} kg` : 'N/A'}` },
          {
            label: 'Rel. Margin (±%)',
            value:
              stats.confidenceInterval.relativeMarginOfErrorPct !== null
                ? `±${stats.confidenceInterval.relativeMarginOfErrorPct.toFixed(2)}%`
                : 'N/A',
          },
          { label: 'Baggage Separate', value: baggageCount > 0 ? `Yes (n=${bagStats.n})` : 'N/A' },
        ];
        autoEvidenceRefs = [datasetSnapshotRef];
        break;
      }
      case 12: {
        const rev = sufficiency.representativenessReviewedCount;
        const tot = sufficiency.representativenessTotalCount;
        const highRiskUnreviewed = quality.representativenessItems.filter(
          (r) => r.riskLevel === 'High' && !r.reviewed
        );
        if (tot > 0 && rev === tot) {
          automatedStatus = 'Satisfied';
          automatedFinding = `All ${tot} representativeness dimensions verified by survey manager.`;
        } else if (highRiskUnreviewed.length > 0) {
          automatedStatus = 'Action Required';
          automatedFinding = `${highRiskUnreviewed.length} high-risk representativeness gap(s) remain unreviewed (${highRiskUnreviewed.map((h) => h.label).join(', ')}). ${rev}/${tot} dimensions signed off.`;
          recommendedAction = 'Review representativeness warnings (directional, route, and seasonal balance) in Data Quality.';
        } else {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `${rev} of ${tot} representativeness dimensions reviewed.`;
          recommendedAction = 'Complete manager review of remaining representativeness dimensions.';
        }
        automatedMetrics = [
          { label: 'Reviewed Dims', value: `${rev} / ${tot}` },
          { label: 'High-Risk Open', value: String(highRiskUnreviewed.length) },
          { label: 'Non-Response', value: telemetry.nonResponseRatePct !== null ? `${telemetry.nonResponseRatePct.toFixed(1)}%` : 'N/A' },
        ];
        autoEvidenceRefs = quality.representativenessItems
          .filter((r) => r.riskLevel === 'High')
          .map((r) => `${r.label}: ${r.metricSummary}`);
        break;
      }
      case 13: {
        const signOffDocs = attachedDocuments.filter((d) => d.documentType === 'Review Sign-off');
        if (unresolvedCritical.length > 0 || calibrationAudit.defectCount > 0) {
          automatedStatus = 'Action Required';
          automatedFinding = `Independent engineering review cannot finalize while ${unresolvedCritical.length} Critical QA issue(s) and ${calibrationAudit.defectCount} calibration defect(s) remain open.`;
          recommendedAction = 'Clear open Critical QA and calibration blockers, then record independent reviewer sign-off.';
        } else if (signOffDocs.length > 0 && manualStatus === 'Completed') {
          automatedStatus = 'Satisfied';
          automatedFinding = `Independent review sign-off recorded (${signOffDocs.map((d) => d.referenceCode).join(', ')}).`;
        } else {
          automatedStatus = 'Manual Attestation Required';
          automatedFinding =
            'Requires independent Weight & Balance / Flight Operations Engineering sign-off outside automated checks.';
          recommendedAction = 'Attach an independent Review Sign-off reference and confirm manual completion.';
        }
        automatedMetrics = [
          { label: 'Sign-Off Docs', value: String(signOffDocs.length) },
          { label: 'Manual Overrides', value: String(exclusionMapping.reviewerOverrideCount) },
        ];
        autoEvidenceRefs = signOffDocs.map((d) => d.referenceCode);
        break;
      }
      case 14: {
        const hasOwner = Boolean(survey.owner?.trim() && survey.department?.trim());
        const hasAoc = Boolean(organisation?.aocReference?.trim());
        automatedStatus = hasOwner ? 'Satisfied' : 'Action Required';
        automatedFinding = hasOwner
          ? `Nominated survey manager: ${survey.owner} (${survey.department})${hasAoc ? ` · AOC ${organisation!.aocReference}` : ''}.`
          : 'Accountable survey owner or department is not populated.';
        automatedMetrics = [
          { label: 'Survey Owner', value: survey.owner || 'Unassigned' },
          { label: 'Department', value: survey.department || 'Unassigned' },
          { label: 'AOC Ref', value: organisation?.aocReference || 'Not set' },
        ];
        autoEvidenceRefs = uniqueStrings([survey.owner, organisation?.aocReference || '']);
        if (!hasOwner) {
          recommendedAction = 'Assign an accountable survey manager in Survey Projects.';
        }
        break;
      }
      case 15: {
        if (currentSnapshotArchived) {
          automatedStatus = 'Satisfied';
          automatedFinding = `Evidence package for current dataset snapshot (${datasetSnapshotRef}) is archived with SHA-256 integrity digest.`;
        } else if (anyPriorReport) {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = `A prior report exists, but the current dataset snapshot (${datasetSnapshotRef}) has not yet been archived as an evidence package.`;
          recommendedAction = 'Click "Download PDF Package" or "Archive Snapshot" to lock this snapshot.';
        } else {
          automatedStatus = 'Partial / In Progress';
          automatedFinding = 'No archived evidence package for this survey yet.';
          recommendedAction = 'Generate and archive the CAT.POL.MAB.100(e) evidence package PDF/snapshot.';
        }
        automatedMetrics = [
          { label: 'Current Snapshot', value: currentSnapshotArchived ? 'Archived' : 'Not Archived' },
          { label: 'Archived Count', value: String(existingReports.filter((r) => r.surveyId === survey.id).length) },
        ];
        autoEvidenceRefs = [datasetSnapshotRef];
        break;
      }
    }

    // Flag audit discrepancy if operator manually marked Completed while automated check detects Action Required
    if (manualStatus === 'Completed' && automatedStatus === 'Action Required') {
      discrepancyWarning = `Manual status is Completed, but automated audit flagged Action Required: ${automatedFinding}`;
    } else if (
      manualStatus === 'Completed' &&
      tpl.order === 13 &&
      attachedDocuments.filter((d) => d.documentType === 'Review Sign-off').length === 0
    ) {
      discrepancyWarning = 'Manual status is Completed without an attached Review Sign-off evidence reference.';
    }

    return {
      order: tpl.order,
      itemId: existing?.id || `CHK-${survey.id}-${String(tpl.order).padStart(2, '0')}`,
      title: existing?.title || tpl.title,
      description: existing?.description || tpl.description,
      regulatoryRef: existing?.regulatoryRef || tpl.regulatoryRef,
      manualStatus,
      responsiblePerson: existing?.responsiblePerson || survey.owner,
      updatedAt: existing?.updatedAt || survey.updatedAt,
      attachedDocuments,
      automatedStatus,
      recommendedManualStatus: computeRecommendedManualStatus(automatedStatus, manualStatus),
      automatedFinding,
      automatedMetrics,
      autoEvidenceRefs: uniqueStrings(autoEvidenceRefs),
      mappedExclusionCount: mapped.count,
      mappedExclusionCategories: mapped.categories,
      mappedExclusionIds: mapped.recordIds,
      mappedCalibrationDefects,
      discrepancyWarning,
      recommendedAction,
    };
  });
}

// ============================================================================
// 5. FULL EVIDENCE PACKAGE MANIFEST & SHA-256 INTEGRITY DIGEST
// ============================================================================

export interface BuildEvidencePackageParams {
  survey: Survey;
  organisation?: Organisation;
  surveyMeasurements: PassengerMeasurement[];
  surveyBaggage: BaggageMeasurement[];
  flights: Flight[];
  devices: MeasurementDevice[];
  calibrationRecords: CalibrationRecord[];
  qualityThresholds?: QualityThresholds;
  plan?: SamplingPlan;
  samplingCalc: SamplingCalculationResult | null;
  sufficiency: SampleSufficiencyReport;
  stats: StatisticalAnalysis;
  bagStats: StatisticalAnalysis;
  routeComparison: RouteComparisonRow[];
  eligibilityMap: Map<string, MeasurementEligibilityResult>;
  quality: DataQualitySummary;
  checklist: ComplianceChecklistItem[];
  smartStations: SmartStation[];
  stationSamplingEvents: StationSamplingEvent[];
  stationQueue: StationQueuedRecord[];
  stationIngestionLogs: StationIngestionLog[];
  stationIntegrationSettings?: StationIntegrationSettings;
  auditEvents: AuditEvent[];
  existingReports: GeneratedReport[];
  methodologySnapshot: MethodologyConfig;
  selectedPopulation: AnalysisPopulation;
  eligibilityBasis: 'survey' | 'descriptive';
  confidenceLevel: 90 | 95 | 98 | 99;
  datasetSnapshotRef: string;
  versionNumber: string;
  generatedAt: string;
  generatedBy: string;
}

export function buildEvidencePackageManifest(
  params: BuildEvidencePackageParams
): EvidencePackageManifest {
  const {
    survey,
    organisation,
    surveyMeasurements,
    surveyBaggage,
    flights,
    devices,
    calibrationRecords,
    qualityThresholds,
    plan,
    samplingCalc,
    sufficiency,
    stats,
    bagStats,
    routeComparison,
    eligibilityMap,
    quality,
    checklist,
    smartStations,
    stationSamplingEvents,
    stationQueue,
    stationIngestionLogs,
    stationIntegrationSettings,
    auditEvents,
    existingReports,
    methodologySnapshot,
    selectedPopulation,
    eligibilityBasis,
    confidenceLevel,
    datasetSnapshotRef,
    versionNumber,
    generatedAt,
    generatedBy,
  } = params;

  const referenceDate = generatedAt.slice(0, 10);

  const telemetry = buildGateTelemetrySnapshot({
    survey,
    surveyMeasurements,
    flights,
    smartStations,
    stationSamplingEvents,
    stationQueue,
    stationIngestionLogs,
    stationIntegrationSettings,
    ingestedAt: generatedAt,
  });

  const calibrationAudit = validateSurveyCalibrationLogs({
    survey,
    surveyMeasurements,
    surveyBaggage,
    devices,
    calibrationRecords,
    smartStations,
    thresholds: qualityThresholds,
    referenceDate,
  });

  const exclusionMapping = buildExclusionMapping({
    surveyMeasurements,
    surveyBaggage,
    eligibilityMap,
    quality,
    telemetry,
    flights,
  });

  const dynamicChecklist = evaluateDynamic15PointChecklist({
    survey,
    organisation,
    plan,
    samplingCalc,
    sufficiency,
    stats,
    bagStats,
    baggageCount: surveyBaggage.length,
    quality,
    routeComparison,
    telemetry,
    calibrationAudit,
    exclusionMapping,
    checklist,
    flights,
    existingReports,
    datasetSnapshotRef,
  });

  const checklistSummary = {
    total: dynamicChecklist.length,
    satisfied: dynamicChecklist.filter((c) => c.automatedStatus === 'Satisfied').length,
    partial: dynamicChecklist.filter((c) => c.automatedStatus === 'Partial / In Progress').length,
    actionRequired: dynamicChecklist.filter((c) => c.automatedStatus === 'Action Required').length,
    manualRequired: dynamicChecklist.filter((c) => c.automatedStatus === 'Manual Attestation Required').length,
    notApplicable: dynamicChecklist.filter((c) => c.automatedStatus === 'Not Applicable').length,
    manualCompleted: dynamicChecklist.filter((c) => c.manualStatus === 'Completed').length,
    discrepancies: dynamicChecklist.filter((c) => Boolean(c.discrepancyWarning)).length,
  };

  const hasUnresolvedCriticalQa = quality.issues.some(
    (i) => i.severity === 'Critical' && (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
  );

  let readinessTier: PackageReadinessTier = 'Action Required — Evidence Gaps Open';
  if (calibrationAudit.defectCount > 0 || hasUnresolvedCriticalQa) {
    readinessTier = 'Blocked — Critical Calibration or QA Defects';
  } else if (checklistSummary.actionRequired > 0 || checklistSummary.partial > 0) {
    // Allow Item 15 ("not yet archived") alone to fall into Manual Sign-Off Pending when everything else is satisfied
    const nonArchiveGaps = dynamicChecklist.filter(
      (c) =>
        c.order !== 15 &&
        (c.automatedStatus === 'Action Required' || c.automatedStatus === 'Partial / In Progress')
    ).length;
    readinessTier =
      nonArchiveGaps === 0 ? 'Manual Sign-Off Pending' : 'Action Required — Evidence Gaps Open';
  } else if (checklistSummary.manualRequired > 0 || checklistSummary.discrepancies > 0) {
    readinessTier = 'Manual Sign-Off Pending';
  } else {
    readinessTier = 'Documentation Gates Satisfied — Awaiting Authority Review';
  }

  const linkedStationIds = new Set(telemetry.stations.map((s) => s.stationId));
  const surveyAuditEvents = auditEvents
    .filter(
      (e) =>
        e.surveyId === survey.id ||
        e.entityId === survey.id ||
        e.entityId === 'workspace' ||
        linkedStationIds.has(e.entityId)
    )
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  // Canonical payload excludes volatile wall-clock assembledAt so the SHA-256
  // digest deterministically fingerprints the underlying evidence state.
  const canonicalSubject = {
    standard: 'EASA CAT.POL.MAB.100(e)',
    surveyId: survey.id,
    surveyReference: survey.referenceId,
    versionNumber,
    methodologyVersion: methodologySnapshot.version,
    datasetSnapshotRef,
    selectedPopulation,
    eligibilityBasis,
    confidenceLevel,
    stats: {
      n: stats.n,
      mean: stats.mean,
      median: stats.median,
      stdDev: stats.stdDev,
      ciLower: stats.confidenceInterval.lowerBound,
      ciUpper: stats.confidenceInterval.upperBound,
    },
    baggage: {
      n: bagStats.n,
      mean: bagStats.mean,
    },
    telemetry: {
      provenance: telemetry.provenance,
      stationIds: telemetry.stations.map((s) => ({
        id: s.stationId,
        mode: s.operatingMode,
        fw: s.firmwareVersion,
        zeroOffsetKg: s.zeroOffsetKg,
        synced: s.syncedMeasurementsCount,
        pending: s.pendingQueueCount,
        rejected: s.rejectedLogCount,
      })),
      declined: telemetry.totalDeclinedNoReplacement,
      unavailable: telemetry.totalUnavailableNoReplacement,
      totalRejected: telemetry.totalRejectedAtGate,
    },
    calibration: calibrationAudit.rows.map((r) => ({
      deviceId: r.deviceId,
      certRef: r.certificateRef,
      expiryDate: r.expiryDate,
      verified: r.verifiedLogRecord,
      status: r.status,
      outOfWindow: r.outOfWindowMeasurementCount,
    })),
    exclusions: exclusionMapping.entries.map((e) => ({
      id: e.id,
      recordId: e.recordId,
      class: e.exclusionClass,
      code: e.categoryCode,
      reviewStatus: e.reviewStatus,
      orders: e.mappedChecklistOrders,
    })),
    checklist: dynamicChecklist.map((c) => ({
      order: c.order,
      manual: c.manualStatus,
      auto: c.automatedStatus,
      docs: c.attachedDocuments.map((d) => d.referenceCode),
    })),
    auditHeadId: surveyAuditEvents[0]?.id || null,
    auditCount: surveyAuditEvents.length,
  };

  const canonicalText = canonicalJsonStringify(canonicalSubject);
  const integrityDigest = sha256Hex(canonicalText);
  const canonicalPayloadBytes = new TextEncoder().encode(canonicalText).length;
  const packageId = `PKG-${survey.referenceId}-v${versionNumber.replace(/\./g, '')}-${integrityDigest.slice(0, 8).toUpperCase()}`;

  const sectionsIncluded = [
    { id: 'sec-01', title: 'Executive Summary & Readiness Notice', recordCount: stats.n },
    { id: 'sec-02', title: 'Population & Eligibility Breakdown', recordCount: surveyMeasurements.length },
    { id: 'sec-03', title: 'Methodology & Sampling Design', recordCount: plan?.allocations.length || 0 },
    { id: 'sec-04', title: 'Smart Mat Gate Telemetry & Ingestion Trail', recordCount: telemetry.linkedStationsCount },
    { id: 'sec-05', title: 'Device Registry & Calibration Log Validation', recordCount: calibrationAudit.totalAuditedDevices },
    { id: 'sec-06', title: 'Data Quality Summary', recordCount: quality.issues.length },
    { id: 'sec-07', title: 'Exclusion Register & Regulatory Mapping', recordCount: exclusionMapping.totalEntries },
    { id: 'sec-08', title: 'Statistical Results & Cohort Comparison', recordCount: routeComparison.length },
    ...(surveyBaggage.length > 0
      ? [{ id: 'sec-09', title: 'Checked Baggage Results (Separate)', recordCount: bagStats.n }]
      : []),
    { id: 'sec-10', title: 'Dynamic 15-Point CAT.POL.MAB.100(e) Checklist', recordCount: dynamicChecklist.length },
    { id: 'sec-11', title: 'Audit Trail & Chain of Custody', recordCount: surveyAuditEvents.length },
  ];

  const signOffBlocks = [
    {
      role: 'Nominated Survey Manager',
      nominatedPerson: survey.owner || 'Unassigned',
      department: survey.department || 'Flight Operations Engineering',
      status: 'Pending Signature' as const,
    },
    {
      role: 'Independent QA / Compliance Reviewer',
      nominatedPerson: 'To be signed by independent reviewer',
      department: 'Compliance & Safety Oversight',
      status: 'Awaiting Independent Review' as const,
    },
    {
      role: 'Accountable Manager / NP Flight Operations',
      nominatedPerson: 'To be signed prior to authority filing',
      department: organisation?.contactDepartment || 'Flight Operations',
      status: 'Pending Signature' as const,
    },
  ];

  return {
    packageId,
    standard: 'EASA CAT.POL.MAB.100(e)',
    assembledAt: generatedAt,
    assembledBy: generatedBy,
    organisationName: organisation?.name || survey.organisation,
    aocReference: organisation?.aocReference || 'Not configured',
    integrityAlgorithm: 'SHA-256',
    integrityDigest,
    canonicalPayloadBytes,
    datasetSnapshotRef,
    readinessTier,
    authorityStatusNotice: 'Competent authority review pending',
    mandatoryDisclaimer: MANDATORY_REGULATORY_DISCLAIMER,
    sectionsIncluded,
    checklistSummary,
    telemetry,
    calibrationAudit,
    exclusionMapping,
    dynamicChecklist,
    chainOfCustodyEvents: surveyAuditEvents.slice(0, 60),
    totalAuditEventCount: surveyAuditEvents.length,
    signOffBlocks,
  };
}

// ============================================================================
// 6. CSV EXPORTERS FOR AUDIT ARTIFACTS
// ============================================================================

export function exportExclusionRegisterCsv(mapping: ExclusionMappingSummary): string {
  const header = [
    'Entry ID',
    'Record Type',
    'Record ID',
    'Class',
    'Category Code',
    'Category Label',
    'Flight',
    'Date',
    'Station ID',
    'Device ID',
    'Passenger Category',
    'Original Mass (kg)',
    'Measured Mass (kg)',
    'Unit',
    'Review Status',
    'Reviewer',
    'Mapped Checklist Items',
    'Regulatory Ref',
    'Audit Entries',
    'Reason Summary',
  ].join(',');

  const lines = mapping.entries.map((e) =>
    [
      e.id,
      e.recordType,
      e.recordId,
      e.exclusionClass,
      e.categoryCode,
      e.categoryLabel,
      e.flightNumber,
      e.date,
      e.stationId || '',
      e.deviceId || '',
      e.passengerCategory || '',
      e.originalMassKg !== null ? e.originalMassKg.toFixed(1) : '',
      e.measuredMassKg !== null ? e.measuredMassKg.toFixed(1) : '',
      e.unit || '',
      e.reviewStatus,
      e.reviewerName || '',
      e.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join('; '),
      e.regulatoryRef,
      e.auditTrailCount,
      e.reasonSummary,
    ]
      .map(csvCell)
      .join(',')
  );

  return [header, ...lines].join('\n');
}

export function exportCalibrationAuditCsv(audit: CalibrationAuditSummary): string {
  const header = [
    'Device ID',
    'Manufacturer',
    'Model',
    'Method Type',
    'Linked Stations',
    'Certificate Ref',
    'Calibration Date',
    'Expiry Date',
    'Calibrated By',
    'Max Deviation (kg)',
    'Accuracy Spec (kg)',
    'Resolution (kg)',
    'Verified Log',
    'Survey Window Covered',
    'Days Until Expiry',
    'Affected Pax',
    'Affected Baggage',
    'Out-of-Window Records',
    'Status',
    'Mapped Checklist Items',
    'Findings',
  ].join(',');

  const lines = audit.rows.map((r) =>
    [
      r.deviceId,
      r.manufacturer,
      r.model,
      r.methodType,
      r.linkedStationIds.join('; '),
      r.certificateRef,
      r.calibrationDate,
      r.expiryDate,
      r.calibratedBy,
      r.maxDeviationKg !== null ? r.maxDeviationKg.toFixed(2) : '',
      r.accuracySpecKg !== null ? r.accuracySpecKg.toFixed(2) : '',
      r.resolutionKg !== null ? r.resolutionKg.toFixed(2) : '',
      r.verifiedLogRecord ? 'Yes' : 'No',
      r.surveyWindowCovered ? 'Yes' : 'No',
      r.daysUntilExpiry !== null ? r.daysUntilExpiry : '',
      r.affectedPassengerCount,
      r.affectedBaggageCount,
      r.outOfWindowMeasurementCount,
      r.status,
      r.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join('; '),
      r.findings.join(' | '),
    ]
      .map(csvCell)
      .join(',')
  );

  return [header, ...lines].join('\n');
}
