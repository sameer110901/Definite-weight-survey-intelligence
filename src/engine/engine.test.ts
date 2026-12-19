import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRegulatoryMinimum,
  calculateStatisticalSampleSize,
  evaluateSamplingPlan,
} from './sampling';
import {
  analyzeBaggageMeasurements,
  analyzePassengerMeasurements,
  compareSurveyCohorts,
  computeCategoryBreakdown,
  computeOutlierSensitivity,
  computeStatisticsFromValues,
  evaluateSampleSufficiency,
  getTCritical,
} from './statistics';
import { evaluateSurveyDataQuality } from './dataQuality';
import {
  autoMapCsvColumns,
  normalizeInclusionStatus,
  parseCsvText,
  validateCsvImportRows,
} from './csv';
import {
  evaluateMeasurementEligibility,
  isAdultPassengerCategory,
} from './eligibility';
import {
  evaluateSurveyMeasurementEligibilities,
  groupBySurveyWithStableRefs,
} from './selectors';
import { buildSurveyReportBundle } from './reporting';
import { generateSurveyPdfBlob } from './pdfReport';
import { createDemoAppState, DEFAULT_METHODOLOGY_PROFILES } from '../data/seedData';
import { migrateAppState } from '../store/useAppStore';
import type {
  MeasurementDevice,
  MethodologyConfig,
  PassengerMeasurement,
  QualityThresholds,
  SamplingPlan,
  Survey,
} from '../types/domain';

const defaultMethodology: MethodologyConfig = { ...DEFAULT_METHODOLOGY_PROFILES[0] };

const defaultThresholds: QualityThresholds = {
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
};

function makeSurvey(overrides: Partial<Survey> = {}): Survey {
  return {
    id: 'srv-test',
    referenceId: 'DW-TEST-01',
    name: 'Test Survey',
    organisation: 'Test Air',
    description: 'Test',
    owner: 'Ops',
    department: 'Flight Ops',
    startDate: '2026-10-01',
    endDate: '2026-11-30',
    surveyType: 'Passenger Weight Survey',
    status: 'In Progress',
    aircraftType: 'A350-900',
    seatingCapacity: 293,
    cabinConfiguration: '3-class',
    flightCategory: 'Long-Haul',
    operatingSeason: 'Autumn',
    routes: [
      {
        id: 'rt-1',
        surveyId: 'srv-test',
        originAirport: 'MUC',
        destinationAirport: 'BKK',
        routeCode: 'MUC-BKK',
        directionScope: 'Both',
        flightCategory: 'Long-Haul',
        season: 'Autumn',
        plannedFlights: 10,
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
    deviceIds: ['DEV-OK'],
    methodologyVersion: defaultMethodology.version,
    methodologySnapshot: { ...defaultMethodology },
    requireVerifiedCalibration: true,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

function makeDevice(overrides: Partial<MeasurementDevice> = {}): MeasurementDevice {
  return {
    id: 'd1',
    deviceId: 'DEV-OK',
    methodType: 'Calibrated static weighing scale',
    manufacturer: 'Seca',
    model: '877',
    unit: 'kg',
    maxCapacityKg: 200,
    resolutionKg: 0.1,
    accuracySpecKg: 0.15,
    calibrationDate: '2026-09-01',
    calibrationCertRef: 'CERT-1',
    calibrationExpiryDate: '2027-09-01',
    location: 'MUC',
    ...overrides,
  };
}

function makeMeasurement(
  id: string,
  overrides: Partial<PassengerMeasurement> = {}
): PassengerMeasurement {
  return {
    id,
    surveyId: 'srv-test',
    date: '2026-10-15',
    time: '12:00',
    flightNumber: 'BW772',
    originAirport: 'MUC',
    destinationAirport: 'BKK',
    routeCode: 'MUC-BKK',
    direction: 'Outbound',
    season: 'Autumn',
    aircraftType: 'A350-900',
    passengerCategory: 'Male',
    measuredMassKg: 84.0,
    originalMassKg: 84.0,
    unit: 'kg',
    rawImportUnit: 'kg',
    personalBelongingsIncluded: 'Yes',
    handBaggageIncluded: 'Yes',
    inclusionSource: 'explicit',
    deviceId: 'DEV-OK',
    operatorId: 'OP-1',
    measurementLocation: 'Gate H24',
    calibrationStatus: 'Verified',
    notes: 'Test observation',
    qualityStatus: 'Valid',
    isFlagged: false,
    isExcluded: false,
    correctionHistory: [],
    createdAt: '2026-10-15T12:00:00Z',
    ...overrides,
  };
}

// 1. Adult-only average exclusion of Child and Infant observations
test('Test 1: Adult averages exclude Child and Infant observations', () => {
  const survey = makeSurvey();
  const devices = [makeDevice()];
  const rows: PassengerMeasurement[] = [
    makeMeasurement('PM-1', { passengerCategory: 'Male', measuredMassKg: 90 }),
    makeMeasurement('PM-2', { passengerCategory: 'Female', measuredMassKg: 70 }),
    makeMeasurement('PM-3', { passengerCategory: 'Child', measuredMassKg: 30 }),
    makeMeasurement('PM-4', { passengerCategory: 'Infant', measuredMassKg: 10 }),
  ];

  assert.equal(isAdultPassengerCategory('Male'), true);
  assert.equal(isAdultPassengerCategory('Female'), true);
  assert.equal(isAdultPassengerCategory('Adult (All)'), true);
  assert.equal(isAdultPassengerCategory('Child'), false);
  assert.equal(isAdultPassengerCategory('Infant'), false);

  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
  });

  const adultStats = analyzePassengerMeasurements(rows, 95, 5, {
    eligibilityMap: eligMap,
    population: 'all_adults',
    basis: 'survey',
  });
  assert.equal(adultStats.n, 2);
  assert.equal(adultStats.mean, 80); // (90 + 70) / 2, excluding 30 and 10

  const mixedStats = analyzePassengerMeasurements(rows, 95, 5, {
    eligibilityMap: eligMap,
    population: 'all_recorded',
    basis: 'survey',
  });
  assert.equal(mixedStats.n, 4);
  assert.equal(mixedStats.mean, 50); // (90 + 70 + 30 + 10) / 4
});

// 2. Non-double-counting of Adult (All) with Male / Female
test('Test 2: Adult (All) never overlaps Male or Female in row-level counts or All-Adult sum', () => {
  const survey = makeSurvey();
  const devices = [makeDevice()];
  const rows: PassengerMeasurement[] = [
    makeMeasurement('PM-M1', { passengerCategory: 'Male', measuredMassKg: 85 }),
    makeMeasurement('PM-F1', { passengerCategory: 'Female', measuredMassKg: 65 }),
    makeMeasurement('PM-A1', { passengerCategory: 'Adult (All)', measuredMassKg: 75 }),
    makeMeasurement('PM-C1', { passengerCategory: 'Child', measuredMassKg: 32 }),
  ];

  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
  });

  const breakdown = computeCategoryBreakdown(rows, eligMap, 95, 'survey');
  const allAdults = breakdown.find((b) => b.population === 'all_adults')!;
  const male = breakdown.find((b) => b.population === 'male')!;
  const female = breakdown.find((b) => b.population === 'female')!;
  const child = breakdown.find((b) => b.population === 'children')!;

  assert.equal(allAdults.n, 3);
  assert.equal(male.n, 1);
  assert.equal(female.n, 1);
  assert.equal(child.n, 1);
  assert.equal(allAdults.mean, 75); // (85 + 65 + 75) / 3
});

