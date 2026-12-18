import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRegulatoryMinimum,
  EASA_REGULATORY_CONSTANTS,
  evaluateSamplingPlan,
} from './sampling';
import {
  classifyWeighingUnit,
  isPairedAdultInfantMeasurement,
  summarizeWeighingUnits,
} from './eligibility';
import {
  computeEasaAllowedAccuracyKg,
  evaluateDeviceRegulatoryCompliance,
} from './equipmentCompliance';
import {
  analyzePassengerMeasurements,
  assessSamplingProbabilityDisclosure,
  buildClusterAssessment,
} from './statistics';
import { evaluateSurveyDataQuality } from './dataQuality';
import { buildSurveyReportBundle } from './reporting';
import { evaluateSurveyMeasurementEligibilities } from './selectors';
import { evaluateStationSamplingSelection } from '../station/samplingBridge';
import { createDemoAppState, DEFAULT_METHODOLOGY_PROFILES } from '../data/seedData';
import type {
  CalibrationRecord,
  MeasurementDevice,
  MethodologyConfig,
  PassengerMeasurement,
  QualityThresholds,
  SamplingPlan,
} from '../types/domain';

const easaMethodology: MethodologyConfig = { ...DEFAULT_METHODOLOGY_PROFILES[0] };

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
  weights: { completeness: 25, validity: 25, uniqueness: 20, calibration: 15, coverage: 15 },
};

function makeBasePlan(overrides: Partial<SamplingPlan> = {}): SamplingPlan {
  return {
    id: 'sp-reg-1',
    surveyId: 'srv-reg',
    seatingCapacity: 180,
    expectedPassengerCount: 150,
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
    numberOfRoutes: 2,
    expectedFlights: 20,
    expectedPassengersPerFlight: 120,
    baggageEstimatedMeanKg: 19,
    baggageEstimatedStdDevKg: 5,
    baggageTargetRelAccuracy: 0.01,
    baggageMinimumSample: 2000,
    allocations: [],
    updatedAt: '2026-12-18T00:00:00Z',
    calculationMode: 'easa_regulatory',
    ...overrides,
  };
}

function makeDevice(overrides: Partial<MeasurementDevice> = {}): MeasurementDevice {
  return {
    id: 'dev-1',
    deviceId: 'DW-REG-01',
    methodType: 'Calibrated static weighing scale',
    manufacturer: 'Seca',
    model: '877',
    unit: 'kg',
    maxCapacityKg: 200,
    resolutionKg: 0.1,
    accuracySpecKg: 0.15,
    calibrationDate: '2026-09-01',
    calibrationCertRef: 'CAL-REG-2026-01',
    calibrationExpiryDate: '2027-09-01',
    location: 'MUC Gate G12',
    ...overrides,
  };
}

function makePax(id: string, overrides: Partial<PassengerMeasurement> = {}): PassengerMeasurement {
  return {
    id,
    surveyId: 'srv-reg',
    date: '2026-11-10',
    time: '10:00',
    flightNumber: 'DW101',
    originAirport: 'MUC',
    destinationAirport: 'FRA',
    routeCode: 'MUC-FRA',
    direction: 'Outbound',
    season: 'Autumn',
    aircraftType: 'A320',
    passengerCategory: 'Male',
    measuredMassKg: 84,
    originalMassKg: 84,
    unit: 'kg',
    rawImportUnit: 'kg',
    personalBelongingsIncluded: 'Yes',
    handBaggageIncluded: 'Yes',
    inclusionSource: 'explicit',
    deviceId: 'DW-REG-01',
    operatorId: 'OP-1',
    measurementLocation: 'Gate G12',
    calibrationStatus: 'Verified',
    notes: 'Stage 1 test record',
    qualityStatus: 'Valid',
    isFlagged: false,
    isExcluded: false,
    correctionHistory: [],
    createdAt: '2026-11-10T10:00:00Z',
    ...overrides,
  };
}

