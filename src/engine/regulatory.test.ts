import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRegulatoryMinimum,
  EASA_REGULATORY_CONSTANTS,
  evaluateAircraftSeatApplicability,
  evaluateSamplingPlan,
  roundCheckedBaggageMassKg,
  roundStandardPassengerMassKg,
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
  analyzeBaggageMeasurements,
  analyzePassengerMeasurements,
  assessSamplingProbabilityDisclosure,
  buildClusterAssessment,
  computeAlternativeRatioFromFlights,
  computeBaggageEasaGm2Accuracy,
  computeEasaGm2RelativeAccuracy,
  computeFemaleEasaGm2Accuracy,
  computeFlightInstanceId,
  computeMaleEasaGm2Accuracy,
  computeRatioWeightedAllAdultMean,
  evaluateAllAdultRatioAssessment,
  evaluateSampleSufficiency,
} from './statistics';
import { evaluateSurveyDataQuality } from './dataQuality';
import { buildSurveyReportBundle } from './reporting';
import { evaluateSurveyMeasurementEligibilities, PerSurveyCalculationCache } from './selectors';
import { parseMeasurementCsvChunked, type CsvTargetField } from './csv';
import { evaluateStationSamplingSelection } from '../station/samplingBridge';
import {
  createDemoAppState,
  DEFAULT_METHODOLOGY_PROFILES,
  DEFAULT_REGULATORY_SOURCES,
} from '../data/seedData';
import { migrateAppState } from '../store/useAppStore';
import type {
  BaggageMeasurement,
  CalibrationRecord,
  FlightRatioEvidenceRow,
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

  // Manually typed >=100 flights & >=84th percentile WITHOUT flight-level records is NOT verified
  const altManualOnly = evaluateAllAdultRatioAssessment(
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
  assert.equal(altManualOnly.evidenceVerified, false);
  assert.equal(altManualOnly.evidenceSourceType, 'manual_entry_unverified');
  assert.equal(altManualOnly.eligibleForAllAdultUse, false);

  // Alternative ratio with >=100 verified imported flight-level records and >=84th percentile passes
  const flightRows: FlightRatioEvidenceRow[] = Array.from({ length: 125 }, (_, i) => ({
    flightInstanceId: `2026-10-${String((i % 28) + 1).padStart(2, '0')}::DW${100 + i}::MUC-FRA::Outbound`,
    flightDate: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
    flightNumber: `DW${100 + i}`,
    routeCode: 'MUC-FRA',
    direction: 'Outbound',
    adultMaleCount: i < 105 ? 70 : 73,
    adultFemaleCount: i < 105 ? 30 : 27,
  }));
  const altValid = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      customMaleSharePct: 74,
      customFemaleSharePct: 26,
      importedFlightRecords: flightRows,
      importedSourceName: 'ops-flights-2026.csv',
      evidenceSourceRef: 'OPS-MEMO-2026-03',
    },
    125,
    70,
    30
  );
  assert.equal(altValid.evidenceVerified, true);
  assert.equal(altValid.evidenceSourceType, 'imported_flight_summary');
  assert.equal(altValid.distinctFlightInstanceCount, 125);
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

// =============================================================================
// STAGE F3: Male/Female GM2 Achieved Accuracy & Ratio-Weighted All-Adult Average
// =============================================================================

function makeValuesWithMeanAndSampleSd(n: number, mean: number, sd: number): number[] {
  // Symmetric ±delta pairs give exact mean and exact sample SD (n-1 denominator)
  const half = Math.floor(n / 2);
  const delta = sd * Math.sqrt((n - 1) / (2 * half));
  const out: number[] = [];
  for (let i = 0; i < half; i++) {
    out.push(mean - delta, mean + delta);
  }
  if (n % 2 === 1) out.push(mean);
  return out;
}

function makeBag(id: string, overrides: Partial<BaggageMeasurement> = {}): BaggageMeasurement {
  return {
    id,
    surveyId: 'srv-reg',
    baggageId: id,
    date: '2026-11-10',
    flightNumber: 'DW101',
    originAirport: 'MUC',
    destinationAirport: 'FRA',
    routeCode: 'MUC-FRA',
    direction: 'Outbound',
    season: 'Autumn',
    locationType: 'Departure',
    weightKg: 18,
    originalWeightKg: 18,
    deviceId: 'DW-BAG-01',
    calibrationStatus: 'Verified',
    notes: '',
    isExcluded: false,
    correctionHistory: [],
    createdAt: '2026-11-10T10:00:00Z',
    ...overrides,
  };
}

test('Stage F3: Hand-calculated GM2 er for All-Adult (≤1%), Male (≤2%), Female (≤2%), and Checked Baggage (≤1%)', () => {
  // All-adult pass: n=2000, mean=80, s=16 -> er = 1.96 * 16 * 100 / (sqrt(2000) * 80) = 0.876539%
  const adultPassVals = makeValuesWithMeanAndSampleSd(2000, 80, 16);
  const adultPass = computeEasaGm2RelativeAccuracy(adultPassVals, 1);
  assert.ok(adultPass.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(adultPass.achievedRelativeAccuracyPct - 0.876538647) < 1e-4);
  assert.equal(adultPass.thresholdMet, true);

  // All-adult fail: n=2000, mean=80, s=20 -> er = 1.96 * 20 * 100 / (sqrt(2000) * 80) = 1.095673%
  const adultFailVals = makeValuesWithMeanAndSampleSd(2000, 80, 20);
  const adultFail = computeEasaGm2RelativeAccuracy(adultFailVals, 1);
  assert.ok(adultFail.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(adultFail.achievedRelativeAccuracyPct - 1.095673309) < 1e-4);
  assert.equal(adultFail.thresholdMet, false);

  // Male pass vs fail (≤2%): n=400, mean=85, s=15 -> 1.96*15*100/(20*85) = 1.729412%; s=18 -> 2.075294%
  const malePassPax = makeValuesWithMeanAndSampleSd(400, 85, 15).map((v, i) =>
    makePax(`MP-${i}`, { passengerCategory: 'Male', measuredMassKg: v, originalMassKg: v })
  );
  const malePass = computeMaleEasaGm2Accuracy(malePassPax, undefined, 2);
  assert.ok(malePass.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(malePass.achievedRelativeAccuracyPct - 1.729411765) < 1e-4);
  assert.equal(malePass.thresholdMet, true);

  const maleFailPax = makeValuesWithMeanAndSampleSd(400, 85, 18).map((v, i) =>
    makePax(`MF-${i}`, { passengerCategory: 'Male', measuredMassKg: v, originalMassKg: v })
  );
  const maleFail = computeMaleEasaGm2Accuracy(maleFailPax, undefined, 2);
  assert.ok(maleFail.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(maleFail.achievedRelativeAccuracyPct - 2.075294118) < 1e-4);
  assert.equal(maleFail.thresholdMet, false);

  // Female pass vs fail (≤2%): n=400, mean=70, s=14 -> 1.96*14*100/(20*70) = 1.960000%; s=15 -> 2.100000%
  const femalePassPax = makeValuesWithMeanAndSampleSd(400, 70, 14).map((v, i) =>
    makePax(`FP-${i}`, { passengerCategory: 'Female', measuredMassKg: v, originalMassKg: v })
  );
  const femalePass = computeFemaleEasaGm2Accuracy(femalePassPax, undefined, 2);
  assert.ok(femalePass.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(femalePass.achievedRelativeAccuracyPct - 1.96) < 1e-4);
  assert.equal(femalePass.thresholdMet, true);

  const femaleFailPax = makeValuesWithMeanAndSampleSd(400, 70, 15).map((v, i) =>
    makePax(`FF-${i}`, { passengerCategory: 'Female', measuredMassKg: v, originalMassKg: v })
  );
  const femaleFail = computeFemaleEasaGm2Accuracy(femaleFailPax, undefined, 2);
  assert.ok(femaleFail.achievedRelativeAccuracyPct !== null);
  assert.ok(Math.abs(femaleFail.achievedRelativeAccuracyPct - 2.1) < 1e-4);
  assert.equal(femaleFail.thresholdMet, false);

  // Checked baggage pass vs fail (≤1%): n=2000, mean=20, s=4 -> 1.96*4*100/(sqrt(2000)*20) = 0.876539%; s=5 -> 1.095673%
  const bagPass = computeBaggageEasaGm2Accuracy(
    makeValuesWithMeanAndSampleSd(2000, 20, 4).map((w, i) => makeBag(`BP-${i}`, { weightKg: w, originalWeightKg: w })),
    1
  );
  assert.equal(bagPass.thresholdMet, true);
  assert.ok(Math.abs((bagPass.achievedRelativeAccuracyPct ?? 0) - 0.876538647) < 1e-4);

  const bagFail = computeBaggageEasaGm2Accuracy(
    makeValuesWithMeanAndSampleSd(2000, 20, 5).map((w, i) => makeBag(`BF-${i}`, { weightKg: w, originalWeightKg: w })),
    1
  );
  assert.equal(bagFail.thresholdMet, false);
  assert.ok(Math.abs((bagFail.achievedRelativeAccuracyPct ?? 0) - 1.095673309) < 1e-4);
});

