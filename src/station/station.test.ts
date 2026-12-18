import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoAppState } from '../data/seedData';
import { migrateAppState } from '../store/useAppStore';
import { parseAndSanitiseBoardingPass } from './bcbpParser';
import { matchBoardingPassToFlight } from './flightMatching';
import {
  applySamplingOutcomeToEvents,
  evaluateStationSamplingSelection,
  generateStationMeasurementId,
  generateStationSessionId,
} from './samplingBridge';
import {
  DEFAULT_STABILITY_CONFIG,
  evaluateStabilityWindow,
  generateSimulatedLoadStream,
} from './loadCell';
import { validateStationMeasurementCapture } from './validation';
import {
  computeExponentialBackoffMs,
  evaluateRealHardwareReadiness,
  processStationMeasurementIngestion,
} from './syncService';
import { buildEligibilityMap } from '../engine/eligibility';
import { analyzePassengerMeasurements } from '../engine/statistics';
import type { PassengerMeasurement, StationSamplingEvent } from '../types/domain';

describe('Suite 1 — Boarding-Pass Parsing, PII Stripping & Flight Matching', () => {
  it('parses IATA BCBP M1 and immediately discards passenger name, PNR, and raw barcode', () => {
    const raw = 'M1DOE/JOHN            EABC123 MUCBKKBW 0772 322Y024A0012 100';
    const res = parseAndSanitiseBoardingPass(raw, 2026);
    assert.equal(res.ok, true);
    assert.ok(res.data);
    assert.equal(res.data.flightNumber, 'BW772');
    assert.equal(res.data.origin, 'MUC');
    assert.equal(res.data.destination, 'BKK');
    assert.equal(res.data.flightDate, '2026-11-18');

    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes('DOE/JOHN'), false);
    assert.equal(serialized.includes('ABC123'), false);
    assert.equal(serialized.includes(raw), false);
    assert.ok(res.data.discardedFields.includes('passengerName'));
    assert.ok(res.data.discardedFields.includes('operatingCarrierPnr'));
    assert.ok(res.data.discardedFields.includes('rawBarcode'));
  });

  it('rejects malformed BCBP strings cleanly', () => {
    const res = parseAndSanitiseBoardingPass('INVALID-BARCODE-SHORT');
    assert.equal(res.ok, false);
    assert.ok(res.error);
  });

  it('matches flight to station survey and blocks cross-survey contamination & unmatched flights', () => {
    const demo = createDemoAppState();
    const stationH24 = demo.smartStations.find((s) => s.stationId === 'STN-MUC-H24-01')!;

    // Valid match for BW772 on srv-muc-bkk
    const validScan = parseAndSanitiseBoardingPass(
      'M1DOE/JOHN            EABC123 MUCBKKBW 0772 322Y024A0012 100',
      2026
    ).data!;
    const validMatch = matchBoardingPassToFlight(validScan, stationH24, demo.flights, demo.surveys);
    assert.equal(validMatch.matched, true);
    assert.equal(validMatch.resolvedAircraftType, 'A350-900');

    // Cross-survey isolation test: BW726 belongs to srv-muc-pvg
    const pvgScan = parseAndSanitiseBoardingPass(
      JSON.stringify({
        airlineCode: 'BW',
        flightNumber: 'BW726',
        flightDate: '2026-11-18',
        origin: 'MUC',
        destination: 'PVG',
        passengerName: 'TEST/PAX',
        pnr: 'PNR999',
      })
    ).data!;
    const crossMatch = matchBoardingPassToFlight(pvgScan, stationH24, demo.flights, demo.surveys);
    assert.equal(crossMatch.matched, false);
    assert.equal(crossMatch.errorCode, 'CROSS_SURVEY_ISOLATION');

    // Unmatched flight test
    const unknownScan = parseAndSanitiseBoardingPass(
      'M1SMITH/ALICE         EZZZ111 FRAJFKLH 0999 322C004K0088 100',
      2026
    ).data!;
    const unknownMatch = matchBoardingPassToFlight(unknownScan, stationH24, demo.flights, demo.surveys);
    assert.equal(unknownMatch.matched, false);
    assert.equal(unknownMatch.errorCode, 'UNMATCHED_FLIGHT');
  });
});