test('Stage 1.1: Regulatory sample-size boundaries (39, 40, >40 seats) & 1%/2% precision with z=1.96', () => {
  assert.equal(calculateRegulatoryMinimum(39, easaMethodology).minimum, 1950);
  assert.equal(calculateRegulatoryMinimum(40, easaMethodology).minimum, 2000);
  assert.equal(calculateRegulatoryMinimum(180, easaMethodology).minimum, 2000);

  const calc = evaluateSamplingPlan(makeBasePlan({ seatingCapacity: 39 }), easaMethodology);
  assert.equal(calc.valid, true);
  assert.equal(calc.effectiveConfidenceLevel, 95);
  assert.equal(calc.zValue, EASA_REGULATORY_CONSTANTS.zCritical);
  assert.equal(calc.regulatoryMinimum, 1950);
  // ceil((1.96 * 16 / (0.01 * 80))^2) = ceil(39.2^2) = ceil(1536.64) = 1537
  assert.equal(calc.allAdultStatisticalSample, 1537);
  assert.equal(calc.allAdultRequiredSample, 1950);
  // Male 2%: ceil((1.96*16/(0.02*85))^2) = 341; Female 2%: ceil((1.96*14/(0.02*70))^2) = 385
  assert.equal(calc.maleStatisticalSample, 341);
  assert.equal(calc.femaleStatisticalSample, 385);
  assert.ok(calc.formulaTrace.regulatorySourceRef.includes('Revision 24'));
});

test('Stage 1.2: Mandatory 95% confidence in EASA regulatory mode vs non-95% in internal sensitivity mode', () => {
  const invalidReg = evaluateSamplingPlan(
    makeBasePlan({ calculationMode: 'easa_regulatory', confidenceLevel: 99 }),
    easaMethodology
  );
  assert.equal(invalidReg.valid, false);
  assert.equal(invalidReg.effectiveConfidenceLevel, 95);
  assert.ok(invalidReg.validationErrors.some((e) => e.includes('requires 95% confidence')));

  const looserAcc = evaluateSamplingPlan(
    makeBasePlan({
      calculationMode: 'easa_regulatory',
      confidenceLevel: 95,
      targetRelativeAccuracy: 0.02,
      genderRelativeAccuracy: 0.03,
    }),
    easaMethodology
  );
  assert.ok(looserAcc.regulatoryWarnings.some((w) => w.includes('1.00%')));
  assert.ok(looserAcc.regulatoryWarnings.some((w) => w.includes('2.00%')));

  const sensitivity99 = evaluateSamplingPlan(
    makeBasePlan({ calculationMode: 'sensitivity_internal', confidenceLevel: 99 }),
    easaMethodology
  );
  assert.equal(sensitivity99.valid, true);
  assert.equal(sensitivity99.effectiveConfidenceLevel, 99);
  assert.equal(sensitivity99.calculationMode, 'sensitivity_internal');

  // Historical report with non-95% confidence is preserved and labelled as non-regulatory sensitivity mode
  const demo = createDemoAppState();
  const bkk = demo.surveys.find((s) => s.id === 'srv-muc-bkk')!;
  const bkkPax = demo.passengerMeasurements.filter((m) => m.surveyId === 'srv-muc-bkk');
  const q = evaluateSurveyDataQuality(bkk, bkkPax, [], demo.devices, demo.calibrationRecords, demo.settings.qualityThresholds);
  const elig = evaluateSurveyMeasurementEligibilities(bkkPax, {
    survey: bkk,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: q.issues,
  });
  const histBundle = buildSurveyReportBundle({
    survey: bkk,
    allSurveys: demo.surveys,
    allMeasurements: demo.passengerMeasurements,
    allBaggage: demo.baggageMeasurements,
    samplingPlans: demo.samplingPlans,
    eligibilityMap: elig,
    eligibilityBySurvey: { [bkk.id]: elig },
    quality: q,
    methodology: easaMethodology,
    devices: demo.devices,
    checklist: demo.checklistBySurvey[bkk.id] || [],
    confidenceLevel: 90,
  });
  assert.equal(histBundle.confidenceLevel, 90);
  assert.equal(histBundle.calculationMode, 'sensitivity_internal');
  assert.ok(histBundle.regulatoryProvenance.regulatoryEdition.includes('Revision 24'));
});