// 3. Unknown hand baggage and personal belongings never treated as Yes
test('Test 3: Unknown or missing inclusion is never treated as Yes in CSV, manual, or eligibility', () => {
  assert.equal(normalizeInclusionStatus('').status, 'Unknown');
  assert.equal(normalizeInclusionStatus('maybe').status, 'Unknown');
  assert.equal(normalizeInclusionStatus('No').status, 'No');
  assert.equal(normalizeInclusionStatus('Yes').status, 'Yes');

  const csv = [
    'Measurement ID,Date,Flight Number,Origin Airport,Destination Airport,Passenger Category,Measured Mass (kg),Personal Belongings Included,Hand Baggage Included,Device ID',
    'PM-UNK-1,2026-10-15,BW772,MUC,BKK,Male,84.0,,,DEV-OK',
    'PM-NO-1,2026-10-15,BW772,MUC,BKK,Female,68.0,Yes,No,DEV-OK',
    'PM-YES-1,2026-10-15,BW772,MUC,BKK,Female,70.0,Yes,Yes,DEV-OK',
  ].join('\n');

  const parsed = parseCsvText(csv);
  const mapping = autoMapCsvColumns(parsed.headers);
  const validated = validateCsvImportRows(
    parsed.rows,
    mapping,
    'srv-test',
    new Set(),
    'A350-900',
    new Set(['DEV-OK']),
    [makeDevice()]
  );

  assert.equal(validated[0].parsed.personalBelongingsIncluded, 'Unknown');
  assert.equal(validated[0].parsed.handBaggageIncluded, 'Unknown');
  assert.ok(validated[0].warnings.length >= 2);
  assert.equal(validated[1].parsed.handBaggageIncluded, 'No');
  assert.equal(validated[2].parsed.handBaggageIncluded, 'Yes');

  const survey = makeSurvey();
  const devices = [makeDevice()];
  const rowUnknown = makeMeasurement('PM-UNK-1', {
    personalBelongingsIncluded: 'Unknown',
    handBaggageIncluded: 'Unknown',
    inclusionSource: 'csv',
  });
  const rowNo = makeMeasurement('PM-NO-1', {
    personalBelongingsIncluded: 'Yes',
    handBaggageIncluded: 'No',
    inclusionSource: 'manual',
  });

  const eligUnk = evaluateMeasurementEligibility(rowUnknown, {
    survey,
    devicesByDeviceId: new Map(devices.map((d) => [d.deviceId, d])),
    thresholds: defaultThresholds,
  });
  assert.equal(eligUnk.descriptiveEligible, true);
  assert.equal(eligUnk.surveyEligible, false);
  assert.equal(eligUnk.allAdultEligible, false);

  const eligNo = evaluateMeasurementEligibility(rowNo, {
    survey,
    devicesByDeviceId: new Map(devices.map((d) => [d.deviceId, d])),
    thresholds: defaultThresholds,
  });
  assert.equal(eligNo.surveyEligible, false);
});