describe('Suite 2 — Sampling Selection & Non-Replacement Decline Tracking', () => {
  it('supports interval sampling with random start offset and random probability rules', () => {
    const ruleInterval = {
      method: 'interval' as const,
      mode: 'SAMPLE_ONLY' as const,
      probability: 0.35,
      intervalN: 3,
      randomStartOffset: 2,
    };
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleInterval, passengerSequenceIndex: 1 }).selected,
      false
    );
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleInterval, passengerSequenceIndex: 2 }).selected,
      true
    );
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleInterval, passengerSequenceIndex: 3 }).selected,
      false
    );
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleInterval, passengerSequenceIndex: 5 }).selected,
      true
    );

    const ruleRandom = {
      method: 'random' as const,
      mode: 'SAMPLE_ONLY' as const,
      probability: 0.4,
      intervalN: 3,
      randomStartOffset: 1,
    };
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleRandom, passengerSequenceIndex: 1, randomValue: 0.2 })
        .selected,
      true
    );
    assert.equal(
      evaluateStationSamplingSelection({ rule: ruleRandom, passengerSequenceIndex: 2, randomValue: 0.8 })
        .selected,
      false
    );
  });

  it('logs declined & unavailable passengers without substituting another passenger', () => {
    let events: StationSamplingEvent[] = [];
    events = applySamplingOutcomeToEvents(events, {
      surveyId: 'srv-muc-bkk',
      flightId: 'FLT-BW772',
      stationId: 'STN-MUC-H24-01',
      selectionMethod: 'interval',
      outcome: 'declined',
    });
    events = applySamplingOutcomeToEvents(events, {
      surveyId: 'srv-muc-bkk',
      flightId: 'FLT-BW772',
      stationId: 'STN-MUC-H24-01',
      selectionMethod: 'interval',
      outcome: 'unavailable',
    });
    events = applySamplingOutcomeToEvents(events, {
      surveyId: 'srv-muc-bkk',
      flightId: 'FLT-BW772',
      stationId: 'STN-MUC-H24-01',
      selectionMethod: 'interval',
      outcome: 'not_selected',
    });
    assert.equal(events[0].selectedCount, 2);
    assert.equal(events[0].declinedCount, 1);
    assert.equal(events[0].unavailableCount, 1);
    assert.equal(events[0].measuredCount, 0);
    assert.equal(events[0].notSelectedCount, 1);
  });
});

describe('Suite 3 — Weighing Stability Window & Fault Detection', () => {
  it('captures stable combined mass over >=2.2s window and blocks unstable, zero-load, overload, overhang, and disconnected faults', () => {
    const normal = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 82.4, scenario: 'normal', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(normal.stable, true);
    assert.ok(normal.measuredMassKg !== null && Math.abs(normal.measuredMassKg - 82.4) < 0.3);

    const unstable = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 82.4, scenario: 'unstable', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(unstable.stable, false);

    const zeroLoad = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 0, scenario: 'zero_load', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(zeroLoad.stable, false);

    const overload = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 262.0, scenario: 'overload', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(overload.stable, false);
    assert.equal(overload.overload, true);

    const overhang = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 84.0, scenario: 'bag_overhang', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(overhang.stable, false);
    assert.equal(overhang.bagOverhang, true);

    const disconnected = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 84.0, scenario: 'sensor_disconnect', durationMs: 2600 }),
      DEFAULT_STABILITY_CONFIG
    );
    assert.equal(disconnected.stable, false);
    assert.equal(disconnected.sensorDisconnected, true);
  });

  it('rejects capture when scale calibration is expired or zero drift exceeds tolerance', () => {
    const demo = createDemoAppState();
    const expiredStation = demo.smartStations.find((s) => s.stationId === 'STN-MUC-H30-03')!;
    const device = demo.devices.find((d) => d.deviceId === expiredStation.deviceId);
    const flight = demo.flights.find((f) => f.id === 'FLT-BW722')!;
    const survey = demo.surveys.find((s) => s.id === 'srv-muc-pek')!;
    const stability = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 78.5, scenario: 'normal', durationMs: 2600 }),
      expiredStation.stabilityConfig
    );

    const meas: PassengerMeasurement = {
      id: generateStationMeasurementId(expiredStation.stationId),
      surveyId: survey.id,
      date: '2026-11-18',
      time: '12:15',
      flightNumber: flight.flightNumber,
      originAirport: flight.originAirport,
      destinationAirport: flight.destinationAirport,
      routeCode: flight.routeCode,
      direction: flight.direction,
      season: flight.season,
      aircraftType: flight.actualAircraftType!,
      passengerCategory: 'Adult (All)',
      measuredMassKg: 78.5,
      originalMassKg: 78.5,
      unit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: expiredStation.deviceId,
      operatorId: expiredStation.stationId,
      measurementLocation: 'MUC Gate H30',
      calibrationStatus: 'Expired',
      notes: 'Test calibration check',
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: '2026-11-18T12:15:00Z',
      flightId: flight.id,
      stationId: expiredStation.stationId,
      sessionId: generateStationSessionId(),
      combinedMassKg: 78.5,
      measurementTimestamp: '2026-11-18T12:15:00Z',
      samplingStatus: 'Selected',
    };

    const val = validateStationMeasurementCapture({
      measurement: meas,
      station: expiredStation,
      device,
      calibrationRecords: demo.calibrationRecords,
      stability,
      flight,
      survey,
      thresholds: demo.settings.qualityThresholds,
      existingMeasurements: demo.passengerMeasurements,
    });
    assert.equal(val.valid, false);
    assert.ok(val.rejectionReasons.some((r) => r.includes('Gate 2')));
  });
});