test('Stage 1.3: Paired adult-infant weighing units count as 1 unit (2 people), never inventing mass, and flag legacy infants', () => {
  const adultAlone = makePax('PM-A1', { passengerCategory: 'Female', measuredMassKg: 70 });
  const adultWithInfant = makePax('PM-PAIRED', {
    passengerCategory: 'Female',
    measuredMassKg: 79.4,
    weighingUnitType: 'adult_with_infant_pair',
    pairedInfantCount: 1,
    peopleRepresentedCount: 2,
  });
  const childOwnSeat = makePax('PM-CHD', {
    passengerCategory: 'Child',
    measuredMassKg: 32,
    occupiesOwnSeat: true,
  });
  const legacyInfant = makePax('PM-INF-LEG', {
    passengerCategory: 'Infant',
    measuredMassKg: 9.2,
  });

  assert.equal(isPairedAdultInfantMeasurement(adultWithInfant), true);
  assert.equal(classifyWeighingUnit(adultAlone).peopleCount, 1);
  assert.equal(classifyWeighingUnit(adultWithInfant).peopleCount, 2);
  assert.equal(classifyWeighingUnit(childOwnSeat).requiresInfantMethodReview, false);
  assert.equal(classifyWeighingUnit(legacyInfant).isLegacyStandaloneInfant, true);
  assert.equal(classifyWeighingUnit(legacyInfant).requiresInfantMethodReview, true);

  const summary = summarizeWeighingUnits([adultAlone, adultWithInfant, childOwnSeat, legacyInfant]);
  assert.equal(summary.totalWeighingUnits, 4);
  assert.equal(summary.totalPeopleRepresented, 5); // 1 + 2 + 1 + 1
  assert.equal(summary.pairedAdultInfantUnits, 1);
  assert.equal(summary.totalPairedInfants, 1);
  assert.equal(summary.legacyStandaloneInfantUnits, 1);
  assert.equal(summary.requiresInfantMethodReviewCount, 1);

  // Paired adult+infant stays 1 observation with combined mass intact (no mass subtracted)
  const stats = analyzePassengerMeasurements([adultAlone, adultWithInfant], 95, 5, {
    population: 'all_adults',
    basis: 'descriptive',
  });
  assert.equal(stats.n, 2);
  assert.ok(Math.abs((stats.mean || 0) - 74.7) < 1e-6);

  // Data quality warns on legacy standalone infant without deleting it
  const demo = createDemoAppState();
  const survey = { ...demo.surveys[0], id: 'srv-reg' };
  const q = evaluateSurveyDataQuality(survey, [legacyInfant], [], [makeDevice()], [], defaultThresholds);
  assert.ok(q.issues.some((i) => i.id === 'ISS-INF-LEG-PM-INF-LEG' && i.severity === 'Medium'));
});