// 4. Unresolved critical records excluded from survey-eligible counts
test('Test 4: Unresolved Critical records are excluded from survey-eligible counts and completion', () => {
  const survey = makeSurvey();
  const devices = [makeDevice()];
  const rows: PassengerMeasurement[] = [
    makeMeasurement('PM-OK', { measuredMassKg: 80 }),
    makeMeasurement('PM-MISFLT', { flightNumber: '', measuredMassKg: 82 }),
    makeMeasurement('PM-ZERO', { measuredMassKg: 0, originalMassKg: 0 }),
    makeMeasurement('PM-EXPCAL', { calibrationStatus: 'Expired', measuredMassKg: 85 }),
    makeMeasurement('PM-LB', { unit: 'lb', measuredMassKg: 180 }),
  ];

  const quality = evaluateSurveyDataQuality(survey, rows, [], devices, [], defaultThresholds);
  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
    issues: quality.issues,
  });

  assert.equal(eligMap.get('PM-OK')?.surveyEligible, true);
  assert.equal(eligMap.get('PM-MISFLT')?.surveyEligible, false);
  assert.equal(eligMap.get('PM-ZERO')?.surveyEligible, false);
  assert.equal(eligMap.get('PM-EXPCAL')?.surveyEligible, false);
  assert.equal(eligMap.get('PM-LB')?.surveyEligible, false);

  const suff = evaluateSampleSufficiency(survey, rows, undefined, defaultMethodology, eligMap, quality);
  assert.equal(suff.actualValidSample, 1);
});

// 5. Flagged plausible outliers retained unless explicitly excluded
test('Test 5: Flagged 1.5*IQR plausible outliers remain included in baseline stats and appear in sensitivity', () => {
  const survey = makeSurvey();
  const devices = [makeDevice()];
  const rows: PassengerMeasurement[] = Array.from({ length: 12 }, (_, idx) =>
    makeMeasurement(`PM-OUT-${idx}`, {
      time: `12:${String(idx * 3).padStart(2, '0')}`,
      passengerCategory: 'Male',
      measuredMassKg: idx === 11 ? 142.0 : 76 + idx * 0.6, // 142.0 is within 35..195 kg adult limits but outside 1.5*IQR
      originalMassKg: idx === 11 ? 142.0 : 76 + idx * 0.6,
    })
  );

  const quality = evaluateSurveyDataQuality(survey, rows, [], devices, [], defaultThresholds);
  assert.ok(quality.issues.some((i) => i.id === 'ISS-OUT-IQR-PM-OUT-11'));

  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
    issues: quality.issues,
  });
  // Plausible outlier remains survey-eligible
  assert.equal(eligMap.get('PM-OUT-11')?.surveyEligible, true);

  const sens = computeOutlierSensitivity(rows, eligMap, 'all_adults', 95, 'survey');
  assert.equal(sens.baseline.n, 12);
  assert.equal(sens.excludingOutliers.n, 11);
  assert.ok(sens.outlierRecords.some((r) => r.id === 'PM-OUT-11'));
  assert.ok(sens.meanDeltaKg !== null && sens.meanDeltaKg < 0);
});

