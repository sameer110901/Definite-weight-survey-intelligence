import type {
  CalibrationRecord,
  Flight,
  MeasurementDevice,
  PassengerMeasurement,
  QualityThresholds,
  ServerReadinessReport,
  SmartStation,
  StationIngestionLog,
  StationIntegrationSettings,
  StationQueuedRecord,
  Survey,
} from '../types/domain';
import { validateStationMeasurementCapture } from './validation';
import type { StabilityEvaluationResult } from './loadCell';

export interface StationApiEndpointContract {
  method: 'GET' | 'POST';
  path: string;
  title: string;
  purpose: string;
  idempotencyRequired: boolean;
  sampleRequest: string;
  sampleResponse: string;
}

export const STATION_API_CONTRACTS: StationApiEndpointContract[] = [
  {
    method: 'POST',
    path: '/api/v1/stations/register',
    title: 'Register Smart Station',
    purpose: 'Registers a weighing station, hardware serial, firmware version, and linked MeasurementDevice.',
    idempotencyRequired: false,
    sampleRequest: JSON.stringify(
      {
        stationId: 'STN-MUC-H24-01',
        airport: 'MUC',
        boardingGate: 'H24',
        deviceId: 'DW-SC-01',
        hardwareVersion: 'DW-MK1-1200x1000',
        firmwareVersion: '1.4.2-prov',
      },
      null,
      2
    ),
    sampleResponse: JSON.stringify({ status: 'registered', stationId: 'STN-MUC-H24-01', httpStatus: 201 }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/v1/stations/heartbeat',
    title: 'Station Heartbeat & Telemetry',
    purpose: 'Reports live connectivity, sensor health, zero-offset drift, CPU status, and operational state.',
    idempotencyRequired: false,
    sampleRequest: JSON.stringify(
      {
        stationId: 'STN-MUC-H24-01',
        operationalStatus: 'WAITING FOR PASSENGER',
        sensorConnected: true,
        scannerConnected: true,
        zeroOffsetKg: 0.02,
      },
      null,
      2
    ),
    sampleResponse: JSON.stringify({ acknowledged: true, serverTime: '2026-11-18T14:22:10Z' }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/v1/stations/measurements',
    title: 'Ingest Single Measurement',
    purpose: 'Idempotently ingests a validated combined mass measurement (requires X-Idempotency-Key).',
    idempotencyRequired: true,
    sampleRequest: JSON.stringify(
      {
        idempotencyKey: 'IDEMP-STN01-SES9F2A',
        measurementId: 'SM-H2401-9F2A11C0',
        sessionId: 'SES-9F2A11C04B12',
        stationId: 'STN-MUC-H24-01',
        surveyId: 'srv-muc-bkk',
        flightId: 'FLT-BW772',
        combinedMassKg: 84.3,
        unit: 'kg',
        personalBelongingsIncluded: 'Yes',
        handBaggageIncluded: 'Yes',
      },
      null,
      2
    ),
    sampleResponse: JSON.stringify({ outcome: 'Accepted', httpStatus: 201, duplicate: false }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/v1/stations/measurements/batch',
    title: 'Batch Flush Offline Queue',
    purpose: 'Flushes queued offline measurements in chronological order with per-record idempotency deduplication.',
    idempotencyRequired: true,
    sampleRequest: JSON.stringify(
      {
        stationId: 'STN-MUC-H24-01',
        records: [{ idempotencyKey: 'IDEMP-001', measurementId: 'SM-001', combinedMassKg: 79.4 }],
      },
      null,
      2
    ),
    sampleResponse: JSON.stringify({ accepted: 1, duplicateIgnored: 0, rejected: 0, httpStatus: 207 }, null, 2),
  },
  {
    method: 'GET',
    path: '/api/v1/stations/configuration',
    title: 'Fetch Station Configuration',
    purpose: 'Downloads active sampling rule, stability window parameters, and assigned survey/flight IDs.',
    idempotencyRequired: false,
    sampleRequest: 'GET /api/v1/stations/configuration?stationId=STN-MUC-H24-01',
    sampleResponse: JSON.stringify(
      {
        stationId: 'STN-MUC-H24-01',
        samplingRule: { method: 'interval', mode: 'SAMPLE_ONLY', intervalN: 3, randomStartOffset: 2 },
        stabilityConfig: { windowMs: 2200, maxSpreadKg: 0.3, overloadKg: 250 },
      },
      null,
      2
    ),
  },
  {
    method: 'GET',
    path: '/api/v1/flights/active',
    title: 'List Active Survey Flights',
    purpose: 'Provides externally verified flight schedules, routes, and aircraft types for BCBP matching.',
    idempotencyRequired: false,
    sampleRequest: 'GET /api/v1/flights/active?surveyId=srv-muc-bkk',
    sampleResponse: JSON.stringify(
      [{ flightId: 'FLT-BW772', flightNumber: 'BW772', routeCode: 'MUC-BKK', actualAircraftType: 'A350-900' }],
      null,
      2
    ),
  },
  {
    method: 'GET',
    path: '/api/v1/surveys/active',
    title: 'List Active Surveys',
    purpose: 'Returns non-archived surveys and required calibration policy flags.',
    idempotencyRequired: false,
    sampleRequest: 'GET /api/v1/surveys/active',
    sampleResponse: JSON.stringify(
      [{ surveyId: 'srv-muc-bkk', referenceId: 'DW-2026-MUC-BKK', status: 'In Progress', requireVerifiedCalibration: true }],
      null,
      2
    ),
  },
  {
    method: 'POST',
    path: '/api/v1/stations/diagnostics',
    title: 'Submit Station Diagnostics Report',
    purpose: 'Records load-cell health, scanner test, calibration status, and error snapshot to audit log.',
    idempotencyRequired: false,
    sampleRequest: JSON.stringify(
      {
        stationId: 'STN-MUC-H24-01',
        loadCellOk: true,
        scannerOk: true,
        zeroOffsetKg: 0.01,
        pendingQueueCount: 0,
      },
      null,
      2
    ),
    sampleResponse: JSON.stringify({ logged: true, httpStatus: 201 }, null, 2),
  },
];

/**
 * Exponential backoff delay calculation for failed offline sync retries.
 */
export function computeExponentialBackoffMs(attempts: number, baseMs = 2000, maxMs = 60000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempts - 1)));
  return Math.round(exp);
}

