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
  computeEasaGm2RelativeAccuracy,
  evaluateAllAdultRatioAssessment,
  evaluateSampleSufficiency,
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

test('Phase 2 Stage A: EASA GM2 relative accuracy er matches manual calculation and differs from Student t CI', () => {
  // Hand-calculated example: values = [70, 80, 90, 80]
  // n = 4, mean = 320 / 4 = 80
  // deviations = [-10, 0, +10, 0], sum sq = 200, sample variance s^2 = 200 / 3 = 66.6666667
  // sample std dev s = sqrt(200/3) = 8.1649658093
  // EASA GM2 er = (1.96 * s * 100) / (sqrt(4) * 80) = (1.96 * 8.1649658093 * 100) / 160 = 10.002083116%
  const sample = [70, 80, 90, 80];
  const expectedStdDev = Math.sqrt(200 / 3);
  const expectedEr = (1.96 * expectedStdDev * 100) / (2 * 80);

  const gm2 = computeEasaGm2RelativeAccuracy(sample, 1.0);
  assert.equal(gm2.n, 4);
  assert.equal(gm2.mean, 80);
  assert.ok(gm2.stdDev !== null && Math.abs(gm2.stdDev - expectedStdDev) < 1e-9);
  assert.ok(
    gm2.achievedRelativeAccuracyPct !== null &&
      Math.abs(gm2.achievedRelativeAccuracyPct - expectedEr) < 1e-9
  );
  assert.equal(gm2.thresholdMet, false);

  // Confirm Student's t CI margin (t_3,0.975 = 3.182) is much larger than GM2 er (z = 1.96)
  const paxRows = sample.map((mass, i) => makePax(`GM2-${i}`, { measuredMassKg: mass }));
  const descriptive = analyzePassengerMeasurements(paxRows, 95, 5);
  assert.ok(
    descriptive.confidenceInterval.relativeMarginOfErrorPct !== null &&
      gm2.achievedRelativeAccuracyPct !== null &&
      descriptive.confidenceInterval.relativeMarginOfErrorPct > gm2.achievedRelativeAccuracyPct * 1.5
  );

  // Exact threshold boundary test: er <= 1.0% passes
  const tightSample = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 79.5 : 80.5));
  // mean = 80, s ≈ 0.5025, er ≈ (1.96 * 0.5025 * 100) / (10 * 80) ≈ 0.1231%
  const tightGm2 = computeEasaGm2RelativeAccuracy(tightSample, 1.0);
  assert.equal(tightGm2.thresholdMet, true);
  assert.ok(tightGm2.achievedRelativeAccuracyPct !== null && tightGm2.achievedRelativeAccuracyPct < 0.2);

  // Verify evaluateSampleSufficiency exposes BOTH metrics separately
  const state = createDemoAppState();
  const survey = state.surveys[0];
  const suff = evaluateSampleSufficiency(
    survey,
    paxRows.map((p) => ({ ...p, surveyId: survey.id })),
    state.samplingPlans[survey.id],
    easaMethodology,
    undefined,
    undefined,
    undefined,
    []
  );
  assert.ok(suff.easaRelativeAccuracy.formula.includes('1.96'));
  assert.ok(suff.unadjustedClusterLimitation.toLowerCase().includes('cluster'));
});

test('Phase 2 Stage A: Mandatory EASA parameters cannot be bypassed in easa_regulatory mode', () => {
  const state = createDemoAppState();
  const basePlan: SamplingPlan = {
    ...state.samplingPlans[state.surveys[0].id],
    calculationMode: 'easa_regulatory',
    confidenceLevel: 95,
    targetRelativeAccuracy: 0.01,
    includeSeparateGenderTargets: true,
    genderRelativeAccuracy: 0.02,
    baggageTargetRelAccuracy: 0.01,
    baggageMinimumSample: 2000,
  };

  // Tampered methodology must NOT override immutable EASA 40-seat / 2000 / 50x rules
  const tamperedMethodology: MethodologyConfig = {
    ...easaMethodology,
    largeAircraftSeatThreshold: 100,
    largeAircraftMinSample: 500,
    smallAircraftSeatMultiplier: 10,
  };
  assert.equal(calculateRegulatoryMinimum(40, tamperedMethodology, 'easa_regulatory').minimum, 2000);
  assert.equal(calculateRegulatoryMinimum(30, tamperedMethodology, 'easa_regulatory').minimum, 1500);
  assert.equal(calculateRegulatoryMinimum(40, tamperedMethodology, 'sensitivity_internal').minimum, 400);

  // Baseline valid
  assert.equal(evaluateSamplingPlan(basePlan, easaMethodology).valid, true);

  // Violating All-Adult accuracy >1%
  const badAdult = evaluateSamplingPlan({ ...basePlan, targetRelativeAccuracy: 0.015 }, easaMethodology);
  assert.equal(badAdult.valid, false);
  assert.ok(badAdult.validationErrors.some((e) => e.includes('1.00%')));

  // Violating Male/Female accuracy >2%
  const badGender = evaluateSamplingPlan({ ...basePlan, genderRelativeAccuracy: 0.025 }, easaMethodology);
  assert.equal(badGender.valid, false);
  assert.ok(badGender.validationErrors.some((e) => e.includes('2.00%')));

  // Violating checked baggage accuracy >1%
  const badBagAcc = evaluateSamplingPlan({ ...basePlan, baggageTargetRelAccuracy: 0.02 }, easaMethodology);
  assert.equal(badBagAcc.valid, false);
  assert.ok(badBagAcc.validationErrors.some((e) => e.includes('Checked-baggage relative accuracy')));

  // Violating checked baggage minimum < 2000
  const badBagMin = evaluateSamplingPlan({ ...basePlan, baggageMinimumSample: 1200 }, easaMethodology);
  assert.equal(badBagMin.valid, false);
  assert.ok(badBagMin.validationErrors.some((e) => e.includes('2,000')));

  // Non-regulatory sensitivity mode remains flexible
  const sensOk = evaluateSamplingPlan(
    {
      ...basePlan,
      calculationMode: 'sensitivity_internal',
      confidenceLevel: 90,
      targetRelativeAccuracy: 0.02,
      baggageMinimumSample: 500,
    },
    easaMethodology
  );
  assert.equal(sensOk.valid, true);
});