// 6. Sampling inputs validation (invalid zero/negative never silently clamped)
test('Test 6: Sampling planner rejects invalid zero/negative mean, SD, or 0 seats without silent clamping', () => {
  const invalidPlan: SamplingPlan = {
    id: 'sp-inv',
    surveyId: 'srv-test',
    seatingCapacity: 0,
    expectedPassengerCount: 0,
    estimatedMeanKg: 0,
    estimatedStdDevKg: -3,
    confidenceLevel: 95,
    targetRelativeAccuracy: 0,
    genderRelativeAccuracy: 0.02,
    includeSeparateGenderTargets: true,
    maleEstimatedMeanKg: -10,
    maleEstimatedStdDevKg: 15,
    femaleEstimatedMeanKg: 70,
    femaleEstimatedStdDevKg: 14,
    surveyPopulation: 'Test',
    primaryCategory: 'Adult (All)',
    numberOfRoutes: 1,
    expectedFlights: 10,
    expectedPassengersPerFlight: 0,
    baggageEstimatedMeanKg: 19,
    baggageEstimatedStdDevKg: 5,
    baggageTargetRelAccuracy: 0.01,
    baggageMinimumSample: 2000,
    allocations: [],
    updatedAt: '2026-10-01T00:00:00Z',
  };

  const res = evaluateSamplingPlan(invalidPlan, defaultMethodology);
  assert.equal(res.valid, false);
  assert.ok(res.validationErrors.length >= 5);
  assert.equal(res.allAdultStatisticalSample, null);
  assert.equal(res.maleStatisticalSample, null);
});

// 7. Separate Male / Female targets and sample sufficiency checking
test('Test 7: Male and Female sample sufficiency are assessed separately', () => {
  const survey = makeSurvey({
    seatingCapacity: 30, // Small aircraft 30*50 = 1500
    methodologySnapshot: { ...defaultMethodology },
  });
  const devices = [makeDevice()];

  const plan: SamplingPlan = {
    id: 'sp-sep',
    surveyId: 'srv-test',
    seatingCapacity: 293,
    expectedPassengerCount: 250,
    estimatedMeanKg: 80,
    estimatedStdDevKg: 16,
    confidenceLevel: 95,
    targetRelativeAccuracy: 0.01,
    genderRelativeAccuracy: 0.02,
    includeSeparateGenderTargets: true,
    maleEstimatedMeanKg: 85,
    maleEstimatedStdDevKg: 16,
    femaleEstimatedMeanKg: 70,
    femaleEstimatedStdDevKg: 14,
    surveyPopulation: 'All adults',
    primaryCategory: 'Adult (All)',
    numberOfRoutes: 1,
    expectedFlights: 15,
    expectedPassengersPerFlight: 150,
    baggageEstimatedMeanKg: 19,
    baggageEstimatedStdDevKg: 5,
    baggageTargetRelAccuracy: 0.01,
    baggageMinimumSample: 2000,
    allocations: [],
    updatedAt: '2026-10-01T00:00:00Z',
  };

  const calc = evaluateSamplingPlan(plan, defaultMethodology);
  assert.equal(calc.regulatoryMinimum, 2000);
  // Male n = ceil((1.96*16 / (0.02*85))^2) = ceil(340.23) = 341
  assert.equal(calc.maleStatisticalSample, 341);
  // Female n = ceil((1.96*14 / (0.02*70))^2) = ceil(384.16) = 385
  assert.equal(calc.femaleStatisticalSample, 385);
  assert.equal(calc.finalRequiredSample, 2000);

  // Small aircraft boundary
  assert.equal(calculateRegulatoryMinimum(32, defaultMethodology).minimum, 1600);
  assert.equal(calculateRegulatoryMinimum(40, defaultMethodology).minimum, 2000);

  // Evaluate separate male/female counts in sufficiency report
  const rows: PassengerMeasurement[] = [
    ...Array.from({ length: 10 }, (_, i) => makeMeasurement(`PM-M-${i}`, { passengerCategory: 'Male' })),
    ...Array.from({ length: 4 }, (_, i) => makeMeasurement(`PM-F-${i}`, { passengerCategory: 'Female' })),
  ];
  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
  });
  const suff = evaluateSampleSufficiency(survey, rows, plan, defaultMethodology, eligMap);
  assert.equal(suff.categorySufficiency.male?.actual, 10);
  assert.equal(suff.categorySufficiency.male?.required, 341);
  assert.equal(suff.categorySufficiency.male?.met, false);
  assert.equal(suff.categorySufficiency.female?.actual, 4);
  assert.equal(suff.categorySufficiency.female?.required, 385);
  assert.equal(suff.categorySufficiency.female?.met, false);
});