/**
 * Validates whether Real Hardware Mode (Mode B) may be enabled.
 * Never pretends physical hardware is connected when drivers, backend endpoints,
 * or server-side API credentials are unconfigured.
 * When `serverReadiness` is provided, server-verified credential/probe state is
 * authoritative and cannot be bypassed by client-side checkboxes or URL inputs.
 */
export function evaluateRealHardwareReadiness(
  settings: StationIntegrationSettings,
  serverReadiness?: ServerReadinessReport | null
): {
  allowed: boolean;
  missingRequirements: string[];
} {
  const missing: string[] = [];

  if (serverReadiness === null) {
    missing.push(
      'Server credential and telemetry endpoint status is unavailable. Run verification before enabling hardware mode.'
    );
  } else if (serverReadiness !== undefined) {
    if (!serverReadiness.readyForHardwareIngestion) {
      if (!serverReadiness.inbound.configured) {
        missing.push(
          serverReadiness.inbound.keyLength > 0 && !serverReadiness.inbound.keyMeetsMinLength
            ? `SMART_STATION_INGEST_API_KEY must be at least ${serverReadiness.inbound.minKeyLength} characters.`
            : 'Inbound station token SMART_STATION_INGEST_API_KEY is not configured in server Secrets.'
        );
      }
      if (!serverReadiness.outbound.baseUrlConfigured) {
        missing.push(
          'External telemetry endpoint SMART_STATION_API_BASE_URL is not configured (optional if stations push directly to this server).'
        );
      } else if (!serverReadiness.outbound.baseUrlValid) {
        missing.push(
          serverReadiness.outbound.baseUrlError ||
            'SMART_STATION_API_BASE_URL failed server validation.'
        );
      } else if (!serverReadiness.outbound.apiKeyConfigured) {
        missing.push('Outbound credential SMART_STATION_API_KEY is not configured in server Secrets.');
      } else if (!serverReadiness.outbound.probe.ok) {
        missing.push(serverReadiness.outbound.probe.message);
      }
    } else if (
      settings.requireTls &&
      serverReadiness.activeTopology === 'inbound' &&
      serverReadiness.inbound.tlsOnPublicOrigin === false
    ) {
      missing.push('TLS is required: server APP_URL must use https:// for inbound station traffic.');
    }
  } else {
    // Legacy offline/unit-test contract when no server readiness snapshot is passed
    const trimmedUrl = settings.backendBaseUrl.trim();
    if (!trimmedUrl) {
      missing.push('Backend Ingestion Base URL is empty.');
    } else if (settings.requireTls && !trimmedUrl.startsWith('https://')) {
      missing.push('TLS is required: Backend URL must start with https://.');
    }

    if (!settings.apiKeyConfigured) {
      missing.push('Station API credentials / token not configured.');
    }
  }

  if (!settings.scannerDriverConfigured) {
    missing.push('2D BCBP hardware scanner bridge is not confirmed provisioned.');
  }
  if (!settings.loadCellDriverConfigured) {
    missing.push('4-point load-cell hardware bridge is not confirmed provisioned.');
  }

  return {
    allowed: missing.length === 0,
    missingRequirements: missing,
  };
}