test('Stage F3: Sample count met but Male/Female GM2 failing blocks statisticalTargetReached and easaAllConditionsMet', () => {
  const state = createDemoAppState();
  const survey = { ...state.surveys[0], id: 'srv-f3', seatingCapacity: 180 };
  const plan = makeBasePlan({
    surveyId: 'srv-f3',
    seatingCapacity: 180,
    estimatedMeanKg: 80,
    estimatedStdDevKg: 14,
    maleEstimatedMeanKg: 85,
    maleEstimatedStdDevKg: 14,
    femaleEstimatedMeanKg: 70,
    femaleEstimatedStdDevKg: 12,
    includeSeparateGenderTargets: true,
  });

  // 1,600 tight males (mean=85, s=12) + 400 noisy females (mean=70, s=18 -> female er = 2.52% > 2%)
  const males = makeValuesWithMeanAndSampleSd(1600, 85, 12).map((v, i) =>
    makePax(`F3-M-${i}`, { surveyId: 'srv-f3', passengerCategory: 'Male', measuredMassKg: v, originalMassKg: v })
  );
  const females = makeValuesWithMeanAndSampleSd(400, 70, 18).map((v, i) =>
    makePax(`F3-F-${i}`, { surveyId: 'srv-f3', passengerCategory: 'Female', measuredMassKg: v, originalMassKg: v })
  );
  const bags = makeValuesWithMeanAndSampleSd(2000, 19, 3).map((w, i) =>
    makeBag(`F3-B-${i}`, { surveyId: 'srv-f3', weightKg: w, originalWeightKg: w })
  );

  const report = evaluateSampleSufficiency(
    survey,
    [...males, ...females],
    plan,
    easaMethodology,
    undefined,
    undefined,
    undefined,
    bags
  );
  assert.equal(report.regulatoryMinimumReached, true);
  assert.equal(report.easaRelativeAccuracy.thresholdMet, true);
  assert.equal(report.maleEasaRelativeAccuracy.thresholdMet, true);
  assert.equal(report.femaleEasaRelativeAccuracy.thresholdMet, false);
  assert.equal(report.statisticalTargetReached, false);
  assert.equal(report.easaAllConditionsMet, false);
  assert.equal(report.allAdultRatioAssessment.ratioWeightedStatus, 'Provisional');
});

test('Stage F3: GM2 edge cases (n=0, n=1, zero/negative ignored, zero SD) and exclusion of non-compliant readings', () => {
  const empty = computeEasaGm2RelativeAccuracy([], 1);
  assert.equal(empty.n, 0);
  assert.equal(empty.mean, null);
  assert.equal(empty.stdDev, null);
  assert.equal(empty.achievedRelativeAccuracyPct, null);
  assert.equal(empty.thresholdMet, false);

  const single = computeEasaGm2RelativeAccuracy([80], 1);
  assert.equal(single.n, 1);
  assert.equal(single.stdDev, null);
  assert.equal(single.achievedRelativeAccuracyPct, null);
  assert.equal(single.thresholdMet, false);

  const invalidFiltered = computeEasaGm2RelativeAccuracy([0, -5, Number.NaN, 80, 80], 1);
  assert.equal(invalidFiltered.n, 2);
  assert.equal(invalidFiltered.mean, 80);
  assert.equal(invalidFiltered.stdDev, 0);
  assert.equal(invalidFiltered.achievedRelativeAccuracyPct, 0);
  assert.equal(invalidFiltered.thresholdMet, true);

  // Excluded record must not enter Male GM2 calculation
  const rows = [
    makePax('EX-1', { passengerCategory: 'Male', measuredMassKg: 80, isExcluded: true }),
    makePax('OK-1', { passengerCategory: 'Male', measuredMassKg: 84 }),
    makePax('OK-2', { passengerCategory: 'Male', measuredMassKg: 86 }),
  ];
  const maleRes = computeMaleEasaGm2Accuracy(rows, undefined, 2);
  assert.equal(maleRes.n, 2);
  assert.equal(maleRes.mean, 85);
});

test('Stage F3: Ratio-weighted all-adult average (80/20, 50/50, custom) with rounding, pooled delta, Provisional and Unavailable states', () => {
  // Male mean = 88.0, Female mean = 72.0, Pooled mean = 76.0 (e.g. heavy female sample)
  const r8020 = computeRatioWeightedAllAdultMean({
    maleSharePct: 80,
    femaleSharePct: 20,
    maleMeanKg: 88.0,
    femaleMeanKg: 72.0,
    pooledAdultMeanKg: 76.0,
    maleSufficient: true,
    femaleSufficient: true,
  });
  // 0.8 * 88 + 0.2 * 72 = 70.4 + 14.4 = 84.8 -> rounds to 85 kg; delta vs pooled 76.0 = +8.8 kg
  assert.ok(Math.abs((r8020.unroundedKg ?? 0) - 84.8) < 1e-6);
  assert.equal(r8020.roundedKg, 85);
  assert.ok(Math.abs((r8020.pooledVsRatioDeltaKg ?? 0) - 8.8) < 1e-6);
  assert.equal(r8020.status, 'Valid');

  // 50/50: 0.5*88 + 0.5*72 = 80.0
  const r5050 = computeRatioWeightedAllAdultMean({
    maleSharePct: 50,
    femaleSharePct: 50,
    maleMeanKg: 88.0,
    femaleMeanKg: 72.0,
    pooledAdultMeanKg: 76.0,
    maleSufficient: true,
    femaleSufficient: false,
  });
  assert.ok(Math.abs((r5050.unroundedKg ?? 0) - 80.0) < 1e-6);
  assert.equal(r5050.roundedKg, 80);
  assert.equal(r5050.status, 'Provisional');

  // Custom 75/25: 0.75*88 + 0.25*72 = 66 + 18 = 84.0
  const rCustom = computeRatioWeightedAllAdultMean({
    maleSharePct: 75,
    femaleSharePct: 25,
    maleMeanKg: 88.0,
    femaleMeanKg: 72.0,
    pooledAdultMeanKg: null,
    maleSufficient: true,
    femaleSufficient: true,
  });
  assert.ok(Math.abs((rCustom.unroundedKg ?? 0) - 84.0) < 1e-6);
  assert.equal(rCustom.pooledVsRatioDeltaKg, null);
  assert.equal(rCustom.status, 'Valid');

  // Missing female mean -> Unavailable (never substitutes pooled mean!)
  const rMissing = computeRatioWeightedAllAdultMean({
    maleSharePct: 80,
    femaleSharePct: 20,
    maleMeanKg: 88.0,
    femaleMeanKg: null,
    pooledAdultMeanKg: 86.0,
    maleSufficient: true,
    femaleSufficient: false,
  });
  assert.equal(rMissing.unroundedKg, null);
  assert.equal(rMissing.roundedKg, null);
  assert.equal(rMissing.status, 'Unavailable');

  assert.equal(roundStandardPassengerMassKg(84.4), 84);
  assert.equal(roundStandardPassengerMassKg(84.6), 85);
  assert.equal(roundCheckedBaggageMassKg(19.5), 19.5);
});