test('Phase 2 Stage A: EASA AMC2/GM3 all-adult ratio assessment applies 84% rule only to alternative ratios', () => {
  const normal = evaluateAllAdultRatioAssessment({ mode: 'normal_80_20' }, 20, 80, 20);
  assert.equal(normal.appliedMaleSharePct, 80);
  assert.equal(normal.appliedFemaleSharePct, 20);
  assert.equal(normal.rule84Applied, false);
  assert.equal(normal.eligibleForAllAdultUse, true);

  const holiday = evaluateAllAdultRatioAssessment({ mode: 'holiday_50_50' }, 12, 50, 50);
  assert.equal(holiday.appliedMaleSharePct, 50);
  assert.equal(holiday.appliedFemaleSharePct, 50);
  assert.equal(holiday.rule84Applied, false);
  assert.equal(holiday.eligibleForAllAdultUse, true);

  // Alternative ratio with <100 flights fails
  const altTooFew = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      customMaleSharePct: 72,
      customFemaleSharePct: 28,
      representativeFlightCount: 85,
      observed84thPercentileMalePct: 70,
      evidenceSourceRef: 'OPS-MEMO-2026-01',
    },
    85,
    60,
    40
  );
  assert.equal(altTooFew.rule84Applied, true);
  assert.equal(altTooFew.flightCountRequirementMet, false);
  assert.equal(altTooFew.eligibleForAllAdultUse, false);

  // Alternative ratio with >=100 flights but below 84th percentile fails
  const altNotConservative = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      customMaleSharePct: 68,
      customFemaleSharePct: 32,
      representativeFlightCount: 120,
      observed84thPercentileMalePct: 71.5,
      evidenceSourceRef: 'OPS-MEMO-2026-02',
    },
    120,
    60,
    40
  );
  assert.equal(altNotConservative.flightCountRequirementMet, true);
  assert.equal(altNotConservative.conservative84RequirementMet, false);
  assert.equal(altNotConservative.eligibleForAllAdultUse, false);

  // Alternative ratio with >=100 flights and >=84th percentile passes
  const altValid = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      customMaleSharePct: 74,
      customFemaleSharePct: 26,
      representativeFlightCount: 125,
      observed84thPercentileMalePct: 72,
      evidenceSourceRef: 'OPS-MEMO-2026-03',
    },
    125,
    70,
    30
  );
  assert.equal(altValid.eligibleForAllAdultUse, true);
});

test('Phase 2 Stage A: Equipment compliance at actual load excludes non-compliant readings from surveyEligible while preserving raw record', () => {
  const state = createDemoAppState();
  const survey = state.surveys[0];
  const validCal: CalibrationRecord = {
    id: 'CAL-P2-1',
    deviceId: 'DW-P2-ACC',
    certificateRef: 'LAB-P2-2026',
    calibrationDate: '2026-01-01',
    expiryDate: '2027-12-31',
    calibratedBy: 'Test Metrology Lab',
    maxDeviationKg: 0.15,
    verified: true,
  };

  // Scale rated ±0.35 kg: compliant at 80 kg (limit 0.40 kg), NON-compliant at 35 kg (limit 0.20 kg)
  const borderlineDevice: MeasurementDevice = {
    id: 'DEV-P2-ACC',
    deviceId: 'DW-P2-ACC',
    methodType: 'Calibrated static weighing scale',
    manufacturer: 'Mettler',
    model: 'Borderline Platform',
    unit: 'kg',
    maxCapacityKg: 250,
    resolutionKg: 0.1,
    accuracySpecKg: 0.35,
    calibrationDate: '2026-01-01',
    calibrationCertRef: 'LAB-P2-2026',
    calibrationExpiryDate: '2027-12-31',
    location: 'Gate A1',
    statusNote: 'Phase 2 borderline accuracy test device',
  };

  const heavyReading = makePax('EQ-HEAVY', {
    surveyId: survey.id,
    date: '2026-11-10',
    measuredMassKg: 80,
    deviceId: 'DW-P2-ACC',
    routeCode: survey.routes[0]?.routeCode || 'MUC-BKK',
  });
  const lightReading = makePax('EQ-LIGHT', {
    surveyId: survey.id,
    date: '2026-11-10',
    passengerCategory: 'Child',
    measuredMassKg: 35,
    deviceId: 'DW-P2-ACC',
    routeCode: survey.routes[0]?.routeCode || 'MUC-BKK',
  });

  const eligMap = evaluateSurveyMeasurementEligibilities([heavyReading, lightReading], {
    survey,
    devices: [borderlineDevice],
    calibrationRecords: [validCal],
    thresholds: defaultThresholds,
  });

  assert.equal(eligMap.get('EQ-HEAVY')?.surveyEligible, true);
  assert.equal(eligMap.get('EQ-LIGHT')?.descriptiveEligible, true); // raw record retained
  assert.equal(eligMap.get('EQ-LIGHT')?.surveyEligible, false); // excluded from regulatory sample
  assert.ok(eligMap.get('EQ-LIGHT')?.explanation.toLowerCase().includes('non-compliant'));
  assert.equal(eligMap.get('EQ-LIGHT')?.equipmentCompliance?.compliant, false);
});