// 8. Cohort-isolated route comparisons (never pool unrelated surveys)
test('Test 8: Cohort-isolated route comparison never pools unrelated surveys on the same route', () => {
  const srv1 = makeSurvey({
    id: 'srv-1',
    referenceId: 'DW-COHORT-1',
    aircraftType: 'A350-900',
    operatingSeason: 'Autumn',
  });
  const srv2 = makeSurvey({
    id: 'srv-2',
    referenceId: 'DW-COHORT-2',
    aircraftType: 'B787-9',
    operatingSeason: 'Winter',
  });
  const devices = [makeDevice()];
  const rows1 = [
    makeMeasurement('PM-C1-1', { surveyId: 'srv-1', routeCode: 'MUC-BKK', measuredMassKg: 80 }),
    makeMeasurement('PM-C1-2', { surveyId: 'srv-1', routeCode: 'MUC-BKK', measuredMassKg: 82 }),
  ];
  const rows2 = [
    makeMeasurement('PM-C2-1', {
      surveyId: 'srv-2',
      routeCode: 'MUC-BKK',
      aircraftType: 'B787-9',
      season: 'Winter',
      measuredMassKg: 90,
    }),
    makeMeasurement('PM-C2-2', {
      surveyId: 'srv-2',
      routeCode: 'MUC-BKK',
      aircraftType: 'B787-9',
      season: 'Winter',
      measuredMassKg: 92,
    }),
  ];

  const eligBySurvey = {
    'srv-1': evaluateSurveyMeasurementEligibilities(rows1, {
      survey: srv1,
      devices,
      thresholds: defaultThresholds,
    }),
    'srv-2': evaluateSurveyMeasurementEligibilities(rows2, {
      survey: srv2,
      devices,
      thresholds: defaultThresholds,
    }),
  };

  const res = compareSurveyCohorts([srv1, srv2], [...rows1, ...rows2], {}, defaultMethodology, {
    eligibilityBySurvey: eligBySurvey,
    population: 'all_adults',
    basis: 'survey',
  });

  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].mean, 81);
  assert.equal(res.rows[1].mean, 91);
  assert.ok(res.warnings.some((w) => w.includes('Aircraft types differ')));
});

// 9. Single-observation variance/SD/CI null handling
test('Test 9: Single observation returns null variance, stdDev, standardError, and CI bounds', () => {
  const single = computeStatisticsFromValues([82.5], 95, 1, 5);
  assert.equal(single.n, 1);
  assert.equal(single.mean, 82.5);
  assert.equal(single.median, 82.5);
  assert.equal(single.stdDev, null);
  assert.equal(single.variance, null);
  assert.equal(single.standardError, null);
  assert.equal(single.confidenceInterval.lowerBound, null);
  assert.equal(single.confidenceInterval.upperBound, null);

  const empty = computeStatisticsFromValues([], 95, 0, 5);
  assert.equal(empty.n, 0);
  assert.equal(empty.mean, null);
  assert.equal(empty.confidenceInterval.lowerBound, null);

  // Also check exact multi-value math
  const five = computeStatisticsFromValues([70, 75, 80, 85, 90], 95, 2, 5);
  assert.equal(five.mean, 80);
  assert.ok(Math.abs((five.variance || 0) - 62.5) < 1e-6);
  assert.equal(getTCritical(4, 95), 2.776);
});

// 10. Calibration expiry and missing cert enforcement
test('Test 10: Calibration expiry prior to measurement date & missing cert block survey eligibility', () => {
  const survey = makeSurvey({ deviceIds: ['DEV-EXP', 'DEV-NOCERT', 'DEV-UNREG'] });
  const devices = [
    makeDevice({
      id: 'd-exp',
      deviceId: 'DEV-EXP',
      calibrationExpiryDate: '2026-07-01',
    }),
    makeDevice({
      id: 'd-nocert',
      deviceId: 'DEV-NOCERT',
      calibrationCertRef: '',
      calibrationExpiryDate: '',
    }),
  ];
  const rows = [
    makeMeasurement('PM-EXP', { deviceId: 'DEV-EXP', date: '2026-10-15', calibrationStatus: 'Verified' }),
    makeMeasurement('PM-NC', { deviceId: 'DEV-NOCERT', date: '2026-10-15', calibrationStatus: 'Verified' }),
    makeMeasurement('PM-UR', { deviceId: 'DEV-UNREG', date: '2026-10-15', calibrationStatus: 'Verified' }),
  ];

  const quality = evaluateSurveyDataQuality(survey, rows, [], devices, [], defaultThresholds);
  const eligMap = evaluateSurveyMeasurementEligibilities(rows, {
    survey,
    devices,
    thresholds: defaultThresholds,
    issues: quality.issues,
  });

  assert.equal(eligMap.get('PM-EXP')?.calibrationStatus, 'Expired');
  assert.equal(eligMap.get('PM-EXP')?.surveyEligible, false);
  assert.equal(eligMap.get('PM-NC')?.calibrationStatus, 'Missing');
  assert.equal(eligMap.get('PM-NC')?.surveyEligible, false);
  assert.equal(eligMap.get('PM-UR')?.calibrationStatus, 'Unverified');
  assert.equal(eligMap.get('PM-UR')?.surveyEligible, false);
});