describe('Suite 4 & 5 — Idempotent Synchronisation, Offline Queueing & Real Hardware Guard', () => {
  it('supports offline queueing, 201 online ingestion, 409 duplicate rejection, and exponential backoff', () => {
    const demo = createDemoAppState();
    const station = demo.smartStations[0];
    const device = demo.devices.find((d) => d.deviceId === station.deviceId)!;
    const flight = demo.flights.find((f) => f.id === station.currentFlightId)!;
    const survey = demo.surveys.find((s) => s.id === station.currentSurveyId)!;
    const stability = evaluateStabilityWindow(
      generateSimulatedLoadStream({ targetMassKg: 81.2, scenario: 'normal', durationMs: 2600 }),
      station.stabilityConfig
    );

    const sessionId = generateStationSessionId();
    const measId = generateStationMeasurementId(station.stationId);
    const idempKey = `IDEMP-${measId}`;
    const record: PassengerMeasurement = {
      id: measId,
      surveyId: survey.id,
      date: flight.flightDate,
      time: '14:30',
      flightNumber: flight.flightNumber,
      originAirport: flight.originAirport,
      destinationAirport: flight.destinationAirport,
      routeCode: flight.routeCode,
      direction: flight.direction,
      season: flight.season,
      aircraftType: flight.actualAircraftType!,
      passengerCategory: 'Adult (All)',
      measuredMassKg: 81.2,
      originalMassKg: 81.2,
      unit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: station.deviceId,
      operatorId: station.stationId,
      measurementLocation: 'MUC Gate H24',
      calibrationStatus: 'Verified',
      notes: 'Smart Station Simulator Test',
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: '2026-11-18T14:30:00Z',
      flightId: flight.id,
      stationId: station.stationId,
      sessionId,
      combinedMassKg: 81.2,
      measurementTimestamp: '2026-11-18T14:30:00Z',
      captureSource: 'smart-station-simulated',
      samplingStatus: 'Selected',
    };

    // Offline queueing (202)
    const offlineRes = processStationMeasurementIngestion({
      measurement: record,
      idempotencyKey: idempKey,
      station,
      device,
      calibrationRecords: demo.calibrationRecords,
      stability,
      flight,
      survey,
      thresholds: demo.settings.qualityThresholds,
      existingMeasurements: demo.passengerMeasurements,
      existingQueue: demo.stationQueue,
      existingLogs: demo.stationIngestionLogs,
      forceOffline: true,
    });
    assert.equal(offlineRes.outcome, 'Offline-Queued');
    assert.equal(offlineRes.httpStatus, 202);
    assert.ok(offlineRes.queuedRecord);

    // Online acceptance (201)
    const onlineRes = processStationMeasurementIngestion({
      measurement: record,
      idempotencyKey: idempKey,
      station,
      device,
      calibrationRecords: demo.calibrationRecords,
      stability,
      flight,
      survey,
      thresholds: demo.settings.qualityThresholds,
      existingMeasurements: demo.passengerMeasurements,
      existingQueue: demo.stationQueue,
      existingLogs: demo.stationIngestionLogs,
      forceOffline: false,
    });
    assert.equal(onlineRes.outcome, 'Accepted');
    assert.equal(onlineRes.httpStatus, 201);

    // Duplicate replay with same idempotency key -> 409
    const dupRes = processStationMeasurementIngestion({
      measurement: record,
      idempotencyKey: idempKey,
      station,
      device,
      calibrationRecords: demo.calibrationRecords,
      stability,
      flight,
      survey,
      thresholds: demo.settings.qualityThresholds,
      existingMeasurements: [onlineRes.acceptedMeasurement!, ...demo.passengerMeasurements],
      existingQueue: demo.stationQueue,
      existingLogs: [onlineRes.logEntry, ...demo.stationIngestionLogs],
      forceOffline: false,
    });
    assert.equal(dupRes.outcome, 'Duplicate');
    assert.equal(dupRes.httpStatus, 409);

    // Exponential backoff check
    assert.equal(computeExponentialBackoffMs(1, 2000), 2000);
    assert.equal(computeExponentialBackoffMs(3, 2000), 8000);

    // Real Hardware Mode guard blocks unconfigured hardware
    const guard = evaluateRealHardwareReadiness(demo.stationIntegrationSettings);
    assert.equal(guard.allowed, false);
    assert.ok(guard.missingRequirements.length >= 3);
  });
});

