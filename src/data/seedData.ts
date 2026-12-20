import type {
  AppState,
  BaggageMeasurement,
  ComplianceChecklistItem,
  Direction,
  Flight,
  MethodologyConfig,
  PassengerCategory,
  PassengerMeasurement,
  RegulatorySourceEntry,
  SamplingPlan,
  Season,
  SmartStation,
  StationIngestionLog,
  StationIntegrationSettings,
  StationSamplingEvent,
  Survey,
} from '../types/domain';

function createRng(seed: number) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalRandom(rng: () => number, mean: number, stdDev: number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z * stdDev;
}

export const DEFAULT_METHODOLOGY_PROFILES: MethodologyConfig[] = [
  {
    id: 'prof-easa-v1',
    profileName: 'Definite Weight EASA Methodology Profile',
    version: 'Definite Weight EASA Methodology Profile v1.1',
    regulatorySource: 'EASA Air Operations — AMC2/GM2/GM3 CAT.POL.MAB.100(e)',
    regulatoryRevision: 'Easy Access Rules for Air Operations — Revision 24 (March 2026)',
    regulatoryEdition: 'EASA Easy Access Rules for Air Operations — Revision 24 (March 2026)',
    calculationMode: 'easa_regulatory',
    frameworkName: 'EASA CAT.POL.MAB.100(e)',
    dateChecked: '2026-12-18',
    applicableScope: 'Commercial air transport passenger and checked baggage mass surveys',
    largeAircraftSeatThreshold: 40,
    largeAircraftMinSample: 2000,
    smallAircraftSeatMultiplier: 50,
    defaultConfidenceLevel: 95,
    defaultAllAdultRelAccuracy: 0.01,
    defaultGenderRelAccuracy: 0.02,
    baggageMinSample: 2000,
    baggageRelAccuracy: 0.01,
  },
  {
    id: 'prof-easa-strict-99',
    profileName: 'Internal Sensitivity Analysis Profile (99% CI)',
    version: 'Definite Weight Internal Sensitivity Profile v1.1',
    regulatorySource: 'Internal sensitivity trial (non-regulatory; EASA Rev 24 specifies 95% CI)',
    regulatoryRevision: 'Non-regulatory sensitivity mode',
    regulatoryEdition: 'Internal Sensitivity Analysis (non-regulatory)',
    calculationMode: 'sensitivity_internal',
    frameworkName: 'Internal Sensitivity Trial (99% CI)',
    dateChecked: '2026-12-18',
    applicableScope: 'Operator sensitivity trial requiring 99% planning confidence (not an EASA regulatory baseline)',
    largeAircraftSeatThreshold: 40,
    largeAircraftMinSample: 2000,
    smallAircraftSeatMultiplier: 50,
    defaultConfidenceLevel: 99,
    defaultAllAdultRelAccuracy: 0.01,
    defaultGenderRelAccuracy: 0.02,
    baggageMinSample: 2000,
    baggageRelAccuracy: 0.01,
  },
];

export const DEFAULT_REGULATORY_SOURCES: RegulatorySourceEntry[] = [
  {
    id: 'reg-easa-rev24-mab100e',
    title: 'EASA Easy Access Rules for Air Operations — CAT.POL.MAB.100(e) Passenger & Baggage Mass Surveys',
    reference: 'AMC2 / GM2 / GM3 CAT.POL.MAB.100(e)',
    version: 'Revision 24 (March 2026)',
    publicationDate: '2026-03-01',
    effectiveDate: '2026-03-01',
    applicableCalculation:
      '95% CI relative accuracy (er ≤ 1% adult/baggage, ≤ 2% M/F), 40-seat / 50× seat sample floors, nearest whole-kg passenger & nearest 0.5-kg checked-baggage rounding, 1–5/6–9/10–19/20–29/30+ aeroplane seat bands, 100-flight 84th-percentile M/F ratio evidence',
    verificationDate: '2026-12-18',
    reviewer: 'Capt. Lukas Weber · Flight Operations Engineering',
    openQuestions:
      'Confirm competent authority sign-off path for ratio-weighted all-adult proposals and small-aeroplane (<20 seats) seasonal increments.',
    verifiedStatus: 'Verified',
  },
  {
    id: 'reg-eu-2026-2758',
    title: 'Commission Implementing Regulation (EU) 2026/2758 — Air Operations Regulatory Amendment Check',
    reference: 'Commission Implementing Regulation (EU) 2026/2758',
    version: '2026/2758 (Checked Dec 2026)',
    publicationDate: '2026-11-15',
    effectiveDate: '2026-12-05',
    applicableCalculation:
      'Regulatory scope check only: does NOT alter CAT.POL.MAB.100(e) passenger/checked-baggage survey sample-size, 0.5-kg baggage rounding, or er relative-accuracy formulas as of Dec 2026 verification',
    verificationDate: '2026-12-19',
    reviewer: 'Dr. Hannah Richter · Weight & Balance Compliance',
    openQuestions:
      'Monitor subsequent EASA AMC/GM consolidation cycle for any cross-referenced airworthiness or helicopter mass-and-balance updates; helicopter & non-aeroplane surveys remain blocked pending source validation.',
    verifiedStatus: 'Verified',
  },
];

