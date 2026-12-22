import {
  buildChecklistForSurvey,
  DEFAULT_METHODOLOGY_PROFILES,
  DEFAULT_REGULATORY_SOURCES,
} from '../data/seedData';
import type {
  AppState,
  AuditEvent,
  BaggageMeasurement,
  Direction,
  Flight,
  FlightRatioEvidenceRow,
  MeasurementDevice,
  PassengerCategory,
  PassengerMeasurement,
  SamplingPlan,
  Season,
  Survey,
} from '../types/domain';

function createDeterministicRng(seed: number) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSample(rng: () => number, mean: number, stdDev: number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z * stdDev;
}

export interface SyntheticStagingDataset {
  organisations: Array<{
    id: string;
    name: string;
    iataCode: string;
    payload: AppState;
  }>;
  summary: {
    northstarSurveyCount: number;
    northstarPaxCount: number;
    northstarBaggageCount: number;
    northstarFlightCount: number;
    northstarDeviceCount: number;
    northstarCalibrationCount: number;
    northstarLegacyAuditCount: number;
    bluewingSurveyCount: number;
    bluewingPaxCount: number;
    bluewingBaggageCount: number;
  };
}

function makeDates(startDay: number, count: number): string[] {
  const dates: string[] = [];
  for (let i = 0; i < count; i++) {
    const day = ((startDay + i - 1) % 28) + 1;
    const month = i < 20 ? '10' : '11';
    dates.push(`2026-${month}-${String(day).padStart(2, '0')}`);
  }
  return dates;
}

/**
 * Generates deterministic, non-PII synthetic two-organisation staging data:
 * - Organisation 1: Northstar Airways — STAGING (`org-northstar-staging`, code NS)
 *   - >= 2,000 passenger observations
 *   - >= 2,000 checked baggage observations
 *   - >= 100 complete synthetic flight manifest rows
 *   - Verified & expired calibration devices
 *   - Historical embedded legacy audit events for deduplication testing
 * - Organisation 2: Bluewing Airways — STAGING (`org-bluewing-staging`, code BW)
 *   - Independent survey and measurements for cross-organisation isolation testing
 */