test('Stage 1.4: Weighing equipment compliance enforces AMC2 CAT.POL.MAB.100(e) (150 kg, 500 g, 0.5% or 200 g)', () => {
  assert.equal(computeEasaAllowedAccuracyKg(10), 0.2);
  assert.equal(computeEasaAllowedAccuracyKg(40), 0.2);
  assert.equal(computeEasaAllowedAccuracyKg(80), 0.4);
  assert.equal(computeEasaAllowedAccuracyKg(100), 0.5);
  assert.equal(computeEasaAllowedAccuracyKg(150), 0.75);

  const validCal: CalibrationRecord = {
    id: 'cal-ok',
    deviceId: 'DW-REG-01',
    certificateRef: 'CAL-REG-2026-01',
    calibrationDate: '2026-09-01',
    expiryDate: '2027-09-01',
    calibratedBy: 'Accredited Lab',
    maxDeviationKg: 0.1,
    verified: true,
  };

  const pass150 = evaluateDeviceRegulatoryCompliance(
    makeDevice({ maxCapacityKg: 150, resolutionKg: 0.5, accuracySpecKg: 0.2 }),
    [validCal],
    { referenceDate: '2026-11-10', referenceLoadKg: 80 }
  );
  assert.equal(pass150.compliant, true);
  assert.equal(pass150.failureLevel, 'none');

  const fail149 = evaluateDeviceRegulatoryCompliance(
    makeDevice({ maxCapacityKg: 149 }),
    [validCal],
    { referenceDate: '2026-11-10' }
  );
  assert.equal(fail149.compliant, false);
  assert.equal(fail149.failureLevel, 'equipment_compliance');
  assert.ok(fail149.findings.some((f) => f.includes('149 kg < 150 kg')));

  const failRes = evaluateDeviceRegulatoryCompliance(
    makeDevice({ resolutionKg: 0.6 }),
    [validCal],
    { referenceDate: '2026-11-10' }
  );
  assert.equal(failRes.compliant, false);
  assert.ok(failRes.findings.some((f) => f.includes('resolution')));

  const failAcc = evaluateDeviceRegulatoryCompliance(
    makeDevice({ accuracySpecKg: 0.55 }),
    [validCal],
    { referenceDate: '2026-11-10', referenceLoadKg: 80 } // tol at 80 kg is 0.40 kg
  );
  assert.equal(failAcc.compliant, false);
  assert.ok(failAcc.findings.some((f) => f.includes('accuracy spec')));

  const warnLightLoad = evaluateDeviceRegulatoryCompliance(
    makeDevice({ accuracySpecKg: 0.35 }),
    [validCal],
    { referenceDate: '2026-11-10', referenceLoadKg: 80 } // passes 0.40 kg @ 80 kg, warns < 70 kg
  );
  assert.equal(warnLightLoad.compliant, true);
  assert.equal(warnLightLoad.failureLevel, 'measurement_quality_warning');

  const failExpired = evaluateDeviceRegulatoryCompliance(
    makeDevice({ calibrationExpiryDate: '2026-10-01' }),
    [{ ...validCal, expiryDate: '2026-10-01' }],
    { referenceDate: '2026-11-10' }
  );
  assert.equal(failExpired.compliant, false);
  assert.equal(failExpired.calibrationValidOnDate, false);

  const bagScale = evaluateDeviceRegulatoryCompliance(
    makeDevice({ deviceId: 'DW-BAG-01', maxCapacityKg: 100, model: 'Baggage Scale' }),
    [{ ...validCal, deviceId: 'DW-BAG-01' }],
    { referenceDate: '2026-11-10' }
  );
  assert.equal(bagScale.appliesPassengerCriteria, false);
  assert.equal(bagScale.compliant, true);
});

test('Stage 1.5: Cluster assessment discloses unadjusted SE and sampling probability disclosure avoids false SRS claims', () => {
  const singleFlightRows = Array.from({ length: 10 }, (_, i) =>
    makePax(`SF-${i}`, { flightNumber: 'DW101' })
  );
  const singleCluster = buildClusterAssessment(singleFlightRows);
  assert.equal(singleCluster.concentrationLevel, 'Single Flight');
  assert.equal(singleCluster.clusterAdjustedComputed, false);
  assert.ok(singleCluster.limitations[0].includes('UNADJUSTED'));

  const multiFlightRows = Array.from({ length: 20 }, (_, i) =>
    makePax(`MF-${i}`, {
      flightNumber: `DW${100 + (i % 10)}`,
      selectionMethod: i % 2 === 0 ? 'stratified' : 'unknown',
      selectionProbability: i % 2 === 0 ? 0.25 : null,
    })
  );
  const multiCluster = buildClusterAssessment(multiFlightRows);
  assert.equal(multiCluster.distinctFlightCount, 10);
  assert.equal(multiCluster.concentrationLevel, 'Low');

  const probDisclosure = assessSamplingProbabilityDisclosure(multiFlightRows);
  assert.equal(probDisclosure.classifiedAsSimpleRandom, false);
  assert.equal(probDisclosure.knownProbabilityCount, 10);
  assert.equal(probDisclosure.unavailableProbabilityCount, 10);

  const intervalDecision = evaluateStationSamplingSelection({
    rule: { method: 'interval', mode: 'SAMPLE_ONLY', probability: 0.2, intervalN: 5, randomStartOffset: 2 },
    passengerSequenceIndex: 2,
  });
  assert.equal(intervalDecision.probabilityKnown, true);
  assert.equal(intervalDecision.selectionProbability, 0.2);

  const zeroProbDecision = evaluateStationSamplingSelection({
    rule: { method: 'random', mode: 'SAMPLE_ONLY', probability: 0, intervalN: 5, randomStartOffset: 1 },
    passengerSequenceIndex: 1,
    randomValue: 0.5,
  });
  assert.equal(zeroProbDecision.probabilityKnown, false);
  assert.equal(zeroProbDecision.selectionProbability, null);
});