// 11. Checked baggage kept strictly separate from passenger mass
test('Test 11: Checked baggage is analysed strictly separately from passenger mass', () => {
  const demo = createDemoAppState();
  const pekSurvey = demo.surveys.find((s) => s.id === 'srv-muc-pek')!;
  const pekPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-pek');
  const pekBag = demo.baggageMeasurements.filter((b) => b.surveyId === 'srv-muc-pek');

  const quality = evaluateSurveyDataQuality(
    pekSurvey,
    pekPax,
    pekBag,
    demo.devices,
    demo.calibrationRecords,
    demo.settings.qualityThresholds
  );
  const eligMap = evaluateSurveyMeasurementEligibilities(pekPax, {
    survey: pekSurvey,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: quality.issues,
  });

  const paxStats = analyzePassengerMeasurements(pekPax, 95, 5, {
    eligibilityMap: eligMap,
    population: 'all_adults',
    basis: 'survey',
  });
  const bagStats = analyzeBaggageMeasurements(pekBag, 95, 3);

  assert.ok(paxStats.mean !== null && paxStats.mean > 65 && paxStats.mean < 90);
  assert.ok(bagStats.n === 95);
  assert.ok(bagStats.mean !== null && bagStats.mean > 15 && bagStats.mean < 25);
});

// 12. Report consistency: Report UI bundle & PDF match Statistical Analysis exactly and avoid prohibited approval language
test('Test 12: Report bundle & generated PDF match selected population, CI, n, and mean without approval claims', () => {
  const demo = createDemoAppState();
  const bkk = demo.surveys.find((s) => s.id === 'srv-muc-bkk')!;
  const bkkPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-bkk');

  const quality = evaluateSurveyDataQuality(
    bkk,
    bkkPax,
    [],
    demo.devices,
    demo.calibrationRecords,
    demo.settings.qualityThresholds
  );
  const eligMap = evaluateSurveyMeasurementEligibilities(bkkPax, {
    survey: bkk,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: quality.issues,
  });

  // Verify MUC-BKK exact expected baseline stats
  const directAdultStats = analyzePassengerMeasurements(bkkPax, 99, 5, {
    eligibilityMap: eligMap,
    population: 'all_adults',
    basis: 'survey',
  });
  assert.equal(directAdultStats.n, 171); // 96 Male + 75 Female; 9 Child excluded
  assert.ok(Math.abs((directAdultStats.mean || 0) - 77.23) < 0.05);

  const bundle = buildSurveyReportBundle({
    survey: bkk,
    allSurveys: demo.surveys,
    allMeasurements: demo.passengerMeasurements,
    allBaggage: demo.baggageMeasurements,
    samplingPlans: demo.samplingPlans,
    eligibilityMap: eligMap,
    eligibilityBySurvey: { [bkk.id]: eligMap },
    quality,
    methodology: bkk.methodologySnapshot || demo.settings.methodology,
    devices: demo.devices,
    checklist: demo.checklistBySurvey[bkk.id] || [],
    selectedPopulation: 'all_adults',
    eligibilityBasis: 'survey',
    confidenceLevel: 99,
    versionNumber: '2.0',
    generatedBy: 'Audit QA',
  });

  assert.equal(bundle.stats.n, directAdultStats.n);
  assert.equal(bundle.stats.mean, directAdultStats.mean);
  assert.equal(bundle.confidenceLevel, 99);
  assert.equal(bundle.reportMeta.totalObservations, 171);
  assert.equal(bundle.reportMeta.confidenceLevel, 99);

  const pdfDoc = generateSurveyPdfBlob(bundle);
  const pdfArrayBuffer = pdfDoc.output('arraybuffer');
  assert.ok(pdfArrayBuffer.byteLength > 2000);
  const pdfRawText = Buffer.from(pdfArrayBuffer).toString('latin1');
  assert.ok(pdfRawText.includes('99%'));
  assert.ok(pdfRawText.includes('171'));
  assert.ok(pdfRawText.includes(directAdultStats.mean!.toFixed(2)));
  assert.ok(!/approved by EASA|certified compliant|ready for authority submission/i.test(pdfRawText));
});