describe('Suite 6 — Statistics Engine Integration & Backward-Compatible Migration', () => {
  it('feeds synced Smart Station records cleanly into existing eligibility and statistics engines', () => {
    const demo = createDemoAppState();
    const station = demo.smartStations[0];
    const flight = demo.flights.find((f) => f.id === 'FLT-BW772')!;
    const survey = demo.surveys.find((s) => s.id === 'srv-muc-bkk')!;

    const bkkBefore = demo.passengerMeasurements.filter((m) => m.surveyId === survey.id);
    const devicesById = new Map(demo.devices.map((d) => [d.deviceId, d]));
    const eligBefore = buildEligibilityMap(bkkBefore, {
      survey,
      devicesByDeviceId: devicesById,
      thresholds: demo.settings.qualityThresholds,
    });
    const statsBefore = analyzePassengerMeasurements(bkkBefore, 95, 5, {
      eligibilityMap: eligBefore,
      population: 'all_adults',
      basis: 'survey',
    });

    const newSmartRecord: PassengerMeasurement = {
      id: generateStationMeasurementId(station.stationId),
      surveyId: survey.id,
      date: flight.flightDate,
      time: '15:00',
      flightNumber: flight.flightNumber,
      originAirport: flight.originAirport,
      destinationAirport: flight.destinationAirport,
      routeCode: flight.routeCode,
      direction: flight.direction,
      season: flight.season,
      aircraftType: flight.actualAircraftType!,
      passengerCategory: 'Adult (All)',
      measuredMassKg: 95.0,
      originalMassKg: 95.0,
      unit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: station.deviceId,
      operatorId: station.stationId,
      measurementLocation: 'MUC Gate H24',
      calibrationStatus: 'Verified',
      notes: 'Smart Station measurement integration test',
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: '2026-11-18T15:00:00Z',
      flightId: flight.id,
      stationId: station.stationId,
      sessionId: generateStationSessionId(),
      combinedMassKg: 95.0,
      captureSource: 'smart-station-simulated',
      samplingStatus: 'Selected',
    };

    const bkkAfter = [newSmartRecord, ...bkkBefore];
    const eligAfter = buildEligibilityMap(bkkAfter, {
      survey,
      devicesByDeviceId: devicesById,
      thresholds: demo.settings.qualityThresholds,
    });
    const statsAfter = analyzePassengerMeasurements(bkkAfter, 95, 5, {
      eligibilityMap: eligAfter,
      population: 'all_adults',
      basis: 'survey',
    });

    assert.equal(statsAfter.n, statsBefore.n + 1);
    assert.ok(statsAfter.mean! > statsBefore.mean!);
  });

  it('preserves existing v1/v2 records and hydrates Smart Station collections in migrateAppState', () => {
    const legacyState = {
      schemaVersion: 1,
      organisation: {
        id: 'org-test',
        name: 'Legacy Air',
        iataCode: 'LA',
        icaoCode: 'LGA',
        regulatoryFramework: 'EASA',
        aocReference: 'AOC-1',
        primaryBase: 'MUC',
        contactDepartment: 'Ops',
      },
      surveys: createDemoAppState().surveys,
      passengerMeasurements: [
        {
          id: 'LEGACY-001',
          surveyId: 'srv-muc-bkk',
          date: '2026-10-10',
          time: '10:00',
          flightNumber: 'BW772',
          originAirport: 'MUC',
          destinationAirport: 'BKK',
          routeCode: 'MUC-BKK',
          direction: 'Outbound',
          season: 'Autumn',
          aircraftType: 'A350-900',
          passengerCategory: 'Male',
          measuredMassKg: 83.5,
          unit: 'kg',
          personalBelongingsIncluded: true,
          handBaggageIncluded: true,
          deviceId: 'DW-SC-01',
          operatorId: 'OP-1',
          measurementLocation: 'Gate H24',
          calibrationStatus: 'Verified',
          notes: 'Legacy record',
          qualityStatus: 'Valid',
          isFlagged: false,
          isExcluded: false,
          createdAt: '2026-10-10T10:00:00Z',
        },
      ],
    };

    const migrated = migrateAppState(legacyState);
    assert.equal(migrated.passengerMeasurements.length, 1);
    assert.equal(migrated.passengerMeasurements[0].id, 'LEGACY-001');
    assert.equal(migrated.passengerMeasurements[0].originalMassKg, 83.5);
    assert.ok(Array.isArray(migrated.smartStations) && migrated.smartStations.length >= 3);
    assert.ok(Array.isArray(migrated.flights) && migrated.flights.length >= 8);
    assert.equal(migrated.stationIntegrationSettings.defaultOperatingMode, 'SIMULATOR');
  });
});