export const CHECKLIST_TEMPLATE: Omit<ComplianceChecklistItem, 'id' | 'surveyId' | 'status' | 'responsiblePerson' | 'updatedAt' | 'documents'>[] = [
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

export function buildChecklistForSurvey(surveyId: string, owner: string, preset: 'in_progress' | 'planning' | 'review' | 'new'): ComplianceChecklistItem[] {
  return CHECKLIST_TEMPLATE.map((item) => {
    let status: ComplianceChecklistItem['status'] = 'Not Started';
    if (preset === 'in_progress') {
      if (item.order <= 9) status = 'Completed';
      else if (item.order <= 12) status = 'In Progress';
    } else if (preset === 'planning') {
      if (item.order <= 3) status = 'Completed';
      else if (item.order <= 6) status = 'In Progress';
    } else if (preset === 'review') {
      if (item.order <= 12) status = 'Completed';
      else if (item.order <= 14) status = 'In Progress';
    }
    return {
      ...item,
      id: `CHK-${surveyId}-${String(item.order).padStart(2, '0')}`,
      surveyId,
      status,
      responsiblePerson: owner,
      updatedAt: '2026-11-18T10:00:00Z',
      documents:
        item.order === 8 && preset !== 'new'
          ? [
              {
                id: `DOC-${surveyId}-08`,
                title: 'Static Scale Calibration Certificate (Demo)',
                referenceCode: 'CAL-2026-MUC-877',
                documentType: 'Calibration Certificate',
                addedAt: '2026-09-12T09:30:00Z',
                addedBy: owner,
                notes: 'Synthetic demonstration reference document.',
              },
            ]
          : [],
    };
  });
}

function generatePassengerBatch(params: {
  seed: number;
  surveyId: string;
  prefix: string;
  count: number;
  origin: string;
  dest: string;
  flightsOut: string[];
  flightsIn: string[];
  outboundRatio: number;
  dates: string[];
  season: Season;
  aircraftType: string;
  maleMean: number;
  femaleMean: number;
  deviceId: string;
  location: string;
}): PassengerMeasurement[] {
  const rng = createRng(params.seed);
  const rows: PassengerMeasurement[] = [];

  for (let i = 1; i <= params.count; i++) {
    const isOutbound = rng() < params.outboundRatio;
    const direction: Direction = isOutbound ? 'Outbound' : 'Inbound';
    const flightPool = isOutbound ? params.flightsOut : params.flightsIn;
    const flightNumber = flightPool[i % flightPool.length];
    const date = params.dates[i % params.dates.length];
    const hour = isOutbound ? 19 + (i % 3) : 6 + (i % 4);
    const min = (i * 7) % 60;
    const time = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;

    const rCat = rng();
    let passengerCategory: PassengerCategory = 'Male';
    let rawMass = 82;
    if (rCat < 0.49) {
      passengerCategory = 'Male';
      rawMass = normalRandom(rng, params.maleMean, 13.5);
    } else if (rCat < 0.94) {
      passengerCategory = 'Female';
      rawMass = normalRandom(rng, params.femaleMean, 11.8);
    } else {
      passengerCategory = 'Child';
      rawMass = normalRandom(rng, 34.5, 8.0);
    }

    const clamped = Math.max(18.0, Math.min(148.0, rawMass));
    const massKg = Math.round(clamped * 10) / 10;

    rows.push({
      id: `${params.prefix}-${String(i).padStart(4, '0')}`,
      surveyId: params.surveyId,
      date,
      time,
      flightNumber,
      originAirport: isOutbound ? params.origin : params.dest,
      destinationAirport: isOutbound ? params.dest : params.origin,
      routeCode: `${params.origin}-${params.dest}`,
      direction,
      season: params.season,
      aircraftType: params.aircraftType,
      passengerCategory,
      measuredMassKg: massKg,
      originalMassKg: massKg,
      unit: 'kg',
      rawImportUnit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: params.deviceId,
      operatorId: `OP-${101 + (i % 4)}`,
      measurementLocation: isOutbound ? params.location : `${params.dest} Boarding Gate`,
      calibrationStatus: 'Verified',
      notes: 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS',
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: `${date}T${time}:00Z`,
    });
  }

  return rows;
}

function generateBaggageBatch(params: {
  seed: number;
  surveyId: string;
  count: number;
  origin: string;
  dest: string;
  flightsOut: string[];
  flightsIn: string[];
  dates: string[];
  season: Season;
  deviceId: string;
}): BaggageMeasurement[] {
  const rng = createRng(params.seed);
  const rows: BaggageMeasurement[] = [];
  for (let i = 1; i <= params.count; i++) {
    const isOutbound = i % 2 === 0;
    const direction: Direction = isOutbound ? 'Outbound' : 'Inbound';
    const flightNumber = isOutbound
      ? params.flightsOut[i % params.flightsOut.length]
      : params.flightsIn[i % params.flightsIn.length];
    const date = params.dates[i % params.dates.length];
    const weight = Math.round(Math.max(4.5, Math.min(32.5, normalRandom(rng, 19.4, 4.8))) * 10) / 10;
    rows.push({
      id: `BAG-PEK-${String(i).padStart(4, '0')}`,
      surveyId: params.surveyId,
      baggageId: `TAG-PEK-${String(1000 + i)}`,
      date,
      flightNumber,
      originAirport: isOutbound ? params.origin : params.dest,
      destinationAirport: isOutbound ? params.dest : params.origin,
      routeCode: `${params.origin}-${params.dest}`,
      direction,
      season: params.season,
      locationType: isOutbound ? 'Departure' : 'Arrival',
      weightKg: weight,
      originalWeightKg: weight,
      bagsPerPassenger: i % 5 === 0 ? 2 : 1,
      deviceId: params.deviceId,
      calibrationStatus: 'Verified',
      notes: 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS',
      isExcluded: false,
      correctionHistory: [],
      createdAt: `${date}T18:10:00Z`,
    });
  }
  return rows;
}

export function createDemoAppState(): AppState {
  const defaultProfile = DEFAULT_METHODOLOGY_PROFILES[0];

  const surveys: Survey[] = [
    {
      id: 'srv-muc-bkk',
      referenceId: 'DW-2026-MUC-BKK',
      name: 'Munich to Bangkok Long-Haul Survey',
      organisation: 'Bavaria International Airlines (Demo Workspace)',
      description: 'Synthetic passenger-weight survey on MUC–BKK widebody operations evaluating adult and gender-stratified passenger masses including carry-on items.',
      owner: 'Capt. Lukas Weber',
      department: 'Flight Operations Engineering',
      startDate: '2026-10-01',
      endDate: '2026-12-20',
      surveyType: 'Passenger Weight Survey',
      status: 'In Progress',
      aircraftType: 'A350-900',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 293,
      cabinConfiguration: '3-Class (48J / 21PE / 224Y)',
      flightCategory: 'Long-Haul',
      operatingSeason: 'Autumn',
      routes: [
        {
          id: 'rt-bkk-1',
          surveyId: 'srv-muc-bkk',
          originAirport: 'MUC',
          destinationAirport: 'BKK',
          routeCode: 'MUC-BKK',
          directionScope: 'Both',
          flightCategory: 'Long-Haul',
          season: 'Autumn',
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
      deviceIds: ['DW-SC-01', 'DW-SC-02'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-09-25T08:30:00Z',
      updatedAt: '2026-11-18T14:20:00Z',
    },
    {
      id: 'srv-muc-pvg',
      referenceId: 'DW-2026-MUC-PVG',
      name: 'Munich to Shanghai Winter Pilot',
      organisation: 'Bavaria International Airlines (Demo Workspace)',
      description: 'Initial synthetic planning and pilot data collection for MUC–PVG winter operations. Includes non-adult infant observations and unverified inclusion protocol cases for audit verification.',
      owner: 'Dr. Hannah Richter',
      department: 'Weight & Balance Engineering',
      startDate: '2026-11-10',
      endDate: '2027-02-15',
      surveyType: 'Passenger Weight Survey',
      status: 'Planning',
      aircraftType: 'A350-900',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 293,
      cabinConfiguration: '3-Class (48J / 21PE / 224Y)',
      flightCategory: 'Long-Haul',
      operatingSeason: 'Winter',
      routes: [
        {
          id: 'rt-pvg-1',
          surveyId: 'srv-muc-pvg',
          originAirport: 'MUC',
          destinationAirport: 'PVG',
          routeCode: 'MUC-PVG',
          directionScope: 'Both',
          flightCategory: 'Long-Haul',
          season: 'Winter',
          plannedFlights: 12,
          targetPassengers: 2000,
        },
      ],
      categoryConfig: {
        includeAllAdult: true,
        includeMale: true,
        includeFemale: true,
        includeChildren: false,
        includeOther: false,
        requireGenderCollection: false,
        allAdultRelativeAccuracy: 0.01,
        genderRelativeAccuracy: 0.02,
      },
      primaryMethod: 'Calibrated static weighing scale',
      deviceIds: ['DW-SC-01'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-11-01T09:15:00Z',
      updatedAt: '2026-11-16T11:45:00Z',
    },
    {
      id: 'srv-muc-pek',
      referenceId: 'DW-2026-MUC-PEK',
      name: 'Munich to Beijing Combined Mass & Baggage',
      organisation: 'Bavaria International Airlines (Demo Workspace)',
      description: 'Combined synthetic passenger and checked-baggage survey on MUC–PEK B787-9 route containing calibration, duplicate, unknown-inclusion, unit-mismatch, missing-route, and outlier QA cases for review.',
      owner: 'Jonas Lindner',
      department: 'Ground & Load Control Ops',
      startDate: '2026-09-15',
      endDate: '2026-11-30',
      surveyType: 'Combined Passenger and Baggage Survey',
      status: 'Review Required',
      aircraftType: 'B787-9',
      aircraftCategory: 'aeroplane',
      aircraftCategoryConfirmed: true,
      seatingCapacity: 294,
      cabinConfiguration: '3-Class (30J / 28PE / 236Y)',
      flightCategory: 'Long-Haul',
      operatingSeason: 'Autumn',
      routes: [
        {
          id: 'rt-pek-1',
          surveyId: 'srv-muc-pek',
          originAirport: 'MUC',
          destinationAirport: 'PEK',
          routeCode: 'MUC-PEK',
          directionScope: 'Both',
          flightCategory: 'Long-Haul',
          season: 'Autumn',
          plannedFlights: 14,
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
      deviceIds: ['DW-SC-02', 'DW-SC-04', 'DW-SC-05', 'DW-BAG-01'],
      methodologyVersion: defaultProfile.version,
      methodologySnapshot: { ...defaultProfile },
      requireVerifiedCalibration: true,
      createdAt: '2026-09-10T10:00:00Z',
      updatedAt: '2026-11-18T16:05:00Z',
    },
  ];

  // Scenario A & B (unchanged PRNG seed/sequence for exact MUC-BKK baseline verification: 96 Male, 75 Female, 9 Child = 180 total; All-adult mean ~77.23 kg)
  const paxBkk = generatePassengerBatch({
    seed: 42101,
    surveyId: 'srv-muc-bkk',
    prefix: 'PM-BKK',
    count: 180,
    origin: 'MUC',
    dest: 'BKK',
    flightsOut: ['BW772', 'BW774'],
    flightsIn: ['BW773', 'BW775'],
    outboundRatio: 0.52,
    dates: ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-04', '2026-11-11'],
    season: 'Autumn',
    aircraftType: 'A350-900',
    maleMean: 84.6,
    femaleMean: 69.2,
    deviceId: 'DW-SC-01',
    location: 'MUC Terminal 2 Gate H24',
  });

  const paxPvg = generatePassengerBatch({
    seed: 91823,
    surveyId: 'srv-muc-pvg',
    prefix: 'PM-PVG',
    count: 65,
    origin: 'MUC',
    dest: 'PVG',
    flightsOut: ['BW726', 'BW728'],
    flightsIn: ['BW727'],
    outboundRatio: 1.0, // Intentional missing Inbound coverage for representativeness warning
    dates: ['2026-11-12', '2026-11-14', '2026-11-17'],
    season: 'Winter',
    aircraftType: 'A350-900',
    maleMean: 81.4,
    femaleMean: 66.8,
    deviceId: 'DW-SC-01',
    location: 'MUC Terminal 2 Gate H18',
  });

  // Scenario B & C test records on MUC-PVG
  if (paxPvg.length >= 65) {
    // Scenario B: Infants explicitly logged (must never enter All-Adult mean or sufficiency)
    paxPvg[60] = {
      ...paxPvg[60],
      passengerCategory: 'Infant',
      measuredMassKg: 9.4,
      originalMassKg: 9.4,
      notes: 'DEMO DATA — Synthetic Infant passenger record (Scenario B)',
    };
    paxPvg[61] = {
      ...paxPvg[61],
      passengerCategory: 'Infant',
      measuredMassKg: 11.2,
      originalMassKg: 11.2,
      notes: 'DEMO DATA — Synthetic Infant passenger record (Scenario B)',
    };
    // Scenario C: Unknown baggage/personal belongings inclusion (must block survey eligibility)
    paxPvg[62] = {
      ...paxPvg[62],
      personalBelongingsIncluded: 'Unknown',
      handBaggageIncluded: 'Unknown',
      inclusionSource: 'csv',
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Imported record with blank inclusion fields marked Unknown (Scenario C)',
    };
    paxPvg[63] = {
      ...paxPvg[63],
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'No',
      inclusionSource: 'manual',
      qualityStatus: 'Warning',
      isFlagged: true,
      notes: 'DEMO DATA — Passenger weighed without hand baggage (Scenario C)',
    };
  }

  const paxPek = generatePassengerBatch({
    seed: 73519,
    surveyId: 'srv-muc-pek',
    prefix: 'PM-PEK',
    count: 95,
    origin: 'MUC',
    dest: 'PEK',
    flightsOut: ['BW722'],
    flightsIn: ['BW723'],
    outboundRatio: 0.54,
    dates: ['2026-10-05', '2026-10-14', '2026-10-22', '2026-11-02'],
    season: 'Autumn',
    aircraftType: 'B787-9',
    maleMean: 82.9,
    femaleMean: 67.5,
    deviceId: 'DW-SC-02',
    location: 'MUC Terminal 2 Gate H30',
  });

  // Scenarios C, D, E deterministic QA anomalies in Survey C (MUC-PEK)
  if (paxPek.length >= 90) {
    // 1. Missing flight number (Scenario E)
    paxPek[13] = {
      ...paxPek[13],
      flightNumber: '',
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Missing flight number on gate tablet entry',
    };
    // 2. Implausible high mass (Scenario E)
    paxPek[28] = {
      ...paxPek[28],
      measuredMassKg: 238.5,
      originalMassKg: 238.5,
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Implausible value flagged for review (possible lb/kg or trolley)',
    };
    // 3. Zero mass entry (Scenario E)
    paxPek[40] = {
      ...paxPek[40],
      measuredMassKg: 0,
      originalMassKg: 0,
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Zero reading logged before passenger stepped onto scale',
    };
    // 4. Exact duplicate observation (Scenario E)
    paxPek[54] = {
      ...paxPek[53],
      id: paxPek[54].id,
      qualityStatus: 'Warning',
      isFlagged: true,
      notes: 'DEMO DATA — Potential duplicate of adjacent measurement',
    };
    // 5. Expired calibration device DW-SC-04 (Scenario D)
    for (let idx = 62; idx <= 69; idx++) {
      paxPek[idx] = {
        ...paxPek[idx],
        deviceId: 'DW-SC-04',
        calibrationStatus: 'Expired',
        qualityStatus: 'Flagged',
        isFlagged: true,
        notes: 'DEMO DATA — Recorded on secondary scale with expired calibration certificate',
      };
    }
    // 6. Missing calibration certificate device DW-SC-05 (Scenario D)
    paxPek[72] = {
      ...paxPek[72],
      deviceId: 'DW-SC-05',
      calibrationStatus: 'Missing',
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Calibration certificate reference missing on outstation unit',
    };
    // 7. Missing route information (Scenario E)
    paxPek[74] = {
      ...paxPek[74],
      routeCode: '',
      destinationAirport: '',
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Missing destination / route code metadata',
    };
    // 8. Incorrect / unnormalised unit (Scenario E)
    paxPek[76] = {
      ...paxPek[76],
      unit: 'lb',
      rawImportUnit: 'lb',
      measuredMassKg: 174.0,
      originalMassKg: 174.0,
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Raw unit recorded as lb without kg normalisation',
    };
    // 9. Unknown hand-baggage inclusion (Scenario C)
    paxPek[78] = {
      ...paxPek[78],
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Unknown',
      inclusionSource: 'csv',
      qualityStatus: 'Flagged',
      isFlagged: true,
      notes: 'DEMO DATA — Hand baggage inclusion status missing from CSV import',
    };
    // 10. Plausible statistical outlier (within 35-195 kg adult limits, flagged via 1.5*IQR, NEVER auto-deleted) (Scenario E)
    paxPek[80] = {
      ...paxPek[80],
      passengerCategory: 'Male',
      measuredMassKg: 139.0,
      originalMassKg: 139.0,
      qualityStatus: 'Valid',
      isFlagged: false,
      notes: 'DEMO DATA — Plausible heavy adult observation (1.5xIQR outlier retained in analysis)',
    };
  }

  const bagPek = generateBaggageBatch({
    seed: 55102,
    surveyId: 'srv-muc-pek',
    count: 95,
    origin: 'MUC',
    dest: 'PEK',
    flightsOut: ['BW722'],
    flightsIn: ['BW723'],
    dates: ['2026-10-05', '2026-10-14', '2026-10-22', '2026-11-02'],
    season: 'Autumn',
    deviceId: 'DW-BAG-01',
  });

  const samplingPlans: Record<string, SamplingPlan> = {
    'srv-muc-bkk': {
      id: 'SP-BKK',
      surveyId: 'srv-muc-bkk',
      seatingCapacity: 293,
      expectedPassengerCount: 265,
      estimatedMeanKg: 81.5,
      estimatedStdDevKg: 17.5,
      confidenceLevel: 95,
      targetRelativeAccuracy: 0.01,
      genderRelativeAccuracy: 0.02,
      includeSeparateGenderTargets: true,
      maleEstimatedMeanKg: 86.0,
      maleEstimatedStdDevKg: 16.0,
      femaleEstimatedMeanKg: 70.5,
      femaleEstimatedStdDevKg: 14.5,
      surveyPopulation: 'All scheduled long-haul adult passengers on MUC–BKK (children tracked separately)',
      primaryCategory: 'Adult (All)',
      numberOfRoutes: 1,
      expectedFlights: 16,
      expectedPassengersPerFlight: 145,
      baggageEstimatedMeanKg: 19.5,
      baggageEstimatedStdDevKg: 5.0,
      baggageTargetRelAccuracy: 0.01,
      baggageMinimumSample: 2000,
      allocations: [
        { id: 'al-bkk-1', flightGroup: 'MUC-BKK Outbound Evening', routeCode: 'MUC-BKK', direction: 'Outbound', season: 'Autumn', airportLocation: 'MUC Gate H24', passengerCategory: 'Adult (All)', plannedFlights: 8, targetPassengers: 1050, dateWindow: '2026-10-01 to 2026-12-15' },
        { id: 'al-bkk-2', flightGroup: 'BKK-MUC Inbound Morning', routeCode: 'MUC-BKK', direction: 'Inbound', season: 'Autumn', airportLocation: 'BKK Gate E2', passengerCategory: 'Adult (All)', plannedFlights: 8, targetPassengers: 1050, dateWindow: '2026-10-05 to 2026-12-20' },
      ],
      updatedAt: '2026-10-01T09:00:00Z',
    },
    'srv-muc-pvg': {
      id: 'SP-PVG',
      surveyId: 'srv-muc-pvg',
      seatingCapacity: 293,
      expectedPassengerCount: 250,
      estimatedMeanKg: 79.0,
      estimatedStdDevKg: 16.5,
      confidenceLevel: 95,
      targetRelativeAccuracy: 0.01,
      genderRelativeAccuracy: 0.02,
      includeSeparateGenderTargets: false,
      maleEstimatedMeanKg: 84.0,
      maleEstimatedStdDevKg: 15.5,
      femaleEstimatedMeanKg: 68.0,
      femaleEstimatedStdDevKg: 13.5,
      surveyPopulation: 'All adult passengers on MUC–PVG winter schedule',
      primaryCategory: 'Adult (All)',
      numberOfRoutes: 1,
      expectedFlights: 12,
      expectedPassengersPerFlight: 170,
      baggageEstimatedMeanKg: 19.0,
      baggageEstimatedStdDevKg: 4.8,
      baggageTargetRelAccuracy: 0.01,
      baggageMinimumSample: 2000,
      allocations: [
        { id: 'al-pvg-1', flightGroup: 'MUC-PVG Outbound Pilot', routeCode: 'MUC-PVG', direction: 'Outbound', season: 'Winter', airportLocation: 'MUC Gate H18', passengerCategory: 'Adult (All)', plannedFlights: 6, targetPassengers: 1000, dateWindow: '2026-11-10 to 2027-01-15' },
      ],
      updatedAt: '2026-11-05T11:00:00Z',
    },
    'srv-muc-pek': {
      id: 'SP-PEK',
      surveyId: 'srv-muc-pek',
      seatingCapacity: 294,
      expectedPassengerCount: 260,
      estimatedMeanKg: 80.5,
      estimatedStdDevKg: 17.0,
      confidenceLevel: 95,
      targetRelativeAccuracy: 0.01,
      genderRelativeAccuracy: 0.02,
      includeSeparateGenderTargets: true,
      maleEstimatedMeanKg: 85.0,
      maleEstimatedStdDevKg: 16.0,
      femaleEstimatedMeanKg: 69.0,
      femaleEstimatedStdDevKg: 14.0,
      surveyPopulation: 'Combined passenger & checked baggage population on MUC–PEK',
      primaryCategory: 'Adult (All)',
      numberOfRoutes: 1,
      expectedFlights: 14,
      expectedPassengersPerFlight: 155,
      baggageEstimatedMeanKg: 19.4,
      baggageEstimatedStdDevKg: 4.8,
      baggageTargetRelAccuracy: 0.01,
      baggageMinimumSample: 2000,
      allocations: [
        { id: 'al-pek-1', flightGroup: 'MUC-PEK Outbound', routeCode: 'MUC-PEK', direction: 'Outbound', season: 'Autumn', airportLocation: 'MUC Gate H30', passengerCategory: 'Adult (All)', plannedFlights: 7, targetPassengers: 1050, dateWindow: '2026-09-15 to 2026-11-30' },
        { id: 'al-pek-2', flightGroup: 'PEK-MUC Inbound', routeCode: 'MUC-PEK', direction: 'Inbound', season: 'Autumn', airportLocation: 'PEK T3 Gate E14', passengerCategory: 'Adult (All)', plannedFlights: 7, targetPassengers: 1050, dateWindow: '2026-09-16 to 2026-11-30' },
      ],
      updatedAt: '2026-09-15T10:00:00Z',
    },
  };

  return {
    schemaVersion: 2,
    organisation: {
      id: 'org-demo',
      name: 'Bavaria International Airlines (Demo Workspace)',
      iataCode: 'BW',
      icaoCode: 'BWA',
      regulatoryFramework: 'EASA CAT.POL.MAB.100(e)',
      aocReference: 'DE.AOC.DEMO-091',
      primaryBase: 'EDDM / MUC (Munich)',
      contactDepartment: 'Flight Operations Engineering & Weight & Balance',
    },
    users: [
      { id: 'usr-1', name: 'Capt. Lukas Weber', email: 'l.weber@demo-airline.example', role: 'Administrator', department: 'Flight Operations Engineering', active: true },
      { id: 'usr-2', name: 'Dr. Hannah Richter', email: 'h.richter@demo-airline.example', role: 'Survey Manager', department: 'Weight & Balance Engineering', active: true },
      { id: 'usr-3', name: 'Jonas Lindner', email: 'j.lindner@demo-airline.example', role: 'Data Analyst', department: 'Operations Analytics', active: true },
      { id: 'usr-4', name: 'Marie Hoffmann', email: 'm.hoffmann@demo-airline.example', role: 'Data Collector', department: 'Ground Operations MUC', active: true },
      { id: 'usr-5', name: 'Thomas Becker', email: 't.becker@demo-airline.example', role: 'Reviewer', department: 'Compliance & Safety Oversight', active: true },
    ],
    currentUserId: 'usr-1',
    surveys,
    activeSurveyId: 'srv-muc-bkk',
    flights: [
      {
        id: 'FLT-BW772',
        surveyId: 'srv-muc-bkk',
        airline: 'BW',
        flightNumber: 'BW772',
        routeCode: 'MUC-BKK',
        originAirport: 'MUC',
        destinationAirport: 'BKK',
        direction: 'Outbound',
        date: '2026-11-18',
        flightDate: '2026-11-18',
        season: 'Autumn',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXA',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 268,
      },
      {
        id: 'FLT-BW773',
        surveyId: 'srv-muc-bkk',
        airline: 'BW',
        flightNumber: 'BW773',
        routeCode: 'MUC-BKK',
        originAirport: 'BKK',
        destinationAirport: 'MUC',
        direction: 'Inbound',
        date: '2026-11-18',
        flightDate: '2026-11-18',
        season: 'Autumn',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXB',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 262,
      },
      {
        id: 'FLT-BW774',
        surveyId: 'srv-muc-bkk',
        airline: 'BW',
        flightNumber: 'BW774',
        routeCode: 'MUC-BKK',
        originAirport: 'MUC',
        destinationAirport: 'BKK',
        direction: 'Outbound',
        date: '2026-11-19',
        flightDate: '2026-11-19',
        season: 'Autumn',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXC',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 274,
      },
      {
        id: 'FLT-BW775',
        surveyId: 'srv-muc-bkk',
        airline: 'BW',
        flightNumber: 'BW775',
        routeCode: 'MUC-BKK',
        originAirport: 'BKK',
        destinationAirport: 'MUC',
        direction: 'Inbound',
        date: '2026-11-19',
        flightDate: '2026-11-19',
        season: 'Autumn',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXD',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 259,
      },
      {
        id: 'FLT-BW726',
        surveyId: 'srv-muc-pvg',
        airline: 'BW',
        flightNumber: 'BW726',
        routeCode: 'MUC-PVG',
        originAirport: 'MUC',
        destinationAirport: 'PVG',
        direction: 'Outbound',
        date: '2026-11-18',
        flightDate: '2026-11-18',
        season: 'Winter',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXE',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 250,
      },
      {
        id: 'FLT-BW728',
        surveyId: 'srv-muc-pvg',
        airline: 'BW',
        flightNumber: 'BW728',
        routeCode: 'MUC-PVG',
        originAirport: 'MUC',
        destinationAirport: 'PVG',
        direction: 'Outbound',
        date: '2026-11-20',
        flightDate: '2026-11-20',
        season: 'Winter',
        aircraftType: 'A350-900',
        actualAircraftType: 'A350-900',
        aircraftRegistration: 'D-AIXF',
        seatingCapacity: 293,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 244,
      },
      {
        id: 'FLT-BW722',
        surveyId: 'srv-muc-pek',
        airline: 'BW',
        flightNumber: 'BW722',
        routeCode: 'MUC-PEK',
        originAirport: 'MUC',
        destinationAirport: 'PEK',
        direction: 'Outbound',
        date: '2026-11-18',
        flightDate: '2026-11-18',
        season: 'Autumn',
        aircraftType: 'B787-9',
        actualAircraftType: 'B787-9',
        aircraftRegistration: 'D-ABPA',
        seatingCapacity: 294,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 260,
      },
      {
        id: 'FLT-BW723',
        surveyId: 'srv-muc-pek',
        airline: 'BW',
        flightNumber: 'BW723',
        routeCode: 'MUC-PEK',
        originAirport: 'PEK',
        destinationAirport: 'MUC',
        direction: 'Inbound',
        date: '2026-11-18',
        flightDate: '2026-11-18',
        season: 'Autumn',
        aircraftType: 'B787-9',
        actualAircraftType: 'B787-9',
        aircraftRegistration: 'D-ABPB',
        seatingCapacity: 294,
        aircraftDataSource: 'Airline Flight Operations Schedule (Verified)',
        aircraftDataVerifiedAt: '2026-11-18T06:00:00Z',
        plannedPax: 252,
      },
    ] as Flight[],
    aircraftFleet: [
      { id: 'ac-1', typeCode: 'A350-900', modelName: 'Airbus A350-941', category: 'Widebody', seatingCapacity: 293, cabinConfiguration: '3-Class (48J / 21PE / 224Y)' },
      { id: 'ac-2', typeCode: 'B787-9', modelName: 'Boeing 787-9 Dreamliner', category: 'Widebody', seatingCapacity: 294, cabinConfiguration: '3-Class (30J / 28PE / 236Y)' },
      { id: 'ac-3', typeCode: 'A320neo', modelName: 'Airbus A320-271N', category: 'Narrowbody', seatingCapacity: 180, cabinConfiguration: 'Single-Aisle (180Y/C)' },
      { id: 'ac-4', typeCode: 'CRJ-900', modelName: 'Bombardier CRJ-900LR', category: 'Regional', seatingCapacity: 90, cabinConfiguration: 'Regional (90Y)' },
      { id: 'ac-5', typeCode: 'ATR-42', modelName: 'ATR 42-600 (Small Aircraft Test)', category: 'Regional', seatingCapacity: 36, cabinConfiguration: 'Turboprop (36Y)' },
    ],
    devices: [
      {
        id: 'dev-1',
        deviceId: 'DW-SC-01',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Seca',
        model: '877 Class III Medical/Aviation Platform',
        unit: 'kg',
        maxCapacityKg: 200,
        resolutionKg: 0.1,
        accuracySpecKg: 0.15,
        calibrationDate: '2026-08-15',
        calibrationCertRef: 'CAL-MUC-2026-0815',
        calibrationExpiryDate: '2027-08-15',
        location: 'MUC Terminal 2 Gate H',
      },
      {
        id: 'dev-2',
        deviceId: 'DW-SC-02',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Kern',
        model: 'MPB 300K100P',
        unit: 'kg',
        maxCapacityKg: 300,
        resolutionKg: 0.1,
        accuracySpecKg: 0.2,
        calibrationDate: '2026-09-01',
        calibrationCertRef: 'CAL-MUC-2026-0901',
        calibrationExpiryDate: '2027-09-01',
        location: 'MUC / Outstation Mobile Kit',
      },
      {
        id: 'dev-3',
        deviceId: 'DW-SC-04',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Kern',
        model: 'MPB 300K100P (Backup Unit)',
        unit: 'kg',
        maxCapacityKg: 300,
        resolutionKg: 0.1,
        accuracySpecKg: 0.2,
        calibrationDate: '2025-07-01',
        calibrationCertRef: 'CAL-MUC-2025-0701',
        calibrationExpiryDate: '2026-07-01',
        location: 'MUC Storage Bay B',
        statusNote: 'Calibration expired — do not deploy until re-certified',
      },
      {
        id: 'dev-4',
        deviceId: 'DW-DYN-01',
        methodType: 'Validated dynamic weighing system',
        manufacturer: 'Definite Weight Hardware Lab',
        model: 'WIM-Gate Mat Prototype',
        unit: 'kg',
        maxCapacityKg: 250,
        resolutionKg: 0.5,
        accuracySpecKg: 0.5,
        calibrationDate: '2026-10-01',
        calibrationCertRef: 'VAL-DYN-2026-01',
        calibrationExpiryDate: '2027-04-01',
        location: 'Engineering Trial Lab',
        statusNote: 'Dynamic mat is not automatically equivalent to approved static scale',
      },
      {
        id: 'dev-5',
        deviceId: 'DW-BAG-01',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Bizerba',
        model: 'Check-In Belt Scale iS50',
        unit: 'kg',
        maxCapacityKg: 100,
        resolutionKg: 0.1,
        accuracySpecKg: 0.1,
        calibrationDate: '2026-09-10',
        calibrationCertRef: 'CAL-BAG-2026-0910',
        calibrationExpiryDate: '2027-09-10',
        location: 'MUC T2 Baggage Counter 412',
      },
      {
        id: 'dev-6',
        deviceId: 'DW-SC-05',
        methodType: 'Calibrated static weighing scale',
        manufacturer: 'Seca',
        model: '877 Outstation Reserve',
        unit: 'kg',
        maxCapacityKg: 200,
        resolutionKg: 0.1,
        accuracySpecKg: 0.15,
        calibrationDate: '',
        calibrationCertRef: '',
        calibrationExpiryDate: '',
        location: 'Outstation Reserve PEK',
        statusNote: 'Calibration certificate not yet uploaded',
      },
    ],
    calibrationRecords: [
      { id: 'cal-1', deviceId: 'DW-SC-01', certificateRef: 'CAL-MUC-2026-0815', calibrationDate: '2026-08-15', expiryDate: '2027-08-15', calibratedBy: 'TÜV Süd Metrology', maxDeviationKg: 0.08, verified: true },
      { id: 'cal-2', deviceId: 'DW-SC-02', certificateRef: 'CAL-MUC-2026-0901', calibrationDate: '2026-09-01', expiryDate: '2027-09-01', calibratedBy: 'TÜV Süd Metrology', maxDeviationKg: 0.1, verified: true },
      { id: 'cal-3', deviceId: 'DW-SC-04', certificateRef: 'CAL-MUC-2025-0701', calibrationDate: '2025-07-01', expiryDate: '2026-07-01', calibratedBy: 'TÜV Süd Metrology', maxDeviationKg: 0.15, verified: false },
      { id: 'cal-4', deviceId: 'DW-BAG-01', certificateRef: 'CAL-BAG-2026-0910', calibrationDate: '2026-09-10', expiryDate: '2027-09-10', calibratedBy: 'Bizerba Field Service', maxDeviationKg: 0.05, verified: true },
    ],
    samplingPlans,
    passengerMeasurements: [...paxBkk, ...paxPvg, ...paxPek],
    baggageMeasurements: bagPek,
    issueOverrides: {},
    representativenessReviews: {},
    checklistBySurvey: {
      'srv-muc-bkk': buildChecklistForSurvey('srv-muc-bkk', 'Capt. Lukas Weber', 'in_progress'),
      'srv-muc-pvg': buildChecklistForSurvey('srv-muc-pvg', 'Dr. Hannah Richter', 'planning'),
      'srv-muc-pek': buildChecklistForSurvey('srv-muc-pek', 'Jonas Lindner', 'review'),
    },
    reports: [
      {
        id: 'RPT-DEMO-001',
        surveyId: 'srv-muc-bkk',
        surveyName: 'Munich to Bangkok Long-Haul Survey',
        surveyReference: 'DW-2026-MUC-BKK',
        versionNumber: '1.0',
        methodologyVersion: defaultProfile.version,
        selectedPopulation: 'all_adults',
        selectedPopulationLabel: 'Adult passengers (Male, Female, Adult (All))',
        confidenceLevel: 95,
        datasetSnapshotRef: 'SRV-MUC-BKK-N180-E171-B0-SEED10',
        generatedAt: '2026-11-18T14:20:00Z',
        generatedBy: 'Capt. Lukas Weber',
        reportingPeriod: '2026-10-01 to 2026-12-20',
        sampleSufficiencyLabel: '8.6% (171 / 2,000)',
        totalObservations: 171,
        meanKg: 77.23,
        dataQualityScore: 95,
      },
    ],
    auditEvents: [
      {
        id: 'AUD-001',
        timestamp: '2026-11-18T14:20:00Z',
        userId: 'usr-1',
        userName: 'Capt. Lukas Weber',
        userRole: 'Administrator',
        surveyId: 'srv-muc-bkk',
        actionType: 'Report Generated',
        entityId: 'RPT-DEMO-001',
        summary: 'Generated interim statistical progress report v1.0 for MUC–BKK (All-Adult eligible n=171).',
      },
      {
        id: 'AUD-002',
        timestamp: '2026-11-17T16:10:00Z',
        userId: 'usr-3',
        userName: 'Jonas Lindner',
        userRole: 'Data Analyst',
        surveyId: 'srv-muc-pek',
        actionType: 'Measurement Flagged',
        entityId: 'PM-PEK-0029',
        summary: 'Automated plausibility check flagged 238.5 kg record on MUC–PEK for operator verification.',
      },
      {
        id: 'AUD-003',
        timestamp: '2026-11-15T11:30:00Z',
        userId: 'usr-4',
        userName: 'Marie Hoffmann',
        userRole: 'Data Collector',
        surveyId: 'srv-muc-bkk',
        actionType: 'Data Imported',
        entityId: 'srv-muc-bkk',
        summary: 'Imported 180 synthetic gate measurements for MUC–BKK demonstration workspace.',
      },
      {
        id: 'AUD-004',
        timestamp: '2026-11-12T09:05:00Z',
        userId: 'usr-2',
        userName: 'Dr. Hannah Richter',
        userRole: 'Survey Manager',
        surveyId: 'srv-muc-pvg',
        actionType: 'Survey Created',
        entityId: 'srv-muc-pvg',
        summary: 'Created Munich to Shanghai Winter Pilot survey project (DW-2026-MUC-PVG).',
      },
    ],
    settings: {
      preferredMassUnit: 'kg',
      retentionDays: 365,
      showMethodologyFormulasByDefault: false,
      includeDemoBannerInExports: true,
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
    smartStations: [
      {
        stationId: 'STN-MUC-H24-01',
        stationName: 'MUC T2 Gate H24 Smart Station Alpha',
        airport: 'MUC',
        boardingGate: 'H24',
        deviceId: 'DW-SC-01',
        hardwareModel: 'Definite Weight Gate Platform Mk I (Provisional)',
        hardwareVersion: 'DW-HW-1.0-PROV',
        firmwareVersion: '1.4.2-sim',
        softwareVersion: '2.1.0',
        connectivityStatus: 'Online',
        operationalStatus: 'WAITING FOR PASSENGER',
        maintenanceStatus: 'Operational',
        operatingMode: 'SIMULATOR',
        currentSurveyId: 'srv-muc-bkk',
        currentFlightId: 'FLT-BW772',
        samplingRule: {
          method: 'interval',
          mode: 'SAMPLE_ONLY',
          probability: 0.35,
          intervalN: 3,
          randomStartOffset: 1,
        },
        stabilityConfig: {
          windowMs: 2200,
          maxSpreadKg: 0.3,
          minLoadKg: 10.0,
          overloadKg: 250.0,
          zeroToleranceKg: 0.3,
          samplingRateHz: 10,
        },
        lastHeartbeat: '2026-11-18T14:19:45Z',
        lastSuccessfulSync: '2026-11-18T14:18:10Z',
        lastError: null,
        zeroOffsetKg: 0.02,
        currentRawWeightKg: 0.0,
        sensorConnected: true,
        scannerConnected: true,
        cpuHealthy: true,
        simulated: true,
      },
      {
        stationId: 'STN-MUC-H18-02',
        stationName: 'MUC T2 Gate H18 Smart Station Beta',
        airport: 'MUC',
        boardingGate: 'H18',
        deviceId: 'DW-SC-02',
        hardwareModel: 'Definite Weight Gate Platform Mk I (Provisional)',
        hardwareVersion: 'DW-HW-1.0-PROV',
        firmwareVersion: '1.4.2-sim',
        softwareVersion: '2.1.0',
        connectivityStatus: 'Online',
        operationalStatus: 'ONLINE',
        maintenanceStatus: 'Operational',
        operatingMode: 'SIMULATOR',
        currentSurveyId: 'srv-muc-pvg',
        currentFlightId: 'FLT-BW726',
        samplingRule: {
          method: 'random',
          mode: 'SAMPLE_ONLY',
          probability: 0.4,
          intervalN: 3,
          randomStartOffset: 2,
        },
        stabilityConfig: {
          windowMs: 2200,
          maxSpreadKg: 0.3,
          minLoadKg: 10.0,
          overloadKg: 250.0,
          zeroToleranceKg: 0.3,
          samplingRateHz: 10,
        },
        lastHeartbeat: '2026-11-18T14:19:30Z',
        lastSuccessfulSync: '2026-11-18T14:15:00Z',
        lastError: null,
        zeroOffsetKg: -0.01,
        currentRawWeightKg: 0.0,
        sensorConnected: true,
        scannerConnected: true,
        cpuHealthy: true,
        simulated: true,
      },
      {
        stationId: 'STN-MUC-H30-03',
        stationName: 'MUC T2 Gate H30 Reserve Station (Cal Audit)',
        airport: 'MUC',
        boardingGate: 'H30',
        deviceId: 'DW-SC-04',
        hardwareModel: 'Definite Weight Gate Platform Mk I (Provisional)',
        hardwareVersion: 'DW-HW-1.0-PROV',
        firmwareVersion: '1.4.1-sim',
        softwareVersion: '2.1.0',
        connectivityStatus: 'Offline',
        operationalStatus: 'MAINTENANCE',
        maintenanceStatus: 'Maintenance',
        operatingMode: 'SIMULATOR',
        currentSurveyId: 'srv-muc-pek',
        currentFlightId: 'FLT-BW722',
        samplingRule: {
          method: 'stratified',
          mode: 'SAMPLE_ONLY',
          probability: 0.35,
          intervalN: 3,
          randomStartOffset: 1,
        },
        stabilityConfig: {
          windowMs: 2200,
          maxSpreadKg: 0.3,
          minLoadKg: 10.0,
          overloadKg: 250.0,
          zeroToleranceKg: 0.3,
          samplingRateHz: 10,
        },
        lastHeartbeat: '2026-11-18T12:05:00Z',
        lastSuccessfulSync: '2026-11-18T11:50:00Z',
        lastError: 'Linked device DW-SC-04 calibration certificate expired (2026-07-01). Held in maintenance.',
        zeroOffsetKg: 0.04,
        currentRawWeightKg: 0.0,
        sensorConnected: true,
        scannerConnected: true,
        cpuHealthy: true,
        simulated: true,
      },
    ] as SmartStation[],
    stationSamplingEvents: [
      {
        id: 'SSE-INIT-H24-BW772',
        surveyId: 'srv-muc-bkk',
        flightId: 'FLT-BW772',
        stationId: 'STN-MUC-H24-01',
        timestamp: '2026-11-18T14:15:00Z',
        selectionMethod: 'interval',
        eligibleCount: 18,
        selectedCount: 6,
        measuredCount: 5,
        declinedCount: 1,
        unavailableCount: 0,
        excludedCount: 0,
        notSelectedCount: 12,
      },
    ] as StationSamplingEvent[],
    stationQueue: [],
    stationIngestionLogs: [
      {
        id: 'LOG-INIT-001',
        timestamp: '2026-11-18T14:19:45Z',
        stationId: 'STN-MUC-H24-01',
        endpoint: '/api/v1/stations/heartbeat',
        method: 'POST',
        idempotencyKey: 'HB-H24-INIT',
        httpStatus: 200,
        outcome: 'Heartbeat',
        message: 'Simulated heartbeat acknowledged; 4-cell zero offset +0.02 kg.',
        simulated: true,
      },
    ] as StationIngestionLog[],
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
        'Voluntary aviation weight survey: only combined passenger and carry-on mass plus flight metadata are retained. Passenger names, PNR, ticket numbers, and raw boarding pass barcodes are discarded immediately at the scanner.',
      airlineProtocolName: 'Definite Weight Gate Sampling Protocol v1',
      requireSeatAuthorisation: false,
      allowAircraftRegistration: true,
      realTimeTransport: 'BroadcastChannel + Polling Fallback',
    } as StationIntegrationSettings,
  };
}