// =============================================================================
// STAGE F4: Applicability, Seat Rules, 100-Flight / 84% Evidence, Load Compliance, Paired Units
// =============================================================================

test('Stage F4: Aircraft-seat applicability boundaries (1,5,6,9,10,19,20,29,30,39,40) and helicopter non-applicability', () => {
  const expected: Array<[number, number, boolean, number]> = [
    [1, 16, false, 50],
    [5, 16, false, 250],
    [6, 8, false, 300],
    [9, 8, false, 450],
    [10, 4, false, 500],
    [19, 4, false, 950],
    [20, 0, false, 1000],
    [29, 0, false, 1450],
    [30, 0, true, 1500],
    [39, 0, true, 1950],
    [40, 0, true, 2000],
  ];

  for (const [seats, inc, allAdultAllowed, floor] of expected) {
    const res = evaluateAircraftSeatApplicability(seats, 'aeroplane');
    assert.equal(res.applicableRuleSet, 'easa_aeroplane', `seats=${seats}`);
    assert.equal(res.smallAeroplaneIncrementKg, inc, `inc for seats=${seats}`);
    assert.equal(res.allAdultRevisedAllowed, allAdultAllowed, `allAdultAllowed for seats=${seats}`);
    assert.equal(res.passengerSampleFloor, floor, `floor for seats=${seats}`);
  }

  const heli = evaluateAircraftSeatApplicability(12, 'helicopter');
  assert.equal(heli.applicableRuleSet, 'requires_source_validation');
  assert.equal(heli.allAdultRevisedAllowed, false);
  assert.equal(heli.separateMaleFemaleRevisedAllowed, false);
  assert.equal(heli.passengerSampleFloor, null);
});