// 13. Issue override audit preservation (Accepted Exception unblocks eligibility with reviewer trace; Excluded blocks)
test('Test 13: Issue overrides preserve audit trail and control eligibility explicitly', () => {
  const survey = makeSurvey();
  const devices = [makeDevice()];
  const row = makeMeasurement('PM-OVR-1', {
    handBaggageIncluded: 'Unknown',
    inclusionSource: 'csv',
  });

  const qOpen = evaluateSurveyDataQuality(survey, [row], [], devices, [], defaultThresholds, {});
  const eOpen = evaluateSurveyMeasurementEligibilities([row], {
    survey,
    devices,
    thresholds: defaultThresholds,
    issues: qOpen.issues,
  });
  assert.equal(eOpen.get('PM-OVR-1')?.surveyEligible, false);

  const overrides = {
    'ISS-MIS-PROT-PM-OVR-1': {
      issueId: 'ISS-MIS-PROT-PM-OVR-1',
      status: 'Accepted Exception' as const,
      reviewerId: 'usr-2',
      reviewerName: 'Dr. Hannah Richter',
      reason: 'Confirmed gate sheet shows carry-on included',
      timestamp: '2026-11-18T10:00:00Z',
      originalIssue: 'Measurement protocol status is Unknown',
      resolutionDecision: 'Accepted Exception',
    },
  };
  const qAcc = evaluateSurveyDataQuality(survey, [row], [], devices, [], defaultThresholds, overrides);
  const eAcc = evaluateSurveyMeasurementEligibilities([row], {
    survey,
    devices,
    thresholds: defaultThresholds,
    issueOverrides: overrides,
    issues: qAcc.issues,
  });
  assert.equal(eAcc.get('PM-OVR-1')?.surveyEligible, true);
  assert.equal(eAcc.get('PM-OVR-1')?.hasReviewerOverride, true);
});

// 14. Existing saved state migration preserves records, originalMassKg, correctionHistory, and legacy-unverified flags
test('Test 14: v1 workspace migration preserves records, original masses, and audit history', () => {
  const demo = createDemoAppState();
  const legacyRow: Record<string, unknown> = {
    ...demo.passengerMeasurements[0],
    personalBelongingsIncluded: true,
    handBaggageIncluded: undefined,
    originalMassKg: 91.5,
    measuredMassKg: 89.2,
    correctionHistory: [
      {
        id: 'COR-LEGACY-1',
        timestamp: '2026-10-15T10:00:00Z',
        userId: 'usr-1',
        userName: 'Capt. Lukas Weber',
        field: 'measuredMassKg',
        previousValue: '91.5',
        newValue: '89.2',
        reason: 'Tare correction',
      },
    ],
  };
  delete legacyRow.inclusionSource;

  const legacyV1State = {
    organisation: demo.organisation,
    surveys: demo.surveys.map((s) => ({ ...s, methodologyVersion: 'EASA-AMC-2026.1' })),
    activeSurveyId: 'srv-muc-bkk',
    passengerMeasurements: [legacyRow],
    issueOverrides: {
      'ISS-TEST-1': 'Accepted Exception',
    },
  };

  const migrated = migrateAppState(legacyV1State);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.passengerMeasurements.length, 1);
  assert.equal(migrated.passengerMeasurements[0].originalMassKg, 91.5);
  assert.equal(migrated.passengerMeasurements[0].measuredMassKg, 89.2);
  assert.equal(migrated.passengerMeasurements[0].correctionHistory.length, 1);
  assert.equal(migrated.passengerMeasurements[0].personalBelongingsIncluded, 'Yes');
  assert.equal(migrated.passengerMeasurements[0].handBaggageIncluded, 'Unknown');
  assert.equal(migrated.passengerMeasurements[0].inclusionSource, 'legacy-unverified');
  assert.equal(migrated.issueOverrides['ISS-TEST-1']?.status, 'Accepted Exception');
});