export function buildTwoOrgSyntheticStagingDataset(): SyntheticStagingDataset {
  const rng = createDeterministicRng(20261220);
  const defaultProfile = DEFAULT_METHODOLOGY_PROFILES[0];
  const dates = makeDates(1, 36);

  // Build 104 complete Northstar flight records + manifests
  const northstarRoutes: Array<{ orig: string; dest: string; aircraft: string; seats: number }> = [
    { orig: 'ARN', dest: 'LHR', aircraft: 'A320neo', seats: 180 },
    { orig: 'CPH', dest: 'FRA', aircraft: 'A320neo', seats: 180 },
    { orig: 'OSL', dest: 'AMS', aircraft: 'B737-800', seats: 189 },
    { orig: 'ARN', dest: 'CDG', aircraft: 'A321neo', seats: 220 },
  ];

  const northstarFlights: Flight[] = [];
  const manifestRows: FlightRatioEvidenceRow[] = [];
  for (let i = 1; i <= 104; i++) {
    const rt = northstarRoutes[i % northstarRoutes.length];
    const isOutbound = i % 2 === 1;
    const direction: Direction = isOutbound ? 'Outbound' : 'Inbound';
    const flightNumber = `NS${200 + i}`;
    const date = dates[i % dates.length];
    const season: Season = date.startsWith('2026-10') ? 'Autumn' : 'Winter';
    const flightInstanceId = `${flightNumber}-${date}`;

    northstarFlights.push({
      id: `FLT-NS-${String(i).padStart(3, '0')}`,
      surveyId: i <= 60 ? 'srv-ns-pax-2026' : i <= 88 ? 'srv-ns-bag-2026' : 'srv-ns-comb-2026',
      airline: 'NS',
      flightNumber,
      routeCode: `${rt.orig}-${rt.dest}`,
      originAirport: isOutbound ? rt.orig : rt.dest,
      destinationAirport: isOutbound ? rt.dest : rt.orig,
      direction,
      date,
      flightDate: date,
      season,
      aircraftType: rt.aircraft,
      actualAircraftType: rt.aircraft,
      aircraftRegistration: `SE-NS${String.fromCharCode(65 + (i % 20))}`,
      seatingCapacity: rt.seats,
      aircraftDataSource: 'SYNTHETIC STAGING FLIGHT SCHEDULE',
      aircraftDataVerifiedAt: '2026-11-20T06:00:00Z',
      plannedPax: Math.round(rt.seats * 0.86),
    });

    const adultMaleCount = 74 + Math.floor(rng() * 34);
    const adultFemaleCount = 46 + Math.floor(rng() * 30);
    manifestRows.push({
      flightInstanceId,
      flightNumber,
      flightDate: date,
      routeCode: `${rt.orig}-${rt.dest}`,
      direction,
      operator: 'NS',
      adultMaleCount,
      adultFemaleCount,
      totalAdultCount: adultMaleCount + adultFemaleCount,
      sourceRef: `STAGING-MNF-${String(i).padStart(4, '0')}`,
      completenessStatus: 'Complete',
      reviewerValidated: true,
      reviewerName: 'Staging Validation Reviewer',
      validatedAt: '2026-11-22T12:00:00Z',
    });
  }

  const northstarDevices: MeasurementDevice[] = [
    {
      id: 'ns-dev-1',
      deviceId: 'NS-SCALE-01',
      methodType: 'Calibrated static weighing scale',
      manufacturer: 'Seca',
      model: '877 Staging Static Scale',
      unit: 'kg',
      maxCapacityKg: 250,
      resolutionKg: 0.1,
      accuracySpecKg: 0.1,
      calibrationDate: '2026-08-01',
      calibrationCertRef: 'CAL-NS-2026-001',
      calibrationExpiryDate: '2027-08-01',
      location: 'ARN T5 Gate 12 (Synthetic)',
    },
    {
      id: 'ns-dev-2',
      deviceId: 'NS-SCALE-02',
      methodType: 'Calibrated static weighing scale',
      manufacturer: 'Kern',
      model: 'MPB 300 Staging Reserve',
      unit: 'kg',
      maxCapacityKg: 300,
      resolutionKg: 0.1,
      accuracySpecKg: 0.15,
      calibrationDate: '2025-05-01',
      calibrationCertRef: 'CAL-NS-2025-EXP',
      calibrationExpiryDate: '2026-05-01',
      location: 'CPH Reserve Bay (Expired Staging Test)',
      statusNote: 'Expired calibration device retained intentionally for staging QA gate checks',
    },
    {
      id: 'ns-dev-3',
      deviceId: 'NS-BAG-01',
      methodType: 'Calibrated static weighing scale',
      manufacturer: 'Bizerba',
      model: 'Check-In Belt Scale iS50',
      unit: 'kg',
      maxCapacityKg: 100,
      resolutionKg: 0.1,
      accuracySpecKg: 0.1,
      calibrationDate: '2026-09-01',
      calibrationCertRef: 'CAL-NS-BAG-001',
      calibrationExpiryDate: '2027-09-01',
      location: 'ARN Baggage Check-In 14 (Synthetic)',
    },
  ];

  // Generate 2,050 synthetic passenger measurements (zero PII)
  const northstarPax: PassengerMeasurement[] = [];
  for (let i = 1; i <= 2050; i++) {
    const surveyId =
      i <= 1650 ? 'srv-ns-pax-2026' : 'srv-ns-comb-2026';
    const flight = northstarFlights[i % northstarFlights.length];
    const rCat = rng();
    let passengerCategory: PassengerCategory = 'Male';
    let massKg = 83.2;
    let handBaggageIncluded: PassengerMeasurement['handBaggageIncluded'] = 'Yes';

    if (rCat < 0.50) {
      passengerCategory = 'Male';
      massKg = normalSample(rng, 83.4, 13.1);
    } else if (rCat < 0.92) {
      passengerCategory = 'Female';
      massKg = normalSample(rng, 68.1, 11.4);
    } else if (rCat < 0.98) {
      passengerCategory = 'Child';
      massKg = normalSample(rng, 35.2, 7.6);
    } else {
      passengerCategory = 'Infant';
      massKg = normalSample(rng, 10.2, 2.4);
    }

    if (i % 19 === 0) {
      handBaggageIncluded = 'No';
    }

    const rounded = Math.round(Math.max(4.5, Math.min(165.0, massKg)) * 10) / 10;
    const isExpiredDeviceRow = i >= 2036 && i <= 2042;
    const isExcludedRow = i >= 2043 && i <= 2046;
    const isFlaggedRow = isExpiredDeviceRow || (i >= 2047 && i <= 2050);

    northstarPax.push({
      id: `NS-PAX-${String(i).padStart(5, '0')}`,
      surveyId,
      date: flight.date,
      time: `${String(6 + (i % 15)).padStart(2, '0')}:${String((i * 11) % 60).padStart(2, '0')}`,
      flightNumber: flight.flightNumber,
      originAirport: flight.originAirport,
      destinationAirport: flight.destinationAirport,
      routeCode: flight.routeCode,
      direction: flight.direction,
      season: flight.season,
      aircraftType: flight.aircraftType,
      passengerCategory,
      measuredMassKg: isFlaggedRow && !isExpiredDeviceRow ? 228.5 : rounded,
      originalMassKg: isFlaggedRow && !isExpiredDeviceRow ? 228.5 : rounded,
      unit: 'kg',
      rawImportUnit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded,
      inclusionSource: 'explicit',
      deviceId: isExpiredDeviceRow ? 'NS-SCALE-02' : 'NS-SCALE-01',
      operatorId: `NS-OP-${101 + (i % 5)}`,
      measurementLocation: `${flight.originAirport} Gate ${10 + (i % 8)}`,
      calibrationStatus: isExpiredDeviceRow ? 'Expired' : 'Verified',
      notes: isExpiredDeviceRow
        ? 'SYNTHETIC STAGING — Expired scale test observation'
        : 'SYNTHETIC STAGING DATA — NON-PII',
      qualityStatus: isExcludedRow ? 'Excluded' : isFlaggedRow ? 'Flagged' : 'Valid',
      isFlagged: isFlaggedRow,
      isExcluded: isExcludedRow,
      exclusionReason: isExcludedRow ? 'SYNTHETIC STAGING — Refusal/partial weigh QA filter test' : undefined,
      correctionHistory: [],
      createdAt: `${flight.date}T09:${String((i * 3) % 60).padStart(2, '0')}:00Z`,
    });
  }

  // Generate 2,040 synthetic checked baggage measurements
  const northstarBags: BaggageMeasurement[] = [];
  for (let i = 1; i <= 2040; i++) {
    const surveyId =
      i <= 1640 ? 'srv-ns-bag-2026' : 'srv-ns-comb-2026';
    const flight = northstarFlights[(i * 3) % northstarFlights.length];
    const weightKg = Math.round(Math.max(3.5, Math.min(34.5, normalSample(rng, 18.7, 4.9))) * 10) / 10;
    const isExcluded = i >= 2036;
    northstarBags.push({
      id: `NS-BAG-${String(i).padStart(5, '0')}`,
      surveyId,
      baggageId: `NS-TAG-${String(10000 + i)}`,
      date: flight.date,
      flightNumber: flight.flightNumber,
      originAirport: flight.originAirport,
      destinationAirport: flight.destinationAirport,
      routeCode: flight.routeCode,
      direction: flight.direction,
      season: flight.season,
      locationType: flight.direction === 'Outbound' ? 'Departure' : 'Arrival',
      weightKg,
      originalWeightKg: weightKg,
      bagsPerPassenger: i % 4 === 0 ? 2 : 1,
      deviceId: 'NS-BAG-01',
      calibrationStatus: 'Verified',
      notes: isExcluded
        ? 'SYNTHETIC STAGING — Gate crew equipment excluded'
        : 'SYNTHETIC STAGING BAGGAGE RECORD — NON-PII',
      isExcluded,
      correctionHistory: [],
      createdAt: `${flight.date}T11:${String((i * 5) % 60).padStart(2, '0')}:00Z`,
    });
  }

  const northstarSurveys: Survey[] = [
    {
      id: 'srv-ns-pax-2026',
      referenceId: 'NS-2026-PAX-WINTER',
      name: 'Northstar Passenger Weight Survey (Staging)',
      organisation: 'Northstar Airways — STAGING',
      description: 'Synthetic EASA CAT.POL.MAB.100(e) staging passenger survey across European short/medium-haul routes.',
      owner: 'Northstar Survey Manager',
      department: 'Flight Operations Engineering',
      startDate: '2026-10-01',
      endDate: '2026-12-20',
      surveyType: 'Passenger Weight Survey',
      status: 'In Progress',
      aircraftType: 'A320neo',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 180,
      cabinConfiguration: 'Single-Aisle 180Y',
      flightCategory: 'Short-Haul',
      operatingSeason: 'Winter',
      routes: [
        {
          id: 'ns-rt-1',
          surveyId: 'srv-ns-pax-2026',
          originAirport: 'ARN',
          destinationAirport: 'LHR',
          routeCode: 'ARN-LHR',
          directionScope: 'Both',
          flightCategory: 'Short-Haul',
          season: 'Winter',
          plannedFlights: 60,
          targetPassengers: 2000,
        },
      ],
      categoryConfig: {
        includeAllAdult: true,
        includeMale: true,
        includeFemale: true,
        includeChildren: true,
        includeOther: false,
        requireGenderCollection: true,
        allAdultRelativeAccuracy: 0.01,
        genderRelativeAccuracy: 0.02,
      },
      primaryMethod: 'Calibrated static weighing scale',
      deviceIds: ['NS-SCALE-01', 'NS-SCALE-02'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-10-01T08:00:00Z',
      updatedAt: '2026-11-25T15:00:00Z',
    },
    {
      id: 'srv-ns-bag-2026',
      referenceId: 'NS-2026-BAG-WINTER',
      name: 'Northstar Checked Baggage Survey (Staging)',
      organisation: 'Northstar Airways — STAGING',
      description: 'Synthetic checked-baggage staging survey with 0.5-kg rounding and calibration validation.',
      owner: 'Northstar Survey Manager',
      department: 'Ground Operations & Weight Control',
      startDate: '2026-10-01',
      endDate: '2026-12-20',
      surveyType: 'Checked Baggage Survey',
      status: 'Target Reached',
      aircraftType: 'A320neo',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 180,
      cabinConfiguration: 'Single-Aisle 180Y',
      flightCategory: 'Short-Haul',
      operatingSeason: 'Winter',
      routes: [
        {
          id: 'ns-rt-2',
          surveyId: 'srv-ns-bag-2026',
          originAirport: 'CPH',
          destinationAirport: 'FRA',
          routeCode: 'CPH-FRA',
          directionScope: 'Both',
          flightCategory: 'Short-Haul',
          season: 'Winter',
          plannedFlights: 28,
          targetPassengers: 2000,
        },
      ],
      categoryConfig: {
        includeAllAdult: true,
        includeMale: false,
        includeFemale: false,
        includeChildren: false,
        includeOther: false,
        requireGenderCollection: false,
        allAdultRelativeAccuracy: 0.01,
        genderRelativeAccuracy: 0.02,
      },
      primaryMethod: 'Calibrated static weighing scale',
      deviceIds: ['NS-BAG-01'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-10-02T08:00:00Z',
      updatedAt: '2026-11-26T12:00:00Z',
    },
    {
      id: 'srv-ns-comb-2026',
      referenceId: 'NS-2026-COMB-WINTER',
      name: 'Northstar Combined Pax & Baggage Survey (Staging)',
      organisation: 'Northstar Airways — STAGING',
      description: 'Combined passenger and checked baggage survey for Northstar staging validation.',
      owner: 'Northstar Survey Manager',
      department: 'Flight Operations Engineering',
      startDate: '2026-10-15',
      endDate: '2026-12-20',
      surveyType: 'Combined Passenger and Baggage Survey',
      status: 'Review Required',
      aircraftType: 'A321neo',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 220,
      cabinConfiguration: 'Single-Aisle 220Y',
      flightCategory: 'Medium-Haul',
      operatingSeason: 'Winter',
      routes: [
        {
          id: 'ns-rt-3',
          surveyId: 'srv-ns-comb-2026',
          originAirport: 'ARN',
          destinationAirport: 'CDG',
          routeCode: 'ARN-CDG',
          directionScope: 'Both',
          flightCategory: 'Medium-Haul',
          season: 'Winter',
          plannedFlights: 16,
          targetPassengers: 2000,
        },
      ],
      categoryConfig: {
        includeAllAdult: true,
        includeMale: true,
        includeFemale: true,
        includeChildren: true,
        includeOther: false,
        requireGenderCollection: true,
        allAdultRelativeAccuracy: 0.01,
        genderRelativeAccuracy: 0.02,
      },
      primaryMethod: 'Calibrated static weighing scale',
      deviceIds: ['NS-SCALE-01', 'NS-BAG-01'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-10-15T08:00:00Z',
      updatedAt: '2026-11-28T16:00:00Z',
    },
  ];

  const northstarLegacyAudit: AuditEvent[] = [
    {
      id: 'AUD-NS-HIST-001',
      timestamp: '2026-10-01T08:05:00Z',
      actionType: 'Survey Created',
      userId: 'ns-hist-admin',
      userName: 'Legacy Admin Archive',
      userRole: 'Administrator',
      surveyId: 'srv-ns-pax-2026',
      entityId: 'srv-ns-pax-2026',
      summary: 'Created Northstar staging passenger survey (historical embedded snapshot)',
    },
    {
      id: 'AUD-NS-HIST-002',
      timestamp: '2026-10-02T08:15:00Z',
      actionType: 'Survey Created',
      userId: 'ns-hist-mgr',
      userName: 'Legacy Survey Manager',
      userRole: 'Survey Manager',
      surveyId: 'srv-ns-bag-2026',
      entityId: 'srv-ns-bag-2026',
      summary: 'Created Northstar staging checked baggage survey (historical embedded snapshot)',
    },
    {
      id: 'AUD-NS-HIST-003',
      timestamp: '2026-10-15T09:10:00Z',
      actionType: 'Sampling Plan Saved',
      userId: 'ns-hist-admin',
      userName: 'Legacy Admin Archive',
      userRole: 'Administrator',
      surveyId: 'srv-ns-pax-2026',
      entityId: 'NS-SP-PAX',
      summary: 'Saved initial statistical sampling plan NS-SP-PAX',
    },
  ];

  const northstarSamplingPlans: Record<string, SamplingPlan> = {
    'srv-ns-pax-2026': {
      id: 'NS-SP-PAX',
      surveyId: 'srv-ns-pax-2026',
      seatingCapacity: 180,
      expectedPassengerCount: 155,
      estimatedMeanKg: 76.8,
      estimatedStdDevKg: 14.2,
      confidenceLevel: 95,
      targetRelativeAccuracy: 0.01,
      genderRelativeAccuracy: 0.02,
      includeSeparateGenderTargets: true,
      maleEstimatedMeanKg: 83.4,
      maleEstimatedStdDevKg: 13.1,
      femaleEstimatedMeanKg: 68.1,
      femaleEstimatedStdDevKg: 11.4,
      surveyPopulation: 'All adult scheduled passengers across Northstar staging routes',
      primaryCategory: 'Adult (All)',
      numberOfRoutes: 4,
      expectedFlights: 60,
      expectedPassengersPerFlight: 145,
      baggageEstimatedMeanKg: 18.7,
      baggageEstimatedStdDevKg: 4.9,
      baggageTargetRelAccuracy: 0.01,
      baggageMinimumSample: 2000,
      allocations: [
        {
          id: 'ns-al-1',
          flightGroup: 'ARN-LHR Staging Fleet',
          routeCode: 'ARN-LHR',
          direction: 'Outbound',
          season: 'Winter',
          airportLocation: 'ARN T5 Gate 12',
          passengerCategory: 'Adult (All)',
          plannedFlights: 30,
          targetPassengers: 1000,
          dateWindow: '2026-10-01 to 2026-12-20',
        },
      ],
      allAdultRatioConfig: {
        mode: 'alternative_custom',
        evidenceType: 'complete_flight_manifest',
        representativeFlightCount: manifestRows.length,
        observed84thPercentileMalePct: 62.5,
        customMaleSharePct: 62.5,
        customFemaleSharePct: 37.5,
        evidenceSourceRef: 'STAGING-NS-MANIFEST-2026-WINTER',
        justificationNote: 'Synthetic staging complete 104-flight passenger manifest ratio evidence.',
        importedFlightRecords: manifestRows,
        importedSourceName: 'northstar_staging_104_flights.csv',
        importedAt: '2026-11-22T12:00:00Z',
        reviewerValidated: true,
        reviewerName: 'Staging Validation Reviewer',
        validatedAt: '2026-11-22T12:00:00Z',
      },
      updatedAt: '2026-10-01T09:00:00Z',
    },
  };

  const northstarPayload: AppState = {
    schemaVersion: 2,
    organisation: {
      id: 'org-northstar-staging',
      name: 'Northstar Airways — STAGING',
      iataCode: 'NS',
      icaoCode: 'NST',
      regulatoryFramework: 'EASA CAT.POL.MAB.100(e)',
      aocReference: 'SE.AOC.STAGING-01',
      primaryBase: 'ESSA / ARN (Stockholm)',
      contactDepartment: 'Flight Operations Engineering',
    },
    users: [
      {
        id: 'ns-usr-admin',
        name: 'Northstar Staging Admin',
        email: 'admin@northstar-staging.example',
        role: 'Administrator',
        department: 'Flight Operations Engineering',
        active: true,
      },
      {
        id: 'ns-usr-mgr',
        name: 'Northstar Survey Manager',
        email: 'manager@northstar-staging.example',
        role: 'Survey Manager',
        department: 'Weight & Balance',
        active: true,
      },
      {
        id: 'ns-usr-col',
        name: 'Northstar Data Collector',
        email: 'collector@northstar-staging.example',
        role: 'Data Collector',
        department: 'Ground Operations',
        active: true,
      },
      {
        id: 'ns-usr-ana',
        name: 'Northstar Data Analyst',
        email: 'analyst@northstar-staging.example',
        role: 'Data Analyst',
        department: 'Statistics & Compliance',
        active: true,
      },
      {
        id: 'ns-usr-rev',
        name: 'Northstar Reviewer',
        email: 'reviewer@northstar-staging.example',
        role: 'Reviewer',
        department: 'Safety Assurance',
        active: true,
      },
    ],
    currentUserId: 'ns-usr-admin',
    surveys: northstarSurveys,
    activeSurveyId: 'srv-ns-pax-2026',
    flights: northstarFlights,
    aircraftFleet: [
      { id: 'ns-ac-1', typeCode: 'A320neo', modelName: 'Airbus A320-251N', category: 'Narrowbody', seatingCapacity: 180, cabinConfiguration: '180Y' },
      { id: 'ns-ac-2', typeCode: 'A321neo', modelName: 'Airbus A321-253NX', category: 'Narrowbody', seatingCapacity: 220, cabinConfiguration: '220Y' },
      { id: 'ns-ac-3', typeCode: 'B737-800', modelName: 'Boeing 737-800', category: 'Narrowbody', seatingCapacity: 189, cabinConfiguration: '189Y' },
    ],
    devices: northstarDevices,
    calibrationRecords: [
      {
        id: 'ns-cal-1',
        deviceId: 'NS-SCALE-01',
        certificateRef: 'CAL-NS-2026-001',
        calibrationDate: '2026-08-01',
        expiryDate: '2027-08-01',
        calibratedBy: 'Nordic Metrology Staging Lab',
        maxDeviationKg: 0.05,
        verified: true,
      },
      {
        id: 'ns-cal-2',
        deviceId: 'NS-SCALE-02',
        certificateRef: 'CAL-NS-2025-EXP',
        calibrationDate: '2025-05-01',
        expiryDate: '2026-05-01',
        calibratedBy: 'Nordic Metrology Staging Lab',
        maxDeviationKg: 0.12,
        verified: false,
      },
      {
        id: 'ns-cal-3',
        deviceId: 'NS-BAG-01',
        certificateRef: 'CAL-NS-BAG-001',
        calibrationDate: '2026-09-01',
        expiryDate: '2027-09-01',
        calibratedBy: 'Bizerba Staging Service',
        maxDeviationKg: 0.04,
        verified: true,
      },
    ],
    samplingPlans: northstarSamplingPlans,
    passengerMeasurements: northstarPax,
    baggageMeasurements: northstarBags,
    issueOverrides: {},
    representativenessReviews: {},
    checklistBySurvey: {
      'srv-ns-pax-2026': buildChecklistForSurvey('srv-ns-pax-2026', 'Northstar Survey Manager', 'in_progress'),
      'srv-ns-bag-2026': buildChecklistForSurvey('srv-ns-bag-2026', 'Northstar Survey Manager', 'review'),
      'srv-ns-comb-2026': buildChecklistForSurvey('srv-ns-comb-2026', 'Northstar Survey Manager', 'planning'),
    },
    reports: [],
    auditEvents: northstarLegacyAudit,
    smartStations: [],
    stationQueue: [],
    stationSamplingEvents: [],
    stationIngestionLogs: [],
    stationIntegrationSettings: {
      defaultOperatingMode: 'SIMULATOR',
      backendBaseUrl: '',
      apiKeyConfigured: false,
      requireTls: true,
      pollingIntervalMs: 5000,
      scannerDriverConfigured: false,
      loadCellDriverConfigured: false,
      retentionDays: 90,
      privacyNoticeText:
        'Synthetic staging dataset only — contains zero personal identifiers or travel document fields.',
      airlineProtocolName: 'Definite Weight Gate Sampling Protocol v1',
      requireSeatAuthorisation: false,
      allowAircraftRegistration: true,
      realTimeTransport: 'BroadcastChannel + Polling Fallback',
    },
    settings: {
      preferredMassUnit: 'kg',
      retentionDays: 365,
      showMethodologyFormulasByDefault: false,
      includeDemoBannerInExports: false,
      defaultExportFormat: 'PDF',
      qualityThresholds: {
        minAdultMassKg: 35,
        maxAdultMassKg: 195,
        minChildMassKg: 12,
        maxChildMassKg: 75,
        minInfantMassKg: 2,
        maxInfantMassKg: 20,
        minBaggageMassKg: 1,
        maxBaggageMassKg: 45,
        maxDecimalPlaces: 2,
        duplicateWindowMinutes: 10,
        requiredResolutionKg: 0.5,
        requiredAccuracyKg: 0.5,
        minRouteSharePct: 10,
        weights: {
          completeness: 25,
          validity: 25,
          uniqueness: 20,
          calibration: 15,
          coverage: 15,
        },
      },
      methodology: { ...defaultProfile },
      methodologyProfiles: DEFAULT_METHODOLOGY_PROFILES.map((p) => ({ ...p })),
      regulatorySources: DEFAULT_REGULATORY_SOURCES.map((src) => ({ ...src })),
    },
  };

  // Organisation 2: Bluewing Airways — STAGING (`org-bluewing-staging`)
  const bluewingFlights: Flight[] = [
    {
      id: 'FLT-BW-001',
      surveyId: 'srv-bw-pax-2026',
      airline: 'BW',
      flightNumber: 'BW410',
      routeCode: 'DUB-EDI',
      originAirport: 'DUB',
      destinationAirport: 'EDI',
      direction: 'Outbound',
      date: '2026-11-12',
      flightDate: '2026-11-12',
      season: 'Winter',
      aircraftType: 'A320neo',
      actualAircraftType: 'A320neo',
      aircraftRegistration: 'EI-BWA',
      seatingCapacity: 180,
      aircraftDataSource: 'SYNTHETIC STAGING FLIGHT SCHEDULE',
      aircraftDataVerifiedAt: '2026-11-12T06:00:00Z',
      plannedPax: 152,
    },
  ];

  const bluewingPax: PassengerMeasurement[] = Array.from({ length: 80 }, (_, idx) => {
    const i = idx + 1;
    const isMale = i % 2 === 1;
    const massKg = Math.round((isMale ? 81.5 + (i % 12) : 66.2 + (i % 10)) * 10) / 10;
    return {
      id: `BW-PAX-${String(i).padStart(4, '0')}`,
      surveyId: 'srv-bw-pax-2026',
      date: '2026-11-12',
      time: `10:${String(i % 55).padStart(2, '0')}`,
      flightNumber: 'BW410',
      originAirport: 'DUB',
      destinationAirport: 'EDI',
      routeCode: 'DUB-EDI',
      direction: i % 2 === 0 ? 'Inbound' : 'Outbound',
      season: 'Winter',
      aircraftType: 'A320neo',
      passengerCategory: isMale ? 'Male' : 'Female',
      measuredMassKg: massKg,
      originalMassKg: massKg,
      unit: 'kg',
      rawImportUnit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: 'BW-SCALE-01',
      operatorId: 'BW-OP-101',
      measurementLocation: 'DUB Gate 204',
      calibrationStatus: 'Verified',
      notes: 'SYNTHETIC STAGING BLUEWING DATA — NON-PII',
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: '2026-11-12T10:00:00Z',
    };
  });

  const bluewingPayload: AppState = {
    schemaVersion: 2,
    organisation: {
      id: 'org-bluewing-staging',
      name: 'Bluewing Airways — STAGING',
      iataCode: 'BW',
      icaoCode: 'BWG',
      regulatoryFramework: 'EASA CAT.POL.MAB.100(e)',
      aocReference: 'IE.AOC.STAGING-02',
      primaryBase: 'EIDW / DUB (Dublin)',
      contactDepartment: 'Weight & Balance Operations',
    },
    users: [
      {
        id: 'bw-usr-admin',
        name: 'Bluewing Staging Admin',
        email: 'admin@bluewing-staging.example',
        role: 'Administrator',
        department: 'Flight Operations',
        active: true,
      },
      {
        id: 'bw-usr-mgr',
        name: 'Bluewing Survey Manager',
        email: 'manager@bluewing-staging.example',
        role: 'Survey Manager',
        department: 'Weight & Balance',
        active: true,
      },
    ],
    currentUserId: 'bw-usr-admin',
    surveys: [
      {
        id: 'srv-bw-pax-2026',
        referenceId: 'BW-2026-PAX-DUB',
        name: 'Bluewing Dublin Regional Pilot (Staging)',
        organisation: 'Bluewing Airways — STAGING',
        description: 'Second organisation staging workspace verifying strict tenant isolation.',
        owner: 'Bluewing Survey Manager',
        department: 'Weight & Balance Operations',
        startDate: '2026-11-01',
        endDate: '2026-12-20',
        surveyType: 'Passenger Weight Survey',
        status: 'In Progress',
        aircraftType: 'A320neo',
        aircraftCategory: 'aeroplane',
        aircraftCategoryConfirmed: true,
        seatingCapacity: 180,
        cabinConfiguration: '180Y',
        flightCategory: 'Short-Haul',
        operatingSeason: 'Winter',
        routes: [
          {
            id: 'bw-rt-1',
            surveyId: 'srv-bw-pax-2026',
            originAirport: 'DUB',
            destinationAirport: 'EDI',
            routeCode: 'DUB-EDI',
            directionScope: 'Both',
            flightCategory: 'Short-Haul',
            season: 'Winter',
            plannedFlights: 8,
            targetPassengers: 2000,
          },
        ],
        categoryConfig: {
          includeAllAdult: true,
          includeMale: true,
          includeFemale: true,
          includeChildren: false,
          includeOther: false,
          requireGenderCollection: true,
          allAdultRelativeAccuracy: 0.01,
          genderRelativeAccuracy: 0.02,
        },
        primaryMethod: 'Calibrated static weighing scale',
        deviceIds: ['BW-SCALE-01'],
        methodologyVersion: defaultProfile.version,
        methodologySnapshot: { ...defaultProfile },
        requireVerifiedCalibration: true,
        createdAt: '2026-11-01T08:00:00Z',
        updatedAt: '2026-11-12T10:30:00Z',
      },
    ],
    activeSurveyId: 'srv-bw-pax-2026',
    flights: bluewingFlights,
    aircraftFleet: northstarPayload.aircraftFleet,
    devices: [
      {
        id: 'bw-dev-1',
        deviceId: 'BW-SCALE-01',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Seca',
        model: '877 Staging Static Scale',
        unit: 'kg',
        maxCapacityKg: 250,
        resolutionKg: 0.1,
        accuracySpecKg: 0.1,
        calibrationDate: '2026-09-01',
        calibrationCertRef: 'CAL-BW-2026-001',
        calibrationExpiryDate: '2027-09-01',
        location: 'DUB Gate 204',
      },
    ],
    calibrationRecords: [
      {
        id: 'bw-cal-1',
        deviceId: 'BW-SCALE-01',
        certificateRef: 'CAL-BW-2026-001',
        calibrationDate: '2026-09-01',
        expiryDate: '2027-09-01',
        calibratedBy: 'Irish Metrology Staging Lab',
        maxDeviationKg: 0.06,
        verified: true,
      },
    ],
    samplingPlans: {},
    passengerMeasurements: bluewingPax,
    baggageMeasurements: [],
    issueOverrides: {},
    representativenessReviews: {},
    checklistBySurvey: {
      'srv-bw-pax-2026': buildChecklistForSurvey('srv-bw-pax-2026', 'Bluewing Survey Manager', 'planning'),
    },
    reports: [],
    auditEvents: [
      {
        id: 'AUD-BW-HIST-001',
        timestamp: '2026-11-01T08:10:00Z',
        actionType: 'Survey Created',
        userId: 'bw-usr-admin',
        userName: 'Bluewing Staging Admin',
        userRole: 'Administrator',
        surveyId: 'srv-bw-pax-2026',
        entityId: 'srv-bw-pax-2026',
        summary: 'Created Bluewing Dublin staging survey',
      },
    ],
    smartStations: [],
    stationQueue: [],
    stationSamplingEvents: [],
    stationIngestionLogs: [],
    stationIntegrationSettings: northstarPayload.stationIntegrationSettings,
    settings: northstarPayload.settings,
  };

  return {
    organisations: [
      {
        id: 'org-northstar-staging',
        name: 'Northstar Airways — STAGING',
        iataCode: 'NS',
        payload: northstarPayload,
      },
      {
        id: 'org-bluewing-staging',
        name: 'Bluewing Airways — STAGING',
        iataCode: 'BW',
        payload: bluewingPayload,
      },
    ],
    summary: {
      northstarSurveyCount: northstarSurveys.length,
      northstarPaxCount: northstarPax.length,
      northstarBaggageCount: northstarBags.length,
      northstarFlightCount: northstarFlights.length,
      northstarDeviceCount: northstarDevices.length,
      northstarCalibrationCount: northstarPayload.calibrationRecords.length,
      northstarLegacyAuditCount: northstarLegacyAudit.length,
      bluewingSurveyCount: bluewingPayload.surveys.length,
      bluewingPaxCount: bluewingPax.length,
      bluewingBaggageCount: 0,
    },
  };
}