test('Stage F4: Distinct flight-instance identity and 99 vs 100 flight + 84th-percentile boundaries', () => {
  const fDay1 = computeFlightInstanceId({ date: '2026-10-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' });
  const fDay2 = computeFlightInstanceId({ date: '2026-10-02', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' });
  assert.notEqual(fDay1, fDay2);

  // Build 99 vs 100 distinct flight instances using the SAME flight number across different dates
  const makeFlights = (count: number): FlightRatioEvidenceRow[] =>
    Array.from({ length: count }, (_, i) => ({
      flightInstanceId: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}::DW101::MUC-FRA::Outbound`,
      flightDate: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      flightNumber: 'DW101',
      routeCode: 'MUC-FRA',
      direction: 'Outbound',
      adultMaleCount: i < Math.floor(count * 0.85) ? 70 : 75,
      adultFemaleCount: i < Math.floor(count * 0.85) ? 30 : 25,
    }));

  const d99 = computeAlternativeRatioFromFlights(makeFlights(99));
  assert.equal(d99.distinctFlightCount, 99);
  const assess99 = evaluateAllAdultRatioAssessment(
    { mode: 'alternative_custom', customMaleSharePct: 76, customFemaleSharePct: 24, importedFlightRecords: makeFlights(99), evidenceSourceRef: 'OPS-FLIGHT-IMPORT-2026' },
    99,
    70,
    30
  );
  assert.equal(assess99.flightCountRequirementMet, false);
  assert.equal(assess99.eligibleForAllAdultUse, false);

  const f100 = makeFlights(100);
  const d100 = computeAlternativeRatioFromFlights(f100);
  assert.equal(d100.distinctFlightCount, 100);
  assert.ok(d100.distribution !== null);

  const assess100Pass = evaluateAllAdultRatioAssessment(
    { mode: 'alternative_custom', customMaleSharePct: d100.distribution.p84MalePct, customFemaleSharePct: 100 - d100.distribution.p84MalePct, importedFlightRecords: f100, evidenceSourceRef: 'OPS-FLIGHT-IMPORT-2026' },
    100,
    70,
    30
  );
  assert.equal(assess100Pass.flightCountRequirementMet, true);
  assert.equal(assess100Pass.conservative84RequirementMet, true);
  assert.equal(assess100Pass.eligibleForAllAdultUse, true);

  const assess100FailP84 = evaluateAllAdultRatioAssessment(
    { mode: 'alternative_custom', customMaleSharePct: d100.distribution.p84MalePct - 0.5, customFemaleSharePct: 100 - (d100.distribution.p84MalePct - 0.5), importedFlightRecords: f100, evidenceSourceRef: 'OPS-FLIGHT-IMPORT-2026' },
    100,
    70,
    30
  );
  assert.equal(assess100FailP84.flightCountRequirementMet, true);
  assert.equal(assess100FailP84.conservative84RequirementMet, false);
  assert.equal(assess100FailP84.eligibleForAllAdultUse, false);
});

test('Stage F4: Baggage 1,999 vs 2,000 pieces boundary and load-dependent equipment compliance at 20, 40, 60, 80, 120, 150 kg', () => {
  const state = createDemoAppState();
  const survey = { ...state.surveys[0], id: 'srv-f4' };
  const plan = makeBasePlan({ surveyId: 'srv-f4' });
  const bags1999 = makeValuesWithMeanAndSampleSd(1999, 19, 2).map((w, i) =>
    makeBag(`B1999-${i}`, { surveyId: 'srv-f4', weightKg: w, originalWeightKg: w })
  );
  const suff1999 = evaluateSampleSufficiency(survey, [], plan, easaMethodology, undefined, undefined, undefined, bags1999);
  assert.equal(suff1999.baggageSufficiency?.minimumMet, false);
  assert.equal(suff1999.baggageSufficiency?.overallMet, false);

  const bags2000 = makeValuesWithMeanAndSampleSd(2000, 19, 2).map((w, i) =>
    makeBag(`B2000-${i}`, { surveyId: 'srv-f4', weightKg: w, originalWeightKg: w })
  );
  const suff2000 = evaluateSampleSufficiency(survey, [], plan, easaMethodology, undefined, undefined, undefined, bags2000);
  assert.equal(suff2000.baggageSufficiency?.minimumMet, true);
  assert.equal(suff2000.baggageSufficiency?.accuracyTargetMet, true);
  assert.equal(suff2000.baggageSufficiency?.overallMet, true);

  // Exact load-dependent accuracy limits: max(0.200, 0.005 * loadKg)
  const expectedLoads: Array<[number, number]> = [
    [20, 0.2],
    [40, 0.2],
    [60, 0.3],
    [80, 0.4],
    [120, 0.6],
    [150, 0.75],
  ];
  for (const [loadKg, allowedKg] of expectedLoads) {
    assert.ok(Math.abs(computeEasaAllowedAccuracyKg(loadKg) - allowedKg) < 1e-9, `load=${loadKg}`);
  }

  // Capacity < 150 kg fails; resolution > 0.5 kg fails
  const lowCap = evaluateDeviceRegulatoryCompliance(makeDevice({ maxCapacityKg: 149 }), [], {
    referenceDate: '2026-11-10',
    referenceLoadKg: 80,
    forcePassengerCriteria: true,
  });
  assert.equal(lowCap.compliant, false);
  const coarseRes = evaluateDeviceRegulatoryCompliance(makeDevice({ resolutionKg: 0.6 }), [], {
    referenceDate: '2026-11-10',
    referenceLoadKg: 80,
    forcePassengerCriteria: true,
  });
  assert.equal(coarseRes.compliant, false);

  // Stale device-level calibrationStatus='Verified' MUST NOT bypass missing lab calibration record on date
  const staleDevice = makeDevice({ deviceId: 'DW-STALE', calibrationCertRef: '', calibrationDate: '', calibrationExpiryDate: '' });
  const reading = makePax('STALE-1', {
    surveyId: survey.id,
    date: '2026-11-10',
    deviceId: 'DW-STALE',
    calibrationStatus: 'Verified',
    measuredMassKg: 80,
    routeCode: survey.routes[0]?.routeCode || 'MUC-BKK',
  });
  const eligMap = evaluateSurveyMeasurementEligibilities([reading], {
    survey,
    devices: [staleDevice],
    calibrationRecords: [],
    thresholds: defaultThresholds,
  });
  assert.equal(eligMap.get('STALE-1')?.surveyEligible, false);
  assert.equal(eligMap.get('STALE-1')?.descriptiveEligible, true);
  assert.equal(eligMap.get('STALE-1')?.equipmentCompliance?.calibrationValidOnDate, false);
});

test('Stage F4: Paired adult+infant weighing unit counts as 1 observation and flags legacy standalone infant without inventing infant mass', () => {
  const paired = makePax('PAIRED-1', {
    passengerCategory: 'Female',
    measuredMassKg: 78,
    weighingUnitType: 'adult_with_infant_pair',
    pairedInfantCount: 1,
  });
  const legacyInfant = makePax('LEGACY-INF-1', {
    passengerCategory: 'Infant',
    measuredMassKg: 8.5,
  });
  assert.equal(isPairedAdultInfantMeasurement(paired), true);
  assert.equal(classifyWeighingUnit(paired).unitType, 'adult_with_infant_pair');
  assert.equal(classifyWeighingUnit(legacyInfant).unitType, 'legacy_unverified_infant');

  const summary = summarizeWeighingUnits([paired, legacyInfant]);
  assert.equal(summary.pairedAdultInfantUnits, 1);
  assert.equal(summary.totalPairedInfants, 1);
  assert.equal(summary.legacyStandaloneInfantUnits, 1);

  const maleGm2 = computeMaleEasaGm2Accuracy([paired, legacyInfant], undefined, 2);
  assert.equal(maleGm2.n, 0);
  const femaleGm2 = computeFemaleEasaGm2Accuracy([paired, legacyInfant], undefined, 2);
  assert.equal(femaleGm2.n, 1);
  assert.equal(femaleGm2.mean, 78); // never subtracted or invented infant mass
});

// =============================================================================
// STAGE F.1.3: Checked-Baggage 0.5-kg Rounding, Fail-Closed Baggage Sufficiency,
// and Separated Survey Sufficiency vs Standard-Mass Eligibility
// =============================================================================

test('Stage F.1.3: Checked-baggage nearest-0.5-kg rounding boundaries and validation', () => {
  const cases: Array<[number, number]> = [
    [19.0, 19.0],
    [19.24, 19.0],
    [19.25, 19.5],
    [19.49, 19.5],
    [19.5, 19.5],
    [19.74, 19.5],
    [19.75, 20.0],
    [20.0, 20.0],
  ];
  for (const [input, expected] of cases) {
    assert.equal(roundCheckedBaggageMassKg(input), expected, `input=${input}`);
  }

  for (const invalid of [-0.1, -19.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(() => roundCheckedBaggageMassKg(invalid), RangeError);
  }
});

test('Stage F.1.3: Fail-closed checked-baggage sufficiency across all 3 survey types', () => {
  const state = createDemoAppState();
  const basePax = makeValuesWithMeanAndSampleSd(2000, 82, 14).map((v, i) =>
    makePax(`P-CB-${i}`, {
      surveyId: 'srv-bag-gate',
      passengerCategory: i < 1600 ? 'Male' : 'Female',
      measuredMassKg: v,
      originalMassKg: v,
    })
  );
  const plan = makeBasePlan({
    surveyId: 'srv-bag-gate',
    seatingCapacity: 180,
    estimatedMeanKg: 82,
    estimatedStdDevKg: 14,
    includeSeparateGenderTargets: false,
  });

  const oneBag = [makeBag('B-ONE', { surveyId: 'srv-bag-gate', weightKg: 19.25, originalWeightKg: 19.25 })];
  const bags1999 = makeValuesWithMeanAndSampleSd(1999, 19.3, 3).map((w, i) =>
    makeBag(`B-1999-${i}`, { surveyId: 'srv-bag-gate', weightKg: w, originalWeightKg: w })
  );
  const bags2000FailEr = makeValuesWithMeanAndSampleSd(2000, 19.3, 6).map((w, i) =>
    makeBag(`B-F2000-${i}`, { surveyId: 'srv-bag-gate', weightKg: w, originalWeightKg: w })
  );
  const bags2000Pass = makeValuesWithMeanAndSampleSd(2000, 19.3, 3).map((w, i) =>
    makeBag(`B-P2000-${i}`, { surveyId: 'srv-bag-gate', weightKg: w, originalWeightKg: w })
  );
  const excludedAndInvalidBags = [
    makeBag('B-EX-1', { surveyId: 'srv-bag-gate', weightKg: 20, originalWeightKg: 20, isExcluded: true }),
    makeBag('B-INV-1', { surveyId: 'srv-bag-gate', weightKg: -5, originalWeightKg: -5, isExcluded: false }),
  ];

  // 1. Passenger Weight Survey: absent optional baggage never blocks passenger sufficiency
  const paxSurvey = { ...state.surveys[0], id: 'srv-bag-gate', surveyType: 'Passenger Weight Survey' as const };
  const paxUndef = evaluateSampleSufficiency(paxSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, undefined);
  assert.equal(paxUndef.baggageSufficiency.status, 'NOT REQUIRED');
  assert.equal(paxUndef.baggageSufficiency.blocksRegulatorySufficiency, false);
  assert.equal(paxUndef.easaAllConditionsMet, true);

  // 2. Checked Baggage Survey: must fail closed on missing/empty/excluded/insufficient/noisy
  const bagSurvey = { ...state.surveys[0], id: 'srv-bag-gate', surveyType: 'Checked Baggage Survey' as const };
  const bagUndef = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, undefined);
  assert.equal(bagUndef.baggageSufficiency.status, 'NOT PROVIDED');
  assert.equal(bagUndef.baggageSufficiency.blocksRegulatorySufficiency, true);
  assert.equal(bagUndef.easaAllConditionsMet, false);

  const bagEmpty = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, []);
  assert.equal(bagEmpty.baggageSufficiency.status, 'INCOMPLETE');
  assert.equal(bagEmpty.baggageSufficiency.blocksRegulatorySufficiency, true);
  assert.equal(bagEmpty.easaAllConditionsMet, false);

  const bagExcluded = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, excludedAndInvalidBags);
  assert.equal(bagExcluded.baggageSufficiency.status, 'INCOMPLETE');
  assert.equal(bagExcluded.baggageSufficiency.actualPieces, 0);
  assert.equal(bagExcluded.easaAllConditionsMet, false);

  const bagOne = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, oneBag);
  assert.equal(bagOne.baggageSufficiency.status, 'NOT MET');
  assert.equal(bagOne.easaAllConditionsMet, false);

  const bag1999Res = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, bags1999);
  assert.equal(bag1999Res.baggageSufficiency.status, 'NOT MET');
  assert.equal(bag1999Res.baggageSufficiency.roundedStandardMassKg, 19.5); // nearest 0.5 kg from 19.3
  assert.equal(bag1999Res.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg, null);
  assert.equal(bag1999Res.easaAllConditionsMet, false);

  const bag2000FailRes = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, bags2000FailEr);
  assert.equal(bag2000FailRes.baggageSufficiency.status, 'NOT MET');
  assert.equal(bag2000FailRes.baggageSufficiency.minimumMet, true);
  assert.equal(bag2000FailRes.baggageSufficiency.accuracyTargetMet, false);
  assert.equal(bag2000FailRes.easaAllConditionsMet, false);

  const bag2000PassRes = evaluateSampleSufficiency(bagSurvey, [], plan, easaMethodology, undefined, undefined, undefined, bags2000Pass);
  assert.equal(bag2000PassRes.baggageSufficiency.status, 'MET');
  assert.equal(bag2000PassRes.baggageSufficiency.overallMet, true);
  assert.equal(bag2000PassRes.easaAllConditionsMet, true);
  assert.equal(bag2000PassRes.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg, 19.5);

  // 3. Combined Passenger and Baggage Survey: BOTH passenger and baggage must pass
  const combSurvey = { ...state.surveys[0], id: 'srv-bag-gate', surveyType: 'Combined Passenger and Baggage Survey' as const };
  const combUndef = evaluateSampleSufficiency(combSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, undefined);
  assert.equal(combUndef.baggageSufficiency.status, 'NOT PROVIDED');
  assert.equal(combUndef.easaAllConditionsMet, false);

  const combExcl = evaluateSampleSufficiency(combSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, excludedAndInvalidBags);
  assert.equal(combExcl.baggageSufficiency.status, 'INCOMPLETE');
  assert.equal(combExcl.easaAllConditionsMet, false);

  const comb1999 = evaluateSampleSufficiency(combSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, bags1999);
  assert.equal(comb1999.baggageSufficiency.status, 'NOT MET');
  assert.equal(comb1999.easaAllConditionsMet, false);

  const combFailEr = evaluateSampleSufficiency(combSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, bags2000FailEr);
  assert.equal(combFailEr.baggageSufficiency.status, 'NOT MET');
  assert.equal(combFailEr.easaAllConditionsMet, false);

  const combPass = evaluateSampleSufficiency(combSurvey, basePax, plan, easaMethodology, undefined, undefined, undefined, bags2000Pass);
  assert.equal(combPass.baggageSufficiency.status, 'MET');
  assert.equal(combPass.statisticalSufficiency.status, 'Met');
  assert.equal(combPass.easaAllConditionsMet, true);
});

test('Stage F.1.3: Separates All-Adult statistical sufficiency from ratio-weighted standard-mass eligibility', () => {
  const state = createDemoAppState();
  const survey = {
    ...state.surveys[0],
    id: 'srv-sep-gate',
    seatingCapacity: 180,
    categoryConfig: { ...state.surveys[0].categoryConfig, requireGenderCollection: false },
  };
  const plan = makeBasePlan({
    surveyId: 'srv-sep-gate',
    seatingCapacity: 180,
    estimatedMeanKg: 84,
    estimatedStdDevKg: 12,
    includeSeparateGenderTargets: false,
  });

  // 1,960 tight males + 40 noisy females -> All-Adult n=2000 (er <= 1%) PASSES, but Female GM2 er > 2%
  const males = makeValuesWithMeanAndSampleSd(1960, 85, 11).map((v, i) =>
    makePax(`SEP-M-${i}`, { surveyId: 'srv-sep-gate', passengerCategory: 'Male', measuredMassKg: v, originalMassKg: v })
  );
  const females = makeValuesWithMeanAndSampleSd(40, 72, 16).map((v, i) =>
    makePax(`SEP-F-${i}`, { surveyId: 'srv-sep-gate', passengerCategory: 'Female', measuredMassKg: v, originalMassKg: v })
  );

  const report = evaluateSampleSufficiency(survey, [...males, ...females], plan, easaMethodology);
  assert.equal(report.statisticalSufficiency.allAdultStatMet, true);
  assert.equal(report.statisticalSufficiency.status, 'Met');
  assert.equal(report.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus, 'Provisional');
  assert.equal(report.standardMassEligibility.ratioWeightedAllAdultMean.proposedStandardMassKg, null);
  assert.ok(
    report.standardMassEligibility.ratioWeightedAllAdultMean.missingConditions.some((msg) =>
      msg.includes('Female')
    )
  );
  assert.equal(report.standardMassEligibility.authorityApprovalAutomated, false);

  // Unrelated descriptive analysis must NOT automatically fail for missing gender targets
  const descPlan = makeBasePlan({
    surveyId: 'srv-sep-gate',
    calculationMode: 'descriptive_general',
    includeSeparateGenderTargets: true,
    seatingCapacity: 180,
    estimatedMeanKg: 84,
    estimatedStdDevKg: 12,
  });
  const descReport = evaluateSampleSufficiency(
    survey,
    [...males, ...females],
    descPlan,
    easaMethodology
  );
  assert.equal(descReport.statisticalSufficiency.maleStatMet, null);
  assert.equal(descReport.statisticalSufficiency.femaleStatMet, null);
  assert.equal(descReport.statisticalSufficiency.status, 'Met');
  assert.equal(descReport.standardMassEligibility.anyRevisedMassEligible, false);
});

test('Stage F.1.4: Flight-instance clustering differentiates dates, routes, directions, tracks missing IDs separately, and covers baggage', () => {
  // Same flightNumber DW101 on 2 dates, 2 routes, 2 directions = 4 distinct flight instances; plus 2 identical instance rows
  const paxRows: PassengerMeasurement[] = [
    makePax('C1', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' }),
    makePax('C2', { date: '2026-11-02', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' }),
    makePax('C3', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-LHR', direction: 'Outbound' }),
    makePax('C4', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Inbound' }),
    makePax('C5', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' }),
  ];
  const cluster = analyzePassengerMeasurements(paxRows, 95, 5);
  assert.equal(cluster.confidenceInterval.flightClusterCount, 4);
  assert.equal(cluster.confidenceInterval.clusterAssessment?.distinctFlightCount, 4);
  assert.equal(cluster.confidenceInterval.clusterAssessment?.clusterAdjustedComputed, false);
  assert.equal(cluster.confidenceInterval.clusterAssessment?.missingFlightIdentifierCount, 0);
  assert.ok(cluster.confidenceInterval.clusterAssessment?.maxFlightInstanceId?.includes('2026-11-01::DW101::MUC-FRA::Outbound'));

  // Missing flight IDs must NEVER collapse into one artificially shared flight
  const missingIdRows: PassengerMeasurement[] = Array.from({ length: 5 }, (_, i) =>
    makePax(`NOFLT-${i}`, { flightNumber: '', date: '2026-11-03', routeCode: 'MUC-FRA', direction: 'Outbound' })
  );
  const missingCluster = buildClusterAssessment(missingIdRows);
  assert.equal(missingCluster.distinctFlightCount, 0);
  assert.equal(missingCluster.missingFlightIdentifierCount, 5);
  assert.equal(missingCluster.concentrationLevel, 'None');
  assert.ok(missingCluster.limitations.some((l) => l.includes('NOT merged')));

  // High concentration flight check using real observation rows
  const highConcRows: PassengerMeasurement[] = [
    ...Array.from({ length: 20 }, (_, i) =>
      makePax(`HC-A-${i}`, { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' })
    ),
    ...Array.from({ length: 15 }, (_, i) =>
      makePax(`HC-B-${i}`, { date: `2026-11-${String(i + 2).padStart(2, '0')}`, flightNumber: 'DW101', routeCode: 'MUC-FRA', direction: 'Outbound' })
    ),
  ];
  const hcStats = analyzePassengerMeasurements(highConcRows, 95, 5);
  assert.equal(hcStats.confidenceInterval.clusterAssessment?.distinctFlightCount, 16);
  assert.equal(hcStats.confidenceInterval.clusterAssessment?.concentrationLevel, 'High');
  assert.ok((hcStats.confidenceInterval.clusterAssessment?.maxFlightSharePct ?? 0) > 50);

  // Checked baggage clustering: multiple bags on same flight vs separate flights by date/route/direction
  const bagRows: BaggageMeasurement[] = [
    makeBag('B-CL-1', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', locationType: 'Departure', weightKg: 18 }),
    makeBag('B-CL-2', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-FRA', locationType: 'Departure', weightKg: 19 }),
    makeBag('B-CL-3', { date: '2026-11-02', flightNumber: 'DW101', routeCode: 'MUC-FRA', locationType: 'Departure', weightKg: 20 }),
    makeBag('B-CL-4', { date: '2026-11-01', flightNumber: 'DW101', routeCode: 'MUC-LHR', locationType: 'Arrival', weightKg: 21 }),
  ];
  const bagStats = analyzeBaggageMeasurements(bagRows, 95, 3);
  assert.equal(bagStats.confidenceInterval.flightClusterCount, 3);
  assert.equal(bagStats.confidenceInterval.clusterAssessment?.distinctFlightCount, 3);
  assert.equal(bagStats.confidenceInterval.clusterAssessment?.maxFlightSharePct, 50);
});

test('Stage F.1.4: Alternative M/F ratio rejects sampled weighings, duplicates, mismatches, incomplete manifests, unreviewed imports, and pre-rounded p84', () => {
  // 1. Sampled passenger weighings passed via options.flightObservations across 105 flights MUST NOT verify GM3
  const sampledPax: PassengerMeasurement[] = Array.from({ length: 210 }, (_, i) =>
    makePax(`SAMP-${i}`, {
      date: `2026-${String(Math.floor(i / 56) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      flightNumber: `DW${200 + Math.floor(i / 2)}`,
      passengerCategory: i % 5 === 0 ? 'Female' : 'Male',
    })
  );
  const fromSampledOnly = evaluateAllAdultRatioAssessment(
    { mode: 'alternative_custom', customMaleSharePct: 82, customFemaleSharePct: 18, evidenceSourceRef: 'SAMP-DIAG' },
    105,
    168,
    42,
    { flightObservations: sampledPax }
  );
  assert.equal(fromSampledOnly.evidenceSourceType, 'sampled_survey_observations');
  assert.equal(fromSampledOnly.evidenceVerified, false);
  assert.equal(fromSampledOnly.eligibleForAllAdultUse, false);

  const makeCompleteManifest = (count: number): FlightRatioEvidenceRow[] =>
    Array.from({ length: count }, (_, i) => ({
      flightInstanceId: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}::DW300::MUC-FRA::Outbound`,
      flightDate: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      flightNumber: 'DW300',
      routeCode: 'MUC-FRA',
      direction: 'Outbound',
      adultMaleCount: i < 84 ? 70 : 73,
      adultFemaleCount: i < 84 ? 30 : 27,
      totalAdultCount: 100,
      sourceRef: 'DCS-MANIFEST-2026',
      checksumSha256: 'a'.repeat(64),
      completenessStatus: 'Complete',
      reviewerValidated: true,
    }));

  // 2. Duplicate flightInstanceId fails integrity
  const dupManifest = makeCompleteManifest(100);
  dupManifest[99] = { ...dupManifest[0] };
  const assessDup = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: 75,
      importedFlightRecords: dupManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    75,
    25
  );
  assert.equal(assessDup.evidenceVerified, false);
  assert.equal(assessDup.eligibleForAllAdultUse, false);
  assert.equal(assessDup.duplicateFlightInstanceIds?.length, 1);

  // 3. Population mismatch (male + female !== totalAdultCount) fails closed
  const mismatchManifest = makeCompleteManifest(100);
  mismatchManifest[10] = { ...mismatchManifest[10], totalAdultCount: 105 };
  const assessMismatch = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: 75,
      importedFlightRecords: mismatchManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    75,
    25
  );
  assert.equal(assessMismatch.evidenceVerified, false);
  assert.equal(assessMismatch.populationMismatchCount, 1);

  // 4. Incomplete status & missing identifier fail closed
  const incompleteManifest = makeCompleteManifest(100);
  incompleteManifest[0] = { ...incompleteManifest[0], completenessStatus: 'Incomplete' };
  const assessIncomplete = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: 75,
      importedFlightRecords: incompleteManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    75,
    25
  );
  assert.equal(assessIncomplete.evidenceVerified, false);
  assert.equal(assessIncomplete.incompleteFlightCount, 1);

  // 5. Explicitly unreviewed manifest & non-manifest evidenceType both fail closed
  const validManifest = makeCompleteManifest(100);
  const assessUnreviewed = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: 75,
      importedFlightRecords: validManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: false,
    },
    100,
    75,
    25
  );
  assert.equal(assessUnreviewed.reviewerValidated, false);
  assert.equal(assessUnreviewed.reviewerApprovalStatus, 'Pending Reviewer Validation');
  assert.equal(assessUnreviewed.eligibleForAllAdultUse, false);

  const assessSampledTag = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'sampled_survey_observations',
      customMaleSharePct: 75,
      importedFlightRecords: validManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    75,
    25
  );
  assert.equal(assessSampledTag.evidenceVerified, false);
  assert.equal(assessSampledTag.eligibleForAllAdultUse, false);

  // 6. Unrounded p84 precision check: exact p84 from validManifest > 72.4, below 72.999 -> check exact boundary!
  const derived = computeAlternativeRatioFromFlights(validManifest);
  assert.ok(derived.distribution !== null);
  const exactP84 = derived.distribution.p84MalePct;
  const slightlyBelowP84 = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: exactP84 - 0.05,
      importedFlightRecords: validManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    70,
    30
  );
  assert.equal(slightlyBelowP84.evidenceVerified, true);
  assert.equal(slightlyBelowP84.conservative84RequirementMet, false);
  assert.equal(slightlyBelowP84.eligibleForAllAdultUse, false);

  const exactAtP84 = evaluateAllAdultRatioAssessment(
    {
      mode: 'alternative_custom',
      evidenceType: 'complete_flight_manifest',
      customMaleSharePct: exactP84,
      importedFlightRecords: validManifest,
      evidenceSourceRef: 'DCS-MANIFEST-2026',
      reviewerValidated: true,
    },
    100,
    70,
    30
  );
  assert.equal(exactAtP84.evidenceVerified, true);
  assert.equal(exactAtP84.reviewerValidated, true);
  assert.equal(exactAtP84.conservative84RequirementMet, true);
  assert.equal(exactAtP84.eligibleForAllAdultUse, true);
  assert.ok(exactAtP84.operatorAuthorityApprovalStatus?.includes('Pending'));
});

test('Stage F.1.5: Aircraft category applicability gates revised standard masses while descriptive statistics continue', () => {
  const unknownDefault = evaluateAircraftSeatApplicability(19);
  assert.equal(unknownDefault.aircraftCategory, 'unknown');
  assert.equal(unknownDefault.applicable, false);
  assert.equal(unknownDefault.applicableRuleSet, 'requires_source_validation');
  assert.equal(unknownDefault.verificationStatus, 'UNVERIFIED / REQUIRES SOURCE VALIDATION');
  assert.equal(unknownDefault.smallAeroplaneIncrementKg, 0);
  assert.equal(unknownDefault.passengerSampleFloor, null);

  const heli = evaluateAircraftSeatApplicability(15, 'helicopter');
  assert.equal(heli.applicable, false);
  assert.equal(heli.applicableRuleSet, 'requires_source_validation');
  assert.equal(heli.verificationStatus, 'UNVERIFIED / REQUIRES SOURCE VALIDATION');
  assert.equal(heli.separateMaleFemaleRevisedAllowed, false);
  assert.equal(heli.allAdultRevisedAllowed, false);

  const other = evaluateAircraftSeatApplicability(50, 'other');
  assert.equal(other.applicable, false);
  assert.equal(other.applicableRuleSet, 'requires_source_validation');

  const demo = createDemoAppState();
  const baseSurvey = {
    ...demo.surveys[0],
    id: 'srv-f15-gate',
    seatingCapacity: 293,
    categoryConfig: {
      ...demo.surveys[0].categoryConfig,
      includeAllAdult: true,
      includeMale: true,
      includeFemale: true,
      requireGenderCollection: false,
    },
  };
  const plan = {
    ...demo.samplingPlans['srv-muc-bkk'],
    surveyId: 'srv-f15-gate',
    seatingCapacity: 293,
    expectedPassengerCount: 293,
    includeSeparateGenderTargets: false,
  };
  // Create 2,100 eligible adult measurements spanning multiple flights
  const paxRows: PassengerMeasurement[] = Array.from({ length: 2100 }, (_, i) =>
    makePax(`PM-F15-${i}`, {
      surveyId: 'srv-f15-gate',
      date: `2026-10-${String((i % 20) + 1).padStart(2, '0')}`,
      flightNumber: `DW${100 + (i % 6)}`,
      originAirport: 'MUC',
      destinationAirport: 'BKK',
      routeCode: 'MUC-BKK',
      deviceId: 'DW-SC-01',
      passengerCategory: i % 2 === 0 ? 'Male' : 'Female',
      measuredMassKg: i % 2 === 0 ? 84 : 68,
      originalMassKg: i % 2 === 0 ? 84 : 68,
    })
  );
  const eligMap = evaluateSurveyMeasurementEligibilities(paxRows, {
    survey: { ...baseSurvey, aircraftCategory: 'helicopter' },
    devices: demo.devices,
    thresholds: defaultThresholds,
  });

  // Helicopter survey with 2,100 adults: descriptive mean exists, revised masses MUST be blocked
  const heliSuff = evaluateSampleSufficiency(
    { ...baseSurvey, aircraftCategory: 'helicopter' },
    paxRows,
    plan,
    easaMethodology,
    eligMap
  );
  assert.equal(heliSuff.aircraftApplicability.applicable, false);
  assert.equal(heliSuff.aircraftApplicability.verificationStatus, 'UNVERIFIED / REQUIRES SOURCE VALIDATION');
  assert.equal(heliSuff.easaAllConditionsMet, false);
  assert.equal(heliSuff.standardMassEligibility.anyRevisedMassEligible, false);
  assert.equal(heliSuff.standardMassEligibility.allAdultMean.proposedStandardMassKg, null);
  assert.equal(heliSuff.standardMassEligibility.maleMean.proposedStandardMassKg, null);
  assert.equal(heliSuff.standardMassEligibility.femaleMean.proposedStandardMassKg, null);
  assert.ok(heliSuff.standardMassEligibility.allAdultMean.unroundedMeanKg !== null);
  assert.ok(
    heliSuff.standardMassEligibility.allAdultMean.missingConditions.some((m) =>
      m.includes('UNVERIFIED / REQUIRES SOURCE VALIDATION')
    )
  );

  // Unknown aircraftCategory survey: also blocked
  const unknownSuff = evaluateSampleSufficiency(
    { ...baseSurvey, aircraftCategory: 'unknown' },
    paxRows,
    plan,
    easaMethodology,
    eligMap
  );
  assert.equal(unknownSuff.aircraftApplicability.applicableRuleSet, 'requires_source_validation');
  assert.equal(unknownSuff.easaAllConditionsMet, false);
  assert.equal(unknownSuff.standardMassEligibility.anyRevisedMassEligible, false);

  // Confirmed aeroplane survey on exact same data: applicable & eligible
  const aeroSuff = evaluateSampleSufficiency(
    { ...baseSurvey, aircraftCategory: 'aeroplane' },
    paxRows,
    plan,
    easaMethodology,
    eligMap
  );
  assert.equal(aeroSuff.aircraftApplicability.applicable, true);
  assert.equal(aeroSuff.aircraftApplicability.verificationStatus, 'VERIFIED');
  assert.equal(aeroSuff.easaAllConditionsMet, true);
  assert.equal(aeroSuff.standardMassEligibility.allAdultMean.isEligibleForProposal, true);
  assert.equal(aeroSuff.standardMassEligibility.allAdultMean.proposedStandardMassKg, 76);
});

test('Stage F.1.5: Legacy state migration defaults missing aircraftCategory to unknown without trusting aircraftType string', () => {
  const baseDemo = createDemoAppState();
  const legacySurveyWithoutCategory = { ...baseDemo.surveys[0] };
  delete (legacySurveyWithoutCategory as { aircraftCategory?: unknown }).aircraftCategory;
  delete (legacySurveyWithoutCategory as { aircraftCategoryConfirmed?: unknown }).aircraftCategoryConfirmed;

  const legacyHelicopterExplicit = {
    ...baseDemo.surveys[1],
    aircraftType: 'H145',
    aircraftCategory: 'helicopter' as const,
  };

  const migrated = migrateAppState({
    ...baseDemo,
    schemaVersion: 1,
    surveys: [legacySurveyWithoutCategory, legacyHelicopterExplicit],
  });

  // Even though legacySurveyWithoutCategory had aircraftType='A350-900', migration MUST NOT guess 'aeroplane'
  assert.equal(migrated.surveys[0].aircraftCategory, 'unknown');
  assert.equal(migrated.surveys[0].aircraftCategoryConfirmed, false);
  // Explicit helicopter category is preserved cleanly
  assert.equal(migrated.surveys[1].aircraftCategory, 'helicopter');
  assert.ok(
    migrated.auditEvents.some(
      (ev) => ev.actionType === 'Schema Migrated' && ev.summary.includes('unknown')
    )
  );
});

test('Stage F.1.6: PerSurveyCalculationCache invalidates only the modified survey while keeping other surveys cached', () => {
  const cache = new PerSurveyCalculationCache<{ total: number }>();
  let computeCountA = 0;
  let computeCountB = 0;

  const resA1 = cache.getOrCompute(
    {
      surveyId: 'srv-a',
      datasetRevision: 'REV-A-1',
      methodologyVersion: '1.1',
      samplingPlanVersion: '1',
    },
    () => {
      computeCountA += 1;
      return { total: 100 };
    }
  );
  const resB1 = cache.getOrCompute(
    {
      surveyId: 'srv-b',
      datasetRevision: 'REV-B-1',
      methodologyVersion: '1.1',
      samplingPlanVersion: '1',
    },
    () => {
      computeCountB += 1;
      return { total: 200 };
    }
  );
  assert.equal(resA1.cacheHit, false);
  assert.equal(resB1.cacheHit, false);

  // Survey A revision changes -> only Survey A recomputes; Survey B hits cache
  const resA2 = cache.getOrCompute(
    {
      surveyId: 'srv-a',
      datasetRevision: 'REV-A-2',
      methodologyVersion: '1.1',
      samplingPlanVersion: '1',
    },
    () => {
      computeCountA += 1;
      return { total: 105 };
    }
  );
  const resB2 = cache.getOrCompute(
    {
      surveyId: 'srv-b',
      datasetRevision: 'REV-B-1',
      methodologyVersion: '1.1',
      samplingPlanVersion: '1',
    },
    () => {
      computeCountB += 1;
      return { total: 999 };
    }
  );
  assert.equal(resA2.cacheHit, false);
  assert.equal(resA2.value.total, 105);
  assert.equal(resB2.cacheHit, true);
  assert.equal(resB2.value.total, 200);
  assert.equal(computeCountA, 2);
  assert.equal(computeCountB, 1);

  cache.invalidateSurvey('srv-a');
  const resB3 = cache.getOrCompute(
    {
      surveyId: 'srv-b',
      datasetRevision: 'REV-B-1',
      methodologyVersion: '1.1',
      samplingPlanVersion: '1',
    },
    () => {
      computeCountB += 1;
      return { total: 999 };
    }
  );
  assert.equal(resB3.cacheHit, true);
  assert.equal(computeCountB, 1);
});

test('Stage F.1.6: parseMeasurementCsvChunked emits progress across chunks, detects cross-chunk duplicates, and quarantines invalid rows', async () => {
  const mapping: Record<number, CsvTargetField> = {
    0: 'id',
    1: 'date',
    2: 'flightNumber',
    3: 'originAirport',
    4: 'destinationAirport',
    5: 'passengerCategory',
    6: 'measuredMassKg',
    7: 'unit',
    8: 'deviceId',
  };

  // 120 rows split into chunks of 40 -> 3 progress events
  // Row 50 duplicates Row 5 (cross-chunk duplicate!), Row 85 has bad mass (-10), Row 95 has bad airport code
  const rows: string[][] = Array.from({ length: 120 }, (_, i) => [
    `CSV-ROW-${String(i).padStart(4, '0')}`,
    '2026-11-12',
    'DW777',
    'MUC',
    'BKK',
    i % 2 === 0 ? 'Male' : 'Female',
    '78.4',
    'kg',
    'DW-SC-01',
  ]);
  rows[50][0] = rows[5][0]; // cross-chunk duplicate ID
  rows[85][6] = '-10'; // invalid negative mass
  rows[95][3] = 'XX'; // invalid 2-letter IATA code

  const progressUpdates: number[] = [];
  const summary = await parseMeasurementCsvChunked({
    rows,
    mapping,
    surveyId: 'srv-csv',
    existingIds: new Set(['EXISTING-1']),
    defaultAircraftType: 'A350-900',
    registeredDeviceIds: new Set(['DW-SC-01']),
    chunkSize: 40,
    onProgress: (p) => progressUpdates.push(p.processed),
  });

  assert.deepEqual(progressUpdates, [40, 80, 120]);
  assert.equal(summary.validatedRows.length, 120);
  assert.equal(summary.duplicateCount, 1);
  assert.equal(summary.quarantinedRows.length, 3);
  assert.equal(summary.validRows.length, 117);
});

test('Stage F.1.6: DEFAULT_REGULATORY_SOURCES records EASA Rev 24 and EU 2026/2758 without altering existing survey methodologySnapshots', () => {
  assert.ok(DEFAULT_REGULATORY_SOURCES.some((s) => s.version.includes('Revision 24')));
  assert.ok(DEFAULT_REGULATORY_SOURCES.some((s) => s.reference.includes('2026/2758')));

  const demo = createDemoAppState();
  const originalSnapshotVersion = demo.surveys[0].methodologySnapshot?.version;
  assert.ok(originalSnapshotVersion);
  const legacyNoSources = {
    ...demo,
    schemaVersion: 1,
    settings: { ...demo.settings },
  };
  delete (legacyNoSources.settings as { regulatorySources?: unknown }).regulatorySources;

  const migrated = migrateAppState(legacyNoSources);
  assert.ok(
    Array.isArray(migrated.settings.regulatorySources) &&
      migrated.settings.regulatorySources.length >= 2
  );
  assert.equal(migrated.surveys[0].methodologySnapshot?.version, originalSnapshotVersion);
});

test('Stage F.1.6: Synthetic 2k / 10k / 50k dataset scale benchmark proves 10k <= 12 MB interim cap and 50k requires normalised tables', () => {
  const demo = createDemoAppState();
  const survey = demo.surveys[0];
  const plan = demo.samplingPlans[survey.id];

  const runScale = (count: number) => {
    const pax: PassengerMeasurement[] = Array.from({ length: count }, (_, i) =>
      makePax(`BM-${count}-${i}`, {
        surveyId: survey.id,
        date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
        flightNumber: `DW${100 + (i % 40)}`,
        routeCode: survey.routes[0]?.routeCode || 'MUC-BKK',
        deviceId: 'DW-SC-01',
        passengerCategory: i % 3 === 0 ? 'Female' : 'Male',
        measuredMassKg: 72 + (i % 24),
        originalMassKg: 72 + (i % 24),
      })
    );
    const t0 = performance.now();
    const eligMap = evaluateSurveyMeasurementEligibilities(pax, {
      survey,
      devices: demo.devices,
      calibrationRecords: demo.calibrationRecords,
      thresholds: defaultThresholds,
    });
    const suff = evaluateSampleSufficiency(survey, pax, plan, easaMethodology, eligMap);
    const computeMs = performance.now() - t0;
    const serializedBytes = Buffer.byteLength(
      JSON.stringify({ surveys: [survey], passengerMeasurements: pax }),
      'utf8'
    );
    return { computeMs, serializedBytes, actualAdults: suff.actualValidSample };
  };

  const b2k = runScale(2000);
  const b10k = runScale(10_000);
  const b50k = runScale(50_000);

  assert.equal(b2k.actualAdults, 2000);
  assert.equal(b10k.actualAdults, 10_000);
  assert.equal(b50k.actualAdults, 50_000);
  assert.ok(b10k.serializedBytes < 12 * 1024 * 1024, `10k payload (${b10k.serializedBytes} B) should fit under 12 MB interim cap`);
  assert.ok(b50k.serializedBytes > 12 * 1024 * 1024, `50k payload (${b50k.serializedBytes} B) must exceed 12 MB cap and require normalised tables`);
  assert.ok(b10k.computeMs < 5000, `10k compute took ${b10k.computeMs.toFixed(1)} ms`);
});