// 15. Seed scenarios A–F verification
test('Test 15: Seed workspace MUC-BKK, MUC-PVG, MUC-PEK scenarios produce exact consistent domain results', () => {
  const demo = createDemoAppState();
  assert.equal(demo.surveys.length, 3);
  assert.equal(demo.passengerMeasurements.length, 180 + 65 + 95);
  assert.equal(demo.baggageMeasurements.length, 95);

  const bkkPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-bkk');
  assert.equal(bkkPax.filter((m) => m.passengerCategory === 'Male').length, 96);
  assert.equal(bkkPax.filter((m) => m.passengerCategory === 'Female').length, 75);
  assert.equal(bkkPax.filter((m) => m.passengerCategory === 'Child').length, 9);

  // MUC-PVG has 2 Infants + 2 incomplete inclusion rows
  const pvg = demo.surveys.find((s) => s.id === 'srv-muc-pvg')!;
  const pvgPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-pvg');
  const pvgQ = evaluateSurveyDataQuality(pvg, pvgPax, [], demo.devices, demo.calibrationRecords, demo.settings.qualityThresholds);
  const pvgElig = evaluateSurveyMeasurementEligibilities(pvgPax, {
    survey: pvg,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: pvgQ.issues,
  });
  const pvgAdults = analyzePassengerMeasurements(pvgPax, 95, 5, {
    eligibilityMap: pvgElig,
    population: 'all_adults',
    basis: 'survey',
  });
  const pvgInfants = analyzePassengerMeasurements(pvgPax, 95, 5, {
    eligibilityMap: pvgElig,
    population: 'infants',
    basis: 'survey',
  });
  assert.equal(pvgInfants.n, 2);
  assert.ok(pvgAdults.n < 63); // 2 infants + 2 non-compliant inclusion rows excluded from survey-eligible adults

  // MUC-PEK retains plausible 139.0 kg outlier while blocking critical defects
  const pek = demo.surveys.find((s) => s.id === 'srv-muc-pek')!;
  const pekPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-pek');
  const pekQ = evaluateSurveyDataQuality(pek, pekPax, demo.baggageMeasurements, demo.devices, demo.calibrationRecords, demo.settings.qualityThresholds);
  const pekElig = evaluateSurveyMeasurementEligibilities(pekPax, {
    survey: pek,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: pekQ.issues,
  });
  assert.equal(pekElig.get(pekPax[80].id)?.surveyEligible, true); // 139.0 kg outlier retained
  assert.equal(pekElig.get(pekPax[13].id)?.surveyEligible, false); // missing flight
  assert.equal(pekElig.get(pekPax[28].id)?.surveyEligible, false); // 238.5 kg out of range
  assert.equal(pekElig.get(pekPax[40].id)?.surveyEligible, false); // 0 kg
  assert.equal(pekElig.get(pekPax[76].id)?.surveyEligible, false); // lb unit
  assert.equal(pekElig.get(pekPax[78].id)?.surveyEligible, false); // Unknown hand baggage

  // CSV sample batch check
  const sampleCsv = [
    'Measurement ID,Date,Time,Flight Number,Origin Airport,Destination Airport,Direction,Season,Passenger Category,Measured Mass (kg),Unit,Personal Belongings Included,Hand Baggage Included,Device ID',
    'PM-IMP-101,2026-11-19,19:40,BW772,MUC,BKK,Outbound,Autumn,Male,87.2,kg,Yes,Yes,DW-SC-01',
    'PM-IMP-102,2026-11-19,19:42,BW772,MUC,BKK,Outbound,Autumn,Female,68.9,kg,Yes,Yes,DW-SC-01',
    'PM-IMP-103,2026-11-19,19:44,,MUC,BKK,Outbound,Autumn,Male,-5,kg,Yes,Yes,DW-SC-01',
    'PM-IMP-104,2026-11-19,19:46,BW772,MUC,BKK,Outbound,Autumn,Female,71.4,kg,,,DW-SC-01',
  ].join('\n');
  const csvP = parseCsvText(sampleCsv);
  const csvVal = validateCsvImportRows(
    csvP.rows,
    autoMapCsvColumns(csvP.headers),
    'srv-muc-bkk',
    new Set(),
    'A350-900',
    new Set(demo.devices.map((d) => d.deviceId)),
    demo.devices
  );
  assert.equal(csvVal[0].errors.length, 0);
  assert.equal(csvVal[1].errors.length, 0);
  assert.ok(csvVal[2].errors.length >= 2);
  assert.equal(csvVal[3].parsed.personalBelongingsIncluded, 'Unknown');
  assert.equal(csvVal[3].parsed.handBaggageIncluded, 'Unknown');
});

test('Stage F6: groupBySurveyWithStableRefs preserves references for unchanged surveys and invalidates only modified survey', () => {
  const mA1 = makeMeasurement('PM-A1', { surveyId: 'srv-a' });
  const mB1 = makeMeasurement('PM-B1', { surveyId: 'srv-b' });
  const mB2 = makeMeasurement('PM-B2', { surveyId: 'srv-b' });

  const first = groupBySurveyWithStableRefs([mA1, mB1, mB2]);
  assert.equal(first.get('srv-a')?.length, 1);
  assert.equal(first.get('srv-b')?.length, 2);

  // Add a measurement to srv-a only; srv-b array reference must remain strictly identical
  const mA2 = makeMeasurement('PM-A2', { surveyId: 'srv-a' });
  const second = groupBySurveyWithStableRefs([mA1, mA2, mB1, mB2], first);
  assert.notEqual(second.get('srv-a'), first.get('srv-a'));
  assert.equal(second.get('srv-a')?.length, 2);
  assert.equal(second.get('srv-b'), first.get('srv-b'));

  // Mutate an item reference inside srv-b; srv-b must invalidate while srv-a stays identical
  const mB2Edited = makeMeasurement('PM-B2', { surveyId: 'srv-b', measuredMassKg: 88.8 });
  const third = groupBySurveyWithStableRefs([mA1, mA2, mB1, mB2Edited], second);
  assert.equal(third.get('srv-a'), second.get('srv-a'));
  assert.notEqual(third.get('srv-b'), second.get('srv-b'));
});