export interface IngestMeasurementResult {
  outcome: 'Accepted' | 'Duplicate' | 'Rejected' | 'Offline-Queued';
  httpStatus: number;
  message: string;
  idempotencyKey: string;
  rejectionReasons: string[];
  logEntry: StationIngestionLog;
  queuedRecord?: StationQueuedRecord;
  acceptedMeasurement?: PassengerMeasurement;
}

/**
 * 9-Step Auditable Station Ingestion Pipeline:
 * Checks connectivity -> idempotency duplicate detection -> 8-gate validation ->
 * returns Accepted (201), Duplicate (409), Rejected (422), or Offline-Queued (202).
 */
export function processStationMeasurementIngestion(params: {
  measurement: PassengerMeasurement;
  idempotencyKey: string;
  station: SmartStation;
  device?: MeasurementDevice;
  calibrationRecords: CalibrationRecord[];
  stability: StabilityEvaluationResult;
  flight?: Flight;
  survey?: Survey;
  thresholds: QualityThresholds;
  existingMeasurements: PassengerMeasurement[];
  existingQueue: StationQueuedRecord[];
  existingLogs: StationIngestionLog[];
  forceOffline?: boolean;
}): IngestMeasurementResult {
  const {
    measurement,
    idempotencyKey,
    station,
    device,
    calibrationRecords,
    stability,
    flight,
    survey,
    thresholds,
    existingMeasurements,
    existingQueue,
    existingLogs,
    forceOffline = false,
  } = params;

  const nowIso = new Date().toISOString();
  const isOffline = forceOffline || station.connectivityStatus === 'Offline';

  // Step 1: Duplicate Idempotency Key or Session/Measurement ID Check (409 Conflict)
  const seenKeyInLogs = existingLogs.some(
    (l) => l.idempotencyKey === idempotencyKey && (l.outcome === 'Accepted' || l.outcome === 'Synced')
  );
  const seenMeasurement = existingMeasurements.some((m) => m.id === measurement.id);
  const seenSession =
    Boolean(measurement.sessionId) &&
    existingMeasurements.some((m) => m.sessionId === measurement.sessionId);

  if (seenKeyInLogs || seenMeasurement || seenSession) {
    const msg = `Duplicate ignored (HTTP 409): idempotencyKey '${idempotencyKey}' or session '${measurement.sessionId}' already ingested.`;
    return {
      outcome: 'Duplicate',
      httpStatus: 409,
      message: msg,
      idempotencyKey,
      rejectionReasons: [msg],
      logEntry: {
        id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        timestamp: nowIso,
        stationId: station.stationId,
        endpoint: '/api/v1/stations/measurements',
        method: 'POST',
        idempotencyKey,
        measurementId: measurement.id,
        httpStatus: 409,
        outcome: 'Duplicate',
        message: msg,
        simulated: station.simulated,
      },
    };
  }

  // Step 2: 8-Gate Measurement Validation (422 Unprocessable Entity on failure)
  const validation = validateStationMeasurementCapture({
    measurement,
    station,
    device,
    calibrationRecords,
    stability,
    flight,
    survey,
    thresholds,
    existingMeasurements,
    existingQueue,
  });

  if (!validation.valid) {
    const msg = `Measurement ${measurement.id} rejected by validation gates: ${validation.rejectionReasons.join(' | ')}`;
    return {
      outcome: 'Rejected',
      httpStatus: 422,
      message: msg,
      idempotencyKey,
      rejectionReasons: validation.rejectionReasons,
      logEntry: {
        id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        timestamp: nowIso,
        stationId: station.stationId,
        endpoint: '/api/v1/stations/measurements',
        method: 'POST',
        idempotencyKey,
        measurementId: measurement.id,
        httpStatus: 422,
        outcome: 'Rejected',
        message: msg,
        simulated: station.simulated,
      },
    };
  }

  // Step 3: If Station is Offline, queue locally with exponential backoff metadata (HTTP 202 Accepted to local queue)
  if (isOffline) {
    const queuedMeasurement: PassengerMeasurement = {
      ...measurement,
      calibrationStatus: validation.calibrationStatus,
      validationStatus: 'Accepted',
      synchronisationStatus: 'Queued-Offline',
    };
    const nextRetryAt = new Date(Date.now() + computeExponentialBackoffMs(1)).toISOString();
    const queuedRecord: StationQueuedRecord = {
      idempotencyKey,
      measurementId: measurement.id,
      sessionId: measurement.sessionId || '',
      stationId: station.stationId,
      surveyId: measurement.surveyId,
      flightId: measurement.flightId || station.currentFlightId,
      payload: queuedMeasurement,
      queuedAt: nowIso,
      attempts: 0,
      nextRetryAt,
      lastError: 'Station offline — queued locally for idempotent batch sync.',
      status: 'Pending',
    };
    const msg = `Station ${station.stationId} offline: queued ${measurement.id} (${measurement.measuredMassKg.toFixed(1)} kg) with idempotency key ${idempotencyKey}.`;
    return {
      outcome: 'Offline-Queued',
      httpStatus: 202,
      message: msg,
      idempotencyKey,
      rejectionReasons: [],
      queuedRecord,
      logEntry: {
        id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        timestamp: nowIso,
        stationId: station.stationId,
        endpoint: '/api/v1/stations/measurements',
        method: 'POST',
        idempotencyKey,
        measurementId: measurement.id,
        httpStatus: 202,
        outcome: 'Offline-Queued',
        message: msg,
        simulated: station.simulated,
      },
    };
  }

  // Step 4: Online Accepted & Synced into Engine (HTTP 201 Created)
  const acceptedMeasurement: PassengerMeasurement = {
    ...measurement,
    calibrationStatus: validation.calibrationStatus,
    validationStatus: 'Accepted',
    synchronisationStatus: 'Synced',
  };
  const msg = `Accepted ${measurement.id} (${acceptedMeasurement.measuredMassKg.toFixed(1)} kg combined mass) for ${acceptedMeasurement.flightNumber}.`;
  return {
    outcome: 'Accepted',
    httpStatus: 201,
    message: msg,
    idempotencyKey,
    rejectionReasons: [],
    acceptedMeasurement,
    logEntry: {
      id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      timestamp: nowIso,
      stationId: station.stationId,
      endpoint: '/api/v1/stations/measurements',
      method: 'POST',
      idempotencyKey,
      measurementId: measurement.id,
      httpStatus: 201,
      outcome: 'Accepted',
      message: msg,
      simulated: station.simulated,
    },
  };
}

export const SYNC_CHANNEL_NAME = 'definite_weight_smart_station_sync_v1';

export function broadcastStationSyncEvent(payload: {
  type: 'MEASUREMENT_SYNCED' | 'QUEUE_FLUSHED' | 'HEARTBEAT';
  stationId: string;
  timestamp: string;
}): boolean {
  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
      const ch = new globalThis.BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
      return true;
    }
  } catch {
    // Ignore non-browser or sandbox restrictions
  }
  return false;
}
